// Cricket ball physics: gravity, Reynolds-number-dependent drag, Magnus (spin), seam/shine side
// force (swing) from the seam's actual orientation, and a bounce in which landing on the seam or on
// the leather is a real outcome of the ball's orientation at impact.
// World units: metres, seconds. Batting stumps at z = 0, bowler's stumps at z = -20.12.
// +x = off side for a right-handed batsman, +y = up. The delivered ball travels towards +z.
//
// Sources for the aerodynamic model (numbers are approximate, read off the published curves):
//  - R.D. Mehta, "Aerodynamics of sports balls", Ann. Rev. Fluid Mech. 17 (1985) 151-189, and
//    "An overview of cricket ball swing", Sports Engineering 8 (2005) 181-192: side force peaks at a
//    seam angle of ~20 deg; for a new ball C_S rises to a peak of ~0.3 near 30 m/s and collapses as
//    the boundary layer goes turbulent on BOTH sides; above that the seam-side turbulent layer
//    separates first and the ball reverse swings. Roughness lowers every critical speed. A wobbling
//    seam averages the side force down. Humidity: no measurable effect in the wind tunnel.
//  - N.G. Barton, "On the swing of a cricket ball in flight", Proc. R. Soc. A 379 (1982) 109-131.
//  - A.M. Sayers & A. Hill, "Aerodynamics of a cricket ball", J. Wind Eng. Ind. Aerodyn. 79 (1999)
//    169-182: C_D ~0.4-0.5 subcritical; side force strongly dependent on seam angle and speed.
//  - J.A. Scobie, S.G. Pickering, D.P. Almond, G.D. Lock, "Fluid dynamics of cricket ball swing",
//    Proc. IMechE Part P 227 (2013) 196-208: reverse swing of a rough ball from ~30-35 m/s, and
//    "contrast swing" (one side rough, one shiny, seam upright: moves towards the shiny side at pace,
//    whatever the seam angle).
//  - G.S. Sawicki, M. Hubbard, W.J. Stronge, "How to hit home runs", Am. J. Phys. 71 (2003) 1152, and
//    A.M. Nathan, Am. J. Phys. 76 (2008) 119: lift coefficient of a seamed ball vs spin parameter.
import { v3, copy, cross, len } from './vec.js';

export const G = 9.81;
export const BALL_R = 0.036;
export const BALL_M = 0.16;
const RHO = 1.2;
const NU = 1.5e-5;                 // kinematic viscosity of air, ~20 C (m^2/s)
const AREA = Math.PI * BALL_R * BALL_R;
const Q = (0.5 * RHO * AREA) / BALL_M; // a = Q * C * v^2
export const reynolds = (v) => (v * 2 * BALL_R) / NU; // Re = 4800 v for a cricket ball

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const DEG = Math.PI / 180;

// ---- drag ----
// C_D ~0.45 subcritical (Sayers & Hill), falling through the drag crisis (the seam trips the
// boundary layer, so it comes earlier than for a smooth sphere) to ~0.31 for a new ball / ~0.28 for
// a rough one. The transition speed drops with roughness. 0.31 at pace (with the pitch grip) gives
// the measured ~13-14% release-to-bat speed loss of a pace delivery.
export function dragCoeff(v, rough = 0) {
  const post = 0.31 - 0.03 * rough, sub = 0.45;
  const vc = 25 - 5 * rough;      // centre of the drag crisis (Re ~1.0-1.2e5)
  return post + (sub - post) * (1 - sstep(vc - 7, vc + 5, v));
}
export const CD_PACE = 0.31;
export const K_DRAG = Q * CD_PACE;                       // reference |a| = K v^2 at pace (rolling, estimates)
export const K_MAGNUS = (RHO * AREA * BALL_R) / (2 * BALL_M); // C_L = S equivalent (kept for reference)

// ---- Magnus ----
// Lift coefficient vs spin parameter S = r w / v: bilinear fit to seamed-ball data (Sawicki et al.
// 2003; ~1.2 S at low S, flattening above S ~ 0.1), capped. A pace ball (S ~0.07) gets ~0.08, a
// spinner (S ~0.25) ~0.21.
export function liftCoeff(S) { return Math.min(1.2 * S, 0.06 + 0.6 * S, 0.35); }

