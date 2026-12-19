import { applyMessage, list } from './merge.js';
import { t, setLang, lang } from './i18n.js';
import { getPrefs, setPrefs, onPrefs, toggleFollow, streamUrl } from './prefs.js';
import { Connection } from './connection.js';
import {
  driverRows,
  sessionKind,
  isRaceKind,
  isQualiKind,
  sessionPhase,
  trackStatus,
  clockRemaining,
  mentionsDriver,
} from './derive.js';
import { teamById, teamIdFor } from './teams.js';
import { esc, fmtClock, hexToRgb, parseGap } from './format.js';
import { icons } from './icons.js';
import { renderTower } from './views/tower.js';
import { TrackMap } from './views/trackmap.js';
import { renderRaceControl, renderRadio, renderRadioNav, radioTeam, radioUrl } from './views/messages.js';
import { renderMyTeam, renderMineSummary } from './views/myteam.js';
import { renderStrategy } from './views/strategy.js';
import { renderSchedule, tickCountdowns, nextSession, buildIcs } from './views/schedule.js';
import { renderStandings } from './views/standings.js';
import { openTeamPicker, openSettings, openDriverDialog, renderDriverDialog, toggleDelayPop } from './views/dialogs.js';
import { toast } from './views/toasts.js';

const $ = (sel) => document.querySelector(sel);
const DEMO = new URLSearchParams(location.search).get('demo') === '1';
const DEFAULT_TEAM_COLOR = '#e10600';

const TABS = [
  ['live', 'tab.live'],
  ['hold', 'tab.team'],
  ['strategi', 'tab.strategy'],
  ['beskeder', 'tab.messages'],
  ['kalender', 'tab.schedule'],
  ['stilling', 'tab.standings'],
];

const TRACK = {
  1: { key: 'track.green', cls: 'green', color: '#2fd36e' },
  2: { key: 'track.yellow', cls: 'yellow', color: '#ffd23f' },
  3: { key: 'track.yellow', cls: 'yellow', color: '#ffd23f' },
  4: { key: 'track.sc', cls: 'sc', color: '#ffb020' },
  5: { key: 'track.red', cls: 'red', color: '#ff3b3b' },
  6: { key: 'track.vsc', cls: 'sc', color: '#ffb020' },
  7: { key: 'track.vscEnding', cls: 'sc', color: '#ffb020' },
};

const app = {
  state: {},
  stateId: 0,
  ready: false,
  socket: false,
  everConnected: false,
  f1: true,
  standings: null,
  schedule: null,
  standingsError: false,
  scheduleError: false,
  config: null,
  history: { intervals: new Map(), pits: new Map() },
  playing: '',
  rcFilter: 'all',
  radioTeam: null, // null = follow the user's team
  view: 'live',
};

setLang(getPrefs().lang);

const conn = new Connection({
  demo: DEMO,
  getDelay: () => getPrefs().delay,
  onInit,
  onBatch,
  onStatus,
});
const trackMap = new TrackMap($('#trackmap'), $('#mapNote'));
const audio = $('#radioAudio');

function effectiveNow() {
  return conn.serverNow() - getPrefs().delay * 1000;
}

// ---------- incoming data ----------
function onInit(m) {
  app.state = m.state || {};
  app.stateId += 1;
  app.f1 = m.connected !== false;
  app.ready = true;
  app.history = { intervals: new Map(), pits: new Map() };
  seedHistory();
  render();
  maybePromptTeam();
}

function onBatch(batches) {
  const before = eventSnapshot();
  for (const b of batches) {
    for (const [topic, data] of b.msgs) {
      applyMessage(app.state, topic, data);
      trackHistory(topic, data);
    }
  }
  detectEvents(before, eventSnapshot());
  scheduleRender();
}

function onStatus(s) {
  if ('socket' in s) {
    app.socket = s.socket;
    if (s.socket) app.everConnected = true;
  }
  if ('f1' in s) app.f1 = s.f1;
  scheduleRender();
}

function pushLimited(map, key, item, max = 12) {
  const arr = map.get(key) || [];
  arr.push(item);
  if (arr.length > max) arr.shift();
  map.set(key, arr);
}

