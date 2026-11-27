// Industrial props: truss bridge, factory hall, refinery pieces (SPEC.md §2.3, §6.2, §7, §16).
// Conventions: metres, y up, ground y = 0. Every builder returns geometry in LOCAL space; the game positions it.
// Static parts are merged per material (one draw call per material per structure), castShadow/receiveShadow on.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../gfx/canvasTex.js';
import * as TX from './industrialTextures.js';

const TAU = Math.PI * 2;
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

// ---------------------------------------------------------------- materials
const std = (o) => new THREE.MeshStandardMaterial(o);
const paint = (hex, rough = 0.8) => ({ tile: 3, make: () => std({ map: TX.paintTexture(hex), roughness: rough, metalness: 0.18 }) });
const MAT_DEFS = {
  rust: { tile: 2.5, make: () => std({ map: TX.rustTexture(), roughness: 0.86, metalness: 0.2 }) },
  steel: { tile: 2, make: () => std({ map: TX.steelTexture('#3a302b'), roughness: 0.74, metalness: 0.3 }) },
  black: { tile: 2, make: () => std({ map: TX.steelTexture('#27211e'), roughness: 0.7, metalness: 0.3 }) },
  concrete: { tile: 4, make: () => std({ map: TX.concreteTexture(), roughness: 0.95, metalness: 0 }) },
  floor: { tile: 8, make: () => std({ map: TX.oilyFloorTexture(), roughness: 0.9, metalness: 0 }) },
  hazard: { tile: 1.2, make: () => std({ map: TX.hazardTexture(), roughness: 0.78, metalness: 0.1 }) },
  corrug: { tile: 2.4, make: () => std({ map: TX.corrugatedTexture(), normalMap: TX.corrugatedNormal(9), roughness: 0.84, metalness: 0.25 }) },
  corrugB: { tile: 2.4, make: () => std({ map: TX.corrugatedTexture('#6d7470'), normalMap: TX.corrugatedNormal(9), roughness: 0.82, metalness: 0.25 }) },
  yellow: paint('#c39a34', 0.75),
  red: paint('#9a3426'),
  green: paint('#5c6a55'),
  grey: paint('#8d867b', 0.7),
  cream: paint('#cdbfa3'),
  blue: paint('#3e5c70'),
  wood: { tile: 1.5, make: () => std({ map: TX.woodTexture(), roughness: 0.92, metalness: 0 }) },
  glass: { tile: 1, make: () => std({ color: '#1c1e1d', roughness: 0.28, metalness: 0.55 }) },
  cable: { tile: 1, make: () => std({ color: '#1a1614', roughness: 0.6, metalness: 0.4 }) },
  soot: { tile: 1, make: () => std({ color: '#1e1a17', roughness: 0.95, metalness: 0.1 }) },
  ceramic: { tile: 1, make: () => std({ color: '#7b4b33', roughness: 0.35, metalness: 0 }) },
  lamp: { tile: 1, make: () => std({ color: '#fff1d6', emissive: '#ffb45e', emissiveIntensity: 6, roughness: 0.4 }) },
  redLamp: { tile: 1, make: () => std({ color: '#ff5040', emissive: '#ff2a1a', emissiveIntensity: 5 }) },
  glowTip: { tile: 1, make: () => std({ color: '#ffb070', emissive: '#ff7a20', emissiveIntensity: 4 }) },
  tankShell1: { tile: 1, make: () => std({ map: TX.tankShellTexture('Р-1'), roughness: 0.82, metalness: 0.15 }) },
  tankShell2: { tile: 1, make: () => std({ map: TX.tankShellTexture('Р-2'), roughness: 0.82, metalness: 0.15 }) },
  tankShell3: { tile: 1, make: () => std({ map: TX.tankShellTexture('Р-3'), roughness: 0.82, metalness: 0.15 }) },
  sphereShell: { tile: 1, make: () => std({ map: TX.sphereShellTexture(), roughness: 0.75, metalness: 0.15 }) },
  flareBands: { tile: 1, make: () => std({ map: TX.flareBandsTexture(), roughness: 0.8, metalness: 0.15 }) },
  brick: { tile: 1, make: () => std({ map: TX.brickTexture(), roughness: 0.93, metalness: 0 }) },
};
const MATS = new Map();
function mat(key) {
  if (!MATS.has(key)) MATS.set(key, MAT_DEFS[key].make());
  return MATS.get(key);
}
function containerMatKey(color) {
  const key = 'container' + color;
  if (!MAT_DEFS[key]) {
    MAT_DEFS[key] = {
      tile: [2.44, 2.59],
      make: () => std({ map: TX.containerTexture(color), normalMap: TX.corrugatedNormal(9), roughness: 0.8, metalness: 0.2 }),
    };
  }
  return key;
}

// ---------------------------------------------------------------- geometry kit
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const v3 = (a) => (a.isVector3 ? a.clone() : new THREE.Vector3(a[0], a[1], a[2]));

function mtx(x, y, z, rx = 0, ry = 0, rz = 0, s = 1) {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(s, s, s));
}

