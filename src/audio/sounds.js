// Sound table: single source of truth for every sound in the game. Keep docs in src/sounds/SOUNDS.md in sync.
// bus: 'music' | 'sfx'. maxDist: audible radius in metres for positional sounds (0 = non-positional).
// synth: name in SYNTH (src/audio/synth.js) for procedural sounds without a file.
import bgRace from '../sounds/bg_race.mp3';
import carExplosion from '../sounds/car_explosion.wav';
import explosion from '../sounds/explosion.wav';
import machineGun from '../sounds/machine_gun.wav';
import rocketLauncher from '../sounds/rocket_launcher.wav';

export const SOUNDS = {
  bgRace:        { url: bgRace,        bus: 'music', volume: 0.15, loop: true,  maxDist: 0 },
  carExplosion:  { url: carExplosion,  bus: 'sfx',   volume: 1.0,  loop: false, maxDist: 160 },
  explosion:     { url: explosion,     bus: 'sfx',   volume: 0.9,  loop: false, maxDist: 130 },
  machineGun:    { url: machineGun,    bus: 'sfx',   volume: 0.5,  loop: true,  maxDist: 90 },
  rocketLauncher:{ url: rocketLauncher,bus: 'sfx',   volume: 0.8,  loop: false, maxDist: 110 },
  tirePop:       { synth: 'tirePop',   bus: 'sfx',   volume: 0.8,  loop: false, maxDist: 80 },
};
