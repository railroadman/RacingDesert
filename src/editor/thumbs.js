// Palette pictures (browser): real game models rendered once into small images with an offscreen renderer;
// turn presets are drawn as 2D road sketches.
import * as THREE from 'three';
import { createPropModel } from '../world/props/catalog.js';
import * as TS from '../world/props/trackside.js';
import * as IND from '../world/props/industrial.js';

const W = 128, H = 96;

function rampModel() {
  const g = new THREE.Group();
  const L = 9, Hh = 1.1, Wd = 8;
  const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(L, 0), new THREE.Vector2(L, Hh)]);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Wd, bevelEnabled: false });
  geo.translate(-L / 2, 0, -Wd / 2);
  g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#e0a030', roughness: 0.7, metalness: 0.3 })));
  return g;
}

function overpassModel() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: '#4a4658', roughness: 0.85 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(40, 1.1, 9), mat);
  deck.position.y = 8;
  g.add(deck);
  for (const x of [-16, 16]) { const p = new THREE.Mesh(new THREE.BoxGeometry(1.6, 8, 2.4), mat); p.position.set(x, 4, 0); g.add(p); }
  const strip = new THREE.Mesh(new THREE.BoxGeometry(40, 0.2, 0.1), new THREE.MeshBasicMaterial({ color: '#ff2bd6' }));
  strip.position.set(0, 7.4, 4.6);
  g.add(strip);
  return g;
}

/** three.js model for an entry, or null when the entry is drawn in 2D. */
function modelFor(e) {
  if (e.kind === 'prop') return createPropModel(e.ref);
  if (e.kind === 'barrels') return TS.createBarrelModel();
  if (e.kind === 'pickup') return TS.createPickupCrate(e.ref);
  if (e.kind === 'ramps') return rampModel();
  if (e.kind === 'section') {
    if (e.ref === 'bridge') return IND.createTrussBridge({ length: 36, roadWidth: 16, trussHeight: 4, gapDepth: 7 });
    if (e.ref === 'factory') return IND.createFactoryHall({ length: 30, innerHalfWidth: 13, height: 10 }).group;
    if (e.ref === 'overpass') return overpassModel();
  }
  return null;
}

/** 2D sketch of a turn preset: grey road with a dashed centre line. */
function turnSketch(id) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const path = new Path2D();
  if (id === 's-bend') { path.moveTo(10, 78); path.bezierCurveTo(60, 78, 68, 18, 118, 18); }
  else if (id === 'chicane') { path.moveTo(6, 60); path.lineTo(38, 60); path.bezierCurveTo(54, 60, 54, 34, 64, 34); path.bezierCurveTo(74, 34, 74, 60, 90, 60); path.lineTo(122, 60); }
  else if (id === 'corner90') { path.moveTo(14, 88); path.lineTo(14, 40); path.quadraticCurveTo(14, 18, 36, 18); path.lineTo(118, 18); }
  else { path.moveTo(40, 92); path.lineTo(40, 40); path.arc(64, 40, 24, Math.PI, 0); path.lineTo(88, 92); }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = '#8b8f99'; ctx.lineWidth = 18; ctx.stroke(path);
  ctx.strokeStyle = '#4a4e57'; ctx.lineWidth = 15; ctx.stroke(path);
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]); ctx.stroke(path);
  return c.toDataURL();
}

/**
 * Render every entry once. @param {{key, kind, ref}[]} entries
 * @returns {Promise<Map<string, string>>} key -> data URL
 */
export async function renderThumbs(entries) {
  const out = new Map();
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 2000);
  const box = new THREE.Box3(), sphere = new THREE.Sphere(), dir = new THREE.Vector3(1, 0.85, 1.25).normalize();
  for (const e of entries) {
    if (e.kind === 'turn') { out.set(e.key, turnSketch(e.ref)); continue; }
    const model = modelFor(e);
    if (!model) continue;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#fff6e8', '#5a4636', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 2.2);
    sun.position.set(30, 60, 40);
    scene.add(sun, model);
    model.updateMatrixWorld(true);
    box.setFromObject(model).getBoundingSphere(sphere);
    const dist = sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.95;
    camera.position.copy(sphere.center).addScaledVector(dir, dist);
    camera.lookAt(sphere.center);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    out.set(e.key, canvas.toDataURL());
    await new Promise((r) => setTimeout(r, 0)); // keep the page responsive while rendering
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}