/** Box-projected UVs (structure-local space) so procedural textures keep a constant world scale. */
function boxUV(g, tu, tv) {
  const pos = g.attributes.position, nor = g.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let u, v;
    if (ax >= ay && ax >= az) { u = z; v = y; } else if (ay >= az) { u = z; v = x; } else { u = x; v = y; }
    uv[i * 2] = u / tu; uv[i * 2 + 1] = v / tv;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Collects geometries per material key, merges them into one mesh per material on build(). */
class Kit {
  constructor() { this.buckets = new Map(); }

  /** uv: undefined = box projection with the material tile, number|[tu,tv] = custom tile, 'keep' = native UVs. */
  add(key, g, m = null, uv) {
    if (m) g.applyMatrix4(m);
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (uv !== 'keep') {
      const t = uv ?? MAT_DEFS[key].tile;
      const tu = Array.isArray(t) ? t[0] : t, tv = Array.isArray(t) ? t[1] : t;
      boxUV(g, tu, tv);
    }
    if (!this.buckets.has(key)) this.buckets.set(key, []);
    this.buckets.get(key).push(g);
    return this;
  }
  box(key, sx, sy, sz, x, y, z, ry = 0, rx = 0, rz = 0, uv) {
    return this.add(key, new THREE.BoxGeometry(sx, sy, sz), mtx(x, y, z, rx, ry, rz), uv);
  }
  /** Box member from a to b; `w` measured along `side` (projected), `h` along the remaining axis. */
  beam(key, a, b, w, h, side = X_AXIS, uv) {
    const A = v3(a), B = v3(b);
    const dir = B.clone().sub(A);
    const len = dir.length();
    if (len < 1e-4) return this;
    dir.divideScalar(len);
    let xa = side.clone().addScaledVector(dir, -side.dot(dir));
    if (xa.lengthSq() < 1e-6) xa = (Math.abs(dir.y) < 0.9 ? Y_AXIS : X_AXIS).clone().addScaledVector(dir, -(Math.abs(dir.y) < 0.9 ? dir.y : dir.x));
    xa.normalize();
    const ya = new THREE.Vector3().crossVectors(dir, xa);
    const m = new THREE.Matrix4().makeBasis(xa, ya, dir).setPosition(A.add(B).multiplyScalar(0.5));
    return this.add(key, new THREE.BoxGeometry(w, h, len), m, uv);
  }
  /** Round rod (cylinder) from a to b. */
  rod(key, a, b, r, seg = 6, uv) {
    const A = v3(a), B = v3(b);
    const dir = B.clone().sub(A);
    const len = dir.length();
    if (len < 1e-4) return this;
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.divideScalar(len));
    const m = new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    return this.add(key, new THREE.CylinderGeometry(r, r, len, seg), m, uv);
  }
  /** Vertical cylinder centred at (x,y,z). */
  cyl(key, rTop, rBot, h, x, y, z, seg = 16, open = false, uv) {
    return this.add(key, new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open), mtx(x, y, z), uv);
  }
  build(group = new THREE.Group()) {
    for (const [key, list] of this.buckets) {
      const nonIndexed = list.some((g) => !g.index);
      const arr = nonIndexed ? list.map((g) => (g.index ? g.toNonIndexed() : g)) : list;
      const merged = mergeGeometries(arr, false);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(merged, mat(key));
      mesh.name = key;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

// ---------------------------------------------------------------- shared helpers
/** Solid ring (platform) via lathe; angles in "x = r cos φ, z = r sin φ" convention. */
function annulus(rIn, rOut, t, phi0 = 0, arc = TAU, seg = 32) {
  const pts = [new THREE.Vector2(rIn, 0), new THREE.Vector2(rOut, 0), new THREE.Vector2(rOut, t), new THREE.Vector2(rIn, t), new THREE.Vector2(rIn, 0)];
  // Lathe sweeps phi from +Z towards +X: x = r sin(phi), z = r cos(phi) -> phi = PI/2 - φ.
  return new THREE.LatheGeometry(pts, seg, Math.PI / 2 - phi0 - arc, arc);
}
/** Ring rail (torus arc) at height y, radius r, from φ0 over `arc`. */
function ringRail(k, key, r, y, tube, phi0 = 0, arc = TAU) {
  k.add(key, new THREE.TorusGeometry(r, tube, 4, Math.max(8, Math.round(arc * r * 2)), arc), mtx(0, y, 0, Math.PI / 2, -phi0));
}
/** Railing (posts + top/mid rails) around an arc. */
function arcRailing(k, key, r, y, phi0 = 0, arc = TAU, h = 1.05) {
  const n = Math.max(3, Math.round((arc * r) / 1.4));
  const closed = arc >= TAU - 1e-3;
  for (let i = 0; i < (closed ? n : n + 1); i++) {
    const a = phi0 + (arc * i) / n;
    k.box(key, 0.05, h, 0.05, Math.cos(a) * r, y + h / 2, Math.sin(a) * r);
  }
  ringRail(k, key, r, y + h, 0.03, phi0, arc);
  ringRail(k, key, r, y + h * 0.5, 0.02, phi0, arc);
}
/** Straight caged ladder from (x,z) between y0..y1, `out` = unit outward direction in XZ. */
function ladder(k, x, z, y0, y1, out, cage = true) {
  const t = new THREE.Vector3(-out.z, 0, out.x);
  for (const s of [-0.24, 0.24]) {
    k.box('steel', 0.05, y1 - y0, 0.05, x + t.x * s, (y0 + y1) / 2, z + t.z * s);
  }
  for (let y = y0 + 0.3; y < y1; y += 0.32) {
    k.rod('steel', [x - t.x * 0.24, y, z - t.z * 0.24], [x + t.x * 0.24, y, z + t.z * 0.24], 0.018, 4);
  }
  if (!cage) return;
  const ry = -Math.atan2(out.z, out.x);
  for (let y = y0 + 2.4; y < y1; y += 1.1) {
    k.add('steel', new THREE.TorusGeometry(0.36, 0.022, 3, 8, Math.PI), mtx(x + out.x * 0.05, y, z + out.z * 0.05, Math.PI / 2, ry - Math.PI / 2));
  }
  for (const s of [-1, 0, 1]) {
    const px = x + out.x * (0.05 + (s === 0 ? 0.36 : 0)) + t.x * s * 0.36 * (s === 0 ? 0 : 1);
    const pz = z + out.z * (0.05 + (s === 0 ? 0.36 : 0)) + t.z * s * 0.36 * (s === 0 ? 0 : 1);
    if (y1 - y0 > 2.6) k.box('steel', 0.04, y1 - y0 - 2.4, 0.04, px, (y0 + 2.4 + y1) / 2, pz);
  }
}
/** Pipe tube through 3D points with rounded corners (quadratic bends). Returns { geom, path }. */
function pipeGeometry(pts, r, bend = 0.8, radial = 8) {
  const P = pts.map(v3);
  const path = new THREE.CurvePath();
  let cur = P[0].clone();
  for (let i = 1; i < P.length; i++) {
    const p = P[i];
    if (i < P.length - 1) {
      const d1 = p.clone().sub(P[i - 1]); const l1 = d1.length(); d1.divideScalar(l1);
      const d2 = P[i + 1].clone().sub(p); const l2 = d2.length(); d2.divideScalar(l2);
      const b = Array.isArray(bend) ? bend[i] : bend;
      const t = Math.min(b, l1 * 0.45, l2 * 0.45);
      const s = p.clone().addScaledVector(d1, -t), e = p.clone().addScaledVector(d2, t);
      if (s.distanceTo(cur) > 1e-4) path.add(new THREE.LineCurve3(cur, s));
      path.add(new THREE.QuadraticBezierCurve3(s, p.clone(), e));
      cur = e;
    } else {
      path.add(new THREE.LineCurve3(cur, p.clone()));
    }
  }
  const len = path.getLength();
  return { geom: new THREE.TubeGeometry(path, Math.max(4, Math.ceil(len / 0.4)), r, radial, false), path, len };
}
function addPipe(k, key, pts, r, bend = 0.8, flangeEvery = 0) {
  const { geom, path, len } = pipeGeometry(pts, r, bend);
  k.add(key, geom);
  const n = flangeEvery > 0 ? Math.max(1, Math.round(len / flangeEvery)) : 1;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const p = path.getPointAt(u), tng = path.getTangentAt(u).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, tng);
    k.add(key, new THREE.CylinderGeometry(r * 1.35, r * 1.35, 0.08, 10), new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
  }
}
function valveWheel(k, x, y, z, ry = 0, r = 0.2) {
  k.add('red', new THREE.TorusGeometry(r, 0.03, 4, 10), mtx(x, y, z, 0, ry));
  k.box('red', r * 1.8, 0.03, 0.03, x, y, z, ry);
}

// ================================================================ TRUSS BRIDGE
/**
 * Rusty steel through-truss bridge (concepts/race.png). Road along local Z, centred, driving surface at y = 0
 * is NOT built (the game renders it). Trusses at x = ±(roadWidth/2 + 0.6).
 */
export function createTrussBridge({ length = 80, roadWidth = 16, trussHeight = 2.6, gapDepth = 7 } = {}) {
  const L = length, H = trussHeight, hw = roadWidth / 2, xt = hw + 0.6;
  const k = new Kit();
  const n = Math.max(4, Math.round(L / 4));
  const p = L / n, z0 = -L / 2;
  const yb = 0.36, yt = H - 0.2; // chord centre lines
  const nodeZ = (i) => z0 + i * p;

  for (const s of [-1, 1]) {
    const x = s * xt;
    // chords + top cover plate
    k.box('rust', 0.44, 0.42, L + 0.3, x, yb, 0);
    k.box('rust', 0.46, 0.38, L - 2 * p + 0.3, x, yt, 0);
    k.box('rust', 0.58, 0.05, L - 2 * p + 0.5, x, yt + 0.215, 0);
    k.box('rust', 0.56, 0.05, L + 0.4, x, yb + 0.235, 0);
    // inclined end posts
    for (const e of [-1, 1]) k.beam('rust', [x, yb, e * L / 2], [x, yt, e * (L / 2 - p)], 0.44, 0.38);
    // verticals
    for (let i = 1; i < n; i++) k.box('rust', 0.3, yt - yb, 0.24, x, (yb + yt) / 2, nodeZ(i));
    // Warren diagonals (symmetric zigzag continuing the end posts)
    for (let i = 1; i < n - 1; i++) {
      const za = nodeZ(i), zb = nodeZ(i + 1);
      const topFirst = i % 2 === 1;
      k.beam('rust', [x, topFirst ? yt : yb, za], [x, topFirst ? yb : yt, zb], 0.24, 0.26);
    }
    // gusset plates + rivets at the nodes
    for (let i = 0; i <= n; i++) {
      const z = nodeZ(i);
      const rows = [[yb + 0.32, true]];
      if (i > 0 && i < n) rows.push([yt - 0.3, false]);
      for (const [gy] of rows) {
        for (const f of [-1, 1]) {
          const gx = x + f * 0.235;
          k.box('rust', 0.03, 0.72, 0.95, gx, gy, z);
          for (const [dy, dz] of [[-0.2, -0.3], [-0.2, 0.3], [0.2, -0.3], [0.2, 0.3]]) {
            k.box('steel', 0.04, 0.06, 0.06, gx + f * 0.025, gy + dy, z + dz);
          }
        }
      }
    }
    // knee braces outside (U-frame), from floor-beam ends to the verticals
    for (let i = 1; i < n; i++) {
      k.beam('rust', [s * (xt + 0.58), 0.05, nodeZ(i)], [s * (xt + 0.17), 1.35, nodeZ(i)], 0.14, 0.14, Z_AXIS);
    }
    // concrete curb / deck edge under the truss and steel fascia
    const cw = xt + 0.62 - hw;
    k.box('concrete', cw, 0.46, L + 0.2, s * (hw + cw / 2), -0.09, 0);
    k.box('rust', 0.08, 0.78, L + 0.2, s * (xt + 0.66), -0.3, 0);
    // hazard end posts at the bridge ends
    for (const e of [-1, 1]) k.box('hazard', 0.55, 1.25, 0.55, x, 0.62, e * (L / 2 + 0.75));
  }
  // deck slab underside (top at y = -0.06, the game draws the surface at y = 0)
  k.box('concrete', 2 * hw + 0.1, 0.26, L, 0, -0.19, 0);
  // floor beams (I-section) at every node
  const fbw = 2 * xt + 1.2;
  for (let i = 0; i <= n; i++) {
    const z = nodeZ(i);
    k.box('steel', fbw, 0.06, 0.36, 0, -0.35, z);
    k.box('steel', fbw, 0.74, 0.05, 0, -0.74, z);
    k.box('steel', fbw, 0.06, 0.36, 0, -1.13, z);
  }
  // stringers
  for (const sx of [-6, -2.4, 2.4, 6]) k.box('steel', 0.3, 0.5, L, sx * hw / 8, -0.62, 0);
  // bottom lateral X bracing
  for (let i = 0; i < n; i++) {
    const za = nodeZ(i), zb = nodeZ(i + 1);
    k.beam('steel', [-xt, -1.08, za], [xt, -1.08, zb], 0.14, 0.1, Y_AXIS);
    k.beam('steel', [xt, -1.08, za], [-xt, -1.08, zb], 0.14, 0.1, Y_AXIS);
  }
  // piers (snapped to floor-beam nodes)
  const kp = Math.max(0, Math.round(L / 30) - 1);
  for (let j = 1; j <= kp; j++) {
    const zp = nodeZ(Math.round(((L * j) / (kp + 1)) / p));
    const wallH = gapDepth - 2.2 - 1.0;
    k.box('concrete', 2 * xt + 2.4, 1.0, 1.9, 0, -1.7, zp);
    if (wallH > 0) {
      k.box('concrete', 2 * xt - 3, wallH, 1.5, 0, -2.2 - wallH / 2, zp);
      for (const s of [-1, 1]) k.box('concrete', 1.06, wallH, 1.06, s * (xt - 1.5), -2.2 - wallH / 2, zp, Math.PI / 4);
    }
    k.box('concrete', 2 * xt + 1, 1.0, 3.4, 0, -gapDepth + 0.5, zp);
    for (const bx of [-xt, -6 * hw / 8, -2.4 * hw / 8, 2.4 * hw / 8, 6 * hw / 8, xt]) k.box('steel', 0.7, 0.1, 0.9, bx, -1.17, zp);
  }
  // abutments + wing walls
  for (const e of [-1, 1]) {
    k.box('concrete', 2 * xt + 3, gapDepth - 0.32, 2.6, 0, -0.32 - (gapDepth - 0.32) / 2, e * (L / 2 + 0.6));
    for (const s of [-1, 1]) k.box('concrete', 0.8, gapDepth + 0.3, 5, s * (xt + 1.9), -gapDepth / 2 + 0.15, e * (L / 2 + 4.2));
  }
  const group = k.build();
  group.name = 'TrussBridge';
  return group;
}

// ================================================================ FACTORY HALL
/**
 * Factory hall «Цех» along local Z (centred). Road |x| <= 8 runs straight through; |x| < 9.2 is kept free.
 * Open roof (girders + gantry crane + lamps) so the top-down camera sees inside; shadowRoof keeps the interior shaded.
 */
export function createFactoryHall({ length = 78, innerHalfWidth = 13, height = 10 } = {}) {
  const L = length, W = innerHalfWidth, H = height;
  const k = new Kit();
  const rnd = mulberry32(4242);
  const t = 0.22, plinth = 1.0, gateHalf = 9.2, gateH = Math.min(H - 2.2, 7.6);
  const nb = Math.max(4, Math.round(L / 6.5));
  const bay = L / nb;
  const winY0 = H - 3.4, winY1 = H - 1.7;
  const colZ = (j) => THREE.MathUtils.clamp(-L / 2 + j * bay, -L / 2 + 0.3, L / 2 - 0.3);

  // ---- side walls
  for (const s of [-1, 1]) {
    const xw = s * (W + t / 2);
    k.box('concrete', t + 0.35, plinth, L + 0.6, s * (W + (t + 0.35) / 2), plinth / 2, 0);
    // corrugated wall per bay (some panels replaced by faded grey sheets)
    for (let j = 0; j < nb; j++) {
      const zc = -L / 2 + (j + 0.5) * bay;
      const key = rnd() < 0.3 ? 'corrugB' : 'corrug';
      k.box(key, t, winY0 - plinth, bay, xw, (plinth + winY0) / 2, zc);
      k.box(rnd() < 0.25 ? 'corrugB' : 'corrug', t, H - winY1, bay, xw, (winY1 + H) / 2, zc);
      // clerestory window band: 3 panes per bay, some broken out
      const pw = (bay - 0.4) / 3;
      for (let q = 0; q < 3; q++) {
        const pz = zc - bay / 2 + 0.2 + pw * (q + 0.5);
        if (rnd() > 0.28) k.box('glass', 0.05, winY1 - winY0 - 0.1, pw - 0.1, xw, (winY0 + winY1) / 2, pz);
        k.box('steel', t + 0.06, winY1 - winY0, 0.08, xw, (winY0 + winY1) / 2, pz - pw / 2);
      }
    }
    k.box('steel', t + 0.12, 0.12, L, xw, winY0, 0);
    k.box('steel', t + 0.12, 0.12, L, xw, winY1, 0);
    // eave beam / gutter
    k.box('steel', t + 0.5, 0.35, L + 0.6, s * (W + t / 2 + 0.1), H + 0.17, 0);
    // columns (inner pilasters), outer pilasters, crane brackets
    for (let j = 0; j <= nb; j++) {
      const z = colZ(j);
      k.box('steel', 0.45, H, 0.42, s * (W - 0.225), H / 2, z);
      k.box('rust', 0.25, H - plinth, 0.34, s * (W + t + 0.125), (H + plinth) / 2, z);
      k.box('steel', 0.55, 0.4, 0.42, s * (W - 0.7), H - 2.9, z);
    }
    // crane runway beam
    k.box('steel', 0.4, 0.55, L, s * (W - 0.7), H - 2.45, 0);
    // wall pipes along the inner face with brackets
    k.rod('grey', [s * (W - 0.75), 3.4, -L / 2 + 1], [s * (W - 0.75), 3.4, L / 2 - 1], 0.16, 8);
    k.rod('rust', [s * (W - 0.72), 4.1, -L / 2 + 1], [s * (W - 0.72), 4.1, L / 2 - 1], 0.11, 8);
    for (let j = 1; j < nb; j++) k.box('steel', 0.6, 0.08, 0.1, s * (W - 0.6), 3.2, colZ(j));
  }

  // ---- end walls with hazard-framed gates
  for (const e of [-1, 1]) {
    const ze = e * (L / 2 + t / 2);
    for (const s of [-1, 1]) {
      const x0 = gateHalf + 0.6, x1 = W + t, w = x1 - x0;
      k.box('corrug', w, H - plinth, t, s * (x0 + w / 2), (plinth + H) / 2, ze);
      k.box('concrete', w, plinth, t + 0.3, s * (x0 + w / 2), plinth / 2, ze);
      k.box('hazard', 0.6, gateH, t + 0.5, s * (gateHalf + 0.3), gateH / 2, ze);
      k.cyl('hazard', 0.18, 0.18, 1.1, s * (gateHalf + 0.35), 0.55, e * (L / 2 + 0.9), 10);
    }
    k.box('corrug', 2 * (gateHalf + 0.6), H - gateH - 0.6, t, 0, (gateH + 0.6 + H) / 2, ze);
    k.box('hazard', 2 * (gateHalf + 0.6), 0.6, t + 0.5, 0, gateH + 0.3, ze);
    // sliding door parked beside the opening + rail
    const ds = rnd() < 0.5 ? -1 : 1;
    const dw = W - gateHalf - 0.3;
    k.box('corrugB', dw, gateH - 0.3, 0.12, ds * (gateHalf + 0.7 + dw / 2), (gateH - 0.3) / 2 + 0.1, e * (L / 2 + t + 0.2), 0, 0, ds * 0.03);
    k.box('steel', 2 * W, 0.15, 0.15, 0, gateH + 0.8, e * (L / 2 + t + 0.2));
  }

  // ---- roof: trusses across X at every column line, purlins, bracing
  const m = 8, pw = (2 * W) / m, rb = H - 1.6, rt = H + 0.25;
  for (let j = 0; j <= nb; j++) {
    const z = colZ(j);
    k.box('steel', 2 * W, 0.22, 0.22, 0, rb, z);
    k.box('steel', 2 * W + 0.6, 0.26, 0.26, 0, rt, z);
    for (let i = 0; i <= m; i++) k.box('steel', 0.16, rt - rb, 0.16, -W + i * pw, (rb + rt) / 2, z);
    for (let i = 0; i < m; i++) {
      const xa = -W + i * pw, xb = xa + pw;
      const up = i < m / 2 ? i % 2 === 0 : i % 2 === 1;
      k.beam('steel', [xa, up ? rb : rt, z], [xb, up ? rt : rb, z], 0.14, 0.14, Z_AXIS);
    }
  }
  for (const px of [0, -5, 5, -9.6, 9.6, -(W - 0.3), W - 0.3]) k.box('steel', 0.14, 0.2, L, px, rt + 0.23, 0);
  for (const j of [0, Math.floor(nb / 2), nb - 1]) {
    k.beam('steel', [-W, rt + 0.1, colZ(j)], [W, rt + 0.1, colZ(j + 1)], 0.08, 0.08, Y_AXIS);
    k.beam('steel', [W, rt + 0.1, colZ(j)], [-W, rt + 0.1, colZ(j + 1)], 0.08, 0.08, Y_AXIS);
  }
  // broken roof panels only near the walls
  for (const s of [-1, 1]) {
    for (let j = 0; j < nb; j++) {
      if (rnd() > 0.6) continue;
      const zc = -L / 2 + (j + 0.5) * bay;
      const w = W + 0.5 - 10.2;
      const broken = rnd() < 0.3;
      const len = broken ? bay * (0.4 + rnd() * 0.3) : bay - 0.1;
      k.box(rnd() < 0.3 ? 'corrugB' : 'corrug', w, 0.06, len, s * (10.2 + w / 2), rt + 0.4 - (broken ? 0.35 : 0), zc + (broken ? (rnd() - 0.5) * bay * 0.4 : 0), 0, 0, broken ? -s * 0.22 : 0);
    }
  }

  // ---- gantry crane
  const zc = -L / 2 + bay * (Math.round(nb * 0.65) + 0.5);
  const cy = H - 2.2;
  for (const s of [-1, 1]) k.box('hazard', 0.7, 0.42, 3.2, s * (W - 0.7), H - 1.96, zc);
  for (const dz of [-0.8, 0.8]) k.box('yellow', 2 * (W - 1.05), 0.8, 0.45, 0, cy, zc + dz);
  const trX = -2.5;
  k.box('yellow', 1.8, 0.6, 2.2, trX, cy + 0.65, zc);
  k.add('steel', new THREE.CylinderGeometry(0.32, 0.32, 1.4, 12), mtx(trX, cy + 0.4, zc, 0, 0, Math.PI / 2));
  const hookY = H - 5.6;
  for (const [dx, dz] of [[-0.15, -0.12], [0.15, -0.12], [-0.15, 0.12], [0.15, 0.12]]) {
    k.rod('cable', [trX + dx, cy + 0.2, zc + dz], [trX + dx, hookY + 0.4, zc + dz], 0.025, 4);
  }
  k.box('hazard', 0.55, 0.7, 0.38, trX, hookY, zc);
  k.add('steel', new THREE.TorusGeometry(0.22, 0.06, 5, 10, Math.PI * 1.5), mtx(trX, hookY - 0.62, zc, 0, 0, Math.PI * 0.75));

  // ---- lamps (4 lit over the road, a few unlit/emissive over the side zones)
  const lights = [];
  const lampAt = (x, z, lit, broken = false) => {
    const ly = H - 3.3;
    k.rod('cable', [x, rt + 0.15, z], [x, ly + 0.3, z], 0.02, 4);
    k.add('steel', new THREE.CylinderGeometry(0.14, 0.62, 0.42, 10, 1, true), mtx(x, ly + 0.1, z));
    k.cyl('steel', 0.16, 0.16, 0.12, x, ly + 0.36, z, 8);
    if (!broken) {
      k.add('lamp', new THREE.SphereGeometry(0.2, 10, 6), mtx(x, ly - 0.08, z));
      k.add('lamp', new THREE.TorusGeometry(0.6, 0.03, 3, 16), mtx(x, ly - 0.1, z, Math.PI / 2));
    }
    if (lit) {
      const l = new THREE.PointLight('#ffb468', 90, 26, 2);
      l.position.set(x, ly - 0.45, z);
      l.castShadow = false;
      lights.push(l);
    }
  };
  for (let i = 0; i < 4; i++) lampAt(0, -L / 2 + bay * (0.5 + Math.floor(((i + 0.5) * nb) / 4)), true);
  for (let i = 0; i < 4; i++) lampAt((i % 2 ? 1 : -1) * 11, -L / 2 + bay * (1.5 + i * (nb - 3) / 3), false, i === 2);

  // ---- floor of the side zones (game draws the road) + oil stain decals on the road
  for (const s of [-1, 1]) k.box('floor', W - 9.0, 0.14, L, s * (9.0 + (W - 9.0) / 2), -0.03, 0);

  // ---- interior props in 9.3 <= |x| <= 12.4
  for (const s of [-1, 1]) {
    let z = -L / 2 + 3.5;
    while (z < L / 2 - 3.5) {
      const type = Math.floor(rnd() * 7);
      const len = [3.4, 2.6, 2.2, 2.4, 2.0, 3.2, 2.2][type];
      if (z + len > L / 2 - 3.5) break;
      hallProp(k, type, s, z + len / 2, rnd);
      z += len + 0.6 + rnd() * 1.6;
    }
  }

  const group = k.build();
  group.name = 'FactoryHall';

  // oil stains on the road (decals, no shadows)
  const decals = [];
  for (let i = 0; i < 9; i++) {
    const g = new THREE.PlaneGeometry(1, 1);
    const sz = 1.2 + rnd() * 2.6;
    g.applyMatrix4(mtx((rnd() - 0.5) * 13, 0.035, (rnd() - 0.5) * (L - 8), -Math.PI / 2, 0, rnd() * TAU, sz));
    decals.push(g);
  }
  const stains = new THREE.Mesh(mergeGeometries(decals), new THREE.MeshStandardMaterial({
    map: TX.oilStainTexture(), transparent: true, depthWrite: false, roughness: 0.35, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  stains.receiveShadow = true;
  stains.renderOrder = 1;
  group.add(stains);

  // invisible roof: casts the interior into shade
  const shadowRoof = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * (W + t + 0.2), L + 0.6),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }),
  );
  shadowRoof.rotation.x = -Math.PI / 2;
  shadowRoof.position.y = H;
  shadowRoof.castShadow = true;
  shadowRoof.receiveShadow = false;
  shadowRoof.name = 'shadowRoof';
  group.add(shadowRoof);
  for (const l of lights) group.add(l);
  return { group, shadowRoof, lights };
}

