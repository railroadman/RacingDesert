// Particle effects (SPEC.md §13) on three.quarks 0.18.
// Design: ONE BatchedRenderer with a handful of shared, world-space "layer" systems (fire, smoke, dust,
// glow, sparks, ring, flat glow, debris). Every effect - one-shot or persistent - spawns particles straight
// into those layers, so nothing is created/destroyed per effect (implicit pooling, ~8 draw calls total).
// One fused custom behaviour per layer does colour/size LUTs, flipbook, drag/lift/wind and ground bounce
// with per-particle parameters. Blending is premultiplied (One, OneMinusSrcAlpha): per particle `add`
// 0 = normal alpha (smoke), 1 = pure additive (flash); HDR colours > 1 feed the bloom pass.
import * as THREE from 'three';
import { BatchedRenderer, ParticleSystem, RenderMode, ConstantValue, PointEmitter, SpriteParticle } from 'three.quarks';
import { makeFxTextures } from './fxTextures.js';

const WIND_X = 2.4; // m/s, global wind toward +x
const LUT_N = 128;
const rnd = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

function lut(keys, n) {
  const out = new Float32Array(LUT_N * n);
  for (let i = 0; i < LUT_N; i++) {
    const t = i / (LUT_N - 1);
    let k = 0;
    while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
    const a = keys[k], b = keys[k + 1];
    const f = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0] || 1)));
    for (let c = 0; c < n; c++) out[i * n + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
  }
  return out;
}

/** Fused per-layer behaviour (implements the quarks Behavior interface). */
class FxBehavior {
  constructor(cfg) {
    this.type = 'FxBehavior';
    this.col = lut(cfg.color, 4);
    this.size = lut(cfg.size, 1);
    this.frames = cfg.frames || 0;
    this.floorK = cfg.floorK || 0;
  }
  initialize() {}
  frameUpdate() {}
  reset() {}
  clone() { return this; }
  toJSON() { return { type: this.type }; }
  update(p, dt) {
    let t = p.age / p.life;
    if (t > 1) t = 1;
    const i = (t * (LUT_N - 1)) | 0;
    const c = this.col, k = i * 4, sc = p.startColor;
    const a = c[k + 3] * sc.w;
    p.color.x = c[k] * sc.x * a;
    p.color.y = c[k + 1] * sc.y * a;
    p.color.z = c[k + 2] * sc.z * a;
    p.color.w = a * (1 - p.add);
    const s = this.size[i] * (1 + p.grow * t);
    p.size.x = p.startSize.x * s; p.size.y = p.startSize.y * s; p.size.z = p.startSize.z * s;
    p.rotation += p.spin * dt;
    const v = p.velocity;
    const d = Math.exp(-p.drag * dt), wx = WIND_X * p.windK;
    v.x = wx + (v.x - wx) * d;
    v.y = v.y * d + p.lift * dt;
    v.z *= d;
    const pos = p.position;
    if (p.bounce && pos.y < p.gy + 0.04 && v.y < 0) {
      pos.y = p.gy + 0.04; v.y *= -0.3; v.x *= 0.55; v.z *= 0.55;
    }
    if (this.floorK) {
      const f = p.gy + this.floorK * p.size.y;
      if (pos.y < f) { pos.y = f; if (v.y < 0) v.y = 0; }
    }
    if (this.frames) p.uvTile = Math.min(this.frames - 1.001, p.frame0 + t * (this.frames - 1 - p.frame0));
  }
}

// Colour keys: [t, r, g, b, a] multiplied by particle startColor. Size keys: [t, s] times (1 + grow*t).
const FIRE_COLOR = [[0, 1, 0.95, 0.85, 0], [0.06, 1, 0.9, 0.7, 1], [0.3, 1, 0.62, 0.3, 1], [0.55, 0.85, 0.35, 0.12, 0.85], [0.78, 0.4, 0.13, 0.05, 0.55], [1, 0.08, 0.04, 0.03, 0]];
const SMOKE_COLOR = [[0, 2.4, 1.3, 0.7, 0], [0.05, 2.0, 1.15, 0.75, 0.85], [0.18, 1, 1, 1, 1], [0.65, 1, 1, 1, 0.75], [1, 1.15, 1.15, 1.15, 0]];
const DUST_COLOR = [[0, 1, 1, 1, 0], [0.1, 1, 1, 1, 1], [0.45, 1, 1, 1, 0.6], [1, 1, 1, 1, 0]];
const GLOW_COLOR = [[0, 1, 1, 1, 1], [0.25, 0.9, 0.85, 0.8, 0.9], [1, 0.5, 0.35, 0.2, 0]];
const SPARK_COLOR = [[0, 1, 1, 1, 1], [0.25, 1, 0.75, 0.45, 1], [0.7, 1, 0.45, 0.15, 0.8], [1, 0.7, 0.2, 0.05, 0]];
const RING_COLOR = [[0, 1, 1, 1, 1], [0.3, 1, 1, 1, 0.7], [1, 1, 1, 1, 0]];
const DEBRIS_COLOR = [[0, 1, 1, 1, 1], [0.8, 1, 1, 1, 1], [1, 1, 1, 1, 0]];
const RING_SIZE = Array.from({ length: 9 }, (_, i) => { const t = i / 8; return [t, 0.12 + 0.88 * (1 - (1 - t) ** 3)]; });

