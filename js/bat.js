// Bat: a solid blade (oriented box) swung on an arc. The swing is kinematic; the
// bat-ball impact is a real collision (impulse with restitution & effective mass that
// depend on where the ball meets the blade). Nothing about the shot result is scripted.
import { v3, add, sub, scale, dot, cross, rotY, len, clamp } from './vec.js';
import { BALL_R, BALL_M } from './physics.js';

export const BAT = { arm: 0.32, handle: 0.30, blade: 0.56, width: 0.108, thick: 0.05, sweet: 0.69 };
export const BLADE_CENTER = BAT.handle + BAT.blade / 2;   // distance hands -> blade centre
const SWEET_Y = -(BAT.sweet - BLADE_CENTER);               // sweet spot in blade-local Y
export const PHI_BACK = -1.9;                              // backlift angle (rad)
const TAU = 0.045;        // swing acceleration time constant (s)
const PHI_BRAKE = 1.0;    // start of follow-through braking
const BRAKE = 260;        // rad/s^2
const BAT_SPEED = 21;     // sweet-spot speed at full swing (m/s)
const FOOT_FAST = 10;     // footwork speed once the shot is chosen (m/s)
// Timing aims the shot. The hands drive the bat through on its arc, but the wrists keep turning
// the face through the hitting zone: a bat that meets the ball early (further round its arc than
// the ideal angle phiT) has its face already closing towards the leg side, a late bat still has it
// open towards the off side. DIR_K = face yaw (rad) per rad of arc past phiT; the blade turns
// about a vertical axis through the sweet spot, so the bat-ball collision itself sends the ball
// squarer or finer.
const DIR_K = 0.85;
const DIR_DMAX = 0.75;    // the wrists stop turning the face beyond this much arc
const OMEGA_REF = 27;     // rad/s: the Medium swing rate DIR_K is tuned for
const DIR_KEEP = 0.4;     // share of the error the timing assist corrects that still aims the shot
const DIR_T = 0.02;       // horizontal bats: dirS (rad) of turn per 20 ms early/late
// The swing accelerates into the ideal contact angle and the follow-through starts slowing it
// straight after, so the sweet spot moves fastest at perfect timing (power peaks there).
const PEAK_K = 0.16, PEAK_W = 0.5;
const EDGE_THIN = 0.6, EDGE_LATE = 0.025;   // edges: up to 60% less impulse when 25 ms+ late

// Shot type: ideal arc angle at contact, face tilt (+ = face opens upwards) and how hard the
// bat is driven (fraction of full swing speed).
export const SHOT_TYPES = {
  [-2]: { phiT: -0.12, faceT: -0.1, drive: 0.2, grip: 0.35 }, // block: soft hands, kept down
  [-1]: { phiT: -0.12, faceT: -0.14, drive: 1, grip: 1 },     // ground
  [0]: { phiT: 0.05, faceT: 0.0, drive: 1, grip: 1 },         // normal
  [1]: { phiT: 0.3, faceT: 0.32, drive: 1, grip: 1 },         // lofted (power hit)
};

