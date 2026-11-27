// Burning charred hulks of destroyed cars and loose physical debris (SPEC.md §8.3, §11).
// Everything stays until the race restarts; when too many loose parts exist the oldest resting ones
// are frozen into static bodies (never removed).
import * as THREE from 'three';
import { RAPIER, COLLIDE } from '../physics/Physics.js';
import { createCarModel, createDebrisParts } from '../vehicles/CarModel.js';

const MAX_LOOSE = 60;
const rnd = (a, b) => a + Math.random() * (b - a);

export class Wrecks {
  constructor(game) {
    this.game = game;
    this.hulks = [];
    this.debris = [];
  }

  /** Charred hulk at the destroyed car's transform plus flying parts. */
  spawn(car) {
    const g = this.game, ph = g.physics;
    const t = car.body.translation(), r = car.body.rotation(), v = car.body.linvel();
    const model = createCarModel(car.kind, { color: car.racer.color, accent: car.racer.accent });
    model.setCharred(true);
    model.root.position.set(t.x, t.y, t.z);
    model.root.quaternion.set(r.x, r.y, r.z, r.w);
    g.scene.add(model.root);
    const [hx, hy, hz] = car.p.halfExtents;
    const body = ph.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(t.x, t.y + 0.2, t.z).setRotation(r)
      .setLinvel(v.x * 0.5, 4.5, v.z * 0.5)
      .setAngvel({ x: rnd(-1.5, 1.5), y: rnd(-2, 2), z: rnd(-1.5, 1.5) })
      .setLinearDamping(0.35).setAngularDamping(0.9).setCcdEnabled(true));
    const col = ph.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, car.p.colliderY, 0)
      .setMass(1600).setFriction(0.9).setRestitution(0.1).setCollisionGroups(COLLIDE.DEBRIS), body);
    const hulk = { body, model, fire: g.fx?.fire(new THREE.Vector3(t.x, t.y + 0.4, t.z), { scale: 0.8 }), age: 0, weak: false };
    ph.setOwner(col, { type: 'wreck', wreck: hulk });
    this.hulks.push(hulk);

    const parts = createDebrisParts(car.kind, { color: car.racer.color, accent: car.racer.accent });
    const n = Math.min(parts.length, 4 + Math.floor(Math.random() * 3));
    for (let i = 0; i < n; i++) {
      const p = parts[i], a = Math.random() * Math.PI * 2, sp = rnd(5, 11);
      this.addDebris(p.mesh, p.halfExtents, new THREE.Vector3(t.x + Math.cos(a) * 0.8, t.y + 0.9, t.z + Math.sin(a) * 0.8),
        new THREE.Vector3(v.x * 0.4 + Math.cos(a) * sp, rnd(6, 10), v.z * 0.4 + Math.sin(a) * sp), rnd(20, 45));
    }
    return hulk;
  }

  /** Generic loose physical part (car pieces, barrel shells). */
  addDebris(mesh, halfExtents, pos, vel, mass = 20) {
    const ph = this.game.physics;
    const hx = Math.max(0.05, halfExtents.x), hy = Math.max(0.04, halfExtents.y), hz = Math.max(0.05, halfExtents.z);
    const body = ph.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6))))
      .setLinvel(vel.x, vel.y, vel.z)
      .setAngvel({ x: rnd(-8, 8), y: rnd(-8, 8), z: rnd(-8, 8) })
      .setLinearDamping(0.2).setAngularDamping(0.6));
    const col = ph.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setMass(mass).setFriction(0.8).setRestitution(0.25)
      .setCollisionGroups(COLLIDE.DEBRIS), body);
    ph.setOwner(col, { type: 'debris' });
    mesh.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    this.game.scene.add(mesh);
    const d = { body, mesh, frozen: false, size: hx * hy * hz };
    this._sync(d);
    this.debris.push(d);
    this._freezeOld();
    return d;
  }

  _freezeOld() {
    let loose = this.debris.filter((d) => !d.frozen);
    for (let i = 0; i < loose.length && loose.length - i > MAX_LOOSE; i++) {
      const d = loose[i];
      const v = d.body.linvel();
      if (!d.body.isSleeping() && Math.hypot(v.x, v.y, v.z) > 0.5) continue;
      d.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
      d.frozen = true;
    }
  }

  _sync(o) {
    const t = o.body.translation(), r = o.body.rotation();
    const root = o.mesh || o.model.root;
    root.position.set(t.x, t.y, t.z);
    root.quaternion.set(r.x, r.y, r.z, r.w);
  }

  step(dt) {
    for (const h of this.hulks) {
      h.age += dt;
      if (!h.body.isSleeping()) {
        this._sync(h);
        const t = h.body.translation();
        h.fire?.setPosition(_v.set(t.x, t.y + 0.35, t.z));
      }
      if (!h.weak && h.age > 40) { h.weak = true; h.fire?.setIntensity(0.3); }
    }
    for (const d of this.debris) if (!d.frozen && !d.body.isSleeping()) this._sync(d);
    if (this.debris.length > MAX_LOOSE) this._freezeOld();
  }

  /** Bodies hit by an explosion get pushed. */
  blast(pos, radius, impulse) {
    for (const o of [...this.hulks, ...this.debris]) {
      if (o.frozen) continue;
      const t = o.body.translation();
      const dx = t.x - pos.x, dz = t.z - pos.z, d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const k = (1 - d / radius) * impulse * (o.model ? 0.6 : 0.012) / Math.max(0.5, d);
      o.body.applyImpulse({ x: dx * k, y: Math.abs(k) * 1.2 * Math.max(0.5, d), z: dz * k }, true);
    }
  }

  get count() { return this.hulks.length + this.debris.length; }

  reset() {
    const ph = this.game.physics, scene = this.game.scene;
    for (const h of this.hulks) { h.fire?.stop(); ph.removeBody(h.body); scene.remove(h.model.root); h.model.dispose(); }
    for (const d of this.debris) { ph.removeBody(d.body); scene.remove(d.mesh); }
    this.hulks.length = 0;
    this.debris.length = 0;
  }
}

const _v = new THREE.Vector3();
