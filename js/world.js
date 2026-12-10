// The world: sky, lights (day sun / night floodlights), terrain, the ski cross track, trees,
// mountains, start gate, finish arena, flags, fencing, falling snow and ski spray.
import * as THREE from 'three';
import { FINISH_S } from './course.js';

// ---------------------------------------------------------------- noise helpers
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, o = 4) { let a = 0, f = 1, amp = 0.5; for (let i = 0; i < o; i++) { a += amp * vnoise(x * f, y * f); f *= 2.03; amp *= 0.5; } return a; }
function ridged(x, y, o = 5) { let a = 0, f = 1, amp = 0.55, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(vnoise(x * f, y * f) * 2 - 1); n *= n * w; w = Math.min(1, n * 2); a += n * amp; f *= 2.1; amp *= 0.5; } return a; }
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Emissive "light pool" injection: lets the snow show baked floodlight pools at night cheaply
function withPools(mat) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aPool;\nvarying vec3 vPool;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPool = aPool;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPool;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vPool * diffuseColor.rgb;');
  };
  mat.customProgramCacheKey = () => 'pools';
  return mat;
}

function corduroyTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f7fb'; g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 4) {
    g.fillStyle = 'rgba(150,170,200,0.22)'; g.fillRect(x, 0, 1.5, 256);
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(x + 2, 0, 1, 256);
  }
  const R = rng(7);
  for (let i = 0; i < 1800; i++) { g.fillStyle = `rgba(${R() < 0.5 ? '255,255,255' : '170,185,210'},${R() * 0.35})`; g.fillRect(R() * 256, R() * 256, 1 + R() * 2, 1 + R() * 3); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function textTexture(lines, w, h, bg, fg, font) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, w / 2, h * (i + 0.5) / lines.length));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ---------------------------------------------------------------- world
export class World {
  constructor(scene, course, { night = false, quality = 'high' } = {}) {
    this.scene = scene; this.course = course; this.night = night; this.quality = quality;
    this.group = new THREE.Group(); scene.add(this.group);
    this.towers = [];
    this._buildTowersList();
    this._sky(); this._lights();
    this._track(); this._terrain(); this._trees(); this._mountains();
    this._startGate(); this._finish(); this._kickerFlags(); this._fences();
    if (night) this._floodlights();
    this._snowfall(); this._spray();
    scene.fog = new THREE.FogExp2(night ? 0x0b1224 : 0xcfe0f2, night ? 0.0032 : 0.0024);
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }

  // floodlight tower placements (also used to bake light pools)
  _buildTowersList() {
    const C = this.course;
    for (let s = 10, k = 0; s < C.length - 10; s += 55, k++) {
      const side = k % 2 ? 1 : -1;
      const d = side * (C.widthAt(s) / 2 + 7);
      const p = C.toWorld(s, 0); const r = C.right(s);
      const pos = new THREE.Vector3(p.x + r.x * d, C.baseY(s) + 3, p.z + r.z * d);
      this.towers.push({ s, d, pos, side });
    }
  }
  poolAt(x, z) {
    if (!this.night) return 0;
    let a = 0;
    for (const t of this.towers) {
      const dx = x - t.pos.x, dz = z - t.pos.z;
      const q = dx * dx + dz * dz; if (q < 2500) a += Math.exp(-q / 380);
    }
    return Math.min(a, 1.2) * 0.32;
  }

