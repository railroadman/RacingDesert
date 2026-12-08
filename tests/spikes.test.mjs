// Spikes weapon: synthesized tire-pop sound, ammo limits, pickups. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tirePopSamples } from '../src/audio/synth.js';
import { AMMO_START, AMMO_MAX } from '../src/weapons/Weapons.js';
import { Pickups } from '../src/world/Pickups.js';

test('tire pop samples: 0.4-0.6 s long, audible, peak <= 1', () => {
  const sr = 44100, s = tirePopSamples(sr);
  assert.ok(s.length >= 0.4 * sr && s.length <= 0.6 * sr, `length ${s.length}`);
  let peak = 0;
  for (const v of s) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
  assert.ok(peak > 0.3 && peak <= 1, `peak ${peak}`);
});

test('every car starts with one spikes unit, max 4', () => {
  assert.equal(AMMO_START.spikes, 1);
  assert.equal(AMMO_MAX.spikes, 4);
});

test('spikes pickup adds one unit up to the max', () => {
  const car = { ammo: { ...AMMO_START } };
  const apply = Pickups.prototype.apply;
  apply.call(null, car, 'spikes');
  assert.equal(car.ammo.spikes, 2);
  for (let i = 0; i < 5; i++) apply.call(null, car, 'spikes');
  assert.equal(car.ammo.spikes, AMMO_MAX.spikes);
});
