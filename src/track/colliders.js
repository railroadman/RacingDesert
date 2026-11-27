// Static track colliders (SPEC.md §6.3, §6.4): continuous barrier boxes on both edges and the ramp wedge.
// Pure physics (no DOM) so headless tests and the game share exactly the same walls.
import { wrap01 } from './Track.js';

export const BARRIER_OFFSET = 8.6;

/**
 * @param {import('./Track.js').Track} track
 * @param {import('../physics/Physics.js').Physics} physics
 */
export function addTrackColliders(track, physics) {
  for (const b of track.data.barriers) {
    const span = wrap01(b.to - b.from) * track.length;
    const n = Math.max(1, Math.round(span / 3.5));
    const height = b.kind === 'truss' ? 1.3 : 0.85;
    for (const side of [-1, 1]) {
      const off = side * (BARRIER_OFFSET + 0.6);
      for (let i = 0; i < n; i++) {
        const ua = b.from + (i / n) * span / track.length, ub = b.from + ((i + 1) / n) * span / track.length;
        const pa = track.pointAt(ua, off), pb = track.pointAt(ub, off);
        const len = pa.distanceTo(pb);
        physics.addStaticBox((pa.x + pb.x) / 2, height, (pa.z + pb.z) / 2, 0.6, height, len / 2 + 0.25,
          Math.atan2(pb.x - pa.x, pb.z - pa.z), { type: 'barrier', kind: b.kind });
      }
    }
  }
  for (const r of track.data.ramps) {
    const hw = r.width / 2, L = r.length, H = r.height;
    const f = track.frame(r.u);
    const P = (along, lat, y) => [f.x + f.tx * along + f.rx * (lat + r.offset), y, f.z + f.tz * along + f.rz * (lat + r.offset)];
    const pts = [P(0, -hw, 0), P(0, hw, 0), P(L, -hw, 0), P(L, hw, 0), P(L, -hw, H), P(L, hw, H)].flat();
    physics.addStaticConvex(new Float32Array(pts), { type: 'ramp' });
  }
}
