import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { log } from './log.js';

// Track outlines from the MultiViewer API, cached on disk (layouts rarely change).
const BASE = 'https://api.multiviewer.app/api/v1/circuits';
const memory = new Map();

function strip(c) {
  return {
    circuitKey: c.circuitKey,
    circuitName: c.circuitName,
    year: c.year,
    rotation: c.rotation || 0,
    x: c.x,
    y: c.y,
    corners: (c.corners || []).map((k) => ({
      number: k.number,
      length: k.length,
      x: k.trackPosition?.x,
      y: k.trackPosition?.y,
    })),
    pitLoss: c.pitLoss || null,
  };
}

export async function getCircuit(key, year) {
  const id = `${key}-${year}`;
  if (memory.has(id)) return memory.get(id);
  const dir = path.join(config.dataDir, 'circuits');
  const file = path.join(dir, `${id}.json`);
  try {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
    memory.set(id, cached);
    return cached;
  } catch {
    /* not cached yet */
  }
  for (const y of [year, year - 1, year - 2]) {
    try {
      const r = await fetch(`${BASE}/${key}/${y}`, {
        headers: { 'User-Agent': 'formel1-live/1.0' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!r.ok) continue;
      const raw = await r.json();
      if (!Array.isArray(raw.x) || !raw.x.length) continue;
      const data = strip(raw);
      memory.set(id, data);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data));
      } catch (err) {
        log.warn('Could not cache circuit:', err.message);
      }
      return data;
    } catch (err) {
      log.warn(`Circuit ${key}/${y} failed: ${err.message}`);
    }
  }
  return null;
}
