// Floating pickup crates (SPEC.md §10): picked up within 2.5 m. Repair/nitro crates are static (respawn after 12 s);
// weapon crates spawn dynamically at random track spots, one unit each, and expire if nobody takes them.
import { createPickupCrate } from './props/trackside.js';
import { AMMO_MAX } from '../weapons/Weapons.js';

const RADIUS = 2.5, RESPAWN = 12;
const WEAPON_TYPES = ['ammo', 'ammo', 'ammo', 'rocket', 'rocket', 'mine', 'spikes'];
const MAX_WEAPON_CRATES = 14, SPAWN_EVERY = 2, CRATE_TTL = 30, MIN_GAP = 15;
const LABEL = { ammo: '+50 патронов', rocket: '+1 ракета', mine: '+1 мина', spikes: '+1 шипы', repair: '+35 ремонт', nitro: '+50% нитро' };

export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = game.track.data.pickups.filter((d) => !WEAPON_TYPES.includes(d.type)).map((d, i) => {
      const p = game.track.pointAt(d.u, d.offset);
      const mesh = createPickupCrate(d.type);
      mesh.position.set(p.x, 1.2, p.z);
      game.scene.add(mesh);
      return { type: d.type, x: p.x, z: p.z, mesh, active: true, t: 0, phase: i * 1.7 };
    });
    this.time = 0;
    this.dyn = [];
    this.spawnT = SPAWN_EVERY;
  }

  _spawnWeapon() {
    const g = this.game;
    for (let tries = 0; tries < 8; tries++) {
      const p = g.track.pointAt(Math.random(), (Math.random() - 0.5) * (g.track.halfWidth - 2) * 2);
      if (this.dyn.some((d) => (d.x - p.x) ** 2 + (d.z - p.z) ** 2 < MIN_GAP * MIN_GAP)) continue;
      const type = WEAPON_TYPES[Math.floor(Math.random() * WEAPON_TYPES.length)];
      const mesh = createPickupCrate(type);
      mesh.position.set(p.x, 1.2, p.z);
      g.scene.add(mesh);
      this.dyn.push({ type, x: p.x, z: p.z, mesh, active: true, ttl: CRATE_TTL, phase: Math.random() * 6 });
      return;
    }
  }

  _takeBy(p) {
    for (const car of this.game.cars) {
      if (!car.alive) continue;
      const t = car.body.translation();
      if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 > RADIUS * RADIUS || t.y > 4) continue;
      this.apply(car, p.type);
      if (car.isPlayer && !car.finished) this.game.notify(LABEL[p.type], 'info');
      return true;
    }
    return false;
  }

  step(dt) {
    for (let i = this.dyn.length - 1; i >= 0; i--) {
      const p = this.dyn[i];
      if ((p.ttl -= dt) <= 0 || this._takeBy(p)) { this.game.scene.remove(p.mesh); this.dyn.splice(i, 1); }
    }
    if ((this.spawnT -= dt) <= 0) {
      this.spawnT = SPAWN_EVERY;
      if (this.dyn.length < MAX_WEAPON_CRATES) this._spawnWeapon();
    }
    for (const p of this.list) {
      if (!p.active) {
        if ((p.t -= dt) <= 0) { p.active = true; p.mesh.visible = true; }
        continue;
      }
      for (const car of this.game.cars) {
        if (!car.alive) continue;
        const t = car.body.translation();
        if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 > RADIUS * RADIUS || t.y > 4) continue;
        this.apply(car, p.type);
        p.active = false;
        p.mesh.visible = false;
        p.t = RESPAWN;
        if (car.isPlayer && !car.finished) this.game.notify(LABEL[p.type], 'info');
        break;
      }
    }
  }

  apply(car, type) {
    const a = car.ammo;
    if (type === 'ammo') a.mg = Math.min(AMMO_MAX.mg, a.mg + 50);
    else if (type === 'rocket') a.rocket = Math.min(AMMO_MAX.rocket, a.rocket + 1);
    else if (type === 'mine') a.mine = Math.min(AMMO_MAX.mine, a.mine + 1);
    else if (type === 'spikes') a.spikes = Math.min(AMMO_MAX.spikes, a.spikes + 1);
    else if (type === 'repair') car.health = Math.min(100, car.health + 35);
    else if (type === 'nitro') car.nitroAmount = Math.min(1, car.nitroAmount + 0.5);
  }

  /** Visual float + spin (per render frame). */
  update(dt) {
    this.time += dt;
    for (const p of [...this.list, ...this.dyn]) {
      if (!p.active) continue;
      p.mesh.rotation.y += dt * 1.4;
      p.mesh.position.y = 1.2 + Math.sin(this.time * 2.2 + p.phase) * 0.18;
      const ring = p.mesh.children[3];
      if (ring) { ring.position.y = -p.mesh.position.y + 0.06; ring.material.opacity = 0.45 + 0.25 * Math.sin(this.time * 4 + p.phase); }
    }
  }

  reset() {
    for (const p of this.dyn) this.game.scene.remove(p.mesh);
    this.dyn.length = 0;
    this.spawnT = SPAWN_EVERY;
    for (const p of this.list) { p.active = true; p.mesh.visible = true; p.t = 0; }
  }
}
