// Neon city placement (pure, runs in Node tests): street lamps along the road and skyscraper footprints.
import { BARRIER_OFFSET } from '../../track/colliders.js';
import { mulberry32 } from '../../gfx/canvasTex.js';

/** Street lamps on both sides every `spacing` m, just outside the barriers; none on the start gantry. */
export function poleSpots(track, spacing = 25) {
  const out = [];
  const n = Math.round(track.length / spacing);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const fromStart = Math.abs(((u - track.startU + 1.5) % 1) - 0.5) * track.length;
    if (fromStart < 4) continue;
    for (const side of [-1, 1]) {
      const p = track.pointAt(u, side * (BARRIER_OFFSET + 1.5));
      out.push({ x: p.x, z: p.z, rotY: track.headingAt(u), side });
    }
  }
  return out;
}

/**
 * Skyscraper footprints around the loop: heights 40..180 m (taller further out), footprints at least
 * `minGap` m from the road (centre distance minus half diagonal) and not overlapping each other.
 * @returns {{ x: number, z: number, w: number, d: number, h: number, rotY: number }[]}
 */
export function placeBuildings(track, { seed = 7, minGap = 25, count = 220, margin = 230 } = {}) {
  const rnd = mulberry32(seed);
  const b = track.bounds;
  const x0 = b.minX - margin, z0 = b.minZ - margin, sx = b.maxX - b.minX + 2 * margin, sz = b.maxZ - b.minZ + 2 * margin;
  const out = [];
  for (let attempt = 0; attempt < count * 40 && out.length < count; attempt++) {
    const x = x0 + rnd() * sx, z = z0 + rnd() * sz;
    const w = 14 + rnd() * 26, d = 14 + rnd() * 26;
    const hd = Math.hypot(w, d) / 2;
    const dist = track.distance(x, z);
    if (dist - hd < minGap) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < 0.75 * (hd + Math.hypot(o.w, o.d) / 2))) continue;
    const far = Math.min(1, (dist - minGap) / 160);
    const h = Math.min(180, 40 + rnd() * 140 * (0.45 + 0.55 * far));
    out.push({ x, z, w, d, h, rotY: (rnd() < 0.8 ? 0 : (rnd() - 0.5) * 0.6) });
  }
  return out;
}
