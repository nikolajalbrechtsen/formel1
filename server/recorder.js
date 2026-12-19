import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { log } from './log.js';

// Records live sessions as gzipped JSON lines so they can be replayed later
// (npm start -- --replay <file>). Line 1: {"snapshot": {...}}; then [ts, topic, data].
export class Recorder {
  constructor({ dir, keep }) {
    this.dir = dir;
    this.keep = keep;
    this.stream = null;
    this.sessionKey = null;
    this.idleSince = 0;
  }

  // Called every few seconds with the current state.
  tick(state) {
    const live = state.isLive();
    const key = state.data.SessionInfo?.Key ?? null;
    if (live && (!this.stream || key !== this.sessionKey)) this.open(state, key);
    if (!live && this.stream) {
      if (!this.idleSince) this.idleSince = Date.now();
      if (Date.now() - this.idleSince > 5 * 60_000) this.close();
    } else {
      this.idleSince = 0;
    }
  }

  open(state, key) {
    this.close();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const si = state.data.SessionInfo || {};
      const name = String(si.Path || `session-${key}`)
        .replace(/\/+$/, '')
        .replace(/[^\w.-]+/g, '_');
      const file = path.join(this.dir, `${name}_${Date.now()}.jsonl.gz`);
      const gz = zlib.createGzip();
      gz.pipe(fs.createWriteStream(file));
      const { Derived, ...snapshot } = state.data;
      gz.write(JSON.stringify({ snapshot }) + '\n');
      this.stream = gz;
      this.sessionKey = key;
      log.info('Recording session to', file);
      this.cleanup();
    } catch (err) {
      log.warn('Recorder could not open file:', err.message);
      this.stream = null;
    }
  }

  feed(topic, data, ts) {
    if (!this.stream || topic.endsWith('.z')) return;
    this.stream.write(JSON.stringify([ts, topic, data]) + '\n');
  }

  close() {
    if (this.stream) {
      this.stream.end();
      this.stream = null;
      log.info('Recording stopped');
    }
  }

  cleanup() {
    try {
      const files = fs
        .readdirSync(this.dir)
        .filter((f) => f.endsWith('.jsonl.gz'))
        .map((f) => ({ f, t: fs.statSync(path.join(this.dir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const { f } of files.slice(this.keep)) fs.unlinkSync(path.join(this.dir, f));
    } catch {
      /* ignore */
    }
  }
}
