// Network first, so updates from GitHub show up right away; the cache is only
// a fallback for when the connection drops.
const CACHE = 'formel1-live-v2';
// CSS and JS are served under /v/<version>/ (see server/assets.js) and cached
// as the page loads them.
const SHELL = ['/', '/icons/icon.svg', '/icons/icon-192.png'];
const VERSIONED = /^\/v\/([^/]+)\//;
let prunedFor = '';

// Drop cached files of older app versions once a new version is in use.
function prune(version) {
  if (version === prunedFor) return;
  prunedFor = version;
  caches.open(CACHE).then(async (c) => {
    for (const req of await c.keys()) {
      const m = VERSIONED.exec(new URL(req.url).pathname);
      if (m && m[1] !== version) c.delete(req);
    }
  });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          const m = VERSIONED.exec(url.pathname);
          if (m) prune(m[1]);
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('/'))),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => {
      for (const c of list) if ('focus' in c) return c.focus();
      return self.clients.openWindow('/');
    }),
  );
});
