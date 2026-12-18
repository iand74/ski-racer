// Racer physics in track space + CPU driver + trick tracking.
import * as THREE from 'three';
import { FINISH_S } from './course.js';

const G = 9.81;
const MU = 0.045;            // snow friction
const DRAG_UP = 0.0046;      // air drag coefficient (per m) standing
const DRAG_TUCK = 0.0025;    // tucked
const MAX_PSI = 0.55;        // max carve angle relative to the fall line of the course

export const TRICKS = { spin: 'Spin', flip: 'Backflip', grab: 'Grab' };

export class Racer {
  constructor(course, { id, name, lane = 0, lanes = 4, cpu = false, skill = 0.8, colorIndex = 0, local = false, remote = false }) {
    this.course = course; this.id = id; this.name = name; this.cpu = cpu; this.skill = skill;
    this.colorIndex = colorIndex; this.local = local; this.remote = remote;
    this.s = 1.2;
    this.d = (lane - (lanes - 1) / 2) * 2.2;
    this.y = course.surfaceY(this.s, this.d);
    this.v = 0; this.vy = 0; this.psi = 0; this.vlat = 0;
    this.air = false; this.airTime = 0;
    this.crouch = 0; this.tuck = 0; this.grab = 0; this.land = 0; this.crash = 0;
    this.charge = 0; this.steer = 0; this.lean = 0;
    this.spin = 0; this.flip = 0; this.spinVel = 0; this.flipVel = 0;
    this.finished = false; this.finishTime = null; this.started = false;
    this.style = 0; this.combo = 1; this.trickLabel = ''; this.trickTimer = 0;
    this.input = { steer: 0, hold: false, pop: false, flip: false, spin: 0, grab: false };
    this.events = [];       // sound / ui events produced during the step
    this.edge = 0;          // carving intensity (for spray & sound)
    this._aiNoise = Math.random() * 100;
    this.bumpCooldown = 0;
  }

  get progress() { return Math.min(1, this.s / FINISH_S); }
  get speedKmh() { return this.v * 3.6; }

  // ------------------------------------------------------------------ CPU driver
  think(dt, others, t) {
    const C = this.course, inp = this.input;
    const look = this.s + 14 + this.v * 0.6;
    // racing line: hug the inside of upcoming turns, drift wide on straights
    const kAhead = C.curvAt(look);
    const w = C.widthAt(this.s) / 2 - 1.3;
    let target = THREE.MathUtils.clamp(-kAhead * 220, -w, w); // inside of a left turn is -d (left)
    target += Math.sin(t * 0.3 + this._aiNoise) * 1.2 * (1 - this.skill);
    // avoid racers just ahead
    for (const o of others) {
      if (o === this || o.finished) continue;
      const ds = o.s - this.s;
      if (ds > 0 && ds < 9 && Math.abs(o.d - target) < 1.6) target += (o.d > this.d ? -1 : 1) * 2.2;
    }
    target = THREE.MathUtils.clamp(target, -w, w);
    // steer = desired heading toward target + counter the turn drift
    const err = target - this.d;
    const desPsi = THREE.MathUtils.clamp(err * 0.12, -0.35, 0.35) - this.vlat * 0.12;
    inp.steer = THREE.MathUtils.clamp(desPsi / MAX_PSI, -1, 1);
    // tuck on straights and while it's safe
    const k = C.nextKicker(this.s);
    const toLip = k ? k.lip - this.s : 999;
    inp.hold = !this.air && Math.abs(kAhead) < 0.012 + this.skill * 0.006;
    // absorb kickers when going fast (no pop), small pop at slow speed
    if (k && toLip < 3 && toLip > 0 && this.v < 15) { inp.hold = true; } else if (k && toLip < 0.5) inp.hold = false;
    inp.flip = false; inp.spin = 0; inp.grab = false;
    // occasional style grab on big air
    if (this.air && this.airTime > 0.3 && this.vy > -1.5 && this.skill > 0.6 && (this._aiNoise % 1) > 0.5) inp.grab = true;
  }

