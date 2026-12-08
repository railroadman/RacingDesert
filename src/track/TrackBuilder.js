// Builds the world around track.json: road surfaces, barriers (visual + colliders), bridge, factory hall,
// ramp, start line and decoration (SPEC.md §6, §7). Geometry of the track itself is never altered.
import * as THREE from 'three';
import { wrap01, inRange } from './Track.js';
import { mulberry32, makeCanvasTexture } from '../gfx/canvasTex.js';
import { PALETTE } from '../gfx/palette.js';
import { getRoadTextures, makeCheckerTexture } from '../world/props/textures.js';
import * as TS from '../world/props/trackside.js';
import * as IND from '../world/props/industrial.js';
import { riverbedPath } from '../world/Terrain.js';
import { addTrackColliders, BARRIER_OFFSET } from './colliders.js';
import { addPlacedProps } from './placedProps.js';

/** Rusty diamond tread plate with painted chevrons; canvas bottom = take-off edge (local +Z of the deck). */
function rampDeckTexture() {
  return makeCanvasTexture(512, 512, (cx, w, h) => {
    const rnd = mulberry32(77);
    cx.fillStyle = '#5c4c42'; cx.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { // rust blotches
      cx.fillStyle = `rgba(${(140 + rnd() * 40) | 0},${(60 + rnd() * 20) | 0},30,${0.15 + rnd() * 0.25})`;
      cx.beginPath(); cx.ellipse(rnd() * w, rnd() * h, 6 + rnd() * 30, 4 + rnd() * 18, rnd() * 3, 0, 7); cx.fill();
    }
    cx.lineWidth = 2.5; cx.lineCap = 'round';
    for (let y = 6; y < h; y += 12) for (let x = 6; x < w; x += 12) { // tread bumps, alternating slant
      const a = ((x + y) / 12) % 2 ? 0.6 : -0.6, dx = Math.cos(a) * 3.5, dy = Math.sin(a) * 3.5;
      cx.strokeStyle = 'rgba(20,14,10,0.55)'; cx.beginPath(); cx.moveTo(x - dx + 1, y - dy + 1); cx.lineTo(x + dx + 1, y + dy + 1); cx.stroke();
      cx.strokeStyle = 'rgba(205,185,165,0.35)'; cx.beginPath(); cx.moveTo(x - dx, y - dy); cx.lineTo(x + dx, y + dy); cx.stroke();
    }
    cx.fillStyle = 'rgba(15,10,8,0.7)';
    for (let i = 1; i < 4; i++) cx.fillRect(i * w / 4 - 1, 0, 2, h); // sheet seams
    cx.strokeStyle = PALETTE.hazardYellow; cx.globalAlpha = 0.85; cx.lineWidth = 16; cx.lineJoin = 'miter';
    for (const x of [w * 0.25, w * 0.75]) for (const y of [h * 0.22, h * 0.48]) { // chevrons point along travel
      cx.beginPath(); cx.moveTo(x - 50, y); cx.lineTo(x, y + 45); cx.lineTo(x + 50, y); cx.stroke();
    }
    cx.globalAlpha = 1;
    const band = 40; // hazard band at the take-off edge
    cx.fillStyle = PALETTE.hazardYellow; cx.fillRect(0, h - band, w, band);
    cx.fillStyle = PALETTE.hazardBlack;
    for (let x = -band; x < w + band; x += band) { cx.beginPath(); cx.moveTo(x, h); cx.lineTo(x + band / 2, h - band); cx.lineTo(x + band, h - band); cx.lineTo(x + band / 2, h); cx.fill(); }
  });
}

export class TrackBuilder {
  /**
   * @param {import('./Track.js').Track} track
   * @param {import('../physics/Physics.js').Physics} physics
   * @param {import('../world/TrackMemory.js').TrackMemory} memory
   */
  constructor(track, physics, memory) {
    this.track = track;
    this.physics = physics;
    this.memory = memory;
    this.group = new THREE.Group();
    this.group.name = 'track';
    this.animated = [];      // objects with update(dt)
    this.flareAnchors = [];  // world positions for persistent flames
    this.smokeAnchors = [];
    this.rng = mulberry32(1337);
    this.occupied = [];      // [x, z, r] decor collision circles
    this.heightAt = () => 0; // terrain height for decor placement (set by the game)
    this.propObstacles = []; // placed props on the road (editor-made tracks), for the AI
  }

