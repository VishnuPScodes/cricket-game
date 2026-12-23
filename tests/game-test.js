import { Game, DT } from '../js/game.js';

// A bot batsman: each ball it picks an arrow (and power half the time) and presses it with a
// gaussian timing error around the ideal moment for that shot (footwork is left on auto).
// Prints match results plus the per-ball scoring distribution and batting event counts.
const DIRS = ['left', 'up', 'right'];
const bucket = (m) => {
  if (/CAUGHT|BOWLED|LBW/.test(m) && !/NOT OUT/.test(m)) return 'W';
  if (/WIDE/.test(m)) return 'wide';
  if (/SIX/.test(m)) return '6';
  if (/FOUR/.test(m)) return '4';
  const n = m.match(/^(\d) RUN/); if (n) return n[1];
  return '0';
};
let failures = 0;
for (const diff of ['easy', 'medium', 'hard']) {
  for (const sigma of [0.015, 0.03]) {
    const tally = {}, dist = {}, ev = {};
    let matches = 0, wins = 0, totalRuns = 0, totalBalls = 0, deliveries = 0;
    for (let m = 0; m < 6; m++) {
      const g = new Game(); g.start({ difficulty: diff, target: 100, overs: 10 });
      let press = null, dir = null, power = false, prevState = null, steps = 0;
      while (g.state !== 'end' && steps++ < 2e7) {
        if (g.state === 'play' && prevState !== 'play') {
          dir = Math.random() < 0.1 ? 'down' : DIRS[Math.floor(Math.random() * 3)];
          power = Math.random() < 0.5;
          press = null;
        }
        // decide the press moment once the auto footwork has read the length
        if (g.state === 'play' && press === null && g.autoFoot && !g.bat.started) {
          press = g.t + g.idealPressIn([dir], power) + gaussian() * sigma;
        }
        if (g.state === 'play' && press !== null && g.t >= press && !g.bat.started) g.play(dir, power);
        if (g.state !== 'play' && prevState === 'play' || (g.state === 'end' && prevState !== 'end')) {
          tally[g.message] = (tally[g.message] || 0) + 1;
          const k = bucket(g.message); dist[k] = (dist[k] || 0) + 1; deliveries++;
        }
        for (const e of g.drainEvents()) {
          const k = e.type === 'timing' ? `timing:${e.verdict}` : e.type === 'edge' ? `edge:${e.kind}` : e.type === 'decision' ? `lbw:${e.out ? 'out' : 'notout'}` : e.type === 'appeal' ? 'appeal' : null;
          if (k) ev[k] = (ev[k] || 0) + 1;
        }
        prevState = g.state;
        g.step(DT);
      }
      if (g.state !== 'end') failures++;
      matches++; if (g.outcome === 'won') wins++; totalRuns += g.runs; totalBalls += g.balls;
    }
    const pct = Object.fromEntries(Object.entries(dist).sort().map(([k, v]) => [k, (100 * v / deliveries).toFixed(0) + '%']));
    console.log(diff, 'timing sd', sigma * 1000 + 'ms', 'wins', wins + '/' + matches, 'RR/over', (totalRuns / totalBalls * 6).toFixed(1));
    console.log('   dist', JSON.stringify(pct));
    console.log('   events', JSON.stringify(ev));
    console.log('   ', JSON.stringify(tally));
  }
}
if (failures) { console.error('FAIL: matches did not finish', failures); process.exit(1); }
function gaussian() { let u = Math.random(), v = Math.random(); return Math.sqrt(-2 * Math.log(u || 1e-9)) * Math.cos(2 * Math.PI * v); }