  // ------------------------------------------------------------------ physics step (fixed dt)
  step(dt, others, raceStarted) {
    const C = this.course, inp = this.input;
    this.events.length = 0;
    if (this.finished && this.v < 0.3) { this.v = 0; return; }
    if (!raceStarted) {             // waiting in the gate: crouch to charge
      this.crouch = THREE.MathUtils.lerp(this.crouch, inp.hold ? 0.8 : 0.3, dt * 6);
      this.y = C.surfaceY(this.s, this.d);
      return;
    }
    if (!this.started) { this.started = true; this.v = 2.5 + (this.startBoost || 0); }

    this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    this.trickTimer = Math.max(0, this.trickTimer - dt);
    this.land = Math.max(0, this.land - dt * 2.5);
    this.absorb = THREE.MathUtils.lerp(this.absorb || 0, this.air ? -0.1 : (this._absTarget || 0), Math.min(1, dt * 7));
    // pole plant at each edge change (when the carve direction flips)
    const dir = Math.abs(this.psi) > 0.12 ? Math.sign(this.psi) : 0;
    if (dir && dir !== this._lastDir && !this.air) this.plant = 1;
    if (dir) this._lastDir = dir;
    this.plant = Math.max(0, (this.plant || 0) - dt * 2.2);

    // crash recovery
    if (this.crash > 0) {
      this.crash -= dt;
      this.v *= Math.exp(-dt * 1.6);
      this.psi *= 0.9;
      this.s += this.v * dt; this.y = C.surfaceY(this.s, this.d); this.vy = 0;
      if (this.crash <= 0) { this.crash = 0; this.events.push('recover'); }
      this._finishCheck();
      return;
    }

    const steerIn = this.finished ? 0 : inp.steer;
    if (!this.air) {
      // ---------------------------------------------------------------- ground
      this.psi = THREE.MathUtils.lerp(this.psi, steerIn * MAX_PSI, Math.min(1, dt * 5));
      const wantTuck = inp.hold && Math.abs(steerIn) < 0.35;
      this.tuck = THREE.MathUtils.lerp(this.tuck, wantTuck ? 1 : 0, dt * 5);
      this.crouch = THREE.MathUtils.lerp(this.crouch, inp.hold ? 0.85 : 0.25 + Math.abs(steerIn) * 0.35, dt * 6);
      if (inp.hold) this.charge = Math.min(1, this.charge + dt * 1.6);
      this.grab = Math.max(0, this.grab - dt * 4);

      const slope = C.slopeS(this.s, this.d);           // rise per m along the track
      const alpha = Math.atan(-slope);                   // downhill positive
      const cosA = Math.cos(alpha);
      const drag = THREE.MathUtils.lerp(DRAG_UP, DRAG_TUCK, this.tuck) * (this.draft ? 0.72 : 1);
      // carving costs a little speed, skidding sideways costs more
      const carve = Math.abs(this.psi) * 0.9 + Math.abs(this.vlat) * 0.45;
      let a = G * Math.sin(alpha) * Math.cos(this.psi) - MU * G * cosA - drag * this.v * this.v - carve;
      this.v = Math.max(0, this.v + a * dt);
      if (this.finished) this.v *= Math.exp(-dt * 0.9);

      // lateral: turn drift outward (v²κ) vs. bank (g·tanβ) handled as a skid velocity that the edges grip away
      const k = C.curvAt(this.s);
      const bank = C.bankAt(this.s);
      const ad = this.v * this.v * k - G * bank;
      const grip = 2.6 + this.crouch * 0.8;
      this.vlat += ad * dt; this.vlat *= Math.exp(-grip * dt);
      this.edge = Math.min(1, Math.abs(this.psi) * 1.8 + Math.abs(this.vlat) * 0.25) * Math.min(1, this.v / 10);
      this.lean = THREE.MathUtils.lerp(this.lean, THREE.MathUtils.clamp(this.psi * this.v * 0.06 - ad * 0.03, -0.7, 0.7), dt * 6);

      const prevY = this.y;
      this.s += this.v * Math.cos(this.psi) * cosA * dt;
      this.d += (this.v * Math.sin(this.psi) * cosA + this.vlat) * dt;
      this._walls();
      const ys = C.surfaceY(this.s, this.d);
      const yBall = prevY + this.vy * dt - 0.5 * G * dt * dt;

      // pop: releasing the crouch near a lip gives an ollie
      let pop = 0;
      if (inp.pop) {
        pop = 1.2 + this.charge * 2.6;
        this.charge = 0; inp.pop = false;
      }
      if (!inp.hold) this.charge = Math.max(0, this.charge - dt * 3);

      if (yBall > ys + 0.04 || pop > 0) {
        // surface falls away faster than gravity (lip / roller crest) -> airborne
        this.air = true; this.airTime = 0;
        this.y = Math.max(yBall, ys); this.vy += pop;
        this.spin = 0; this.flip = 0; this.spinVel = 0; this.flipVel = 0; this.grabTime = 0;
        this.tricks = [];
        this.events.push('takeoff');
      } else {
        this.y = ys;
        const vyNew = (ys - prevY) / dt;
        // vertical acceleration of the ground under the skis: + = compression (dip, bottom of a roller),
        // - = crest. Drives the leg absorption in the pose.
        const aV = (vyNew - this.vy) / dt;
        this._absTarget = THREE.MathUtils.lerp(this._absTarget || 0, THREE.MathUtils.clamp(aV / 14, -0.8, 1), Math.min(1, dt * 12));
        this.vy = vyNew;
      }
    } else {
      // ---------------------------------------------------------------- air
      this.airTime += dt;
      const drag = THREE.MathUtils.lerp(DRAG_UP, DRAG_TUCK, this.tuck) * 0.9;
      this.v = Math.max(0, this.v - drag * this.v * this.v * dt);
      this.vy -= G * dt;
      this.vlat *= Math.exp(-0.5 * dt);
      this.s += this.v * Math.cos(this.psi) * dt;
      this.d += (this.v * Math.sin(this.psi) * 0.6 + this.vlat) * dt;
      this._walls();
      this.y += this.vy * dt;
      this.crouch = THREE.MathUtils.lerp(this.crouch, 0.55, dt * 3);
      this.lean *= Math.exp(-dt * 3);
      // tricks
      if (inp.flip && this.flipVel === 0 && this.airTime < 0.6) { this.flipVel = 2 * Math.PI / 0.9; this.tricks.push('flip'); }
      if (inp.spin && this.spinVel === 0) { this.spinVel = Math.sign(inp.spin) * 2 * Math.PI / 0.85; this.tricks.push('spin'); }
      inp.flip = false; inp.spin = 0;
      this.flip += this.flipVel * dt; this.spin += this.spinVel * dt;
      this.grab = THREE.MathUtils.lerp(this.grab, inp.grab ? 1 : 0, dt * 8);
      if (inp.grab) this.grabTime += dt;
      this.tuck = THREE.MathUtils.lerp(this.tuck, inp.grab ? 0.6 : 0.3, dt * 4);

      const ys = C.surfaceY(this.s, this.d);
      if (this.y <= ys) this._land(ys);
    }
    this._collide(others);
    this._finishCheck();
  }

