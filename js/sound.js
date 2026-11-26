// Synthesised impact sounds (Web Audio, no audio files): willow on leather, leather on turf,
// ball into stumps, ball into hands. Every hit is a short noise burst shaped by filters plus a few
// decaying resonant partials, so each one sounds slightly different.
let ctx = null, master = null, noiseBuf = null;

export function initSound() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createDynamicsCompressor();
  master.threshold.value = -12; master.ratio.value = 4;
  const vol = ctx.createGain();
  vol.gain.value = 0.9;
  master.connect(vol).connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

const rnd = (a, b) => a + Math.random() * (b - a);

// filtered noise burst
function noise(t, { type = 'bandpass', freq, q = 1, gain, attack = 0.001, decay }) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.3);
  src.stop(t + attack + decay + 0.02);
}

// decaying sine partial (a resonance of the bat, a stump, the ball)
function tone(t, { freq, gain, decay, drop = 1 }) {
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(freq, t);
  if (drop !== 1) o.frequency.exponentialRampToValueAtTime(freq * drop, t + decay);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + decay + 0.02);
}

const ready = () => ctx && ctx.state === 'running';

// Bat on ball. power 0..1 (exit speed); clean = middled (deep woody "tock") vs edged (thin click).
export function batHit(power = 0.7, clean = true) {
  if (!ready()) return;
  const t = ctx.currentTime, p = Math.max(0.25, Math.min(1, power));
  noise(t, { freq: clean ? rnd(1500, 1900) : rnd(3000, 3800), q: 1.2, gain: 0.9 * p, decay: clean ? 0.045 : 0.03 });
  noise(t, { type: 'highpass', freq: 5000, gain: 0.25 * p, decay: 0.012 });
  if (clean) {
    tone(t, { freq: rnd(560, 620), gain: 0.55 * p, decay: 0.11, drop: 0.97 });
    tone(t, { freq: rnd(1180, 1260), gain: 0.3 * p, decay: 0.07 });
    tone(t, { freq: rnd(210, 240), gain: 0.25 * p, decay: 0.08 });
  } else {
    tone(t, { freq: rnd(1500, 1700), gain: 0.3 * p, decay: 0.05 });
    tone(t, { freq: rnd(2600, 2900), gain: 0.15 * p, decay: 0.035 });
  }
}

// Ball pitching / bouncing on turf. speed in m/s at impact.
export function groundHit(speed = 20) {
  if (!ready()) return;
  const t = ctx.currentTime, p = Math.max(0.08, Math.min(1, speed / 35));
  noise(t, { type: 'lowpass', freq: rnd(700, 900), q: 0.8, gain: 0.85 * p, decay: 0.06 });
  noise(t, { freq: 2200, q: 2, gain: 0.12 * p, decay: 0.02 });  // a little grit off the pitch
  tone(t, { freq: rnd(120, 150), gain: 0.5 * p, decay: 0.09, drop: 0.7 });
}

// Ball into the stumps: wooden knock on the stump, then the bails clattering away.
export function stumpsHit() {
  if (!ready()) return;
  const t = ctx.currentTime;
  noise(t, { freq: 1300, q: 1.5, gain: 0.9, decay: 0.05 });
  tone(t, { freq: rnd(780, 840), gain: 0.5, decay: 0.16 });
  tone(t, { freq: rnd(1650, 1750), gain: 0.25, decay: 0.1 });
  tone(t, { freq: rnd(330, 360), gain: 0.3, decay: 0.12 });
  // second and third stumps rattle, bails click as they fly and land
  for (const [dt, f, g] of [[0.03, 980, 0.3], [0.06, 720, 0.2], [0.11, 2400, 0.22], [0.19, 2900, 0.18], [0.34, 2600, 0.12], [0.46, 3100, 0.08]]) {
    noise(t + dt, { freq: f * rnd(0.95, 1.05), q: 3, gain: g, decay: 0.03 });
    tone(t + dt, { freq: f * rnd(0.95, 1.05), gain: g * 0.6, decay: 0.05 });
  }
}

// Ball smacking into hands or gloves (a catch or a pick-up).
export function handsHit(power = 0.6) {
  if (!ready()) return;
  const t = ctx.currentTime, p = Math.max(0.2, Math.min(1, power));
  noise(t, { type: 'lowpass', freq: 1400, gain: 0.7 * p, decay: 0.045 });
  noise(t, { freq: 2600, q: 1, gain: 0.2 * p, decay: 0.02 });
  tone(t, { freq: 190, gain: 0.3 * p, decay: 0.05 });
}

// Ball thudding into the pads.
export function padHit() {
  if (!ready()) return;
  const t = ctx.currentTime;
  noise(t, { type: 'lowpass', freq: 600, gain: 0.8, decay: 0.07 });
  tone(t, { freq: 110, gain: 0.4, decay: 0.08, drop: 0.8 });
}
