// Fielding: named field plans (with fielding-restriction limits), ball-path prediction,
// interception planning, and the odds for catches, drops, dives and misfields.
// Coordinates as everywhere: batting stumps at z=0, bowler's at z=-20.12, +x off side, +z behind
// the batsman (towards the keeper). Pure functions only: the live play lives in running.js.
import { stepBall } from './physics.js';

// same values as game.js (duplicated to avoid an import cycle)
export const CENTER = { x: 0, z: -10.06 };
export const BOUNDARY = 62;
export const CIRCLE_R = 27.43;          // the "30-yard" circle: two semicircles joined by straights
const BOWLER_Z = -20.12;

// The 30-yard circle as drawn in stadium.js: within 27.43 m of the line joining the two stumps.
export function insideCircle(x, z) {
  const cz = Math.min(0, Math.max(BOWLER_Z, z));
  return Math.hypot(x, z - cz) <= CIRCLE_R;
}

// Distance from the batting stumps to the rope along angle a (deg; 0 = straight past the bowler,
// +90 = square on the off side, 180 = behind the keeper, -90 = square on the leg side).
function ropeDist(a) {
  const dx = Math.sin(a * Math.PI / 180), dz = -Math.cos(a * Math.PI / 180);
  // |t*d - C| = R, C = (0, -10.06): t^2 - 2 t (d.C) + |C|^2 - R^2 = 0
  const dc = dz * CENTER.z, c2 = CENTER.z * CENTER.z;
  return dc + Math.sqrt(dc * dc - c2 + BOUNDARY * BOUNDARY);
}
const at = (a, d, extra = {}) => ({ x: +(d * Math.sin(a * Math.PI / 180)).toFixed(2), z: +(-d * Math.cos(a * Math.PI / 180)).toFixed(2), a, ...extra });
const deep = (a, inset = 4.5, extra = {}) => at(a, ropeDist(a) - inset, { deep: true, ...extra });

// Named positions (right-handed batter).
export const POSITIONS = {
  keeperBack: { x: 0.2, z: 14, reach: 1.5, speed: 5, keeper: true },
  keeperUp: { x: 0.3, z: 1.4, reach: 1.2, speed: 5, keeper: true },
  slip1: at(165, 18.5, { reach: 1.3, speed: 5.5, close: true }),
  slip2: at(158, 19, { reach: 1.3, speed: 5.5, close: true }),
  gully: at(128, 16, { reach: 1.3, speed: 6, close: true }),
  shortLeg: at(-85, 5.5, { reach: 1.0, speed: 5.5, close: true }),
  sillyPoint: at(80, 5.5, { reach: 1.0, speed: 5.5, close: true }),
  point: at(95, 26.5),
  backPoint: at(112, 25),
  cover: at(62, 27),
  extraCover: at(42, 28),
  midOff: at(14, 31),
  midOn: at(-14, 31),
  midWicket: at(-55, 27),
  squareLeg: at(-95, 26),
  shortFine: at(-150, 25),
  shortThird: at(145, 25),
  longOff: deep(16),
  longOn: deep(-16),
  straightOff: deep(7, 5),     // long-off / long-on squeezed straight: this batter goes down the ground
  straightOn: deep(-9, 5),
  deepMidWicket: deep(-52),
  deepSquare: deep(-92),
  fineLeg: deep(-158),
  thirdMan: deep(152),
  deepPoint: deep(100),
  deepCover: deep(62),
  deepExtra: deep(40),
};

