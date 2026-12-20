  import { Router } from 'express';
  import { supabase } from '../supabase.js';
  import { requireAdmin } from '../auth.js';
  import { HttpError, must, toStation, wrap } from '../lib.js';

  const router = Router();

  // --- simple in-memory cache (module level, above the route) ---
  const CACHE_TTL_MS = 5000;
  let cache = { payload: null, at: 0, inflight: null };

  async function buildLatest() {
  const [latest, info, alerts] = await Promise.all([
    supabase.from('latest_stations').select('*')
      .order('time_received', { ascending: false }).limit(1000),
    supabase.from('information').select('*'),
    supabase.from('sos_alerts').select('*').neq('status', 'safe')
  ]);

  const byCallsign = new Map(must(info).map((r) => [r.callsign, r]));
  const alertBySender = new Map(must(alerts).map((a) => [a.sender, a]));

  const known = must(latest).filter((p) => byCallsign.has(p.sender));
  // stations with an open SOS always come first, then the most recent others
  const rows = [
    ...known.filter((p) => alertBySender.has(p.sender)),
    ...known.filter((p) => !alertBySender.has(p.sender))
  ].slice(0, 100);

  const now = Date.now();
  return {
    stations: rows.map((p) =>
      toStation(p, byCallsign.get(p.sender), now, alertBySender.get(p.sender))),
    count: rows.length
  };
}

  router.get('/latest', wrap(async (_req, res) => {
    // 1. Fresh enough? Skip Supabase entirely.
    if (cache.payload && Date.now() - cache.at < CACHE_TTL_MS) {
      return res.json(cache.payload);
    }

    try {
      // 2. Many simultaneous requests share ONE upstream call.
      cache.inflight ??= buildLatest().finally(() => { cache.inflight = null; });
      cache.payload = await cache.inflight;
      cache.at = Date.now();
      return res.json(cache.payload);
    } catch (err) {
      // 3. Supabase unreachable: serve the last good data instead of a 500.
      if (cache.payload) {
        res.set('X-Data-Stale', 'true');
        return res.json(cache.payload);
      }
      // Nothing cached yet (first request after server start)
      return res.status(502).json({ error: 'Database unreachable' });
    }
  }));

  router.get('/:sender/trail', wrap(async (req, res) => {
    const { sender } = req.params;
    const info = must(await supabase.from('information').select('id').eq('callsign', sender).maybeSingle());
    if (!info) return res.json({ sender, locations: [] });
    const packets = must(await supabase.from('aprs_packets').select('*').eq('sender', sender)
      .order('time_received', { ascending: false }).limit(20));
    res.json({
      sender,
      locations: packets.map((p) => ({
        sender: p.sender, latitude: p.latitude, longitude: p.longitude,
        time_received: p.time_received, message: p.message || '', place: p.place || ''
      }))
    });
  }));

 const ACTIONS = {
  safe:     { message: 'Marked as Safe' },
  help:     { message: 'Help on the Way', status: 'help_on_way' },
  notfound: { message: 'Not Found',       status: 'not_found' }
};

router.post('/:sender/:action', requireAdmin, wrap(async (req, res) => {
  const sender = req.params.sender.trim().toUpperCase();
  const action = req.params.action;
  const a = ACTIONS[action];
  if (!a) throw new HttpError(404, 'Unknown action.');

  const open = must(await supabase.from('sos_alerts').select('id')
    .eq('sender', sender).neq('status', 'safe').maybeSingle());
  if (!open) throw new HttpError(409, `No open SOS for '${sender}'.`);

  if (action === 'safe') {
    // closes the alert, inserts "Marked as Safe"; latest_stations then follows aprs_packets again
    must(await supabase.rpc('resolve_sos', { p_sender: sender }));
  } else {
    must(await supabase.rpc('set_sos_status', { p_sender: sender, p_status: a.status }));
    const last = must(await supabase.from('aprs_packets').select('*').eq('sender', sender)
      .order('time_received', { ascending: false }).limit(1).maybeSingle());
    if (last) {
      // logged for the reports; the alert is still open, so the map message stays "SOS"
      must(await supabase.from('aprs_packets').insert({
        sender, latitude: last.latitude, longitude: last.longitude,
        time_received: new Date().toISOString(), message: a.message,
        place: last.place, battery_percentage: last.battery_percentage
      }));
    }
  }

  cache.at = 0; // map refreshes immediately instead of after 5 s
  res.json({ ok: true });
}));

  export default router;
