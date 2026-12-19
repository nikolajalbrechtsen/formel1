import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Simulator } from '../server/simulator.js';
import { LiveState } from '../server/state.js';
import { driverRows } from '../public/js/derive.js';

const fixture = fileURLToPath(new URL('../server/fixtures/demo-snapshot.json', import.meta.url));

test('demo simulation produces a consistent live race', async () => {
  const sim = new Simulator(fixture);
  const state = new LiveState();
  let feeds = 0;
  sim.on('snapshot', (s) => state.reset(s));
  sim.on('feed', (topic, data, ts) => {
    feeds += 1;
    state.apply(topic, data, ts);
  });
  sim.start();
  await new Promise((r) => setTimeout(r, 2500));
  sim.stop();

  assert.ok(feeds > 20, `expected feed messages, got ${feeds}`);
  assert.ok(state.isLive());
  const rows = driverRows(state.data);
  assert.equal(rows.length, 22);
  const positions = rows.filter((r) => !r.retired).map((r) => r.pos);
  assert.equal(new Set(positions).size, positions.length, 'positions are unique');
  assert.ok(Object.keys(state.data.Derived?.Sector || {}).length > 0, 'sector completions recorded');
});
