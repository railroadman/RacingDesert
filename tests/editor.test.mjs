// Track editor core (src/editor/*): anchors, model edits, compile, validation. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Track, du } from '../src/track/Track.js';
import { curveInfo, anchorToU, uToAnchor, importTrack } from '../src/editor/anchors.js';
import { insertPoint, removePoint, movePoint, reverseDirection, newOvalModel, History } from '../src/editor/model.js';
import { compileModel, assembleTrack, formatTrackJson, sampler } from '../src/editor/compile.js';
import { validateTrack } from '../src/editor/validate.js';
import { ENVS, MIN_RADIUS, PICKUP_TYPES } from '../src/editor/envs.js';
import { loadTracks } from './helpers/tracks.mjs';

const TRACKS = loadTracks();
const clone = (o) => JSON.parse(JSON.stringify(o));
const metres = (a, b, L) => Math.abs(du(a, b)) * L;

test('anchors: u -> (seg, t) -> u round trip is exact to 1 cm', () => {
  for (const { data } of TRACKS) {
    const info = curveInfo(data.points);
    for (let k = 0; k < 200; k++) {
      const u = k / 200 + 0.0013;
      const a = uToAnchor(info, u, 1.5);
      assert.ok(Number.isInteger(a.seg) && a.seg >= 0 && a.seg < data.points.length);
      assert.ok(a.t >= 0 && a.t < 1);
      assert.equal(a.offset, 1.5);
      assert.ok(metres(anchorToU(info, a), u, info.L) < 0.01);
    }
  }
});

for (const { id, data } of TRACKS) {
  test(`${id}: import -> compile keeps geometry, objects and sections (< 0.5 m)`, () => {
    const model = importTrack(data);
    const out = compileModel(model);
    const L = data.length;
    assert.deepEqual(out.points, data.points);
    assert.equal(out.width, data.width);
    assert.equal(out.laps, data.laps);
    assert.ok(Math.abs(out.length - data.length) < 0.01);
    assert.ok(metres(out.start.u, data.start.u, L) < 0.5);
    assert.deepEqual(out.grid, data.grid);
    out.checkpoints.forEach((c, i) => assert.ok(metres(c, data.checkpoints[i], L) < 0.5));
    assert.deepEqual(out.sections.map((s) => s.type), data.sections.map((s) => s.type));
    out.sections.forEach((s, i) => {
      assert.ok(metres(s.from, data.sections[i].from, L) < 0.5 && metres(s.to, data.sections[i].to, L) < 0.5, `section ${i}`);
      if (data.sections[i].hallLength) assert.equal(s.hallLength, data.sections[i].hallLength);
    });
    assert.deepEqual(out.barriers.map((b) => [b.kind, b.side]), data.barriers.map((b) => [b.kind, b.side]));
    for (const key of ['ramps', 'barrels', 'pickups']) {
      assert.equal(out[key].length, data[key].length, key);
      out[key].forEach((o, i) => {
        assert.ok(metres(o.u, data[key][i].u, L) < 0.5, `${key} ${i}`);
        assert.equal(o.offset, data[key][i].offset);
        if (key === 'pickups') assert.equal(o.type, data[key][i].type);
        if (key === 'ramps') assert.deepEqual([o.length, o.height, o.width], [data.ramps[i].length, data.ramps[i].height, data.ramps[i].width]);
      });
    }
    assert.ok(new Track(out).length > 0);
  });

  test(`${id}: built-in track passes validation without errors`, () => {
    const issues = validateTrack(data, id);
    assert.deepEqual(issues.filter((i) => i.level === 'error'), []);
  });
}

const desert = TRACKS.find((t) => t.id === 'desert').data;

test('insertPoint: adds a point on the curve, objects stay put (< 1.5 m)', () => {
  const model = importTrack(desert);
  const before = compileModel(model), tb = new Track(before);
  const seg = model.barrels[3].seg;
  const m2 = insertPoint(model, seg, 0.37);
  assert.equal(m2.points.length, model.points.length + 1);
  assert.equal(model.points.length, desert.points.length, 'input model not mutated');
  const after = compileModel(m2), ta = new Track(after);
  assert.ok(Math.abs(ta.length - tb.length) < 1.5, `length ${tb.length} -> ${ta.length}`);
  before.barrels.forEach((b, i) => {
    const p = tb.pointAt(b.u, b.offset), q = ta.pointAt(after.barrels[i].u, after.barrels[i].offset);
    assert.ok(p.distanceTo(q) < 1.5, `barrel ${i} moved ${p.distanceTo(q).toFixed(2)} m`);
  });
});

