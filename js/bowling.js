// Delivery generation. A delivery is defined by speed, spin, the seam's orientation (seam angle,
// wobble, tilt), the ball's surface (age, shine) and the spot where it should pitch; the release
// velocity is then SOLVED with the real physics (Newton iteration), so what the player sees is
// genuine simulated flight. Swing is NOT scripted: it comes out of physics.js's side-force model
// (seam angle x speed x roughness, Mehta 2005 / Scobie et al. 2013), and seam movement comes out of
// how the ball happens to land (seam or leather) at the pitch.
import { v3, gauss } from './vec.js';
import { Ball, stepBall, seamSwingCoeff } from './physics.js';
import { BOWLERS, isSpinner, releaseFor, randomPlan } from './bowlers.js';

export const SIM_DT = 1 / 2000;

export const DIFFICULTY = {
  easy: {
    pace: [128, 134], spinChance: 0, spinSpeed: [80, 86], spinRps: [16, 20],
    line: [0.02, 0.16], len: [4.5, 7.0], seamPresentation: 0.35, seam: 0, special: 0, noBall: 0.02,
    pitchSens: 0.4, yawSens: 0.18, noise: 0, timingAssist: 0.57, timingWindow: 0.075,
  },
  medium: {
    pace: [124, 142], spinChance: 0.25, spinSpeed: [80, 90], spinRps: [20, 26],
    line: [-0.12, 0.32], len: [2.5, 8.5], seamPresentation: 0.75, seam: 0.25, special: 0.1, noBall: 0.03,
    pitchSens: 0.65, yawSens: 0.35, noise: 0.015, timingAssist: 0.33, timingWindow: 0.055,
  },
  hard: {
    pace: [134, 152], spinChance: 0.2, spinSpeed: [84, 95], spinRps: [24, 30],
    line: [-0.22, 0.5], len: [1.8, 9.5], seamPresentation: 1.0, seam: 0.5, special: 0.22, noBall: 0.04,
    pitchSens: 0.9, yawSens: 0.55, noise: 0.03, timingAssist: 0.08, timingWindow: 0.04,
  },
};

