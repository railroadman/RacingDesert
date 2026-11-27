// quick analysis helper (scratch)
import * as THREE from 'three';
export function analyze(points, opts = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  curve.arcLengthDivisions = 4000;
  const L = curve.getLength();
  const N = Math.round(L);
  const pts = [];
  for (let i = 0; i < N; i++) pts.push(curve.getPointAt(i / N));
  const rad = [];
  for (let i = 0; i < N; i++) {
    const a = pts[(i - 3 + N) % N], b = pts[i], c = pts[(i + 3) % N];
    const ab = a.distanceTo(b), bc = b.distanceTo(c), ca = c.distanceTo(a);
    const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    rad.push(cross < 1e-9 ? 1e9 : (ab * bc * ca) / (2 * cross));
  }
  let minR = 1e9, minRi = 0;
  rad.forEach((r, i) => { if (r < minR) { minR = r; minRi = i; } });
  let minClr = 1e9, pair = null;
  for (let i = 0; i < N; i += 2) for (let j = i + 2; j < N; j += 2) {
    const arc = Math.min(j - i, N - (j - i));
    if (arc < 90) continue;
    const d = pts[i].distanceTo(pts[j]);
    if (d < minClr) { minClr = d; pair = [i, j]; }
  }
  return { curve, L, N, pts, rad, minR, minRi, minClr, pair };
}