test('removePoint: keeps >= 4 points, remaps anchors past the removed point', () => {
  const model = importTrack(desert);
  const m2 = removePoint(model, 5);
  assert.equal(m2.points.length, model.points.length - 1);
  for (const o of [...m2.barrels, ...m2.pickups, ...m2.ramps]) assert.ok(o.seg >= 0 && o.seg < m2.points.length);
  let m = newOvalModel('desert');
  while (m.points.length > 4) m = removePoint(m, 0);
  assert.equal(removePoint(m, 0), m, 'refuses to go below 4 points');
});

test('removePoint 0 merges the wrap-around segments', () => {
  const model = importTrack(desert);
  const n = model.points.length;
  model.barrels = [{ seg: 0, t: 0.2, offset: 0 }, { seg: n - 1, t: 0.8, offset: 0 }, { seg: 3, t: 0.5, offset: 0 }];
  const m2 = removePoint(model, 0);
  assert.deepEqual(m2.barrels.map((b) => [b.seg, +b.t.toFixed(2)]), [[n - 2, 0.6], [n - 2, 0.4], [2, 0.5]]);
});

test('movePoint changes one point only', () => {
  const model = importTrack(desert);
  const m2 = movePoint(model, 2, 10, 20);
  assert.deepEqual(m2.points[2], [10, 20]);
  assert.deepEqual(m2.points[3], model.points[3]);
  assert.notDeepEqual(model.points[2], [10, 20]);
});

test('reverseDirection: objects stay, start flips; twice gives the same track', () => {
  const model = importTrack(desert);
  const r = reverseDirection(model);
  const a = compileModel(model), b = compileModel(r), ta = new Track(a), tb = new Track(b);
  const p = ta.pointAt(a.barrels[0].u, a.barrels[0].offset), q = tb.pointAt(b.barrels[0].u, b.barrels[0].offset);
  assert.ok(p.distanceTo(q) < 0.5, 'barrel stays in place');
  const fa = ta.frame(a.start.u), fb = tb.frame(b.start.u);
  assert.ok(Math.hypot(fa.x - fb.x, fa.z - fb.z) < 0.5 && fa.tx * fb.tx + fa.tz * fb.tz < -0.9, 'start in place, opposite direction');
  const rr = compileModel(reverseDirection(r));
  assert.deepEqual(rr.points, a.points);
  assert.ok(metres(rr.start.u, a.start.u, a.length) < 0.05);
});

test('newOvalModel: valid template for each env', () => {
  for (const env of Object.keys(ENVS)) {
    const m = newOvalModel(env);
    const data = compileModel(m);
    assert.equal(data.meta.env, env);
    assert.deepEqual(validateTrack(data, env).filter((i) => i.level === 'error'), [], env);
    for (const s of data.sections) assert.ok(ENVS[env].sections.includes(s.type));
    for (const b of data.barriers) assert.ok(ENVS[env].barrierKinds.includes(b.kind));
  }
});

test('History: undo / redo of snapshots', () => {
  const h = new History(newOvalModel('desert'));
  const a = h.current;
  h.push(movePoint(a, 0, 1, 1));
  h.push(movePoint(h.current, 0, 2, 2));
  assert.deepEqual(h.undo().points[0], [1, 1]);
  assert.deepEqual(h.undo().points[0], a.points[0]);
  assert.equal(h.undo(), null);
  assert.deepEqual(h.redo().points[0], [1, 1]);
  h.push(movePoint(h.current, 0, 3, 3));
  assert.equal(h.redo(), null, 'push drops the redo branch');
});

test('compile: meta block written for editor models, ids and names kept', () => {
  const m = newOvalModel('neon');
  m.id = 'my-oval'; m.name = 'Овал'; m.subtitle = ['Тест'];
  const d = compileModel(m);
  assert.deepEqual(d.meta, { id: 'my-oval', name: 'Овал', subtitle: ['Тест'], env: 'neon', editor: 1 });
  assert.ok(d.checkpoints.length === 3 && d.grid.length === 4);
});

test('formatTrackJson: CRLF, inline [x, z] pairs, trailing newline', () => {
  const s = formatTrackJson({ points: [[1, 2], [-3.5, 4]] });
  assert.ok(s.endsWith('\r\n') && !/[^\r]\n/.test(s));
  assert.ok(s.includes('[1, 2]') && s.includes('[-3.5, 4]'));
});

