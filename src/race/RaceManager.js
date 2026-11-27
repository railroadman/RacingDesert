// Race bookkeeping (SPEC.md §15): continuous race distance per car (laps, checkpoints implied by
// continuity along the walled track), positions, gaps, lap times, wrong way, finish and rewards.
// Pure logic: HUD feedback goes through optional game.hud / game callbacks.
import { du } from '../track/Track.js';

export const REWARD = [500, 300, 150, 50];
export const KILL_REWARD = 100;

export class RaceManager {
  /** @param {any} game  needs: track, cars; optional: hud, player, onFinish(car) */
  constructor(game) {
    this.game = game;
    this.track = game.track;
    this.laps = this.track.laps;
    this.time = 0;
    this.finishedCount = 0;
  }

  /** Grid pose for slot i (behind the start line): {x, z, heading, u}. */
  gridPose(i) {
    const t = this.track, g = t.data.grid[i % t.data.grid.length];
    const u = t.startU - g.back / t.length;
    const p = t.pointAt(u, g.offset);
    return { x: p.x, z: p.z, heading: t.headingAt(u), u };
  }

  reset() {
    const t = this.track;
    this.time = 0;
    this.finishedCount = 0;
    for (const car of this.game.cars) {
      const pos = car.body.translation();
      const pr = t.project(pos.x, pos.z);
      car.u = pr.u;
      car.offset = pr.offset;
      // progress relative to the start line, cars on the grid are slightly negative
      let prog = t.lapProgress(pr.u);
      if (prog > 0.5) prog -= 1;
      car.raceDist = prog * t.length;
      car.bestDist = car.raceDist;
      car.lapsDone = 0;
      car.lapStart = 0;
      car.lastLap = null;
      car.bestLap = null;
      car.finished = false;
      car.finishTime = null;
      car.place = 0;
      car.kills = car.kills || 0;
      car.wrongT = 0;
      car.wrongWay = false;
    }
    this.game.cars.forEach((c) => { c.kills = 0; c.money = 0; });
    this._order = [...this.game.cars];
  }

  /** Re-anchor progress tracking after a teleport (respawn): keeps raceDist continuous. */
  teleported(car) {
    const p = car.body.translation();
    const pr = this.track.project(p.x, p.z, car.u);
    car.raceDist += du(pr.u, car.u) * this.track.length;
    car.u = pr.u;
    car.offset = pr.offset;
  }

  step(dt) {
    const t = this.track, L = t.length;
    this.time += dt;
    for (const car of this.game.cars) {
      if (car.alive) {
        const p = car.body.translation();
        const pr = t.project(p.x, p.z, car.u);
        if (!car.finished) car.raceDist += du(pr.u, car.u) * L; // frozen after the finish
        car.u = pr.u;
        car.offset = pr.offset;
        if (car.raceDist > car.bestDist) car.bestDist = car.raceDist;
        // wrong way: moving against the track direction
        const f = t.frame(car.u), v = car.body.linvel();
        const along = v.x * f.tx + v.z * f.tz;
        car.wrongT = along < -3 ? car.wrongT + dt : Math.max(0, car.wrongT - dt * 2);
        car.wrongWay = car.wrongT > 2;
      }
      if (car.finished) continue;
      const laps = Math.max(0, Math.floor(car.bestDist / L));
      if (laps > car.lapsDone) {
        car.lapsDone = laps;
        const lt = this.time - car.lapStart;
        car.lastLap = lt;
        car.bestLap = car.bestLap == null ? lt : Math.min(car.bestLap, lt);
        car.lapStart = this.time;
        if (laps >= this.laps) {
          car.finished = true;
          car.finishTime = this.time;
          car.place = ++this.finishedCount;
          this.game.onFinish?.(car);
        } else if (car.isPlayer && laps === this.laps - 1 && !this.game.silent) {
          this.game.hud?.banner('ПОСЛЕДНИЙ КРУГ', '', 1800);
        }
      }
    }
    this._order = this.standings();
    this._order.forEach((c, i) => { if (!c.finished) c.place = i + 1; });
  }

  /** Cars sorted by race order: finished first by finish time, then by distance. */
  standings() {
    return [...this.game.cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.raceDist - a.raceDist;
    });
  }

  get order() { return this._order || this.standings(); }
  get leader() { return this.order[0]; }

  /** Current lap number for display (1..laps). */
  lapOf(car) { return Math.min(this.laps, car.lapsDone + 1); }

  /** Distance (m) to the car directly in front, or to the second car when leading. */
  ahead(car) {
    const o = this.order, i = o.indexOf(car);
    if (i < 0) return null;
    if (i === 0) return o[1] ? { name: o[1].name, dist: car.raceDist - o[1].raceDist, behind: true } : null;
    return { name: o[i - 1].name, dist: o[i - 1].raceDist - car.raceDist };
  }

  /** Final rows for the results screen. */
  results() {
    return this.standings().map((c, i) => ({
      place: i + 1, id: c.id, name: c.name, color: c.racer?.color, isPlayer: !!c.isPlayer,
      time: c.finished ? c.finishTime : null, bestLap: c.bestLap, kills: c.kills || 0,
      money: (REWARD[i] || 0) + (c.kills || 0) * KILL_REWARD,
    }));
  }
}
