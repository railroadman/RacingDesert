// Web Audio wrapper: buffers from the SOUNDS table, positional gain falloff around the player, music, held loops.
import { SOUNDS } from './sounds.js';
import { SYNTH } from './synth.js';

const HOLD_TIME = 0.15; // a held loop (machine gun) stops this long after the last hold() call

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.listener = { x: 0, z: 0 };
    this.loops = new Map();
    this.music = null;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.buses = {};
      for (const b of ['music', 'sfx']) { this.buses[b] = this.ctx.createGain(); this.buses[b].connect(this.master); }
      const unlock = () => { if (this.ctx.state === 'suspended' && !this.paused) this.ctx.resume(); };
      for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, unlock);
    } catch (e) { console.warn('Audio unavailable', e); this.ctx = null; }
  }

  async load() {
    if (!this.ctx) return;
    await Promise.all(Object.entries(SOUNDS).map(async ([id, s]) => {
      try {
        if (s.synth) { this.buffers[id] = SYNTH[s.synth](this.ctx); return; }
        const data = await (await fetch(s.url)).arrayBuffer();
        this.buffers[id] = await this.ctx.decodeAudioData(data);
      } catch (e) { console.warn(`Sound "${id}" failed to load`, e); }
    }));
  }

  _gain(id, pos, volume = 1) {
    const s = SOUNDS[id];
    let v = s.volume * volume;
    if (pos && s.maxDist > 0) {
      const d = Math.hypot(pos.x - this.listener.x, pos.z - this.listener.z);
      if (d >= s.maxDist) return 0;
      v *= (1 - d / s.maxDist) ** 2;
    }
    return v;
  }

  _source(id, gain) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[id];
    src.loop = SOUNDS[id].loop;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.buses[SOUNDS[id].bus]);
    return { src, g };
  }

  /** One-shot. pos = {x, z} world position (omit for non-positional). */
  play(id, pos, { volume = 1, rate = 1 } = {}) {
    if (!this.ctx || this.muted || !this.buffers[id]) return;
    const gain = this._gain(id, pos, volume);
    if (gain < 0.01) return;
    const { src } = this._source(id, gain);
    src.playbackRate.value = rate;
    src.start();
  }

  /** Keep a looped sound alive under `key` (e.g. a car's machine gun). Call every shot/frame while active. */
  hold(key, id, pos) {
    if (!this.ctx || this.muted || !this.buffers[id]) return;
    let l = this.loops.get(key);
    if (!l) {
      l = { ...this._source(id, 0), t: HOLD_TIME, id };
      l.src.start();
      this.loops.set(key, l);
    }
    l.t = HOLD_TIME;
    l.pos = pos;
  }

  update(dt, listenerPos) {
    if (!this.ctx) return;
    this.listener.x = listenerPos.x; this.listener.z = listenerPos.z;
    for (const [key, l] of this.loops) {
      l.t -= dt;
      if (l.t <= 0) { l.src.stop(); this.loops.delete(key); continue; }
      l.g.gain.setTargetAtTime(this._gain(l.id, l.pos), this.ctx.currentTime, 0.03);
    }
  }

  startMusic(id = 'bgRace') {
    if (!this.ctx || !this.buffers[id]) return;
    this.stopMusic();
    this.music = this._source(id, SOUNDS[id].volume);
    this.music.src.start();
  }

  stopMusic(fade = 0) {
    const m = this.music;
    if (!m) return;
    this.music = null;
    if (fade > 0) { m.g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3); m.src.stop(this.ctx.currentTime + fade); } else m.src.stop();
  }

  /** Stop looped sfx (race restart). */
  stopLoops() {
    for (const l of this.loops.values()) l.src.stop();
    this.loops.clear();
  }

  pause() { this.paused = true; this.ctx?.suspend(); }
  resume() { this.paused = false; this.ctx?.resume(); }
}