function recordPit(num, p) {
  if (!p?.Duration) return;
  const arr = app.history.pits.get(num) || [];
  if (arr.some((x) => String(x.lap) === String(p.Lap))) return;
  arr.push({ lap: p.Lap, duration: p.Duration });
  app.history.pits.set(num, arr);
}

function seedHistory() {
  for (const [num, p] of Object.entries(app.state.PitLaneTimeCollection?.PitTimes || {})) recordPit(num, p);
  for (const [num, stops] of Object.entries(app.state.PitStopSeries?.PitTimes || {})) {
    for (const s of list(stops)) {
      const ps = s.PitStop || s;
      recordPit(num, { Lap: ps.Lap, Duration: ps.PitLaneTime || ps.PitStopTime });
    }
  }
}

function trackHistory(topic, data) {
  if (topic === 'TimingData' && data?.Lines) {
    for (const [num, line] of Object.entries(data.Lines)) {
      if (line?.NumberOfLaps === undefined) continue;
      const g = parseGap(app.state.TimingData?.Lines?.[num]?.IntervalToPositionAhead?.Value);
      if (g.sec !== undefined) pushLimited(app.history.intervals, num, { lap: Number(line.NumberOfLaps), v: g.sec });
    }
  } else if (topic === 'PitLaneTimeCollection' && data?.PitTimes) {
    for (const [num, p] of Object.entries(data.PitTimes)) recordPit(num, p);
  }
}

// ---------- notifications ----------
function watchNums() {
  const p = getPrefs();
  const set = new Set(p.follow);
  if (p.team) {
    for (const [num, d] of Object.entries(app.state.DriverList || {})) {
      if (d?.TeamName && teamIdFor(d.TeamName) === p.team) set.add(num);
    }
  }
  return set;
}

function eventSnapshot() {
  const s = app.state;
  const pits = {};
  for (const num of watchNums()) pits[num] = !!s.TimingData?.Lines?.[num]?.InPit;
  return {
    track: trackStatus(s),
    rc: list(s.RaceControlMessages?.Messages).length,
    radio: list(s.TeamRadio?.Captures).length,
    status: s.SessionStatus?.Status,
    pits,
  };
}

function notify(opts) {
  const p = getPrefs();
  if (p.toasts) toast(opts);
  if (p.notify && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    const options = { body: opts.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: opts.kind || 'f1' };
    // Android only allows notifications through the service worker.
    const viaWorker = navigator.serviceWorker?.getRegistration?.().then((reg) => {
      if (!reg) throw new Error('no worker');
      return reg.showNotification(opts.title, options);
    });
    (viaWorker || Promise.reject(new Error('no worker'))).catch(() => {
      try {
        new Notification(opts.title, options);
      } catch {
        /* not supported here */
      }
    });
  }
}

function driverLabel(num) {
  const d = app.state.DriverList?.[num];
  return { tla: d?.Tla || num, color: d?.TeamColour ? `#${d.TeamColour}` : '' };
}

function detectEvents(a, b) {
  if (!app.ready) return;
  const watch = watchNums();
  if (a.track !== b.track && TRACK[b.track]) {
    notify({ title: t(TRACK[b.track].key), kind: 'flag', color: TRACK[b.track].color });
  }
  if (b.rc > a.rc) {
    for (const m of list(app.state.RaceControlMessages?.Messages).slice(a.rc)) {
      const mine = mentionsDriver(m, watch);
      const big = m.Category === 'Flag' && (m.Flag === 'RED' || m.Flag === 'CHEQUERED');
      if (mine || big) notify({ title: mine ? t('toast.rcMine') : t('rc.title'), body: m.Message, kind: 'rc' });
    }
  }
  if (b.radio > a.radio) {
    for (const c of list(app.state.TeamRadio?.Captures).slice(a.radio)) {
      if (!watch.has(String(c.RacingNumber))) continue;
      const { tla, color } = driverLabel(c.RacingNumber);
      const url = radioUrl(app.state, c);
      notify({ title: `${t('toast.radio')} · ${tla}`, kind: 'radio', color, action: url ? { label: t('radio.play'), fn: () => playRadio(url) } : null });
    }
  }
  for (const num of Object.keys(b.pits)) {
    if (b.pits[num] && a.pits[num] === false) {
      const { tla, color } = driverLabel(num);
      notify({ title: t('toast.pit', { tla }), kind: 'pit', color });
    }
  }
  if (a.status !== b.status && b.status === 'Started') notify({ title: t('toast.started'), kind: 'flag', color: '#2fd36e' });
}

