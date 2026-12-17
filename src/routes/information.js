import { Router } from 'express';
import { supabase } from '../supabase.js';
import { requireAdmin } from '../auth.js';
import { HttpError, must, wrap } from '../lib.js';

const router = Router();

// DB: id = uuid row key, fisherman_no = user-entered number
// API (what the React client already expects): _id = row key, id = fisherman number
const out = ({ id, fisherman_no, ...r }) => ({ _id: id, id: fisherman_no, ...r });
const blank = (v) => (v === '' || v === undefined ? null : v);

function clean(body) {
  const b = body || {};
  const row = {
    fisherman_no: b.id === '' || b.id == null ? null : Number(b.id),
    name: String(b.name || '').trim(),
    callsign: String(b.callsign || '').trim().toUpperCase(),
    address: String(b.address || '').trim(),
    phone_number: blank(b.phone_number),
    boat_color: blank(b.boat_color),
    engine_type: blank(b.engine_type),
    boat_length: b.boat_length === '' || b.boat_length == null ? null : Number(b.boat_length)
  };
  if (!row.name || !row.callsign || !row.address) throw new HttpError(400, 'Name, callsign, and address are required.');
  if (row.fisherman_no !== null && !Number.isFinite(row.fisherman_no)) throw new HttpError(400, 'Fisherman ID must be a number.');
  return row;
}

async function assertUnique(callsign, exceptId) {
  const rows = must(await supabase.from('information').select('id').ilike('callsign', callsign));
  if (rows.some((r) => r.id !== exceptId)) {
    throw new HttpError(409, `Callsign '${callsign}' is already assigned to another fisherman.`);
  }
}

router.get('/', wrap(async (_req, res) => {
  const rows = must(await supabase.from('information').select('*').order('fisherman_no', { ascending: true, nullsFirst: false }));
  res.json({ info: rows.map(out) });
}));

router.post('/', requireAdmin, wrap(async (req, res) => {
  const row = clean(req.body);
  await assertUnique(row.callsign);
  must(await supabase.from('information').insert(row));
  res.json({ ok: true });
}));

router.put('/:id', requireAdmin, wrap(async (req, res) => {
  const row = clean(req.body);
  await assertUnique(row.callsign, req.params.id);
  must(await supabase.from('information').update(row).eq('id', req.params.id));
  res.json({ ok: true });
}));

router.delete('/:id', requireAdmin, wrap(async (req, res) => {
  must(await supabase.from('information').delete().eq('id', req.params.id));
  res.json({ ok: true });
}));

export default router;