// Field plans: keeper + nine. `spinKeeper` stands the keeper up.
export const PLANS = {
  attacking: { label: 'Attacking pace', names: ['slip1', 'slip2', 'gully', 'point', 'cover', 'midOff', 'midOn', 'shortLeg', 'fineLeg'] },
  powerplay: { label: 'Powerplay', names: ['slip1', 'point', 'cover', 'midOff', 'midOn', 'midWicket', 'squareLeg', 'thirdMan', 'fineLeg'] },
  standard: { label: 'Standard', names: ['point', 'cover', 'midOff', 'midWicket', 'squareLeg', 'shortThird', 'straightOn', 'deepExtra', 'deepMidWicket'] },
  spin: { label: 'Spin', spinKeeper: true, names: ['slip1', 'shortLeg', 'point', 'cover', 'midOff', 'midOn', 'deepMidWicket', 'longOn', 'deepSquare'] },
  death: { label: 'Death (defensive)', names: ['point', 'cover', 'shortFine', 'midWicket', 'straightOff', 'straightOn', 'deepExtra', 'deepMidWicket', 'deepPoint'] },
  allout: { label: 'All-out attack', names: ['slip1', 'slip2', 'slip3', 'gully', 'shortLeg', 'sillyPoint', 'cover', 'midOff', 'midOn'] },
};
POSITIONS.slip3 = at(150, 19.5, { reach: 1.3, speed: 5.5, close: true });

// Fielders outside the circle (keeper excluded).
export function countOutside(field) {
  return field.filter((f) => !f.keeper && !insideCircle(f.x, f.z)).length;
}

// Pull the least important deep fielders into the ring until the limit is met.
function enforce(list, maxOut) {
  let out = list.filter((p) => !insideCircle(p.x, p.z));
  // keep deep fine positions last to come up (they save byes/edges); pull square/straight first
  out.sort((p, q) => Math.abs(Math.abs(q.a ?? 90) - 90) - Math.abs(Math.abs(p.a ?? 90) - 90));
  while (out.length > maxOut) {
    const p = out.pop();
    const ring = at(p.a ?? 0, 24);
    Object.assign(p, ring, { deep: false, pulledIn: true });
  }
  return list;
}

// Build the 10 fielders (keeper first) for a plan.
export function buildField(planName, { maxOutside = 9, spinner = false } = {}) {
  const plan = PLANS[planName] || PLANS.standard;
  const keeper = { name: 'keeper', ...((plan.spinKeeper || spinner) ? POSITIONS.keeperUp : POSITIONS.keeperBack) };
  const nine = plan.names.map((n) => ({ name: n, ...POSITIONS[n] }));
  enforce(nine, maxOutside);
  return [keeper, ...nine].map((p) => ({ reach: 1.1, speed: 7, ...p }));
}

// Choose a plan from the match situation.
//   ctx: { format, powerplay, maxOutside, spinner, over, overs, runsNeeded, ballsLeft, wkts, recentWkt }
export function choosePlan(ctx) {
  const { powerplay, spinner, over, overs, runsNeeded, ballsLeft, wkts, recentWkt, format } = ctx;
  const rrr = ballsLeft > 0 && Number.isFinite(runsNeeded) ? runsNeeded / ballsLeft : 1;
  if (format === 'Test') {
    if (spinner) return 'spin';
    return over < 10 || recentWkt ? 'allout' : 'attacking';
  }
  if (spinner) return powerplay && rrr < 1.2 ? 'spin' : rrr > 1.6 || over >= overs - 2 ? 'death' : 'spin';
  // chasing side needs a lot / last overs: protect the boundary
  const death = overs > 3 ? over >= Math.floor(overs * 0.8) : over === overs - 1;
  if (rrr > 1.8 || (death && rrr > 0.8)) return 'death';
  if (powerplay) return (over < 2 || recentWkt) && rrr < 1.5 ? 'attacking' : 'powerplay';
  if (rrr < 0.9 && wkts >= 6) return 'attacking';
  return 'standard';
}

