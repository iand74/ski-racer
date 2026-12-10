// Ski cross course: centreline, elevation profile, features (rollers, kickers, banked turns).
// Everything is expressed in "track space": s = horizontal distance along the course (m),
// d = lateral offset from the centreline (m, positive = racer's right).
import * as THREE from 'three';

const DS = 0.5;               // sample spacing
const DEG = Math.PI / 180;

// Plan view: list of sections [length, turn in degrees (+ = left)]
const PLAN = [
  [70, 0],      // start ramp + first rollers
  [55, -75],    // right banked turn
  [70, 0],      // kicker 1
  [60, 95],     // left banked turn
  [85, 0],      // whoops
  [55, -100],   // right bank
  [70, 0],      // step-down kicker
  [50, 65],     // left bank
  [40, -55],    // right bank (S)
  [90, 0],      // big table kicker + rollers
  [55, 85],     // left bank
  [75, 0],      // double rollers / kicker
  [55, -80],    // right bank
  [65, 0],      // final roller section
  [160, 0],     // final kicker, finish straight, run-out
];

export const FINISH_S = 1000;

// Vertical features as functions of s, returns added height (m)
const FEATURES = [];
function rollers(s0, n, spacing, amp) {
  FEATURES.push({ s0, s1: s0 + n * spacing, kind: 'roller',
    f: s => amp * 0.5 * (1 - Math.cos(2 * Math.PI * (s - s0) / spacing)) });
}
function kicker(s0, rise, H, table, land, name) {
  const s1 = s0 + rise + table + land;
  FEATURES.push({ s0, s1, kind: 'kicker', lip: s0 + rise, H, name,
    f: s => {
      const u = s - s0;
      if (u < rise) { const t = u / rise; return H * Math.pow(t, 1.7); }
      if (u < rise + table) return H;
      const t = (u - rise - table) / land;
      return H * (1 - t * t * (3 - 2 * t));
    } });
}
rollers(28, 3, 12, 0.7);
kicker(140, 10, 2.2, 6, 14, 'Kicker 1');
rollers(262, 6, 11, 0.85);
kicker(400, 9, 2.0, 4, 16, 'Step-down');
kicker(436, 8, 1.6, 2, 10, 'Hip');
kicker(560, 12, 2.8, 9, 18, 'Big Table');
rollers(605, 3, 12, 0.9);
kicker(705, 10, 2.3, 5, 14, 'Double');
rollers(740, 3, 11, 0.9);
rollers(835, 5, 11, 0.8);
kicker(900, 12, 2.6, 7, 17, 'Final Kicker');

export class Course {
  constructor() {
    const total = PLAN.reduce((a, p) => a + p[0], 0);
    this.length = total;
    const n = Math.ceil(total / DS) + 1;
    this.n = n;
    this.x = new Float32Array(n); this.z = new Float32Array(n);
    this.heading = new Float32Array(n); this.curv = new Float32Array(n);
    this.yBase = new Float32Array(n); this.y = new Float32Array(n);
    this.bank = new Float32Array(n); this.width = new Float32Array(n);

    // curvature per sample (smoothed so turns ease in/out)
    const rawK = new Float32Array(n);
    let s = 0;
    for (const [len, turn] of PLAN) {
      const k = (turn * DEG) / len;
      for (let i = Math.round(s / DS); i < Math.min(n, Math.round((s + len) / DS)); i++) rawK[i] = k;
      s += len;
    }
    const R = 24; // smoothing radius in samples
    for (let i = 0; i < n; i++) {
      let a = 0, c = 0;
      for (let j = -R; j <= R; j++) { const k = i + j; if (k >= 0 && k < n) { a += rawK[k]; c++; } }
      this.curv[i] = a / c;
    }
    let th = 0, x = 0, z = 0, y = 0;
    for (let i = 0; i < n; i++) {
      const si = i * DS;
      this.heading[i] = th; this.x[i] = x; this.z[i] = z; this.yBase[i] = y;
      th += this.curv[i] * DS;
      x += Math.sin(th) * DS; z += Math.cos(th) * DS;
      y -= Math.tan(this.pitchAt(si)) * DS;
      this.width[i] = si < 30 ? 16 - si * 0.12 : 12.5 - 1.0 * Math.sin(si * 0.02);
      this.bank[i] = THREE.MathUtils.clamp(this.curv[i] * 14, -0.36, 0.36); // cross slope (rise per m to the right)
    }
    for (let i = 0; i < n; i++) {
      const si = i * DS; let f = 0;
      for (const F of FEATURES) if (si >= F.s0 && si <= F.s1) f += F.f(si);
      this.y[i] = this.yBase[i] + f;
    }
    this.features = FEATURES;
    this.kickers = FEATURES.filter(f => f.kind === 'kicker');
    this.startY = this.y[0];
    this._v = new THREE.Vector3();
  }