  build() {
    addTrackColliders(this.track, this.physics);
    this._roads();
    this._startLine();
    this._barriers();
    this._ramp();
    this._bridge();
    this._factory();
    if (this.track.data.meta?.editor) addPlacedProps(this); // editor-made: only what the author placed
    else { this._refinery(); this._decor(); }
    return this.group;
  }

  // ---------- helpers ----------
  _secs(type) { return this.track.sections.filter((s) => s.type === type); }
  _mid(sec) { return wrap01(sec.from + wrap01(sec.to - sec.from) / 2); }
  _len(sec) { return wrap01(sec.to - sec.from) * this.track.length; }
  _place(obj, u, offset, extraRot = 0) {
    const p = this.track.pointAt(u, offset);
    obj.position.set(p.x, obj.position.y, p.z);
    obj.rotation.y = this.track.headingAt(u) + extraRot;
    this.group.add(obj);
    return obj;
  }
  _free(x, z, r) {
    if (this.track.distance(x, z) < 11 + r) return false;
    for (const [ox, oz, or] of this.occupied) if ((ox - x) ** 2 + (oz - z) ** 2 < (or + r) ** 2) return false;
    return true;
  }
  _claim(x, z, r) { this.occupied.push([x, z, r]); }
  _worldAt(u, offset, along = 0) { return this.track.pointAt(u + along / this.track.length, offset); }

  // ---------- road ----------
  _roads() {
    const tex = getRoadTextures();
    const mk = (set, repeatMeters) => {
      const m = new THREE.MeshStandardMaterial({
        map: set.map, roughnessMap: set.roughnessMap || null, normalMap: set.normalMap || null,
        roughness: 0.92, metalness: 0, vertexColors: true,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, // always wins over the terrain below
      });
      this.memory.patch(m);
      m.userData.repeat = repeatMeters;
      return m;
    };
    const dirt = mk(tex.dirt, 8), concrete = mk(tex.concrete, 8);
    const hard = (u) => this._secs('bridge').some((s) => inRange(u, s.from, s.to)) || this._secs('factory').some((s) => inRange(u, s.from, s.to));
    // split the loop into runs of equal surface
    const N = this.track.N, runs = [];
    let cur = null;
    for (let i = 0; i <= N; i++) {
      const u = (i % N) / N, h = hard(u);
      if (!cur || cur.hard !== h) { if (cur) { cur.end = i; runs.push(cur); } cur = { hard: h, start: i }; }
    }
    cur.end = N; runs.push(cur);
    for (const r of runs) {
      const mesh = new THREE.Mesh(this._ribbon(r.start, r.end, BARRIER_OFFSET + 0.4, 0.02), r.hard ? concrete : dirt);
      mesh.receiveShadow = true;
      mesh.name = r.hard ? 'road-concrete' : 'road-dirt';
      this.group.add(mesh);
    }
    // sandy shoulders beyond the barriers (blend road into terrain)
    const sh = new THREE.MeshStandardMaterial({ map: tex.shoulder.map, roughness: 0.97, transparent: true, depthWrite: false, vertexColors: true });
    this.memory.patch(sh);
    for (const side of [-1, 1]) {
      const g = this._ribbon(0, N, 0, 0.015, side * (BARRIER_OFFSET + 0.2), side * (BARRIER_OFFSET + 3.2), true);
      const m = new THREE.Mesh(g, sh);
      m.receiveShadow = true;
      m.renderOrder = -1;
      this.group.add(m);
    }
  }

