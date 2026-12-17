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

  const rows = packets.map(clean);
  const bad = rows.find((r) => !isValid(r));
  if (bad) return res.status(400).json({ error: 'Invalid packet', packet: bad });

  // The aprs_packets_upsert_latest trigger updates latest_stations automatically.
  const { error } = await supabase.from('aprs_packets').insert(rows);
  if (error) {
    console.error('Supabase insert error:', error);
    return res.status(500).json({ error: error.message });
  }

  res.json({ ok: true, inserted: rows.length });
}));

export default router;