// ---- swing (side force) ----
// Seam-angle dependence: zero with the seam pointing straight down the flow, peak at ~20 deg, gone
// again by ~70 deg (the seam then trips both sides). alpha in radians.
export function seamAngleFactor(alpha) {
  const a = Math.abs(alpha) / DEG;
  if (a <= 20) return Math.sin((Math.PI / 2) * (a / 20));
  if (a >= 70) return 0;
  return Math.cos((Math.PI / 2) * ((a - 20) / 50));
}

// Speed dependence of the seam-induced side force for a ball of roughness `rough` (0 new, 1 old and
// scuffed). Returns C_S at the optimum seam angle; + = towards the side the seam points
// (conventional), - = away from it (reverse). Shape after Mehta (2005) fig. 4/5 and Scobie (2013):
//   new ball: rises from ~15 m/s, peaks ~0.30 at 32 m/s, falls through 36-40 m/s, reaches zero at
//            ~44 m/s (only the very fastest bowlers reverse a new ball), small reverse beyond;
//   old ball: weaker (worn seam) conventional peak at ~24 m/s, zero at ~33 m/s, reverse swing
//            peaking at ~-0.26 by ~39 m/s.
export function seamSwingCoeff(v, rough = 0) {
  const r = clamp(rough, 0, 1);
  const vPk = 32 - 8 * r, v0 = 44 - 11 * r, vRev = v0 + 6, vOn = vPk - 17;
  const conv = 0.30 * (1 - 0.4 * r);
  const rev = 0.12 + 0.14 * r;
  if (v <= vOn) return 0;
  if (v < vPk) return conv * Math.sin((Math.PI / 2) * (v - vOn) / (vPk - vOn));
  if (v < v0) return conv * Math.cos((Math.PI / 2) * (v - vPk) / (v0 - vPk));
  if (v < vRev) return -rev * Math.sin((Math.PI / 2) * (v - v0) / (vRev - v0));
  return -rev;
}

// Contrast swing (Scobie et al. 2013): one hemisphere rough, the other shiny. At pace the rough
// side's thick turbulent boundary layer separates first, so the ball moves TOWARDS THE SHINY SIDE,
// independent of seam angle. contrast 0..1. Returns C_S towards the shiny side.
export function contrastCoeff(v, contrast = 0) { return 0.1 * clamp(contrast, 0, 1) * sstep(26, 34, v); }

// Full side force for a ball: seam-induced (depends on the seam angle to the airflow) plus contrast.
// u = unit air-relative velocity. Returns the acceleration vector (perpendicular to u) and C_S.
//   seam angle alpha = angle between the seam plane and the flow = asin(|seamN . u|)
//   the seam "points" along -sign(seamN.u) * (seamN projected perpendicular to u)
export function sideAccel(b, u, sp) {
  const n = b.seamN;
  const nu = n.x * u.x + n.y * u.y + n.z * u.z;
  const px = n.x - nu * u.x, py = n.y - nu * u.y, pz = n.z - nu * u.z;
  const pl = Math.hypot(px, py, pz);
  if (pl < 1e-6) return { x: 0, y: 0, z: 0, cs: 0 };
  const alpha = Math.asin(clamp(Math.abs(nu), 0, 1));
  const cSeam = seamSwingCoeff(sp, b.rough) * seamAngleFactor(alpha) * (nu > 0 ? -1 : 1);
  // contrast: + towards the shiny hemisphere (+shiny * seamN), weighted by how side-on it is
  const cCon = contrastCoeff(sp, b.contrast) * (b.shiny || 0) * pl;
  const cs = (cSeam + cCon) * (b.swingMul ?? 1);
  const k = (Q * sp * sp * cs) / pl;
  return { x: k * px, y: k * py, z: k * pz, cs };
}

