import zlib from 'node:zlib';
import { applyMessage, list, parseUtc } from '../public/js/merge.js';

// Topics requested from the F1 feed. Topics the feed does not offer without
// login (CarData.z, Position.z) are simply missing from the snapshot.
export const TOPICS = [
  'Heartbeat',
  'ExtrapolatedClock',
  'TopThree',
  'TimingStats',
  'TimingAppData',
  'WeatherData',
  'TrackStatus',
  'SessionStatus',
  'DriverList',
  'RaceControlMessages',
  'SessionInfo',
  'SessionData',
  'LapCount',
  'TimingData',
  'TeamRadio',
  'PitLaneTimeCollection',
  'ChampionshipPrediction',
  'LapSeries',
  'TyreStintSeries',
  'PitStopSeries',
  'CarData.z',
  'Position.z',
];

export const LIVE_HEARTBEAT_MS = 120_000;

export function inflateZ(b64) {
  return JSON.parse(zlib.inflateRawSync(Buffer.from(b64, 'base64')).toString('utf8'));
}

// Turns a raw feed message into the form kept in state. Returns null to drop it.
export function normalize(topic, data) {
  let t = topic;
  let d = data;
  if (t.endsWith('.z')) {
    if (typeof d !== 'string') return null;
    try {
      d = inflateZ(d);
    } catch {
      return null;
    }
    t = t.slice(0, -2);
  }
  if (t === 'Position') {
    const last = list(d?.Position).at(-1);
    if (!last) return null;
    d = { Timestamp: last.Timestamp, Entries: last.Entries };
  } else if (t === 'CarData') {
    const last = list(d?.Entries).at(-1);
    if (!last) return null;
    const cars = {};
    for (const [num, car] of Object.entries(last.Cars || {})) {
      const ch = car.Channels || {};
      cars[num] = { rpm: ch['0'], speed: ch['2'], gear: ch['3'], throttle: ch['4'], brake: ch['5'] };
    }
    d = { Utc: last.Utc, Cars: cars };
  }
  if (d === null || typeof d !== 'object') return null;
  return [t, d];
}

export class LiveState {
  constructor() {
    this.data = {};
  }

  // Replace everything with a fresh snapshot (from Subscribe or a replay).
  reset(snapshot) {
    const prevKey = this.data.SessionInfo?.Key;
    const prevDerived = this.data.Derived;
    this.data = {};
    for (const [topic, value] of Object.entries(snapshot || {})) {
      const n = normalize(topic, value);
      if (n) applyMessage(this.data, n[0], n[1]);
    }
    // Lap and sector timestamps cannot be rebuilt from a snapshot; keep them
    // across reconnects within the same session.
    if (prevDerived && prevKey !== undefined && prevKey === this.data.SessionInfo?.Key) {
      this.data.Derived = prevDerived;
    }
  }

  // Apply one feed message. Returns the messages to forward to browsers.
  apply(topic, data, ts) {
    const n = normalize(topic, data);
    if (!n) return [];
    const [t, d] = n;
    const stamp = ts || new Date().toISOString();
    applyMessage(this.data, t, d);
    const out = [[t, d, stamp]];
    const derived = this.derive(t, d, stamp);
    if (derived) {
      applyMessage(this.data, 'Derived', derived);
      out.push(['Derived', derived, stamp]);
    }
    return out;
  }

  // Remember when each car finished its last lap and last sector. Browsers use
  // this to estimate where the cars are on the track map.
  derive(topic, d, ts) {
    if (topic !== 'TimingData' || !d.Lines || typeof d.Lines !== 'object') return null;
    const lapStart = {};
    const sector = {};
    for (const [num, line] of Object.entries(d.Lines)) {
      if (!line || typeof line !== 'object') continue;
      if (line.NumberOfLaps !== undefined) lapStart[num] = ts;
      if (line.Sectors && typeof line.Sectors === 'object') {
        for (const [i, s] of Object.entries(line.Sectors)) {
          if (s && typeof s.Value === 'string' && s.Value !== '') sector[num] = { i: Number(i), ts };
        }
      }
    }
    const out = {};
    if (Object.keys(lapStart).length) out.LapStart = lapStart;
    if (Object.keys(sector).length) out.Sector = sector;
    return Object.keys(out).length ? out : null;
  }

  heartbeatAge(now = Date.now()) {
    const hb = parseUtc(this.data.Heartbeat?.Utc);
    return Number.isFinite(hb) ? now - hb : Infinity;
  }

  isLive(now = Date.now()) {
    return this.heartbeatAge(now) < LIVE_HEARTBEAT_MS;
  }

  summary() {
    const si = this.data.SessionInfo || {};
    return {
      key: si.Key ?? null,
      meeting: si.Meeting?.Name || null,
      name: si.Name || null,
      type: si.Type || null,
      path: si.Path || null,
      status: this.data.SessionStatus?.Status || si.SessionStatus || null,
      live: this.isLive(),
    };
  }
}