// ---------- rendering ----------
const actions = {
  openDriver: (num) => openDriverDialog($('#driverDialog'), buildCtx(), num),
  toggleFollow: (num) => toggleFollow(num),
  toggleGapMode: () => setPrefs({ gapMode: getPrefs().gapMode === 'leader' ? 'interval' : 'leader' }),
  openTeamPicker: (first = false) =>
    openTeamPicker($('#teamDialog'), buildCtx(), {
      first,
      onPick: (team) => setPrefs({ team }),
    }),
  openSettings: () =>
    openSettings($('#settingsDialog'), buildCtx(), {
      onChange: (patch) => setPrefs(patch),
      onPickTeam: () => actions.openTeamPicker(),
      config: app.config,
    }),
};

function buildCtx() {
  const prefs = getPrefs();
  const state = app.state;
  const kind = sessionKind(state);
  const rows = driverRows(state);
  const mine = new Set(prefs.team ? rows.filter((r) => r.teamId === prefs.team).map((r) => r.num) : []);
  const followed = new Set(prefs.follow);
  const now = effectiveNow();
  return {
    state,
    rows,
    kind,
    race: isRaceKind(kind),
    quali: isQualiKind(kind),
    now,
    nowFn: effectiveNow,
    phase: sessionPhase(state, now),
    prefs,
    mine,
    followed,
    watch: new Set([...mine, ...followed]),
    standings: app.standings,
    schedule: app.schedule,
    standingsError: app.standingsError,
    scheduleError: app.scheduleError,
    circuit: trackMap.circuit,
    history: app.history,
    stateId: app.stateId,
    lang: lang(),
    demo: DEMO,
    playing: app.playing,
    radioTeam: app.radioTeam,
    actions,
  };
}

let renderPending = false;
function scheduleRender() {
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => {
    renderPending = false;
    render();
  });
}

function sessionLabel(ctx) {
  const name = ctx.state.SessionInfo?.Name;
  if (!name) return '';
  const k = `sessionKind.${ctx.kind}`;
  const label = t(k);
  return label === k ? name : label;
}

