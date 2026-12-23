// Game rules & flow: deliveries, wickets, fielding, scoring, target chase.
import { gauss, clamp } from './vec.js';
import { Ball, stepBall, hitsStumps, BALL_R, STUMPS, setPitch, setWind } from './physics.js';
import { Bat } from './bat.js';
import { DIFFICULTY, makeDelivery, SIM_DT, launchBall, ballCondition, makeConditions } from './bowling.js';
import { BowlingPlanner, bowlerInfo } from './bowlers.js';
import { randomPitch, Pitch } from './pitch.js';
import { Rules } from './rules.js';
import { buildField } from './fielding.js';

export const DT = SIM_DT;
export const GROUND_CENTER = { x: 0, z: -10.06 };
export const BOUNDARY_R = 62;
export const CONTACT_Z = -1.55;   // where the batsman aims to meet the ball
const POPPING_Z = -1.22;
const DEFAULT_CONTACT = { x: 0.05, y: 0.55, z: CONTACT_Z };

// Arrow keys play the shot: the arrow picks the direction and starts the swing.
// Without power the ball is kept along the ground; with power (Space) it is lofted.
// Down is a defensive block. aim = bat yaw in radians, + = leg side. Wider angles than
// ~0.6 rad mean hitting across the line, and the bat starts missing well-timed balls.
export const SHOTS = {
  up: { aim: 0 },        // straight, back past the bowler
  left: { aim: 0.6 },    // leg side: mid-wicket / mid-on
  right: { aim: -0.6 },  // off side: cover / mid-off
  down: { aim: 0, block: true },
};
// Keeper first, then nine. Rules (rules.js) replaces this per over with a named field plan.
const FIELD = buildField('powerplay', { maxOutside: 2 });

export class Game {
  constructor() {
    this.ball = new Ball();
    this.bat = new Bat();
    // per fielder: home position, live position, and hints for anim: action ('idle'|'run'|'dive'|
    // 'catch'|'gather'|'throw'|'misfield') and throwTarget {x, z, end, kind}
    this.fielders = FIELD.map((f) => ({ home: f, x: f.x, z: f.z, reach: f.reach, speed: f.speed, keeper: !!f.keeper, name: f.name, action: 'idle', throwTarget: null }));
    this.bowler = { x: 0.6, z: -30 };
    this.state = 'menu';
    this.aim = 0;     // bat yaw (rad), + = leg side
    this.shot = 0;    // -2 block, -1 ground, 0 normal (stance before the shot is chosen), 1 lofted
    this.power = false;   // Space armed a power hit for the next arrow
    this.powerHeld = false; // Space is being held down
    this.played = null;   // the shot played this ball: { dir, power }
    this.message = '';
    this.stumpsBroken = false;
    // v2 event channel: gameplay code calls emit(); presentation (main.js/ui.js/sound.js)
    // calls drainEvents() once per frame. See V2_CONTRACT.md for event types.
    this.events = [];
    this.stats = { wagon: [], pitchMap: [], speeds: [] };
  }

