// Ski Racer — ski cross. Game bootstrap, menus, race loop, camera, HUD and multiplayer glue.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Course, FINISH_S } from './course.js';
import { World } from './world.js';
import { loadSkierTemplate, SkierModel, RACER_COLORS } from './skier.js';
import { Racer } from './racer.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Net, cleanCode } from './net.js';

const $ = id => document.getElementById(id);
const HEAT = 4;                 // ski cross heats are 4 racers; CPUs fill empty places
const MAX_PLAYERS = 4;          // network players per race
const CPU_NAMES = ['Astrid', 'Mathis', 'Kaja', 'Jonas', 'Elodie', 'Bruno', 'Sanna', 'Luca', 'Ines', 'Tobias'];
const STEP = 1 / 120;

// ------------------------------------------------------------------ settings
const settings = Object.assign({ name: '', color: 0, time: 'day', quality: matchMedia('(pointer: coarse)').matches ? 'low' : 'high' },
  JSON.parse(localStorage.getItem('skx-settings') || '{}'));
const save = () => localStorage.setItem('skx-settings', JSON.stringify(settings));

// ------------------------------------------------------------------ renderer
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.quality === 'high', powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 12000);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
let composer, bloom;
function setupComposer() {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.45, 0.97);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
}
setupComposer();
function resize() {
  const w = innerWidth, h = innerHeight;
  const pr = Math.min(devicePixelRatio, settings.quality === 'high' ? 2 : 1.25);
  renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
  composer.setPixelRatio(pr); composer.setSize(w, h);
  bloom.resolution.set(w / 2, h / 2);
  camera.aspect = w / h;
  camera.fov = w / h < 0.8 ? 75 : 62;      // portrait phones get a wider view
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ------------------------------------------------------------------ world
const course = new Course();
let world = null;
function buildWorld(night) {
  if (world && world.night === night && world.quality === settings.quality) return;
  if (world) world.dispose();
  world = new World(scene, course, { night, quality: settings.quality });
  scene.environmentIntensity = night ? 0.15 : 0.6;
  renderer.toneMappingExposure = night ? 1.05 : 0.95;
  bloom.enabled = night && settings.quality === 'high';
  bloom.threshold = 0.97; bloom.strength = 0.7;
}

// ------------------------------------------------------------------ app state
const audio = new Audio();
const net = new Net();
let mode = 'menu';             // menu | lobby | race | results
let race = null;
let lobbyPlayers = [];          // host's view: [{id, name, color}]
const models = new Map();       // racer id -> SkierModel

function getLocal() { return race && race.local; }
const input = new Input(canvas, getLocal);
input.onAnyPress = () => { audio.unlock(); hideHint(); };

// ------------------------------------------------------------------ menu UI
function initMenu() {
  $('name').value = settings.name;
  $('name').addEventListener('input', e => { settings.name = e.target.value.trim(); save(); });
  const sw = $('swatches');
  RACER_COLORS.forEach((c, i) => {
    const b = document.createElement('div'); b.className = 'sw' + (i === settings.color ? ' on' : '');
    b.style.background = '#' + new THREE.Color(c.jacket).getHexString();
    b.onclick = () => { settings.color = i; save(); [...sw.children].forEach((x, j) => x.classList.toggle('on', j === i)); menuSkier(); };
    sw.appendChild(b);
  });
  segment('seg-time', 'time', v => { buildWorld(v === 'night'); menuSkier(); });
  segment('seg-q', 'quality', () => { location.reload(); });
  $('btn-solo').onclick = () => { audio.unlock(); startSolo(); };
  $('btn-mp').onclick = () => { audio.unlock(); openLobby(); };
  $('btn-again').onclick = () => again();
  $('btn-menu').onclick = () => toMenu();
  $('btn-pause').onclick = () => { if (!race || race.done) toMenu(); else $('leave').classList.remove('hidden'); };
  $('btn-leave-yes').onclick = () => { $('leave').classList.add('hidden'); toMenu(); };
  $('btn-leave-no').onclick = () => $('leave').classList.add('hidden');
  $('btn-lobby-back').onclick = () => { clearInterval(hostGame._t); net.leave(); toMenu(); };
  $('btn-host').onclick = () => hostGame();
  $('btn-start').onclick = () => hostStart();
  $('btn-code').onclick = () => joinByCode($('code').value);
  $('code').addEventListener('keydown', e => { if (e.key === 'Enter') joinByCode($('code').value); });
  $('code').addEventListener('input', e => { e.target.value = cleanCode(e.target.value); });
}
function segment(id, key, cb) {
  const el = $(id);
  [...el.children].forEach(b => {
    b.classList.toggle('on', b.dataset.v === settings[key]);
    b.onclick = () => { if (settings[key] === b.dataset.v) return; settings[key] = b.dataset.v; save(); [...el.children].forEach(x => x.classList.toggle('on', x === b)); cb(b.dataset.v); };
  });
}
function show(panel) {
  for (const p of ['menu', 'lobby', 'results']) $(p).classList.toggle('hidden', p !== panel);
  $('hud').classList.toggle('hidden', panel !== 'hud');
}
let toastT;
function toast(msg, ms = 2200) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
const myName = () => settings.name || 'You';

// a skier standing in the gate behind the menu
let menuModel = null;
function menuSkier() {
  if (menuModel) scene.remove(menuModel.root);
  menuModel = new SkierModel(RACER_COLORS[settings.color], 1);
  scene.add(menuModel.root);
}

// ------------------------------------------------------------------ race setup
function makeRoster(humans, seed = Math.random()) {
  // humans: [{id, name, color}] -> roster with lanes, colours and CPU fillers
  const roster = [];
  const used = new Set();
  humans.slice(0, MAX_PLAYERS).forEach(h => {
    let c = h.color; while (used.has(c)) c = (c + 1) % RACER_COLORS.length;
    used.add(c); roster.push({ id: h.id, name: h.name, color: c, cpu: false });
  });
  let r = Math.floor(seed * 1000);
  while (roster.length < HEAT) {
    let c = 0; while (used.has(c)) c++;
    used.add(c);
    roster.push({ id: 'cpu' + roster.length, name: CPU_NAMES[(r++) % CPU_NAMES.length], color: c, cpu: true, skill: 0.62 + ((r * 37) % 30) / 100 });
  }
  // shuffle lanes
  const lanes = roster.map((_, i) => i).sort(() => Math.random() - 0.5);
  roster.forEach((p, i) => p.lane = lanes[i]);
  return roster;
}

function setupRace({ roster, night, startAt, clock, multiplayer, hostId }) {
  buildWorld(night);
  for (const m of models.values()) scene.remove(m.root);
  models.clear();
  if (menuModel) { scene.remove(menuModel.root); menuModel = null; }
  const racers = roster.map(p => {
    const isLocal = p.id === net.id;
    const r = new Racer(course, {
      id: p.id, name: p.name, lane: p.lane, lanes: 6, cpu: p.cpu, skill: p.skill || 0.8,
      colorIndex: p.color, local: isLocal,
      remote: multiplayer && !isLocal && !(p.cpu && net.isHost),
    });
    const m = new SkierModel(RACER_COLORS[p.color], roster.indexOf(p) + 1);
    scene.add(m.root); models.set(p.id, m);
    return r;
  });
  race = {
    racers, local: racers.find(r => r.local), startAt, clock, multiplayer, hostId,
    t: -1, acc: 0, started: false, done: false, finishedAt: null, buffers: new Map(), lastSend: 0,
    countdownShown: null, sentFinish: false, roster, night,
  };
  // progress dots
  const tr = $('progress-track'); tr.innerHTML = '<span class="pflag">🏁</span>';
  for (const r of racers) {
    const d = document.createElement('div'); d.className = 'pdot' + (r.local ? ' me' : '');
    d.style.background = '#' + new THREE.Color(RACER_COLORS[r.colorIndex].jacket).getHexString();
    tr.appendChild(d); r.dot = d;
  }
  $('place-of').textContent = '/ ' + racers.length;
  $('style-n').textContent = '0'; $('combo').textContent = '';
  $('hint').style.opacity = 1; hintHidden = false;
  show('hud'); mode = 'race'; window.__skxRacing = true;
  camState.init = false;
}

function startSolo() {
  // the solo racer uses this device's own random id (never a shared constant: that broke multiplayer)
  const roster = makeRoster([{ id: net.id, name: myName(), color: settings.color }]);
  setupRace({ roster, night: settings.time === 'night', startAt: Date.now() + 4200, clock: () => Date.now(), multiplayer: false });
}

// ------------------------------------------------------------------ multiplayer lobby
async function openLobby() {
  show('lobby'); mode = 'lobby';
  $('lobby-title').textContent = 'Play with people at home';
  $('lobby-status').textContent = 'Connecting to the game relay…';
  $('room-list').innerHTML = ''; roomsSig = null; $('lobby-players').classList.add('hidden');
  $('host-code').classList.add('hidden'); $('join-box').classList.remove('hidden');
  $('btn-host').classList.remove('hidden'); $('btn-start').classList.add('hidden');
  $('btn-host').disabled = true;
  net.on('status', relayStatus);
  try { await net.start(); }
  catch (e) { $('lobby-status').textContent = e.message; $('btn-host').disabled = false; return; }
  $('btn-host').disabled = false;
  net.on('rooms', renderRooms);
  net.watchRooms();
  relayStatus();
  renderRooms(net.roomList());
  clearInterval(openLobby._t); openLobby._t = setInterval(() => mode === 'lobby' && !net.room && renderRooms(net.roomList()), 2000);
}
function relayStatus() {
  if (mode !== 'lobby' || net.room) return;
  $('lobby-status').textContent = net.online
    ? `Connected (${net.brokerNames}). Games hosted on your Wi-Fi appear below, or type a game code.`
    : 'Reconnecting to the game relay…';
}
let roomsSig = '';
function renderRooms(list) {
  if (net.room) return;
  const sig = JSON.stringify(list.map(r => [r.id, r.name, r.count, r.night]));
  if (sig === roomsSig) return;          // only redraw when something changed (keeps Join buttons tappable)
  roomsSig = sig;
  const el = $('room-list'); el.innerHTML = '';
  if (!list.length) { el.innerHTML = '<p class="tiny">No games found on this Wi-Fi yet. If a friend is hosting, type the game code on their screen below.</p>'; return; }
  for (const r of list) {
    const d = document.createElement('div'); d.className = 'room';
    const full = (r.count || 1) >= MAX_PLAYERS;
    d.innerHTML = `<div><b>${esc(r.name)}'s race</b><span>${r.count || 1}/${MAX_PLAYERS} players · ${r.night ? '🌙 Night' : '☀︎ Day'}</span></div>`;
    const b = document.createElement('button'); b.textContent = full ? 'Full' : 'Join'; b.disabled = full;
    b.onclick = () => joinGame(r);
    d.appendChild(b); el.appendChild(d);
  }
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderPlayers(players, hostView) {
  const el = $('lobby-players'); el.classList.remove('hidden'); el.innerHTML = '';
  players.forEach(p => {
    const d = document.createElement('div'); d.className = 'pl';
    d.innerHTML = `<i style="background:#${new THREE.Color(RACER_COLORS[p.color].jacket).getHexString()}"></i>${esc(p.name)}${p.id === net.id ? ' (you)' : ''}`;
    el.appendChild(d);
  });
  const cpus = HEAT - players.length;
  if (cpus > 0) { const d = document.createElement('div'); d.className = 'pl'; d.innerHTML = `<i style="background:#555"></i>+ ${cpus} CPU racer${cpus > 1 ? 's' : ''}`; el.appendChild(d); }
  $('room-list').innerHTML = ''; roomsSig = null;
  $('lobby-status').textContent = hostView ? `Up to ${MAX_PLAYERS} players. Start when everyone's in.` : 'Joined! Waiting for the host to start…';
}

function hostGame() {
  if (!net.online) { toast('Not connected to the game relay yet'); return; }
  const night = settings.time === 'night';
  const code = net.host({ name: myName(), night, count: 1 });
  lobbyPlayers = [{ id: net.id, name: myName(), color: settings.color }];
  $('lobby-title').textContent = `Hosting · ${night ? '🌙 Night' : '☀︎ Day'}`;
  $('host-code').classList.remove('hidden'); $('host-code-n').textContent = code;
  $('join-box').classList.add('hidden');
  $('btn-host').classList.add('hidden'); $('btn-start').classList.remove('hidden');
  clearInterval(hostGame._t); hostGame._t = setInterval(() => net.isHost && mode === 'lobby' && syncLobby(), 3000);
  renderPlayers(lobbyPlayers, true);
  net.on('join', d => {
    if (lobbyPlayers.find(p => p.id === d.from)) { syncLobby(); return; }
    if (lobbyPlayers.length >= MAX_PLAYERS || (race && !race.done)) { net.send('full', { to: d.from }); return; }
    let color = (d.color | 0) % RACER_COLORS.length;            // give everyone a different suit colour
    while (lobbyPlayers.some(p => p.color === color)) color = (color + 1) % RACER_COLORS.length;
    lobbyPlayers.push({ id: d.from, name: (d.name || 'Racer').slice(0, 14), color });
    syncLobby(); toast(`${d.name} joined`);
  });
  net.on('leave', d => {
    lobbyPlayers = lobbyPlayers.filter(p => p.id !== d.from); syncLobby();
    if (race) { const r = race.racers.find(x => x.id === d.from); if (r && !r.finished) r.dnf = true; }
  });
  net.on('s', onState);
}
function syncLobby() {
  net.updateRoom({ count: lobbyPlayers.length });
  net.send('lobby', { players: lobbyPlayers, night: settings.time === 'night', host: myName() });
  if (mode === 'lobby') renderPlayers(lobbyPlayers, true);
}
function hostStart() {
  const roster = makeRoster(lobbyPlayers);
  const startAt = Date.now() + 4800;
  const night = settings.time === 'night';
  net.updateRoom({ state: 'racing' });
  net.send('start', { roster, startAt, night });
  setupRace({ roster, night, startAt, clock: () => Date.now(), multiplayer: true, hostId: net.id });
}

async function joinGame(room) { joinByCode(room.id, room.name); }
function joinByCode(raw, hostName) {
  const code = cleanCode(raw);
  if (code.length < 4) { toast('Game codes are 4 letters or numbers'); return; }
  if (!net.online) { toast('Not connected to the game relay yet'); return; }
  net.join(code);
  $('lobby-title').textContent = hostName ? `${hostName}'s race` : `Joining game ${code}…`;
  $('lobby-status').textContent = 'Asking the host to let you in…';
  $('btn-host').classList.add('hidden'); $('join-box').classList.add('hidden'); $('room-list').innerHTML = '';
  let answered = false, tries = 0;
  const ask = () => {
    if (answered || net.room !== code) return;
    if (tries++ >= 4) {
      toast(`No game found with code ${code}`, 3000); net.leave(); openLobby(); return;
    }
    net.send('join', { name: myName(), color: settings.color });
    setTimeout(ask, 2500);
  };
  setTimeout(ask, 400);
  net.on('lobby', d => {
    answered = true;
    if (d.host) $('lobby-title').textContent = `${d.host}'s race · ${d.night ? '🌙 Night' : '☀︎ Day'}`;
    if (mode === 'lobby' || mode === 'results') renderPlayers(d.players, false);
  });
  net.on('full', d => { if (d.to === net.id) { answered = true; toast('That race is full'); net.leave(); openLobby(); } });
  net.on('start', d => {
    answered = true;
    setupRace({ roster: d.roster, night: d.night, startAt: d.startAt, clock: () => net.hostNow(), multiplayer: true, hostId: d.from });
  });
  net.on('s', onState);
  net.on('bye', () => { toast('The host ended the game'); net.leave(); toMenu(); });
}

// incoming racer snapshots (players send their own; the host also sends CPUs)
function onState(d) {
  if (!race) return;
  for (const snap of d.list || []) {
    const r = race.racers.find(x => x.id === snap.i);
    if (!r || r.local || !r.remote) continue;
    let b = race.buffers.get(r.id); if (!b) race.buffers.set(r.id, b = []);
    b.push({ t: d.t, ...snap });
    if (b.length > 30) b.shift();
  }
}
function interpolateRemote(r, now) {
  const b = race.buffers.get(r.id); if (!b || !b.length) return;
  const rt = now - 120;    // render 120 ms in the past for smooth interpolation
  let i = b.findIndex(x => x.t > rt);
  if (i <= 0) { r.applySnapshot(b[i === 0 ? 0 : b.length - 1]); return; }
  const a = b[i - 1], c = b[i], k = THREE.MathUtils.clamp((rt - a.t) / Math.max(1, c.t - a.t), 0, 1);
  const L = (p, q) => p + (q - p) * k;
  r.applySnapshot({ ...c, s: L(a.s, c.s), d: L(a.d, c.d), y: L(a.y, c.y), v: L(a.v, c.v), p: L(a.p, c.p), l: L(a.l, c.l),
    c: L(a.c, c.c), k: L(a.k, c.k), g: L(a.g, c.g), sp: L(a.sp, c.sp), fl: L(a.fl, c.fl), x: L(a.x, c.x) });
}

// ------------------------------------------------------------------ race loop
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : (n % 10 < 4 ? n % 10 : 0)] || 'th');
const fmt = t => { if (t == null) return 'DNF'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };
let hintHidden = false;
function hideHint() { if (!hintHidden && race && race.t > 0) { hintHidden = true; $('hint').style.opacity = 0; } }

