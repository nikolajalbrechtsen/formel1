import { log } from './log.js';

// Schedule and standings from the Jolpica API (the Ergast successor).
const BASE = 'https://api.jolpi.ca/ergast/f1';
const UA = 'formel1-live/1.0';
const MIN = 60_000;
const HOUR = 60 * MIN;

const cache = new Map();

async function getJson(path, ttl) {
  const hit = cache.get(path);
  if (hit?.data && Date.now() - hit.at < ttl) return hit.data;
  if (hit?.promise) return hit.promise;
  const promise = fetch(BASE + path, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => {
      cache.set(path, { at: Date.now(), data });
      return data;
    })
    .catch((err) => {
      log.warn(`Jolpica ${path} failed: ${err.message}`);
      if (hit?.data) {
        cache.set(path, { at: hit.at, data: hit.data });
        return hit.data;
      }
      cache.delete(path);
      throw err;
    });
  cache.set(path, { ...(hit || { at: 0, data: null }), promise });
  return promise;
}

const SESSION_FIELDS = [
  ['FirstPractice', 'fp1', 60],
  ['SecondPractice', 'fp2', 60],
  ['ThirdPractice', 'fp3', 60],
  ['SprintShootout', 'sq', 45],
  ['SprintQualifying', 'sq', 45],
  ['Sprint', 'sprint', 60],
  ['Qualifying', 'q', 60],
];

function toIso(date, time) {
  if (!date) return null;
  return time ? `${date}T${time.endsWith('Z') ? time : `${time}Z`}` : `${date}T12:00:00Z`;
}

function normalizeRace(r) {
  const sessions = [];
  for (const [field, key, minutes] of SESSION_FIELDS) {
    if (r[field]?.date) sessions.push({ key, start: toIso(r[field].date, r[field].time), minutes, tbc: !r[field].time });
  }
  sessions.push({ key: 'race', start: toIso(r.date, r.time), minutes: 120, tbc: !r.time });
  sessions.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return {
    season: Number(r.season),
    round: Number(r.round),
    name: r.raceName,
    circuit: r.Circuit?.circuitName || '',
    circuitId: r.Circuit?.circuitId || '',
    locality: r.Circuit?.Location?.locality || '',
    country: r.Circuit?.Location?.country || '',
    sprint: sessions.some((s) => s.key === 'sprint'),
    sessions,
  };
}

function hasFuture(events, now) {
  return events.some((e) => e.sessions.some((s) => Date.parse(s.start) + s.minutes * MIN > now));
}

let lastSchedule = null;

export async function getSchedule() {
  const now = Date.now();
  const cur = await getJson('/current.json?limit=40', HOUR);
  const season = Number(cur.MRData.RaceTable.season);
  const events = (cur.MRData.RaceTable.Races || []).map(normalizeRace);
  let result = { season, events, seasonOver: !hasFuture(events, now) };
  if (result.seasonOver) {
    try {
      const next = await getJson(`/${season + 1}.json?limit=40`, 6 * HOUR);
      const nextEvents = (next.MRData.RaceTable.Races || []).map(normalizeRace);
      if (nextEvents.length) result = { season: season + 1, events: nextEvents, seasonOver: false, previousSeason: season };
    } catch {
      /* next season not published yet */
    }
  }
  lastSchedule = result;
  return result;
}

// True from 15 minutes before a scheduled session until 20 minutes after its start.
export function sessionWindowActive(now = Date.now()) {
  if (!lastSchedule) return false;
  for (const e of lastSchedule.events) {
    for (const s of e.sessions) {
      const start = Date.parse(s.start);
      if (now >= start - 15 * MIN && now <= start + 20 * MIN) return true;
    }
  }
  return false;
}

function mapStandings(d, c) {
  const dl = d.MRData.StandingsTable.StandingsLists?.[0];
  const cl = c.MRData.StandingsTable.StandingsLists?.[0];
  return {
    season: Number(d.MRData.StandingsTable.season),
    round: Number(dl?.round || 0),
    drivers: (dl?.DriverStandings || []).map((s) => {
      const team = s.Constructors?.at(-1);
      return {
        pos: Number(s.position) || null,
        points: Number(s.points),
        wins: Number(s.wins),
        code: s.Driver?.code || '',
        number: s.Driver?.permanentNumber || '',
        first: s.Driver?.givenName || '',
        last: s.Driver?.familyName || '',
        nationality: s.Driver?.nationality || '',
        teamId: team?.constructorId || '',
        team: team?.name || '',
      };
    }),
    constructors: (cl?.ConstructorStandings || []).map((s) => ({
      pos: Number(s.position) || null,
      points: Number(s.points),
      wins: Number(s.wins),
      teamId: s.Constructor?.constructorId || '',
      name: s.Constructor?.name || '',
    })),
  };
}

export async function getStandings() {
  let [d, c] = await Promise.all([
    getJson('/current/driverStandings.json?limit=40', 15 * MIN),
    getJson('/current/constructorStandings.json?limit=40', 15 * MIN),
  ]);
  if (!d.MRData.StandingsTable.StandingsLists?.length) {
    const prev = Number(d.MRData.StandingsTable.season) - 1;
    [d, c] = await Promise.all([
      getJson(`/${prev}/driverStandings.json?limit=40`, 6 * HOUR),
      getJson(`/${prev}/constructorStandings.json?limit=40`, 6 * HOUR),
    ]);
  }
  return mapStandings(d, c);
}
