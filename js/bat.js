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

// Shot type: ideal arc angle at contact, face tilt (+ = face opens upwards) and how hard the
// bat is driven (fraction of full swing speed).
export const SHOT_TYPES = {
  [-2]: { phiT: -0.12, faceT: -0.1, drive: 0.2, grip: 0.35 }, // block: soft hands, kept down
  [-1]: { phiT: -0.12, faceT: -0.14, drive: 1, grip: 1 },     // ground
  [0]: { phiT: 0.05, faceT: 0.0, drive: 1, grip: 1 },         // normal
  [1]: { phiT: 0.3, faceT: 0.32, drive: 1, grip: 1 },         // lofted (power hit)
};

// The shot repertoire. Every shot is a swing of the same rigid bat, differing only in:
//  yaw   - bat yaw at contact (+ = leg side), i.e. roughly where the face points
//  roll  - tilt of the swing plane about the pitch axis: 0 = vertical bat (drives, blocks),
//          +-pi/2 = horizontal bat (+ toe towards the off side: pull/hook/sweep; - toe towards
//          the bowler with the face towards point: cuts)
//  tilt  - face elevation for horizontal-bat shots (+ opens the face upwards)
//  phiT/faceT/drive/grip - as SHOT_TYPES; lofted (power) variants override phiT/faceT/tilt
//  y/x   - the delivery height/line (at contact) the shot is built for. Outside that window the
//          batter cannot get the bat to the ball properly: the bat is placed at the edge of the
//          window and the error grows (wrong shot for the length -> edges and misses)
//  pMinY - lowest the hands' pivot can go (kneeling for the sweep)
//  foot  - the footwork the shot forces ('front'/'back'), if any
const DRIVE = { roll: 0, tilt: 0, phiT: -0.12, faceT: -0.14, drive: 1, grip: 1, loft: { phiT: 0.3, faceT: 0.32 } };
const HORIZ = { phiT: 0, faceT: 0, drive: 1, grip: 1, yawK: 0.5, pMinY: 0.5, loft: { tilt: 0.32 } };
export const SHOT_DEFS = {
  'straight drive': { ...DRIVE, yaw: 0, y: [0.05, 0.85], x: [-0.2, 0.3] },
  'cover drive': { ...DRIVE, yaw: -0.6, y: [0.05, 0.85], x: [0.0, 0.75] },
  'on drive': { ...DRIVE, yaw: 0.45, y: [0.05, 0.85], x: [-0.35, 0.18] },
  'leg glance': { ...DRIVE, padGap: 0.27, yaw: 1.1, faceT: -0.1, drive: 0.4, grip: 0.8, y: [0.2, 1.05], x: [-0.6, 0.12], loft: null },
  'square cut': { ...HORIZ, yaw: -1.25, roll: -1.35, tilt: -0.12, y: [0.45, 1.3], x: [0.12, 0.95] },
  'late cut': { ...HORIZ, yaw: -1.05, roll: -1.35, tilt: -0.1, drive: 0.45, grip: 0.8, y: [0.35, 1.1], x: [0.1, 0.95], foot: 'back', loft: null },
  pull: { ...HORIZ, yaw: 0.95, roll: 1.35, tilt: -0.1, y: [0.7, 1.4], x: [-0.4, 0.45] },
  hook: { ...HORIZ, yaw: 1.3, roll: 1.5, tilt: 0.05, y: [1.25, 2.1], x: [-0.5, 0.4] },
  sweep: { ...HORIZ, yaw: 1.0, roll: 1.2, tilt: -0.1, y: [0.12, 0.7], x: [-0.5, 0.55], pMinY: 0.45, foot: 'front' },
  'forward defence': { ...DRIVE, yaw: 0, phiT: -0.12, faceT: -0.1, drive: 0.2, grip: 0.35, y: [0, 1.0], x: [-0.35, 0.6], loft: null },
  'back defence': { ...DRIVE, yaw: 0, phiT: -0.12, faceT: -0.1, drive: 0.2, grip: 0.35, y: [0.2, 1.4], x: [-0.35, 0.6], loft: null },
};
export const HORIZONTAL = (def) => Math.abs(def.roll || 0) > 0.6;

