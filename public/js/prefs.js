// User preferences, kept in localStorage on each device.
const KEY = 'f1live.prefs.v1';

export const DEFAULT_STREAM = 'https://viaplay.dk/sport/motorsport/formel-1';

const DEFAULTS = {
  team: null, // team id, e.g. 'mclaren'
  follow: [], // racing numbers of extra drivers to follow
  delay: 0, // seconds to hold back live data so it matches the TV stream
  streamUrl: '',
  lang: 'da',
  toasts: true,
  notify: false,
  gapMode: 'leader', // 'leader' | 'interval' (narrow screens show one of them)
  mapLabels: 'mine', // 'mine' | 'all' | 'none'
  teamPrompted: false,
};

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...DEFAULTS, ...saved, follow: Array.isArray(saved.follow) ? saved.follow.map(String) : [] };
  } catch {
    return { ...DEFAULTS };
  }
}

let prefs = load();
const listeners = new Set();

export function getPrefs() {
  return prefs;
}

export function setPrefs(patch) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode */
  }
  for (const fn of listeners) fn(prefs, patch);
}

export function onPrefs(fn) {
  listeners.add(fn);
}

export function toggleFollow(num) {
  const n = String(num);
  const follow = prefs.follow.includes(n) ? prefs.follow.filter((x) => x !== n) : [...prefs.follow, n];
  setPrefs({ follow });
}

export function streamUrl() {
  return prefs.streamUrl || DEFAULT_STREAM;
}