// The shot repertoire. Every shot is a swing of the same rigid bat, differing only in:
//  yaw   - where the face points at contact (+ = leg side)
//  planeK- how much of that yaw is in the swing plane itself (1 = the whole swing turned, as for
//          the horizontal-bat shots; drives swing mostly along the line of the ball and angle the
//          face: planeK 0.4)
//  roll  - tilt of the swing plane about the pitch axis: 0 = vertical bat (drives, blocks),
//          +-pi/2 = horizontal bat (+ toe towards the off side: pull/hook/sweep; - toe towards
//          the bowler with the face towards point: cuts, reverse sweep)
//  tilt  - face elevation (+ opens the face upwards; the scoop's face points at the sky)
//  phiT/faceT/drive/grip - as SHOT_TYPES; lofted (power) variants override phiT/faceT/tilt
//  dirK  - timing aims the shot (vertical bat): face turn (rad) per rad of arc early(+)/late(-);
//          negative for the glance, where a later (more open) face deflects the ball finer
//  dirS  - timing aims the shot (horizontal bat): the swing turns by dirS rad per 20 ms early/late
//  y/x   - the delivery height/line (at contact) the shot is built for. Outside that window the
//          batter cannot get the bat to the ball properly: the bat is placed at the edge of the
//          window and the error grows (wrong shot for the length -> edges and misses)
//  vMax  - ball speed at the bat (m/s) above which the shot gets hard to place (reverse sweep vs
//          pace, the scoop vs genuine pace)
//  pMinY - lowest the hands' pivot can go (kneeling for the sweeps and the scoop)
//  foot  - the footwork the shot forces ('front'/'back'), if any
//  lofted- the shot is in the air by nature (upper cut, scoop, inside-out, slog sweep)
//  hands - 'reversed' when the batter swaps his hands (reverse sweep)
const DRIVE = { planeK: 0.4, roll: 0, tilt: 0, phiT: -0.12, faceT: -0.14, drive: 1, grip: 1, loft: { phiT: 0.3, faceT: 0.32 } };
const HORIZ = { dirK: 0, dirS: 0.5, phiT: 0, faceT: 0, drive: 1, grip: 1, yawK: 0.5, pMinY: 0.5, loft: { tilt: 0.32 } };
export const SHOT_DEFS = {
  'straight drive': { ...DRIVE, yaw: 0, y: [0.05, 0.85], x: [-0.2, 0.3] },
  'cover drive': { ...DRIVE, yaw: -0.6, y: [0.05, 0.85], x: [0.0, 0.75] },
  'on drive': { ...DRIVE, yaw: 0.45, y: [0.05, 0.85], x: [-0.35, 0.18] },
  // wristy whip off the pads: a full ball on middle/leg, the face rolled closed through mid-wicket
  flick: { ...DRIVE, planeK: 0.35, yaw: 0.85, padGap: 0.24, y: [0.05, 0.8], x: [-0.4, 0.05] },
  // back foot, vertical bat: punched through cover/point off a short-of-a-length ball near off stump
  'back-foot punch': { ...DRIVE, yaw: -0.75, y: [0.45, 1.15], x: [-0.1, 0.45], foot: 'back' },
  // back foot, vertical bat, up on the toes: driven back past the bowler
  'back-foot drive': { ...DRIVE, yaw: 0, y: [0.45, 1.2], x: [-0.25, 0.3], foot: 'back' },
  'leg glance': { ...DRIVE, planeK: 0.3, dirK: -1.3, padGap: 0.27, yaw: 1.1, faceT: -0.1, drive: 0.4, grip: 0.8, y: [0.2, 1.05], x: [-0.6, 0.12], loft: null },
  'square cut': { ...HORIZ, yaw: -1.25, roll: -1.35, tilt: -0.12, y: [0.45, 1.3], x: [0.12, 0.95] },
  'late cut': { ...HORIZ, yaw: -1.05, roll: -1.35, tilt: -0.1, drive: 0.45, grip: 0.8, y: [0.35, 1.1], x: [0.1, 0.95], foot: 'back', loft: null },
  pull: { ...HORIZ, yaw: 0.95, roll: 1.35, tilt: -0.1, y: [0.7, 1.4], x: [-0.4, 0.45] },
  hook: { ...HORIZ, yaw: 1.3, roll: 1.5, tilt: 0.05, y: [1.25, 2.1], x: [-0.5, 0.4] },
  sweep: { ...HORIZ, yaw: 1.0, roll: 1.2, tilt: -0.1, y: [0.12, 0.7], x: [-0.5, 0.55], pMinY: 0.45, foot: 'front', loft: null },
  // lofted sweep: a more upright, fuller swing, face opened, over deep mid-wicket
  'slog sweep': { ...HORIZ, yaw: 0.72, roll: 1.0, tilt: 0.36, vMax: 29, y: [0.08, 0.75], x: [-0.45, 0.5], pMinY: 0.45, foot: 'front', lofted: true, loft: null },
  // hands swapped, the bat swept across to the off side: the sweep's mirror image (point / third man)
  'reverse sweep': { ...HORIZ, yaw: -1.1, roll: -1.2, tilt: -0.1, y: [0.12, 0.7], x: [-0.3, 0.7], pMinY: 0.45, foot: 'front', vMax: 26, hands: 'reversed', loft: { tilt: 0.3 } },
  // short and wide: a cut with the face opened to the sky, slapped over point / third man
  'upper cut': { ...HORIZ, yaw: -1.4, roll: -1.35, tilt: 0.7, drive: 0.8, grip: 0.9, y: [0.95, 1.9], x: [0.2, 1.0], foot: 'back', lofted: true, loft: null },
  // step to leg and loft a straight / leg-stump ball over extra cover (the bat swings out through the line)
  'inside-out': { ...DRIVE, yaw: -0.5, phiT: 0.3, faceT: 0.32, padGap: 0.42, stepLeg: true, y: [0.05, 0.85], x: [-0.45, 0.3], lofted: true, loft: null },
  // ramp: down low, the bat held out towards the bowler with the face up; the ball is lifted over
  // the keeper's head off the face (full balls only: off a short ball the face is in the wrong place)
  scoop: { planeK: 1, dirK: 0, dirR: 0.8, roll: 0, tilt: 1.3, yaw: 0.12, phiT: -0.05, faceT: 0, drive: 0.35, grip: 0.75, y: [0.0, 0.55], x: [-0.3, 0.35], pMinY: 0.3, vMax: 36, foot: 'front', lofted: true, loft: null },
  'forward defence': { ...DRIVE, yaw: 0, phiT: -0.12, faceT: -0.1, drive: 0.2, grip: 0.35, y: [0, 1.0], x: [-0.35, 0.6], loft: null },
  'back defence': { ...DRIVE, yaw: 0, phiT: -0.12, faceT: -0.1, drive: 0.2, grip: 0.35, y: [0.2, 1.4], x: [-0.35, 0.6], loft: null },
};
export const HORIZONTAL = (def) => Math.abs(def.roll || 0) > 0.6;