/** One interior prop of the hall; s = side sign, zc = centre z. Occupies |x| in [9.3, 12.4]. */
function hallProp(k, type, s, zc, rnd) {
  const X = (x) => s * x;
  switch (type) {
    case 0: { // lathe
      const x = 10.6;
      for (const dz of [-1.2, 1.2]) k.box('green', 0.9, 0.85, 0.7, X(x), 0.43, zc + dz);
      k.box('green', 1.0, 0.25, 3.2, X(x), 0.98, zc);
      k.box('green', 0.95, 0.75, 0.8, X(x), 1.45, zc - 1.1);
      k.add('steel', new THREE.CylinderGeometry(0.28, 0.28, 0.25, 12), mtx(X(x), 1.35, zc - 0.58, Math.PI / 2));
      k.box('green', 0.5, 0.45, 0.4, X(x), 1.32, zc + 1.2);
      k.add('green', new THREE.CylinderGeometry(0.25, 0.25, 0.6, 10), mtx(X(x + 0.75), 0.6, zc - 1.1, Math.PI / 2));
      break;
    }
    case 1: { // workbench with pegboard and toolbox
      const x = 11.6;
      k.box('wood', 1.0, 0.08, 2.4, X(x), 0.9, zc);
      k.box('wood', 0.9, 0.05, 2.2, X(x), 0.3, zc);
      for (const dx of [-0.42, 0.42]) for (const dz of [-1.1, 1.1]) k.box('steel', 0.06, 0.86, 0.06, X(x + dx), 0.43, zc + dz);
      k.box('wood', 0.04, 1.0, 2.2, X(12.15), 1.6, zc);
      k.box('red', 0.4, 0.28, 0.6, X(x - 0.1), 1.08, zc + 0.6);
      k.box('steel', 0.22, 0.2, 0.3, X(x - 0.35), 1.04, zc - 0.8);
      break;
    }
    case 2: { // vertical tank on legs
      const x = 11.0, key = rnd() < 0.5 ? 'grey' : 'rust';
      k.cyl(key, 0.85, 0.85, 2.6, X(x), 1.8, zc, 16);
      k.add(key, new THREE.SphereGeometry(0.85, 16, 6, 0, TAU, 0, Math.PI / 2), mtx(X(x), 3.1, zc, 0, 0, 0).multiply(new THREE.Matrix4().makeScale(1, 0.45, 1)));
      for (const a of [0.8, 2.4, 3.9, 5.5]) k.box('steel', 0.1, 0.55, 0.1, X(x + Math.cos(a) * 0.7), 0.28, zc + Math.sin(a) * 0.7);
      k.rod('grey', [X(x + 0.85), 1.0, zc], [X(12.25), 1.0, zc], 0.08, 6);
      k.rod('grey', [X(12.25), 1.0, zc], [X(12.25), 3.4, zc], 0.08, 6);
      valveWheel(k, X(x + 1.0), 1.0, zc, Math.PI / 2, 0.16);
      break;
    }
    case 3: { // crate stack
      for (let i = 0; i < 3; i++) {
        const sz = 0.9 + rnd() * 0.35;
        const cx = 10.0 + rnd() * 1.6, cz = zc + (rnd() - 0.5) * 1.2;
        k.box('wood', sz, sz, sz, X(cx), sz / 2, cz, rnd() * 0.5);
        if (rnd() < 0.6) k.box('wood', sz * 0.8, sz * 0.8, sz * 0.8, X(cx), sz + sz * 0.4, cz, rnd() * 0.6);
      }
      break;
    }
    case 4: { // oil drums
      const cnt = 3 + Math.floor(rnd() * 4);
      for (let i = 0; i < cnt; i++) {
        const key = ['red', 'blue', 'rust'][Math.floor(rnd() * 3)];
        const dx = 9.8 + rnd() * 2.2, dz = zc + (rnd() - 0.5) * 1.6;
        if (rnd() < 0.2) k.add(key, new THREE.CylinderGeometry(0.3, 0.3, 0.88, 12), mtx(X(dx), 0.3, dz, 0, rnd() * TAU, Math.PI / 2));
        else k.cyl(key, 0.3, 0.3, 0.88, X(dx), 0.44, dz, 12);
      }
      break;
    }
    case 5: { // shelving rack with boxes
      const x = 11.8;
      for (const dx of [-0.4, 0.4]) for (const dz of [-1.5, 0, 1.5]) k.box('yellow', 0.08, 2.6, 0.08, X(x + dx), 1.3, zc + dz);
      for (const y of [0.15, 1.0, 1.85, 2.55]) {
        k.box('steel', 0.9, 0.05, 3.1, X(x), y, zc);
        if (y < 2.5) for (let i = 0; i < 3; i++) if (rnd() < 0.75) k.box(rnd() < 0.5 ? 'wood' : 'grey', 0.6, 0.5, 0.7, X(x), y + 0.28, zc - 1 + i);
      }
      break;
    }
    default: { // hydraulic press
      const x = 10.9;
      k.box('green', 1.6, 0.4, 1.6, X(x), 0.2, zc);
      for (const dz of [-0.6, 0.6]) k.box('green', 0.35, 2.8, 0.3, X(x), 1.6, zc + dz);
      k.box('green', 1.2, 0.6, 1.6, X(x), 3.1, zc);
      k.cyl('steel', 0.22, 0.22, 1.0, X(x), 2.3, zc, 10);
      k.box('red', 0.4, 0.8, 0.3, X(x - 0.95), 1.2, zc + 0.6);
    }
  }
}

