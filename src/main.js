// Entry point: init Rapier, build the game, start the loop (SPEC.md §4). A menu track switch rebuilds the game
// in this page from a game preloaded in the background (same Rapier/modules/audio) instead of reloading it.
import { initPhysics } from './physics/Physics.js';
import { Game } from './core/Game.js';
import { parseFlags } from './core/debug.js';
import { mulberry32 } from './gfx/canvasTex.js';
import { TRACK_LIST_IDS } from './tracks/index.js';

async function main() {
  const loading = document.getElementById('loading');
  const fill = document.getElementById('loading-fill');
  const pct = document.getElementById('loading-pct');
  const onProgress = (p) => { fill.style.width = `${Math.round(p * 100)}%`; pct.textContent = `LOADING: ${Math.round(p * 100)}%`; };
  const fail = (e) => { console.error(e); if (pct) pct.textContent = `Ошибка загрузки: ${e.message}`; };
  try {
    const flags = parseFlags();
    // ?seed=N: seeded Math.random (AI decisions, spread, fx); frame timing still varies, so runs are only roughly repeatable
    if (flags.seed != null) Math.random = mulberry32([...flags.seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261));
    await initPhysics();
    const hudRoot = document.getElementById('hud-root');
    const hudBox = () => { const b = document.createElement('div'); hudRoot.appendChild(b); return b; }; // one HUD host per game
    let game = null;
    const boot = async (fl) => {
      game = new Game(document.getElementById('game'), hudBox(), fl, { onSwitchTrack });
      await game.init(onProgress);
      loading.style.display = 'none';
      game.start();
    };

    // Track switch: the other tracks are built in the background (hidden canvas + hidden HUD, shaders compiled, one
    // frame drawn) while the menu is up, so picking one only swaps games. The spinner overlay shows only when the
    // pick comes before its preload is ready.
    const overlay = document.getElementById('switching');
    const preloads = new Map(); // track id -> Promise<Game>
    const preload = (id) => {
      if (!preloads.has(id)) {
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;visibility:hidden';
        document.body.prepend(canvas);
        const box = hudBox();
        box.style.display = 'none';
        const next = new Game(canvas, box, { ...game.flags, track: id }, { audio: game.audio, onSwitchTrack, preload: true });
        const p = next.init().then(() => next, (e) => { preloads.delete(id); next.dispose(); canvas.remove(); box.remove(); throw e; });
        preloads.set(id, p);
      }
      return preloads.get(id);
    };
    const preloadOthers = () => { for (const id of TRACK_LIST_IDS) if (id !== game.trackDef.id) preload(id).catch(console.error); };
    let switching = false;
    const onSwitchTrack = async (id) => {
      if (switching) return;
      switching = true;
      const slow = setTimeout(() => overlay.classList.add('is-on'), 100);
      try {
        const next = await preload(id);
        preloads.delete(id);
        const old = game;
        next.activate(true);
        next.render(0); // the new canvas has its menu frame before it is shown (same task: no blank frame)
        old.dispose();
        old.canvas.remove();
        old.hudRoot.remove();
        next.canvas.id = 'game';
        next.canvas.style.visibility = '';
        next.hudRoot.style.display = '';
        game = next;
        next.start();
        preloadOthers(); // a fresh copy of the track just left
      } catch (e) { loading.style.display = ''; fail(e); } finally {
        clearTimeout(slow);
        overlay.classList.remove('is-on');
        switching = false;
      }
    };
    await boot(flags);
    if (!flags.autostart && !flags.battle) preloadOthers(); // test / sim runs never open the menu
  } catch (e) { fail(e); }
}

main();
