// Procedural car textures (cached, shared between car instances). See SPEC.md §2.4.
import * as THREE from 'three';
import { makeCanvasTexture, fillPixels, fbm, hexRgb, clamp255, mulberry32 } from '../gfx/canvasTex.js';
import { PALETTE } from '../gfx/palette.js';

const cache = new Map();
function cached(key, fn) {
  let t = cache.get(key);
  if (!t) { t = fn(); cache.set(key, t); }
  return t;
}
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Draw fn at (x,y) and its 8 wrapped copies so the texture stays tileable. */
function wrap(w, h, x, y, fn) {
  for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) fn(x + dx, y + dy);
}

/** Tileable noise sampler: cells = lattice cells across the texture. */
function nz(w, x, y, cells, octaves, seed) {
  return fbm((x / w) * cells, (y / w) * cells, { octaves, seed, period: cells });
}

/** Faded, chipped, rusty paint. Canvas down = world down (v = world y on sides). */
export function paintTexture(hex, seed = 1, size = 512) {
  return cached(`paint:${hex}:${seed}:${size}`, () => {
    const base = hexRgb(hex);
    const rust = hexRgb(PALETTE.rust), rustL = hexRgb(PALETTE.rustLight), rustD = hexRgb(PALETTE.rustDark);
    const grey = (base[0] + base[1] + base[2]) / 3;
    const pale = [lerp(base[0], grey, 0.5) * 0.6 + 235 * 0.4, lerp(base[1], grey, 0.5) * 0.6 + 225 * 0.4, lerp(base[2], grey, 0.5) * 0.6 + 205 * 0.4];
    return makeCanvasTexture(size, size, (ctx, w, h) => {
      fillPixels(ctx, w, h, (x, y) => {
        const fade = nz(w, x, y, 4, 3, seed + 1);
        const mott = nz(w, x, y, 16, 3, seed + 2);
        const rr = nz(w, x, y, 12, 5, seed + 3);
        const fine = nz(w, x, y, 64, 2, seed + 4);
        let c = mix3(base, pale, sstep(0.35, 0.75, fade) * 0.55);
        const k = 0.86 + mott * 0.22 + (Math.random() - 0.5) * 0.05;
        c = [c[0] * k, c[1] * k, c[2] * k];
        // bubbling paint ring around rust
        const ring = sstep(0.665, 0.7, rr);
        c = mix3(c, [c[0] * 0.7, c[1] * 0.6, c[2] * 0.52], ring * 0.6);
        const rk = sstep(0.7, 0.722, rr);
        if (rk > 0) {
          let rc = fine > 0.55 ? mix3(rust, rustL, sstep(0.55, 0.75, fine)) : mix3(rustD, rust, sstep(0.3, 0.55, fine));
          rc = mix3(rc, rustD, sstep(0.68, 0.76, rr) * 0.4);
          c = mix3(c, rc, rk);
        }
        return [clamp255(c[0]), clamp255(c[1]), clamp255(c[2])];
      });
      const rnd = mulberry32(seed * 7919 + 13);
      const css = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
      // rust drips running down
      for (let i = 0; i < 18; i++) {
        const x = rnd() * w, y = rnd() * h, len = 20 + rnd() * 110, lw = 1 + rnd() * 3.5;
        wrap(w, h, x, y, (px, py) => {
          const g = ctx.createLinearGradient(px, py, px, py + len);
          g.addColorStop(0, css(rust, 0.45)); g.addColorStop(1, css(rust, 0));
          ctx.fillStyle = g; ctx.fillRect(px, py, lw, len);
        });
      }
      // scratches (bright primer / bare metal)
      ctx.lineCap = 'round';
      for (let i = 0; i < 70; i++) {
        const x = rnd() * w, y = rnd() * h, a = (rnd() - 0.5) * 1.2 + (rnd() < 0.5 ? 0 : Math.PI), len = 8 + rnd() * 55;
        const light = rnd() < 0.6;
        ctx.strokeStyle = light ? 'rgba(214,204,186,0.45)' : css(rustD, 0.55);
        ctx.lineWidth = 0.8 + rnd() * 1.2;
        wrap(w, h, x, y, (px, py) => {
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); ctx.stroke();
        });
      }
      // paint chips
      for (let i = 0; i < 70; i++) {
        const x = rnd() * w, y = rnd() * h, r = 1 + rnd() * 2.5;
        const t = rnd();
        ctx.fillStyle = t < 0.5 ? css(rustD, 0.85) : t < 0.8 ? css(rust, 0.8) : 'rgba(190,180,160,0.7)';
        wrap(w, h, x, y, (px, py) => { ctx.beginPath(); ctx.ellipse(px, py, r, r * (0.5 + rnd() * 0.6), rnd() * 3, 0, Math.PI * 2); ctx.fill(); });
      }
    });
  });
}