// ================================================================ REFINERY
/** Dark steel lattice tower crane with jib (race3 right side). */
export function createLatticeTower({ height = 28 } = {}) {
  const k = new Kit();
  const H = height, a = 2.0, h = a / 2;
  k.box('concrete', 4.4, 1.0, 4.4, 0, 0.5, 0);
  const nSec = Math.max(4, Math.round((H - 1) / a));
  const sh = (H - 1) / nSec;
  for (const [cx, cz] of [[-h, -h], [h, -h], [h, h], [-h, h]]) k.box('black', 0.18, H - 1, 0.18, cx, (1 + H) / 2, cz);
  for (let i = 0; i <= nSec; i++) {
    const y = 1 + i * sh;
    for (const s of [-1, 1]) {
      k.box('black', a, 0.1, 0.1, 0, y, s * h);
      k.box('black', 0.1, 0.1, a, s * h, y, 0);
    }
    if (i === nSec) break;
    const y1 = y + sh;
    for (const s of [-1, 1]) {
      k.beam('black', [-h, y, s * h], [h, y1, s * h], 0.07, 0.07, Z_AXIS);
      k.beam('black', [h, y, s * h], [-h, y1, s * h], 0.07, 0.07, Z_AXIS);
      k.beam('black', [s * h, y, -h], [s * h, y1, h], 0.07, 0.07, X_AXIS);
      k.beam('black', [s * h, y, h], [s * h, y1, -h], 0.07, 0.07, X_AXIS);
    }
  }
  // slewing unit + cab
  k.cyl('black', 1.3, 1.3, 0.5, 0, H + 0.25, 0, 16);
  k.box('black', 2.6, 0.5, 2.6, 0, H + 0.75, 0);
  k.box('yellow', 1.5, 1.7, 1.6, 1.0, H + 1.85, 1.75);
  k.box('glass', 1.52, 0.7, 1.62, 1.0, H + 2.2, 1.75);
  // tower head (apex)
  const apex = [0, H + 7, 0];
  for (const [cx, cz] of [[-h, -h], [h, -h], [h, h], [-h, h]]) k.beam('black', [cx, H + 1, cz], apex, 0.14, 0.14);
  k.redLamp = true;
  k.add('redLamp', new THREE.SphereGeometry(0.18, 8, 6), mtx(0, H + 7.2, 0));
  // jib (triangular lattice along +X)
  const jl = Math.round(H * 0.85), j0 = h, yb = H + 1.0, yt = H + 2.6;
  const js = Math.max(4, Math.round(jl / 2));
  const jdx = jl / js;
  for (const s of [-1, 1]) k.box('black', jl, 0.14, 0.14, j0 + jl / 2, yb, s * 0.75);
  k.box('black', jl, 0.14, 0.14, j0 + jl / 2, yt, 0);
  for (let i = 0; i <= js; i++) {
    const x = j0 + i * jdx;
    k.box('black', 0.08, 0.08, 1.5, x, yb, 0);
    if (i === js) break;
    for (const s of [-1, 1]) {
      k.beam('black', [x, yb, s * 0.75], [x + jdx / 2, yt, 0], 0.07, 0.07);
      k.beam('black', [x + jdx / 2, yt, 0], [x + jdx, yb, s * 0.75], 0.07, 0.07);
    }
    k.beam('black', [x, yb, -0.75], [x + jdx, yb, 0.75], 0.06, 0.06, Y_AXIS);
  }
  // counter-jib with counterweights
  const cj = 9;
  for (const s of [-1, 1]) {
    k.box('black', cj, 0.2, 0.16, -h - cj / 2, yb, s * 0.8);
    k.box('yellow', cj, 0.05, 0.05, -h - cj / 2, yb + 1.0, s * 0.8);
  }
  for (let x = -h; x > -h - cj; x -= 1.5) {
    k.box('black', 0.1, 0.1, 1.6, x, yb, 0);
    for (const s of [-1, 1]) k.box('yellow', 0.05, 1.0, 0.05, x, yb + 0.5, s * 0.8);
  }
  k.box('steel', cj, 0.05, 1.5, -h - cj / 2, yb + 0.1, 0);
  for (let i = 0; i < 3; i++) k.box(i === 1 ? 'hazard' : 'concrete', 0.8, 2.4, 2.0, -h - cj + 1.0 + i * 0.85, yb - 0.9, 0);
  // pendant ties
  for (const s of [-1, 1]) {
    k.rod('cable', apex, [j0 + jl * 0.62, yt, s * 0.05], 0.035, 4);
    k.rod('cable', apex, [-h - cj + 0.6, yb + 0.1, s * 0.8], 0.035, 4);
  }
  // trolley + hook
  const tx = j0 + jl * 0.55;
  k.box('black', 1.2, 0.4, 1.6, tx, yb - 0.3, 0);
  const hy = H * 0.45;
  for (const dz of [-0.2, 0.2]) k.rod('cable', [tx, yb - 0.5, dz], [tx, hy + 0.45, dz], 0.025, 4);
  k.box('hazard', 0.6, 0.9, 0.4, tx, hy, 0);
  k.add('steel', new THREE.TorusGeometry(0.25, 0.07, 5, 10, Math.PI * 1.5), mtx(tx, hy - 0.75, 0, 0, 0, Math.PI * 0.75));
  const group = k.build();
  group.name = 'LatticeTower';
  return group;
}

