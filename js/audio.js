// Web Audio with recorded CC0 samples only (no synthesis).
// Carving is granular: short recorded snow-crunch grains re-triggered at a rate and pitch that
// follow speed and edge angle. Optional loops (wind, crowd, carve) are used if present in sounds/.
const BANKS = {
  snow: ['snow_0', 'snow_1', 'snow_2', 'snow_3', 'snow_4'],
  land: ['land_0', 'land_1', 'land_2', 'land_3', 'land_4'],
  gate: ['gate'], beep: ['beep'], bump: ['bump'],
  // optional extra recordings — drop files with these names into sounds/ (see sounds/README.md)
  wind: ['wind'], crowd: ['crowd'], carve: ['carve'], cheer: ['cheer'],
};

export class Audio {
  constructor() { this.ctx = null; this.buf = {}; this.ready = false; this.muted = false; this._grainT = 0; }

  async unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') await this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(this.ctx.destination);
    // sounds/manifest.json lists the files that exist, so missing optional ones don't 404
    let have = null;
    try { have = new Set(await (await fetch('sounds/manifest.json')).json()); } catch { }
    const loads = [];
    for (const [bank, names] of Object.entries(BANKS)) {
      this.buf[bank] = [];
      for (const n of names) loads.push(this._load(n, have).then(b => b && this.buf[bank].push(b)));
    }
    await Promise.all(loads);
    this.loops = {};
    for (const name of ['wind', 'crowd', 'carve']) {
      const b = this.buf[name][0]; if (!b) continue;
      const src = this.ctx.createBufferSource(); src.buffer = b; src.loop = true;
      const g = this.ctx.createGain(); g.gain.value = 0;
      src.connect(g).connect(this.master); src.start();
      this.loops[name] = g;
    }
    this.ready = true;
  }
  async _load(name, have) {
    for (const ext of ['ogg', 'mp3', 'wav']) {
      if (have && !have.has(`${name}.${ext}`)) continue;
      try {
        const r = await fetch(`sounds/${name}.${ext}`); if (!r.ok) continue;
        return await this.ctx.decodeAudioData(await r.arrayBuffer());
      } catch { /* try next */ }
    }
    return null;
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.9; }

  play(bank, { gain = 1, rate = 1, pan = 0 } = {}) {
    if (!this.ready) return;
    const list = this.buf[bank]; if (!list || !list.length) return;
    const src = this.ctx.createBufferSource(); src.buffer = list[(Math.random() * list.length) | 0];
    src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = gain;
    let node = src.connect(g);
    if (this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = pan; node = node.connect(p); }
    node.connect(this.master); src.start();
  }

  event(e, near = 1) {
    if (near <= 0.02) return;
    switch (e) {
      case 'land': this.play('land', { gain: 0.7 * near, rate: 0.9 + Math.random() * 0.2 }); this.play('snow', { gain: 0.8 * near, rate: 0.7 }); break;
      case 'landHard': this.play('land', { gain: 1.1 * near, rate: 0.75 }); this.play('snow', { gain: 1 * near, rate: 0.6 }); break;
      case 'crash': this.play('land', { gain: 1.2 * near, rate: 0.6 }); this.play('bump', { gain: 0.6 * near, rate: 0.8 }); this.play('snow', { gain: 1 * near, rate: 0.5 }); break;
      case 'bump': this.play('bump', { gain: 0.5 * near, rate: 1 + Math.random() * 0.2 }); break;
      case 'wall': this.play('snow', { gain: 0.7 * near, rate: 0.55 }); break;
      case 'takeoff': this.play('snow', { gain: 0.5 * near, rate: 1.3 }); break;
      case 'trick': this.play('cheer', { gain: 0.7 }); break;
      case 'gate': this.play('gate', { gain: 0.9 }); break;
      case 'beep': this.play('beep', { gain: 0.6, rate: 1.0 }); break;
      case 'go': this.play('beep', { gain: 0.8, rate: 1.5 }); break;
      case 'finish': this.play('cheer', { gain: 1 }); break;
    }
  }

  // per-frame: carving grains + loops
  update(dt, r, crowdNear) {
    if (!this.ready || !r) return;
    const speed = r.v, onSnow = !r.air && r.crash <= 0 && speed > 1.5;
    if (onSnow) {
      const intensity = Math.min(1, 0.25 + r.edge * 0.9);
      const rate = 3 + speed * 0.55 * (0.5 + r.edge);        // grains per second
      this._grainT -= dt;
      if (this._grainT <= 0) {
        this._grainT = 1 / rate * (0.7 + Math.random() * 0.6);
        const chatter = Math.abs(r.vlat) > 1.2;
        this.play('snow', { gain: (chatter ? 0.55 : 0.32) * intensity, rate: (chatter ? 1.5 : 1.0) + speed * 0.012 + Math.random() * 0.25, pan: (Math.random() - 0.5) * 0.4 });
      }
    }
    const t = this.ctx.currentTime;
    if (this.loops.wind) this.loops.wind.gain.setTargetAtTime(Math.min(1, (speed / 25) ** 2) * (r.air ? 1.2 : 0.8), t, 0.2);
    if (this.loops.carve) this.loops.carve.gain.setTargetAtTime(onSnow ? Math.min(1, speed / 20) * (0.3 + r.edge) : 0, t, 0.08);
    if (this.loops.crowd) this.loops.crowd.gain.setTargetAtTime(crowdNear, t, 0.5);
  }
}
