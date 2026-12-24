// Synthesised impact sounds (Web Audio, no audio files): willow on leather, leather on turf,
// ball into stumps, ball into hands. Every hit is a short noise burst shaped by filters plus a few
// decaying resonant partials, so each one sounds slightly different.
let ctx = null, master = null, noiseBuf = null, verb = null;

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
  // a light open-stadium reverb: early reflections off the stands, then a short diffuse tail
  verb = ctx.createConvolver();
  const L = Math.floor(ctx.sampleRate * 1.1), ir = ctx.createBuffer(2, L, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < L; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, 3.2) * 0.5;
    for (const ms of [38, 71, 104, 152]) { const k = Math.floor((ms + c * 7) * ctx.sampleRate / 1000); d[k] += 0.5 * Math.exp(-ms / 120); }
  }
  verb.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.16;
  verb.connect(wet).connect(vol);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

const rnd = (a, b) => a + Math.random() * (b - a);

// filtered noise burst
function noise(t, { type = 'bandpass', freq, q = 1, gain, attack = 0.001, decay, wet = true }) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  src.connect(f).connect(g).connect(master);
  if (wet && verb) g.connect(verb);
  src.start(t, Math.random() * 0.3);
  src.stop(t + attack + decay + 0.02);
}

// decaying sine partial (a resonance of the bat, a stump, the ball)
function tone(t, { freq, gain, decay, drop = 1, wet = true }) {
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(freq, t);
  if (drop !== 1) o.frequency.exponentialRampToValueAtTime(freq * drop, t + decay);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(g).connect(master);
  if (wet && verb) g.connect(verb);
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

// Bat on ball, from what actually happened at contact.
//  exit: ball speed off the bat (m/s); bat: bat speed (m/s)
//  sweet: distance from the sweet spot along the blade (m, + towards the handle)
//  edge: null | 'inside' | 'outside' | 'top' | 'bottom'; soft: a block (soft hands)
// A middled hit: a sharp crack (the ball compressing on hard willow) and a short woody resonance
// with a hollow knock. Towards the toe or the splice the bat's low bending modes ring on (the
// "sting" a batter feels in the hands) and the crack dulls. An edge is a thin click with a quick
// high ring. A block is a soft, dead "dok".
export function batImpact({ exit = 25, bat = 15, sweet = 0, edge = null, soft = false } = {}) {
  if (!ready()) return;
  const t = ctx.currentTime;
  const p = Math.max(0.2, Math.min(1, (exit + bat * 0.5) / 45));
  const off = Math.min(1, Math.abs(sweet) / 0.2);           // 0 = middle .. 1 = toe / splice
  const towardsHandle = sweet > 0;
  if (edge) {
    const thick = edge === 'top' || edge === 'bottom';
    noise(t, { type: 'highpass', freq: thick ? 2500 : 4200, gain: 0.55 * p, decay: thick ? 0.025 : 0.014 });
    tone(t, { freq: rnd(2100, 2500) * (thick ? 0.7 : 1), gain: 0.26 * p, decay: 0.06 });
    tone(t, { freq: rnd(3300, 3700), gain: 0.12 * p, decay: 0.04 });
    if (thick) tone(t, { freq: rnd(140, 170), gain: 0.25 * p, decay: 0.18, drop: 0.96 }); // the blade buzzing
    return;
  }
  if (soft) {
    noise(t, { type: 'lowpass', freq: 1300, gain: 0.55 * p + 0.15, decay: 0.035 });
    tone(t, { freq: rnd(380, 430), gain: 0.32, decay: 0.06, drop: 0.95 });
    tone(t, { freq: rnd(180, 200), gain: 0.18, decay: 0.05 });
    return;
  }
  const clean = 1 - off;
  // the crack: a very short broadband transient, brighter and louder the cleaner and harder the hit
  noise(t, { type: 'highpass', freq: 1800 + 1400 * clean, gain: (0.45 + 0.55 * clean) * p, decay: 0.006 + 0.004 * clean });
  noise(t, { freq: rnd(1400, 1800) - 500 * off, q: 1.1, gain: 0.85 * p, decay: 0.035 + 0.02 * off });
  // the body of the sound: the willow's resonances
  tone(t, { freq: rnd(560, 620) - 120 * off, gain: (0.5 * clean + 0.15) * p, decay: 0.1, drop: 0.97 });
  tone(t, { freq: rnd(1150, 1260), gain: 0.28 * clean * p, decay: 0.06 });
  tone(t, { freq: rnd(205, 235), gain: 0.22 * p, decay: 0.08 });
  // off the middle: the bat's bending modes ring on (lower and longer towards the toe)
  if (off > 0.25) {
    const k = (off - 0.25) / 0.75;
    tone(t, { freq: (towardsHandle ? rnd(150, 175) : rnd(118, 135)), gain: 0.4 * k * p, decay: 0.22 + 0.12 * k, drop: 0.98 });
    tone(t, { freq: (towardsHandle ? rnd(470, 520) : rnd(400, 440)), gain: 0.2 * k * p, decay: 0.14 });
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

// ---------------- crowd & voices ----------------
let crowdBuf = null, crowdGain = null, crowdBase = 0.5, crowdOn = false;
const CROWD_MAX = 0.16; // gain at base level 1

function makeCrowdBuf() {
  const len = ctx.sampleRate * 4;
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    // pinkish noise with slow random "murmur" swells; crossfade the ends so the loop is seamless
    let b0 = 0, b1 = 0, b2 = 0, env = 0.6, envT = 0.6;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526;
      if (i % 2200 === 0) envT = 0.45 + Math.random() * 0.55;
      env += (envT - env) * 0.0004;
      d[i] = (b0 + b1 + b2 + w * 0.18) * 0.22 * env;
    }
    const fade = ctx.sampleRate * 0.25 | 0;
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      d[i] = d[i] * k + d[len - fade + i] * (1 - k);
    }
    const out = new Float32Array(len - fade);
    out.set(d.subarray(0, len - fade));
    d.fill(0); d.set(out);
  }
  return b;
}

