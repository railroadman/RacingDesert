// Track registry: id resolution and per-track data checks. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTrackId, withTrackParam } from '../src/tracks/ids.js';
import { Track } from '../src/track/Track.js';
import { loadTracks } from './helpers/tracks.mjs';

test('resolveTrackId: requested wins, then stored, then desert', () => {
  assert.equal(resolveTrackId('neon', null), 'neon');
  assert.equal(resolveTrackId('garbage', 'neon'), 'neon');
  assert.equal(resolveTrackId('garbage', 'also-bad'), 'desert');
  assert.equal(resolveTrackId(undefined, undefined), 'desert');
  assert.equal(resolveTrackId(null, 'desert'), 'desert');
});

test('withTrackParam: sets or replaces ?track and keeps other flags', () => {
  assert.equal(withTrackParam('', 'neon'), '?track=neon');
  assert.equal(withTrackParam('?autostart', 'neon'), '?autostart&track=neon');
  assert.equal(withTrackParam('?track=desert&q=low', 'neon'), '?track=neon&q=low');
});

const neon = loadTracks().find((t) => t.id === 'neon');

test('neon: track data exists', () => assert.ok(neon, 'src/tracks/neon/track.json missing'));

if (neon) {
  const data = neon.data;
  const track = new Track(data);

  test('neon: size, laps, ramp and named sections', () => {
    assert.ok(track.length >= 1000 && track.length <= 1400, `length ${track.length}`);
    assert.equal(data.width, 16);
    assert.equal(data.laps, 5);
    assert.equal(data.ramps.length, 1);
    const types = new Set(data.sections.map((s) => s.type));
    for (const t of ['start', 'overpass', 'hairpin', 'jump']) assert.ok(types.has(t), `section ${t} missing`);
  });

  test('neon: never within 20 m of a part of itself more than 40 m away along the arc', () => {
    let minD = Infinity;
    for (let i = 0; i < track.N; i++) {
      for (let j = i + 1; j < track.N; j++) {
        if (Math.min(j - i, track.N - (j - i)) * track.ds <= 40) continue;
        minD = Math.min(minD, Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]));
      }
    }
    assert.ok(minD >= 20, `min self distance ${minD.toFixed(1)} m`);
  });

  test('neon: pickups and barrels lie on the road', () => {
    for (const p of [...data.pickups, ...data.barrels]) {
      assert.ok(p.u >= 0 && p.u < 1, `u ${p.u}`);
      assert.ok(Math.abs(p.offset) <= track.halfWidth - 1.2, `offset ${p.offset}`);
    }
  });
}
