// Per-track lighting and post-processing values read by Renderer (plain data).
import { PALETTE } from '../gfx/palette.js';

export const DESERT_THEME = {
  background: PALETTE.fog,
  fog: PALETTE.fog,
  fogNear: 140,
  fogFar: 420,
  hemiSky: PALETTE.hemiSky,
  hemiGround: PALETTE.hemiGround,
  hemiIntensity: 1.2,
  sunColor: PALETTE.sun,
  sunIntensity: 3.5,
  aoTint: PALETTE.aoTint,
  bloomThreshold: 0.82,
  bloomIntensity: 1.1,
  headlights: false,
  wheelDust: true,
  tiltShift: false,
};

export const NEON_THEME = {
  background: '#05030f',
  fog: '#0b0620',
  fogNear: 60,
  fogFar: 320,
  hemiSky: '#4a3a90',
  hemiGround: '#07040f',
  hemiIntensity: 1.5,
  sunColor: '#7a8cff',
  sunIntensity: 1.2,
  aoTint: '#05030f',
  bloomThreshold: 0.55,
  bloomIntensity: 1.6,
  headlights: true,
  wheelDust: false,
  tiltShift: false, // shares the pass with bloom: outside the focus band the neon glow was cut off
};
