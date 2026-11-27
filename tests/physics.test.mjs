// Vehicle physics targets (SPEC.md §8.2). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { initPhysics, Physics } from '../src/physics/Physics.js';
import { Car } from '../src/vehicles/Car.js';

await initPhysics();
const DT = 1 / 60;

function world() {
  const ph = new Physics();
  ph.addGround();
  return ph;
}
function step(ph, car, n = 1, each) {
  for (let i = 0; i < n; i++) {
    car.preStep(DT);
    ph.step();
    car.postStep(DT);
    each?.(i);
  }
}
const kmh = (car) => car.speed * 3.6;
const upY = (car) => car.basis().up.y;

test('settles at ride height and stays upright', () => {
  const ph = world();
  const car = new Car(ph, { position: { x: 0, y: 1.2, z: 0 } });
  step(ph, car, 90);
  const y = car.body.translation().y;
  assert.ok(Math.abs(y - 0.75) < 0.12, `ride height ${y.toFixed(3)}`);
  assert.ok(upY(car) > 0.99);
  assert.equal(car.groundedCount, 4);
});

test('0-100 km/h <= 4.5 s and top speed ~120 km/h', () => {
  const ph = world();
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 } });
  step(ph, car, 30);
  car.controls.throttle = 1;
  let t100 = null;
  step(ph, car, 60 * 20, (i) => { if (t100 === null && kmh(car) >= 100) t100 = (i + 1) * DT; });
  assert.ok(t100 !== null && t100 <= 4.5, `0-100 in ${t100}`);
  assert.ok(kmh(car) > 110 && kmh(car) < 130, `top ${kmh(car).toFixed(1)} km/h`);
});

test('nitro raises top speed', () => {
  const ph = world();
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 }, params: { nitroDrain: 0 } });
  step(ph, car, 30);
  car.controls.throttle = 1; car.controls.nitro = true;
  step(ph, car, 60 * 20);
  assert.ok(kmh(car) > 138, `nitro top ${kmh(car).toFixed(1)} km/h`);
});

test('brakes from 100 km/h to stop in < 4 s', () => {
  const ph = world();
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 } });
  step(ph, car, 30);
  car.controls.throttle = 1;
  for (let i = 0; i < 900 && kmh(car) < 100; i++) step(ph, car);
  car.controls.throttle = 0; car.controls.brake = 1;
  let t = 0;
  while (car.speed > 0.5 && t < 10) { step(ph, car); t += DT; }
  assert.ok(t < 4, `stop time ${t.toFixed(2)} s`);
});

test('handbrake turn at 70 km/h drifts (slip > 20 deg) without rolling over', () => {
  const ph = world();
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 } });
  step(ph, car, 30);
  car.controls.throttle = 1;
  for (let i = 0; i < 900 && kmh(car) < 70; i++) step(ph, car);
  car.controls.steer = 1; car.controls.handbrake = true; car.controls.throttle = 0.6;
  let maxSlip = 0, minUp = 1;
  step(ph, car, 50, () => { maxSlip = Math.max(maxSlip, car.slipAngle); minUp = Math.min(minUp, upY(car)); });
  car.controls.handbrake = false; car.controls.steer = -0.5;
  step(ph, car, 90, () => { minUp = Math.min(minUp, upY(car)); });
  assert.ok(maxSlip > 0.35, `max slip ${(maxSlip * 57.3).toFixed(1)} deg`);
  assert.ok(minUp > 0.6, `rolled: min up.y ${minUp.toFixed(2)}`);
});

test('full steer at high speed does not flip the car', () => {
  const ph = world();
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 } });
  step(ph, car, 30);
  car.controls.throttle = 1;
  for (let i = 0; i < 900 && kmh(car) < 110; i++) step(ph, car);
  car.controls.steer = 1;
  let minUp = 1;
  step(ph, car, 180, () => { minUp = Math.min(minUp, upY(car)); });
  assert.ok(minUp > 0.6, `min up.y ${minUp.toFixed(2)}`);
});

test('ramp jump at speed gives > 0.6 s airtime and lands upright', () => {
  const ph = world();
  // wedge: 9 m long, 1.1 m high, 14 m wide, starting at z = 200
  const L = 9, H = 1.1, W = 7, z0 = 150;
  ph.addStaticConvex(new Float32Array([
    -W, 0, z0, W, 0, z0, -W, 0, z0 + L, W, 0, z0 + L, -W, H, z0 + L, W, H, z0 + L,
  ]));
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 } });
  step(ph, car, 30);
  car.controls.throttle = 1;
  let maxAir = 0, minUp = 1, passed = false;
  for (let i = 0; i < 60 * 14; i++) {
    step(ph, car);
    maxAir = Math.max(maxAir, car.airTime);
    const z = car.body.translation().z;
    if (z > z0 + L) { passed = true; minUp = Math.min(minUp, upY(car)); }
    if (passed && z > z0 + 80) break;
  }
  assert.ok(passed, 'reached ramp');
  assert.ok(maxAir > 0.6, `airtime ${maxAir.toFixed(2)} s`);
  assert.ok(minUp > 0.6, `landing up.y ${minUp.toFixed(2)}`);
  assert.ok(upY(car) > 0.95, 'upright after landing');
});

test('wall is not tunnelled at 150 km/h', () => {
  const ph = world();
  ph.addStaticBox(0, 0.8, 30, 10, 0.8, 0.6);
  const car = new Car(ph, { position: { x: 0, y: 0.8, z: 0 } });
  step(ph, car, 20);
  car.body.setLinvel({ x: 0, y: 0, z: 42 }, true);
  let maxDV = 0;
  step(ph, car, 90, () => { maxDV = Math.max(maxDV, car.impactDV); });
  assert.ok(car.body.translation().z < 30, `z ${car.body.translation().z.toFixed(2)}`);
  assert.ok(maxDV > 20, `impact dv ${maxDV.toFixed(1)}`);
});
