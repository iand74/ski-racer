// The skier: Mixamo X Bot with procedural puffy clothing, modelled gear and aim-IK posing.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const P = 'mixamorig';
let TEMPLATE = null;   // { scene, landmarks }

// ---------------------------------------------------------------- loading
export async function loadSkierTemplate(url = 'models/Xbot.glb') {
  const gltf = await new GLTFLoader().loadAsync(url);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const meshes = [];
  scene.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
  const surface = meshes.find(m => m.name.includes('Surface')) || meshes[0];
  const lm = computeLandmarks(meshes);
  console.log('landmarks', JSON.stringify(lm));
  for (const m of meshes) puffGeometry(m.geometry, lm, 1);
  TEMPLATE = { scene, lm };
  return TEMPLATE;
}

// Landmarks (in rest-pose mesh space, metres) from the skin weights: the centroid of the
// vertices each bone dominates. Robust to however the armature is scaled.
function computeLandmarks(meshes) {
  const accBy = {};
  for (const mesh of meshes) {
    const g = mesh.geometry, pos = g.attributes.position, ji = g.attributes.skinIndex, jw = g.attributes.skinWeight;
    const bones = mesh.skeleton.bones;
    for (let i = 0; i < pos.count; i++) {
      let best = 0, bw = 0;
      for (let k = 0; k < 4; k++) { const w = jw.getComponent(i, k); if (w > bw) { bw = w; best = ji.getComponent(i, k); } }
      const nm = bones[best].name.replace(/^mixamorig:?/, '');
      const a = accBy[nm] || (accBy[nm] = { x: 0, y: 0, z: 0, n: 0, minY: 1e9, maxY: -1e9 });
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      a.x += x; a.y += y; a.z += z; a.n++;
      a.minY = Math.min(a.minY, y); a.maxY = Math.max(a.maxY, y);
    }
  }
  const get = name => {
    const a = accBy[name];
    return a && a.n ? { x: a.x / a.n, y: a.y / a.n, z: a.z / a.n, minY: a.minY, maxY: a.maxY } : null;
  };
  const head = get('Head'), neck = get('Neck'), chest = get('Spine2'), hips = get('Hips');
  const lHand = get('LeftHand'), lFore = get('LeftForeArm'), lArm = get('LeftArm');
  const lLeg = get('LeftLeg'), lUp = get('LeftUpLeg'), lFoot = get('LeftFoot');
  return {
    neckY: neck.minY, headY: head.y, chestY: chest.y, hipY: hips.y - 0.03,
    shoulderX: Math.abs(lArm.x) - 0.06, elbowX: Math.abs(lFore.x) - 0.12, wristX: Math.abs(lHand.x) - 0.06,
    kneeY: (lLeg.maxY + lUp.minY) * 0.5, ankleY: lFoot.maxY - 0.02,
  };
}

