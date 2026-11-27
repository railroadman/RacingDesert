// Procedural FX textures (no external assets). All textures are PREMULTIPLIED (rgb = colour * alpha),
// linear, generated pixel-by-pixel into DataTextures (a 2D canvas would quantise premultiplied soft edges
// into dark fringes). Blend mode used with them: One / OneMinusSrcAlpha (see Effects.js).
import * as THREE from 'three';
import { fbm, mulberry32 } from '../gfx/canvasTex.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

function dataTexture(w, h, fn) {
  const data = new Uint8Array(w * h * 4);
  const px = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      px[0] = px[1] = px[2] = px[3] = 0;
      fn(x, y, px);
      const i = (y * w + x) * 4;
      data[i] = (clamp01(px[0]) * 255 + 0.5) | 0;
      data[i + 1] = (clamp01(px[1]) * 255 + 0.5) | 0;
      data[i + 2] = (clamp01(px[2]) * 255 + 0.5) | 0;
      data[i + 3] = (clamp01(px[3]) * 255 + 0.5) | 0;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Atlas helper: tile k (row-major from the TOP, as three.quarks UV_TILE expects); fn(k, lx, ly, out), ly = up. */
function atlas(cols, rows, tile, fn) {
  return dataTexture(cols * tile, rows * tile, (x, y, out) => {
    const col = (x / tile) | 0, rowB = (y / tile) | 0;
    const k = (rows - 1 - rowB) * cols + col;
    const lx = (x - col * tile + 0.5) / tile, ly = (y - rowB * tile + 0.5) / tile;
    fn(k, lx, ly, out);
    const e = smooth(0, 0.04, lx) * smooth(1, 0.96, lx) * smooth(0, 0.04, ly) * smooth(1, 0.96, ly);
    out[0] *= e; out[1] *= e; out[2] *= e; out[3] *= e;
  });
}

/** Soft radial glow (white, premultiplied). */
function glowTex() {
  const S = 64;
  return dataTexture(S, S, (x, y, o) => {
    const r = Math.hypot((x + 0.5) / S * 2 - 1, (y + 0.5) / S * 2 - 1);
    const a = Math.pow(clamp01(1 - r), 2.2);
    o[0] = o[1] = o[2] = Math.min(1, a + Math.pow(clamp01(1 - r), 8) * 0.4);
    o[3] = a;
  });
}

/** 2x2 atlas of billowy smoke puffs with soft self-shadowing (light from top-left). */
function puffTex() {
  const T = 128;
  const blobs = [];
  for (let k = 0; k < 4; k++) {
    const rnd = mulberry32(911 + k * 37);
    const list = [[0, 0, 0.5]];
    const n = 6 + ((rnd() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, d = 0.15 + rnd() * 0.3;
      list.push([Math.cos(a) * d, Math.sin(a) * d, 0.22 + rnd() * 0.22]);
    }
    blobs.push(list);
  }
  const dens = (k, x, y) => {
    let s = 0;
    for (const [bx, by, br] of blobs[k]) {
      const d2 = ((x - bx) ** 2 + (y - by) ** 2) / (br * br);
      if (d2 < 1) s += (1 - d2) * (1 - d2);
    }
    s = Math.min(1.2, s);
    return s * (0.45 + 0.8 * fbm(x * 2.6 + k * 5.1, y * 2.6 + k * 1.7, { octaves: 3, seed: 5 + k }));
  };
  return atlas(2, 2, T, (k, lx, ly, o) => {
    const x = lx * 2 - 1, y = ly * 2 - 1;
    const d = dens(k, x, y);
    const a = smooth(0.06, 0.55, d);
    if (a <= 0) return;
    const dl = dens(k, x - 0.1, y + 0.1);
    const lum = 0.7 + 0.3 * clamp01(0.5 + (d - dl) * 2.2);
    o[0] = o[1] = o[2] = lum * a;
    o[3] = a;
  });
}

/** 4x4 flame flipbook: frame 0 = fat young tongue, frame 15 = thin broken wisps. Warm core baked in. */
function fireTex() {
  const T = 128;
  return atlas(4, 4, T, (k, lx, ly, o) => {
    const f = k / 15;
    const x = (lx - 0.5) * 2, y = ly;
    const phase = f * 2.4;
    const n1 = fbm(x * 1.4 + 7.3, y * 2.0 - phase, { octaves: 3, seed: 11 });
    const n2 = fbm(x * 3.2 + 1.7, y * 3.6 - phase * 1.7, { octaves: 3, seed: 23 });
    const W = lerp(0.6, 0.32, f), cy = lerp(0.3, 0.46, f);
    const up = lerp(0.52, 0.5, f), dn = lerp(0.24, 0.16, f);
    const sway = (n1 - 0.5) * 0.7 * clamp01(y - 0.1);
    const dy = y - cy;
    const xx = ((x - sway) / W) * (dy > 0 ? 1 + dy * 2.0 : 1);
    const yy = dy > 0 ? dy / up : dy / dn;
    let d = 1 - Math.sqrt(xx * xx + yy * yy);
    d -= (1 - n2) * lerp(0.25, 0.85, f) * (0.4 + y);
    d *= lerp(1.0, 0.8, f);
    const a = smooth(0.0, 0.32, d);
    if (a <= 0) return;
    const heat = smooth(0.12, 0.65, d);
    o[0] = a;
    o[1] = lerp(0.42, 0.93, heat) * a;
    o[2] = lerp(0.16, 0.78, heat * heat) * a;
    o[3] = a;
  });
}

/** Spark streak for stretched billboards: u = 0 head (bright), u = 1 tail. */
function sparkTex() {
  const W = 64, H = 32;
  return dataTexture(W, H, (x, y, o) => {
    const u = (x + 0.5) / W, v = (y + 0.5) / H;
    const a = smooth(0, 0.1, u) * Math.pow(1 - u, 1.2) * Math.exp(-(((v - 0.5) / 0.2) ** 2));
    o[0] = o[1] = o[2] = Math.min(1, a * 1.3);
    o[3] = a;
  });
}

/** Shock-wave ring: crisp outer front, soft inner falloff, broken up by noise. */
function ringTex() {
  const S = 256;
  return dataTexture(S, S, (x, y, o) => {
    const px = (x + 0.5) / S * 2 - 1, py = (y + 0.5) / S * 2 - 1;
    const r = Math.hypot(px, py);
    if (r > 1) return;
    const ang = Math.atan2(py, px);
    const n = fbm(Math.cos(ang) * 2.5 + 5, Math.sin(ang) * 2.5 + 5, { octaves: 3, seed: 3 });
    const outer = 0.92 - n * 0.06;
    let a = Math.pow(smooth(0.4, outer, r), 2.5) * (1 - smooth(outer, outer + 0.05, r));
    a *= 0.6 + 0.4 * fbm(px * 6, py * 6, { octaves: 2, seed: 9 });
    o[0] = o[1] = o[2] = a;
    o[3] = a;
  });
}

/** 2x2 atlas of irregular debris chunks / pebbles (lit from top-left). */
function chunkTex() {
  const T = 32;
  return atlas(2, 2, T, (k, lx, ly, o) => {
    const x = lx * 2 - 1, y = ly * 2 - 1;
    const r = Math.hypot(x, y), ang = Math.atan2(y, x);
    const edge = 0.5 + 0.28 * fbm(Math.cos(ang) * 1.5 + k * 3, Math.sin(ang) * 1.5 + k * 7, { octaves: 2, seed: 41 + k });
    const a = smooth(edge + 0.05, edge - 0.03, r);
    if (a <= 0) return;
    const lum = 0.5 + 0.5 * clamp01(0.5 + (y - x) * 0.6);
    o[0] = o[1] = o[2] = lum * a;
    o[3] = a;
  });
}

export function makeFxTextures() {
  return { glow: glowTex(), puff: puffTex(), fire: fireTex(), spark: sparkTex(), ring: ringTex(), chunk: chunkTex() };
}
