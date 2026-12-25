// Game rules & flow: deliveries, wickets, fielding, scoring, target chase.
import { gauss, clamp } from './vec.js';
import { Ball, stepBall, hitsStumps, BALL_R, STUMPS, setPitch, setWind } from './physics.js';
import { Bat, shotDef, classifyEdge, HORIZONTAL, PHI_BACK } from './bat.js';
import { DIFFICULTY, makeDelivery, SIM_DT, launchBall, ballCondition, makeConditions } from './bowling.js';
import { BowlingPlanner, bowlerInfo } from './bowlers.js';
import { randomPitch, Pitch } from './pitch.js';
import { Rules } from './rules.js';
import { buildField } from './fielding.js';

export const DT = SIM_DT;
export const GROUND_CENTER = { x: 0, z: -10.06 };
export const BOUNDARY_R = 62;
export const CONTACT_Z = -1.55;   // neutral contact plane (stance, before the feet move)
const POPPING_Z = -1.22;
const DEFAULT_CONTACT = { x: 0.05, y: 0.55, z: CONTACT_Z };

// ---- footwork ----
// Where the ball is met depends on the feet: forward to the pitch of the ball, back in the
// crease (more time, ball higher), or dancing down the track (less time, turns a good length
// into a half-volley). 'none' = the stance (no movement yet).
export const FOOT_CONTACT = { none: CONTACT_Z, front: -2.2, back: -0.9, down: -3.0 };
// stance feet (world): right-hander, feet just outside leg stump, back foot in the crease
const STANCE = { back: { x: -0.39, z: -0.97 }, front: { x: -0.37, z: -1.44 } };
const FOOT_SPEED = 3.6;     // m/s each foot moves once the batter commits
const FOOT_REACT = 0.1;     // s after release before the auto footwork moves
const LEG = { hx: 0.11, hz: 0.1, top: 0.9 }; // a padded leg as a box (half-sizes, height)
export const COMBO_WINDOW = 0.06; // two arrows within this many seconds make a combination shot
export const PERFECT_MS = 12;

// Arrow keys play the shot: the arrow picks the direction and starts the swing. Which actual
// shot that is depends on the footwork and the ball (see chooseShot). Without power the ball is
// kept down; with power (Space) it is lofted. aim = legacy bat yaw (+ = leg side).
// Two specialist keys play their shot whatever the ball: 'scoop' (W) and 'reverse' (Q).
export const SHOTS = {
  up: { aim: 0 },        // straight drive
  left: { aim: 0.45 },   // on drive / pull / hook / leg glance
  right: { aim: -0.6 },  // cover drive / square cut / upper cut / inside-out
  down: { aim: 0, block: true }, // forward / back defence
  scoop: { aim: 0.12 },  // ramp over the keeper
  reverse: { aim: -1.1 }, // reverse sweep
};

// The shot for a set of keys given the footwork, where the ball will be at contact (`c` = {x, y}
// at the contact plane) and whether it is a power (lofted) shot. Combos (second arrow within
// COMBO_WINDOW): Down+Left sweep (slog sweep with power), Down+Right late cut, Up+Left leg glance,
// Up+Right cover drive (inside-out with power). With power, Right turns into an upper cut to a
// short, wide ball and into an inside-out loft to a ball on the stumps or leg side.
export function chooseShot(dirs, foot, c, power = false) {
  const has = (d) => dirs.includes(d);
  const y = c?.y ?? 0.5, x = c?.x ?? 0;
  if (has('scoop')) return 'scoop';
  if (has('reverse')) return 'reverse sweep';
  if (has('down') && has('left')) return power ? 'slog sweep' : 'sweep';
  if (has('down') && has('right')) return 'late cut';
  if (has('up') && has('left')) return 'leg glance';
  if (has('up') && has('right')) return power ? 'inside-out' : 'cover drive';
  if (has('down')) return foot === 'back' ? 'back defence' : 'forward defence';
  if (has('up')) return foot === 'back' ? 'back-foot drive' : 'straight drive';
  if (has('right')) {
    if (power && y > 0.95 && x > 0.25) return 'upper cut';
    // back foot (or a ball up around the waist): punched with a straight bat when it is close to off
    // stump and not too high, cut when there is width
    if (foot === 'back' || y > 0.85) return x < 0.3 && y < 1.05 ? 'back-foot punch' : 'square cut';
    if (power && x < 0.04) return 'inside-out';
    return 'cover drive';
  }
  if (has('left')) {
    if (y >= 1.3) return 'hook';
    if (foot === 'back' || y > 0.8) return 'pull';
    // full: glanced when it is going down leg, flicked off the pads on middle/leg, driven otherwise
    return x < -0.32 ? 'leg glance' : x < -0.06 ? 'flick' : 'on drive';
  }
  return null;
}