  /**
   * Ribbon geometry along samples [i0, i1]. Either symmetric half-width, or explicit [offA, offB].
   * Vertex colour darkens toward the edges (worn road look); alpha fades for shoulders.
   */
  _ribbon(i0, i1, half, y, offA = -half, offB = half, fade = false) {
    const t = this.track, N = t.N, cols = 6;
    const pos = [], uv = [], col = [], idx = [];
    let s = 0;
    for (let i = i0; i <= i1; i++) {
      const k = i % N;
      const tx = t.tx[k], tz = t.tz[k], rx = -tz, rz = tx;
      if (i > i0) s += t.ds;
      for (let c = 0; c <= cols; c++) {
        const a = c / cols, off = offA + (offB - offA) * a;
        pos.push(t.px[k] + rx * off, y, t.pz[k] + rz * off);
        uv.push(off, s); // metres: the road textures carry repeat = 1/tile (textures.js)
        const edge = fade ? 1 : 1 - 0.18 * Math.pow(Math.abs(a * 2 - 1), 3);
        col.push(edge, edge, edge, fade ? (1 - a) * 0.85 : 1);
      }
    }
    const rows = i1 - i0 + 1;
    // counter-clockwise seen from above (front face up); columns run toward +right unless offB < offA
    const flip = offB < offA;
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
      if (flip) idx.push(a, d, b, b, d, e);
      else idx.push(a, b, d, b, e, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    // ensure normals face up regardless of winding
    const nrm = g.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    return g;
  }

  _startLine() {
    const t = this.track, u = t.startU;
    const tex = makeCheckerTexture(16, 2);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2 * BARRIER_OFFSET, 2.2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.rotation.x = -Math.PI / 2;
    const holder = new THREE.Group();
    holder.add(m);
    holder.position.y = 0.035;
    m.receiveShadow = true;
    this._place(holder, u, 0);
    const gantry = TS.createStartGantry(this.track.width);
    this._place(gantry, u, 0);
  }

  // ---------- barriers ----------
  _barriers() {
    const t = this.track;
    const lists = { tires: [], jersey: [], boulders: [] };
    const rnd = this.rng;
    for (const b of t.data.barriers) {
      const span = wrap01(b.to - b.from) * t.length;
      for (const side of [-1, 1]) {
        if (b.kind === 'tires') {
          const step = 0.95;
          for (let s = 0; s < span; s += step) {
            const u = b.from + s / t.length, p = t.pointAt(u, side * (BARRIER_OFFSET + 0.55));
            const apex = Math.abs(t.curvatureAt(u)) > 1 / 60;
            lists.tires.push({ x: p.x, z: p.z, y: p.y, rotY: rnd() * 6.28, height: 2 + Math.floor(rnd() * 2.2), striped: (Math.floor(s / step) % 6) < 2 });
            if (apex) {
              const q = t.pointAt(u, side * (BARRIER_OFFSET + 1.45));
              lists.tires.push({ x: q.x, z: q.z, rotY: rnd() * 6.28, height: 3 + Math.floor(rnd() * 1.5), striped: false });
            }
          }
        } else if (b.kind === 'concrete' || b.kind === 'wall') {
          for (let s = 0; s < span; s += 2.05) {
            const u = b.from + (s + 1) / t.length, p = t.pointAt(u, side * (BARRIER_OFFSET + 0.5));
            lists.jersey.push({ x: p.x, z: p.z, rotY: t.headingAt(u) });
          }
        } else if (b.kind === 'rocks') {
          for (let s = 0; s < span; s += 1.7 + rnd() * 0.8) {
            const u = b.from + s / t.length, p = t.pointAt(u, side * (BARRIER_OFFSET + 0.9 + rnd() * 0.5));
            lists.boulders.push({ x: p.x, z: p.z, y: p.y, scale: 1.0 + rnd() * 0.8, rotY: rnd() * 6.28, seed: Math.floor(rnd() * 1000) });
          }
        }
      }
    }
    this.group.add(TS.createTireStacks(lists.tires));
    this.group.add(TS.createJerseyBarriers(lists.jersey));
    this.group.add(TS.createBoulders(lists.boulders));
  }

  // ---------- ramp ----------
  _ramp() {
    const t = this.track;
    for (const r of t.data.ramps) {
      this.group.add(this._rampMesh(r, t.frame(r.u)));
    }
  }

  _rampMesh(r, f) {
    const hw = r.width / 2, L = r.length, H = r.height;
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: PALETTE.steelDark, roughness: 0.8, metalness: 0.4 });
    // sloped deck (local: +Z along track, y up): one tread-plate sheet
    const ang = Math.atan2(H, L), len = Math.hypot(L, H);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(r.width, 0.08, len),
      new THREE.MeshStandardMaterial({ map: rampDeckTexture(), roughness: 0.68, metalness: 0.35 }));
    deck.position.set(0, H / 2, L / 2);
    deck.rotation.x = -ang;
    deck.castShadow = deck.receiveShadow = true;
    g.add(deck);
    // hazard chevron lip at the front and side supports
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 32;
    const cx = cv.getContext('2d');
    cx.fillStyle = PALETTE.hazardYellow; cx.fillRect(0, 0, 256, 32);
    cx.fillStyle = PALETTE.hazardBlack;
    for (let i = -1; i < 12; i++) { cx.beginPath(); cx.moveTo(i * 24, 32); cx.lineTo(i * 24 + 12, 0); cx.lineTo(i * 24 + 24, 0); cx.lineTo(i * 24 + 12, 32); cx.fill(); }
    const ht = new THREE.CanvasTexture(cv); ht.colorSpace = THREE.SRGBColorSpace;
    const lip = new THREE.Mesh(new THREE.BoxGeometry(r.width, 0.06, 0.6), new THREE.MeshStandardMaterial({ map: ht, roughness: 0.7 }));
    lip.position.set(0, 0.03, 0.3);
    lip.receiveShadow = true;
    g.add(lip);
    const back = new THREE.Mesh(new THREE.BoxGeometry(r.width, H, 0.15), dark);
    back.position.set(0, H / 2, L - 0.07);
    back.castShadow = true;
    g.add(back);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.12, H * 0.9, L * 0.9), dark);
      side.position.set(sx * (hw - 0.06), H * 0.45, L * 0.55);
      side.scale.y = 1;
      side.castShadow = true;
      g.add(side);
    }
    g.position.set(f.x + f.rx * r.offset, 0, f.z + f.rz * r.offset);
    g.rotation.y = Math.atan2(f.tx, f.tz);
    return g;
  }

  // ---------- bridge ----------
  _bridge() {
    for (const s of this._secs('bridge')) {
      const len = this._len(s);
      const br = IND.createTrussBridge({ length: len, roadWidth: this.track.width, trussHeight: 4.0, gapDepth: 7 });
      this._place(br, this._mid(s), 0);
      // "drop!" warning signs at both bridge ends
      for (const [uu, side] of [[s.from - 6 / this.track.length, -1], [s.to + 6 / this.track.length, 1]]) {
        const sign = TS.createSign(['ОБРЫВ!', 'ОПАСНО'], { style: 'warning' });
        const p = this.track.pointAt(uu, side * 11.5);
        sign.position.set(p.x, 0, p.z);
        sign.rotation.y = this.track.headingAt(uu) + (side > 0 ? Math.PI : 0) + Math.PI / 2 * side * 0.4;
        this.group.add(sign);
        this._claim(p.x, p.z, 2);
      }
      const river = riverbedPath(this.track);
      for (const [x, z] of river) this._claim(x, z, 14);
    }
  }

  // ---------- factory ----------
  _factory() {
    for (const s of this._secs('factory')) {
      const hall = IND.createFactoryHall({ length: s.hallLength || this._len(s), innerHalfWidth: 13, height: 10 });
      this._place(hall.group, this._mid(s), 0);
      if (hall.shadowRoof && !hall.shadowRoof.parent) hall.group.add(hall.shadowRoof);
      const c = this.track.pointAt(this._mid(s));
      this._claim(c.x, c.z, this._len(s) / 2 + 6);
    }
  }

  // ---------- refinery landmarks ----------
  _refinery() {
    const t = this.track, rnd = this.rng;
    const secs = this._secs('refinery');
    const put = (obj, u, off, r, rot = rnd() * 6.28) => {
      const p = t.pointAt(u, off);
      if (!this._free(p.x, p.z, r)) return false;
      obj.position.set(p.x, obj.position.y, p.z);
      obj.rotation.y = rot;
      this.group.add(obj);
      this._claim(p.x, p.z, r);
      return true;
    };
    const along = (sec, k) => wrap01(sec.from + wrap01(sec.to - sec.from) * k);
    // close to the road first (the top-down frame only shows ~±30 m), farther out if that spot is taken
    // tall pieces south of the road would lean over it in the north-up top-down view (~0.5 m per metre of height)
    const putNear = (obj, u, offs, r, rot, tall = false) => offs.some((o, i) => {
      if (tall && i < offs.length - 1 && t.pointAt(u, o).z > t.pointAt(u, 0).z - 2) return false;
      return put(obj, u, o, r, rot);
    });
    secs.forEach((sec, si) => {
      // pipeline along the outside of the track
      const pts = [];
      for (let k = 0.05; k <= 0.95; k += 0.05) { const p = t.pointAt(along(sec, k), (si ? -1 : 1) * 14); pts.push([p.x, p.z]); }
      const rack = IND.createPipeRack(pts, { height: 2.2, pipes: 3 });
      this.group.add(rack);
      for (const [x, z] of pts) this._claim(x, z, 2.5);
      const side = si ? 1 : -1;
      putNear(IND.createLatticeTower({ height: 28 }), along(sec, 0.35), [side * 16.5, -side * 16.5, side * 34], 5, undefined, true);
      putNear(IND.createDistillationColumn({ height: 22, radius: 1.6 }), along(sec, 0.55), [side * 16, -side * 16, side * 30], 4, undefined, true);
      putNear(IND.createDistillationColumn({ height: 17, radius: 1.3 }), along(sec, 0.63), [side * 21, -side * 21, side * 31], 3.5, undefined, true);
      putNear(IND.createStorageTank({ radius: 7, height: 8 }), along(sec, 0.2), [side * 21, side * 36], 8.5);
      putNear(IND.createStorageTank({ radius: 6, height: 7 }), along(sec, 0.78), [side * 20, side * 34], 7.5);
      putNear(IND.createSphereTank({ radius: 5 }), along(sec, 0.47), [side * 27, side * 44], 6.5);
      const flare = IND.createFlareStack({ height: 18 });
      if (putNear(flare.group, along(sec, 0.88), [side * 16, -side * 16, side * 30], 3, undefined, true)) {
        flare.group.updateMatrixWorld(true);
        this.flareAnchors.push(flare.flameAnchor.getWorldPosition(new THREE.Vector3()));
      }
      const chim = IND.createChimney({ height: 24 });
      if (putNear(chim.group, along(sec, 0.08), [side * 17, -side * 17, side * 32], 3, undefined, true)) {
        chim.group.updateMatrixWorld(true);
        this.smokeAnchors.push(chim.smokeAnchor.getWorldPosition(new THREE.Vector3()));
      }
      for (let k = 0; k < 4; k++) {
        const pj = IND.createPumpjack();
        if (put(pj.group, along(sec, 0.15 + k * 0.22), -side * (20 + rnd() * 18), 4)) this.animated.push(pj);
      }
      const ccol = ['#7a3a26', '#3f5a5c', '#8a6a2a', '#5a2a20'];
      for (let k = 0; k < 6; k++) put(IND.createContainer({ color: ccol[k % 4] }), along(sec, 0.1 + k * 0.15), side * (16 + rnd() * 8), 3.5, t.headingAt(along(sec, 0.1 + k * 0.15)) + (rnd() > 0.5 ? 0 : Math.PI / 2));
      for (let k = 0; k < 8; k++) put(IND.createPowerPole(), along(sec, k / 8), -side * 13.5, 0.6, rnd() * 0.3);
    });
  }

  // ---------- scattered decoration ----------
  _decor() {
    const t = this.track, rnd = this.rng;
    const cacti = [], bushes = [], pebbles = [], boulders = [], barrels = [], crates = [], tires = [];
    for (let i = 0; i < 3600; i++) {
      const u = rnd(), side = rnd() > 0.5 ? 1 : -1;
      const off = side * (11.5 + Math.pow(rnd(), 2.2) * 70); // ~55 % within 11.5–30 m (the band the camera sees)
      const p = t.pointAt(u, off);
      const sec = t.sectionAt(u).type;
      if (this.track.distance(p.x, p.z) < 11) continue;
      p.y = this.heightAt(p.x, p.z);
      if (p.y < -2) continue; // riverbed / dry lake floor stays clean
      const roll = rnd();
      if (roll < 0.45) pebbles.push({ x: p.x, z: p.z, y: p.y, scale: 0.4 + rnd() * 0.8, rotY: rnd() * 6.28 });
      else if (roll < 0.62) { if (this._free(p.x, p.z, 0.8)) bushes.push({ x: p.x, z: p.z, y: p.y, scale: 0.6 + rnd() * 0.8, rotY: rnd() * 6.28 }); }
      else if (roll < 0.72) { if (sec !== 'factory' && this._free(p.x, p.z, 1)) cacti.push({ x: p.x, z: p.z, y: p.y, scale: 0.7 + rnd() * 0.8, rotY: rnd() * 6.28 }); }
      else if (roll < 0.84) { if (this._free(p.x, p.z, 2)) { boulders.push({ x: p.x, z: p.z, y: p.y, scale: 0.8 + rnd() * 2.4, rotY: rnd() * 6.28, seed: Math.floor(rnd() * 999) }); this._claim(p.x, p.z, 2); } }
      else if (roll < 0.9 && (sec === 'start' || sec === 'refinery' || sec === 'factory')) { if (this._free(p.x, p.z, 1.2)) { barrels.push({ x: p.x, z: p.z, y: p.y, rotY: rnd() * 6.28 }); this._claim(p.x, p.z, 1.2); } }
      else if (roll < 0.95 && (sec === 'start' || sec === 'refinery')) { if (this._free(p.x, p.z, 1.2)) { crates.push({ x: p.x, z: p.z, y: p.y, rotY: rnd() * 6.28 }); this._claim(p.x, p.z, 1.2); } }
      else if (roll < 0.98) { if (this._free(p.x, p.z, 1)) tires.push({ x: p.x, z: p.z, y: p.y, rotY: rnd() * 6.28, height: 1 + Math.floor(rnd() * 3) }); }
    }
    this.group.add(TS.createPebbles(pebbles), TS.createDryBushes(bushes), TS.createCacti(cacti), TS.createBoulders(boulders),
      TS.createDecorBarrels(barrels), TS.createCrates(crates), TS.createTireStacks(tires));

    // chevron signs on the outside of sharp corners
    let last = -1;
    for (let i = 0; i < t.N; i += 6) {
      const k = t.curvature[i];
      if (Math.abs(k) < 1 / 40 || (last >= 0 && i - last < 40)) continue;
      last = i;
      const u = i / t.N, side = k > 0 ? -1 : 1; // outside of the turn
      const sign = TS.createChevronSign(k > 0 ? 'right' : 'left');
      const p = t.pointAt(u, side * 11.2);
      if (!this._free(p.x, p.z, 1)) continue;
      sign.position.set(p.x, 0, p.z);
      sign.rotation.y = t.headingAt(u) + Math.PI;
      this.group.add(sign);
      this._claim(p.x, p.z, 1);
    }
    // canyon bends: "drop!" sign on the outside, tyre piles in front of the rocks on both sides
    const canyonTires = [];
    for (const s of this._secs('canyon')) {
      const span = wrap01(s.to - s.from) * t.length;
      for (let d = 8; d < span - 8; d += 2) {
        const u = wrap01(s.from + d / t.length), k = t.curvatureAt(u);
        if (Math.abs(k) < 1 / 45) continue;
        const side = k > 0 ? -1 : 1; // outside of the turn
        const p = t.pointAt(u, side * 11.4);
        const sign = TS.createSign(['ОБРЫВ!', 'ОПАСНО'], { style: 'warning' });
        sign.position.set(p.x, Math.max(0, this.heightAt(p.x, p.z)), p.z);
        sign.rotation.y = (rnd() - 0.5) * 0.5; // face the camera (south); a heading-aligned board is often seen edge-on
        this.group.add(sign);
        this._claim(p.x, p.z, 2);
        for (const sd of [-1, 1]) for (let j = -2; j <= 2; j++) {
          const q = t.pointAt(wrap01(u + j * 1.1 / t.length), sd * 9.0);
          canyonTires.push({ x: q.x, z: q.z, rotY: rnd() * 6.28, height: 2 + Math.floor(rnd() * 2), striped: j % 2 === 0 });
        }
        d += 40; // one group per bend
      }
    }
    if (canyonTires.length) this.group.add(TS.createTireStacks(canyonTires));
    // abandoned car hulks
    for (let n = 0, tries = 0; n < 7 && tries < 200; tries++) {
      const u = rnd(), off = (rnd() > 0.5 ? 1 : -1) * (13 + rnd() * 20);
      const p = t.pointAt(u, off);
      if (!this._free(p.x, p.z, 3)) continue;
      const hulk = TS.createCarHulk(Math.floor(rnd() * 1000));
      hulk.position.set(p.x, Math.max(0, this.heightAt(p.x, p.z)), p.z);
      hulk.rotation.y = rnd() * 6.28;
      this.group.add(hulk);
      this._claim(p.x, p.z, 3);
      n++;
    }
    // fences near the start area
    for (const s of this._secs('start')) {
      for (const side of [-1, 1]) {
        const pts = [];
        for (let k = 0.15; k <= 0.85; k += 0.07) { const p = t.pointAt(wrap01(s.from + wrap01(s.to - s.from) * k), side * 15); pts.push([p.x, p.z]); }
        this.group.add(TS.createFence(pts, { height: 1.8 }));
      }
    }
  }

  update(dt) { for (const a of this.animated) a.update(dt); }
}
