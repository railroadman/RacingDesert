// "The track remembers the race" (SPEC.md §11): a never-cleared render target holding skid marks,
// craters, soot, oil and bullet marks, sampled by ground materials via onBeforeCompile.
import * as THREE from 'three';
import { makeCanvasTexture, mulberry32, fbm } from '../gfx/canvasTex.js';

export const STAMP = { SKID: 0, CRATER: 1, SCORCH: 2, OIL: 3 };
const MAX = 1024;

function buildAtlas() {
  // 2x2 atlas, 256 px cells: [skid, crater; scorch, oil]. RGB = tint, A = coverage.
  return makeCanvasTexture(512, 512, (ctx) => {
    const img = ctx.createImageData(512, 512);
    const d = img.data;
    const rnd = mulberry32(7);
    const speck = new Float32Array(256 * 256);
    for (let i = 0; i < speck.length; i++) speck[i] = rnd();
    for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 2; cx++) {
      const type = cy * 2 + cx;
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const u = x / 255 * 2 - 1, v = y / 255 * 2 - 1;
        const r = Math.hypot(u, v), ang = Math.atan2(v, u);
        const n = fbm(x / 22 + type * 9, y / 22, { octaves: 3, seed: 11 + type });
        let a = 0, c = [0, 0, 0];
        if (type === 0) { // skid: soft edges across the width (u), tread noise
          a = Math.max(0, 1 - Math.abs(u) ** 4) * (0.75 + 0.25 * n);
          c = [8, 7, 6];
        } else if (type === 1) { // crater: black core, charred ring, ragged rim, debris speckles
          const edge = 0.82 + 0.16 * (fbm(Math.cos(ang) * 3 + 5, Math.sin(ang) * 3 + 5, { octaves: 3, seed: 3 }) - 0.5) * 2;
          const k = r / edge;
          a = k < 1 ? 0.95 - 0.35 * Math.max(0, k - 0.6) / 0.4 : Math.max(0, 1 - (k - 1) / 0.25) * 0.5;
          a *= 0.85 + 0.15 * n;
          if (k > 1 && speck[y * 256 + x] > 0.93) a = 0.9;
          const t = Math.min(1, k);
          c = [10 + 40 * t * n, 8 + 22 * t * n, 6 + 12 * t * n];
        } else if (type === 2) { // scorch splat with radial streaks
          const streak = 0.65 + 0.35 * fbm(Math.cos(ang) * 6 + 2, Math.sin(ang) * 6 + 2, { octaves: 2, seed: 5 });
          const k = r / streak;
          const fine = fbm(x / 6 + 40, y / 6, { octaves: 2, seed: 21 }); // break up the smooth blob
          a = Math.max(0, 1 - k ** 1.6) * (0.5 + 0.25 * n + 0.4 * fine);
          if (k > 0.8 && k < 1.5 && speck[y * 256 + x] > 0.95) a = Math.max(a, 0.75); // soot flecks
          c = [14 + 18 * fine, 11 + 11 * fine, 9 + 6 * fine];
        } else { // oil: irregular blob, very dark brown
          const k = r / (0.65 + 0.3 * n);
          a = k < 1 ? 0.9 - 0.2 * k : 0;
          c = [6, 5, 4];
        }
        const i = ((cy * 256 + y) * 512 + cx * 256 + x) * 4;
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = Math.max(0, Math.min(255, a * 255));
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false, mipmaps: false });
}

