// Procedural sounds (no audio file): rendered once into an AudioBuffer at load time.

/** Tire puncture: sharp crack + low thump + hiss of escaping air. Mono samples in [-1, 1], 0.5 s. */
export function tirePopSamples(sampleRate) {
  const n = Math.round(sampleRate * 0.5), out = new Float32Array(n);
  let seed = 0x9e3779b9;
  const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  let lp = 0, phase = 0, peak = 0;
  const lpK = 1 - Math.exp(-2 * Math.PI * 1800 / sampleRate); // hiss = noise minus its low band
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate, w = noise();
    const crack = w * Math.exp(-t / 0.004);
    phase += 2 * Math.PI * (55 + 55 * Math.exp(-t / 0.03)) / sampleRate;
    const thump = Math.sin(phase) * Math.exp(-t / 0.05) * 0.8;
    lp += (w - lp) * lpK;
    const hiss = (w - lp) * Math.min(1, t / 0.01) * Math.exp(-t / 0.15) * 0.35;
    out[i] = crack + thump + hiss;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const fade = Math.round(sampleRate * 0.02), k = 0.95 / peak;
  for (let i = 0; i < n; i++) out[i] *= k * Math.min(1, (n - i) / fade);
  return out;
}

/** Synth table: sounds.js entries with `synth: '<name>'` are built from these. */
export const SYNTH = {
  tirePop(ctx) {
    const s = tirePopSamples(ctx.sampleRate), buf = ctx.createBuffer(1, s.length, ctx.sampleRate);
    buf.copyToChannel(s, 0);
    return buf;
  },
};
