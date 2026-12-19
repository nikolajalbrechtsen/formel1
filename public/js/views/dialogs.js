// Team picker, settings, driver detail and the delay popover.
import { esc, onColor } from '../format.js';
import { t } from '../i18n.js';
import { icons } from '../icons.js';
import { teamList, teamById } from '../teams.js';
import { DEFAULT_STREAM } from '../prefs.js';
import { driverDetailHtml } from './myteam.js';
import { renderRaceControl, renderRadio } from './messages.js';

const F1TV_URL = 'https://f1tv.formula1.com/';

function closeOnBackdrop(dlg) {
  if (dlg._backdrop) return;
  dlg._backdrop = true;
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
}

export function openTeamPicker(dlg, ctx, { onPick, first = false }) {
  const teams = teamList(ctx.state, ctx.standings);
  dlg.innerHTML = `<form method="dialog" class="dlg">
    <div class="dlg-head"><h2>${esc(t(first ? 'team.welcomeTitle' : 'team.pickTitle'))}</h2><button class="icon-btn" value="cancel" aria-label="${esc(t('common.close'))}">${icons.close()}</button></div>
    ${first ? `<p class="dlg-intro">${esc(t('team.welcomeText'))}</p>` : ''}
    <div class="team-grid">${teams
      .map(
        (tm) => `<button type="button" class="team-card${tm.id === ctx.prefs.team ? ' selected' : ''}" data-team="${esc(tm.id)}" style="--tc:${tm.color};--on:${onColor(tm.color)}">
          <span class="team-card-name">${esc(tm.name)}</span>
          <span class="team-card-drivers">${esc(tm.drivers.map((d) => d.tla).join(' · '))}</span>
        </button>`,
      )
      .join('')}</div>
    <div class="dlg-foot">
      ${ctx.prefs.team ? `<button type="button" class="btn ghost" data-team="">${esc(t('team.none'))}</button>` : ''}
      <button class="btn ghost" value="cancel">${esc(t(first ? 'team.skip' : 'common.cancel'))}</button>
    </div>
  </form>`;
  dlg.onclick = (e) => {
    const b = e.target.closest('[data-team]');
    if (!b) return;
    onPick(b.dataset.team || null);
    dlg.close();
  };
  closeOnBackdrop(dlg);
  dlg.showModal();
}

function seg(name, value, options) {
  return `<div class="seg" data-seg="${name}">${options
    .map(([v, label]) => `<button type="button" data-value="${esc(v)}" class="${String(value) === String(v) ? 'on' : ''}">${esc(label)}</button>`)
    .join('')}</div>`;
}

export function openSettings(dlg, ctx, { onChange, onPickTeam, config }) {
  const p = ctx.prefs;
  const team = teamById(ctx.state, ctx.standings, p.team);
  const notifyState = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  dlg.innerHTML = `<form method="dialog" class="dlg settings">
    <div class="dlg-head"><h2>${esc(t('settings.title'))}</h2><button class="icon-btn" value="cancel" aria-label="${esc(t('common.close'))}">${icons.close()}</button></div>

    <section><h3>${esc(t('settings.team'))}</h3>
      <div class="set-row"><span>${team ? `<span class="team-dot" style="background:${team.color}"></span>${esc(team.name)}` : esc(t('team.noneChosen'))}</span>
      <button type="button" class="btn ghost small" data-set="pick-team">${esc(t('team.change'))}</button></div>
      <p class="help">${esc(t('settings.followHelp'))}</p>
    </section>

    <section><h3>${esc(t('settings.delay'))}</h3>
      <p class="help">${esc(t('settings.delayHelp'))}</p>
      <div class="delay-row"><input type="range" min="0" max="120" step="1" name="delay" value="${p.delay}"><output>${p.delay} s</output></div>
    </section>

    <section><h3>${esc(t('settings.stream'))}</h3>
      <p class="help">${esc(t('settings.streamHelp'))}</p>
      <input type="url" name="streamUrl" class="input" placeholder="${esc(config?.streamUrl || DEFAULT_STREAM)}" value="${esc(p.streamUrl)}">
      <div class="quick"><button type="button" class="btn ghost small" data-stream="">Viaplay</button><button type="button" class="btn ghost small" data-stream="${F1TV_URL}">F1 TV</button></div>
    </section>

    <section><h3>${esc(t('settings.language'))}</h3>${seg('lang', p.lang, [['da', 'Dansk'], ['en', 'English']])}</section>

    <section><h3>${esc(t('settings.gapMode'))}</h3>${seg('gapMode', p.gapMode, [['leader', t('settings.gapLeader')], ['interval', t('settings.gapInterval')]])}</section>

    <section><h3>${esc(t('settings.map'))}</h3>${seg('mapLabels', p.mapLabels, [['mine', t('settings.mapMine')], ['all', t('settings.mapAll')], ['none', t('settings.mapNone')]])}</section>

    <section><h3>${esc(t('settings.notifications'))}</h3>
      <label class="switch"><input type="checkbox" name="toasts"${p.toasts ? ' checked' : ''}><span>${esc(t('settings.toasts'))}</span></label>
      <label class="switch"><input type="checkbox" name="notify"${p.notify && notifyState === 'granted' ? ' checked' : ''}${notifyState === 'unsupported' ? ' disabled' : ''}><span>${esc(t('settings.notify'))}</span></label>
      ${notifyState === 'denied' ? `<p class="help warn">${esc(t('settings.notifyDenied'))}</p>` : ''}
    </section>

    <section><h3>${esc(t('settings.demo'))}</h3>
      <p class="help">${esc(t('settings.demoHelp'))}</p>
      <a class="btn ghost small" href="${ctx.demo ? '/' : '/?demo=1'}">${esc(ctx.demo ? t('settings.demoOff') : t('settings.demoOn'))}</a>
    </section>

    <section class="about"><h3>${esc(t('settings.about'))}</h3>
      <p>Formel 1 Live ${esc(config?.version || '')}${config?.commit ? ` (${esc(config.commit)})` : ''}. ${esc(t('settings.aboutText'))}</p>
      ${config?.repoUrl ? `<p><a href="${esc(config.repoUrl)}" target="_blank" rel="noopener">${esc(config.repoUrl.replace('https://', ''))}</a></p>` : ''}
    </section>
  </form>`;

  const form = dlg.querySelector('form');
  form.addEventListener('input', (e) => {
    const el = e.target;
    if (el.name === 'delay') {
      el.nextElementSibling.textContent = `${el.value} s`;
      onChange({ delay: Number(el.value) });
    } else if (el.name === 'streamUrl') {
      const v = el.value.trim();
      if (!v || /^https?:\/\//i.test(v)) onChange({ streamUrl: v });
    }
  });
  form.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.name === 'toasts') onChange({ toasts: el.checked });
    if (el.name === 'notify') {
      if (el.checked && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
        const res = await Notification.requestPermission();
        if (res !== 'granted') {
          el.checked = false;
          onChange({ notify: false });
          return;
        }
      }
      onChange({ notify: el.checked });
    }
  });
  form.addEventListener('click', (e) => {
    const s = e.target.closest('[data-seg] button');
    if (s) {
      const name = s.parentElement.dataset.seg;
      for (const b of s.parentElement.children) b.classList.toggle('on', b === s);
      onChange({ [name]: s.dataset.value });
      if (name === 'lang') openSettings(dlg, { ...ctx, prefs: { ...ctx.prefs, lang: s.dataset.value } }, { onChange, onPickTeam, config });
      return;
    }
    const st = e.target.closest('[data-stream]');
    if (st) {
      const input = form.querySelector('[name=streamUrl]');
      input.value = st.dataset.stream;
      onChange({ streamUrl: st.dataset.stream });
      return;
    }
    if (e.target.closest('[data-set="pick-team"]')) {
      dlg.close();
      onPickTeam();
    }
  });
  closeOnBackdrop(dlg);
  if (!dlg.open) dlg.showModal();
}

