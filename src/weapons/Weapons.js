// Machine gun (hitscan), homing rockets, mines (SPEC.md §10), spikes (puncture slowdown). Damage/explosions are delegated to the game.
import * as THREE from 'three';
import { QUERY } from '../physics/Physics.js';
import { createRocketModel, createMineModel, createSpikesModel } from '../world/props/trackside.js';
import { SLOW_MUL } from '../vehicles/Car.js';

export const AMMO_START = { mg: 180, rocket: 2, mine: 1, spikes: 1 };
export const AMMO_MAX = { mg: 300, rocket: 6, mine: 4, spikes: 4 };

const MG_INTERVAL = 0.08, MG_RANGE = 60, MG_DAMAGE = 1.5, MG_SPREAD = 0.026;
const ROCKET_SPEED = 55, ROCKET_TURN = 1.6, ROCKET_LIFE = 3, ROCKET_CONE = Math.cos(THREE.MathUtils.degToRad(25));
const MINE_ARM = 0.7, MINE_RADIUS = 2.2;
const SPIKE_ARM = 0.5, SPIKE_RADIUS = 2.0, SPIKE_TTL = 25, SLOW_TIME = 5;

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Vector3();

export class Weapons {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.rockets = [];
    this.mines = [];
    this.spikes = [];
    this.rocketProto = createRocketModel();
    this.mineProto = createMineModel();
    this.spikesProto = createSpikesModel();
    // tracer pool
    const geo = new THREE.BoxGeometry(0.07, 0.07, 1);
    geo.translate(0, 0, 0.5);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 4.2, 1.6), toneMapped: false });
    this.tracers = new THREE.InstancedMesh(geo, mat, 96);
    this.tracers.frustumCulled = false;
    this.tracers.count = 0;
    this.tracerList = [];
    game.scene.add(this.tracers);
  }

  initCar(car) {
    car.ammo = { ...AMMO_START };
    car.wpn = { mgCd: 0, rocketCd: 0, mineCd: 0, spikeCd: 0, prevRocket: false, prevMine: false, prevSpikes: false };
  }

  reset() {
    for (const r of this.rockets) this._removeRocket(r);
    for (const m of this.mines) this.game.scene.remove(m.mesh);
    for (const s of this.spikes) this.game.scene.remove(s.mesh);
    this.rockets.length = 0;
    this.mines.length = 0;
    this.spikes.length = 0;
    this.tracerList.length = 0;
  }

  step(dt) {
    for (const car of this.game.cars) {
      if (!car.alive || !car.ammo || car.finished) continue;
      const c = car.controls, w = car.wpn;
      w.mgCd -= dt; w.rocketCd -= dt; w.mineCd -= dt; w.spikeCd -= dt;
      if (this.game.state !== 'racing') { w.prevRocket = c.fireRocket; w.prevMine = c.dropMine; w.prevSpikes = c.dropSpikes; continue; }
      if (c.fireMG && w.mgCd <= 0 && car.ammo.mg > 0) { w.mgCd = MG_INTERVAL; car.ammo.mg--; this._fireMG(car); }
      if (c.fireRocket && !w.prevRocket && w.rocketCd <= 0 && car.ammo.rocket > 0) { w.rocketCd = 0.6; car.ammo.rocket--; this._fireRocket(car); }
      if (c.dropMine && !w.prevMine && w.mineCd <= 0 && car.ammo.mine > 0) { w.mineCd = 0.8; car.ammo.mine--; this._dropMine(car); }
      if (c.dropSpikes && !w.prevSpikes && w.spikeCd <= 0 && car.ammo.spikes > 0) { w.spikeCd = 0.8; car.ammo.spikes--; this._dropSpikes(car); }
      w.prevRocket = c.fireRocket; w.prevMine = c.dropMine; w.prevSpikes = c.dropSpikes;
    }
    this._stepRockets(dt);
    this._stepMines(dt);
    this._stepSpikes(dt);
  }

  _muzzle(car, which, out) {
    const m = car.model?.muzzles?.[which];
    if (m) return m.getWorldPosition(out);
    const t = car.body.translation(), { fwd, up } = car.basis();
    return out.set(t.x + fwd.x * 2.3 + up.x * 0.4, t.y + fwd.y * 2.3 + up.y * 0.4, t.z + fwd.z * 2.3 + up.z * 0.4);
  }

  _fireMG(car) {
    const g = this.game;
    const o = this._muzzle(car, 'mg', _m);
    g.audio.hold(car, 'machineGun', { x: o.x, z: o.z });
    const { fwd } = car.basis();
    _d.set(fwd.x + (Math.random() - 0.5) * MG_SPREAD * 2, fwd.y * 0.3 - 0.01, fwd.z + (Math.random() - 0.5) * MG_SPREAD * 2).normalize();
    const ry = car.body.translation().y + 0.3;
    const hit = g.physics.raycast(o.x, ry, o.z, _d.x, _d.y, _d.z, MG_RANGE, QUERY.WEAPON, car.body);
    const len = hit ? hit.dist : MG_RANGE;
    this._tracer(o, _d, len);
    g.fx?.muzzle(o.clone(), _d.clone());
    if (!hit) {
      // stray rounds land somewhere down range: bullet marks on the track
      if (Math.random() < 0.5) { const k = MG_RANGE * (0.55 + Math.random() * 0.45); g.memory.bulletMark(o.x + _d.x * k, o.z + _d.z * k); }
      return;
    }
    const owner = hit.owner;
    const p = new THREE.Vector3(hit.x, hit.y, hit.z), n = new THREE.Vector3(hit.nx, hit.ny, hit.nz);
    if (owner && owner.isCar) {
      g.damage(owner, MG_DAMAGE, car, 'mg');
      g.fx?.impact(p, n, 'metal');
    } else if (owner && owner.type === 'barrel') {
      g.barrels.damage(owner.barrel, MG_DAMAGE, car);
      g.fx?.impact(p, n, 'metal');
    } else if (owner && (owner.type === 'wreck' || owner.type === 'debris')) {
      g.fx?.impact(p, n, 'metal');
    } else {
      g.fx?.impact(p, n, hit.y < 0.2 ? 'ground' : 'metal');
      if (hit.y < 0.2) g.memory.bulletMark(hit.x, hit.z);
    }
  }

  _tracer(o, d, len) {
    if (this.tracerList.length >= 96) this.tracerList.shift();
    this.tracerList.push({ o: o.clone(), d: d.clone(), len, t: 0, life: Math.min(0.12, len / 300 + 0.03) });
  }

  updateVisuals(dt) {
    const list = this.tracerList, im = this.tracers, dummy = this._dummy || (this._dummy = new THREE.Object3D());
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const tr = list[i];
      tr.t += dt;
      if (tr.t > tr.life) { list.splice(i, 1); continue; }
      const head = Math.min(tr.len, (tr.t / tr.life) * tr.len + 4);
      const segLen = Math.min(4.5, head);
      dummy.position.copy(tr.o).addScaledVector(tr.d, head - segLen);
      dummy.lookAt(_v.copy(dummy.position).add(tr.d));
      dummy.scale.set(1, 1, segLen);
      dummy.updateMatrix();
      im.setMatrixAt(n++, dummy.matrix);
    }
    im.count = n;
    im.instanceMatrix.needsUpdate = true;
    // rockets and mines visuals
    for (const r of this.rockets) {
      r.mesh.position.copy(r.pos);
      r.mesh.lookAt(_v.copy(r.pos).add(r.vel));
    }
    for (const m of this.mines) {
      m.blink += dt;
      if (m.light) m.light.visible = m.armed ? (m.blink % 0.6) < 0.3 : true;
    }
  }

  _fireRocket(car) {
    const g = this.game;
    const o = this._muzzle(car, 'rocket', new THREE.Vector3());
    const { fwd } = car.basis();
    const dir = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
    // lock the best target in the forward cone
    let target = null, best = Infinity;
    for (const other of g.cars) {
      if (other === car || !other.alive) continue;
      const t = other.body.translation();
      _v.set(t.x - o.x, 0, t.z - o.z);
      const dist = _v.length();
      if (dist > 90 || dist < 2) continue;
      if (_v.normalize().dot(dir) < ROCKET_CONE) continue;
      if (dist < best) { best = dist; target = other; }
    }
    const v = car.body.linvel();
    const mesh = this.rocketProto.clone();
    g.scene.add(mesh);
    const r = {
      owner: car, target, pos: o.clone().setY(Math.max(0.9, o.y)), life: ROCKET_LIFE, age: 0, mesh,
      vel: dir.clone().multiplyScalar(ROCKET_SPEED + Math.max(0, v.x * dir.x + v.z * dir.z) * 0.5),
    };
    mesh.position.copy(r.pos);
    r.trail = g.fx?.rocketTrail(mesh);
    g.audio.play('rocketLauncher', o);
    this.rockets.push(r);
  }

  _stepRockets(dt) {
    const g = this.game;
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.age += dt; r.life -= dt;
      if (r.target && r.target.alive) {
        const t = r.target.body.translation();
        _d.set(t.x - r.pos.x, 0, t.z - r.pos.z).normalize();
        const cur = Math.atan2(r.vel.x, r.vel.z), want = Math.atan2(_d.x, _d.z);
        let da = want - cur; da = Math.atan2(Math.sin(da), Math.cos(da));
        const turn = THREE.MathUtils.clamp(da, -ROCKET_TURN * dt, ROCKET_TURN * dt);
        const sp = Math.hypot(r.vel.x, r.vel.z), na = cur + turn;
        r.vel.set(Math.sin(na) * sp, 0, Math.cos(na) * sp);
      }
      const stepLen = r.vel.length() * dt;
      _d.copy(r.vel).normalize();
      const hit = g.physics.raycast(r.pos.x, r.pos.y, r.pos.z, _d.x, _d.y, _d.z, stepLen + 0.6, QUERY.WEAPON, r.owner.body);
      let boom = null, direct = null;
      if (hit) { boom = new THREE.Vector3(hit.x, hit.y, hit.z); if (hit.owner?.isCar) direct = hit.owner; }
      if (!boom) {
        for (const c of g.cars) {
          if (c === r.owner || !c.alive || c.ghost) continue;
          const t = c.body.translation();
          if ((t.x - r.pos.x) ** 2 + (t.z - r.pos.z) ** 2 < 2.2 * 2.2) { boom = r.pos.clone(); direct = c; break; }
        }
      }
      if (!boom && r.life <= 0) boom = r.pos.clone();
      if (boom) {
        boom.y = Math.max(0.3, boom.y);
        if (direct) g.damage(direct, 20, r.owner, 'rocket');
        g.explode(boom, { radius: 6, damage: 28, impulse: 9000, attacker: r.owner, scale: 0.7, crater: 3.2, cause: 'rocket' });
        this._removeRocket(r);
        this.rockets.splice(i, 1);
        continue;
      }
      r.pos.addScaledVector(r.vel, dt);
    }
  }

  _removeRocket(r) {
    r.trail?.stop();
    this.game.scene.remove(r.mesh);
  }

  /** Rockets currently homing on this car. */
  isTargeted(car) { return this.rockets.some((r) => r.target === car); }

  _dropMine(car) {
    const g = this.game;
    const t = car.body.translation(), { fwd } = car.basis();
    const group = this.mineProto.group.clone();
    const light = group.getObjectByName(this.mineProto.light.name) || null;
    const pos = new THREE.Vector3(t.x - fwd.x * 3, 0.05, t.z - fwd.z * 3);
    group.position.copy(pos);
    g.scene.add(group);
    this.mines.push({ owner: car, pos, armT: MINE_ARM, armed: false, mesh: group, light, blink: 0 });
  }

  _stepMines(dt) {
    const g = this.game;
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      if (!m) continue; // a chain reaction above removed mines below this index
      if (!m.armed) { m.armT -= dt; if (m.armT <= 0) m.armed = true; continue; }
      for (const c of g.cars) {
        if (!c.alive || c.ghost) continue;
        const t = c.body.translation();
        if ((t.x - m.pos.x) ** 2 + (t.z - m.pos.z) ** 2 < MINE_RADIUS * MINE_RADIUS) {
          g.scene.remove(m.mesh);
          this.mines.splice(i, 1);
          g.damage(c, 20, m.owner, 'mine');
          c.body.applyImpulse({ x: (Math.random() - 0.5) * 2500, y: 7500, z: (Math.random() - 0.5) * 2500 }, true);
          c.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * 2500, y: 0, z: (Math.random() - 0.5) * 2500 }, true);
          g.explode(m.pos.clone().setY(0.3), { radius: 5, damage: 25, impulse: 6000, attacker: m.owner, scale: 0.8, crater: 3.6, cause: 'mine' });
          break;
        }
      }
    }
  }

  _dropSpikes(car) {
    const t = car.body.translation(), { fwd } = car.basis();
    const mesh = this.spikesProto.clone();
    const pos = new THREE.Vector3(t.x - fwd.x * 3, 0.02, t.z - fwd.z * 3);
    mesh.position.copy(pos);
    mesh.rotation.y = Math.atan2(fwd.x, fwd.z); // strip lies across the road
    this.game.scene.add(mesh);
    this.spikes.push({ owner: car, pos, armT: SPIKE_ARM, ttl: SPIKE_TTL, mesh });
  }

  _stepSpikes(dt) {
    for (let i = this.spikes.length - 1; i >= 0; i--) {
      const s = this.spikes[i];
      if ((s.ttl -= dt) <= 0) { this.game.scene.remove(s.mesh); this.spikes.splice(i, 1); continue; }
      if ((s.armT -= dt) > 0) continue;
      for (const c of this.game.cars) {
        if (!c.alive || c.ghost) continue;
        const t = c.body.translation();
        if ((t.x - s.pos.x) ** 2 + (t.z - s.pos.z) ** 2 < SPIKE_RADIUS * SPIKE_RADIUS && t.y < 3) {
          this.game.scene.remove(s.mesh);
          this.spikes.splice(i, 1);
          this._puncture(c, s);
          break;
        }
      }
    }
  }

  /** Spikes hit: instant -20% speed, then 5 s reduced top speed/engine (Car.slowT), air puff + pop. */
  _puncture(car, s) {
    const g = this.game, v = car.body.linvel();
    car.body.setLinvel({ x: v.x * SLOW_MUL, y: v.y, z: v.z * SLOW_MUL }, true);
    car.slowT = SLOW_TIME;
    // puff at the wheel nearest to the spikes
    let wp = null, best = Infinity;
    for (const w of car.wheelState) {
      const d = (w.x - s.pos.x) ** 2 + (w.z - s.pos.z) ** 2;
      if (d < best) { best = d; wp = w; }
    }
    const p = wp ? new THREE.Vector3(wp.x, Math.max(0.2, wp.y - 0.35), wp.z) : s.pos.clone().setY(0.3);
    g.fx?.tirePop(p);
    g.audio.play('tirePop', p);
    if (car.isPlayer && !car.finished) g.notify('Прокол! −20% скорости на 5 с', 'danger');
    else if (s.owner.isPlayer && !s.owner.finished && s.owner !== car) g.notify('Шипы сработали', 'info');
  }

  /** Called by the game for chain reactions: explosions detonate nearby mines. */
  detonateMinesNear(pos, radius) {
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      if (m.pos.distanceTo(pos) < radius && m.pos.distanceTo(pos) > 0.5) {
        this.mines.splice(i, 1);
        this.game.scene.remove(m.mesh);
        this.game.timed.push({ t: 0.15, fn: () => this.game.explode(m.pos.clone().setY(0.3), { radius: 5, damage: 25, impulse: 6000, attacker: m.owner, scale: 0.8, crater: 3.6, cause: 'mine' }) });
      }
    }
  }
}