// Clothing bulk. The X Bot is a sculpted robot (pinched waist, round glutes, carved calves),
// so instead of only pushing along normals we reshape the torso and legs toward smooth
// garment cross-sections (ellipses / tubes) and then add a little puff for the quilting.
const lerp = (a, b, t) => a + (b - a) * t;
const ramp = (pts, y) => { // piecewise-linear lookup [[y, v], ...]
  if (y <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (y <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (y - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
  return pts[pts.length - 1][1];
};
// garment profiles (metres, rest pose): half-width / half-depth of the jacket, radius of the pant legs
const JACKET_RX = [[0.80, 0.185], [0.95, 0.200], [1.10, 0.200], [1.25, 0.195], [1.38, 0.215], [1.48, 0.20]];
const JACKET_RZ = [[0.80, 0.118], [0.95, 0.130], [1.10, 0.140], [1.25, 0.150], [1.38, 0.150], [1.48, 0.12]];
const PANT_R = [[0.10, 0.072], [0.30, 0.074], [0.50, 0.080], [0.65, 0.092], [0.80, 0.106]];

function puffGeometry(g, L, k) {
  const pos = g.attributes.position, nor = g.attributes.normal;
  const rest = new Float32Array(pos.array.length);
  rest.set(pos.array);
  g.setAttribute('aRest', new THREE.BufferAttribute(rest, 3));
  const CROTCH = 0.80;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(x);
    const isArm = ax > L.shoulderX && y > L.hipY + 0.2;
    if (!isArm && y > CROTCH && y < L.neckY - 0.02 && ax < 0.26) {
      // torso -> smooth jacket ellipse centred on the spine
      const zc = 0.0, dx = x, dz = z - zc;
      const r = Math.hypot(dx, dz) || 1e-4, c = dx / r, sN = dz / r;
      const Rx = ramp(JACKET_RX, y), Rz = ramp(JACKET_RZ, y);
      const R = (Rx * Rz) / Math.hypot(Rz * c, Rx * sN);
      const t = (r < R ? 0.92 : 0.55) * k;
      const nr = lerp(r, R, t) + 0.006 * k;
      x = c * nr; z = zc + sN * nr;
    } else if (!isArm && y <= CROTCH && y > L.ankleY - 0.02) {
      // legs -> straight, slightly baggy ski-pant tubes (hides the robot knees, calves and glutes)
      const side = x >= 0 ? 1 : -1;
      const cx = side * 0.083, zc = -0.004 + (y > 0.7 ? -0.012 : 0);
      const dx = x - cx, dz = z - zc;
      const r = Math.hypot(dx, dz) || 1e-4, c = dx / r, sN = dz / r;
      let R = ramp(PANT_R, y);
      if (Math.abs(y - L.kneeY) < 0.06) R += 0.004;                      // a touch of knee articulation
      const t = (r < R ? 0.9 : 0.6) * k;
      const nr = lerp(r, R, t) + 0.004 * k;
      x = cx + c * nr; z = zc + sN * nr;
    } else {
      let p = 0;
      if (ax > L.wristX) p = 0.007;                                     // gloves
      else if (isArm) p = 0.02 + 0.006 * Math.sin((ax - L.shoulderX) * 9); // sleeves
      else if (y >= L.neckY - 0.02 && y < L.neckY + 0.07 && ax < 0.11) p = 0.012;
      else if (y >= L.neckY - 0.02 && y < L.neckY + 0.07) p = 0.02;   // neck gaiter
      p *= k;
      x += nor.getX(i) * p; y += nor.getY(i) * p; z += nor.getZ(i) * p;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

// ---------------------------------------------------------------- materials
function clothingMaterial(colors, L) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.62, metalness: 0,
    sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xffffff),
    clearcoat: 0.35, clearcoatRoughness: 0.4,
  });
  const u = {
    uJacket: { value: new THREE.Color(colors.jacket) }, uAccent: { value: new THREE.Color(colors.accent) },
    uPants: { value: new THREE.Color(colors.pants) }, uGlove: { value: new THREE.Color(0x111214) },
    uGaiter: { value: new THREE.Color(colors.gaiter || 0x222a33) },
    uL1: { value: new THREE.Vector4(L.neckY, L.chestY, L.hipY, L.kneeY) },
    uL2: { value: new THREE.Vector4(L.shoulderX, L.wristX, L.ankleY, L.elbowX) },
  };
  mat.userData.u = u;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRest;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = aRest;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vRest;
uniform vec3 uJacket, uAccent, uPants, uGlove, uGaiter;
uniform vec4 uL1, uL2;
float hash3(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z); }
// region id: 0 jacket 1 sleeve 2 pants 3 glove 4 gaiter/head 5 boot
float regionOf(vec3 p){
  float ax = abs(p.x);
  if (ax > uL2.y) return 3.0;
  if (ax > uL2.x && p.y > uL1.z + 0.2) return 1.0;
  if (p.y > uL1.x - 0.01 && ax < 0.11) return 4.0;
  if (p.y > uL1.x - 0.01) return 0.0;
  if (p.y > uL1.z) return 0.0;
  if (p.y > uL2.z) return 2.0;
  return 5.0;
}
float quilt(vec3 p, float r){
  if (r < 0.5) return abs(sin(p.y * 3.14159 / 0.075)) * 0.8 + vnoise(p*260.0)*0.2;      // horizontal baffles
  if (r < 1.5) return abs(sin(length(p.yz) * 0.0 + abs(p.x) * 3.14159 / 0.06)) * 0.8 + vnoise(p*260.0)*0.2;
  if (r < 2.5) return vnoise(p*300.0) * 0.12 + 0.5*smoothstep(0.0,0.004,abs(abs(p.y-uL1.w)-0.09));
  return vnoise(p*400.0)*0.4;
}`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
  vec3 rp = vRest; float reg = regionOf(rp); vec3 col; float ax = abs(rp.x);
  if (reg < 0.5) {
    col = uJacket;
    if (abs(rp.y - uL1.y) < 0.035 && rp.z > -0.02) col = uAccent;                       // chest stripe
    if (rp.y < uL1.z + 0.06) col = mix(uJacket, vec3(0.08), 0.55);                       // hem
    if (abs(rp.x) < 0.008 && rp.z > 0.0) col = vec3(0.06);                               // zip
  } else if (reg < 1.5) {
    col = uJacket;
    if (ax > uL2.y - 0.06) col = mix(uJacket, vec3(0.08), 0.6);                           // cuffs
    if (abs(ax - uL2.w) < 0.02) col = uAccent;                                            // arm band
  } else if (reg < 2.5) {
    col = uPants;
    if (abs(rp.y - uL1.w) < 0.08 && rp.z > 0.0) col = mix(uPants, vec3(0.05), 0.45);     // knee panels
    if (abs(ax - 0.11) < 0.008 && rp.z < 0.02 && rp.z > -0.06) col = uAccent;             // side stripe
  } else if (reg < 3.5) col = uGlove;
  else if (reg < 4.5) col = uGaiter;
  else col = vec3(0.05);
  vec4 diffuseColor = vec4( col, opacity );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    float h = quilt(vRest, regionOf(vRest)) * 0.0022;
    vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
    float dhx = dFdx(h), dhy = dFdy(h);
    vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
    float det = dot(dpdx, r1);
    vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
    normal = normalize(abs(det) * normal - grad * 3.0);
  }`);
  };
  mat.customProgramCacheKey = () => 'skier-cloth-v1';
  return mat;
}