test('assembleTrack + sampler: s values and checkpoints from raw u', () => {
  const sm = sampler(desert.points);
  const u0 = sm.uAt(-33 * 1.1, 132 * 1.1);
  const d = assembleTrack({ points: desert.points, width: 16, laps: 5, note: 'n', uStart: u0, sections: [{ type: 'start', from: 0.1, to: 0.2 }],
    barriers: [{ from: 0.1, to: 0.2, side: 'both', kind: 'tires' }], ramps: [], barrels: [{ u: 0.123456, offset: 1 }], pickups: [] });
  assert.equal(d.barrels[0].u, 0.1235);
  assert.equal(d.barrels[0].s, +(0.123456 * sm.L).toFixed(1));
  assert.equal(d.checkpoints[1], +(((u0 + 0.5) % 1)).toFixed(4));
});

// ---------- validation ----------
const codes = (data, env = 'desert') => validateTrack(data, env).map((i) => i.code);
const desertModel = () => importTrack(desert);

test('validate: too few points / bad length', () => {
  const d = clone(desert); d.points = d.points.slice(0, 3);
  assert.ok(codes(d).includes('points'));
  const big = compileModel({ ...desertModel(), points: desert.points.map(([x, z]) => [x * 3, z * 3]) });
  assert.ok(codes(big).includes('length'));
});

test('validate: self-intersection', () => {
  // pull one point of the right straight across to the left side of the loop
  const d = compileModel(movePoint(desertModel(), 6, -140, -20));
  assert.ok(codes(d).includes('overlap'));
});

test('validate: tight turn warning below MIN_RADIUS', () => {
  assert.ok(MIN_RADIUS > 0 && MIN_RADIUS <= 22.9);
  const d = compileModel(movePoint(desertModel(), 4, 100, 60));
  const issue = validateTrack(d, 'desert').find((i) => i.code === 'radius');
  assert.ok(issue && issue.level === 'warn' && issue.u >= 0 && issue.u < 1);
});

test('validate: object off the road, no pickups, no start, sections overlap / gap', () => {
  let d = clone(desert); d.barrels[0].offset = 7.5;
  assert.ok(codes(d).includes('offroad'));
  d = clone(desert); d.pickups = [];
  assert.ok(codes(d).includes('nopickups'));
  d = clone(desert); delete d.start;
  assert.ok(codes(d).includes('nostart'));
  d = clone(desert); d.sections[1] = { ...d.sections[1], to: d.sections[2].to };
  assert.ok(codes(d).includes('sections'));
  d = clone(desert); d.sections.splice(2, 1); d.barriers.splice(2, 1);
  assert.ok(codes(d).includes('gap'));
});

test('validate: env rules (unknown section type / barrier kind)', () => {
  assert.ok(codes(desert, 'neon').includes('sectype'));
  assert.ok(codes(desert, 'neon').includes('barrier'));
});

test('validate: warnings for ramp on a turn, start near a turn, close pickups', () => {
  let d = clone(desert);
  const tr = new Track(d);
  let iMax = 0;
  for (let i = 0; i < tr.N; i++) if (Math.abs(tr.curvature[i]) > Math.abs(tr.curvature[iMax])) iMax = i;
  d.ramps[0].u = iMax / tr.N;
  assert.ok(codes(d).includes('ramp'));
  d = clone(desert); d.start.u = iMax / tr.N;
  assert.ok(codes(d).includes('startturn'));
  d = clone(desert); d.pickups.push({ ...d.pickups[0], offset: d.pickups[0].offset + 0.5 });
  assert.ok(codes(d).includes('pickupclose'));
  assert.ok(PICKUP_TYPES.includes('repair'));
});

// ---------- sections / env edits ----------
import { paintSection, removeSection, setEnv, addObject } from '../src/editor/model.js';

const sectionsU = (m) => compileModel(m).sections.map((s) => [s.type, s.from, s.to]);

test('paintSection: new range cuts the sections it covers, loop stays fully covered', () => {
  const m = newOvalModel('desert');
  const m2 = paintSection(m, 'jump', 0.3, 0.4);
  const d = compileModel(m2);
  const jump = d.sections.find((s) => s.type === 'jump');
  assert.ok(Math.abs(jump.from - 0.3) < 1e-3 && Math.abs(jump.to - 0.4) < 1e-3);
  assert.deepEqual(validateTrack(d, 'desert').filter((i) => i.level === 'error'), []);
  assert.equal(d.sections.length, 4, 'canyon split in two around the jump');
});

test('paintSection: range across the wrap, and over a whole section', () => {
  const m = newOvalModel('neon');
  const d = compileModel(paintSection(m, 'hairpin', 0.95, 0.05));
  assert.deepEqual(validateTrack(d, 'neon').filter((i) => i.level === 'error'), []);
  assert.ok(d.sections.some((s) => s.type === 'hairpin'));
  const all = compileModel(paintSection(m, 'jump', 0.0, 0.999));
  assert.deepEqual(validateTrack(all, 'neon').filter((i) => i.level === 'error'), []);
});

