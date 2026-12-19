// "My team" page, the compact team card on the live page, and the driver detail.
import { list } from '../merge.js';
import { esc, fmtGap, parseGap, tyreHtml, tyreName, compound, hexToRgb } from '../format.js';
import { t } from '../i18n.js';
import { icons } from '../icons.js';
import { pitRejoin, trackStatus } from '../derive.js';
import { teamById, teamIdFor } from '../teams.js';
import { renderRaceControl, renderRadio } from './messages.js';

const SEG_CLASS = { 2048: 'y', 2049: 'g', 2051: 'p', 2064: 'pit', 2052: 'y' };

function segmentsHtml(sec) {
  const segs = list(sec?.Segments);
  if (!segs.length) return '';
  return `<div class="segs">${segs.map((s) => `<i class="${SEG_CLASS[s?.Status] || (s?.Status ? 'y' : '')}"></i>`).join('')}</div>`;
}

function sectorBox(sec, i, best) {
  const cls = sec?.OverallFastest ? 'purple' : sec?.PersonalFastest ? 'green' : '';
  const val = sec?.Value || '';
  const prev = !val && sec?.PreviousValue ? `<span class="dim">${esc(sec.PreviousValue)}</span>` : '';
  return `<div class="sector"><div class="sector-label">S${i + 1}</div><div class="sector-val ${cls}">${esc(val) || prev || '–'}</div>${segmentsHtml(sec)}${
    best?.Value ? `<div class="sector-best">${esc(t('driver.bestShort'))} ${esc(best.Value)}</div>` : ''
  }</div>`;
}

function stintBar(stints, totalLaps) {
  if (!stints.length) return '';
  const laps = stints.map((s) => Math.max(1, s.age - s.start));
  const total = Math.max(totalLaps || 0, laps.reduce((a, b) => a + b, 0));
  return `<div class="stint-bar">${stints
    .map((s, i) => {
      const c = compound(s.compound);
      return `<span style="width:${((laps[i] / total) * 100).toFixed(1)}%;--tc:${c.color}" title="${esc(tyreName(s.compound))}: ${laps[i]} ${esc(t('unit.laps'))}">${c.letter}${laps[i] >= 4 ? ` ${laps[i]}` : ''}</span>`;
    })
    .join('')}</div>`;
}

function trend(ctx, num) {
  const h = ctx.history.intervals.get(num);
  if (!h || h.length < 3) return null;
  const a = h[h.length - 1];
  const b = h[Math.max(0, h.length - 4)];
  if (a.lap === b.lap) return null;
  return (a.v - b.v) / (a.lap - b.lap);
}

function trendHtml(v, inverse = false) {
  if (v === null || !Number.isFinite(v) || Math.abs(v) < 0.05) return '';
  // For the car ahead: interval going down means we are closing in (good).
  const closing = inverse ? v > 0 : v < 0;
  const txt = `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} ${t('unit.perLap')}`;
  return `<span class="trend ${closing ? 'good' : 'bad'}">${closing ? '▼' : '▲'} ${esc(txt)}</span>`;
}

function pitLoss(ctx) {
  const pl = ctx.circuit?.pitLoss;
  const tr = trackStatus(ctx.state);
  const v = tr === '4' ? pl?.sc : tr === '6' || tr === '7' ? pl?.vsc : pl?.normal;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 22;
}

function battleHtml(r, ctx) {
  if (!ctx.race || r.retired) return '';
  const idx = ctx.rows.indexOf(r);
  const ahead = idx > 0 ? ctx.rows[idx - 1] : null;
  const behind = ctx.rows[idx + 1] && !ctx.rows[idx + 1].retired ? ctx.rows[idx + 1] : null;
  const aheadGap = parseGap(r.interval);
  const behindGap = behind ? parseGap(behind.interval) : {};
  const fmt = (g, raw) => (g.sec !== undefined ? `${g.sec.toFixed(3)} s` : fmtGap(raw) || '–');
  return `<div class="battle">
    <div class="battle-side">${ahead ? `<div class="battle-label">${esc(t('driver.ahead'))}</div><div><span class="drv-chip" style="--tc:${ahead.color}">${esc(ahead.tla)}</span> <b>${esc(fmt(aheadGap, r.interval))}</b></div>${trendHtml(trend(ctx, r.num))}` : `<div class="battle-label">${esc(t('driver.leading'))}</div>`}</div>
    <div class="battle-side">${behind ? `<div class="battle-label">${esc(t('driver.behind'))}</div><div><span class="drv-chip" style="--tc:${behind.color}">${esc(behind.tla)}</span> <b>${esc(fmt(behindGap, behind.interval))}</b></div>${trendHtml(trend(ctx, behind.num), true)}` : ''}</div>
  </div>`;
}

