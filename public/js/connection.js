// WebSocket to our own server. Batches are held back by the user's delay so
// the data lines up with the (slower) TV stream.
export class Connection {
  constructor({ demo, onInit, onBatch, onStatus, getDelay }) {
    this.demo = demo;
    this.onInit = onInit;
    this.onBatch = onBatch;
    this.onStatus = onStatus;
    this.getDelay = getDelay;
    this.queue = [];
    this.offset = 0;
    this.offsetReady = false;
    this.retry = 1000;
    this.ws = null;
  }

  start() {
    this.open();
    setInterval(() => this.pump(), 100);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && (!this.ws || this.ws.readyState > 1)) this.open();
    });
  }

  open() {
    if (this.ws && this.ws.readyState <= 1) return;
    clearTimeout(this.retryTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws${this.demo ? '?demo=1' : ''}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 1000;
      this.onStatus({ socket: true });
    };
    ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.now) {
        const off = m.now - Date.now();
        this.offset = this.offsetReady ? this.offset * 0.8 + off * 0.2 : off;
        this.offsetReady = true;
      }
      if (m.type === 'init') {
        this.queue = [];
        this.onInit(m);
      } else if (m.type === 'batch') {
        this.queue.push({ at: Date.now(), m });
      } else if (m.type === 'status') {
        this.onStatus({ f1: m.connected });
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.onStatus({ socket: false });
      this.retryTimer = setTimeout(() => this.open(), this.retry);
      this.retry = Math.min(this.retry * 2, 15_000);
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }

  pump() {
    const delay = Math.max(0, this.getDelay()) * 1000;
    const now = Date.now();
    const ready = [];
    while (this.queue.length && now - this.queue[0].at >= delay) ready.push(this.queue.shift().m);
    if (ready.length) this.onBatch(ready);
  }

  serverNow() {
    return Date.now() + this.offset;
  }
}