test('removeSection: previous section grows over it; last section is kept', () => {
  const m = paintSection(newOvalModel('desert'), 'jump', 0.3, 0.4);
  const i = m.sections.findIndex((s) => s.type === 'jump');
  const m2 = removeSection(m, i);
  assert.deepEqual(m2.sections.map((s) => s.type).sort(), ['canyon', 'start'], 'jump gone, the two canyon parts merged');
  assert.deepEqual(validateTrack(compileModel(m2), 'desert').filter((x) => x.level === 'error'), []);
  let one = m2;
  while (one.sections.length > 1) one = removeSection(one, 0);
  assert.equal(removeSection(one, 0), one);
  assert.deepEqual(validateTrack(compileModel(one), 'desert').filter((x) => x.level === 'error'), []);
});

test('setEnv: unknown section types and barrier kinds are remapped', () => {
  const m = importTrack(desert);
  const n = setEnv(m, 'neon');
  assert.equal(n.env, 'neon');
  const d = compileModel(n);
  assert.deepEqual(validateTrack(d, 'neon').filter((i) => ['sectype', 'barrier'].includes(i.code)), []);
  assert.ok(d.sections.some((s) => s.type === 'start'), 'start kept');
});

test('addObject: appends at u with offset clamped to the road', () => {
  const m = newOvalModel('desert');
  const m2 = addObject(m, 'pickups', 0.5, 20, { type: 'mine' });
  const p = compileModel(m2).pickups.at(-1);
  assert.equal(p.type, 'mine');
  assert.equal(p.offset, 7);
  assert.ok(Math.abs(p.u - 0.5) < 1e-3);
  const r = compileModel(addObject(m, 'ramps', 0.2, 0)).ramps.at(-1);
  assert.deepEqual([r.length, r.height, r.width], [9, 1.1, 14]);
});

// ------------------------------------------------------------------ placed props (asset palette)
import { addProp, rotateProp, normalizeModel, PROP_REACH } from '../src/editor/model.js';

const propAt = (data, p) => new Track(data).pointAt(p.u, p.offset);

test('props: addProp clamps offset to width/2+60 and compile writes {type,u,s,offset,rot}', () => {
  assert.equal(PROP_REACH, 60);
  const m = addProp(addProp(newOvalModel('desert'), 'tree', 0.3, 200, 0.5), 'boulder', 0.6, -3.04);
  assert.equal(m.props[0].offset, 68);
  assert.equal(m.props[1].offset, -3);
  const d = compileModel(m);
  assert.deepEqual(Object.keys(d.props[0]).sort(), ['offset', 'rot', 's', 'type', 'u']);
  assert.equal(d.props[0].type, 'tree');
  assert.equal(d.props[0].rot, 0.5);
  assert.ok(Math.abs(d.props[0].u - 0.3) < 1e-3);
  assert.ok(Math.abs(d.props[0].s - d.props[0].u * d.length) < 0.1);
});

test('props: import(compile(model)) keeps type / offset / rot and world position within 0.05 m', () => {
  const m = addProp(newOvalModel('neon'), 'lamp', 0.42, 11.5, -1.2);
  const d1 = compileModel(m);
  const d2 = compileModel(importTrack(d1));
  assert.equal(d2.props.length, 1);
  assert.equal(d2.props[0].type, 'lamp');
  assert.equal(d2.props[0].offset, 11.5);
  assert.equal(d2.props[0].rot, -1.2);
  assert.ok(propAt(d1, d1.props[0]).distanceTo(propAt(d2, d2.props[0])) < 0.05);
});

test('props: moving a point keeps a prop on its segment', () => {
  const m = addProp(newOvalModel('desert'), 'tree', 0.5, 15);
  const { seg, t } = m.props[0];
  const moved = movePoint(m, 3, m.points[3][0] + 5, m.points[3][1] + 12);
  assert.equal(moved.props[0].seg, seg);
  assert.equal(moved.props[0].t, t);
});

