// Vehicle: Rapier dynamic body + custom raycast suspension and axle tire model (SPEC.md §8.2, §8.3).
// Pure simulation (works in Node). Visual sync is optional via `model` (see CarModel.js API).
import * as THREE from 'three';
import { RAPIER, COLLIDE, QUERY } from '../physics/Physics.js';

/** Spikes puncture: speed / top speed / engine factor while car.slowT > 0. */
export const SLOW_MUL = 0.8;

export const CAR_PARAMS = {
  mass: 1150,
  inertia: { x: 1900, y: 1400, z: 1100 }, // low yaw inertia = quick rotation response
  comY: -0.15,
  halfExtents: [1.0, 0.4, 2.05],
  colliderY: 0.1,
  // wheel mounts [x, z] in body space: FL, FR, RL, RR (nose = +Z, left = +X)
  wheels: [[0.95, 1.35], [-0.95, 1.35], [0.95, -1.35], [-0.95, -1.35]],
  attachY: 0.05,
  restLength: 0.5,
  wheelRadius: 0.42,
  springK: 23500,
  damperC: 2400,
  antiRoll: 9000,
  maxSuspForce: 32000,
  engineForce: 16720,
  topSpeed: 40.48,
  nitroForceMul: 1.55,
  nitroTopSpeed: 48.4,
  driveSplit: [0.35, 0.65],
  brakeForce: 16000,
  reverseForce: 6500,
  reverseTopSpeed: 10,
  engineBrake: 55,
  muFront: 2.6, // arcade grip: front saturates first, so lateral accel ≈ muFront·g
  muRear: 2.7,
  handbrakeRearMul: 0.35,
  slideRearMul: 0.9,
  slideAngle: 0.3,
  cornering: 23000, // lateral stiffness: higher = crisper turn-in
  rolling: 4,
  drag: 0.42,
  downforce: 1.2,
  steerMaxLow: 0.75,
  steerMaxHigh: 0.52,
  steerRate: 24,
  forceLift: 0.55,
  airRighting: 2600,
  airYaw: 900,
  nitroDrain: 0.33,
  nitroRegen: 0.04,
};

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(), _left = new THREE.Vector3();
const _a = new THREE.Vector3(), _c = new THREE.Vector3();
const _wf = new THREE.Vector3(), _wr = new THREE.Vector3(), _n = new THREE.Vector3();
const _v1 = { x: 0, y: 0, z: 0 }, _v2 = { x: 0, y: 0, z: 0 };

export function makeControls() {
  return { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false, fireMG: false, fireRocket: false, dropMine: false, dropSpikes: false };
}