// Rotate unit vector a about angular velocity w for dt (exact, Rodrigues).
function rotateBy(a, w, dt) {
  const wl = Math.hypot(w.x, w.y, w.z), ang = wl * dt;
  if (ang < 1e-12) return a;
  const kx = w.x / wl, ky = w.y / wl, kz = w.z / wl;
  const c = Math.cos(ang), s = Math.sin(ang), d = (kx * a.x + ky * a.y + kz * a.z) * (1 - c);
  const x = a.x * c + (ky * a.z - kz * a.y) * s + kx * d;
  const y = a.y * c + (kz * a.x - kx * a.z) * s + ky * d;
  const z = a.z * c + (kx * a.y - ky * a.x) * s + kz * d;
  const l = Math.hypot(x, y, z) || 1;
  a.x = x / l; a.y = y / l; a.z = z / l;
  return a;
}

export const STUMPS = { halfWidth: 0.1143, height: 0.711, z: 0, bowlerZ: -20.12 };
// Default pitch surface (used when no pitch type is active). seam/turn scale seam movement and the
// sideways part of the friction impulse (how hard spin "bites"); see pitch.js for the pitch types.
export const PITCH = { halfWidth: 1.525, zMin: -21.6, zMax: 1.5, e: 0.52, mu: 0.22, roll: 0.8, seam: 1, turn: 1.5 };
export const OUTFIELD = { e: 0.38, mu: 0.55, roll: 2.6, seam: 0, turn: 1 };

// The active pitch (pitch.js Pitch instance, or null for the default). It provides surfaceAt(p).
let activePitch = null;
export function setPitch(p) { activePitch = p || null; }
export function getPitch() { return activePitch; }

// Constant wind (m/s, horizontal). Drag acts on the velocity relative to the air, so a cross
// wind gives a small lateral drift and a head/tail wind changes the pace through the air.
const WIND = { x: 0, y: 0, z: 0 };
export function setWind(w) { WIND.x = w?.x || 0; WIND.z = w?.z || 0; }

export function onPitchArea(p) {
  return Math.abs(p.x) < PITCH.halfWidth && p.z > PITCH.zMin && p.z < PITCH.zMax;
}

export function surfaceAt(p) {
  if (!onPitchArea(p)) return OUTFIELD;
  return activePitch ? activePitch.surfaceAt(p) : PITCH;
}

export class Ball {
  constructor() { this.reset(); }
  reset() {
    this.p = v3(); this.v = v3(); this.w = v3(); // position, velocity, spin (rad/s)
    // Seam orientation: unit normal of the plane of the seam's great circle, fixed in the ball and
    // turned with w every step. Visuals orient the ball from seamN (+ w for the spin).
    this.seamN = v3(1, 0, 0);
    this.swingOn = false; // side force active (off once the bat has hit it)
    this.swingMul = 1;    // atmospheric factor on C_S (kept within a few percent, see bowling.js)
    this.rough = 0;       // surface roughness/age: 0 new .. 1 old and scuffed (critical speeds)
    this.contrast = 0;    // 0..1 how much shinier one hemisphere is than the other
    this.shiny = 0;       // which hemisphere is shiny: +1 = +seamN side, -1 = -seamN side, 0 = same
    this.pitchRand = 0;   // N(0,1) for this ball's seam-on-pitch irregularity (fixed at launch, so a
                          // clone predicts the same outcome)
    this.bounces = 0;
    this.rolling = false;
    this.stopped = false;
    this.firstBounce = null;
    this.bounceMul = 1;  // first-bounce restitution multiplier: <1 a shooter, >1 jumps off a length
    this.eMul = 1;       // all-bounce restitution multiplier: an old, soft ball bounces a little less
    this.hardness = 1;   // 1 new ball .. ~0.9 old soft ball (for the bat: slightly lower exit speed)
    // diagnostics
    this.cs = 0;          // current side-force coefficient (signed, see sideAccel)
    this.aSide = v3();    // current side acceleration (m/s^2)
    this.seamHit = null;  // first bounce: { onSeam 0..1, dev lateral m/s from the seam }
  }
  clone() {
    const b = new Ball();
    Object.assign(b, this, { p: copy(this.p), v: copy(this.v), w: copy(this.w), seamN: copy(this.seamN), aSide: copy(this.aSide) });
    return b;
  }
}

