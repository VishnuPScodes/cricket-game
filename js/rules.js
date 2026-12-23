// Match rules: formats and powerplays, field plans per over, batters and strike rotation,
// extras (wides by the batter's position, byes, leg-byes, no-ball -> free hit), the umpire
// and DRS. Game (game.js) owns one Rules (game.rules) and delegates to it.
import { stepBall, STUMPS } from './physics.js';
import { buildField, choosePlan, PLANS } from './fielding.js';
import { Live, CREASE, LANE } from './running.js';

// maxOut: fielders allowed outside the 30-yard circle in each phase [fromOver, toOver, maxOut]
export const FORMATS = {
  T20: { overs: 20, phases: [[0, 6, 2], [6, 20, 5]], reviews: 2, target: 170 },
  ODI: { overs: 50, phases: [[0, 10, 2], [10, 40, 4], [40, 50, 5]], reviews: 2, target: 280 },
  Test: { overs: Infinity, phases: [], reviews: 3, target: Infinity },
  Custom: { overs: null, phases: null, reviews: 2, target: null },
};
const UMPIRES_CALL = 0.036;  // tracking margin (m, < BALL_R: under half the ball hitting) where the on-field call stands

// The on-field umpire: right most of the time, wrong more often on marginal calls.
export class Umpire {
  constructor(skill = 1) { this.skill = skill; }
  errorChance(margin) { return (0.02 + 0.3 * Math.exp(-Math.abs(margin) / 0.03)) / this.skill; }
  // trueOut: what really happened; margin: how clear it was (m, e.g. how much of the ball hits the stumps)
  decide(trueOut, margin) { return Math.random() < this.errorChance(margin) ? !trueOut : trueOut; }
}

const NAMES = ['A. Ravindel', 'J. Okafor', 'T. Lindqvist', 'M. Haddad', 'R. Castellano', 'S. Nakamura',
  'D. Mbatha', 'L. Fairweather', 'K. Ostrowski', 'P. Varga', 'E. Kowalczyk'];

