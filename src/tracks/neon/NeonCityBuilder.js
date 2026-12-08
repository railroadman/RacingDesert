// Builds the night neon city around src/tracks/neon/track.json: wet asphalt road with lane lines, sidewalks,
// concrete barrier blocks with neon edge strips, street lamps, start gantry, jump ramp, a cross-street overpass,
// instanced skyscrapers with lit windows and neon signs. Same interface as TrackBuilder.
import * as THREE from 'three';
import { wrap01 } from '../../track/Track.js';
import { mulberry32, makeCanvasTexture, fillPixels, fbm, clamp255 } from '../../gfx/canvasTex.js';
import { makeCheckerTexture } from '../../world/props/textures.js';
import { addTrackColliders, BARRIER_OFFSET } from '../../track/colliders.js';
import { placeBuildings, poleSpots } from './layout.js';
import { addPlacedProps } from '../../track/placedProps.js';

const NEON = { magenta: '#ff2bd6', cyan: '#22e6ff', amber: '#ffb02e' };
const ROAD_GLOW = '#c4c6d4';
const EDGE_COLORS = [NEON.magenta, NEON.cyan, NEON.amber];
const SIGN_COLORS = [NEON.magenta, NEON.cyan, NEON.amber, '#7cff4f', '#ff3b3b'];

/** Unlit glowing material: colour pushed above 1 so bloom picks it up. */
function glow(hex, boost = 2.2, extra = {}) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(boost), toneMapped: false, ...extra });
}

function asphaltTexture() {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    fillPixels(ctx, w, h, (x, y) => {
      const n = fbm(x / 30, y / 30, { octaves: 4, seed: 5, period: 512 / 30 });
      const g = 38 + n * 22 + (Math.random() - 0.5) * 16;
      return [clamp255(g), clamp255(g), clamp255(g * 1.08)];
    });
  }, { repeat: [1 / 10, 1 / 10] });
}

/** Dashed lane line: 3 m dash, 3 m gap along v (metres). */
function dashTexture() {
  return makeCanvasTexture(16, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f2f2ea';
    ctx.fillRect(0, 0, w, h / 2);
  }, { repeat: [1, 1 / 6] });
}

/** Dark tread plate with glowing cyan chevrons; canvas bottom = take-off edge. */
function rampTexture() {
  return makeCanvasTexture(256, 256, (cx, w, h) => {
    cx.fillStyle = '#16141f'; cx.fillRect(0, 0, w, h);
    cx.strokeStyle = '#2b2838'; cx.lineWidth = 2;
    for (let y = 4; y < h; y += 10) for (let x = 4; x < w; x += 10) { cx.beginPath(); cx.moveTo(x, y); cx.lineTo(x + 4, y + 3); cx.stroke(); }
    cx.strokeStyle = NEON.cyan; cx.lineWidth = 12;
    for (const x of [w * 0.25, w * 0.75]) for (const y of [h * 0.2, h * 0.5]) {
      cx.beginPath(); cx.moveTo(x - 26, y); cx.lineTo(x, y + 24); cx.lineTo(x + 26, y); cx.stroke();
    }
    cx.fillStyle = NEON.magenta; cx.fillRect(0, h - 18, w, 18);
  }, { mipmaps: true });
}

/** Soft round light pool (white centre fading to transparent) for additive lamp light on the road. */
function poolTexture() {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}

/** Window grid, 8x8 cells: [diffuse (frames + dark glass), emissive (lit windows only)]. Texel (0,0) is frame. */
function windowTextures() {
  const rnd = mulberry32(99);
  const cells = [];
  for (let i = 0; i < 64; i++) {
    const lit = rnd() < 0.38, c = rnd();
    cells.push(lit ? (c < 0.55 ? '#ffd28a' : c < 0.8 ? '#bfe6ff' : c < 0.9 ? '#ff7ad9' : '#7affe9') : null);
  }
  const draw = (emissive) => (ctx, w, h) => {
    const cw = w / 8, ch = h / 8;
    ctx.fillStyle = emissive ? '#000000' : '#1b1924'; ctx.fillRect(0, 0, w, h);
    cells.forEach((col, i) => {
      const x = (i % 8) * cw, y = Math.floor(i / 8) * ch;
      if (emissive) { if (col) { ctx.fillStyle = col; ctx.fillRect(x + 6, y + 6, cw - 12, ch - 10); } }
      else { ctx.fillStyle = col ? '#3a3440' : '#0d1220'; ctx.fillRect(x + 6, y + 6, cw - 12, ch - 10); }
    });
  };
  return [makeCanvasTexture(256, 256, draw(false)), makeCanvasTexture(256, 256, draw(true))];
}

