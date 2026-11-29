// Top-down follow camera: fixed north-up orientation, velocity look-ahead, speed zoom, shake (SPEC.md §12).
import * as THREE from 'three';

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.pitch = THREE.MathUtils.degToRad(64);
    this.baseDist = 57; // +10% (was 52): a bit more track in view
    this.maxDist = 70; // +10% (was 64)
    this.target = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.dist = this.baseDist;
    this.shakeAmp = 0;
    this.orbit = null; // menu orbit state
  }

  snap(x, z) { this.target.set(x, 0, z); this.look.set(0, 0, 0); this._apply(0); }

  shake(amount) { this.shakeAmp = Math.min(2.2, this.shakeAmp + amount); }

  /** Follow a car body. */
  follow(dt, pos, vel) {
    const k = 1 - Math.exp(-dt * 4);
    this.look.x += (vel.x * 0.9 - this.look.x) * (1 - Math.exp(-dt * 1.6));
    this.look.z += (vel.z * 0.9 - this.look.z) * (1 - Math.exp(-dt * 1.6));
    const lx = THREE.MathUtils.clamp(this.look.x, -22, 22), lz = THREE.MathUtils.clamp(this.look.z, -16, 16);
    this.target.x += (pos.x + lx - this.target.x) * k;
    this.target.z += (pos.z + lz - this.target.z) * k;
    const speed = Math.hypot(vel.x, vel.z);
    const want = THREE.MathUtils.lerp(this.baseDist, this.maxDist, Math.min(1, speed / 38));
    this.dist += (want - this.dist) * (1 - Math.exp(-dt * 1.2));
    this._apply(dt);
  }

  /** Slow orbit around a point (menu background). */
  orbitAround(dt, cx, cz, radius = 150, height = 120) {
    this.orbitT = (this.orbitT || 0) + dt * 0.05;
    const c = this.camera;
    c.position.set(cx + Math.cos(this.orbitT) * radius, height, cz + Math.sin(this.orbitT) * radius);
    c.lookAt(cx, 0, cz);
    this.target.set(cx, 0, cz);
  }

  _apply(dt) {
    const c = this.camera;
    const h = Math.sin(this.pitch) * this.dist, back = Math.cos(this.pitch) * this.dist;
    c.position.set(this.target.x, h, this.target.z + back);
    let sx = 0, sz = 0;
    if (this.shakeAmp > 0.001) {
      sx = (Math.random() - 0.5) * this.shakeAmp;
      sz = (Math.random() - 0.5) * this.shakeAmp;
      this.shakeAmp *= Math.exp(-dt * 6);
    }
    c.position.x += sx; c.position.z += sz;
    c.lookAt(this.target.x + sx * 0.5, 0, this.target.z + sz * 0.5);
  }
}
