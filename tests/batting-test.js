// Headless checks of batting technique: shot repertoire, leave, edges, footwork, LBW law.
import { Game, DT, lbwVerdict, chooseShot } from '../js/game.js';
import { solveRelease } from '../js/bowling.js';
import { Ball } from '../js/physics.js';
import { v3 } from '../js/vec.js';

// deterministic: seeded random (pitch conditions, misreads, mismatch errors)
let seed = 12345;
Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

const deg = (r) => (r * 180) / Math.PI;
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('  FAIL', msg); } };

// A hand-made delivery: pitches at `length` m in front of the batting stumps on line `line`.
function delivery({ length, line, kmh = 135, spin = false }) {
  const d = { spinner: spin, noBall: false, swing: 0, seam: 0, length, lineX: line, runup: spin ? 1.5 : 2.4 };
  d.speed = kmh / 3.6;
  d.p0 = spin ? v3(0.2, 2.07, -18.99) : v3(0.36, 2.07, -18.85);
  d.w = spin ? v3(0, 0, 0) : v3(-10 * 2 * Math.PI, 0, 0);
  d.v0 = solveRelease(d.p0, d.speed, { x: line, z: -length }, d.w, 0);
  return d;
}

// Bowl one ball and (optionally) play `dirs` with timing offset `off` (s, + = late).
function bowl(del, { dirs = null, power = false, foot = null, off = 0, leave = false, diff = 'medium', noiseX = 0 } = {}) {
  const g = new Game();
  g.start({ difficulty: diff, target: 999, overs: 50 });
  g.del = del; g.noise = { x: 0, y: 0 };
  g.footInput = foot;
  let press = null, hit = null, guard = 0;
  while (g.state === 'runup' && guard++ < 1e5) g.step(DT);
  g.noise = { x: noiseX, y: 0 };   // perfect read of the line (unless misjudged on purpose)
  if (leave) g.leave();
  while (g.state === 'play' && guard++ < 2e5) {
    if (dirs && press === null && g.autoFoot) press = g.t + g.idealPressIn(dirs, power, foot) + off;
    if (dirs && press !== null && g.t >= press && !g.bat.started) { for (const d of dirs) g.play(d, power); }
    const was = g.batHit;
    g.step(DT);
    if (!was && g.batHit) hit = { ...g.hitInfo, v: { ...g.ball.v } };
  }
  const ev = g.drainEvents();
  return { g, hit, ev, msg: g.message };
}

function shotResult(r) {
  if (!r.hit) return null;
  const v = r.hit.v;
  return {
    dir: deg(Math.atan2(-v.x, -v.z)),             // 0 = straight back, + = leg side, +-180 = behind
    launch: deg(Math.atan2(v.y, Math.hypot(v.x, v.z))),
    kmh: Math.hypot(v.x, v.y, v.z) * 3.6,
    edge: r.g.lastEdge?.kind || null,
  };
}

// ---- 1. every shot can middle a suitable delivery and goes in a sensible direction ----
console.log('== shot repertoire (perfect timing, easy: perfect read of the length)');
const CASES = [
  { shot: 'straight drive', dirs: ['up'], del: { length: 3.0, line: 0.05 }, dir: [-20, 20] },
  { shot: 'cover drive', dirs: ['right'], del: { length: 3.2, line: 0.3 }, dir: [-75, -20] },
  { shot: 'on drive', dirs: ['left'], del: { length: 3.2, line: -0.02 }, dir: [10, 55] },
  { shot: 'leg glance', dirs: ['up', 'left'], del: { length: 4.5, line: -0.18 }, dir: [95, 175], noLoft: true },
  { shot: 'square cut', dirs: ['right'], del: { length: 9.5, line: 0.5 }, dir: [-125, -55] },
  { shot: 'late cut', dirs: ['down', 'right'], del: { length: 9.0, line: 0.45 }, dir: [-165, -100], noLoft: true },
  { shot: 'pull', dirs: ['left'], del: { length: 11.0, line: 0.05 }, dir: [45, 115] },
  { shot: 'hook', dirs: ['left'], del: { length: 13.5, line: 0.0, kmh: 142 }, dir: [50, 145] },
  { shot: 'sweep', dirs: ['down', 'left'], del: { length: 3.5, line: 0.0, kmh: 85, spin: true }, dir: [45, 135] },
  { shot: 'forward defence', dirs: ['down'], del: { length: 4.5, line: 0.08 }, maxKmh: 60 },
  { shot: 'back defence', dirs: ['down'], del: { length: 9.5, line: 0.08 }, maxKmh: 60 },
];
for (const c of CASES) {
  for (const power of c.maxKmh || c.noLoft ? [false] : [false, true]) {
    const r = bowl(delivery(c.del), { dirs: c.dirs, power, diff: 'easy' });
    const s = shotResult(r);
    const name = r.g.batterShot;
    const tm = r.g.lastTiming;
    console.log(`  ${c.shot.padEnd(16)}${power ? ' (lofted)' : '         '} -> ${name} [${r.g.batterFoot.mode}] ` + (s
      ? `dir ${s.dir.toFixed(0)}° launch ${s.launch.toFixed(0)}° ${s.kmh.toFixed(0)} km/h edge ${s.edge} timing ${tm?.verdict} ${tm?.ms}ms | ${r.msg}`
      : `NO CONTACT | ${r.msg}`));
    check(name === c.shot, `${c.shot}: played ${name}`);
    check(!!s, `${c.shot}: no contact`);
    if (!s) continue;
    check(!s.edge, `${c.shot}: edged (${s.edge})`);
    if (c.dir) check(s.dir >= c.dir[0] && s.dir <= c.dir[1], `${c.shot}: direction ${s.dir.toFixed(0)} not in ${c.dir}`);
    if (c.maxKmh) check(s.kmh < c.maxKmh, `${c.shot}: too hard ${s.kmh.toFixed(0)}`);
    if (power && c.dir) check(s.launch > 12, `${c.shot}: lofted launch ${s.launch.toFixed(0)}`);
    check(tm && tm.verdict === 'perfect', `${c.shot}: timing ${tm?.verdict} ${tm?.ms}`);
  }
}

