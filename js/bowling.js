// Delivery generation. A delivery is defined by speed, spin, swing and the spot where it
// should pitch; the release velocity is then SOLVED with the real physics (Newton
// iteration), so what the player sees is genuine simulated flight, not a scripted path.
import { v3, gauss } from './vec.js';
import { Ball, stepBall } from './physics.js';
import { BOWLERS, isSpinner, releaseFor, randomPlan } from './bowlers.js';

export const SIM_DT = 1 / 2000;

export const DIFFICULTY = {
  easy: {
    pace: [128, 134], spinChance: 0, spinSpeed: [80, 86], spinRps: [16, 20],
    line: [0.02, 0.16], len: [4.5, 7.0], swing: 0.8, seam: 0, special: 0, noBall: 0.02,
    pitchSens: 0.4, yawSens: 0.18, noise: 0, timingAssist: 0.65,
  },
  medium: {
    pace: [124, 142], spinChance: 0.25, spinSpeed: [80, 90], spinRps: [20, 26],
    line: [-0.12, 0.32], len: [2.5, 8.5], swing: 3.0, seam: 0.25, special: 0.1, noBall: 0.03,
    pitchSens: 0.65, yawSens: 0.35, noise: 0.015, timingAssist: 0.35,
  },
  hard: {
    pace: [134, 152], spinChance: 0.2, spinSpeed: [84, 95], spinRps: [24, 30],
    line: [-0.22, 0.5], len: [1.8, 9.5], swing: 5.0, seam: 0.5, special: 0.22, noBall: 0.04,
    pitchSens: 0.9, yawSens: 0.55, noise: 0.03, timingAssist: 0.1,
  },
};

const rnd = (a, b) => a + Math.random() * (b - a);
const sign = () => (Math.random() < 0.5 ? -1 : 1);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- pace variations ----
// speed: fraction of the bowler's stock pace. swing: conventional swing direction for the grip
// (+ = away from the right-hander, towards the off side). cut: seam movement off the pitch
// (+ = leg-cutter, moves away). wobble: seam lands at a random angle, so it moves either way.
export const PACE_VARIATIONS = {
  stock:           { speed: [0.97, 1.02], swing: 0, cut: 0 },
  outswinger:      { speed: [0.97, 1.0], swing: 1, cut: 0 },
  inswinger:       { speed: [0.97, 1.0], swing: -1, cut: 0 },
  offcutter:       { speed: [0.88, 0.93], swing: 0, cut: -1 },
  legcutter:       { speed: [0.88, 0.93], swing: 0, cut: 1 },
  slowerOffcutter: { speed: [0.78, 0.85], swing: 0, cut: -0.7 },
  slowerBall:      { speed: [0.75, 0.83], swing: 0, cut: 0, backOfHand: true },
  yorker:          { speed: [0.98, 1.02], swing: 0, cut: 0 },
  bouncer:         { speed: [1.0, 1.03], swing: 0, cut: 0 },
  wobbleSeam:      { speed: [0.95, 1.0], swing: 0, cut: 0, wobble: true },
};

// ---- spin variations ----
// turn: direction off the pitch for a RIGHT-arm bowler (+ = into the right-hander, i.e. an
// off-break); left-armers mirror it. top/side: share of the revs as over-spin / side-spin
// (negative top = back-spin, so the ball skids on).
export const SPIN_VARIATIONS = {
  offbreak:   { turn: 1, top: 0.45, side: 0.85, speed: [0.97, 1.02] },
  legbreak:   { turn: -1, top: 0.5, side: 0.85, speed: [0.95, 1.0] },
  orthodox:   { turn: 1, top: 0.45, side: 0.85, speed: [0.97, 1.02] },   // left-arm finger spin: turns away
  chinaman:   { turn: -1, top: 0.5, side: 0.85, speed: [0.95, 1.0] },    // left-arm wrist spin: turns in
  googly:     { turn: 1, top: 0.55, side: 0.75, speed: [0.95, 1.0] },     // wrist-spinner's wrong'un
  doosra:     { turn: -1, top: 0.4, side: 0.8, speed: [0.96, 1.0] },
  carromBall: { turn: -0.8, top: 0.15, side: 0.8, speed: [0.98, 1.03] },
  armBall:    { turn: 0, top: -0.5, side: 0.05, speed: [1.05, 1.1] },
  topspinner: { turn: 0, top: 1.0, side: 0.05, speed: [0.96, 1.0] },
};

