// Headless checks of batting technique: shot repertoire, leave, edges, footwork, LBW law.
import { Game, DT, lbwVerdict, chooseShot } from '../js/game.js';
import { solveRelease } from '../js/bowling.js';
import { Ball } from '../js/physics.js';
import { v3 } from '../js/vec.js';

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
function bowl(del, { dirs = null, power = false, foot = null, off = 0, leave = false, diff = 'medium' } = {}) {
  const g = new Game();
  g.start({ difficulty: diff, target: 999, overs: 50 });
  g.del = del; g.noise = { x: 0, y: 0 };
  g.footInput = foot;
  let press = null, hit = null, guard = 0;
  while (g.state === 'runup' && guard++ < 1e5) g.step(DT);
  g.noise = { x: 0, y: 0 };   // perfect read of the line for these checks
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
console.log('== shot repertoire (perfect timing, medium)');
const CASES = [
  { shot: 'straight drive', dirs: ['up'], del: { length: 3.0, line: 0.05 }, dir: [-20, 20] },
  { shot: 'cover drive', dirs: ['right'], del: { length: 3.2, line: 0.3 }, dir: [-75, -20] },
  { shot: 'on drive', dirs: ['left'], del: { length: 3.2, line: -0.02 }, dir: [10, 55] },
  { shot: 'leg glance', dirs: ['up', 'left'], del: { length: 4.5, line: -0.18 }, dir: [95, 175] },
  { shot: 'square cut', dirs: ['right'], del: { length: 8.0, line: 0.5 }, dir: [-125, -55] },
  { shot: 'late cut', dirs: ['down', 'right'], del: { length: 7.5, line: 0.45 }, dir: [-175, -100] },
  { shot: 'pull', dirs: ['left'], del: { length: 8.5, line: 0.05 }, dir: [45, 115] },
  { shot: 'hook', dirs: ['left'], del: { length: 10.5, line: 0.0 }, dir: [50, 145] },
  { shot: 'sweep', dirs: ['down', 'left'], del: { length: 3.5, line: 0.0, kmh: 85, spin: true }, dir: [45, 135] },
  { shot: 'forward defence', dirs: ['down'], del: { length: 4.5, line: 0.08 }, maxKmh: 60 },
  { shot: 'back defence', dirs: ['down'], del: { length: 8.0, line: 0.08 }, maxKmh: 60 },
];
for (const c of CASES) {
  for (const power of c.maxKmh ? [false] : [false, true]) {
    const r = bowl(delivery(c.del), { dirs: c.dirs, power });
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

if (fails) { console.log(`\n${fails} batting check(s) FAILED`); process.exit(1); }
console.log('\nall batting checks passed');