// Pure LBW judgement (laws for a right-hander: leg side is -x). `ball` is the ball state at the
// moment it hits the pad (with ball.firstBounce), `impact` the impact point, `shotOffered`
// whether the batter genuinely tried to play the ball. The continuing path is predicted as if
// the pad were not there. Reusable by DRS / umpire-error code.
export function lbwVerdict(ball, impact, shotOffered) {
  const W = STUMPS.halfWidth + BALL_R;
  const fb = ball.firstBounce;
  const pitch = fb ? { x: fb.x, z: fb.z } : null;
  const pitchedOutsideLeg = !!pitch && pitch.x < -W;
  const pitchedInLine = !pitch || Math.abs(pitch.x) <= W;
  const inLine = Math.abs(impact.x) <= W;
  const impactOutsideLeg = impact.x < -W;
  const impactOutsideOff = impact.x > W;
  // predicted path to the stumps
  const c = ball.clone();
  c.p = { x: impact.x, y: impact.y, z: impact.z };
  const pts = [{ ...c.p }];
  let hitting = false, atStumps = null;
  for (let i = 0; i < 6000 && c.p.z < 0.25 && !c.stopped; i++) {
    const pz = c.p.z;
    stepBall(c, DT);
    if (!hitting && hitsStumps(c.p)) hitting = true;
    if (!atStumps && pz < STUMPS.z && c.p.z >= STUMPS.z) atStumps = { x: c.p.x, y: c.p.y };
    pts.push({ ...c.p });
  }
  const path = [];
  for (let k = 0; k < 40; k++) path.push(pts[Math.round((k * (pts.length - 1)) / 39)]);
  // how far inside the stumps the ball's centre is predicted (m); < 0 = missing. DRS can use it
  // for "umpire's call" (a positive margin smaller than BALL_R = less than half the ball hitting).
  const margin = atStumps ? Math.min(W - Math.abs(atStumps.x), STUMPS.height + 0.015 + BALL_R - atStumps.y) : -1;
  let out = false, reason;
  if (pitchedOutsideLeg) reason = 'pitched outside leg';
  else if (impactOutsideLeg) reason = 'impact outside leg';
  else if (impactOutsideOff && shotOffered) reason = 'impact outside off';
  else if (!hitting) {
    reason = !atStumps ? 'missing' : atStumps.y > STUMPS.height ? 'going over' : atStumps.x > 0 ? 'missing off' : 'missing leg';
  } else { out = true; reason = inLine ? 'hitting' : 'hitting, no shot offered'; }
  return {
    out, reason, shotOffered,
    tracking: { pitch, impact: { x: impact.x, y: impact.y, z: impact.z }, path, hitting, inLine, pitchedInLine, pitchedOutsideLeg, atStumps, margin },
  };
}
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
    this.forceShot = null;    // tests / tutorials: play this SHOT_DEFS name whatever the arrows
    this.footInput = null;    // footwork the player is asking for: 'down' (Shift), 'back' (Ctrl/B), 'front' (F)
    this.resetBatting();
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
    this.resetBatting();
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

  // ---- batting ----
  resetBatting() {
    this.batterFoot = {
      mode: 'none', z: CONTACT_Z, committed: false,
      back: { ...STANCE.back }, front: { ...STANCE.front },
      backT: { ...STANCE.back }, frontT: { ...STANCE.front },
    };
    this.autoFoot = null; this.batterShot = null; this.shotPlan = null; this.dirs = [];
    this.batterHands = 'normal';   // 'reversed' while the hands are swapped (reverse sweep)
    this.pressT = null; this.pressErr = null; this.timingDone = false; this.lastTiming = null;
    this.lastEdge = null; this.lastLBW = null; this.padDeflected = false; this.leaving = false;
    this.ducking = null;   // leaving a head-high ball: duck under it (decided once the ball's path is known)
  }

  // Ball position when it reaches the plane z (from the current state), and the time until then.
  predictAt(z) {
    const b = this.ball;
    if (this.state !== 'play' || this.batHit) return { p: { ...DEFAULT_CONTACT, z }, t: 0, v: null };
    if (b.p.z >= z) return { p: { ...b.p }, t: 0, v: { ...b.v } };
    const c = b.clone();
    let n = 0;
    for (; n < 6000 && c.p.z < z && !c.stopped; n++) stepBall(c, DT);
    return { p: { ...c.p }, t: n * DT, v: { ...c.v } };
  }

  contactZ(foot) {
    if (foot === 'front') {
      const L = this.del ? this.del.length : 5;   // fuller balls are met further forward
      return clamp(-2.4 + 0.08 * (L - 3), -2.4, -2.0);
    }
    return FOOT_CONTACT[foot] ?? CONTACT_Z;
  }

  // The batter's own read of the length at release (imperfect on the harder levels).
  chooseAutoFoot() {
    const d = this.del;
    if (!d) return 'front';
    const L = d.length + gauss() * (this.cfg?.noise || 0) * 40;
    if (L < 6.5) return 'front';
    if (L > 8.5) return 'back';
    return this.predictAt(CONTACT_Z).p.y > 0.65 ? 'back' : 'front';
  }

  // Plan the shot for these arrows: footwork, shot, contact point and the time to swing.
  planShot(dirs, power = this.powerOn, footReq = this.footInput) {
    const foot0 = footReq || this.autoFoot || 'front';
    let cz = this.contactZ(foot0);
    let pr = this.predictAt(cz);
    // forceShot: a named shot whatever the keys and the ball (tests / tutorials)
    const name = this.forceShot || chooseShot(dirs, foot0, pr.p, power);
    if (!name) return null;
    const def = shotDef(name, power);
    let foot = foot0;
    if (def.foot && !(def.foot === 'front' && foot0 === 'down')) foot = def.foot;
    if (foot !== foot0) { cz = this.contactZ(foot); pr = this.predictAt(cz); }
    const ttc = this.bat.timeToContact(def.phiT, def.drive);
    const speed = pr.v ? Math.hypot(pr.v.x, pr.v.y, pr.v.z) : 0;
    return { name, def, foot, cz, contact: pr.p, speed, tRem: pr.t, ttc, idealIn: pr.t - ttc };
  }

  // Seconds from now until the ideal moment to press for these arrows (for bots / tutorials).
  idealPressIn(dirs, power = this.powerOn, footReq = this.footInput) {
    const p = this.planShot(Array.isArray(dirs) ? dirs : [dirs], power, footReq);
    return p ? p.idealIn : null;
  }

  // Move the feet towards a footwork mode around the (perceived) contact point.
  setFoot(mode, c, cz, def = null) {
    const bf = this.batterFoot;
    bf.mode = mode; bf.z = cz;
    const x = c.x + (this.noise?.x || 0);
    if (mode === 'front' || mode === 'down') {
      const kneel = def && def.pMinY < 0.5;   // sweeps and the scoop go down on one knee
      const fz = kneel ? cz + 0.12 : cz + (mode === 'down' ? 0.25 : 0.2);
      bf.frontT = { x: clamp(x - (def?.padGap ?? 0.18), -0.85, 0.35), z: fz };
      bf.backT = mode === 'down' ? { x: bf.frontT.x - 0.05, z: fz + 0.5 } : { ...STANCE.back };
      // inside-out: step away to leg to free the arms, the back foot goes first
      if (def?.stepLeg) bf.backT = { x: Math.min(bf.backT.x, bf.frontT.x) - 0.12, z: bf.backT.z };
    } else if (mode === 'back') {
      // back and across: the back foot goes towards off stump, the front foot follows
      const hx = def && HORIZONTAL(def) ? 0.28 : 0.32;
      bf.backT = { x: clamp(x - hx, -0.45, 0.12), z: cz + 0.48 };
      bf.frontT = { x: bf.backT.x - 0.05, z: bf.backT.z - 0.38 };
    } else {
      bf.backT = { ...STANCE.back }; bf.frontT = { ...STANCE.front };
    }
  }

  stepFeet(dt) {
    const bf = this.batterFoot;
    if (!bf.committed && this.t < FOOT_REACT) return;
    const s = FOOT_SPEED * (bf.mode === 'down' ? 1.4 : 1) * dt;
    for (const [k, kt] of [['back', 'backT'], ['front', 'frontT']]) {
      const f = bf[k], t = bf[kt], dx = t.x - f.x, dz = t.z - f.z, d = Math.hypot(dx, dz);
      if (d <= s) { f.x = t.x; f.z = t.z; } else { f.x += (dx / d) * s; f.z += (dz / d) * s; }
    }
  }

  // An arrow key: choose the shot and swing at once. `power` lofts it (a six if middled).
  // A second arrow within COMBO_WINDOW of the first turns it into a combination shot.
  play(dir, power = this.powerOn) {
    if (!SHOTS[dir] || this.state !== 'play' || this.batHit || this.bat.leaving) return false;
    if (this.bat.started) return this.combo(dir, power);
    const plan = this.planShot([dir], power);
    if (!plan) return false;
    this.dirs = [dir];
    this.pressT = this.t;
    this.power = false;
    this.commitShot(plan, power);
    this.swing();
    return true;
  }

  combo(dir, power) {
    if (this.pressT === null || this.t - this.pressT > COMBO_WINDOW || this.dirs.includes(dir)) return false;
    const dirs = [...this.dirs, dir];
    // the plan is evaluated from the moment of the first press
    const plan = this.planShot(dirs, this.played?.power || power);
    if (!plan || plan.name === this.batterShot) return false;
    this.dirs = dirs;
    this.commitShot(plan, this.played?.power || power);
    // the swing restarts for the new shot from the moment of the second key (still in the backlift)
    const bat = this.bat;
    bat.phi = PHI_BACK; bat.omega = 0; bat.t = 0; bat.started = false;
    this.swing();
    return true;
  }

  // Set the bat, feet and shot state for a planned shot.
  commitShot(plan, power) {
    const { def, foot, name } = plan;
    this.shotPlan = plan;
    this.batterShot = name;
    this.batterHands = def.hands || 'normal';
    this.aim = def.yaw;
    this.shot = def.drive < 0.3 ? -2 : def.lofted ? 1 : -1;
    this.played = { dir: this.dirs[0], power: def.lofted, name, foot, dirs: [...this.dirs] };
    // The batter can only get the bat to heights/lines the shot allows: outside its window the
    // bat is placed at the edge and the error grows (wrong shot for the length or line).
    const c = plan.contact, [yl, yh] = def.y, [xl, xh] = def.x;
    const mY = Math.max(0, yl - c.y, c.y - yh), mX = Math.max(0, xl - c.x, c.x - xh);
    // too quick for the shot (reverse sweep / scoop against pace): less time to set the bat
    const mV = def.vMax ? Math.max(0, (plan.speed || 0) - def.vMax) / 10 : 0;
    const k = 1 + (this.cfg?.noise || 0) * 20;
    const err = { x: gauss() * (0.06 * mY + 0.2 * mX + 0.12 * mV) * k, y: gauss() * (0.25 * mY + 0.1 * mX + 0.12 * mV) * k };
    this.pred = { x: c.x, y: clamp(c.y, yl, yh), z: plan.cz };
    this.shotNoise = { x: (this.noise?.x || 0) + err.x, y: (this.noise?.y || 0) + err.y };
    this.bat.aimAt(this.pred, def.yaw, def, this.shotNoise);
    // the body and hands have to be in position by contact (well before it for a clean shot)
    const dist = Math.hypot(this.bat.Pt.x - this.bat.P.x, this.bat.Pt.y - this.bat.P.y, this.bat.Pt.z - this.bat.P.z);
    this.bat.footFast = dist / Math.max(0.05, 0.6 * plan.ttc);
    this.batterFoot.committed = true;
    this.setFoot(foot, c, plan.cz, def);
    this.emit('shot', { name, foot });
  }

  // Leave the ball: lift the bat up out of the way (no collision possible). The feet still move.
  leave() {
    if ((this.state !== 'play' && this.state !== 'runup') || this.batHit || this.bat.started || this.bat.leaving) return false;
    this.bat.leave();
    this.leaving = true;
    this.batterShot = 'leave'; this.batterHands = 'normal';
    this.played = { dir: 'leave', power: false, name: 'leave', foot: this.batterFoot.mode, dirs: [] };
    this.emit('shot', { name: 'leave', foot: this.batterFoot.mode });
    return true;
  }

  swing() {
    if (this.state !== 'play' || this.batHit) return;
    const p = this.shotPlan;
    // + = late: the bat needs longer to reach the contact angle than the ball needs to arrive
    this.pressErr = p ? p.ttc - p.tRem : this.t - (this.flightTime - this.bat.timeToContact());
    // Timing and judgement go together: a well-timed press also reads the line and bounce well,
    // a badly timed one misjudges them more. So perfect timing reliably finds the middle of the bat.
    if (p && this.shotNoise && this.noise?.judged && !this.bat.started) {
      const q = clamp(0.3 + Math.abs(this.pressErr) / 0.03, 0.3, 1.6);
      const n = this.noise || { x: 0, y: 0 };
      const aim = { x: n.x * q + (this.shotNoise.x - n.x), y: n.y * q + (this.shotNoise.y - n.y) };
      this.bat.aimAt(this.pred, p.def.yaw, p.def, aim);
    }
    this.bat.start(this.pressErr, this.cfg.timingAssist);
  }

  // The batter's footwork/bat placement before a shot is chosen (auto: by the length).
  retarget() {
    if (this.bat.started) return;
    if (this.state === 'play' && !this.batHit && !this.batterFoot.committed) {
      if (!this.autoFoot) this.autoFoot = this.chooseAutoFoot();
      const foot = this.footInput || this.autoFoot;
      const cz = this.contactZ(foot);
      const pr = this.predictAt(cz);
      this.setFoot(foot, pr.p, cz);
      this.bat.aimAt(pr.p, this.aim, this.shot, this.noise);
      return;
    }
    this.bat.aimAt(this.pred || DEFAULT_CONTACT, this.aim, this.shot, this.noise);
  }

  // Leaving a ball that will arrive about head high: the batter ducks under it instead of lifting the
  // bat into its path. Decided once, after release (visual only; the leave itself is unchanged).
  duckCheck() {
    if (!this.leaving || this.ducking !== null || this.state !== 'play' || this.batHit) return this.ducking;
    this.ducking = this.predictAt(this.batterFoot.z ?? CONTACT_Z).p.y > 1.2;
    return this.ducking;
  }

  // The player changed the footwork keys (main.js): re-plan the stance if no shot is under way.
  setFootInput(mode) {
    if (this.footInput === mode) return;
    this.footInput = mode;
    if (this.state === 'play' && !this.bat.started && !this.batHit) this.retarget();
  }

  // Root of the batter's body (for animation): follows the back foot.
  get body() { const b = this.batterFoot.back; return { x: b.x - 0.06, z: b.z - 0.25 }; }

  // Which padded leg (if any) the ball is touching.
  legAt(p) {
    const bf = this.batterFoot;
    for (const k of ['front', 'back']) {
      const f = bf[k];
      const dx = Math.max(Math.abs(p.x - f.x) - LEG.hx, 0);
      const dy = Math.max(p.y - LEG.top, 0);
      const dz = Math.max(Math.abs(p.z - f.z) - LEG.hz, 0);
      if (Math.hypot(dx, dy, dz) < BALL_R) return k;
    }
    return null;
  }

  // An inside edge (or any deflection) that cannons into the pads: bounce off the leg.
  padAfterBat() {
    const b = this.ball;
    if (this.padDeflected || this.t - this.hitT > 0.35) return;
    const leg = this.legAt(b.p);
    if (!leg) return;
    const f = this.batterFoot[leg];
    let nx = b.p.x - f.x, nz = b.p.z - f.z;
    const n = Math.hypot(nx, nz) || 1; nx /= n; nz /= n;
    const vn = b.v.x * nx + b.v.z * nz;
    if (vn >= 0) return;
    this.padDeflected = true;
    b.v.x -= 1.35 * vn * nx; b.v.z -= 1.35 * vn * nz;
    b.v.x *= 0.55; b.v.y *= 0.55; b.v.z *= 0.55;
    b.w = { x: 0, y: 0, z: 0 };
  }

  // Seconds the swing runs late (+) / early (-) after the instinctive correction (bat.start).
  effTiming() {
    const raw = this.pressErr ?? 0;
    return Math.abs(raw) < 0.12 ? raw * (1 - (this.cfg?.timingAssist || 0)) : raw;
  }

  // The ball got past the bat (or the batter never got bat on it): timing feedback.
  noteMiss() {
    if (this.timingDone || !this.bat.started) return;
    this.timingDone = true;
    const raw = this.pressErr ?? 0;
    this.lastTiming = { ms: Math.round(this.effTiming() * 1000), raw: Math.round(raw * 1000), verdict: 'missed' };
    this.emit('timing', { ms: this.lastTiming.ms, verdict: 'missed' });
  }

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
    this.noise = { x: gauss() * sd, y: gauss() * sd * 1.5, judged: true };   // the batter's random misreading
    this.retarget();
    this.state = 'play';
    this.t = 0;
    if (d.noBall) this.message = 'NO BALL';
  }

  stepPlay(dt) {
    const b = this.ball;
    stepBall(b, dt);
    this.bat.update(dt);
    this.stepFeet(dt);
    this.t += dt;
    this.bowler.z = Math.min(-16.5, this.bowler.z + dt * 3);

    if (this.batHit) { this.padAfterBat(); return this.stepLive(dt); }
    if (!this.autoFoot) this.retarget();   // the batter reads the length just after release

    const hit = this.bat.collide(b, dt);
    if (hit) return this.onBatHit(hit);
    if (!this.padHit && this.hitsPads(b.p)) { this.noteMiss(); return this.judgeLBW(); }
    if (!this.crease && b.p.z >= POPPING_Z) this.crease = { x: b.p.x, y: b.p.y };
    if (b.p.z > this.batterFoot.z + 0.5) this.noteMiss();
    if (hitsStumps(b.p)) { this.noteMiss(); return this.wicket('BOWLED'); }
    if (b.p.z > 9 || this.t > 5) { this.noteMiss(); return this.deadUnhit(); }
  }

  hitsPads(p) { return !!this.legAt(p); }

  judgeLBW() {
    this.padHit = true;
    const b = this.ball;
    const v = lbwVerdict(b, { ...b.p }, this.bat.started && !this.bat.leaving);
    this.lastLBW = v;
    const t = v.tracking;
    // the fielders go up when it looks close: in line, or going on to hit
    // the umpire's call (can be wrong on tight ones) and the DRS window live in rules.js
    if (t.hitting || (t.inLine && !t.pitchedOutsideLeg)) {
      const margin = v.out || /missing|over/.test(v.reason) ? t.margin : -0.06;
      if (this.rules.judge({ kind: 'lbw', trueOut: v.out, margin, tracking: t, reason: v.reason }).out) return this.wicket('LBW');
    } else if (v.out) return this.wicket('LBW');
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
    // timing: how early/late the bat's swing ran against the ideal (after the difficulty's assist)
    const ms = Math.round(this.effTiming() * 1000);
    const verdict = Math.abs(ms) < PERFECT_MS ? 'perfect' : ms < 0 ? 'early' : 'late';
    this.timingDone = true;
    // the direction the ball left the bat (deg: 0 = straight back past the bowler, + = leg side,
    // +-180 = behind the keeper): timing aims the shot, so early goes squarer on the leg side,
    // late goes squarer on the off side or finer
    const dirDeg = Math.round((Math.atan2(-b.v.x, -b.v.z) * 180) / Math.PI);
    this.lastTiming = { ms, raw: Math.round((this.pressErr ?? 0) * 1000), verdict, dirDeg, shot: this.batterShot };
    this.emit('timing', { ms, verdict, dirDeg, shot: this.batterShot });
    const edge = classifyEdge(hit);
    this.lastEdge = edge;
    hit.edgeKind = edge ? edge.kind : null;
    if (edge) this.emit('edge', { kind: edge.kind, thick: edge.thick });
    // an old, soft ball comes off the bat a little slower
    const hd = b.hardness ?? 1;
    if (hd !== 1) { b.v.x *= hd; b.v.y *= hd; b.v.z *= hd; hit.exitSpeed *= hd; }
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
