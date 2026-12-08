// Trackside props (SPEC.md §2.3, §6.3, §7, §10): tyre stacks, jersey blocks, boulders, pebbles, cacti,
// dry bushes, signs, chevrons, fences, boom barrier, start gantry, barrels, pickup crates, rockets,
// mines, crater rims, car hulks and decor clutter. Repeated props are instanced and placed in WORLD
// coordinates from lists of {x, z, y?, rotY?, scale?}; single props are built in local coordinates.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvasTexture, mulberry32, noise2 } from '../../gfx/canvasTex.js';
import { PALETTE } from '../../gfx/palette.js';

const TAU = Math.PI * 2;
const _cache = new Map();
const once = (k, fn) => { if (!_cache.has(k)) _cache.set(k, fn()); return _cache.get(k); };
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

/** Matrix from position / euler / scale. */
function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
}

/** Non-indexed copy with a transform and a flat vertex colour (merge-ready: position/normal/uv/color). */
function part(geo, color, m) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (m) g.applyMatrix4(m);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

function merge(parts) {
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

function std(o) { return new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o }); }
const vcMat = (k, o = {}) => once(`mat:${k}`, () => std({ vertexColors: true, ...o }));

/** Instanced mesh from a list of placements. */
function instanced(geo, mat, list, setup, { cast = true, receive = true } = {}) {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  im.count = list.length;
  const d = new THREE.Object3D();
  list.forEach((it, i) => {
    d.position.set(it.x, it.y || 0, it.z);
    d.rotation.set(0, it.rotY || 0, 0);
    d.scale.setScalar(it.scale || 1);
    setup?.(it, d, i, im);
    d.updateMatrix();
    im.setMatrixAt(i, d.matrix);
  });
  im.castShadow = cast;
  im.receiveShadow = receive;
  if (list.length) im.computeBoundingSphere();
  return im;
}

/** Faceted rock: icosahedron displaced by a position hash (shared corners stay welded), flattened. */
function rockGeo(seed, detail = 1, flat = 0.68) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = noise2(x * 1.6 + seed * 3.7, z * 1.6 + y * 1.1, seed) - 0.5;
    const k = 1 + n * 0.55;
    p.setXYZ(i, x * k, y * k * flat, z * k * (0.9 + (seed % 5) * 0.05));
  }
  g.computeVertexNormals();
  return g;
}

/** Per-face colour variation between rock tones (non-indexed geometry: 3 verts per face). */
function tintFaces(g, tones, seed) {
  const rnd = mulberry32(seed);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  const cs = tones.map((t) => new THREE.Color(t));
  for (let f = 0; f < n; f += 3) {
    const y = (g.attributes.position.getY(f) + g.attributes.position.getY(f + 1) + g.attributes.position.getY(f + 2)) / 3;
    const c = cs[Math.min(cs.length - 1, Math.floor(rnd() * cs.length * 0.7 + (y > 0.2 ? 0 : 0.6)))];
    const k = 0.9 + rnd() * 0.2;
    for (let j = 0; j < 3; j++) { a[(f + j) * 3] = c.r * k; a[(f + j) * 3 + 1] = c.g * k; a[(f + j) * 3 + 2] = c.b * k; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

// ------------------------------------------------------------------ canvas textures

function stripeTex(a, b, n = 6, w = 256, h = 32) {
  return makeCanvasTexture(w, h, (ctx) => {
    ctx.fillStyle = a; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = b;
    const step = w / n;
    for (let i = -1; i <= n; i++) {
      ctx.beginPath(); ctx.moveTo(i * step, h); ctx.lineTo(i * step + step / 2, 0); ctx.lineTo(i * step + step, 0); ctx.lineTo(i * step + step / 2, h); ctx.fill();
    }
  });
}

function signTex(lines, style) {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    const warn = style === 'warning';
    ctx.fillStyle = warn ? '#efe6da' : '#e8b31c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = warn ? '#c8322a' : '#1e1a16';
    ctx.lineWidth = 18; ctx.strokeRect(12, 12, w - 24, h - 24);
    // weathering
    const rnd = mulberry32(lines.join('').length * 17);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = `rgba(${90 + rnd() * 60},${40 + rnd() * 30},20,${rnd() * 0.25})`;
      ctx.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 10, 1 + rnd() * 4);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const n = lines.length;
    lines.forEach((t, i) => {
      ctx.fillStyle = i === 0 ? (warn ? '#c8322a' : '#1e1a16') : '#1e1a16';
      ctx.font = `900 ${i === 0 ? 96 : 72}px Rubik, Arial Black, sans-serif`;
      ctx.fillText(t, w / 2, h * (i + 0.5) / n + (n > 1 ? (i === 0 ? 8 : -6) : 0), w - 60);
    });
  });
}

