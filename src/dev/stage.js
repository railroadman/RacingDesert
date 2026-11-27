// Preview stage for visual development of isolated modules (cars, props, FX, ...).
// Uses the SAME renderer/lighting/post chain as the game, so previews are representative.
//
// Usage (in a src/dev/*.html page):
//   import { createStage } from './stage.js';
//   const stage = createStage({ view: 'game' });   // 'game' = in-game top-down camera, 'orbit' = free orbit
//   stage.scene.add(myObject);
//   stage.onUpdate((dt, t) => { ... });
//   stage.start();
// URL params: ?view=game|orbit|close  ?q=low|med|high  ?dist=52  ?pitch=64  ?yaw=0  ?tx=0&tz=0
// After 30 rendered frames sets window.__ready = true (used by scripts/shot.mjs).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Renderer } from '../render/Renderer.js';
import { PALETTE } from '../gfx/palette.js';
import { makeCanvasTexture, fillPixels, fbm, hexRgb, clamp255 } from '../gfx/canvasTex.js';

function sandTexture() {
  const [r, g, b] = hexRgb(PALETTE.sand);
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    fillPixels(ctx, w, h, (x, y) => {
      const n = fbm(x / 32, y / 32, { octaves: 4, seed: 3, period: 8 });
      const k = 0.82 + n * 0.32 + (Math.random() - 0.5) * 0.06;
      return [clamp255(r * k), clamp255(g * k), clamp255(b * k)];
    });
  }, { repeat: [24, 24] });
}

export function createStage(opts = {}) {
  const params = new URLSearchParams(location.search);
  const view = params.get('view') || opts.view || 'game';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
  document.body.style.margin = '0';
  document.body.style.overflow = 'hidden';
  document.body.appendChild(canvas);

  const r = new Renderer(canvas, { quality: params.get('q') || opts.quality || 'high' });
  const { scene, camera } = r;

  if (opts.ground !== false) {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ map: sandTexture(), roughness: 0.95, metalness: 0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
  }

  const target = new THREE.Vector3(+(params.get('tx') || opts.tx || 0), 0, +(params.get('tz') || opts.tz || 0));
  const dist = +(params.get('dist') || opts.dist || (view === 'close' ? 12 : 52));
  const pitch = THREE.MathUtils.degToRad(+(params.get('pitch') || opts.pitch || (view === 'close' ? 40 : 64)));
  const yaw = THREE.MathUtils.degToRad(+(params.get('yaw') || opts.yaw || 0));
  camera.position.set(
    target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
    target.y + Math.sin(pitch) * dist,
    target.z + Math.cos(yaw) * Math.cos(pitch) * dist,
  );
  camera.lookAt(target);
  let controls = null;
  if (view !== 'game') {
    controls = new OrbitControls(camera, canvas);
    controls.target.copy(target);
    controls.update();
  }
  r.setShadowFocus(target.x, target.z);

  const updaters = [];
  const timer = new THREE.Timer();
  let frames = 0, t = 0;
  function frame(time) {
    timer.update(time);
    const dt = Math.min(timer.getDelta(), 1 / 20);
    t += dt;
    for (const fn of updaters) fn(dt, t);
    controls?.update();
    r.render(dt);
    if (++frames === 30) window.__ready = true;
    requestAnimationFrame(frame);
  }
  return {
    renderer: r, scene, camera, controls, target,
    onUpdate(fn) { updaters.push(fn); },
    start() { requestAnimationFrame(frame); },
  };
}