/** Rusty steel for cage tubes, bumpers, guns (tinted per part via vertex colours). */
export function metalTexture() {
  return cached('metal', () => {
    const steel = hexRgb(PALETTE.steel), rust = hexRgb(PALETTE.rust), rustL = hexRgb(PALETTE.rustLight), rustD = hexRgb(PALETTE.rustDark);
    return makeCanvasTexture(256, 256, (ctx, w, h) => {
      fillPixels(ctx, w, h, (x, y) => {
        const a = nz(w, x, y, 8, 4, 41), b = nz(w, x, y, 32, 3, 42);
        let c = mix3(steel, rust, sstep(0.28, 0.5, a));
        c = mix3(c, rustL, sstep(0.5, 0.75, b) * 0.75);
        c = mix3(c, rustD, sstep(0.62, 0.75, a) * 0.5);
        const k = 0.85 + Math.random() * 0.2;
        return [clamp255(c[0] * k), clamp255(c[1] * k), clamp255(c[2] * k)];
      });
    });
  });
}

/** Dusty rubber. */
export function tireTexture() {
  return cached('tire', () => {
    const rub = hexRgb(PALETTE.tire), dust = [118, 84, 60];
    return makeCanvasTexture(128, 128, (ctx, w, h) => {
      fillPixels(ctx, w, h, (x, y) => {
        const a = nz(w, x, y, 8, 3, 51);
        const c = mix3(rub, dust, sstep(0.4, 0.75, a) * 0.45 + Math.random() * 0.05);
        return [clamp255(c[0]), clamp255(c[1]), clamp255(c[2])];
      });
    });
  });
}

/** Dark dusty glass. */
export function glassTexture() {
  return cached('glass', () => makeCanvasTexture(128, 128, (ctx, w, h) => {
    fillPixels(ctx, w, h, (x, y) => {
      const a = nz(w, x, y, 4, 3, 61);
      const c = mix3([30, 38, 42], [120, 92, 70], sstep(0.45, 0.8, a) * 0.5);
      return [clamp255(c[0]), clamp255(c[1]), clamp255(c[2])];
    });
  }));
}

/** 8-cell colour atlas used with constant UVs: lamps + small solid-colour props. */
export const ATLAS = { head: 0, tail: 1, amber: 2, yellow: 3, lensOff: 4, black: 5, white: 6, blue: 7 };
const ATLAS_COLORS = ['#fff1cf', '#ff2a18', '#ffa22a', '#d8a21c', '#2a2522', '#16130f', '#d8d0c4', '#3b6f8f'];
const ATLAS_EMIT = ['#ffe2a8', '#ff2010', '#ff9020', '#000000', '#000000', '#000000', '#000000', '#000000'];
function atlasTex(colors, key) {
  return cached(key, () => {
    const t = makeCanvasTexture(64, 8, (ctx) => {
      colors.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(i * 8, 0, 8, 8); });
    }, { mipmaps: false });
    t.minFilter = t.magFilter = THREE.NearestFilter;
    return t;
  });
}
export const atlasTexture = () => atlasTex(ATLAS_COLORS, 'atlas');
export const atlasEmissiveTexture = () => atlasTex(ATLAS_EMIT, 'atlasE');