function chevronTex(dir) {
  return makeCanvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#1e1a16'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e8b31c';
    for (let i = 0; i < 3; i++) {
      const x = 40 + i * 70;
      ctx.beginPath();
      if (dir === 'right') { ctx.moveTo(x, 16); ctx.lineTo(x + 34, 16); ctx.lineTo(x + 70, h / 2); ctx.lineTo(x + 34, h - 16); ctx.lineTo(x, h - 16); ctx.lineTo(x + 36, h / 2); }
      else { ctx.moveTo(x + 70, 16); ctx.lineTo(x + 36, 16); ctx.lineTo(x, h / 2); ctx.lineTo(x + 36, h - 16); ctx.lineTo(x + 70, h - 16); ctx.lineTo(x + 34, h / 2); }
      ctx.fill();
    }
  });
}

function chainLinkTex() {
  return once('tex:chain', () => makeCanvasTexture(64, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(150,140,128,1)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(w, h); ctx.moveTo(w, 0); ctx.lineTo(0, h);
    ctx.moveTo(w / 2, -h / 2); ctx.lineTo(w * 1.5, h / 2); ctx.moveTo(-w / 2, h / 2); ctx.lineTo(w / 2, h * 1.5);
    ctx.stroke();
  }));
}

function iconTex(type) {
  return once(`tex:icon:${type}`, () => makeCanvasTexture(128, 128, (ctx, w) => {
    const col = { ammo: '#e8b31c', rocket: '#d8452a', mine: '#e07a1f', spikes: '#7e8b99', repair: '#4fbf3a', nitro: '#3a8fe8' }[type];
    ctx.fillStyle = '#211812'; ctx.fillRect(0, 0, w, w);
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(64, 64, 54, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff'; ctx.lineCap = 'round';
    if (type === 'ammo') {
      for (const x of [42, 64, 86]) { ctx.fillRect(x - 7, 50, 14, 38); ctx.beginPath(); ctx.arc(x, 50, 7, Math.PI, 0); ctx.fill(); }
    } else if (type === 'rocket') {
      ctx.beginPath(); ctx.moveTo(64, 18); ctx.lineTo(78, 44); ctx.lineTo(78, 92); ctx.lineTo(90, 108); ctx.lineTo(38, 108); ctx.lineTo(50, 92); ctx.lineTo(50, 44); ctx.closePath(); ctx.fill();
    } else if (type === 'mine') {
      ctx.lineWidth = 9;
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; ctx.beginPath(); ctx.moveTo(64, 64); ctx.lineTo(64 + Math.cos(a) * 42, 64 + Math.sin(a) * 42); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(64, 64, 26, 0, TAU); ctx.fill();
    } else if (type === 'spikes') { // shuriken with a centre hole
      ctx.beginPath();
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8 - Math.PI / 4, r = i % 2 ? 13 : 46; ctx.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
      ctx.closePath(); ctx.moveTo(73, 64); ctx.arc(64, 64, 9, 0, TAU, true); ctx.fill('evenodd');
    } else if (type === 'repair') {
      ctx.fillRect(52, 26, 24, 76); ctx.fillRect(26, 52, 76, 24);
    } else {
      ctx.beginPath(); ctx.moveTo(74, 16); ctx.lineTo(40, 70); ctx.lineTo(62, 70); ctx.lineTo(52, 112); ctx.lineTo(90, 54); ctx.lineTo(68, 54); ctx.closePath(); ctx.fill();
    }
  }));
}

// ------------------------------------------------------------------ barrier props

const tireGeo = () => once('geo:tire', () => {
  const g = new THREE.TorusGeometry(0.36, 0.15, 7, 14);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0.15, 0);
  return g;
});

/** Stacks of tyres. list: [{x, z, y?, rotY?, height?: 1..4, striped?}] */
export function createTireStacks(list) {
  const tires = [];
  for (const s of list) {
    const h = Math.max(1, Math.min(4, s.height || 3));
    for (let k = 0; k < h; k++) tires.push({ x: s.x + Math.sin(k * 2.1 + s.x) * 0.04, z: s.z + Math.cos(k * 1.7 + s.z) * 0.04, y: (s.y || 0) + k * 0.29, rotY: (s.rotY || 0) + k, paint: s.striped ? (k % 2 ? 'w' : 'r') : null });
  }
  const mat = once('mat:tire', () => std({ color: '#ffffff', roughness: 0.92 }));
  const dark = new THREE.Color(PALETTE.tire), red = new THREE.Color(PALETTE.red), white = new THREE.Color(PALETTE.white);
  const im = instanced(tireGeo(), mat, tires, (it, d, i, m) => m.setColorAt(i, it.paint === 'r' ? red : it.paint === 'w' ? white : dark));
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.name = 'tires';
  return im;
}

