// Prop models for catalogData.js ids (browser: three.js). The game builds the placed props of editor-made
// tracks with buildPropGroup; the track editor renders palette pictures with createPropModel.
import * as THREE from 'three';
import * as TS from './trackside.js';
import * as IND from './industrial.js';
import { PROP_BY_ID } from './catalogData.js';

const ROCK_SPREAD = [[0, 0, 1.5], [0.9, 0.4, 1.0], [-0.7, 0.6, 1.1], [0.3, -0.9, 0.8], [-0.5, -0.6, 0.7]];

// list creators: one instanced draw per type, items [{x, y, z, rotY}]
const LISTS = {
  tires: (l) => TS.createTireStacks(l.map((it) => ({ ...it, height: 3, striped: true }))),
  block: (l) => TS.createJerseyBarriers(l),
  boulder: (l) => TS.createBoulders(l.map((it, i) => ({ ...it, scale: 1.5, seed: i * 7 }))),
  crates: (l) => TS.createCrates(l),
  tree: (l) => TS.createTrees(l),
  palm: (l) => TS.createPalms(l),
  cactus: (l) => TS.createCacti(l.map((it) => ({ ...it, scale: 1.1 }))),
  bush: (l) => TS.createDryBushes(l.map((it) => ({ ...it, scale: 1.1 }))),
  rocks: (l) => TS.createPebbles(l.flatMap((it) => ROCK_SPREAD.map(([dx, dz, s]) => ({
    x: it.x + dx * Math.cos(it.rotY) + dz * Math.sin(it.rotY), z: it.z - dx * Math.sin(it.rotY) + dz * Math.cos(it.rotY), y: it.y, scale: s * 2.2, rotY: it.rotY + dx,
  })))),
  lamp: (l) => TS.createStreetLamps(l),
};

// per-item factories: { group, update?, flameAnchor?, smokeAnchor? } or a plain Object3D
const ITEMS = {
  container: (i) => IND.createContainer({ color: ['#7a3a26', '#3f5a5c', '#8a6a2a', '#5a2a20'][i % 4] }),
  wreck: (i) => TS.createCarHulk(i * 13 + 5),
  tank: () => IND.createStorageTank({ radius: 4.2, height: 7 }),
  sphere: () => IND.createSphereTank({ radius: 3.8 }),
  tower: () => IND.createLatticeTower({ height: 24 }),
  pumpjack: () => IND.createPumpjack(),
  flare: () => IND.createFlareStack({ height: 16 }),
  chimney: () => IND.createChimney({ height: 20 }),
  pole: () => IND.createPowerPole(),
  sign: () => TS.createSign(['ОПАСНО'], { style: 'warning' }),
  chevron: () => TS.createChevronSign('left'),
};

/**
 * All placed props of a track in one group.
 * @param {{type:string, x:number, y:number, z:number, rotY:number}[]} items
 */
export function buildPropGroup(items) {
  const group = new THREE.Group();
  group.name = 'placed-props';
  const animated = [], flareAnchors = [], smokeAnchors = [];
  const byType = new Map();
  for (const it of items) if (PROP_BY_ID[it.type]) (byType.get(it.type) || byType.set(it.type, []).get(it.type)).push(it);
  for (const [type, list] of byType) {
    if (LISTS[type]) { group.add(LISTS[type](list)); continue; }
    list.forEach((it, i) => {
      const made = ITEMS[type](i);
      const obj = made.isObject3D ? made : made.group;
      obj.position.set(it.x, it.y, it.z);
      obj.rotation.y = it.rotY;
      group.add(obj);
      obj.updateMatrixWorld(true);
      if (made.update) animated.push(made);
      if (made.flameAnchor) flareAnchors.push(made.flameAnchor.getWorldPosition(new THREE.Vector3()));
      if (made.smokeAnchor) smokeAnchors.push(made.smokeAnchor.getWorldPosition(new THREE.Vector3()));
    });
  }
  return { group, animated, flareAnchors, smokeAnchors };
}

/** One model of a prop type at the origin (palette pictures). */
export function createPropModel(type) {
  return buildPropGroup([{ type, x: 0, y: 0, z: 0, rotY: 0 }]).group;
}
