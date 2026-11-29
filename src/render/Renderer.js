// Renderer, scene, lighting, fog and post-processing chain (SPEC.md §12).
import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect, ToneMappingEffect,
  ToneMappingMode, SMAAEffect, SMAAPreset, TiltShiftEffect, HueSaturationEffect, BrightnessContrastEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { DESERT_THEME } from '../tracks/themes.js';

export const QUALITY = {
  low: { ao: false, tilt: false, shadowMap: 2048, dpr: 1, smaa: true },
  med: { ao: true, tilt: true, shadowMap: 2048, dpr: 1.25, smaa: true },
  high: { ao: true, tilt: true, shadowMap: 4096, dpr: 1.5, smaa: true },
};

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ quality?: 'low'|'med'|'high', theme?: typeof DESERT_THEME }} [opts]
   */
  constructor(canvas, opts = {}) {
    this.q = QUALITY[opts.quality] || QUALITY.high;
    const th = opts.theme || DESERT_THEME;
    this.theme = th;
    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.dpr));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(th.background);
    scene.fog = new THREE.Fog(th.fog, th.fogNear, th.fogFar);
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(36, 16 / 9, 1, 900);
    this.camera.position.set(0, 50, 25);
    this.camera.lookAt(0, 0, 0);

    // Lights: warm low sun from north-west, shadows fall to the south-east (down-right on screen).
    const hemi = new THREE.HemisphereLight(th.hemiSky, th.hemiGround, th.hemiIntensity);
    scene.add(hemi);
    this.hemi = hemi;

    const sun = new THREE.DirectionalLight(th.sunColor, th.sunIntensity);
    this.sunOffset = new THREE.Vector3(-46, 62, -40); // elevation ~42 deg
    sun.position.copy(this.sunOffset);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.q.shadowMap, this.q.shadowMap);
    const sc = sun.shadow.camera;
    sc.left = -62; sc.right = 62; sc.top = 62; sc.bottom = -62; sc.near = 1; sc.far = 260;
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;

    this._buildComposer();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  _buildComposer() {
    const { renderer, scene, camera } = this;
    const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    composer.addPass(new RenderPass(scene, camera));
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (this.q.ao) {
      const ao = new N8AOPostPass(scene, camera, size.x, size.y);
      ao.configuration.aoRadius = 2.6;
      ao.configuration.distanceFalloff = 1.0;
      ao.configuration.intensity = 3.0;
      ao.configuration.color = new THREE.Color(this.theme.aoTint);
      ao.configuration.halfRes = true;
      ao.configuration.gammaCorrection = false;
      ao.setQualityMode('Medium');
      composer.addPass(ao);
      this.aoPass = ao;
    }
    this.bloom = new BloomEffect({
      luminanceThreshold: this.theme.bloomThreshold, luminanceSmoothing: 0.25, intensity: this.theme.bloomIntensity, mipmapBlur: true, radius: 0.7,
    });
    const effects = [this.bloom];
    if (this.q.tilt && this.theme.tiltShift) {
      this.tilt = new TiltShiftEffect({ focusArea: 0.9, feather: 0.25, offset: 0.0 });
      effects.push(this.tilt);
    }
    this.hueSat = new HueSaturationEffect({ hue: 0.0, saturation: -0.03 });
    this.bc = new BrightnessContrastEffect({ brightness: 0.03, contrast: 0.1 });
    this.vignette = new VignetteEffect({ offset: 0.35, darkness: 0.45 });
    this.tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    effects.push(this.hueSat, this.bc, this.vignette, this.tone);
    composer.addPass(new EffectPass(camera, ...effects));
    if (this.q.smaa) composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH })));
    this.composer = composer;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Keep the sun shadow frustum centred on the action. */
  setShadowFocus(x, z) {
    // snap to texel grid to avoid shimmering
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left) / this.q.shadowMap;
    const sx = Math.round(x / texel) * texel, sz = Math.round(z / texel) * texel;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx + this.sunOffset.x, this.sunOffset.y, sz + this.sunOffset.z);
    this.sun.target.updateMatrixWorld();
  }

  /** Centre the tilt-shift focus band on a screen height (NDC y, -1 bottom … 1 top), e.g. the player car. */
  setFocusY(ndcY) {
    if (this.tilt) this.tilt.offset = THREE.MathUtils.clamp(ndcY, -0.95, 0.95);
  }

  render(dt) {
    this.composer.render(dt);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.composer.dispose();
    this.renderer.dispose();
  }
}
