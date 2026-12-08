// Turn presets for the track editor palette (pure, Node OK).
// Local shapes (S-bend, chicane) bend a straight stretch and keep its entry / exit; corner shapes (90°, hairpin)
// rebuild an existing bend of a matching angle. Everything anchored to the road keeps its metres of road.
import { Track, wrap01 } from '../track/Track.js';
import { curveInfo, anchorToU, uToAnchor } from './anchors.js';
import { anchorsOf } from './model.js';
import { compileModel } from './compile.js';
import { validateTrack } from './validate.js';

export const TURN_PRESETS = [
  { id: 's-bend', name: 'S-изгиб', kind: 'local' },
  { id: 'chicane', name: 'Шикана', kind: 'local' },
  { id: 'corner90', name: 'Поворот 90°', kind: 'corner' },
  { id: 'hairpin', name: 'Шпилька', kind: 'corner' },
];

const LOCAL = {
  's-bend': { L: 120, A: 7, y: (x, L, A) => A * Math.sin(2 * Math.PI * x / L) * Math.sin(Math.PI * x / L) ** 2 / 0.6495 },
  chicane: { L: 60, A: 6, y: (x, L, A) => A * Math.sin(Math.PI * x / L) ** 2 },
};
const STRAIGHT_K = 1 / 150;  // "almost straight" for local shapes
const BEND_K = 1 / 300;      // samples above this belong to a bend
const CORNER_R = 28;         // radius of the rebuilt 90° / hairpin arc
const TRANS_R = 40;          // radius of the S-transitions into a wide hairpin
const MIN_HAIRPIN_R = 22;
const MARGIN = 30;           // m of straight around a bend included in the rebuilt stretch
const STEP = 6;             // m between new control points

const clone = (m) => JSON.parse(JSON.stringify(m));
const deg = (r) => Math.round(r * 180 / Math.PI);

function nearestU(info, x, z) {
  const n = Math.max(200, Math.round(info.L));
  let best = 0, bd = Infinity;
  for (let i = 0; i < n; i++) {
    const p = info.curve.getPointAt(i / n);
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  // refine around the best sample
  let lo = (best - 1) / n, hi = (best + 1) / n, u = best / n;
  for (let k = 0; k < 30; k++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
    const pa = info.curve.getPointAt(wrap01(a)), pb = info.curve.getPointAt(wrap01(b));
    if ((pa.x - x) ** 2 + (pa.z - z) ** 2 < (pb.x - x) ** 2 + (pb.z - z) ** 2) hi = b; else lo = a;
    u = (lo + hi) / 2;
  }
  return wrap01(u);
}

/**
 * Replace the control points strictly inside (u0, u1) (driving direction) with newPts and re-anchor everything:
 * inside the span by fraction of its length, outside by metres from the nearer span end.
 */
export function replaceSpan(model, u0, u1, newPts) {
  const info = curveInfo(model.points);
  const n = model.points.length, L = info.L, span = wrap01(u1 - u0) || 1, spanLen = span * L;
  const P0 = info.curve.getPointAt(u0), P1 = info.curve.getPointAt(u1);
  const uOfPoint = (i) => anchorToU(info, { seg: i, t: 0 });
  const inside = (u) => { const d = wrap01(u - u0); return d > 1e-9 && d < span - 1e-9; };
  // outside points in driving order starting right after the span, then the new points
  const order = [];
  let first = 0;
  for (let i = 0; i < n; i++) if (!inside(uOfPoint(i)) && wrap01(uOfPoint(i) - u1) < wrap01(uOfPoint(first) - u1)) first = i;
  for (let k = 0; k < n; k++) { const i = (first + k) % n; if (!inside(uOfPoint(i))) order.push(model.points[i]); }
  const m = clone(model);
  m.points = [...order, ...newPts].map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]);
  const info2 = curveInfo(m.points);
  const v0 = nearestU(info2, P0.x, P0.z), v1 = nearestU(info2, P1.x, P1.z);
  const L2 = info2.L, span2 = (wrap01(v1 - v0) || 1) * L2;
  const olds = anchorsOf(model), news = anchorsOf(m);
  olds.forEach((a, k) => {
    const d0 = wrap01(anchorToU(info, a) - u0) * L;
    let v;
    if (d0 < spanLen) v = v0 + (d0 / spanLen) * span2 / L2;
    else {
      const after = d0 - spanLen, before = L - d0;
      v = after <= before ? v1 + after / L2 : v0 - before / L2;
    }
    const b = uToAnchor(info2, v, a.offset);
    news[k].seg = b.seg; news[k].t = b.t;
  });
  return m;
}