let ENV_GEAR = null;
function gearMaterials(colors) {
  return {
    shell: new THREE.MeshPhysicalMaterial({ color: colors.helmet, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
    black: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x24272c, roughness: 0.9 }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1, roughness: 0.04,
      iridescence: 1, iridescenceIOR: 1.6, envMapIntensity: 1.6 }),
    boot: new THREE.MeshPhysicalMaterial({ color: colors.boot, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
    metal: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 1, roughness: 0.25 }),
    pole: new THREE.MeshStandardMaterial({ color: 0x2b3036, metalness: 0.8, roughness: 0.3 }),
    strap: new THREE.MeshStandardMaterial({ color: colors.accent, roughness: 0.7 }),
  };
}

function skiTexture(colors, number) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 512;
  const g = c.getContext('2d');
  const base = new THREE.Color(colors.ski);
  g.fillStyle = '#' + base.getHexString(); g.fillRect(0, 0, 64, 512);
  g.fillStyle = '#' + new THREE.Color(colors.accent).getHexString();
  for (let i = 0; i < 4; i++) g.fillRect(0, 60 + i * 22, 64, 9);
  g.fillStyle = '#111'; g.fillRect(26, 0, 12, 512);
  g.save(); g.translate(44, 330); g.rotate(-Math.PI / 2);
  g.font = 'bold 30px sans-serif'; g.fillStyle = '#fff'; g.fillText('SKX ' + number, 0, 0); g.restore();
  g.fillStyle = 'rgba(255,255,255,0.08)';
  for (let y = 0; y < 512; y += 3) g.fillRect(0, y, 64, 1);      // canvas weave
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Shaped ski: sidecut, tip and tail rise, real thickness. Length along +z, built at origin.
function skiGeometry() {
  const L = 1.72, segs = 40, pts = [];
  const g = new THREE.BufferGeometry();
  const P = [], N = [], UV = [], I = [];
  const prof = u => {            // u 0 tail -> 1 tip
    const w = 0.068 + 0.024 * Math.pow(2 * u - 1, 2) - (u > 0.94 ? (u - 0.94) * 0.9 : 0);
    let y = 0;
    if (u > 0.86) y = Math.pow((u - 0.86) / 0.14, 2) * 0.07;
    if (u < 0.07) y = Math.pow((0.07 - u) / 0.07, 2) * 0.03;
    return { w, y };
  };
  const th = 0.014;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs, z = (u - 0.42) * L, { w, y } = prof(u);
    // top-left, top-right, bottom-left, bottom-right
    P.push(-w / 2, y + th, z, w / 2, y + th, z, -w / 2, y, z, w / 2, y, z);
    UV.push(0, u, 1, u, 0, u, 1, u);
    N.push(0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = a + 4;
    I.push(a, b, a + 1, a + 1, b, b + 1);               // top
    I.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);   // bottom
    I.push(a, a + 2, b, a + 2, b + 2, b);               // left edge
    I.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);   // right edge
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(I); g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- skier instance
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion();

