// Desert relief around the track (SPEC.md §7): flat road corridor, faceted canyon cliffs,
// dunes, distant mesas and a dry riverbed crossing under the bridge. Vertex colours + flat shading.
import * as THREE from 'three';
import { fbm, makeCanvasTexture, fillPixels, clamp255 } from '../gfx/canvasTex.js';
import { PALETTE } from '../gfx/palette.js';
import { wrap01 } from '../track/Track.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Dry riverbed polyline [x,z] (crosses the track only under the bridge); [] when the track has no bridge. */
export function riverbedPath(track) {
  const br = track.sections.find((s) => s.type === 'bridge');
  if (!br) return [];
  const mid = track.pointAt(br.from + wrap01(br.to - br.from) / 2);
  return [
    [mid.x - 14, mid.z - 190], [mid.x - 4, mid.z - 90], [mid.x, mid.z - 30], [mid.x, mid.z], [mid.x + 2, mid.z + 30],
    [mid.x - 6, mid.z + 70], [mid.x + 8, mid.z + 110], [mid.x + 12, mid.z + 140],
  ];
}

function distToPolyline(x, z, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
    const s = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l2));
    best = Math.min(best, Math.hypot(x - ax - ex * s, z - az - ez * s));
  }
  return best;
}

function detailTexture() {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    fillPixels(ctx, w, h, (x, y) => {
      const n = fbm(x / 18, y / 18, { octaves: 4, seed: 21, period: 256 / 18 });
      const g = 200 + n * 55 + (Math.random() - 0.5) * 18;
      return [clamp255(g), clamp255(g), clamp255(g)];
    });
  }, { repeat: [1, 1] });
}

