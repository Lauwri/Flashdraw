// A host owns one named PeerJS endpoint. Local tabs can meet without a server.
(() => {
  const localTTL = 15000;
  const dialTimeout = 15000;
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(12)),
    byte => byte.toString(16).padStart(2, '0')).join('');

  globalThis.FlashLink = class FlashLink {
    constructor(code, host, callbacks = {}) {
      if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Use a six-character room code.');
      this.room = 'flashdraw-v1-' + code;
      this.host = host;
      this.cb = callbacks;
      this.tab = this.room + '-' + nonce();
      this.links = new Map();
      this.pending = new Map();
      this.retryAt = 0;
      this.delay = 1000;
      this.closed = false;
      try {
        this.channel = new BroadcastChannel(this.room);
        this.channel.onmessage = ({ data }) => this.receiveLocal(data);
      } catch { /* Private browsing can disable local tab messaging. */ }

      // Give a local host a head start so one tab doesn't open two transports.
      if (!host) this.post('find');
      this.start = setTimeout(() => this.tick(), host ? 0 : 250);
      this.timer = setInterval(() => this.tick(), 1200);
    }

    status(text) {
      if (this.closed || text === this.lastStatus || (this.links.size && text !== 'Connected')) return;
      this.lastStatus = text;
      this.cb.status?.(text);
    }

    attach(id, route) {
      const old = this.links.get(id);
      this.links.set(id, route);
      if (old) { old.conn?.close(); return; }
      this.delay = 1000;
      this.status('Connected');
      this.cb.open?.(id);
    }

    drop(id) {
      const route = this.links.get(id);
      if (!route) return;
      this.links.delete(id);
      route.conn?.close();
      if (!this.closed) {
        this.cb.close?.(id);
        if (!this.links.size) this.status(this.host ? 'Waiting for a camera…' : 'Reconnecting…');
        if (!this.host) this.post('find');
      }
    }

    post(kind, to, body) {
      if (!this.closed) this.channel?.postMessage({ kind, to, from: this.tab, body });
    }

    receiveLocal(packet) {
      if (this.closed || !isObject(packet)) return;
      const { from, to, kind, body } = packet;
      if (typeof from !== 'string' || !from.startsWith(this.room + '-') || from === this.tab) return;
      if (this.host && kind === 'find') return this.post('offer', from);
      if (to !== this.tab) return;
      const id = this.host ? from : this.room;
      const route = this.links.get(id);
      if (!this.host && kind === 'offer' && !route) {
        // Join exactly one host even if multiple local tabs offer the same code.
        this.post('join', from);
        this.attach(id, { tab: from, seen: Date.now() });
        for (const conn of this.pending.keys()) this.cancel(conn);
        this.peer?.destroy();
        this.peer = null;
      } else if (this.host && kind === 'join') {
        this.post('pong', from);
        if (!route?.tab) this.attach(id, { tab: from, seen: Date.now() });
        else route.seen = Date.now();
      } else if (route?.tab === from) {
        route.seen = Date.now();
        if (kind === 'bye') this.drop(id);
        if (kind === 'data' && isObject(body)) this.cb.message?.(id, body);
      }
    }

    retry(text) {
      if (this.closed || (!this.host && this.links.size)) return;
      if (Date.now() >= this.retryAt) {
        this.retryAt = Date.now() + this.delay;
        this.delay = Math.min(12000, this.delay * 2);
      }
      if (!this.links.size) this.status(text);
    }

    tick() {
      if (this.closed) return;
      const now = Date.now();
      for (const [id, route] of this.links) {
        if (!route.tab) continue;
        if (now - route.seen > localTTL) this.drop(id);
        else if (!this.host) this.post('join', route.tab);
      }
      for (const [conn, started] of this.pending) {
        if (now - started > dialTimeout) {
          this.cancel(conn);
          if (!this.host) this.retry('Phones could not connect. Retrying…');
        }
      }
      if (!this.host) {
        if (this.links.size) return;
        this.post('find');
      }
      if (now < this.retryAt || this.stopped) return;
      if (!globalThis.Peer || globalThis.navigator?.onLine === false) {
        this.status('Offline. Open the game in another tab or check your internet connection.');
        return;
      }
      try {
        const peer = this.peer;
        if (!peer || peer.destroyed) this.connect();
        else if (peer.disconnected) {
          this.started = now;
          peer.reconnect();
        } else if (peer.open) this.dial();
        else if (now - this.started > dialTimeout) {
          if (this.links.size) peer.disconnect();
          else peer.destroy();
          this.retry('Cannot reach the room service. Retrying…');
        }
      } catch {
        this.retry('Cannot connect. Check your network or try another tab.');
      }
    }

    connect() {
      this.status(this.host ? 'Opening room…' : 'Finding room…');
      this.started = Date.now();
      const peer = this.peer = new Peer(this.host ? this.room : this.tab, { secure: true });
      const current = () => !this.closed && this.peer === peer;
      peer.on('open', () => {
        if (!current()) return;
        if (this.host) {
          this.delay = 1000;
          this.status(this.links.size ? 'Connected' : 'Room ready. Waiting for a camera…');
        } else this.dial();
      });
      peer.on('connection', conn => {
        if (current() && this.host && conn.peer.startsWith(this.room + '-')) this.watch(conn);
        else conn.close();
      });
      peer.on('disconnected', () => {
        if (current()) this.retry('Room service disconnected. Retrying…');
      });
      peer.on('error', error => {
        if (!current()) return;
        if (error.type === 'peer-unavailable' && !this.host) {
          for (const conn of this.pending.keys()) this.cancel(conn);
          this.retry('Room not found. Check the code. Retrying…');
        } else if (error.type === 'browser-incompatible') {
          this.stopped = true;
          this.status('This browser cannot pair phones. Try another tab or browser.');
        } else if (error.type === 'unavailable-id' && this.host) {
          this.retry('Room code in use. Try a new code.');
        } else this.retry('Pairing service unavailable. Check your network. Retrying…');
      });
    }

    dial() {
      if (this.closed || this.host || this.links.size || this.pending.size || !this.peer?.open) return;
      const conn = this.peer.connect(this.room, { reliable: true });
      if (conn) this.watch(conn);
    }

    cancel(conn) {
      this.pending.delete(conn);
      conn.close();
    }

    watch(conn) {
      const id = conn.peer;
      this.pending.set(conn, Date.now());
      const finish = () => {
        const active = this.links.get(id)?.conn === conn;
        if (active) this.drop(id);
        else if (!this.pending.delete(conn)) return;
        if (!this.host) this.retry('Camera connection lost. Retrying…');
      };
      conn.on('error', () => { finish(); conn.close(); });
      conn.on('close', finish);
      conn.on('open', () => {
        if (!this.pending.delete(conn) || this.closed || this.links.has(id)) return conn.close();
        this.attach(id, { conn });
      });
      conn.on('data', body => {
        if (this.links.get(id)?.conn === conn && isObject(body)) this.cb.message?.(id, body);
      });
    }

    send(object, id) {
      if (this.closed || !isObject(object)) return;
      for (const [key, route] of this.links) {
        if (id !== undefined && id !== key) continue;
        if (route.tab) this.post('data', route.tab, object);
        else {
          try { route.conn.send(object); }
          catch { this.drop(key); }
        }
      }
    }

    destroy() {
      if (this.closed) return;
      clearTimeout(this.start);
      clearInterval(this.timer);
      for (const route of this.links.values()) if (route.tab) this.post('bye', route.tab);
      this.closed = true;
      this.channel?.close();
      const active = [...this.links.values()];
      this.links.clear();
      for (const route of active) route.conn?.close();
      for (const conn of this.pending.keys()) this.cancel(conn);
      this.peer?.destroy();
    }
  };
})();