export function openDriverDialog(dlg, ctx, num) {
  dlg._num = num;
  dlg._html = '';
  renderDriverDialog(dlg, ctx);
  closeOnBackdrop(dlg);
  if (!dlg.open) dlg.showModal();
}

export function renderDriverDialog(dlg, ctx) {
  const r = ctx.rows.find((x) => x.num === dlg._num);
  if (!r) return;
  if (!dlg._built) {
    dlg._built = true;
    dlg.innerHTML = `<div class="dlg"><div class="dlg-head"><h2 class="dd-title"></h2><button type="button" class="icon-btn" data-close aria-label="${esc(t('common.close'))}">${icons.close()}</button></div>
      <div class="dd-body"></div>
      <div class="two-col"><div><h3 class="dd-rc-title"></h3><div class="rc-list dd-rc"></div></div><div><h3 class="dd-radio-title"></h3><div class="radio-list dd-radio"></div></div></div></div>`;
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
  }
  dlg.querySelector('.dd-title').textContent = `${r.tla} · ${r.full}`;
  dlg.querySelector('.dd-rc-title').textContent = t('rc.title');
  dlg.querySelector('.dd-radio-title').textContent = t('radio.title');
  const html = driverDetailHtml(r, ctx, { full: true });
  const body = dlg.querySelector('.dd-body');
  if (dlg._html !== html) body.innerHTML = dlg._html = html;
  const nums = new Set([r.num]);
  renderRaceControl(dlg.querySelector('.dd-rc'), ctx, { filter: 'mine', nums, limit: 20 });
  renderRadio(dlg.querySelector('.dd-radio'), ctx, { filter: 'mine', nums, limit: 20 });
}

export function toggleDelayPop(pop, anchor, ctx, onChange) {
  if (!pop.hidden) {
    pop.hidden = true;
    return;
  }
  const d = ctx.prefs.delay;
  pop.innerHTML = `<div class="pop-head">${esc(t('delay.title'))}</div>
    <div class="delay-big"><button type="button" class="btn ghost small" data-d="-5">−5</button><output>${d} s</output><button type="button" class="btn ghost small" data-d="5">+5</button></div>
    <input type="range" min="0" max="120" step="1" value="${d}">
    <div class="quick">${[0, 15, 30, 45, 60, 90].map((v) => `<button type="button" class="btn ghost small${v === d ? ' on' : ''}" data-set="${v}">${v}</button>`).join('')}</div>
    <p class="help">${esc(t('delay.help'))}</p>`;
  const out = pop.querySelector('output');
  const range = pop.querySelector('input');
  const set = (v) => {
    const n = Math.max(0, Math.min(120, Math.round(v)));
    range.value = String(n);
    out.textContent = `${n} s`;
    for (const b of pop.querySelectorAll('[data-set]')) b.classList.toggle('on', Number(b.dataset.set) === n);
    onChange({ delay: n });
  };
  range.oninput = () => set(Number(range.value));
  pop.onclick = (e) => {
    const step = e.target.closest('[data-d]');
    if (step) set(Number(range.value) + Number(step.dataset.d));
    const preset = e.target.closest('[data-set]');
    if (preset) set(Number(preset.dataset.set));
  };
  const rect = anchor.getBoundingClientRect();
  pop.hidden = false;
  const w = pop.offsetWidth;
  pop.style.top = `${rect.bottom + 8}px`;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, rect.left + rect.width / 2 - w / 2))}px`;
}
