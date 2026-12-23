// Headless tests for v2 match rules: running between the wickets, fielding, field plans,
// extras / free hit, umpire + DRS, formats.
//   node tests/rules-test.js
// GAME_MODULE=/abs/path/to/old/game.js node tests/rules-test.js --baseline   prints the old distribution
import { DT } from '../js/game.js';

const BASELINE = process.argv.includes('--baseline');
const { Game } = await import(process.env.GAME_MODULE || '../js/game.js');

let failures = 0;
function check(name, ok, info = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failures++;
}
function gaussian() { const u = Math.random(), v = Math.random(); return Math.sqrt(-2 * Math.log(u || 1e-9)) * Math.cos(2 * Math.PI * v); }

// Classify a ball from the result message.
function classify(msg) {
  if (/NOT OUT/.test(msg)) return 'dot';
  if (/RUN OUT/.test(msg)) return 'runout';
  if (/BOWLED|CAUGHT|LBW|STUMPED/.test(msg)) return 'wicket';
  if (/^WIDE/.test(msg)) return 'wide';
  if (/^SIX/.test(msg)) return '6';
  if (/^FOUR/.test(msg)) return '4';
  const m = /^(\d) RUNS?/.exec(msg);
  if (m) return m[1];
  return 'dot';
}

// A bot batsman with a realistic shot mix: mostly ground shots, some blocks, a quarter power hits.
// `onBall(g)` lets a test script the running calls each ball.
function playMatch({ difficulty = 'medium', sigma = 0.02, opts = {}, power = 0.25, block = 0.15, dirs = ['left', 'up', 'right'], onLive, maxBalls = Infinity }) {
  const g = new Game();
  g.start({ difficulty, target: 1000, overs: 20, ...opts });
  const tally = {};
  let press = null, dir = null, pow = false, prev = null, steps = 0, balls = 0;
  while (g.state !== 'end' && steps++ < 4e7 && balls < maxBalls) {
    if (g.state === 'play' && prev !== 'play') {
      dir = Math.random() < block ? 'down' : dirs[Math.floor(Math.random() * dirs.length)];
      pow = Math.random() < power;
      press = null;
    }
    // press once the auto footwork has read the length (same as tests/game-test.js)
    if (g.state === 'play' && press === null && g.autoFoot && !g.bat.started) press = g.t + g.idealPressIn([dir], pow) + gaussian() * sigma;
    if (g.state === 'play' && press !== null && g.t >= press && !g.bat.started) g.play(dir, pow);
    if (onLive && (g.state === 'play' || g.state === 'live')) onLive(g);
    if ((g.state === 'result' || g.state === 'end') && prev !== 'result' && prev !== 'end' && prev !== null) {
      const k = classify(g.message); tally[k] = (tally[k] || 0) + 1; balls++;
    }
    prev = g.state;
    g.step(DT);
    if (g.drainEvents) g.drainEvents();
  }
  return { g, tally };
}

function dist(tallies) {
  const t = {};
  for (const x of tallies) for (const k in x) t[k] = (t[k] || 0) + x[k];
  const n = Object.values(t).reduce((a, b) => a + b, 0);
  const f = (k) => (t[k] || 0) / n;
  return { t, n, f };
}

const fmt = (d) => ['dot', '1', '2', '3', '4', '6', 'wicket', 'runout', 'wide']
  .map((k) => `${k}:${(100 * d.f(k)).toFixed(1)}%`).join(' ');

// ---- 1. scoring distribution, auto-run on, T20-style ----
const N_MATCH = BASELINE ? 4 : 4;
const t0 = Date.now();
const runs = [], tallies = [];
let totRuns = 0, totBalls = 0, totWkts = 0;
for (let m = 0; m < N_MATCH; m++) {
  const { g, tally } = playMatch({ opts: BASELINE ? {} : { format: 'T20', target: 1000, autoRun: true } });
  tallies.push(tally); totRuns += g.runs; totBalls += g.balls; totWkts += g.wkts;
}
const D = dist(tallies);
console.log(`distribution over ${D.n} balls (${((Date.now() - t0) / 1000).toFixed(1)} s): ${fmt(D)}`);
console.log(`run rate ${(totRuns / totBalls * 6).toFixed(2)}/over, ${(totRuns / Math.max(1, totWkts)).toFixed(1)} runs per wicket`);
if (BASELINE) process.exit(0);