/** Tall distillation column with ring platforms, caged ladder and pipes. */
export function createDistillationColumn({ height = 22, radius = 1.6 } = {}) {
  const k = new Kit();
  const H = height, R = radius;
  const topY = H - R * 0.55;
  k.cyl('concrete', R + 0.7, R + 0.8, 0.6, 0, 0.3, 0, 8);
  k.cyl('steel', R, R, 2.0, 0, 1.6, 0, 24);
  k.cyl('cream', R, R, topY - 2.6, 0, (2.6 + topY) / 2, 0, 28, true);
  k.add('cream', new THREE.SphereGeometry(R, 28, 8, 0, TAU, 0, Math.PI / 2), new THREE.Matrix4().makeTranslation(0, topY, 0).multiply(new THREE.Matrix4().makeScale(1, 0.55, 1)));
  for (let y = 3.6; y < topY - 0.5; y += 1.8) k.cyl('steel', R + 0.03, R + 0.03, 0.07, 0, y, 0, 28, true);
  const phiL = 0.4; // ladder angle
  const out = new THREE.Vector3(Math.cos(phiL), 0, Math.sin(phiL));
  const np = Math.max(2, Math.floor((H - 4) / 5));
  for (let i = 1; i <= np; i++) {
    const y = i === np ? topY - 0.6 : 2.6 + (i * (topY - 3.2)) / np;
    const gap = 0.55;
    k.add('steel', annulus(R + 0.02, R + 1.25, 0.1, phiL + gap / 2, TAU - gap));
    k.buckets.get('steel').at(-1).translate(0, y, 0);
    arcRailing(k, 'yellow', R + 1.2, y + 0.1, phiL + gap / 2, TAU - gap);
    for (let q = 0; q < 6; q++) {
      const a = phiL + gap / 2 + ((TAU - gap) * (q + 0.5)) / 6;
      k.beam('steel', [Math.cos(a) * R, y - 0.7, Math.sin(a) * R], [Math.cos(a) * (R + 1.15), y, Math.sin(a) * (R + 1.15)], 0.08, 0.08, Y_AXIS);
    }
  }
  ladder(k, out.x * (R + 0.4), out.z * (R + 0.4), 0.6, topY + 0.5, out);
  // pipes
  const p1a = 2.2, p1 = new THREE.Vector3(Math.cos(p1a), 0, Math.sin(p1a));
  addPipe(k, 'grey', [
    [p1.x * (R + 4), 0.5, p1.z * (R + 4)], [p1.x * (R + 0.6), 0.5, p1.z * (R + 0.6)],
    [p1.x * (R + 0.6), H * 0.6, p1.z * (R + 0.6)], [p1.x * (R - 0.1), H * 0.6, p1.z * (R - 0.1)],
  ], 0.2, 0.7, 5);
  const p2a = 3.8, p2 = new THREE.Vector3(Math.cos(p2a), 0, Math.sin(p2a));
  addPipe(k, 'grey', [
    [0, topY + R * 0.4, 0], [0, topY + R * 0.55 + 1.0, 0], [p2.x * (R + 1.0), topY + R * 0.55 + 1.0, p2.z * (R + 1.0)],
    [p2.x * (R + 1.0), 1.0, p2.z * (R + 1.0)], [p2.x * (R + 5), 1.0, p2.z * (R + 5)],
  ], 0.28, 0.9, 6);
  addPipe(k, 'rust', [[0, 3.2, 0], [p1.x * 0, 3.2, 0].map((v, i) => v), [-(R + 2.2), 3.2, 0.3], [-(R + 2.2), 0.4, 0.3]].slice(1), 0.14, 0.5);
  for (let y = 4; y < H * 0.6; y += 4) k.box('steel', 0.5, 0.12, 0.12, p1.x * (R + 0.3), y, p1.z * (R + 0.3), -p1a);
  // davit + vent on top
  k.cyl('steel', 0.08, 0.08, 2.2, R * 0.5, topY + R * 0.4 + 1.0, 0, 6);
  k.beam('steel', [R * 0.5, topY + R * 0.4 + 2.0, 0], [R + 0.8, topY + R * 0.4 + 2.0, 0], 0.1, 0.12);
  k.cyl('red', 0.15, 0.15, 0.7, -R * 0.4, topY + R * 0.45, 0.3, 8);
  const group = k.build();
  group.name = 'DistillationColumn';
  return group;
}

