// Track editor turn presets (src/editor/turns.js). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Track } from '../src/track/Track.js';
import { newOvalModel } from '../src/editor/model.js';
import { compileModel } from '../src/editor/compile.js';
import { validateTrack } from '../src/editor/validate.js';
import { curveInfo, uToAnchor } from '../src/editor/anchors.js';
import { TURN_PRESETS, turnFit, applyTurn, replaceSpan } from '../src/editor/turns.js';

const oval = () => newOvalModel('desert');
/** Oval with the start on the top straight, away from the stretches the tests rebuild. */
const ovalTopStart = () => ({ ...oval(), start: { seg: 10, t: 0.5, offset: 0 } });
const trackOf = (m) => new Track(compileModel(m));
const errors = (m) => validateTrack(compileModel(m), m.env).filter((i) => i.level === 'error');
const radiusWarns = (m) => validateTrack(compileModel(m), m.env).filter((i) => i.code === 'radius');
const uAt = (m, x, z) => trackOf(m).project(x, z).u;
const startPos = (m) => { const t = trackOf(m); return t.pointAt(t.startU); };

/** Rounded square: 260 m sides, corner radius 50 m, driving clockwise from the bottom straight. */
function squareModel() {
  const m = oval();
  const H = 130, R = 50, pts = [];
  // bottom straight (+x), right side (-z), top (-x), left (+z); three points per straight, three per corner arc
  const side = (from, to) => { for (let k = 0; k < 3; k++) { const f = (k + 1) / 4; pts.push([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]); } };
  const arc = (ox, oz, a0) => { for (const d of [0, 45, 90]) { const a = (a0 - d) * Math.PI / 180; pts.push([ox + R * Math.cos(a), oz + R * Math.sin(a)]); } };
  side([-H + R, H], [H - R, H]); arc(H - R, H - R, 90);
  side([H, H - R], [H, -H + R]); arc(H - R, -H + R, 0);
  side([H - R, -H], [-H + R, -H]); arc(-H + R, -H + R, -90);
  side([-H, -H + R], [-H, H - R]); arc(-H + R, H - R, 180);
  m.points = pts.map(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]);
  m.start = { seg: 1, t: 0, offset: 0 };
  m.sections = [{ type: 'start', a: { seg: 0, t: 0, offset: 0 }, b: { seg: 0, t: 0, offset: 0 }, kind: null, extra: {} }];
  m.barrels = [];
  m.pickups = [{ seg: 7, t: 0.5, offset: 0, type: 'ammo' }];
  return m;
}

test('presets: four ids with names and kinds', () => {
  assert.deepEqual(TURN_PRESETS.map((p) => p.id), ['s-bend', 'chicane', 'corner90', 'hairpin']);
  for (const p of TURN_PRESETS) assert.ok(p.name && (p.kind === 'local' || p.kind === 'corner'));
});

test('s-bend and chicane fit on the oval straight and not on its end bend', () => {
  const m = oval();
  for (const id of ['s-bend', 'chicane']) {
    assert.equal(turnFit(m, id, uAt(m, 0, 70)).ok, true, id);
    const f = turnFit(m, id, uAt(m, 170, 0));
    assert.equal(f.ok, false, id);
    assert.match(f.reason, /прямой участок/);
  }
});

test('applying s-bend / chicane: no errors, no radius warnings, longer track, start stays put', () => {
  const m = ovalTopStart();
  for (const id of ['s-bend', 'chicane']) {
    const next = applyTurn(m, id, uAt(m, 0, 70));
    assert.deepEqual(errors(next), [], id);
    assert.deepEqual(radiusWarns(next), [], id);
    assert.ok(trackOf(next).length > trackOf(m).length, id);
    assert.ok(startPos(next).distanceTo(startPos(m)) < 1, id);
  }
});

test('corner90 does not fit the oval end (180°); hairpin fits it', () => {
  const m = oval();
  const f = turnFit(m, 'corner90', uAt(m, 170, 0));
  assert.equal(f.ok, false);
  assert.match(f.reason, /нужен ~90°/);
  assert.equal(turnFit(m, 'hairpin', uAt(m, 170, 0)).ok, true);
  assert.match(turnFit(m, 'hairpin', uAt(m, 0, 70)).reason, /нет поворота/);
});

test('applying hairpin to the oval end: no errors, min radius of the rebuilt bend 22..32 m', () => {
  const m = oval();
  const next = applyTurn(m, 'hairpin', uAt(m, 170, 0));
  assert.deepEqual(errors(next), []);
  const t = trackOf(next);
  let k = 0;
  for (const c of t.curvature) k = Math.max(k, Math.abs(c));
  assert.ok(1 / k >= 22 && 1 / k <= 32, `min radius ${1 / k}`);
});

test('corner90 on a rounded-square track fits and applies with no errors', () => {
  const m = squareModel();
  assert.deepEqual(errors(m), []);
  const u = uAt(m, 130 - 50 + 50 * Math.cos(Math.PI / 4), 130 - 50 + 50 * Math.sin(Math.PI / 4));
  const f = turnFit(m, 'corner90', u);
  assert.equal(f.ok, true, f.reason);
  assert.deepEqual(errors(f.model), []);
  assert.deepEqual(radiusWarns(f.model), []);
  assert.equal(turnFit(m, 'hairpin', u).ok, false);
});

test('replaceSpan keeps a barrel 100 m after the span within 1 m and the section count unchanged', () => {
  const m = ovalTopStart();
  const t = trackOf(m);
  const u0 = t.project(-40, 70).u, u1 = t.project(40, 70).u;
  const uB = u1 + 100 / t.length;
  const info = curveInfo(m.points);
  m.barrels = [uToAnchor(info, uB, 3)];
  const before = trackOf(m).pointAt(uB, 3);
  const next = replaceSpan(m, u0, u1, [[-20, 74], [0, 78], [20, 74]]);
  const d = compileModel(next);
  const after = new Track(d).pointAt(d.barrels[0].u, d.barrels[0].offset);
  assert.ok(after.distanceTo(before) < 1, `moved ${after.distanceTo(before)}`);
  assert.equal(next.sections.length, m.sections.length);
  assert.ok(startPos(next).distanceTo(startPos(m)) < 1);
});
