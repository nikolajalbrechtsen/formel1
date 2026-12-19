// Track map. Real GPS positions need an F1 TV login, so normally each car's
// position is estimated from when it last crossed the line / finished a
// sector and its recent lap pace.
import { parseUtc } from '../merge.js';
import { esc, lapToSec } from '../format.js';
import { trackStatus, speedFactor } from '../derive.js';
import { t } from '../i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const mod = (a, n) => ((a % n) + n) % n;

function sectorBounds(rows) {
  const best = [Infinity, Infinity, Infinity];
  for (const r of rows) {
    r.bestSectors.forEach((s, i) => {
      const v = lapToSec(s?.Value);
      if (v > 0 && v < best[i]) best[i] = v;
    });
  }
  const sum = best[0] + best[1] + best[2];
  if (!Number.isFinite(sum) || sum <= 0) return [0.32, 0.66];
  return [best[0] / sum, (best[0] + best[1]) / sum];
}

export class TrackMap {
  constructor(el, noteEl) {
    this.el = el;
    this.noteEl = noteEl;
    this.key = null;
    this.geo = null;
    this.markers = new Map();
    this.ctx = null;
    this.raf = null;
  }

  setContext(ctx) {
    this.ctx = ctx;
    this.ensureCircuit(ctx.state);
  }

  async ensureCircuit(state) {
    const key = state.SessionInfo?.Meeting?.Circuit?.Key;
    const year = Number(String(state.SessionInfo?.StartDate || '').slice(0, 4)) || new Date().getFullYear();
    const id = key ? `${key}-${year}` : null;
    if (id === this.key) return;
    this.key = id;
    this.geo = null;
    this.circuit = null;
    this.markers.clear();
    if (!id) {
      this.el.innerHTML = `<div class="empty">${esc(t('map.none'))}</div>`;
      return;
    }
    this.el.innerHTML = `<div class="empty">${esc(t('common.loading'))}</div>`;
    try {
      const r = await fetch(`/api/circuit?key=${key}&year=${year}`);
      if (!r.ok) throw new Error(String(r.status));
      const data = await r.json();
      if (this.key === id) this.build(data);
    } catch {
      if (this.key === id) this.el.innerHTML = `<div class="empty">${esc(t('map.none'))}</div>`;
    }
  }

  build(c) {
    this.circuit = c;
    const n = Math.min(c.x.length, c.y.length);
    const xs = c.x.slice(0, n);
    const ys = c.y.slice(0, n);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    // F1 coordinates have y pointing up. Rotating by (rotation + 90) and then
    // swapping x and y (a mirror) gives the orientation used on F1 TV; the same
    // transform as the f1-dash project.
    const ang = (((c.rotation || 0) + 90) * Math.PI) / 180;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const rot = (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      return [dy * cos + dx * sin + cy, dx * cos - dy * sin + cx];
    };
    const pts = xs.map((x, i) => rot(x, ys[i]));
    const px = pts.map((p) => p[0]);
    const py = pts.map((p) => p[1]);
    const minX = Math.min(...px);
    const maxX = Math.max(...px);
    const minY = Math.min(...py);
    const maxY = Math.max(...py);
    const size = Math.max(maxX - minX, maxY - minY);
    const pad = size * 0.07;

    const cum = [0];
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    const total = cum[n - 1] + Math.hypot(xs[0] - xs[n - 1], ys[0] - ys[n - 1]);
    const nearest = (x, y) => {
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i < n; i++) {
        const d = (xs[i] - x) ** 2 + (ys[i] - y) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return best;
    };
    // Corner 1's distance from the line tells us where the start line is.
    let start = 0;
    let dir = 1;
    const c1 = (c.corners || []).find((k) => k.number === 1);
    const c2 = (c.corners || []).find((k) => k.number === 2);
    if (c1 && Number.isFinite(c1.x) && Number.isFinite(c1.length)) {
      const i1 = nearest(c1.x, c1.y);
      if (c2 && Number.isFinite(c2.x) && mod(cum[nearest(c2.x, c2.y)] - cum[i1], total) > total / 2) dir = -1;
      start = mod(cum[i1] - dir * c1.length, total);
    }
    this.geo = { pts, cum, total, start, dir, rot, n };

    const d = `M${pts.map((p) => `${p[0].toFixed(0)},${p[1].toFixed(0)}`).join('L')}Z`;
    const [sx, sy] = this.pointAt(0);
    const [ax, ay] = this.pointAt(0.004);
    const len = Math.hypot(ax - sx, ay - sy) || 1;
    const nx = (-(ay - sy) / len) * size * 0.028;
    const ny = ((ax - sx) / len) * size * 0.028;
    this.r = size * 0.017;
    this.font = size * 0.03;
    const corners = (c.corners || [])
      .filter((k) => Number.isFinite(k.x))
      .map((k) => {
        const [x, y] = rot(k.x, k.y);
        return `<text class="corner" x="${x.toFixed(0)}" y="${y.toFixed(0)}" font-size="${(size * 0.022).toFixed(0)}">${k.number}</text>`;
      })
      .join('');
    this.el.innerHTML = `<svg class="map-svg" viewBox="${(minX - pad).toFixed(0)} ${(minY - pad).toFixed(0)} ${(maxX - minX + 2 * pad).toFixed(0)} ${(maxY - minY + 2 * pad).toFixed(0)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(c.circuitName || '')}">
      <path class="trk-bg" d="${d}" stroke-width="${(size * 0.032).toFixed(0)}"/>
      <path class="trk" d="${d}" stroke-width="${(size * 0.012).toFixed(0)}"/>
      <line class="sf" x1="${(sx - nx).toFixed(0)}" y1="${(sy - ny).toFixed(0)}" x2="${(sx + nx).toFixed(0)}" y2="${(sy + ny).toFixed(0)}" stroke-width="${(size * 0.01).toFixed(0)}"/>
      <g class="corners">${corners}</g>
      <g class="cars"></g>
    </svg><div class="map-pit"></div>`;
    this.carsG = this.el.querySelector('.cars');
    this.pitEl = this.el.querySelector('.map-pit');
    this.markers.clear();
    this.startLoop();
  }