// A shot definition with the power (lofted) variant applied.
export function shotDef(name, lofted = false) {
  const d = SHOT_DEFS[name];
  if (!d) return null;
  if (d.lofted) return { ...d, name, lofted: true };   // in the air by nature
  return lofted && d.loft ? { ...d, ...d.loft, name, lofted: true } : { ...d, name, lofted: false };
}

const arc = (phi) => v3(0, -Math.cos(phi), -Math.sin(phi));
const faceDir = (phi) => v3(0, Math.sin(phi), -Math.cos(phi));
// shot-local -> world rotations (roll about the pitch axis, tilt about X, then yaw)
const rotZ = (a, r) => { const c = Math.cos(r), s = Math.sin(r); return v3(a.x * c - a.y * s, a.x * s + a.y * c, a.z); };
// Rodrigues: rotate a about the unit axis k by r
const rotAxis = (a, k, r) => {
  const c = Math.cos(r), s = Math.sin(r), kd = dot(k, a) * (1 - c), kx = cross(k, a);
  return v3(a.x * c + kx.x * s + k.x * kd, a.y * c + kx.y * s + k.y * kd, a.z * c + kx.z * s + k.z * kd);
};
const rotX = (a, r) => { const c = Math.cos(r), s = Math.sin(r); return v3(a.x, a.y * c - a.z * s, a.y * s + a.z * c); };

// Which part of the bat the ball hit, from the collision geometry. Returns null for the face, or
// { kind: 'inside'|'outside'|'top'|'bottom', thick }. 'inside' = the edge facing the batter's
// legs/stumps (leg side for a right-hander), 'outside' = the edge towards the slips.
export function classifyEdge(hit) {
  const { nl, side, X } = hit;
  if (nl[1] < -0.6) return { kind: 'bottom', thick: false };            // the toe of the bat
  const onSide = Math.abs(nl[0]) > 0.5;
  if (!onSide && Math.abs(side) < 0.88) return null;                    // the face
  const sg = Math.sign(onSide ? nl[0] : side) || 1;
  const ey = X.y * sg, ex = X.x * sg;                                   // edge's outward direction
  const thick = !onSide;
  if (ey > 0.6) return { kind: 'top', thick };
  if (ey < -0.6) return { kind: 'bottom', thick };
  return { kind: ex < 0 ? 'inside' : 'outside', thick };
}

