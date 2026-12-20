import { Router } from 'express';
import { supabase } from '../supabase.js';
import { wrap } from '../lib.js';

const router = Router();

const COLUMNS = ['sender', 'latitude', 'longitude', 'time_received', 'message', 'place', 'battery_percentage'];

// Keep only the columns that exist in public.aprs_packets.
const clean = (p) => Object.fromEntries(COLUMNS.map((c) => [c, p[c] ?? null]));

const isValid = (r) =>
  Boolean(r.sender) &&
  typeof r.latitude === 'number' &&
  typeof r.longitude === 'number' &&
  !Number.isNaN(Date.parse(r.time_received));

// POST /api/packets  (called by the base-station Python script)
router.post('/', wrap(async (req, res) => {
  const key = process.env.BASESTATION_API_KEY;
  if (!key || req.headers['x-api-key'] !== key) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const packets = req.body?.packets;
  if (!Array.isArray(packets) || packets.length === 0) {
    return res.status(400).json({ error: 'No packets' });
  }

    const rows = packets
    .map(clean)
    .map((r) => ({ ...r, sender: String(r.sender || '').trim().toUpperCase() }));

  const good = rows
    .filter(isValid)
    .sort((a, b) => new Date(a.time_received) - new Date(b.time_received)); // oldest first, newest wins in latest_stations

  if (good.length === 0) return res.status(400).json({ error: 'No valid packets' });

  const { error } = await supabase.from('aprs_packets').insert(good);
  if (error) {
    console.error('Supabase insert error:', error);
    return res.status(500).json({ error: error.message });
  }

  res.json({ ok: true, inserted: good.length, skipped: rows.length - good.length });
}));

export default router;