function standings() {
  return [...race.racers].sort((a, b) => {
    if (a.finished && b.finished) return (a.finishTime ?? 1e9) - (b.finishTime ?? 1e9);
    if (a.finished) return -1; if (b.finished) return 1;
    return b.s - a.s;
  });
}

function updateRace(dt) {
  const now = race.clock();
  const t = (now - race.startAt) / 1000;    // race clock (negative during countdown)
  race.t = t;

  // countdown
  const cd = t < 0 ? Math.ceil(-t) : (t < 0.9 ? 0 : null);
  if (cd !== race.countdownShown) {
    race.countdownShown = cd;
    $('countdown').textContent = cd == null ? '' : (cd === 0 ? 'GO!' : (cd <= 3 ? cd : ''));
    if (cd != null && cd <= 3 && cd > 0) audio.event('beep');
    if (cd === 0) { audio.event('go'); audio.event('gate'); }
  }
  const go = t >= 0;
  if (go && !race.started) {
    race.started = true;
    for (const r of race.racers) r.startBoost = r.cpu ? 0.6 + r.skill * 1.4 : (r.input.hold ? 1.8 : 0.7);
  }
  world.setGates(go);

  const simulated = race.racers.filter(r => !r.remote);
  input.update(dt);
  race.acc += Math.min(dt, 0.1);
  while (race.acc >= STEP) {
    race.acc -= STEP;
    for (const r of simulated) {
      if (r.cpu) r.think(STEP, race.racers, t);
      r.step(STEP, race.racers, go);
      for (const e of r.events) handleEvent(r, e, t);
    }
  }
  for (const r of race.racers) if (r.remote) interpolateRemote(r, now);

  // network: send my racer (and CPUs if host) at 15 Hz
  if (race.multiplayer && now - race.lastSend > 66) {
    race.lastSend = now;
    const list = race.racers.filter(r => r.local || (r.cpu && net.isHost)).map(r => r.snapshot());
    net.send('s', { t: now, list });
  }

  // finish handling
  const me = race.local;
  if (me.finished && race.finishedAt == null) race.finishedAt = now;
  const everyone = race.racers.every(r => r.finished || r.dnf);
  if (!race.done && race.finishedAt != null && (everyone || now - race.finishedAt > 20000)) endRace();
  if (!race.done && t > 240) endRace();
}

