// Character animation: drives every Character from the game state each frame.
// Pure visuals. Nothing here feeds back into physics or rules.
import * as THREE from 'three';
import { PHI_BACK } from './bat.js';

const PHI_END = 1.0;
const PHI_BLEND = -0.85; // visual bat equals the physics bat from here on (contact is near phi = 0)

// Bat orientation from the hands->toe direction and a hint for where the face points.
// Same convention as bat.js: local Y = toe->handle, Z = face normal, X = Y x Z.
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bm = new THREE.Matrix4();
function batBasis(q, toToe, faceHint) {
  _by.copy(toToe).normalize().negate();
  _bz.copy(faceHint).addScaledVector(_by, -faceHint.dot(_by)).normalize();
  _bx.crossVectors(_by, _bz);
  return q.setFromRotationMatrix(_bm.makeBasis(_bx, _by, _bz));
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Keyframe interpolation with smoothstep between keys; values are numbers.
function keys(arr, u) {
  if (u <= arr[0][0]) return arr[0][1];
  for (let i = 1; i < arr.length; i++) {
    if (u <= arr[i][0]) {
      const [u0, a] = arr[i - 1], [u1, b] = arr[i];
      return lerp(a, b, smooth((u - u0) / (u1 - u0)));
    }
  }
  return arr[arr.length - 1][1];
}
const V = () => new THREE.Vector3();
const _t3 = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
let _t3i = 0;
const t3 = (x, y, z) => _t3[_t3i++ & 3].set(x, y, z);

// ---- reusable poses ----
const strideOf = (v) => clamp(0.1 + v * 0.055, 0.1, 0.55);
function runPose(x, z, yaw, phase, v) {
  const A = strideOf(v), lift = clamp(0.03 + v * 0.03, 0.03, 0.3);
  const s = Math.sin(phase), c = Math.cos(phase);
  const foot = (ph, side) => [side * 0.11, 0.08 + lift * Math.max(0, Math.cos(ph)), A * Math.sin(ph)];
  const arm = clamp(0.06 + v * 0.045, 0.06, 0.38);
  const bend = clamp(v / 7, 0, 1);
  const lean = clamp(0.03 + v * 0.03, 0, 0.32);
  return {
    x, z, yaw, hipY: 0.95 - 0.04 * bend + 0.025 * bend * Math.abs(c), lean, twist: 0.12 * bend * s,
    footL: foot(phase, 1), footR: foot(phase + Math.PI, -1),
    handL: [0.2, lerp(0.88, 1.05, bend) + 0.08 * bend * Math.max(0, -s), 0.05 + lean * 0.4 - arm * s],
    handR: [-0.2, lerp(0.88, 1.05, bend) + 0.08 * bend * Math.max(0, s), 0.05 + lean * 0.4 + arm * s],
    elbowL: [0.3, -0.2, -1], elbowR: [-0.3, -0.2, -1],
    headPitch: -lean * 0.7,
  };
}
// c: 0 = standing relaxed, 1 = crouched "walking in" ready position
function readyPose(x, z, yaw, c) {
  return {
    x, z, yaw, hipY: lerp(0.96, 0.8, c), lean: lerp(0.02, 0.42, c), headPitch: lerp(0, -0.4, c),
    footL: [lerp(0.12, 0.22, c), 0.08, lerp(0, 0.05, c)], footR: [lerp(-0.12, -0.22, c), 0.08, lerp(0, -0.05, c)],
    footYawL: 0.15, footYawR: -0.15,
    kneeL: [0.4, 0, 1], kneeR: [-0.4, 0, 1],
    handL: [lerp(0.24, 0.2, c), lerp(0.9, 0.62, c), lerp(0.03, 0.42, c)],
    handR: [lerp(-0.24, -0.2, c), lerp(0.9, 0.62, c), lerp(0.03, 0.42, c)],
    elbowL: [1, -0.5, -0.4], elbowR: [-1, -0.5, -0.4],
  };
}
function keeperPose(x, z, yaw, c) {
  return {
    x, z, yaw, hipY: lerp(0.9, 0.52, c), lean: lerp(0.15, 0.5, c), headPitch: lerp(-0.1, -0.5, c),
    footL: [0.26, 0.08, 0.02], footR: [-0.26, 0.08, 0.02], footYawL: 0.35, footYawR: -0.35,
    kneeL: [0.8, 0, 1], kneeR: [-0.8, 0, 1],
    handL: [0.07, lerp(1.0, 0.35, c), lerp(0.4, 0.48, c)], handR: [-0.07, lerp(1.0, 0.35, c), lerp(0.4, 0.48, c)],
    elbowL: [1, -0.6, 0], elbowR: [-1, -0.6, 0],
  };
}

// ---- running gait ----
// Per-leg cycle c in [0,1): stance (foot planted, sliding back under the hips at exactly the
// running speed so it stays fixed on the ground) then swing (heel kicks up behind, knee drives
// through, foot reaches forward). The two legs are half a cycle apart, so there is a flight phase.
const STANCE = 0.28;
const cadence = (v) => 2.4 + 0.22 * v;                     // steps per second
const gaitLift = (v) => clamp(0.05 + 0.05 * v, 0.07, 0.38);
function gaitFoot(c, a, lift, side, out) {
  c -= Math.floor(c);
  if (c < STANCE) { out.z = a * (1 - 2 * c / STANCE); out.y = 0.08; out.pitch = 0; }
  else {
    const s = (c - STANCE) / (1 - STANCE);
    out.z = -a + 2 * a * (0.5 - 0.5 * Math.cos(Math.PI * s));
    out.y = 0.08 + lift * Math.sin(Math.PI * s) * (1.15 - 0.5 * s);
    out.pitch = s < 0.6 ? 0.8 * Math.sin((Math.PI * s) / 0.6) : -0.2 * Math.sin((Math.PI * (s - 0.6)) / 0.4);
  }
  out.x = side * 0.09;
  return out;
}
function gaitPose(x, z, yaw, cL, v, lean) {
  const f = cadence(v), a = (v * STANCE) / f, lift = gaitLift(v);
  const L = gaitFoot(cL, a, lift, 1, {}), R = gaitFoot(cL + 0.5, a, lift, -1, {});
  const bend = clamp(v / 7, 0, 1);
  const sL = a > 1e-3 ? clamp(L.z / a, -1, 1) : 0, sR = -sL;
  const arm = 0.08 + 0.035 * v, rise = 0.14 * bend;
  return {
    x, z, yaw, sL,
    hipY: 0.925 - 0.035 * bend - (0.01 + 0.022 * bend) * Math.cos(4 * Math.PI * (cL - STANCE / 2)),
    lean: lean ?? 0.04 + 0.03 * v, headPitch: -(lean ?? 0.1) * 0.7,
    hipYaw: -0.14 * bend * sL, twist: 0.24 * bend * sL,
    footL: [L.x, L.y, L.z], footR: [R.x, R.y, R.z], footPitchL: L.pitch, footPitchR: R.pitch,
    kneeL: [0.1, 0, 1], kneeR: [-0.1, 0, 1],
    // arms pump opposite the legs, elbows bent, hands rising as they come forward
    handL: [0.19, 0.96 + rise * Math.max(0, sR) - 0.03 * bend * Math.max(0, -sR), 0.04 + arm * sR],
    handR: [-0.19, 0.96 + rise * Math.max(0, sL) - 0.03 * bend * Math.max(0, -sL), 0.04 + arm * sL],
    elbowL: [0.3, -0.2, -1], elbowR: [-0.3, -0.2, -1],
  };
}
// root-local point of a pose -> world
function toWorld(p, a, out) {
  const c = Math.cos(p.yaw ?? 0), s = Math.sin(p.yaw ?? 0);
  return out.set(p.x + a[0] * c + a[2] * s, a[1], p.z - a[0] * s + a[2] * c);
}
// Bowling actions. Speeds in m/s: v0 start of the run, v1 at take-off, v2 at release.
// uB/uF: back-foot and front-foot contact as fractions of the gather; ff: front foot z (popping crease -18.9).
const BOWL = {
  pace: { TA: 0.62, v0: 2.4, v1: 6.8, v2: 3.0, bound: 0.15, stride: 0.45, side: -1.45, uB: 0.55, uF: 0.8, ff: -19.02, x0: 0.38, vF: 4.2 },
  spin: { TA: 0.55, v0: 1.2, v1: 3.2, v2: 1.5, bound: 0.05, stride: 0.38, side: -1.2, uB: 0.55, uF: 0.8, ff: -19.0, x0: 0.22, vF: 2.6 },
};

// ---- batter: shot styles (visual only) ----
// Every shot reads as three body states: the backlift, contact (C) and the end of the follow-through (F).
//  yaw  hip yaw (+ opens the hips to the bowler)      tw   shoulders relative to the hips (counter-rotation)
//  lean spine lean the reach search prefers           wf   weight: 0 on the back foot .. 1 over the front foot
//  drop extra crouch (m)                              knee back knee down towards the ground (0..1)
//  roll spine side bend the reach search prefers      head extra head pitch (+ down, - up)
//  eL/eR elbow pole directions [contact, finish] (root-local: +x bowler, +y up, +z off side)
//  fin  finish, relative to the hips (root-local): hands H, bat direction toe (hands -> toe), face normal hint;
//       absent = the bat keeps the physics path (its own follow-through)
//  freeze: no follow-through, the bat stops just after contact and is held (blocks, dabs); give: soft hands (m)
//  hold seconds the finish is held before relaxing.  rev: the hands swap on the handle (reverse sweep)
const BS_STANCE = { yaw: 0.08, tw: 0.06, lean: 0.36, wf: 0.48, drop: 0, knee: 0, roll: 0, head: 0 };
const BS_BACKLIFT = { yaw: 0.0, tw: -0.1, lean: 0.34, wf: 0.42, drop: 0.02, knee: 0, roll: 0, head: 0 };
const BS_RELAX = { yaw: 0.4, tw: 0.1, lean: 0.14, wf: 0.5, drop: -0.05, knee: 0, roll: 0, head: 0 };
const E_DRIVE = { eL: [[1, 0.7, 0.1], [0.3, 1, -0.6]], eR: [[-0.3, -1, 0.3], [0.6, -0.4, 0.8]] };
const E_FLAT = { eL: [[0.6, -0.3, 0.6], [0.1, -0.2, -1]], eR: [[-0.6, -1, 0.1], [0.2, -1, 0.4]] };
const BAT_STYLE = {
  'straight drive': { ...E_DRIVE, C: { yaw: 0.28, tw: 0.08, lean: 0.48, wf: 0.75, drop: 0.03 }, F: { yaw: 0.6, tw: 0.3, lean: 0.4, wf: 0.85, drop: 0.02 },
    fin: { H: [0.18, 0.95, -0.08], toe: [-0.45, 0.35, -0.82], face: [0.3, 1, 0.3] }, hold: 0.75,
    FG: { yaw: 0.36, tw: 0.12, lean: 0.46, wf: 0.82, drop: 0.03 }, finG: { H: [0.42, 0.66, -0.02], toe: [0.6, 1, 0.02], face: [1, -0.6, 0] } },
  'cover drive': { ...E_DRIVE, C: { yaw: -0.06, tw: -0.18, lean: 0.5, wf: 0.78, drop: 0.04, roll: 0.1 }, F: { yaw: 0.3, tw: 0.15, lean: 0.42, wf: 0.85, drop: 0.03 },
    fin: { H: [0.12, 0.92, 0.05], toe: [-0.55, 0.3, -0.75], face: [0.4, 1, 0.5] }, hold: 0.75,
    FG: { yaw: 0.06, tw: -0.08, lean: 0.48, wf: 0.82, drop: 0.04, roll: 0.08 }, finG: { H: [0.38, 0.64, 0.14], toe: [0.5, 1, 0.35], face: [0.6, -0.4, 0.8] } },
  'on drive': { ...E_DRIVE, C: { yaw: 0.55, tw: 0.2, lean: 0.46, wf: 0.75, drop: 0.03 }, F: { yaw: 0.85, tw: 0.4, lean: 0.38, wf: 0.85 },
    fin: { H: [0.15, 0.95, -0.2], toe: [-0.3, 0.35, -0.9], face: [0.2, 1, 0] }, hold: 0.7,
    FG: { yaw: 0.62, tw: 0.26, lean: 0.44, wf: 0.82 }, finG: { H: [0.38, 0.66, -0.16], toe: [0.5, 1, -0.3], face: [0.6, -0.4, -0.8] } },
  // wristy flick off the pads: the face rolls over, the bat finishes low round towards mid-wicket
  flick: { eL: [[1, 0.5, 0.1], [0.4, -0.2, -1]], eR: [[-0.3, -1, 0.3], [0.2, -1, -0.2]], C: { yaw: 0.45, tw: 0.2, lean: 0.48, wf: 0.75, drop: 0.03 }, F: { yaw: 0.8, tw: 0.42, lean: 0.42, wf: 0.8 },
    fin: { H: [0.3, 0.38, -0.36], toe: [-0.4, 0.05, -0.9], face: [0, -1, 0.25] }, hold: 0.6 },
  // back foot, straight bat: up on the toes, a short punch with the face to cover / point
  'back-foot punch': { ...E_DRIVE, C: { yaw: 0.05, tw: -0.22, lean: 0.24, wf: 0.32, drop: -0.05, roll: 0.1 }, F: { yaw: 0.15, tw: -0.12, lean: 0.24, wf: 0.36, drop: -0.06 },
    fin: { H: [0.36, 0.78, 0.14], toe: [0.2, 1, 0.3], face: [0.6, 0.1, 0.8] }, eL: [[1, 0.7, 0.1], [1, 0.6, 0.2]], eR: [[-0.3, -1, 0.3], [-0.3, -1, 0.3]], hold: 0.6 },
  // back foot, straight bat, tall: driven back past the bowler, the bat finishing straight up
  'back-foot drive': { ...E_DRIVE, C: { yaw: 0.2, tw: 0.04, lean: 0.24, wf: 0.36, drop: -0.06 }, F: { yaw: 0.3, tw: 0.1, lean: 0.24, wf: 0.42, drop: -0.06 },
    fin: { H: [0.34, 0.86, -0.02], toe: [0.15, 1, 0.04], face: [1, 0, 0.1] }, eL: [[1, 0.7, 0.1], [1, 0.6, 0.15]], eR: [[-0.3, -1, 0.3], [-0.3, -1, 0.3]], hold: 0.65 },
  'inside-out': { ...E_DRIVE, C: { yaw: -0.05, tw: -0.22, lean: 0.48, wf: 0.7, drop: 0.02 }, F: { yaw: 0.35, tw: 0.2, lean: 0.25, wf: 0.8 },
    fin: { H: [0.14, 1.0, 0.02], toe: [-0.6, 0.25, -0.75], face: [0.4, 1, 0.5] }, hold: 0.8 },
  'leg glance': { eL: [[1, 0.4, 0.3], [1, 0.3, 0]], eR: [[-0.4, -1, 0.3], [-0.3, -1, 0.2]], C: { yaw: 0.35, tw: 0.25, lean: 0.5, wf: 0.7 }, F: { yaw: 0.45, tw: 0.3, lean: 0.48, wf: 0.72 },
    freeze: 0.25, give: 0.02, hold: 0.55 },
  'forward defence': { eL: [[1, 0.6, 0.2], [1, 0.6, 0.2]], eR: [[-0.3, -1, 0.3], [-0.3, -1, 0.3]], C: { yaw: 0.12, tw: 0.0, lean: 0.62, wf: 0.78, drop: 0.05 }, F: { yaw: 0.12, tw: 0.0, lean: 0.62, wf: 0.78, drop: 0.05 },
    freeze: 0.1, give: 0.04, hold: 0.45 },
  'back defence': { eL: [[1, 0.8, 0.1], [1, 0.8, 0.1]], eR: [[-0.3, -1, 0.3], [-0.3, -1, 0.3]], C: { yaw: 0.25, tw: 0.0, lean: 0.25, wf: 0.25, drop: -0.04 }, F: { yaw: 0.25, tw: 0.0, lean: 0.25, wf: 0.25, drop: -0.04 },
    freeze: 0.1, give: 0.04, hold: 0.45 },
  'square cut': { ...E_FLAT, C: { yaw: 0.15, tw: -0.3, lean: 0.32, wf: 0.3, drop: 0.02, roll: 0.15 }, F: { yaw: 0.45, tw: 0.25, lean: 0.25, wf: 0.4 },
    fin: { H: [0.25, 0.42, 0.28], toe: [-0.25, -0.2, -0.95], face: [0, -1, 0.2] }, hold: 0.6 },
  'late cut': { ...E_FLAT, C: { yaw: 0.05, tw: -0.4, lean: 0.4, wf: 0.3, drop: 0.04, roll: 0.15 }, F: { yaw: 0.05, tw: -0.4, lean: 0.42, wf: 0.32, drop: 0.05 },
    freeze: 0.3, give: 0.02, hold: 0.5 },
  'upper cut': { eL: [[0.6, -0.2, 0.6], [0.4, 0.6, 0.6]], eR: [[-0.6, -1, 0.1], [-0.4, -1, 0.3]], C: { yaw: 0.2, tw: -0.25, lean: 0.05, wf: 0.3, drop: -0.03, roll: 0.15 }, F: { yaw: 0.35, tw: -0.05, lean: 0.0, wf: 0.32, drop: -0.04, head: -0.2 },
    fin: { H: [0.0, 0.68, 0.5], toe: [-0.15, 0.4, 0.9], face: [0.2, 1, -0.3] }, hold: 0.6 },
  pull: { ...E_FLAT, C: { yaw: 0.95, tw: 0.35, lean: 0.2, wf: 0.3, drop: 0.0 }, F: { yaw: 1.35, tw: 0.55, lean: 0.18, wf: 0.4 },
    fin: { H: [-0.12, 0.5, -0.32], toe: [-0.75, 0.0, -0.4], face: [0, -1, 0.3] }, hold: 0.6, pivot: 0.75 },
  hook: { ...E_FLAT, C: { yaw: 1.05, tw: 0.45, lean: 0.05, wf: 0.28, drop: -0.03, roll: -0.1 }, F: { yaw: 1.5, tw: 0.6, lean: 0.02, wf: 0.35, head: -0.15 },
    fin: { H: [-0.1, 0.82, -0.3], toe: [-0.45, 0.25, -0.85], face: [0, -1, 0.2] }, hold: 0.6, pivot: 0.95 },
  sweep: { eL: [[0.6, -0.4, 0.5], [0.1, -0.3, -1]], eR: [[-0.4, -1, 0.2], [0.2, -1, 0.3]], C: { yaw: 0.5, tw: 0.25, lean: 0.6, wf: 0.68, drop: 0.05, knee: 1 }, F: { yaw: 0.8, tw: 0.5, lean: 0.55, wf: 0.66, drop: 0.05, knee: 1 },
    fin: { H: [0.05, 0.12, -0.38], toe: [-0.7, -0.05, -0.6], face: [0, -1, 0.3] }, hold: 0.6 },
  'slog sweep': { eL: [[0.6, -0.4, 0.5], [0.2, 0.8, -0.6]], eR: [[-0.4, -1, 0.2], [0.4, -0.6, 0.6]], C: { yaw: 0.6, tw: 0.3, lean: 0.55, wf: 0.66, drop: 0.04, knee: 1 }, F: { yaw: 1.1, tw: 0.6, lean: 0.35, wf: 0.62, drop: 0.02, knee: 0.9 },
    fin: { H: [0.0, 0.9, -0.25], toe: [-0.55, 0.55, 0.3], face: [0, 0.3, -1] }, hold: 0.75 },
  'reverse sweep': { rev: true, eL: [[0.5, -1, 0.2], [0.4, -1, 0.5]], eR: [[0.2, -0.4, -1], [0.1, -0.3, -1]], C: { yaw: 0.2, tw: -0.3, lean: 0.6, wf: 0.68, drop: 0.05, knee: 1 }, F: { yaw: -0.05, tw: -0.55, lean: 0.55, wf: 0.66, drop: 0.05, knee: 1 },
    fin: { H: [0.12, 0.18, 0.38], toe: [-0.5, 0.0, 0.85], face: [0, -1, -0.3] }, hold: 0.6 },
  scoop: { eL: [[0.6, -1, 0.3], [0.6, -0.6, 0.6]], eR: [[-0.2, -1, 0.3], [-0.2, -1, 0.3]], C: { yaw: 0.2, tw: 0.05, lean: 0.4, wf: 0.6, drop: 0.24, knee: 0.35 }, F: { yaw: 0.2, tw: 0.05, lean: 0.25, wf: 0.58, drop: 0.24, knee: 0.35, head: -0.3 },
    fin: { H: [0.32, 0.55, 0.05], toe: [0.75, 0.55, -0.1], face: [-0.3, 1, 0] }, hold: 0.6 },
};
function batStyle(name) {
  if (BAT_STYLE[name]) return BAT_STYLE[name];
  if (/reverse|switch/.test(name)) return BAT_STYLE['reverse sweep'];
  if (/slog/.test(name)) return BAT_STYLE['slog sweep'];
  if (/sweep/.test(name)) return BAT_STYLE.sweep;
  if (/scoop|ramp|paddle|dilscoop/.test(name)) return BAT_STYLE.scoop;
  if (/upper/.test(name)) return BAT_STYLE['upper cut'];
  if (/late|glide|dab/.test(name)) return BAT_STYLE['late cut'];
  if (/cut/.test(name)) return BAT_STYLE['square cut'];
  if (/punch/.test(name)) return BAT_STYLE['back-foot punch'];
  if (/back.?foot/.test(name)) return BAT_STYLE['back-foot drive'];
  if (/flick|whip/.test(name)) return BAT_STYLE.flick;
  if (/hook/.test(name)) return BAT_STYLE.hook;
  if (/pull/.test(name)) return BAT_STYLE.pull;
  if (/glance|clip/.test(name)) return BAT_STYLE['leg glance'];
  if (/back.*def|block/.test(name)) return BAT_STYLE['back defence'];
  if (/defen/.test(name)) return BAT_STYLE['forward defence'];
  if (/inside/.test(name)) return BAT_STYLE['inside-out'];
  if (/cover|off drive/.test(name)) return BAT_STYLE['cover drive'];
  if (/on drive|lofted on/.test(name)) return BAT_STYLE['on drive'];
  return BAT_STYLE['straight drive'];
}
const lerp3 = (a, b, k, out) => { out[0] = lerp(a[0], b[0], k); out[1] = lerp(a[1], b[1], k); out[2] = lerp(a[2], b[2], k); return out; };
// up-and-down bump over u in [a, b] (foot lifts while it steps)
const hump = (u, a, b) => (u > a && u < b ? Math.sin(Math.PI * (u - a) / (b - a)) : 0);
// progress of a step window: 0 before a, 1 after b, eased in between
const win = (u, a, b) => smooth((u - a) / (b - a));
const BS_LEAVE = { yaw: -0.15, tw: -0.2, lean: 0.18, wf: 0.4, drop: -0.03, roll: -0.12 };
// ducking under a bouncer: knees bend, the chest folds forward, the head goes down under the ball
const BS_DUCK = { yaw: 0.15, tw: 0.0, lean: 0.85, wf: 0.5, drop: 0.3, roll: 0 };
const INERT = ['hipX', 'hipY', 'hipZ', 'hipYaw', 'hipRoll', 'hipPitch', 'twist', 'footYawR', 'footPitchR', 'footYawL'];
const QI = new THREE.Quaternion();
const FLIP_Y = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const V3 = () => new THREE.Vector3();

export class Animator {
  constructor(S) {
    this.S = S;
    this.prevState = null;
    this.relT = 0;
    this.lean = 0.3; this.roll = 0;
    this.bt = { v: {}, ft: {}, fw: V(), bw: V(), fo: V(), bo: V(), io: {}, ip: {}, ho: V(), qo: new THREE.Quaternion(),
      eL: [0, 0, 0], eR: [0, 0, 0], sL: V(), sR: V(), sc: V(),
      lf: V(), lb: V(), lh: V(), lq: new THREE.Quaternion(), ls: V(), sr: {}, hs: [0, 0], q0: new THREE.Quaternion(), eu: new THREE.Euler() };
    this.bowl = { cyc: 0, ftW: null };
    this.fs = S.fielders.map(() => ({ px: null, pz: 0, v: 0, phase: Math.random() * 6, yaw: 0, crouch: 0 }));
    this.ns = { px: null, pz: 0, phase: 0 };
    this.tmp = { a: V(), b: V(), c: V(), d: V(), e: V() };
    this.bw = { fl: V(), fr: V(), hl: V(), hr: V(), kl: V(), kr: V(), e1: V(), e2: V() };
    this.time = 0;
    this.vbat = { H: V(), Hs: V(), Hb: V(), Hf: V(), Y: V(), qF: new THREE.Quaternion(), q: new THREE.Quaternion(), qS: new THREE.Quaternion(),
      qB: new THREE.Quaternion(), qG: new THREE.Quaternion(), qP: new THREE.Quaternion(), m: new THREE.Matrix4(), one: new THREE.Vector3(1, 1, 1) };
  }

  update(g, dt) {
    this.time += dt;
    // time since release: exact while the ball is live, so the hand meets the ball at release
    if (g.state === 'runup') this.relT = 0;
    else if (g.state === 'play') this.relT = g.t;
    else this.relT += dt;
    this.prevState = g.state;
    this.bowler(g, dt);
    this.batsman(g, dt);
    this.fielders(g, dt);
    this.umpire(g);
    this.nonStriker(g, dt);
    for (const { mesh, ch } of this.S.blobs) {
      mesh.position.set(ch.root.position.x, 0.012, ch.root.position.z);
      mesh.visible = ch.root.visible;
    }
  }

  // time until release during the run-up (s); negative after release
  toRelease(g) {
    if (g.state === 'runup' && g.del) return g.del.runup - g.t;
    return -this.relT;
  }

  // ---------------- batsman ----------------
  // Built from the game state every frame (pure visuals):
  //  - feet: game.batterFoot (they really move there and the pads follow them); a foot lifts while it
  //    steps, a dance down the pitch is shown as two chasse steps, and planted feet never slide
  //  - bat: its own stance, trigger and backlift before the swing; exactly the physics bat from PHI_BLEND
  //    through contact; then the shot's own finish (BAT_STYLE), a hold, and a relax back to neutral
  //  - hips, shoulders and weight: BAT_STYLE, blended backlift -> contact -> finish by the swing angle
  //  - arms: two-bone IK to the handle; the spine bends (a small search) so both hands reach it
  // Discrete changes (a new ball, a shot re-chosen mid-swing) are inertialised: the old pose decays
  // smoothly into the new one instead of popping.
  batsman(g, dt) {
    const ch = this.S.batsman, bat = g.bat, pose = bat.cur, body = g.body, t = this.tmp, B = this.bt;
    const shotName = g.batterShot || '';
    const released = g.state !== 'runup' && g.state !== 'menu';
    // before a shot is chosen the body gets ready for the footwork the batter has picked
    const st = shotName && shotName !== 'leave' ? batStyle(shotName)
      : BAT_STYLE[g.batterFoot.mode === 'back' ? 'back defence' : 'forward defence'];
    const now = this.relT;
    // a drive kept along the ground is checked (the bat stops high in front, face to the target);
    // only a lofted drive flows all the way over the shoulder
    const checked = !!st.finG && !g.played?.power;
    // leaving a head-high ball: duck under it
    const duck = !!(g.leaving && (g.duckCheck ? g.duckCheck() : g.ducking));
    // what was rendered last frame (the Presenter may have posed the batter since): the source for inertialising
    B.lf.copy(ch.L.L.foot.position); B.lb.copy(ch.L.R.foot.position);
    this.S.bat.matrix.decompose(B.lh, B.lq, B.ls);
    // ---- per-ball clocks ----
    let jump = false;
    if (g.state !== B.state) {
      if (g.state === 'runup' || g.state === 'menu') { B.tS = null; B.tL = null; B.tF = null; B.ft = {}; jump = B.state != null; }
      B.state = g.state;
    }
    if (shotName !== B.shot) { if (shotName && released) jump = true; B.shot = shotName; }
    if (bat.started && bat.phi < (B.phi ?? -9) - 0.3) jump = true;          // a combination shot restarted the swing
    B.phi = bat.started ? bat.phi : -9;
    if (bat.started && bat.swinging) B.tS = now - Math.max(0, bat.t);       // when the swing began (kept after it stops)
    else if (!bat.started) B.tS = null;
    if (g.leaving) { if (B.tL == null) B.tL = now; } else B.tL = null;
    const edgy = (g.lastEdge && g.batHit) || g.lastTiming?.verdict === 'missed';
    if (edgy) { if (B.tF == null) B.tF = now; } else B.tF = null;
    // ---- phases ----
    const tr = this.toRelease(g);
    const trig = g.state === 'menu' ? 0 : g.state === 'runup' ? smooth((0.5 - tr) / 0.3) : 1;   // trigger as the bowler gathers
    const lift = g.state === 'menu' ? 0 : g.state === 'runup' ? smooth((0.4 - tr) / 0.32) : 1;  // backlift
    const phiT = bat.phiT;
    const pc = bat.started ? smooth((bat.phi - PHI_BACK) / (phiT - PHI_BACK)) : 0;          // towards contact
    // The physics bat whips through contact in a few milliseconds, so the follow-through runs on its own
    // clock: seconds since the bat passed just beyond contact (from the swing clock, so it scrubs exactly)
    let tFt = -1;
    if (bat.started && B.tS != null) {
      const key = phiT + '|' + bat.drive + '|' + bat.omegaMax;
      if (B.ttcKey !== key) { B.ttcKey = key; B.ttcX = bat.timeToContact(phiT + 0.25, bat.drive); }
      tFt = now - B.tS - B.ttcX;
      if (bat.phi < phiT + 0.25) tFt = Math.min(tFt, -1e-3);
    }
    const ftU = clamp(tFt / 0.42, 0, 1);
    const ftE = 1 - (1 - ftU) ** 3;                                                          // ease-out
    const pf = bat.started ? Math.max(ftE, 0.25 * smooth((bat.phi - phiT) / 0.6)) : 0;      // towards the finish
    this.leaveK = g.leaving ? Math.min(1, (this.leaveK || 0) + dt / 0.2) : 0;
    const lv = smooth(this.leaveK);
    const tEnd = B.tS != null ? B.tS + (B.ttcX ?? 0.1) + 0.42 + (st.hold ?? 0.6) : B.tL != null ? B.tL + 1.1 : null;
    const rl = tEnd == null ? 0 : smooth((now - tEnd) / 0.9);                                // relax
    const aF = B.tF == null ? 9 : now - B.tF;
    const fl = smooth(aF / 0.07) * (1 - smooth((aF - 0.12) / 0.5));                           // flinch
    // ---- feet ----
    const bf = g.batterFoot;
    const step = (k) => {
      const cur = bf[k], T = bf[k + 'T'];
      let s = B.ft[k];
      if (!s || Math.hypot(s.tx - T.x, s.tz - T.z) > 0.01) s = B.ft[k] = { sx: cur.x, sz: cur.z, tx: T.x, tz: T.z };
      s.tot = Math.hypot(s.tx - s.sx, s.tz - s.sz);
      s.u = s.tot > 0.03 ? clamp(1 - Math.hypot(T.x - cur.x, T.z - cur.z) / s.tot, 0, 1) : 1;
      return s;
    };
    const sF = step('front'), sB = step('back');
    // body values: stance -> backlift -> contact -> finish (-> leave) -> relax. The weight, lean and crouch
    // arrive with the footwork (head over the front knee as the stride lands), so the head stays still
    // while the bat comes down; the hips and shoulders turn with the swing itself.
    const sMove = released && bf.mode !== 'none' ? (bf.mode === 'back' ? (sB.tot > 0.05 ? sB.u : 1) : (sF.tot > 0.05 ? sF.u : 1)) : 0;
    const pSet = Math.max(pc, smooth(sMove));
    const V = B.v;
    for (const key in BS_STANCE) {
      const d = BS_STANCE[key];
      let v = lerp(d, BS_BACKLIFT[key], lift);
      v = lerp(v, st.C[key] ?? d, key === 'yaw' || key === 'tw' ? pc : pSet);
      v = lerp(v, (checked ? st.FG[key] : undefined) ?? st.F[key] ?? st.C[key] ?? d, pf);
      v = lerp(v, (duck ? BS_DUCK : BS_LEAVE)[key] ?? d, lv);
      V[key] = lerp(v, BS_RELAX[key], rl);
    }
    const F = B.fw, Bk = B.bw;
    F.set(bf.front.x, 0, bf.front.z); Bk.set(bf.back.x, 0, bf.back.z);
    let liftF = 0, liftB = 0;
    if (bf.mode === 'down' && sF.tot > 0.3) {
      // dancing down the pitch: two quick chasse steps (front foot leads, back foot closes up behind it)
      const u = 0.5 * (sF.u + sB.u);
      const uf = 0.5 * win(u, 0, 0.3) + 0.5 * win(u, 0.5, 0.8), ub = 0.5 * win(u, 0.2, 0.5) + 0.5 * win(u, 0.7, 1);
      F.set(lerp(sF.sx, sF.tx, uf), 0, lerp(sF.sz, sF.tz, uf));
      Bk.set(lerp(sB.sx, sB.tx, ub), 0, lerp(sB.sz, sB.tz, ub));
      liftF = 0.07 * (hump(u, 0, 0.3) + hump(u, 0.5, 0.8));
      liftB = 0.06 * (hump(u, 0.2, 0.5) + hump(u, 0.7, 1));
    } else {
      if (sF.tot > 0.05) liftF = Math.min(0.11, 0.05 + 0.06 * sF.tot) * hump(sF.u, 0, 1);
      if (sB.tot > 0.05) liftB = Math.min(0.08, 0.04 + 0.05 * sB.tot) * hump(sB.u, 0, 1);
    }
    // feet snapped back to the stance for a new ball walk back instead of teleporting
    if (jump) {
      B.fo.set(B.lf.x - F.x, 0, B.lf.z - F.z); B.bo.set(B.lb.x - Bk.x, 0, B.lb.z - Bk.z);
      if (B.fo.length() > 1.2 || B.bo.length() > 1.2) { B.fo.set(0, 0, 0); B.bo.set(0, 0, 0); }  // walked/ran off: no slide
    }
    const kIn = Math.exp(-dt * 7);
    B.fo.multiplyScalar(kIn); B.bo.multiplyScalar(kIn);
    F.add(B.fo); Bk.add(B.bo);
    // pull / hook: after contact the batter pivots on the back foot, the front leg swinging round to the
    // leg side as the hips open (visual only, after contact: the pads and LBW use the real feet)
    let piv = 0;
    if (st.pivot && bat.started && ftE > 0 && !g.leaving) {
      piv = st.pivot * ftE * (1 - rl);
      const vx = F.x - Bk.x, vz = F.z - Bk.z, c = Math.cos(piv), s = Math.sin(piv);
      F.set(Bk.x + vx * c + vz * s, 0, Bk.z - vx * s + vz * c);
      liftF += 0.06 * hump(ftE, 0, 0.8);
    }
    liftF += Math.min(0.06, B.fo.length() * 0.3); liftB += Math.min(0.06, B.bo.length() * 0.3);
    const bx = body.x, bz = body.z;
    const fL = [bz - F.z, 0, F.x - bx], bL = [bz - Bk.z, 0, Bk.x - bx];   // root-local: +x bowler, +z off side
    // trigger: the back foot goes back and across, the front foot presses forward a touch
    const kTB = sB.tot > 0.05 ? 1 - sB.u : 1, kTF = sF.tot > 0.05 ? 1 - sF.u : 1;
    bL[0] -= 0.03 * trig * kTB; bL[2] += 0.05 * trig * kTB;
    fL[0] += 0.03 * trig * kTF; fL[2] += 0.03 * trig * kTF;
    liftB += 0.03 * hump(trig, 0.02, 0.98) * kTB; liftF += 0.025 * hump(trig, 0.02, 0.98) * kTF;
    const k = clamp((fL[0] - bL[0] - 0.47) / 0.5, 0, 1);                       // how far the front foot strode
    const kb = bf.mode === 'back' ? clamp((-0.97 - bf.back.z) / 0.5, 0, 1) : 0; // back in the crease
    // back heel lifts as the weight goes forward (and the back foot is on its toes for a kneeling shot)
    const heel = Math.max(clamp((V.wf - 0.6) / 0.2, 0, 1) * (0.5 + 0.5 * k), V.knee, 0.6 * pf * clamp((V.yaw - 0.6) / 0.6, 0, 1));
    fL[1] = 0.08 + liftF; bL[1] = 0.08 + liftB + 0.05 * heel;
    // ---- hips and trunk: weight shift between the feet, counter-rotated shoulders ----
    const p = {
      x: bx, z: bz, yaw: Math.PI / 2,
      // (the hips stay between the feet; the head gets over the front knee through the spine lean)
      hipX: lerp(bL[0], fL[0], 0.25 + 0.4 * V.wf) + 0.06, hipZ: lerp(bL[2], fL[2], 0.25 + 0.4 * V.wf) - 0.1,
      hipY: 0.865 - 0.025 * trig - 0.08 * k + 0.03 * kb - V.drop - 0.3 * V.knee - 0.02 * fl,
      hipYaw: V.yaw, hipRoll: -0.06 * k, hipPitch: 0.2 - 0.08 * k + 0.12 * V.knee,
      twist: V.tw,
      footR: bL, footL: fL,
      footYawR: 0.05 + 0.4 * kb + 0.6 * heel * clamp(V.yaw / 0.8, 0.3, 1.2),
      footPitchR: -0.65 * heel,
      footYawL: 0.35 + 0.15 * k - 0.3 * kb + 0.35 * clamp(V.yaw - 0.6, 0, 1) * (1 - V.knee) + 0.8 * piv,
      footPitchL: -0.25 * clamp(V.yaw - 0.9, 0, 0.6) * (1 - V.wf),
      // knees over the toes (towards point); for a kneeling shot the back knee drops to the ground
      kneeL: [0.55 + 0.3 * V.knee, 0.1 * V.knee, 1], kneeR: [lerp(-0.05, 0.35, V.knee), -0.9 * V.knee, lerp(1, 0.5, V.knee)],
    };
    for (const key of INERT) {
      const o = B.io;
      if (jump && B.ip[key] != null) o[key] = B.ip[key] - p[key];
      o[key] = (o[key] || 0) * Math.exp(-dt * (bat.started ? 30 : 8));
      p[key] += o[key];
    }
    // no knee hyperextension: lower the hips until both legs reach their feet with a soft knee
    const legGuard = () => {
      for (let it = 0; it < 3; it++) {
        ch.setFK({ ...p, lean: 0, roll: 0 });
        let ex = 0;
        for (const s of ['L', 'R']) {
          ch.mk['h' + s].getWorldPosition(t.a);
          ch.root.localToWorld(t.b.fromArray(p['foot' + s]));
          ex = Math.max(ex, t.a.distanceTo(t.b) - 0.885);
        }
        if (ex <= 0.002) break;
        p.hipY -= ex * 1.2;
      }
    };
    legGuard();
    for (const key of INERT) B.ip[key] = p[key];
    // ---- visual bat ----
    const vb = this.vbat;
    const L2W = (l, out) => out.set(bx + l[2], l[1], bz - l[0]);             // root-local point -> world
    const D2W = (l, out) => out.set(l[2], l[1], -l[0]);                      // root-local direction -> world
    const hipW = L2W([p.hipX, p.hipY, p.hipZ], t.e);
    // stance: hands against the front thigh, handle leaning towards the bowler, toe grounded behind the back toe
    // while the bowler runs in the batter taps the bat in the crease, then is still for the trigger
    const tapK = g.state === 'runup' ? smooth((tr - 0.75) / 0.25) * (1 - smooth((tr - 2.6) / 0.3)) : 0;
    const tap = tapK > 0 ? 0.045 * tapK * Math.max(0, Math.sin(2 * Math.PI * 1.5 * tr)) ** 2 : 0;
    vb.Hs.set(bx + 0.27 + 0.03 * trig, 0.875 - 0.02 * trig + tap, bz - 0.1);
    batBasis(vb.qS, t.a.set(bx + 0.34, 0.02, bz + 0.17).sub(vb.Hs), t.b.set(0.1, 0, -1));
    // backlift: high and straight, hands up by the back shoulder, toe pointing up, face open towards gully
    // (it rides with the hips, so the hands stay with the body as the feet move)
    // a power hit armed (Space) shows in a bigger backlift: hands higher and further back, toe higher
    if (!bat.started) B.pw = lerp(B.pw || 0, g.powerOn ? 1 : 0, 1 - Math.exp(-dt * 6));
    const pw = B.pw || 0;
    vb.Hb.copy(hipW).add(D2W([-0.22 - 0.07 * pw, 0.36 + 0.12 * pw, 0.25 + 0.03 * pw], t.a));
    batBasis(vb.qB, t.a.set(0.18 - 0.12 * pw, 0.82 + 0.1 * pw, 0.55), t.b.set(0.75, -0.1, 0.6));
    vb.H.lerpVectors(vb.Hs, vb.Hb, lift);
    vb.q.slerpQuaternions(vb.qS, vb.qB, lift);
    if (lv > 0) {
      // leave: bat lifted high over the shoulder, arms up and out of the line
      if (duck) {
        // ducking: bat tucked down by the body, toe pointing down behind, out of the ball's path
        vb.Hf.copy(hipW).add(D2W([0.16, 0.02, 0.12], t.a));
        batBasis(vb.qF, D2W([-0.35, -1, 0.1], t.b), D2W([0.1, 0, 1], t.c));
      } else {
        vb.Hf.set(bx - 0.02, 1.74, bz + 0.1);
        batBasis(vb.qF, t.a.set(0.12, 0.8, 0.6), t.b.set(0.9, 0.2, 0.1));
      }
      vb.H.lerp(vb.Hf, lv);
      vb.q.slerp(vb.qF, lv);
    }
    const w = bat.started ? smooth((bat.phi - PHI_BACK) / (PHI_BLEND - PHI_BACK)) : 0;
    if (w > 0) {
      vb.m.makeBasis(t.a.set(pose.X.x, pose.X.y, pose.X.z), t.b.set(pose.Y.x, pose.Y.y, pose.Y.z), t.c.set(pose.Z.x, pose.Z.y, pose.Z.z));
      vb.qP.setFromRotationMatrix(vb.m);
      vb.H.lerp(t.d.set(pose.H.x, pose.H.y, pose.H.z), w);
      vb.q.slerp(vb.qP, w);
    }
    let wfin = 0;
    if (bat.started && st.freeze) {
      // blocks and dabs: the bat stops just after contact and is held there, the hands giving a little
      wfin = smooth((bat.phi - phiT - 0.03) / st.freeze);
      if (wfin > 0) {
        const hp = bat.poseAt(phiT + 0.1);
        vb.m.makeBasis(t.a.set(hp.X.x, hp.X.y, hp.X.z), t.b.set(hp.Y.x, hp.Y.y, hp.Y.z), t.c.set(hp.Z.x, hp.Z.y, hp.Z.z));
        vb.qF.setFromRotationMatrix(vb.m);
        vb.Hf.set(hp.H.x, hp.H.y, hp.H.z).addScaledVector(t.c, -(st.give || 0));
        vb.H.lerp(vb.Hf, wfin);
        vb.q.slerp(vb.qF, wfin);
      }
    } else if (bat.started && st.fin) {
      // the shot's own finish (high over the shoulder for drives, round the body for pulls, ...)
      wfin = ftE;
      if (wfin > 0) {
        const f = checked ? st.finG : st.fin;
        vb.Hf.copy(hipW).add(D2W(f.H, t.a));
        batBasis(vb.qF, D2W(f.toe, t.b), D2W(f.face, t.c));
        vb.H.lerp(vb.Hf, wfin);
        vb.q.slerp(vb.qF, wfin);
      }
    }
    if (rl > 0) {
      // relaxed: bat held in front, toe down by the front foot, face to the bowler
      vb.Hf.copy(hipW).add(D2W([0.3, 0.02, 0.14], t.a));
      batBasis(vb.qF, D2W([0.28, -1, 0.12], t.b), D2W([1, 0, 0.15], t.c));
      vb.H.lerp(vb.Hf, rl);
      vb.q.slerp(vb.qF, rl);
    }
    // inertialise discrete changes (new ball, shot re-chosen)
    if (jump && B.lh.distanceTo(vb.H) < 1.5) { B.ho.subVectors(B.lh, vb.H); B.qo.copy(B.lq).multiply(B.q0.copy(vb.q).invert()); }
    const kq = 1 - Math.exp(-dt * (bat.started ? 30 : 8));
    B.ho.multiplyScalar(1 - kq); B.qo.slerp(QI, kq);
    vb.H.add(B.ho); vb.q.premultiply(B.qo);
    this.S.bat.matrix.compose(vb.H, vb.q, vb.one);
    // ---- hands on the handle: top (left) glove just under the knob, bottom (right) glove below it.
    // Reverse sweep: the hands swap over on the handle during the downswing.
    const rev = (st.rev || g.batterHands === 'reversed') && bat.started && !g.leaving ? smooth(pc * 2.5) : 0;
    const Y = vb.Y.set(0, 1, 0).applyQuaternion(vb.q);
    const top = t.c.copy(vb.H).addScaledVector(Y, -lerp(0.06, 0.155, rev));
    const bot = t.d.copy(vb.H).addScaledVector(Y, -lerp(0.155, 0.06, rev));
    if (rev > 0.5) vb.qG.copy(vb.q).multiply(FLIP_Y); else vb.qG.copy(vb.q);
    // elbows: top elbow high and pointing at the bowler for vertical-bat shots, both tucked for cross-bat shots
    const eL = lerp3(lerp3([1, -0.4, 0.35], [1, 0.5, 0.35], lift, B.eL), (st.eL || E_DRIVE.eL)[0], pc, B.eL);
    lerp3(eL, checked ? [1, 0.6, 0.15] : (st.eL || E_DRIVE.eL)[1], wfin, eL); lerp3(eL, duck ? [0.6, -0.6, 0.6] : [0.9, 0.6, 0], lv, eL); lerp3(eL, [1, -0.6, 0.3], rl, eL);
    const eR = lerp3(lerp3([-0.35, -1, 0.25], [-0.35, -1, -0.2], lift, B.eR), (st.eR || E_DRIVE.eR)[0], pc, B.eR);
    lerp3(eR, checked ? [-0.3, -1, 0.3] : (st.eR || E_DRIVE.eR)[1], wfin, eR); lerp3(eR, [-0.3, -1, -0.2], lv, eR); lerp3(eR, [-0.4, -1, 0.2], rl, eR);
    p.handL = top; p.handR = bot; p.gripQ = vb.qG; p.elbowL = eL; p.elbowR = eR;
    // ---- spine: bend so both hands can reach the bat, close to the shot's preferred lean ----
    const mid = t.e.addVectors(top, bot).multiplyScalar(0.5);
    const sL = B.sL, sR = B.sR, sc = B.sc, R = B.sr;
    const search = () => {
      ch.setFK({ ...p, lean: 0, roll: 0 });
      let best = Infinity;
      for (let i = 0; i <= 14; i++) {
        const lean = -0.26 + i * 0.08;
        for (let j = 0; j <= 10; j++) {
          const roll = -0.5 + j * 0.1;
          ch.spine.rotation.x = lean; ch.spine.rotation.z = roll;
          ch.spine.updateMatrixWorld(true);
          ch.mk.sL.getWorldPosition(sL); ch.mk.sR.getWorldPosition(sR);
          const dH = B.hd ? ch.head.getWorldPosition(sc).distanceTo(B.hd) : 0;
          sc.addVectors(sL, sR).multiplyScalar(0.5);
          const dL = sL.distanceTo(top), dR = sR.distanceTo(bot), dC = sc.distanceTo(mid);
          const cost = 12 * Math.max(0, dL - 0.54) ** 2 + 12 * Math.max(0, dR - 0.54) ** 2
            + 0.5 * (dC - 0.38) ** 2 + 0.15 * (lean - V.lean) ** 2 + 0.15 * (roll - V.roll) ** 2
            + 3 * dH * dH;   // head still
          if (cost < best) { best = cost; R.l = lean; R.r = roll; R.ex = Math.max(dL, dR) - 0.55; R.cx = mid.x - sc.x; R.cz = mid.z - sc.z; }
        }
      }
    };
    search();
    // Still out of reach (the physics bat is out where the ball is): the hips move towards the hands,
    // so the body agrees with the bat instead of the arms stretching.
    let shX = 0, shZ = 0;
    if (R.ex > 0.005) {
      const h = Math.hypot(R.cx, R.cz) || 1, m = Math.min(0.28, R.ex * 1.15);
      shX = (-R.cz / h) * m; shZ = (R.cx / h) * m;                            // world -> root-local
    }
    const ks = 1 - Math.exp(-dt * 25);
    B.hs[0] = lerp(B.hs[0], shX, ks); B.hs[1] = lerp(B.hs[1], shZ, ks);
    if (Math.abs(B.hs[0]) + Math.abs(B.hs[1]) > 0.004) {
      p.hipX += B.hs[0]; p.hipZ += B.hs[1];
      legGuard();
      search();
    }
    const bl = R.l, br = R.r;
    const kk = 1 - Math.exp(-28 * dt);
    this.lean = lerp(this.lean, bl, kk); this.roll = lerp(this.roll, br, kk);
    p.lean = this.lean - 0.1 * fl; p.roll = this.roll;
    ch.pose(p);
    ch.head.getWorldPosition(B.hd ??= V3());
    // ---- head: eyes level and still, on the bowler's hand in the run-up and on the ball after release
    if (g.state !== 'menu') {
      const look = g.state === 'runup' ? this.S.bowler.handW.R : t.a.set(g.ball.p.x, g.ball.p.y, g.ball.p.z);
      const hq = ch.head.quaternion;
      ch.head.lookAt(look);
      // limit how far the neck can turn from neutral
      const ang = 2 * Math.acos(Math.min(1, Math.abs(hq.w)));
      if (ang > 1.75) hq.slerp(QI, 1 - 1.75 / ang);
      // an edge or a miss: a small wince (head ducks and turns away)
      if (fl > 0) hq.multiply(B.q0.setFromEuler(B.eu.set(0.3 * fl, -0.25 * fl, 0)));
      ch.head.updateMatrixWorld(true);
    }
  }

  // ---------------- bowler ----------------
  // Run-up: a real running gait (planted feet, flight phase, arm pump) accelerating to the crease.
  // Gather: take off from the left foot into the bound, turn side-on in the air with the front arm
  // reaching high, land on the back foot parallel to the crease, then the braced front leg lands and
  // hips then shoulders whip round as the straight bowling arm comes over the top. Follow-through:
  // the arm sweeps down across the body, the back leg drives through, and the bowler peels away.
  bowler(g, dt) {
    const ch = this.S.bowler, st = this.bowl;
    const d = g.del;
    if (!d) { ch.pose(readyPose(0.6, -31, 0, 0)); return; }
    const P = d.spinner ? BOWL.spin : BOWL.pace;
    const R = d.runup, TA = P.TA, Tr = R - TA, { v0, v1, v2, uB, uF } = P;
    const aR = (v1 - v0) / Tr;
    const gz = (u) => TA * (v1 * u + 0.5 * (v2 - v1) * u * u); // distance travelled into the gather
    const zG = P.ff - P.stride - gz(uF);                         // hips at take-off
    const zStart = zG - (v0 * Tr + 0.5 * aR * Tr * Tr);
    const runZ = (tau) => zStart + v0 * tau + 0.5 * aR * tau * tau;
    const f0 = cadence(v0), f1 = cadence(v1);
    const cyc = (tau) => 0.5 * (f0 * tau + 0.5 * (f1 - f0) * tau * tau / Tr);
    const phi0 = STANCE - cyc(Tr); // the left foot leaves the ground exactly at take-off
    const x0 = P.x0;
    const leanRun = (tau) => lerp(0.32, 0.1, smooth(tau / Tr));
    const runPoseAt = (tau) => {
      const p = gaitPose(x0, runZ(tau), 0, phi0 + cyc(tau), v0 + aR * tau, leanRun(tau));
      // ball cradled at the chest, brought up under the chin over the last strides
      const k = smooth((tau - (Tr - 0.5)) / 0.45);
      p.handR = [lerp(-0.14, -0.06, k), lerp(1.1, 1.36, k) + 0.05 * (1 - k) * p.sL, lerp(0.24, 0.2, k) + 0.06 * (1 - k) * p.sL];
      p.elbowR = [-1, -0.6, -0.3];
      return p;
    };
    const tr = this.toRelease(g);
    if (g.state === 'menu') { ch.pose(readyPose(x0, zStart, 0, 0)); return; }

    if (g.state === 'runup' && tr > TA) {
      ch.pose(runPoseAt(Math.max(0, R - tr)));
      return;
    }
    // hips and feet at the key moments of the action
    const rootG = (u) => zG + gz(u);
    const aT = (v1 * STANCE) / f1, lift1 = gaitLift(v1);
    const L0 = gaitFoot(STANCE, aT, lift1, 1, {}), R0 = gaitFoot(STANCE + 0.5, aT, lift1, -1, {});
    const zTake = zG - aT;                      // left (take-off) foot
    const fb = rootG(uB) + 0.2;                 // back foot lands just ahead of the hips (leaning back)
    const ff = P.ff;                            // front foot lands on the popping crease
    const xL = x0 + 0.04, xR = x0 - 0.02;
    if (g.state === 'runup') {
      const u = clamp(1 - tr / TA, 0, 1);
      const B = this.bw, z = rootG(u);
      const yaw = keys([[0, 0], [0.2, -0.55], [0.45, P.side], [uB, P.side], [uF, P.side + 0.3], [0.92, P.side * 0.45], [1, -0.25]], u);
      const twist = keys([[0, 0], [0.45, -0.1], [uF, -0.32], [0.93, -0.05], [1, 0.15]], u);
      const p = {
        x: x0, z, yaw, twist,
        hipY: keys([[0, 0.86], [0.24, 0.86 + P.bound], [0.42, 0.86 + P.bound * 0.75], [uB, 0.84], [0.68, 0.81], [uF, 0.86], [1, 0.95]], u),
        lean: keys([[0, 0.1], [0.25, 0.02], [uB, -0.2], [uF - 0.04, -0.16], [uF, -0.06], [1, 0.28]], u),
        roll: keys([[0, 0], [uB, 0.12], [uF, 0.15], [0.93, -0.08], [1, -0.3]], u),
        headYaw: -(yaw + twist) * 0.92, headPitch: keys([[0, -0.05], [uB, 0.12], [1, 0.0]], u),
      };
      // front (left) foot: drives the knee up in the bound, reaches out and lands braced
      if (u < uF) {
        const dz = keys([[0, -aT], [0.25, 0.18], [uB, 0.1], [0.7, 0.32], [uF, P.stride]], u);
        const y = keys([[0, 0.08], [0.25, 0.44], [uB, 0.36], [0.72, 0.2], [uF, 0.08]], u);
        B.fl.set(lerp(x0 + 0.09, xL, smooth(u / uF)), y, u < 0.02 ? zTake : z + dz);
      } else B.fl.set(xL, 0.08, ff);
      // back (right) foot: swings through in the air, lands side-on, then drags towards the crease
      if (u < uB) {
        const dz = keys([[0, R0.z], [0.22, 0.28], [0.4, 0.34], [uB, fb - rootG(uB)]], u);
        const y = keys([[0, R0.y], [0.2, 0.32], [0.4, 0.18], [uB, 0.08]], u);
        B.fr.set(lerp(x0 - 0.09, xR, smooth(u / uB)), y, z + dz);
      } else {
        const k = smooth((u - uF) / (1 - uF));
        B.fr.set(xR, 0.08 + 0.03 * k, fb + 0.28 * k);
      }
      p.footL = B.fl; p.footR = B.fr;
      p.footYawL = keys([[0, 0], [uF, -0.25], [1, -0.25]], u) - yaw;
      p.footYawR = keys([[0, 0], [0.35, -1.1], [uB, -1.45], [1, -1.45]], u) - yaw;
      p.footPitchR = keys([[0, R0.pitch], [0.3, 0.3], [uB, 0], [uF, 0], [1, 0.65]], u);
      p.footPitchL = keys([[0, L0.pitch], [0.25, 0.5], [0.72, -0.1], [uF, 0]], u);
      p.kneeL = B.kl.set(0, 0.25, 1); p.kneeR = B.kr.set(-0.5, 0, 0.85);
      // bowling arm: windmill in the vertical plane along the pitch (beta: 0 up, pi/2 forward, pi down)
      const beta = keys([[0, 1.75], [0.22, 1.45], [0.36, 1.75], [uB, 3.5], [0.68, 4.1], [uF, 4.6], [1, 2 * Math.PI + 0.14]], u);
      const r = keys([[0, 0.22], [0.3, 0.24], [0.45, 0.4], [uB, 0.52], [0.68, 0.566], [1, 0.568]], u);
      const xr = keys([[0, 0.1], [0.35, 0.1], [uB, -0.02], [1, 0.07]], u);
      // front arm: reaches high towards the batsman in the bound, then pulls down hard to the hip
      const betaL = keys([[0, 2.3], [0.15, 1.3], [0.32, 0.35], [uB, 0.3], [uF, 0.6], [0.9, 1.9], [1, 2.8]], u);
      const rL = keys([[0, 0.3], [0.3, 0.56], [uF, 0.56], [1, 0.42]], u);
      const xl = keys([[0, 0], [uF, 0], [1, 0.14]], u);
      p.handR = (sh) => B.hr.set(sh.x + xr, sh.y + r * Math.cos(beta), sh.z + r * Math.sin(beta));
      p.handL = (sh) => B.hl.set(sh.x + xl, sh.y + rL * Math.cos(betaL), sh.z + rL * Math.sin(betaL));
      p.elbowR = [-1, -0.6, -0.4]; p.elbowL = [1, -0.6, -0.2];
      // ease out of the running gait over the first part of the take-off
      const k = smooth(u / 0.18);
      if (k < 1) this.poseBlend(ch, runPoseAt(Tr + u * TA), p, k);
      else ch.pose(p);
      return;
    }

    // ---- follow-through ----
    const w = this.relT;
    const zRel = rootG(1), tau0 = 0.9, vF = P.vF;
    const fz = (s) => zRel + vF * tau0 * (1 - Math.exp(-s / tau0));
    const fx = (s) => x0 + 1.5 * smooth(s / 1.6); // peel away to the off side, off the pitch
    const W1 = 0.24;
    const vAt = (s) => Math.hypot(vF * Math.exp(-s / tau0), (fx(s + 0.01) - fx(s - 0.01)) / 0.02);
    const B = this.bw;
    // gait that takes over once the back leg has come through (right foot starts its stance)
    if (st.ftW == null || w < st.ftW) st.cyc = 0.5;
    else st.cyc += dt * cadence(vAt(w)) / 2;
    st.ftW = w;
    const gaitAt = (s) => {
      const yawT = Math.atan2(fx(s + 0.02) - fx(s), fz(s + 0.02) - fz(s));
      const p = gaitPose(fx(s), fz(s), yawT, st.cyc, Math.max(0.3, vAt(s)), 0.25);
      return p;
    };
    if (w < W1) {
      const yaw = keys([[0, -0.25], [0.1, 0.35], [W1, 0.3]], w);
      const twist = keys([[0, 0.15], [0.1, 0.32], [W1, 0.05]], w);
      // where the gait wants the feet when it takes over
      const gEnd = gaitAt(W1);
      const ge = toWorld(gEnd, gEnd.footR, B.e1), gl = toWorld(gEnd, gEnd.footL, B.e2);
      const s1 = smooth(w / W1);
      const fbDrag = fb + 0.28;
      B.fr.set(lerp(xR, ge.x, s1), 0.08 + 0.34 * Math.sin(Math.PI * Math.min(1, w / W1)), lerp(fbDrag, ge.z, s1));
      const kl = smooth((w - 0.14) / (W1 - 0.14));
      B.fl.set(lerp(xL, gl.x, kl), lerp(0.08, gl.y, kl), lerp(ff, gl.z, kl));
      const beta = keys([[0, 2 * Math.PI + 0.14], [0.08, 7.6], [0.18, 8.9], [W1, 9.1]], w);
      const r = keys([[0, 0.568], [W1, 0.5]], w);
      const xr = keys([[0, 0.07], [0.18, 0.42], [W1, 0.38]], w);
      const betaL = keys([[0, 2.8], [0.12, 3.8], [W1, 3.6]], w);
      const p = {
        x: fx(w), z: fz(w), yaw, twist,
        hipY: keys([[0, 0.95], [0.1, 0.8], [W1, 0.85]], w),
        lean: keys([[0, 0.28], [0.1, 0.82], [W1, 0.4]], w),
        roll: keys([[0, -0.3], [0.12, -0.1], [W1, 0]], w),
        headYaw: -(yaw + twist) * 0.7, headPitch: keys([[0, 0], [0.1, -0.35], [W1, -0.1]], w),
        footL: B.fl, footR: B.fr, footYawL: -0.25 - yaw, footYawR: lerp(-1.45, 0.3, s1) - yaw,
        footPitchR: keys([[0, 0.65], [0.1, 0.6], [W1, 0]], w),
        kneeL: B.kl.set(0, 0.2, 1), kneeR: B.kr.set(0, 0, 1),
        handR: (sh) => B.hr.set(sh.x + xr, sh.y + r * Math.cos(beta), sh.z + r * Math.sin(beta)),
        handL: (sh) => B.hl.set(sh.x + 0.14, sh.y + 0.43 * Math.cos(betaL), sh.z + 0.43 * Math.sin(betaL)),
        elbowR: [-1, -0.6, -0.4], elbowL: [1, -0.6, -0.2],
      };
      ch.pose(p);
      return;
    }
    // decelerating run-off, arms blending back into the gait, then standing and turning back
    const pg = gaitAt(w);
    const stand = readyPose(fx(w), fz(w), 0.4, 0);
    const kStand = smooth((w - 1.5) / 0.5);
    if (w < W1 + 0.2) {
      // hands come out of the follow-through into the running arm swing
      const k = smooth((w - W1) / 0.2);
      const pf = { ...pg, handR: [lerp(0.15, pg.handR[0], k), lerp(0.75, pg.handR[1], k), lerp(0.35, pg.handR[2], k)],
        handL: [lerp(0.3, pg.handL[0], k), lerp(0.85, pg.handL[1], k), lerp(-0.2, pg.handL[2], k)] };
      ch.pose(pf);
    } else if (kStand > 0) this.poseBlend(ch, pg, stand, kStand);
    else ch.pose(pg);
  }

  // Blend two poses: scalars are interpolated; feet and hands are resolved to world positions first.
  poseBlend(ch, pA, pB, k) {
    const bl = this.blend ??= { a: {}, b: {} };
    ch.pose(pA);
    for (const s of ['L', 'R']) { (bl.a['h' + s] ??= V()).copy(ch.handW[s]); (bl.a['f' + s] ??= V()).copy(ch.L[s].foot.position); }
    ch.pose(pB);
    for (const s of ['L', 'R']) { (bl.b['h' + s] ??= V()).copy(ch.handW[s]); (bl.b['f' + s] ??= V()).copy(ch.L[s].foot.position); }
    const p = { ...pB };
    for (const key of ['x', 'z', 'hipY', 'hipX', 'hipZ', 'lean', 'twist', 'roll', 'hipYaw', 'hipPitch', 'hipRoll', 'headYaw', 'headPitch',
      'footYawL', 'footYawR', 'footPitchL', 'footPitchR']) {
      const a = pA[key] ?? 0, b = pB[key] ?? 0;
      p[key] = lerp(a, b, k);
    }
    p.yaw = (pA.yaw ?? 0) + wrap((pB.yaw ?? 0) - (pA.yaw ?? 0)) * k;
    for (const s of ['L', 'R']) {
      p['hand' + s] = (bl['h' + s] ??= V()).lerpVectors(bl.a['h' + s], bl.b['h' + s], k);
      p['foot' + s] = (bl['f' + s] ??= V()).lerpVectors(bl.a['f' + s], bl.b['f' + s], k);
    }
    ch.pose(p);
  }

  // ---------------- fielders & keeper ----------------
  fielders(g, dt) {
    const b = g.ball.p;
    const tr = this.toRelease(g);
    const alert = (g.state === 'runup' && tr < 0.7) || (g.state === 'play' && !g.batHit);
    g.fielders.forEach((f, i) => {
      const ch = this.S.fielders[i], st = this.fs[i];
      if (st.px == null || g.state === 'runup' && Math.hypot(f.x - st.px, f.z - st.pz) > 3) { st.px = f.x; st.pz = f.z; }
      const dx = f.x - st.px, dz = f.z - st.pz, d = Math.hypot(dx, dz);
      st.px = f.x; st.pz = f.z;
      st.v = lerp(st.v, dt > 0 ? d / dt : 0, 0.25);
      st.crouch = lerp(st.crouch, alert ? 1 : 0, 1 - Math.exp(-6 * dt));
      let p;
      if (st.v > 0.6) {
        if (d > 1e-4) st.yaw = Math.atan2(dx, dz);
        st.phase += (d * Math.PI) / (2 * strideOf(st.v));
        p = runPose(f.x, f.z, st.yaw, st.phase, st.v);
      } else {
        const look = g.batHit && g.state !== 'runup' ? b : { x: 0, z: i === 0 ? -20 : -1 };
        st.yaw = Math.atan2(look.x - f.x, look.z - f.z);
        p = i <= 1 ? keeperPose(f.x, f.z, st.yaw, i === 0 ? st.crouch : st.crouch * 0.6) : readyPose(f.x, f.z, st.yaw, st.crouch);
      }
      const tk = g.taker;
      if (tk && tk.i === i && (g.state === 'result' || g.state === 'end')) {
        this.holdPose(g, ch, st, f, tk, p);
        return;
      }
      // a ball in the air coming down near him: watch it and get the hands up under it
      const bounced = g.ball.bounces > (g.bouncesAtHit ?? 0);
      if (g.state === 'play' && g.batHit && !bounced && g.ball.v.y < 0) {
        const dh = Math.hypot(b.x - f.x, b.z - f.z);
        if (dh < 7) {
          const k = smooth((7 - dh) / 5);
          st.reachL ??= V(); st.reachR ??= V();
          const cy = 1.35, hx = b.x - f.x, hz = b.z - f.z, hl = Math.hypot(hx, hz) || 1;
          // hands meet in front of the chest, drawn towards the ball's line as it arrives
          const tx = f.x + (hx / hl) * Math.min(0.45, hl), tz = f.z + (hz / hl) * Math.min(0.45, hl);
          const ty = clamp(lerp(cy, b.y, 0.5), 0.9, 2.05);
          ch.pose(p);
          st.reachL.lerpVectors(ch.handW.L, t3(tx + 0.07 * Math.cos(st.yaw), ty, tz - 0.07 * Math.sin(st.yaw)), k);
          st.reachR.lerpVectors(ch.handW.R, t3(tx - 0.07 * Math.cos(st.yaw), ty, tz + 0.07 * Math.sin(st.yaw)), k);
          p = { ...p, handL: st.reachL, handR: st.reachR, elbowL: [1, -0.8, 0], elbowR: [-1, -0.8, 0], headPitch: -0.5 * k };
        }
      }
      ch.pose(p);
    });
    if (!(g.taker && (g.state === 'result' || g.state === 'end'))) this.S.heldBall = null;
  }

  // The fielder who took the ball: a catch is held in both hands then thrown up in celebration;
  // a ground stop is gathered low, then the ball comes up in the throwing hand.
  holdPose(g, ch, st, f, tk, p0) {
    const t = g.state === 'result' ? g.t : 2;
    const yaw = Math.atan2(-f.x, -1.2 - f.z); // face the batsman
    st.hL ??= V(); st.hR ??= V(); st.hb ??= V();
    const fw = Math.sin(yaw), fc = Math.cos(yaw), sx = Math.cos(yaw), sz = -Math.sin(yaw);
    const at = (side, up, fwd) => t3(f.x + sx * side + fw * fwd, up, f.z + sz * side + fc * fwd);
    let p;
    if (tk.kind === 'catch') {
      const y0 = clamp(tk.y, 0.9, 2.0);
      const k = smooth((t - 0.45) / 0.35); // celebration
      p = readyPose(f.x, f.z, yaw, 0.25 * (1 - k));
      p.lean = lerp(0.15, -0.05, k);
      st.hL.copy(at(0.07, lerp(y0, 2.05, k), lerp(0.35, 0.05, k)));
      st.hR.copy(at(-0.07, lerp(y0, 2.1, k), lerp(0.35, 0.05, k)));
      if (k > 0) st.hL.x += sx * 0.25 * k, st.hL.z += sz * 0.25 * k;
      p.headPitch = lerp(-0.2, -0.3, k);
      // the ball between the hands, then held aloft in the right
      st.hb.lerpVectors(t3(0, 0, 0).addVectors(st.hL, st.hR).multiplyScalar(0.5), st.hR, k);
      st.hb.y += 0.05;
    } else {
      const k = smooth((t - 0.35) / 0.4); // pick-up, then up to throw
      p = readyPose(f.x, f.z, yaw, lerp(1, 0.2, k));
      p.hipY = lerp(0.62, 0.92, k); p.lean = lerp(0.85, 0.1, k);
      st.hL.copy(at(0.08, lerp(0.12, 1.2, k), lerp(0.45, 0.35, k)));
      st.hR.copy(at(-0.08, lerp(0.12, 1.75, k), lerp(0.45, -0.25, k)));
      st.hb.copy(st.hR); st.hb.y += 0.06 * (1 - k);
    }
    p.handL = st.hL; p.handR = st.hR;
    p.elbowL = [1, -0.6, -0.2]; p.elbowR = [-1, -0.6, -0.2];
    ch.pose(p);
    this.S.heldBall = st.hb;
  }

  // ---------------- umpire ----------------
  umpire(g) {
    const ch = this.S.umpire, m = g.state === 'result' || g.state === 'end' ? g.message : '';
    const p = readyPose(-0.1, -22.3, 0, g.state === 'runup' ? 0.35 : 0.15);
    p.handL = [0.05, 0.95, 0.24]; p.handR = [-0.05, 0.95, 0.24];
    p.elbowL = [1, -0.3, 0]; p.elbowR = [-1, -0.3, 0];
    const t = this.time;
    if (/BOWLED|CAUGHT|LBW/.test(m) && !/NOT OUT/.test(m)) { p.handR = [-0.12, 2.08, 0.12]; p.lean = -0.05; }
    else if (/SIX/.test(m)) { p.handL = [0.14, 2.08, 0.05]; p.handR = [-0.14, 2.08, 0.05]; }
    else if (/FOUR/.test(m)) { p.handR = [lerp(-0.6, 0.25, 0.5 + 0.5 * Math.sin(t * 9)), 1.42, 0.38]; p.elbowR = [-0.5, -1, 0]; }
    else if (/WIDE/.test(m)) { p.handL = [0.76, 1.45, 0.05]; p.handR = [-0.76, 1.45, 0.05]; }
    else if (/NO BALL/.test(m)) { p.handR = [-0.76, 1.45, 0.05]; }
    ch.pose(p);
  }

  // ---------------- non-striker ----------------
  nonStriker(g, dt) {
    const ch = this.S.nonStriker, st = this.ns, t = this.tmp;
    const tr = this.toRelease(g);
    const walkT = g.state === 'runup' ? 0.7 - tr : g.state === 'menu' ? 0 : 0.7 + this.relT;
    const z = -19.7 + 1.7 * smooth(walkT / 1.6);
    const x = -1.35;
    if (st.px == null || Math.abs(z - st.pz) > 1) st.pz = z;
    const dz = z - st.pz;
    st.pz = z;
    const v = dt > 0 ? Math.abs(dz) / dt : 0;
    let p;
    if (v > 0.3) { st.phase += (Math.abs(dz) * Math.PI) / (2 * strideOf(v)); p = runPose(x, z, 0, st.phase, v); }
    else p = readyPose(x, z, 0, 0.1);
    p.handR = [-0.26, 0.86, 0.16]; p.handL = [0.2, 0.9, 0.06];
    p.elbowR = [-1, -0.3, -0.3];
    ch.pose(p);
    // bat held in the right hand, toe pointing down and forward
    const hand = ch.handW.R;
    const fwd = t.a.set(0, 0, 1).applyQuaternion(ch.root.quaternion);
    const toe = t.b.copy(hand).add(t.c.set(0, -0.8, 0)).addScaledVector(fwd, 0.35);
    const up = t.c.subVectors(hand, toe).normalize();
    const bat2 = this.S.bat2;
    bat2.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, up);
    bat2.position.copy(hand).addScaledVector(up, 0.08);
  }
}

