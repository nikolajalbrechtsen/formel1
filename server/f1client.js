import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { TOPICS } from './state.js';
import { log } from './log.js';

// Client for the official F1 live timing feed (ASP.NET SignalR Core, JSON protocol).
// The old /signalr endpoint and the /static archive require login since 2026;
// /signalrcore still serves timing data without login.
const BASE = 'https://livetiming.formula1.com/signalrcore';
const RS = '\x1e'; // SignalR record separator
const USER_AGENT = 'formel1-live/1.0';

export class F1LiveClient extends EventEmitter {
  constructor({ token = '' } = {}) {
    super();
    this.token = token;
    this.ws = null;
    this.connected = false;
    this.connectedAt = 0;
    this.lastMessageAt = 0;
    this.backoff = 2000;
    this.stopped = false;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.watchdog = null;
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    this.teardown();
  }

  // Drop the connection and connect again (used to pick up a new session).
  refresh(reason) {
    log.info(`F1 feed: reconnecting (${reason})`);
    this.teardown();
    this.scheduleReconnect(500);
  }

  teardown() {
    clearInterval(this.pingTimer);
    clearInterval(this.watchdog);
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.on('error', () => {});
      try {
        this.ws.terminate();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    if (this.connected) {
      this.connected = false;
      this.emit('status', { connected: false });
    }
  }

  scheduleReconnect(delay = this.backoff) {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }

  async connect() {
    if (this.stopped) return;
    this.teardown();
    try {
      const headers = { 'User-Agent': USER_AGENT };
      if (this.token) headers.Authorization = `Bearer ${this.token}`;
      const res = await fetch(`${BASE}/negotiate?negotiateVersion=1`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`negotiate HTTP ${res.status}`);
      const cookies = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const neg = await res.json();
      const id = neg.connectionToken || neg.connectionId;
      if (!id) throw new Error('negotiate returned no connection token');

      let url = `${BASE.replace('https://', 'wss://')}?id=${encodeURIComponent(id)}`;
      if (this.token) url += `&access_token=${encodeURIComponent(this.token)}`;
      const ws = new WebSocket(url, { headers: { ...headers, Cookie: cookies } });
      this.ws = ws;
      let handshakeDone = false;

      ws.on('open', () => {
        ws.send(JSON.stringify({ protocol: 'json', version: 1 }) + RS);
      });

      ws.on('message', (buf) => {
        this.lastMessageAt = Date.now();
        for (const part of buf.toString().split(RS)) {
          if (!part) continue;
          let msg;
          try {
            msg = JSON.parse(part);
          } catch {
            continue;
          }
          if (!handshakeDone) {
            handshakeDone = true;
            if (msg.error) {
              log.error('F1 feed handshake error:', msg.error);
              ws.terminate();
              return;
            }
            ws.send(JSON.stringify({ type: 1, invocationId: '0', target: 'Subscribe', arguments: [TOPICS] }) + RS);
            continue;
          }
          this.handle(msg);
        }
      });

      ws.on('close', (code) => {
        log.warn(`F1 feed closed (${code})`);
        this.teardown();
        this.scheduleReconnect();
      });

      ws.on('error', (err) => {
        log.warn('F1 feed error:', err.message);
      });

      ws.on('unexpected-response', (_req, r) => {
        log.warn(`F1 feed websocket refused: HTTP ${r.statusCode}`);
        this.teardown();
        this.scheduleReconnect();
      });

      // SignalR Core expects a ping from the client at least every 30 s.
      this.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 6 }) + RS);
      }, 15_000);
      this.lastMessageAt = Date.now();
      this.watchdog = setInterval(() => {
        if (Date.now() - this.lastMessageAt > 60_000) {
          log.warn('F1 feed silent for 60 s, reconnecting');
          this.teardown();
          this.scheduleReconnect(1000);
        }
      }, 10_000);
    } catch (err) {
      log.warn('F1 feed connect failed:', err.message);
      this.teardown();
      this.scheduleReconnect();
    }
  }

  handle(msg) {
    switch (msg.type) {
      case 1: // invocation
        if (msg.target === 'feed' && Array.isArray(msg.arguments)) {
          const [topic, data, ts] = msg.arguments;
          if (typeof topic === 'string') this.emit('feed', topic, data, ts);
        }
        break;
      case 3: // completion of Subscribe: the full snapshot
        if (msg.error) {
          log.error('F1 feed subscribe error:', msg.error);
          break;
        }
        this.connected = true;
        this.connectedAt = Date.now();
        this.backoff = 2000;
        log.info(`F1 feed connected, ${Object.keys(msg.result || {}).length} topics`);
        this.emit('status', { connected: true });
        this.emit('snapshot', msg.result || {});
        break;
      case 7: // close
        log.warn('F1 feed server closed connection', msg.error || '');
        this.teardown();
        this.scheduleReconnect();
        break;
      default:
        break; // 6 = ping
    }
  }
}
