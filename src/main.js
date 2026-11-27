// Entry point: init Rapier, build the game, start the loop (SPEC.md §4).
import { initPhysics } from './physics/Physics.js';
import { Game } from './core/Game.js';
import { parseFlags } from './core/debug.js';
import { mulberry32 } from './gfx/canvasTex.js';

async function main() {
  const loading = document.getElementById('loading');
  try {
    const flags = parseFlags();
    // ?seed=N: seeded Math.random (AI decisions, spread, fx); frame timing still varies, so runs are only roughly repeatable
    if (flags.seed != null) Math.random = mulberry32([...flags.seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261));
    await initPhysics();
    const game = new Game(document.getElementById('game'), document.getElementById('hud-root'), flags);
    await game.init();
    loading?.remove();
    game.start();
  } catch (e) {
    console.error(e);
    if (loading) loading.textContent = `Ошибка загрузки: ${e.message}`;
  }
}

main();
