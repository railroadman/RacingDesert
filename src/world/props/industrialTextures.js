// Procedural canvas textures for industrial props (rust, dark steel, concrete, corrugated sheet,
// hazard stripes, faded paint, wood, tank shells with stencil markings, banded stacks, bricks).
// Every texture is generated once and cached. No external assets.
import * as THREE from 'three';
import { makeCanvasTexture, hexRgb, clamp255 } from '../../gfx/canvasTex.js';
import { PALETTE } from '../../gfx/palette.js';

const cache = new Map();
const once = (key, fn) => {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
};

// ---------- tileable noise with independent X/Y periods ----------
function hash(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, px, py, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
  const y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
  const a = hash(x0, y0, seed), b = hash(x1, y0, seed), c = hash(x0, y1, seed), d = hash(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Fractal noise over normalized (u,v) in [0,1); fx/fy = integer cell counts across the tile (tileable). */
function fbm(u, v, fx, fy, seed, oct = 4) {
  let amp = 0.5, sum = 0, norm = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(u * fx * f, v * fy * f, fx * f, fy * f, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}
const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const mixc = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const grain = (x, y, seed, amp) => 1 + (hash(x, y, seed) - 0.5) * amp;

/** Pixel texture: fn(u, v, x, y) => [r,g,b] (0..255). opts.post(ctx,w,h) draws on top afterwards. */
function pixelTex(w, h, fn, opts = {}) {
  return makeCanvasTexture(w, h, (ctx) => {
    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const c = fn(x / w, y / h, x, y);
        const i = (y * w + x) * 4;
        d[i] = clamp255(c[0]); d[i + 1] = clamp255(c[1]); d[i + 2] = clamp255(c[2]); d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (opts.post) opts.post(ctx, w, h);
  }, opts);
}

/** Render text into an alpha mask (Float32Array w*h, 0..1). */
function textMask(w, h, items) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const it of items) {
    ctx.font = `900 ${it.size}px "Arial Black", Arial, sans-serif`;
    ctx.fillText(it.text, it.x, it.y);
  }
  const src = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = src[i * 4 + 3] / 255;
  return out;
}

const RUST = hexRgb(PALETTE.rust), RUST_L = hexRgb(PALETTE.rustLight), RUST_D = hexRgb(PALETTE.rustDark);

/** Shared rust colour field used by several textures. */
function rustColor(u, v, x, y, seed = 11) {
  const n = fbm(u, v, 4, 4, seed, 5);
  const n2 = fbm(u, v, 8, 8, seed + 12, 3);
  const streak = fbm(u, v, 32, 2, seed + 26, 3);
  let c = mixc(RUST_D, RUST, ss(0.22, 0.55, n));
  c = mixc(c, RUST_L, ss(0.56, 0.8, n) * 0.85);
  c = mixc(c, [104, 84, 70], ss(0.64, 0.74, n2) * 0.4); // remnants of old grey-brown paint
  const k = (0.8 + 0.32 * streak) * grain(x, y, seed, 0.14);
  const pit = hash(x >> 1, y >> 1, seed + 5) > 0.93 ? 0.72 : 1;
  return mul(c, k * pit);
}

// ---------- basic materials ----------
export function rustTexture() {
  return once('rust', () => pixelTex(256, 256, (u, v, x, y) => rustColor(u, v, x, y)));
}

export function steelTexture(hex = PALETTE.steelDark) {
  return once('steel' + hex, () => {
    const base = hexRgb(hex);
    return pixelTex(256, 256, (u, v, x, y) => {
      const n = fbm(u, v, 4, 4, 41, 4);
      const spots = fbm(u, v, 8, 8, 57, 4);
      const streak = fbm(u, v, 32, 2, 63, 3);
      let c = mul(base, 0.86 + 0.28 * n);
      c = mixc(c, mixc(RUST_D, RUST, n), ss(0.6, 0.78, spots) * 0.75);
      return mul(c, (0.9 + 0.16 * streak) * grain(x, y, 7, 0.1));
    });
  });
}

export function concreteTexture() {
  return once('concrete', () => {
    const base = hexRgb(PALETTE.concrete), dark = hexRgb(PALETTE.concreteDark);
    return pixelTex(256, 256, (u, v, x, y) => {
      const n = fbm(u, v, 4, 4, 71, 5);
      const st = fbm(u, v, 3, 3, 83, 4);
      const streak = fbm(u, v, 24, 2, 91, 3);
      let c = mul(base, 0.88 + 0.22 * n);
      c = mixc(c, dark, ss(0.55, 0.75, st) * 0.6);
      c = mul(c, 0.94 + 0.1 * streak);
      const sp = hash(x, y, 13);
      if (sp > 0.97) c = mul(c, 0.8); else if (sp < 0.02) c = mul(c, 1.12);
      return c;
    }, {
      post(ctx, w, h) {
        ctx.strokeStyle = 'rgba(60,45,35,0.45)';
        ctx.lineWidth = 1;
        let s = 5;
        const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
        for (let k = 0; k < 5; k++) {
          let x = r() * w, y = r() * h, a = r() * Math.PI * 2;
          ctx.beginPath(); ctx.moveTo(x, y);
          for (let j = 0; j < 14; j++) { a += (r() - 0.5) * 1.2; x += Math.cos(a) * 5; y += Math.sin(a) * 5; ctx.lineTo(x, y); }
          ctx.stroke();
        }
      },
    });
  });
}

/** Concrete floor with dark oil stains (factory hall). */
export function oilyFloorTexture() {
  return once('oilyFloor', () => {
    const base = hexRgb(PALETTE.concrete), dark = hexRgb(PALETTE.concreteDark), oil = [38, 28, 22];
    return pixelTex(512, 512, (u, v, x, y) => {
      const n = fbm(u, v, 8, 8, 101, 5);
      const st = fbm(u, v, 4, 4, 111, 5);
      const oilN = fbm(u, v, 3, 3, 121, 5);
      let c = mul(base, 0.84 + 0.22 * n);
      c = mixc(c, dark, ss(0.5, 0.72, st) * 0.55);
      c = mixc(c, oil, ss(0.6, 0.7, oilN) * 0.85);
      // slab joints every 1/4 tile
      if (x % 128 < 2 || y % 128 < 2) c = mul(c, 0.7);
      return mul(c, grain(x, y, 17, 0.1));
    });
  });
}

/** Rusty corrugated sheet (ribs run along V). tint = optional faded paint colour of some panels. */
export function corrugatedTexture(tint = null, ribs = 9) {
  return once(`corrug${tint}${ribs}`, () => {
    const paint = tint ? hexRgb(tint) : null;
    return pixelTex(256, 256, (u, v, x, y) => {
      let c = rustColor(u, v, x, y, tint ? 151 : 131);
      if (paint) {
        // large worn patches + rust running down from the top seam (small blobs read as polka dots once tiled)
        const keep = fbm(u, v, 2, 2, 161, 5) + 0.25 * v - 0.3 * fbm(u, v, 24, 1, 165, 3) * (1 - v);
        const p = mul(paint, 0.88 + 0.2 * fbm(u, v, 8, 8, 171, 3));
        c = mixc(c, p, ss(0.2, 0.34, keep));
      }
      const streak = fbm(u, v, 48, 2, 181, 3);
      c = mul(c, 0.86 + 0.24 * streak);
      c = mul(c, 0.9 + 0.12 * Math.cos(u * Math.PI * 2 * ribs)); // baked rib shading
      if (y < 3) c = mul(c, 0.55); // sheet overlap seam
      if (y >= 3 && y < 5 && x % 28 < 2) c = mul(c, 0.5); // rivets on the seam
      return c;
    });
  });
}

/** Tangent-space normal map for corrugated sheet (sine ribs along U). */
export function corrugatedNormal(ribs = 9) {
  return once('corrugN' + ribs, () => pixelTex(256, 8, (u) => {
    const s = Math.cos(u * Math.PI * 2 * ribs) * 0.85;
    const l = Math.hypot(s, 1);
    return [(-s / l * 0.5 + 0.5) * 255, 128, (1 / l * 0.5 + 0.5) * 255];
  }, { srgb: false }));
}

/** Worn yellow/black diagonal hazard stripes. */
export function hazardTexture() {
  return once('hazard', () => {
    const yel = hexRgb(PALETTE.hazardYellow), blk = hexRgb(PALETTE.hazardBlack);
    return pixelTex(128, 128, (u, v, x, y) => {
      const stripe = (((x + y) >> 5) & 1) === 0;
      const n = fbm(u, v, 4, 4, 191, 4);
      const chip = fbm(u, v, 8, 8, 197, 4);
      let c = stripe ? mul(yel, 0.8 + 0.25 * n) : mul(blk, 0.9 + 0.3 * n);
      c = mixc(c, mixc(RUST_D, RUST, n), ss(0.66, 0.76, chip) * 0.85);
      return mul(c, grain(x, y, 19, 0.12));
    });
  });
}

/** Faded, chipped paint with rust showing through. */
export function paintTexture(hex) {
  return once('paint' + hex, () => {
    const base = mixc(hexRgb(hex), [205, 178, 147], 0.14);
    return pixelTex(256, 256, (u, v, x, y) => {
      const n = fbm(u, v, 4, 4, 211, 5);
      const chip = fbm(u, v, 6, 6, 223, 5);
      const streak = fbm(u, v, 40, 2, 229, 3);
      let c = mul(base, 0.88 + 0.2 * n);
      c = mixc(c, mixc(RUST_D, RUST_L, n), ss(0.66, 0.74, chip));
      c = mixc(c, RUST, ss(0.55, 0.85, streak) * 0.3);
      return mul(c, (0.93 + 0.1 * streak) * grain(x, y, 23, 0.08));
    });
  });
}

/** Weathered wood (grain along V). */
export function woodTexture() {
  return once('wood', () => {
    const base = hexRgb(PALETTE.wood), dark = [74, 48, 30], grey = [128, 116, 100];
    return pixelTex(128, 256, (u, v, x, y) => {
      const g = fbm(u, v, 16, 2, 241, 4);
      const lines = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 22 + g * 9);
      let c = mixc(dark, base, 0.45 + 0.55 * lines);
      c = mixc(c, grey, 0.28 + 0.2 * fbm(u, v, 4, 4, 251, 3));
      return mul(c, grain(x, y, 29, 0.1));
    });
  });
}