function handleEvent(r, e, t) {
  if (e === 'finish') {
    // exact crossing time (interpolated back to the line)
    r.finishTime = Math.max(0, t - (r.s - FINISH_S) / Math.max(1, r.v));
    if (r.local) { audio.event('finish'); showTrick(`${ordinal(standings().indexOf(r) + 1)} place!  ${fmt(r.finishTime)}`, 3); }
    return;
  }
  const me = race.local;
  const near = r === me ? 1 : THREE.MathUtils.clamp(1 - Math.abs(r.s - me.s) / 40, 0, 0.6);
  audio.event(e, near);
  if (r === me && e === 'trick') showTrick(r.trickLabel, 1.6);
  if (r === me && e === 'crash') { showTrick('Wipeout!', 1.4); navigator.vibrate?.(120); }
  if (r === me && e === 'landHard') navigator.vibrate?.(40);
}
let trickT = 0;
function showTrick(text, sec) { const el = $('trick'); el.textContent = text; el.classList.add('show'); trickT = sec; }

function endRace() {
  race.done = true;
  const st = standings();
  const tbl = $('res-table'); tbl.innerHTML = '<tr><td></td><td>Racer</td><td class="t">Time</td><td class="t">Style</td></tr>';
  st.forEach((r, i) => {
    const tr = document.createElement('tr'); if (r.local) tr.className = 'me';
    tr.innerHTML = `<td class="pos">${i + 1}</td><td>${esc(r.name)}${r.cpu ? ' <small>CPU</small>' : ''}</td><td class="t">${fmt(r.finished ? r.finishTime : null)}</td><td class="t">${r.style | 0}</td>`;
    tbl.appendChild(tr);
  });
  const place = st.indexOf(race.local) + 1;
  $('res-title').textContent = place === 1 ? '🏆 You won the heat!' : `You finished ${ordinal(place)} of ${st.length}`;
  $('btn-again').classList.toggle('hidden', race.multiplayer && !net.isHost);
  $('btn-again').textContent = race.multiplayer ? 'Race again (everyone)' : 'Race again';
  show('results'); mode = 'results'; window.__skxRacing = false;
  if (race.multiplayer && net.isHost) { net.updateRoom({ state: 'lobby' }); }
}
function again() {
  if (race && race.multiplayer) { if (net.isHost) hostStart(); return; }
  startSolo();
}
function toMenu() {
  if (race && race.multiplayer) { if (net.isHost) net.send('bye', {}); net.leave(); }
  race = null; mode = 'menu'; window.__skxRacing = false;
  for (const m of models.values()) scene.remove(m.root);
  models.clear();
  buildWorld(settings.time === 'night'); menuSkier();
  show('menu');
}