function renderHeader(ctx) {
  const si = ctx.state.SessionInfo || {};
  setText('#sessionTitle', si.Meeting?.Name || (app.ready ? t('header.noSession') : t('common.loading')));
  setText('#sessionName', sessionLabel(ctx));

  const phase = $('#phase');
  const phaseKey = `phase.${ctx.phase}`;
  const phaseText = `${DEMO ? 'DEMO · ' : ''}${t(phaseKey)}`;
  if (phase.textContent !== phaseText) phase.textContent = phaseText;
  phase.className = `phase phase-${ctx.phase}`;

  const active = ctx.phase !== 'offline';
  const tsEl = $('#trackStatus');
  const tr = TRACK[trackStatus(ctx.state)] || TRACK[1];
  tsEl.hidden = !active || ctx.phase === 'finished';
  tsEl.className = `flag flag-${tr.cls}`;
  setText('#trackStatus', t(tr.key));

  const lc = $('#lapClock');
  let lcHtml = '';
  if (active) {
    const rem = clockRemaining(ctx.state, ctx.now);
    if (ctx.race && ctx.state.LapCount) {
      lcHtml = `<span class="muted">${esc(t('header.lap'))}</span> <b>${ctx.state.LapCount.CurrentLap ?? '–'}</b><span class="muted">/${ctx.state.LapCount.TotalLaps ?? '–'}</span>`;
    } else if (Number.isFinite(rem)) {
      lcHtml = `<span class="muted">${esc(t('header.remaining'))}</span> <b>${fmtClock(rem)}</b>`;
    }
  }
  if (lc._html !== lcHtml) lc.innerHTML = lc._html = lcHtml;

  const w = ctx.state.WeatherData;
  let wHtml = '';
  if (active && w) {
    wHtml = `<span class="muted">${esc(t('header.air'))}</span> ${esc(Math.round(Number(w.AirTemp)))}° <span class="muted">${esc(t('header.track'))}</span> ${esc(Math.round(Number(w.TrackTemp)))}°${
      Number(w.Rainfall) > 0 ? ` <span class="rain">${esc(t('header.rain'))}</span>` : ''
    }`;
  }
  const wEl = $('#weather');
  if (wEl._html !== wHtml) wEl.innerHTML = wEl._html = wHtml;

  const delay = ctx.prefs.delay;
  const dHtml = `${icons.clock(15)}<span>${delay ? `${delay} s` : t('header.delay')}</span>`;
  const dBtn = $('#delayBtn');
  if (dBtn._html !== dHtml) dBtn.innerHTML = dBtn._html = dHtml;
  dBtn.classList.toggle('on', delay > 0);
  dBtn.title = t('delay.title');

  const url = streamUrl();
  const watch = $('#watchBtn');
  if (watch.getAttribute('href') !== url) watch.setAttribute('href', url);
  const wbHtml = `${icons.tv(16)}<span>${esc(/viaplay/i.test(url) ? t('header.watchViaplay') : t('header.watch'))}</span>`;
  if (watch._html !== wbHtml) watch.innerHTML = watch._html = wbHtml;

  const team = teamById(ctx.state, ctx.standings, ctx.prefs.team);
  const tHtml = team ? `<span class="team-dot" style="background:${team.color}"></span><span>${esc(team.name)}</span>` : `<span>${esc(t('team.pick'))}</span>`;
  const tBtn = $('#teamBtn');
  if (tBtn._html !== tHtml) tBtn.innerHTML = tBtn._html = tHtml;

  const sBtn = $('#settingsBtn');
  if (!sBtn.innerHTML) sBtn.innerHTML = icons.gear(20);
  sBtn.setAttribute('aria-label', t('settings.title'));

  applyTeamTheme(team?.color);
}

let themeColor = '';
function applyTeamTheme(color) {
  const c = color || DEFAULT_TEAM_COLOR;
  if (c === themeColor) return;
  themeColor = c;
  document.documentElement.style.setProperty('--team', c);
  document.documentElement.style.setProperty('--team-rgb', hexToRgb(c));
}

function setText(sel, text) {
  const el = $(sel);
  if (el && el.textContent !== text) el.textContent = text;
}

function renderBanner(ctx) {
  const el = $('#banner');
  let html = '';
  let cls = 'banner';
  if (app.everConnected && !app.socket) {
    html = `<span class="pulse-dot warn"></span>${esc(t('banner.reconnecting'))}`;
    cls += ' warn';
  } else if (DEMO) {
    html = `<b>DEMO</b> ${esc(t('banner.demo'))} <a href="/">${esc(t('banner.toLive'))}</a>`;
    cls += ' demo';
  } else if (app.ready && !app.f1) {
    html = `<span class="pulse-dot warn"></span>${esc(t('banner.f1down'))}`;
    cls += ' warn';
  } else if (app.ready && ctx.phase === 'offline') {
    const si = ctx.state.SessionInfo;
    const next = nextSession(app.schedule, Date.now());
    const last = si?.Meeting?.Name ? `${si.Meeting.Name} – ${sessionLabel(ctx)}` : '';
    html = `${esc(t('banner.offline'))}${last ? ` ${esc(t('banner.showing'))} <b>${esc(last)}</b>.` : ''}`;
    if (next) {
      html += ` ${esc(t('banner.next'))}: <b>${esc(next.event.name)} – ${esc(t(`sessionKey.${next.session.key}`))}</b> ${esc(t('banner.in'))} <span data-countdown="${Date.parse(next.session.start)}"></span>.`;
    }
    if (app.config?.demoEnabled !== false) html += ` <a href="/?demo=1">${esc(t('banner.tryDemo'))}</a>`;
  }
  if (el._html !== html) {
    el._html = html;
    el.innerHTML = html;
    el.className = cls;
    el.hidden = !html;
    tickCountdowns(el);
  }
}