// ---------- special shells with markings ----------
/**
 * Storage tank shell (CylinderGeometry native UV: u around, canvas top = tank top).
 * Faded cream paint, plate seams, rust streaks, red band, stencilled label.
 */
export function tankShellTexture(label = 'Р-3') {
  return once('tank' + label, () => {
    const w = 1024, h = 256;
    const base = [196, 182, 156], band = [150, 62, 44], ink = [58, 44, 36];
    const mask = textMask(w, h, [
      { text: label, x: w * 0.22, y: h * 0.52, size: 92 },
      { text: 'НЕФТЬ', x: w * 0.22, y: h * 0.78, size: 44 },
      { text: label, x: w * 0.72, y: h * 0.52, size: 92 },
      { text: 'ОГНЕОПАСНО', x: w * 0.72, y: h * 0.78, size: 36 },
    ]);
    return pixelTex(w, h, (u, v, x, y) => {
      const n = fbm(u, v, 16, 4, 301, 5);
      let c = mul(base, 0.86 + 0.2 * n);
      if (v > 0.07 && v < 0.15) c = mixc(c, mul(band, 0.9 + 0.2 * n), 0.85);
      // plate seams
      const sx = x % (w / 18), sy = y % (h / 4);
      if (sx < 2 || sy < 2) c = mul(c, 0.72);
      // rust streaks hanging from seams and top
      const streak = fbm(u, v, 96, 2, 311, 3);
      const fromSeam = Math.exp(-(sy / (h / 4)) * 3.5);
      c = mixc(c, mixc(RUST_D, RUST, n), ss(0.5, 0.8, streak) * (0.25 + 0.6 * fromSeam));
      // rust creeping up from the bottom and blotches
      const blot = fbm(u, v, 12, 3, 321, 5);
      c = mixc(c, mixc(RUST_D, RUST_L, blot), ss(0.62, 0.72, blot + (v - 0.6) * 0.5));
      // label, eroded
      const m = mask[y * w + x] * ss(0.3, 0.55, fbm(u, v, 32, 8, 331, 3)) * 0.8;
      c = mixc(c, ink, m);
      return mul(c, grain(x, y, 31, 0.08));
    });
  });
}

