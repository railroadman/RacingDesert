// Game: owns every system, the state machine (menu → countdown → racing → finished, paused on top)
// and the fixed-step loop (SPEC.md §15). Step order: input/AI → car.preStep → weapons → world.step →
// collisions/damage → barrels/pickups/wrecks → race manager → track memory.
import * as THREE from 'three';
import { Renderer } from '../render/Renderer.js';
import { CameraRig } from '../render/CameraRig.js';
import { Physics } from '../physics/Physics.js';
import { Track } from '../track/Track.js';
import { getTrack, listTracks, TRACK_LIST_IDS } from '../tracks/index.js';
import { resolveTrackId, withTrackParam } from '../tracks/ids.js';
import { TrackMemory } from '../world/TrackMemory.js';
import { Barrels } from '../world/Barrels.js';
import { Pickups } from '../world/Pickups.js';
import { Wrecks } from '../world/Wrecks.js';
import { createCraterRim } from '../world/props/trackside.js';
import { Car } from '../vehicles/Car.js';
import { createCarModel } from '../vehicles/CarModel.js';
import { AIDriver, PERSONA_CAR_PARAMS } from '../ai/AIDriver.js';
import { Weapons } from '../weapons/Weapons.js';
import { RaceManager, KILL_REWARD } from '../race/RaceManager.js';
import { Effects } from '../fx/Effects.js';
import { GameAudio } from '../audio/Audio.js';
import { HUD } from '../ui/HUD.js';
import { Input } from './Input.js';
import { RACERS } from '../gfx/palette.js';
import { exposeGame } from './debug.js';
import { BARRIER_OFFSET } from '../track/colliders.js';
import { makeCanvasTexture } from '../gfx/canvasTex.js';

const DT = 1 / 60, MAX_STEPS = 5;
const RESPAWN_DELAY = 3.0, GHOST_TIME = 2, RESET_COOLDOWN = 3;
const MARKER_TIME = 15; // s after the start the player arrow stays visible
const OFFTRACK_OFFSET = BARRIER_OFFSET + 1.7, OFFTRACK_TIME = 0.6; // car centre fully past the barrier's outer face
const _v = new THREE.Vector3();
const TRACK_STORAGE_KEY = 'racingdesert.track';

/** localStorage read that never throws (storage disabled, quota, privacy mode). */
function safeStorageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** "This is you" arrow: flat ▼ with a dark rim, tilted to face the fixed top-down camera, drawn over everything. */
function createPlayerMarker(pitch) {
  const tri = (w, h) => new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-w / 2, h / 2), new THREE.Vector2(0, -h / 2), new THREE.Vector2(w / 2, h / 2)]));
  const mat = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, fog: false, transparent: true });
  const g = new THREE.Group();
  const rim = new THREE.Mesh(tri(1.9, 1.6), mat('#1a130e'));
  const fill = new THREE.Mesh(tri(1.4, 1.15), mat('#4fe3d0'));
  fill.position.y = 0.05;
  rim.renderOrder = 998; fill.renderOrder = 999;
  g.add(rim, fill);
  g.rotation.order = 'YXZ';
  g.rotation.x = -pitch; // plane normal points at the camera (behind the car, pitched down); yaw set per frame
  g.name = 'player-marker';
  return g;
}

export class Game {
  /**
   * @param {{ audio?: GameAudio, onSwitchTrack?: (id: string) => void, preload?: boolean }} [opts] audio: loaded
   *   engine to reuse (track switch); onSwitchTrack: switch to another track in this page instead of reloading it;
   *   preload: build and warm up only (no input, menu or sound) until activate() takes the game live
   */
  constructor(canvas, hudRoot, flags, opts = {}) {
    this.canvas = canvas;
    this.hudRoot = hudRoot;
    this.flags = flags;
    this.opts = opts;
    this.state = 'loading';
    this.time = 0;
    this.timescale = flags.timescale || 1;
    this.silent = false;
    this.frames = 0;
    this.fps = 60;
    this.acc = 0;
  }

