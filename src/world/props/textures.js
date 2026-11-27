// Tileable procedural canvas textures: road surfaces, terrain sand, cliff rock, start-line checker (SPEC §2.2, §7).
// Everything is generated lazily once and cached: repeated calls return the SAME THREE.Texture instances.
//
// UV convention: build geometry UVs in METRES (1 UV unit = 1 m). Each texture comes with `repeat` already
// set to 1/tileSize, so it maps correctly out of the box (do not change repeat on the shared instance;
// clone() the texture if a different scale is needed — clones share the GPU upload):
//   road dirt      tile 8 m  repeat 1/8  — ruts/streaks run along V: map U across the road, V along it
//   road concrete  tile 8 m  repeat 1/8  — 2x2 slabs of 4x4 m, seams at multiples of 4 m in U and V
//   shoulder       tile 4 m  repeat 1/4
//   sand           tile 6 m  repeat 1/6  — coloured (mean ≈ PALETTE.sand); multiply only with near-white vertex colours
//   rock           tile 8 m  repeat 1/8  — near-neutral grey (0.7..1.0), strata run along U: map V to world height
//   checker        repeat 1, covers the whole quad: `cols` cells along U, `rows` cells along V
import * as THREE from 'three';
import { mulberry32 } from '../../gfx/canvasTex.js';
import { PALETTE } from '../../gfx/palette.js';

const TAU = Math.PI * 2;
const cache = new Map();
const cached = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

// ---------------------------------------------------------------- noise helpers (exported for props)

