// Named (fictional) bowlers and a bowling planner that thinks in overs and remembers each batter.
// The planner decides WHAT to bowl (variation, line, length, flight); bowling.js turns that into a
// genuinely simulated delivery.
//
// Coordinates: line = x where the ball pitches (+ = off side of a right-hander, off stump ~ +0.11),
// length = metres in front of the batting stumps where it pitches.

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const gauss = () => Math.sqrt(-2 * Math.log(Math.random() || 1e-9)) * Math.cos(2 * Math.PI * Math.random());

export const PACE_STYLES = ['fast', 'fast-medium'];
export const SPIN_STYLES = ['off-spin', 'leg-spin', 'left-arm orthodox', 'left-arm wrist'];

// paceFactor scales the difficulty's pace (or spin speed) range. Repertoire weights are relative.
export const BOWLERS = [
  { name: 'Rafe Calloway', arm: 'R', style: 'fast', side: 'over', paceFactor: 1.04,
    repertoire: { stock: 3, outswinger: 3, inswinger: 1.5, bouncer: 1.2, yorker: 1.2, slowerBall: 0.8, offcutter: 0.5 } },
  { name: 'Dario Venn', arm: 'L', style: 'fast-medium', side: 'over', paceFactor: 0.98,
    repertoire: { stock: 3, inswinger: 2.5, outswinger: 1.5, wobbleSeam: 1.5, yorker: 1, slowerOffcutter: 0.8, bouncer: 0.6 } },
  { name: 'Kel Marchetti', arm: 'R', style: 'fast-medium', side: 'round', paceFactor: 0.95,
    repertoire: { stock: 3, wobbleSeam: 2.5, offcutter: 1.5, legcutter: 1.5, slowerBall: 1, yorker: 0.8, bouncer: 0.5 } },
  { name: 'Ishan Velloor', arm: 'R', style: 'off-spin', side: 'over', paceFactor: 1.0,
    repertoire: { offbreak: 5, armBall: 1.2, doosra: 0.8, carromBall: 0.8, topspinner: 0.8 } },
  { name: 'Bram Hollis', arm: 'R', style: 'leg-spin', side: 'over', paceFactor: 0.96,
    repertoire: { legbreak: 5, googly: 1.5, topspinner: 1.2 } },
  { name: 'Noor Fazal', arm: 'L', style: 'left-arm orthodox', side: 'over', paceFactor: 1.02,
    repertoire: { orthodox: 5, armBall: 1.5, topspinner: 0.8 } },
  { name: 'Jory Quance', arm: 'L', style: 'left-arm wrist', side: 'over', paceFactor: 0.97,
    repertoire: { chinaman: 4, googly: 1.5, topspinner: 1 } },
];

export const isSpinner = (b) => SPIN_STYLES.includes(b.style);

// Release point and run-up lane. A right-armer facing the batsman (+z) has his bowling hand on his
// -x side; over the wicket his body runs in on +x, round the wicket on -x. Left-armers mirror.
// Right-arm over gives the hand at x 0.36 (pace) / 0.2 (spin), matching anim.js.
export function releaseFor(b) {
  const spin = isSpinner(b);
  const arm = b.arm === 'L' ? -1 : 1, side = b.side === 'round' ? -1 : 1;
  const runupX = arm * side * (spin ? 0.44 : 0.6);
  const x = runupX - arm * 0.24;
  return { runupX, release: { x, y: 2.07, z: spin ? -18.99 : -18.85 } };
}

// The data the rest of the game sees as game.bowlerInfo.
export function bowlerInfo(b) {
  const { runupX, release } = releaseFor(b);
  return {
    name: b.name, arm: b.arm, style: b.style, side: b.side, kind: isSpinner(b) ? 'spin' : 'pace',
    release, runupX, mirror: b.arm === 'L', // mirror: animate the bowler model mirrored in x
  };
}

