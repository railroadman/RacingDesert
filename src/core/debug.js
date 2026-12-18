// URL debug flags and the window.__game probe for automated checks (SPEC.md §17.2).
//   ?autostart      skip the menu          ?autopilot   the player car is driven by the AI
//   ?timescale=N    simulation speed       ?q=low|med|high  render quality
//   ?cam=x,z        fixed camera target    ?battle      fast-forward ~2 laps of fighting first
//   ?seed=N         seed Math.random (see main.js)
//   ?tune           live car/camera tuning panel (src/dev/Tuning.js); dev hub: src/dev/index.html
//   ?track=id       race track (desert|neon; unknown ids fall back, see src/tracks/ids.js)

export function parseFlags(search = location.search) {
  const p = new URLSearchParams(search);
  const on = (k) => p.has(k) && p.get(k) !== '0' && p.get(k) !== 'false';
  const cam = (p.get('cam') || '').split(',').map(Number);
  return {
    autostart: on('autostart'),
    autopilot: on('autopilot'),
    battle: on('battle'),
    tune: on('tune'),
    timescale: Math.min(32, Math.max(0.1, Number(p.get('timescale')) || 1)),
    q: ['low', 'med', 'high'].includes(p.get('q')) ? p.get('q') : 'high',
    seed: p.get('seed'),
    track: p.get('track'),
    cam: cam.length === 2 && cam.every(Number.isFinite) ? cam : null,
  };
}

/** Read-only snapshot accessors for scripts/shot.mjs and manual console checks. */
export function exposeGame(game) {
  window.__game = {
    game,
    get state() { return game.state; },
    get time() { return game.race.time; },
    get fps() { return Math.round(game.fps); },
    get particles() { return game.fx.particleCount; },
    get wrecks() { return game.wrecks.count; },
    get craters() { return game.craters.length; },
    get barrels() { return game.barrels.remaining; },
    get cars() {
      return game.cars.map((c) => {
        const t = c.body.translation();
        return {
          id: c.id, alive: c.alive, health: Math.round(c.health), lap: game.race.lapOf(c), lapsDone: c.lapsDone,
          place: c.place, u: +c.u.toFixed(4), dist: Math.round(c.raceDist), kmh: Math.round(Math.abs(c.speed) * 3.6),
          x: +t.x.toFixed(1), z: +t.z.toFixed(1), kills: c.kills, finished: c.finished,
        };
      });
    },
  };
}
