// Track editor anchors: objects are tied to a spline segment (seg = between points seg and seg+1, t in [0,1))
// so they stay on "their" piece of road while points move. Files store u (arc-length fraction). Pure (Node OK).
import * as THREE from 'three';
import { wrap01 } from '../track/Track.js';

export const ARC_DIV = 4000;

/** Closed centripetal Catmull-Rom through [x,z] points, the same curve Track.js builds from track.json. */
export function curveInfo(points, arcDiv = ARC_DIV) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  curve.arcLengthDivisions = arcDiv;
  const lengths = curve.getLengths(arcDiv);
  return { curve, n: points.length, arcDiv, lengths, L: lengths[arcDiv] };
}

/** Anchor -> u (arc-length fraction). */
export function anchorToU(info, { seg, t }) {
  const x = ((seg + t) / info.n) * info.arcDiv;
  const i = Math.min(info.arcDiv - 1, Math.max(0, Math.floor(x)));
  const len = info.lengths[i] + (info.lengths[i + 1] - info.lengths[i]) * (x - i);
  return wrap01(len / info.L);
}

/** u -> anchor { seg, t, offset }. */
export function uToAnchor(info, u, offset = 0) {
  const x = info.curve.getUtoTmapping(wrap01(u)) * info.n;
  let seg = Math.floor(x), t = x - seg;
  if (t >= 1) { seg += 1; t = 0; }
  return { seg: ((seg % info.n) + info.n) % info.n, t, offset };
}

/** World [x, z] of an anchor (offset > 0 = right of the driving direction). */
export function anchorPoint(info, { seg, t, offset = 0 }) {
  const tg = (seg + t) / info.n;
  const p = info.curve.getPoint(tg), d = info.curve.getTangent(tg);
  const l = Math.hypot(d.x, d.z) || 1;
  return [p.x - (d.z / l) * offset, p.z + (d.x / l) * offset];
}

const sectionExtra = (s) => {
  const { type, from, to, sFrom, sTo, ...extra } = s;
  return extra;
};

/** Editor model from track.json data (built-in or custom). env: meta.env, else guessed from the section types. */
export function importTrack(data, env) {
  const info = curveInfo(data.points, data.curve?.arcLengthDivisions || ARC_DIV);
  const at = (u, offset) => uToAnchor(info, u, offset);
  const meta = data.meta || {};
  const kindOf = (s) => (data.barriers || []).find((b) => b.from === s.from && b.to === s.to)?.kind;
  return {
    id: meta.id || '',
    name: meta.name || '',
    subtitle: Array.isArray(meta.subtitle) ? [...meta.subtitle] : [],
    env: env || meta.env || (data.sections.some((s) => s.type === 'downtown') ? 'neon' : 'desert'),
    width: data.width,
    laps: data.laps,
    points: data.points.map(([x, z]) => [x, z]),
    start: at(data.start.u, 0),
    sections: data.sections.map((s) => ({ type: s.type, a: at(s.from, 0), b: at(s.to, 0), kind: kindOf(s) || null, extra: sectionExtra(s) })),
    ramps: (data.ramps || []).map((r) => ({ ...at(r.u, r.offset), length: r.length, height: r.height, width: r.width })),
    barrels: (data.barrels || []).map((b) => at(b.u, b.offset)),
    pickups: (data.pickups || []).map((p) => ({ ...at(p.u, p.offset), type: p.type })),
    props: (data.props || []).map((p) => ({ ...at(p.u, p.offset), rot: p.rot || 0, type: p.type })),
  };
}
