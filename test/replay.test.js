import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../server/simulator.js';
import { LiveState } from '../server/state.js';
import { Recorder } from '../server/recorder.js';
import { ReplaySource } from '../server/replay.js';

const fixture = fileURLToPath(new URL('../server/fixtures/demo-snapshot.json', import.meta.url));

test('a recorded session can be replayed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'formel1-rec-'));
  const sim = new Simulator(fixture);
  const state = new LiveState();
  const rec = new Recorder({ dir, keep: 3 });
  sim.on('snapshot', (s) => {
    state.reset(s);
    rec.tick(state);
  });
  sim.on('feed', (topic, data, ts) => {
    rec.feed(topic, data, ts);
    state.apply(topic, data, ts);
  });
  sim.start();
  await new Promise((r) => setTimeout(r, 1500));
  sim.stop();
  rec.close();
  await new Promise((r) => setTimeout(r, 300));

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl.gz'));
  assert.equal(files.length, 1);
  const replay = new ReplaySource({ file: path.join(dir, files[0]), speed: 50 });
  const { snapshot, events } = await replay.load();
  assert.ok(snapshot.DriverList, 'snapshot has the driver list');
  assert.ok(events.length > 10, `expected recorded events, got ${events.length}`);
  fs.rmSync(dir, { recursive: true, force: true });
});