let tankCounter = 0;
/** Wide rusty storage tank with spiral stairs and faded markings. */
export function createStorageTank({ radius = 7, height = 8 } = {}) {
  const k = new Kit();
  const R = radius, H = height, y0 = 0.4, yTop = y0 + H;
  k.cyl('concrete', R + 0.5, R + 0.6, 0.4, 0, 0.2, 0, 32);
  k.add('tankShell' + ((tankCounter++ % 3) + 1), new THREE.CylinderGeometry(R, R, H, 48, 1, true), mtx(0, y0 + H / 2, 0), 'keep');
  const rh = R * 0.16;
  k.add('rust', new THREE.CylinderGeometry(0.8, R + 0.15, rh, 48), mtx(0, yTop + rh / 2, 0));
  k.add('steel', annulus(R, R + 0.3, 0.1), mtx(0, yTop - 0.9, 0));
  arcRailing(k, 'yellow', R - 0.1, yTop + 0.05, 0, TAU);
  // spiral stairs
  const a0 = 0.5, rise = H, run = rise / Math.tan(THREE.MathUtils.degToRad(40));
  const da = run / (R + 0.6), N = Math.ceil(rise / 0.22);
  let prevO = null, prevI = null, prevR = null;
  for (let i = 0; i <= N; i++) {
    const f = i / N, a = a0 + da * f, y = y0 + rise * f;
    const c = Math.cos(a), sn = Math.sin(a);
    if (i < N) k.box('steel', 0.95, 0.05, 0.28, c * (R + 0.6), y + 0.1, sn * (R + 0.6), -a);
    const o = [c * (R + 1.1), y - 0.05, sn * (R + 1.1)], ii = [c * (R + 0.1), y - 0.05, sn * (R + 0.1)];
    const rr = [c * (R + 1.1), y + 1.0, sn * (R + 1.1)];
    if (prevO) {
      k.beam('steel', prevO, o, 0.06, 0.25, Y_AXIS);
      k.beam('steel', prevI, ii, 0.06, 0.25, Y_AXIS);
      k.beam('yellow', prevR, rr, 0.05, 0.05, Y_AXIS);
    }
    if (i % 3 === 0) k.box('yellow', 0.05, 1.05, 0.05, o[0], y + 0.5, o[2]);
    prevO = o; prevI = ii; prevR = rr;
  }
  const ae = a0 + da;
  k.box('steel', 1.3, 0.08, 1.6, Math.cos(ae) * (R + 0.5), yTop, Math.sin(ae) * (R + 0.5), -ae);
  // roof vents, hatch
  for (const [r, a] of [[R * 0.4, 1.2], [R * 0.62, 3.6]]) {
    const vy = yTop + rh * (1 - r / R) + 0.2;
    k.cyl('steel', 0.25, 0.25, 0.6, Math.cos(a) * r, vy + 0.2, Math.sin(a) * r, 10);
    k.cyl('steel', 0.42, 0.42, 0.08, Math.cos(a) * r, vy + 0.55, Math.sin(a) * r, 10);
  }
  // base nozzle with valve
  const an = a0 - 0.7, nx = Math.cos(an), nz = Math.sin(an);
  addPipe(k, 'grey', [[nx * (R - 0.1), 1.2, nz * (R - 0.1)], [nx * (R + 3.5), 1.2, nz * (R + 3.5)], [nx * (R + 3.5), 0.3, nz * (R + 3.5)]], 0.22, 0.5, 2);
  valveWheel(k, nx * (R + 1.5), 1.62, nz * (R + 1.5), -an + Math.PI / 2, 0.22);
  const group = k.build();
  group.name = 'StorageTank';
  return group;
}

/** Spherical gas tank on legs with cross bracing, ladder and top platform. */
export function createSphereTank({ radius = 5 } = {}) {
  const k = new Kit();
  const R = radius, Cy = R + 2.2, nL = R >= 4 ? 8 : 6;
  k.add('sphereShell', new THREE.SphereGeometry(R, 40, 24), mtx(0, Cy, 0), 'keep');
  k.add('steel', new THREE.TorusGeometry(R + 0.02, 0.08, 4, 48), mtx(0, Cy, 0, Math.PI / 2));
  const legs = [];
  for (let i = 0; i < nL; i++) {
    const a = ((i + 0.5) * TAU) / nL;
    const lx = Math.cos(a) * R * 0.97, lz = Math.sin(a) * R * 0.97;
    legs.push([lx, lz]);
    k.cyl('steel', 0.24, 0.26, Cy + 0.3, lx, (Cy + 0.3) / 2, lz, 8);
    k.box('concrete', 0.9, 0.4, 0.9, lx, 0.2, lz);
  }
  for (let i = 0; i < nL; i++) {
    const [ax, az] = legs[i], [bx, bz] = legs[(i + 1) % nL];
    k.rod('steel', [ax, 0.8, az], [bx, Cy - 1.8, bz], 0.05, 4);
    k.rod('steel', [bx, 0.8, bz], [ax, Cy - 1.8, az], 0.05, 4);
  }
  // top platform + railing
  k.add('steel', annulus(0, 1.4, 0.1, 0, TAU, 16), mtx(0, Cy + R - 0.05, 0));
  arcRailing(k, 'yellow', 1.35, Cy + R + 0.05, 0, TAU);
  // ladder to the equator, then meridian stair to the top
  const ps = 0, out = new THREE.Vector3(1, 0, 0);
  ladder(k, R + 0.9, 0, 0, Cy, out);
  k.box('steel', 1.4, 0.08, 1.2, R + 0.6, Cy, 0);
  let prevA = null, prevB = null;
  for (let th = 0.06; th <= 1.35; th += 0.05) {
    const rr = R + 0.32;
    const px = Math.cos(th) * rr, py = Cy + Math.sin(th) * rr;
    k.box('steel', 0.26, 0.04, 0.9, px, py, 0);
    const A = [px, py + 0.95, -0.48], B = [px, py + 0.95, 0.48];
    if (prevA) { k.beam('yellow', prevA, A, 0.04, 0.04); k.beam('yellow', prevB, B, 0.04, 0.04); }
    if (Math.round(th / 0.05) % 4 === 0) { k.box('yellow', 0.04, 0.95, 0.04, px, py + 0.47, -0.48); k.box('yellow', 0.04, 0.95, 0.04, px, py + 0.47, 0.48); }
    prevA = A; prevB = B;
  }
  void ps;
  addPipe(k, 'grey', [[0, Cy - R + 0.2, 0], [0, 0.6, 0], [-(R + 4), 0.6, 0.0]], 0.22, 0.8, 3);
  k.cyl('red', 0.14, 0.14, 0.6, 0.6, Cy + R + 0.3, 0.6, 8);
  const group = k.build();
  group.name = 'SphereTank';
  return group;
}