/** Points along a path of straights / arcs from p heading t. ops: ['s', len] | ['a', R, angle] (angle > 0 = right). */
function turtle([x, z], [tx, tz], ops) {
  const out = [];
  for (const op of ops) {
    if (op[0] === 's') {
      const len = op[1], k = Math.max(1, Math.round(len / STEP));
      for (let i = 1; i <= k; i++) out.push([x + tx * len * i / k, z + tz * len * i / k]);
      x += tx * len; z += tz * len;
    } else {
      const [, R, ang] = op, s = Math.sign(ang), nx = -tz * s, nz = tx * s; // normal toward the turn
      const ox = x + nx * R, oz = z + nz * R, k = Math.max(2, Math.round(Math.abs(ang) * R / STEP));
      for (let i = 1; i <= k; i++) {
        const f = Math.abs(ang) * i / k;
        out.push([ox - nx * R * Math.cos(f) + tx * R * Math.sin(f), oz - nz * R * Math.cos(f) + tz * R * Math.sin(f)]);
      }
      const f = Math.abs(ang);
      x = ox - nx * R * Math.cos(f) + tx * R * Math.sin(f); z = oz - nz * R * Math.cos(f) + tz * R * Math.sin(f);
      [tx, tz] = [tx * Math.cos(f) + nx * Math.sin(f), tz * Math.cos(f) + nz * Math.sin(f)];
    }
  }
  return out;
}

const sample = (t, i) => ({ x: t.px[(i + t.N) % t.N], z: t.pz[(i + t.N) % t.N], tx: t.tx[(i + t.N) % t.N], tz: t.tz[(i + t.N) % t.N] });