const JERSEY = [[-0.32, 0], [0.32, 0], [0.32, 0.1], [0.13, 0.32], [0.1, 0.84], [-0.1, 0.84], [-0.13, 0.32], [-0.32, 0.1]];
function jerseyGeo(y0, y1, grow = 0) {
  const shape = new THREE.Shape();
  const pts = JERSEY.filter(([, y]) => y >= y0 - 1e-6 && y <= y1 + 1e-6);
  // interpolate the outline at the cut heights
  const xAt = (y) => (y <= 0.1 ? 0.32 : y <= 0.32 ? 0.32 - (y - 0.1) / 0.22 * 0.19 : 0.13 - (y - 0.32) / 0.52 * 0.03);
  const outline = [[-xAt(y0), y0], [xAt(y0), y0], ...pts.filter(([x, y]) => x > 0 && y > y0 && y < y1), [xAt(y1), y1], [-xAt(y1), y1], ...pts.filter(([x, y]) => x < 0 && y > y0 && y < y1).sort((a, b) => b[1] - a[1])];
  outline.forEach(([x, y], i) => (i ? shape.lineTo(x * (1 + grow) + Math.sign(x) * grow * 0.2, y) : shape.moveTo(x * (1 + grow) + Math.sign(x) * grow * 0.2, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1.92, bevelEnabled: false });
  g.translate(0, 0, -0.96);
  return g;
}

/** Concrete jersey blocks (2 m long, along local +Z) with a red/white painted band. list: [{x, z, y?, rotY}] */
export function createJerseyBarriers(list) {
  const g = new THREE.Group();
  g.name = 'jersey';
  const body = once('geo:jersey', () => jerseyGeo(0, 0.84));
  const band = once('geo:jerseyBand', () => jerseyGeo(0.46, 0.8, 0.03));
  const mat = once('mat:concrete', () => std({ color: PALETTE.concrete, roughness: 0.93 }));
  const paint = once('mat:paint', () => std({ color: '#ffffff', roughness: 0.75 }));
  const red = new THREE.Color(PALETTE.red), white = new THREE.Color(PALETTE.white);
  const jitter = (it, d, i) => { d.rotation.y += Math.sin(i * 12.9898) * 0.03; };
  g.add(instanced(body, mat, list, jitter));
  const bm = instanced(band, paint, list, (it, d, i, m) => { jitter(it, d, i); m.setColorAt(i, i % 2 ? white : red); }, { cast: false });
  if (bm.instanceColor) bm.instanceColor.needsUpdate = true;
  g.add(bm);
  return g;
}

/** Faceted boulders. list: [{x, z, y?, scale, rotY, seed?}] */
export function createBoulders(list) {
  const g = new THREE.Group();
  g.name = 'boulders';
  const geos = once('geo:boulders', () => [11, 23, 37].map((s) => tintFaces(rockGeo(s, 1), [PALETTE.rockLight, PALETTE.rock, PALETTE.rockDark, '#b86a3e'], s)));
  const mat = vcMat('rock', { flatShading: true, roughness: 0.95 });
  for (let v = 0; v < 3; v++) {
    const sub = list.filter((it, i) => ((it.seed ?? i) % 3) === v);
    if (!sub.length) continue;
    g.add(instanced(geos[v], mat, sub, (it, d) => {
      const sc = it.scale || 1, sd = it.seed ?? 0;
      d.scale.set(sc * (0.9 + (sd % 7) * 0.05), sc * (0.8 + (sd % 5) * 0.08), sc * (0.85 + (sd % 3) * 0.12));
      d.position.y = (it.y || 0) + sc * 0.22;
    }));
  }
  return g;
}

/** Small stones scattered on the sand. list: [{x, z, y?, scale, rotY}] */
export function createPebbles(list) {
  const geo = once('geo:pebble', () => tintFaces(rockGeo(5, 0, 0.55), [PALETTE.sandDark, PALETTE.rockDark, '#8a5a40', PALETTE.rock], 5));
  const im = instanced(geo, vcMat('rock', { flatShading: true, roughness: 0.95 }), list, (it, d) => {
    d.scale.setScalar((it.scale || 1) * 0.28);
    d.position.y = (it.y || 0) + 0.04;
  }, { cast: false });
  im.name = 'pebbles';
  return im;
}

/** Saguaro-like cacti. list: [{x, z, y?, scale, rotY}] */
export function createCacti(list) {
  const geo = once('geo:cactus', () => {
    const green = new THREE.Color('#6a7d3e'), dk = new THREE.Color('#566a32');
    const trunk = new THREE.CylinderGeometry(0.2, 0.24, 2.6, 8);
    const cap = new THREE.SphereGeometry(0.2, 8, 4, 0, TAU, 0, Math.PI / 2);
    const armH = new THREE.CylinderGeometry(0.13, 0.13, 0.55, 7);
    const armV = new THREE.CylinderGeometry(0.13, 0.14, 0.9, 7);
    const armCap = new THREE.SphereGeometry(0.13, 7, 3, 0, TAU, 0, Math.PI / 2);
    return merge([
      part(trunk, green, M(0, 1.3, 0)), part(cap, green, M(0, 2.6, 0)),
      part(armH, dk, M(0.36, 1.25, 0, 0, 0, Math.PI / 2)), part(armV, green, M(0.62, 1.65, 0)), part(armCap, green, M(0.62, 2.1, 0)),
      part(armH, dk, M(-0.32, 1.6, 0, 0, 0, Math.PI / 2, 0.8)), part(armV, green, M(-0.56, 1.9, 0, 0, 0, 0, 1, 0.7, 1)), part(armCap, green, M(-0.56, 2.22, 0)),
    ]);
  });
  const im = instanced(geo, vcMat('plant', { flatShading: true, roughness: 0.85 }), list);
  im.name = 'cacti';
  return im;
}

/** Dry tumble bushes. list: [{x, z, y?, scale, rotY}] */
export function createDryBushes(list) {
  const geo = once('geo:bush', () => {
    const rnd = mulberry32(77), parts = [];
    const twig = new THREE.ConeGeometry(0.05, 0.9, 4);
    twig.translate(0, 0.45, 0);
    for (let i = 0; i < 14; i++) {
      const a = rnd() * TAU, tilt = 0.4 + rnd() * 0.9;
      parts.push(part(twig, i % 3 ? '#8a6a3a' : '#6e5030', M(0, 0, 0, Math.cos(a) * tilt, 0, Math.sin(a) * tilt, 0.7 + rnd() * 0.6)));
    }
    parts.push(part(new THREE.IcosahedronGeometry(0.42, 0), '#7a5a32', M(0, 0.3, 0, 0, 0, 0, 1, 0.65, 1)));
    return merge(parts);
  });
  const im = instanced(geo, vcMat('plant', { flatShading: true, roughness: 0.85 }), list);
  im.name = 'bushes';
  return im;
}

/** Low-poly broadleaf trees (~6 m): trunk + three faceted crowns. list: [{x, z, y?, scale?, rotY}] */
export function createTrees(list) {
  const geo = once('geo:tree', () => {
    const trunk = new THREE.CylinderGeometry(0.18, 0.3, 2.6, 7);
    const crown = new THREE.IcosahedronGeometry(1.6, 0);
    return merge([
      part(trunk, '#6b4a2e', M(0, 1.3, 0)),
      part(crown, '#4f7a34', M(0, 3.6, 0, 0, 0, 0, 1.25, 1.05, 1.25)),
      part(crown, '#5d8a3c', M(0.7, 4.4, 0.3, 0.4, 0.8, 0, 0.8)),
      part(crown, '#466e2e', M(-0.6, 4.6, -0.4, 0.9, 0.2, 0, 0.75)),
    ]);
  });
  const im = instanced(geo, vcMat('plant', { flatShading: true, roughness: 0.85 }), list);
  im.name = 'trees';
  return im;
}

/** Desert palms (~8 m): slightly bent ringed trunk + drooping fronds. list: [{x, z, y?, scale?, rotY}] */
export function createPalms(list) {
  const geo = once('geo:palm', () => {
    const parts = [];
    for (let i = 0; i < 7; i++) { // trunk rings leaning toward +x
      const y = 0.55 + i * 1.05, lean = (y / 7.5) ** 2 * 0.9;
      parts.push(part(new THREE.CylinderGeometry(0.2 - i * 0.012, 0.25 - i * 0.012, 1.0, 7), i % 2 ? '#8a6a44' : '#7a5c3a', M(lean, y, 0, 0, 0, -0.06 - i * 0.015)));
    }
    const frond = new THREE.ConeGeometry(0.42, 3.4, 4, 1);
    frond.translate(0, 1.7, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      parts.push(part(frond, i % 2 ? '#4f8a34' : '#3f7a2a', M(0.9, 7.6, 0, Math.sin(a) * 1.9, 0, -Math.cos(a) * 1.9, 1, 1, 0.35)));
    }
    return merge(parts);
  });
  const im = instanced(geo, vcMat('plant', { flatShading: true, roughness: 0.85 }), list);
  im.name = 'palms';
  return im;
}

/** Street lamps (~7 m): dark pole with an arm toward local +x and a glowing head. list: [{x, z, y?, rotY}] */
export function createStreetLamps(list) {
  const g = new THREE.Group();
  g.name = 'lamps';
  const pole = once('geo:lampPole', () => merge([
    part(new THREE.CylinderGeometry(0.12, 0.17, 7.2, 6), '#2c2a35', M(0, 3.6, 0)),
    part(new THREE.BoxGeometry(2.6, 0.16, 0.16), '#2c2a35', M(1.3, 7.1, 0)),
  ]));
  const head = once('geo:lampHead', () => { const b = new THREE.BoxGeometry(1.1, 0.18, 0.45); b.translate(2.5, 6.95, 0); return b; });
  const glow = once('mat:lampGlow', () => new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1d6').multiplyScalar(2.4), toneMapped: false }));
  g.add(instanced(pole, vcMat('metal', { roughness: 0.5, metalness: 0.6 }), list));
  g.add(instanced(head, glow, list, null, { cast: false, receive: false }));
  return g;
}

// ------------------------------------------------------------------ signs / fences / start

const woodMat = () => once('mat:wood', () => std({ color: PALETTE.wood, roughness: 0.9 }));
const rustMat = () => once('mat:rust', () => std({ color: PALETTE.rust, roughness: 0.8, metalness: 0.35 }));

/** Board sign on two posts, e.g. ['ОБРЫВ!', 'ОПАСНО']. Faces local +Z. */
export function createSign(lines, { width = 2.6, height = 1.3, style = 'warning' } = {}) {
  const g = new THREE.Group();
  g.name = 'sign';
  const tex = signTex(lines, style);
  const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.06), [rustMat(), rustMat(), rustMat(), rustMat(), std({ map: tex, roughness: 0.8 }), rustMat()]);
  board.position.y = 1.0 + height / 2;
  board.rotation.x = -0.12;
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.0 + height, 0.12), woodMat());
    post.position.set(sx * (width / 2 - 0.25), (1.0 + height) / 2, -0.08);
    post.castShadow = true;
    g.add(post);
  }
  board.castShadow = board.receiveShadow = true;
  g.add(board);
  return g;
}