/** Pipeline on T/H supports following an XZ polyline, with bends at corners. */
export function createPipeRack(points, { height = 2.2, pipes = 3 } = {}) {
  const k = new Kit();
  const group = new THREE.Group();
  group.name = 'PipeRack';
  if (!points || points.length < 2) return group;
  const P = points.map(([x, z]) => new THREE.Vector2(x, z));
  const spacing = 0.62, halfW = ((pipes - 1) * spacing) / 2 + 0.45;
  const radii = [0.22, 0.16, 0.28, 0.14, 0.2];
  const keys = ['rust', 'grey', 'yellow', 'steel', 'red'];
  const beamTop = height + 0.1;
  const dirs = [], norms = [];
  for (let i = 0; i < P.length - 1; i++) {
    const d = P[i + 1].clone().sub(P[i]).normalize();
    dirs.push(d); norms.push(new THREE.Vector2(-d.y, d.x));
  }
  const support = (c, nrm, wScale = 1) => {
    const ry = -Math.atan2(nrm.y, nrm.x);
    const hw = halfW * wScale;
    const posts = pipes <= 3 ? [0] : [-hw + 0.15, hw - 0.15];
    for (const o of posts) {
      const px = c.x + nrm.x * o, pz = c.y + nrm.y * o;
      k.box('steel', 0.24, height, 0.24, px, height / 2, pz, ry);
      k.box('concrete', 0.6, 0.3, 0.6, px, 0.15, pz, ry);
    }
    k.box('steel', 2 * hw, 0.2, 0.26, c.x, height, c.y, ry);
    if (pipes <= 3) {
      for (const sgn of [-1, 1]) {
        k.beam('steel', [c.x, height - 0.8, c.y], [c.x + nrm.x * sgn * hw * 0.7, height - 0.1, c.y + nrm.y * sgn * hw * 0.7], 0.08, 0.08, Y_AXIS);
      }
    }
  };
  for (let i = 0; i < P.length - 1; i++) {
    const len = P[i].distanceTo(P[i + 1]);
    const nSup = Math.max(1, Math.round(len / 6));
    for (let j = i === 0 ? 0 : 1; j <= nSup; j++) {
      if (j === nSup && i < P.length - 2) continue; // corner support handled below
      support(P[i].clone().lerp(P[i + 1], j / nSup), norms[i]);
    }
    if (i < P.length - 2) {
      const bis = norms[i].clone().add(norms[i + 1]).normalize();
      support(P[i + 1], bis, 1 / Math.max(0.5, bis.dot(norms[i])));
    }
  }
  const Rc = 2.0;
  for (let l = 0; l < pipes; l++) {
    const o = (l - (pipes - 1) / 2) * spacing, r = radii[l % radii.length];
    const pts = [], bends = [];
    for (let i = 0; i < P.length; i++) {
      let off, bend = 0;
      if (i === 0) off = norms[0].clone().multiplyScalar(o);
      else if (i === P.length - 1) off = norms[i - 1].clone().multiplyScalar(o);
      else {
        const bis = norms[i - 1].clone().add(norms[i]).normalize();
        off = bis.multiplyScalar(o / Math.max(0.3, bis.dot(norms[i - 1])));
        const turn = Math.sign(dirs[i - 1].x * dirs[i].y - dirs[i - 1].y * dirs[i].x);
        const ang = Math.acos(THREE.MathUtils.clamp(dirs[i - 1].dot(dirs[i]), -1, 1));
        bend = Math.max(0.3, Rc - turn * o) * Math.tan(ang / 2);
      }
      pts.push([P[i].x + off.x, beamTop + r, P[i].y + off.y]);
      bends.push(bend);
    }
    addPipe(k, keys[l % keys.length], pts, r, bends, 6);
  }
  return k.build(group);
}

/** Animated oil pumpjack (walking beam along local X, horse head at +X). */
export function createPumpjack() {
  const k = new Kit();
  const P = new THREE.Vector2(0, 4.6), Rb = 2.7, Rh = 3.0;
  const S = new THREE.Vector2(-2.7, 1.55), cr = 0.8, eqOff = -0.25;
  // static base
  k.box('concrete', 8.4, 0.25, 2.6, -0.3, 0.125, 0);
  for (const z of [-0.55, 0.55]) k.box('steel', 7.0, 0.35, 0.3, -0.5, 0.42, z);
  for (const x of [-3.6, -1.4, 0.9, 2.6]) k.box('steel', 0.3, 0.3, 1.4, x, 0.42, 0);
  for (const z of [-0.85, 0.85]) k.beam('rust', [0.9, 0.55, z], [0.05, P.y - 0.15, z * 0.25], 0.18, 0.18);
  k.beam('rust', [-1.3, 0.55, 0], [-0.05, P.y - 0.15, 0], 0.18, 0.18);
  k.beam('rust', [0.55, 2.2, -0.62], [0.55, 2.2, 0.62], 0.1, 0.1);
  k.box('steel', 0.5, 0.3, 0.7, 0, P.y - 0.15, 0);
  k.box('steel', 1.2, 0.8, 1.2, S.x, 0.95, 0);
  k.box('steel', 1.0, 1.0, 0.9, S.x, S.y - 0.15, 0);
  k.add('steel', new THREE.CylinderGeometry(0.12, 0.12, 1.8, 8), mtx(S.x, S.y, 0, Math.PI / 2));
  k.add('green', new THREE.CylinderGeometry(0.35, 0.35, 0.9, 10), mtx(-3.75, 0.95, 0.35, Math.PI / 2));
  k.box('yellow', 1.4, 0.9, 0.12, -3.2, 1.2, 0.68);
  k.box('concrete', 1.6, 0.15, 1.6, Rh, 0.08, 0);
  k.cyl('steel', 0.18, 0.18, 0.9, Rh, 0.6, 0, 10);
  k.cyl('steel', 0.24, 0.24, 0.12, Rh, 1.05, 0, 10);
  k.cyl('steel', 0.12, 0.12, 0.25, Rh, 1.22, 0, 8);
  k.rod('grey', [Rh, 0.55, 0], [Rh + 1.8, 0.55, 0], 0.08, 6);
  valveWheel(k, Rh + 0.6, 0.75, 0, Math.PI / 2, 0.15);
  const group = k.build();
  group.name = 'Pumpjack';

  // walking beam + horse head
  const beam = new THREE.Group();
  beam.position.set(P.x, P.y, 0);
  const kb = new Kit();
  kb.box('steel', Rb + Rh - 0.6 + 0.2, 0.36, 0.32, (Rh - 0.6 - Rb - 0.2) / 2, 0, 0);
  const shape = new THREE.Shape();
  shape.moveTo(Rh - 1.1, Rh * Math.sin(0.36));
  for (let a = 0.36; a >= -0.62; a -= 0.07) shape.lineTo(Rh * Math.cos(a), Rh * Math.sin(a));
  shape.lineTo(Rh - 0.9, Rh * Math.sin(-0.62));
  shape.lineTo(Rh - 1.3, -0.1);
  shape.closePath();
  const head = new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false });
  head.translate(0, 0, -0.25);
  kb.add('yellow', head);
  kb.box('steel', 0.3, 0.25, 1.7, -Rb, eqOff, 0);
  kb.box('steel', 0.4, 0.2, 0.4, -Rb, eqOff + 0.18, 0);
  kb.build(beam);
  group.add(beam);

  // crank arms + counterweights
  const crank = new THREE.Group();
  crank.position.set(S.x, S.y, 0);
  const kc = new Kit();
  for (const z of [-0.78, 0.78]) {
    kc.box('red', 2.2, 0.32, 0.16, -0.15, 0, z);
    kc.box('hazard', 0.95, 0.6, 0.3, -0.85, 0, z * 1.05);
  }
  kc.build(crank);
  group.add(crank);

  // pitman arms, bridle cables, carrier bar, polished rod (unit meshes transformed every frame)
  const steel = mat('steel'), cable = mat('cable');
  const unitBox = new THREE.BoxGeometry(0.14, 1, 0.14);
  const unitRod = new THREE.CylinderGeometry(0.025, 0.025, 1, 4);
  const pitmans = [-0.9, 0.9].map((z) => {
    const m = new THREE.Mesh(unitBox, steel);
    m.position.z = z; m.castShadow = true;
    group.add(m);
    return m;
  });
  const cables = [-0.12, 0.12].map((z) => {
    const m = new THREE.Mesh(unitRod, cable);
    m.position.set(Rh, 0, z); m.castShadow = true;
    group.add(m);
    return m;
  });
  const carrier = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.5), steel);
  const polished = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 6), steel);
  carrier.castShadow = polished.castShadow = true;
  group.add(carrier, polished);

  const B0 = new THREE.Vector2(P.x - Rb, P.y + eqOff);
  const Lp = B0.distanceTo(S);
  const beamEnd = (th) => new THREE.Vector2(P.x - Rb * Math.cos(th) - eqOff * Math.sin(th), P.y - Rb * Math.sin(th) + eqOff * Math.cos(th));
  let phi = Math.random() * TAU;
  const C = new THREE.Vector2();
  function update(dt) {
    phi = (phi + dt * 1.15) % TAU;
    C.set(S.x + Math.cos(phi) * cr, S.y + Math.sin(phi) * cr);
    let lo = -0.6, hi = 0.6;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (beamEnd(mid).distanceTo(C) > Lp) lo = mid; else hi = mid;
    }
    const th = (lo + hi) / 2;
    beam.rotation.z = th;
    crank.rotation.z = phi;
    const B = beamEnd(th);
    const dx = B.x - C.x, dy = B.y - C.y, len = Math.hypot(dx, dy);
    for (const m of pitmans) {
      m.position.x = (B.x + C.x) / 2; m.position.y = (B.y + C.y) / 2;
      m.rotation.z = Math.atan2(dy, dx) - Math.PI / 2;
      m.scale.y = len;
    }
    const yc = 1.95 + Rh * th;
    for (const m of cables) { m.scale.y = P.y - yc; m.position.y = (P.y + yc) / 2; }
    carrier.position.set(Rh, yc, 0);
    polished.position.set(Rh, yc - 0.7, 0);
  }
  update(0);
  return { group, update };
}

