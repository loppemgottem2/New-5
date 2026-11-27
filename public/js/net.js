// WebSocket client for the relay server.
export class Net {
  constructor() {
    this.ws = null;
    this.id = null;
    this.hostId = null;
    this.code = null;
    this.peers = new Set();
    this.onMsg = null; // (from, data)
    this.onEvent = null; // (type, payload)
    this.connected = false;
    this._pending = null;
  }

  url() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  connect(timeout = 7000) {
    if (this.ws && this.connected) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let done = false;
      let ws;
      try {
        ws = new WebSocket(this.url());
      } catch (e) {
        reject(new Error('Could not reach the game server.'));
        return;
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error('Connection to the game server timed out.'));
      }, timeout);
      ws.onopen = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.connected = true;
        resolve();
      };
      ws.onerror = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('Could not connect to the game server. Multiplayer needs the House of Intruders server (npm start).'));
      };
      ws.onclose = () => {
        const was = this.connected;
        this.connected = false;
        this.id = null;
        if (this._pending) { this._pending.reject(new Error('Disconnected from server.')); this._pending = null; }
        if (was && this.onEvent) this.onEvent('disconnect', {});
      };
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        this.handle(m);
      };
    });
  }

  handle(m) {
    switch (m.t) {
      case 'joined':
        this.id = m.id; this.hostId = m.hostId; this.code = m.code;
        this.peers = new Set(m.peers);
        if (this._pending) { this._pending.resolve(m); this._pending = null; }
        break;
      case 'error':
        if (this._pending) { this._pending.reject(new Error(m.msg)); this._pending = null; }
        else if (this.onEvent) this.onEvent('error', m);
        break;
      case 'peerJoin':
        this.peers.add(m.id);
        this.onEvent?.('peerJoin', m);
        break;
      case 'peerLeave':
        this.peers.delete(m.id);
        this.onEvent?.('peerLeave', m);
        break;
      case 'hostChange':
        this.hostId = m.hostId;
        this.onEvent?.('hostChange', m);
        break;
      case 'msg':
        this.onMsg?.(m.from, m.d);
        break;
      default: break;
    }
  }

  request(obj) {
    return new Promise((resolve, reject) => {
      if (!this.connected) { reject(new Error('Not connected.')); return; }
      if (this._pending) this._pending.reject(new Error('Cancelled'));
      this._pending = { resolve, reject };
      this.send(obj);
      setTimeout(() => {
        if (this._pending && this._pending.resolve === resolve) {
          this._pending = null;
          reject(new Error('The server did not respond.'));
        }
      }, 7000);
    });
  }

  create(code, isPublic) { return this.request({ t: 'create', code, public: isPublic }); }
  join(code) { return this.request({ t: 'join', code }); }
  quick() { return this.request({ t: 'quick' }); }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }
  relay(to, d) { this.send({ t: 'relay', to, d }); }

  leave() {
    this.send({ t: 'leave' });
    this.peers.clear();
    this.code = null;
  }
  close() {
    this.onMsg = null;
    this.onEvent = null;
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
    }
    this.ws = null;
    this.connected = false;
  }
  get isHost() { return this.id !== null && this.id === this.hostId; }
}