// Spin decay in flight: a small aerodynamic torque, ~2-3 %/s at these speeds (cf. golf/baseball
// spin-decay measurements, time constants of ~25-40 s).
const spinDecayRate = (v) => 0.01 + 0.0006 * v;

export function stepBall(b, dt) {
  if (b.stopped) return;
  const r = BALL_R;

  if (b.rolling) {
    const s = surfaceAt(b.p);
    const hs = Math.hypot(b.v.x, b.v.z);
    const dec = (s.roll + K_DRAG * hs * hs) * dt;
    if (hs <= dec) { b.v = v3(); b.stopped = true; return; }
    const k = (hs - dec) / hs;
    b.v.x *= k; b.v.z *= k; b.v.y = 0;
    b.p.x += b.v.x * dt; b.p.z += b.v.z * dt; b.p.y = r;
    b.w = v3(b.v.z / r, 0, -b.v.x / r); // pure rolling
    rotateBy(b.seamN, b.w, dt);
    return;
  }

  // forces act on the air-relative velocity (wind)
  const rx = b.v.x - WIND.x, ry = b.v.y, rz = b.v.z - WIND.z;
  const sp = Math.hypot(rx, ry, rz);
  const kd = Q * dragCoeff(sp, b.rough) * sp;
  let ax = -kd * rx;
  let ay = -G - kd * ry;
  let az = -kd * rz;
  if (sp > 1e-3) {
    // Magnus: |a| = Q C_L(S) v^2 along w x v
    const m = cross(b.w, v3(rx, ry, rz));
    const ml = len(m);
    if (ml > 1e-9) {
      const wl = len(b.w);
      const km = (Q * liftCoeff((r * wl) / sp) * sp * sp) / ml;
      ax += km * m.x; ay += km * m.y; az += km * m.z;
    }
    if (b.swingOn && sp > 5) {
      const a = sideAccel(b, { x: rx / sp, y: ry / sp, z: rz / sp }, sp);
      ax += a.x; ay += a.y; az += a.z;
      b.cs = a.cs; b.aSide.x = a.x; b.aSide.y = a.y; b.aSide.z = a.z;
    }
  }
  b.v.x += ax * dt; b.v.y += ay * dt; b.v.z += az * dt;
  b.p.x += b.v.x * dt; b.p.y += b.v.y * dt; b.p.z += b.v.z * dt;
  const decay = 1 - spinDecayRate(sp) * dt;
  b.w.x *= decay; b.w.y *= decay; b.w.z *= decay;
  rotateBy(b.seamN, b.w, dt); // the seam turns with the ball

  if (b.p.y < r) {
    b.p.y = r;
    if (b.v.y < 0) bounce(b);
  }
}

// ---- bounce ----
// Impulse-based: restitution on the normal, Coulomb friction at the contact point (which includes
// spin, so spin genuinely makes the ball turn and grip). On top of that, WHERE the ball lands:
//  - Seam or leather. The ball flattens at impact (a contact patch of ~1-1.5 cm radius at pace), so
//    the seam takes part when the contact point is within ~15 deg of the seam's great circle. The
//    contact point's angular distance from the seam is asin(|seamN . down|).
//  - On the seam: the raised stitching grips (higher mu, a little less bounce); it ploughs, resisting
//    slip ACROSS the seam line more than along it, so the ball is turned towards the way the seam
//    points; a seam landing slightly to one side of the contact point tilts the reaction; and the
//    stitching/surface irregularity gives a random (per ball) sideways kick, bigger when the seam
//    crosses the line of travel. Scaled by the pitch's seam factor.
//  - On the leather: lower grip, the ball skids on and keeps more pace.
const SEAM_HALF = 15 * DEG;   // effective half-width of the seam band at impact
const MU_RAIL = 0.06;         // extra friction across the seam line
const SEAM_RAND = 0.07;       // random sideways kick, fraction of the normal impulse
const SEAM_TILT = 0.3;        // share of the off-centre seam reaction that turns sideways

function applyContactImpulse(b, dvx, dvz) {
  const r = BALL_R, k = 5 / (2 * r * r);
  b.v.x += dvx; b.v.z += dvz;
  b.w.x += -r * dvz * k;
  b.w.z += r * dvx * k;
}

