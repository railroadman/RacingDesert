// track.json assembly shared by the generators (scripts/gen-track*.mjs) and the track editor. Pure (Node OK).
import { curveInfo, anchorToU, ARC_DIV } from './anchors.js';
import { ENVS } from './envs.js';

const r4 = (v) => +v.toFixed(4);
const wrapU = (u) => ((u % 1) + 1) % 1;

export const DEFAULT_NOTE = 'Track geometry (track editor). Closed centripetal Catmull-Rom (THREE.CatmullRomCurve3, closed=true, curveType=centripetal, arcLengthDivisions) through points [x,z], y=0. u = arc-length fraction (curve.getPointAt). offset > 0 = right of driving direction.';

export const GRID = [
  { back: 8, offset: -3.5 }, { back: 8, offset: 3.5 },
  { back: 16, offset: -3.5 }, { back: 16, offset: 3.5 },
];

/** Centerline samples every ~1 m and uAt(x, z): u of the sample nearest to (x, z) (generators place features by xz). */
export function sampler(points, arcDiv = ARC_DIV) {
  const { curve, L } = curveInfo(points, arcDiv);
  const N = Math.round(L);
  const samples = [];
  for (let i = 0; i < N; i++) samples.push(curve.getPointAt(i / N));
  const uAt = (x, z) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < N; i++) {
      const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best / N;
  };
  return { curve, L, N, samples, uAt };
}

/**
 * track.json object from raw (unrounded) u values; s / rounding / checkpoints / grid are derived here.
 * sections: [{ type, from, to, ...extra }], barriers: [{ from, to, side, kind }], ramps: [{ u, offset, length, height, width }],
 * barrels: [{ u, offset }], pickups: [{ u, offset, type }], props: [{ u, offset, rot, type }] (key written only when
 * given: the generators pass none); meta is appended when given.
 */
export function assembleTrack({ points, width, laps, note, uStart, sections, barriers, ramps, barrels, pickups, props, meta, arcDiv = ARC_DIV }) {
  const { L } = curveInfo(points, arcDiv);
  const S = (u) => +(u * L).toFixed(1);
  const lapU = (k) => r4(wrapU(uStart + k));
  const track = {
    version: 1,
    note,
    units: 'meters',
    width,
    laps,
    curve: { type: 'catmullrom', curveType: 'centripetal', closed: true, arcLengthDivisions: arcDiv },
    length: +L.toFixed(2),
    points,
    start: { u: r4(uStart), s: S(uStart), direction: 'increasing-u' },
    grid: GRID.map((g) => ({ ...g })),
    checkpoints: [lapU(0.25), lapU(0.5), lapU(0.75)],
    sections: sections.map(({ type, from, to, ...extra }) => ({ type, from: r4(from), to: r4(to), sFrom: S(from), sTo: S(to), ...extra })),
    barriers: barriers.map((b) => ({ ...b, from: r4(b.from), to: r4(b.to) })),
    ramps: ramps.map((r) => ({ u: r4(r.u), s: S(r.u), length: r.length, height: r.height, width: r.width, offset: r.offset })),
    barrels: barrels.map((b) => ({ u: r4(b.u), s: S(b.u), offset: b.offset })),
    pickups: pickups.map((p) => ({ u: r4(p.u), s: S(p.u), offset: p.offset, type: p.type })),
  };
  if (props) track.props = props.map((p) => ({ type: p.type, u: r4(p.u), s: S(p.u), offset: p.offset, rot: +p.rot.toFixed(3) }));
  if (meta) track.meta = meta;
  return track;
}

/** JSON text as the generators write it: 2-space indent, [x, z] pairs on one line, CRLF, trailing newline. */
export function formatTrackJson(track) {
  return JSON.stringify(track, null, 2).replace(/\[\s*(-?[\d.]+),\s*(-?[\d.]+)\s*\]/g, '[$1, $2]').replace(/\n/g, '\r\n') + '\r\n';
}

/** Editor model -> track.json object (barriers: one per section, both sides, kind from the section or the env default). */
export function compileModel(model) {
  const info = curveInfo(model.points);
  const U = (a) => anchorToU(info, a);
  const env = ENVS[model.env];
  // a single section covering the whole loop has a == b: end it just before its start so it spans the loop, not 0 m
  const sections = model.sections.map((s) => {
    const from = U(s.a), to = U(s.b);
    return { type: s.type, from, to: Math.abs(to - from) < 1e-6 ? (from - 1e-4 + 1) % 1 : to, ...(s.extra || {}) };
  });
  const barriers = model.sections.map((s, i) => ({
    from: r4(sections[i].from), to: r4(sections[i].to), side: 'both', kind: s.kind || env?.defaultKind[s.type] || 'concrete',
  }));
  return assembleTrack({
    points: model.points.map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]),
    width: model.width,
    laps: model.laps,
    note: DEFAULT_NOTE,
    uStart: U(model.start),
    sections,
    barriers,
    ramps: model.ramps.map((r) => ({ u: U(r), offset: r.offset, length: r.length, height: r.height, width: r.width })),
    barrels: model.barrels.map((b) => ({ u: U(b), offset: b.offset })),
    pickups: model.pickups.map((p) => ({ u: U(p), offset: p.offset, type: p.type })),
    props: (model.props || []).map((p) => ({ u: U(p), offset: p.offset, rot: p.rot || 0, type: p.type })),
    meta: { id: model.id, name: model.name, subtitle: [...model.subtitle], env: model.env, editor: 1 },
  });
}