// A shot definition with the power (lofted) variant applied.
export function shotDef(name, lofted = false) {
  const d = SHOT_DEFS[name];
  if (!d) return null;
  return lofted && d.loft ? { ...d, ...d.loft, name, lofted: true } : { ...d, name, lofted: false };
}

const arc = (phi) => v3(0, -Math.cos(phi), -Math.sin(phi));
const faceDir = (phi) => v3(0, Math.sin(phi), -Math.cos(phi));
// shot-local -> world rotations (roll about the pitch axis, tilt about X, then yaw)
const rotZ = (a, r) => { const c = Math.cos(r), s = Math.sin(r); return v3(a.x * c - a.y * s, a.x * s + a.y * c, a.z); };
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
    this.omegaMax = 25;
    this.reset();
  }

  configure(diff) {
    this.pitchSens = diff.pitchSens;
    this.yawSens = diff.yawSens;
    this.omegaMax = BAT_SPEED / (BAT.arm + BAT.sweet * this.pitchSens);
  }

  reset() {
    this.phi = PHI_BACK; this.omega = 0; this.t = 0;
    this.started = false; this.swinging = false;
    this.leaving = false;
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
    const n = this.frame(faceDir(st.faceT), yaw);
    const ss = sub(contact, scale(n, BALL_R + BAT.thick / 2));
    ss.x = clamp(ss.x + noise.x, -0.65, 1.0);
    ss.y += noise.y;
    const off = add(scale(this.frame(arc(st.phiT), yaw), BAT.arm), scale(this.frame(arc(st.faceT), yaw), BAT.sweet));
    const P = sub(ss, off);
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

  // timingError: seconds early(-)/late(+) vs the ideal press. `assist` (0..1) is how much
  // of that error the batsman instinctively corrects (difficulty's timing window).
  start(timingError = 0, assist = 0) {
    if (this.started) return false;
    this.started = this.swinging = true;
    const corr = Math.abs(timingError) < 0.12 ? timingError * assist : 0;
    if (corr < 0) this.t = corr; // early: hold the backlift a moment longer
    else if (corr > 0) {          // late: bring the bat down from a shorter backlift
      for (let t = 0; t < corr; t += 0.001) {
        this.t += 0.001;
        this.phi += this.wMax * (1 - Math.exp(-this.t / TAU)) * 0.001;
      }
    }
    return true;
  }

  // Seconds from pressing swing until the bat reaches the ideal contact angle.
  timeToContact(phiT = this.phiT, drive = this.drive) {
    const w = this.omegaMax * drive;
    let t = 0, phi = PHI_BACK;
    while (phi < phiT) { t += 0.0005; phi += w * (1 - Math.exp(-t / TAU)) * 0.0005; }
    return t;
  }

  // Seconds late (+) / early (-) of the bat at angle phi relative to the shot's ideal contact angle.
  lateness(phi = this.phi) {
    return (this.phiT - phi) / Math.max(this.omega, 1);
  }

  poseAt(phi) {
    const d = phi - this.phiT;
    const phiF = this.faceT + this.pitchSens * d;
    const psi = this.shotYaw + this.yawSens * this.yawK * clamp(d, -0.8, 1.2);
    const u = this.frame(arc(phiF), psi);    // hands -> toe
    const Z = this.frame(faceDir(phiF), psi); // face normal
    const Y = scale(u, -1);
    const X = cross(Y, Z);
    const H = add(this.P, scale(this.frame(arc(phi), psi), BAT.arm));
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
      else if (this.phi < PHI_BRAKE) this.omega = this.wMax * (1 - Math.exp(-this.t / TAU));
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
    const ratio = M / (BALL_M + M);
    const jn = -(1 + e) * vn * ratio;
    const vt = sub(vrel, scale(nW, vn));
    ball.v = add(ball.v, add(scale(nW, jn), scale(vt, -0.35 * ratio)));
    ball.p = add(cp, scale(nW, BALL_R + 0.001));
    ball.w = scale(ball.w, 0.2);
    return {
      sweetOffset: s, side, edge: Math.abs(nl[0]) > 0.6, batSpeed: len(vb), exitSpeed: len(ball.v),
      nl, normal: nW, X: c.X, point: cp, phi: this.phi, omega: this.omega,
    };
  }
}
