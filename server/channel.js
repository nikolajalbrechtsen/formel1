import WebSocket from 'ws';
import { LiveState } from './state.js';
import { log } from './log.js';

const FLUSH_MS = 200;
const MAX_BUFFERED = 4 * 1024 * 1024;

// A channel owns one data source (live F1 feed or the demo simulator), keeps
// the merged state and fans out updates to connected browsers.
export class Channel {
  constructor(name) {
    this.name = name;
    this.state = new LiveState();
    this.clients = new Set();
    this.queue = [];
    this.connected = false;
    this.listeners = [];
    this.timer = setInterval(() => this.flush(), FLUSH_MS);
  }

  attach(source, { onFeed } = {}) {
    const on = (event, fn) => {
      source.on(event, fn);
      this.listeners.push([source, event, fn]);
    };
    on('snapshot', (snapshot) => {
      this.state.reset(snapshot);
      this.queue = [];
      const msg = this.initMessage();
      for (const ws of this.clients) this.send(ws, msg);
    });
    on('feed', (topic, data, ts) => {
      onFeed?.(topic, data, ts);
      for (const m of this.state.apply(topic, data, ts)) this.queue.push(m);
    });
    // Short drops (planned reconnects) are not shown to users; only report a
    // lost F1 connection when it lasts more than 15 seconds.
    on('status', ({ connected }) => {
      clearTimeout(this.statusTimer);
      if (connected) {
        if (!this.connected) this.broadcastStatus(true);
      } else if (this.connected) {
        this.statusTimer = setTimeout(() => this.broadcastStatus(false), 15_000);
      }
    });
  }

  broadcastStatus(connected) {
    this.connected = connected;
    const msg = JSON.stringify({ type: 'status', connected });
    for (const ws of this.clients) this.send(ws, msg);
  }

  detach() {
    for (const [source, event, fn] of this.listeners) source.off(event, fn);
    this.listeners = [];
  }

  initMessage() {
    return JSON.stringify({ type: 'init', channel: this.name, now: Date.now(), connected: this.connected, state: this.state.data });
  }

  add(ws) {
    this.clients.add(ws);
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('close', () => this.clients.delete(ws));
    ws.on('error', () => this.clients.delete(ws));
    ws.on('message', () => {
      /* browsers do not send anything we need */
    });
    this.send(ws, this.initMessage());
  }

  send(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED) {
      log.warn(`Dropping slow client on ${this.name}`);
      ws.terminate();
      return;
    }
    ws.send(payload);
  }

  flush() {
    if (!this.queue.length) return;
    const payload = JSON.stringify({ type: 'batch', now: Date.now(), msgs: this.queue });
    this.queue = [];
    for (const ws of this.clients) this.send(ws, payload);
  }

  ping() {
    for (const ws of this.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        this.clients.delete(ws);
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  }
}
