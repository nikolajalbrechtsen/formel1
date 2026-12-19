// Race control messages and team radio lists.
import { list, parseUtc } from '../merge.js';
import { esc, fmtTime } from '../format.js';
import { t } from '../i18n.js';
import { icons } from '../icons.js';
import { mentionsDriver } from '../derive.js';
import { teamList } from '../teams.js';

const FLAG_COLORS = {
  GREEN: '#2fd36e',
  CLEAR: '#2fd36e',
  YELLOW: '#ffd23f',
  'DOUBLE YELLOW': '#ffd23f',
  RED: '#ff3b3b',
  BLUE: '#2f8fff',
  BLACK: '#111111',
};

export function rcIcon(m) {
  if (m.Category === 'Flag' && m.Flag) {
    if (m.Flag === 'CHEQUERED') return '<span class="rc-flag chequered"></span>';
    if (m.Flag === 'BLACK AND WHITE') return '<span class="rc-flag bw"></span>';
    if (m.Flag === 'DOUBLE YELLOW') return '<span class="rc-flag double" style="--fc:#ffd23f"></span>';
    return `<span class="rc-flag" style="--fc:${FLAG_COLORS[m.Flag] || '#8a93a6'}"></span>`;
  }
  if (m.Category === 'SafetyCar') return `<span class="rc-sc">${m.Mode === 'VSC' ? 'VSC' : 'SC'}</span>`;
  if (m.Category === 'Drs') return '<span class="rc-sc drs">DRS</span>';
  return '<span class="rc-dot"></span>';
}

export function rcItemHtml(m, ctx) {
  const mine = mentionsDriver(m, ctx.watch);
  const ts = parseUtc(m.Utc);
  return `<div class="rc-item${mine ? ' mine' : ''}">${rcIcon(m)}<div class="rc-body"><div class="rc-meta">${fmtTime(ts, true)}${
    m.Lap ? ` · ${esc(t('unit.lap'))} ${m.Lap}` : ''
  }</div><div class="rc-msg">${esc(m.Message)}</div></div></div>`;
}

export function renderRaceControl(el, ctx, { limit = 0, filter = 'all', nums = null } = {}) {
  const msgs = list(ctx.state.RaceControlMessages?.Messages);
  const set = nums || ctx.watch;
  const key = `${ctx.stateId}|${msgs.length}|${filter}|${limit}|${ctx.lang}|${[...set].join(',')}`;
  if (el._key === key) return;
  el._key = key;
  let items = [...msgs].reverse();
  if (filter === 'mine') items = items.filter((m) => mentionsDriver(m, set));
  else if (filter === 'flags') items = items.filter((m) => m.Category === 'Flag' || m.Category === 'SafetyCar');
  if (limit) items = items.slice(0, limit);
  el.innerHTML = items.length
    ? items.map((m) => rcItemHtml(m, ctx)).join('')
    : `<div class="empty">${esc(t(filter === 'mine' ? 'rc.noneMine' : 'rc.none'))}</div>`;
}

export function radioUrl(state, capture) {
  const base = state.SessionInfo?.Path || '';
  if (!capture?.Path || !base) return '';
  return `https://livetiming.formula1.com/static/${base}${capture.Path}`;
}

// Which team's radio to show: an explicit pick in the team nav, else the
// user's team, else everyone.
export function radioTeam(ctx) {
  return ctx.radioTeam || ctx.prefs.team || 'all';
}

function teamByNum(ctx) {
  return new Map(ctx.rows.map((r) => [String(r.num), r.teamId]));
}

// Team nav above a radio list. compact: team codes only (narrow sidebar).
export function renderRadioNav(el, ctx, { compact = false } = {}) {
  const sel = radioTeam(ctx);
  const caps = list(ctx.state.TeamRadio?.Captures);
  const byNum = teamByNum(ctx);
  const counts = new Map();
  for (const c of caps) {
    const id = byNum.get(String(c.RacingNumber));
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const teams = teamList(ctx.state, ctx.standings);
  const own = teams.find((tm) => tm.id === ctx.prefs.team);
  const btn = (id, label, title, n, color, star) =>
    `<button type="button" data-radio-team="${esc(id)}" class="${sel === id ? 'on' : ''}${n ? '' : ' zero'}" title="${esc(title)}" aria-pressed="${sel === id}"${
      color ? ` style="--tc:${esc(color)}"` : ''
    }>${color ? '<span class="team-dot"></span>' : ''}${star ? icons.star(11) : ''}${esc(label)}${compact ? '' : `<b>${n}</b>`}</button>`;
  const teamBtn = (tm) => {
    const n = counts.get(tm.id) || 0;
    return btn(tm.id, compact ? tm.code : tm.name, `${tm.name} · ${t('radio.clips', { n })}`, n, tm.color, tm === own);
  };
  const all = btn('all', t('filter.all'), `${t('filter.all')} · ${t('radio.clips', { n: caps.length })}`, caps.length, '', false);
  // The user's own team first, so it is visible without scrolling.
  const html = [own ? teamBtn(own) : '', all, ...teams.filter((tm) => tm !== own).map(teamBtn)].join('');
  if (el._html !== html) {
    el.innerHTML = el._html = html;
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', t('radio.teams'));
  }
}

// nums: only these drivers (driver dialog). team: a team id or 'all'.
export function renderRadio(el, ctx, { limit = 0, nums = null, team = 'all' } = {}) {
  const caps = list(ctx.state.TeamRadio?.Captures);
  const byNum = teamByNum(ctx);
  const key = `${ctx.stateId}|${caps.length}|${team}|${limit}|${ctx.lang}|${[...(nums || ctx.watch)].join(',')}|${ctx.playing || ''}|${byNum.size}`;
  if (el._key === key) return;
  el._key = key;
  let items = [...caps].reverse();
  if (nums) items = items.filter((c) => nums.has(String(c.RacingNumber)));
  else if (team !== 'all') items = items.filter((c) => byNum.get(String(c.RacingNumber)) === team);
  if (limit) items = items.slice(0, limit);
  if (!items.length) {
    const name = teamList(ctx.state, ctx.standings).find((tm) => tm.id === team)?.name;
    const msg = nums ? t('radio.noneMine') : team !== 'all' ? t('radio.noneTeam', { team: name || team }) : t('radio.none');
    el.innerHTML = `<div class="empty">${esc(msg)}</div>`;
    return;
  }
  const dl = ctx.state.DriverList || {};
  // Highlight your drivers only in the mixed list; a single-team list needs no highlight.
  const highlight = !nums && team === 'all';
  el.innerHTML = items
    .map((c) => {
      const d = dl[c.RacingNumber] || {};
      const url = radioUrl(ctx.state, c);
      const playing = url && ctx.playing === url;
      const mine = highlight && ctx.watch.has(String(c.RacingNumber));
      return `<div class="radio-item${mine ? ' mine' : ''}">
        <button type="button" class="play${playing ? ' playing' : ''}" data-src="${esc(url)}" aria-label="${esc(t('radio.play'))}">${playing ? icons.pause(14) : icons.play(14)}</button>
        <span class="drv-chip" style="--tc:#${esc(d.TeamColour || '888888')}">${esc(d.Tla || c.RacingNumber)}</span>
        <span class="radio-name">${esc(d.FullName || d.BroadcastName || '')}</span>
        <span class="radio-time">${fmtTime(parseUtc(c.Utc), true)}</span>
      </div>`;
    })
    .join('');
}