export class NeonCityBuilder {
  /**
   * @param {import('../../track/Track.js').Track} track
   * @param {import('../../physics/Physics.js').Physics} physics
   * @param {import('../../world/TrackMemory.js').TrackMemory} memory
   */
  constructor(track, physics, memory) {
    this.track = track;
    this.physics = physics;
    this.memory = memory;
    this.group = new THREE.Group();
    this.group.name = 'neon-track';
    this.animated = [];
    this.flareAnchors = [];
    this.smokeAnchors = [];
    this.rng = mulberry32(2024);
    this.heightAt = () => 0;
    this.propObstacles = []; // placed props on the road (editor-made tracks), for the AI
  }

  build() {
    addTrackColliders(this.track, this.physics);
    this._road();
    this._barriers();
    this._startLine();
    this._ramp();
    this._overpass();
    this._edgeNeon();
    if (this.track.data.meta?.editor) addPlacedProps(this); // editor-made: only what the author placed
    else { this._poles(); this._buildings(); }
    return this.group;
  }

  update(dt) { for (const a of this.animated) a.update(dt); }

  // ---------- helpers ----------
  _secs(type) { return this.track.sections.filter((s) => s.type === type); }
  _mid(sec) { return wrap01(sec.from + wrap01(sec.to - sec.from) / 2); }

  /** Flat ribbon along samples [i0, i1] between lateral offsets offA..offB; uv in metres (x = offset, y = arc). */
  _ribbon(i0, i1, offA, offB, y, cols = 2) {
    const t = this.track, N = t.N;
    const pos = [], uv = [], idx = [];
    let s = 0;
    for (let i = i0; i <= i1; i++) {
      const k = i % N, rx = -t.tz[k], rz = t.tx[k];
      if (i > i0) s += t.ds;
      for (let c = 0; c <= cols; c++) {
        const off = offA + (offB - offA) * c / cols;
        pos.push(t.px[k] + rx * off, y, t.pz[k] + rz * off);
        uv.push(off, s);
      }
    }
    const rows = i1 - i0 + 1, flip = offB < offA;
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
      if (flip) idx.push(a, d, b, b, d, e); else idx.push(a, b, d, b, e, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const n = new Float32Array(pos.length);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    return g;
  }

  // ---------- road ----------
  _road() {
    const N = this.track.N;
    // faint cool self-light (white LED street lamps): the whole street reads as lamp-lit while the city floor beyond stays night-dark
    const asphalt = asphaltTexture();
    const road = new THREE.MeshStandardMaterial({
      map: asphalt, roughness: 0.45, metalness: 0.15, emissive: ROAD_GLOW, emissiveMap: asphalt, emissiveIntensity: 0.85,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    });
    this.memory.patch(road);
    const m = new THREE.Mesh(this._ribbon(0, N, -(BARRIER_OFFSET + 0.4), BARRIER_OFFSET + 0.4, 0.02, 6), road);
    m.receiveShadow = true;
    m.name = 'road-asphalt';
    this.group.add(m);

    const lineMat = (map) => new THREE.MeshStandardMaterial({
      color: '#d8d8d0', map, transparent: !!map, roughness: 0.6, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6,
    });
    const dash = new THREE.Mesh(this._ribbon(0, N, -0.15, 0.15, 0.03), lineMat(dashTexture()));
    dash.name = 'lane-dash';
    this.group.add(dash);
    const edge = lineMat(null);
    for (const side of [-1, 1]) {
      const e = new THREE.Mesh(this._ribbon(0, N, side * 7.3, side * 7.55, 0.03), edge);
      e.name = 'lane-edge';
      this.group.add(e);
    }
    // raised sidewalks beyond the barriers
    const walk = new THREE.MeshStandardMaterial({ color: '#2a2733', roughness: 0.8, map: asphalt, emissive: ROAD_GLOW, emissiveMap: asphalt, emissiveIntensity: 0.45 });
    this.memory.patch(walk);
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(this._ribbon(0, N, side * (BARRIER_OFFSET + 0.4), side * (BARRIER_OFFSET + 6), 0.1), walk);
      w.receiveShadow = true;
      w.name = 'sidewalk';
      this.group.add(w);
    }
  }