  emit(type, data = {}) { this.events.push({ type, t: this.t, ...data }); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  start({ difficulty, target, overs, pitch, conditions }) {
    this.cfg = DIFFICULTY[difficulty];
    this.target = target;
    this.totalBalls = overs * 6;
    this.overs = overs;
    this.rules = new Rules(this, arguments[0]); // v2 rules: sets this.format (and overs/target for T20/ODI/Test)
    this.runs = 0; this.wkts = 0; this.balls = 0;
    this.outcome = null;
    this.power = false;
    this.bat.configure(this.cfg);
    // v2 bowling: pitch, weather, ball and a planning bowling attack for this match
    this.pitch = pitch ? new Pitch(pitch) : randomPitch();
    this.conditions = conditions || makeConditions();
    setPitch(this.pitch);
    setWind(this.conditions.wind);
    this.planner = new BowlingPlanner(this.cfg, difficulty);
    this.matchOvers = this.format === 'Test' ? 90 : this.format === 'ODI' ? 50 : overs;
    this.ballAge = 0;
    this.del = null; this.pitchMark = null;
    this.nextBall();
  }

  nextBall() {
    // tell the bowler what happened to the last ball (and fill in the pitch map)
    if (this.del && this.planner) {
      const runs = this.runs - (this.prevRuns ?? 0);
      const wicket = this.wkts > (this.prevWkts ?? 0);
      this.planner.observe({ runs, wicket, msg: this.message });
      if (this.pitchMark) this.pitchMark.outcome = this.message;
    }
    this.prevRuns = this.runs; this.prevWkts = this.wkts;
    this.state = 'runup';
    this.t = 0;
    const p = this.planner;
    if (p) {
      p.setBatter(this.wkts); // memory per batter: a new batter after each wicket
      this.ballAge = this.balls / 6;
      this.ballCond = ballCondition(this.ballAge, this.matchOvers);
      this.pitch.update(this.balls, this.matchOvers * 6);
      const over = Math.floor(this.balls / 6);
      const ctx = { pitch: this.pitch, ball: this.ballCond, conditions: this.conditions };
      if (over !== p.over) p.startOver(over, ctx);
      this.bowlerInfo = bowlerInfo(p.bowler);
      this.del = makeDelivery(this.cfg, { ...ctx, bowler: p.bowler, plan: p.plan(ctx) });
    } else this.del = makeDelivery(this.cfg);
    this.pred = null; this.noise = { x: 0, y: 0 };
    this.batHit = false; this.padHit = false; this.crease = null; this.taker = null;
    this.stumpsBroken = false;
    this.message = '';
    this.aim = 0; this.shot = 0; this.played = null;
    this.fielders.forEach((f) => { f.x = f.home.x; f.z = f.home.z; });
    this.ball.reset();
    this.bat.reset();
    this.retarget();
    this.bat.P = { ...this.bat.Pt };
    this.bat.reset();
    this.rules?.beforeBall(this);
  }

  // ---- input ----
  // Space: arm (or cancel) a power hit. It stays armed until an arrow uses it.
  togglePower() { this.power = !this.power; }

  get powerOn() { return this.power || this.powerHeld; }

  // An arrow key: choose the shot and swing at once. `power` lofts it (a six if middled).
  play(dir, power = this.powerOn) {
    const s = SHOTS[dir];
    if (!s || this.state !== 'play' || this.batHit || this.bat.started) return false;
    this.aim = s.aim;
    this.shot = s.block ? -2 : power ? 1 : -1;
    this.played = { dir, power: !s.block && power };
    this.power = false;
    this.retarget();
    this.swing();
    return true;
  }

  swing() {
    if (this.state !== 'play' || this.batHit) return;
    const ideal = this.flightTime - this.bat.timeToContact();
    this.bat.start(this.t - ideal, this.cfg.timingAssist);
  }

  retarget() {
    if (this.bat.started) return;
    this.bat.aimAt(this.pred || DEFAULT_CONTACT, this.aim, this.shot, this.noise);
  }

  get body() { return { x: this.bat.P.x - 0.5, z: this.bat.P.z + 0.25 }; }

  // ---- simulation ----
  step(dt) {
    if (this.state === 'runup') return this.stepRunup(dt);
    if (this.state === 'play') return this.stepPlay(dt);
    if (this.state === 'live') { // byes / leg-byes: the ball is live without a bat hit
      stepBall(this.ball, dt); this.bat.update(dt); this.t += dt;
      return this.stepLive(dt);
    }
    if (this.state === 'result') return this.rules.stepResult(dt);
  }

  stepRunup(dt) {
    this.t += dt;
    const d = this.del;
    const k = Math.min(1, this.t / d.runup);
    this.bowler.x = 0.6;
    this.bowler.z = -19.2 - (1 - k) * (d.spinner ? 3.5 : 11);
    this.ball.p = { x: this.bowler.x - 0.3, y: 1.2 + k * 0.9, z: this.bowler.z };
    this.bat.update(dt);
    if (k >= 1) this.release();
  }

  release() {
    const d = this.del, b = this.ball;
    launchBall(b, d);
    // Batsman reads the delivery (footwork). Imperfect on higher difficulty.
    const c = b.clone();
    let n = 0;
    for (; n < 20000 && c.p.z < CONTACT_Z; n++) stepBall(c, DT);
    this.pred = { ...c.p };
    this.flightTime = n * DT;
    const fb = c.firstBounce;
    // pitch map entry (the outcome is filled in when the next ball starts)
    this.pitchMark = fb ? { x: fb.x, z: fb.z, outcome: null } : { x: c.p.x, z: c.p.z, outcome: null, fullToss: true };
    this.stats?.pitchMap?.push(this.pitchMark);
    this.stats?.speeds?.push(Math.round(d.speedKmh));
    this.emit?.('delivery', { bowler: d.bowler, kind: d.kind, speedKmh: d.speedKmh, variation: d.variation, pitch: d.pitch });
    const sd = this.cfg.noise;
    this.noise = { x: gauss() * sd, y: gauss() * sd * 1.5 };
    this.retarget();
    this.state = 'play';
    this.t = 0;
    if (d.noBall) this.message = 'NO BALL';
  }

  stepPlay(dt) {
    const b = this.ball;
    stepBall(b, dt);
    this.bat.update(dt);
    this.t += dt;
    this.bowler.z = Math.min(-16.5, this.bowler.z + dt * 3);

    if (this.batHit) return this.stepLive(dt);

    const hit = this.bat.collide(b, dt);
    if (hit) return this.onBatHit(hit);
    if (!this.padHit && this.hitsPads(b.p)) return this.judgeLBW();
    if (!this.crease && b.p.z >= POPPING_Z) this.crease = { x: b.p.x, y: b.p.y };
    if (hitsStumps(b.p)) return this.wicket('BOWLED');
    if (b.p.z > 9 || this.t > 5) return this.deadUnhit();
  }

  hitsPads(p) {
    const body = this.body;
    const dx = Math.max(Math.abs(p.x - body.x) - 0.17, 0);
    const dy = Math.max(Math.abs(p.y - 0.4) - 0.4, 0);
    const dz = Math.max(Math.abs(p.z - body.z) - 0.12, 0);
    return Math.hypot(dx, dy, dz) < BALL_R;
  }

  judgeLBW() {
    this.padHit = true;
    const b = this.ball, fb = b.firstBounce;
    const pitchedOutsideLeg = fb && fb.x < -(STUMPS.halfWidth + BALL_R);
    const inLine = Math.abs(b.p.x) < STUMPS.halfWidth + BALL_R;
    if (!pitchedOutsideLeg && inLine) {
      const c = b.clone();
      for (let i = 0; i < 4000 && c.p.z < 0.3 && !c.stopped; i++) {
        stepBall(c, DT);
        if (hitsStumps(c.p)) return this.wicket('LBW');
      }
    }
    this.finish({ runs: 0, msg: 'NO RUN' });
  }

  // wides (by the batter's position) and byes live in rules.js
  deadUnhit() {
    if (this.rules.unhit(this)) return;
    this.finish({ runs: 0, msg: this.bat.started ? 'BEATEN' : 'NO RUN' });
  }

  onBatHit(hit) {
    const b = this.ball;
    this.hitInfo = hit;
    this.batHit = true;
    this.hitT = this.t;
    this.bouncesAtHit = b.bounces;
    b.swingOn = false; b.rolling = false; b.stopped = false;
    // Where will it first come down to chest height (a catch) or the ground? Fielders run there.
    const c = b.clone();
    for (let i = 0; i < 16000 && c.bounces === b.bounces && !(c.v.y < 0 && c.p.y < 1.3); i++) stepBall(c, DT);
    this.landing = { x: c.p.x, z: c.p.z };
    this.pickChasers();
    this.lastPick = 0;
  }

  // The ball is off the bat: live play (running, fielding, throws) is in running.js.
  pickChasers() {
    if (!this.live.active) this.live.begin('hit');
  }

  stepLive(dt) {
    this.live.step(dt);
  }

  // The fielder now holds the ball: it stops flying and sits in his hands (see main.js / anim.js).
  take(f, kind) {
    const b = this.ball;
    this.taker = { i: this.fielders.indexOf(f), kind, x: b.p.x, y: b.p.y, z: b.p.z, t: this.t };
    // the last stride/lunge: the fielder ends up with the ball right in front of him
    const dx = b.p.x - f.x, dz = b.p.z - f.z, d = Math.hypot(dx, dz);
    if (d > 0.3) { f.x += (dx / d) * (d - 0.3); f.z += (dz / d) * (d - 0.3); }
    b.v.x = b.v.y = b.v.z = 0; b.w.x = b.w.y = b.w.z = 0;
    b.stopped = true;
    return false;
  }

  // Legacy estimate (v1): runs from how long the ball took to be fielded and returned.
  fielded(f, ts) {
    const throwDist = Math.min(Math.hypot(f.x, f.z), Math.hypot(f.x, f.z - STUMPS.bowlerZ));
    const T = ts + throwDist / 25 + 0.5;
    const runs = clamp(Math.floor((T + 0.6) / 3.0), 0, 3);
    this.scoreRuns(runs, runs === 0 ? 'NO RUN' : runs === 1 ? '1 RUN' : `${runs} RUNS`);
  }

  scoreRuns(runs, msg) {
    const nb = this.del.noBall;
    this.finish({ runs, extras: nb ? 1 : 0, legal: !nb, msg: nb ? `${msg} + NO BALL` : msg });
  }

  // kind: 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN OUT' ...; info from running.js for run-outs
  wicket(kind, info = {}) {
    if (kind === 'BOWLED') this.stumpsBroken = true;
    this.live?.stop();
    const runout = kind === 'RUN OUT';
    const ex = info.kind === 'bye' || info.kind === 'legbye';
    const ran = runout ? info.runs || 0 : 0;
    if (!runout && this.freeHit) return this.finish({ runs: 0, extras: this.del.noBall ? 1 : 0, legal: !this.del.noBall, msg: 'FREE HIT - NOT OUT', info });
    if (!runout && this.del.noBall) return this.finish({ runs: 0, extras: 1, legal: false, msg: 'NO BALL - NOT OUT', info });
    const nb = this.del.noBall ? 1 : 0;
    this.finish({ runs: ex ? 0 : ran, extras: (ex ? ran : 0) + nb, legal: !nb, wicket: true, msg: kind, info });
  }

  finish({ runs = 0, extras = 0, legal = !this.del.noBall, wicket = false, msg, info }) {
    // off the pad and not out: the ball stays live for leg-byes
    if (this.state === 'play' && this.padHit && !this.batHit && !wicket && !runs && !extras && legal && this.rules?.legBye(this)) return;
    this.live?.stop();
    if (this.del.noBall && extras === 0 && !wicket) { extras = 1; msg = `${msg} + NO BALL`; }
    this.runs += runs + extras;
    if (wicket) this.wkts++;
    if (legal) this.balls++;
    this.message = msg;
    this.emit('result', { runs, extras, legal, wicket, msg });
    this.rules?.afterBall({ runs, extras, legal, wicket, msg, info });
    this.state = 'result';
    this.t = 0;
    if (!this.reviewOpen) this.checkEnd();
  }

  // Target reached, all out or out of balls? (deferred while a DRS review window is open)
  checkEnd() {
    if (this.runs >= this.target) this.end('won');
    else if (this.wkts >= 10 || this.balls >= this.totalBalls) {
      this.end(!Number.isFinite(this.target) ? 'allout' : this.runs === this.target - 1 ? 'tie' : 'lost');
    }
    return this.state === 'end';
  }

  end(outcome) {
    this.outcome = outcome;
    this.state = 'end';
  }
}