export class Terrain {
  /** @param {import('../track/Track.js').Track} track */
  constructor(track, { step = 2.5, margin = 150 } = {}) {
    this.track = track;
    const b = track.bounds;
    const x0 = b.minX - margin, x1 = b.maxX + margin, z0 = b.minZ - margin, z1 = b.maxZ + margin;
    const nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step);
    const river = riverbedPath(track);
    this.river = river;
    const lake = { x: (b.minX + b.maxX) / 2 + 5, z: (b.minZ + b.maxZ) / 2 + 10, r: 38 };
    const lakePts = river.length ? [river[river.length - 1], [lake.x, lake.z]] : [];

    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const col = new Float32Array((nx + 1) * (nz + 1) * 3);
    const uv = new Float32Array((nx + 1) * (nz + 1) * 2);
    const cSand = new THREE.Color(PALETTE.sand), cSandL = new THREE.Color(PALETTE.sandLight), cSandP = new THREE.Color(PALETTE.sandPale);
    const cRock = new THREE.Color(PALETTE.rock), cRockL = new THREE.Color(PALETTE.rockLight), cRockD = new THREE.Color(PALETTE.rockDark);
    const cBed = new THREE.Color(PALETTE.riverbed), cShoulder = new THREE.Color(PALETTE.sandDark);
    const tmp = new THREE.Color();
    const pr = {};
    let k = 0;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++, k++) {
        const x = x0 + i * step, z = z0 + j * step;
        track.project(x, z, undefined, pr);
        const d = pr.dist;
        const sec = track.sectionAt(pr.u).type;
        const dune = fbm(x / 70, z / 70, { octaves: 3, seed: 2 }) * 4 + fbm(x / 14, z / 14, { octaves: 2, seed: 9 }) * 0.5;
        let h = smooth(10.5, 18, d) * (dune + 0.3);
        let rocky = 0;
        if (sec === 'canyon' || sec === 'jump') {
          const amp = (sec === 'canyon' ? 22 : 12) + 14 * fbm(x / 45, z / 45, { octaves: 3, seed: 4 });
          let cliff = (sec === 'canyon' ? smooth(11.5, 25, d) : smooth(13, 28, d)) * amp; // canyon walls hug the road
          cliff = Math.floor(cliff / 3.2) * 3.2 + smooth(0, 1, (cliff % 3.2) / 3.2) * 3.2 * 0.6; // strata steps
          if (cliff > h) { h = cliff; rocky = smooth(2, 6, cliff); }
        }
        // distant mesas everywhere
        const mesaMask = smooth(0.5, 0.62, fbm(x / 110, z / 110, { octaves: 2, seed: 13 }));
        const mesa = smooth(60, 85, d) * mesaMask * (16 + 10 * fbm(x / 60, z / 60, { seed: 17 }));
        if (mesa > h) { h = mesa; rocky = Math.max(rocky, smooth(3, 8, mesa)); }
        // industrial pads are flat
        if (sec === 'factory' || sec === 'refinery' || sec === 'start') h *= smooth(30, 70, d);
        // riverbed + dry lake
        const dr = Math.min(distToPolyline(x, z, river), distToPolyline(x, z, lakePts) + 4);
        const dl = river.length ? Math.hypot(x - lake.x, z - lake.z) - lake.r : Infinity; // no bridge: no riverbed, no lake
        let bed = 0;
        if (dr < 24) { const t = smooth(9, 24, dr); h = THREE.MathUtils.lerp(-7 + fbm(x / 9, z / 9, { seed: 5 }) * 0.6, h, t); bed = 1 - t; }
        if (dl < 18) { const t = smooth(0, 18, dl); h = Math.min(h, THREE.MathUtils.lerp(-1.2, h, t)); bed = Math.max(bed, (1 - t) * 0.8); }
        // keep the road corridor flat and just below the road ribbon (the riverbed may dip lower under the bridge);
        // ease the relief back in so coarse grid triangles never slope up over the road edge
        const CUT = -0.12;
        if (d < 10.5) h = sec === 'bridge' ? Math.min(h, CUT) : CUT;
        else if (d < 15 && sec !== 'bridge') h = THREE.MathUtils.lerp(CUT, h, smooth(10.5, 15, d));
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        uv[k * 2] = x / 7; uv[k * 2 + 1] = z / 7;

        // colour
        const n = fbm(x / 9, z / 9, { octaves: 2, seed: 31 });
        tmp.copy(cSand).lerp(cSandL, n * 0.8);
        if (d < 13) tmp.lerp(cShoulder, (1 - smooth(9, 13, d)) * 0.45);
        if (rocky > 0) {
          const band = 0.5 + 0.5 * Math.sin(h * 1.25 + fbm(x / 30, z / 30, { seed: 8 }) * 4);
          const rc = band > 0.66 ? cRockL : band > 0.33 ? cRock : cRockD;
          tmp.lerp(rc, rocky);
        }
        if (bed > 0) tmp.lerp(h < -3 ? cBed : cSandP, Math.min(1, bed * 1.2));
        col[k * 3] = tmp.r; col[k * 3 + 1] = tmp.g; col[k * 3 + 2] = tmp.b;
      }
    }
    const idx = new Uint32Array(nx * nz * 6);
    let q = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b2 = a + 1, c = a + nx + 1, d2 = c + 1;
      if ((i + j) % 2) { idx[q++] = a; idx[q++] = c; idx[q++] = b2; idx[q++] = b2; idx[q++] = c; idx[q++] = d2; }
      else { idx[q++] = a; idx[q++] = c; idx[q++] = d2; idx[q++] = a; idx[q++] = d2; idx[q++] = b2; }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true, map: detailTexture(), roughness: 0.96, metalness: 0, flatShading: true,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
    this.mesh.name = 'terrain';
    this.heightAt = (x, z) => {
      const i = Math.round((x - x0) / step), j = Math.round((z - z0) / step);
      if (i < 0 || j < 0 || i > nx || j > nz) return 0;
      return pos[(j * (nx + 1) + i) * 3 + 1];
    };
  }
}