export class Effects {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this._vd = [0, 0.9, 0.44]; // unit vector from the scene towards the camera, for particle depth sort
    this.renderer = new BatchedRenderer();
    this.renderer.name = 'fx';
    scene.add(this.renderer);
    this.tex = makeFxTextures();
    this._mats = [];
    this._emitters = new Set();
    this._dt = 1 / 60;
    this._trash = this._newParticle();
    const T = this.tex, BB = RenderMode.BillBoard;
    // order: ground-flat < smoke/dust/debris < fire < glow < sparks
    this.L = {
      ring: this._layer({ map: T.ring, mode: RenderMode.HorizontalBillBoard, order: 0, cap: 48, color: RING_COLOR, size: RING_SIZE }),
      flat: this._layer({ map: T.glow, mode: RenderMode.HorizontalBillBoard, order: 0, cap: 96, color: GLOW_COLOR, size: [[0, 0.8], [0.2, 1], [1, 1.1]] }),
      dust: this._layer({ map: T.puff, mode: BB, order: 1, cap: 1000, tiles: 2, color: DUST_COLOR, size: [[0, 0.4], [0.15, 0.8], [1, 1]], floorK: 0.2 }),
      smoke: this._layer({ map: T.puff, mode: BB, order: 1, cap: 1900, tiles: 2, color: SMOKE_COLOR, size: [[0, 0.35], [0.12, 0.8], [1, 1]], floorK: 0.2, sort: true }),
      debris: this._layer({ map: T.chunk, mode: BB, order: 1, cap: 300, tiles: 2, color: DEBRIS_COLOR, size: [[0, 1], [1, 1]] }),
      fire: this._layer({ map: T.fire, mode: BB, order: 2, cap: 1500, tiles: 4, blend: true, frames: 16, color: FIRE_COLOR, size: [[0, 0.45], [0.15, 0.85], [0.45, 1], [1, 0.75]], floorK: 0.15, add: 0.6 }),
      glow: this._layer({ map: T.glow, mode: BB, order: 3, cap: 400, color: GLOW_COLOR, size: [[0, 0.7], [0.2, 1], [1, 1.15]], add: 1 }),
      sparks: this._layer({ map: T.spark, mode: RenderMode.StretchedBillBoard, order: 4, cap: 800, color: SPARK_COLOR, size: [[0, 1], [1, 0.6]], add: 1 }),
    };
  }

  // ---------------------------------------------------------------- internals
  _material(map) {
    let m = this._mats.find((x) => x.map === map);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        map, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      });
      this._mats.push(m);
    }
    return m;
  }

  _layer(o) {
    const sys = new ParticleSystem({
      duration: 1000, looping: true, worldSpace: true, autoDestroy: false,
      shape: new PointEmitter(), emissionOverTime: new ConstantValue(0),
      startLife: new ConstantValue(1), startSpeed: new ConstantValue(0), startSize: new ConstantValue(1),
      material: this._material(o.map), renderMode: o.mode, renderOrder: o.order,
      uTileCount: o.tiles || 1, vTileCount: o.tiles || 1, blendTiles: !!o.blend,
      rendererEmitterSettings: o.mode === RenderMode.StretchedBillBoard ? { speedFactor: 0.5, lengthFactor: 2 } : undefined,
      behaviors: [new FxBehavior(o)],
    });
    this.renderer.addSystem(sys);
    this.renderer.add(sys.emitter); // emitter must live under the Scene or quarks auto-disposes the system
    return { sys, cap: o.cap, add: o.add || 0, tiles: (o.tiles || 1) ** 2, sort: !!o.sort };
  }

  _newParticle() {
    const p = new SpriteParticle();
    p.spin = 0; p.drag = 0; p.lift = 0; p.windK = 0; p.grow = 0; p.add = 0; p.bounce = false; p.frame0 = 0; p.gy = -1e9;
    return p;
  }

  /** Allocate a particle in layer L (returns a throw-away particle when the layer is at its cap). */
  _spawn(L, x, y, z, vx, vy, vz, life, size, r, g, b, a) {
    const sys = L.sys;
    let p;
    if (sys.particleNum >= L.cap) p = this._trash;
    else {
      p = sys.particles[sys.particleNum];
      if (!p) { p = this._newParticle(); sys.particles.push(p); }
      sys.particleNum++;
    }
    p.age = 0; p.life = life; p.speedModifier = 1;
    p.position.set(x, y, z); p.velocity.set(vx, vy, vz);
    p.startSize.set(size, size, size); p.size.copy(p.startSize);
    p.startColor.set(r, g, b, a); p.color.set(0, 0, 0, 0);
    p.rotation = L.tiles > 1 ? 0 : Math.random() * 6.283;
    p.uvTile = L.tiles > 1 && !L.sys.blendTiles ? (Math.random() * L.tiles) | 0 : 0;
    p.spin = 0; p.drag = 0; p.lift = 0; p.windK = 0; p.grow = 0; p.add = L.add; p.bounce = false; p.frame0 = 0; p.gy = -1e9;
    return p;
  }

  _add(update) { const e = { update }; this._emitters.add(e); return e; }

  setViewDir(yaw, pitch) {
    const c = Math.cos(pitch);
    this._vd[0] = -Math.sin(yaw) * c; this._vd[1] = Math.sin(pitch); this._vd[2] = -Math.cos(yaw) * c;
  }

  /** Insertion sort far-to-near along the follow-camera view direction. */
  _sort(sys) {
    const ps = sys.particles, n = sys.particleNum, [vx, vy, vz] = this._vd;
    for (let i = 1; i < n; i++) {
      const p = ps[i], k = vx * p.position.x + vy * p.position.y + vz * p.position.z;
      let j = i - 1;
      while (j >= 0 && vx * ps[j].position.x + vy * ps[j].position.y + vz * ps[j].position.z > k) { ps[j + 1] = ps[j]; j--; }
      ps[j + 1] = p;
    }
  }

  _flame(x, y, z, s, I = 1) {
    const p = this._spawn(this.L.fire, x, y, z, rnd(-0.4, 0.4), rnd(1.4, 2.8) * Math.sqrt(s), rnd(-0.4, 0.4),
      rnd(0.9, 1.5), rnd(1.8, 2.8) * s * (0.55 + 0.45 * I), rnd(2.4, 2.9), rnd(1.15, 1.45), rnd(0.4, 0.55), 1);
    p.lift = 3; p.drag = 1.2; p.windK = 1.4; p.frame0 = rnd(0, 3); p.rotation = rnd(-0.45, 0.15); p.gy = y - 0.3;
    if (Math.random() < 0.5) p.startSize.x *= -1;
    return p;
  }

  _smokePuff(x, y, z, s, gray, alpha, gy) {
    const p = this._spawn(this.L.smoke, x, y, z, rnd(-0.3, 0.3), rnd(1.6, 2.6), rnd(-0.3, 0.3),
      rnd(3.8, 5.4), rnd(1.4, 2.0) * s, gray * rnd(1.05, 1.3), gray * rnd(0.9, 1.05), gray * rnd(0.75, 0.9), alpha);
    p.lift = 0.5; p.drag = 0.5; p.windK = 1; p.grow = 2.2; p.spin = rnd(-0.4, 0.4); p.rotation = rnd(0, 6.28);
    p.uvTile = (Math.random() * 4) | 0; p.gy = gy;
    return p;
  }

  _ember(x, y, z, sp) {
    const p = this._spawn(this.L.sparks, x, y, z, rnd(-1, 1) * sp, rnd(1.5, 3.5) * sp, rnd(-1, 1) * sp,
      rnd(1, 2), rnd(0.06, 0.1), 5, 2.4, 0.8, 1);
    p.lift = 0.8; p.drag = 0.9; p.windK = 1;
    return p;
  }

  _spark(x, y, z, dx, dy, dz, speed, life, gy) {
    const p = this._spawn(this.L.sparks, x, y, z, dx * speed, dy * speed, dz * speed, life, rnd(0.07, 0.12), 6, 4, 2, 1);
    p.lift = -13; p.drag = 1.1; p.bounce = gy > -1e8; p.gy = gy;
    return p;
  }

  _glow(L, x, y, z, size, life, r, g, b) { return this._spawn(L, x, y, z, 0, 0, 0, life, size, r, g, b, 1); }

  /** Random direction in a cone around d (unit), spread 0..1 (1 = hemisphere-ish). Writes into _v2. */
  _cone(d, spread) {
    _v2.set(d.x + rnd(-1, 1) * spread, d.y + rnd(-1, 1) * spread, d.z + rnd(-1, 1) * spread);
    if (_v2.lengthSq() < 1e-6) _v2.set(0, 1, 0);
    return _v2.normalize();
  }

  _track(obj) {
    obj.updateWorldMatrix(true, false);
    return { pos: new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld), prev: new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld), vel: new THREE.Vector3() };
  }
  _retrack(obj, tr, dt) {
    obj.updateWorldMatrix(true, false);
    tr.prev.copy(tr.pos);
    tr.pos.setFromMatrixPosition(obj.matrixWorld);
    if (tr.pos.distanceToSquared(tr.prev) > 36) tr.prev.copy(tr.pos); // teleport (respawn jumps ~10 m)
    tr.vel.subVectors(tr.pos, tr.prev).divideScalar(Math.max(dt, 1e-4));
  }

  // ---------------------------------------------------------------- public API
  update(dt) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    this._dt = dt;
    for (const e of this._emitters) if (e.update(dt) === false) this._emitters.delete(e);
    for (const k in this.L) if (this.L[k].sort) this._sort(this.L[k].sys);
    this.renderer.update(dt);
  }

  /** Live particle count (all layers). */
  get particleCount() {
    let n = 0;
    for (const k in this.L) n += this.L[k].sys.particleNum;
    return n;
  }

  explosion(pos, scale = 1) {
    const S = scale, L = this.L, { x, y, z } = pos;
    const n = (k) => Math.max(1, Math.round(k * (0.5 + 0.5 * S)));
    this._glow(L.glow, x, y + 1.2 * S, z, 7 * S, 0.15, 3.5, 2.0, 0.9);
    this._glow(L.flat, x, y + 0.05, z, 9 * S, 0.6, 1.6, 0.8, 0.25).add = 1;
    // fireball
    for (let i = 0; i < n(44); i++) {
      _v.set(rnd(-1, 1), Math.random() * 0.9 + 0.15, rnd(-1, 1)).normalize();
      const r = rnd(0.2, 1.3) * S, sp = rnd(4, 10) * S;
      const hot = i < n(10);
      const p = this._spawn(L.fire, x + _v.x * r, y + 0.4 + _v.y * r, z + _v.z * r, _v.x * sp, _v.y * sp, _v.z * sp,
        rnd(0.9, 1.6), rnd(2.6, 4.2) * S, hot ? 2.6 : rnd(1.8, 2.2), hot ? 1.5 : rnd(0.75, 1.0), hot ? 0.7 : rnd(0.22, 0.32), 1);
      p.drag = 3.5; p.lift = 4; p.windK = 0.3; p.grow = 0.8; p.add = 0.35; p.frame0 = rnd(0, 3); p.rotation = rnd(0, 6.28); p.spin = rnd(-1, 1); p.gy = y;
    }
    // low licking flames thrown sideways
    for (let i = 0; i < n(10); i++) {
      const a = Math.random() * 6.283, sp = rnd(6, 10) * S;
      const p = this._spawn(L.fire, x, y + 0.5, z, Math.cos(a) * sp, rnd(0.5, 2), Math.sin(a) * sp,
        rnd(0.5, 0.9), rnd(1.4, 2.4) * S, 3, 2.2, 1.6, 1);
      p.drag = 3; p.lift = 2; p.windK = 0.5; p.frame0 = rnd(0, 4); p.rotation = rnd(0, 6.28); p.gy = y;
    }
    // shock-wave ring (hot) + dust ring
    this._spawn(L.ring, x, y + 0.08, z, 0, 0, 0, 0.4, 13 * S, 1.4, 0.7, 0.3, 1).add = 1;
    this._spawn(L.ring, x, y + 0.06, z, 0, 0, 0, 1.3, 20 * S, 0.4, 0.22, 0.12, 0.18).add = 0;
    for (let i = 0; i < n(18); i++) {
      const a = (i / n(18)) * 6.283 + rnd(-0.2, 0.2), sp = rnd(9, 14) * S;
      const p = this._spawn(L.dust, x + Math.cos(a) * 1.5 * S, y + 0.5, z + Math.sin(a) * 1.5 * S, Math.cos(a) * sp, rnd(0.3, 1.2), Math.sin(a) * sp,
        rnd(1.6, 2.6), rnd(1.8, 2.8) * S, 0.62, 0.33, 0.17, 0.7);
      p.drag = 2.4; p.lift = 0.3; p.windK = 0.6; p.grow = 1.6; p.spin = rnd(-0.6, 0.6); p.rotation = rnd(0, 6.28); p.gy = y;
    }
    // sparks + embers
    for (let i = 0; i < n(40); i++) {
      _v.set(rnd(-1, 1), rnd(0.2, 1.2), rnd(-1, 1)).normalize();
      this._spark(x, y + 0.8 * S, z, _v.x, _v.y, _v.z, rnd(9, 24) * Math.sqrt(S), rnd(0.6, 1.4), y);
    }
    for (let i = 0; i < n(14); i++) this._ember(x + rnd(-1, 1) * S, y + rnd(0.5, 2) * S, z + rnd(-1, 1) * S, 2.2 * S);
    // debris chunks
    for (let i = 0; i < n(14); i++) {
      const a = Math.random() * 6.283, sp = rnd(3, 9) * S;
      const g = rnd(0.04, 0.09);
      const p = this._spawn(L.debris, x, y + 0.8, z, Math.cos(a) * sp, rnd(6, 13) * Math.sqrt(S), Math.sin(a) * sp, rnd(1.6, 2.4), rnd(0.25, 0.55) * S, g, g * 0.9, g * 0.8, 1);
      p.lift = -18; p.drag = 0.4; p.bounce = true; p.gy = y; p.spin = rnd(-9, 9); p.uvTile = (Math.random() * 4) | 0;
    }
    // thick black smoke burst
    for (let i = 0; i < n(16); i++) {
      _v.set(rnd(-1, 1), rnd(0.3, 1), rnd(-1, 1)).normalize();
      const p = this._smokePuff(x + _v.x * 1.4 * S, y + (1 + _v.y * 1.5) * S, z + _v.z * 1.4 * S, S * 1.9, 0.05, 0.9, y);
      p.velocity.set(_v.x * rnd(2, 5) * S, rnd(2, 4), _v.z * rnd(2, 5) * S);
      p.drag = 1.1; p.life = rnd(4, 6); p.grow = 1.6;
    }
    // lingering column + dying ground flames
    let t = 0, accS = 0, accF = 0;
    this._add((dt) => {
      t += dt;
      const k = Math.max(0, 1 - t / 3.5);
      accS += dt * 9 * S * Math.pow(k, 0.7);
      accF += dt * 22 * S * Math.max(0, 1 - t / 3);
      for (; accS >= 1; accS--) {
        const p = this._smokePuff(x + rnd(-0.8, 0.8) * S, y + 1.4 * S, z + rnd(-0.8, 0.8) * S, S * 1.5, 0.05, 0.88, y);
        p.velocity.y = rnd(2.5, 4); p.life = rnd(4, 5.5);
      }
      for (; accF >= 1; accF--) this._flame(x + rnd(-1.2, 1.2) * S, y + 0.3, z + rnd(-1.2, 1.2) * S, S * 0.9, k);
      return t < 3.5;
    });
  }

  _persistent(pos, tick) {
    const h = { pos: pos.clone(), I: 1, alive: true };
    const e = this._add((dt) => (h.alive ? (h.I > 0.001 && tick(dt, h), true) : false));
    return {
      setIntensity: (t) => { h.I = Math.min(1, Math.max(0, t)); },
      setPosition: (v) => { h.pos.copy(v); },
      stop: () => { h.alive = false; this._emitters.delete(e); },
    };
  }

  fire(pos, { scale = 1, smoke = true } = {}) {
    const s = scale;
    let aF = 0, aS = 0, aE = 0, aG = 0;
    return this._persistent(pos, (dt, h) => {
      const I = h.I, P = h.pos;
      aF += dt * 42 * s * (0.25 + 0.75 * I);
      aS += smoke ? dt * 9 * s * (0.5 + 0.5 * I) : 0;
      aE += dt * 4 * I * s;
      aG += dt * 6;
      for (; aF >= 1; aF--) {
        const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * 0.9 * s;
        this._flame(P.x + Math.cos(a) * r, P.y + 0.3, P.z + Math.sin(a) * r, s, I);
      }
      for (; aS >= 1; aS--) {
        this._smokePuff(P.x + rnd(-0.5, 0.5) * s + 0.6 * s, P.y + 1.6 * s * (0.6 + 0.4 * I), P.z + rnd(-0.5, 0.5) * s, s * (0.6 + 0.4 * I), rnd(0.035, 0.07), 0.85, P.y);
      }
      for (; aE >= 1; aE--) this._ember(P.x + rnd(-0.6, 0.6) * s, P.y + 1 * s, P.z + rnd(-0.6, 0.6) * s, 1);
      for (; aG >= 1; aG--) {
        const p = this._glow(this.L.flat, P.x + 0.4 * s, P.y + 0.05, P.z, rnd(6, 7.5) * s * (0.5 + 0.5 * I), 0.5, 1.4 * I, 0.6 * I, 0.18 * I);
        p.add = 1;
      }
    });
  }

  smoke(pos, { scale = 1, dark = true } = {}) {
    const s = scale;
    let acc = 0;
    return this._persistent(pos, (dt, h) => {
      acc += dt * 6 * s * (0.3 + 0.7 * h.I);
      for (; acc >= 1; acc--) {
        const P = h.pos;
        this._smokePuff(P.x + rnd(-0.6, 0.6) * s, P.y + 0.8 * s, P.z + rnd(-0.6, 0.6) * s, s * (0.6 + 0.4 * h.I),
          dark ? rnd(0.035, 0.07) : rnd(0.28, 0.4), dark ? 0.85 : 0.55, P.y);
      }
    });
  }

  muzzle(pos, dir) {
    const L = this.L;
    _v.copy(dir).normalize();
    const p = this._glow(L.glow, pos.x + _v.x * 0.3, pos.y + _v.y * 0.3, pos.z + _v.z * 0.3, rnd(0.9, 1.3), 0.05, 5, 3.4, 1.5);
    p.add = 1;
    const f = this._spawn(L.fire, pos.x, pos.y, pos.z, _v.x * 8, _v.y * 8, _v.z * 8, 0.07, rnd(0.6, 0.8), 4, 2.6, 1.6, 1);
    f.add = 0.85; f.rotation = rnd(0, 6.28);
    if (Math.random() < 0.6) {
      const d = this._cone(_v, 0.25);
      this._spark(pos.x, pos.y, pos.z, d.x, d.y, d.z, rnd(16, 26), rnd(0.1, 0.18), -1e9);
    }
  }

  impact(pos, normal, surface = 'ground') {
    const L = this.L, nrm = _v.copy(normal || _v.set(0, 1, 0)).normalize();
    const nx = nrm.x, ny = nrm.y, nz = nrm.z;
    if (surface === 'metal') {
      this._glow(L.glow, pos.x, pos.y, pos.z, 0.8, 0.06, 5, 3.8, 2.2).add = 1;
      for (let i = 0; i < 10; i++) {
        const d = this._cone(_v.set(nx, ny, nz), 0.9);
        this._spark(pos.x, pos.y, pos.z, d.x, d.y, d.z, rnd(6, 16), rnd(0.25, 0.6), pos.y - 1.2);
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const p = this._spawn(L.dust, pos.x + rnd(-0.2, 0.2), pos.y + 0.3, pos.z + rnd(-0.2, 0.2), nx * 1.5 + rnd(-0.6, 0.6), ny * 1.5 + rnd(0, 0.8), nz * 1.5 + rnd(-0.6, 0.6),
          rnd(0.8, 1.2), rnd(0.8, 1.3), 0.62, 0.33, 0.17, 0.75);
        p.drag = 2; p.grow = 1.5; p.windK = 0.5; p.rotation = rnd(0, 6.28); p.gy = pos.y;
      }
      for (let i = 0; i < 5; i++) {
        const d = this._cone(_v.set(nx, ny, nz), 0.7);
        const g = rnd(0.12, 0.22);
        const p = this._spawn(L.debris, pos.x, pos.y + 0.05, pos.z, d.x * rnd(3, 7), d.y * rnd(3, 7), d.z * rnd(3, 7), rnd(0.8, 1.2), rnd(0.08, 0.16), g * 1.3, g, g * 0.7, 1);
        p.lift = -18; p.bounce = true; p.gy = pos.y; p.uvTile = (Math.random() * 4) | 0; p.spin = rnd(-8, 8);
      }
    }
  }

  /** Tire puncture on spikes: quick bright pop, ground shock ring, burst of pale air puffs, rubber bits. */
  tirePop(pos) {
    const L = this.L, { x, y, z } = pos;
    this._glow(L.glow, x, y, z, 1.1, 0.07, 3.2, 3.2, 3.0).add = 1;
    this._spawn(L.ring, x, y + 0.05, z, 0, 0, 0, 0.35, 3.2, 0.9, 0.9, 0.95, 0.5).add = 0;
    for (let i = 0; i < 14; i++) { // air jet: fast, high drag, expands and fades in ~0.6 s
      const a = Math.random() * 6.283, sp = rnd(3, 7);
      const g = rnd(0.85, 1.0);
      const p = this._spawn(L.smoke, x, y + rnd(0, 0.2), z, Math.cos(a) * sp, rnd(0.6, 2.2), Math.sin(a) * sp,
        rnd(0.45, 0.8), rnd(0.5, 0.9), g, g, g * 1.04, 0.55);
      p.drag = 5; p.grow = 3.2; p.lift = 0.3; p.windK = 0.6; p.rotation = rnd(0, 6.28); p.spin = rnd(-1.5, 1.5);
      p.uvTile = (Math.random() * 4) | 0; p.gy = y - 0.3;
    }
    for (let i = 0; i < 6; i++) { // rubber shreds
      const d = this._cone(_v.set(0, 1, 0), 0.9), g = rnd(0.05, 0.1);
      const p = this._spawn(L.debris, x, y, z, d.x * rnd(3, 6), d.y * rnd(3, 6), d.z * rnd(3, 6), rnd(0.6, 1), rnd(0.06, 0.12), g, g, g, 1);
      p.lift = -18; p.bounce = true; p.gy = y - 0.3; p.uvTile = (Math.random() * 4) | 0; p.spin = rnd(-8, 8);
    }
  }

  sparks(pos, dir, count = 12) {
    _v.copy(dir || _v.set(0, 1, 0));
    if (_v.lengthSq() < 1e-6) _v.set(0, 1, 0);
    const d0 = _v.normalize().clone();
    this._glow(this.L.glow, pos.x, pos.y, pos.z, 1.0, 0.07, 5, 3.6, 1.8).add = 1;
    for (let i = 0; i < count; i++) {
      const d = this._cone(d0, 0.6);
      this._spark(pos.x, pos.y, pos.z, d.x, d.y, d.z, rnd(6, 18), rnd(0.3, 0.8), Math.max(0, pos.y - 1.5));
    }
  }

  wheelDust() {
    let acc = 0;
    return {
      emit: (pos, vel, intensity = 1) => {
        if (!(intensity > 0.01)) return;
        const I = Math.min(1, intensity);
        const sp = vel ? Math.hypot(vel.x, vel.z) : 0;
        acc += this._dt * Math.max(14, sp / 1.1) * I;
        for (; acc >= 1; acc--) {
          const vx = vel ? vel.x : 0, vz = vel ? vel.z : 0;
          const p = this._spawn(this.L.dust, pos.x + rnd(-0.3, 0.3), Math.max(pos.y, 0) + 0.35, pos.z + rnd(-0.3, 0.3),
            vx * 0.25 + rnd(-0.8, 0.8), rnd(0.4, 1.2), vz * 0.25 + rnd(-0.8, 0.8),
            rnd(1.0, 1.8) * (0.7 + 0.5 * I), rnd(1.1, 1.7) * (0.6 + 0.6 * I), 0.66 * rnd(0.92, 1.08), 0.34, 0.16, 0.22 + 0.5 * I);
          p.drag = 1.6; p.lift = 0.15; p.windK = 0.5; p.grow = 2.2; p.spin = rnd(-0.6, 0.6); p.rotation = rnd(0, 6.28); p.gy = pos.y - 0.5;
        }
      },
    };
  }

  skidSmoke(pos, intensity = 1) {
    const e = this._dt * 18 * Math.min(1, Math.max(0, intensity));
    let n = Math.floor(e) + (Math.random() < e % 1 ? 1 : 0);
    for (; n > 0; n--) {
      const g = rnd(0.55, 0.65);
      const p = this._spawn(this.L.dust, pos.x + rnd(-0.2, 0.2), Math.max(pos.y, 0) + 0.3, pos.z + rnd(-0.2, 0.2), rnd(-0.6, 0.6), rnd(0.4, 1), rnd(-0.6, 0.6),
        rnd(1.6, 2.4), rnd(0.9, 1.4), g * 1.08, g, g * 0.86, 0.45 * Math.min(1, intensity));
      p.drag = 1.2; p.lift = 0.25; p.windK = 0.7; p.grow = 2.5; p.spin = rnd(-0.5, 0.5); p.rotation = rnd(0, 6.28); p.gy = pos.y - 0.5;
    }
  }

  rocketTrail(obj3d) {
    const tr = this._track(obj3d), L = this.L;
    let alive = true, acc = 0, accF = 0;
    const e = this._add((dt) => {
      if (!alive || !obj3d.parent) return false;
      this._retrack(obj3d, tr, dt);
      const dist = tr.pos.distanceTo(tr.prev), speed = tr.vel.length();
      const dir = speed > 0.5 ? _v.copy(tr.vel).divideScalar(speed) : _v.set(0, 0, 0);
      const P = tr.pos;
      // hot core sticks to the rocket
      for (let i = 0; i < 2; i++) {
        const p = this._glow(L.glow, P.x - dir.x * 0.3 * i, P.y - dir.y * 0.3 * i, P.z - dir.z * 0.3 * i, rnd(0.8, 1.1), 0.04, 5, 3.4, 1.8);
        p.velocity.copy(tr.vel); p.add = 1;
      }
      accF += dt * 90;
      for (; accF >= 1; accF--) {
        const f = Math.random();
        const p = this._spawn(L.fire, tr.prev.x + (P.x - tr.prev.x) * f, tr.prev.y + (P.y - tr.prev.y) * f, tr.prev.z + (P.z - tr.prev.z) * f,
          tr.vel.x * 0.3 - dir.x * 5, tr.vel.y * 0.3 - dir.y * 5, tr.vel.z * 0.3 - dir.z * 5, rnd(0.08, 0.15), rnd(0.4, 0.6), 3.2, 2.2, 1.4, 1);
        p.add = 0.8; p.rotation = rnd(0, 6.28); p.drag = 3;
      }
      acc += dist / 0.45;
      for (; acc >= 1; acc--) {
        const f = Math.random();
        const g = rnd(0.32, 0.42);
        const p = this._spawn(L.smoke, tr.prev.x + (P.x - tr.prev.x) * f + rnd(-0.1, 0.1), tr.prev.y + (P.y - tr.prev.y) * f, tr.prev.z + (P.z - tr.prev.z) * f + rnd(-0.1, 0.1),
          rnd(-0.6, 0.6), rnd(-0.2, 0.6), rnd(-0.6, 0.6), rnd(1.4, 2.0), rnd(0.45, 0.6), g * 1.1, g, g * 0.86, 0.55);
        p.drag = 1.5; p.lift = 0.2; p.windK = 0.5; p.grow = 3; p.spin = rnd(-0.5, 0.5); p.rotation = rnd(0, 6.28);
        p.uvTile = (Math.random() * 4) | 0;
      }
      return true;
    });
    return { stop: () => { alive = false; this._emitters.delete(e); } };
  }

  nitro(obj3d) {
    const tr = this._track(obj3d), L = this.L;
    let active = false, aF = 0, aC = 0, aS = 0, aB = 0;
    const dir = new THREE.Vector3();
    this._add((dt) => {
      if (!obj3d.parent) return false;
      this._retrack(obj3d, tr, dt);
      if (!active) return true;
      const e = obj3d.matrixWorld.elements;
      dir.set(-e[8], -e[9], -e[10]).normalize(); // exhaust along the object's world -Z
      const P = tr.pos, Q = tr.prev, V = tr.vel;
      aC += dt * 160; aF += dt * 100; aS += dt * 10; aB += dt * 60;
      for (; aC >= 1; aC--) {
        const k = rnd(0, 0.55);
        const p = this._glow(L.glow, P.x + dir.x * k, P.y + dir.y * k, P.z + dir.z * k, rnd(0.45, 0.7), rnd(0.05, 0.08), 0.8, 1.6, 6);
        p.velocity.set(V.x + dir.x * 3, V.y + dir.y * 3, V.z + dir.z * 3); p.add = 1;
      }
      for (; aB >= 1; aB--) { // blue-violet cone between the nozzle and the orange flame
        const k = rnd(0.1, 0.9);
        const p = this._glow(L.glow, P.x + dir.x * k, P.y + dir.y * k, P.z + dir.z * k, rnd(0.3, 0.45), rnd(0.1, 0.16), 0.6, 1.0, 5.5);
        p.velocity.set(V.x + dir.x * 6, V.y + dir.y * 6, V.z + dir.z * 6); p.add = 1;
      }
      for (; aF >= 1; aF--) {
        const f = Math.random(), age = (1 - f) * dt, sp = rnd(7, 11), hot = Math.random() < 0.4; // hot yellow / deep orange
        const p = this._spawn(L.fire, Q.x + (P.x - Q.x) * f + dir.x * 0.4, Q.y + (P.y - Q.y) * f + dir.y * 0.4, Q.z + (P.z - Q.z) * f + dir.z * 0.4,
          V.x * 0.55 + dir.x * sp + rnd(-0.5, 0.5), V.y * 0.55 + dir.y * sp + rnd(0, 0.5), V.z * 0.55 + dir.z * sp + rnd(-0.5, 0.5),
          rnd(0.14, 0.24), rnd(0.55, 0.9), hot ? 4.2 : 3.4, hot ? 3.0 : 1.5, hot ? 1.4 : 0.55, 1);
        p.add = 0.75; p.grow = 0.8; p.drag = 2; p.lift = 0.5; p.frame0 = rnd(0, 4); p.rotation = rnd(0, 6.28);
        p.position.addScaledVector(p.velocity, age); p.age = age;
      }
      for (; aS >= 1; aS--) {
        const g = rnd(0.1, 0.16);
        const p = this._spawn(L.smoke, P.x + dir.x * 1.6, P.y + dir.y * 1.6 + 0.2, P.z + dir.z * 1.6, V.x * 0.2 + dir.x * 3, rnd(0.3, 0.9), V.z * 0.2 + dir.z * 3,
          rnd(1.2, 1.8), rnd(0.7, 0.9), g, g, g, 0.6);
        p.drag = 1.4; p.lift = 0.3; p.windK = 0.6; p.grow = 1.5; p.rotation = rnd(0, 6.28); p.uvTile = (Math.random() * 4) | 0;
      }
      return true;
    });
    return { setActive: (on) => { active = !!on; } };
  }

  /** Refinery flare-stack flame at `pos` (top of the stack). Returns { setIntensity, setPosition, stop }. */
  flare(pos) {
    const L = this.L;
    let aF = 0, aG = 0, aS = 0;
    return this._persistent(pos, (dt, h) => {
      const I = h.I, P = h.pos;
      aF += dt * 55 * I; aG += dt * 12 * I; aS += dt * 2.5 * I;
      for (; aF >= 1; aF--) {
        const p = this._spawn(L.fire, P.x + rnd(-0.3, 0.3), P.y + 0.2, P.z + rnd(-0.3, 0.3), rnd(-0.8, 0.8), rnd(5, 7.5), rnd(-0.8, 0.8),
          rnd(0.9, 1.4), rnd(1.6, 2.6), rnd(3, 3.6), rnd(2.4, 2.8), rnd(1.7, 2), 1);
        p.lift = 3; p.drag = 0.9; p.windK = 1.7; p.grow = 0.9; p.frame0 = rnd(0, 2); p.rotation = rnd(-0.6, 0); p.add = 0.65;
      }
      for (; aG >= 1; aG--) {
        const p = this._glow(L.glow, P.x + 0.5, P.y + 1.2, P.z, rnd(4, 5), 0.25, 2.0, 1.0, 0.35);
        p.velocity.set(WIND_X, 3, 0); p.add = 1;
      }
      for (; aS >= 1; aS--) {
        const p = this._smokePuff(P.x + 3, P.y + 5, P.z, 1.4, 0.12, 0.35, -1e9);
        p.velocity.set(WIND_X, 3, 0); p.life = 5; p.grow = 2;
      }
    });
  }

  damageSmoke(obj3d) {
    const tr = this._track(obj3d), L = this.L;
    let I = 0.5, alive = true, acc = 0, accF = 0;
    const e = this._add((dt) => {
      if (!alive || !obj3d.parent) return false;
      this._retrack(obj3d, tr, dt);
      acc += dt * (3 + 15 * I);
      for (; acc >= 1; acc--) {
        const P = tr.pos, g = 0.32 + (0.05 - 0.32) * I;
        const p = this._spawn(L.smoke, P.x + rnd(-0.2, 0.2), P.y + rnd(0, 0.2), P.z + rnd(-0.2, 0.2),
          tr.vel.x * 0.35 + rnd(-0.4, 0.4), rnd(1.5, 2.5), tr.vel.z * 0.35 + rnd(-0.4, 0.4),
          rnd(1.6, 2.6), 0.5 + 0.6 * I, g * 1.15, g, g * 0.82, 0.45 + 0.4 * I);
        p.drag = 0.9; p.lift = 0.6; p.windK = 1; p.grow = 2.5; p.spin = rnd(-0.5, 0.5); p.rotation = rnd(0, 6.28); p.uvTile = (Math.random() * 4) | 0;
      }
      if (I > 0.6) {
        accF += dt * 28 * (I - 0.6) / 0.4;
        for (; accF >= 1; accF--) this._flame(tr.pos.x + rnd(-0.25, 0.25), tr.pos.y, tr.pos.z + rnd(-0.25, 0.25), 0.45, I);
      }
      return true;
    });
    return {
      setIntensity: (t) => { I = Math.min(1, Math.max(0, t)); },
      stop: () => { alive = false; this._emitters.delete(e); },
    };
  }

  dispose() {
    this._emitters.clear();
    for (const k in this.L) this.L[k].sys.dispose();
    for (const b of this.renderer.batches) { b.geometry.dispose(); b.material.dispose(); }
    this.renderer.removeFromParent();
    for (const m of this._mats) m.dispose();
    for (const k in this.tex) this.tex[k].dispose();
  }
}