function renderTabs() {
  const html = TABS.map(([id, key]) => `<a href="#/${id}" class="tab${app.view === id ? ' on' : ''}">${esc(t(key))}</a>`).join('');
  const el = $('#tabs');
  if (el._html !== html) el.innerHTML = el._html = html;
}

function towerTitle(ctx) {
  const part = Number(ctx.state.TimingData?.SessionPart) || 0;
  const label = t('tower.title');
  if (ctx.quali && part) return `${label} · ${ctx.kind === 'sq' ? 'SQ' : 'Q'}${part}`;
  return label;
}

function renderTowerTools(ctx) {
  const el = $('#towerTools');
  const html = `<div class="seg small gap-toggle"><button type="button" data-gap="leader" class="${ctx.prefs.gapMode === 'leader' ? 'on' : ''}">${esc(t('settings.gapLeader'))}</button><button type="button" data-gap="interval" class="${ctx.prefs.gapMode === 'interval' ? 'on' : ''}">${esc(t('settings.gapInterval'))}</button></div>`;
  if (el._html !== html) el.innerHTML = el._html = html;
}

function renderFilters() {
  const mk = (id, value, opts) => {
    const el = $(id);
    const html = opts.map(([v, k]) => `<button type="button" data-filter="${v}" class="${value === v ? 'on' : ''}">${esc(t(k))}</button>`).join('');
    if (el._html !== html) el.innerHTML = el._html = html;
  };
  mk('#rcFilter', app.rcFilter, [
    ['all', 'filter.all'],
    ['mine', 'filter.mine'],
    ['flags', 'filter.flags'],
  ]);
}

function renderFooter() {
  const c = app.config;
  const html = `<span>Formel 1 Live${c?.version ? ` v${esc(c.version)}` : ''}${c?.commit ? ` (${esc(c.commit)})` : ''}</span><span>${esc(t('footer.data'))}</span><span>${esc(t('footer.disclaimer'))}</span>${
    c?.repoUrl ? `<a href="${esc(c.repoUrl)}" target="_blank" rel="noopener">GitHub</a>` : ''
  }`;
  const el = $('#footer');
  if (el._html !== html) el.innerHTML = el._html = html;
}

function applyStaticText() {
  document.documentElement.lang = lang();
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
}

function render() {
  const ctx = buildCtx();
  renderHeader(ctx);
  renderBanner(ctx);
  renderTabs();
  renderFooter();
  trackMap.setContext(ctx);
  switch (app.view) {
    case 'live':
      setText('#towerTitle', towerTitle(ctx));
      renderTowerTools(ctx);
      renderTower($('#tower'), ctx);
      renderMineSummary($('#liveMine'), ctx);
      renderRaceControl($('#liveRc'), ctx, { limit: 8 });
      renderRadioNav($('#liveRadioNav'), ctx, { compact: true });
      renderRadio($('#liveRadio'), ctx, { limit: 6, team: radioTeam(ctx) });
      break;
    case 'hold':
      renderMyTeam($('#myteam'), ctx);
      break;
    case 'strategi':
      renderStrategy($('#strategy'), ctx);
      break;
    case 'beskeder':
      renderFilters();
      renderRaceControl($('#allRc'), ctx, { filter: app.rcFilter });
      renderRadioNav($('#radioNav'), ctx);
      renderRadio($('#allRadio'), ctx, { team: radioTeam(ctx) });
      break;
    case 'kalender':
      renderSchedule($('#schedule'), ctx);
      break;
    case 'stilling':
      renderStandings($('#standings'), ctx);
      break;
    default:
      break;
  }
  if ($('#driverDialog').open) renderDriverDialog($('#driverDialog'), ctx);
}