function pitWindowHtml(r, ctx) {
  if (!ctx.race || r.retired || r.inPit || ctx.phase === 'offline' || ctx.phase === 'finished') return '';
  const loss = pitLoss(ctx);
  const res = pitRejoin(ctx.rows, r.num, loss);
  if (!res) return '';
  const parts = [];
  if (res.behind) parts.push(`${t('driver.aheadOf')} <span class="drv-chip" style="--tc:${res.behind.row.color}">${esc(res.behind.row.tla)}</span> ${res.behind.gap.toFixed(1)} s`);
  if (res.ahead) parts.push(`${t('driver.behindOf')} <span class="drv-chip" style="--tc:${res.ahead.row.color}">${esc(res.ahead.row.tla)}</span> ${res.ahead.gap.toFixed(1)} s`);
  return `<div class="pitwin"><div class="battle-label">${esc(t('driver.pitNow'))} <span class="muted">(${esc(t('driver.pitLoss'))} ≈ ${loss.toFixed(0)} s)</span></div><div><b>P${res.pos}</b> · ${parts.join(' · ')}</div></div>`;
}

function pitStopsHtml(r, ctx) {
  const stops = ctx.history.pits.get(r.num) || [];
  if (!stops.length && !r.pits) return '';
  const items = stops.map((s) => `<span class="pill">${esc(t('unit.lap'))} ${esc(s.lap)} · ${esc(s.duration)} s</span>`).join('');
  return `<div class="kv"><span>${esc(t('driver.pitStops'))}</span><b>${r.pits || stops.length}</b></div>${items ? `<div class="pills">${items}</div>` : ''}`;
}

function championshipHtml(r, ctx) {
  const pred = ctx.state.ChampionshipPrediction?.Drivers?.[r.num];
  const st = ctx.standings?.drivers?.find((d) => d.code === r.tla || String(d.number) === r.num);
  if (pred && Number.isFinite(Number(pred.PredictedPoints))) {
    return `<div class="kv"><span>${esc(t('driver.wdcLive'))}</span><b>P${esc(pred.PredictedPosition ?? '–')} · ${esc(pred.PredictedPoints)} ${esc(t('unit.pts'))}</b></div>`;
  }
  if (st) return `<div class="kv"><span>${esc(t('driver.wdc'))}</span><b>P${esc(st.pos ?? '–')} · ${esc(st.points)} ${esc(t('unit.pts'))}</b></div>`;
  return '';
}

