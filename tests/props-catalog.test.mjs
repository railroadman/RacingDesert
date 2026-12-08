// Prop catalog data (track editor palette + placed props in the game). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROPS, PROP_BY_ID, PROP_CATEGORIES } from '../src/world/props/catalogData.js';

const IDS = ['tires', 'block', 'boulder', 'container', 'crates', 'wreck', 'tree', 'palm', 'cactus', 'bush', 'rocks',
  'tank', 'sphere', 'tower', 'pumpjack', 'flare', 'chimney', 'pole', 'lamp', 'sign', 'chevron'];

test('catalog ids unique and match ^[a-z0-9-]+$', () => {
  const ids = PROPS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/);
  for (const id of ids) assert.equal(PROP_BY_ID[id].id, id);
});

test('every prop has a known category, r > 0, solid props have a box, non-solid have null', () => {
  const cats = PROP_CATEGORIES.map(([c]) => c);
  for (const p of PROPS) {
    assert.ok(cats.includes(p.cat), p.id);
    assert.ok(typeof p.name === 'string' && p.name.length > 0, p.id);
    assert.ok(p.r > 0, p.id);
    if (p.solid) {
      assert.equal(p.box.length, 3, p.id);
      for (const v of p.box) assert.ok(v > 0, p.id);
    } else assert.equal(p.box, null, p.id);
  }
});

test('catalog contains tree, palm and every planned id', () => {
  assert.deepEqual([...PROPS.map((p) => p.id)].sort(), [...IDS].sort());
  assert.equal(PROP_BY_ID.bush.solid, false);
  assert.equal(PROP_BY_ID.rocks.solid, false);
});
