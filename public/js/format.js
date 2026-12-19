// Formatting helpers.
import { t, lang } from './i18n.js';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// "1:27.949" -> 87.949, "27.9" -> 27.9
export function lapToSec(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const s = String(v).trim();
  const p = s.split(':');
  if (p.length === 3) return Number(p[0]) * 3600 + Number(p[1]) * 60 + Number(p[2]);
  if (p.length === 2) return Number(p[0]) * 60 + Number(p[1]);
  return Number(s);
}

export function secToLap(sec) {
  if (!Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(3);
  return m ? `${m}:${s.padStart(6, '0')}` : s;
}

// "+8.790" -> {sec: 8.79}, "1L" -> {laps: 1}, "" -> {}
export function parseGap(v) {
  if (v === null || v === undefined) return {};
  const s = String(v).trim();
  if (!s) return {};
  const lap = s.match(/^\+?(\d+)\s*L(AP)?S?$/i);
  if (lap) return { laps: Number(lap[1]) };
  if (/^LAP/i.test(s)) return { leader: true };
  const n = Number(s.replace('+', ''));
  return Number.isFinite(n) ? { sec: n } : {};
}

export function fmtGap(v) {
  const g = parseGap(v);
  if (g.laps) return `+${g.laps} ${t('unit.lapShort')}`;
  if (g.sec !== undefined) return `+${g.sec.toFixed(3)}`;
  return '';
}

export function hmsToSec(v) {
  if (!v) return NaN;
  const p = String(v).split(':').map(Number);
  if (p.some((x) => !Number.isFinite(x))) return NaN;
  return p.reduce((a, x) => a * 60 + x, 0);
}

export function fmtClock(sec) {
  if (!Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function fmtCountdown(ms) {
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return d ? `${d} ${t('unit.dayShort')} ${h}:${m}:${ss}` : `${h}:${m}:${ss}`;
}

function locale() {
  return lang() === 'en' ? 'en-GB' : 'da-DK';
}

export function fmtTime(ms, seconds = false) {
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }).format(ms);
}

export function fmtDay(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(ms);
}

export function fmtDate(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(ms);
}

export const COMPOUNDS = {
  SOFT: { letter: 'S', color: '#ff3b3b' },
  MEDIUM: { letter: 'M', color: '#ffd23f' },
  HARD: { letter: 'H', color: '#f2f2f2' },
  INTERMEDIATE: { letter: 'I', color: '#2fd36e' },
  WET: { letter: 'W', color: '#2f8fff' },
};

export function compound(c) {
  return COMPOUNDS[String(c || '').toUpperCase()] || { letter: '?', color: '#7c8496' };
}

export function tyreName(c) {
  const k = String(c || '').toUpperCase();
  return COMPOUNDS[k] ? t(`tyre.${k.toLowerCase()}`) : t('tyre.unknown');
}

export function tyreHtml(stint, withAge = true) {
  if (!stint) return '';
  const c = compound(stint.compound);
  const used = stint.isNew === false ? ' used' : '';
  const title = `${tyreName(stint.compound)}${stint.isNew === false ? ` (${t('tyre.used')})` : ''}`;
  return `<span class="tyre${used}" style="--tc:${c.color}" title="${esc(title)}">${c.letter}</span>${withAge ? `<span class="tyre-age">${stint.age ?? ''}</span>` : ''}`;
}

export function hexToRgb(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return '136,136,136';
  return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`;
}

// Text colour that reads on top of a team colour.
export function onColor(hex) {
  const [r, g, b] = hexToRgb(hex).split(',').map(Number);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#0b0d12' : '#ffffff';
}