  pitchAt(s) {
    if (s < 6) return 4 * DEG;                       // gate platform
    if (s < 30) return 26 * DEG;                     // start ramp
    if (s < 40) return THREE.MathUtils.lerp(26, 13, (s - 30) / 10) * DEG;
    if (s > FINISH_S + 10) return Math.max(-3, 13 - (s - FINISH_S - 10) * 0.4) * DEG; // run-out flattens & rises
    if (s > 900) return THREE.MathUtils.lerp(13, 9, (s - 900) / 110) * DEG;
    return 13 * DEG;
  }

  _idx(s) {
    const f = THREE.MathUtils.clamp(s / DS, 0, this.n - 1.001);
    const i = Math.floor(f); return [i, f - i];
  }
  _lerp(arr, s) { const [i, t] = this._idx(s); return arr[i] + (arr[i + 1] - arr[i]) * t; }

  centerY(s) { return this._lerp(this.y, s); }
  baseY(s) { return this._lerp(this.yBase, s); }
  bankAt(s) { return this._lerp(this.bank, s); }
  widthAt(s) { return this._lerp(this.width, s); }
  curvAt(s) { return this._lerp(this.curv, s); }
  headingAt(s) { return this._lerp(this.heading, s); }

  // Surface height including the banked cross-section and the side berms
  surfaceY(s, d) {
    const w = this.widthAt(s) * 0.5;
    let y = this.centerY(s) + d * this.bankAt(s);
    const ad = Math.abs(d);
    if (ad > w - 1.2) { const e = ad - (w - 1.2); y += e * e * 0.35; }
    return y;
  }

  // World position of a track-space point
  toWorld(s, d, yOff = 0, out = new THREE.Vector3()) {
    const [i, t] = this._idx(s);
    const x = this.x[i] + (this.x[i + 1] - this.x[i]) * t;
    const z = this.z[i] + (this.z[i + 1] - this.z[i]) * t;
    const h = this.headingAt(s);
    // right vector when facing (sin h, 0, cos h) is (-cos h, 0, sin h)
    out.set(x - Math.cos(h) * d, this.surfaceY(s, d) + yOff, z + Math.sin(h) * d);
    return out;
  }
  forward(s, out = new THREE.Vector3()) { const h = this.headingAt(s); return out.set(Math.sin(h), 0, Math.cos(h)); }
  right(s, out = new THREE.Vector3()) { const h = this.headingAt(s); return out.set(-Math.cos(h), 0, Math.sin(h)); }

  // slope along the track (rise per horizontal metre), and surface normal
  slopeS(s, d) { return (this.surfaceY(s + 0.4, d) - this.surfaceY(s - 0.4, d)) / 0.8; }
  normal(s, d, out = new THREE.Vector3()) {
    const ds = this.slopeS(s, d);
    const dd = (this.surfaceY(s, d + 0.3) - this.surfaceY(s, d - 0.3)) / 0.6;
    const f = this.forward(s), r = this.right(s);
    // tangent vectors (f + up*ds) and (r + up*dd); normal = cross(r', f')... build directly
    out.set(0, 1, 0).addScaledVector(f, -ds).addScaledVector(r, -dd).normalize();
    return out;
  }

  nextKicker(s) { return this.kickers.find(k => k.lip > s - 1); }

  // Nearest track sample to a world xz point (used to build the terrain)
  nearest(x, z, hint = 0) {
    let best = 1e9, bi = 0;
    const step = 4;
    for (let i = 0; i < this.n; i += step) {
      const dx = this.x[i] - x, dz = this.z[i] - z, q = dx * dx + dz * dz;
      if (q < best) { best = q; bi = i; }
    }
    for (let i = Math.max(0, bi - step); i < Math.min(this.n, bi + step); i++) {
      const dx = this.x[i] - x, dz = this.z[i] - z, q = dx * dx + dz * dz;
      if (q < best) { best = q; bi = i; }
    }
    const h = this.heading[bi];
    const dx = x - this.x[bi], dz = z - this.z[bi];
    const lat = -dx * Math.cos(h) + dz * Math.sin(h);
    return { s: bi * DS, i: bi, dist: Math.sqrt(best), lat };
  }
}