export function driverDetailHtml(r, ctx, { full = true } = {}) {
  const posTxt = r.showPos ? `P${r.pos}` : '–';
  const delta = ctx.race && r.grid && r.showPos && !r.retired ? r.grid - r.pos : null;
  const deltaHtml = delta ? `<span class="${delta > 0 ? 'gain' : 'loss'}">${delta > 0 ? '▲' : '▼'}${Math.abs(delta)}</span>` : '';
  const status = r.retired ? t('badge.out') : r.stopped ? t('badge.stopped') : r.inPit ? t('badge.pit') : r.pitOut ? t('badge.pitOut') : r.knockedOut ? t('badge.ko') : '';
  const gapTxt = r.pos === 1 ? t('tower.leader') : fmtGap(r.gap) || '–';
  const st = r.speeds?.ST?.Value;
  return `<div class="dcard" style="--tc:${r.color};--tc-rgb:${hexToRgb(r.color)}">
    <div class="dcard-head">
      ${r.headshot ? `<img class="headshot" src="${esc(r.headshot)}" alt="" loading="lazy">` : `<div class="headshot ph">${esc(r.num)}</div>`}
      <div class="dcard-id">
        <div class="dcard-name">${esc(r.firstName)} <b>${esc(r.lastName)}</b></div>
        <div class="dcard-team">#${esc(r.num)} · ${esc(r.team)}${status ? ` · <span class="badge b-pit">${esc(status)}</span>` : ''}</div>
      </div>
      <div class="dcard-pos">${esc(posTxt)}${deltaHtml}</div>
      <button type="button" class="star big${ctx.followed.has(r.num) ? ' on' : ''}" data-follow="${r.num}" title="${esc(t('tower.follow'))}">${icons.star(18)}</button>
    </div>
    <div class="dcard-grid">
      <div class="kv"><span>${esc(ctx.race ? t('tower.gap') : t('driver.gapFastest'))}</span><b>${esc(gapTxt)}</b></div>
      <div class="kv"><span>${esc(t('tower.last'))}</span><b class="${r.last?.OverallFastest ? 'purple' : r.last?.PersonalFastest ? 'green' : ''}">${esc(r.last?.Value || '–')}</b></div>
      <div class="kv"><span>${esc(t('tower.best'))}</span><b>${esc(r.best?.Value || '–')}</b></div>
      <div class="kv"><span>${esc(t('tower.laps'))}</span><b>${esc(r.laps ?? '–')}</b></div>
      <div class="kv"><span>${esc(t('tower.tyre'))}</span><b>${tyreHtml(r.stint) || '–'}</b></div>
      ${st ? `<div class="kv"><span>${esc(t('driver.speedTrap'))}</span><b>${esc(st)} km/t</b></div>` : ''}
      ${r.grid && ctx.race ? `<div class="kv"><span>${esc(t('driver.grid'))}</span><b>P${r.grid}</b></div>` : ''}
      ${championshipHtml(r, ctx)}
    </div>
    ${battleHtml(r, ctx)}
    ${pitWindowHtml(r, ctx)}
    <div class="sectors">${r.sectors.map((s, i) => sectorBox(s, i, full ? r.bestSectors[i] : null)).join('')}</div>
    ${r.stints.length ? `<div class="block-label">${esc(t('driver.stints'))}</div>${stintBar(r.stints, ctx.state.LapCount?.TotalLaps)}` : ''}
    ${full ? pitStopsHtml(r, ctx) : ''}
  </div>`;
}

function teamHeader(team, ctx) {
  const st = ctx.standings?.constructors?.find((c) => teamIdFor(c.teamId) === team.id);
  const predTeams = ctx.state.ChampionshipPrediction?.Teams || {};
  const pred = Object.values(predTeams).find((p) => teamIdFor(p.TeamName) === team.id);
  const bits = [];
  if (st) bits.push(`${t('team.wcc')}: <b>P${st.pos ?? '–'}</b> · ${st.points} ${t('unit.pts')}`);
  if (pred) bits.push(`${t('team.wccLive')}: <b>P${esc(pred.PredictedPosition)}</b> · ${esc(pred.PredictedPoints)} ${t('unit.pts')}`);
  return `<div class="team-hero" style="--tc:${team.color};--tc-rgb:${hexToRgb(team.color)}">
    <div><div class="team-hero-label">${esc(t('team.myTeam'))}</div><div class="team-hero-name">${esc(team.name)}</div>${bits.length ? `<div class="team-hero-meta">${bits.join(' &nbsp;·&nbsp; ')}</div>` : ''}</div>
    <button type="button" class="btn ghost" data-action="pick-team">${esc(t('team.change'))}</button>
  </div>`;
}

function noTeamHtml() {
  return `<div class="card cta"><h2>${esc(t('team.pickTitle'))}</h2><p>${esc(t('team.pickText'))}</p><button type="button" class="btn primary" data-action="pick-team">${esc(t('team.pick'))}</button></div>`;
}

