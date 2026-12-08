// AI drivers (SPEC.md §9): pure pursuit on a target line, curvature-based speed with braking preview,
// obstacle avoidance, unstuck manoeuvre, rubber band and three personalities. Pure logic (works in Node).
import * as THREE from 'three';
import { du } from '../track/Track.js';
import { QUERY } from '../physics/Physics.js';
import { CAR_PARAMS } from '../vehicles/Car.js';

const DEG = Math.PI / 180;
const RAMP_AIR = 30; // metres covered on the ramp + in the air, where the car cannot brake
const clamp = THREE.MathUtils.clamp;

export const PERSONAS = {
  aggressive: { aLat: 10.4, decel: 9.5, line: 0.7, ram: true, mg: 'always', rocket: 'eager', mine: 'tail', nitro: 'ram' },
  cautious: { aLat: 9.4, decel: 8.0, line: 0.9, ram: false, mg: 'clear', rocket: 'rare', mine: 'tail', nitro: 'full', keepAway: true },
  fast: { aLat: 10.0, decel: 10.0, line: 1.0, ram: false, mg: 'rare', rocket: 'leader', mine: 'rare', nitro: 'straight' },
  autopilot: { aLat: 9.9, decel: 9.5, line: 0.9, ram: false, mg: 'always', rocket: 'eager', mine: 'tail', nitro: 'straight' },
};

/** Multipliers over the base car (CAR_PARAMS): engine power and top speed (incl. nitro top speed). */
const boost = (power, top = 1) => ({
  engineForce: CAR_PARAMS.engineForce * power, topSpeed: CAR_PARAMS.topSpeed * top, nitroTopSpeed: CAR_PARAMS.nitroTopSpeed * top,
});
/** Car parameter overrides per personality (SPEC §9: fast = +4% power, +3% top speed). */
export const PERSONA_CAR_PARAMS = {
  fast: boost(1.04, 1.03),
  aggressive: boost(1.04), // rhino: heavy-hitter, slight power edge so it can keep up after rams
  cautious: boost(1.03, 1.02), // varan: a little extra pace
  player: boost(1.08, 1.06), // the player's car: faster than 'fast'
};

export class AIDriver {
  /**
   * @param {any} game  needs: track, cars, state; optional: physics, player, obstacles(), requestRespawn(car)
   * @param {import('../vehicles/Car.js').Car} car
   * @param {keyof PERSONAS} persona
   */
  constructor(game, car, persona = 'autopilot') {
    this.game = game;
    this.car = car;
    this.personaName = persona;
    this.P = PERSONAS[persona] || PERSONAS.autopilot;
    this.baseEngine = car.p.engineForce;
    this.baseTop = car.p.topSpeed; this.baseNitroTop = car.p.nitroTopSpeed;
    this.stuckT = 0;
    this.stuckAccum = 0;
    this.reverseT = 0;
    this.reverseSteer = 0;
    this.stuckRespawns = 0;
    this.rocketT = 2 + Math.random() * 2;
    this.mineT = 3;
    this.spikeT = 5;
    this.mgBurst = 0;
    this.decideT = 0;
    this.clearShot = false;
    this.ramTarget = null;
    this.lineError = 0; // metrics: running mean |offset - racing line|
    this.lineSamples = 0;
  }

  reset() {
    this.stuckT = this.stuckAccum = this.reverseT = 0;
    this.ramTarget = null;
    this.car.p.engineForce = this.baseEngine;
    this.car.p.topSpeed = this.baseTop; this.car.p.nitroTopSpeed = this.baseNitroTop;
  }