// "Before" = the v1 rules (estimated runs, fixed field). Measured with this bot (4 x 20 overs, medium,
// 20 ms sd) via GAME_MODULE=<v1 game.js> --baseline: on e80780a singles ~22% / boundaries ~34%; on the
// v2 batting + bowling merge without these rules ~17% / ~38%. The stricter pair is used.
const OLD = { single: 0.22, boundary: 0.34 };
const single = D.f('1'), boundary = D.f('4') + D.f('6');
check('singles meaningfully more common than before', single > OLD.single * 1.3, `${(single * 100).toFixed(1)}% vs ${OLD.single * 100}%`);
check('boundaries less dominant than before', boundary < OLD.boundary * 0.75, `${(boundary * 100).toFixed(1)}% vs ${OLD.boundary * 100}%`);
check('singles outnumber boundaries', D.t['1'] > (D.t['4'] || 0) + (D.t['6'] || 0));

// ---- 2. free hit after a no-ball ----
{
  const g = new Game();
  g.start({ difficulty: 'easy', target: 100, overs: 5, format: 'Custom' });
  g.del.noBall = true;
  let seenFree = false, steps = 0;
  while (g.state !== 'result' && steps++ < 1e6) { g.step(DT); }
  while (g.state === 'result' && steps++ < 2e6) g.step(DT);
  for (const e of g.drainEvents()) if (e.type === 'freeHit') seenFree = true;
  check('no-ball gives a free hit next ball', g.freeHit === true && seenFree);
  const w = g.wkts;
  g.state = 'play'; g.wicket('BOWLED');
  check('free hit: bowled is not out', g.wkts === w, g.message);
  // only a run-out counts on a free hit
  g.nextBall(); g.freeHit = true; g.rules.freeHitNow = true;
  const w2 = g.wkts;
  g.state = 'play'; g.wicket('RUN OUT', { batter: g.onStrike });
  check('free hit: run out still counts', g.wkts === w2 + 1, g.message);
}

// ---- 3. suicidal second run => run-outs ----
{
  let attempts = 0, runouts = 0, twos = 0;
  const tl = [];
  for (let m = 0; m < 3; m++) {
    const { tally } = playMatch({
      opts: { format: 'T20', target: 1000, autoRun: false }, power: 0, block: 0, dirs: ['left', 'right'], maxBalls: 60,
      onLive(g) {
        const L = g.live;
        if (!L?.active || L.scripted) return;
        // call the first run as soon as the ball is hit, then demand a second one straight away
        if (L.kind === 'hit' && g.t - g.hitT > 0.05) { g.callRun('yes'); g.callRun('yes'); L.scripted = true; attempts++; }
      },
    });
    tl.push(tally); runouts += tally.runout || 0; twos += tally['2'] || 0;
  }
  const d = dist(tl);
  console.log(`  two-run attempts ${attempts}: ${fmt(d)}`);
  check('run-out happens when running a suicidal second run', runouts > 0 && runouts > attempts * 0.1, `${runouts} run-outs / ${attempts}`);
}