// ---- ball-path prediction ----
// Positions of the ball over the next maxT seconds (coarse step), stopping at the rope or when it stops.
export function predictPath(ball, now, maxT = 9, dt = 0.01) {
  const c = ball.clone();
  const out = [];
  const b0 = ball.bounces;
  for (let t = 0; t <= maxT; t += dt) {
    out.push({ t: now + t, x: c.p.x, y: c.p.y, z: c.p.z, bounced: c.bounces > b0, speed: Math.hypot(c.v.x, c.v.z) });
    if (c.stopped || Math.hypot(c.p.x - CENTER.x, c.p.z - CENTER.z) > BOUNDARY + 1) break;
    for (let k = 0; k < 4; k++) stepBall(c, dt / 4);
  }
  return out;
}

// Seconds for a fielder to run d metres from speed v0 (he needs a few strides to reach top speed).
export const RUN_ACC = 4.5;
export function runTime(d, vmax, v0 = 0) {
  if (d <= 0) return 0;
  const t1 = Math.max(0, (vmax - v0) / RUN_ACC), d1 = ((v0 + vmax) / 2) * t1;
  if (d1 >= d) return (-v0 + Math.sqrt(v0 * v0 + 2 * RUN_ACC * d)) / RUN_ACC;
  return t1 + (d - d1) / vmax;
}

// Earliest point on the path where fielder f can get his hands on the ball.
// `airborneOk`: the ball has not bounced yet (so a catch is possible on the full).
export function intercept(f, path, now, react, bouncedNow) {
  const r = f.reach * 0.8;
  for (let k = 0; k < path.length; k++) {
    const p = path[k];
    if (p.t < now) continue;
    const bounced = bouncedNow || p.bounced;
    const takeable = bounced ? p.y < 1.0 : p.y < 2.3 && p.y > 0.05;
    if (!takeable) continue;
    const d = Math.max(0, Math.hypot(p.x - f.x, p.z - f.z) - r);
    if (Math.hypot(p.x - CENTER.x, p.z - CENTER.z) > BOUNDARY - 0.3) break;
    if (react + runTime(d, f.speed, f.v || 0) <= p.t - now) return { t: p.t, x: p.x, z: p.z, k, catch: !bounced };
  }
  // the ball stops inside the field: he can always get there eventually
  const e = path[path.length - 1];
  if (e && Math.hypot(e.x - CENTER.x, e.z - CENTER.z) < BOUNDARY - 0.3) {
    const d = Math.max(0, Math.hypot(e.x - f.x, e.z - f.z) - r);
    return { t: Math.max(e.t, now + react + runTime(d, f.speed, f.v || 0)), x: e.x, z: e.z, k: path.length - 1, catch: false };
  }
  return null;
}

// ---- odds ----
// difficulty scaling: easy fields worse (the batter is helped), hard fields better
export const FIELD_SKILL = { easy: 0.8, medium: 1.0, hard: 1.12 };

// Probability of holding a catch.
export function catchChance({ speed, height, reachNeeded, reach, dive, close, keeper, skill = 1 }) {
  let p = 0.96;
  p -= 0.011 * Math.max(0, speed - 14);                 // a fast ball is hard to hold
  if (height < 0.3 || height > 2.05) p -= 0.12;         // scooped off the turf / above the head
  if (dive) p -= 0.3 + 0.25 * Math.max(0, (reachNeeded - reach) / 1.5);
  if (close && !keeper) p -= 0.06;                      // slips/short leg: little reaction time
  if (keeper) p += 0.03;
  p = 1 - (1 - p) / skill;
  return Math.min(0.985, Math.max(0.05, p));
}

// Probability that a ground ball is fumbled when a fielder gets to it.
export function misfieldChance(speed, skill = 1) {
  return (0.012 + 0.0022 * Math.max(0, speed - 8)) / skill;
}

// Probability a diving stop holds the ball.
export function diveStopChance(speed, reachNeeded, reach, skill = 1) {
  const p = 0.62 - 0.012 * Math.max(0, speed - 10) - 0.2 * Math.max(0, reachNeeded - reach);
  return Math.min(0.85, Math.max(0.1, p * skill));
}