  async init(onProgress) {
    const f = this.flags;
    const step = async (p) => { onProgress?.(p); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); }; // yield so the loader repaints
    await step(0.05);
    this.trackDef = getTrack(resolveTrackId(f.track, safeStorageGet(TRACK_STORAGE_KEY), TRACK_LIST_IDS));
    this.view = new Renderer(this.canvas, { quality: f.q, theme: this.trackDef.theme });
    this.scene = this.view.scene;
    this.camera = this.view.camera;
    await step(0.15);
    this.track = new Track(this.trackDef.data);
    this.physics = new Physics();
    this.physics.addGround();
    this.memory = new TrackMemory(this.view.renderer, this.track.bounds);
    this.terrain = this.trackDef.createGround(this.track);
    this.memory.patch(this.terrain.material);
    this.scene.add(this.terrain.mesh);
    await step(0.4);
    this.builder = this.trackDef.createBuilder(this.track, this.physics, this.memory);
    this.builder.heightAt = this.terrain.heightAt;
    this.scene.add(this.builder.build());

    await step(0.6);
    this.fx = new Effects(this.scene);
    for (const p of this.builder.flareAnchors) this.fx.flare(p);
    for (const p of this.builder.smokeAnchors) this.fx.smoke(p, { scale: 1.6, dark: false });

    this.weapons = new Weapons(this);
    this.wrecks = new Wrecks(this);
    this.barrels = new Barrels(this);
    this.pickups = new Pickups(this);

    await step(0.75);
    this.cars = [];
    this.drivers = new Map();
    RACERS.forEach((r, i) => {
      const model = createCarModel(r.kind, { color: r.color, accent: r.accent });
      this.scene.add(model.root);
      const car = new Car(this.physics, { id: r.id, name: r.name, model, params: PERSONA_CAR_PARAMS[r.personality ?? 'player'] });
      Object.assign(car, { isCar: true, racer: r, kind: r.kind, isPlayer: r.id === 'player', slot: i, kills: 0, money: 0, offT: 0 });
      this.weapons.initCar(car);
      car.nitroFx = model.exhausts.map((e) => { const o = new THREE.Object3D(); o.rotation.y = Math.PI; e.add(o); return this.fx.nitro(o); });
      car.dust = this.fx.wheelDust();
      car.skidPrev = [null, null, null, null];
      this.cars.push(car);
      if (!car.isPlayer) this.drivers.set(car, new AIDriver(this, car, r.personality));
    });
    this.player = this.cars.find((c) => c.isPlayer);
    if (this.trackDef.theme.headlights) this._addHeadlights(this.player.model.root);
    this.autopilot = new AIDriver(this, this.player, 'autopilot');
    this.race = new RaceManager(this);
    this.rig = new CameraRig(this.camera);
    this.marker = createPlayerMarker(this.rig.pitch);
    this.scene.add(this.marker);