  pointAtDist(dist) {
    const { cum, pts, total, n } = this.geo;
    const d = mod(dist, total);
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    const j = (lo + 1) % n;
    const segEnd = j === 0 ? total : cum[j];
    const f = segEnd > cum[lo] ? (d - cum[lo]) / (segEnd - cum[lo]) : 0;
    return [pts[lo][0] + (pts[j][0] - pts[lo][0]) * f, pts[lo][1] + (pts[j][1] - pts[lo][1]) * f];
  }

  pointAt(p) {
    return this.pointAtDist(this.geo.start + this.geo.dir * p * this.geo.total);
  }

  startLoop() {
    if (this.raf) return;
    let last = 0;
    const loop = (ts) => {
      this.raf = requestAnimationFrame(loop);
      if (ts - last < 80) return;
      last = ts;
      if (!this.el.offsetParent || document.hidden) return;
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  positions(ctx) {
    const st = ctx.state;
    const now = ctx.nowFn();
    const out = new Map();
    const gps = st.Position;
    const gpsAt = parseUtc(gps?.Timestamp);
    if (gps?.Entries && Number.isFinite(gpsAt) && now - gpsAt < 15_000) {
      for (const [num, e] of Object.entries(gps.Entries)) {
        if (e && (e.X || e.Y)) out.set(num, this.geo.rot(e.X, e.Y));
      }
      return { out, mode: 'gps' };
    }
    const track = trackStatus(st);
    if (track === '5') return { out, mode: 'red' };
    const speed = speedFactor(st);
    const [b1, b2] = sectorBounds(ctx.rows);
    const factor = track === '4' ? 1.4 : track === '6' || track === '7' ? 1.3 : 1;
    const lapStart = st.Derived?.LapStart || {};
    const sector = st.Derived?.Sector || {};
    for (const r of ctx.rows) {
      if (r.retired || r.stopped || r.inPit || r.knockedOut) continue;
      const ls = parseUtc(lapStart[r.num]);
      if (!Number.isFinite(ls)) continue;
      const pb = lapToSec(r.pb?.Value || r.best?.Value);
      const last = lapToSec(r.last?.Value);
      let ref;
      if (factor > 1) ref = (Number.isFinite(pb) ? pb : Number.isFinite(last) ? last : 95) * factor;
      else if (Number.isFinite(last) && (!Number.isFinite(pb) || last < pb * 1.15)) ref = last;
      else ref = Number.isFinite(pb) ? pb * 1.03 : 95;
      let base = 0;
      let t0 = ls;
      let max = b1;
      const s = sector[r.num];
      const sts = parseUtc(s?.ts);
      if (s && Number.isFinite(sts) && sts > ls + 500 && s.i < 2) {
        base = s.i === 0 ? b1 : b2;
        max = s.i === 0 ? b2 : 1;
        t0 = sts;
      }
      // Negative right after the user raises the delay; hold the car at the line.
      const elapsed = Math.max(0, ((now - t0) / 1000) * speed);
      if (elapsed > ref * 2.5) continue;
      const p = Math.min(base + elapsed / ref, max - 0.004);
      out.set(r.num, this.pointAt(p));
    }
    return { out, mode: 'est' };
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx || !this.geo || !this.carsG) return;
    const { out, mode } = this.positions(ctx);
    const labels = ctx.prefs.mapLabels;
    const rows = [...ctx.rows].reverse();
    rows.sort((a, b) => Number(ctx.watch.has(a.num)) - Number(ctx.watch.has(b.num)));
    for (const r of rows) {
      const p = out.get(r.num);
      let m = this.markers.get(r.num);
      if (!p) {
        if (m) m.style.display = 'none';
        continue;
      }
      const watched = ctx.watch.has(r.num);
      if (!m) {
        m = document.createElementNS(NS, 'g');
        m.setAttribute('class', 'car');
        m.innerHTML = `<circle r="${this.r.toFixed(0)}"/><text dy="${(-this.r * 1.5).toFixed(0)}" font-size="${this.font.toFixed(0)}"></text>`;
        this.markers.set(r.num, m);
      }
      if (m.parentNode !== this.carsG || this.carsG.lastChild !== m) this.carsG.appendChild(m);
      m.style.display = '';
      const circle = m.firstChild;
      circle.setAttribute('fill', r.color);
      circle.setAttribute('r', (watched ? this.r * 1.35 : this.r).toFixed(0));
      m.classList.toggle('watched', watched);
      const text = m.lastChild;
      const showLabel = labels === 'all' || (labels === 'mine' && watched);
      text.textContent = showLabel ? r.tla : '';
      m.setAttribute('transform', `translate(${p[0].toFixed(0)},${p[1].toFixed(0)})`);
    }
    const pit = ctx.rows.filter((r) => r.inPit && !r.retired).map((r) => r.tla);
    const pitHtml = pit.length ? `<b>${esc(t('map.inPit'))}:</b> ${esc(pit.join(' · '))}` : '';
    if (this.pitEl && this.pitEl._html !== pitHtml) {
      this.pitEl._html = pitHtml;
      this.pitEl.innerHTML = pitHtml;
    }
    const note = mode === 'gps' ? t('map.gps') : mode === 'red' ? t('map.red') : t('map.estimated');
    if (this.noteEl && this.noteEl.textContent !== note) this.noteEl.textContent = note;
  }
}
