// Explosive barrels (SPEC.md §10): dynamic cylinders that blow up from damage >= 10, explosions
// (chain reaction with a short delay) or a car hitting them faster than 11 m/s. Not restored.
import * as THREE from 'three';
import { RAPIER, COLLIDE } from '../physics/Physics.js';
import { BARREL, createBarrelModel, createBarrelDebris } from './props/trackside.js';

const HP = 10, FIRE_TIME = 25, SMOKE_TIME = 20;

export class Barrels {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.patches = [];
    this._build();
  }

  _build() {
    const g = this.game, ph = g.physics;
    for (const d of g.track.data.barrels) {
      const p = g.track.pointAt(d.u, d.offset);
      const body = ph.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, BARREL.halfHeight + 0.01, p.z)
        .setLinearDamping(0.3).setAngularDamping(0.5));
      body.sleep();
      const col = ph.world.createCollider(RAPIER.ColliderDesc.cylinder(BARREL.halfHeight, BARREL.radius)
        .setMass(40).setFriction(0.6).setRestitution(0.1).setCollisionGroups(COLLIDE.DEBRIS)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body);
      const mesh = createBarrelModel();
      mesh.position.set(p.x, BARREL.halfHeight, p.z);
      g.scene.add(mesh);
      const b = { body, mesh, hp: HP, fuse: -1, exploded: false, attacker: null };
      ph.setOwner(col, { type: 'barrel', barrel: b });
      this.list.push(b);
    }
  }

  damage(b, amount, attacker) {
    if (b.exploded || b.fuse >= 0) return;
    b.hp -= amount;
    if (attacker) b.attacker = attacker;
    if (b.hp <= 0) this.ignite(b, 0, attacker);
  }

  /** Schedule an explosion after `delay` seconds. */
  ignite(b, delay, attacker) {
    if (b.exploded || b.fuse >= 0) return;
    if (attacker) b.attacker = attacker;
    b.fuse = delay;
  }

  /** A car touched barrel b with closing speed `speed` (m/s). */
  onCarHit(b, car, speed) {
    if (speed > 11) this.ignite(b, 0, car);
  }

  step(dt) {
    for (const b of this.list) {
      if (b.exploded) continue;
      if (b.fuse >= 0 && (b.fuse -= dt) <= 0) { this._explode(b); continue; }
      b.vPrev ||= { x: 0, z: 0 };
      if (!b.body.isSleeping()) {
        const t = b.body.translation(), r = b.body.rotation(), v = b.body.linvel();
        b.mesh.position.set(t.x, t.y, t.z);
        b.mesh.quaternion.set(r.x, r.y, r.z, r.w);
        b.vPrev.x = v.x; b.vPrev.z = v.z; // = velocity before the next physics step (car-hit closing speed)
      } else b.vPrev.x = b.vPrev.z = 0;
    }
    for (const p of this.patches) {
      p.t -= dt;
      if (p.stage === 0 && p.t <= 0) { p.fire.stop(); p.smoke = this.game.fx?.smoke(p.pos, { scale: 0.8 }); p.stage = 1; p.t = SMOKE_TIME; }
      else if (p.stage === 1 && p.t <= 0) { p.smoke?.stop(); p.stage = 2; }
    }
  }

  _explode(b) {
    const g = this.game;
    b.exploded = true;
    const t = b.body.translation();
    const pos = new THREE.Vector3(t.x, Math.max(0.4, t.y), t.z);
    g.physics.removeBody(b.body);
    g.scene.remove(b.mesh);
    g.memory.scorch(pos.x, pos.z, 3.4);
    g.explode(pos, { radius: 7, damage: 45, impulse: 8000, attacker: b.attacker, scale: 1.1, crater: 2.2, cause: 'barrel' });
    const ground = new THREE.Vector3(pos.x, 0.05, pos.z);
    const fire = g.fx?.fire(ground, { scale: 0.85 });
    if (fire) this.patches.push({ pos: ground, fire, smoke: null, t: FIRE_TIME, stage: 0 });
    const parts = createBarrelDebris();
    for (let i = 0; i < parts.length; i++) {
      const a = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 6;
      g.wrecks.addDebris(parts[i].mesh, parts[i].halfExtents, new THREE.Vector3(pos.x, pos.y + 0.5, pos.z),
        new THREE.Vector3(Math.cos(a) * sp, 7 + Math.random() * 6, Math.sin(a) * sp), 8);
    }
  }

  /** Barrels within radius of pos (not yet exploded). */
  near(pos, radius) {
    const out = [];
    for (const b of this.list) {
      if (b.exploded) continue;
      const t = b.body.translation();
      if ((t.x - pos.x) ** 2 + (t.z - pos.z) ** 2 < radius * radius) out.push(b);
    }
    return out;
  }

  get remaining() { return this.list.filter((b) => !b.exploded).length; }

  reset() {
    const g = this.game;
    for (const b of this.list) if (!b.exploded) { g.physics.removeBody(b.body); g.scene.remove(b.mesh); }
    for (const p of this.patches) { p.fire?.stop(); p.smoke?.stop(); }
    this.list.length = 0;
    this.patches.length = 0;
    this._build();
  }
}