export class Bat {
  constructor() {
    this.P = v3(-0.1, 1.6, -1.5);
    this.Pt = { ...this.P };
    this.shotYaw = 0;
    this.phiT = 0.05; this.faceT = 0; this.drive = 1; this.grip = 1;
    this.roll = 0; this.tilt = 0; this.yawK = 1; this.pMinY = 0.95;
    this.pitchSens = 0.65; this.yawSens = 0.35;
    this.dirK = DIR_K; this.dirScale = 1; this.dPhase = 0; this.planeK = 1; this.dirS = 0; this.dirR = 0;
    this.omegaMax = 25;
    this.reset();
  }

  configure(diff) {
    this.pitchSens = diff.pitchSens;
    this.yawSens = diff.yawSens;
    this.omegaMax = BAT_SPEED / (BAT.arm + BAT.sweet * this.pitchSens);
    // the face turn is per millisecond early/late, whatever the difficulty's swing rate
    this.dirScale = OMEGA_REF / this.omegaMax;
    // the window inside which the batter's instinct rescues a mistimed swing (s); outside it the
    // full error stands, so a badly timed press really misses
    this.timingWindow = diff.timingWindow ?? 0.06;
  }

  reset() {
    this.phi = PHI_BACK; this.omega = 0; this.t = 0;
    this.started = false; this.swinging = false;
    this.leaving = false;
    this.dPhase = 0;     // extra arc phase for the face turn (timing assist, set in start)
    this.rollFix = 0;    // timing roll of the face about the blade (set in start)
    this.yawFix = 0;     // timing turn of a horizontal bat's whole swing (set in start)
    this.footFast = 0;   // set per shot: how fast the body/hands must get into position
    this.cur = this.poseAt(this.phi);
    this.prev = this.cur;
  }

  // shot-local direction -> world, for bat yaw psi
  frame(v, psi) { return rotY(rotX(rotZ(v, this.roll), this.tilt), psi); }

  // Batsman footwork: place the swing so the sweet spot meets the (predicted) ball.
  // `type` is a SHOT_TYPES key (vertical bat, legacy) or a shot definition from shotDef().
  aimAt(contact, yaw, type, noise) {
    const st = typeof type === 'object' ? type : SHOT_TYPES[type];
    this.shotYaw = yaw; this.phiT = st.phiT; this.faceT = st.faceT; this.drive = st.drive; this.grip = st.grip;
    this.roll = st.roll || 0; this.tilt = st.tilt || 0; this.yawK = st.yawK ?? 1; this.pMinY = st.pMinY ?? 0.95;
    this.dirK = st.dirK ?? DIR_K; this.planeK = st.planeK ?? 1; this.dirS = st.dirS ?? 0; this.dirR = st.dirR ?? 0;
    this.yawFix = 0; this.rollFix = 0; this.dPhase = 0;
    // the bat's pose at the ideal contact angle, with the hands' pivot at the origin
    const P0 = this.P; this.P = v3(0, 0, 0);
    const q = this.poseAt(this.phiT);
    this.P = P0;
    const ss = sub(contact, scale(q.Z, BALL_R + BAT.thick / 2));
    ss.x = clamp(ss.x + noise.x, -0.65, 1.0);
    ss.y += noise.y;
    this.Soff = add(q.H, scale(q.Y, -BAT.sweet));   // ideal sweet-spot point relative to the pivot
    const P = sub(ss, this.Soff);
    P.y = clamp(P.y, this.pMinY, 2.3);
    this.Pt = P;
  }

  // Leave the ball: the bat is lifted up and away, out of the line, so it can never touch it.
  leave() {
    if (this.started) return false;
    this.leaving = true;
    return true;
  }

  get wMax() { return this.omegaMax * this.drive; }

  // Swing speed profile: 1 at the ideal contact angle, a little slower before (still accelerating
  // into the ball) and after it (the follow-through takes over).
  speedShape(phi, phiT = this.phiT) {
    const u = Math.min(1, Math.abs(phi - phiT) / PEAK_W);
    return 1 - PEAK_K * u * u;
  }

  // Face yaw (rad, + = leg side) the wrists add at arc angle phi: + when the bat is early.
  faceTurn(phi = this.phi) {
    return this.dirK * this.dirScale * clamp(phi - this.phiT + this.dPhase, -DIR_DMAX, DIR_DMAX);
  }