// ---- 4. field plans obey the circle limits ----
{
  const { insideCircle } = await import('../js/fielding.js');
  let worst = 0, worstPP = 0, plans = new Set();
  for (const format of ['T20', 'ODI']) {
    const g = new Game();
    g.start({ difficulty: 'medium', target: format === 'T20' ? 180 : 300, overs: 20, format });
    const total = g.totalBalls;
    for (let b = 0; b < total; b += 3) {
      g.balls = b; g.runs = Math.floor(b * 1.3); g.wkts = Math.min(9, Math.floor(b / 25));
      for (const spinner of [false, true]) {
        g.del.spinner = spinner;
        g.rules.overPlanned = -1;
        g.rules.beforeBall(g);
        const out = g.fielders.slice(1).filter((f) => !insideCircle(f.home.x, f.home.z)).length;
        plans.add(g.fieldPlan);
        const over = Math.floor(b / 6);
        const limit = g.rules.maxOutside(over);
        if (out > limit) worst = Math.max(worst, out - limit);
        if (g.powerplay && format === 'T20') worstPP = Math.max(worstPP, out);
      }
    }
  }
  console.log(`  plans used: ${[...plans].join(', ')}`);
  check('powerplay: at most 2 fielders outside the circle', worstPP <= 2, `max ${worstPP}`);
  check('field plans never exceed the format limit', worst === 0);
  check('several named plans are used', plans.size >= 4);
}

// ---- 5. umpire + DRS ----
{
  const g = new Game();
  g.start({ difficulty: 'medium', target: 100, overs: 20, format: 'T20' });
  let wrongMarginal = 0, wrongClear = 0;
  for (let i = 0; i < 2000; i++) {
    if (g.rules.umpire.decide(true, 0.005) !== true) wrongMarginal++;
    if (g.rules.umpire.decide(true, 0.2) !== true) wrongClear++;
  }
  check('umpire errs more on marginal calls', wrongMarginal > wrongClear * 3, `${wrongMarginal} vs ${wrongClear}`);
  check('T20 starts with 2 reviews', g.rules.reviewsLeft === 2);
  // force a wrong out decision and review it
  g.rules.umpire.decide = () => true;
  g.state = 'play'; g.del.noBall = false; g.freeHit = false;
  const d = g.rules.judge({ kind: 'lbw', trueOut: false, margin: -0.08, tracking: { hitting: false } });
  if (d.out) g.wicket('LBW');
  const w = g.wkts;
  const ok = g.rules.review();
  check('review overturns a wrong LBW', ok && g.wkts === w - 1 && g.rules.reviewsLeft === 2, g.message);
  g.nextBall(); g.state = 'play'; g.del.noBall = false; g.freeHit = false; // a random no-ball would void the dismissal
  const d2 = g.rules.judge({ kind: 'lbw', trueOut: true, margin: 0.1, tracking: { hitting: true } });
  if (d2.out) g.wicket('LBW');
  g.rules.review();
  check('unsuccessful review is lost', g.rules.reviewsLeft === 1);
  g.nextBall(); g.state = 'play'; g.del.noBall = false; g.freeHit = false; // a random no-ball would void the dismissal
  const d3 = g.rules.judge({ kind: 'lbw', trueOut: true, margin: 0.01, tracking: { hitting: true } });
  if (d3.out) g.wicket('LBW');
  const ev = [];
  g.rules.review();
  for (const e of g.drainEvents()) if (e.type === 'review') ev.push(e);
  check("umpire's call keeps the review", g.rules.reviewsLeft === 1 && ev.at(-1)?.umpiresCall === true);
}

// ---- 6. formats ----
{
  const g = new Game();
  g.start({ difficulty: 'easy', target: 300, overs: 2, format: 'ODI' });
  check('ODI is 50 overs with 3 powerplays', g.totalBalls === 300 && g.rules.powerplayOf(0) === 1 && g.rules.powerplayOf(20) === 2 && g.rules.powerplayOf(45) === 3);
  const t = new Game();
  t.start({ difficulty: 'easy', target: 30, overs: 2 });
  check('no format keeps the custom overs/target', t.totalBalls === 12 && t.target === 30 && t.format === 'Custom');
}

console.log(failures ? `${failures} FAILED` : 'all rules tests passed');
process.exit(failures ? 1 : 0);
