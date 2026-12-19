import { EventEmitter } from 'node:events';
import fs from 'node:fs';

// Demo mode: simulates a race in F1 live timing format, starting from a real
// snapshot (driver list, teams, team radio clips). Runs at SPEED x real time.
export const SPEED = 3;
const START_LAP = 8;
const SECTOR_FALLBACK = [0.31, 0.37, 0.32];
const COMPOUND_DELTA = { SOFT: -0.5, MEDIUM: 0, HARD: 0.35 };
const DEG = { SOFT: 0.07, MEDIUM: 0.045, HARD: 0.03 };
const PIT_HALF = 11;

const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const iso = (ms) => new Date(ms).toISOString();
const rcTime = (ms) => new Date(ms).toISOString().slice(0, 19);

function lapSeconds(v) {
  if (!v) return NaN;
  const p = String(v).split(':');
  return p.length === 2 ? Number(p[0]) * 60 + Number(p[1]) : Number(p[0]);
}

function fmtLap(sec) {
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(3);
  return m ? `${m}:${s.padStart(6, '0')}` : s;
}

function hms(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export class Simulator extends EventEmitter {
  constructor(snapshotFile) {
    super();
    this.base = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
    this.timer = null;
    this.restartTimer = null;
  }

  get running() {
    return this.timer !== null;
  }

  start() {
    if (this.timer) return;
    this.setup();
    this.timer = setInterval(() => this.tick(), 200);
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.restartTimer);
    this.timer = null;
  }

  send(topic, data) {
    this.emit('feed', topic, data, iso(Date.now()));
  }

  setup() {
    clearTimeout(this.restartTimer);
    const b = structuredClone(this.base);
    const now = Date.now();
    const lines = b.TimingData?.Lines || {};
    const nums = Object.keys(lines)
      .filter((n) => b.DriverList?.[n])
      .sort((x, y) => Number(lines[x].Position) - Number(lines[y].Position));
    // Shuffle a little so every demo run is different.
    for (let i = nums.length - 1; i > 0; i--) {
      if (Math.random() < 0.4) {
        const j = Math.max(0, i - randInt(1, 3));
        [nums[i], nums[j]] = [nums[j], nums[i]];
      }
    }

    this.totalLaps = b.LapCount?.TotalLaps || 58;
    let fastest = Infinity;
    let best = null;
    for (const l of Object.values(b.TimingStats?.Lines || {})) {
      const t = lapSeconds(l.PersonalBestLapTime?.Value);
      if (t < fastest) {
        fastest = t;
        best = l;
      }
    }
    if (!Number.isFinite(fastest)) fastest = 90;
    const secs = (best?.BestSectors || []).map((s) => lapSeconds(s.Value));
    const sum = secs.reduce((a, c) => a + c, 0);
    this.frac = secs.length === 3 && sum > 0 ? secs.map((s) => s / sum) : SECTOR_FALLBACK;
    const sample = Object.values(lines)[0];
    this.segCount = [0, 1, 2].map((i) => sample?.Sectors?.[i]?.Segments?.length || 8);
    this.basePace = fastest + 1.6;
    this.overallBest = Infinity;
    this.overallBestSec = [Infinity, Infinity, Infinity];
    this.trackStatus = '1';
    this.trackUntil = 0;
    this.nextTrackEvent = now + rand(50, 90) * 1000;
    this.scLapsLeft = 0;
    this.nextRadio = now + rand(8, 18) * 1000;
    this.nextRc = now + rand(25, 45) * 1000;
    this.nextWeather = now + 60_000;
    this.nextHeartbeat = now + 5000;
    this.retireLap = randInt(START_LAP + 10, START_LAP + 30);
    this.finished = false;
    this.finishedAt = 0;
    this.currentLap = START_LAP + 1;
    this.rcIndex = 1;
    this.radioIndex = 0;
    this.radioPool = (b.TeamRadio?.Captures || []).filter((c) => c && c.Path && b.DriverList?.[c.RacingNumber]);
    this.weather = { ...(b.WeatherData || {}) };
    this.lastReal = now;

    // Lap-by-lap order history for the lap chart, built backwards from now.
    const orders = [];
    orders[START_LAP] = [...nums];
    for (let lap = START_LAP - 1; lap >= 0; lap--) {
      const o = [...orders[lap + 1]];
      for (let k = 0; k < 2; k++) {
        const i = randInt(0, o.length - 2);
        [o[i], o[i + 1]] = [o[i + 1], o[i]];
      }
      orders[lap] = o;
    }

    let gap = 0;
    this.cars = nums.map((num, idx) => {
      const compound = idx < 10 ? (Math.random() < 0.7 ? 'MEDIUM' : 'SOFT') : Math.random() < 0.5 ? 'HARD' : 'MEDIUM';
      const car = {
        num,
        tla: b.DriverList[num]?.Tla || num,
        pace: this.basePace + idx * 0.06 + rand(0, 0.35),
        dist: START_LAP * 3,
        total: gap,
        timeAt: new Map(),
        pos: idx + 1,
        lap: START_LAP,
        best: Infinity,
        bestSec: [Infinity, Infinity, Infinity],
        prevSec: [0, 1, 2].map((i) => lines[num]?.Sectors?.[i]?.Value || ''),
        lapSum: 0,
        compound,
        tyreAge: START_LAP,
        stints: [compound],
        stops: 0,
        pitLap: randInt(16, 34),
        pitStage: 0,
        retired: false,
        finished: false,
        nextAt: 0,
        pendingDur: 0,
        lastInterval: null,
      };
      car.timeAt.set(car.dist, car.total);
      gap += rand(0.4, 2.8);
      return car;
    });
    this.simT = gap;
    for (const c of this.cars) this.scheduleNext(c);

    const leader = this.cars[0];
    const td = {};
    const app = {};
    const stats = {};
    const lapSeries = {};
    const stints = {};
    const lapStart = {};
    this.cars.forEach((c, idx) => {
      const orig = lines[c.num] || {};
      const grid = orders[0].indexOf(c.num) + 1;
      td[c.num] = {
        GapToLeader: idx === 0 ? `LAP ${this.currentLap}` : `+${(c.total - leader.total).toFixed(3)}`,
        IntervalToPositionAhead: {
          Value: idx === 0 ? `LAP ${this.currentLap}` : `+${(c.total - this.cars[idx - 1].total).toFixed(3)}`,
          Catching: false,
        },
        Line: idx + 1,
        Position: String(idx + 1),
        ShowPosition: true,
        RacingNumber: c.num,
        Retired: false,
        InPit: false,
        PitOut: false,
        Stopped: false,
        Status: 64,
        Sectors: [0, 1, 2].map((i) => ({
          Stopped: false,
          Value: '',
          PreviousValue: c.prevSec[i],
          Status: 0,
          OverallFastest: false,
          PersonalFastest: false,
          Segments: Array.from({ length: this.segCount[i] }, () => ({ Status: 0 })),
        })),
        Speeds: orig.Speeds || {},
        BestLapTime: { Value: '', Lap: 0 },
        LastLapTime: { Value: '', Status: 0, OverallFastest: false, PersonalFastest: false },
        NumberOfLaps: START_LAP,
        NumberOfPitStops: 0,
      };
      const stint = { LapFlags: 0, Compound: c.compound, New: 'true', TyresNotChanged: '0', TotalLaps: START_LAP, StartLaps: 0 };
      app[c.num] = { RacingNumber: c.num, Line: idx + 1, GridPos: String(grid), Stints: [stint] };
      stints[c.num] = [{ ...stint }];
      stats[c.num] = {
        Line: idx + 1,
        RacingNumber: c.num,
        PersonalBestLapTime: { Value: '' },
        BestSectors: [{ Value: '' }, { Value: '' }, { Value: '' }],
        BestSpeeds: b.TimingStats?.Lines?.[c.num]?.BestSpeeds || {},
      };
      lapSeries[c.num] = {
        RacingNumber: c.num,
        LapPosition: orders.map((o) => String(o.indexOf(c.num) + 1)),
      };
      lapStart[c.num] = iso(now - ((this.simT - c.total) / SPEED) * 1000);
    });

    const snapshot = {
      Heartbeat: { Utc: iso(now) },
      SessionInfo: { ...b.SessionInfo, SessionStatus: 'Started', ArchiveStatus: { Status: 'Generating' } },
      SessionStatus: { Status: 'Started', Started: 'Started' },
      DriverList: b.DriverList,
      LapCount: { CurrentLap: this.currentLap, TotalLaps: this.totalLaps },
      TrackStatus: { Status: '1', Message: 'AllClear' },
      ExtrapolatedClock: { Utc: iso(now), Remaining: hms(((this.totalLaps - START_LAP) * this.basePace) + 300), Extrapolating: true },
      WeatherData: this.weather,
      TimingData: { Lines: td, Withheld: false },
      TimingAppData: { Lines: app },
      TimingStats: { Withheld: false, Lines: stats, SessionType: 'Race' },
      LapSeries: lapSeries,
      TyreStintSeries: { Stints: stints },
      PitLaneTimeCollection: { PitTimes: {} },
      RaceControlMessages: {
        Messages: [
          { Utc: rcTime(now - 15 * 60_000), Lap: 1, Category: 'Flag', Flag: 'GREEN', Scope: 'Track', Message: 'GREEN LIGHT - PIT EXIT OPEN' },
        ],
      },
      TeamRadio: { Captures: [] },
      Derived: { LapStart: lapStart },
      Demo: { speed: SPEED },
    };
    this.emit('status', { connected: true });
    this.emit('snapshot', snapshot);
  }

  tick() {
    const now = Date.now();
    const dt = Math.min((now - this.lastReal) / 1000, 2);
    this.lastReal = now;
    this.simT += dt * SPEED;
    for (let guard = 0; guard < 200; guard++) {
      let next = null;
      for (const c of this.cars) {
        if (c.retired || c.finished || c.nextAt > this.simT) continue;
        if (!next || c.nextAt < next.nextAt) next = c;
      }
      if (!next) break;
      this.processSector(next);
    }
    this.events(now);
  }

  scheduleNext(c) {
    const k = c.dist % 3;
    const f = this.frac[k];
    let dur = c.pace * f;
    dur += (DEG[c.compound] * c.tyreAge + COMPOUND_DELTA[c.compound] - c.lap * 0.03) * f;
    dur *= 1 + rand(-0.006, 0.008);
    if (this.trackStatus === '4') {
      const excess = Math.max(0, Math.min((c.lastInterval ?? 1) - 1, 6));
      dur = Math.max(this.basePace * 1.45 * f - excess * 0.35, this.basePace * 1.1 * f);
    } else if (this.trackStatus === '6' || this.trackStatus === '7') {
      dur = Math.max(dur, this.basePace * 1.3 * f);
    } else if (this.trackStatus === '2') {
      dur += rand(0, 0.25);
    }
    if (c.pitStage === 1 && k === 2) dur += PIT_HALF + rand(0, 1.5);
    if (c.pitStage === 2 && k === 0) dur += PIT_HALF;
    if (Math.random() < 0.01) dur += rand(0.5, 2.5);
    c.pendingDur = dur;
    c.nextAt = c.total + dur;
  }

  processSector(c) {
    const k = c.dist % 3;
    const dur = c.pendingDur;
    c.total = c.nextAt;
    c.dist += 1;
    c.timeAt.set(c.dist, c.total);
    if (c.timeAt.size > 60) c.timeAt.delete(c.timeAt.keys().next().value);
    c.lapSum += dur;

    const clean = (c.pitStage === 0 || c.pitStage === 3) && this.trackStatus === '1';
    const sec = { Value: dur.toFixed(3), Status: 0, OverallFastest: false, PersonalFastest: false };
    if (clean && dur < c.bestSec[k]) {
      c.bestSec[k] = dur;
      sec.PersonalFastest = true;
    }
    if (clean && dur < this.overallBestSec[k]) {
      this.overallBestSec[k] = dur;
      sec.OverallFastest = true;
    }
    const segBase = sec.OverallFastest ? 2051 : sec.PersonalFastest ? 2049 : 2048;
    const segs = {};
    for (let i = 0; i < this.segCount[k]; i++) {
      let st = segBase;
      if (Math.random() < 0.25) st = Math.random() < 0.5 ? 2049 : 2048;
      if (c.pitStage === 1 && k === 2 && i >= this.segCount[k] - 2) st = 2064;
      segs[i] = { Status: st };
    }
    sec.Segments = segs;
    const line = { Sectors: { [k]: sec } };
    if (k === 0) {
      const blank = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, { Status: 0 }]));
      line.Sectors[1] = { Value: '', PreviousValue: c.prevSec[1], OverallFastest: false, PersonalFastest: false, Segments: blank(this.segCount[1]) };
      line.Sectors[2] = { Value: '', PreviousValue: c.prevSec[2], OverallFastest: false, PersonalFastest: false, Segments: blank(this.segCount[2]) };
    }
    c.prevSec[k] = sec.Value;
    if (sec.PersonalFastest) {
      this.send('TimingStats', { Lines: { [c.num]: { BestSectors: { [k]: { Value: sec.Value } } } } });
    }

    if (k === 1 && c.pitStage === 0 && c.lap + 1 >= c.pitLap) {
      c.pitStage = 1;
      line.InPit = true;
    }
    if (k === 0 && c.pitStage === 2) {
      c.pitStage = 3;
      line.PitOut = false;
    }

    if (k === 2) {
      const lapTime = c.lapSum;
      c.lapSum = 0;
      c.lap += 1;
      c.tyreAge += 1;
      line.NumberOfLaps = c.lap;
      const last = { Value: fmtLap(lapTime), Status: 0, PersonalFastest: false, OverallFastest: false };
      const cleanLap = clean && c.pitStage !== 2;
      if (cleanLap && lapTime < c.best) {
        c.best = lapTime;
        last.PersonalFastest = true;
        line.BestLapTime = { Value: last.Value, Lap: c.lap };
        this.send('TimingStats', { Lines: { [c.num]: { PersonalBestLapTime: { Value: last.Value, Lap: c.lap } } } });
      }
      if (cleanLap && lapTime < this.overallBest) {
        this.overallBest = lapTime;
        last.OverallFastest = true;
      }
      line.LastLapTime = last;

      if (c.pitStage === 1) {
        c.pitStage = 2;
        line.InPit = false;
        line.PitOut = true;
        line.NumberOfPitStops = ++c.stops;
        const lapsLeft = this.totalLaps - c.lap;
        const next = lapsLeft < 16 ? 'SOFT' : c.compound === 'HARD' ? 'MEDIUM' : 'HARD';
        c.compound = next;
        c.tyreAge = 0;
        const idx = c.stints.length;
        c.stints.push(next);
        const stint = { LapFlags: 0, Compound: next, New: 'true', TyresNotChanged: '0', TotalLaps: 0, StartLaps: 0 };
        this.send('TimingAppData', { Lines: { [c.num]: { Stints: { [idx]: stint } } } });
        this.send('TyreStintSeries', { Stints: { [c.num]: { [idx]: stint } } });
        this.send('PitLaneTimeCollection', {
          PitTimes: { [c.num]: { RacingNumber: c.num, Duration: rand(21.4, 24.8).toFixed(1), Lap: String(c.lap) } },
        });
      } else {
        const idx = c.stints.length - 1;
        this.send('TimingAppData', { Lines: { [c.num]: { Stints: { [idx]: { TotalLaps: c.tyreAge } } } } });
        this.send('TyreStintSeries', { Stints: { [c.num]: { [idx]: { TotalLaps: c.tyreAge } } } });
      }
      if (this.finished) c.finished = true;
    }

    this.send('TimingData', { Lines: { [c.num]: line } });
    this.reorder(c);
    if (k === 2) {
      this.send('LapSeries', { [c.num]: { LapPosition: { [c.lap]: String(c.pos) } } });
      this.afterLap(c);
    }
    if (!c.finished && !c.retired) this.scheduleNext(c);
  }

  reorder(c) {
    const running = this.cars.filter((x) => !x.retired).sort((a, b) => b.dist - a.dist || a.total - b.total);
    const order = [...running, ...this.cars.filter((x) => x.retired)];
    const changes = {};
    order.forEach((x, i) => {
      if (x.pos !== i + 1) {
        x.pos = i + 1;
        changes[x.num] = { Position: String(i + 1), Line: i + 1 };
      }
    });
    if (!c.retired) {
      const leader = running[0];
      let gap;
      let interval;
      let intervalSec = null;
      if (c === leader) {
        gap = `LAP ${Math.min(c.lap + 1, this.totalLaps)}`;
        interval = gap;
      } else {
        const behindLeader = Math.floor((leader.dist - c.dist) / 3);
        const lt = leader.timeAt.get(c.dist);
        gap = behindLeader >= 1 || lt === undefined ? `${Math.max(1, behindLeader)}L` : `+${(c.total - lt).toFixed(3)}`;
        const ahead = running[c.pos - 2];
        const at = ahead?.timeAt.get(c.dist);
        const behindAhead = ahead ? Math.floor((ahead.dist - c.dist) / 3) : 0;
        if (behindAhead >= 1 || at === undefined) {
          interval = `${Math.max(1, behindAhead)}L`;
        } else {
          intervalSec = c.total - at;
          interval = `+${intervalSec.toFixed(3)}`;
        }
      }
      const catching = intervalSec !== null && c.lastInterval !== null && intervalSec < c.lastInterval;
      c.lastInterval = intervalSec;
      changes[c.num] = { ...changes[c.num], GapToLeader: gap, IntervalToPositionAhead: { Value: interval, Catching: catching } };
    }
    this.send('TimingData', { Lines: changes });
  }

  afterLap(c) {
    const now = Date.now();
    if (c.pos === 1 && !this.finished) {
      if (c.lap >= this.totalLaps) {
        this.finished = true;
        this.finishedAt = now;
        c.finished = true;
        this.setTrack('1', 'AllClear');
        this.rc({ Category: 'Flag', Flag: 'CHEQUERED', Scope: 'Track', Message: 'CHEQUERED FLAG' });
        this.send('SessionStatus', { Status: 'Finished', Started: 'Finished' });
        this.restartTimer = setTimeout(() => this.setup(), 75_000);
        return;
      }
      this.currentLap = c.lap + 1;
      this.send('LapCount', { CurrentLap: this.currentLap });
      if (this.scLapsLeft > 0) {
        this.scLapsLeft -= 1;
        if (this.scLapsLeft === 1) {
          this.rc({ Category: 'SafetyCar', Status: 'IN THIS LAP', Mode: 'SAFETY CAR', Message: 'SAFETY CAR IN THIS LAP' });
        } else if (this.scLapsLeft === 0) {
          this.setTrack('1', 'AllClear');
          this.rc({ Category: 'Flag', Flag: 'GREEN', Scope: 'Track', Message: 'TRACK CLEAR' });
          this.nextTrackEvent = now + rand(80, 140) * 1000;
        }
      }
      if (this.currentLap === this.retireLap) this.retire();
    }
  }

  retire() {
    const candidates = this.cars.filter((x) => !x.retired && x.pos > 6);
    if (!candidates.length) return;
    const c = pick(candidates);
    c.retired = true;
    this.send('TimingData', { Lines: { [c.num]: { Retired: true, Stopped: true, InPit: false, Status: 4 } } });
    this.rc({ Category: 'Other', Message: `CAR ${c.num} (${c.tla}) STOPPED ON TRACK` });
    this.reorder(c);
  }

  setTrack(status, message) {
    this.trackStatus = status;
    this.send('TrackStatus', { Status: status, Message: message });
  }

  rc(msg) {
    const idx = this.rcIndex++;
    this.send('RaceControlMessages', { Messages: { [idx]: { Utc: rcTime(Date.now()), Lap: this.currentLap, ...msg } } });
  }

  events(now) {
    if (now >= this.nextHeartbeat) {
      this.nextHeartbeat = now + 5000;
      this.send('Heartbeat', { Utc: iso(now) });
    }
    if (this.finished) return;

    if (this.trackStatus === '1' && now >= this.nextTrackEvent) {
      const r = Math.random();
      if (r < 0.55) {
        const sector = randInt(1, 18);
        this.yellowSector = sector;
        this.setTrack('2', 'Yellow');
        this.rc({ Category: 'Flag', Flag: 'YELLOW', Scope: 'Sector', Sector: sector, Message: `YELLOW IN TRACK SECTOR ${sector}` });
        this.trackUntil = now + rand(12, 25) * 1000;
      } else if (r < 0.8) {
        this.setTrack('6', 'VSCDeployed');
        this.rc({ Category: 'SafetyCar', Status: 'DEPLOYED', Mode: 'VSC', Message: 'VSC DEPLOYED' });
        this.trackUntil = now + rand(25, 40) * 1000;
      } else {
        this.setTrack('4', 'SCDeployed');
        this.rc({ Category: 'SafetyCar', Status: 'DEPLOYED', Mode: 'SAFETY CAR', Message: 'SAFETY CAR DEPLOYED' });
        this.scLapsLeft = 3;
        this.trackUntil = Infinity;
        for (const c of this.cars) {
          if (c.pitStage === 0 && c.pitLap - c.lap < 8 && Math.random() < 0.8) c.pitLap = c.lap + 1;
        }
      }
      this.nextTrackEvent = Infinity;
    } else if (this.trackStatus === '2' && now >= this.trackUntil) {
      this.setTrack('1', 'AllClear');
      this.rc({ Category: 'Flag', Flag: 'CLEAR', Scope: 'Sector', Sector: this.yellowSector, Message: `CLEAR IN TRACK SECTOR ${this.yellowSector}` });
      this.nextTrackEvent = now + rand(60, 120) * 1000;
    } else if (this.trackStatus === '6' && now >= this.trackUntil) {
      this.setTrack('7', 'VSCEnding');
      this.rc({ Category: 'SafetyCar', Status: 'ENDING', Mode: 'VSC', Message: 'VSC ENDING' });
      this.trackUntil = now + 6000;
    } else if (this.trackStatus === '7' && now >= this.trackUntil) {
      this.setTrack('1', 'AllClear');
      this.nextTrackEvent = now + rand(70, 130) * 1000;
    }

    if (now >= this.nextRc) {
      this.nextRc = now + rand(30, 70) * 1000;
      const running = this.cars.filter((x) => !x.retired && !x.finished);
      const c = pick(running);
      const other = pick(running.filter((x) => x !== c));
      const clock = new Date(now).toISOString().slice(11, 19);
      const r = Math.random();
      if (r < 0.45) {
        this.rc({
          Category: 'Other',
          Message: `CAR ${c.num} (${c.tla}) TIME ${fmtLap(c.pace + rand(0, 1))} DELETED - TRACK LIMITS AT TURN ${randInt(1, 16)} LAP ${c.lap} ${clock}`,
        });
      } else if (r < 0.75 && other) {
        this.rc({
          Category: 'Other',
          Message: `FIA STEWARDS: TURN ${randInt(1, 16)} INCIDENT INVOLVING CARS ${c.num} (${c.tla}) AND ${other.num} (${other.tla}) NOTED - CAUSING A COLLISION`,
        });
      } else {
        this.rc({
          Category: 'Flag',
          Flag: 'BLUE',
          Scope: 'Driver',
          RacingNumber: c.num,
          Message: `WAVED BLUE FLAG FOR CAR ${c.num} (${c.tla}) TIMED AT ${clock}`,
        });
      }
    }

    if (now >= this.nextRadio && this.radioPool.length) {
      this.nextRadio = now + rand(20, 40) * 1000;
      const cap = this.radioPool[this.radioIndex % this.radioPool.length];
      this.send('TeamRadio', { Captures: { [this.radioIndex]: { Utc: iso(now), RacingNumber: cap.RacingNumber, Path: cap.Path } } });
      this.radioIndex += 1;
    }

    if (now >= this.nextWeather) {
      this.nextWeather = now + 60_000;
      const jitter = (v, d) => (Number(v || 25) + rand(-d, d)).toFixed(1);
      this.weather = { ...this.weather, AirTemp: jitter(this.weather.AirTemp, 0.1), TrackTemp: jitter(this.weather.TrackTemp, 0.3) };
      this.send('WeatherData', { AirTemp: this.weather.AirTemp, TrackTemp: this.weather.TrackTemp });
    }
  }
}