  // timingError: seconds early(-)/late(+) vs the ideal press. `assist` (0..1) is how much
  // of that error the batsman instinctively corrects (difficulty's timing window).
  start(timingError = 0, assist = 0) {
    if (this.started) return false;
    this.started = this.swinging = true;
    // the assist fades out towards the edge of the difficulty's timing window
    const W = this.timingWindow || 0.06, e = Math.abs(timingError);
    const fade = 1 - clamp((e - 0.6 * W) / (0.4 * W), 0, 1);
    const corr = timingError * assist * fade * fade * (3 - 2 * fade);
    // A horizontal bat (pull, cut, sweep) is aimed by where the swing is when it meets the ball:
    // early and the bat has come further round (leg side), late and it is still behind (off side
    // / finer). It is turned as a whole about the ideal contact point, decided as the swing goes.
    // The difficulty's timing assist rescues the contact (corr), but the face still shows part of
    // the mistiming: DIR_KEEP of the corrected error still aims the shot, so the direction follows
    // (1 - 0.6 * assist) of the press error: Easy (assist 0.65) ~60%, Medium ~80%, Hard ~94%.
    const dirErr = timingError - corr * (1 - DIR_KEEP);
    this.dPhase = -this.wMax * DIR_KEEP * corr;   // vertical bat: as if that much later/earlier
    const u = -clamp(dirErr / DIR_T, -1.4, 1.4);
    this.yawFix = this.dirS * u;
    this.rollFix = this.dirR * u;   // scoop: the face (pointing at the sky) tilts to leg when early
    if (corr < 0) this.t = corr; // early: hold the backlift a moment longer
    else if (corr > 0) {          // late: bring the bat down from a shorter backlift
      for (let t = 0; t < corr; t += 0.001) {
        this.t += 0.001;
        this.phi += this.wMax * (1 - Math.exp(-this.t / TAU)) * this.speedShape(this.phi) * 0.001;
      }
    }
    return true;
  }

  // Seconds from pressing swing until the bat reaches the ideal contact angle.
  timeToContact(phiT = this.phiT, drive = this.drive) {
    const w = this.omegaMax * drive;
    let t = 0, phi = PHI_BACK;
    while (phi < phiT) { t += 0.0005; phi += w * (1 - Math.exp(-t / TAU)) * this.speedShape(phi, phiT) * 0.0005; }
    return t;
  }

  // Seconds late (+) / early (-) of the bat at angle phi relative to the shot's ideal contact angle.
  lateness(phi = this.phi) {
    return (this.phiT - phi) / Math.max(this.omega, 1);
  }

  poseAt(phi) {
    const d = phi - this.phiT;
    const phiF = this.faceT + this.pitchSens * d;
    const psi = this.shotYaw * this.planeK + this.yawSens * this.yawK * clamp(d, -0.8, 1.2);
    let u = this.frame(arc(phiF), psi);       // hands -> toe
    let Z = this.frame(faceDir(phiF), psi);   // face normal
    let H = add(this.P, scale(this.frame(arc(phi), psi), BAT.arm));
    // the swing plane is only partly turned towards the shot (planeK); the rest of the shot's
    // angle is in the face, turned about the blade's own axis
    const fr = this.shotYaw * (1 - this.planeK);
    if (fr || this.rollFix) Z = rotAxis(Z, scale(u, -1), fr + this.rollFix);
    // the wrists turn the blade about a vertical axis through the sweet spot (so the turn changes
    // where the face points, not how fast the middle of the bat is moving)
    const a = this.faceTurn(phi);
    if (a) {
      const S = add(H, scale(u, BAT.sweet));
      u = rotY(u, a); Z = rotY(Z, a);
      H = sub(S, scale(u, BAT.sweet));
    }
    if (this.yawFix && this.Soff) {
      const S0 = add(this.P, this.Soff);
      H = add(S0, rotY(sub(H, S0), this.yawFix));
      u = rotY(u, this.yawFix); Z = rotY(Z, this.yawFix);
    }
    const Y = scale(u, -1);
    const X = cross(Y, Z);
    const C = add(H, scale(u, BLADE_CENTER));
    return { H, C, X, Y, Z };
  }