function bounce(b) {
  const s = surfaceAt(b.p);
  const r = BALL_R;
  const n = b.seamN;
  const theta = Math.asin(clamp(Math.abs(n.y), 0, 1));   // contact point to the seam (rad)
  const onSeam = Math.exp(-((theta / SEAM_HALF) ** 2));
  const seamF = s.seam ?? 1;

  // variable bounce (first bounce only), a softer old ball, a little lower off the seam
  const e = Math.min(0.85, s.e * b.eMul * (b.bounces === 0 ? b.bounceMul : 1) * (1 - 0.04 * onSeam));
  const jn = -(1 + e) * b.v.y;
  b.v.y = -e * b.v.y;

  // grip: shiny leather skids, the seam (and a scuffed old ball) grips
  const mu = s.mu * (0.8 + 0.25 * onSeam + 0.1 * (b.rough || 0));
  // contact-point slip velocity = v + w x (0,-r,0)
  const sx = b.v.x + b.w.z * r;
  const sz = b.v.z - b.w.x * r;
  const sm = Math.hypot(sx, sz);
  if (sm > 1e-6) {
    const dv = Math.min(mu * jn, (2 / 7) * sm); // 2/7 = slip removed for a solid sphere to roll
    // turn > 1: an abrasive / dusty surface grips the side-spin harder (more sideways bite)
    applyContactImpulse(b, (-sx / sm) * dv * (s.turn ?? 1), (-sz / sm) * dv);
  }

  let dev = 0;
  const nh = Math.hypot(n.x, n.z);
  if (onSeam > 0.02 && nh > 1e-3) {
    const hs = Math.hypot(b.v.x, b.v.z) || 1;
    const lx = b.v.z / hs, lz = -b.v.x / hs;           // horizontal unit vector to the right of travel (+x for +z travel)
    const before = b.v.x * lx + b.v.z * lz;
    // 1. ploughing across the seam line: m = horizontal normal of the seam line on the ground. A ridge
    //    lying along the travel hardly ploughs; the resistance grows with how obliquely it lies
    //    (obl ~ sin of the seam-line angle to the travel, saturating at ~20 deg).
    const mx = n.x / nh, mz = n.z / nh;
    const obl = Math.min(1, Math.abs(mx * b.v.x + mz * b.v.z) / hs / Math.sin(20 * DEG));
    const sx2 = b.v.x + b.w.z * r, sz2 = b.v.z - b.w.x * r;
    const across = sx2 * mx + sz2 * mz;                 // slip across the seam line
    const plough = Math.min(MU_RAIL * obl * onSeam * seamF * jn, (2 / 7) * Math.abs(across));
    applyContactImpulse(b, -Math.sign(across) * plough * mx, -Math.sign(across) * plough * mz);
    // 2. seam ridge off-centre: the seam point nearest the contact lies towards n.y * n_h; the
    //    reaction (through the centre, so no torque) pushes the ball the other way
    const tilt = -Math.sign(n.y) * SEAM_TILT * onSeam * seamF * jn * Math.sin(theta);
    b.v.x += tilt * mx; b.v.z += tilt * mz;
    // 3. stitching / surface irregularity: random per ball, larger when the seam crosses the travel
    const kick = SEAM_RAND * onSeam * seamF * jn * (0.1 + 0.9 * obl) * (b.pitchRand || 0);
    b.v.x += kick * lx; b.v.z += kick * lz;
    dev = b.v.x * lx + b.v.z * lz - before;
  }
  // a top-like spin about the vertical is damped by pivoting on the contact patch
  b.w.y *= 0.8;

  if (!b.firstBounce) { b.firstBounce = { x: b.p.x, z: b.p.z }; b.seamHit = { onSeam, dev }; }
  b.bounces++;
  if (b.v.y < 0.5) { b.v.y = 0; b.rolling = true; }
}

export function hitsStumps(p, zS = STUMPS.z) {
  return (
    Math.abs(p.z - zS) < 0.02 + BALL_R &&
    Math.abs(p.x) < STUMPS.halfWidth + BALL_R &&
    p.y < STUMPS.height + 0.015 + BALL_R
  );
}
