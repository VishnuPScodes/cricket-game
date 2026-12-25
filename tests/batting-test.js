// Headless checks of batting technique: shot repertoire, leave, edges, footwork, LBW law.
import { Game, DT, lbwVerdict, chooseShot } from '../js/game.js';
import { solveRelease } from '../js/bowling.js';
import { Ball, stepBall } from '../js/physics.js';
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
function bowl(del, { dirs = null, power = false, foot = null, off = 0, leave = false, diff = 'medium', noiseX = 0, force = null } = {}) {
  const g = new Game();
  g.start({ difficulty: diff, target: 999, overs: 50 });
  g.del = del; g.noise = { x: 0, y: 0 };
  g.footInput = foot;
  g.forceShot = force;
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
    timingDir: r.g.lastTiming?.dirDeg,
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
  { shot: 'sweep', dirs: ['down', 'left'], del: { length: 3.5, line: 0.0, kmh: 85, spin: true }, dir: [45, 135], noLoft: true },
  // new shots (in the air by nature where marked `powers: [true]`)
  { shot: 'slog sweep', dirs: ['down', 'left'], powers: [true], del: { length: 3.5, line: 0.0, kmh: 85, spin: true }, dir: [35, 85] },
  { shot: 'reverse sweep', dirs: ['reverse'], del: { length: 3.5, line: 0.1, kmh: 85, spin: true }, dir: [-120, -60] },
  { shot: 'upper cut', dirs: ['right'], powers: [true], del: { length: 12.5, line: 0.4, kmh: 140 }, dir: [-165, -115] },
  { shot: 'inside-out', dirs: ['right'], powers: [true], del: { length: 3.2, line: -0.08 }, dir: [-65, -20] },
  { shot: 'inside-out', dirs: ['up', 'right'], powers: [true], del: { length: 3.2, line: 0.05 }, dir: [-65, -20] },
  { shot: 'scoop', dirs: ['scoop'], powers: [false], del: { length: 2.0, line: 0.05 }, behind: true },
  // flick off the pads, back-foot punch and back-foot drive
  { shot: 'flick', dirs: ['left'], del: { length: 3.2, line: -0.17 }, dir: [30, 95] },
  { shot: 'back-foot punch', dirs: ['right'], foot: 'back', del: { length: 8.0, line: 0.15 }, dir: [-95, -25] },
  { shot: 'back-foot drive', dirs: ['up'], foot: 'back', del: { length: 8.0, line: 0.05 }, dir: [-25, 25] },
  { shot: 'forward defence', dirs: ['down'], del: { length: 4.5, line: 0.08 }, maxKmh: 60 },
  { shot: 'back defence', dirs: ['down'], del: { length: 9.5, line: 0.08 }, maxKmh: 60 },
];
for (const c of CASES) {
  for (const power of c.powers || (c.maxKmh || c.noLoft ? [false] : [false, true])) {
    const r = bowl(delivery(c.del), { dirs: c.dirs, power, diff: 'easy', foot: c.foot || null });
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
    if (c.behind) check(Math.abs(s.dir) > 135 && s.launch > 20, `${c.shot}: not up and behind (${s.dir.toFixed(0)}, ${s.launch.toFixed(0)})`);
    if (c.maxKmh) check(s.kmh < c.maxKmh, `${c.shot}: too hard ${s.kmh.toFixed(0)}`);
    if ((power || r.g.played?.power) && c.dir) check(s.launch > 12, `${c.shot}: lofted launch ${s.launch.toFixed(0)}`);
    check(Math.abs(s.timingDir - s.dir) <= 1, `${c.shot}: timing event dirDeg ${s.timingDir} vs ${s.dir.toFixed(0)}`);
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

// ---- 7. timing aims the shot: early -> leg side / squarer, late -> off side / finer ----
seed = 777;   // reseeded: this section must not depend on how many random draws the sections above made
// Raw press error (ms, + = late) vs the direction the ball left the bat (deg, 0 = straight, + = leg
// side, +-180 = behind). Perfect timing gives the shot's nominal direction.
const TIMING_OFFS = [-20, -15, -10, -5, 0, 5, 10, 15, 20];
const DIR_CASES = [
  { shot: 'cover drive', dirs: ['right'], del: { length: 3.2, line: 0.3 } },
  { shot: 'on drive', dirs: ['left'], del: { length: 3.2, line: -0.02 } },
  { shot: 'pull', dirs: ['left'], del: { length: 11.0, line: 0.05 } },
  { shot: 'leg glance', dirs: ['up', 'left'], del: { length: 4.5, line: -0.18 }, finerLate: true },
  { shot: 'square cut', dirs: ['right'], del: { length: 9.5, line: 0.5 } },
  { shot: 'straight drive', dirs: ['up'], del: { length: 3.0, line: 0.05 } },
];
const dirTable = {};
for (const diff of ['easy', 'medium', 'hard']) {
  console.log(`== timing -> direction, ${diff} (raw press error ms: dir°/km/h, e/i/o/b = edge, -- = missed)`);
  console.log('  ' + ''.padEnd(15) + TIMING_OFFS.map((o) => String(o).padStart(9)).join(''));
  for (const c of DIR_CASES) {
    const row = {};
    let line = '  ' + c.shot.padEnd(15);
    for (const o of TIMING_OFFS) {
      const r = bowl(delivery(c.del), { dirs: c.dirs, diff, off: o / 1000, force: c.shot });
      const s = shotResult(r);
      row[o] = s;
      line += (s ? `${s.dir.toFixed(0)}/${s.kmh.toFixed(0)}${s.edge ? s.edge[0] : ''}` : '--').padStart(9);
      if (s) check(Math.abs(s.timingDir - s.dir) <= 1, `${c.shot}: timing event dirDeg`);
    }
    console.log(line);
    dirTable[diff + c.shot] = row;
  }
}
for (const diff of ['medium', 'hard']) {
  for (const c of DIR_CASES) {
    const row = dirTable[diff + c.shot];
    // the widest symmetric offset (<= 10 ms) that is still middled both ways
    const k = [10, 5].find((o) => row[-o] && row[o] && !row[-o].edge && !row[o].edge);
    const e = row[-k], p = row[0], l = row[k];
    if (!k || !p) { check(false, `${diff} ${c.shot}: not middled at -5/0/+5 ms`); continue; }
    const sg = c.finerLate ? -1 : 1;   // the glance goes finer (more + = towards fine leg) when late
    check(sg * (e.dir - p.dir) > 3, `${diff} ${c.shot}: early should go more to leg/squarer (${e.dir.toFixed(0)} vs ${p.dir.toFixed(0)})`);
    check(sg * (p.dir - l.dir) > 3, `${diff} ${c.shot}: late should go more to off/finer (${l.dir.toFixed(0)} vs ${p.dir.toFixed(0)})`);
    if (!c.finerLate && c.shot !== 'square cut') check(Math.abs(e.dir - l.dir) >= 1.8 * k, `${diff} ${c.shot}: direction change ±${k} ms only ${Math.abs(e.dir - l.dir).toFixed(0)}°`);
    check(p.kmh >= Math.max(e.kmh, l.kmh) - 3, `${diff} ${c.shot}: power should peak at perfect timing`);
  }
}
{
  // the timing assist rescues contact on Easy but keeps ~60% of the direction effect
  const sh = (diff) => { const r = dirTable[diff + 'cover drive']; return r[-10].dir - r[10].dir; };
  const ratio = sh('easy') / sh('hard');
  console.log(`  cover drive shift over ±10 ms: easy ${sh('easy').toFixed(0)}°, medium ${sh('medium').toFixed(0)}°, hard ${sh('hard').toFixed(0)}° (easy/hard ${ratio.toFixed(2)})`);
  check(ratio > 0.4 && ratio < 0.9, 'easy should keep roughly 60% of the direction effect');
}

// ---- 8. edges get thinner and finer the later the bat is ----
console.log('== edges vs timing (medium, forward defence & cover drive, line misjudged by up to 12 cm)');
{
  const res = {};
  for (const [name, dirs, del] of [['forward defence', ['down'], { length: 5, line: 0.1 }], ['cover drive', ['right'], { length: 4, line: 0.25 }]]) {
    for (const o of [-10, 0, 15, 25]) {
      let n = 0, dir = 0, kmh = 0;
      for (let nx = -0.12; nx <= 0.12; nx += 0.006) {
        const s = shotResult(bowl(delivery(del), { dirs, noiseX: nx, off: o / 1000 }));
        if (!s || (s.edge !== 'outside' && s.edge !== 'inside')) continue;
        n++; dir += Math.abs(s.dir); kmh += s.kmh;
      }
      res[name + o] = n ? dir / n : 0;
      console.log(`  ${name.padEnd(16)} ${String(o).padStart(4)} ms: ${n} edges, mean |dir| ${(dir / (n || 1)).toFixed(0)}° (180 = straight to the keeper) ${(kmh / (n || 1)).toFixed(0)} km/h`);
    }
    check(res[name + 25] > res[name + 0] + 10, `${name}: late edges should fly finer`);
  }
}

// ---- 9. the new shots: suitable ball vs the wrong ball (medium, perfect timing) ----
console.log('== new shots: suitable vs wrong ball (medium, perfect timing, 30 balls each)');
function riskCounts(shot, dirs, power, mk) {
  const kinds = { hit: 0, mistime: 0, miss: 0, edge: 0 };
  for (let i = 0; i < 30; i++) {
    const r = bowl(delivery(mk()), { dirs, power, force: shot });
    const s = shotResult(r);
    kinds[!s ? 'miss' : s.edge ? 'edge' : s.kmh < 60 ? 'mistime' : 'hit']++;
  }
  return kinds;
}
const rnd = (a, b) => a + Math.random() * (b - a);
const RISK = [
  ['scoop', ['scoop'], false, 'full / yorker', () => ({ length: rnd(0.8, 2.8), line: rnd(-0.05, 0.15) }), 'short', () => ({ length: rnd(9, 12), line: rnd(-0.05, 0.15) })],
  ['reverse sweep', ['reverse'], false, 'spin, full', () => ({ length: rnd(2.8, 4.5), line: rnd(0, 0.3), kmh: rnd(78, 92), spin: true }), 'pace 140, full', () => ({ length: rnd(2.8, 4.5), line: rnd(0, 0.3), kmh: 140 })],
  ['upper cut', ['right'], true, 'short & wide', () => ({ length: rnd(12, 13.5), line: rnd(0.3, 0.5), kmh: 140 }), 'full & wide', () => ({ length: rnd(3, 5), line: rnd(0.3, 0.5), kmh: 140 })],
  ['inside-out', ['right'], true, 'full, stumps/leg', () => ({ length: rnd(2.5, 4.5), line: rnd(-0.12, 0.05) }), 'short', () => ({ length: rnd(10, 12), line: rnd(-0.12, 0.05) })],
  ['back-foot punch', ['right'], false, 'short, off stump', () => ({ length: rnd(7.5, 9.5), line: rnd(0.05, 0.25) }), 'full', () => ({ length: rnd(1.5, 3), line: rnd(0.05, 0.25) })],
  ['flick', ['left'], false, 'full, middle/leg', () => ({ length: rnd(2.5, 4.5), line: rnd(-0.22, -0.08) }), 'short', () => ({ length: rnd(10, 12), line: rnd(-0.22, -0.08) })],
  ['slog sweep', ['down', 'left'], true, 'spin, full', () => ({ length: rnd(2.8, 4.5), line: rnd(-0.1, 0.2), kmh: rnd(78, 92), spin: true }), 'short pace', () => ({ length: rnd(9.5, 12), line: rnd(-0.1, 0.2), kmh: 140 })],
];
for (const [shot, dirs, power, okName, ok, badName, bad] of RISK) {
  const a = riskCounts(shot, dirs, power, ok), b = riskCounts(shot, dirs, power, bad);
  console.log(`  ${shot.padEnd(14)} ${okName.padEnd(17)} ${JSON.stringify(a)}`);
  console.log(`  ${''.padEnd(14)} ${badName.padEnd(17)} ${JSON.stringify(b)}`);
  check(a.hit >= 20, `${shot}: should mostly middle a suitable ball (${a.hit}/30)`);
  check(b.hit <= a.hit - 10, `${shot}: should be risky off the wrong ball (${b.hit} vs ${a.hit})`);
}

// ---- 9b. which keys play the new shots ----
console.log('== shot choice for the new shots');
check(chooseShot(['right'], 'back', { x: 0.15, y: 0.8 }) === 'back-foot punch', 'right, back foot, near off stump -> punch');
check(chooseShot(['right'], 'back', { x: 0.5, y: 0.8 }) === 'square cut', 'right, back foot, wide -> cut');
check(chooseShot(['right'], 'back', { x: 0.15, y: 1.2 }) === 'square cut', 'right, back foot, high -> cut');
check(chooseShot(['up'], 'back', { x: 0.05, y: 0.9 }) === 'back-foot drive', 'up, back foot -> back-foot drive');
check(chooseShot(['up'], 'front', { x: 0.05, y: 0.4 }) === 'straight drive', 'up, front foot -> straight drive');
check(chooseShot(['left'], 'front', { x: -0.15, y: 0.4 }) === 'flick', 'left, full, middle/leg -> flick');
check(chooseShot(['left'], 'front', { x: -0.45, y: 0.4 }) === 'leg glance', 'left, full, down leg -> glance');
check(chooseShot(['left'], 'front', { x: 0.05, y: 0.4 }) === 'on drive', 'left, full, off stump -> on drive');

// ---- 10. the scoop goes up and over the keeper ----
console.log('== scoop over the keeper');
{
  let over = 0, n = 0;
  for (let i = 0; i < 12; i++) {
    const r = bowl(delivery({ length: rnd(1, 2.6), line: rnd(-0.05, 0.15) }), { dirs: ['scoop'] });
    const s = shotResult(r);
    if (!s || s.edge) continue;
    n++;
    // fly the ball on from the bat: height as it passes the keeper standing back (z = 14)
    const b = new Ball();
    b.p = { ...r.hit.point }; b.v = { ...r.hit.v }; b.w = { x: 0, y: 0, z: 0 };
    let y = null;
    for (let k = 0; k < 20000 && b.p.z < 14 && b.p.y > 0; k++) stepBall(b, DT);
    if (b.p.z >= 14) y = b.p.y;
    if (Math.abs(s.dir) > 135 && y !== null && y > 2.6) over++;
    if (i < 4) console.log(`  dir ${s.dir.toFixed(0)}° launch ${s.launch.toFixed(0)}° ${s.kmh.toFixed(0)} km/h, height at the keeper ${y === null ? 'landed short' : y.toFixed(1) + ' m'} | ${r.msg}`);
  }
  console.log(`  ${over}/${n} middled scoops went behind square, over the keeper's head`);
  check(n >= 8 && over >= n - 1, 'the scoop should go behind square over the keeper');
}

if (fails) { console.log(`\n${fails} batting check(s) FAILED`); process.exit(1); }
console.log('\nall batting checks passed');