// ---- ball age ----
// Swing comes from the shine: a new ball swings conventionally, the shine fades with age. A
// rough old ball at real pace reverse-swings (moves the opposite way for the same grip).
// In a Test/ODI that happens after ~30 overs; shorter games scale it so it is still seen.
export function ballCondition(ageOvers, matchOvers = 20) {
  const reverseAt = matchOvers >= 50 ? 30 : Math.max(1, matchOvers * 0.55);
  const life = ageOvers / reverseAt;
  return {
    ageOvers, life,
    shine: clamp(1 - life, 0, 1),
    reverse: life >= 1,
    hardness: 1 - 0.1 * clamp(life / 1.5, 0, 1), // goes soft: lower bounce and exit speed
  };
}
export const REVERSE_MIN_KMH = 130;

// Swing multiplier and direction for this ball (before the bowler's grip direction).
export function swingFactor(cond, speedKmh, conditions, pitch) {
  const weather = 0.75 + 0.6 * (conditions?.cloud ?? 0.4) + 0.2 * ((conditions?.humidity ?? 0.5) - 0.5);
  const surface = pitch?.swing ?? 1;
  if (cond.reverse) {
    if (speedKmh < REVERSE_MIN_KMH) return 0.2 * weather;  // old ball, not enough pace: barely moves
    return -(0.55 + 0.4 * clamp((cond.life - 1) * 2, 0, 1)) * weather * surface;
  }
  const newBall = cond.life < 0.15 ? 0.25 : 0;
  return (0.3 + 0.7 * cond.shine + newBall) * weather * surface;
}

// ---- weather ----
export function makeConditions() {
  const cloud = Math.random() < 0.35 ? rnd(0.6, 1) : rnd(0, 0.5);
  const humidity = clamp(0.3 + 0.5 * cloud + rnd(-0.15, 0.15), 0, 1);
  const ws = rnd(0, 4), wd = Math.random() * 2 * Math.PI; // m/s, mostly a breeze
  return { wind: { x: ws * Math.cos(wd), z: ws * Math.sin(wd) }, cloud, humidity };
}

// A random bowler for callers that pass no context (old API / tests), honouring spinChance.
function defaultBowler(cfg) {
  const spin = Math.random() < cfg.spinChance;
  const pool = BOWLERS.filter((b) => isSpinner(b) === spin);
  return pool[Math.floor(Math.random() * pool.length)];
}