// Variation weights allowed at a difficulty. Easy never gets the tricky stuff (no slower balls,
// cutters, yorkers or bouncers); the original DIFFICULTY.special / seam values control it.
const TRICKY = new Set(['offcutter', 'legcutter', 'slowerBall', 'slowerOffcutter', 'wobbleSeam',
  'doosra', 'carromBall', 'googly', 'armBall', 'topspinner']);
export function weightsFor(b, cfg) {
  const trick = clamp(cfg.special * 4 + cfg.seam, 0, 1);
  const special = clamp(cfg.special / 0.22, 0, 1);
  const w = {};
  for (const [k, v] of Object.entries(b.repertoire)) {
    let m = 1;
    if (TRICKY.has(k)) m = trick;
    if (k === 'yorker' || k === 'bouncer') m = special;
    if (m > 0) w[k] = v * m;
  }
  return w;
}

function pick(weights) {
  let tot = 0;
  for (const v of Object.values(weights)) tot += v;
  let r = Math.random() * tot;
  for (const [k, v] of Object.entries(weights)) { r -= v; if (r <= 0) return k; }
  return Object.keys(weights)[0];
}

// Natural length for a variation (pitch distance from the batting stumps, m).
export function lengthFor(variation, cfg, spin) {
  if (variation === 'yorker') return rnd(0.4, 1.3);
  if (variation === 'bouncer') return rnd(9.2, 11.2);
  if (spin) return rnd(3.0, 6.0);
  if (variation === 'slowerBall') return rnd(4.5, 7.0);
  return rnd(...cfg.len);
}

// A completely unplanned ball: what the old random bowler did (and what Easy mostly gets).
export function randomPlan(b, cfg) {
  const spin = isSpinner(b);
  const variation = pick(weightsFor(b, cfg));
  let length = lengthFor(variation, cfg, spin);
  if (!spin && variation !== 'yorker' && variation !== 'bouncer' && Math.random() < cfg.special) {
    length = Math.random() < 0.5 ? rnd(0.5, 1.3) : rnd(9, 11);
  }
  return { variation, line: rnd(...cfg.line), length, flight: 0, intent: 'random' };
}

// How cunning (chance of following a plan) and how accurate each difficulty is.
export const PLANNER_SKILL = {
  easy: { cunning: 0.1, lineSd: 0.12, lenSd: 1.2 },
  medium: { cunning: 0.55, lineSd: 0.07, lenSd: 0.6 },
  hard: { cunning: 0.9, lineSd: 0.035, lenSd: 0.3 },
};

const lenBand = (len) => (len > 7.5 ? 'short' : len < 3.5 ? 'full' : 'good');

// Stateful bowling planner. One instance per match.
//   startOver(over, ctx)  choose the bowler for a new over (never the same bowler twice running)
//   plan(ctx)             what to bowl next: { variation, line, length, flight, intent }
//   observe(outcome)      the result of the last ball { runs, wicket, msg, beaten, boundary }
//   setBatter(id)         a new batter: memory is kept per batter id
export class BowlingPlanner {
  constructor(cfg, level = 'medium', opts = {}) {
    this.cfg = cfg;
    this.skill = PLANNER_SKILL[level] || PLANNER_SKILL.medium;
    this.roster = (opts.roster || BOWLERS).filter((b) => cfg.spinChance > 0 || !isSpinner(b));
    this.memory = new Map();
    this.batter = 0;
    this.over = -1;
    this.bowler = null;
    this.lastBowler = null;
    this.overLog = [];      // bowler name per over
    this.pending = null;    // the ball just planned, waiting for its outcome
  }

  mem(id = this.batter) {
    if (!this.memory.has(id)) {
      this.memory.set(id, {
        history: [], dots: 0, offStreak: 0,
        byVariation: {},   // variation -> { balls, runs, beaten }
        byLength: { short: { balls: 0, runs: 0 }, good: { balls: 0, runs: 0 }, full: { balls: 0, runs: 0 } },
      });
    }
    return this.memory.get(id);
  }

