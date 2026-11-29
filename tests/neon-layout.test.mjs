// Neon city placement: skyscrapers and street lamps never on or too close to the road. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Track } from '../src/track/Track.js';
import { BARRIER_OFFSET } from '../src/track/colliders.js';
import { placeBuildings, poleSpots } from '../src/tracks/neon/layout.js';
import { loadTracks } from './helpers/tracks.mjs';

const data = loadTracks().find((t) => t.id === 'neon')?.data;
const track = new Track(data);
const halfDiag = (b) => Math.hypot(b.w, b.d) / 2;

test('buildings keep 25 m from the road, including where the loop folds back', () => {
  const list = placeBuildings(track, { seed: 7 });
  assert.ok(list.length > 100, `only ${list.length} buildings`);
  for (const b of list) {
    const gap = track.distance(b.x, b.z) - halfDiag(b);
    assert.ok(gap >= 25 - 0.01, `building at ${b.x.toFixed(0)},${b.z.toFixed(0)} gap ${gap.toFixed(1)}`);
  }
});

test('building heights are 40..180 m', () => {
  for (const b of placeBuildings(track, { seed: 7 })) assert.ok(b.h >= 40 && b.h <= 180, `h ${b.h}`);
});

test('buildings do not overlap each other', () => {
  const list = placeBuildings(track, { seed: 7 });
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(d >= 0.7 * (halfDiag(a) + halfDiag(b)), `buildings ${i} and ${j} overlap (d ${d.toFixed(1)})`);
    }
  }
});

test('same seed gives the same city', () => {
  assert.deepEqual(placeBuildings(track, { seed: 7 }), placeBuildings(track, { seed: 7 }));
  assert.notDeepEqual(placeBuildings(track, { seed: 7 }), placeBuildings(track, { seed: 8 }));
});

test('street lamps: both sides every ~25 m, outside the barriers', () => {
  const spots = poleSpots(track);
  const expected = 2 * track.length / 25;
  assert.ok(Math.abs(spots.length - expected) <= expected * 0.1, `${spots.length} lamps, expected ~${expected.toFixed(0)}`);
  for (const p of spots) {
    assert.ok(track.distance(p.x, p.z) > BARRIER_OFFSET + 1.2, `lamp inside barrier at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
    assert.ok(p.side === -1 || p.side === 1);
  }
});