/** Sphere tank shell (SphereGeometry native UV: canvas top = north pole, middle row = equator). */
export function sphereShellTexture() {
  return once('sphere', () => {
    const w = 1024, h = 512;
    const base = [204, 192, 170], ink = [150, 58, 40];
    const mask = textMask(w, h, [
      { text: 'ГАЗ', x: w * 0.25, y: h * 0.44, size: 72 },
      { text: 'ГАЗ', x: w * 0.75, y: h * 0.44, size: 72 },
    ]);
    return pixelTex(w, h, (u, v, x, y) => {
      const n = fbm(u, v, 16, 8, 401, 5);
      let c = mul(base, 0.86 + 0.18 * n);
      if (Math.abs(v - 0.5) < 0.008) c = mul(c, 0.6);
      const streak = fbm(u, v, 96, 2, 411, 3);
      const below = ss(0.48, 0.9, v);
      c = mixc(c, mixc(RUST_D, RUST, n), ss(0.48, 0.78, streak) * (0.15 + 0.7 * below));
      const blot = fbm(u, v, 12, 6, 421, 5);
      c = mixc(c, mixc(RUST_D, RUST_L, blot), ss(0.66, 0.74, blot));
      const m = mask[y * w + x] * ss(0.3, 0.55, fbm(u, v, 32, 16, 431, 3)) * 0.85;
      c = mixc(c, ink, m);
      return mul(c, grain(x, y, 37, 0.08));
    });
  });
}