// ---------- routing ----------
function route() {
  const v = location.hash.replace(/^#\/?/, '') || 'live';
  app.view = TABS.some(([id]) => id === v) ? v : 'live';
  for (const s of document.querySelectorAll('.view')) s.hidden = s.dataset.view !== app.view;
  if (app.view === 'kalender' && !app.schedule) loadSchedule();
  if (app.view === 'stilling' && !app.standings) loadStandings();
  window.scrollTo({ top: 0 });
  render();
}

// ---------- data from our API ----------
async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

async function loadSchedule() {
  try {
    app.schedule = await getJson('/api/schedule');
    app.scheduleError = false;
  } catch {
    app.scheduleError = true;
  }
  scheduleRender();
}

async function loadStandings() {
  try {
    app.standings = await getJson('/api/standings');
    app.standingsError = false;
  } catch {
    app.standingsError = true;
  }
  scheduleRender();
}

async function loadConfig() {
  try {
    app.config = await getJson('/api/config');
  } catch {
    app.config = null;
  }
  scheduleRender();
}

// ---------- radio ----------
function playRadio(src) {
  if (!src) return;
  if (app.playing === src && !audio.paused) {
    audio.pause();
    return;
  }
  audio.src = src;
  app.playing = src;
  audio.play().catch(() => {
    app.playing = '';
    toast({ title: t('radio.playError') });
    scheduleRender();
  });
  scheduleRender();
}
audio.addEventListener('pause', () => {
  app.playing = '';
  scheduleRender();
});
audio.addEventListener('ended', () => {
  app.playing = '';
  scheduleRender();
});

// ---------- misc ----------
function downloadIcs() {
  if (!app.schedule) return;
  const blob = new Blob([buildIcs(app.schedule)], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `formel1-${app.schedule.season}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function maybePromptTeam() {
  const p = getPrefs();
  if (p.team || p.teamPrompted) return;
  setPrefs({ teamPrompted: true });
  actions.openTeamPicker(true);
}

document.addEventListener('click', (e) => {
  const play = e.target.closest('.play[data-src]');
  if (play) {
    playRadio(play.dataset.src);
    return;
  }
  const act = e.target.closest('[data-action]');
  if (act) {
    if (act.dataset.action === 'pick-team') actions.openTeamPicker();
    if (act.dataset.action === 'ics') downloadIcs();
    return;
  }
  const fav = e.target.closest('[data-follow]');
  if (fav && !fav.closest('#tower')) {
    toggleFollow(fav.dataset.follow);
    return;
  }
  const drv = e.target.closest('[data-driver]');
  if (drv) {
    actions.openDriver(drv.dataset.driver);
    return;
  }
  const gap = e.target.closest('[data-gap]');
  if (gap) {
    setPrefs({ gapMode: gap.dataset.gap });
    return;
  }
  const radioBtn = e.target.closest('[data-radio-team]');
  if (radioBtn) {
    app.radioTeam = radioBtn.dataset.radioTeam;
    render();
    return;
  }
  const filter = e.target.closest('[data-filter]');
  if (filter) {
    app.rcFilter = filter.dataset.filter;
    render();
    return;
  }
  const pop = $('#delayPop');
  if (!pop.hidden && !e.target.closest('#delayPop') && !e.target.closest('#delayBtn')) pop.hidden = true;
});

$('#teamBtn').addEventListener('click', () => actions.openTeamPicker());
$('#settingsBtn').addEventListener('click', () => actions.openSettings());
$('#delayBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDelayPop($('#delayPop'), $('#delayBtn'), buildCtx(), (patch) => setPrefs(patch));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#delayPop').hidden = true;
});

onPrefs((p, patch) => {
  // A new favourite team: the radio lists follow it again.
  if ('team' in patch) app.radioTeam = null;
  if ('lang' in patch) {
    setLang(p.lang);
    applyStaticText();
  }
  render();
});

window.addEventListener('hashchange', route);

// Clocks and countdowns tick every second.
setInterval(() => {
  if (document.hidden) return;
  renderHeader(buildCtx());
  tickCountdowns(document);
}, 1000);

// Refresh schedule and standings now and then.
setInterval(loadSchedule, 30 * 60_000);
setInterval(loadStandings, 10 * 60_000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

applyStaticText();
route();
loadConfig();
loadSchedule();
loadStandings();
conn.start();
