// Turns raw live timing state into rows and facts the views can show.
import { list, parseUtc } from './merge.js';
import { teamIdFor } from './teams.js';
import { lapToSec, parseGap, hmsToSec } from './format.js';

export function sessionKind(state) {
  const si = state.SessionInfo || {};
  const type = si.Type || '';
  const name = si.Name || '';
  if (type === 'Race') return /sprint/i.test(name) ? 'sprint' : 'race';
  if (type === 'Qualifying') return /sprint/i.test(name) ? 'sq' : 'q';
  if (type === 'Practice') {
    const m = name.match(/(\d)/);
    return m ? `fp${m[1]}` : 'fp';
  }
  return 'other';
}

export const isRaceKind = (k) => k === 'race' || k === 'sprint';
export const isQualiKind = (k) => k === 'q' || k === 'sq';

// live: running now; pre: feed active, not started; suspended: red flag;
// finished: just ended; offline: no active feed (showing last session).
export function sessionPhase(state, now) {
  const hb = parseUtc(state.Heartbeat?.Utc);
  const fresh = Number.isFinite(hb) && now - hb < 120_000;
  if (!fresh) return 'offline';
  const st = state.SessionStatus?.Status || state.SessionInfo?.SessionStatus || '';
  if (st === 'Started') return 'live';
  if (st === 'Aborted') return 'suspended';
  if (st === 'Inactive') return 'pre';
  if (st === 'Finished' || st === 'Finalised' || st === 'Ends') return 'finished';
  return 'live';
}

export function trackStatus(state) {
  return String(state.TrackStatus?.Status || '1');
}

export function speedFactor(state) {
  return Number(state.Demo?.speed) || 1;
}

export function clockRemaining(state, now) {
  const ec = state.ExtrapolatedClock;
  if (!ec?.Remaining) return NaN;
  let sec = hmsToSec(ec.Remaining);
  if (ec.Extrapolating) {
    const at = parseUtc(ec.Utc);
    if (Number.isFinite(at)) sec -= ((now - at) / 1000) * speedFactor(state);
  }
  return Math.max(0, sec);
}

function stintsFor(state, num) {
  const app = list(state.TimingAppData?.Lines?.[num]?.Stints);
  const series = list(state.TyreStintSeries?.Stints?.[num]);
  const src = series.length >= app.length ? series : app;
  return src.map((s) => ({
    compound: s.Compound,
    isNew: s.New === undefined ? undefined : String(s.New) === 'true',
    age: Number(s.TotalLaps) || 0,
    start: Number(s.StartLaps) || 0,
  }));
}

export function driverRows(state) {
  const dl = state.DriverList || {};
  const td = state.TimingData?.Lines || {};
  const app = state.TimingAppData?.Lines || {};
  const stats = state.TimingStats?.Lines || {};
  const part = Number(state.TimingData?.SessionPart) || 0;
  const kind = sessionKind(state);
  const race = isRaceKind(kind);
  const nums = new Set([...Object.keys(td), ...Object.keys(dl)]);
  const rows = [];
  for (const num of nums) {
    const d = dl[num];
    if (!d || !d.Tla) continue;
    const line = td[num] || {};
    const stints = stintsFor(state, num);
    const partStats = part ? list(line.Stats)[part - 1] : null;
    const bestParts = list(line.BestLapTimes);
    const best = isQualiKind(kind) && part && bestParts[part - 1]?.Value ? bestParts[part - 1] : line.BestLapTime || {};
    rows.push({
      num,
      tla: d.Tla,
      firstName: d.FirstName || '',
      lastName: d.LastName || '',
      full: d.FullName || `${d.FirstName || ''} ${d.LastName || ''}`.trim(),
      team: d.TeamName || '',
      teamId: teamIdFor(d.TeamName),
      color: `#${d.TeamColour || '888888'}`,
      headshot: d.HeadshotUrl || '',
      pos: Number(line.Position) || 99,
      order: Number(line.Line) || Number(d.Line) || 99,
      showPos: line.ShowPosition !== false && !!line.Position,
      gap: race ? line.GapToLeader : partStats?.TimeDiffToFastest ?? line.TimeDiffToFastest,
      interval: race
        ? line.IntervalToPositionAhead?.Value
        : partStats?.TimeDifftoPositionAhead ?? partStats?.TimeDiffToPositionAhead ?? line.TimeDiffToPositionAhead,
      catching: !!line.IntervalToPositionAhead?.Catching,
      last: line.LastLapTime || {},
      best,
      sectors: [0, 1, 2].map((i) => line.Sectors?.[i] || {}),
      speeds: line.Speeds || {},
      laps: line.NumberOfLaps,
      pits: line.NumberOfPitStops,
      inPit: !!line.InPit,
      pitOut: !!line.PitOut,
      retired: !!line.Retired,
      stopped: !!line.Stopped,
      knockedOut: !!line.KnockedOut,
      stint: stints.at(-1) || null,
      stints,
      grid: Number(app[num]?.GridPos) || null,
      pb: stats[num]?.PersonalBestLapTime || null,
      bestSectors: list(stats[num]?.BestSectors),
      bestSpeeds: stats[num]?.BestSpeeds || {},
    });
  }
  rows.sort((a, b) => a.pos - b.pos || a.order - b.order);
  return rows;
}

// Elimination zone in qualifying: positions that would drop out now.
export function dangerFrom(state) {
  const part = Number(state.TimingData?.SessionPart) || 0;
  const entries = list(state.TimingData?.NoEntries).map(Number);
  if (!part || part >= 3 || !entries[part]) return Infinity;
  return entries[part] + 1;
}

export function sessionBestLap(rows) {
  let best = Infinity;
  for (const r of rows) {
    const v = lapToSec(r.best?.Value);
    if (v > 0 && v < best) best = v;
  }
  return best;
}

export function gapSeconds(row) {
  if (row.pos === 1) return 0;
  const g = parseGap(row.gap);
  return g.sec ?? null;
}

// Where a driver would rejoin if they pitted now (race only).
export function pitRejoin(rows, num, loss) {
  const me = rows.find((r) => r.num === num);
  if (!me || me.retired || me.inPit || !Number.isFinite(loss)) return null;
  const myGap = gapSeconds(me);
  if (myGap === null) return null;
  const target = myGap + loss;
  const others = rows
    .filter((r) => r.num !== num && !r.retired && !r.stopped)
    .map((r) => ({ r, g: gapSeconds(r) }))
    .filter((x) => x.g !== null);
  let pos = 1;
  let ahead = null;
  let behind = null;
  for (const x of others) {
    if (x.g < target) {
      pos += 1;
      if (!ahead || x.g > ahead.g) ahead = x;
    } else if (!behind || x.g < behind.g) {
      behind = x;
    }
  }
  return {
    pos,
    ahead: ahead && { row: ahead.r, gap: target - ahead.g },
    behind: behind && { row: behind.r, gap: behind.g - target },
  };
}

export function mentionsDriver(msg, nums) {
  if (!msg || !nums.size) return false;
  if (msg.RacingNumber && nums.has(String(msg.RacingNumber))) return true;
  const text = msg.Message || '';
  for (const m of text.matchAll(/CARS? (\d+)(?: \(\w+\))?(?: AND (\d+))?/g)) {
    if (nums.has(m[1]) || (m[2] && nums.has(m[2]))) return true;
  }
  return false;
}