export class SkierModel {
  constructor(colors, number = 1) {
    this.root = new THREE.Group();          // placed on the track by the racer
    this.leanG = new THREE.Group();         // edge angle: rolls about the skis on the snow
    this.tilt = new THREE.Group();          // trick rotations, pivoting about the hips
    this.tilt.position.y = 0.9;
    this.inner = new THREE.Group(); this.inner.position.y = -0.9;
    this.root.add(this.leanG); this.leanG.add(this.tilt); this.tilt.add(this.inner);
    const model = SkeletonUtils.clone(TEMPLATE.scene);
    this.model = model;
    this.inner.add(model);
    const L = TEMPLATE.lm;
    this.cloth = clothingMaterial(colors, L);
    model.traverse(o => {
      if (o.isSkinnedMesh) { o.material = this.cloth; o.castShadow = true; o.frustumCulled = false; }
    });
    this.bones = {};
    model.traverse(o => { if (o.isBone) this.bones[o.name.replace(/^mixamorig:?/, '')] = o; });
    model.updateMatrixWorld(true);
    this.rest = new Map();
    for (const b of Object.values(this.bones)) this.rest.set(b, b.quaternion.clone());
    this.mats = gearMaterials(colors);
    this._buildFingerAxes();
    this._buildGear(colors, number, L);
    this.model.updateMatrixWorld(true);
    const sb = new THREE.Box3().setFromObject(this.skis[0]);
    this.lift = -sb.min.y + 0.005;
    this.footRest = this._footLocal();
    const fa = this._bw('LeftFoot'), ft = this._bw('LeftToeBase');
    this.footDirRest = ft.sub(fa).normalize();
  }

  _bw(name, out = new THREE.Vector3()) { return this.bones[name].getWorldPosition(out); }