/** Corner chevron board on one post; dir = direction of the turn. Faces local +Z. */
export function createChevronSign(dir = 'left') {
  const g = new THREE.Group();
  g.name = 'chevron';
  const tex = once(`tex:chev:${dir}`, () => chevronTex(dir));
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.9, 0.05), [rustMat(), rustMat(), rustMat(), rustMat(), std({ map: tex, roughness: 0.7 }), rustMat()]);
  board.position.y = 1.35;
  board.rotation.x = -0.18;
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.4, 0.1), rustMat());
  post.position.set(0, 0.7, -0.06);
  board.castShadow = post.castShadow = true;
  g.add(board, post);
  return g;
}

/** Chain-link fence along a world-space polyline [[x,z]...]. */
export function createFence(points, { height = 1.8 } = {}) {
  const g = new THREE.Group();
  g.name = 'fence';
  const pos = [], uv = [], idx = [];
  let s = 0;
  const posts = [];
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i];
    if (i) s += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
    pos.push(x, 0.05, z, x, height, z);
    uv.push(s / 1.2, 0, s / 1.2, height / 1.2);
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    posts.push({ x, z });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, once('mat:chain', () => std({ map: chainLinkTex(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.5, color: '#b0a090' })));
  mesh.castShadow = true;
  g.add(mesh);
  const postGeo = once('geo:fencePost', () => { const p = new THREE.CylinderGeometry(0.05, 0.05, 1, 6); p.translate(0, 0.5, 0); return p; });
  g.add(instanced(postGeo, rustMat(), posts, (it, d) => d.scale.set(1, height + 0.1, 1)));
  // top rail
  const rail = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i];
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(bx - ax, bz - az)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    m.setPosition((ax + bx) / 2, height, (az + bz) / 2);
    rail.push(part(new THREE.CylinderGeometry(0.035, 0.035, Math.hypot(bx - ax, bz - az), 5), '#7a5a48', m));
  }
  if (rail.length) g.add(new THREE.Mesh(merge(rail), vcMat('metal', { roughness: 0.7, metalness: 0.4 })));
  return g;
}

