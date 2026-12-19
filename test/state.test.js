import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { LiveState } from '../server/state.js';
import { driverRows, sessionKind, pitRejoin } from '../public/js/derive.js';
import { parseGap } from '../public/js/format.js';

const snapshot = JSON.parse(fs.readFileSync(new URL('../server/fixtures/demo-snapshot.json', import.meta.url), 'utf8'));

test('snapshot becomes driver rows in finishing order', () => {
  const s = new LiveState();
  s.reset(snapshot);
  const rows = driverRows(s.data);
  assert.equal(rows.length, 22);
  assert.equal(rows[0].pos, 1);
  assert.equal(sessionKind(s.data), 'race');
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].pos >= rows[i - 1].pos);
  assert.ok(rows.every((r) => typeof r.lastName === 'string' && r.lastName.length > 0));
});

test('lap and sector completions are timestamped', () => {
  const s = new LiveState();
  s.reset(snapshot);
  const out = s.apply('TimingData', { Lines: { 44: { NumberOfLaps: 30, Sectors: { 2: { Value: '33.1' } } } } }, '2027-03-08T05:00:00.000Z');
  assert.equal(out.length, 2);
  assert.equal(out[1][0], 'Derived');
  assert.equal(s.data.Derived.LapStart['44'], '2027-03-08T05:00:00.000Z');
  assert.deepEqual(s.data.Derived.Sector['44'], { i: 2, ts: '2027-03-08T05:00:00.000Z' });
});

test('derived timestamps survive a reconnect in the same session only', () => {
  const s = new LiveState();
  s.reset(snapshot);
  s.apply('TimingData', { Lines: { 1: { NumberOfLaps: 5 } } }, '2027-01-01T00:00:00Z');
  s.reset(snapshot);
  assert.ok(s.data.Derived.LapStart['1']);
  s.reset({ ...snapshot, SessionInfo: { ...snapshot.SessionInfo, Key: 1 } });
  assert.equal(s.data.Derived, undefined);
});

test('compressed topics are inflated', () => {
  const payload = { Position: [{ Timestamp: '2027-01-01T00:00:00Z', Entries: { 1: { X: 10, Y: 20, Z: 0 } } }] };
  const b64 = zlib.deflateRawSync(Buffer.from(JSON.stringify(payload))).toString('base64');
  const s = new LiveState();
  const out = s.apply('Position.z', b64, '2027-01-01T00:00:00Z');
  assert.equal(out[0][0], 'Position');
  assert.equal(s.data.Position.Entries['1'].X, 10);
});

test('gap parsing', () => {
  assert.deepEqual(parseGap('+8.790'), { sec: 8.79 });
  assert.deepEqual(parseGap('1L'), { laps: 1 });
  assert.deepEqual(parseGap('22L'), { laps: 22 });
  assert.deepEqual(parseGap('LAP 23'), { leader: true });
  assert.deepEqual(parseGap(''), {});
});

test('pit rejoin estimate', () => {
  const rows = [
    { num: '1', pos: 1, gap: '' },
    { num: '2', pos: 2, gap: '+5.000' },
    { num: '3', pos: 3, gap: '+12.000' },
    { num: '4', pos: 4, gap: '+30.000' },
  ];
  const r = pitRejoin(rows, '1', 20);
  assert.equal(r.pos, 3);
  assert.equal(r.ahead.row.num, '3');
  assert.equal(r.behind.row.num, '4');
});