  _buildGear(colors, number, L) {
    const m = this.mats, B = this.bones;
    // ----- helmet (built in world space at rest, then attached)
    const head = this._bw('Head'), top = this._bw('HeadTop_End');
    const hc = head.clone().lerp(top, 0.55);
    const R = 0.125;
    const helmet = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.SphereGeometry(R, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.58), m.shell);
    shell.scale.set(1, 1.02, 1.12); shell.castShadow = true;
    helmet.add(shell);
    for (let i = -1; i <= 1; i++) {                         // vents
      const v = new THREE.Mesh(new RoundedBoxGeometry(0.018, 0.012, 0.09, 2, 0.005), m.black);
      v.position.set(i * 0.035, R * 0.98, -0.01); v.rotation.x = 0.1; helmet.add(v);
    }
    for (const s of [-1, 1]) {                              // ear pads
      const e = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.025, 20), m.pad);
      e.rotation.z = Math.PI / 2; e.position.set(s * R * 0.98, -0.035, -0.005); helmet.add(e);
    }
    const chin = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.006, 6, 24, Math.PI), m.black);
    chin.rotation.set(0, Math.PI / 2, Math.PI); chin.position.y = -0.05; chin.scale.set(1, 1.1, 0.9); helmet.add(chin);
    // goggles: curved frame + mirrored iridescent lens + strap
    const gR = R * 1.08;
    const frame = new THREE.Mesh(new THREE.CylinderGeometry(gR, gR, 0.062, 32, 1, true, -1.05, 2.1), m.black);
    frame.position.set(0, -0.025, 0.012); frame.material = m.black; frame.material.side = THREE.DoubleSide;
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(gR + 0.006, gR + 0.006, 0.05, 32, 1, true, -0.95, 1.9), m.lens);
    lens.position.copy(frame.position); lens.scale.set(1, 1, 1.03);
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(gR - 0.002, gR - 0.002, 0.038, 32, 1, true, 1.05, Math.PI * 2 - 2.1), m.strap);
    strap.position.copy(frame.position); strap.material.side = THREE.DoubleSide;
    helmet.add(frame, lens, strap);
    helmet.position.copy(hc); helmet.position.y -= 0.01; helmet.position.z += 0.005;
    this.model.add(helmet); helmet.updateMatrixWorld(true);
    B.Head.attach(helmet);

    // ----- boots + skis + bindings
    this.skis = [];
    const skiTex = skiTexture(colors, number);
    const skiMat = new THREE.MeshPhysicalMaterial({ map: skiTex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x101012, roughness: 0.2, metalness: 0.2 });
    const sg = skiGeometry();
    for (const side of ['Left', 'Right']) {
      const ankle = this._bw(side + 'Foot'), toe = this._bw(side + 'ToeBase');
      const boot = new THREE.Group();
      const shellB = new THREE.Mesh(new RoundedBoxGeometry(0.115, 0.16, 0.31, 3, 0.035), m.boot);
      shellB.position.set(0, 0.06, 0.04); shellB.castShadow = true;
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.16, 18), m.boot);
      cuff.position.set(0, 0.17, -0.01); cuff.castShadow = true;
      const power = new THREE.Mesh(new THREE.CylinderGeometry(0.073, 0.073, 0.035, 18, 1, true), m.strap);
      power.position.set(0, 0.235, -0.01); power.material.side = THREE.DoubleSide;
      boot.add(shellB, cuff, power);
      for (let k = 0; k < 4; k++) {                    // buckles
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.022), m.metal);
        b.position.set(0.058 * (side === 'Left' ? 1 : -1), 0.05 + k * 0.05, 0.08 - k * 0.04);
        b.rotation.z = 0.2; boot.add(b);
      }
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.32), m.black); sole.position.set(0, -0.015, 0.04); boot.add(sole);
      // ski under the boot
      const ski = new THREE.Group();
      const top = new THREE.Mesh(sg, [skiMat]); top.castShadow = true;
      ski.add(top);
      const bindF = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.05, 0.12, 2, 0.01), m.metal); bindF.position.set(0, 0.035, 0.2);
      const bindR = new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.06, 0.14, 2, 0.012), m.black); bindR.position.set(0, 0.04, -0.12);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 0.5), m.pole); plate.position.set(0, 0.022, 0.04);
      ski.add(bindF, bindR, plate);
      ski.position.set(0, -0.045, 0);
      boot.add(ski);
      boot.position.set(ankle.x, ankle.y - 0.09, ankle.z);
      this.model.add(boot); boot.updateMatrixWorld(true);
      // bake current orientation (feet in T-pose point forward) then attach to foot
      this.bones[side + 'Foot'].attach(boot);
      this.skis.push(ski);
      // pole (hangs from the fist, points down-back)
      const hand = this._bw(side + 'Hand');
      const pole = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.006, 1.22, 8), m.pole); shaft.position.y = -0.61;
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.016, 0.15, 12), m.black); grip.position.y = -0.03;
      const strapP = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.005, 6, 16), m.strap); strapP.position.y = 0.04; strapP.rotation.y = Math.PI / 2;
      const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.012, 16), m.black); basket.position.y = -1.12;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.05, 8), m.metal); tip.position.y = -1.245; tip.rotation.x = Math.PI;
      pole.add(shaft, grip, strapP, basket, tip);
      pole.traverse(o => { if (o.isMesh) o.castShadow = true; });
      this.poles = this.poles || [];
      this.poles.push(pole);
      // pole is posed every frame in world space relative to the hand (see pose())
      pole.userData.side = side;
      this.model.add(pole);
      pole.position.copy(hand);
    }
  }

  _buildFingerAxes() {
    // Curl axes in each finger bone's own frame, derived from the rest pose:
    // left fingers point +x and curl toward -y (axis -z); right point -x (axis +z)
    this.fingers = [];
    for (const side of ['Left', 'Right']) {
      const axisW = new THREE.Vector3(0, 0, side === 'Left' ? -1 : 1);
      for (const f of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) {
        for (let j = 1; j <= 3; j++) {
          const b = this.bones[`${side}Hand${f}${j}`]; if (!b) continue;
          const q = b.getWorldQuaternion(new THREE.Quaternion()).invert();
          const ax = axisW.clone().applyQuaternion(q).normalize();
          this.fingers.push({ b, ax, amt: f === 'Thumb' ? (j === 1 ? 0.3 : 0.6) : (j === 1 ? 1.3 : 1.45) });
        }
      }
    }
  }

  _footLocal() {
    this.model.updateMatrixWorld(true);
    const a = this._bw('LeftFoot'), b = this._bw('RightFoot');
    const p = a.add(b).multiplyScalar(0.5);
    return this.inner.worldToLocal(p);
  }

  // Rotate a bone so the vector bone->child points along dirW (world space)
  aim(name, child, dirW) {
    const b = this.bones[name], c = this.bones[child];
    b.updateWorldMatrix(true, false); c.updateWorldMatrix(false, false);
    const bp = tmpV.setFromMatrixPosition(b.matrixWorld);
    const cp = tmpV2.setFromMatrixPosition(c.matrixWorld);
    const cur = cp.sub(bp).normalize();
    const dq = tmpQ.setFromUnitVectors(cur, dirW.clone().normalize());
    b.getWorldQuaternion(tmpQ2);
    tmpQ2.premultiply(dq);
    const pq = b.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    b.quaternion.copy(pq.multiply(tmpQ2));
    b.updateMatrixWorld(true);
  }

  // rotate a bone about a world axis (used for the upper-body counter-rotation)
  twistBone(name, axisW, angle) {
    const b = this.bones[name];
    b.getWorldQuaternion(tmpQ2);
    tmpQ2.premultiply(tmpQ.setFromAxisAngle(axisW, angle));
    const pq = b.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    b.quaternion.copy(pq.multiply(tmpQ2));
    b.updateMatrixWorld(true);
  }

  /**
   * Pose the skier. All directions are given in the skier's local frame
   * (F = +z forward, U = +y up, L = +x left) and converted to world.
   * st: { crouch 0..1, tuck 0..1, grab 0..1, land 0..1, crash 0..1, steer -1..1, air bool, t time }
   */
  pose(st) {
    for (const [b, q] of this.rest) b.quaternion.copy(q);
    this.model.position.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
    const qw = this.tilt.getWorldQuaternion(new THREE.Quaternion());
    const W = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(qw);
    const crouch = THREE.MathUtils.clamp(Math.max(st.crouch, st.land * 1.1, st.tuck * 0.9), 0, 1.1);
    const tuck = st.tuck, grab = st.grab, crash = st.crash || 0;
    const sw = Math.sin(st.t * 2.2) * 0.04 * (1 - tuck);

    const lean = st.lean || 0, absorb = st.absorb || 0, twist = st.twist || 0;
    const edge = Math.min(1, Math.abs(lean) / 0.6), inSide = lean > 0 ? -1 : 1;   // inside of the turn: -1 right, +1 left
    // Spine: forward flex, plus angulation: the legs tip onto the edges while the upper body
    // stays closer to upright (counter the roll by ~60%)
    const fb = 0.32 + 0.55 * tuck + 0.15 * crouch + 0.2 * grab + Math.max(0, absorb) * 0.18;
    const ang = Math.sin(lean) * 0.62 * (1 - tuck * 0.4);
    const spineDir = W(ang * 0.8, Math.cos(fb), Math.sin(fb));
    this.aim('Spine', 'Spine1', spineDir);
    this.aim('Spine1', 'Spine2', W(ang, Math.cos(fb), Math.sin(fb)));
    this.aim('Spine2', 'Neck', W(ang * 1.1, Math.cos(fb * 0.9), Math.sin(fb * 0.9)));
    // counter-rotation: upper body keeps facing down the course while the skis turn underneath
    const upAx = W(0, 1, 0);
    if (Math.abs(twist) > 1e-3) { this.twistBone('Spine1', upAx, twist * 0.45); this.twistBone('Spine2', upAx, twist * 0.45); }
    const Wt = (x, y, z) => W(x, y, z).applyAxisAngle(upAx, twist * 0.9);
    // arms are placed in the upper body's frame: un-roll the edge angle by the same amount the spine
    // counters it, then follow the counter-rotation, so hands stay level in front instead of the
    // outside arm swinging up behind the body
    const fwdAx = W(0, 0, 1), counter = -lean * 0.62 * (1 - tuck * 0.4);
    const Wa = (x, y, z) => W(x, y, z).applyAxisAngle(fwdAx, counter).applyAxisAngle(upAx, twist * 0.75);
    // Head: keep eyes on the track ahead
    const hb = Math.max(0, fb - 0.55);
    this.aim('Neck', 'Head', Wt(ang * 0.6, Math.cos(hb * 0.5), Math.sin(hb * 0.5)));
    this.aim('Head', 'HeadTop_End', Wt(Math.sin(lean) * 0.9, 1, -0.05 + hb * 0.2));   // head level with the horizon

    // Legs: thigh forward-down, shin down-back, ankle flexed
    // legs soak up the terrain: compressions bend the knees, crests let them extend
    const flex = THREE.MathUtils.clamp(crouch + absorb * 0.55, 0.02, 1.2);
    const k = 0.55 + 0.7 * flex + 0.5 * grab;
    const b = 0.42 + 0.42 * flex + 0.2 * grab;
    for (const [side, s] of [['Left', 1], ['Right', -1]]) {
      const spread = 0.07 + 0.03 * crouch + edge * 0.03;
      // on edge the inside leg folds up and the outside leg stays long, so both skis stay on the snow
      const lift = (s === inSide ? 0.5 : -0.14) * edge;
      this.aim(side + 'UpLeg', side + 'Leg', W(s * spread, -Math.cos(k + lift), Math.sin(k + lift)));
      this.aim(side + 'Leg', side + 'Foot', W(s * 0.02 + (s === inSide ? s * 0.06 * edge : 0), -Math.cos(b + lift * 0.6), -Math.sin(b + lift * 0.6)));
      this.aim(side + 'Foot', side + 'ToeBase', W(0, this.footDirRest.y, Math.hypot(this.footDirRest.z, this.footDirRest.x)));
      this.aim(side + 'ToeBase', side + 'Toe_End', W(0, 0, 1));
    }
    // Arms
    for (const [side, s] of [['Left', 1], ['Right', -1]]) {
      let up, fore;
      if (grab > 0.01 && side === 'Right') {
        up = W(s * 0.25, -0.9, 0.55).lerp(W(s * 0.35, -0.5, 0.6), 1 - grab);
        fore = W(s * 0.05, -0.85, 0.5);
      } else if (crash > 0.01) {
        up = W(s * 0.9, 0.4, 0.2); fore = W(s * 0.9, 0.6, 0.1);
      } else {
        const tk = tuck, inside = s === inSide ? edge : 0, outside = s !== inSide ? edge : 0;
        const plant = (st.plant || 0) * (s === inSide ? 1 : 0);
        // quiet hands: both in front, the inside hand a little lower and further forward, ready to plant
        // upper arm hangs down-forward-out from the shoulder, forearm reaches forward and slightly down:
        // hands about waist height, a hand-width outside the hips
        up = Wa(s * (0.36 - 0.22 * tk), -0.76 + 0.4 * tk - inside * 0.06 + absorb * 0.06,
                0.5 + 0.38 * tk + sw * s + inside * 0.14 + plant * 0.2);
        fore = Wa(s * (0.14 - 0.24 * tk), -0.2 + 0.4 * tk - inside * 0.12 - plant * 0.3, 0.95);
      }
      this.aim(side + 'Arm', side + 'ForeArm', up);
      this.aim(side + 'ForeArm', side + 'Hand', fore);
      this.aim(side + 'Hand', side + 'HandMiddle1', W(s * 0.1, -0.3, 1));
    }
    // fists around the poles
    for (const f of this.fingers) { tmpQ.setFromAxisAngle(f.ax, f.amt); f.b.quaternion.multiply(tmpQ); }
    this.model.updateMatrixWorld(true);

    // Poles: from the fist, angled down and back (planted look), tucked under arms in tuck
    for (const pole of this.poles) {
      const side = pole.userData.side, s = side === 'Left' ? 1 : -1;
      const hand = this._bw(side + 'Hand');
      const mid = this._bw(side + 'HandMiddle1');
      const fist = hand.lerp(mid, 0.6);
      this.model.worldToLocal(fist);
      pole.position.copy(fist);
      // planted pole swings forward to touch the snow beside the inside ski at turn initiation
      const pl = (st.plant || 0) * (s === inSide ? 1 : 0);
      // direction relative to the snow (the skier's un-leaned frame), so poles trail behind instead of
      // sticking out sideways when the body is rolled onto its edges
      const dirR = new THREE.Vector3(s * 0.1, -0.75 + 0.6 * tuck, -0.6 - 0.4 * tuck).lerp(new THREE.Vector3(s * 0.22, -0.95, 0.35), pl).normalize();
      const dirW = dirR.applyQuaternion(this.root.getWorldQuaternion(tmpQ));
      const dirL = dirW.applyQuaternion(this.model.getWorldQuaternion(tmpQ2).invert()).normalize();
      pole.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dirL);
    }

    // Ground the skier: keep the feet at their rest height
    const foot = this._footLocal();
    this.model.position.y = this.footRest.y - foot.y + this.lift;
    this.model.position.z = -(foot.z - this.footRest.z) * 0.5;
  }
}

