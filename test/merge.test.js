import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge, applyMessage, list, parseUtc } from '../public/js/merge.js';

test('merges nested objects', () => {
  const s = { Lines: { 1: { Position: '1', GapToLeader: '' } } };
  merge(s, { Lines: { 1: { GapToLeader: '+1.2' }, 44: { Position: '2' } } });
  assert.deepEqual(s, { Lines: { 1: { Position: '1', GapToLeader: '+1.2' }, 44: { Position: '2' } } });
});

test('updates arrays through numeric keys', () => {
  const s = { Sectors: [{ Value: '18.1' }, { Value: '37.0' }, { Value: '33.0' }] };
  merge(s, { Sectors: { 1: { Value: '36.9', PersonalFastest: true } } });
  assert.equal(s.Sectors[1].Value, '36.9');
  assert.equal(s.Sectors[1].PersonalFastest, true);
  assert.equal(s.Sectors[0].Value, '18.1');
  assert.ok(Array.isArray(s.Sectors));
});

test('appends race control messages sent as numeric keys', () => {
  const state = {};
  applyMessage(state, 'RaceControlMessages', { Messages: [{ Message: 'A' }] });
  applyMessage(state, 'RaceControlMessages', { Messages: { 1: { Message: 'B' } } });
  assert.deepEqual(list(state.RaceControlMessages.Messages).map((m) => m.Message), ['A', 'B']);
});

test('replaces arrays and does not keep references to deltas', () => {
  const delta = { Stints: [{ Compound: 'SOFT' }] };
  const s = merge({}, delta);
  delta.Stints[0].Compound = 'HARD';
  assert.equal(s.Stints[0].Compound, 'SOFT');
});

test('drops keyframe markers and honours _deleted', () => {
  const s = merge({ a: 1, b: 2 }, { _kf: true, _deleted: ['b'], c: 3 });
  assert.deepEqual(s, { a: 1, c: 3 });
});

test('replace topics are replaced wholesale', () => {
  const state = { Position: { Entries: { 1: { X: 1 } } } };
  applyMessage(state, 'Position', { Entries: { 44: { X: 2 } } });
  assert.deepEqual(state.Position, { Entries: { 44: { X: 2 } } });
});

test('parses UTC timestamps with and without zone', () => {
  assert.equal(parseUtc('2026-12-06T14:38:27'), Date.UTC(2026, 11, 6, 14, 38, 27));
  assert.equal(parseUtc('2026-12-06T14:38:27Z'), Date.UTC(2026, 11, 6, 14, 38, 27));
  assert.equal(parseUtc('2026-12-06T14:59:08.8891259Z'), Date.UTC(2026, 11, 6, 14, 59, 8, 889));
});
