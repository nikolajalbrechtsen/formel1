// Tyre strategy chart and lap-by-lap position chart.
import { list } from '../merge.js';
import { esc, compound, tyreName, COMPOUNDS } from '../format.js';
import { t } from '../i18n.js';

function legend() {
  return `<div class="legend">${Object.entries(COMPOUNDS)
    .map(([k, c]) => `<span><span class="tyre" style="--tc:${c.color}">${c.letter}</span>${esc(t(`tyre.${k.toLowerCase()}`))}</span>`)
    .join('')}</div>`;
}

function tyreChart(ctx) {
  const rows = ctx.rows;
  const stintLaps = (r) => r.stints.map((s) => Math.max(0, s.age - s.start));
  const maxDone = Math.max(1, ...rows.map((r) => stintLaps(r).reduce((a, b) => a + b, 0)));
  const total = Math.max(Number(ctx.state.LapCount?.TotalLaps) || 0, maxDone);
  const current = Number(ctx.state.LapCount?.CurrentLap) || 0;
  const marker = ctx.race && current ? `<div class="lap-marker" style="left:${((current / total) * 100).toFixed(2)}%"></div>` : '';
  const body = rows
    .map((r) => {
      const laps = stintLaps(r);
      const segs = r.stints
        .map((s, i) => {
          const c = compound(s.compound);
          const w = (laps[i] / total) * 100;
          if (w <= 0) return '';
          return `<span class="sseg${s.isNew === false ? ' used' : ''}" style="width:${w.toFixed(2)}%;--tc:${c.color}" title="${esc(tyreName(s.compound))} · ${laps[i]} ${esc(t('unit.laps'))}">${w > 4 ? `${c.letter} ${laps[i]}` : ''}</span>`;
        })
        .join('');
      const cls = ctx.watch.has(r.num) ? ' watched' : '';
      return `<div class="sc-row${cls}${r.retired ? ' out' : ''}"><div class="sc-label"><span class="sc-pos">${r.showPos ? r.pos : '–'}</span><span class="drv-chip" style="--tc:${r.color}">${esc(r.tla)}</span></div><div class="sc-track">${segs}${marker}</div></div>`;
    })
    .join('');
  return `<div class="card"><div class="card-head"><h2>${esc(t('strategy.tyres'))}</h2>${legend()}</div><div class="stint-chart">${body || `<div class="empty">${esc(t('common.noData'))}</div>`}</div></div>`;
}

function lapChart(ctx) {
  const series = ctx.state.LapSeries || {};
  const rows = ctx.rows.filter((r) => list(series[r.num]?.LapPosition).length > 1);
  if (!rows.length) return `<div class="card"><div class="card-head"><h2>${esc(t('strategy.positions'))}</h2></div><div class="empty">${esc(t('strategy.positionsEmpty'))}</div></div>`;
  const n = ctx.rows.length;
  const maxLap = Math.max(...rows.map((r) => list(series[r.num].LapPosition).length - 1), 1);
  const W = 1000;
  const rowH = 22;
  const padL = 44;
  const padR = 52;
  const padT = 14;
  const H = padT * 2 + (n - 1) * rowH;
  const x = (lap) => padL + (lap / maxLap) * (W - padL - padR);
  const y = (pos) => padT + (pos - 1) * rowH;
  const ordered = [...rows].sort((a, b) => Number(ctx.watch.has(a.num)) - Number(ctx.watch.has(b.num)));
  const lines = ordered
    .map((r) => {
      const lp = series[r.num].LapPosition;
      const pts = [];
      for (let i = 0; i <= maxLap; i++) {
        const v = Number(Array.isArray(lp) ? lp[i] : lp?.[i]);
        if (v > 0) pts.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
      }
      const lastPos = Number(list(lp).at(-1));
      const firstPos = Number(Array.isArray(lp) ? lp[0] : lp?.[0]);
      const w = ctx.watch.has(r.num);
      return `<g class="lc-line${w ? ' watched' : ''}"><polyline points="${pts.join(' ')}" stroke="${r.color}"/>${
        lastPos ? `<text x="${W - padR + 8}" y="${y(lastPos) + 4}" fill="${r.color}">${esc(r.tla)}</text>` : ''
      }${firstPos ? `<text x="${padL - 8}" y="${y(firstPos) + 4}" text-anchor="end" fill="${r.color}">${esc(r.tla)}</text>` : ''}</g>`;
    })
    .join('');
  const grid = [];
  const step = maxLap > 40 ? 10 : 5;
  for (let l = 0; l <= maxLap; l += step) grid.push(`<line x1="${x(l)}" y1="${padT - 6}" x2="${x(l)}" y2="${H - padT + 6}"/><text x="${x(l)}" y="${H}" text-anchor="middle">${l}</text>`);
  return `<div class="card"><div class="card-head"><h2>${esc(t('strategy.positions'))}</h2><span class="card-note">${esc(t('strategy.positionsNote'))}</span></div>
    <div class="lapchart"><svg viewBox="0 0 ${W} ${H + 12}" preserveAspectRatio="xMidYMid meet"><g class="lc-grid">${grid.join('')}</g>${lines}</svg></div></div>`;
}

export function renderStrategy(el, ctx) {
  const html = tyreChart(ctx) + lapChart(ctx);
  if (el._html !== html) el.innerHTML = el._html = html;
}