  // ---------- barriers: low concrete blocks (colliders come from addTrackColliders) ----------
  _barriers() {
    const t = this.track, spots = [];
    for (const b of t.data.barriers) {
      const span = wrap01(b.to - b.from) * t.length;
      for (const side of [-1, 1]) {
        for (let s = 0; s < span; s += 2.05) {
          const u = b.from + (s + 1) / t.length, p = t.pointAt(u, side * (BARRIER_OFFSET + 0.5));
          spots.push([p.x, p.z, t.headingAt(u)]);
        }
      }
    }
    const geo = new THREE.BoxGeometry(0.7, 0.85, 1.95);
    geo.translate(0, 0.425, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#4a4652', roughness: 0.85 }), spots.length);
    const o = new THREE.Object3D();
    spots.forEach(([x, z, r], i) => { o.position.set(x, 0, z); o.rotation.set(0, r, 0); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'barrier-blocks';
    this.group.add(mesh);
  }

  // ---------- start line + gantry ----------
  _startLine() {
    const t = this.track, u = t.startU, f = t.frame(u);
    const holder = new THREE.Group();
    const line = new THREE.Mesh(new THREE.PlaneGeometry(2 * BARRIER_OFFSET, 2.2),
      new THREE.MeshStandardMaterial({ map: makeCheckerTexture(16, 2), roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.04;
    line.receiveShadow = true;
    holder.add(line);
    const steel = new THREE.MeshStandardMaterial({ color: '#25222e', roughness: 0.5, metalness: 0.6 });
    const span = 2 * (BARRIER_OFFSET + 1.4);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, 7, 0.7), steel);
      post.position.set(sx * span / 2, 3.5, 0);
      post.castShadow = true;
      holder.add(post);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 6.6, 0.12), glow(NEON.cyan));
      strip.position.set(sx * (span / 2 - 0.4), 3.4, 0);
      holder.add(strip);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.7, 1.4, 0.9), steel);
    beam.position.y = 7.2;
    beam.castShadow = true;
    holder.add(beam);
    for (const y of [6.45, 7.95]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(span + 0.7, 0.12, 0.95), glow(NEON.magenta));
      s.position.y = y;
      holder.add(s);
    }
    holder.position.set(f.x, 0, f.z);
    holder.rotation.y = Math.atan2(f.tx, f.tz);
    holder.name = 'start-gantry';
    this.group.add(holder);
  }

  // ---------- ramp ----------
  _ramp() {
    const t = this.track;
    for (const r of t.data.ramps) {
      const f = t.frame(r.u), L = r.length, H = r.height;
      const g = new THREE.Group();
      const tex = rampTexture();
      const deckMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.9, roughness: 0.5, metalness: 0.5 });
      const ang = Math.atan2(H, L), len = Math.hypot(L, H);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(r.width, 0.08, len), deckMat);
      deck.position.set(0, H / 2, L / 2);
      deck.rotation.x = -ang;
      deck.castShadow = deck.receiveShadow = true;
      g.add(deck);
      const dark = new THREE.MeshStandardMaterial({ color: '#15131c', roughness: 0.7, metalness: 0.4 });
      const back = new THREE.Mesh(new THREE.BoxGeometry(r.width, H, 0.15), dark);
      back.position.set(0, H / 2, L - 0.07);
      g.add(back);
      for (const sx of [-1, 1]) {
        const side = new THREE.Mesh(new THREE.BoxGeometry(0.12, H * 0.9, L * 0.9), dark);
        side.position.set(sx * (r.width / 2 - 0.06), H * 0.45, L * 0.55);
        g.add(side);
        const edge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, len), glow(NEON.amber));
        edge.position.set(sx * (r.width / 2 - 0.06), H / 2 + 0.06, L / 2);
        edge.rotation.x = -ang;
        g.add(edge);
      }
      g.position.set(f.x + f.rx * r.offset, 0, f.z + f.rz * r.offset);
      g.rotation.y = Math.atan2(f.tx, f.tz);
      g.name = 'ramp';
      this.group.add(g);
    }
  }

  // ---------- overpass: a cross street on a bridge high above the road ----------
  _overpass() {
    const t = this.track;
    for (const sec of this._secs('overpass')) {
      const f = t.frame(this._mid(sec));
      const g = new THREE.Group();
      const H = 8, ALONG = 9, ACROSS = 120;
      const concrete = new THREE.MeshStandardMaterial({ color: '#33303c', roughness: 0.85 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(ACROSS, 1.1, ALONG), concrete);
      deck.position.y = H;
      deck.castShadow = deck.receiveShadow = true;
      g.add(deck);
      for (const sz of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(ACROSS, 0.9, 0.25), concrete);
        rail.position.set(0, H + 1, sz * (ALONG / 2 - 0.12));
        g.add(rail);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(ACROSS, 0.14, 0.1), glow(sz > 0 ? NEON.magenta : NEON.cyan));
        strip.position.set(0, H - 0.62, sz * (ALONG / 2 + 0.02));
        g.add(strip);
      }
      for (const x of [-48, -16, 16, 48]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.6, H, 2.4), concrete);
        pillar.position.set(x, H / 2, 0);
        pillar.castShadow = true;
        g.add(pillar);
      }
      // local x = across the road (track right vector), z = along the track
      g.position.set(f.x, 0, f.z);
      g.rotation.y = Math.atan2(f.tx, f.tz);
      g.name = 'overpass';
      this.group.add(g);
    }
  }

  // ---------- neon strips on the barrier tops + their glow spilling onto the road ----------
  _edgeNeon() {
    const t = this.track, N = t.N;
    t.data.sections.forEach((sec, k) => {
      const color = EDGE_COLORS[k % EDGE_COLORS.length];
      const i0 = Math.round(sec.from * N), i1 = Math.round(sec.to * N) + (sec.to < sec.from ? N : 0);
      const strip = glow(color, 2.6);
      const spill = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(0.4), vertexColors: true, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
      for (const side of [-1, 1]) {
        const o = side * (BARRIER_OFFSET + 0.5);
        const top = new THREE.Mesh(this._ribbon(i0, i1, o - side * 0.12, o + side * 0.12, 0.87), strip);
        top.name = 'edge-neon';
        this.group.add(top);
        // two columns: outer vertex (at the barrier) full colour, inner vertex black = no light added
        const g = this._ribbon(i0, i1, side * (BARRIER_OFFSET + 0.15), side * (BARRIER_OFFSET - 1.3), 0.045, 1);
        const n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let v = 0; v < n; v++) { const a = v % 2 === 0 ? 1 : 0; col[v * 3] = col[v * 3 + 1] = col[v * 3 + 2] = a; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        const m = new THREE.Mesh(g, spill);
        m.renderOrder = 2;
        m.name = 'edge-spill';
        this.group.add(m);
      }
    });
  }

  // ---------- street lamps: instanced shafts, glowing heads and additive light pools (no real lights) ----------
  _poles() {
    const spots = poleSpots(this.track);
    const n = spots.length;
    const steel = new THREE.MeshStandardMaterial({ color: '#2c2a35', roughness: 0.5, metalness: 0.6 });
    const shaftGeo = new THREE.CylinderGeometry(0.13, 0.18, 7.2, 6); shaftGeo.translate(0, 3.6, 0);
    const armGeo = new THREE.BoxGeometry(2.6, 0.16, 0.16); armGeo.translate(1.3, 7.1, 0);
    const headGeo = new THREE.BoxGeometry(1.1, 0.18, 0.45); headGeo.translate(2.5, 6.95, 0);
    const shafts = new THREE.InstancedMesh(shaftGeo, steel, n);
    const arms = new THREE.InstancedMesh(armGeo, steel, n);
    const heads = new THREE.InstancedMesh(headGeo, glow('#fff1d6', 2.4), n);
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(13, 30).rotateX(-Math.PI / 2), // stretched along the road: neighbours overlap
      new THREE.MeshBasicMaterial({
        map: poolTexture(), color: new THREE.Color('#fff0dc').multiplyScalar(0.26), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }), n);
    pools.renderOrder = 1;
    const o = new THREE.Object3D();
    spots.forEach((p, i) => {
      // local +x points at the road; with rotation.y = heading, local +x is the left of the driving direction
      o.position.set(p.x, 0, p.z); o.rotation.set(0, p.rotY + (p.side > 0 ? 0 : Math.PI), 0); o.updateMatrix();
      shafts.setMatrixAt(i, o.matrix); arms.setMatrixAt(i, o.matrix); heads.setMatrixAt(i, o.matrix);
      const q = this.track.project(p.x, p.z), c = this.track.pointAt(q.u, p.side * (BARRIER_OFFSET - 4));
      o.position.set(c.x, 0.06, c.z); o.rotation.set(0, this.track.headingAt(q.u), 0); o.updateMatrix();
      pools.setMatrixAt(i, o.matrix);
    });
    shafts.castShadow = arms.castShadow = true;
    shafts.name = 'lamp-shafts'; heads.name = 'lamp-heads'; pools.name = 'lamp-pools';
    this.group.add(shafts, arms, heads, pools);
  }

  // ---------- skyscrapers (one instanced box, one shared window texture), far silhouettes, neon signs ----------
  _buildings() {
    const list = placeBuildings(this.track, { seed: 7 });
    const [map, emissiveMap] = windowTextures();
    const mat = new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: '#ffffff', emissiveIntensity: 1.3, roughness: 0.6, metalness: 0.3 });
    // fixed window size: uv scaled by the instance size (8 cells of 2.5 m x 3 m per texture), roofs dark
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
        #ifdef USE_INSTANCING
          vec3 isc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vec2 wuv = uv * vec2(abs(normal.x) > 0.5 ? isc.z : isc.x, isc.y) / vec2(20.0, 24.0) + fract(instanceMatrix[3].xz * 0.0137);
          if (abs(normal.y) > 0.5) wuv = vec2(0.001);
          vMapUv = wuv;
          vEmissiveMapUv = wuv;
        #endif`);
    };
    mat.customProgramCacheKey = () => 'neon-windows';
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const towers = new THREE.InstancedMesh(geo, mat, list.length);
    const o = new THREE.Object3D();
    list.forEach((b, i) => {
      o.position.set(b.x, 0, b.z); o.rotation.set(0, b.rotY, 0); o.scale.set(b.w, b.h, b.d); o.updateMatrix();
      towers.setMatrixAt(i, o.matrix);
    });
    towers.name = 'skyscrapers';
    this.group.add(towers);

    // far ring of dark silhouettes (seen from the menu orbit)
    const bd = this.track.bounds, cx = (bd.minX + bd.maxX) / 2, cz = (bd.minZ + bd.maxZ) / 2, rnd = this.rng;
    const FAR = 140;
    const far = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#0c0a14', roughness: 1 }), FAR);
    for (let i = 0; i < FAR; i++) {
      const a = (i / FAR) * Math.PI * 2, r = 470 + rnd() * 120;
      o.position.set(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r * 0.85); o.rotation.set(0, rnd() * 3, 0);
      o.scale.set(25 + rnd() * 30, 60 + rnd() * 160, 25 + rnd() * 30); o.updateMatrix();
      far.setMatrixAt(i, o.matrix);
    }
    far.name = 'far-silhouettes';
    this.group.add(far);

    // neon signs on the face nearest the road (buildings within 70 m of the road)
    const signs = [];
    for (const b of list) {
      const q = this.track.project(b.x, b.z);
      if (q.dist - Math.hypot(b.w, b.d) / 2 > 70) continue;
      const p = this.track.pointAt(q.u);
      const dx = p.x - b.x, dz = p.z - b.z;
      const c = Math.cos(b.rotY), s = Math.sin(b.rotY);
      const lx = dx * c - dz * s, lz = dx * s + dz * c; // road direction in building-local axes
      const alongX = Math.abs(lx) / b.w > Math.abs(lz) / b.d;
      const nx = alongX ? Math.sign(lx) : 0, nz = alongX ? 0 : Math.sign(lz);
      const half = alongX ? b.w / 2 : b.d / 2, faceW = alongX ? b.d : b.w;
      const count = 1 + Math.floor(rnd() * 2);
      for (let k = 0; k < count; k++) {
        const w = Math.min(faceW * 0.7, 5 + rnd() * 7), h = 2 + rnd() * 3.5;
        const lat = (rnd() - 0.5) * (faceW - w) * 0.8, y = 6 + rnd() * Math.min(30, b.h - 10);
        const px = nx * (half + 0.15) + (alongX ? 0 : lat), pz = nz * (half + 0.15) + (alongX ? lat : 0);
        signs.push({
          x: b.x + px * c + pz * s, z: b.z - px * s + pz * c, y, w, h,
          rotY: b.rotY + Math.atan2(nx, nz), color: SIGN_COLORS[Math.floor(rnd() * SIGN_COLORS.length)],
        });
      }
    }
    const sm = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glow('#ffffff', 1.8, { side: THREE.DoubleSide }), signs.length);
    const col = new THREE.Color();
    signs.forEach((sg, i) => {
      o.position.set(sg.x, sg.y, sg.z); o.rotation.set(0, sg.rotY, 0); o.scale.set(sg.w, sg.h, 1); o.updateMatrix();
      sm.setMatrixAt(i, o.matrix);
      sm.setColorAt(i, col.set(sg.color));
    });
    sm.name = 'neon-signs';
    this.group.add(sm);
  }
}
