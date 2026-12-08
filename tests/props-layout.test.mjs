// Placed props of editor-made tracks in the game: positions, colliders, bot obstacles. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Track } from '../src/track/Track.js';
import { newOvalModel, addProp } from '../src/editor/model.js';
import { compileModel } from '../src/editor/compile.js';
import { propPlacements, propColliders, propObstacles } from '../src/track/propsLayout.js';
import { PROP_BY_ID } from '../src/world/props/catalogData.js';
import { loadTracks } from './helpers/tracks.mjs';

function sample() {
  let m = newOvalModel('desert');
  m = addProp(m, 'container', 0.3, 2, 0.5); // on the road
  m = addProp(m, 'tree', 0.55, 30);         // 22 m beyond the edge
  m = addProp(m, 'bush', 0.7, -3);          // on the road, not solid
  return new Track(compileModel(m));
}

test('placements: world xz equals track.pointAt(u, offset) and rotY = heading + rot', () => {
  const t = sample();
  const pl = propPlacements(t, () => 1.5);
  assert.equal(pl.length, 3);
  t.data.props.forEach((p, i) => {
    const q = t.pointAt(p.u, p.offset);
    assert.equal(pl[i].type, p.type);
    assert.ok(Math.hypot(pl[i].x - q.x, pl[i].z - q.z) < 1e-6);
    assert.equal(pl[i].y, 1.5);
    assert.ok(Math.abs(pl[i].rotY - (t.headingAt(p.u) + p.rot)) < 1e-9);
  });
});

test('colliders: only solid props, half sizes from the catalog', () => {
  const t = sample();
  const cs = propColliders(t);
  assert.equal(cs.length, 2);
  const [hx, hy, hz] = PROP_BY_ID.container.box;
  assert.deepEqual([cs[0].hx, cs[0].hy, cs[0].hz], [hx, hy, hz]);
  assert.equal(cs[0].y, hy);
  assert.ok(Math.abs(cs[0].rotY - (t.headingAt(t.data.props[0].u) + 0.5)) < 1e-9);
});

test('obstacles: a solid prop on the road is included, one 22 m off the road is not', () => {
  const obs = propObstacles(sample());
  assert.equal(obs.length, 1);
  assert.equal(obs[0].r, PROP_BY_ID.container.r);
});

test('built-in data without props: all three return []', () => {
  for (const { data } of loadTracks()) {
    const t = new Track(data);
    assert.deepEqual(propPlacements(t), []);
    assert.deepEqual(propColliders(t), []);
    assert.deepEqual(propObstacles(t), []);
  }
});