/** Integer hash -> [0,1). */
export function hashi(x, y, s = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py;
  const x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const a = hashi(x0, y0, s), b = hashi(x1, y0, s), c = hashi(x0, y1, s), d = hashi(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Tileable fbm on the unit square (u,v in [0,1)), integer base frequencies fx, fy. ~[0,1]. */
export function tileFbm(u, v, fx, fy, octaves = 4, seed = 0) {
  let amp = 0.5, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(u * fx, v * fy, fx, fy, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

/** Tileable Voronoi edge distance (F2 - F1, in cell units) with n cells per tile. */
function cellEdge(u, v, n, seed) {
  const x = u * n, y = v * n;
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const wx = ((cx % n) + n) % n, wy = ((cy % n) + n) % n;
      const dx = cx + hashi(wx, wy, seed) - x, dy = cy + hashi(wx, wy, seed + 7) - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
  }
  return f2 - f1;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function srgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// ---------------------------------------------------------------- canvas plumbing

function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Surface buffers: colour (sRGB 0..1), height, roughness. */
function surface(w, h) {
  return { w, h, r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h), hgt: new Float32Array(w * h), rough: new Float32Array(w * h) };
}

function colorCanvas(S) {
  const c = newCanvas(S.w, S.h), ctx = c.getContext('2d');
  const img = ctx.createImageData(S.w, S.h), d = img.data;
  for (let i = 0, n = S.w * S.h; i < n; i++) {
    d[i * 4] = clamp01(S.r[i]) * 255;
    d[i * 4 + 1] = clamp01(S.g[i]) * 255;
    d[i * 4 + 2] = clamp01(S.b[i]) * 255;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function grayCanvas(w, h, arr) {
  const c = newCanvas(w, h), ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h), d = img.data;
  for (let i = 0, n = w * h; i < n; i++) {
    const v = clamp01(arr[i]) * 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Tangent-space normal map from a wrapped height field (OpenGL convention, works with flipY). */
function normalCanvas(w, h, H, strength) {
  const c = newCanvas(w, h), ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h), d = img.data;
  for (let y = 0; y < h; y++) {
    const yu = ((y - 1 + h) % h) * w, yd = ((y + 1) % h) * w, row = y * w;
    for (let x = 0; x < w; x++) {
      const xl = (x - 1 + w) % w, xr = (x + 1) % w;
      const dx = (H[row + xr] - H[row + xl]) * strength;
      const dy = (H[yd + x] - H[yu + x]) * strength;
      let nx = -dx, ny = dy, nz = 1;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= l; ny *= l; nz *= l;
      const i = (row + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function toTexture(canvas, { srgb: isColor = true, tile = 1 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / tile, 1 / tile);
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Stamp small round stones (sun from upper-left) into a surface, wrapping at the edges. */
function stampStones(S, rnd, count, { rMin, rMax, tones, height = 0.5, shadow = 0.25 }) {
  const { w, h } = S;
  for (let n = 0; n < count; n++) {
    const cx = rnd() * w, cy = rnd() * h;
    const r = rMin + Math.pow(rnd(), 2.2) * (rMax - rMin);
    const tone = tones[(rnd() * tones.length) | 0];
    const k = 0.85 + rnd() * 0.3;
    const R = Math.ceil(r + 2);
    for (let oy = -R; oy <= R; oy++) {
      for (let ox = -R; ox <= R; ox++) {
        const px = Math.floor(cx) + ox, py = Math.floor(cy) + oy;
        const dx = px + 0.5 - cx, dy = py + 0.5 - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        const i = (((py % h) + h) % h) * w + (((px % w) + w) % w);
        if (d <= r) {
          const a = Math.min(1, (r - d) * 1.5);
          const lit = 1 + 0.35 * (-(dx + dy) / (r * 1.6));
          S.r[i] += (tone[0] * k * lit - S.r[i]) * a;
          S.g[i] += (tone[1] * k * lit - S.g[i]) * a;
          S.b[i] += (tone[2] * k * lit - S.b[i]) * a;
          S.hgt[i] += Math.sqrt(1 - (d * d) / (r * r)) * height * a;
          S.rough[i] -= 0.08 * a;
        } else {
          // soft contact shadow towards lower-right (sun from NW)
          const sx = dx - r * 0.35, sy = dy - r * 0.35;
          const sd = Math.sqrt(sx * sx + sy * sy);
          if (sd < r * 1.05 && dx + dy > 0) {
            const s = shadow * (1 - sd / (r * 1.05));
            S.r[i] *= 1 - s; S.g[i] *= 1 - s; S.b[i] *= 1 - s;
          }
        }
      }
    }
  }
}

/** Random-walk cracks drawn into a wrapped mask (R channel 0..1). */
function crackMask(N, rnd, count, { width = 2, starts = null } = {}) {
  const c = newCanvas(N, N), ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, N, N);
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const walk = (x, y, ang, steps, wdt) => {
    const pts = [[x, y]];
    for (let i = 0; i < steps; i++) {
      ang += (rnd() - 0.5) * 0.4; // fairly straight: strong jitter + frequent forks read as twigs
      const st = 4 + rnd() * 7;
      x += Math.cos(ang) * st;
      y += Math.sin(ang) * st;
      pts.push([x, y]);
      if (steps > 6 && rnd() < 0.025) walk(x, y, ang + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.5), (steps * 0.35) | 0, wdt * 0.7);
    }
    ctx.lineWidth = wdt;
    for (const ox of [-N, 0, N]) {
      for (const oy of [-N, 0, N]) {
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(px + ox, py + oy) : ctx.moveTo(px + ox, py + oy)));
        ctx.stroke();
      }
    }
  };
  for (let i = 0; i < count; i++) {
    const s = starts ? starts(rnd) : [rnd() * N, rnd() * N, rnd() * TAU];
    walk(s[0], s[1], s[2], 10 + ((rnd() * 22) | 0), width * (0.7 + rnd() * 0.6));
  }
  const d = ctx.getImageData(0, 0, N, N).data;
  const m = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) m[i] = d[i * 4] / 255;
  return m;
}

// ---------------------------------------------------------------- road: packed dirt (8 m tile)

function buildDirt() {
  const N = 512, T = 8;
  const S = surface(N, N);
  const rnd = mulberry32(1013);
  // paler, less saturated than the sand so the road reads against the desert (race3.png)
  const base = srgb('#bc9c7c'), red = srgb('#a8785c'), pale = srgb('#d4b898');
  const ruts = [2.05, 3.9];
  for (let y = 0; y < N; y++) {
    const v = y / N;
    const wob = 0.16 * Math.sin(TAU * v + 1.3) + 0.07 * Math.sin(TAU * 3 * v + 0.4);
    for (let x = 0; x < N; x++) {
      const u = x / N, mx = u * T, i = y * N + x;
      const n1 = tileFbm(u, v, 4, 4, 5, 11);
      const n2 = tileFbm(u, v, 16, 16, 3, 23);
      const st = tileFbm(u, v, 64, 4, 3, 37);
      const gr = hashi(x, y, 7);
      let rut = 0, berm = 0;
      for (const c of ruts) {
        const d = mx - c - wob;
        rut += Math.exp(-((d / 0.3) ** 2));
        berm += Math.exp(-(((Math.abs(d) - 0.55) / 0.14) ** 2));
      }
      const crackMaskV = smooth(0.57, 0.7, n1);
      const crack = (1 - smooth(0.0, 0.07, cellEdge(u, v, 12, 51))) * crackMaskV;
      let k = 0.84 + 0.26 * n1 + 0.12 * (n2 - 0.5) + 0.07 * (st - 0.5) + 0.07 * (gr - 0.5);
      k *= 1 - 0.15 * rut + 0.06 * berm - 0.25 * crack;
      const redMix = clamp01((0.52 - n1) * 1.3) * 0.55;
      const paleMix = clamp01((n2 - 0.58) * 2.2) * 0.35 + berm * 0.12;
      const bw = 1 - redMix - paleMix;
      S.r[i] = (base[0] * bw + red[0] * redMix + pale[0] * paleMix) * k;
      S.g[i] = (base[1] * bw + red[1] * redMix + pale[1] * paleMix) * k;
      S.b[i] = (base[2] * bw + red[2] * redMix + pale[2] * paleMix) * k;
      S.hgt[i] = n1 * 0.6 + n2 * 0.4 + st * 0.25 - rut * 0.35 + berm * 0.18 - crack * 0.5 + gr * 0.08;
      S.rough[i] = 0.93 - 0.1 * rut + 0.05 * gr + 0.04 * crack;
    }
  }
  stampStones(S, rnd, 1500, {
    rMin: 0.8, rMax: 3.6, height: 0.6,
    tones: [srgb('#6e4a36'), srgb('#5a3a2a'), srgb('#c9a585'), srgb('#8d6a52'), srgb('#7a5644'), srgb('#3e2a20')],
  });
  return {
    map: toTexture(colorCanvas(S), { tile: T }),
    roughnessMap: toTexture(grayCanvas(N, N, S.rough), { srgb: false, tile: T }),
    normalMap: toTexture(normalCanvas(N, N, S.hgt, 2.2), { srgb: false, tile: T }),
  };
}

// ---------------------------------------------------------------- road: concrete deck slabs (8 m tile, 4 m slabs)

function buildConcrete() {
  const N = 512, T = 8, SL = 256;
  const S = surface(N, N);
  const rnd = mulberry32(2027);
  const cracks = crackMask(N, rnd, 8, {
    width: 1.8,
    // most cracks start at a seam or slab corner and run into the slab
    starts: (r) => {
      const along = r() * N, side = r() < 0.5;
      const at = (r() < 0.5 ? 0 : SL) + (r() - 0.5) * 6;
      return side ? [along, at, (r() < 0.5 ? 1 : -1) * Math.PI / 2 + (r() - 0.5)] : [at, along, (r() < 0.5 ? 0 : Math.PI) + (r() - 0.5)];
    },
  });
  // spalls: small irregular chips along seams
  const sp = newCanvas(N, N), sctx = sp.getContext('2d');
  sctx.fillStyle = '#000';
  sctx.fillRect(0, 0, N, N);
  sctx.fillStyle = '#fff';
  for (let i = 0; i < 26; i++) {
    const onX = rnd() < 0.5;
    const a = rnd() * N, b = (rnd() < 0.5 ? 0 : SL);
    const cx = onX ? a : b, cy = onX ? b : a;
    const r = 3 + rnd() * 9;
    for (const ox of [-N, 0, N]) {
      for (const oy of [-N, 0, N]) {
        sctx.beginPath();
        for (let k = 0; k < 7; k++) {
          const ang = (k / 7) * TAU, rr = r * (0.5 + rnd() * 0.6);
          const px = cx + ox + Math.cos(ang) * rr * (onX ? 1.6 : 0.8), py = cy + oy + Math.sin(ang) * rr * (onX ? 0.8 : 1.6);
          k ? sctx.lineTo(px, py) : sctx.moveTo(px, py);
        }
        sctx.fill();
      }
    }
  }
  const spd = sctx.getImageData(0, 0, N, N).data;
  const base = srgb('#a99d90'), seamC = srgb('#4d4038'), oil = srgb('#5e5148');
  const tireBands = [1.6, 2.5, 5.3, 6.4];
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, i = y * N + x;
      const sx = x >> 8, sy = y >> 8, lx = x & 255, ly = y & 255;
      const dEdge = Math.min(lx, 255 - lx, ly, 255 - ly) + 0.5;
      const seamW = 1.6 + 1.6 * vnoise(u * 64, v * 64, 64, 64, 91);
      const seam = 1 - smooth(seamW - 0.8, seamW + 0.8, dEdge);
      const bevel = smooth(seamW, seamW + 6, dEdge);
      const slabTone = 0.92 + 0.13 * hashi(sx, sy, 3);
      const n1 = tileFbm(u, v, 3, 3, 4, 61);
      const n2 = tileFbm(u, v, 24, 24, 3, 71);
      const gr = hashi(x, y, 13);
      const pore = gr > 0.991 ? 1 : 0;
      const stain = smooth(0.56, 0.8, n1);
      let tm = 0;
      const mx = u * T;
      for (const c of tireBands) tm += Math.exp(-(((mx - c) / 0.2) ** 2));
      tm *= smooth(0.35, 0.7, tileFbm(u, v, 1, 3, 2, 81));
      const crack = cracks[i];
      const spall = spd[i * 4] / 255;
      let k = slabTone * (0.88 + 0.18 * n2 + 0.09 * (gr - 0.5));
      k *= (1 - 0.1 * tm) * (1 - 0.35 * crack) * (1 - 0.35 * pore) * (0.88 + 0.12 * bevel) * (1 - 0.25 * spall);
      const oilMix = stain * 0.28; // stronger stains repeat as a visible 8 m grid
      let r = (base[0] * (1 - oilMix) + oil[0] * oilMix) * k;
      let g = (base[1] * (1 - oilMix) + oil[1] * oilMix) * k;
      let b = (base[2] * (1 - oilMix) + oil[2] * oilMix) * k;
      // warm dust settles along seams
      const dust = (1 - bevel) * 0.25 * (1 - seam);
      r += (0.72 - r) * dust; g += (0.56 - g) * dust; b += (0.44 - b) * dust;
      S.r[i] = r + (seamC[0] - r) * seam;
      S.g[i] = g + (seamC[1] - g) * seam;
      S.b[i] = b + (seamC[2] - b) * seam;
      S.hgt[i] = 0.6 + 0.25 * n2 + 0.06 * gr - seam * 0.9 - crack * 0.5 - pore * 0.3 - (1 - bevel) * 0.2 - spall * 0.45;
      S.rough[i] = 0.86 + 0.06 * gr - 0.16 * stain + 0.08 * seam + 0.05 * spall;
    }
  }
  return {
    map: toTexture(colorCanvas(S), { tile: T }),
    roughnessMap: toTexture(grayCanvas(N, N, S.rough), { srgb: false, tile: T }),
    normalMap: toTexture(normalCanvas(N, N, S.hgt, 1.8), { srgb: false, tile: T }),
  };
}

// ---------------------------------------------------------------- shoulder: darker sand + gravel (4 m tile)

function buildShoulder() {
  const N = 256, T = 4;
  const S = surface(N, N);
  const rnd = mulberry32(3041);
  const base = srgb('#a56d48'), dark = srgb('#8a5638');
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N, i = y * N + x;
      const n1 = tileFbm(u, v, 4, 4, 4, 17), n2 = tileFbm(u, v, 16, 16, 2, 29);
      const gr = hashi(x, y, 5);
      const m = clamp01((0.55 - n1) * 1.5) * 0.6;
      const k = 0.86 + 0.22 * n1 + 0.1 * (n2 - 0.5) + 0.1 * (gr - 0.5);
      S.r[i] = (base[0] * (1 - m) + dark[0] * m) * k;
      S.g[i] = (base[1] * (1 - m) + dark[1] * m) * k;
      S.b[i] = (base[2] * (1 - m) + dark[2] * m) * k;
    }
  }
  stampStones(S, rnd, 1100, {
    rMin: 0.6, rMax: 2.6, height: 0.4, shadow: 0.3,
    tones: [srgb('#7a6658'), srgb('#5e4a3e'), srgb('#9a8270'), srgb('#6e4430'), srgb('#c4a080'), srgb('#3a2c24')],
  });
  return { map: toTexture(colorCanvas(S), { tile: T }) };
}

/** Road surface textures. See file header for repeat/orientation guidance. */
export function getRoadTextures() {
  return cached('road', () => ({ dirt: buildDirt(), concrete: buildConcrete(), shoulder: buildShoulder() }));
}

/** Terrain sand (6 m tile), coloured, subtle wind ripples + dark specks. */
export function getSandTexture() {
  return cached('sand', () => {
    const N = 512, T = 6;
    const S = surface(N, N);
    const rnd = mulberry32(4093);
    const base = srgb(PALETTE.sand), deep = srgb('#b0623a');
    // slightly desaturate the palette sand so the warm sun does not over-saturate it
    const lum = base[0] * 0.3 + base[1] * 0.59 + base[2] * 0.11;
    for (let c = 0; c < 3; c++) base[c] = base[c] * 0.86 + lum * 0.14;
    for (let y = 0; y < N; y++) {
      const v = y / N;
      for (let x = 0; x < N; x++) {
        const u = x / N, i = y * N + x;
        const n1 = tileFbm(u, v, 3, 3, 4, 41);
        const warp = tileFbm(u, v, 2, 2, 3, 43);
        const ph = TAU * (3 * u + 7 * v) + warp * 7;
        const rip = Math.pow(Math.sin(ph) * 0.5 + 0.5, 3);
        const gr = hashi(x, y, 19);
        const m = clamp01((0.5 - n1) * 1.2) * 0.4;
        const k = 0.93 + 0.1 * n1 + 0.05 * rip + 0.08 * (gr - 0.5);
        S.r[i] = (base[0] * (1 - m) + deep[0] * m) * k;
        S.g[i] = (base[1] * (1 - m) + deep[1] * m) * k;
        S.b[i] = (base[2] * (1 - m) + deep[2] * m) * k;
      }
    }
    stampStones(S, rnd, 260, { rMin: 0.7, rMax: 2.2, height: 0.3, shadow: 0.2, tones: [srgb('#6a3c26'), srgb('#4e2c1c'), srgb('#8a5a40')] });
    stampStones(S, rnd, 500, { rMin: 0.5, rMax: 1.1, height: 0.1, shadow: 0, tones: [srgb('#e2b08a'), srgb('#d89c70')] });
    return toTexture(colorCanvas(S), { tile: T });
  });
}

/** Neutral cliff rock detail (8 m tile) for use with vertex colours: horizontal strata + grain. */
export function getRockTexture() {
  return cached('rock', () => {
    const N = 256, T = 8;
    const S = surface(N, N);
    for (let y = 0; y < N; y++) {
      const v = y / N;
      for (let x = 0; x < N; x++) {
        const u = x / N, i = y * N + x;
        const warp = tileFbm(u, v, 2, 2, 3, 53);
        const t = v * 7 + warp * 0.9;
        const band = Math.floor(t);
        const f = t - band;
        const layer = 0.9 + 0.12 * (hashi(((band % 7) + 7) % 7, 0, 57) - 0.5);
        const groove = 1 - 0.14 * Math.exp(-((f / 0.06) ** 2)) - 0.14 * Math.exp(-(((1 - f) / 0.06) ** 2));
        const n = tileFbm(u, v, 8, 8, 4, 59);
        const fine = tileFbm(u, v, 32, 32, 2, 61);
        const gr = hashi(x, y, 23);
        const k = layer * groove * (0.86 + 0.16 * n + 0.08 * (fine - 0.5) + 0.06 * (gr - 0.5));
        S.r[i] = k;
        S.g[i] = k * 0.975;
        S.b[i] = k * 0.95;
      }
    }
    return toTexture(colorCanvas(S), { tile: T });
  });
}

/** Weathered black/white checker (start line). Covers the whole quad (repeat 1). */
export function makeCheckerTexture(cols = 8, rows = 2) {
  cols = Math.max(1, cols | 0);
  rows = Math.max(1, rows | 0);
  return cached(`checker:${cols}x${rows}`, () => {
    const cell = Math.max(8, Math.min(32, Math.floor(2048 / Math.max(cols, rows))));
    const w = cols * cell, h = rows * cell;
    const S = surface(w, h);
    const white = srgb('#e6dfd2'), black = srgb('#1f1c1a'), dust = srgb('#9a7458');
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const on = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) === 0;
        const c = on ? white : black;
        const u = x / w, v = y / h;
        const n = tileFbm(u, v, Math.max(2, cols >> 1), Math.max(2, rows >> 1), 4, 71);
        const fine = tileFbm(u, v, cols * 2, rows * 2, 2, 73);
        const gr = hashi(x, y, 29);
        const dm = clamp01(smooth(0.45, 0.8, n) * 0.45 + (fine - 0.5) * 0.15 + (gr - 0.5) * 0.06);
        const k = 0.94 + 0.08 * (gr - 0.5);
        S.r[i] = (c[0] + (dust[0] - c[0]) * dm) * k;
        S.g[i] = (c[1] + (dust[1] - c[1]) * dm) * k;
        S.b[i] = (c[2] + (dust[2] - c[2]) * dm) * k;
      }
    }
    // tyre smudges across the line
    const rnd = mulberry32(cols * 131 + rows);
    const canvas = colorCanvas(S), ctx = canvas.getContext('2d');
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = '#1a1512';
    for (let k = 0; k < 5; k++) {
      ctx.lineWidth = cell * (0.25 + rnd() * 0.35);
      const x = rnd() * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + (rnd() - 0.5) * cell, h * 0.3, x + (rnd() - 0.5) * cell, h * 0.7, x + (rnd() - 0.5) * cell * 2, h);
      ctx.stroke();
    }
    const t = toTexture(canvas, { tile: 1 });
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}
