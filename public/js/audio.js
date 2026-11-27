// Tiny WebAudio synth for game sound effects (no audio files needed).
let ctx = null;
let master = null;
let volume = 0.7;
let noiseBuf = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch {
    ctx = null;
  }
}
export function setVolume(v) {
  volume = v;
  if (master) master.gain.value = v;
}

function env(g, t, a, peak, dur) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}
function tone(freq, dur, type = 'sine', peak = 0.3, slide = 0, delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  env(g, t, 0.005, peak, dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}
function noise(dur, filterFreq = 1200, peak = 0.3, type = 'lowpass', delay = 0, q = 1) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = filterFreq;
  f.Q.value = q;
  const g = ctx.createGain();
  env(g, t, 0.004, peak, dur);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.05);
}

/** Positional volume falloff helper. */
function vol(d) { return Math.max(0, 1 - d / 30); }

export const sfx = {
  click() { tone(900, 0.05, 'square', 0.08); },
  pickup() { tone(660, 0.08, 'triangle', 0.2); tone(990, 0.1, 'triangle', 0.18, 0, 0.06); },
  swing() { noise(0.18, 2400, 0.18, 'bandpass', 0, 2); },
  hit(d = 0) { const v = vol(d); if (!v) return; noise(0.12, 600, 0.5 * v); tone(120, 0.12, 'sine', 0.4 * v, 0.5); },
  hurt() { tone(220, 0.25, 'sawtooth', 0.15, 0.6); noise(0.15, 800, 0.3); },
  door(d = 0) { const v = vol(d); if (!v) return; tone(180, 0.25, 'triangle', 0.1 * v, 1.5); noise(0.1, 500, 0.2 * v, 'lowpass', 0.15); },
  sw() { tone(1400, 0.03, 'square', 0.1); noise(0.03, 3000, 0.15); },
  throwF(d = 0) { const v = vol(d); if (!v) return; noise(0.35, 900, 0.25 * v, 'bandpass', 0, 1.5); },
  crash(d = 0) { const v = vol(d); if (!v) return; noise(0.35, 1500, 0.5 * v); tone(90, 0.3, 'sine', 0.4 * v, 0.5); },
  explode(d = 0) {
    const v = Math.max(0.15, vol(d * 0.6));
    noise(1.4, 400, 0.9 * v); noise(0.4, 2500, 0.5 * v); tone(60, 1.0, 'sine', 0.7 * v, 0.3);
  },
  heal() { tone(520, 0.12, 'sine', 0.2); tone(780, 0.18, 'sine', 0.2, 0, 0.1); tone(1040, 0.2, 'sine', 0.15, 0, 0.2); },
  clear() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'triangle', 0.2, 0, i * 0.12)); },
  alert(d = 0) { const v = vol(d); if (!v) return; tone(300, 0.3, 'sawtooth', 0.08 * v, 1.6); },
  jump() { tone(300, 0.1, 'sine', 0.08, 1.8); },
  step() { noise(0.05, 300, 0.05); },
  pin() { tone(2000, 0.05, 'square', 0.08); tone(1500, 0.05, 'square', 0.06, 0, 0.05); },
  bounce() { tone(400, 0.05, 'square', 0.06); },
  death() { tone(300, 0.8, 'sawtooth', 0.15, 0.25); },
  error() { tone(200, 0.15, 'square', 0.12); tone(150, 0.2, 'square', 0.12, 0, 0.12); },
};
