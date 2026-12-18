// Live tuning panel (dev only): sliders for the player's car physics and the camera, applied instantly.
// Enable with ?tune in the game URL (see src/dev/index.html). F2 shows/hides the panel.
// Values persist in localStorage and are re-applied to every new game/track; "Reset" clears them.
import * as THREE from 'three';

const KEY = 'racing.tune.v1';

// [key, label, min, max, step]
const CAR = [
  ['topSpeed', 'Top speed (m/s)', 15, 90, 0.5],
  ['engineForce', 'Engine force', 5000, 40000, 100],
  ['nitroTopSpeed', 'Nitro top speed (m/s)', 20, 110, 0.5],
  ['nitroForceMul', 'Nitro force x', 1, 3, 0.05],
  ['brakeForce', 'Brake force', 4000, 40000, 100],
  ['engineBrake', 'Engine brake', 0, 200, 1],
  ['drag', 'Air drag', 0, 2, 0.01],
  ['downforce', 'Downforce', 0, 5, 0.05],
  ['steerMaxLow', 'Steer angle, low speed', 0.2, 1.0, 0.01],
  ['steerMaxHigh', 'Steer angle, top speed', 0.1, 0.8, 0.01],
  ['steerRate', 'Steer response', 4, 40, 0.5],
  ['cornering', 'Cornering stiffness', 5000, 50000, 500],
  ['muFront', 'Grip front', 0.8, 4, 0.05],
  ['muRear', 'Grip rear', 0.8, 4, 0.05],
  ['slideAngle', 'Slide angle (rad)', 0.1, 0.8, 0.01],
  ['slideRearMul', 'Rear grip in slide', 0.3, 1.2, 0.01],
  ['handbrakeRearMul', 'Rear grip handbrake', 0.1, 1, 0.01],
];
const CAM = [
  ['pitch', 'Camera pitch (deg)', 15, 90, 1],
  ['dist', 'Camera distance', 15, 120, 1],
  ['fov', 'Camera FOV (deg)', 20, 80, 1],
  ['yaw', 'Camera yaw (deg)', -180, 180, 1],
];

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));

let panel = null;
let target = null; // current game

function camGet(game) {
  const rig = game.rig;
  return {
    pitch: Math.round(THREE.MathUtils.radToDeg(rig.pitch)),
    dist: rig.baseDist,
    fov: game.camera.fov,
    yaw: Math.round(THREE.MathUtils.radToDeg(rig.yaw - Math.PI)),
  };
}

function camSet(game, k, v) {
  const rig = game.rig;
  if (k === 'pitch') { rig.pitch = THREE.MathUtils.degToRad(v); game.marker.rotation.x = -rig.pitch; }
  else if (k === 'dist') { rig.baseDist = rig.maxDist = v; rig.dist = v; }
  else if (k === 'fov') { game.camera.fov = v; game.camera.updateProjectionMatrix(); }
  else if (k === 'yaw') rig.yaw = Math.PI + THREE.MathUtils.degToRad(v);
}

function applySaved(game) {
  const s = load();
  for (const [k] of CAR) if (s.car?.[k] !== undefined) game.player.p[k] = s.car[k];
  for (const [k] of CAM) if (s.cam?.[k] !== undefined) camSet(game, k, s.cam[k]);
}

function build() {
  const el = document.createElement('div');
  el.id = 'tune-panel';
  el.style.cssText = 'position:fixed;top:8px;right:8px;z-index:50;width:310px;max-height:calc(100vh - 16px);overflow:auto;' +
    'background:rgba(15,10,20,.88);color:#fff;font:12px/1.3 system-ui,sans-serif;padding:8px 10px;border-radius:8px;user-select:none';
  // keep slider keystrokes away from the game's window-level key handlers
  for (const t of ['keydown', 'keyup']) el.addEventListener(t, (e) => e.stopPropagation());
  document.body.appendChild(el);
  window.addEventListener('keydown', (e) => { if (e.code === 'F2') { e.preventDefault(); el.style.display = el.style.display === 'none' ? '' : 'none'; } });
  return el;
}

function render() {
  const game = target;
  panel.textContent = '';
  const title = document.createElement('b');
  title.textContent = 'Tuning (F2 hide)';
  panel.appendChild(title);
  const section = (title, list, get, set, store) => {
    const h = document.createElement('div');
    h.textContent = title;
    h.style.cssText = 'margin:8px 0 2px;color:#8ef;font-weight:700';
    panel.appendChild(h);
    const cur = get();
    for (const [k, label, min, max, step] of list) {
      const row = document.createElement('label');
      row.style.cssText = 'display:grid;grid-template-columns:128px 1fr 54px;gap:6px;align-items:center;margin:2px 0';
      const val = cur[k];
      const lo = Math.min(min, val), hi = Math.max(max, val);
      const name = document.createElement('span'), input = document.createElement('input'), out = document.createElement('span');
      name.textContent = label;
      Object.assign(input, { type: 'range', min: lo, max: hi, step, value: val });
      row.append(name, input, out);
      const show = (v) => { out.textContent = +(+v).toFixed(3); };
      show(val);
      input.addEventListener('input', () => {
        const v = +input.value;
        show(v);
        set(k, v);
        const st = load();
        (st[store] ||= {})[k] = v;
        save(st);
      });
      input.addEventListener('change', () => input.blur()); // return the keyboard to the game
      panel.appendChild(row);
    }
  };
  section('Car', CAR, () => game.player.p, (k, v) => { game.player.p[k] = v; }, 'car');
  section('Camera', CAM, () => camGet(game), (k, v) => camSet(game, k, v), 'cam');
  const bar = document.createElement('div');
  bar.style.cssText = 'margin-top:8px;display:flex;gap:6px';
  const btn = (text, fn) => { const b = document.createElement('button'); b.textContent = text; b.style.cssText = 'padding:3px 8px;cursor:pointer'; b.onclick = fn; bar.appendChild(b); };
  btn('Copy JSON', () => {
    const out = { car: Object.fromEntries(CAR.map(([k]) => [k, game.player.p[k]])), cam: camGet(game) };
    navigator.clipboard?.writeText(JSON.stringify(out, null, 2));
  });
  btn('Reset', () => { localStorage.removeItem(KEY); location.reload(); });
  panel.appendChild(bar);
}

/** Called by Game.activate() when the URL has ?tune. Safe to call again for the next game (track switch). */
export function attachTuning(game) {
  target = game;
  applySaved(game);
  panel ||= build();
  render();
}