  _walls() {
    const C = this.course;
    const w = C.widthAt(this.s) / 2 - 0.55;
    if (Math.abs(this.d) > w) {
      const hit = Math.abs(this.vlat) + Math.abs(Math.sin(this.psi)) * this.v;
      this.d = Math.sign(this.d) * w;
      this.vlat = -Math.sign(this.d) * 0.5;
      if (hit > 3) { this.v *= 0.97; this.events.push('wall'); }
    }
  }

  _land(ys) {
    const C = this.course;
    this.air = false; this.y = ys;
    // landing quality: velocity component into the slope
    const slope = C.slopeS(this.s, this.d);
    const tn = new THREE.Vector2(1, slope).normalize();
    const vel = new THREE.Vector2(this.v, this.vy);
    const along = vel.dot(tn);
    const into = -(vel.x * -tn.y + vel.y * tn.x); // positive when hitting the slope
    // rotation must be close to a whole turn
    const off = a => { const r = ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); return Math.min(r, 2 * Math.PI - r); };
    const spinOff = off(this.spin), flipOff = off(this.flip);
    const clean = spinOff < 0.75 && flipOff < 0.7 && this.grab < 0.6;
    this.flipVel = 0; this.spinVel = 0;
    if (!clean) {
      this.crash = 1.6; this.v = along * 0.45; this.vy = 0; this.combo = 1;
      this.spin = 0; this.flip = 0;
      this.trickLabel = 'Wipeout!'; this.trickTimer = 1.5;
      this.events.push('crash');
      return;
    }
    this.v = Math.max(0, along) * (into > 9 ? 0.85 : 0.98);
    this.vy = 0;
    this.land = Math.min(1, into / 8);
    this.spin = 0; this.flip = 0;
    this.events.push(into > 7 ? 'landHard' : 'land');
    // score tricks
    let pts = 0; const names = [];
    const spins = this.tricks.filter(t => t === 'spin').length, flips = this.tricks.filter(t => t === 'flip').length;
    if (spins) { pts += 100 * spins; names.push(spins > 1 ? `${spins * 360}` : '360'); }
    if (flips) { pts += 300 * flips; names.push(flips > 1 ? `Double Backflip` : 'Backflip'); }
    if (this.grabTime > 0.15) { pts += Math.round(this.grabTime * 120); names.push('Grab'); }
    if (this.airTime > 1.0 && !pts) { pts += 25; names.push('Big Air'); }
    if (pts) {
      const straight = Math.abs(this.psi) < 0.25;
      pts *= this.combo;
      this.style += pts;
      this.trickLabel = `${names.join(' + ')}  +${pts}${this.combo > 1 ? `  x${this.combo}` : ''}`;
      this.trickTimer = 1.6;
      this.combo = straight ? Math.min(5, this.combo + 1) : 1;
      this.events.push('trick');
    }
  }

  _collide(others) {
    this.draft = false;
    for (const o of others) {
      if (o === this) continue;
      const ds = o.s - this.s, dd = o.d - this.d;
      // drafting: tucked in behind someone
      if (ds > 1.5 && ds < 9 && Math.abs(dd) < 1.2 && !this.air) this.draft = true;
      if (Math.abs(ds) < 1.4 && Math.abs(dd) < 0.85 && Math.abs(o.y - this.y) < 1.2) {
        const push = (0.85 - Math.abs(dd)) * (dd >= 0 ? -1 : 1);
        this.d += push * 0.5;
        if (this.bumpCooldown <= 0) {
          this.bumpCooldown = 0.6;
          if (ds > 0) this.v *= 0.96;            // the one behind loses more
          else this.v *= 0.99;
          this.vlat += push * 2;
          this.events.push('bump');
          if (this.air && Math.random() < 0.25) { this.crash = 1.2; this.events.push('crash'); }
        }
      }
    }
  }

  _finishCheck() {
    if (!this.finished && this.s >= FINISH_S) {
      this.finished = true;
      this.events.push('finish');
    }
  }

  // network snapshot
  snapshot() {
    return { i: this.id, s: +this.s.toFixed(2), d: +this.d.toFixed(2), y: +this.y.toFixed(2), v: +this.v.toFixed(2),
      p: +this.psi.toFixed(3), l: +this.lean.toFixed(2), a: this.air ? 1 : 0, c: +this.crouch.toFixed(2), k: +this.tuck.toFixed(2),
      g: +this.grab.toFixed(2), ab: +(this.absorb || 0).toFixed(2), pl: +(this.plant || 0).toFixed(2), sp: +this.spin.toFixed(2), fl: +this.flip.toFixed(2), x: +this.crash.toFixed(2), f: this.finishTime };
  }
  applySnapshot(o) {
    this.s = o.s; this.d = o.d; this.y = o.y; this.v = o.v; this.psi = o.p; this.lean = o.l; this.air = !!o.a;
    this.crouch = o.c; this.tuck = o.k; this.grab = o.g; this.absorb = o.ab || 0; this.plant = o.pl || 0; this.spin = o.sp; this.flip = o.fl; this.crash = o.x;
    if (o.f != null && !this.finished) { this.finished = true; this.finishTime = o.f; }
  }
}
