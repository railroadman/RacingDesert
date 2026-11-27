// Track geometry queries built from track.json (SPEC.md §5, §6). Works in Node too (no DOM).
import * as THREE from 'three';

export const wrap01 = (u) => ((u % 1) + 1) % 1;
/** Shortest signed difference a-b on the unit circle, in (-0.5, 0.5]. */
export const du = (a, b) => { let d = wrap01(a - b); if (d > 0.5) d -= 1; return d; };
/** Is u inside [from,to] (handles wrap when from > to). */
export const inRange = (u, from, to) => (from <= to ? u >= from && u <= to : u >= from || u <= to);

export class Track {
  /** @param {any} data parsed track.json */
  constructor(data) {
    this.data = data;
    this.width = data.width;
    this.halfWidth = data.width / 2;
    this.laps = data.laps;
    this.startU = data.start.u;
    const curve = new THREE.CatmullRomCurve3(
      data.points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, data.curve.curveType || 'centripetal');
    curve.arcLengthDivisions = data.curve.arcLengthDivisions;
    this.curve = curve;
    this.length = curve.getLength();

    // Dense samples ~every 1 m.
    const N = Math.round(this.length);
    this.N = N;
    this.ds = this.length / N;
    this.px = new Float32Array(N); this.pz = new Float32Array(N);
    this.tx = new Float32Array(N); this.tz = new Float32Array(N);
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      curve.getPointAt(i / N, p);
      curve.getTangentAt(i / N, t);
      const l = Math.hypot(t.x, t.z) || 1;
      this.px[i] = p.x; this.pz[i] = p.z; this.tx[i] = t.x / l; this.tz[i] = t.z / l;
    }
    // Signed curvature (positive = turning right), smoothed.
    const k = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N, b = (i + 2) % N;
      const dtx = (this.tx[b] - this.tx[a]) / (4 * this.ds), dtz = (this.tz[b] - this.tz[a]) / (4 * this.ds);
      k[i] = dtx * -this.tz[i] + dtz * this.tx[i];
    }
    this.curvature = smoothCircular(k, 3);
    // Racing line: lean to the inside of corners, smoothed over ~30 m and shifted slightly toward the exit.
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) raw[i] = THREE.MathUtils.clamp(this.curvature[i] * 160, -5, 5);
    const sm = smoothCircular(raw, 15);
    this.racingOffset = new Float32Array(N);
    for (let i = 0; i < N; i++) this.racingOffset[i] = sm[(i - 4 + N) % N];

    // Spatial hash of samples for nearest queries.
    this.cell = 20;
    this.grid = new Map();
    for (let i = 0; i < N; i++) {
      const key = this._key(Math.floor(this.px[i] / this.cell), Math.floor(this.pz[i] / this.cell));
      let arr = this.grid.get(key);
      if (!arr) this.grid.set(key, (arr = []));
      arr.push(i);
    }
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, this.px[i]); maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]); maxZ = Math.max(maxZ, this.pz[i]);
    }
    this.bounds = { minX, minZ, maxX, maxZ };
    this.sections = data.sections;
  }

  _key(cx, cz) { return cx * 100003 + cz; }

  /** Sample index nearest to u. */
  index(u) { return Math.round(wrap01(u) * this.N) % this.N; }

  /** Interpolated frame at u: { x, z, tx, tz, rx, rz } (r = right vector). */
  frame(u, out = {}) {
    const f = wrap01(u) * this.N;
    const i0 = Math.floor(f) % this.N, i1 = (i0 + 1) % this.N, a = f - Math.floor(f);
    out.x = this.px[i0] + (this.px[i1] - this.px[i0]) * a;
    out.z = this.pz[i0] + (this.pz[i1] - this.pz[i0]) * a;
    let tx = this.tx[i0] + (this.tx[i1] - this.tx[i0]) * a, tz = this.tz[i0] + (this.tz[i1] - this.tz[i0]) * a;
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    out.tx = tx; out.tz = tz; out.rx = -tz; out.rz = tx;
    return out;
  }

  /** World XZ point at u with lateral offset (positive = right of driving direction). */
  pointAt(u, offset = 0, out = new THREE.Vector3()) {
    const f = this.frame(u, _f);
    return out.set(f.x + f.rx * offset, 0, f.z + f.rz * offset);
  }

  /** Heading angle (rotation about +Y) so that a +Z-forward object faces the driving direction at u. */
  headingAt(u) {
    const f = this.frame(u, _f);
    return Math.atan2(f.tx, f.tz);
  }

  curvatureAt(u) { return this.curvature[this.index(u)]; }
  racingOffsetAt(u) { return this.racingOffset[this.index(u)]; }

  /**
   * Project a point onto the centerline.
   * @param {number} x @param {number} z
   * @param {number} [hintU] previous u (local search ±60 m when given)
   * @returns {{u:number, offset:number, dist:number}}
   */
  project(x, z, hintU, out = {}) {
    let best = -1, bd = Infinity;
    if (hintU !== undefined && hintU !== null) {
      const c = this.index(hintU);
      for (let k = -60; k <= 60; k++) {
        const i = (c + k + this.N) % this.N;
        const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (bd > 30 * 30) best = -1; // lost — fall back to global
    }
    if (best < 0) best = this.nearestIndex(x, z);
    // refine on the two adjacent segments
    let bu = best / this.N, bOff = 0, bDist = Infinity;
    for (const j of [(best - 1 + this.N) % this.N, best]) {
      const j1 = (j + 1) % this.N;
      const ax = this.px[j], az = this.pz[j], bx = this.px[j1], bz = this.pz[j1];
      const ex = bx - ax, ez = bz - az, len2 = ex * ex + ez * ez;
      let s = ((x - ax) * ex + (z - az) * ez) / len2;
      s = Math.min(1, Math.max(0, s));
      const qx = ax + ex * s, qz = az + ez * s;
      const d = Math.hypot(x - qx, z - qz);
      if (d < bDist) {
        bDist = d;
        bu = (j + s) / this.N;
        const tx = ex / Math.sqrt(len2), tz = ez / Math.sqrt(len2);
        bOff = (x - qx) * -tz + (z - qz) * tx;
      }
    }
    out.u = wrap01(bu); out.offset = bOff; out.dist = bDist;
    return out;
  }

  /** Global nearest sample index using the spatial hash (expanding rings). */
  nearestIndex(x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = -1, bd = Infinity;
    for (let r = 0; r < 40; r++) {
      for (let ix = cx - r; ix <= cx + r; ix++) {
        for (let iz = cz - r; iz <= cz + r; iz++) {
          if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== r) continue;
          const arr = this.grid.get(this._key(ix, iz));
          if (!arr) continue;
          for (const i of arr) {
            const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
            if (d < bd) { bd = d; best = i; }
          }
        }
      }
      // any point in ring r+1 is at least r*cell away
      if (best >= 0 && Math.sqrt(bd) < r * this.cell) break;
    }
    return best;
  }

  /** Distance from (x,z) to the centerline (approx, sample-based + refine). */
  distance(x, z) { return this.project(x, z).dist; }

  sectionAt(u) {
    for (const s of this.sections) if (inRange(wrap01(u), s.from, s.to)) return s;
    return this.sections[0];
  }

  /** Race progress within a lap: 0 at the start line, increasing along the driving direction. */
  lapProgress(u) { return wrap01(u - this.startU); }
}

const _f = {};

function smoothCircular(arr, radius) {
  const N = arr.length, out = new Float32Array(N);
  let sum = 0;
  for (let k = -radius; k <= radius; k++) sum += arr[(k + N) % N];
  for (let i = 0; i < N; i++) {
    out[i] = sum / (2 * radius + 1);
    sum += arr[(i + radius + 1) % N] - arr[(i - radius + N) % N];
  }
  return out;
}