test('props: reverseDirection keeps world position within 0.05 m and adds PI to rot', () => {
  const m = addProp(newOvalModel('desert'), 'container', 0.37, -14, 0.4);
  const d1 = compileModel(m), d2 = compileModel(reverseDirection(m));
  assert.ok(propAt(d1, d1.props[0]).distanceTo(propAt(d2, d2.props[0])) < 0.05);
  const dr = ((d2.props[0].rot - 0.4 - Math.PI) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  assert.ok(Math.abs(dr) < 1e-3);
});

test('props: rotateProp wraps into [-PI, PI)', () => {
  const m = rotateProp(addProp(newOvalModel('desert'), 'tree', 0.5, 15, 3), 0, 0.5);
  assert.ok(m.props[0].rot >= -Math.PI && m.props[0].rot < Math.PI);
  assert.ok(Math.abs(m.props[0].rot - (3.5 - 2 * Math.PI)) < 1e-9);
});

test('props: generators unchanged (assembleTrack without props has no props key)', () => {
  const { data } = TRACKS[0];
  const out = assembleTrack({ points: data.points, width: 16, laps: 5, note: 'x', uStart: 0.1, sections: [], barriers: [], ramps: [], barrels: [], pickups: [] });
  assert.ok(!('props' in out));
  for (const { data: d } of TRACKS) assert.ok(!('props' in d));
});

test('props: normalizeModel adds props: [] to an old draft', () => {
  const old = newOvalModel('desert');
  delete old.props;
  assert.deepEqual(normalizeModel(old).props, []);
  assert.equal(importTrack(compileModel(newOvalModel('desert'))).props.length, 0);
  assert.doesNotThrow(() => compileModel(normalizeModel(old)));
});

test('validate: proptype / propfar errors, off-road tree is fine', () => {
  const codes = (d) => validateTrack(d, 'desert').map((i) => i.code);
  const ok = compileModel(addProp(newOvalModel('desert'), 'tree', 0.5, 25));
  assert.deepEqual(validateTrack(ok, 'desert').filter((i) => i.level === 'error'), []);
  const bad = clone(ok); bad.props[0].type = 'ufo';
  assert.ok(codes(bad).includes('proptype'));
  const far = clone(ok); far.props[0].offset = 8 + 60.5;
  assert.ok(codes(far).includes('propfar'));
});

test('validate: propblock when solid props close the road, propstart near the grid', () => {
  const codes = (d) => validateTrack(d, 'desert').map((i) => i.code);
  let m = newOvalModel('desert');
  m = addProp(m, 'container', 0.5, 0);
  assert.ok(!codes(compileModel(m)).includes('propblock')); // 4.8 m free on both sides
  for (const off of [-6, 6]) m = addProp(m, 'container', 0.5, off);
  assert.ok(codes(compileModel(m)).includes('propblock'));
  const s = compileModel(newOvalModel('desert'));
  const near = addProp(newOvalModel('desert'), 'boulder', s.start.u + 10 / s.length, 2);
  assert.ok(codes(compileModel(near)).includes('propstart'));
  const bush = addProp(newOvalModel('desert'), 'bush', s.start.u + 10 / s.length, 2); // not solid
  assert.ok(!codes(compileModel(bush)).includes('propstart'));
});

// ------------------------------------------------------------------ palette entries
import { PALETTE_TABS, paletteEntries, entryAvailable } from '../src/editor/paletteEntries.js';
import { PROPS } from '../src/world/props/catalogData.js';
import { TURN_PRESETS } from '../src/editor/turns.js';

test('palette: every catalog prop, turn preset, pickup type, ramps and barrels have exactly one entry', () => {
  const keys = paletteEntries().map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
  const want = [...PROPS.map((p) => `prop:${p.id}`), ...TURN_PRESETS.map((p) => `turn:${p.id}`), ...PICKUP_TYPES.map((t) => `pickup:${t}`),
    'ramps', 'barrels', 'section:bridge', 'section:factory', 'section:overpass'];
  assert.deepEqual([...keys].sort(), [...want].sort());
  for (const e of paletteEntries()) assert.ok(e.name && e.kind, e.key);
});

test('palette: every entry tab is a PALETTE_TABS id other than all', () => {
  const tabs = PALETTE_TABS.map(([id]) => id);
  assert.equal(tabs.at(-1), 'all');
  for (const e of paletteEntries()) assert.ok(tabs.includes(e.tab) && e.tab !== 'all', e.key);
});

test('palette: bridge unavailable in neon with reason, overpass unavailable in desert', () => {
  const by = Object.fromEntries(paletteEntries().map((e) => [e.key, e]));
  assert.equal(entryAvailable(by['section:bridge'], 'desert').ok, true);
  const n = entryAvailable(by['section:bridge'], 'neon');
  assert.equal(n.ok, false);
  assert.match(n.reason, /Пустыня/);
  assert.equal(entryAvailable(by['section:overpass'], 'desert').ok, false);
  assert.equal(entryAvailable(by['prop:tree'], 'neon').ok, true);
});