// =====================================================================================
// v2 presentation layer: umpire signals, celebrations, walk-off, runners, fielder actions,
// left-arm bowler mirroring. Runs AFTER Animator.update and re-poses characters; it never
// changes the Animator's own logic. All game fields read here are optional.
// =====================================================================================
const PAVILION = { x: -38, z: 18 };            // the batter walks off towards here (leg side, square)
const UMP = { x: -0.1, z: -22.3 };
const la = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const SIG_DUR = { four: 2.2, six: 2.4, out: 2.4, wide: 2.0, noball: 1.6, bye: 2.0, legbye: 2.0, freehit: 1.6 };
const OUT_RE = /BOWLED|CAUGHT|LBW|RUN OUT|STUMPED|HIT WICKET/;
const _pv = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), q: new THREE.Quaternion(), one: new THREE.Vector3(1, 1, 1) };

// Bat held in a hand: origin at the knob, local Y = toe->handle. Returns {pos, q} via outs.
function batInHand(hand, toToe, faceHint, pos, q) {
  batBasis(q, toToe, faceHint);
  const up = _pv.c.copy(toToe).normalize().negate();
  return pos.copy(hand).addScaledVector(up, 0.09);
}

export class Presenter {
  constructor(S, anim) {
    this.S = S; this.anim = anim;
    this.time = 0;
    this.sigQ = [];            // umpire signals: { sig, t0, dur, fallback }
    this.wk = null;            // wicket celebration / walk-off
    this.ms = null;            // milestone (bat raised)
    this.ap = null;            // appeal
    this.fa = [];              // fielder action trackers
    this.prevState = null; this.prevMsg = '';
    this.sigThisBall = false; this.wkThisBall = false;
    this.msRuns = {};
    this.nsPrev = null; this.stPrev = null; this.nsPhase = 0; this.stPhase = 0;
    this.v = { hand: new THREE.Vector3(), H: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), held: new THREE.Vector3() };
    // left-arm mirror: the bowler's rig, kit and avatar live in a group that is flipped (scale.x = -1)
    // only for rendering; all rig/IK maths runs unmirrored (see preUpdate / postDrive).
    this.mirrored = false;
    this.mirror = new THREE.Group();
    this.mirror.name = 'bowlerMirror';
    S.scene.add(this.mirror);
    const b = S.bowler;
    for (const o of [b?.root, b?.limbs, b?.avatar?.obj]) if (o) this.mirror.add(o);
    S.bowlerMirror = this.mirror;
  }

  // ---- external triggers (from the event channel) ----
  trigger(kind, data = {}) {
    const t = this.time;
    if (kind === 'signal') {
      if (!SIG_DUR[data.sig]) return;
      if (!data.fallback) { this.sigQ = this.sigQ.filter((s) => !s.fallback); this.sigThisBall = true; }
      if (this.sigQ.some((s) => s.sig === data.sig)) return;
      const t0 = Math.max(t, ...this.sigQ.map((s) => s.t0 + s.dur));
      this.sigQ.push({ sig: data.sig, t0, dur: data.dur ?? SIG_DUR[data.sig], fallback: !!data.fallback });
    } else if (kind === 'wicket') {
      if (this.wk) return;
      if (!data.fallback) this.wkThisBall = true;
      this.wk = { t0: t, how: data.how, init: false };
      this.ap = null;
    } else if (kind === 'milestone') {
      this.ms = { t0: t, runs: data.runs };
    } else if (kind === 'appeal') {
      this.ap = { t0: t, kind: data.kind };
    } else if (kind === 'reset') {
      this.clear();
    }
  }

  clear() {
    this.sigQ = []; this.wk = null; this.ms = null; this.ap = null;
    this.sigThisBall = false; this.wkThisBall = false;
  }

  preUpdate() {
    this.mirror.scale.x = 1;
    this.mirror.position.x = 0;
    this.mirror.updateMatrixWorld(true);
  }

  // Mirror for left-armers, and shift sideways onto the bowler's run-up lane (game.bowlerInfo.runupX:
  // over/round the wicket). The rig's own lane matches a right-arm over-the-wicket run-up.
  postDrive(g) {
    const bi = g?.bowlerInfo;
    this.mirrored = !!(bi?.mirror ?? bi?.arm === 'L');
    const base = g?.del?.spinner ? 0.44 : 0.6;
    this.laneDx = Number.isFinite(bi?.runupX) && g?.state !== 'menu' ? bi.runupX - (this.mirrored ? -base : base) : 0;
    if (!this.mirrored && !this.laneDx) return;
    this.mirror.scale.x = this.mirrored ? -1 : 1;
    this.mirror.position.x = this.laneDx;
    this.mirror.updateMatrixWorld(true);
    const blob = this.S.blobs?.find((e) => e.ch === this.S.bowler);
    if (blob) blob.mesh.position.x = (this.mirrored ? -blob.mesh.position.x : blob.mesh.position.x) + this.laneDx;
  }

  // a world point computed by the (unmirrored) bowler rig, as it is rendered
  bowlerWorld(v, out) { return out.set((this.mirrored ? -v.x : v.x) + (this.laneDx || 0), v.y, v.z); }

  update(g, dt) {
    if (!g) return;
    this.time += dt;
    const st = g.state;
    if (st !== this.prevState) {
      if (st === 'runup' || st === 'menu') {
        this.clear();
        if (st === 'runup' && g.freeHit) this.trigger('signal', { sig: 'freehit', fallback: true });
      }
      this.prevState = st;
    }
    this.fallbackFromMessage(g);
    this.milestones(g);
    this.umpire(g);
    this.runners(g, dt);
    this.fielderActions(g);
    this.appeal(g);
    this.celebrate(g);
    this.milestonePose(g);
    this.sigQ = this.sigQ.filter((s) => this.time < s.t0 + s.dur);
    if (this.wk && this.time - this.wk.t0 > 30) this.wk = null;
    if (this.ms && this.time - this.ms.t0 > 2.6) this.ms = null;
    if (this.ap && this.time - this.ap.t0 > 1.3) this.ap = null;
  }

  // ---- message fallback (current game.js emits no events) ----
  fallbackFromMessage(g) {
    const m = (g.state === 'result' || g.state === 'end') ? (g.message || '') : '';
    if (m === this.prevMsg) return;
    this.prevMsg = m;
    if (!m) return;
    if (!this.sigThisBall) {
      const sig = (s) => this.trigger('signal', { sig: s, fallback: true });
      if (/NO BALL/.test(m)) sig('noball');
      if (/WIDE/.test(m)) sig('wide');
      if (/^SIX|\bSIX\b/.test(m)) sig('six');
      else if (/^FOUR|\bFOUR\b/.test(m)) sig('four');
      else if (/LEG BYE/.test(m)) sig('legbye');
      else if (/\bBYE/.test(m)) sig('bye');
      if (OUT_RE.test(m) && !/NOT OUT/.test(m)) sig('out');
    }
    if (!this.wkThisBall && OUT_RE.test(m) && !/NOT OUT/.test(m)) this.trigger('wicket', { how: m, fallback: true });
  }

  // striker passing 50 / 100 (only when the game tracks individual scores)
  milestones(g) {
    const bs = g.batters;
    if (!bs) return;
    const list = Array.isArray(bs) ? bs : Object.values(bs);
    list.forEach((b, i) => {
      if (!b || typeof b.runs !== 'number') return;
      const key = b.name ?? i, prev = this.msRuns[key];
      this.msRuns[key] = b.runs;
      if (prev == null) return;
      const onStrike = b.onStrike ?? (g.striker != null ? g.striker === i || g.striker === b : true);
      if (onStrike && Math.floor(b.runs / 50) > Math.floor(prev / 50)) this.trigger('milestone', { runs: b.runs });
    });
  }

  // ---- umpire ----
  umpire(g) {
    const ch = this.S.umpire;
    if (!ch) return;
    const t = this.time;
    const base = readyPose(UMP.x, UMP.z, 0, g.state === 'runup' ? 0.35 : 0.15);
    base.handL = [0.05, 0.95, 0.24]; base.handR = [-0.05, 0.95, 0.24];
    base.elbowL = [1, -0.3, 0]; base.elbowR = [-1, -0.3, 0];
    const s = this.sigQ.find((q) => t >= q.t0 && t < q.t0 + q.dur);
    if (!s) { ch.pose(base); return; }
    const age = t - s.t0, w = smooth(age / 0.25) * smooth((s.dur - age) / 0.35);
    const p = { ...base };
    let hL = base.handL, hR = base.handR;
    switch (s.sig) {
      case 'six': hL = [0.14, 2.1, 0.05]; hR = [-0.14, 2.1, 0.05]; p.lean = -0.05; break;
      case 'out': hR = [-0.12, 2.02, 0.22]; p.lean = -0.04; p.headPitch = -0.1; break;
      case 'four': hR = [lerp(-0.6, 0.3, 0.5 + 0.5 * Math.sin(age * 8)), 1.4, 0.38]; p.elbowR = [-0.5, -1, 0]; break;
      case 'wide': hL = [0.78, 1.45, 0.05]; hR = [-0.78, 1.45, 0.05]; break;
      case 'noball': hR = [-0.78, 1.45, 0.05]; break;
      case 'bye': hR = [-0.16, 2.12, 0.08]; break;
      case 'legbye': {
        p.footL = la(base.footL, [0.12, 0.45, 0.28], w); p.kneeL = [0.2, 0.2, 1];
        hL = [0.13, 0.8, 0.48]; p.lean = lerp(p.lean, 0.25, w);
        break;
      }
      case 'freehit': {
        const a = age * 7;
        hR = [-0.05 + 0.22 * Math.cos(a), 2.05, 0.06 + 0.22 * Math.sin(a)]; p.elbowR = [-1, 0.2, 0];
        break;
      }
    }
    p.handL = la(base.handL, hL, w); p.handR = la(base.handR, hR, w);
    ch.pose(p);
  }

  // ---- runners (rules agent: g.runners = { striker:{x,z}, nonStriker:{x,z}, running }) ----
  runners(g, dt) {
    const R = g.runners;
    if (!R || g.state === 'menu') { this.nsPrev = this.stPrev = null; return; }
    const ns = R.nonStriker ?? g.nonStriker;
    if (ns && Number.isFinite(ns.x) && Number.isFinite(ns.z)) {
      const ch = this.S.nonStriker;
      const r = this.runAt(ch, ns, 'nsPrev', 'nsPhase', dt);
      r.p.handR = r.moving ? [-0.24, 0.84, 0.18] : [-0.26, 0.86, 0.16];
      r.p.handL = r.moving ? r.p.handL : [0.2, 0.9, 0.06];
      r.p.elbowR = [-1, -0.3, -0.3];
      ch.pose(r.p);
      this.carryBat(ch, this.S.bat2, r.moving ? 0.55 : 0.35, false);
    }
    const sk = R.striker;
    if (R.running && sk && Number.isFinite(sk.x) && Number.isFinite(sk.z) && !this.wk) {
      const ch = this.S.batsman;
      const r = this.runAt(ch, sk, 'stPrev', 'stPhase', dt);
      r.p.handR = [-0.24, 0.84, 0.18]; r.p.elbowR = [-1, -0.3, -0.3];
      ch.pose(r.p);
      this.carryBat(ch, this.S.bat, 0.55, true);
    } else this.stPrev = null;
  }

  runAt(ch, pos, prevKey, phaseKey, dt) {
    const prev = this[prevKey];
    let v = 0, yaw = ch.root.rotation.y;
    if (prev && dt > 0) {
      const dx = pos.x - prev.x, dz = pos.z - prev.z, d = Math.hypot(dx, dz);
      if (d < 3) {
        v = d / dt;
        prev.v = lerp(prev.v ?? 0, v, 0.3); v = prev.v;
        if (d > 1e-4) prev.yaw = Math.atan2(dx, dz);
        this[phaseKey] += (d * Math.PI) / (2 * strideOf(Math.max(v, 0.5)));
      }
      yaw = prev.yaw ?? yaw;
    }
    this[prevKey] = { x: pos.x, z: pos.z, v, yaw };
    const moving = v > 0.4;
    const p = moving ? runPose(pos.x, pos.z, yaw, this[phaseKey], v) : readyPose(pos.x, pos.z, prev?.yaw ?? 0, 0.1);
    return { p, moving };
  }

  // a bat carried in the right hand: toe down and `fwd` metres forward of the hand
  carryBat(ch, mesh, fwd, isMatrix, up = false) {
    if (!mesh) return;
    const v = this.v, hand = v.hand.copy(ch.handW.R);
    const f = _pv.a.set(0, 0, 1).applyQuaternion(ch.root.quaternion);
    const toToe = _pv.b.set(0, up ? 0.8 : -0.8, 0).addScaledVector(f, fwd);
    batInHand(hand, toToe, f, v.H, v.q);
    if (isMatrix) mesh.matrix.compose(v.H, v.q, _pv.one);
    else { mesh.position.copy(v.H); mesh.quaternion.copy(v.q); }
  }

  // ---- fielder actions (fielding agent: f.action = 'dive'|'throw'|'catch'|'field' or {kind,...}) ----
  fielderActions(g) {
    const fs = g.fielders;
    if (!fs) return;
    fs.forEach((f, i) => {
      const a = f?.action, ch = this.S.fielders?.[i];
      const kind = typeof a === 'string' ? a : a?.kind;
      const tr = this.fa[i] ??= { key: null, t0: 0 };
      const key = kind ? `${kind}|${a?.t ?? ''}` : null;
      if (key !== tr.key) {
        tr.key = key; tr.t0 = this.time;
        const tx = a?.x ?? g.ball?.p?.x ?? f.x, tz = a?.z ?? g.ball?.p?.z ?? f.z;
        tr.tx = tx; tr.tz = tz; tr.ty = g.ball?.p?.y ?? 1;
        tr.side = typeof a?.side === 'number' ? a.side : a?.dir === 'L' || a?.side === 'L' ? 1 : a?.dir === 'R' || a?.side === 'R' ? -1 : null;
      }
      if (!kind || !ch) return;
      const tk = g.taker, isTaker = tk && tk.i === i && (g.state === 'result' || g.state === 'end');
      if (isTaker && kind !== 'throw') return; // the take/hold pose already shows it
      const age = this.time - tr.t0;
      const yaw0 = this.anim.fs?.[i]?.yaw ?? Math.atan2(-f.x, -f.z);
      if (kind === 'dive') this.divePose(ch, f, tr, age, yaw0);
      else if (kind === 'throw') this.throwPose(g, ch, f, age, isTaker);
      else if (kind === 'catch') this.catchPose(g, ch, f, yaw0);
    });
  }

  divePose(ch, f, tr, age, yaw) {
    if (age > 1.25) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const dx = tr.tx - f.x, dz = tr.tz - f.z;
    const lat = dx * c - dz * s;                         // + = his left (root-local +x)
    const side = tr.side ?? (lat >= 0 ? 1 : -1);
    const reach = clamp(Math.abs(lat), 0.6, 1.6);
    const down = smooth(age / 0.35), up = smooth((age - 0.55) / 0.7), k = down * (1 - up);
    const off = reach * smooth(age / 0.4);               // lateral travel of the body (visual only)
    const x = f.x + side * off * 0.6 * c, z = f.z - side * off * 0.6 * s;
    const p = readyPose(x, z, yaw, 1 - k);
    p.hipY = lerp(p.hipY, 0.3, k); p.hipX = side * 0.25 * k;
    p.hipRoll = -side * 1.1 * k; p.roll = -side * 0.45 * k; p.lean = lerp(p.lean, 0.35, k);
    p.headPitch = lerp(p.headPitch ?? 0, -0.3, k);
    // arms stretched out towards the ball, legs trailing
    const hy = lerp(0.62, 0.35, k);
    p.handL = la(p.handL, [side * 1.15, hy, 0.3], k); p.handR = la(p.handR, [side * 1.05, hy, 0.15], k);
    p.elbowL = [side, 0.3, 0]; p.elbowR = [side, 0.3, 0];
    p.footL = la(p.footL, [-side * 0.45 + 0.1, 0.1, -0.1], k); p.footR = la(p.footR, [-side * 0.6 - 0.1, 0.1, 0.05], k);
    ch.pose(p);
  }

  throwPose(g, ch, f, age, isTaker) {
    if (age > 1.1) return;
    // throw at whichever set of stumps is nearer
    const tz = Math.hypot(f.x, f.z) < Math.hypot(f.x, f.z + 20.12) ? 0 : -20.12;
    const yaw = Math.atan2(-f.x, tz - f.z);
    const u = age;
    const p = readyPose(f.x, f.z, yaw, 0.2);
    p.hipY = keys([[0, 0.8], [0.25, 0.8], [0.35, 0.98], [0.45, 0.86], [0.6, 0.84], [1.1, 0.95]], u);
    p.twist = keys([[0, 0], [0.25, -0.5], [0.42, -0.95], [0.55, 0.35], [0.75, 0.45], [1.1, 0]], u);
    p.hipYaw = keys([[0, 0], [0.3, -0.6], [0.5, 0.2], [1.1, 0]], u);
    p.lean = keys([[0, 0.45], [0.25, 0.3], [0.45, -0.05], [0.6, 0.5], [0.8, 0.4], [1.1, 0.1]], u);
    p.footL = [0.12, 0.08 + 0.12 * Math.sin(Math.PI * clamp((u - 0.3) / 0.2, 0, 1)), keys([[0, 0.02], [0.3, 0.05], [0.5, 0.45], [1.1, 0.45]], u)];
    p.footR = [-0.14, 0.08, keys([[0, -0.02], [0.3, -0.25], [0.7, -0.2], [0.9, 0.15]], u)];
    p.handL = [keys([[0, 0.1], [0.3, 0.45], [0.5, 0.35], [0.7, 0.2]], u), keys([[0, 0.9], [0.3, 1.45], [0.55, 1.2], [0.8, 0.95]], u), keys([[0, 0.4], [0.3, 0.45], [0.6, 0.0], [1.1, 0.1]], u)];
    p.handR = [keys([[0, -0.08], [0.25, -0.25], [0.42, -0.5], [0.52, -0.2], [0.75, 0.25], [1.1, -0.2]], u),
      keys([[0, 0.95], [0.25, 1.3], [0.42, 1.55], [0.52, 1.95], [0.75, 0.95], [1.1, 0.9]], u),
      keys([[0, 0.4], [0.25, 0.0], [0.42, -0.4], [0.52, 0.25], [0.75, 0.5], [1.1, 0.1]], u)];
    p.elbowR = [-1, -0.4, -0.5]; p.elbowL = [1, -0.4, -0.2];
    ch.pose(p);
    if (isTaker && u < 0.52) this.S.heldBall = this.v.held.copy(ch.gripW.R);
  }

  catchPose(g, ch, f, yaw) {
    const high = (g.ball?.p?.y ?? 1.2) > 1.7;
    const p = readyPose(f.x, f.z, yaw, high ? 0.1 : 0.5);
    p.handL = high ? [0.07, 2.02, 0.22] : [0.07, 1.15, 0.42];
    p.handR = high ? [-0.07, 2.02, 0.22] : [-0.07, 1.15, 0.42];
    p.elbowL = [1, -0.8, 0]; p.elbowR = [-1, -0.8, 0];
    p.headPitch = high ? -0.45 : -0.1;
    ch.pose(p);
  }

  // ---- appeal: bowler turns to the umpire, arms up; keeper and slip go up too ----
  appeal(g) {
    if (!this.ap || this.wk) return;
    const age = this.time - this.ap.t0, k = smooth(age / 0.2) * smooth((1.3 - age) / 0.3);
    const b = this.S.bowler;
    if (b) {
      const x = b.root.position.x, z = b.root.position.z;
      const yaw = Math.atan2(UMP.x - x, UMP.z - z);
      const p = readyPose(x, z, yaw, 0);
      p.handL = la(p.handL, [0.28, 2.05, 0.25], k); p.handR = la(p.handR, [-0.28, 2.05, 0.25], k);
      p.lean = -0.12 * k; p.headPitch = -0.25 * k;
      b.pose(p);
    }
    (g.fielders ?? []).slice(0, 2).forEach((f, i) => {
      const ch = this.S.fielders?.[i];
      if (!ch || !f) return;
      const p = readyPose(f.x, f.z, Math.atan2(-f.x, -1 - f.z), 0.2 * (1 - k));
      p.handL = la(p.handL, [0.25, 2.0, 0.2], k); p.handR = la(p.handR, [-0.25, 2.0, 0.2], k);
      ch.pose(p);
    });
  }

  // ---- wicket: bowler and close fielders celebrate; the striker drops his head and walks off ----
  celebrate(g) {
    const W = this.wk;
    if (!W) return;
    const age = this.time - W.t0, S = this.S;
    if (!W.init) {
      W.init = true;
      const bp = S.bowler?.root.position ?? { x: 0, z: -17 };
      W.bx = bp.x; W.bz = bp.z;
      // run towards the nearest team-mate (keeper by default)
      let best = null, bd = Infinity;
      (g.fielders ?? []).forEach((f) => { const d = Math.hypot(f.x - bp.x, f.z - bp.z); if (d < bd) { bd = d; best = f; } });
      const tx = best && bd < 25 ? best.x : 0.2, tz = best && bd < 25 ? best.z : 14;
      const d = Math.hypot(tx - bp.x, tz - bp.z) || 1;
      W.dx = (tx - bp.x) / d; W.dz = (tz - bp.z) / d;
      const sp = S.batsman?.root.position ?? { x: 0, z: 0.3 };
      W.sx = sp.x; W.sz = sp.z; W.syaw = S.batsman?.root.rotation.y ?? Math.PI / 2;
      W.wyaw = Math.atan2(PAVILION.x - sp.x, PAVILION.z - sp.z);
    }
    const t = this.time;
    // bowler: a few running strides, then jumping with fists pumping
    if (S.bowler) {
      const runD = 2.6 * smooth(age / 0.9);
      const x = W.bx + W.dx * runD, z = W.bz + W.dz * runD, yaw = Math.atan2(W.dx, W.dz);
      let p;
      if (age < 0.8) p = runPose(x, z, yaw, runD * Math.PI / (2 * strideOf(3.5)), 3.5 * (1 - age / 0.9));
      else {
        p = readyPose(x, z, yaw, 0);
        const hop = Math.max(0, Math.sin((age - 0.8) * 9));
        p.hipY += 0.07 * hop; p.footL = [0.13, 0.08 + 0.07 * hop, 0]; p.footR = [-0.13, 0.08 + 0.07 * hop, 0];
        const pump = 0.5 + 0.5 * Math.sin((age - 0.8) * 9);
        p.handL = [0.3, 1.75 + 0.3 * pump, 0.12]; p.handR = [-0.3, 1.75 + 0.3 * (1 - pump), 0.12];
        p.lean = -0.1; p.headPitch = -0.3;
        p.elbowL = [1, -0.2, -0.3]; p.elbowR = [-1, -0.2, -0.3];
      }
      if (age < 3) S.bowler.pose(p);
    }
    // close fielders (keeper, slip and anyone within ~30 m of the pitch), not the catcher
    if (age > 0.15 && age < 2.6) {
      const tk = g.taker && (g.state === 'result' || g.state === 'end') ? g.taker.i : -1;
      (g.fielders ?? []).forEach((f, i) => {
        if (i === tk || !f || (i > 1 && Math.hypot(f.x, f.z + 10) > 30)) return;
        const ch = S.fielders?.[i];
        if (!ch || (typeof f.action === 'string' && !['field', 'idle', 'run', 'gather'].includes(f.action))) return;
        const p = readyPose(f.x, f.z, Math.atan2(-f.x, -10 - f.z), 0);
        const ph = (age - 0.15) * 8 + i;
        const k = smooth((age - 0.15) / 0.25) * smooth((2.6 - age) / 0.3);
        p.hipY += 0.05 * Math.max(0, Math.sin(ph)) * k;
        p.handL = la(p.handL, [0.3, 1.9 + 0.12 * Math.sin(ph), 0.1], k);
        p.handR = la(p.handR, [-0.3, 1.9 + 0.12 * Math.cos(ph), 0.1], k);
        ch.pose(p);
      });
    }
    // striker: head drops, turns, then walks off towards the pavilion with the bat in one hand
    const bm = S.batsman;
    if (!bm) return;
    const WALK = 1.0, V = 1.45;
    const d = Math.max(0, age - WALK) * V;
    const x = W.sx + Math.sin(W.wyaw) * d, z = W.sz + Math.cos(W.wyaw) * d;
    let p;
    if (age < WALK + 0.15) {
      const turn = smooth((age - 0.75) / 0.4);
      p = readyPose(x, z, W.syaw + wrap(W.wyaw - W.syaw) * turn, 0.05);
      const k = smooth(age / 0.35);
      p.headPitch = 0.6 * k; p.lean = 0.22 * k;
      p.handL = [0.2, 0.92, 0.12];
    } else {
      p = runPose(x, z, W.wyaw, d * Math.PI / (2 * strideOf(V)), V);
      p.headPitch = 0.35; p.lean = 0.1;
    }
    p.handR = [-0.24, 0.82, 0.08]; p.elbowR = [-1, -0.3, -0.3];
    bm.pose(p);
    this.carryBat(bm, S.bat, 0.25, true);
  }

  // ---- milestone: bat raised high in the right hand, face to the dressing room ----
  milestonePose(g) {
    if (!this.ms || this.wk || g.runners?.running) return;
    const bm = this.S.batsman;
    if (!bm) return;
    const age = this.time - this.ms.t0, k = smooth(age / 0.4) * smooth((2.6 - age) / 0.4);
    const pos = bm.root.position, y0 = bm.root.rotation.y;
    const yaw = y0 + wrap(Math.PI - y0) * k;
    const p = readyPose(pos.x, pos.z, yaw, 0);
    p.handR = la([-0.24, 0.9, 0.1], [-0.2, 2.1, 0.12], k); p.elbowR = [-1, 0, -0.2];
    p.handL = la([0.24, 0.9, 0.05], [0.3, 1.6, 0.15], k);
    p.headPitch = -0.2 * k;
    bm.pose(p);
    this.carryBat(bm, this.S.bat, -0.1, true, k > 0.5);
  }
}
