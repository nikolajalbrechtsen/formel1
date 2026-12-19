// Season calendar with countdown and .ics export.
import { esc, fmtCountdown, fmtDay, fmtTime, fmtDate } from '../format.js';
import { t } from '../i18n.js';
import { icons } from '../icons.js';

const MIN = 60_000;

export function sessionStatus(s, now) {
  const start = Date.parse(s.start);
  const end = start + s.minutes * MIN;
  if (now >= end) return 'past';
  if (now >= start) return 'live';
  return 'future';
}

export function nextSession(schedule, now) {
  if (!schedule?.events) return null;
  for (const e of schedule.events) {
    for (const s of e.sessions) {
      const st = sessionStatus(s, now);
      if (st !== 'past') return { event: e, session: s, status: st };
    }
  }
  return null;
}

function icsDate(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function buildIcs(schedule) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Formel 1 Live//DA', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:Formel 1 ${schedule.season}`];
  for (const e of schedule.events) {
    for (const s of e.sessions) {
      const start = Date.parse(s.start);
      lines.push(
        'BEGIN:VEVENT',
        `UID:f1-${schedule.season}-${e.round}-${s.key}@formel1-live`,
        `DTSTAMP:${icsDate(Date.now())}`,
        `DTSTART:${icsDate(start)}`,
        `DTEND:${icsDate(start + s.minutes * MIN)}`,
        `SUMMARY:F1 ${e.name} – ${t(`sessionKey.${s.key}`)}`,
        `LOCATION:${e.circuit}, ${e.locality}, ${e.country}`,
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function sessionList(e, now) {
  return `<ul class="sess-list">${e.sessions
    .map((s) => {
      const st = sessionStatus(s, now);
      const start = Date.parse(s.start);
      return `<li class="sess ${st}"><span class="sess-name">${esc(t(`sessionKey.${s.key}`))}</span><span class="sess-day">${esc(fmtDay(start))}</span><span class="sess-time">${s.tbc ? 'TBC' : esc(fmtTime(start))}</span>${
        st === 'live' ? `<span class="badge b-live">${esc(t('phase.live'))}</span>` : ''
      }</li>`;
    })
    .join('')}</ul>`;
}

export function renderSchedule(el, ctx) {
  const sch = ctx.schedule;
  if (!sch) {
    el.innerHTML = `<div class="card empty">${esc(ctx.scheduleError ? t('common.loadError') : t('common.loading'))}</div>`;
    return;
  }
  const now = Date.now();
  const next = nextSession(sch, now);
  let hero;
  if (next) {
    const start = Date.parse(next.session.start);
    hero = `<div class="card next-hero">
      <div class="next-label">${esc(next.status === 'live' ? t('schedule.nowLive') : t('schedule.next'))}</div>
      <div class="next-name">${esc(next.event.name)}</div>
      <div class="next-sub">${esc(next.event.circuit)} · ${esc(next.event.locality)}, ${esc(next.event.country)}</div>
      <div class="next-session">${esc(t(`sessionKey.${next.session.key}`))} · ${esc(fmtDay(start))} ${esc(fmtTime(start))}</div>
      <div class="countdown" data-countdown="${start}">${next.status === 'live' ? esc(t('phase.live')) : esc(fmtCountdown(start - now))}</div>
      ${sessionList(next.event, now)}
    </div>`;
  } else {
    hero = `<div class="card next-hero"><div class="next-label">${esc(t('schedule.seasonOver'))}</div><div class="next-sub">${esc(t('schedule.seasonOverText'))}</div></div>`;
  }
  const nextRound = next?.event.round;
  const cards = sch.events
    .map((e) => {
      const first = Date.parse(e.sessions[0]?.start);
      const last = Date.parse(e.sessions.at(-1)?.start);
      const past = e.sessions.every((s) => sessionStatus(s, now) === 'past');
      const cls = e.round === nextRound ? 'next' : past ? 'past' : '';
      return `<details class="event ${cls}"${e.round === nextRound ? ' open' : ''}>
        <summary><span class="ev-round">${e.round}</span><span class="ev-main"><span class="ev-name">${esc(e.name)}</span><span class="ev-loc">${esc(e.locality)}, ${esc(e.country)}</span></span><span class="ev-date">${esc(fmtDate(first))} – ${esc(fmtDate(last))}</span>${
          e.sprint ? '<span class="badge b-sprint">Sprint</span>' : ''
        }</summary>
        ${sessionList(e, now)}
      </details>`;
    })
    .join('');
  const html = `<div class="sched-grid">
    <div>${hero}</div>
    <div class="card">
      <div class="card-head"><h2>${esc(t('schedule.season'))} ${sch.season}</h2><button type="button" class="btn ghost small" data-action="ics">${icons.download(15)} ${esc(t('schedule.ics'))}</button></div>
      <p class="card-note pad">${esc(t('schedule.localTime'))}</p>
      <div class="events">${cards}</div>
    </div>
  </div>`;
  const key = `${sch.season}|${nextRound}|${next?.session.key}|${next?.status}|${ctx.lang}|${Math.floor(now / 60_000)}`;
  if (el._key !== key) {
    const open = [...el.querySelectorAll('details[open]')].map((d) => d.querySelector('.ev-round')?.textContent);
    el._key = key;
    el.innerHTML = html;
    if (open.length) {
      for (const d of el.querySelectorAll('details')) {
        if (open.includes(d.querySelector('.ev-round')?.textContent)) d.open = true;
      }
    }
  }
}

// Updates the countdown text every second without re-rendering.
export function tickCountdowns(root) {
  const now = Date.now();
  for (const el of root.querySelectorAll('[data-countdown]')) {
    const at = Number(el.dataset.countdown);
    el.textContent = at > now ? fmtCountdown(at - now) : t('phase.live');
  }
}
