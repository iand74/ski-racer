// Serverless multiplayer for a static site.
// GitHub Pages can't run a server, so games are found and relayed through free public MQTT brokers
// over secure WebSockets. Every player connects to all the brokers it can reach and publishes to
// each of them, so two phones still meet even if one of them can't reach a particular broker.
//
// Two ways to find a game:
//  * Game code: the host gets a short code (e.g. K7QF). Typing it joins from any network. Always works.
//  * Auto-list: hosts are also listed for everyone whose public IP hashes the same (same home Wi-Fi).
//    iPhones with Private Relay / "Limit IP Address Tracking" can show a different IP, so this is a bonus.
import { connect } from '../vendor/mqtt.esm.js';

const qs = new URLSearchParams(location.search);
const BROKERS = qs.get('broker') ? qs.get('broker').split(',') : [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const APP = 'skx-racer-v2';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O or 1/I confusion

async function sha(text) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(APP + text));
  return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, '0')).join('');
}
export const uid = () => Math.random().toString(36).slice(2, 10);
export const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

export class Net {
  constructor() {
    this.id = uid(); this.clients = []; this.handlers = {}; this.rooms = new Map();
    this.room = null; this.isHost = false; this.offset = 0; this.netId = null;
    this.subs = new Set(); this.seen = new Set(); this.seenQ = [];
    this.lastError = '';
  }
  get online() { return this.clients.some(c => c.connected); }
  get brokerNames() { return this.clients.filter(c => c.connected).map(c => c._skxName).join(' + '); }

  async networkId() {
    if (qs.get('netid')) return 'test-' + qs.get('netid');
    try {
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 4000);
      const r = await fetch('https://api.ipify.org?format=json', { cache: 'no-store', signal: ctl.signal });
      const { ip } = await r.json();
      return 'ip-' + (await sha(ip));
    } catch { return null; }
  }

  // Connect to every broker in parallel; resolve as soon as one is up (others keep joining in the background).
  async start() {
    if (!this.netId) this.netId = await this.networkId();
    if (this.clients.length) { if (this.online) return; await this._waitOnline(8000); if (this.online) return; }
    if (!this.clients.length) BROKERS.forEach(url => this._open(url));
    await this._waitOnline(9000);
    // give the second relay a moment too, so everyone shares at least one of them
    const t0 = Date.now();
    while (this.online && this.clients.some(c => !c.connected) && Date.now() - t0 < 2500) await new Promise(r => setTimeout(r, 100));
    if (!this.online) throw new Error(`Can't reach the game relay${this.lastError ? ' (' + this.lastError + ')' : ''}. Check the internet connection, then try again.`);
  }
  _waitOnline(ms) {
    return new Promise(res => {
      const t0 = Date.now();
      const iv = setInterval(() => { if (this.online || Date.now() - t0 > ms) { clearInterval(iv); res(); } }, 100);
    });
  }
  _open(url) {
    const c = connect(url, { clientId: 'skx_' + this.id + '_' + this.clients.length, clean: true, connectTimeout: 8000, reconnectPeriod: 3000, keepalive: 20 });
    c._skxName = new URL(url).hostname.split('.').slice(-2, -1)[0] || new URL(url).host;
    c.on('connect', () => { for (const t of this.subs) c.subscribe(t); this._emit('status'); });
    c.on('close', () => this._emit('status'));
    c.on('error', e => { this.lastError = e?.message || String(e); console.warn('relay', url, e); });
    c.on('message', (topic, payload) => this._msg(topic, payload));
    this.clients.push(c);
  }
  _sub(topic) { this.subs.add(topic); for (const c of this.clients) if (c.connected) c.subscribe(topic); }
  _unsub(topic) { this.subs.delete(topic); for (const c of this.clients) if (c.connected) c.unsubscribe(topic); }
  _pub(topic, payload, opts) { for (const c of this.clients) if (c.connected) c.publish(topic, payload, opts); }

  on(type, fn) { this.handlers[type] = fn; }
  _emit(type, data) { this.handlers[type]?.(data); }

  _msg(topic, payload) {
    const parts = topic.split('/');            // APP / ...
    const txt = payload.toString();
    if (parts[1] === 'lan' && parts[3] === 'rooms') {
      const id = parts[4];
      if (!txt) { this.rooms.delete(id); this._emit('rooms', this.roomList()); return; }
      try { this.rooms.set(id, JSON.parse(txt)); this._emit('rooms', this.roomList()); } catch { }
      return;
    }
    if (parts[1] === 'g' && this.room && parts[2] === this.room) {
      let data; try { data = JSON.parse(txt); } catch { return; }
      if (data.from === this.id) return;
      if (data.mid) {                           // the same message arrives once per broker: keep the first
        if (this.seen.has(data.mid)) return;
        this.seen.add(data.mid); this.seenQ.push(data.mid);
        if (this.seenQ.length > 2000) this.seen.delete(this.seenQ.shift());
      }
      const type = parts[3];
      if (type === 'ping' && this.isHost) { this.send('pong', { to: data.from, t0: data.t0, th: Date.now() }); return; }
      if (type === 'pong' && data.to === this.id) { this._pong(data); return; }
      this._emit(type, data);
    }
  }

  roomList() {
    const now = Date.now();
    return [...this.rooms.values()].filter(r => Math.abs(now - r.ts) < 60000 && r.state === 'lobby');
  }
  watchRooms() { if (this.netId) this._sub(`${APP}/lan/${this.netId}/rooms/+`); }

  host(info) {
    this.isHost = true; this.offset = 0;
    this.room = Array.from({ length: 4 }, () => CODE_CHARS[(Math.random() * CODE_CHARS.length) | 0]).join('');
    this._sub(`${APP}/g/${this.room}/+`);
    this.roomInfo = { id: this.room, host: this.id, ...info, state: 'lobby', ts: Date.now() };
    const pub = () => { if (this.netId) this._pub(`${APP}/lan/${this.netId}/rooms/${this.room}`, JSON.stringify({ ...this.roomInfo, ts: Date.now() }), { retain: true, qos: 1 }); };
    pub(); clearInterval(this._beacon); this._beacon = setInterval(pub, 3000);
    return this.room;
  }
  updateRoom(patch) { Object.assign(this.roomInfo, patch); }
  closeRoom() {
    clearInterval(this._beacon);
    if (this.isHost && this.room && this.netId) this._pub(`${APP}/lan/${this.netId}/rooms/${this.room}`, '', { retain: true, qos: 1 });
  }

  join(code) {
    this.isHost = false; this.room = cleanCode(code);
    this._sub(`${APP}/g/${this.room}/+`);
    // clock sync against the host: keep the lowest round-trip sample
    this._best = 1e9;
    for (let i = 0; i < 6; i++) setTimeout(() => this.send('ping', { t0: Date.now() }), 300 + i * 250);
  }
  _pong({ t0, th }) {
    const t1 = Date.now(), rtt = t1 - t0;
    if (rtt < this._best) { this._best = rtt; this.offset = th - (t0 + t1) / 2; }
  }
  hostNow() { return Date.now() + this.offset; }

  send(type, data = {}) {
    if (!this.room) return;
    this._pub(`${APP}/g/${this.room}/${type}`, JSON.stringify({ ...data, from: this.id, mid: uid() }), { qos: type === 's' ? 0 : 1 });
  }

  leave() {
    if (this.isHost) this.closeRoom(); else this.send('leave', {});
    if (this.room) this._unsub(`${APP}/g/${this.room}/+`);
    this.room = null; this.isHost = false;
  }
}
