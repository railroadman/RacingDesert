// Track editor model edits (pure, Node OK). Every edit returns a new model; the input is never mutated.
// Model: { id, name, subtitle, env, width, laps, points [x,z][], start, sections [{ type, a, b, kind, extra }],
//          ramps [{ seg, t, offset, length, height, width }], barrels [{ seg, t, offset }], pickups [{ seg, t, offset, type }],
//          props [{ seg, t, offset, rot, type }] }
import { curveInfo, anchorToU, uToAnchor } from './anchors.js';
import { ENVS } from './envs.js';

export const MIN_POINTS = 4;

const clone = (m) => JSON.parse(JSON.stringify(m));

/** Every anchor of the model (start, section ends, objects): mutable references. */
export function anchorsOf(model) {
  return [model.start, ...model.sections.flatMap((s) => [s.a, s.b]), ...model.ramps, ...model.barrels, ...model.pickups, ...(model.props || [])].filter(Boolean);
}

/** New point on the curve inside segment seg at parameter tk; anchors of that segment are split around it. */
export function insertPoint(model, seg, tk) {
  const m = clone(model);
  const n = m.points.length;
  const p = curveInfo(m.points).curve.getPoint((seg + tk) / n);
  m.points.splice(seg + 1, 0, [+p.x.toFixed(2), +p.z.toFixed(2)]);
  for (const a of anchorsOf(m)) {
    if (a.seg > seg) a.seg += 1;
    else if (a.seg === seg) {
      if (a.t < tk) a.t /= tk;
      else { a.seg += 1; a.t = (a.t - tk) / (1 - tk); }
    }
  }
  return m;
}

/** Remove point i (the two segments around it merge). Returns the same model when it would leave < MIN_POINTS. */
export function removePoint(model, i) {
  const n = model.points.length;
  if (n <= MIN_POINTS) return model;
  const m = clone(model);
  const prev = (i - 1 + n) % n;
  const merged = prev < i ? prev : prev - 1;
  m.points.splice(i, 1);
  for (const a of anchorsOf(m)) {
    if (a.seg === prev) { a.seg = merged; a.t /= 2; }
    else if (a.seg === i) { a.seg = merged; a.t = 0.5 + a.t / 2; }
    else if (a.seg > i) a.seg -= 1;
  }
  return m;
}

export function movePoint(model, i, x, z) {
  const m = clone(model);
  m.points[i] = [+x.toFixed(2), +z.toFixed(2)];
  return m;
}

/** Drive the loop the other way: points reversed, anchors mapped onto the same spots, offsets mirrored. */
export function reverseDirection(model) {
  const m = clone(model);
  const n = m.points.length;
  m.points.reverse();
  const flip = (a) => {
    if (a.t === 0) a.seg = (n - 1 - a.seg + n) % n;
    else { a.seg = (n - 2 - a.seg + 2 * n) % n; a.t = 1 - a.t; }
    if (typeof a.offset === 'number') a.offset = a.offset === 0 ? 0 : -a.offset;
  };
  for (const a of anchorsOf(m)) flip(a);
  m.sections = m.sections.reverse().map((s) => ({ ...s, a: s.b, b: s.a }));
  for (const p of m.props || []) p.rot = wrapAngle(p.rot + Math.PI);
  return m;
}

const wrap01 = (u) => ((u % 1) + 1) % 1;
/** Angle into [-PI, PI). */
const wrapAngle = (a) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
const MIN_PIECE = 1e-4; // u; shorter section leftovers are dropped

/** Sections in u: [{ type, kind, extra, from, span }] (span 1 = the whole loop). */
function sectionsInU(m, info) {
  const U = (a) => anchorToU(info, a);
  return m.sections.map((s) => {
    const from = U(s.a), span = wrap01(U(s.b) - from);
    return { type: s.type, kind: s.kind, extra: s.extra || {}, from, span: span < MIN_PIECE && m.sections.length === 1 ? 1 : span };
  });
}

/** Back to anchors, in driving order from the start line; neighbours of the same plain type are merged. */
function sectionsFromU(m, info, list) {
  const u0 = anchorToU(info, m.start);
  const sorted = list.filter((s) => s.span > MIN_PIECE).sort((a, b) => wrap01(a.from - u0) - wrap01(b.from - u0));
  const plain = (s) => !Object.keys(s.extra).length;
  const merged = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && last.type === s.type && last.kind === s.kind && plain(last) && plain(s) && Math.abs(wrap01(last.from + last.span) - s.from) < MIN_PIECE) last.span += s.span;
    else merged.push({ ...s });
  }
  m.sections = merged.map((s) => ({
    type: s.type, kind: s.kind ?? null, extra: s.extra, a: uToAnchor(info, s.from), b: uToAnchor(info, s.span >= 1 ? s.from : s.from + s.span),
  }));
  return m;
}

/** Paint section `type` over [u0 -> u1] (driving direction); the sections it covers are cut, the loop stays covered. */
export function paintSection(model, type, u0, u1, kind = null) {
  const m = clone(model);
  const info = curveInfo(m.points);
  const span = wrap01(u1 - u0) || 1;
  const out = [];
  for (const s of sectionsInU(m, info)) {
    // s relative to the new range start; subtract [0, span] and its copy one lap later
    const a = wrap01(s.from - u0), b = a + s.span;
    let pieces = [[a, b]];
    for (const [c, d] of [[0, span], [1, 1 + span]]) {
      pieces = pieces.flatMap(([p, q]) => (q <= c || p >= d ? [[p, q]] : [[p, Math.min(q, c)], [Math.max(p, d), q]].filter(([x, y]) => y - x > MIN_PIECE)));
    }
    for (const [p, q] of pieces) out.push({ ...s, from: wrap01(u0 + p), span: q - p, extra: p === a && q === b ? s.extra : {} });
  }
  out.push({ type, kind, extra: {}, from: wrap01(u0), span });
  return sectionsFromU(m, info, out);
}