/** Red/white boom gate; bar extends along local +X from the post at the origin. */
export function createBoomBarrier({ length = 6 } = {}) {
  const g = new THREE.Group();
  g.name = 'boom';
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, 0.4), std({ color: PALETTE.hazardYellow, roughness: 0.7 }));
  post.position.y = 0.55;
  const tex = once('tex:boom', () => { const t = stripeTex(PALETTE.red, PALETTE.white, 8, 256, 16); return t; });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(length, 0.14, 0.14), std({ map: tex, roughness: 0.7 }));
  bar.position.set(length / 2, 1.0, 0);
  const weight = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.35, 0.3), std({ color: PALETTE.steelDark, roughness: 0.8 }));
  weight.position.set(-0.45, 1.0, 0);
  for (const m of [post, bar, weight]) { m.castShadow = true; g.add(m); }
  return g;
}

/** Start/finish gantry spanning the road (across = local X), checker beam, hazard pillars, flags. */
export function createStartGantry(width = 16) {
  const g = new THREE.Group();
  g.name = 'start-gantry';
  const half = width / 2 + 1.6, H = 6.2;
  const hz = once('tex:hz', () => stripeTex(PALETTE.hazardYellow, PALETTE.hazardBlack, 4, 128, 64));
  const pillarMat = std({ map: hz, roughness: 0.75, metalness: 0.2 });
  for (const sx of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.8, H, 0.8), pillarMat);
    p.position.set(sx * half, H / 2, 0);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 1.4), std({ color: PALETTE.concreteDark }));
    base.position.set(sx * half, 0.25, 0);
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 5), rustMat());
    flagPole.position.set(sx * half, H + 1.1, 0);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.7), std({ color: sx > 0 ? '#c8322a' : '#e8b31c', side: THREE.DoubleSide, roughness: 0.9 }));
    flag.position.set(sx * half + 0.6, H + 1.8, 0);
    flag.rotation.y = 0.35;
    for (const m of [p, base, flagPole, flag]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
  }
  const checker = once('tex:gantryChecker', () => makeCanvasTexture(512, 64, (ctx, w, h) => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 16; x++) { ctx.fillStyle = (x + y) % 2 ? '#111' : '#eee'; ctx.fillRect(x * w / 16, y * h / 2, w / 16, h / 2); }
  }));
  const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.8, 1.1, 1.0), std({ map: checker, roughness: 0.8 }));
  beam.position.y = H - 0.3;
  beam.castShadow = true;
  g.add(beam);
  // lamps under the beam (emissive, bloom)
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.2, 1.2) });
  for (let i = -2; i <= 2; i++) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), lampMat);
    l.position.set(i * half * 0.38, H - 0.9, 0);
    g.add(l);
  }
  return g;
}