  update(dt) {
    // footwork: settles into the stance at walking pace; once the shot is chosen it moves fast
    // (the shot is picked with the swing, so the feet have to get there inside the downswing)
    const d = sub(this.Pt, this.P), dl = len(d), step = (this.started ? Math.max(FOOT_FAST, this.footFast || 0) : 4) * dt;
    this.P = dl > step ? add(this.P, scale(d, step / dl)) : { ...this.Pt };
    if (this.swinging) {
      this.t += dt;
      if (this.t < 0) this.omega = 0;
      else if (this.phi < PHI_BRAKE) this.omega = this.wMax * (1 - Math.exp(-this.t / TAU)) * this.speedShape(this.phi);
      else this.omega = Math.max(0, this.omega - BRAKE * dt);
      this.phi += this.omega * dt;
      if (this.phi >= PHI_BRAKE && this.omega === 0) this.swinging = false;
    }
    this.prev = this.cur;
    this.cur = this.poseAt(this.phi);
  }

  static worldPoint(pose, l) {
    return add(add(add(pose.C, scale(pose.X, l[0])), scale(pose.Y, l[1])), scale(pose.Z, l[2]));
  }

  // Sphere vs oriented box. Returns impact info and modifies the ball, or null.
  collide(ball, dt) {
    if (!this.started || this.leaving) return null;
    const c = this.cur;
    const d = sub(ball.p, c.C);
    const lx = dot(d, c.X), ly = dot(d, c.Y), lz = dot(d, c.Z);
    const hx = BAT.width / 2, hy = BAT.blade / 2, hz = BAT.thick / 2;
    const cx = clamp(lx, -hx, hx), cy = clamp(ly, -hy, hy), cz = clamp(lz, -hz, hz);
    const ex = lx - cx, ey = ly - cy, ez = lz - cz;
    const dist = Math.hypot(ex, ey, ez);
    if (dist > BALL_R) return null;
    const nl = dist > 1e-6 ? [ex / dist, ey / dist, ez / dist] : [0, 0, lz >= 0 ? 1 : -1];
    const nW = add(add(scale(c.X, nl[0]), scale(c.Y, nl[1])), scale(c.Z, nl[2]));

    const cl = [cx, cy, cz];
    const cp = Bat.worldPoint(c, cl);
    const vb = scale(sub(cp, Bat.worldPoint(this.prev, cl)), 1 / dt); // bat velocity at contact
    const vrel = sub(ball.v, vb);
    const vn = dot(vrel, nW);
    if (vn >= 0) return null;

    // Impact location: distance from sweet spot along blade, and across the blade.
    const s = cy - SWEET_Y;
    const side = cx / hx;
    // effective bat mass; soft hands (a block) let the bat give and deaden the ball
    const M = (0.25 + 0.85 * Math.exp(-((s / 0.17) ** 2))) * (1 - 0.45 * side * side) * this.grip;
    const e = 0.22 + 0.33 * Math.exp(-((s / 0.2) ** 2));
    let ratio = M / (BALL_M + M);
    // Off an edge, a late bat (still coming through, face open) only catches the ball with the
    // corner of the edge as it goes past: less of the impulse gets into the ball, so the later the
    // bat, the thinner the edge and the finer it flies (the ball keeps more of its own line).
    const onEdge = nl[1] > -0.6 && (Math.abs(nl[0]) > 0.5 || Math.abs(side) > 0.88);
    const late = this.lateness();
    if (onEdge && late > 0) ratio *= 1 - EDGE_THIN * Math.min(1, late / EDGE_LATE);
    const jn = -(1 + e) * vn * ratio;
    const vt = sub(vrel, scale(nW, vn));
    ball.v = add(ball.v, add(scale(nW, jn), scale(vt, -0.35 * ratio)));
    ball.p = add(cp, scale(nW, BALL_R + 0.001));
    ball.w = scale(ball.w, 0.2);
    return {
      sweetOffset: s, side, edge: Math.abs(nl[0]) > 0.6, batSpeed: len(vb), exitSpeed: len(ball.v),
      nl, normal: nW, X: c.X, point: cp, phi: this.phi, omega: this.omega, late,
    };
  }
}
