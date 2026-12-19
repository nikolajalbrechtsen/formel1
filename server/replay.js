import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { parseUtc } from '../public/js/merge.js';
import { log } from './log.js';

// Shift timestamps so a recording looks live "now".
function shiftIso(s, offset) {
  const t = parseUtc(s);
  return Number.isFinite(t) ? new Date(t + offset).toISOString() : s;
}

function shiftData(topic, data, offset) {
  if ((topic === 'Heartbeat' || topic === 'ExtrapolatedClock') && data && data.Utc) {
    return { ...data, Utc: shiftIso(data.Utc, offset) };
  }
  return data;
}

// Plays back a recording made by Recorder, looping at the end.
export class ReplaySource extends EventEmitter {
  constructor({ file, speed = 1 }) {
    super();
    this.file = file;
    this.speed = speed > 0 ? speed : 1;
    this.stopped = false;
  }

  async load() {
    const input = fs.createReadStream(this.file);
    const stream = this.file.endsWith('.gz') ? input.pipe(zlib.createGunzip()) : input;
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    let snapshot = null;
    const events = [];
    for await (const line of rl) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (!snapshot && row.snapshot) snapshot = row.snapshot;
      else if (Array.isArray(row)) events.push(row);
    }
    return { snapshot: snapshot || {}, events };
  }

  async start() {
    const { snapshot, events } = await this.load();
    log.info(`Replay: ${events.length} messages from ${this.file} at ${this.speed}x`);
    while (!this.stopped) {
      const first = parseUtc(events[0]?.[0]) || Date.now();
      const realStart = Date.now();
      const snap = { ...snapshot };
      for (const topic of ['Heartbeat', 'ExtrapolatedClock']) {
        if (snap[topic]) snap[topic] = shiftData(topic, snap[topic], realStart - first);
      }
      this.emit('status', { connected: true });
      this.emit('snapshot', snap);
      for (const [ts, topic, data] of events) {
        if (this.stopped) return;
        const due = realStart + (parseUtc(ts) - first) / this.speed;
        const wait = due - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        const shift = Date.now() - parseUtc(ts);
        this.emit('feed', topic, shiftData(topic, data, shift), new Date().toISOString());
      }
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }

  stop() {
    this.stopped = true;
  }
}