// ------------------------------------------------------------------ barrels, crates, pickups, weapons

/** Explosive barrel size (model origin = centre of the cylinder). */
export const BARREL = { radius: 0.42, halfHeight: 0.58 };

const barrelGeo = (centered) => once(`geo:barrel:${centered}`, () => {
  const R = BARREL.radius, H = BARREL.halfHeight * 2;
  const body = new THREE.CylinderGeometry(R, R, H, 14);
  const rib = new THREE.TorusGeometry(R + 0.01, 0.025, 4, 14);
  const band = new THREE.CylinderGeometry(R + 0.008, R + 0.008, 0.2, 14, 1, true);
  const top = new THREE.CylinderGeometry(R * 0.92, R * 0.92, 0.02, 14);
  const y0 = centered ? 0 : H / 2;
  return merge([
    part(body, '#ffffff', M(0, y0, 0)),
    part(rib, '#bbbbbb', M(0, y0 + H * 0.27, 0, Math.PI / 2)), part(rib, '#bbbbbb', M(0, y0 - H * 0.27, 0, Math.PI / 2)),
    part(band, PALETTE.hazardYellow, M(0, y0, 0)),
    part(top, '#999999', M(0, y0 + H / 2 + 0.005, 0)),
  ]);
});

/** Explosive red barrel (origin = centre). */
export function createBarrelModel() {
  const mat = once('mat:barrel', () => std({ vertexColors: true, color: '#b8321f', roughness: 0.55, metalness: 0.3 }));
  const m = new THREE.Mesh(barrelGeo(true), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = 'barrel';
  return m;
}

/** Charred barrel pieces for physics: [{mesh, halfExtents}]. */
export function createBarrelDebris() {
  const mat = once('mat:charred', () => std({ color: '#2b1d16', roughness: 1, metalness: 0.2, side: THREE.DoubleSide }));
  const R = BARREL.radius;
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.05, 12), mat);
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.9, 0.8, 10, 1, true, 0, 2.4), mat);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.05, 4, 12), mat);
  ring.rotation.x = Math.PI / 2;
  const ringG = new THREE.Group(); ringG.add(ring);
  return [
    { mesh: lid, halfExtents: new THREE.Vector3(R * 0.8, 0.04, R * 0.8) },
    { mesh: shell, halfExtents: new THREE.Vector3(R * 0.6, 0.4, R * 0.6) },
    { mesh: ringG, halfExtents: new THREE.Vector3(R * 0.8, 0.06, R * 0.8) },
  ].map((p) => { p.mesh.traverse((o) => { o.castShadow = true; }); return p; });
}