// ---- 2. leave: the bat is lifted out of the way and never touches the ball ----
console.log('== leave');
{
  let touched = 0, outs = 0, n = 40;
  for (let i = 0; i < n; i++) {
    const r = bowl(delivery({ length: 2.5 + Math.random() * 8, line: -0.1 + Math.random() * 0.5 }), { leave: true });
    if (r.g.batHit || r.ev.some((e) => e.type === 'edge')) touched++;
    if (/BOWLED|LBW/.test(r.msg)) outs++;
    check(r.ev.some((e) => e.type === 'shot' && e.name === 'leave'), 'leave: no shot event');
  }
  console.log(`  ${n} leaves: bat touched ${touched}, out (bowled/lbw padding up) ${outs}`);
  check(touched === 0, 'leave collided with the ball');
}

// ---- 3. footwork: where and when the ball is met ----
console.log('== footwork');
{
  const del = delivery({ length: 5, line: 0.05 });
  const res = {};
  for (const foot of ['front', 'back', 'down']) {
    const g = new Game(); g.start({ difficulty: 'easy', target: 999, overs: 50 }); g.del = del; g.footInput = foot;
    while (g.state === 'runup') g.step(DT);
    g.step(DT);
    const plan = g.planShot(['up'], false);
    for (let i = 0; i < 700; i++) g.step(DT);   // let the feet move
    res[foot] = { cz: plan.cz, idealIn: plan.idealIn, mode: g.batterFoot.mode, frontZ: g.batterFoot.front.z, backZ: g.batterFoot.back.z, y: plan.contact.y };
    console.log(`  ${foot.padEnd(6)} contact z ${plan.cz.toFixed(2)} ball y ${plan.contact.y.toFixed(2)} press in ${(plan.idealIn * 1000).toFixed(0)}ms feet front ${g.batterFoot.front.z.toFixed(2)} back ${g.batterFoot.back.z.toFixed(2)}`);
  }
  check(res.front.cz <= -2.0 && res.front.cz >= -2.4, 'front contact z');
  check(Math.abs(res.back.cz + 0.9) < 0.01 && Math.abs(res.down.cz + 3.0) < 0.01, 'back/down contact z');
  check(res.down.idealIn < res.front.idealIn && res.front.idealIn < res.back.idealIn, 'down < front < back time available');
  check(res.down.frontZ < res.front.frontZ && res.back.backZ > res.front.backZ, 'feet positions follow footwork');
}

// ---- 4. wrong shot for the length is riskier ----
console.log('== wrong shot for the length (medium, perfect timing, 30 balls each)');
function badRate(dirs, foot, len) {
  let bad = 0, n = 30, kinds = {};
  for (let i = 0; i < n; i++) {
    const r = bowl(delivery({ length: len + Math.random(), line: -0.05 + Math.random() * 0.2 }), { dirs, foot, diff: 'medium' });
    const s = shotResult(r);
    const k = !s ? 'miss' : s.edge ? s.edge : s.kmh < 70 ? 'mistimed' : 'clean';
    kinds[k] = (kinds[k] || 0) + 1;
    if (k !== 'clean') bad++;
  }
  return { rate: bad / n, kinds };
}
{
  const pullShort = badRate(['left'], 'back', 11), pullFull = badRate(['left'], 'back', 3);
  const driveFull = badRate(['up'], 'front', 3), driveShort = badRate(['up'], 'front', 11.5);
  console.log('  pull short ball  ', JSON.stringify(pullShort.kinds));
  console.log('  pull full ball   ', JSON.stringify(pullFull.kinds));
  console.log('  drive full ball  ', JSON.stringify(driveFull.kinds));
  console.log('  drive short ball ', JSON.stringify(driveShort.kinds));
  check(pullFull.rate > pullShort.rate + 0.3, 'pulling full balls should be much riskier');
  check(driveShort.rate > driveFull.rate + 0.2, 'driving short balls should be riskier');
}

