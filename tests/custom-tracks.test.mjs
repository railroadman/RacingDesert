// Custom (editor-made) tracks: game-side tolerance. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Track } from '../src/track/Track.js';
import { riverbedPath } from '../src/world/Terrain.js';
import { loadTracks } from './helpers/tracks.mjs';
import { resolveTrackId } from '../src/tracks/ids.js';
import { customTracks, isValidCustomId } from '../src/tracks/custom.js';

const desert = loadTracks().find((t) => t.id === 'desert').data;

test('desert without a bridge section: no riverbed, no crash', () => {
  const data = { ...desert, sections: desert.sections.filter((s) => s.type !== 'bridge') };
  assert.deepEqual(riverbedPath(new Track(data)), []);
});

test('desert with a bridge keeps its riverbed', () => {
  assert.ok(riverbedPath(new Track(desert)).length > 2);
});

test('resolveTrackId: accepts the registry id list', () => {
  const ids = ['desert', 'neon', 'dunes2'];
  assert.equal(resolveTrackId('dunes2', null, ids), 'dunes2');
  assert.equal(resolveTrackId('nope', 'dunes2', ids), 'dunes2');
  assert.equal(resolveTrackId('dunes2', null), 'desert'); // default list has only built-in tracks
});

const meta = (id, env = 'desert', extra = {}) => ({ default: { ...desert, meta: { id, name: `N ${id}`, subtitle: ['a'], env, editor: 1, ...extra } } });

test('customTracks: valid files become entries sorted by id', () => {
  const list = customTracks({ './custom/zz.json': meta('zz', 'neon'), './custom/ab.json': meta('ab') });
  assert.deepEqual(list.map((t) => [t.id, t.env, t.name]), [['ab', 'desert', 'N ab'], ['zz', 'neon', 'N zz']]);
  assert.deepEqual(list[0].subtitle, ['a']);
  assert.equal(list[0].data.points.length, desert.points.length);
});

test('customTracks: skips bad id, file/id mismatch, reserved id, unknown env, missing meta', () => {
  const list = customTracks({
    './custom/Bad_Id.json': meta('Bad_Id'),
    './custom/x1.json': meta('other'),
    './custom/neon.json': meta('neon'),
    './custom/moon.json': meta('moon', 'moon'),
    './custom/plain.json': { default: { ...desert } },
    './custom/ok-1.json': meta('ok-1'),
  });
  assert.deepEqual(list.map((t) => t.id), ['ok-1']);
});

test('customTracks: missing name falls back to the id', () => {
  const m = meta('nn'); delete m.default.meta.name; delete m.default.meta.subtitle;
  const [t] = customTracks({ './custom/nn.json': m });
  assert.equal(t.name, 'nn');
  assert.deepEqual(t.subtitle, []);
});

test('isValidCustomId: pattern and reserved ids', () => {
  for (const ok of ['ab', 'dunes-2', 'a'.repeat(24)]) assert.ok(isValidCustomId(ok), ok);
  for (const bad of ['a', 'A1', 'a_b', 'a'.repeat(25), 'desert', 'neon', '', null, '../x']) assert.ok(!isValidCustomId(bad), String(bad));
});