export class Rules {
  constructor(game, opts = {}) {
    const g = game;
    this.g = g;
    const fmt = FORMATS[opts.format] ? opts.format : 'Custom';
    this.format = fmt; g.format = fmt;
    this.F = FORMATS[fmt];
    g.difficulty = opts.difficulty;
    if (fmt !== 'Custom') {
      g.overs = this.F.overs;
      g.totalBalls = this.F.overs * 6;
      g.target = opts.target ?? this.F.target;
    }
    if (g.target == null) g.target = Infinity;
    // short custom games: the first ~30% of overs are a powerplay
    this.phases = this.F.phases ?? [[0, Math.max(1, Math.round(g.overs * 0.3)), 2], [Math.max(1, Math.round(g.overs * 0.3)), Infinity, 5]];
    this.autoRun = opts.autoRun ?? opts.difficulty === 'easy';
    g.autoRun = this.autoRun;
    this.umpire = new Umpire();
    this.reviewsLeft = this.F.reviews;
    this.fieldingReviews = this.F.reviews;
    this.batters = NAMES.map((name, i) => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, how: null, speed: 6.5 + ((i * 7) % 11) / 10 }));
    g.batters = this.batters;
    g.onStrike = 0; g.offStrike = 1; this.nextIn = 2;
    g.partnership = { runs: 0, balls: 0 };
    this.syncBatters();
    this.freeHitNext = false; g.freeHit = false;
    this.overRuns = 0; this.overPlanned = -1; this.planSpin = null; this.lastWktBall = -99;
    this.pending = null; this.lastOut = null;
    g.reviewOpen = false;
    g.live = new Live(g);
    g.endBall = (o) => this.endBall(o);
    g.callRun = (c) => g.live.call(c);
    g.review = () => this.review();
    this.resetRunners();
  }

  // ---- formats ----
  powerplayOf(over) {
    const i = this.phases.findIndex(([a, b]) => over >= a && over < b);
    return i < 0 ? 0 : i + 1;
  }
  maxOutside(over) {
    const p = this.phases.find(([a, b]) => over >= a && over < b);
    return p ? p[2] : this.format === 'Test' ? 9 : 5;
  }

  resetRunners() {
    const g = this.g;
    g.runners = { striker: { x: LANE.striker, z: -0.9 }, nonStriker: { x: -1.35, z: CREASE.bowler + 1.2 }, running: false, completed: 0, called: 0 };
    g.nonStriker = g.runners.nonStriker;
  }

  // ---- before each delivery (one line in Game.nextBall) ----
  beforeBall(g) {
    g.live.stop();
    this.resetRunners();
    this.pending = null; g.reviewOpen = false;
    g.freeHit = this.freeHitNext;
    g.legByeTried = false;
    const over = Math.floor(g.balls / 6);
    g.powerplay = this.format !== 'Test' && this.maxOutside(over) <= 2;
    const spinner = g.bowlerInfo ? g.bowlerInfo.kind === 'spin' || /spin|orthodox|wrist/.test(g.bowlerInfo.style || '') : !!g.del?.spinner;
    if (over !== this.overPlanned || spinner !== this.planSpin) {
      this.overPlanned = over; this.planSpin = spinner;
      const plan = choosePlan({
        format: this.format, powerplay: g.powerplay, spinner, over, overs: g.overs,
        runsNeeded: g.target - g.runs, ballsLeft: g.totalBalls - g.balls, wkts: g.wkts,
        recentWkt: g.balls - this.lastWktBall < 6,
      });
      const field = buildField(plan, { maxOutside: this.maxOutside(over), spinner });
      g.fieldPlan = plan;
      g.fieldPlanLabel = PLANS[plan].label;
      field.forEach((p, i) => {
        const f = g.fielders[i];
        if (!f) return;
        f.home = p; f.reach = p.reach; f.speed = p.speed;
        f.name = p.name; f.keeper = !!p.keeper; f.close = !!p.close; f.deep = !!p.deep;
      });
    }
    for (const f of g.fielders) { f.x = f.home.x; f.z = f.home.z; f.action = 'idle'; f.throwTarget = null; f.goal = null; }
  }

  // ---- the umpire: generic hook for any appeal ----
  // { kind: 'lbw'|'caught'|..., trueOut, margin, tracking } -> the decision after any fielding review
  judge({ kind, trueOut, margin = 0.05, tracking = null, reason }) {
    const g = this.g;
    g.emit('appeal', { kind });
    const onField = this.umpire.decide(trueOut, margin);
    const how = kind === 'lbw' ? 'LBW' : kind === 'caught' ? 'CAUGHT' : kind.toUpperCase();
    const umpiresCall = kind === 'lbw' && trueOut && margin < UMPIRES_CALL;
    const d = { kind, how, out: onField, onField, trueOut, margin, tracking, umpiresCall, reason: reason || (onField ? 'given out' : 'not out') };
    g.emit('decision', { out: d.out, how, reason: d.reason, tracking, onField: true });
    // the fielding side reviews a not-out they are fairly sure about
    if (!onField && trueOut && this.fieldingReviews > 0 && Math.random() < 0.65) {
      const stands = umpiresCall;
      if (!stands) { d.out = true; d.reason = 'overturned on review'; } else d.reason = "umpire's call";
      g.emit('review', { by: 'fielding', upheld: stands, umpiresCall: stands });
      g.emit('decision', { out: d.out, how, reason: d.reason, tracking, onField: false });
    }
    // the batter may review an out decision (key D, within ~3 s)
    this.pending = d.out ? d : null;
    return d;
  }

  // Batter's review of his own dismissal. Returns true if a review was used.
  review() {
    const g = this.g, d = this.pending;
    if (!d || !d.out || this.reviewsLeft <= 0 || d.reviewed) return false;
    d.reviewed = true;
    g.reviewOpen = false;
    if (!d.trueOut && !d.umpiresCall) {
      // overturned: restore the batter
      this.undoWicket();
      g.message = 'NOT OUT - OVERTURNED';
      g.emit('review', { by: 'batting', upheld: false, umpiresCall: false, tracking: d.tracking });
      g.emit('decision', { out: false, how: d.how, reason: 'overturned on review', tracking: d.tracking, onField: false });
    } else if (d.umpiresCall) {
      g.emit('review', { by: 'batting', upheld: true, umpiresCall: true, tracking: d.tracking });
      g.message = `${d.how} - UMPIRE'S CALL`;
    } else {
      this.reviewsLeft--;
      g.emit('review', { by: 'batting', upheld: true, umpiresCall: false, tracking: d.tracking });
      g.message = `${d.how} - DECISION STANDS`;
    }
    this.pending = null;
    if (g.state === 'result') g.t = Math.min(g.t, 1.0);
    return true;
  }

  // presentation flags: batters[i].onStrike, game.striker (index)
  syncBatters() {
    const g = this.g;
    this.batters.forEach((b, i) => { b.onStrike = i === g.onStrike; b.atCrease = i === g.onStrike || i === g.offStrike; });
    g.striker = g.onStrike;
  }

  undoWicket() {
    const g = this.g, o = this.lastOut;
    if (!o) return;
    g.wkts--;
    const b = this.batters[o.batter];
    b.out = false; b.how = null;
    g.onStrike = o.onStrike; g.offStrike = o.offStrike; this.nextIn = o.nextIn;
    g.partnership = o.partnership;
    this.lastOut = null;
    this.syncBatters();
  }

  // ---- after the delivery is unplayed and has gone past (Game.deadUnhit) ----
  unhit(g) {
    const c = g.crease, body = g.body;
    const test = this.format === 'Test';
    // wide lines move with the batter: off side further out if he moves across, and a ball
    // passing behind his legs on the leg side is a wide
    const offLine = (test ? 1.3 : 0.9) + Math.max(0, body.x + 0.6);
    const legLine = Math.min(test ? -1.0 : -0.3, body.x - 0.2);
    const wide = c && (c.x > offLine || c.x < legLine || c.y > 2.0);
    if (wide) return g.finish({ runs: 0, extras: 1, legal: false, msg: 'WIDE', info: { kind: 'wide' } }), true;
    // does the keeper take it?
    const k = g.fielders[0], b = g.ball;
    const cl = b.clone();
    for (let i = 0; i < 6000 && cl.p.z < k.z && !cl.stopped; i++) stepBall(cl, 0.0005);
    const miss = Math.hypot(cl.p.x - k.x, Math.max(0, cl.p.y - 1.4) * 0.7);
    const up = k.z < 4;
    const pTake = miss < 1.0 ? (up ? 0.96 : 0.99) : miss < k.reach + 1.0 ? 0.7 : 0;
    if (Math.random() < pTake) return false;
    // byes: past the keeper (or fumbled), and the batters may run
    if (miss < k.reach + 1.0) {
      const a = (Math.random() - 0.5) * 2;
      const vx = b.v.x * 0.25, vz = b.v.z * 0.25;
      b.v.x = vx * Math.cos(a) - vz * Math.sin(a); b.v.z = vx * Math.sin(a) + vz * Math.cos(a);
    }
    g.emit('keeperMiss', {});
    g.state = 'live';
    g.live.begin('bye');
    g.live.bounced = true;
    return true;
  }

  // ---- off the pad, not out: leg-byes are possible if he tried to play a shot ----
  legBye(g) {
    if (g.legByeTried || !g.bat.started || g.live.active) return false;
    g.legByeTried = true;
    const b = g.ball, s = Math.hypot(b.v.x, b.v.y, b.v.z) * (0.06 + Math.random() * 0.16);
    const th = -0.5 + Math.random() * 1.7;
    b.v = { x: -Math.cos(th) * s, y: 0.6, z: Math.sin(th) * s };
    b.w = { x: 0, y: 0, z: 0 }; b.rolling = false; b.stopped = false; b.swingOn = false;
    g.state = 'live';
    g.live.begin('legbye');
    g.live.bounced = true;
    return true;
  }

  // ---- the live ball is over: turn it into runs / extras / a wicket ----
  endBall(o) {
    const g = this.g;
    g.live.stop();
    const nb = !!g.del?.noBall;
    const extraKind = o.kind === 'bye' ? 'bye' : o.kind === 'legbye' ? 'legbye' : null;
    const info = { ...o, kind: extraKind || 'hit' };
    if (o.wicket === 'RUN OUT') return g.wicket('RUN OUT', info);
    let msg = o.msg;
    if (nb) msg = `${msg} + NO BALL`;
    if (extraKind) return g.finish({ runs: 0, extras: o.runs + (nb ? 1 : 0), legal: !nb, msg, info });
    g.finish({ runs: o.runs, extras: nb ? 1 : 0, legal: !nb, msg, info });
  }

  // ---- bookkeeping after every ball (called from Game.finish) ----
  afterBall({ runs, extras, legal, wicket, msg, info = {} }) {
    const g = this.g, del = g.del || {};
    const kind = info.kind || (/WIDE/.test(msg) ? 'wide' : 'hit');
    const st = this.batters[g.onStrike];
    if (kind !== 'wide') st.balls += legal || del.noBall ? 1 : 0;
    if (kind === 'hit') {
      st.runs += runs;
      if (info.boundary === 4 && runs === 4) st.fours++;
      if (info.boundary === 6 && runs === 6) st.sixes++;
      if (runs > 0 && info.at) g.stats?.wagon?.push({ x: +info.at.x.toFixed(2), z: +info.at.z.toFixed(2), runs });
    }
    // extras events
    if (kind === 'wide') g.emit('extra', { kind: 'wide', runs: extras });
    if (del.noBall) g.emit('extra', { kind: 'noball', runs: 1 });
    if ((kind === 'bye' || kind === 'legbye') && extras - (del.noBall ? 1 : 0) > 0) g.emit('extra', { kind, runs: extras - (del.noBall ? 1 : 0) });
    // who is where now
    if (info.ends) {
      const s = Object.keys(info.ends).find((b) => info.ends[b] === 'striker');
      const n = Object.keys(info.ends).find((b) => info.ends[b] === 'bowler');
      if (s != null) g.onStrike = +s;
      if (n != null) g.offStrike = +n;
    }
    if (wicket) {
      const outIdx = info.outBatter ?? g.onStrike;
      this.lastOut = { batter: outIdx, onStrike: g.onStrike, offStrike: g.offStrike, nextIn: this.nextIn, partnership: { ...g.partnership } };
      const ob = this.batters[outIdx];
      ob.out = true; ob.how = msg;
      this.lastWktBall = g.balls;
      const incoming = this.nextIn < this.batters.length ? this.nextIn++ : null;
      if (info.outBatter != null && info.ends) {
        // run-out: the new batter takes whichever end is vacant
        const survivor = Object.keys(info.ends)[0];
        const sEnd = survivor != null ? info.ends[survivor] : 'bowler';
        if (sEnd === 'striker') { g.onStrike = +survivor; g.offStrike = incoming; } else { g.offStrike = +survivor; g.onStrike = incoming; }
      } else if (outIdx === g.onStrike) g.onStrike = incoming;
      else g.offStrike = incoming;
    }
    if (g.partnership) {
      g.partnership.runs += runs + extras; g.partnership.balls += legal ? 1 : 0;
      if (wicket) g.partnership = { runs: 0, balls: 0 };
    }
    // free hit: after a no-ball; it carries over a wide/no-ball bowled as the free hit
    if (del.noBall) { this.freeHitNext = true; g.emit('freeHit', {}); }
    else this.freeHitNext = g.freeHit && !legal;
    // end of the over: change ends
    this.overRuns += runs + extras;
    if (legal && g.balls > 0 && g.balls % 6 === 0) {
      g.emit('overEnd', { over: g.balls / 6, runs: this.overRuns });
      this.overRuns = 0;
      [g.onStrike, g.offStrike] = [g.offStrike, g.onStrike];
    }
    this.syncBatters();
    g.reviewOpen = !!(this.pending && this.pending.out && wicket && this.reviewsLeft > 0);
    if (!g.reviewOpen) this.pending = null;
  }

  // ---- the 'result' state: wait, keep the DRS window open, then the next ball ----
  stepResult(dt) {
    const g = this.g;
    g.t += dt;
    if (g.batHit && !g.taker && !g.ball.stopped) stepBall(g.ball, dt);
    const dur = g.reviewOpen ? 3.2 : 2.2;
    if (g.t > dur) {
      g.reviewOpen = false; this.pending = null;
      if (!g.checkEnd()) g.nextBall();
    }
  }
}

export { STUMPS };
