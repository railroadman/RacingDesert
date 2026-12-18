// Track geometry validation (SPEC.md §17.1). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Track, inRange, wrap01 } from '../src/track/Track.js';
import { loadTracks } from './helpers/tracks.mjs';

const LENGTH_RANGE = { desert: [1050, 1150], neon: [1000, 1400], junkyard: [1000, 1400] };

for (const { id, data } of loadTracks()) {
  const track = new Track(data);

  test(`${id}: closed loop with expected length`, () => {
    const [lo, hi] = LENGTH_RANGE[id];
    assert.ok(track.length > lo && track.length < hi, `length ${track.length}`);
    const a = track.pointAt(0), b = track.pointAt(0.99999);
    assert.ok(a.distanceTo(b) < 1.5, 'curve closes');
  });

  test(`${id}: minimum centerline radius >= 22 m`, () => {
    let maxK = 0;
    for (let i = 0; i < track.N; i++) maxK = Math.max(maxK, Math.abs(track.curvature[i]));
    assert.ok(1 / maxK >= 22, `min radius ${(1 / maxK).toFixed(1)} m`);
  });

  test(`${id}: non-adjacent track parts are >= 40 m apart`, () => {
    let minD = Infinity;
    for (let i = 0; i < track.N; i += 2) {
      for (let j = i + 2; j < track.N; j += 2) {
        const arc = Math.min(j - i, track.N - (j - i)) * track.ds;
        if (arc < 90) continue;
        minD = Math.min(minD, Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]));
      }
    }
    assert.ok(minD >= 40, `min clearance ${minD.toFixed(1)}`);
  });

  test(`${id}: sections are contiguous and cover the loop`, () => {
    const s = data.sections;
    for (let i = 0; i < s.length; i++) assert.equal(s[i].to, s[(i + 1) % s.length].from, `gap after ${s[i].type}`);
    for (let k = 0; k < 200; k++) {
      const u = k / 200;
      assert.ok(s.some((x) => inRange(u, x.from, x.to)), `u=${u} uncovered`);
    }
  });

  test(`${id}: bridge and factory stretches are nearly straight (central 80%)`, () => {
    for (const type of ['bridge', 'factory']) {
      const sec = data.sections.find((x) => x.type === type);
      if (!sec) continue;
      let maxK = 0;
      const span = wrap01(sec.to - sec.from);
      for (let k = 5; k <= 45; k++) maxK = Math.max(maxK, Math.abs(track.curvatureAt(sec.from + span * k / 50)));
      assert.ok(maxK < 1 / 200, `${type} max curvature ${maxK.toFixed(4)} (R=${(1 / maxK).toFixed(0)} m)`);
    }
  });

  test(`${id}: ramp approach, ramp and landing zone are nearly straight and clear of barrels`, () => {
    const r = data.ramps[0];
    for (let s = -8; s <= r.length + 25; s += 1) {
      const k = Math.abs(track.curvatureAt(r.u + s / track.length));
      assert.ok(k < 1 / 80, `R=${(1 / k).toFixed(0)} m at ${s} m from ramp`);
    }
    for (const b of data.barrels) {
      const ds = wrap01(b.u - r.u) * track.length;
      assert.ok(ds > r.length + 30, `barrel at ${ds.toFixed(0)} m after ramp`);
    }
  });

  test(`${id}: features inside the road and u in [0,1)`, () => {
    for (const b of data.barrels) { assert.ok(b.u >= 0 && b.u < 1); assert.ok(Math.abs(b.offset) <= track.halfWidth - 1.2, `barrel offset ${b.offset}`); }
    for (const p of data.pickups) { assert.ok(p.u >= 0 && p.u < 1); assert.ok(Math.abs(p.offset) <= track.halfWidth - 1.5); }
    for (const r of data.ramps) assert.ok(r.width <= track.width);
    assert.equal(data.checkpoints.length, 3);
  });

  test(`${id}: project() round-trips points with offsets`, () => {
    for (let k = 0; k < 50; k++) {
      const u = k / 50, off = ((k % 7) - 3) * 2;
      const p = track.pointAt(u, off);
      const pr = track.project(p.x, p.z);
      assert.ok(Math.abs(pr.offset - off) < 0.3, `offset ${pr.offset} vs ${off} at u=${u}`);
      assert.ok(Math.abs(((pr.u - u + 1.5) % 1) - 0.5) < 0.003, `u ${pr.u} vs ${u}`);
    }
  });

  test(`${id}: racing line stays within the road`, () => {
    for (let i = 0; i < track.N; i++) assert.ok(Math.abs(track.racingOffset[i]) <= 5.01);
  });
}