export class Car {
  /**
   * @param {import('../physics/Physics.js').Physics} physics
   * @param {{ id?: string, name?: string, params?: object, model?: any, position?: {x,y,z}, heading?: number }} opts
   */
  constructor(physics, opts = {}) {
    this.physics = physics;
    this.id = opts.id || 'car';
    this.name = opts.name || this.id;
    this.p = { ...CAR_PARAMS, ...(opts.params || {}) };
    this.model = opts.model || null;
    this.controls = makeControls();
    const p = this.p;

    const pos = opts.position || { x: 0, y: 0.8, z: 0 };
    const h = opts.heading || 0;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation({ x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) })
      .setAdditionalMassProperties(p.mass, { x: 0, y: p.comY, z: 0 }, p.inertia, { x: 0, y: 0, z: 0, w: 1 })
      .setLinearDamping(0.01)
      .setAngularDamping(0.6)
      .setCcdEnabled(true);
    this.body = physics.world.createRigidBody(desc);
    const [hx, hy, hz] = p.halfExtents;
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(0, p.colliderY, 0)
        .setDensity(0)
        .setFriction(0.25)
        .setRestitution(0.2)
        .setCollisionGroups(COLLIDE.CAR)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.body);
    physics.setOwner(this.collider, this);

    // per-wheel state
    this.wheelState = p.wheels.map(() => ({ comp: 0, len: p.restLength, grounded: false, spin: 0, slip: 0, load: 0, x: 0, y: 0, z: 0 }));
    this.steer = 0;
    this.rearSliding = false;
    this.speed = 0;           // forward speed m/s (signed)
    this.lateralSpeed = 0;
    this.groundedCount = 0;
    this.slipAngle = 0;
    this.nitroAmount = 1;
    this.nitroActive = false;
    this.slowT = 0;           // spikes puncture: top speed and engine reduced while > 0 (s)
    this.impactDV = 0;        // horizontal unexpected delta-v of the last step (collisions)
    this._impulse = new THREE.Vector3();
    this._queue = new Float64Array(6 * 16);
    this._queued = 0;
    this._vBefore = new THREE.Vector3();
    this.upsideDownTime = 0;
    this.airTime = 0;

    // gameplay state (owned by game systems)
    this.health = 100;
    this.alive = true;
    this.ghost = false;
  }

  get position() { return this.body.translation(); }

  /** World basis vectors from the current rotation. */
  basis() {
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    _up.set(0, 1, 0).applyQuaternion(_q);
    _left.set(1, 0, 0).applyQuaternion(_q);
    return { fwd: _fwd, up: _up, left: _left, q: _q };
  }

  heading() {
    const { fwd } = this.basis();
    return Math.atan2(fwd.x, fwd.z);
  }

  /** Apply controls and integrate suspension/tire forces for one fixed step (before world.step). */
  preStep(dt) {
    const p = this.p, c = this.controls, body = this.body;
    const t = body.translation(), v = body.linvel();
    this._savePrevPose();
    const { fwd, up, left } = this.basis();
    this._vBefore.set(v.x, v.y, v.z);
    this._impulse.set(0, 0, 0);

    const speedF = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z;
    this.speed = speedF;
    this.lateralSpeed = -(v.x * left.x + v.y * left.y + v.z * left.z);
    const absV = Math.abs(speedF);

    // steering (speed sensitive, smoothed). steer > 0 = turn right
    const steerMax = THREE.MathUtils.lerp(p.steerMaxLow, p.steerMaxHigh, Math.min(1, absV / p.topSpeed));
    this.steer += (c.steer * steerMax - this.steer) * Math.min(1, p.steerRate * dt);

    // nitro
    this.nitroActive = c.nitro && this.nitroAmount > 0.01 && c.throttle > 0.1;
    if (this.nitroActive) this.nitroAmount = Math.max(0, this.nitroAmount - p.nitroDrain * dt);
    else this.nitroAmount = Math.min(1, this.nitroAmount + p.nitroRegen * dt);
    if (this.slowT > 0) this.slowT = Math.max(0, this.slowT - dt);
    const slow = this.slowT > 0 ? SLOW_MUL : 1;
    const top = (this.nitroActive ? p.nitroTopSpeed : p.topSpeed) * slow;
    const engine = p.engineForce * slow * (this.nitroActive ? p.nitroForceMul : 1) * Math.max(0, 1 - (Math.max(0, speedF) / top) ** 3);

    // longitudinal demand split
    let driveTotal = 0, brakeTotal = 0;
    if (c.throttle > 0) driveTotal = c.throttle * engine;
    if (c.brake > 0) {
      if (speedF > 1.0) brakeTotal = c.brake * p.brakeForce;
      else driveTotal -= c.brake * p.reverseForce * Math.max(0, 1 - (Math.max(0, -speedF) / p.reverseTopSpeed) ** 2);
    }

    // rear slide state with hysteresis
    const slipA = Math.atan2(Math.abs(this.lateralSpeed), Math.max(Math.abs(speedF), 2));
    this.slipAngle = slipA;
    if (this.rearSliding) { if (slipA < p.slideAngle * 0.6 && !c.handbrake) this.rearSliding = false; }
    else if (slipA > p.slideAngle || (c.handbrake && absV > 4)) this.rearSliding = true;

    // COM in world
    const comX = t.x + up.x * p.comY, comY = t.y + up.y * p.comY, comZ = t.z + up.z * p.comY;

    // suspension rays
    let grounded = 0;
    const rayLen = p.restLength + p.wheelRadius;
    for (let i = 0; i < 4; i++) {
      const ws = this.wheelState[i];
      const [wx, wz] = p.wheels[i];
      _a.set(t.x + left.x * wx + up.x * p.attachY + fwd.x * wz,
        t.y + left.y * wx + up.y * p.attachY + fwd.y * wz,
        t.z + left.z * wx + up.z * p.attachY + fwd.z * wz);
      ws.x = _a.x; ws.y = _a.y; ws.z = _a.z;
      const hit = this.physics.raycast(_a.x, _a.y, _a.z, -up.x, -up.y, -up.z, rayLen, QUERY.GROUND, body);
      if (!hit) { ws.grounded = false; ws.len = p.restLength; ws.comp = 0; ws.load = 0; continue; }
      ws.grounded = true; grounded++;
      ws.len = Math.max(0, hit.dist - p.wheelRadius);
      const comp = Math.min(p.restLength, p.restLength - ws.len);
      const compVel = (comp - ws.comp) / dt;
      ws.comp = comp;
      ws._hx = hit.x; ws._hy = hit.y; ws._hz = hit.z;
      ws._nx = hit.nx; ws._ny = hit.ny; ws._nz = hit.nz;
      ws.load = Math.min(p.maxSuspForce, Math.max(0, p.springK * comp + p.damperC * compVel));
    }
    // anti-roll bars (front pair 0/1, rear pair 2/3)
    for (const [l, r] of [[0, 1], [2, 3]]) {
      const wl = this.wheelState[l], wr = this.wheelState[r];
      if (!wl.grounded || !wr.grounded) continue;
      const f = (wl.comp - wr.comp) * p.antiRoll;
      wl.load = Math.max(0, wl.load + f);
      wr.load = Math.max(0, wr.load - f);
    }
    this.groundedCount = grounded;

    for (let i = 0; i < 4; i++) {
      const ws = this.wheelState[i];
      const front = i < 2;
      if (!ws.grounded) { ws.spin *= 0.98; ws.slip = 0; continue; }
      // spring impulse along body up at the mount point
      this._apply(up.x * ws.load * dt, up.y * ws.load * dt, up.z * ws.load * dt, ws.x, ws.y, ws.z);

      // tire basis on the ground plane
      _n.set(ws._nx, ws._ny, ws._nz);
      if (front) {
        const sa = -this.steer; // rotate forward about up: negative angle = right
        const cs = Math.cos(sa), sn = Math.sin(sa);
        _wf.set(fwd.x * cs + left.x * sn, fwd.y * cs + left.y * sn, fwd.z * cs + left.z * sn);
      } else _wf.copy(fwd);
      _wf.addScaledVector(_n, -_wf.dot(_n)).normalize();
      _wr.crossVectors(_wf, _n); // right = forward x up
      const cp = { x: ws._hx, y: ws._hy, z: ws._hz };
      const vp = body.velocityAtPoint(cp);
      const vF = vp.x * _wf.x + vp.y * _wf.y + vp.z * _wf.z;
      const vL = vp.x * _wr.x + vp.y * _wr.y + vp.z * _wr.z;
      ws.spin = vF / p.wheelRadius;
      ws.slip = Math.abs(vL);

      let mu = front ? p.muFront : p.muRear;
      if (!front && c.handbrake) mu *= p.handbrakeRearMul;
      else if (!front && this.rearSliding) mu *= p.slideRearMul;
      const maxF = mu * ws.load;

      let fLat = -vL * p.cornering;
      let fLong = 0;
      const share = front ? p.driveSplit[0] / 2 : p.driveSplit[1] / 2;
      fLong += driveTotal * share;
      if (brakeTotal > 0) fLong -= Math.sign(vF) * brakeTotal / 4;
      if (!front && c.handbrake) fLong -= Math.sign(vF) * Math.min(Math.abs(vF) * 400, maxF * 0.7);
      if (c.throttle <= 0 && c.brake <= 0) fLong -= vF * p.engineBrake;
      fLong -= vF * p.rolling;

      // friction circle
      const mag = Math.hypot(fLat, fLong);
      if (mag > maxF && mag > 0) { const s = maxF / mag; fLat *= s; fLong *= s; }

      // apply at contact point lifted toward COM height (reduces roll-over torque)
      const lift = ((comX - cp.x) * up.x + (comY - cp.y) * up.y + (comZ - cp.z) * up.z) * p.forceLift;
      const fx = _wr.x * fLat + _wf.x * fLong, fy = _wr.y * fLat + _wf.y * fLong, fz = _wr.z * fLat + _wf.z * fLong;
      this._apply(fx * dt, fy * dt, fz * dt, cp.x + up.x * lift, cp.y + up.y * lift, cp.z + up.z * lift);
    }

    // aero drag + downforce at COM
    const vh = Math.hypot(v.x, v.z);
    if (vh > 0.1) {
      const dragK = p.drag * vh;
      this._apply(-v.x * dragK * dt, 0, -v.z * dragK * dt, comX, comY, comZ);
    }
    if (grounded > 0) {
      const df = p.downforce * vh * vh * dt;
      this._apply(-up.x * df, -up.y * df, -up.z * df, comX, comY, comZ);
    }

    // air control: self-righting + slight yaw
    if (grounded === 0) {
      this.airTime += dt;
      _c.crossVectors(up, UP).multiplyScalar(p.airRighting * dt);
      body.applyTorqueImpulse({ x: _c.x, y: _c.y + c.steer * -p.airYaw * dt, z: _c.z }, true);
      const w = body.angvel();
      body.setAngvel({ x: w.x * 0.995, y: w.y * 0.99, z: w.z * 0.995 }, true);
    } else this.airTime = 0;

    this.upsideDownTime = up.y < 0.3 ? this.upsideDownTime + dt : 0;

    // Rapier changes velocities immediately on applyImpulse, so all forces are computed from the
    // pre-step state first and applied together here (keeps left/right wheels symmetric).
    const q = this._queue;
    for (let i = 0; i < this._queued; i++) {
      const o = i * 6;
      _v1.x = q[o]; _v1.y = q[o + 1]; _v1.z = q[o + 2];
      _v2.x = q[o + 3]; _v2.y = q[o + 4]; _v2.z = q[o + 5];
      body.applyImpulseAtPoint(_v1, _v2, true);
    }
    this._queued = 0;
  }

  _apply(ix, iy, iz, px, py, pz) {
    const o = this._queued++ * 6, q = this._queue;
    q[o] = ix; q[o + 1] = iy; q[o + 2] = iz; q[o + 3] = px; q[o + 4] = py; q[o + 5] = pz;
    this._impulse.x += ix; this._impulse.y += iy; this._impulse.z += iz;
  }

  /** After world.step: estimate collision delta-v (horizontal) not explained by our own impulses. */
  postStep(dt) {
    const v = this.body.linvel();
    const m = this.p.mass;
    const ex = this._vBefore.x + this._impulse.x / m;
    const ez = this._vBefore.z + this._impulse.z / m;
    this.impactDV = Math.hypot(v.x - ex, v.z - ez);
  }

  /** Teleport to a fresh state. */
  respawn(x, z, heading) {
    const b = this.body;
    b.setTranslation({ x, y: 0.85, z }, true);
    b.setRotation({ x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }, true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.rearSliding = false;
    for (const ws of this.wheelState) { ws.comp = 0; ws.spin = 0; }
    this.upsideDownTime = 0;
  }

  setGhost(on) {
    this.ghost = on;
    this.collider.setCollisionGroups(on ? COLLIDE.GHOST : COLLIDE.CAR);
  }

  /** Copy physics state to the visual model (if any). */
  /** Remember the pose before a physics step, for render interpolation. */
  _savePrevPose() {
    const t = this.body.translation(), r = this.body.rotation();
    (this._prevPos ||= new THREE.Vector3()).set(t.x, t.y, t.z);
    (this._prevRot ||= new THREE.Quaternion()).set(r.x, r.y, r.z, r.w);
  }

  /** alpha: 0..1 between the previous and current physics pose; 1 (default) also resets the previous pose (teleports). */
  syncVisual(dt, alpha = 1) {
    const m = this.model;
    if (!m) return;
    const t = this.body.translation(), r = this.body.rotation();
    if (alpha >= 1 || !this._prevPos) this._savePrevPose();
    m.root.position.set(t.x, t.y, t.z);
    m.root.quaternion.set(r.x, r.y, r.z, r.w);
    if (alpha < 1) {
      m.root.position.lerpVectors(this._prevPos, m.root.position, alpha);
      m.root.quaternion.slerpQuaternions(this._prevRot, m.root.quaternion, alpha);
    }
    for (let i = 0; i < 4; i++) {
      const ws = this.wheelState[i], w = m.wheels[i];
      w.pivot.position.y = this.p.attachY - ws.len;
      if (i < 2) w.pivot.rotation.y = -this.steer;
      w.spin.rotation.x += ws.spin * dt;
    }
  }
}