// ------------------------------------------------------------------ visuals per racer
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _x = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _qs = new THREE.Quaternion(), _qf = new THREE.Quaternion(), _ql = new THREE.Quaternion();
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
function placeModel(r, m, t, dt) {
  const C = course;
  C.toWorld(r.s, r.d, 0, m.root.position); m.root.position.y = r.y;
  const yaw = C.headingAt(r.s) - r.psi;
  _f.set(Math.sin(yaw), 0, Math.cos(yaw));
  if (!r.air && r.crash <= 0) C.normal(r.s, r.d, _u); else _u.set(0, 1, 0).lerp(C.normal(r.s, r.d), 0.5).normalize();
  _x.crossVectors(_u, _f).normalize(); _f.crossVectors(_x, _u).normalize();
  _m.makeBasis(_x, _u, _f); _q.setFromRotationMatrix(_m);
  m.root.quaternion.slerp(_q, m._placed ? Math.min(1, dt * 14) : 1); m._placed = true;
  // tricks + lean + crash tumble
  _qs.setFromAxisAngle(AY, r.spin);
  _qf.setFromAxisAngle(AX, -r.flip);
  const crashRoll = r.crash > 0 ? Math.sin(Math.min(1, (1.6 - r.crash) * 2) * Math.PI * 0.5) * 1.35 : 0;
  // edge angle rolls the whole skier about the skis; tricks spin/flip about the hips
  _ql.setFromAxisAngle(AZ, r.lean + crashRoll * (r.d > 0 ? -1 : 1));
  m.leanG.quaternion.copy(_ql);
  m.tilt.quaternion.copy(_qs).multiply(_qf);
  const onSnow = !r.air && r.crash <= 0;
  m.pose({ crouch: r.crouch, tuck: r.tuck, grab: r.grab, land: r.land, crash: r.crash > 0 ? 1 : 0,
    steer: r.input.steer || r.psi / 0.55, lean: onSnow ? r.lean : 0, absorb: r.absorb || 0,
    twist: onSnow ? r.psi * 0.75 : 0, plant: r.plant || 0, t });
  // spray from the skis when carving hard or landing
  if (!r.air && r.v > 6 && (r.edge > 0.35 || r.land > 0.3)) {
    const n = Math.round((r.edge + r.land) * 3 * (settings.quality === 'high' ? 1 : 0.5));
    const side = r.psi > 0 ? -1 : 1;
    _x.set(-Math.cos(yaw) * side * 3, 1.5, Math.sin(yaw) * side * 3).addScaledVector(_f, -r.v * 0.3);
    world.emitSpray(m.root.position, _x, n);
  }
}