// Looping ambient crowd bed. Idempotent.
export function crowdStart() {
  if (!ready() || crowdOn) return;
  crowdOn = true;
  if (!crowdBuf) crowdBuf = makeCrowdBuf();
  crowdGain = ctx.createGain();
  crowdGain.gain.value = 0;
  crowdGain.gain.linearRampToValueAtTime(CROWD_MAX * crowdBase, ctx.currentTime + 2);
  crowdGain.connect(master);
  const loopLen = crowdBuf.duration - 0.25;
  // two layers: a low hubbub and a brighter chatter band, each with a slowly drifting filter
  for (const [freq, q, g, lfoF, depth, off] of [[520, 0.7, 1.0, 0.07, 160, 0], [1500, 1.1, 0.55, 0.11, 500, 1.7]]) {
    const src = ctx.createBufferSource();
    src.buffer = crowdBuf; src.loop = true; src.loopStart = 0; src.loopEnd = loopLen;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 280;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
    const lfo = ctx.createOscillator(); lfo.frequency.value = lfoF;
    const lg = ctx.createGain(); lg.gain.value = depth;
    lfo.connect(lg).connect(bp.frequency);
    const gg = ctx.createGain(); gg.gain.value = g;
    src.connect(hp).connect(lp).connect(bp).connect(gg).connect(crowdGain);
    src.start(ctx.currentTime, off % loopLen);
    lfo.start();
  }
}

export function setCrowdLevel(base = 0.5) {
  crowdBase = Math.max(0, Math.min(1, base));
  if (!ready() || !crowdGain) return;
  const t = ctx.currentTime;
  crowdGain.gain.cancelScheduledValues(t);
  crowdGain.gain.setValueAtTime(crowdGain.gain.value, t);
  crowdGain.gain.linearRampToValueAtTime(CROWD_MAX * crowdBase, t + 0.6);
}

// Temporarily raise the crowd bed.
export function crowdSwell(amount = 1, dur = 3) {
  if (!ready() || !crowdGain) return;
  const t = ctx.currentTime, base = CROWD_MAX * crowdBase;
  const peak = base * (1 + 2.5 * Math.max(0, amount));
  const g = crowdGain.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(peak, t + 0.3);
  g.setTargetAtTime(base, t + 0.5, Math.max(0.2, dur / 3));
}

// one long noise source through a filter with a custom gain envelope
function swell(t, { type = 'bandpass', freq, q = 0.7, peak, attack, hold = 0, release, dest = master }) {
  const src = ctx.createBufferSource();
  src.buffer = crowdBuf || noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  src.connect(f).connect(g).connect(dest);
  src.start(t, Math.random() * 0.4);
  src.stop(t + attack + hold + release + 0.05);
  return f;
}

function clap(t, gain) {
  noise(t, { freq: rnd(900, 2200), q: rnd(0.8, 1.6), gain, attack: 0.001, decay: rnd(0.02, 0.05) });
}

function claps(t0, dur, rate, gain) {
  const n = Math.min(400, Math.floor(dur * rate));
  for (let i = 0; i < n; i++) {
    const u = Math.random(), tt = t0 + u * dur;
    clap(tt, gain * (1 - 0.7 * u) * rnd(0.4, 1));
  }
}

