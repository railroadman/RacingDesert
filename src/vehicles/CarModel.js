// Procedural low-poly car models (SPEC.md §8.1, §8.3). Nose = +Z, up = +Y, right = -X.
// Static parts are merged per material (≈10 draw calls per car). Geometry is cached per kind,
// textures per colour; materials are per instance (charred/damage/ghost state) but share programs.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  paintTexture, metalTexture, tireTexture, glassTexture, atlasTexture, atlasEmissiveTexture, ATLAS,
} from './carTextures.js';

export const CAR_DIM = { halfWidth: 1.0, halfHeight: 0.4, halfLength: 2.05, wheelRadius: 0.42, wheelWidth: 0.38, rideHeight: 0.75 };

const PI = Math.PI, HP = Math.PI / 2;
const WX = 0.95, WY = -0.33, WZ = 1.35;
const WHEEL_POS = [[WX, WY, WZ], [-WX, WY, WZ], [WX, WY, -WZ], [-WX, WY, -WZ]];
const UV_SCALE = 1 / 2.2; // paint texture tile = 2.2 m
const DK = [0.32, 0.3, 0.3];     // dark gunmetal tint
const DK2 = [0.5, 0.46, 0.44];
const BORE = [0.08, 0.07, 0.07];
const SEAT = [0.42, 0.3, 0.24];

