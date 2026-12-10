// Serverless "same network" multiplayer for a static site.
// GitHub Pages can't run a server, so games are found and relayed through a public MQTT broker
// over secure WebSockets. Games are grouped by a hash of your public IP address, so everyone on
// the same home Wi-Fi sees the same list (the IP itself is never sent). If that lookup fails, or
// players are on different networks, they can type the same room code instead.
import { connect } from '../vendor/mqtt.esm.js';

const qs = new URLSearchParams(location.search);
const BROKERS = qs.get('broker') ? [qs.get('broker')] : [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
const APP = 'skx-racer-v1';

async function sha(text) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(APP + text));
  return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, '0')).join('');
}
export const uid = () => Math.random().toString(36).slice(2, 10);

export class Net {
  constructor() {
    this.id = uid(); this.client = null; this.handlers = {}; this.rooms = new Map();
    this.room = null; this.isHost = false; this.offset = 0; this.netId = null; this.status = 'offline';
  }

  async networkId(code) {
    if (code) return 'code-' + (await sha(code.trim().toUpperCase()));
    if (qs.get('netid')) return 'test-' + qs.get('netid');
    try {
      const r = await fetch('https://api.ipify.org?format=json', { cache: 'no-store' });
      const { ip } = await r.json();
      return 'ip-' + (await sha(ip));
    } catch { return null; }
  }

  async start(code) {
    this.netId = await this.networkId(code);
    if (!this.netId) throw new Error('Could not detect your network. Use a room code instead.');
    this.base = `${APP}/${this.netId}`;
    if (this.client) return;
    for (const url of BROKERS) {
      try { this.client = await this._connect(url); this.status = 'online'; break; } catch (e) { console.warn('broker failed', url, e); }
    }
    if (!this.client) throw new Error('Could not reach the multiplayer relay. Check your internet connection.');
    this.client.on('message', (topic, payload) => this._msg(topic, payload));
  }
  _connect(url) {
    return new Promise((res, rej) => {
      const c = connect(url, { clientId: 'skx_' + this.id, clean: true, connectTimeout: 6000, reconnectPeriod: 2000, keepalive: 20 });
      const t = setTimeout(() => { c.end(true); rej(new Error('timeout')); }, 7000);
      c.once('connect', () => { clearTimeout(t); res(c); });
      c.once('error', e => { clearTimeout(t); c.end(true); rej(e); });
    });
  }

  on(type, fn) { this.handlers[type] = fn; }
  _emit(type, data) { this.handlers[type]?.(data); }

  _msg(topic, payload) {
    const parts = topic.split('/');
    const txt = payload.toString();
    if (parts[2] === 'rooms') {
      const id = parts[3];
      if (!txt) { this.rooms.delete(id); this._emit('rooms', this.roomList()); return; }
      try { const r = JSON.parse(txt); this.rooms.set(id, r); this._emit('rooms', this.roomList()); } catch { }
      return;
    }
    if (parts[2] === 'r' && this.room && parts[3] === this.room) {
      let data; try { data = JSON.parse(txt); } catch { return; }
      if (data.from === this.id) return;
      const type = parts[4];
      if (type === 'ping' && this.isHost) { this.send('pong', { to: data.from, t0: data.t0, th: Date.now() }); return; }
      if (type === 'pong' && data.to === this.id) { this._pong(data); return; }
      this._emit(type, data);
    }
  }

  roomList() {
    const now = Date.now();
    return [...this.rooms.values()].filter(r => now - r.ts < 12000 + Math.abs(this.offset) && r.state === 'lobby');
  }
  watchRooms() { this.client.subscribe(`${this.base}/rooms/+`); }

  host(info) {
    this.isHost = true; this.offset = 0;
    this.room = Math.random().toString(36).slice(2, 7).toUpperCase();
    this.client.subscribe(`${this.base}/r/${this.room}/+`);
    this.roomInfo = { id: this.room, host: this.id, ...info, state: 'lobby', ts: Date.now() };
    const pub = () => this.client.publish(`${this.base}/rooms/${this.room}`, JSON.stringify({ ...this.roomInfo, ts: Date.now() }), { retain: true, qos: 1 });
    pub(); this._beacon = setInterval(pub, 3000);
    return this.room;
  }
  updateRoom(patch) { Object.assign(this.roomInfo, patch); }
  closeRoom() {
    clearInterval(this._beacon);
    if (this.isHost && this.room) this.client.publish(`${this.base}/rooms/${this.room}`, '', { retain: true, qos: 1 });
  }

  async join(roomId) {
    this.isHost = false; this.room = roomId;
    await this.client.subscribeAsync(`${this.base}/r/${roomId}/+`);
    // clock sync against the host: keep the lowest round-trip sample
    this._best = 1e9;
    for (let i = 0; i < 6; i++) setTimeout(() => this.send('ping', { t0: Date.now() }), i * 250);
  }
  _pong({ t0, th }) {
    const t1 = Date.now(), rtt = t1 - t0;
    if (rtt < this._best) { this._best = rtt; this.offset = th - (t0 + t1) / 2; }
  }
  hostNow() { return Date.now() + this.offset; }

  send(type, data = {}) {
    if (!this.client || !this.room) return;
    this.client.publish(`${this.base}/r/${this.room}/${type}`, JSON.stringify({ ...data, from: this.id }), { qos: type === 's' ? 0 : 1 });
  }

  leave() {
    if (this.isHost) this.closeRoom(); else this.send('leave', {});
    if (this.client && this.room) this.client.unsubscribe(`${this.base}/r/${this.room}/+`);
    this.room = null; this.isHost = false;
  }
}