// ------------------------------------------------------------------ camera
const camState = { pos: new THREE.Vector3(), look: new THREE.Vector3(), yaw: 0, init: false };
function updateCamera(dt, t) {
  const C = course;
  if (mode === 'menu' || mode === 'lobby' || !race) {
    // the finish arena: your skier in the run-out, finish arch and grandstands behind
    const ms = FINISH_S + 16;
    const p = C.toWorld(ms, 0), q = C.toWorld(ms + 6.5, 2.2 + Math.sin(t * 0.15) * 0.8);
    camera.position.set(q.x, q.y + 1.5 + Math.sin(t * 0.1) * 0.2, q.z);
    camera.lookAt(p.x, p.y + 1.6, p.z);
    world.update(dt, t, p, camera);
    world.cheer(t, 0.4);
    if (menuModel) {
      menuModel.root.position.copy(C.toWorld(ms, 0.6)); menuModel.root.rotation.y = C.headingAt(ms) + Math.PI * 0.82;
      menuModel.pose({ crouch: 0.15 + Math.sin(t * 1.5) * 0.05, tuck: 0, grab: 0, land: 0, steer: 0, t });
    }
    return;
  }
  const r = race.local;
  const target = models.get(r.id).root.position;
  const yaw = C.headingAt(r.s) - r.psi * 0.35;
  if (!camState.init) { camState.yaw = yaw; camState.pos.copy(target); camState.init = true; }
  camState.yaw += (yaw - camState.yaw) * Math.min(1, dt * 3);
  const f = _f.set(Math.sin(camState.yaw), 0, Math.cos(camState.yaw));
  const back = 5.4 + r.v * 0.05, up = 3.0 - r.tuck * 0.35 + (r.air ? 0.5 : 0);
  const want = new THREE.Vector3().copy(target).addScaledVector(f, -back); want.y += up;
  camState.pos.lerp(want, Math.min(1, dt * 6));
  // never below the snow, and keep a clear line of sight over rollers, kicker crests and berms
  const cs = Math.max(0, r.s - back), cd = r.d * 0.85;
  camState.pos.y = Math.max(camState.pos.y, C.surfaceY(cs, cd) + 1.6);
  const headY = target.y + 1.1;
  let lift = 0;
  for (let i = 1; i < 10; i++) {
    const k = i / 10, si = cs + (r.s - cs) * k, di = cd + (r.d - cd) * k;
    const lineY = camState.pos.y + lift + (headY - camState.pos.y - lift) * k;
    const snowY = C.surfaceY(si, di) + 0.35;
    if (snowY > lineY) lift = Math.max(lift, (snowY - lineY) / (1 - k));
  }
  camState.lift = THREE.MathUtils.lerp(camState.lift || 0, lift, Math.min(1, dt * (lift > (camState.lift || 0) ? 20 : 3)));
  const look = new THREE.Vector3().copy(target).addScaledVector(f, 6.5); look.y += 0.4;
  camState.look.lerp(look, Math.min(1, dt * 8));
  camera.position.copy(camState.pos); camera.position.y += camState.lift;
  if (r.crash > 0) camera.position.y += Math.sin(t * 40) * 0.03;
  camera.lookAt(camState.look);
  world.update(dt, t, target, camera);
}

