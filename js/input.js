// Touch (Pointer Events) + keyboard controls.
// Touch: drag left/right to carve · hold to crouch & charge · release to pop
//        in the air: double-tap = backflip · swipe = 360 · two fingers = grab
// Keys:  ←/→ carve · ↓ or Space hold to tuck/charge, release to pop
//        in the air: ↑ = backflip · ←/→ tap = 360 · G or Shift = grab
export class Input {
  constructor(el, getRacer) {
    this.el = el; this.getRacer = getRacer;
    this.pointers = new Map();
    this.keys = new Set();
    this.kSteer = 0;
    this.lastTap = 0;
    this.enabled = true;
    this.onAnyPress = null;
    el.addEventListener('pointerdown', e => this._down(e), { passive: false });
    el.addEventListener('pointermove', e => this._move(e), { passive: false });
    el.addEventListener('pointerup', e => this._up(e));
    el.addEventListener('pointercancel', e => this._up(e));
    el.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('keydown', e => this._key(e, true));
    addEventListener('keyup', e => this._key(e, false));
  }
  get _inp() { const r = this.getRacer(); return r ? r.input : null; }
  get _air() { const r = this.getRacer(); return r ? r.air : false; }

  _down(e) {
    e.preventDefault();
    this.el.setPointerCapture?.(e.pointerId);
    this.onAnyPress?.();
    const now = performance.now();
    this.pointers.set(e.pointerId, { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: now, hist: [[now, e.clientX]], swiped: false });
    const inp = this._inp; if (!inp) return;
    if (this.pointers.size >= 2) { inp.grab = true; return; }
    if (this._air && now - this.lastTap < 320) inp.flip = true;
    this.lastTap = now;
  }
  _move(e) {
    const p = this.pointers.get(e.pointerId); if (!p) return;
    e.preventDefault();
    const now = performance.now();
    p.x = e.clientX; p.y = e.clientY;
    p.hist.push([now, e.clientX]); while (p.hist.length && now - p.hist[0][0] > 160) p.hist.shift();
    const inp = this._inp; if (!inp) return;
    // fast horizontal flick while airborne = spin
    if (this._air && !p.swiped && p.hist.length > 1) {
      const dx = p.x - p.hist[0][1];
      if (Math.abs(dx) > Math.min(innerWidth * 0.12, 90)) { inp.spin = Math.sign(dx); p.swiped = true; }
    }
  }
  _up(e) {
    const p = this.pointers.get(e.pointerId); if (!p) return;
    this.pointers.delete(e.pointerId);
    const inp = this._inp; if (!inp) return;
    if (this.pointers.size < 2) inp.grab = false;
    if (this.pointers.size === 0 && !this._air && performance.now() - p.t0 > 180) inp.pop = true;
  }

  _key(e, down) {
    const k = e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(k)) e.preventDefault();
    if (down && e.repeat) return;
    if (down) { this.keys.add(k); this.onAnyPress?.(); } else this.keys.delete(k);
    const inp = this._inp; if (!inp) return;
    if (down && this._air) {
      if (k === 'ArrowUp' || k === 'w') inp.flip = true;
      if (k === 'ArrowLeft' || k === 'a') inp.spin = -1;
      if (k === 'ArrowRight' || k === 'd') inp.spin = 1;
    }
    if (!down && (k === ' ' || k === 'ArrowDown' || k === 's') && !this._air) inp.pop = true;
  }

  update(dt) {
    const inp = this._inp; if (!inp || !this.enabled) return;
    const L = this.keys.has('ArrowLeft') || this.keys.has('a'), R = this.keys.has('ArrowRight') || this.keys.has('d');
    const target = (R ? 1 : 0) - (L ? 1 : 0);
    this.kSteer += (target - this.kSteer) * Math.min(1, dt * 7);
    let touchSteer = 0, touchHold = false;
    if (this.pointers.size) {
      const p = this.pointers.values().next().value;
      touchSteer = Math.max(-1, Math.min(1, (p.x - p.x0) / (Math.min(innerWidth, 900) * 0.16)));
      touchHold = true;
    }
    inp.steer = Math.abs(touchSteer) > Math.abs(this.kSteer) ? touchSteer : this.kSteer;
    inp.hold = touchHold || this.keys.has(' ') || this.keys.has('ArrowDown') || this.keys.has('s');
    if (this.keys.has('g') || this.keys.has('G') || this.keys.has('Shift')) inp.grab = true;
    else if (this.pointers.size < 2) inp.grab = false;
  }
}
