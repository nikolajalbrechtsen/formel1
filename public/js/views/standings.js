// Championship standings, with live predictions while a race is running.
import { esc } from '../format.js';
import { t } from '../i18n.js';
import { staticTeam, teamIdFor } from '../teams.js';

function colorFor(ctx, teamId) {
  for (const d of Object.values(ctx.state.DriverList || {})) {
    if (d?.TeamName && teamIdFor(d.TeamName) === teamId && d.TeamColour) return `#${d.TeamColour}`;
  }
  return staticTeam(teamId)?.color || '#888888';
}

export function renderStandings(el, ctx) {
  const s = ctx.standings;
  if (!s) {
    el.innerHTML = `<div class="card empty">${esc(ctx.standingsError ? t('common.loadError') : t('common.loading'))}</div>`;
    return;
  }
  const pred = ctx.state.ChampionshipPrediction;
  const predDrivers = pred?.Drivers || {};
  const predTeams = Object.values(pred?.Teams || {});
  const hasPred = Object.keys(predDrivers).length > 0;
  const numByCode = new Map(Object.entries(ctx.state.DriverList || {}).map(([n, d]) => [d?.Tla, n]));

  const drivers = s.drivers
    .map((d) => {
      const id = teamIdFor(d.teamId);
      const num = numByCode.get(d.code) || d.number;
      const p = predDrivers[num];
      const cls = [id === ctx.prefs.team ? 'mine' : '', ctx.followed.has(String(num)) ? 'fav' : ''].join(' ');
      return `<tr class="${cls}"><td class="num">${d.pos ?? '–'}</td><td><span class="bar" style="background:${colorFor(ctx, id)}"></span><b>${esc(d.code)}</b> <span class="muted">${esc(d.first)}</span> ${esc(d.last)}</td><td class="muted hide-sm">${esc(d.team)}</td><td class="num">${d.wins || ''}</td><td class="num"><b>${d.points}</b></td>${
        hasPred ? `<td class="num live-col">${p ? `P${esc(p.PredictedPosition)} · ${esc(p.PredictedPoints)}` : ''}</td>` : ''
      }</tr>`;
    })
    .join('');
  const teams = s.constructors
    .map((c) => {
      const id = teamIdFor(c.teamId);
      const p = predTeams.find((x) => teamIdFor(x.TeamName) === id);
      return `<tr class="${id === ctx.prefs.team ? 'mine' : ''}"><td class="num">${c.pos ?? '–'}</td><td><span class="bar" style="background:${colorFor(ctx, id)}"></span>${esc(c.name)}</td><td class="num">${c.wins || ''}</td><td class="num"><b>${c.points}</b></td>${
        hasPred ? `<td class="num live-col">${p ? `P${esc(p.PredictedPosition)} · ${esc(p.PredictedPoints)}` : ''}</td>` : ''
      }</tr>`;
    })
    .join('');
  const liveHead = hasPred ? `<th class="num live-col">${esc(t('standings.live'))}</th>` : '';
  const html = `<div class="two-col">
    <div class="card"><div class="card-head"><h2>${esc(t('standings.drivers'))} ${s.season}</h2><span class="card-note">${esc(t('standings.after'))} ${s.round}</span></div>
      <table class="table"><thead><tr><th class="num">#</th><th>${esc(t('standings.driver'))}</th><th class="hide-sm">${esc(t('standings.team'))}</th><th class="num">${esc(t('standings.wins'))}</th><th class="num">${esc(t('standings.points'))}</th>${liveHead}</tr></thead><tbody>${drivers}</tbody></table></div>
    <div class="card"><div class="card-head"><h2>${esc(t('standings.constructors'))} ${s.season}</h2></div>
      <table class="table"><thead><tr><th class="num">#</th><th>${esc(t('standings.team'))}</th><th class="num">${esc(t('standings.wins'))}</th><th class="num">${esc(t('standings.points'))}</th>${liveHead}</tr></thead><tbody>${teams}</tbody></table></div>
  </div>`;
  if (el._html !== html) el.innerHTML = el._html = html;
}