/** Flare stack with red/white bands, platform, guy wires; the game spawns fire at flameAnchor. */
export function createFlareStack({ height = 18 } = {}) {
  const k = new Kit();
  const H = height;
  k.box('concrete', 2.6, 0.8, 2.6, 0, 0.4, 0);
  k.cyl('steel', 0.75, 0.75, 0.3, 0, 0.95, 0, 12);
  k.add('flareBands', new THREE.CylinderGeometry(0.36, 0.45, H - 1.8, 16, 1, true), mtx(0, 0.8 + (H - 1.8) / 2, 0), 'keep');
  k.cyl('soot', 0.55, 0.48, 1.0, 0, H - 0.5, 0, 14);
  k.cyl('glowTip', 0.44, 0.44, 0.05, 0, H + 0.01, 0, 14);
  const py = H - 2.6;
  k.add('steel', annulus(0.42, 1.5, 0.1, 0.5, TAU - 1.0, 20), mtx(0, py, 0));
  arcRailing(k, 'yellow', 1.45, py + 0.1, 0.5, TAU - 1.0);
  ladder(k, 0.75, 0, 0.8, py + 1.0, new THREE.Vector3(1, 0, 0));
  const gy = H * 0.66, gr = H * 0.5;
  for (let i = 0; i < 3; i++) {
    const a = 1.2 + (i * TAU) / 3;
    const ax = Math.cos(a) * gr, az = Math.sin(a) * gr;
    k.rod('cable', [Math.cos(a) * 0.42, gy, Math.sin(a) * 0.42], [ax, 0.4, az], 0.025, 3);
    k.box('concrete', 0.7, 0.4, 0.7, ax, 0.2, az);
  }
  addPipe(k, 'grey', [[0.3, 1.0, 0], [3.0, 1.0, 0]], 0.18, 0.5);
  k.add('cream', new THREE.CylinderGeometry(0.75, 0.75, 3.2, 14), mtx(4.6, 1.3, 0, 0, 0, Math.PI / 2));
  for (const x of [3.6, 5.6]) k.box('concrete', 0.4, 0.6, 1.2, x, 0.3, 0);
  addPipe(k, 'grey', [[6.2, 1.3, 0], [7.4, 1.3, 0], [7.4, 0.2, 0]], 0.16, 0.4);
  const group = k.build();
  group.name = 'FlareStack';
  const flameAnchor = new THREE.Object3D();
  flameAnchor.name = 'flameAnchor';
  flameAnchor.position.set(0, H + 0.15, 0);
  group.add(flameAnchor);
  return { group, flameAnchor };
}

/** 6 m shipping container (length along local Z, centred, bottom at y = 0). */
export function createContainer({ color = '#7a3a26' } = {}) {
  const k = new Kit();
  const key = containerMatKey(color);
  const W = 2.44, H = 2.59, L = 6.06;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(key, 0.17, H, 0.17, sx * (W / 2 - 0.085), H / 2, sz * (L / 2 - 0.085));
  for (const sx of [-1, 1]) {
    k.box(key, 0.15, 0.2, L, sx * (W / 2 - 0.075), 0.1, 0);
    k.box(key, 0.15, 0.16, L, sx * (W / 2 - 0.075), H - 0.08, 0);
    k.box(key, 0.04, H - 0.36, L - 0.34, sx * (W / 2 - 0.06), H / 2, 0);
  }
  for (const sz of [-1, 1]) {
    k.box(key, W, 0.2, 0.15, 0, 0.1, sz * (L / 2 - 0.075));
    k.box(key, W, 0.16, 0.15, 0, H - 0.08, sz * (L / 2 - 0.075));
  }
  k.box(key, W - 0.3, 0.04, L - 0.3, 0, H - 0.04, 0);
  k.box(key, W - 0.34, H - 0.36, 0.04, 0, H / 2, -(L / 2 - 0.06));
  const dw = (W - 0.34) / 2 - 0.01;
  for (const sx of [-1, 1]) k.box(key, dw, H - 0.36, 0.05, sx * (dw / 2 + 0.005), H / 2, L / 2 - 0.04);
  for (const x of [-0.85, -0.3, 0.3, 0.85]) {
    k.rod('steel', [x, 0.15, L / 2 + 0.02], [x, H - 0.15, L / 2 + 0.02], 0.025, 5);
    k.box('steel', 0.06, 0.25, 0.06, x + 0.06, 1.2, L / 2 + 0.04);
  }
  const group = k.build();
  group.name = 'Container';
  return group;
}

/** Wooden power pole with cross arm and insulators (no wires). */
export function createPowerPole() {
  const k = new Kit();
  k.cyl('wood', 0.12, 0.17, 9.2, 0, 4.6, 0, 8);
  k.box('wood', 2.6, 0.15, 0.13, 0, 8.4, 0.16);
  for (const s of [-1, 1]) k.beam('steel', [0, 7.7, 0.16], [s * 0.85, 8.33, 0.16], 0.05, 0.04, Z_AXIS);
  for (const x of [-1.15, -0.45, 0.45, 1.15]) {
    k.cyl('ceramic', 0.06, 0.08, 0.24, x, 8.6, 0.16, 8);
    k.cyl('ceramic', 0.1, 0.1, 0.03, x, 8.62, 0.16, 8);
  }
  k.box('steel', 0.12, 0.2, 0.03, 0, 2.2, 0.16);
  const group = k.build();
  group.name = 'PowerPole';
  return group;
}

/** Brick industrial chimney with iron bands, ladder and platform; the game spawns smoke at smokeAnchor. */
export function createChimney({ height = 24 } = {}) {
  const k = new Kit();
  const H = height, y0 = 2.2, rB = 1.55, rT = 1.0;
  const rAt = (y) => rB + (rT - rB) * ((y - y0) / (H - y0));
  k.box('concrete', 4.4, y0, 4.4, 0, y0 / 2, 0);
  k.box('rust', 3.2, 1.3, 1.3, 3.6, 1.0, 0);
  k.add('brick', new THREE.CylinderGeometry(rT, rB, H - y0, 20, 1, true), mtx(0, (y0 + H) / 2, 0), 'keep');
  k.add('soot', annulus(rT - 0.15, rT + 0.12, 0.35, 0, TAU, 20), mtx(0, H - 0.35, 0));
  k.cyl('soot', rT - 0.1, rT - 0.1, 0.05, 0, H - 0.8, 0, 16);
  for (let y = y0 + 2.5; y < H - 1; y += 3) k.add('rust', new THREE.TorusGeometry(rAt(y) + 0.02, 0.05, 4, 24), mtx(0, y, 0, Math.PI / 2));
  // ladder following the taper
  const lt = new THREE.Vector3(0, 0, 1);
  for (const s of [-0.22, 0.22]) k.beam('steel', [rAt(y0) + 0.25, y0, s], [rAt(H - 0.5) + 0.25, H - 0.5, s], 0.05, 0.05, lt);
  for (let y = y0 + 0.3; y < H - 0.5; y += 0.35) k.rod('steel', [rAt(y) + 0.25, y, -0.22], [rAt(y) + 0.25, y, 0.22], 0.018, 4);
  const py = H - 3;
  k.add('steel', annulus(rAt(py), rAt(py) + 1.0, 0.1, 0, TAU, 24), mtx(0, py, 0));
  arcRailing(k, 'yellow', rAt(py) + 0.95, py + 0.1, 0, TAU);
  const group = k.build();
  group.name = 'Chimney';
  const smokeAnchor = new THREE.Object3D();
  smokeAnchor.name = 'smokeAnchor';
  smokeAnchor.position.set(0, H + 0.3, 0);
  group.add(smokeAnchor);
  return { group, smokeAnchor };
}