/** Remove section i; the previous section (driving order) grows over it. The last section cannot be removed. */
export function removeSection(model, i) {
  if (model.sections.length <= 1) return model;
  const m = clone(model);
  const info = curveInfo(m.points);
  const list = sectionsInU(m, info);
  const gone = list[i];
  const prev = list.reduce((best, s, k) => (k !== i && (!best || wrap01(gone.from - s.from) < wrap01(gone.from - best.from)) ? s : best), null);
  prev.span += gone.span;
  if (prev.span >= 1 - MIN_PIECE) prev.span = 1;
  list.splice(i, 1);
  return sectionsFromU(m, info, list);
}

/** Switch environment: section types / barrier kinds the env does not have are remapped to its defaults. */
export function setEnv(model, env) {
  const cfg = ENVS[env];
  if (!cfg) return model;
  const m = clone(model);
  m.env = env;
  const fallback = cfg.sections[1] || cfg.sections[0];
  for (const s of m.sections) {
    if (!cfg.sections.includes(s.type)) { s.type = fallback; s.extra = {}; }
    if (s.kind && !cfg.barrierKinds.includes(s.kind)) s.kind = null;
  }
  return m;
}

export const OBJECT_DEFAULTS = {
  ramps: { length: 9, height: 1.1, width: 14 },
  barrels: {},
  pickups: { type: 'ammo' },
};

/** Add a ramp / barrel / pickup at u; the offset is clamped to the road (|offset| <= halfWidth - 1). */
export function addObject(model, list, u, offset, props = {}) {
  const m = clone(model);
  const lim = m.width / 2 - 1;
  const off = Math.max(-lim, Math.min(lim, Math.round(offset * 10) / 10));
  m[list].push({ ...uToAnchor(curveInfo(m.points), u, list === 'ramps' ? 0 : off), ...OBJECT_DEFAULTS[list], ...props });
  return m;
}

/** Props stand on the road or up to PROP_REACH m beyond its edge. */
export const PROP_REACH = 60;

/** Add a catalog prop at u; offset clamped to ±(width/2 + PROP_REACH), rounded to 0.1 m; rot relative to the road. */
export function addProp(model, type, u, offset, rot = 0) {
  const m = normalizeModel(clone(model));
  const lim = m.width / 2 + PROP_REACH;
  const off = Math.max(-lim, Math.min(lim, Math.round(offset * 10) / 10));
  m.props.push({ ...uToAnchor(curveInfo(m.points), u, off), rot: wrapAngle(rot), type });
  return m;
}

/** Turn prop i by dRad (result in [-PI, PI)). */
export function rotateProp(model, i, dRad) {
  const m = clone(model);
  m.props[i].rot = wrapAngle(m.props[i].rot + dRad);
  return m;
}

/** Fill fields added after a model was saved (drafts from older editor versions). */
export function normalizeModel(model) {
  if (!Array.isArray(model.props)) model.props = [];
  return model;
}

/** Starter track for an env: 840 m stadium oval, start on the bottom straight (driving +x), a few pickups. */
export function newOvalModel(env = 'desert') {
  const R = 70, X = 100;
  const points = [];
  for (const x of [-X, -50, 0, 50, X]) points.push([x, R]);
  for (const a of [45, 0, -45]) points.push([X + R * Math.cos(a * Math.PI / 180), R * Math.sin(a * Math.PI / 180)]);
  for (const x of [X, 50, 0, -50, -X]) points.push([x, -R]);
  for (const a of [-135, -180, -225]) points.push([-X + R * Math.cos(a * Math.PI / 180), R * Math.sin(a * Math.PI / 180)]);
  const second = env === 'neon' ? 'downtown' : 'canyon';
  const A = (seg, t = 0, offset = 0) => ({ seg, t, offset });
  return {
    id: '',
    name: '',
    subtitle: [],
    env,
    width: 16,
    laps: 5,
    points: points.map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]),
    start: A(1, 0.5),
    sections: [
      { type: 'start', a: A(15, 0.5), b: A(4), kind: null, extra: {} },
      { type: ENVS[env] ? second : 'start', a: A(4), b: A(15, 0.5), kind: null, extra: {} },
    ],
    ramps: [],
    barrels: [A(6, 0.5, 6), A(13, 0.5, -6)],
    pickups: [
      { ...A(2, 0.5, -4), type: 'ammo' }, { ...A(2, 0.5, 0), type: 'rocket' }, { ...A(2, 0.5, 4), type: 'nitro' },
      { ...A(10, 0.5, 0), type: 'repair' },
    ],
    props: [],
  };
}

/** Undo / redo over model snapshots. */
export class History {
  constructor(model, limit = 200) {
    this.stack = [clone(model)];
    this.pos = 0;
    this.limit = limit;
  }

  get current() { return clone(this.stack[this.pos]); }

  push(model) {
    this.stack.length = this.pos + 1;
    this.stack.push(clone(model));
    if (this.stack.length > this.limit) this.stack.shift();
    this.pos = this.stack.length - 1;
  }

  undo() { return this.pos > 0 ? clone(this.stack[--this.pos]) : null; }

  redo() { return this.pos < this.stack.length - 1 ? clone(this.stack[++this.pos]) : null; }
}