// ---------------------------------------------------------------- geometry helpers
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rbox = (w, h, d, r = 0.05, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2));
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 8) => new THREE.CylinderGeometry(rt, rb, h, seg, 1);
const sph = (r) => new THREE.SphereGeometry(r, 6, 4);
function frame(p, r = [0, 0, 0]) {
  _e.set(r[0], r[1], r[2]);
  return new THREE.Matrix4().compose(V(p[0], p[1], p[2]), new THREE.Quaternion().setFromEuler(_e), V(1, 1, 1));
}
function tubeGeo(a, b, r, seg = 6) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = cyl(r, r, d.length(), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
function flipWinding(g) {
  for (const attr of Object.values(g.attributes)) {
    const a = attr.array, s = attr.itemSize;
    for (let i = 0; i < attr.count; i += 3) {
      for (let k = 0; k < s; k++) { const t = a[(i + 1) * s + k]; a[(i + 1) * s + k] = a[(i + 2) * s + k]; a[(i + 2) * s + k] = t; }
    }
  }
}
function applyXf(g, m) {
  g.applyMatrix4(m);
  if (m.determinant() < 0) flipWinding(g);
}
/** Box-projected UVs per triangle (car space, metres * UV_SCALE). */
function boxUV(g) {
  const p = g.attributes.position.array, n = g.attributes.position.count, uv = new Float32Array(n * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    a.fromArray(p, i * 3); b.fromArray(p, i * 3 + 3); c.fromArray(p, i * 3 + 6);
    b.sub(a); c.sub(a); b.cross(c);
    const ax = Math.abs(b.x), ay = Math.abs(b.y), az = Math.abs(b.z);
    for (let k = 0; k < 3; k++) {
      const x = p[(i + k) * 3], y = p[(i + k) * 3 + 1], z = p[(i + k) * 3 + 2];
      let u, v;
      if (ax >= ay && ax >= az) { u = z; v = y; } else if (ay >= az) { u = x; v = z; } else { u = x; v = y; }
      uv[(i + k) * 2] = u * UV_SCALE + 0.37; uv[(i + k) * 2 + 1] = v * UV_SCALE + 0.21;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Collects transformed part geometries per material key and merges them. */
class Parts {
  constructor() { this.lists = {}; }
  add(mat, geo, o = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!o.keep) {
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
    }
    const p = o.p || [0, 0, 0], r = o.r || [0, 0, 0], s = o.s || [1, 1, 1];
    _e.set(r[0], r[1], r[2]); _q.setFromEuler(_e);
    _m.compose(_p.set(p[0], p[1], p[2]), _q, _s.set(s[0], s[1], s[2]));
    if (o.m) _m.premultiply(o.m);
    applyXf(g, _m);
    if (!o.keep) {
      const t = o.tint || [1, 1, 1], n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set(t, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      if (o.cell !== undefined) {
        const uv = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) { uv[i * 2] = (o.cell + 0.5) / 8; uv[i * 2 + 1] = 0.5; }
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      } else boxUV(g);
    }
    (this.lists[mat] ||= []).push(g);
    if (o.mirror) { const g2 = g.clone(); applyXf(g2, MIRROR); this.lists[mat].push(g2); }
    if (!o.keep) geo.dispose();
    return this;
  }
  tube(a, b, r = 0.04, o = {}) { return this.add('metal', tubeGeo(a, b, r, o.seg || 6), o); }
  joint(p, r = 0.05, o = {}) { return this.add('metal', sph(r), { ...o, p: [p.x, p.y, p.z] }); }
  build() {
    const out = {};
    for (const [k, list] of Object.entries(this.lists)) {
      out[k] = mergeGeometries(list);
      out[k].computeBoundingSphere();
      out[k].computeBoundingBox();
      for (const g of list) g.dispose();
    }
    return out;
  }
}

// ---------------------------------------------------------------- wheel
const wheelCache = {};
function wheelGeo(side) {
  if (wheelCache[side]) return wheelCache[side];
  const P = new Parts();
  const RIM = [3.0, 1.85, 1.15], RIM2 = [3.6, 2.4, 1.5], HOLE = [0.5, 0.5, 0.5]; // rusty bronze rims
  const toX = [0, 0, -HP]; // lathe/cylinder axis Y -> +X (outer face = +X)
  const carcass = [[0.236, -0.17], [0.3, -0.19], [0.352, -0.182], [0.374, -0.13], [0.378, 0], [0.374, 0.13], [0.352, 0.182], [0.3, 0.19], [0.236, 0.17]];
  P.add('tire', new THREE.LatheGeometry(carcass.map(([r, h]) => new THREE.Vector2(r, h)), 20), { r: toX });
  const rim = [[0.0, -0.12], [0.2, -0.125], [0.236, -0.1], [0.236, 0.13], [0.246, 0.165], [0.222, 0.176], [0.2, 0.142], [0.1, 0.13], [0.084, 0.17], [0.0, 0.176]];
  P.add('tire', new THREE.LatheGeometry(rim.map(([r, h]) => new THREE.Vector2(r, h)), 18), { r: toX, tint: RIM });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2;
    P.add('tire', cyl(0.034, 0.034, 0.012, 8), { r: toX, p: [0.138, Math.cos(a) * 0.15, Math.sin(a) * 0.15], tint: HOLE });
    P.add('tire', cyl(0.014, 0.014, 0.03, 5), { r: toX, p: [0.178, Math.cos(a + 0.5) * 0.052, Math.sin(a + 0.5) * 0.052], tint: RIM2 });
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * PI * 2;
    P.add('tire', box(0.02, 0.022, 0.022), { p: [0.18, Math.cos(a) * 0.226, Math.sin(a) * 0.226], r: [a, 0, 0], tint: RIM2 });
  }
  // tread: two staggered rows of chevron blocks + shoulder lugs
  const N = 16;
  for (let i = 0; i < N; i++) {
    for (const row of [-1, 1]) {
      const a = ((i + (row > 0 ? 0.5 : 0)) / N) * PI * 2;
      const m = new THREE.Matrix4().makeRotationX(a);
      P.add('tire', box(0.155, 0.058, 0.1), { m, p: [row * 0.085, 0.391, 0], r: [0, row * 0.28, 0] });
      P.add('tire', box(0.05, 0.08, 0.085), { m, p: [row * 0.168, 0.36, 0] });
    }
  }
  const g = P.build().tire;
  g.scale(1.15, 1.1, 1.1); // chunkier than the physics wheel (r 0.42); the 4 cm sink is hidden by the top-down view
  if (side === 'R') g.rotateY(PI);
  g.computeBoundingSphere();
  return (wheelCache[side] = g);
}

// ---------------------------------------------------------------- shared part builders
function chassis(P, w = 0.84) {
  P.add('metal', box(0.1, 0.1, 3.7), { p: [w / 2, -0.38, 0], tint: DK, mirror: true });
  for (const z of [WZ, -WZ]) {
    P.tube(V(w / 2, -0.4, z - 0.16), V(0.8, -0.36, z), 0.03, { tint: DK, mirror: true });
    P.tube(V(w / 2, -0.24, z + 0.14), V(0.78, -0.26, z), 0.03, { tint: DK, mirror: true });
    P.add('metal', cyl(0.07, 0.07, 0.12, 8), { p: [0.74, -0.33, z], r: [0, 0, -HP], tint: DK2, mirror: true });
  }
}
/** Flared fender over a wheel: flat top + two sloped ends (mirrored to both sides). */
function fender(P, mat, z, o = {}) {
  const { x = 0.93, y = 0.2, w = 0.44, len = 0.6, slope = 0.36, ang = 0.75, th = 0.07, tint } = o;
  P.add(mat, rbox(w, th, len, 0.03), { p: [x, y, z], mirror: true, tint });
  const dz = len / 2 + (Math.cos(ang) * slope) / 2 - 0.02, dy = (Math.sin(ang) * slope) / 2;
  P.add(mat, rbox(w, th, slope, 0.03), { p: [x, y - dy, z + dz], r: [ang, 0, 0], mirror: true, tint });
  P.add(mat, rbox(w, th, slope, 0.03), { p: [x, y - dy, z - dz], r: [-ang, 0, 0], mirror: true, tint });
}
/** Machine gun on a pintle at (x,y,z) (y = mount surface). Returns muzzle point. */
function mg(P, x, y, z, len = 0.6, post = 0.2) {
  const gy = y + post + 0.07;
  P.add('metal', cyl(0.03, 0.04, post, 6), { p: [x, y + post / 2, z], tint: DK });
  P.add('metal', rbox(0.12, 0.14, 0.44, 0.025), { p: [x, gy, z], tint: DK });
  P.add('metal', rbox(0.05, 0.08, 0.16, 0.02), { p: [x, gy - 0.06, z - 0.26], tint: DK });
  P.add('accent', rbox(0.14, 0.13, 0.2, 0.02), { p: [x + 0.13, gy - 0.02, z - 0.02] });
  P.add('metal', cyl(0.04, 0.04, 0.3, 8), { p: [x, gy + 0.01, z + 0.36], r: [HP, 0, 0], tint: DK2 });
  P.add('metal', cyl(0.019, 0.019, len, 6), { p: [x, gy + 0.01, z + 0.22 + len / 2], r: [HP, 0, 0], tint: DK });
  P.add('metal', cyl(0.032, 0.032, 0.08, 6), { p: [x, gy + 0.01, z + 0.18 + len], r: [HP, 0, 0], tint: DK });
  P.tube(V(x - 0.06, gy, z - 0.24), V(x - 0.06, gy + 0.12, z - 0.3), 0.012, { tint: DK });
  P.tube(V(x + 0.06, gy, z - 0.24), V(x + 0.06, gy + 0.12, z - 0.3), 0.012, { tint: DK });
  return V(x, gy + 0.01, z + 0.23 + len);
}
/** Row(s) of rocket tubes along Z. xs/ys arrays of tube centres. Returns muzzle (centre front). */
function rocketTubes(P, xs, ys, z0, z1, r = 0.095, tint = [1.6, 1.38, 1.15]) {
  const len = z1 - z0, zc = (z0 + z1) / 2;
  let sx = 0, sy = 0, n = 0;
  const ri = r * 0.82, depth = 0.16; // open ends: thin lip, dark inner wall, bore plug inside
  for (const y of ys) for (const x of xs) {
    P.add('metal', new THREE.CylinderGeometry(r, r, len, 10, 1, true), { p: [x, y, zc], r: [HP, 0, 0], tint });
    for (const [ze, s] of [[z1, 1], [z0, -1]]) {
      const face = [0, s > 0 ? 0 : PI, 0];
      P.add('metal', new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.06, 10, 1, true), { p: [x, y, ze - s * 0.03], r: [HP, 0, 0], tint: [0.9, 0.75, 0.62] });
      P.add('metal', new THREE.RingGeometry(ri, r + 0.012, 10), { p: [x, y, ze], r: face, tint: [0.9, 0.75, 0.62] });
      P.add('metal', new THREE.CylinderGeometry(ri, ri, depth, 10, 1, true), { p: [x, y, ze - s * depth / 2], r: [HP, 0, 0], s: [-1, 1, 1], tint: BORE });
      P.add('metal', new THREE.CircleGeometry(ri, 10), { p: [x, y, ze - s * depth], r: face, tint: [0.04, 0.035, 0.035] });
    }
    sx += x; sy += y; n++;
  }
  return V(sx / n, sy / n, z1 + 0.05);
}
function headlight(P, x, y, z, r = 0.085) {
  P.add('metal', cyl(r + 0.022, r + 0.01, 0.1, 10), { p: [x, y, z - 0.03], r: [HP, 0, 0], tint: DK });
  P.add('lights', cyl(r, r, 0.03, 10), { p: [x, y, z + 0.03], r: [HP, 0, 0], cell: ATLAS.head });
}
function rectLight(P, x, y, z, w, h, cell, dir = 1) {
  P.add('metal', rbox(w + 0.04, h + 0.04, 0.05, 0.015), { p: [x, y, z - dir * 0.02], tint: DK });
  P.add('lights', box(w, h, 0.03), { p: [x, y, z + dir * 0.01], cell });
}
function exhaust(P, info, x, y, z0, z1, r = 0.045) {
  P.tube(V(x, y, z0), V(x, y, z1), r, { tint: DK2, seg: 8 });
  P.add('metal', cyl(r * 0.7, r * 0.7, 0.01, 8), { p: [x, y, z1 - 0.004], r: [HP, 0, 0], tint: BORE });
  info.exhausts.push(V(x, y, z1 - 0.02));
}
function seat(P, x, y, z) {
  P.add('metal', rbox(0.42, 0.1, 0.44, 0.04), { p: [x, y, z], tint: SEAT });
  P.add('metal', rbox(0.42, 0.52, 0.1, 0.04), { p: [x, y + 0.26, z - 0.24], r: [-0.22, 0, 0], tint: SEAT });
}
function cageAll(P, segs, joints, r = 0.04) {
  for (const [a, b, mirror] of segs) P.tube(a, b, r, { mirror });
  for (const [p, mirror] of joints) P.joint(p, r * 1.2, { mirror });
}

// ---------------------------------------------------------------- the four cars
function buildBuggy(P, info) {
  chassis(P, 0.8);
  P.add('paint', rbox(1.34, 0.4, 3.05, 0.09), { p: [0, -0.2, -0.12] });
  P.add('paint', rbox(0.09, 0.3, 1.25, 0.04), { p: [0.68, 0.08, -0.05], mirror: true });
  P.add('paint', rbox(1.28, 0.16, 1.1, 0.07), { p: [0, 0.0, 1.45], r: [0.13, 0, 0] });
  P.add('accent', rbox(0.46, 0.07, 0.72, 0.03), { p: [0, 0.1, 1.4], r: [0.13, 0, 0] });
  P.add('paint', rbox(1.26, 0.18, 0.3, 0.05), { p: [0, 0.12, 0.82] });
  P.add('paint', rbox(1.24, 0.16, 0.85, 0.06), { p: [0, 0.06, -1.62] });
  P.add('paint', rbox(1.12, 0.06, 1.34, 0.03), { p: [0, 0.67, -0.2] });
  P.add('metal', rbox(1.0, 0.24, 0.08, 0.03), { p: [0, -0.12, 2.0], tint: DK });
  for (let i = 0; i < 4; i++) P.add('metal', box(0.9, 0.025, 0.03), { p: [0, -0.2 + i * 0.05, 2.045], tint: DK2 });
  fender(P, 'paint', WZ);
  fender(P, 'paint', -WZ, { len: 0.68 });
  // roll cage
  const A0 = V(0.62, 0.14, 0.72), A1 = V(0.6, 0.62, 0.42), B1 = V(0.6, 0.62, -0.86), B0 = V(0.66, -0.02, -0.86);
  const R0 = V(0.56, 0.12, -1.98), F0 = V(0.5, 0.08, 2.06), F1 = V(0.5, -0.18, 2.12);
  const mx = (v) => V(-v.x, v.y, v.z);
  cageAll(P, [
    [A0, A1, true], [A1, B1, true], [B0, B1, true], [B1, R0, true], [A0, F0, true], [F0, F1, true],
    [V(0.75, 0.22, 0.72), V(0.75, 0.24, -0.86), true], [V(0.75, 0.22, 0.72), V(0.63, 0.14, 0.72), true],
    [V(0.75, 0.24, -0.86), V(0.65, 0.24, -0.86), true],
    [A1, mx(A1)], [B1, mx(B1)], [R0, mx(R0)], [B0, mx(B1)],
    [V(0.74, -0.18, 2.12), V(-0.74, -0.18, 2.12)], [V(0.74, -0.18, 2.12), V(0.82, -0.14, 1.9), true],
    [V(0.72, -0.12, -2.08), V(-0.72, -0.12, -2.08)], [V(0.5, -0.12, -2.08), V(0.5, 0.1, -1.98), true],
  ], [[A0, true], [A1, true], [B1, true], [B0, true], [R0, true], [F0, true], [F1, true]]);
  seat(P, 0.33, -0.04, -0.3);
  seat(P, -0.33, -0.04, -0.3);
  P.add('metal', new THREE.TorusGeometry(0.15, 0.022, 5, 12), { p: [0.33, 0.3, 0.52], r: [-0.9, 0, 0], tint: DK });
  // roof rocket pod
  P.add('metal', rbox(0.94, 0.05, 0.9, 0.02), { p: [0, 0.725, 0.0], tint: DK2 });
  info.muzzles.rocket = rocketTubes(P, [-0.315, -0.105, 0.105, 0.315], [0.84], -0.6, 0.76);
  for (const z of [-0.35, 0.42]) {
    P.add('metal', box(0.92, 0.03, 0.07), { p: [0, 0.945, z], tint: DK2 });
    P.add('metal', box(0.03, 0.2, 0.07), { p: [0.45, 0.84, z], tint: DK2, mirror: true });
  }
  // spare tire on the rear deck
  P.add('tire', wheelGeo('L'), { p: [0.05, 0.36, -1.66], r: [-0.55, 0, HP], keep: true });
  P.add('metal', rbox(0.5, 0.18, 0.12, 0.02), { p: [0.05, 0.2, -1.4], tint: DK });
  info.muzzles.mg = mg(P, -0.42, 0.21, 0.8);
  headlight(P, 0.48, 0.14, 2.02); headlight(P, -0.48, 0.14, 2.02);
  headlight(P, 0.42, 0.72, 0.44, 0.06); headlight(P, -0.42, 0.72, 0.44, 0.06);
  rectLight(P, 0.56, 0.02, -2.03, 0.12, 0.09, ATLAS.tail, -1); rectLight(P, -0.56, 0.02, -2.03, 0.12, 0.09, ATLAS.tail, -1);
  rectLight(P, 0.36, 0.02, -2.03, 0.08, 0.07, ATLAS.amber, -1); rectLight(P, -0.36, 0.02, -2.03, 0.08, 0.07, ATLAS.amber, -1);
  exhaust(P, info, -0.2, -0.26, -1.7, -2.14);
  exhaust(P, info, -0.06, -0.26, -1.7, -2.14);
}

function buildPickup(P, info) {
  chassis(P, 0.86);
  P.add('paint', rbox(1.46, 0.34, 4.0, 0.08), { p: [0, -0.17, 0] });
  P.add('paint', rbox(1.42, 0.22, 1.2, 0.07), { p: [0, 0.08, 1.38], r: [0.06, 0, 0] });
  P.add('accent', rbox(0.5, 0.08, 0.6, 0.03), { p: [0, 0.2, 1.3], r: [0.06, 0, 0] });
  P.add('paint', rbox(1.46, 0.32, 1.1, 0.06), { p: [0, 0.12, 0.3] });
  P.add('glass', rbox(1.34, 0.3, 0.9, 0.05), { p: [0, 0.4, 0.28] });
  for (const z of [0.71, 0.28, -0.15]) P.add('paint', box(0.07, 0.32, 0.07), { p: [0.665, 0.4, z], mirror: true });
  P.add('paint', box(1.34, 0.07, 0.07), { p: [0, 0.4, 0.735] });
  P.add('paint', rbox(1.42, 0.08, 1.0, 0.04), { p: [0, 0.58, 0.28] });
  P.add('paint', rbox(0.08, 0.32, 1.78, 0.03), { p: [0.69, 0.14, -1.1], mirror: true });
  P.add('paint', rbox(1.46, 0.32, 0.08, 0.03), { p: [0, 0.14, -1.97] });
  P.add('paint', rbox(1.3, 0.3, 0.06, 0.02), { p: [0, 0.14, -0.23] });
  P.add('metal', rbox(1.3, 0.04, 1.7, 0.01), { p: [0, 0.01, -1.1], tint: DK2 });
  for (let i = 0; i < 5; i++) P.add('metal', box(0.04, 0.02, 1.68), { p: [-0.5 + i * 0.25, 0.035, -1.1], tint: DK });
  fender(P, 'accent', WZ, { x: 0.9, y: 0.22, w: 0.44, len: 0.66, th: 0.08 });
  fender(P, 'accent', -WZ, { x: 0.9, y: 0.22, w: 0.44, len: 0.66, th: 0.08 });
  // welded ram / bull bar
  const ST = [0.85, 0.78, 0.72], RAM = [0.32, 0.28, 0.26];
  // heavy dark wedge plate, wider than the body: reads as a ram from the top-down camera
  P.add('metal', rbox(2.1, 0.08, 0.55, 0.02), { p: [0, 0.2, 2.3], r: [0.12, 0, 0], tint: RAM });
  P.add('metal', rbox(2.1, 0.46, 0.12, 0.03), { p: [0, -0.04, 2.52], r: [-0.25, 0, 0], tint: RAM });
  for (const x of [0.95, 0.35]) P.add('metal', rbox(0.08, 0.1, 0.6, 0.01), { p: [x, 0.25, 2.3], r: [0.12, 0, 0], tint: [0.7, 0.62, 0.55], mirror: true });
  P.add('metal', rbox(1.74, 0.09, 0.09, 0.02), { p: [0, -0.2, 2.1], tint: ST });
  P.add('metal', rbox(1.5, 0.09, 0.09, 0.02), { p: [0, 0.16, 2.05], tint: ST });
  for (const x of [0.74, 0.28]) P.add('metal', rbox(0.09, 0.44, 0.09, 0.02), { p: [x, -0.02, 2.08], tint: ST, mirror: true });
  P.add('metal', rbox(0.8, 0.36, 0.05, 0.015), { p: [0.37, -0.03, 2.16], r: [0, 0.25, 0], tint: [0.7, 0.62, 0.55], mirror: true });
  P.add('metal', cyl(0, 0.07, 0.24, 6), { p: [0, -0.03, 2.33], r: [HP, 0, 0], tint: ST });
  for (const x of [0.5, 0.18]) P.add('metal', cyl(0, 0.04, 0.12, 5), { p: [x, 0.16, 2.14], r: [HP, 0, 0], tint: ST, mirror: true });
  // MG turret in the bed
  P.add('metal', cyl(0.36, 0.38, 0.1, 14), { p: [0, 0.08, -1.0], tint: DK });
  P.add('metal', cyl(0.07, 0.09, 0.42, 8), { p: [0, 0.33, -1.0], tint: DK2 });
  P.add('metal', rbox(0.38, 0.12, 0.24, 0.03), { p: [0, 0.58, -0.98], tint: DK });
  P.add('metal', rbox(0.17, 0.18, 0.56, 0.03), { p: [0, 0.72, -0.95], tint: DK });
  P.add('metal', cyl(0.05, 0.05, 0.42, 8), { p: [0, 0.73, -0.47], r: [HP, 0, 0], tint: DK2 });
  P.add('metal', cyl(0.03, 0.03, 0.95, 6), { p: [0, 0.73, -0.2], r: [HP, 0, 0], tint: DK });
  P.add('metal', cyl(0.045, 0.045, 0.1, 6), { p: [0, 0.73, 0.28], r: [HP, 0, 0], tint: DK });
  info.muzzles.mg = V(0, 0.73, 0.34);
  P.add('accent', rbox(0.7, 0.34, 0.04, 0.015), { p: [0, 0.74, -0.62], r: [-0.22, 0, 0] });
  P.add('accent', rbox(0.24, 0.3, 0.04, 0.015), { p: [0.44, 0.72, -0.7], r: [-0.22, 0.55, 0], mirror: true });
  P.add('accent', rbox(0.18, 0.14, 0.26, 0.02), { p: [0.2, 0.6, -1.08] });
  // bed gear: drums + jerrycans
  for (const [x, z] of [[-0.42, -1.68], [0.02, -1.74]]) {
    P.add('lights', cyl(0.16, 0.16, 0.38, 10), { p: [x, 0.21, z], cell: ATLAS.yellow });
    P.add('metal', cyl(0.165, 0.165, 0.03, 10), { p: [x, 0.3, z], tint: DK });
  }
  P.add('accent', rbox(0.12, 0.3, 0.22, 0.02), { p: [0.5, 0.18, -1.72] });
  P.add('accent', rbox(0.12, 0.3, 0.22, 0.02), { p: [0.5, 0.18, -1.46] });
  // roof: rockets + lamps
  info.muzzles.rocket = rocketTubes(P, [-0.3, -0.48], [0.71], -0.1, 0.74, 0.085);
  P.add('metal', rbox(0.42, 0.06, 0.6, 0.02), { p: [-0.39, 0.64, 0.35], tint: DK2 });
  P.add('metal', box(0.5, 0.05, 0.06), { p: [0.3, 0.66, 0.72], tint: DK });
  headlight(P, 0.18, 0.72, 0.74, 0.065); headlight(P, 0.42, 0.72, 0.74, 0.065);
  rectLight(P, 0.52, 0.08, 2.0, 0.24, 0.1, ATLAS.head); rectLight(P, -0.52, 0.08, 2.0, 0.24, 0.1, ATLAS.head);
  rectLight(P, 0.62, 0.16, -2.02, 0.12, 0.14, ATLAS.tail, -1); rectLight(P, -0.62, 0.16, -2.02, 0.12, 0.14, ATLAS.tail, -1);
  P.add('metal', rbox(1.52, 0.12, 0.12, 0.03), { p: [0, -0.22, -2.06], tint: DK2 });
  exhaust(P, info, -0.42, -0.3, -1.8, -2.16);
  exhaust(P, info, -0.56, -0.3, -1.8, -2.16);
}

function buildArmored(P, info) {
  chassis(P, 0.86);
  P.add('paint', rbox(1.46, 0.38, 3.9, 0.06), { p: [0, -0.16, -0.02] });
  const side = frame([0.66, 0.24, -0.25], [0, 0, 0.28]);
  P.add('paint', rbox(0.07, 0.5, 2.7, 0.025), { m: side, mirror: true });
  P.add('glass', rbox(0.02, 0.06, 0.9, 0.01), { m: side, p: [0.04, 0.12, 0.55], mirror: true });
  for (let i = 0; i <= 10; i++) for (const y of [-0.21, 0.21]) P.add('metal', sph(0.022), { m: side, p: [0.04, y, -1.25 + i * 0.25], tint: DK2, mirror: true });
  P.add('paint', rbox(1.06, 0.07, 2.5, 0.03), { p: [0, 0.5, -0.3] });
  P.add('paint', rbox(1.3, 0.5, 0.07, 0.025), { p: [0, 0.24, -1.6], r: [-0.2, 0, 0] });
  const glacis = frame([0, 0.35, 1.3], [0.405, 0, 0]);
  P.add('paint', rbox(1.36, 0.07, 0.78, 0.03), { m: glacis });
  P.add('glass', rbox(0.9, 0.02, 0.09, 0.01), { m: glacis, p: [0, 0.04, -0.22] });
  for (let i = 0; i <= 6; i++) P.add('metal', sph(0.022), { m: glacis, p: [-0.6 + i * 0.2, 0.04, 0.32], tint: DK2 });
  P.add('paint', rbox(1.44, 0.22, 0.6, 0.05), { p: [0, 0.05, 1.72] });
  // plough
  P.add('accent', rbox(1.6, 0.36, 0.07, 0.02), { p: [0, -0.12, 2.1], r: [-0.35, 0, 0] });
  for (let i = 0; i < 5; i++) P.add('metal', box(0.06, 0.34, 0.03), { p: [-0.6 + i * 0.3, -0.11, 2.14], r: [-0.35, 0, 0], tint: DK2 });
  // armour over wheels
  fender(P, 'paint', WZ, { w: 0.48, len: 0.7, y: 0.22, th: 0.08 });
  fender(P, 'paint', -WZ, { w: 0.48, len: 0.7, y: 0.22, th: 0.08 });
  P.add('accent', rbox(0.06, 0.3, 1.0, 0.02), { p: [1.15, 0.05, -WZ], mirror: true });
  for (let i = 0; i < 4; i++) P.add('metal', sph(0.022), { p: [1.185, 0.13, -WZ - 0.36 + i * 0.24], tint: DK2, mirror: true });
  // roof: rocket box + MG cupola + hatch
  P.add('accent', rbox(0.52, 0.34, 0.74, 0.03), { p: [0.26, 0.72, -0.38] });
  for (const dx of [-0.12, 0.12]) for (const dy of [-0.08, 0.08]) {
    P.add('metal', cyl(0.07, 0.07, 0.02, 8), { p: [0.26 + dx, 0.72 + dy, -0.005], r: [HP, 0, 0], tint: BORE });
  }
  info.muzzles.rocket = V(0.26, 0.72, 0.02);
  P.add('metal', cyl(0.25, 0.27, 0.08, 12), { p: [-0.28, 0.57, 0.3], tint: DK });
  P.add('paint', rbox(0.4, 0.2, 0.04, 0.015), { p: [-0.28, 0.72, 0.56], r: [-0.25, 0, 0] });
  info.muzzles.mg = mg(P, -0.28, 0.6, 0.3, 0.55, 0.12);
  P.add('metal', cyl(0.2, 0.2, 0.04, 12), { p: [0.26, 0.55, 0.42], tint: DK2 });
  // rear spare + jerrycans
  P.add('tire', wheelGeo('L'), { p: [0, 0.3, -1.98], r: [0, HP, 0], keep: true });
  P.add('lights', rbox(0.12, 0.3, 0.22, 0.02), { p: [0.56, 0.25, -1.86], cell: ATLAS.blue });
  // lights
  headlight(P, 0.52, 0.08, 2.03); headlight(P, -0.52, 0.08, 2.03);
  for (const x of [0.52, -0.52]) for (const dy of [-0.05, 0, 0.05]) P.add('metal', box(0.22, 0.012, 0.012), { p: [x, 0.08 + dy, 2.09], tint: DK });
  rectLight(P, 0.62, 0.15, -1.99, 0.12, 0.1, ATLAS.tail, -1); rectLight(P, -0.62, 0.15, -1.99, 0.12, 0.1, ATLAS.tail, -1);
  exhaust(P, info, -0.5, -0.24, -1.8, -2.12);
  exhaust(P, info, -0.36, -0.24, -1.8, -2.12);
}

function buildRacer(P, info) {
  chassis(P, 0.8);
  P.add('paint', rbox(1.26, 0.26, 3.5, 0.08), { p: [0, -0.26, -0.1] });
  const nose = frame([0, -0.2, 1.62], [0.12, 0, 0]);
  P.add('paint', rbox(0.95, 0.2, 1.0, 0.08), { m: nose });
  P.add('paint', rbox(0.34, 0.24, 1.7, 0.08), { p: [0.6, -0.15, -0.25], mirror: true });
  P.add('paint', rbox(0.16, 0.14, 1.1, 0.05), { p: [0.42, -0.04, 0.2], mirror: true });
  const cowl = frame([0, -0.03, 0.85], [0.2, 0, 0]);
  P.add('paint', rbox(0.9, 0.18, 0.36, 0.06), { m: cowl });
  const head = frame([0, 0.0, -0.45]);
  P.add('paint', rbox(0.84, 0.22, 0.4, 0.08), { m: head });
  const deck = frame([0, -0.06, -1.25]);
  P.add('paint', rbox(0.96, 0.24, 1.1, 0.08), { m: deck });
  P.add('accent', rbox(0.36, 0.16, 0.5, 0.04), { p: [0, 0.12, -0.82] });
  // black racing stripes
  for (const x of [0.17, -0.17]) {
    P.add('accent', box(0.22, 0.012, 0.98), { m: nose, p: [x, 0.101, 0] });
    P.add('accent', box(0.22, 0.012, 0.34), { m: cowl, p: [x, 0.091, 0] });
    P.add('accent', box(0.22, 0.012, 0.38), { m: head, p: [x, 0.111, 0] });
    P.add('accent', box(0.22, 0.012, 1.06), { m: deck, p: [x, 0.121, 0] });
  }
  P.add('accent', box(0.14, 0.012, 1.6), { p: [0.6, -0.025, -0.25], mirror: true });
  // cockpit
  seat(P, 0, -0.16, 0.0);
  P.add('lights', new THREE.SphereGeometry(0.13, 10, 8), { p: [0, 0.2, -0.05], cell: ATLAS.white });
  P.add('glass', box(0.22, 0.06, 0.02), { p: [0, 0.2, 0.07] });
  P.add('glass', rbox(0.8, 0.2, 0.03, 0.01), { p: [0, 0.12, 0.98], r: [-0.6, 0, 0] });
  P.add('metal', new THREE.TorusGeometry(0.12, 0.02, 5, 12), { p: [0, 0.1, 0.5], r: [-0.9, 0, 0], tint: DK });
  cageAll(P, [
    [V(0.34, -0.02, -0.32), V(0.3, 0.42, -0.38), true], [V(0.3, 0.42, -0.38), V(-0.3, 0.42, -0.38)],
    [V(0.3, 0.42, -0.38), V(0.3, 0.06, -1.0), true],
  ], [[V(0.3, 0.42, -0.38), true]], 0.035);
  // rear wing
  P.add('accent', rbox(1.85, 0.05, 0.42, 0.02), { p: [0, 0.56, -1.82], r: [0.1, 0, 0] });
  P.add('accent', rbox(0.04, 0.3, 0.52, 0.015), { p: [0.93, 0.5, -1.82], mirror: true });
  P.add('metal', rbox(0.05, 0.44, 0.12, 0.015), { p: [0.32, 0.3, -1.78], tint: DK, mirror: true });
  // light cycle fenders
  fender(P, 'paint', WZ, { y: 0.16, w: 0.4, len: 0.5, slope: 0.3, th: 0.05 });
  fender(P, 'paint', -WZ, { y: 0.16, w: 0.4, len: 0.5, slope: 0.3, th: 0.05 });
  // weapons: nose MG, side rockets, nitro bottles
  info.muzzles.mg = mg(P, 0, -0.08, 1.3, 0.5, 0.1);
  info.muzzles.rocket = rocketTubes(P, [0.53, 0.68], [0.04], -0.4, 0.42, 0.07);
  P.add('metal', box(0.34, 0.03, 0.06), { p: [0.6, 0.115, 0.0], tint: DK2 });
  for (const x of [-0.53, -0.67]) P.add('lights', cyl(0.06, 0.06, 0.6, 10), { p: [x, 0.03, -0.25], r: [HP, 0, 0], cell: ATLAS.blue });
  rectLight(P, 0.3, -0.12, 2.1, 0.14, 0.06, ATLAS.head); rectLight(P, -0.3, -0.12, 2.1, 0.14, 0.06, ATLAS.head);
  rectLight(P, 0.42, -0.08, -1.86, 0.14, 0.06, ATLAS.tail, -1); rectLight(P, -0.42, -0.08, -1.86, 0.14, 0.06, ATLAS.tail, -1);
  P.add('metal', rbox(1.2, 0.1, 0.14, 0.03), { p: [0, -0.3, -1.88], tint: DK2 });
  exhaust(P, info, 0.12, -0.04, -1.7, -2.06, 0.05);
  exhaust(P, info, -0.12, -0.04, -1.7, -2.06, 0.05);
}

const BUILDERS = { buggy: buildBuggy, pickup: buildPickup, armored: buildArmored, racer: buildRacer };
const kindCache = {};
function kindGeo(kind) {
  if (kindCache[kind]) return kindCache[kind];
  const b = BUILDERS[kind];
  if (!b) throw new Error(`CarModel: unknown kind "${kind}"`);
  const P = new Parts();
  const info = { muzzles: {}, exhausts: [] };
  b(P, info);
  return (kindCache[kind] = { groups: P.build(), ...info });
}

// ---------------------------------------------------------------- materials
const FRAG_DECL = /* glsl */`
uniform float uChar;
uniform float uDamage;
uniform float uDust;
varying vec3 vCarPos;
float cH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cN(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cH(i), cH(i + vec3(1, 0, 0)), f.x), mix(cH(i + vec3(0, 1, 0)), cH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(cH(i + vec3(0, 0, 1)), cH(i + vec3(1, 0, 1)), f.x), mix(cH(i + vec3(0, 1, 1)), cH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
const FRAG_COLOR = /* glsl */`
float cg = cN(vCarPos * 2.7) * 0.6 + cN(vCarPos * 8.3 + 5.1) * 0.4;
float dustK = uDust * (1.0 - smoothstep(-0.62, -0.02, vCarPos.y)) * (0.45 + 0.55 * cg);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.22, 0.11), clamp(dustK, 0.0, 0.8));
if (uDamage > 0.0) {
  diffuseColor.rgb *= 1.0 - 0.35 * uDamage;
  float sc = smoothstep(1.02 - 0.75 * uDamage, 1.16 - 0.75 * uDamage, cg + 0.12 * cN(vCarPos * 23.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.027), sc * 0.92);
}
if (uChar > 0.0) {
  vec3 cc = mix(vec3(0.022, 0.02, 0.019), vec3(0.11, 0.1, 0.095), cg);
  cc = mix(cc, vec3(0.16, 0.065, 0.03), smoothstep(0.62, 0.8, cN(vCarPos * 4.3 + 9.7)) * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, cc, uChar);
}
`;
const FRAG_ROUGH = /* glsl */`
roughnessFactor = mix(roughnessFactor, 0.97, uChar);
metalnessFactor = mix(metalnessFactor, 0.05, uChar);
`;
const FRAG_EMIT = /* glsl */`
if (uChar > 0.0) {
  float em = smoothstep(0.78, 0.92, cN(vCarPos * 10.0 + 3.3)) * smoothstep(0.45, 0.7, cN(vCarPos * 1.9 + 1.7));
  totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(1.0, 0.3, 0.05) * em * 1.6, uChar);
}
`;
function patchShader(sh, u, dust) {
  sh.uniforms.uChar = u.uChar;
  sh.uniforms.uDamage = u.uDamage;
  sh.uniforms.uDust = { value: dust };
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vCarPos;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarPos = transformed;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\n' + FRAG_DECL)
    .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_COLOR)
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + FRAG_ROUGH)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAG_EMIT);
}
function carMat(params, u, dust, ghost) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...params });
  if (ghost) { m.transparent = true; m.opacity = 0.5; }
  m.onBeforeCompile = (sh) => patchShader(sh, u, dust);
  m.customProgramCacheKey = () => 'carMat1';
  return m;
}
function materialSet(color, accent, u, ghost = false) {
  return {
    paint: carMat({ map: paintTexture(color, 1, 512), roughness: 0.72, metalness: 0.15 }, u, 1, ghost),
    accent: carMat({ map: paintTexture(accent, 8, 256), roughness: 0.75, metalness: 0.15 }, u, 1, ghost),
    metal: carMat({ map: metalTexture(), roughness: 0.75, metalness: 0.2 }, u, 0.8, ghost),
    glass: carMat({ map: glassTexture(), roughness: 0.22, metalness: 0.2 }, u, 0.5, ghost),
    lights: carMat({ map: atlasTexture(), emissiveMap: atlasEmissiveTexture(), emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.45, metalness: 0 }, u, 0.3, ghost),
    tire: carMat({ map: tireTexture(), roughness: 0.92, metalness: 0.05 }, u, 0, ghost),
  };
}

// ---------------------------------------------------------------- public API
/**
 * @param {'buggy'|'pickup'|'armored'|'racer'} kind
 * @param {{ color: string, accent: string }} colors
 */
export function createCarModel(kind, { color, accent } = {}) {
  const geo = kindGeo(kind);
  color = color || '#3fa59a';
  accent = accent || '#2a2420';
  const u = { uChar: { value: 0 }, uDamage: { value: 0 } };
  const mats = materialSet(color, accent, u, false);
  const gmats = materialSet(color, accent, u, true);
  const root = new THREE.Group();
  root.name = `car-${kind}`;
  const entries = [];
  const addMesh = (parent, g, key) => {
    const mesh = new THREE.Mesh(g, mats[key]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    entries.push({ mesh, key });
    return mesh;
  };
  for (const [key, g] of Object.entries(geo.groups)) addMesh(root, g, key);
  const wheels = WHEEL_POS.map(([x, y, z], i) => {
    const pivot = new THREE.Object3D();
    pivot.name = ['FL', 'FR', 'RL', 'RR'][i];
    pivot.position.set(x, y, z);
    root.add(pivot);
    const spin = addMesh(pivot, wheelGeo(x > 0 ? 'L' : 'R'), 'tire');
    return { pivot, spin };
  });
  const point = (v, name, yaw = 0) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.copy(v);
    o.rotation.y = yaw;
    root.add(o);
    return o;
  };
  const muzzles = { mg: point(geo.muzzles.mg, 'muzzle-mg'), rocket: point(geo.muzzles.rocket, 'muzzle-rocket') };
  // exhaust local +Z points out of the pipe (car -Z)
  const exhausts = geo.exhausts.map((v, i) => point(v, `exhaust${i}`, PI));
  let ghosted = false;
  return {
    root, wheels, muzzles, exhausts,
    setCharred(on) { u.uChar.value = on ? 1 : 0; },
    setDamage(t) { u.uDamage.value = Math.min(1, Math.max(0, t || 0)); },
    setGhost(alpha) {
      const g = alpha < 0.999;
      if (g !== ghosted) {
        ghosted = g;
        for (const e of entries) e.mesh.material = g ? gmats[e.key] : mats[e.key];
      }
      if (g) for (const m of Object.values(gmats)) m.opacity = Math.max(0, alpha);
    },
    dispose() {
      root.removeFromParent();
      for (const m of [...Object.values(mats), ...Object.values(gmats)]) m.dispose();
      // geometries and textures are shared caches (per kind / per colour) and stay alive
    },
  };
}

// ---------------------------------------------------------------- debris
const burntCache = new Map();
function burntMaterials(color, accent) {
  const key = `${color}|${accent}`;
  if (!burntCache.has(key)) {
    const u = { uChar: { value: 0.82 }, uDamage: { value: 1 } };
    burntCache.set(key, materialSet(color, accent, u, false));
  }
  return burntCache.get(key);
}
const debrisCache = {};
function debrisDefs(kind) {
  if (debrisCache[kind]) return debrisCache[kind];
  const defs = [];
  const make = (fn) => { const P = new Parts(); fn(P); defs.push(P.build()); };
  make((P) => P.add('tire', wheelGeo('L'), { keep: true }));
  make((P) => { // door / side panel
    if (kind === 'armored') {
      P.add('paint', rbox(0.07, 0.5, 1.4, 0.025));
      for (let i = 0; i <= 5; i++) for (const y of [-0.21, 0.21]) P.add('metal', sph(0.022), { p: [0.04, y, -0.6 + i * 0.24], tint: DK2 });
    } else if (kind === 'racer') {
      P.add('paint', rbox(0.34, 0.24, 1.4, 0.08));
      P.add('accent', box(0.05, 0.012, 1.3), { p: [0, 0.125, 0] });
    } else {
      P.add('paint', rbox(0.09, kind === 'pickup' ? 0.34 : 0.3, 1.1, 0.04));
      P.tube(V(0.07, 0.1, 0.55), V(0.07, 0.1, -0.55), 0.035);
    }
  });
  make((P) => { // hood
    if (kind === 'racer') P.add('paint', rbox(0.95, 0.2, 1.0, 0.08));
    else if (kind === 'armored') P.add('paint', rbox(1.36, 0.07, 0.78, 0.03));
    else P.add('paint', rbox(kind === 'pickup' ? 1.42 : 1.28, kind === 'pickup' ? 0.2 : 0.16, 1.1, 0.07));
    if (kind !== 'armored') P.add('accent', rbox(0.46, 0.07, 0.6, 0.03), { p: [0, 0.1, 0] });
  });
  make((P) => { // bent roll-cage bar
    const a = V(-0.6, -0.3, 0), b = V(-0.55, 0.3, 0.05), c = V(0.55, 0.3, -0.05), d = V(0.62, -0.25, 0.1);
    P.tube(a, b); P.tube(b, c); P.tube(c, d); P.joint(b, 0.05); P.joint(c, 0.05);
  });
  make((P) => { // rocket pod / turret
    if (kind === 'pickup') {
      P.add('metal', cyl(0.07, 0.09, 0.3, 8), { p: [0, -0.1, 0], tint: DK2 });
      P.add('metal', rbox(0.17, 0.18, 0.56, 0.03), { p: [0, 0.1, 0], tint: DK });
      P.add('metal', cyl(0.03, 0.03, 0.8, 6), { p: [0, 0.11, 0.65], r: [HP, 0, 0], tint: DK });
      P.add('accent', rbox(0.7, 0.34, 0.04, 0.015), { p: [0, 0.12, 0.33], r: [-0.22, 0, 0] });
    } else if (kind === 'armored') {
      P.add('accent', rbox(0.52, 0.34, 0.74, 0.03));
      for (const dx of [-0.12, 0.12]) for (const dy of [-0.08, 0.08]) P.add('metal', cyl(0.07, 0.07, 0.02, 8), { p: [dx, dy, 0.375], r: [HP, 0, 0], tint: BORE });
    } else if (kind === 'racer') {
      rocketTubes(P, [-0.075, 0.075], [0], -0.41, 0.41, 0.07);
      P.add('metal', box(0.34, 0.03, 0.06), { p: [0, 0.075, 0], tint: DK2 });
    } else {
      P.add('metal', rbox(0.94, 0.05, 0.9, 0.02), { p: [0, -0.12, 0], tint: DK2 });
      rocketTubes(P, [-0.315, -0.105, 0.105, 0.315], [0], -0.68, 0.68);
    }
  });
  make((P) => { // bumper
    if (kind === 'pickup') {
      P.add('metal', rbox(1.74, 0.09, 0.09, 0.02), { p: [0, -0.18, 0], tint: [0.85, 0.78, 0.72] });
      P.add('metal', rbox(1.5, 0.09, 0.09, 0.02), { p: [0, 0.18, -0.05], tint: [0.85, 0.78, 0.72] });
      for (const x of [0.74, 0.28]) P.add('metal', rbox(0.09, 0.44, 0.09, 0.02), { p: [x, 0, -0.02], mirror: true });
      P.add('metal', cyl(0, 0.07, 0.24, 6), { p: [0, 0, 0.14], r: [HP, 0, 0] });
    } else if (kind === 'armored') {
      P.add('accent', rbox(1.6, 0.36, 0.07, 0.02));
    } else {
      P.tube(V(-0.72, 0, 0), V(0.72, 0, 0), 0.04);
      P.tube(V(0.72, 0, 0), V(0.8, 0.04, -0.2), 0.04);
      P.tube(V(-0.72, 0, 0), V(-0.8, 0.04, -0.2), 0.04);
      P.tube(V(0.45, 0, 0), V(0.45, 0.22, -0.08), 0.04, { mirror: true });
    }
  });
  // centre each part on its own origin
  for (const groups of defs) {
    const bb = new THREE.Box3();
    for (const g of Object.values(groups)) bb.union(g.boundingBox);
    const c = bb.getCenter(new THREE.Vector3());
    for (const g of Object.values(groups)) { g.translate(-c.x, -c.y, -c.z); g.computeBoundingBox(); g.computeBoundingSphere(); }
    groups.__half = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  }
  return (debrisCache[kind] = defs);
}

/**
 * Loose burnt parts for a destroyed car: wheel, side panel, hood, cage bar, rocket pod/turret, bumper.
 * @returns {Array<{ mesh: THREE.Mesh|THREE.Group, halfExtents: THREE.Vector3 }>}
 */
export function createDebrisParts(kind, { color, accent } = {}) {
  if (!BUILDERS[kind]) throw new Error(`CarModel: unknown kind "${kind}"`);
  const mats = burntMaterials(color || '#3fa59a', accent || '#2a2420');
  return debrisDefs(kind).map((groups) => {
    const meshes = Object.entries(groups).filter(([k]) => k !== '__half').map(([k, g]) => {
      const m = new THREE.Mesh(g, mats[k]);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    });
    let mesh = meshes[0];
    if (meshes.length > 1) { mesh = new THREE.Group(); mesh.add(...meshes); }
    mesh.name = 'car-debris';
    return { mesh, halfExtents: groups.__half.clone() };
  });
}