/** Candidate { u0, u1, pts } for a preset at u, or { reason }. */
function plan(model, presetId, u) {
  const t = new Track(compileModel(model));
  const N = t.N, ds = t.ds, c = t.index(u);
  const preset = TURN_PRESETS.find((p) => p.id === presetId);
  if (!preset) return { reason: `Неизвестный поворот «${presetId}»` };

  if (preset.kind === 'local') {
    const { L, A, y } = LOCAL[presetId];
    const half = Math.ceil((L / 2 + 10) / ds);
    for (let s = -half; s <= half; s++) if (Math.abs(t.curvature[(c + s + N) % N]) > STRAIGHT_K) return { reason: `Нужен почти прямой участок ~${Math.round(L + 20)} м` };
    const i0 = c - Math.round(L / 2 / ds), i1 = c + Math.round(L / 2 / ds);
    const a = sample(t, i0), b = sample(t, i1);
    const len = Math.hypot(b.x - a.x, b.z - a.z), tx = (b.x - a.x) / len, tz = (b.z - a.z) / len, rx = -tz, rz = tx;
    const pts = [];
    for (let x = STEP; x < len - STEP / 2; x += STEP) { const yy = y(x, len, A); pts.push([a.x + tx * x + rx * yy, a.z + tz * x + rz * yy]); }
    return { u0: wrap01(i0 / N), u1: wrap01(i1 / N), pts };
  }

  if (Math.abs(t.curvature[c]) < BEND_K) return { reason: 'Здесь нет поворота' };
  const sign = Math.sign(t.curvature[c]);
  const inBend = (i) => t.curvature[(i + N) % N] * sign > BEND_K;
  let i0 = c, i1 = c;
  while (inBend(i0 - 1) && c - i0 < N / 2) i0--;
  while (inBend(i1 + 1) && i1 - c < N / 2) i1++;
  let angle = 0;
  for (let i = i0; i <= i1; i++) angle += t.curvature[(i + N) % N] * ds;
  const a = Math.abs(angle);
  const want = presetId === 'corner90' ? [60, 120] : [150, 210];
  if (deg(a) < want[0] || deg(a) > want[1]) return { reason: `Поворот ~${deg(a)}°, нужен ~${presetId === 'corner90' ? 90 : 180}°` };
  const m = Math.round(MARGIN / ds);
  const A = sample(t, i0 - m), B = sample(t, i1 + m);
  const nin = [-A.tz * sign, A.tx * sign]; // toward the turn
  const pts = [];
  if (presetId === 'corner90') {
    // corner point C: intersection of the entry and exit lines
    // A + s·tA + r·tB = B: s = metres from A to C, r = metres from C to B
    const det = A.tx * B.tz - A.tz * B.tx;
    if (Math.abs(det) < 1e-6) return { reason: 'Здесь нет поворота' };
    const dx = B.x - A.x, dz = B.z - A.z;
    const s = (dx * B.tz - dz * B.tx) / det, r = (A.tx * dz - A.tz * dx) / det;
    const th = Math.acos(Math.max(-1, Math.min(1, A.tx * B.tx + A.tz * B.tz)));
    const d = CORNER_R * Math.tan(th / 2);
    if (s < d || r < d) return { reason: 'Не хватает места для поворота' };
    pts.push(...turtle([A.x, A.z], [A.tx, A.tz], [['s', s - d], ['a', CORNER_R, sign * th], ['s', r - d]]));
  } else {
    const w = (B.x - A.x) * nin[0] + (B.z - A.z) * nin[1];           // gap between the two straights
    const bAlong = (B.x - A.x) * A.tx + (B.z - A.z) * A.tz;
    let depth = 0;                                                    // how far the old bend reaches
    for (let i = i0; i <= i1; i++) { const p = sample(t, i); depth = Math.max(depth, (p.x - A.x) * A.tx + (p.z - A.z) * A.tz); }
    if (w < 2 * MIN_HAIRPIN_R) return { reason: 'Не хватает места для шпильки' };
    const R = Math.min(CORNER_R, w / 2), delta = w / 2 - R;
    const ops = [];
    let shift = 0, alpha = 0;
    if (delta > 0.5) {
      alpha = Math.acos(1 - delta / (2 * TRANS_R));
      shift = 2 * TRANS_R * Math.sin(alpha);
    }
    const xArc = Math.max(depth - R, shift + Math.max(0, bAlong) + 1);
    const s1 = xArc - shift, s3 = xArc - shift - bAlong;
    if (s3 < 0) return { reason: 'Не хватает места для шпильки' };
    if (alpha) ops.push(['a', TRANS_R, sign * alpha], ['a', TRANS_R, -sign * alpha]);
    ops.push(['s', s1], ['a', R, sign * Math.PI], ['s', s3]);
    if (alpha) ops.push(['a', TRANS_R, -sign * alpha], ['a', TRANS_R, sign * alpha]);
    pts.push(...turtle([A.x, A.z], [A.tx, A.tz], ops));
  }
  pts.pop(); // the last turtle point is B itself: keep the original control points after the span
  return { u0: wrap01((i0 - m) / N), u1: wrap01((i1 + m) / N), pts };
}

const errorCodes = (model) => validateTrack(compileModel(model), model.env).filter((i) => i.level === 'error').map((i) => i.code);

/** Whether the preset can be applied at u: { ok, u0, u1, model } or { ok: false, reason, u0?, u1? }. */
export function turnFit(model, presetId, u) {
  const p = plan(model, presetId, u);
  if (p.reason) return { ok: false, reason: p.reason };
  let next;
  try { next = replaceSpan(model, p.u0, p.u1, p.pts); } catch { return { ok: false, reason: 'Не получилось построить поворот', u0: p.u0, u1: p.u1 }; }
  const before = new Set(errorCodes(model));
  const added = validateTrack(compileModel(next), next.env).filter((i) => i.level === 'error' && !before.has(i.code));
  if (added.length) return { ok: false, reason: added[0].msg, u0: p.u0, u1: p.u1 };
  return { ok: true, u0: p.u0, u1: p.u1, model: next };
}

/** Apply a preset at u (throws when it does not fit). */
export function applyTurn(model, presetId, u) {
  const f = turnFit(model, presetId, u);
  if (!f.ok) throw new Error(f.reason);
  return f.model;
}