// ---- 5. edges from the collision geometry (misjudged line) ----
console.log('== edges from a misjudged line (easy, perfect timing, bat placed up to 15 cm off)');
{
  let playedOn = 0, insides = 0, outsides = 0;
  for (const [dirs, len, line] of [[['up'], 6, 0.1], [['down'], 5, 0.1], [['right'], 4, 0.15]]) {
    const kinds = {};
    let po = 0;
    for (let nx = -0.15; nx <= 0.15; nx += 0.0015) {
      const r = bowl(delivery({ length: len, line }), { dirs, noiseX: nx, diff: 'easy' });
      const k = r.g.lastEdge?.kind || (r.hit ? 'middle' : 'miss');
      kinds[k] = (kinds[k] || 0) + 1;
      if (r.g.lastEdge && /BOWLED/.test(r.msg)) po++;   // edged onto the stumps
    }
    playedOn += po; insides += kinds.inside || 0; outsides += kinds.outside || 0;
    console.log(`  ${r2(dirs.join('+'))} ${JSON.stringify(kinds)} played on: ${po}`);
  }
  check(insides > 0 && outsides > 0, 'both inside and outside edges occur');
  check(playedOn > 0, 'an edge can be played on to the stumps');
}
function r2(s) { return s.padEnd(6); }

// ---- 6. LBW law ----
console.log('== LBW verdicts');
function padBall(pitch, impact, v) {
  const b = new Ball();
  b.p = { ...impact }; b.v = { ...v }; b.w = { x: 0, y: 0, z: 0 };
  b.bounces = pitch ? 1 : 0; b.firstBounce = pitch;
  return b;
}
{
  const plumb = lbwVerdict(padBall({ x: 0.0, z: -5 }, { x: 0.02, y: 0.3, z: -1.0 }, { x: 0, y: -0.5, z: 30 }), { x: 0.02, y: 0.3, z: -1.0 }, true);
  const leg = lbwVerdict(padBall({ x: -0.3, z: -5 }, { x: -0.05, y: 0.3, z: -1.0 }, { x: 0, y: -0.5, z: 30 }), { x: -0.05, y: 0.3, z: -1.0 }, false);
  const offShot = lbwVerdict(padBall({ x: 0.4, z: -5 }, { x: 0.22, y: 0.3, z: -1.0 }, { x: -6, y: -0.5, z: 30 }), { x: 0.22, y: 0.3, z: -1.0 }, true);
  const offNoShot = lbwVerdict(padBall({ x: 0.4, z: -5 }, { x: 0.22, y: 0.3, z: -1.0 }, { x: -6, y: -0.5, z: 30 }), { x: 0.22, y: 0.3, z: -1.0 }, false);
  const over = lbwVerdict(padBall({ x: 0.0, z: -6 }, { x: 0.0, y: 0.6, z: -1.5 }, { x: 0, y: 4, z: 30 }), { x: 0.0, y: 0.6, z: -1.5 }, false);
  for (const [n, v] of [['plumb', plumb], ['pitched outside leg', leg], ['outside off, shot', offShot], ['outside off, no shot', offNoShot], ['going over', over]]) {
    console.log(`  ${n.padEnd(22)} out=${v.out} reason="${v.reason}" hitting=${v.tracking.hitting} path=${v.tracking.path.length}pts margin=${v.tracking.margin.toFixed(3)}`);
  }
  check(plumb.out && plumb.tracking.inLine && plumb.tracking.hitting, 'plumb should be out');
  check(!leg.out && leg.reason === 'pitched outside leg', 'pitched outside leg is not out');
  check(!offShot.out && offShot.reason === 'impact outside off', 'impact outside off playing a shot is not out');
  check(offNoShot.out, 'impact outside off with no shot, hitting, is out');
  check(!over.out && over.reason === 'going over', 'going over the top is not out');
  check(plumb.tracking.path.length >= 10 && plumb.tracking.path.length <= 45, 'tracking path ~40 points');
}

if (fails) { console.log(`\n${fails} batting check(s) FAILED`); process.exit(1); }
console.log('\nall batting checks passed');