// ------------------------------------------------------------------ HUD
function updateHUD(dt) {
  const r = race.local;
  $('time').textContent = fmt(Math.max(0, r.finished ? r.finishTime : race.t));
  const st = standings(), place = st.indexOf(r) + 1;
  $('place-n').textContent = ordinal(place);
  $('speed-n').textContent = Math.round(r.v * 3.6);
  $('style-n').textContent = r.style | 0;
  $('combo').textContent = r.combo > 1 ? 'x' + r.combo : '';
  for (const x of race.racers) x.dot.style.left = (x.progress * 100).toFixed(1) + '%';
  if (trickT > 0) { trickT -= dt; if (trickT <= 0) $('trick').classList.remove('show'); }
}

// ------------------------------------------------------------------ main loop
let elapsed = 0, lastT = performance.now();
function frame() {
  const nowT = performance.now();
  const dt = Math.min((nowT - lastT) / 1000, 0.1); lastT = nowT;
  elapsed += dt;
  if (race && mode === 'race') {
    updateRace(dt);
    for (const r of race.racers) placeModel(r, models.get(r.id), elapsed, dt);
    updateHUD(dt);
    audio.update(dt, race.local, THREE.MathUtils.clamp(1 - Math.abs(race.local.s - FINISH_S) / 120, 0, 1));
    world.cheer(elapsed, THREE.MathUtils.clamp(1 - Math.abs(race.local.s - FINISH_S) / 80, 0, 1));
  } else if (race && mode === 'results') {
    updateRace(dt);   // others keep racing behind the results panel
    for (const r of race.racers) placeModel(r, models.get(r.id), elapsed, dt);
  }
  updateCamera(dt, elapsed);
  if (bloom.enabled) composer.render(); else renderer.render(scene, camera);
}

