// Race logic + headless AI race (SPEC.md §9, §15, §17). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Track } from '../src/track/Track.js';
import { RaceManager } from '../src/race/RaceManager.js';
import { initPhysics, Physics } from '../src/physics/Physics.js';
import { addTrackColliders } from '../src/track/colliders.js';
import { Car } from '../src/vehicles/Car.js';
import { AIDriver, PERSONA_CAR_PARAMS } from '../src/ai/AIDriver.js';
import { loadTracks } from './helpers/tracks.mjs';

await initPhysics();
const DT = 1 / 60;

function fakeCar(id) {
  const pos = { x: 0, y: 0.75, z: 0 }, vel = { x: 0, y: 0, z: 0 };
  return { id, name: id, alive: true, pos, vel, body: { translation: () => pos, linvel: () => vel } };
}
for (const { id, data } of loadTracks()) {
  const track = new Track(data);

  function moveTo(car, u, offset = 0) {
    const p = track.pointAt(u, offset), f = track.frame(u);
    car.vel.x = (p.x - car.pos.x) / DT; car.vel.z = (p.z - car.pos.z) / DT;
    if (Math.hypot(car.vel.x, car.vel.z) > 100) { car.vel.x = f.tx * 20; car.vel.z = f.tz * 20; }
    car.pos.x = p.x; car.pos.z = p.z;
  }

  test(`${id}: laps: grid start does not count, a full lap counts once, reversing does not double count`, () => {
    const car = fakeCar('a');
    const game = { track, cars: [car] };
    const rm = new RaceManager(game);
    const grid = rm.gridPose(0);
    moveTo(car, grid.u, data.grid[0].offset);
    rm.reset();
    assert.ok(car.raceDist < 0, 'grid behind the line');
    const stepM = 2 / track.length;
    let u = grid.u;
    // drive forward across the start line: still lap 0 completed
    for (let i = 0; i < 20; i++) { u += stepM; moveTo(car, u); rm.step(DT); }
    assert.equal(car.lapsDone, 0);
    // drive almost a full lap
    while (car.raceDist < track.length - 10) { u += stepM; moveTo(car, u); rm.step(DT); }
    assert.equal(car.lapsDone, 0);
    // cross the line -> lap 1 done
    for (let i = 0; i < 10; i++) { u += stepM; moveTo(car, u); rm.step(DT); }
    assert.equal(car.lapsDone, 1);
    // reverse back over the line and forward again: still 1
    for (let i = 0; i < 15; i++) { u -= stepM; moveTo(car, u); rm.step(DT); }
    for (let i = 0; i < 15; i++) { u += stepM; moveTo(car, u); rm.step(DT); }
    assert.equal(car.lapsDone, 1);
    // remaining laps -> finished
    while (!car.finished) { u += stepM; moveTo(car, u); rm.step(DT); }
    assert.equal(car.lapsDone, data.laps);
    assert.equal(car.place, 1);
  });

  test(`${id}: finished car distance freezes (gaps do not grow after the finish)`, () => {
    const car = fakeCar('a');
    const rm = new RaceManager({ track, cars: [car] });
    let u = track.startU + 0.01;
    moveTo(car, u);
    rm.reset();
    const stepM = 2 / track.length;
    while (!car.finished) { u += stepM; moveTo(car, u); rm.step(DT); }
    const d = car.raceDist;
    for (let i = 0; i < 100; i++) { u += stepM; moveTo(car, u); rm.step(DT); }
    assert.equal(car.raceDist, d);
  });

  test(`${id}: standings sort by distance, gaps in metres`, () => {
    const a = fakeCar('a'), b = fakeCar('b');
    const game = { track, cars: [a, b] };
    const rm = new RaceManager(game);
    moveTo(a, track.startU + 0.1); moveTo(b, track.startU + 0.05);
    rm.reset();
    rm.step(DT);
    assert.deepEqual(rm.order.map((c) => c.id), ['a', 'b']);
    const ah = rm.ahead(b);
    assert.equal(ah.name, 'a');
    assert.ok(Math.abs(ah.dist - 0.05 * track.length) < 2, `gap ${ah.dist}`);
  });

  test(`${id}: headless AI race: 4 AI cars finish ${data.laps} laps without getting stuck`, {
    timeout: 600000,
    skip: id === 'desert' && 'disabled on user request: desert run has 1 stuck respawn (known AI issue)',
  }, () => {
    const ph = new Physics();
    ph.addGround();
    addTrackColliders(track, ph);
    const personas = ['autopilot', 'aggressive', 'cautious', 'fast'];
    const game = { track, physics: ph, cars: [], state: 'racing' };
    const rm = new RaceManager(game);
    personas.forEach((p, i) => {
      const g = rm.gridPose(i);
      const car = new Car(ph, { id: p, params: PERSONA_CAR_PARAMS[p], position: { x: g.x, y: 0.8, z: g.z }, heading: g.heading });
      car.isCar = true;
      game.cars.push(car);
    });
    const drivers = game.cars.map((c, i) => new AIDriver(game, c, personas[i]));
    let respawns = 0;
    game.requestRespawn = (car) => {
      respawns++;
      const u = car.u - 10 / track.length, p = track.pointAt(u, 0);
      car.respawn(p.x, p.z, track.headingAt(u));
      rm.teleported(car);
    };
    rm.reset();
    const maxOff = Object.fromEntries(personas.map((p) => [p, 0]));
    const contacts = Object.fromEntries(personas.map((p) => [p, 0]));
    let steps = 0;
    const limit = 300 / DT;
    while (steps < limit && !game.cars.every((c) => c.finished)) {
      for (const d of drivers) d.update(DT);
      for (const c of game.cars) c.preStep(DT);
      ph.step();
      for (const c of game.cars) c.postStep(DT);
      ph.drainCollisions((a, b, started) => { if (started && a?.isCar && b?.isCar) { contacts[a.id]++; contacts[b.id]++; } });
      rm.step(DT);
      for (const c of game.cars) maxOff[c.id] = Math.max(maxOff[c.id], Math.abs(c.offset));
      steps++;
    }
    const report = game.cars.map((c, i) => ({
      id: c.id, finished: c.finished, time: c.finishTime?.toFixed(1), best: c.bestLap?.toFixed(1),
      laps: c.lapsDone, maxOff: maxOff[c.id].toFixed(1), lineErr: drivers[i].lineError.toFixed(2),
      stuck: drivers[i].stuckRespawns, contacts: contacts[c.id],
    }));
    console.table(report);
    for (const r of report) {
      assert.ok(r.finished, `${r.id} did not finish (laps ${r.laps})`);
      assert.equal(r.stuck, 0, `${r.id} needed stuck respawns`);
      assert.ok(+r.maxOff < 9, `${r.id} left the track (max offset ${r.maxOff})`);
    }
    assert.equal(respawns, 0);
    // personality: the fast driver has the best lap of the field (SPEC §9 "уходит в отрыв")
    const fastest = report.reduce((m, r) => (+r.best < +m.best ? r : m));
    assert.equal(fastest.id, 'fast', `fastest lap by ${fastest.id}`);
  });
}