export class TrackMemory {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {{minX:number,minZ:number,maxX:number,maxZ:number}} bounds world XZ area covered
   */
  constructor(renderer, bounds, size = 4096) {
    this.renderer = renderer;
    const pad = 30;
    this.minX = bounds.minX - pad; this.minZ = bounds.minZ - pad;
    this.sx = bounds.maxX - bounds.minX + pad * 2; this.sz = bounds.maxZ - bounds.minZ + pad * 2;
    const max = renderer.capabilities.maxTextureSize;
    size = Math.min(size, max);
    this.rt = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.texture = this.rt.texture;
    this.bounds = new THREE.Vector4(this.minX, this.minZ, this.sx, this.sz);

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geo.setIndex([0, 2, 1, 0, 3, 2]);
    this.aXform = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); // x, z, rot, type
    this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2);  // width (local x), length (local z)
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    for (const a of [this.aXform, this.aSize, this.aColor]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aXform', this.aXform);
    geo.setAttribute('aSize', this.aSize);
    geo.setAttribute('aColor', this.aColor);
    geo.instanceCount = 0;
    this.geo = geo;

    const mat = new THREE.ShaderMaterial({
      uniforms: { uAtlas: { value: buildAtlas() }, uBounds: { value: this.bounds } },
      vertexShader: /* glsl */`
        attribute vec4 aXform; attribute vec2 aSize; attribute vec4 aColor;
        uniform vec4 uBounds; varying vec2 vUv; varying vec4 vColor;
        void main() {
          float c = cos(aXform.z), s = sin(aXform.z);
          vec2 lp = vec2(position.x * aSize.x, position.z * aSize.y);
          vec2 wp = aXform.xy + vec2(lp.x * c + lp.y * s, -lp.x * s + lp.y * c);
          vec2 n = (wp - uBounds.xy) / uBounds.zw;
          gl_Position = vec4(n * 2.0 - 1.0, 0.0, 1.0);
          float t = aXform.w;
          vUv = (vec2(mod(t, 2.0), 1.0 - floor(t / 2.0)) + uv) * 0.5; // canvas row 0 = texture top (flipY)
          vColor = aColor;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uAtlas; varying vec2 vUv; varying vec4 vColor;
        void main() {
          vec4 t = texture2D(uAtlas, vUv);
          gl_FragColor = vec4(t.rgb * vColor.rgb, t.a * vColor.a);
        }`,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.count = 0;
    this.patched = new Set();
    this.reset();
  }

  /** Queue a stamp. rot = rotation about +Y (radians), w = width (across), l = length (along +Z local). */
  stamp(type, x, z, w, l, rot, r, g, b, a) {
    if (this.count >= MAX) this.flush();
    const i = this.count++;
    this.aXform.array.set([x, z, rot, type], i * 4);
    this.aSize.array.set([w, l], i * 2);
    this.aColor.array.set([r, g, b, a], i * 4);
  }

  /** Tire mark segment between two ground points. */
  skid(x0, z0, x1, z1, width, alpha, tint = 1) {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    if (len < 0.02 || alpha <= 0.003) return;
    // tint < 1 (concrete/steel decks): stamp RGB is already near black, so darken via coverage instead
    this.stamp(STAMP.SKID, (x0 + x1) / 2, (z0 + z1) / 2, width, len + 0.05, Math.atan2(dx, dz), 1, 1, 1, Math.min(0.85, alpha * (tint < 1 ? 1.8 : 1)));
  }

  crater(x, z, radius, rot = Math.random() * 6.28) {
    this.stamp(STAMP.SCORCH, x, z, radius * 3.2, radius * 3.2, rot, 1, 1, 1, 0.75);
    this.stamp(STAMP.CRATER, x, z, radius * 2, radius * 2, rot, 1, 1, 1, 1);
  }

  scorch(x, z, radius, alpha = 0.85) {
    this.stamp(STAMP.SCORCH, x, z, radius * 2, radius * 2, Math.random() * 6.28, 1, 1, 1, alpha);
  }

  oil(x, z, radius, alpha = 0.6) {
    this.stamp(STAMP.OIL, x, z, radius * 2, radius * 2 * (0.7 + Math.random() * 0.6), Math.random() * 6.28, 1, 1, 1, alpha);
  }

  bulletMark(x, z) {
    this.stamp(STAMP.SCORCH, x, z, 0.6, 0.6, Math.random() * 6.28, 1, 1, 1, 0.6);
  }

  /** Draw queued stamps into the memory texture. Call once per frame before rendering the scene. */
  flush() {
    if (this.count === 0) return;
    this.aXform.needsUpdate = this.aSize.needsUpdate = this.aColor.needsUpdate = true;
    this.aXform.addUpdateRange(0, this.count * 4);
    this.aSize.addUpdateRange(0, this.count * 2);
    this.aColor.addUpdateRange(0, this.count * 4);
    this.geo.instanceCount = this.count;
    const r = this.renderer, prevTarget = r.getRenderTarget(), prevAuto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.camera);
    r.setRenderTarget(prevTarget);
    r.autoClear = prevAuto;
    this.count = 0;
  }

  reset() {
    const r = this.renderer, prev = r.getRenderTarget();
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.setRenderTarget(prev);
    r.setClearColor(cc, ca);
    this.count = 0;
  }

  /** Make a MeshStandardMaterial show the memory (only where |worldY| < 2.5, so the riverbed below the bridge stays clean). */
  patch(material) {
    const uniforms = { uMem: { value: this.texture }, uMemB: { value: this.bounds } };
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (sh, r) => {
      prev?.call(material, sh, r);
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vMemW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvMemW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vMemW;\nuniform sampler2D uMem;\nuniform vec4 uMemB;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec2 muv = (vMemW.xz - uMemB.xy) / uMemB.zw;
            if (abs(vMemW.y) < 2.5 && all(greaterThan(muv, vec2(0.0))) && all(lessThan(muv, vec2(1.0)))) {
              vec4 m = texture2D(uMem, muv);
              diffuseColor.rgb = mix(diffuseColor.rgb, m.rgb, clamp(m.a, 0.0, 1.0));
            }
          }`);
    };
    material.customProgramCacheKey = () => 'trackmem';
    material.needsUpdate = true;
    this.patched.add(material);
    return material;
  }

  dispose() {
    this.rt.dispose();
    this.geo.dispose();
    this.mesh.material.dispose();
  }
}