function whistle(t, gain) {
  const o = ctx.createOscillator(), vib = ctx.createOscillator(), vg = ctx.createGain(), g = ctx.createGain();
  const f = rnd(2000, 3000), d = rnd(0.25, 0.6);
  o.frequency.setValueAtTime(f * 0.85, t);
  o.frequency.linearRampToValueAtTime(f, t + 0.08);
  o.frequency.linearRampToValueAtTime(f * rnd(0.8, 1.1), t + d);
  vib.frequency.value = rnd(5, 9); vg.gain.value = f * 0.02;
  vib.connect(vg).connect(o.frequency);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.03);
  g.gain.setValueAtTime(gain, t + d - 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(master);
  if (wet && verb) g.connect(verb);
  o.start(t); vib.start(t); o.stop(t + d + 0.02); vib.stop(t + d + 0.02);
}

// Big crowd roar: six (1), four (~0.6), wicket.
export function cheer(intensity = 1) {
  if (!ready()) return;
  if (!crowdBuf) crowdBuf = makeCrowdBuf();
  const t = ctx.currentTime, k = Math.max(0.2, Math.min(1.5, intensity));
  const len = 1.6 + 1.2 * k;
  swell(t, { freq: 900, q: 0.5, peak: 0.55 * k, attack: 0.25, hold: len * 0.3, release: len * 0.7 });
  swell(t, { freq: 2400, q: 0.8, peak: 0.22 * k, attack: 0.35, hold: len * 0.25, release: len * 0.6 });
  swell(t, { type: 'lowpass', freq: 400, peak: 0.25 * k, attack: 0.3, hold: len * 0.2, release: len * 0.8 });
  const nw = Math.round(1 + 3 * k);
  for (let i = 0; i < nw; i++) whistle(t + rnd(0.15, len * 0.6), 0.05 * k);
  claps(t + 0.2, len, 40 * k, 0.12 * k);
  crowdSwell(k, len + 1);
}

// formant voice: sawtooth through parallel bandpass filters; returns {o, filters}
function voice(t, dur, { f0, formants, gain, dest = master }) {
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(f0, t);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.06);
  g.gain.setValueAtTime(gain, t + dur * 0.6);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(dest);
  const filters = formants.map(([f, q, a]) => {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(f, t); bp.Q.value = q;
    const fg = ctx.createGain(); fg.gain.value = a;
    o.connect(bp).connect(fg).connect(g);
    return bp;
  });
  o.start(t); o.stop(t + dur + 0.02);
  return { o, filters };
}

// Crowd "oooh" (beaten / edge / near miss).
export function groan() {
  if (!ready()) return;
  if (!crowdBuf) crowdBuf = makeCrowdBuf();
  const t = ctx.currentTime, dur = 1.25;
  for (let i = 0; i < 6; i++) {
    const f0 = rnd(140, 260), st = t + rnd(0, 0.12);
    const v = voice(st, dur, { f0, gain: 0.05, formants: [[rnd(420, 520), 6, 1], [rnd(820, 950), 7, 0.5], [rnd(2300, 2600), 8, 0.12]] });
    v.o.frequency.linearRampToValueAtTime(f0 * rnd(1.05, 1.15), st + 0.25);
    v.o.frequency.exponentialRampToValueAtTime(f0 * 0.7, st + dur);
    v.o.detune.value = rnd(-30, 30);
  }
  swell(t, { freq: 700, q: 0.8, peak: 0.12, attack: 0.2, hold: 0.3, release: 0.9 });
}

// Fielders' "howzat!" appeal.
export function appeal() {
  if (!ready()) return;
  const t = ctx.currentTime, dur = 0.75, n = 4;
  for (let i = 0; i < n; i++) {
    const f0 = rnd(180, 260), st = t + rnd(0, 0.06);
    const v = voice(st, dur, { f0, gain: 0.07, formants: [[600, 5, 1], [1000, 6, 0.6], [2500, 8, 0.15]] });
    v.o.detune.value = rnd(-25, 25);
    v.o.frequency.linearRampToValueAtTime(f0 * 1.35, st + 0.3);
    v.o.frequency.exponentialRampToValueAtTime(f0 * 0.8, st + dur);
    // 'ow' -> 'zat' (ae)
    const [f1, f2] = v.filters;
    f1.frequency.setValueAtTime(600, st + 0.2); f1.frequency.linearRampToValueAtTime(380, st + 0.32);
    f1.frequency.linearRampToValueAtTime(720, st + 0.42);
    f2.frequency.setValueAtTime(1000, st + 0.2); f2.frequency.linearRampToValueAtTime(1700, st + 0.42);
  }
  noise(t + 0.3, { type: 'highpass', freq: 4000, gain: 0.12, attack: 0.01, decay: 0.08 }); // 'z'
  noise(t + 0.62, { type: 'highpass', freq: 3000, gain: 0.08, attack: 0.002, decay: 0.03 }); // 't'
}

// Scattered applause.
export function applause(dur = 2.5) {
  if (!ready()) return;
  claps(ctx.currentTime, dur, 60, 0.1);
}