/** Floating pickup crate with a coloured icon ('rocket'|'mine'|'spikes'|'ammo'|'repair'|'nitro'); origin = crate centre. */
export function createPickupCrate(type) {
  const g = new THREE.Group();
  g.name = `pickup-${type}`;
  const geo = once('geo:pickupCrate', () => {
    const s = 1.0, f = 0.12, frame = '#3a2c22', parts = [part(new THREE.BoxGeometry(s - 0.04, s - 0.04, s - 0.04), '#8a6440')];
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) parts.push(part(new THREE.BoxGeometry(f, s, f), frame, M(x * (s / 2 - f / 2), 0, z * (s / 2 - f / 2))));
    for (const y of [-1, 1]) for (const [x, z, w, d] of [[0, 1, s, f], [0, -1, s, f], [1, 0, f, s], [-1, 0, f, s]]) parts.push(part(new THREE.BoxGeometry(w, f, d), frame, M(x * (s / 2 - f / 2), y * (s / 2 - f / 2), z * (s / 2 - f / 2))));
    return merge(parts);
  });
  const crate = new THREE.Mesh(geo, vcMat('crate', { roughness: 0.8 }));
  crate.castShadow = true;
  const icon = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78), new THREE.MeshStandardMaterial({ map: iconTex(type), emissive: '#ffffff', emissiveMap: iconTex(type), emissiveIntensity: 0.55, roughness: 0.6 }));
  icon.rotation.x = -Math.PI / 2;
  icon.position.y = 0.505;
  const side = icon.clone();
  side.rotation.set(0, 0, 0);
  side.position.set(0, 0, 0.505);
  const glowCol = { ammo: [3, 2.2, 0.5], rocket: [3, 0.9, 0.4], mine: [3, 1.4, 0.3], spikes: [1.6, 1.9, 2.4], repair: [0.8, 3, 0.6], nitro: [0.6, 1.6, 3.4] }[type];
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(...glowCol), transparent: true, opacity: 0.6, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.name = 'pickup-ring';
  g.add(crate, icon, side, ring);
  return g;
}

/** Homing rocket, nose toward local +Z (use lookAt), length ~1.1 m. */
export function createRocketModel() {
  const g = new THREE.Group();
  g.name = 'rocket';
  const geo = once('geo:rocket', () => {
    const body = new THREE.CylinderGeometry(0.09, 0.09, 0.8, 8);
    const nose = new THREE.ConeGeometry(0.09, 0.24, 8);
    const fin = new THREE.BoxGeometry(0.02, 0.2, 0.18);
    const parts = [part(body, '#d8d0c0', M(0, 0, 0, Math.PI / 2)), part(nose, '#c8322a', M(0, 0, 0.52, Math.PI / 2))];
    for (let i = 0; i < 4; i++) parts.push(part(fin, '#3a302b', M(0, 0, -0.32, 0, 0, i * Math.PI / 2).multiply(M(0, 0.12, 0))));
    return merge(parts);
  });
  const m = new THREE.Mesh(geo, vcMat('rocket', { roughness: 0.5, metalness: 0.3 }));
  m.castShadow = true;
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 4, 1.2) }));
  flame.scale.set(1, 1, 2.2);
  flame.position.z = -0.55;
  g.add(m, flame);
  return g;
}

let _mineId = 0;
/** Land mine: {group, light}; light is the blinking emissive bulb (unique name for cloning lookups). */
export function createMineModel() {
  const group = new THREE.Group();
  group.name = 'mine';
  const geo = once('geo:mine', () => {
    const parts = [
      part(new THREE.CylinderGeometry(0.44, 0.5, 0.12, 14), '#4a4a30', M(0, 0.06, 0)),
      part(new THREE.SphereGeometry(0.3, 12, 5, 0, TAU, 0, Math.PI / 2), '#5a5a3a', M(0, 0.12, 0, 0, 0, 0, 1, 0.45, 1)),
    ];
    for (let i = 0; i < 6; i++) { const a = i * TAU / 6; parts.push(part(new THREE.ConeGeometry(0.04, 0.16, 5), '#2a2a20', M(Math.cos(a) * 0.36, 0.17, Math.sin(a) * 0.36))); }
    return merge(parts);
  });
  const body = new THREE.Mesh(geo, vcMat('mine', { roughness: 0.75, metalness: 0.3 }));
  body.castShadow = true;
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.6, 0.3) }));
  light.position.y = 0.27;
  light.name = `mine-light-${_mineId++}`;
  group.add(body, light);
  return { group, light };
}

/** Spikes: three flat four-pointed shurikens lying across local X (~2 m strip); origin on the ground. */
export function createSpikesModel() {
  const geo = once('geo:spikes', () => {
    const star = new THREE.Shape();
    for (let i = 0; i < 8; i++) { const a = i * TAU / 8, r = i % 2 ? 0.09 : 0.32; i ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(r, 0); }
    star.closePath();
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.045, 0, TAU, true);
    star.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(star, { depth: 0.035, bevelEnabled: false, curveSegments: 8 });
    const parts = [[-0.8, 0.3, 0.12, 0.1], [0, 1.1, -0.1, -0.15], [0.8, 2.0, 0.08, 0.12]]
      .map(([x, ry, z, tilt]) => part(g, '#7d858d', M(x, 0.06, z, -Math.PI / 2 + tilt, 0, ry)));
    return merge(parts);
  });
  const m = new THREE.Mesh(geo, vcMat('spikes', { roughness: 0.35, metalness: 0.75 }));
  m.castShadow = true;
  m.name = 'spikes';
  return m;
}