// ------------------------------------------------------------------ version check
// version.json is fetched fresh on every load (bypassing all caches) and shown on the menu;
// players get a note when the game has been updated since they last played.
async function checkVersion() {
  try {
    const v = await (await fetch('version.json', { cache: 'no-store' })).json();
    $('version').textContent = `Version ${v.version}`;
    const last = localStorage.getItem('skx-version');
    if (last && last !== v.version) toast(`Updated to version ${v.version}`, 3500);
    localStorage.setItem('skx-version', v.version);
  } catch { /* offline: the cached game still runs */ }
}

// ------------------------------------------------------------------ errors
// If anything goes wrong, say so on screen (so it can be reported) instead of freezing.
function fatal(msg) {
  const el = $('fatal'); if (!el || !el.classList.contains('hidden')) return;
  $('fatal-msg').textContent = String(msg).slice(0, 300);
  el.classList.remove('hidden');
  try { renderer.setAnimationLoop(null); } catch { }
  try { if (race && race.multiplayer) net.leave(); } catch { }
}
// only errors from the game's own code are fatal; relay/network hiccups are retried quietly
const ours = stack => /\/js\/(main|racer|skier|world|course|input|audio)\.js/.test(String(stack || ''));
addEventListener('error', e => { if (ours(e.filename) || ours(e.error?.stack)) fatal(e.message); });
addEventListener('unhandledrejection', e => { if (ours(e.reason?.stack)) fatal(e.reason.message); else console.warn(e.reason); });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fatal('The graphics ran out of memory (WebGL context lost). Try Battery saver graphics.'); });

// ------------------------------------------------------------------ boot
async function boot() {
  const msg = $('loading-msg');
  try {
    buildWorld(settings.time === 'night');
    msg.textContent = 'Fitting helmets…';
    await loadSkierTemplate('models/Xbot.glb');
    menuSkier();
    initMenu();
    renderer.setAnimationLoop(frame);
    $('loading').style.opacity = 0; setTimeout(() => $('loading').remove(), 600);
    show('menu');
    checkVersion();
  } catch (e) {
    console.error(e); msg.textContent = 'Could not start: ' + e.message;
  }
}
boot();

// test hooks for headless screenshots
window.__skx = { scene, get netId() { return net.id; }, get race() { return race; }, models, updateCamera, placeModel, startSolo, setupRace, course, get world() { return world; }, settings, camera, renderer, frame };