export function renderMyTeam(el, ctx) {
  if (!el._init) {
    el._init = true;
    el.innerHTML = '<div class="mt-head"></div><div class="mt-drivers"></div><div class="mt-follow"></div><div class="two-col mt-msgs"><div class="card"><div class="card-head"><h2 class="mt-rc-title"></h2></div><div class="rc-list mt-rc"></div></div><div class="card"><div class="card-head"><h2 class="mt-radio-title"></h2></div><div class="radio-list mt-radio"></div></div></div>';
  }
  const team = teamById(ctx.state, ctx.standings, ctx.prefs.team);
  const head = el.querySelector('.mt-head');
  const drivers = el.querySelector('.mt-drivers');
  const follow = el.querySelector('.mt-follow');
  const msgs = el.querySelector('.mt-msgs');
  if (!team) {
    head.innerHTML = noTeamHtml();
    drivers.innerHTML = '';
  } else {
    const h = teamHeader(team, ctx);
    if (head._html !== h) head.innerHTML = head._html = h;
    const mine = ctx.rows.filter((r) => r.teamId === team.id);
    const html = mine.length
      ? `<div class="dgrid">${mine.map((r) => driverDetailHtml(r, ctx)).join('')}</div>`
      : `<div class="card empty">${esc(t('team.noDrivers'))}</div>`;
    if (drivers._html !== html) drivers.innerHTML = drivers._html = html;
  }
  const extra = ctx.rows.filter((r) => ctx.followed.has(r.num) && r.teamId !== ctx.prefs.team);
  const fh = extra.length
    ? `<h2 class="section-title">${esc(t('team.following'))}</h2><div class="dgrid">${extra.map((r) => driverDetailHtml(r, ctx)).join('')}</div>`
    : '';
  if (follow._html !== fh) follow.innerHTML = follow._html = fh;
  msgs.hidden = !ctx.watch.size;
  el.querySelector('.mt-rc-title').textContent = t('team.rcMine');
  el.querySelector('.mt-radio-title').textContent = t('team.radioMine');
  renderRaceControl(el.querySelector('.mt-rc'), ctx, { filter: 'mine', limit: 30 });
  renderRadio(el.querySelector('.mt-radio'), ctx, { filter: 'mine', limit: 30 });
}

// Compact version for the live page sidebar.
export function renderMineSummary(el, ctx) {
  const team = teamById(ctx.state, ctx.standings, ctx.prefs.team);
  let html;
  if (!team) {
    html = `<div class="card-head"><h2>${esc(t('team.myTeam'))}</h2></div><div class="cta-small"><p>${esc(t('team.pickText'))}</p><button type="button" class="btn primary" data-action="pick-team">${esc(t('team.pick'))}</button></div>`;
  } else {
    const rows = ctx.rows.filter((r) => r.teamId === team.id || ctx.followed.has(r.num));
    const items = rows
      .map((r) => {
        const gap = r.pos === 1 ? t('tower.leader') : ctx.race ? fmtGap(r.interval) || fmtGap(r.gap) : fmtGap(r.gap);
        const status = r.retired ? t('badge.out') : r.inPit ? t('badge.pit') : '';
        return `<button type="button" class="mini-driver" data-driver="${r.num}" style="--tc:${r.color}">
          <span class="mini-pos">${r.showPos ? `P${r.pos}` : '–'}</span>
          <span class="mini-name"><b>${esc(r.tla)}</b> ${esc(r.lastName)}${status ? ` <span class="badge b-pit">${esc(status)}</span>` : ''}</span>
          <span class="mini-gap">${esc(gap || '')}</span>
          <span class="mini-tyre">${tyreHtml(r.stint)}</span>
          <span class="mini-last ${r.last?.OverallFastest ? 'purple' : r.last?.PersonalFastest ? 'green' : ''}">${esc(r.last?.Value || '')}</span>
        </button>`;
      })
      .join('');
    html = `<div class="card-head"><h2><span class="team-dot" style="background:${team.color}"></span>${esc(team.name)}</h2><a class="card-link" href="#/hold">${esc(t('common.details'))}</a></div><div class="mini-list">${items || `<div class="empty">${esc(t('team.noDrivers'))}</div>`}</div>`;
  }
  if (el._html !== html) el.innerHTML = el._html = html;
}