/** Ring of dirt clods / stones around a crater (one draw call). */
export function createCraterRim(seed = 1, radius = 3) {
  const rnd = mulberry32(seed * 7919 + 13);
  const base = once('geo:clod', () => new THREE.DodecahedronGeometry(1, 0));
  const parts = [];
  const n = 30 + Math.floor(radius * 7);
  for (let i = 0; i < n; i++) {
    const far = i % 3 === 0; // every third clod is a small one thrown further out
    const a = rnd() * TAU, r = radius * (far ? 1.15 + rnd() * 0.7 : 0.82 + rnd() * 0.35), s = far ? 0.06 + rnd() * 0.12 : 0.12 + rnd() * 0.3;
    const c = rnd() < 0.4 ? '#2e2018' : rnd() < 0.5 ? PALETTE.sandDark : PALETTE.rockDark;
    parts.push(part(base, c, M(Math.cos(a) * r, s * 0.4, Math.sin(a) * r, rnd() * 3, rnd() * 3, rnd() * 3, s, s * 0.7, s)));
  }
  const m = new THREE.Mesh(merge(parts), vcMat('rock', { flatShading: true, roughness: 0.95 }));
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = 'crater-rim';
  return m;
}

/** Rusty abandoned car hulk (decor, one draw call). */
export function createCarHulk(seed = 1) {
  const rnd = mulberry32(seed + 101);
  const rust = ['#7a3a1e', '#8a4a26', '#5c2a16', '#6e4a30'];
  const c = () => rust[Math.floor(rnd() * rust.length)];
  const parts = [
    part(new THREE.BoxGeometry(1.9, 0.5, 4.0), c(), M(0, 0.45, 0)),
    part(new THREE.BoxGeometry(1.7, 0.6, 1.6), c(), M(0, 0.95, -0.3 + rnd() * 0.4, 0, 0, (rnd() - 0.5) * 0.1)),
    part(new THREE.BoxGeometry(1.75, 0.12, 1.2), c(), M(0, 0.76, 1.35, -0.12 - rnd() * 0.3, 0, 0)),
  ];
  const wheel = new THREE.CylinderGeometry(0.4, 0.4, 0.3, 10);
  for (const [x, z] of [[0.95, 1.3], [-0.95, 1.3], [0.95, -1.3], [-0.95, -1.3]]) if (rnd() > 0.35) parts.push(part(wheel, '#201a16', M(x, 0.35, z, 0, 0, Math.PI / 2)));
  if (rnd() > 0.4) parts.push(part(wheel, '#201a16', M(2.0, 0.15, 0.5, 0, 0, 0)));
  const m = new THREE.Mesh(merge(parts), vcMat('hulk', { roughness: 0.85, metalness: 0.35, flatShading: true }));
  m.rotation.z = (rnd() - 0.5) * 0.12;
  m.castShadow = true;
  m.receiveShadow = true;
  const g = new THREE.Group();
  g.name = 'car-hulk';
  g.add(m);
  return g;
}

/** Decor oil drums (standing or lying). list: [{x, z, y?, rotY}] */
export function createDecorBarrels(list) {
  const cols = ['#8a3f1f', '#3d5a6c', '#a8321f', '#b8902a', '#5c4a3a'].map((h) => new THREE.Color(h));
  const mat = once('mat:decorBarrel', () => std({ vertexColors: true, color: '#ffffff', roughness: 0.7, metalness: 0.3 }));
  const im = instanced(barrelGeo(false), mat, list, (it, d, i, m) => {
    if (i % 5 === 3) { d.rotation.set(Math.PI / 2, it.rotY || 0, 0, 'YXZ'); d.position.y = (it.y || 0) + BARREL.radius; d.position.z -= BARREL.halfHeight; }
    m.setColorAt(i, cols[i % cols.length]);
  });
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.name = 'decor-barrels';
  return im;
}

/** Wooden crates (some stacked). list: [{x, z, y?, rotY}] */
export function createCrates(list) {
  const geo = once('geo:crate', () => {
    const s = 1.1, f = 0.1, frame = '#5a3e26', parts = [part(new THREE.BoxGeometry(s - 0.02, s - 0.02, s - 0.02), '#9a7448', M(0, s / 2, 0))];
    for (const y of [0.05, s - 0.05]) for (const [x, z, w, d] of [[0, 1, s, f], [0, -1, s, f], [1, 0, f, s], [-1, 0, f, s]]) parts.push(part(new THREE.BoxGeometry(w, f, d), frame, M(x * (s / 2 - f / 2), y, z * (s / 2 - f / 2))));
    parts.push(part(new THREE.BoxGeometry(f, s * 1.3, 0.02), frame, M(0, s / 2, s / 2, 0, 0, Math.PI / 4)));
    return merge(parts);
  });
  const all = [];
  list.forEach((it, i) => {
    all.push(it);
    if (i % 3 === 0) all.push({ ...it, y: (it.y || 0) + 1.08, rotY: (it.rotY || 0) + 0.4 });
  });
  const im = instanced(geo, vcMat('crate', { roughness: 0.8 }), all);
  im.name = 'crates';
  return im;
}