  setBatter(id) { this.batter = id; }

  startOver(over, ctx = {}) {
    this.over = over;
    this.lastBowler = this.bowler;
    const options = this.roster.filter((b) => b !== this.lastBowler);
    // Pace with the new ball; spinners more as the ball ages and on a pitch that turns.
    const life = ctx.ball ? ctx.ball.life : 0;
    const turn = ctx.pitch ? ctx.pitch.turn * (1 + ctx.pitch.wear) : 1.5;
    const w = {};
    options.forEach((b, i) => {
      w[i] = isSpinner(b)
        ? this.cfg.spinChance * 3 * (turn / 1.5) * (0.5 + Math.min(1.5, life))
        : 0.6 + 1.2 * (ctx.ball ? ctx.ball.shine : 1) + (ctx.pitch?.seam || 1) * 0.3;
    });
    this.bowler = options[+pick(w)] || this.roster[0];
    this.overLog.push(this.bowler.name);
    return this.bowler;
  }

  // Apply line/length scatter for the difficulty's accuracy, and keep the ball sane.
  scatter(p) {
    const s = this.skill, cfg = this.cfg;
    p.line = clamp(p.line + gauss() * s.lineSd, cfg.line[0] - 0.12, cfg.line[1] + 0.25);
    if (p.variation !== 'yorker' && p.variation !== 'bouncer') p.length += gauss() * s.lenSd;
    p.length = clamp(p.length, 0.3, 11.5);
    return p;
  }

  has(v) { return (weightsFor(this.bowler, this.cfg)[v] || 0) > 0; }

  // Prefer what has worked against this batter (fewer runs, more play-and-misses).
  learnedPick(m) {
    const w = weightsFor(this.bowler, this.cfg);
    for (const k of Object.keys(w)) {
      const st = m.byVariation[k];
      if (st && st.balls >= 2) w[k] *= clamp(1.6 - st.runs / st.balls / 3 + st.beaten / st.balls, 0.3, 2.5);
    }
    return pick(w);
  }

  plan(ctx = {}) {
    if (!this.bowler) this.startOver(0, ctx);
    const b = this.bowler, cfg = this.cfg, m = this.mem();
    const spin = isSpinner(b);
    const last = m.history[m.history.length - 1];
    let p = null;

    if (Math.random() < this.skill.cunning) p = spin ? this.planSpin(m, last, ctx) : this.planPace(m, last);
    if (!p) {
      p = randomPlan(b, cfg);
      // even unplanned, a thinking bowler favours what has worked
      if (this.skill.cunning > 0.5) {
        p.variation = this.learnedPick(m);
        p.length = lengthFor(p.variation, cfg, spin);
      }
    }
    this.scatter(p);
    this.pending = { ...p, bowler: b.name };
    return p;
  }

