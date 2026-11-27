// Floating pickup crates (SPEC.md §10): picked up within 2.5 m, respawn after 12 s.
import { createPickupCrate } from './props/trackside.js';
import { AMMO_MAX } from '../weapons/Weapons.js';

const RADIUS = 2.5, RESPAWN = 12;
const LABEL = { ammo: '+60 патронов', rocket: '+2 ракеты', mine: '+1 мина', repair: '+35 ремонт', nitro: '+50% нитро' };

export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = game.track.data.pickups.map((d, i) => {
      const p = game.track.pointAt(d.u, d.offset);
      const mesh = createPickupCrate(d.type);
      mesh.position.set(p.x, 1.2, p.z);
      game.scene.add(mesh);
      return { type: d.type, x: p.x, z: p.z, mesh, active: true, t: 0, phase: i * 1.7 };
    });
    this.time = 0;
  }

  step(dt) {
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
    if (type === 'ammo') a.mg = Math.min(AMMO_MAX.mg, a.mg + 60);
    else if (type === 'rocket') a.rocket = Math.min(AMMO_MAX.rocket, a.rocket + 2);
    else if (type === 'mine') a.mine = Math.min(AMMO_MAX.mine, a.mine + 1);
    else if (type === 'repair') car.health = Math.min(100, car.health + 35);
    else if (type === 'nitro') car.nitroAmount = Math.min(1, car.nitroAmount + 0.5);
  }

  /** Visual float + spin (per render frame). */
  update(dt) {
    this.time += dt;
    for (const p of this.list) {
      if (!p.active) continue;
      p.mesh.rotation.y += dt * 1.4;
      p.mesh.position.y = 1.2 + Math.sin(this.time * 2.2 + p.phase) * 0.18;
      const ring = p.mesh.children[3];
      if (ring) { ring.position.y = -p.mesh.position.y + 0.06; ring.material.opacity = 0.45 + 0.25 * Math.sin(this.time * 4 + p.phase); }
    }
  }

  reset() {
    for (const p of this.list) { p.active = true; p.mesh.visible = true; p.t = 0; }
  }
}
