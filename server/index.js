import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import { config, ROOT } from './config.js';
import { log } from './log.js';
import { Channel } from './channel.js';
import { F1LiveClient } from './f1client.js';
import { ReplaySource } from './replay.js';
import { Simulator } from './simulator.js';
import { Recorder } from './recorder.js';
import { getSchedule, getStandings, sessionWindowActive } from './jolpica.js';
import { getCircuit } from './circuits.js';
import { splitVersion, versionHtml, cacheControl } from './assets.js';

const PUBLIC = path.join(ROOT, 'public');
const startedAt = Date.now();

// ---------- Live channel ----------
const live = new Channel('live');
let liveClient = null;
let recorder = null;

if (config.replayFile) {
  const replay = new ReplaySource({ file: config.replayFile, speed: config.replaySpeed });
  live.attach(replay);
  replay.start().catch((err) => log.error('Replay failed:', err.message));
} else if (config.offline) {
  // Offline development: show the bundled snapshot without contacting F1.
  live.state.reset(JSON.parse(fs.readFileSync(config.demoSnapshot, 'utf8')));
  live.connected = true;
  log.info('Offline mode: serving bundled snapshot');
} else {
  liveClient = new F1LiveClient({ token: config.f1Token });
  if (config.record) recorder = new Recorder({ dir: path.join(config.dataDir, 'recordings'), keep: config.recordKeep });
  live.attach(liveClient, { onFeed: (topic, data, ts) => recorder?.feed(topic, data, ts) });
  liveClient.start();
}

// Reconnect the F1 feed now and then while nothing is live, and more often
// around scheduled session starts, so a new session is picked up quickly.
setInterval(() => {
  if (recorder) recorder.tick(live.state);
  if (!liveClient || live.state.isLive()) return;
  const age = Date.now() - (liveClient.connectedAt || 0);
  if (liveClient.connected && sessionWindowActive() && age > 3 * 60_000) liveClient.refresh('session window');
  else if (liveClient.connected && age > 30 * 60_000) liveClient.refresh('idle refresh');
}, 15_000);

// Keep the schedule warm (used for the session window check above).
getSchedule().catch(() => {});
setInterval(() => getSchedule().catch(() => {}), 60 * 60_000);

// ---------- Demo channel (simulated race, runs only while someone watches) ----------
let demo = null;
let demoSim = null;
let demoStopTimer = null;

function demoChannel() {
  if (!demo) {
    demo = new Channel('demo');
    demoSim = new Simulator(config.demoSnapshot);
    demo.attach(demoSim);
  }
  clearTimeout(demoStopTimer);
  if (!demoSim.running) {
    log.info('Demo simulation started');
    demoSim.start();
  }
  return demo;
}

function maybeStopDemo() {
  if (!demo || demo.clients.size) return;
  clearTimeout(demoStopTimer);
  demoStopTimer = setTimeout(() => {
    if (demo.clients.size === 0 && demoSim.running) {
      demoSim.stop();
      log.info('Demo simulation stopped (no viewers)');
    }
  }, 60_000);
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt']);
const gzCache = new Map();
const INDEX_FILE = path.join(PUBLIC, 'index.html');
// The commit changes with every deploy; without git (dev copies) use the start time.
const ASSET_VERSION = config.commit || Date.now().toString(36);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data: https://media.formula1.com",
    'media-src https://livetiming.formula1.com',
    "connect-src 'self' ws: wss:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
  ].join('; '),
};

function sendJson(res, status, body, maxAge = 0) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
  });
  res.end(data);
}

function serveStatic(req, res, pathname) {
  const { rel: unversioned, version } = splitVersion(pathname);
  let rel;
  try {
    rel = decodeURIComponent(unversioned);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end('Ikke fundet');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const isIndex = file === INDEX_FILE;
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}${isIndex ? `-${ASSET_VERSION}` : ''}"`;
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl(ext, version, ASSET_VERSION),
      ETag: etag,
      ...(COMPRESSIBLE.has(ext) ? { Vary: 'Accept-Encoding' } : {}),
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers).end();
      return;
    }
    const wantsGzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    // index.html is always built in memory (versioned asset URLs); other
    // files only when gzipped.
    if (wantsGzip || isIndex) {
      const key = `${file}|${wantsGzip ? 'gz' : 'raw'}`;
      const cached = gzCache.get(key);
      let body = cached && cached.etag === etag ? cached.body : null;
      if (!body) {
        let raw = fs.readFileSync(file);
        if (isIndex) raw = Buffer.from(versionHtml(raw.toString('utf8'), ASSET_VERSION));
        body = wantsGzip ? zlib.gzipSync(raw) : raw;
        gzCache.set(key, { etag, body });
      }
      res.writeHead(200, { ...headers, ...(wantsGzip ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).pipe(res);
  });
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  try {
    if (p === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        version: config.version,
        commit: config.commit,
        uptime: Math.round((Date.now() - startedAt) / 1000),
        f1Connected: live.connected,
        live: live.state.isLive(),
        session: live.state.summary(),
        clients: live.clients.size + (demo?.clients.size || 0),
      });
    }
    if (p === '/api/config') {
      return sendJson(res, 200, {
        version: config.version,
        commit: config.commit,
        demoEnabled: config.demoEnabled,
        streamUrl: config.streamUrl,
        repoUrl: config.repoUrl,
      });
    }
    if (p === '/api/schedule') return sendJson(res, 200, await getSchedule(), 300);
    if (p === '/api/standings') return sendJson(res, 200, await getStandings(), 120);
    if (p === '/api/circuit') {
      const key = Number(url.searchParams.get('key'));
      const year = Number(url.searchParams.get('year'));
      if (!Number.isInteger(key) || key <= 0 || !Number.isInteger(year) || year < 2018 || year > 2100) {
        return sendJson(res, 400, { error: 'bad key/year' });
      }
      const data = await getCircuit(key, year);
      return data ? sendJson(res, 200, data, 86400) : sendJson(res, 404, { error: 'not found' });
    }
    return sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    log.warn(`API ${p} failed: ${err.message}`);
    return sendJson(res, 502, { error: 'upstream unavailable' });
  }
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url);
    return;
  }
  serveStatic(req, res, url.pathname);
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 4096,
  perMessageDeflate: { threshold: 1024 },
});

server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    socket.destroy();
    return;
  }
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const wantDemo = url.searchParams.get('demo') === '1' && config.demoEnabled;
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (wantDemo) {
      const ch = demoChannel();
      ch.add(ws);
      ws.on('close', maybeStopDemo);
    } else {
      live.add(ws);
    }
  });
});

setInterval(() => {
  live.ping();
  demo?.ping();
}, 25_000);

server.listen(config.port, config.host, () => {
  log.info(`Formel 1 Live ${config.version}${config.commit ? ` (${config.commit})` : ''} on http://${config.host}:${config.port}`);
});

function shutdown() {
  log.info('Shutting down');
  recorder?.close();
  liveClient?.stop();
  server.close();
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