  _sky() {
    const night = this.night;
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uNight: { value: night ? 1 : 0 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0.45, 0.42, -0.78).normalize() } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
      fragmentShader: `
        varying vec3 vDir; uniform float uNight, uTime; uniform vec3 uSun;
        float h(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); float a=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5);
          float b=fract(sin(dot(i+vec2(1,0),vec2(127.1,311.7)))*43758.5); float c=fract(sin(dot(i+vec2(0,1),vec2(127.1,311.7)))*43758.5);
          float d=fract(sin(dot(i+vec2(1,1),vec2(127.1,311.7)))*43758.5); return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
        void main(){
          float y = clamp(vDir.y, -1.0, 1.0);
          vec3 col;
          if (uNight < 0.5) {
            vec3 hor = vec3(0.80,0.88,0.97), zen = vec3(0.20,0.45,0.85);
            col = mix(hor, zen, pow(max(y,0.0), 0.55));
            float sd = max(dot(vDir, uSun), 0.0);
            col += vec3(1.0,0.92,0.75) * (pow(sd, 900.0)*6.0 + pow(sd, 12.0)*0.25);
          } else {
            vec3 hor = vec3(0.05,0.08,0.16), zen = vec3(0.006,0.01,0.03);
            col = mix(hor, zen, pow(max(y,0.0), 0.5));
            vec3 q = floor(vDir * 420.0);
            float st = h(q); col += vec3(0.9,0.95,1.0) * smoothstep(0.9975, 1.0, st) * smoothstep(0.0, 0.2, y) * (0.6+0.4*sin(uTime*3.0+st*50.0));
            // aurora band
            float a = atan(vDir.x, vDir.z);
            float band = exp(-pow((y - 0.32 - 0.08*sin(a*3.0+uTime*0.05))/0.09, 2.0));
            float curtain = n2(vec2(a*9.0 + uTime*0.08, uTime*0.05)) * n2(vec2(a*23.0 - uTime*0.12, 1.0));
            col += vec3(0.15,0.9,0.5) * band * curtain * 0.55 + vec3(0.45,0.2,0.8) * band * curtain * 0.2 * smoothstep(0.3,0.6,y);
            // moon
            vec3 md = normalize(vec3(-0.5,0.35,-0.8)); float m = max(dot(vDir, md),0.0);
            col += vec3(0.9,0.93,1.0) * (smoothstep(0.9993,0.9996,m) * 1.5 + pow(m, 60.0)*0.06);
          }
          if (y < 0.0) col = mix(col, uNight > 0.5 ? vec3(0.04,0.06,0.12) : vec3(0.85,0.9,0.96), smoothstep(0.0,-0.15,y));
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(7000, 32, 16), mat);
    this.sky.frustumCulled = false; this.sky.renderOrder = -1;
    this.group.add(this.sky);
  }

  _lights() {
    const n = this.night;
    this.hemi = new THREE.HemisphereLight(n ? 0x3a4f80 : 0x9cc0ff, n ? 0x1a2236 : 0xe8eef8, n ? 0.16 : 0.55);
    this.group.add(this.hemi);
    this.sun = new THREE.DirectionalLight(n ? 0x9fb4ff : 0xfff1dc, n ? 0.22 : 2.4);
    this.sunDir = n ? new THREE.Vector3(-0.5, 0.6, -0.6).normalize() : new THREE.Vector3(0.45, 0.62, -0.65).normalize();
    this.sun.castShadow = true;
    const sz = this.quality === 'low' ? 1024 : 2048;
    this.sun.shadow.mapSize.set(sz, sz);
    const cam = this.sun.shadow.camera; cam.left = -30; cam.right = 30; cam.top = 30; cam.bottom = -30; cam.near = 1; cam.far = 220;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    this.group.add(this.sun, this.sun.target);
  }

  // follow the player with the shadow frustum and dynamic floodlights
  update(dt, t, focus, camera) {
    this.sky.position.copy(camera.position);
    this.sky.material.uniforms.uTime.value = t;
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 120);
    this.sun.target.position.copy(focus);
    if (this.spots) {
      // the nearest towers get real spotlights; others are just glowing heads + baked pools
      const sorted = this.towers.map(tw => [tw, tw.pos.distanceToSquared(focus)]).sort((a, b) => a[1] - b[1]);
      this.spots.forEach((sp, i) => {
        const [tw, q] = sorted[i];
        sp.position.copy(tw.head); sp.target.position.copy(tw.aim);
        sp.intensity = 260 * THREE.MathUtils.clamp(1.6 - Math.sqrt(q) / 110, 0, 1);
      });
    }
    this._updateSnow(dt, camera);
    this._updateSpray(dt);
  }

  // ------------------------------------------------------------ track
  _track() {
    const C = this.course;
    const across = 22, step = 1;
    const rows = Math.floor(C.length / step) + 1;
    const pos = [], uv = [], col = [], pool = [], idx = [];
    const cols = across + 3; // + skirt vertices at each side
    const tmp = new THREE.Vector3();
    for (let r = 0; r < rows; r++) {
      const s = r * step, w = C.widthAt(s) / 2 + 1.8;
      for (let c = -1; c <= across + 1; c++) {
        const cc = THREE.MathUtils.clamp(c, 0, across);
        const d = -w + (2 * w) * cc / across;
        C.toWorld(s, d, 0, tmp);
        if (c !== cc) tmp.y -= 6;                       // skirt hides the gap to the terrain
        pos.push(tmp.x, tmp.y, tmp.z);
        uv.push(d / 3, s / 3);
        const shade = 0.94 + 0.06 * fbm(s * 0.05, d * 0.2, 2);
        col.push(shade * 0.86, shade * 0.89, shade * 0.93);
        const p = this.poolAt(tmp.x, tmp.z); pool.push(p * 1.0, p * 0.92, p * 0.78);
      }
    }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + cols;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aPool', new THREE.Float32BufferAttribute(pool, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const mat = withPools(new THREE.MeshStandardMaterial({ map: corduroyTexture(), vertexColors: true, roughness: 0.82, metalness: 0 }));
    const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true;
    this.group.add(mesh); this.trackMesh = mesh;

    // blue dye lines along both edges + across every kicker lip
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x1f5fd6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: true });
    const strip = (dOf, s0, s1) => {
      const P = [], I = [];
      let k = 0;
      for (let s = s0; s <= s1; s += 1) {
        const d = dOf(s);
        for (const o of [-0.13, 0.13]) { C.toWorld(s, d + o, 0.03, tmp); P.push(tmp.x, tmp.y, tmp.z); }
        if (s > s0) I.push(k - 2, k - 1, k, k - 1, k + 1, k);
        k += 2;
      }
      const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); gg.setIndex(I);
      return new THREE.Mesh(gg, lineMat);
    };
    this.group.add(strip(s => -C.widthAt(s) / 2 + 0.7, 6, FINISH_S));
    this.group.add(strip(s => C.widthAt(s) / 2 - 0.7, 6, FINISH_S));
    for (const k of C.kickers) {
      const P = [], I = [];
      const w = C.widthAt(k.lip) / 2;
      for (let i = 0; i <= 20; i++) {
        const d = -w + 2 * w * i / 20;
        for (const o of [-0.35, -0.05]) { C.toWorld(k.lip + o, d, 0.04, tmp); P.push(tmp.x, tmp.y, tmp.z); }
        if (i) { const a = i * 2; I.push(a - 2, a, a - 1, a - 1, a, a + 1); }
      }
      const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); gg.setIndex(I);
      this.group.add(new THREE.Mesh(gg, lineMat));
    }
    // red finish line
    const fl = []; const fi = [];
    const fw = C.widthAt(FINISH_S) / 2 + 1;
    for (let i = 0; i <= 12; i++) { const d = -fw + 2 * fw * i / 12; for (const o of [-0.4, 0.4]) { C.toWorld(FINISH_S + o, d, 0.04, tmp); fl.push(tmp.x, tmp.y, tmp.z); } if (i) { const a = i * 2; fi.push(a - 2, a, a - 1, a - 1, a, a + 1); } }
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(fl, 3)); fg.setIndex(fi);
    this.group.add(new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0xd61f2c, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
  }

  // ------------------------------------------------------------ terrain heightfield
  terrainY(x, z, near) {
    const C = this.course;
    const nr = near || C.nearest(x, z);
    const s = THREE.MathUtils.clamp(nr.s, 0, C.length);
    const w = C.widthAt(s) / 2 + 1.8;
    // under the piste the hillside must stay well below the track surface (it used to sit at berm height
    // and could poke up through the snow in front of the skiers)
    if (Math.abs(nr.lat) < w) return Math.min(C.baseY(s), C.centerY(s)) + nr.lat * C.bankAt(s) - 2.5;
    const e = Math.max(0, Math.abs(nr.lat) - w);
    const side = Math.sign(nr.lat) || 1;
    const edgeY = C.baseY(s) + side * w * C.bankAt(s) + 3.0 * 0.35 * 3.0 - 0.3;
    const n = fbm(x * 0.012, z * 0.012, 4);
    const bumps = fbm(x * 0.06, z * 0.06, 3);
    return edgeY + e * 0.16 + (n - 0.45) * Math.min(1, e / 40) * 10 + bumps * Math.min(1, e / 8) * 1.6 + Math.max(0, e - 80) * 0.12;
  }

  _terrain() {
    const C = this.course;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < C.n; i += 10) { minX = Math.min(minX, C.x[i]); maxX = Math.max(maxX, C.x[i]); minZ = Math.min(minZ, C.z[i]); maxZ = Math.max(maxZ, C.z[i]); }
    const pad = 260;
    minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
    const res = this.quality === 'low' ? 6 : 4;
    const nx = Math.ceil((maxX - minX) / res), nz = Math.ceil((maxZ - minZ) / res);
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3), col = new Float32Array(pos.length), pool = new Float32Array(pos.length);
    const near = [];
    let k = 0;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = minX + i * res, z = minZ + j * res;
      const nr = C.nearest(x, z);
      const y = this.terrainY(x, z, nr);
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      near.push(nr);
      k++;
    }
    const idx = [];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + nx + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const nor = g.attributes.normal;
    for (let v = 0; v < k; v++) {
      const ny = nor.getY(v), x = pos[v * 3], z = pos[v * 3 + 2];
      const steep = THREE.MathUtils.smoothstep(1 - ny, 0.32, 0.5);
      const off = THREE.MathUtils.smoothstep(near[v].dist, 12, 30);
      const n = fbm(x * 0.08, z * 0.08, 2);
      // groomed (bright) near the track, softer powder off-piste, rock on steep faces
      let r = 0.86, gg = 0.885, b = 0.93;
      r -= off * 0.04 * n; gg -= off * 0.03 * n;
      r = r * (1 - steep) + 0.32 * steep; gg = gg * (1 - steep) + 0.31 * steep; b = b * (1 - steep) + 0.33 * steep;
      col[v * 3] = r; col[v * 3 + 1] = gg; col[v * 3 + 2] = b;
      const p = this.poolAt(x, z);
      pool[v * 3] = p; pool[v * 3 + 1] = p * 0.92; pool[v * 3 + 2] = p * 0.78;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aPool', new THREE.BufferAttribute(pool, 3));
    const tex = corduroyTexture(); tex.repeat.set(1, 1);
    const mat = withPools(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, map: null }));
    const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true;
    this.group.add(mesh); this.terrainMesh = mesh;
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  // ------------------------------------------------------------ trees (merged per-tree geometry, vertex-colour snow)
  _treeGeometry() {
    const parts = [];
    const add = (geo, color, snowy) => {
      const nor = geo.attributes.normal, p = geo.attributes.position;
      const c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const snow = snowy ? THREE.MathUtils.smoothstep(nor.getY(i) + 0.3 * Math.sin(p.getX(i) * 23 + p.getZ(i) * 17), 0.42, 0.62) : 0;
        c[i * 3] = color.r * (1 - snow) + 0.93 * snow; c[i * 3 + 1] = color.g * (1 - snow) + 0.95 * snow; c[i * 3 + 2] = color.b * (1 - snow) + 0.98 * snow;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
      parts.push(geo.toNonIndexed ? (geo.index ? geo.toNonIndexed() : geo) : geo);
    };
    const trunk = new THREE.CylinderGeometry(0.12, 0.2, 2, 6); trunk.translate(0, 1, 0);
    add(trunk, new THREE.Color(0x3b2a1e), false);
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const r = 2.1 - i * 0.36, h = 2.4 - i * 0.2;
      const cone = new THREE.ConeGeometry(r, h, 9, 2);
      // droop the tier rim slightly
      const p = cone.attributes.position;
      for (let v = 0; v < p.count; v++) { const y = p.getY(v); if (y < -h / 2 + 0.01) p.setY(v, y - 0.18 * Math.sin(p.getX(v) * 3 + p.getZ(v) * 2) ** 2); }
      cone.computeVertexNormals();
      cone.translate(0, 1.6 + i * 1.15 + h / 2, 0);
      add(cone, new THREE.Color(0x12301f).multiplyScalar(0.8 + i * 0.06), true);
    }
    // merge
    let count = 0; for (const g of parts) count += g.attributes.position.count;
    const P = new Float32Array(count * 3), N = new Float32Array(count * 3), Cc = new Float32Array(count * 3);
    let o = 0;
    for (const g of parts) { P.set(g.attributes.position.array, o); N.set(g.attributes.normal.array, o); Cc.set(g.attributes.color.array, o); o += g.attributes.position.array.length; }
    const m = new THREE.BufferGeometry();
    m.setAttribute('position', new THREE.BufferAttribute(P, 3)); m.setAttribute('normal', new THREE.BufferAttribute(N, 3)); m.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
    return m;
  }

  _trees() {
    const C = this.course, R = rng(42);
    const geo = this._treeGeometry();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: false });
    const N = this.quality === 'low' ? 900 : 2200;
    const inst = new THREE.InstancedMesh(geo, mat, N);
    inst.castShadow = true; inst.receiveShadow = false;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    let placed = 0, tries = 0;
    while (placed < N && tries < N * 8) {
      tries++;
      const s = R() * C.length;
      const side = R() < 0.5 ? -1 : 1;
      const d = side * (C.widthAt(s) / 2 + 9 + Math.pow(R(), 1.6) * 150);
      C.toWorld(s, 0, 0, p);
      const r = C.right(s); p.x += r.x * d; p.z += r.z * d;
      const nr = C.nearest(p.x, p.z);
      if (nr.dist < C.widthAt(nr.s) / 2 + 7) continue;
      if (fbm(p.x * 0.02, p.z * 0.02, 2) < 0.38 && R() < 0.7) continue; // clearings
      p.y = this.terrainY(p.x, p.z, nr) - 0.3;
      const s2 = 0.7 + R() * 0.9;
      sc.set(s2, s2 * (0.85 + R() * 0.4), s2);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * 6.28);
      m.compose(p, q, sc); inst.setMatrixAt(placed++, m);
    }
    inst.count = placed;
    this.group.add(inst);
  }

  // ------------------------------------------------------------ background mountains (ridged-noise ring)
  _mountains() {
    const C = this.course, b = this.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const baseY = C.baseY(C.length) - 120;
    const rad = 48, ang = 256;
    const r0 = 1700, r1 = 4200;
    const pos = [], col = [], idx = [];
    const night = this.night;
    const haze = night ? new THREE.Color(0x0b1224) : new THREE.Color(0xcfe0f2);
    for (let j = 0; j <= rad; j++) {
      const t = j / rad, r = r0 + (r1 - r0) * t;
      for (let i = 0; i <= ang; i++) {
        const a = (i / ang) * Math.PI * 2;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        const env = Math.sin(t * Math.PI) ** 0.7;
        const h = ridged(x * 0.0009, z * 0.0009, 5) * 1100 * env + fbm(x * 0.004, z * 0.004, 3) * 80;
        pos.push(x, baseY + h - 60, z);
      }
    }
    for (let j = 0; j < rad; j++) for (let i = 0; i < ang; i++) {
      const a = j * (ang + 1) + i, c = a + ang + 1;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const nor = g.attributes.normal; const P = g.attributes.position;
    const sunD = this.sunDir || new THREE.Vector3(0.45, 0.62, -0.65).normalize();
    for (let v = 0; v < P.count; v++) {
      const ny = nor.getY(v), y = P.getY(v) - baseY;
      const rock = THREE.MathUtils.smoothstep(1 - ny, 0.28, 0.42) * (1 - THREE.MathUtils.smoothstep(y, 700, 900) * 0.3);
      const c = new THREE.Color(0.93, 0.95, 0.99).lerp(new THREE.Color(0.28, 0.27, 0.3), rock);
      const lit = 0.55 + 0.45 * Math.max(0, nor.getX(v) * sunD.x + nor.getY(v) * sunD.y + nor.getZ(v) * sunD.z);
      c.multiplyScalar(night ? lit * 0.18 : lit);
      const dx = P.getX(v) - cx, dz = P.getZ(v) - cz;
      const hz = THREE.MathUtils.clamp((Math.sqrt(dx * dx + dz * dz) - r0) / (r1 - r0), 0, 1) * 0.55 + 0.2;
      c.lerp(haze, hz);
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    this.group.add(mesh);
  }

  // ------------------------------------------------------------ start gate
  _startGate() {
    const C = this.course, g = new THREE.Group();
    const p0 = C.toWorld(2.5, 0);
    const h = C.headingAt(2.5);
    g.position.copy(p0); g.rotation.y = h;
    const steel = new THREE.MeshStandardMaterial({ color: 0x2c3440, metalness: 0.7, roughness: 0.35 });
    const red = new THREE.MeshStandardMaterial({ color: 0xd61f2c, roughness: 0.5 });
    const w = C.widthAt(2.5) + 2;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, 7), new THREE.MeshStandardMaterial({ color: 0xdfe7f2, roughness: 0.9 }));
    deck.position.set(0, -0.25, -2.5); deck.receiveShadow = true; g.add(deck);
    for (const x of [-w / 2, w / 2]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, 0.35), steel); post.position.set(x, 1.6, 0.6); post.castShadow = true; g.add(post); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.6, 0.5), red); beam.position.set(0, 3.4, 0.6); g.add(beam);
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.8, 0.5), new THREE.MeshBasicMaterial({ map: textTexture(['SKI CROSS · START'], 1024, 64, '#d61f2c', '#fff', 'bold 44px sans-serif') }));
    banner.position.set(0, 3.4, 0.86); g.add(banner);
    this.gateBars = [];
    const lanes = 6;
    for (let i = 0; i < lanes; i++) {
      const x = (i - (lanes - 1) / 2) * 2.2;
      const pivot = new THREE.Group(); pivot.position.set(x, 0.05, 0.65);   // hinged at the snow, drops forward
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 0.08), red); bar.position.y = 0.32; bar.castShadow = true;
      pivot.add(bar); g.add(pivot); this.gateBars.push(pivot);
      const sep = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, 0.6), steel); sep.position.set(x + 1.1, 0.6, 0.4); g.add(sep);
    }
    this.group.add(g);
  }
  setGates(open) { for (const b of this.gateBars) b.rotation.x = THREE.MathUtils.lerp(b.rotation.x, open ? Math.PI / 2 : 0, 0.35); }

  // ------------------------------------------------------------ finish arena
  _finish() {
    const C = this.course;
    const p = C.toWorld(FINISH_S, 0), h = C.headingAt(FINISH_S), w = C.widthAt(FINISH_S) + 4;
    const g = new THREE.Group(); g.position.copy(p); g.rotation.y = h;
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b2a4a, roughness: 0.5 });
    for (const x of [-w / 2, w / 2]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 6, 0.8), mat); post.position.set(x, 3, 0); post.castShadow = true; g.add(post); }
    const ban = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, 1.4, 0.6), mat); ban.position.set(0, 5.6, 0); g.add(ban);
    const txt = textTexture(['FINISH'], 1024, 128, '#1b2a4a', '#fff', 'bold 96px sans-serif');
    for (const z of [0.31, -0.31]) {
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(w, 1.2), new THREE.MeshBasicMaterial({ map: txt }));
      pl.position.set(0, 5.6, z); if (z < 0) pl.rotation.y = Math.PI; g.add(pl);
    }
    this.group.add(g);
    // grandstands + crowd (instanced capsules with random jacket colours)
    const crowdGeo = new THREE.CapsuleGeometry(0.22, 0.6, 3, 6);
    const crowdMat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    const N = 420; const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, N);
    const R = rng(3), m = new THREE.Matrix4(), c = new THREE.Color();
    const standMat = new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.7 });
    let k = 0;
    for (const side of [-1, 1]) {
      for (let s = FINISH_S - 40; s < FINISH_S + 30; s += 10) {
        const d = side * (C.widthAt(s) / 2 + 6);
        const base = C.toWorld(s, 0); const r = C.right(s);
        const bx = base.x + r.x * d, bz = base.z + r.z * d;
        const by = Math.max(this.terrainY(bx, bz), C.centerY(s) + 1);
        const stand = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.2, 4), standMat);
        stand.position.set(bx, by + 0.2, bz); stand.rotation.y = C.headingAt(s); stand.receiveShadow = true; this.group.add(stand);
        for (let row = 0; row < 3; row++) for (let i = 0; i < 9 && k < N; i++) {
          const along = (i - 4) * 1.05 + (R() - 0.5) * 0.3, out = side * (row * 1.2 + 0.4);
          const f = C.forward(s);
          const x = bx + f.x * along + r.x * out, z = bz + f.z * along + r.z * out;
          m.makeTranslation(x, by + 1.3 + row * 0.35, z); crowd.setMatrixAt(k, m);
          crowd.setColorAt(k, c.setHSL(R(), 0.7, 0.5)); k++;
        }
      }
    }
    crowd.count = k; crowd.castShadow = true;
    this.crowd = crowd; this.crowdBase = [];
    for (let i = 0; i < k; i++) { crowd.getMatrixAt(i, m); this.crowdBase.push(new THREE.Vector3().setFromMatrixPosition(m)); }
    this.group.add(crowd);
  }
  cheer(t, amount) {
    if (!this.crowd) return;
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.crowdBase.length; i++) {
      const b = this.crowdBase[i];
      m.makeTranslation(b.x, b.y + Math.max(0, Math.sin(t * 9 + i * 1.7)) * 0.25 * amount, b.z);
      this.crowd.setMatrixAt(i, m);
    }
    this.crowd.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ kicker flags
  _kickerFlags() {
    const C = this.course;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.4 });
    const flagGeo = new THREE.BufferGeometry();
    flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.5, 0, 0.8, -0.25, 0], 3));
    flagGeo.computeVertexNormals();
    this.flags = [];
    for (const k of C.kickers) {
      const w = C.widthAt(k.lip) / 2 + 0.4;
      for (const [d, color] of [[-w, 0x1f5fd6], [w, 0xd61f2c]]) {
        const p = C.toWorld(k.lip, d);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.2, 6), poleMat);
        pole.position.copy(p); pole.position.y += 1.1; this.group.add(pole);
        const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.6, emissive: color, emissiveIntensity: this.night ? 0.25 : 0 }));
        flag.position.copy(p); flag.position.y += 2.15; flag.rotation.y = C.headingAt(k.lip) + Math.PI;
        this.group.add(flag); this.flags.push(flag);
      }
    }
  }

  // ------------------------------------------------------------ fencing (net ribbons)
  _fences() {
    const C = this.course;
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d'); g.strokeStyle = '#ff5a1f'; g.lineWidth = 3;
    for (let i = -64; i < 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke(); g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke(); }
    g.fillStyle = '#ff5a1f'; g.fillRect(0, 0, 64, 5);
    const tex = new THREE.CanvasTexture(c); tex.wrapS = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide, roughness: 0.8 });
    // fence on the outside of every turn
    const tmp = new THREE.Vector3();
    let s = 8;
    while (s < FINISH_S) {
      const k = C.curvAt(s);
      if (Math.abs(k) > 0.006) {
        const s0 = s; while (s < FINISH_S && Math.abs(C.curvAt(s)) > 0.006) s += 1;
        const side = k > 0 ? 1 : -1; // left turn => outside is right
        const P = [], UV = [], I = []; let n = 0;
        for (let q = s0 - 6; q <= s + 6; q += 1.5) {
          const d = side * (C.widthAt(q) / 2 + 1.6);
          C.toWorld(q, d, 0, tmp);
          P.push(tmp.x, tmp.y, tmp.z, tmp.x, tmp.y + 1.3, tmp.z); UV.push(q / 1.5, 0, q / 1.5, 1);
          if (n) I.push(n * 2 - 2, n * 2, n * 2 - 1, n * 2 - 1, n * 2, n * 2 + 1);
          n++;
        }
        const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); gg.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); gg.setIndex(I); gg.computeVertexNormals();
        this.group.add(new THREE.Mesh(gg, mat));
      }
      s += 2;
    }
  }

  // ------------------------------------------------------------ night floodlights
  _floodlights() {
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3f48, metalness: 0.6, roughness: 0.5 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 9, toneMapped: false });
    const mastGeo = new THREE.CylinderGeometry(0.18, 0.3, 16, 8);
    const headGeo = new THREE.BoxGeometry(2.6, 1.0, 0.3);
    const lampGeo = new THREE.PlaneGeometry(0.55, 0.38);
    for (const tw of this.towers) {
      const C = this.course;
      const g = new THREE.Group();
      const ground = this.terrainY(tw.pos.x, tw.pos.z);
      g.position.set(tw.pos.x, ground, tw.pos.z);
      const mast = new THREE.Mesh(mastGeo, steel); mast.position.y = 8; mast.castShadow = true; g.add(mast);
      const head = new THREE.Group(); head.position.y = 16.2;
      const frame = new THREE.Mesh(headGeo, steel); head.add(frame);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
        const l = new THREE.Mesh(lampGeo, lampMat); l.position.set(-0.9 + i * 0.6, -0.22 + j * 0.44, 0.16); head.add(l);
      }
      // aim at the track centre slightly downhill
      const aim = C.toWorld(tw.s + 12, 0);
      g.add(head); this.group.add(g);
      g.updateMatrixWorld(true);
      const hw = head.getWorldPosition(new THREE.Vector3());
      head.lookAt(aim); head.rotateX(-0.25);
      tw.head = hw; tw.aim = aim;
    }
    this.spots = [];
    const n = this.quality === 'low' ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const sp = new THREE.SpotLight(0xfff0d8, 0, 140, 0.7, 0.6, 2);
      sp.castShadow = i === 0;
      if (sp.castShadow) { sp.shadow.mapSize.set(1024, 1024); sp.shadow.bias = -0.0005; sp.shadow.camera.near = 2; sp.shadow.camera.far = 120; }
      this.group.add(sp, sp.target); this.spots.push(sp);
    }
  }

  // ------------------------------------------------------------ falling snow
  _snowfall() {
    const N = this.quality === 'low' ? 1200 : 3500;
    const p = new Float32Array(N * 3), R = rng(9);
    for (let i = 0; i < N; i++) { p[i * 3] = (R() - 0.5) * 80; p[i * 3 + 1] = R() * 40; p[i * 3 + 2] = (R() - 0.5) * 80; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d'); const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
    this.flakeTex = new THREE.CanvasTexture(c);
    const m = new THREE.PointsMaterial({ size: 0.16, map: this.flakeTex, transparent: true, depthWrite: false, opacity: this.night ? 0.9 : 0.85, color: this.night ? 0xfff2e0 : 0xffffff });
    this.snow = new THREE.Points(g, m); this.snow.frustumCulled = false;
    this.group.add(this.snow);
    this.snowVel = new Float32Array(N); for (let i = 0; i < N; i++) this.snowVel[i] = 0.8 + R() * 0.9;
  }
  _updateSnow(dt, cam) {
    const a = this.snow.geometry.attributes.position, p = a.array, N = a.count;
    const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
    for (let i = 0; i < N; i++) {
      let x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      y -= this.snowVel[i] * dt; x += Math.sin(y * 0.7 + i) * 0.3 * dt;
      // wrap around the camera
      if (y < cy - 15) y += 40; if (y > cy + 25) y -= 40;
      if (x < cx - 40) x += 80; if (x > cx + 40) x -= 80;
      if (z < cz - 40) z += 80; if (z > cz + 40) z -= 80;
      p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z;
    }
    a.needsUpdate = true;
  }

  // ------------------------------------------------------------ ski spray particles
  _spray() {
    const N = 1500;
    this.sprayN = N; this.sprayI = 0;
    this.sprayPos = new Float32Array(N * 3); this.sprayVel = new Float32Array(N * 3); this.sprayLife = new Float32Array(N);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.sprayPos, 3));
    const m = new THREE.PointsMaterial({ size: 0.22, map: this.flakeTex, transparent: true, depthWrite: false, opacity: 0.8, color: this.night ? 0xffeedd : 0xffffff });
    this.sprayPts = new THREE.Points(g, m); this.sprayPts.frustumCulled = false;
    for (let i = 0; i < N; i++) this.sprayPos[i * 3 + 1] = -1e5;
    this.group.add(this.sprayPts);
  }
  emitSpray(pos, vel, n) {
    for (let k = 0; k < n; k++) {
      const i = this.sprayI = (this.sprayI + 1) % this.sprayN;
      this.sprayPos[i * 3] = pos.x + (Math.random() - 0.5) * 0.4; this.sprayPos[i * 3 + 1] = pos.y + 0.05; this.sprayPos[i * 3 + 2] = pos.z + (Math.random() - 0.5) * 0.4;
      this.sprayVel[i * 3] = vel.x + (Math.random() - 0.5) * 2; this.sprayVel[i * 3 + 1] = vel.y + Math.random() * 2.2; this.sprayVel[i * 3 + 2] = vel.z + (Math.random() - 0.5) * 2;
      this.sprayLife[i] = 0.5 + Math.random() * 0.5;
    }
  }
  _updateSpray(dt) {
    const P = this.sprayPos, V = this.sprayVel, L = this.sprayLife;
    for (let i = 0; i < this.sprayN; i++) {
      if (L[i] <= 0) continue;
      L[i] -= dt;
      if (L[i] <= 0) { P[i * 3 + 1] = -1e5; continue; }
      V[i * 3 + 1] -= 6 * dt; V[i * 3] *= 0.97; V[i * 3 + 2] *= 0.97;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
    }
    this.sprayPts.geometry.attributes.position.needsUpdate = true;
  }
}
