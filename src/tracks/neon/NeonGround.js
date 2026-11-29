// Flat dark city floor under the neon track. Same interface as Terrain: mesh, material, heightAt.
import * as THREE from 'three';
import { makeCanvasTexture, fillPixels, fbm, clamp255 } from '../../gfx/canvasTex.js';

/** Dark worn asphalt with faint patches; tiles every 24 m. */
function groundTexture() {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    fillPixels(ctx, w, h, (x, y) => {
      const n = fbm(x / 22, y / 22, { octaves: 4, seed: 41, period: 256 / 22 });
      const g = 22 + n * 18 + (Math.random() - 0.5) * 8;
      return [clamp255(g * 0.9), clamp255(g * 0.88), clamp255(g * 1.1)];
    });
  }, { repeat: [1 / 24, 1 / 24] });
}

export class NeonGround {
  /** @param {import('../../track/Track.js').Track} track */
  constructor(track, { margin = 300 } = {}) {
    const b = track.bounds;
    const w = b.maxX - b.minX + 2 * margin, d = b.maxZ - b.minZ + 2 * margin;
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);
    // world-metre UVs so the texture repeat is in metres
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) + cx, pos.getZ(i) + cz);
    this.material = new THREE.MeshStandardMaterial({ color: '#ffffff', map: groundTexture(), roughness: 0.9, metalness: 0 });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set(cx, -0.05, cz);
    this.mesh.receiveShadow = true;
    this.mesh.name = 'neon-ground';
    this.heightAt = () => 0;
  }
}