// makeDelivery(cfg, ctx)
//   cfg: DIFFICULTY entry
//   ctx: { bowler, plan:{variation,line,length,flight}, pitch, conditions, ball: ballCondition() }
// All of ctx is optional. Returns the delivery object (see README / V2 notes for the fields).
export function makeDelivery(cfg, ctx = {}) {
  const bowler = ctx.bowler || defaultBowler(cfg);
  const plan = ctx.plan || randomPlan(bowler, cfg);
  const cond = ctx.ball || ballCondition(0);
  const pitch = ctx.pitch || null;
  const spin = isSpinner(bowler);
  const { release } = releaseFor(bowler);
  const armSign = bowler.arm === 'L' ? -1 : 1;
  const d = {
    spinner: spin, kind: spin ? 'spin' : 'pace', noBall: Math.random() < cfg.noBall,
    bowler: bowler.name, arm: bowler.arm, style: bowler.style, side: bowler.side,
    variation: plan.variation, intent: plan.intent || 'random', flight: plan.flight || 0,
    pitch: pitch ? pitch.name : 'default',
    p0: { ...release },
    length: plan.length, lineX: plan.line,
    swing: 0, seam: 0, reverse: false,
    bounceMul: 1, eMul: 1 - (1 - cond.hardness) * 0.8, hardness: cond.hardness,
  };

  if (spin) {
    const V = SPIN_VARIATIONS[plan.variation] || SPIN_VARIATIONS.offbreak;
    // toss it up: slower, more revs; fire it in: quicker, flatter, fewer revs
    const flight = d.flight;
    const revs = rnd(...cfg.spinRps) * (1 + 0.12 * flight);
    const w = revs * 2 * Math.PI;
    d.speed = (rnd(...cfg.spinSpeed) / 3.6) * bowler.paceFactor * rnd(...V.speed) * (1 - 0.06 * flight);
    d.turn = V.turn * armSign;
    d.w = v3(w * V.top, 0, d.turn * w * V.side); // over-spin + side-spin about the flight axis
    // drift from the side-spin is already simulated by Magnus; the arm ball (no turn) instead
    // drifts in the air with the arm, then skids straight on
    if (plan.variation === 'armBall') d.swing = -armSign * 0.25 * clamp(cfg.swing / 3, 0.3, 1.5);
    d.runup = 1.5;
  } else {
    const V = PACE_VARIATIONS[plan.variation] || PACE_VARIATIONS.stock;
    d.speed = (rnd(...cfg.pace) / 3.6) * bowler.paceFactor * rnd(...V.speed);
    const kmh = d.speed * 3.6;
    // seam back-spin; the back-of-the-hand slower ball comes out with little spin, tumbling
    d.w = V.backOfHand ? v3(rnd(1, 3) * 2 * Math.PI, 0, 0) : v3(-rnd(8, 14) * 2 * Math.PI, 0, 0);
    const sf = swingFactor(cond, kmh, ctx.conditions, pitch);
    d.reverse = sf < 0;
    const dir = V.swing || (Math.random() < 0.5 ? -1 : 1) * 0.4; // stock: a little either way
    const cutterSwing = V.cut ? 0.3 : 1;                        // cutters are bowled cross-seam
    d.swing = dir * rnd(0.6, 1) * cfg.swing * sf * cutterSwing;
    d.swingDir = Math.sign(d.swing);
    const seamSd = cfg.seam;
    if (V.wobble) d.seam = sign() * rnd(0.3, 0.9) * (seamSd + 0.3);        // random direction
    else if (V.cut) d.seam = V.cut * rnd(0.45, 0.85) * (0.5 + seamSd);
    else d.seam = gauss() * seamSd * 0.7;
    d.runup = 2.4;
  }
  d.speedKmh = d.speed * 3.6;

  // Variable bounce off a worn / dusty pitch: a shooter keeps low, or one rears off a length.
  if (pitch && pitch.variableBounceChance) {
    const at = { x: d.lineX, y: 0, z: -d.length };
    if (Math.random() < pitch.variableBounceChance(at)) {
      d.bounceMul = Math.random() < 0.55 ? rnd(0.35, 0.55) : rnd(1.25, 1.45);
      d.bounceVar = d.bounceMul < 1 ? 'low' : 'high';
    }
  }

  d.v0 = solveRelease(d.p0, d.speed, { x: d.lineX, z: -d.length }, d.w, d.swing);
  return d;
}

// Put a delivery into a Ball at the moment of release.
export function launchBall(b, d) {
  b.reset();
  b.p = { ...d.p0 }; b.v = { ...d.v0 }; b.w = { ...d.w };
  b.swing = d.swing; b.swingOn = true; b.seamKick = d.seam;
  b.bounceMul = d.bounceMul ?? 1; b.eMul = d.eMul ?? 1; b.hardness = d.hardness ?? 1;
  return b;
}

function simulateToBounce(p0, v0, w0, swing) {
  const b = new Ball();
  b.p = { ...p0 }; b.v = { ...v0 }; b.w = { ...w0 }; b.swing = swing; b.swingOn = true;
  for (let t = 0; t < 3; t += SIM_DT) {
    stepBall(b, SIM_DT);
    if (b.bounces > 0 || b.p.z > 3) break;
  }
  return { x: b.p.x, z: b.p.z };
}

const dirv = (yaw, pitch, s) =>
  v3(s * Math.sin(yaw) * Math.cos(pitch), s * Math.sin(pitch), s * Math.cos(yaw) * Math.cos(pitch));

export function solveRelease(p0, speed, target, w0, swing) {
  let yaw = Math.atan2(target.x - p0.x, target.z - p0.z);
  let pitch = -Math.atan2(p0.y, target.z - p0.z) * 0.6;
  const f = (y, p) => simulateToBounce(p0, dirv(y, p, speed), w0, swing);
  const h = 1e-3;
  for (let i = 0; i < 8; i++) {
    const r0 = f(yaw, pitch);
    const ex = r0.x - target.x, ez = r0.z - target.z;
    if (Math.abs(ex) < 0.005 && Math.abs(ez) < 0.01) break;
    const ry = f(yaw + h, pitch), rp = f(yaw, pitch + h);
    const a = (ry.x - r0.x) / h, b = (rp.x - r0.x) / h, c = (ry.z - r0.z) / h, d = (rp.z - r0.z) / h;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) break;
    yaw -= (d * ex - b * ez) / det;
    pitch -= (-c * ex + a * ez) / det;
  }
  return dirv(yaw, pitch, speed);
}