export const RACER_COLORS = [
  { jacket: 0xd7263d, accent: 0xffffff, pants: 0x1b1f2a, helmet: 0xd7263d, boot: 0xeeeeee, ski: 0xd7263d, gaiter: 0x22262e, bib: 'red' },
  { jacket: 0x1f6fe0, accent: 0xffd400, pants: 0x14213d, helmet: 0xffffff, boot: 0x1f6fe0, ski: 0x1f6fe0, gaiter: 0x1b2230, bib: 'blue' },
  { jacket: 0x22a45d, accent: 0xffffff, pants: 0x202020, helmet: 0x111111, boot: 0x111111, ski: 0x22a45d, gaiter: 0x203024, bib: 'green' },
  { jacket: 0xffc300, accent: 0x111111, pants: 0x2a2a2a, helmet: 0xffc300, boot: 0x222222, ski: 0xffc300, gaiter: 0x2a2a2a, bib: 'yellow' },
  { jacket: 0x8e44ad, accent: 0x7fe3ff, pants: 0x1a1426, helmet: 0xe0e0e0, boot: 0x8e44ad, ski: 0x8e44ad, gaiter: 0x241a30, bib: 'purple' },
  { jacket: 0xff6b1a, accent: 0x1a1a1a, pants: 0x30343c, helmet: 0x30343c, boot: 0xff6b1a, ski: 0xff6b1a, gaiter: 0x30343c, bib: 'orange' },
];