const rnd = (a, b) => a + Math.random() * (b - a);
const sign = () => (Math.random() < 0.5 ? -1 : 1);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- pace variations ----
// speed: fraction of the bowler's stock pace.
// seam: seam angle in degrees (+ = the seam points towards slip / the off side, - = towards fine leg).
//   A conventional outswinger is bowled with the seam ~15-20 deg towards slip, an inswinger towards
//   fine leg (Mehta 2005: side force peaks near 20 deg). 'stock' is roughly upright, a little either way.
// cut: finger-drag side-spin for cutters (+ = leg-cutter, moves away off the pitch); the seam then
//   sits across the line of flight, so they hardly swing.
// wobble: the seam is released wobbling (precessing ~20-30 deg), so it averages out in the air and
//   lands at a random angle.
export const PACE_VARIATIONS = {
  stock:           { speed: [0.97, 1.02], seam: 0, cut: 0 },
  outswinger:      { speed: [0.97, 1.0], seam: 17, cut: 0 },
  inswinger:       { speed: [0.97, 1.0], seam: -17, cut: 0 },
  offcutter:       { speed: [0.88, 0.93], seam: 0, cut: -1 },
  legcutter:       { speed: [0.88, 0.93], seam: 0, cut: 1 },
  slowerOffcutter: { speed: [0.78, 0.85], seam: 0, cut: -0.7 },
  slowerBall:      { speed: [0.75, 0.83], seam: 0, cut: 0, backOfHand: true },
  yorker:          { speed: [0.98, 1.02], seam: 0, cut: 0 },
  bouncer:         { speed: [1.0, 1.03], seam: 0, cut: 0 },
  wobbleSeam:      { speed: [0.95, 1.0], seam: 0, cut: 0, wobble: true },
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
// A new ball is smooth and shiny on both sides. With age it scuffs (rough: lower critical speeds,
// so the old ball reverse swings at pace) and the fielding side keeps one side shiny (contrast).
// In a Test/ODI reverse swing appears after ~30 overs; shorter games scale it so it is still seen.
export function ballCondition(ageOvers, matchOvers = 20) {
  const reverseAt = matchOvers >= 50 ? 30 : Math.max(1, matchOvers * 0.55);
  const life = ageOvers / reverseAt;
  return {
    ageOvers, life,
    shine: clamp(1 - life, 0, 1),
    rough: clamp(life, 0, 1),                       // physics.js roughness 0 new .. 1 old
    contrast: clamp((life - 0.5) * 1.4, 0, 0.7),    // one side kept shiny, the other rough
    reverse: life >= 1,                             // label: old enough to reverse at pace
    hardness: 1 - 0.1 * clamp(life / 1.5, 0, 1),    // goes soft: lower bounce and exit speed
  };
}
export const REVERSE_MIN_KMH = 130;

// Weather. Whether cloud / humidity helps swing is famously debated: wind-tunnel tests (Mehta 2005,
// and Bentley et al. 1982) found no measurable effect of humidity on the side force; a still, cloudy
// day may mean less atmospheric turbulence. So it gets at most a +-4% effect on C_S here.
export function airSwingFactor(conditions) {
  return 1 + 0.08 * ((conditions?.cloud ?? 0.4) - 0.5);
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
  const quality = clamp((cfg.seamPresentation ?? 0.75) * (bowler.style === 'fast-medium' ? 1.05 : 1), 0.1, 1);
  const d = {
    spinner: spin, kind: spin ? 'spin' : 'pace', noBall: Math.random() < cfg.noBall,
    bowler: bowler.name, arm: bowler.arm, style: bowler.style, side: bowler.side,
    variation: plan.variation, intent: plan.intent || 'random', flight: plan.flight || 0,
    pitch: pitch ? pitch.name : 'default',
    p0: { ...release },
    length: plan.length, lineX: plan.line,
    seamAngle: 0, wobble: 0, seamTilt: 0, quality,
    rough: cond.rough ?? 0, contrast: cond.contrast ?? 0, shiny: 0,
    swingMul: airSwingFactor(ctx.conditions), pitchRand: gauss(),
    swing: 0, reverse: false,
    bounceMul: 1, eMul: 1 - (1 - cond.hardness) * 0.8, hardness: cond.hardness,
  };
  // direction of flight (horizontal) towards the pitching spot: the seam angle is measured from it
  const yaw0 = Math.atan2(d.lineX - d.p0.x, -d.length - d.p0.z);
  let axis = null;  // spin axis (unit); seamN defaults to it

  if (spin) {
    const V = SPIN_VARIATIONS[plan.variation] || SPIN_VARIATIONS.offbreak;
    // toss it up: slower, more revs; fire it in: quicker, flatter, fewer revs
    const flight = d.flight;
    const revs = rnd(...cfg.spinRps) * (1 + 0.12 * flight);
    const w = revs * 2 * Math.PI;
    d.speed = (rnd(...cfg.spinSpeed) / 3.6) * bowler.paceFactor * rnd(...V.speed) * (1 - 0.06 * flight);
    d.turn = V.turn * armSign;
    d.w = v3(w * V.top, 0, d.turn * w * V.side); // over-spin + side-spin about the flight axis
    // the seam spins in its own plane: seamN ~ the spin axis, wandering a little (spinners don't
    // present the seam like a seamer)
    d.wobble = rnd(4, 9);
    if (plan.variation === 'armBall') {
      // the arm ball: back-spin with a slightly angled upright seam, so it drifts with the arm in the
      // air (genuine seam swing) and skids straight on
      d.seamAngle = -armSign * rnd(4, 6);
      d.wobble = rnd(2, 4);
      const n = seamNormal(yaw0, d.seamAngle, 0);
      d.w = v3(-n.x * w * 0.5, 0, -n.z * w * 0.5);
      axis = n;
    }
    d.runup = 1.5;
  } else {
    const V = PACE_VARIATIONS[plan.variation] || PACE_VARIATIONS.stock;
    d.speed = (rnd(...cfg.pace) / 3.6) * bowler.paceFactor * rnd(...V.speed);
    // seam presentation: a better bowler gets the full angle, a steady seam and an upright seam
    d.wobble = V.wobble ? rnd(20, 30) : rnd(2, 4) + (1 - quality) * rnd(3, 7);
    d.seamTilt = gauss() * (2 + (1 - quality) * 8);   // seam leaning over (lands on the leather more)
    if (V.seam) d.seamAngle = V.seam * rnd(0.88, 1.15) * (0.7 + 0.3 * quality);
    else if (!V.cut && !V.backOfHand) d.seamAngle = gauss() * 3.5 * (0.4 + 0.6 * quality);  // stock: roughly upright
    const n = seamNormal(yaw0, d.seamAngle, d.seamTilt);
    const revs = rnd(8, 14) * 2 * Math.PI;
    if (V.backOfHand) {
      // back-of-the-hand slower ball: tumbles end over end, seam scrambled
      d.w = v3(rnd(1, 3) * 2 * Math.PI, 0, 0);
      d.seamN = randomUnit();
      d.wobble = 90;
    } else if (V.cut) {
      // cutter: the fingers drag down the side of the ball, giving side-spin about the line of flight
      // (plus a little back-spin) while the seam starts roughly upright and angled the way it cuts.
      // The spin axis lies near the seam plane, so the seam rolls over in flight (it hardly swings);
      // if it lands on the seam, the ridge grabs the sideways slip of the side-spin and it cuts.
      const side = Math.abs(V.cut) * rnd(8, 12) * (0.7 + cfg.seam) * 2 * Math.PI;
      const back = rnd(2, 4) * 2 * Math.PI;
      d.w = v3(-back, 0, -Math.sign(V.cut) * side);
      d.seamAngle = Math.sign(V.cut) * rnd(6, 12);
      d.seamN = seamNormal(yaw0, d.seamAngle, d.seamTilt);
      d.wobble = 90;
    } else {
      // seam-up: back-spin about the seam's own axis
      d.w = v3(-n.x * revs, -n.y * revs, -n.z * revs);
      axis = n;
    }
    d.runup = 2.4;
  }
  d.speedKmh = d.speed * 3.6;

  // Seam normal and wobble: the spin axis is the seam axis tipped by the wobble angle, so the seam
  // precesses around the spin axis in flight (physics.js turns seamN with w).
  if (!d.seamN) {
    const wl = Math.hypot(d.w.x, d.w.y, d.w.z) || 1;
    const n = axis || v3(d.w.x / wl, d.w.y / wl, d.w.z / wl);
    d.seamN = n;
    const tipped = tip(n, d.wobble * Math.PI / 180);
    const sgn = (d.w.x * n.x + d.w.y * n.y + d.w.z * n.z) < 0 ? -1 : 1;
    d.w = v3(sgn * tipped.x * wl, sgn * tipped.y * wl, sgn * tipped.z * wl);
  }
  // shiny hemisphere: kept on the side away from where the seam points (conventional grip); for an
  // upright seam it is whichever way the ball was held
  const flightDir = v3(Math.sin(yaw0), 0, Math.cos(yaw0));
  const nu = d.seamN.x * flightDir.x + d.seamN.z * flightDir.z;
  d.shiny = Math.abs(nu) > 0.02 ? Math.sign(nu) : sign();
  // reverse: at this pace and roughness the seam pushes the ball away from where it points
  d.reverse = !spin && seamSwingCoeff(d.speed * 0.95, d.rough) < 0;

  // Variable bounce off a worn / dusty pitch: a shooter keeps low, or one rears off a length.
  if (pitch && pitch.variableBounceChance) {
    const at = { x: d.lineX, y: 0, z: -d.length };
    if (Math.random() < pitch.variableBounceChance(at)) {
      d.bounceMul = Math.random() < 0.55 ? rnd(0.35, 0.55) : rnd(1.25, 1.45);
      d.bounceVar = d.bounceMul < 1 ? 'low' : 'high';
    }
  }

  d.v0 = solveRelease(d.p0, d.speed, { x: d.lineX, z: -d.length }, d.w, d);
  // diagnostic: mean lateral swing acceleration (+ = towards off) from release to pitching
  const fl = simulateToBounce(d.p0, d.v0, d.w, d);
  d.swing = fl.swingAcc;
  d.swingDir = Math.sign(d.swing);
  return d;
}

// Unit normal of a vertical seam plane angled `angDeg` from the flight direction (yaw), leaning
// over by `tiltDeg` (rotation about the flight direction). + angle = seam points towards +x.
function seamNormal(yaw, angDeg, tiltDeg) {
  const a = yaw + angDeg * Math.PI / 180, t = tiltDeg * Math.PI / 180;
  // horizontal normal, then lean: rotate about the flight direction d = (sin a, 0, cos a)
  const nx = Math.cos(a), nz = -Math.sin(a);
  return v3(nx * Math.cos(t), Math.sin(t), nz * Math.cos(t));
}

// n tipped by angle `ang` towards a random perpendicular direction (unit result).
function tip(n, ang) {
  const r = randomUnit();
  const d = r.x * n.x + r.y * n.y + r.z * n.z;
  let px = r.x - d * n.x, py = r.y - d * n.y, pz = r.z - d * n.z;
  const pl = Math.hypot(px, py, pz) || 1;
  px /= pl; py /= pl; pz /= pl;
  const c = Math.cos(ang), s2 = Math.sin(ang);
  return v3(n.x * c + px * s2, n.y * c + py * s2, n.z * c + pz * s2);
}

function randomUnit() {
  const z = 2 * Math.random() - 1, t = 2 * Math.PI * Math.random(), r = Math.sqrt(1 - z * z);
  return v3(r * Math.cos(t), z, r * Math.sin(t));
}

// The aerodynamic / surface state copied into a Ball.
function applyAero(b, a) {
  // a hand-made delivery with no seam orientation flies without side force
  if (!a || !a.seamN) { b.swingOn = false; return; }
  b.seamN = { ...a.seamN };
  b.rough = a.rough ?? 0; b.contrast = a.contrast ?? 0; b.shiny = a.shiny ?? 0;
  b.swingMul = a.swingMul ?? 1; b.pitchRand = a.pitchRand ?? 0;
  b.swingOn = true;
}

// Put a delivery into a Ball at the moment of release.
export function launchBall(b, d) {
  b.reset();
  b.p = { ...d.p0 }; b.v = { ...d.v0 }; b.w = { ...d.w };
  applyAero(b, d);
  b.bounceMul = d.bounceMul ?? 1; b.eMul = d.eMul ?? 1; b.hardness = d.hardness ?? 1;
  return b;
}

// Fly to the first bounce with the full model. aero: { seamN, rough, contrast, shiny, swingMul }.
function simulateToBounce(p0, v0, w0, aero) {
  const b = new Ball();
  b.p = { ...p0 }; b.v = { ...v0 }; b.w = { ...w0 };
  applyAero(b, aero);
  let t = 0, ax = 0;
  for (; t < 3; t += SIM_DT) {
    stepBall(b, SIM_DT);
    ax += b.aSide.x * SIM_DT;
    if (b.bounces > 0 || b.p.z > 3) break;
  }
  return { x: b.p.x, z: b.p.z, swingAcc: t > 0 ? ax / t : 0 };
}

const dirv = (yaw, pitch, s) =>
  v3(s * Math.sin(yaw) * Math.cos(pitch), s * Math.sin(pitch), s * Math.cos(yaw) * Math.cos(pitch));

// Solve the release direction so the ball, flown with the full model (drag, Magnus, swing from the
// seam), pitches on target. aero: the delivery (or { seamN, rough, contrast, shiny, swingMul }).
export function solveRelease(p0, speed, target, w0, aero) {
  let yaw = Math.atan2(target.x - p0.x, target.z - p0.z);
  let pitch = -Math.atan2(p0.y, target.z - p0.z) * 0.6;
  const f = (y, p) => simulateToBounce(p0, dirv(y, p, speed), w0, aero);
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
