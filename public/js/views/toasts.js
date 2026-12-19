// In-app notifications.
import { esc } from '../format.js';
import { icons } from '../icons.js';

const MAX = 4;

export function toast({ title, body = '', color = '', kind = 'info', action = null, timeout = 7000 }) {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  if (color) el.style.setProperty('--tc', color);
  el.innerHTML = `<div class="toast-bar"></div><div class="toast-body"><div class="toast-title">${esc(title)}</div>${
    body ? `<div class="toast-text">${esc(body)}</div>` : ''
  }</div>${action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ''}<button type="button" class="toast-close" aria-label="Luk">${icons.close(14)}</button>`;
  const close = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 250);
  };
  el.querySelector('.toast-close').addEventListener('click', close);
  if (action) {
    el.querySelector('.toast-action').addEventListener('click', () => {
      action.fn();
      close();
    });
  }
  box.prepend(el);
  while (box.children.length > MAX) box.lastChild.remove();
  let timer = setTimeout(close, timeout);
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => {
    timer = setTimeout(close, 2500);
  });
}