  planPace(m, last) {
    const cfg = this.cfg, v = (x) => this.has(x);
    // bouncer, then the yorker
    if (last && last.variation === 'bouncer' && v('yorker')) {
      return { variation: 'yorker', line: rnd(-0.02, 0.08), length: lengthFor('yorker'), flight: 0, intent: 'bouncer-then-yorker' };
    }
    // hit for a boundary: change the length
    if (last && last.boundary) {
      const band = lenBand(last.length);
      if (band === 'full' || band === 'good') {
        if (v('bouncer') && Math.random() < 0.5) return { variation: 'bouncer', line: rnd(0, 0.2), length: lengthFor('bouncer'), flight: 0, intent: 'change-length' };
        return { variation: v('slowerBall') ? 'slowerBall' : 'stock', line: rnd(0.1, 0.3), length: rnd(7.2, 8.5), flight: 0, intent: 'change-length' };
      }
      if (v('yorker')) return { variation: 'yorker', line: rnd(-0.02, 0.1), length: lengthFor('yorker'), flight: 0, intent: 'change-length' };
      return { variation: 'stock', line: rnd(0.05, 0.2), length: rnd(3.0, 4.2), flight: 0, intent: 'change-length' };
    }
    // the set-up: a few outside off stump, then the one that comes back at the stumps
    if (m.offStreak >= 2 + Math.floor(Math.random() * 2)) {
      const variation = v('inswinger') ? 'inswinger' : v('offcutter') ? 'offcutter' : 'stock';
      return { variation, line: rnd(0.0, 0.1), length: rnd(4.0, 5.5), flight: 0, intent: 'setup-strike' };
    }
    // the length that has cost least against this batter
    const lens = Object.entries(m.byLength).filter(([, s]) => s.balls >= 3);
    let length = rnd(Math.max(cfg.len[0], 4.5), Math.min(cfg.len[1], 7.0));
    if (lens.length >= 2) {
      lens.sort((a, c) => a[1].runs / a[1].balls - c[1].runs / c[1].balls);
      const best = lens[0][0];
      if (best === 'short') length = rnd(7.2, 8.5);
      if (best === 'full') length = rnd(2.8, 3.8);
    }
    const variation = Math.random() < 0.6 ? (v('outswinger') ? 'outswinger' : 'stock') : this.learnedPick(m);
    // a good channel just outside off stump (builds the off-stump streak)
    return { variation, line: rnd(0.22, 0.34), length: variation === 'yorker' || variation === 'bouncer' ? lengthFor(variation) : length, flight: 0, intent: 'channel' };
  }

  planSpin(m, last, ctx) {
    const recent = m.history.slice(-3).reduce((s, h) => s + h.runs, 0);
    const pitch = ctx.pitch;
    const stock = Object.keys(this.bowler.repertoire)[0];
    // attacked: fire it in flatter, quicker and straighter
    if (last && (last.runs >= 4 || recent >= 8)) {
      const variation = this.has('armBall') && Math.random() < 0.5 ? 'armBall' : stock;
      return { variation, line: rnd(0.0, 0.12), length: rnd(5.0, 6.3), flight: -1, intent: 'fire-in' };
    }
    // after dot balls: toss it up, invite the drive
    if (m.dots >= 2) {
      const variation = this.has('googly') && Math.random() < 0.35 ? 'googly' : this.has('topspinner') && Math.random() < 0.2 ? 'topspinner' : stock;
      // an off-break into the rough outside off turns back sharply
      const intoRough = pitch && pitch.roughness > 0.2 && (stock === 'offbreak' || stock === 'chinaman');
      return { variation, line: intoRough ? rnd(0.45, 0.6) : rnd(0.1, 0.25), length: rnd(3.0, 4.0), flight: 1, intent: 'toss-up' };
    }
    return { variation: this.learnedPick(m), line: rnd(0.05, 0.22), length: rnd(3.8, 5.5), flight: 0, intent: 'stock' };
  }

  observe(outcome = {}) {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    const m = this.mem();
    const runs = outcome.runs || 0;
    const msg = outcome.msg || '';
    const rec = {
      ...p, runs, wicket: !!outcome.wicket, msg,
      boundary: outcome.boundary ?? /FOUR|SIX/.test(msg),
      beaten: outcome.beaten ?? /BEATEN/.test(msg),
    };
    m.history.push(rec);
    if (m.history.length > 60) m.history.shift();
    m.dots = runs === 0 ? m.dots + 1 : 0;
    m.offStreak = p.line > 0.2 && runs <= 1 ? m.offStreak + 1 : 0;
    const st = (m.byVariation[p.variation] ||= { balls: 0, runs: 0, beaten: 0 });
    st.balls++; st.runs += runs; st.beaten += rec.beaten || rec.wicket ? 1 : 0;
    const lb = m.byLength[lenBand(p.length)];
    lb.balls++; lb.runs += runs;
  }
}