  update(dt) {
    const car = this.car, c = car.controls, g = this.game, t = g.track, P = this.P;
    c.fireMG = c.fireRocket = c.dropMine = c.dropSpikes = false;
    c.handbrake = false;
    if (!car.alive) { c.throttle = 0; c.brake = 0; c.steer = 0; c.nitro = false; return; }
    const pos = car.body.translation();
    const L = t.length;
    const u = car.u ?? t.project(pos.x, pos.z).u;
    const v = car.speed, absV = Math.abs(v);
    const { fwd, left } = car.basis();

    // ---- target line
    let off = t.racingOffsetAt(u + 10 / L) * P.line;
    off = this._avoid(u, off, absV);
    // line up with a ramp ahead: a skewed or off-centre take-off at speed lands on the barrier
    for (const r of t.data.ramps) {
      const d = du(r.u, u) * L; // metres to the ramp
      if (d > -2 && d < 60) off += (r.offset - off) * clamp((60 - d) / 30, 0, 1);
    }
    this.ramTarget = P.ram && !this.car.finished ? this._findRamTarget(pos, fwd) : null;

    // ---- aim point
    const look = 8 + 0.5 * absV;
    let tx, tz;
    if (this.ramTarget) {
      const o = this.ramTarget.body.translation(), ov = this.ramTarget.body.linvel();
      const pr = t.project(o.x + ov.x * 0.25, o.z + ov.z * 0.25, this.ramTarget.u);
      const p = t.pointAt(pr.u, clamp(pr.offset, -6.5, 6.5));
      tx = p.x; tz = p.z;
    } else {
      // pure pursuit cuts corners by about the chord sagitta (look² · k / 8): aim that much wider
      const kMid = t.curvatureAt(u + look * 0.5 / L);
      const p = t.pointAt(u + look / L, clamp(off - kMid * look * look / 8, -6.8, 6.8));
      tx = p.x; tz = p.z;
    }

    // ---- pure pursuit
    const dx = tx - pos.x, dz = tz - pos.z;
    const lz = dx * fwd.x + dz * fwd.z, lx = dx * left.x + dz * left.z;
    const Ld = Math.max(4, Math.hypot(dx, dz));
    const alpha = Math.atan2(-lx, lz); // > 0: target on the right
    const delta = Math.atan(2 * 2.7 * Math.sin(alpha) / Ld);
    const steerMax = THREE.MathUtils.lerp(car.p.steerMaxLow, car.p.steerMaxHigh, Math.min(1, absV / car.p.topSpeed));
    let steer = lz < 0 ? Math.sign(alpha || 1) : clamp(delta / steerMax, -1, 1);

    // ---- speed
    const vT = this._targetSpeed(u, off);
    let throttle = 0, brake = 0;
    const err = vT - v;
    if (err > 0.6) throttle = 1;
    else if (err < -1.5) brake = clamp(-err / 6, 0.25, 1);
    else throttle = 0.4;
    if (Math.abs(alpha) > 1.2 && absV > 8) { throttle = Math.min(throttle, 0.3); }

    // ---- nitro
    let nitro = false;
    const straight = this._straightAhead(u, 45);
    if (P.nitro === 'straight') nitro = straight && absV > 18 && car.nitroAmount > 0.25;
    else if (P.nitro === 'full') nitro = straight && absV > 18 && car.nitroAmount > 0.65;
    else if (P.nitro === 'ram') nitro = (this.ramTarget && lz > 4 && Ld < 25) || (straight && car.nitroAmount > 0.8 && absV > 18);
    if (err < 0 || car.rearSliding || Math.abs(steer) > 0.25) nitro = false; // no boost while sliding / turning

    // ---- stuck handling
    const racing = (g.state === 'racing' || g.state === 'finished') && !car.finished; // keep unsticking after the player finished
    if (racing && this.reverseT <= 0) {
      if (absV < 1.5 && throttle > 0.5) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt * 2);
      if (this.stuckT > 1.2) { this.reverseT = 1.0; this.reverseSteer = -Math.sign(steer || 1); this.stuckT = 0; }
    }
    if (racing) {
      if (absV < 2) this.stuckAccum += dt; else this.stuckAccum = Math.max(0, this.stuckAccum - dt * 0.5);
      if (this.stuckAccum > 6) { this.stuckAccum = 0; this.reverseT = 0; this.stuckRespawns++; g.requestRespawn?.(car); }
    }
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      throttle = 0; brake = 1; steer = this.reverseSteer; nitro = false;
    }

    c.throttle = throttle; c.brake = brake; c.steer = steer; c.nitro = nitro;

    // ---- rubber band: keeps the pack together (power/top speed vs. the mean race distance of all other cars):
    // up to -7% when ahead, but only up to +4% catch-up when behind, so a leading player is not reeled in too hard
    let sum = 0, n = 0;
    for (const o of g.cars) if (o !== car && o.raceDist != null) { sum += o.raceDist; n++; }
    if (n && car.raceDist != null) {
      const x = clamp((car.raceDist - sum / n) / 150, -1, 1);
      const k = 1 - x * (x < 0 ? 0.04 : 0.07);
      car.p.engineForce = this.baseEngine * k; car.p.topSpeed = this.baseTop * k; car.p.nitroTopSpeed = this.baseNitroTop * k;
    }

    // metrics
    const pr = t.project(pos.x, pos.z, u);
    this.lineError += (Math.abs(pr.offset - t.racingOffsetAt(u)) - this.lineError) / Math.min(++this.lineSamples, 600);

    if (racing && car.ammo && g.race.time > 3) this._weapons(dt, pos, fwd); // no shooting in the start pack
  }

  /** Curvature-limited speed with a braking preview over the next 110 m (no braking while flying off the ramp). */
  _targetSpeed(u, off) {
    const t = this.game.track, P = this.P, L = t.length;
    let vt = (this.car.nitroActive ? this.car.p.nitroTopSpeed : this.car.p.topSpeed) + 2;
    const ramps = t.data.ramps;
    for (let d = 0; d <= 110; d += 3) {
      const k = Math.abs(t.curvature[t.index(u + d / L)]);
      // the racing line widens the effective radius a little
      const R = 1 / Math.max(k, 1e-4) + Math.abs(off) * 0.5;
      const vmax = Math.sqrt(P.aLat * R);
      let brakeDist = d - 5;
      for (const r of ramps) { const a = du(r.u, u) * L; if (a > -2 && a < d) brakeDist -= RAMP_AIR; }
      const allowed = Math.sqrt(vmax * vmax + 2 * P.decel * Math.max(0, brakeDist));
      if (allowed < vt) vt = allowed;
    }
    return vt;
  }

  _straightAhead(u, dist) {
    const t = this.game.track;
    for (let d = 0; d <= dist; d += 5) if (Math.abs(t.curvature[t.index(u + d / t.length)]) > 1 / 120) return false;
    return true;
  }

  /** Shift the target offset around slower cars, wrecks and barrels in a 24 m corridor ahead. */
  _avoid(u, off, absV) {
    const g = this.game, t = g.track, car = this.car, L = t.length;
    const pos = car.body.translation();
    const obs = [];
    for (const o of g.cars) {
      if (o === car || !o.alive || o.ghost) continue;
      const p = o.body.translation();
      if ((p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 > 30 * 30) continue;
      obs.push({ x: p.x, z: p.z, r: 1.4, car: o });
    }
    if (g.obstacles) for (const o of g.obstacles()) if ((o.x - pos.x) ** 2 + (o.z - pos.z) ** 2 < 30 * 30) obs.push(o);
    let target = off;
    for (const o of obs) {
      const pr = t.project(o.x, o.z, u);
      const d = du(pr.u, u) * L;
      if (o.car) {
        if (this.P.keepAway && Math.abs(d) < 6 && Math.abs(pr.offset - target) < 4.5) {
          target += Math.sign(target - pr.offset || 1) * 2;
          continue;
        }
        if (this.P.ram) continue; // the rammer does not avoid cars
        if (d < 2 || d > 24 || Math.abs(o.car.speed) > absV - 1) continue;
      } else if (d < 1 || d > 24) continue;
      if (Math.abs(pr.offset - target) < 2.6 + o.r) {
        const a = pr.offset - 3.2 - o.r, b = pr.offset + 3.2 + o.r;
        const aOk = a > -6.8, bOk = b < 6.8;
        if (aOk && (!bOk || Math.abs(a - target) < Math.abs(b - target))) target = a;
        else if (bOk) target = b;
      }
    }
    return clamp(target, -6.8, 6.8);
  }

  _findRamTarget(pos, fwd) {
    // ram only where it costs little: not in corners (chasing a car there throws away the racing line)
    if (Math.abs(this.game.track.curvatureAt(this.car.u)) > 0.008) return null;
    let best = null, bs = Infinity;
    for (const o of this.game.cars) {
      if (o === this.car || !o.alive || o.ghost) continue;
      const p = o.body.translation();
      const dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz);
      if (d > 20 || d < 1) continue;
      if ((dx * fwd.x + dz * fwd.z) / d < Math.cos(35 * DEG)) continue;
      const s = d * (o.isPlayer ? 0.7 : 1);
      if (s < bs) { bs = s; best = o; }
    }
    return best;
  }

  /** Closest live enemy inside a forward cone. */
  _inCone(pos, fwd, coneDeg, range) {
    let best = null, bd = Infinity;
    const cs = Math.cos(coneDeg * DEG);
    for (const o of this.game.cars) {
      if (o === this.car || !o.alive || o.ghost) continue;
      const p = o.body.translation();
      const dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz);
      if (d > range || d < 1) continue;
      if ((dx * fwd.x + dz * fwd.z) / d < cs) continue;
      if (d < bd) { bd = d; best = o; }
    }
    return best ? { car: best, dist: bd } : null;
  }

  _clearLine(pos, target) {
    const ph = this.game.physics;
    if (!ph) return true;
    const p = target.body.translation();
    const dx = p.x - pos.x, dy = p.y - pos.y, dz = p.z - pos.z, d = Math.hypot(dx, dy, dz);
    const hit = ph.raycast(pos.x, pos.y + 0.3, pos.z, dx / d, dy / d, dz / d, d + 1, QUERY.WEAPON, this.car.body);
    return !hit || hit.owner === target;
  }

  _weapons(dt, pos, fwd) {
    const c = this.car.controls, P = this.P, g = this.game;
    this.rocketT -= dt; this.mineT -= dt; this.spikeT -= dt; this.decideT -= dt; this.mgBurst -= dt;
    const mg = this._inCone(pos, fwd, 12, 50);
    if (this.decideT <= 0) {
      this.decideT = 0.2;
      this.clearShot = mg ? this._clearLine(pos, mg.car) : false;
      if (P.mg === 'rare' && mg && mg.dist < 30 && Math.random() < 0.08) this.mgBurst = 0.6;
    }
    if (P.mg === 'always') c.fireMG = !!mg;
    else if (P.mg === 'clear') c.fireMG = !!mg && this.clearShot && mg.dist < 40;
    else c.fireMG = !!mg && this.mgBurst > 0;

    if (this.rocketT <= 0 && this.car.ammo.rocket > 0) {
      const rt = this._inCone(pos, fwd, 20, 70);
      let fire = false;
      if (rt && rt.dist > 12) { // closer and the blast hits the shooter too
        if (P.rocket === 'eager') fire = true;
        else if (P.rocket === 'leader') fire = rt.car.place === 1 || rt.car === g.leader;
        else fire = this.clearShot && Math.random() < 0.3;
      }
      if (fire) { c.fireRocket = true; this.rocketT = 3 + Math.random() * 3; }
      else this.rocketT = 0.5;
    }

    if (this.mineT <= 0 && this.car.ammo.mine > 0) {
      const drop = this._tail(pos, fwd) && (P.mine === 'tail' || Math.random() < 0.15);
      if (drop) { c.dropMine = true; this.mineT = 4 + Math.random() * 2; } else this.mineT = 0.4;
    }

    if (this.spikeT <= 0 && this.car.ammo.spikes > 0) {
      const drop = this._tail(pos, fwd) && (P.mine === 'tail' || Math.random() < 0.15);
      if (drop) { c.dropSpikes = true; this.spikeT = 5 + Math.random() * 3; } else this.spikeT = 0.4;
    }
  }

  /** Someone right behind this car (2..15 m back, within 3 m sideways). */
  _tail(pos, fwd) {
    for (const o of this.game.cars) {
      if (o === this.car || !o.alive) continue;
      const p = o.body.translation();
      const dx = p.x - pos.x, dz = p.z - pos.z, along = dx * fwd.x + dz * fwd.z;
      const lat = Math.abs(dx * fwd.z - dz * fwd.x);
      if (along < -2 && along > -15 && lat < 3) return true;
    }
    return false;
  }
}