/** Flare stack: grey lower part, red/white bands on top, sooty tip (canvas top = stack top). */
export function flareBandsTexture() {
  return once('flare', () => {
    const red = [168, 52, 38], white = [214, 204, 186], grey = [120, 112, 102], soot = [30, 26, 24];
    return pixelTex(64, 512, (u, v, x, y) => {
      const n = fbm(u, v, 4, 16, 501, 4);
      let c;
      if (v < 0.46) c = ((v / 0.46 * 7) | 0) % 2 === 0 ? red : white;
      else c = grey;
      c = mul(c, 0.84 + 0.24 * n);
      const streak = fbm(u, v, 16, 4, 511, 3);
      c = mixc(c, mixc(RUST_D, RUST, n), ss(0.55, 0.8, streak) * 0.45);
      c = mixc(c, soot, ss(0.16, 0.0, v + (streak - 0.5) * 0.08));
      return mul(c, grain(x, y, 41, 0.08));
    });
  });
}

/** Industrial brick chimney: bricks, painted red/white bands near the top, soot (canvas top = top). */
export function brickTexture() {
  return once('brick', () => {
    const w = 512, h = 1024, course = 16, brick = 42;
    const bricks = [[142, 70, 48], [163, 87, 58], [116, 56, 42], [150, 80, 56]];
    const mortar = [168, 146, 122], red = [176, 56, 40], white = [222, 210, 192], soot = [26, 22, 20];
    return pixelTex(w, h, (u, v, x, y) => {
      const row = (y / course) | 0;
      const off = (row & 1) * (brick / 2);
      const col = (((x + off) / brick) | 0);
      const inMortar = y % course < 2 || (x + off) % brick < 2;
      let c = inMortar ? mortar : bricks[(hash(col % ((w / brick) | 0), row, 601) * 4) | 0];
      const n = fbm(u, v, 8, 16, 611, 4);
      c = mul(c, 0.86 + 0.24 * n);
      if (v < 0.2) {
        const p = ((v / 0.2 * 5) | 0) % 2 === 0 ? red : white;
        c = mixc(c, mul(p, 0.85 + 0.2 * n), inMortar ? 0.6 : 0.8);
      }
      const streak = fbm(u, v, 48, 4, 621, 3);
      c = mixc(c, soot, ss(0.09, 0.0, v - (streak - 0.5) * 0.1) * 0.95);
      c = mixc(c, soot, ss(0.6, 0.85, streak) * ss(0.4, 0.0, v) * 0.5);
      return mul(c, grain(x, y, 43, 0.1));
    });
  });
}

/** Shipping container side: faded paint, rust at the top/bottom edges (tile = 2.44 m x 2.59 m). */
export function containerTexture(hex) {
  return once('container' + hex, () => {
    const base = mixc(hexRgb(hex), [190, 160, 130], 0.12);
    return pixelTex(256, 256, (u, v, x, y) => {
      const n = fbm(u, v, 4, 4, 701, 5);
      let c = mul(base, 0.86 + 0.22 * n);
      const streak = fbm(u, v, 36, 2, 711, 3);
      const edge = Math.max(ss(0.2, 0.0, v), ss(0.86, 1.0, v));
      c = mixc(c, mixc(RUST_D, RUST, n), Math.min(1, ss(0.42, 0.75, streak) * edge * 1.4));
      const chip = fbm(u, v, 8, 8, 721, 4);
      c = mixc(c, mixc(RUST_D, RUST_L, n), ss(0.7, 0.78, chip));
      c = mul(c, 0.92 + 0.1 * Math.cos(u * Math.PI * 2 * 9));
      return mul(c, grain(x, y, 47, 0.08));
    });
  });
}

/** Soft dark oil stain decal (alpha). */
export function oilStainTexture() {
  return once('oilStain', () => {
    const tex = makeCanvasTexture(128, 128, (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const d = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = x / w - 0.5, v = y / h - 0.5;
          const r = Math.hypot(u, v) * 2;
          const n = fbm(x / w, y / h, 4, 4, 801, 4);
          const a = ss(1.0, 0.45, r + (n - 0.5) * 0.7) * (0.55 + 0.35 * n);
          const i = (y * w + x) * 4;
          d[i] = 22; d[i + 1] = 16; d[i + 2] = 12; d[i + 3] = clamp255(a * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  });
}
