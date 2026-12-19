// Live timing tower. Rows are absolutely positioned and slide when positions change.
import { esc, fmtGap, parseGap, tyreHtml } from '../format.js';
import { t } from '../i18n.js';
import { icons } from '../icons.js';
import { dangerFrom } from '../derive.js';

const RACE_COLS = ['pos', 'drv', 'gap', 'int', 'last', 'best', 's1', 's2', 's3', 'tyre', 'pits', 'delta'];
const TIMED_COLS = ['pos', 'drv', 'best', 'gap', 'int', 'last', 's1', 's2', 's3', 'tyre', 'laps'];

const HEAD = {
  pos: 'tower.pos',
  drv: 'tower.driver',
  gap: 'tower.gap',
  int: 'tower.interval',
  last: 'tower.last',
  best: 'tower.best',
  s1: 'S1',
  s2: 'S2',
  s3: 'S3',
  tyre: 'tower.tyre',
  pits: 'tower.pits',
  delta: 'tower.delta',
  laps: 'tower.laps',
};

function timeClass(o) {
  if (!o) return '';
  if (o.OverallFastest) return 'purple';
  if (o.PersonalFastest) return 'green';
  return '';
}

function sectorCell(s) {
  if (s?.Value) return `<span class="${timeClass(s)}">${esc(s.Value)}</span>`;
  if (s?.PreviousValue) return `<span class="dim">${esc(s.PreviousValue)}</span>`;
  return '';
}

function badge(r) {
  if (r.retired) return `<span class="badge b-out">${t('badge.out')}</span>`;
  if (r.stopped) return `<span class="badge b-out">${t('badge.stopped')}</span>`;
  if (r.inPit) return `<span class="badge b-pit">${t('badge.pit')}</span>`;
  if (r.pitOut) return `<span class="badge b-pitout">${t('badge.pitOut')}</span>`;
  if (r.knockedOut) return `<span class="badge b-ko">${t('badge.ko')}</span>`;
  return '';
}

function cell(col, r, ctx) {
  switch (col) {
    case 'pos':
      return r.showPos ? String(r.pos) : '–';
    case 'drv':
      return `<span class="bar" style="background:${r.color}"></span><span class="tla">${esc(r.tla)}</span><span class="dname">${esc(r.lastName)}</span>${badge(r)}<button type="button" class="star${ctx.followed.has(r.num) ? ' on' : ''}" data-follow="${r.num}" title="${esc(t('tower.follow'))}">${icons.star(13)}</button>`;
    case 'gap':
      if (r.pos === 1) return ctx.race ? `<span class="muted">${t('tower.leader')}</span>` : '';
      return fmtGap(r.gap);
    case 'int': {
      if (r.pos === 1) return '';
      const g = parseGap(r.interval);
      const txt = fmtGap(r.interval);
      if (!txt) return '';
      const cls = [g.sec !== undefined && g.sec < 1 && ctx.race ? 'close' : '', r.catching && ctx.race ? 'catch' : ''].join(' ');
      return `<span class="${cls}">${txt}</span>`;
    }
    case 'last':
      return r.last?.Value ? `<span class="${timeClass(r.last)}">${esc(r.last.Value)}</span>` : '';
    case 'best':
      return r.best?.Value ? esc(r.best.Value) : '';
    case 's1':
      return sectorCell(r.sectors[0]);
    case 's2':
      return sectorCell(r.sectors[1]);
    case 's3':
      return sectorCell(r.sectors[2]);
    case 'tyre':
      return tyreHtml(r.stint);
    case 'pits':
      return r.pits ? String(r.pits) : '';
    case 'laps':
      return r.laps ?? '';
    case 'delta': {
      if (!r.grid || r.retired || !r.showPos) return '';
      const d = r.grid - r.pos;
      if (d > 0) return `<span class="gain">▲${d}</span>`;
      if (d < 0) return `<span class="loss">▼${-d}</span>`;
      return '<span class="dim">–</span>';
    }
    default:
      return '';
  }
}

export function renderTower(el, ctx) {
  const cols = ctx.race ? RACE_COLS : TIMED_COLS;
  const layout = ctx.race ? 'cols-race' : 'cols-timed';
  if (!el._init) {
    el._init = true;
    el._rows = new Map();
    el._pos = new Map();
    el.innerHTML = '<div class="thead"></div><div class="tbody"></div>';
    el.addEventListener('click', (e) => {
      const fav = e.target.closest('[data-follow]');
      if (fav) {
        e.stopPropagation();
        el._ctx.actions.toggleFollow(fav.dataset.follow);
        return;
      }
      const tog = e.target.closest('[data-toggle-gap]');
      if (tog) {
        el._ctx.actions.toggleGapMode();
        return;
      }
      const row = e.target.closest('.tr[data-num]');
      if (row) el._ctx.actions.openDriver(row.dataset.num);
    });
  }
  el._ctx = ctx;
  el.className = `tower ${layout} gm-${ctx.prefs.gapMode}`;

  const headKey = `${layout}|${ctx.lang}`;
  const head = el.firstChild;
  if (head._key !== headKey) {
    head._key = headKey;
    head.innerHTML = `<div class="tr th">${cols
      .map((c) => {
        const label = HEAD[c].startsWith('tower.') ? t(HEAD[c]) : HEAD[c];
        const toggle = c === 'gap' || c === 'int' ? ' data-toggle-gap' : '';
        return `<div class="c c-${c}"${toggle}>${esc(label)}</div>`;
      })
      .join('')}</div>`;
  }

  const body = el.lastChild;
  const rows = ctx.rows;
  body.style.setProperty('--n', String(rows.length));
  const danger = ctx.quali ? dangerFrom(ctx.state) : Infinity;
  const seen = new Set();

  rows.forEach((r, i) => {
    seen.add(r.num);
    let row = el._rows.get(r.num);
    if (!row) {
      row = document.createElement('div');
      row.dataset.num = r.num;
      row.style.setProperty('--i', String(i));
      body.appendChild(row);
      el._rows.set(r.num, row);
    }
    row.style.setProperty('--i', String(i));
    row.style.setProperty('--tc', r.color);
    const classes = ['tr'];
    if (ctx.mine.has(r.num)) classes.push('mine');
    if (ctx.followed.has(r.num)) classes.push('fav');
    if (r.retired || r.stopped) classes.push('out');
    if (r.knockedOut) classes.push('ko');
    if (r.inPit) classes.push('pit');
    if (!r.knockedOut && r.pos >= danger) classes.push('danger');
    const prev = el._pos.get(r.num);
    if (prev && r.showPos && prev !== r.pos && ctx.race) {
      row._flash = prev > r.pos ? 'gain' : 'loss';
      clearTimeout(row._flashTimer);
      row._flashTimer = setTimeout(() => {
        row._flash = '';
        row.classList.remove('flash-gain', 'flash-loss');
      }, 2500);
    }
    if (r.showPos) el._pos.set(r.num, r.pos);
    if (row._flash) classes.push(`flash-${row._flash}`);
    const cls = classes.join(' ');
    if (row.className !== cls) row.className = cls;
    const html = cols.map((c) => `<div class="c c-${c}">${cell(c, r, ctx)}</div>`).join('');
    if (row._html !== html) {
      row._html = html;
      row.innerHTML = html;
    }
  });

  for (const [num, row] of el._rows) {
    if (!seen.has(num)) {
      row.remove();
      el._rows.delete(num);
    }
  }
}