    await step(0.9);
    this.audio = this.opts.audio || new GameAudio();
    if (!this.opts.audio) await this.audio.load();
    const poly = [];
    for (let i = 0; i < 400; i++) { const p = this.track.pointAt(i / 400); poly.push([p.x, p.z]); }
    const sp = this.track.frame(this.track.startU);
    this.hud = new HUD(this.hudRoot, {
      trackPolyline: poly, startPoint: [sp.x, sp.z], startDir: [sp.tx, sp.tz],
      racers: RACERS.map(({ id, name, color }) => ({ id, name, color })),
    });
    this.craters = [];
    this.timed = [];
    this.craterSeed = 1;
    this.flagsUI = { rocket: false, wrong: false };
    this._obs = [];
    await step(1);
    if (this.opts.preload) await this._warmUp();
    else this.activate();
  }

  /** Preloaded game: compile every shader and draw one frame now, so taking it live later is instant. */
  async _warmUp() {
    const r = this.view.renderer;
    await r.compileAsync(this.scene, this.camera);
    this.scene.traverse((o) => { // upload every texture now (compile does not)
      for (const m of [].concat(o.material || [])) for (const k in m) if (m[k]?.isTexture) r.initTexture(m[k]);
    });
    this.state = 'menu'; // draw the menu view itself: uploads the remaining geometry / render targets
    this.render(0);
    this.state = 'loading';
  }

  /** Take this game live: input, debug handle, race reset, then the menu (or autostart / battle).
   *  instant: the menu appears without its intro animation (track switch). */
  activate(instant = false) {
    this.active = true;
    this.input = new Input();
    this.resetRace();
    exposeGame(this);
    if (this.flags.tune) import('../dev/Tuning.js').then((m) => m.attachTuning(this)); // dev: live tuning panel (?tune)
    this.hud.screens.instant = instant;
    if (this.flags.battle) this._battle();
    else if (this.flags.autostart) this.startRace();
    else this.showMenu();
  }

  start() {
    this.last = performance.now();
    this._frame = (now) => this.frame(now);
    requestAnimationFrame(this._frame);
  }

  /** Night tracks: two forward spot lights on the player car (the only real lights besides hemi + moon) and a faint
   *  additive cyan under-glow so the car reads on dark asphalt. */
  _addHeadlights(root) {
    for (const sx of [-0.7, 0.7]) {
      const l = new THREE.SpotLight('#fff4e0', 500, 35, 0.5, 0.55, 1.4);
      l.position.set(sx, 1.0, 1.6);
      l.target.position.set(sx * 1.6, 0, 16);
      root.add(l, l.target);
    }
    const tex = makeCanvasTexture(64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
      map: tex, color: new THREE.Color('#22e6ff').multiplyScalar(0.7), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    glow.position.y = 0.08;
    glow.name = 'underglow';
    root.add(glow);
  }

  get leader() { return this.race.leader; }
  obstacles() { return this._obs; }
  requestRespawn(car) { this.resetCar(car); }

  // ------------------------------------------------------------------ states

  showMenu() {
    this.state = 'menu';
    this.hud.setVisible(false);
    this.hud.showMenu(RACERS, () => this.startRace(), listTracks(), this.trackDef.id, (id) => this.onPickTrack(id));
  }

  /** Menu track card: remember the choice and rebuild the game on that track (page reload only without a host). */
  onPickTrack(id) {
    try { localStorage.setItem(TRACK_STORAGE_KEY, id); } catch { /* storage unavailable: the URL still carries the choice */ }
    if (!this.opts.onSwitchTrack) { location.search = withTrackParam(location.search, id); return; }
    history.replaceState(null, '', withTrackParam(location.search, id));
    this.opts.onSwitchTrack(id);
  }

  /** Tear down everything this game owns except the audio engine (kept for the next game). The canvas's WebGL
   *  context is released, so the next game needs a fresh canvas. */
  dispose() {
    this.disposed = true;
    if (this.active) { // a never-activated preload must not touch the live game's sound or ready flag
      window.__ready = false;
      this.audio.stopMusic();
      this.audio.stopLoops();
      this.input.dispose();
    }
    this.hud.dispose();
    this.view.dispose();
    this.view.renderer.forceContextLoss();
    this.physics.events.free();
    this.physics.world.free();
  }

  startRace() {
    this.resultsShown = false;
    this.hud.hideMenu();
    this.hud.hideResults();
    this.hud.hidePause();
    this.resetRace();
    this.state = 'countdown';
    this.hud.setVisible(true);
    this.audio.resume();
    this.audio.startMusic();
    this.hud.countdown(() => { if (this.state === 'countdown') this.state = 'racing'; });
  }

  pause() {
    if (this.state !== 'racing') return;
    this.state = 'paused';
    this.audio.pause();
    this.hud.showPause(() => { this.state = 'racing'; this.audio.resume(); }, () => this.startRace());
  }

  resume() {
    if (this.state !== 'paused') return;
    this.hud.hidePause();
    this.audio.resume();
    this.state = 'racing';
  }

  resetRace() {
    this.weapons.reset();
    this.audio.stopLoops();
    this.wrecks.reset();
    this.barrels.reset();
    this.pickups.reset();
    this.memory.reset();
    for (const c of this.craters) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.smoke?.stop(); }
    this.craters.length = 0;
    this.timed.length = 0;
    this.cars.forEach((car, i) => {
      const g = this.race.gridPose(i);
      car.body.setEnabled(true);
      car.respawn(g.x, g.z, g.heading);
      Object.assign(car, { alive: true, health: 100, nitroAmount: 1, respawnT: 0, ghostT: 0, resetCd: 0, lastContact: null, lastAttacker: null, oilT: 0, slowT: 0 });
      car.setGhost(false);
      car.model.root.visible = true;
      car.model.setDamage(0);
      car.model.setGhost(1);
      car.damageSmoke?.stop();
      car.damageSmoke = null;
      car.skidPrev.fill(null);
      this.weapons.initCar(car);
      car.syncVisual(0);
    });
    for (const d of this.drivers.values()) d.reset();
    this.autopilot.reset();
    this.race.reset();
    this.time = 0;
    this.hud.showWrecked(false);
    this.hud.setWrongWay(false);
    this.hud.setRocketWarning(false);
    this.flagsUI.rocket = this.flagsUI.wrong = false;
    const p = this.player.body.translation();
    this.rig.snap(p.x, p.z);
  }

  /** ?battle: fast-forward ~2 laps of AI racing so the battlefield look can be inspected. */
  _battle() {
    this.silent = true;
    this.audio.muted = true;
    this.state = 'racing';
    this.hud.setVisible(true);
    const hadAutopilot = this.flags.autopilot;
    this.flags.autopilot = true;
    const maxSteps = 160 / DT;
    for (let i = 0; i < maxSteps; i++) {
      this.step(DT);
      if (i % 6 === 5) this.fx.update(DT * 6);
      if (i % 30 === 29) this.memory.flush();
      if (this.race.leader.lapsDone >= 2) break;
    }
    this.memory.flush();
    this.flags.autopilot = hadAutopilot;
    this.silent = false;
    this.audio.muted = false;
    const p = this.player.body.translation();
    this.rig.snap(p.x, p.z);
  }

  notify(html, kind) { if (!this.silent) this.hud.notify(html, kind); }

  // ------------------------------------------------------------------ loop

  frame(now) {
    if (this.disposed) return;
    requestAnimationFrame(this._frame);
    const raw = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (raw > 0) this.fps += (1 / raw - this.fps) * 0.05;
    this._handleKeys();
    const running = this.state !== 'paused';
    if (running) {
      this.acc += raw * this.timescale;
      const cap = MAX_STEPS * Math.max(1, Math.ceil(this.timescale));
      let n = 0;
      while (this.acc >= DT && n < cap) { this.step(DT); this.acc -= DT; n++; }
      if (n === cap) this.acc = 0;
    }
    this.render(running ? raw * this.timescale : 0);
    this.input.endFrame();
    if (++this.frames === 30) window.__ready = true;
  }

  _handleKeys() {
    const inp = this.input;
    if (inp.hit('Escape')) { if (this.state === 'racing') this.pause(); else if (this.state === 'paused') this.resume(); }
    if (inp.hit('KeyR') && this.state === 'racing' && this.player.alive && this.player.resetCd <= 0) this.resetCar(this.player);
  }

  step(dt) {
    const live = this.state === 'racing' || this.state === 'finished';
    for (const car of this.cars) {
      const c = car.controls;
      if (!live) { c.throttle = 0; c.brake = 0; c.steer = 0; c.handbrake = true; c.nitro = c.fireMG = c.fireRocket = c.dropMine = c.dropSpikes = false; continue; }
      if (car.isPlayer) {
        if (this.flags.autopilot || car.finished) this.autopilot.update(dt);
        else this.input.apply(c);
      } else this.drivers.get(car).update(dt);
    }
    this._obs = this._collectObstacles();
    for (const car of this.cars) if (car.alive) car.preStep(dt);
    this.weapons.step(dt);
    this.physics.step();
    for (const car of this.cars) if (car.alive) car.postStep(dt);
    this.physics.drainCollisions((a, b, started) => { if (started) this._contact(a, b); });
    this._impacts();
    this.barrels.step(dt);
    if (live) this.pickups.step(dt);
    this.wrecks.step(dt);
    this._carStates(dt);
    if (live) {
      this.race.step(dt);
      this.time = this.race.time;
    }
    for (let i = this.timed.length - 1; i >= 0; i--) {
      const t = this.timed[i];
      if ((t.t -= dt) <= 0) { this.timed.splice(i, 1); t.fn(); }
    }
    this._marks();
  }

  _collectObstacles() {
    const out = [];
    for (const h of this.wrecks.hulks) { const t = h.body.translation(); out.push({ x: t.x, z: t.z, r: 2.2 }); }
    for (const b of this.barrels.list) if (!b.exploded) { const t = b.body.translation(); out.push({ x: t.x, z: t.z, r: 0.7 }); }
    for (const o of this.builder.propObstacles || []) out.push(o);
    return out;
  }

  // ------------------------------------------------------------------ collisions & damage

  _contact(a, b) {
    if (!a || !b) return;
    if (!a.isCar && b.isCar) [a, b] = [b, a];
    if (!a.isCar) return;
    const now = this.time;
    if (b.isCar) {
      a.lastContact = { other: b, t: now };
      b.lastContact = { other: a, t: now };
    } else if (b.type === 'barrel') {
      const v = a._vBefore, w = b.barrel.vPrev || { x: 0, z: 0 }; // both pre-step: post-step is already resolved
      this.barrels.onCarHit(b.barrel, a, Math.hypot(v.x - w.x, v.z - w.z));
    } else if (b.type === 'barrier' || b.type === 'wall' || b.type === 'wreck' || b.type === 'debris') {
      a.lastContact = { other: 'wall', t: now };
    }
  }

  _impacts() {
    for (const car of this.cars) {
      const ct = car.lastContact;
      if (!car.alive || !ct) continue;
      car.lastContact = null;
      const dv = car.impactDV;
      if (dv < 3) continue;
      if (ct.other === 'wall') {
        const dmg = Math.max(0, dv / 1.2 - 9) * 1.2;
        if (dmg > 0.5) this.damage(car, dmg, null, 'wall');
      } else if (ct.other.isCar) {
        const o = ct.other, t = car.body.translation(), ot = o.body.translation();
        const { fwd } = car.basis();
        const dx = ot.x - t.x, dz = ot.z - t.z, d = Math.hypot(dx, dz) || 1;
        const front = (dx * fwd.x + dz * fwd.z) / d;
        let dmg = Math.max(0, dv / 0.6 - 6) * 1.6;
        if (front < 0.5) dmg *= 1.4;
        else if (car.racer.personality === 'aggressive') dmg *= 0.5;
        if (dmg > 0.5) this.damage(car, dmg, o, 'ram');
      }
    }
  }

  /** Apply damage (SPEC §8.3). Kills are credited to the last attacker within 3 s. */
  damage(car, amount, attacker, cause) {
    if (!car.alive || car.ghost || car.finished || this.state !== 'racing') return;
    if (attacker && attacker !== car && attacker.isCar) { car.lastAttacker = attacker; car.lastAttackT = this.time; }
    else if (car.lastAttacker && this.time - car.lastAttackT < 3) attacker = car.lastAttacker;
    else attacker = null;
    car.health -= amount;
    if (car.health <= 0) this.destroyCar(car, attacker, cause);
  }

  destroyCar(car, attacker, cause) {
    car.health = 0;
    car.alive = false;
    const t = car.body.translation();
    const pos = new THREE.Vector3(t.x, t.y, t.z);
    this.fx.explosion(pos, 1.3);
    this.audio.play('carExplosion', pos);
    this.memory.scorch(t.x, t.z, 3.6, 0.9);
    this.shake(pos, 1.6);
    this.wrecks.spawn(car);
    car.model.root.visible = false;
    for (const h of car.nitroFx) h.setActive(false);
    car.damageSmoke?.stop();
    car.damageSmoke = null;
    car.deathU = car.u;
    car.body.setEnabled(false);
    car.respawnT = RESPAWN_DELAY;
    const killer = attacker && attacker !== car && attacker.isCar ? attacker : null;
    if (killer) {
      killer.kills++;
      if (killer.isPlayer) this.notify(`<b>${car.name}</b> уничтожен! +${KILL_REWARD} $`, 'reward');
      else this.notify(`<b>${killer.name}</b> уничтожил <b>${car.name}</b>`, 'kill');
    } else this.notify(`<b>${car.name}</b> разбит`, 'kill');
    if (car.isPlayer && !this.silent) this.hud.showWrecked(true);
  }

  /** Explosion: fx, crater, area damage, impulses, barrel chain reaction, mines (SPEC §10, §11). */
  explode(pos, { radius = 6, damage = 30, impulse = 8000, attacker = null, scale = 1, crater = 0, cause = 'explosion' } = {}) {
    this.fx.explosion(pos, scale);
    this.audio.play('explosion', pos);
    this.shake(pos, scale);
    if (crater > 0 && pos.y < 2.5) {
      this.memory.crater(pos.x, pos.z, crater);
      this._addCrater(pos, crater);
    }
    for (const car of this.cars) {
      if (!car.alive) continue;
      const t = car.body.translation();
      const dx = t.x - pos.x, dz = t.z - pos.z, d = Math.hypot(dx, dz, t.y - pos.y);
      if (d >= radius) continue;
      const k = 1 - d / radius;
      if (!car.ghost) {
        const h = Math.hypot(dx, dz) || 1;
        car.body.applyImpulse({ x: dx / h * impulse * k, y: impulse * k * 0.5, z: dz / h * impulse * k }, true);
      }
      this.damage(car, damage * k, attacker, cause);
    }
    for (const b of this.barrels.near(pos, radius)) this.barrels.ignite(b, 0.12 + Math.random() * 0.13, attacker);
    this.wrecks.blast(pos, radius, impulse);
    this.weapons.detonateMinesNear(pos, radius * 0.6);
  }

  _addCrater(pos, r) {
    const mesh = createCraterRim(this.craterSeed++, r);
    mesh.position.set(pos.x, 0, pos.z);
    this.scene.add(mesh);
    const smoke = this.fx.smoke(new THREE.Vector3(pos.x, 0.1, pos.z), { scale: 1.1 });
    const c = { mesh, smoke };
    this.craters.push(c);
    this.timed.push({ t: 8 + Math.random() * 4, fn: () => { c.smoke?.stop(); c.smoke = null; } });
  }

  shake(pos, amount) {
    const d = Math.hypot(pos.x - this.rig.target.x, pos.z - this.rig.target.z);
    if (d < 70) this.rig.shake(amount * 1.4 * (1 - d / 70));
  }

  // ------------------------------------------------------------------ respawn

  _freeOffset(u, self = null) {
    for (const off of [0, -3.5, 3.5, -6, 6]) {
      const p = this.track.pointAt(u, off);
      let ok = true;
      for (const c of this.cars) {
        if (!c.alive || c === self) continue;
        const t = c.body.translation();
        if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 < 16) { ok = false; break; }
      }
      if (ok) for (const o of this._obs) if ((o.x - p.x) ** 2 + (o.z - p.z) ** 2 < (o.r + 2.5) ** 2) { ok = false; break; }
      if (ok) return off;
    }
    return 0;
  }

  _placeOnTrack(car, u, ghostTime = GHOST_TIME) {
    const off = this._freeOffset(u, car);
    const p = this.track.pointAt(u, off);
    car.body.setEnabled(true);
    car.respawn(p.x, p.z, this.track.headingAt(u));
    car.setGhost(true);
    car.ghostT = ghostTime;
    car.skidPrev.fill(null);
    car.model.root.visible = true;
    this.race.teleported(car);
    this.drivers.get(car)?.reset();
    car.syncVisual(0);
  }

  /** New car 2.5 s after destruction, 10 m behind the wreck (SPEC §8.3). */
  respawnCar(car) {
    car.alive = true;
    car.health = 100;
    car.slowT = 0;
    car.model.setDamage(0);
    this._placeOnTrack(car, car.deathU - 10 / this.track.length);
    if (car.isPlayer) this.hud.showWrecked(false);
  }

  /** Back to the track at the current position (R key, stuck AI, upside down). */
  resetCar(car) {
    if (!car.alive) return;
    car.resetCd = RESET_COOLDOWN;
    this._placeOnTrack(car, car.u, 0.6);
  }

  _carStates(dt) {
    for (const car of this.cars) {
      if (!car.alive) {
        if (car.respawnT > 0 && (car.respawnT -= dt) <= 0) this.respawnCar(car);
        continue;
      }
      car.resetCd -= dt;
      if (car.ghostT > 0 && (car.ghostT -= dt) <= 0) {
        const t = car.body.translation();
        const blocked = this.cars.some((o) => o !== car && o.alive && !o.ghost && (o.body.translation().x - t.x) ** 2 + (o.body.translation().z - t.z) ** 2 < 4.5 * 4.5);
        if (blocked) car.ghostT = 0.2; else car.setGhost(false);
      }
      const t = car.body.translation();
      if (car.upsideDownTime > 1.5 || t.y < -5) { this.resetCar(car); continue; }
      // high-centred (e.g. lying on a wreck hulk, which the wheel rays do not see) or stuck on its side: no drive
      if (car.groundedCount < 2 && Math.abs(car.speed) < 2) {
        if ((car.hangT = (car.hangT || 0) + dt) > 1.5) {
          car.hangT = 0;
          if (car.isPlayer) this.notify('Возврат на трассу');
          this.resetCar(car);
          continue;
        }
      } else car.hangT = 0;
      // flew over the barrier: quick return instead of roaming the desert
      if (Math.abs(car.offset) > OFFTRACK_OFFSET && (this.state === 'racing' || this.state === 'finished')) {
        if ((car.offT += dt) > OFFTRACK_TIME) {
          car.offT = 0;
          if (car.isPlayer) this.notify('Возврат на трассу');
          this.resetCar(car);
          continue;
        }
      } else car.offT = 0;
      if (car.health < 40) {
        if (!car.damageSmoke) car.damageSmoke = this.fx.damageSmoke(car.model.root);
        car.damageSmoke.setIntensity(1 - car.health / 40);
        if ((car.oilT -= dt) <= 0 && Math.abs(car.speed) > 3) { car.oilT = 0.3; this.memory.oil(t.x, t.z, 0.6, 0.5); }
      } else if (car.damageSmoke) { car.damageSmoke.stop(); car.damageSmoke = null; }
    }
  }

  // ------------------------------------------------------------------ track memory marks

  _marks() {
    for (const car of this.cars) {
      if (!car.alive) continue;
      const c = car.controls;
      const sliding = car.rearSliding || c.handbrake;
      const braking = c.brake > 0.5 && car.speed > 4;
      const spin = c.throttle > 0.8 && Math.abs(car.speed) < 8;
      const sec = this.track.sectionAt(car.u).type;
      const tint = sec === 'bridge' || sec === 'factory' ? 0.6 : 1;
      for (let i = 0; i < 4; i++) {
        const ws = car.wheelState[i], front = i < 2;
        if (!ws.grounded || ws._hy > 0.3) { car.skidPrev[i] = null; continue; }
        const prev = car.skidPrev[i];
        if (prev && (ws._hx - prev.x) ** 2 + (ws._hz - prev.z) ** 2 < 9) {
          const slip = Math.min(1, ws.slip / 6);
          let a = front ? 0 : 0.13;
          if (!front) a = Math.max(a, sliding ? 0.25 + 0.3 * slip : slip * 0.4);
          if (braking) a = Math.max(a, 0.3);
          if (spin && !front) a = Math.max(a, 0.3);
          if (a > 0.01) this.memory.skid(prev.x, prev.z, ws._hx, ws._hz, 0.34, Math.min(0.55, a), tint);
          prev.x = ws._hx; prev.z = ws._hz;
        } else car.skidPrev[i] = { x: ws._hx, z: ws._hz };
      }
    }
  }

  // ------------------------------------------------------------------ render

  render(dt) {
    const T = performance.now() / 1000;
    for (const car of this.cars) {
      if (!car.alive) continue;
      car.syncVisual(dt, this.acc / DT);
      car.model.setGhost(car.ghostT > 0 ? (Math.sin(T * 22) > 0 ? 0.18 : 0.5) : 1);
      car.model.setDamage(1 - car.health / 100);
      for (const h of car.nitroFx) h.setActive(car.nitroActive);
      if (dt > 0) this._wheelFx(car);
    }
    const mk = this.marker;
    // "this is you" arrow: only during the countdown and the first MARKER_TIME s of the race
    mk.visible = this.player.alive && (this.state === 'countdown' || (this.state === 'racing' && this.race.time < MARKER_TIME));
    mk.rotation.y = this.rig.yaw + Math.PI;
    if (mk.visible) { const r = this.player.model.root.position; mk.position.set(r.x, r.y + 4.4 + Math.sin(T * 3.2) * 0.2, r.z); }
    const p = this.player.model.root.position; // interpolated pose, same as the drawn car
    if (this.flags.cam) this.rig.snap(this.flags.cam[0], this.flags.cam[1]);
    else if (this.state === 'menu') {
      const b = this.track.bounds;
      this.rig.orbitAround(dt || 1 / 60, (b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, 150, 125);
    } else this.rig.follow(dt || 1 / 60, p, this.player.alive ? this.player.body.linvel() : _v.set(0, 0, 0));
    this.view.setShadowFocus(this.rig.target.x, this.rig.target.z);
    this.fx.setViewDir(this.rig.yaw, this.rig.pitch);
    // look-ahead moves the car far off-centre (up to the screen edge): keep it inside the tilt-shift focus band
    if (this.state === 'menu' || this.flags.cam) this.view.setFocusY(0);
    else { this.camera.updateMatrixWorld(); this.view.setFocusY(_v.set(p.x, p.y, p.z).project(this.camera).y); }
    if (dt > 0) {
      this.fx.update(dt);
      this.audio.update(dt, p);
      this.weapons.updateVisuals(dt);
      this.builder.update(dt);
      this.pickups.update(dt);
    }
    this.memory.flush();
    this.view.render(dt);
    if (this.state !== 'menu' && this.state !== 'loading') this._hud();
  }

  _wheelFx(car) {
    const sec = this.track.sectionAt(car.u).type;
    const dirt = this.trackDef.theme.wheelDust && sec !== 'bridge' && sec !== 'factory';
    const v = car.body.linvel(), speed = Math.abs(car.speed);
    const r = car.wheelState[2], l = car.wheelState[3];
    if (!r.grounded && !l.grounded) return;
    _v.set((r.x + l.x) / 2, 0.1, (r.z + l.z) / 2);
    if (dirt && speed > 6) car.dust.emit(_v, v, Math.min(1, speed / 32) * (car.rearSliding ? 1 : 0.6));
    const k = Math.min(1, (r.slip + l.slip) / 12);
    if ((car.rearSliding || car.controls.handbrake) && k > 0.05) this.fx.skidSmoke(_v, k);
  }

  _hud() {
    const pl = this.player, r = this.race, order = r.order, lead = order[0];
    const racingish = this.state === 'racing';
    const ah = r.ahead(pl);
    this.hud.update({
      position: order.indexOf(pl) + 1, total: this.cars.length, lap: r.lapOf(pl), laps: r.laps,
      health: pl.alive ? pl.health : 0, ammo: pl.ammo, nitro: pl.nitroAmount,
      speedKmh: pl.alive ? Math.abs(pl.speed) * 3.6 : 0,
      raceTime: pl.finished ? pl.finishTime : r.time, lapTime: pl.finished ? pl.lastLap : r.time - pl.lapStart, bestLap: pl.bestLap,
      ahead: ah ? { name: ah.name, dist: Math.max(0, ah.dist) } : null,
      cars: this.cars.map((c) => { const t = c.body.translation(); return { id: c.id, x: t.x, z: t.z, wrecked: !c.alive, isPlayer: c.isPlayer }; }),
      standings: order.map((c) => ({ id: c.id, name: c.name, color: c.racer.color, gap: lead.raceDist - c.raceDist, isPlayer: c.isPlayer, wrecked: !c.alive })),
    });
    const rocket = racingish && pl.alive && this.weapons.isTargeted(pl);
    if (rocket !== this.flagsUI.rocket) { this.flagsUI.rocket = rocket; this.hud.setRocketWarning(rocket); }
    const wrong = racingish && pl.alive && pl.wrongWay;
    if (wrong !== this.flagsUI.wrong) { this.flagsUI.wrong = wrong; this.hud.setWrongWay(wrong); }
  }

  /** RaceManager callback. */
  onFinish(car) {
    if (this.silent) return;
    if (!car.isPlayer) {
      // AI arriving after the results are up: refresh the table
      if (this.resultsShown) this.hud.showResults(this.race.results(), () => this.startRace());
      return;
    }
    this.state = 'finished';
    this.audio.stopMusic(2);
    this.hud.setRocketWarning(false);
    this.hud.setWrongWay(false);
    this.flagsUI.rocket = this.flagsUI.wrong = false;
    this.hud.banner('ФИНИШ', `${car.place} место`, 2600);
    this.timed.push({ t: 3, fn: () => { this.resultsShown = true; this.hud.setVisible(false); this.hud.showResults(this.race.results(), () => this.startRace()); } });
  }
}
