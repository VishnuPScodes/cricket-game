// Live play after the ball is hit (or beats the keeper / comes off the pad): running between
// the wickets, fielders chasing / catching / diving / throwing, relay throws, direct hits,
// overthrows and run-outs. Game (game.js) creates one Live and delegates to it.
//
// Runners: the striker (hit this ball) and the non-striker each have a position z along the
// pitch, a speed, and a state: 'set' (in his ground, not running) | 'start' (about to go) |
// 'run' | 'turn' (turning at a crease, or turning back when sent back) | 'settle' (slowing down
// after making his ground). A run counts once BOTH batters have made their ground at the
// far end. The player calls with R (yes / another one) and N (no / go back); with
// game.autoRun the batters call for themselves.
import { hitsStumps, STUMPS } from './physics.js';
import { gauss } from './vec.js';
import * as F from './fielding.js';

export const PITCH_LEN = 20.12;
export const CREASE = { striker: -1.22, bowler: -PITCH_LEN + 1.22 };   // popping creases
export const STUMP_Z = { striker: STUMPS.z, bowler: STUMPS.bowlerZ };
export const LANE = { striker: 0.85, nonStriker: -1.05 };              // x of each runner's running line
const REACH = 0.85;     // bat grounded over the crease when the body is this far short of it
const ACC = 5.5;        // m/s^2 from a standing start
const TURN = 0.55;      // s to turn at the crease
const REACT = 0.22;     // fielders' reaction time after the hit
const BREAK = 0.12;     // s to gather a throw and take the bails off
const DEAD_SPEED = 3;   // a slow ball this close to the striker, with nobody running: dead
const DEAD_DIST = 22;
export const other = (e) => (e === 'striker' ? 'bowler' : 'striker');
const dirTo = (e) => (e === 'striker' ? 1 : -1);   // +z points to the batting end
const groundZ = (e) => CREASE[e] - dirTo(e) * REACH;

// time to cover `d` metres starting at speed v, accelerating at ACC to vmax
function cover(d, v, vmax) {
  if (d <= 0) return 0;
  const t1 = Math.max(0, (vmax - v) / ACC), d1 = ((v + vmax) / 2) * t1;
  if (d1 >= d) return (-v + Math.sqrt(v * v + 2 * ACC * d)) / ACC;
  return t1 + (d - d1) / vmax;
}

class Runner {
  constructor(role, batter, end, z, vmax) {
    Object.assign(this, { role, batter, end, z, vmax, v: 0, state: 'set', target: end, next: null, legs: 0, delay: 0, turnT: 0 });
    this.x = LANE[role];
  }
  get running() { return this.state === 'start' || this.state === 'run' || this.state === 'turn'; }
  // where he is heading now
  get heading() { return this.state === 'turn' ? this.next : this.target; }
  // In his ground at end e? (a batter standing still at his end is in, even if backing up)
  inGround(e) {
    if ((this.state === 'set' || this.state === 'settle') && this.end === e) return true;
    if (this.state === 'turn' && this.end === e) return true;
    return dirTo(e) > 0 ? this.z >= groundZ(e) : this.z <= groundZ(e);
  }
  // seconds until he makes his ground at the end he is heading for
  timeToGround() {
    if (!this.running) return 0;
    const tgt = this.heading;
    const rem = Math.max(0, dirTo(tgt) * (groundZ(tgt) - this.z));
    const lead = this.state === 'start' ? this.delay : this.state === 'turn' ? this.turnT : 0;
    return lead + cover(rem, this.state === 'run' ? this.v : 0, this.vmax);
  }
  // seconds to run one more full leg (after finishing the current one, if running)
  timeForNextLeg() {
    const from = this.running ? this.heading : this.end;
    const pre = this.running ? this.timeToGround() + TURN : 0.15;
    const z0 = this.running ? CREASE[from] + dirTo(from) * 0.3 : this.z;   // backing up gives a start
    return pre + cover(Math.abs(groundZ(other(from)) - z0), 0, this.vmax);
  }
  go(delay = 0) {
    if (this.running) return;
    this.target = other(this.end); this.state = 'start'; this.delay = delay; this.v = 0;
  }
  sendBack() {
    if (this.state === 'start') { this.state = 'set'; this.target = this.end; return; }
    if (this.state === 'run' && this.target !== this.end) {
      this.next = this.end; this.state = 'turn'; this.turnT = 0.2 + this.v / 8; this.v = 0;
    }
  }
  step(dt, L) {
    if (this.state === 'set' || this.state === 'settle') {
      if (L.called > this.legs && L.canStart(this)) this.go(0.12);
    }
    if (this.state === 'start') {
      this.delay -= dt;
      if (this.delay <= 0) this.state = 'run';
      return;
    }
    if (this.state === 'turn') {
      this.turnT -= dt;
      if (this.turnT <= 0) { this.target = this.next; this.next = null; this.state = 'run'; this.v = 1; }
      return;
    }
    if (this.state === 'settle') {
      this.v = Math.max(0, this.v - 9 * dt);
      this.z += dirTo(this.end) * this.v * dt;
      if (this.v === 0) this.state = 'set';
      return;
    }
    if (this.state !== 'run') return;
    const tgt = this.target, d = dirTo(tgt);
    const rem = d * (groundZ(tgt) - this.z);
    const leg = tgt !== this.end;
    const cont = leg && this.legs + 1 < L.called;
    if (!cont && rem < (this.v * this.v) / 16 && this.v > 3) this.v -= 8 * dt;  // ease up into the crease
    else this.v = Math.min(this.vmax, this.v + ACC * dt);
    this.z += d * this.v * dt;
    if (rem - this.v * dt <= 0) {
      if (leg) { this.legs++; this.end = tgt; L.onGround(this); }
      if (leg && this.legs < L.called) {
        this.next = other(tgt); this.state = 'turn'; this.turnT = TURN; this.v = 0;
      } else { this.state = 'settle'; }
    }
  }
}

export class Live {
  constructor(game) {
    this.g = game;
    this.active = false;
  }

  // kind: 'hit' (off the bat) | 'bye' | 'legbye'
  begin(kind) {
    const g = this.g, b = g.ball;
    this.active = true;
    this.kind = kind;
    this.t0 = kind === 'hit' ? (g.hitT ?? g.t) : g.t;
    this.b0 = kind === 'hit' ? (g.bouncesAtHit ?? b.bounces) : b.bounces;
    this.phase = 'free';
    this.bounced = b.bounces > this.b0;
    this.touched = false;          // a fielder has touched it (no more "played on")
    this.called = 0;
    this.holder = null; this.thr = null; this.atEnd = null; this.best = null;
    this.path = null; this.pathDirty = true; this.nextPlan = 0;
    this.overthrow = false; this.runsAtOverthrow = 0;
    this.deadAt = null; this.fieldedAt = null; this.result = null;
    this.autoNext = -1; this.lastRunEmitted = 0; this.scripted = false;
    this.skill = F.FIELD_SKILL[g.difficulty] ?? 1;
    this.auto = !!g.autoRun;
    // the bowler can field in front of the pitch and covers his stumps
    this.bowlerF = { name: 'bowler', bowler: true, x: g.bowler.x, z: g.bowler.z, reach: 0.9, speed: 5.5, action: 'idle' };
    g.bowlerFielder = this.bowlerF;   // exposed for anim: still in his follow-through at first
    this.people = [...g.fielders, this.bowlerF];
    for (const f of this.people) {
      f.tried = false; f.triedDive = false; f.busyUntil = 0; f.prevNear = Infinity; f.goal = null;
      f.action = 'idle'; f.actionUntil = 0; f.throwTarget = null; f.role = null; f.v = 0;
    }
    this.bowlerF.busyUntil = kind === 'hit' ? 0.65 : 0;   // still in his follow-through
    const bat = g.rules?.batters, si = g.onStrike ?? 0, ni = g.offStrike ?? 1;
    const vm = (i) => bat?.[i]?.speed ?? 7;
    this.striker = new Runner('striker', si, 'striker', -0.9, vm(si));
    this.non = new Runner('nonStriker', ni, 'bowler', CREASE.bowler + 1.2, vm(ni));
    // the striker has to finish his shot before he can set off; a block is quicker
    this.strikerReady = kind === 'hit' ? (g.played?.dir === 'down' ? 0.15 : 0.35) : 0.1;
    this.publish();
  }

  get ts() { return this.g.t - this.t0; }
  get runners() { return [this.striker, this.non]; }
  get completed() { return Math.min(this.striker.legs, this.non.legs); }
  get anyRunning() { return this.striker.running || this.non.running; }
  canStart(r) { return r !== this.striker || this.ts >= this.strikerReady; }
  onGround() {
    const n = this.completed;
    if (n > this.lastRunEmitted) { this.lastRunEmitted = n; this.g.emit('run', { n, call: 'completed' }); }
  }

  // ---- calling: 'yes' starts a run, or asks for another one; 'no' cancels / sends back ----
  call(c) {
    if (!this.active || this.result) return false;
    const busy = this.anyRunning || this.called > this.completed;   // a run is on (or already called)
    const inProg = this.completed + (busy ? 1 : 0);
    if (c === 'yes') {
      this.called = busy ? Math.max(this.called, inProg + 1) : this.completed + 1;
      this.g.emit('run', { n: this.called, call: 'yes' });
    } else {
      if (this.called > inProg) this.called = inProg;   // not another one
      else { this.called = this.completed; this.runners.forEach((r) => r.sendBack()); }
      this.g.emit('run', { n: this.called, call: 'no' });
    }
    return true;
  }

  // ---- per-step ----
  step(dt) {
    if (!this.active || this.result) return;
    const ts = this.ts;
    if (this.auto) this.autoCall(ts);
    for (const r of this.runners) r.step(dt, this);
    this.publish();
    if (this.phase === 'free') this.stepFree(ts);
    else if (this.phase === 'held') this.stepHeld(ts);
    else if (this.phase === 'thrown') this.stepThrow(ts);
    else if (this.phase === 'atEnd') this.stepAtEnd(ts);
    if (this.result) return;
    this.moveFielders(dt, ts);
    if (ts > 30) this.dead();
  }

  stepFree(ts) {
    const g = this.g, b = g.ball;
    if (!this.bounced && b.bounces > this.b0) { this.bounced = true; this.pathDirty = true; }
    // catches / stops (before the boundary check: a fielder on the rope can parry it back)
    for (const f of this.people) {
      if (f.busyUntil > ts) { f.prevNear = Infinity; continue; }
      const near = Math.hypot(f.x - b.p.x, f.z - b.p.z);
      if (!this.bounced) {
        const maxY = f.deep ? 2.7 : f.keeper ? 2.2 : 2.45;
        if (!f.tried && ts > 0.06 && b.p.y < maxY && near < f.reach + 0.3) { if (this.tryCatch(f, near, false, ts)) return; }
        else if (!f.tried && ts > 0.12 && b.p.y < 2.1 && near < f.reach + 1.6 && near > f.reach + 0.3 && near > f.prevNear) { if (this.tryCatch(f, near, true, ts)) return; }
      } else {
        const sp = Math.hypot(b.v.x, b.v.z);
        if (b.p.y < 1.0 && near < f.reach * 0.8) { if (this.pickUp(f, sp, ts)) return; }
        else if (!f.triedDive && sp > 5 && b.p.y < 0.9 && near < f.reach + 1.4 && near > f.reach * 0.8 && near > f.prevNear) { if (this.diveStop(f, near, sp, ts)) return; }
      }
      f.prevNear = near;
      if (this.result) return;
    }
    if (this.phase !== 'free' || this.result) return;
    if (Math.hypot(b.p.x - F.CENTER.x, b.p.z - F.CENTER.z) > F.BOUNDARY) return this.boundary(this.bounced ? 4 : 6, b.p);
    if (this.kind === 'hit' && !this.touched && ts > 0.03 && hitsStumps(b.p)) { this.result = 'out'; return g.wicket('BOWLED'); }
    // nobody running and the ball has died near the pitch: dead ball
    const sp = Math.hypot(b.v.x, b.v.z);
    if (this.bounced && sp < DEAD_SPEED && Math.hypot(b.p.x, b.p.z) < DEAD_DIST && this.settled()) {
      return this.dead(this.completed ? null : this.kind === 'hit' && g.played?.dir === 'down' ? 'DEFENDED' : 'NO RUN');
    }
    if (ts >= this.nextPlan) { this.plan(ts); this.nextPlan = ts + 0.12; }
  }

  settled() { return !this.anyRunning && this.called <= this.completed; }

  tryCatch(f, near, dive, ts) {
    const g = this.g, b = g.ball;
    f.tried = true;
    const speed = Math.hypot(b.v.x, b.v.y, b.v.z);
    const p = F.catchChance({ speed, height: b.p.y, reachNeeded: near, reach: f.reach, dive, close: f.close, keeper: f.keeper, skill: this.skill });
    const rc = Math.hypot(b.p.x - F.CENTER.x, b.p.z - F.CENTER.z);
    f.action = dive ? 'dive' : 'catch'; f.actionUntil = ts + (dive ? 1.2 : 0.6);
    if (rc > F.BOUNDARY - 0.15) {
      // over the rope: the boundary rider can only try to parry it back into the field
      if (Math.random() < p * 0.45) {
        const k = (F.BOUNDARY - 0.6) / rc;
        b.p.x = F.CENTER.x + (b.p.x - F.CENTER.x) * k; b.p.z = F.CENTER.z + (b.p.z - F.CENTER.z) * k;
        const ix = (F.CENTER.x - b.p.x) / rc, iz = (F.CENTER.z - b.p.z) / rc;
        b.v.x = ix * 3; b.v.z = iz * 3; b.v.y = 2.5; b.w.x = b.w.y = b.w.z = 0;
        b.rolling = false; b.stopped = false;
        this.touched = true; this.pathDirty = true;
        g.emit('save', { fielder: g.fielders.indexOf(f), kind: 'parry' });
        f.busyUntil = ts + 0.8;
      }
      return false;
    }
    if (Math.random() < p) {
      // a catch on the rope: his feet must stay inside
      if (rc > F.BOUNDARY - 1.0 && Math.random() < (rc - (F.BOUNDARY - 1.0)) * 0.5) {
        g.emit('save', { fielder: g.fielders.indexOf(f), kind: 'rope' });
        this.boundary(6, b.p, 'SIX - FOOT ON THE ROPE');
        return true;
      }
      this.result = 'out';
      if (f.bowler) { b.v.x = b.v.y = b.v.z = 0; b.stopped = true; } else g.take(f, 'catch');
      this.caught(f);
      return true;
    }
    // dropped
    g.emit('dropped', { fielder: g.fielders.indexOf(f), dive, chance: +p.toFixed(2) });
    const s = 0.25 + Math.random() * 0.15, a = (Math.random() - 0.5) * 2;
    const vx = b.v.x * s, vz = b.v.z * s;
    b.v.x = vx * Math.cos(a) - vz * Math.sin(a); b.v.z = vx * Math.sin(a) + vz * Math.cos(a);
    b.v.y = Math.abs(b.v.y) * 0.2 + 1; b.w.x = b.w.y = b.w.z = 0;
    b.rolling = false; b.stopped = false;
    this.touched = true; this.pathDirty = true; this.dropped = true;
    f.busyUntil = ts + (dive ? 1.3 : 0.5);
    return false;
  }

  caught(f) {
    const g = this.g, h = g.hitInfo;
    // an edge to the keeper or slips: the umpire has to judge whether it touched the bat
    if (h?.edge && (f.keeper || f.close) && g.rules) {
      const margin = 0.01 + Math.random() * 0.08;
      const d = g.rules.judge({ kind: 'caught', trueOut: true, margin, tracking: null });
      if (!d.out) return g.endBall({ runs: 0, kind: this.kind, msg: 'NOT OUT', ends: this.origEnds() });
    }
    g.wicket('CAUGHT', { ends: this.origEnds() });
  }

  pickUp(f, sp, ts) {
    const g = this.g, b = g.ball;
    if (Math.random() < F.misfieldChance(sp, this.skill)) {
      const a = (Math.random() - 0.5) * 1.6, k = 0.35;
      const vx = b.v.x * k, vz = b.v.z * k;
      b.v.x = vx * Math.cos(a) - vz * Math.sin(a); b.v.z = vx * Math.sin(a) + vz * Math.cos(a);
      b.stopped = false;
      this.touched = true; this.pathDirty = true;
      f.busyUntil = ts + 0.7; f.action = 'misfield'; f.actionUntil = ts + 0.7;
      g.emit('misfield', { fielder: g.fielders.indexOf(f) });
      return false;
    }
    this.hold(f, ts, 0.3 + Math.min(0.25, sp * 0.012), 'gather');
    return true;
  }

  diveStop(f, near, sp, ts) {
    f.triedDive = true;
    f.action = 'dive'; f.actionUntil = ts + 1.1;
    if (Math.random() < F.diveStopChance(sp, near, f.reach, this.skill)) {
      this.hold(f, ts, 0.95, 'dive');
      return true;
    }
    const b = this.g.ball;
    b.v.x *= 0.85; b.v.z *= 0.85; this.pathDirty = true;
    f.busyUntil = ts + 1.2;
    return false;
  }

  hold(f, ts, delay, action) {
    const g = this.g, b = g.ball;
    this.touched = true;
    if (!this.fieldedAt) this.fieldedAt = { x: b.p.x, z: b.p.z };
    if (!f.bowler) g.take(f, 'field');
    else { b.v.x = b.v.y = b.v.z = 0; b.stopped = true; }
    this.phase = 'held'; this.holder = f; this.readyAt = ts + delay;
    if (f !== this.bowlerF) this.bowlerF.goal = { x: 0.3, z: STUMP_Z.bowler - 0.8 };
    if (f !== g.fielders[0]) g.fielders[0].goal = { x: 0.1, z: 0.8 };
    f.action = action; f.actionUntil = this.readyAt; f.goal = null;
    b.p = { x: f.x, y: 1.0, z: f.z };
  }

  stepHeld(ts) {
    const f = this.holder;
    this.g.ball.p = { x: f.x, y: 1.0, z: f.z };
    if (ts >= this.readyAt) this.decideThrow(ts);
  }

  // ---- throwing ----
  receiverFor(end, exclude) {
    const sx = 0.1, sz = STUMP_Z[end] + (end === 'striker' ? 0.8 : -0.8);
    let best = null, bt = Infinity;
    for (const f of this.people) {
      if (f === exclude || f.busyUntil > this.ts) continue;
      const pref = (f.keeper && end === 'striker') || (f.bowler && end === 'bowler') ? 0.6 : 1;
      const t = (Math.hypot(f.x - sx, f.z - sz) / f.speed) * pref;
      if (t < bt) { bt = t; best = f; }
    }
    return { f: best, t: best ? Math.hypot(best.x - sx, best.z - sz) / best.speed : 2, x: sx, z: sz };
  }

  throwSpeed(f, d) {
    const v = f.keeper ? 20 : f.bowler ? 22 : f.close ? 23 : 27.5;
    return v * Math.min(1, Math.max(0.72, 1.18 - d / 160));
  }

  // When would the ball (held by f at x,z, ready at time tr) break the wicket at `end`?
  ballTime(f, x, z, tr, end) {
    const d = Math.hypot(x, z - STUMP_Z[end]);
    if (d < 5) return tr + d / 6 + BREAK;              // runs in and breaks it himself
    const rec = this.receiverFor(end, f);
    let fl = d / this.throwSpeed(f, d);
    if (d > 50) fl = fl * 0.75 + 0.45;                 // relay: two quick throws
    return Math.max(tr + fl, this.ts + rec.t) + BREAK;
  }

  // The latest any batter heading for `end` will make his ground there (-Infinity: nobody is).
  runnerTime(end) {
    let t = -Infinity;
    for (const r of this.runners) if (r.running && r.heading === end) t = Math.max(t, r.timeToGround());
    return t;
  }

  decideThrow(ts) {
    const f = this.holder, g = this.g;
    let best = null, bm = Infinity;
    for (const end of ['striker', 'bowler']) {
      const tr = this.runnerTime(end);
      if (tr === -Infinity) continue;
      const m = this.ballTime(f, f.x, f.z, ts, end) - ts - tr;   // < 0: he is out
      if (m < bm) { bm = m; best = end; }
    }
    let end = best && bm < 1.2 ? best : null;
    if (!end) {
      // nobody to run out: return it to the keeper (or the bowler if much closer)
      const dk = Math.hypot(f.x, f.z), db = Math.hypot(f.x, f.z - STUMP_Z.bowler);
      end = db + 12 < dk ? 'bowler' : 'striker';
    }
    const sz = STUMP_Z[end], d = Math.hypot(f.x, f.z - sz);
    if (d < 5) return this.reachEnd(end, f, ts, d / 6);   // close: runs in / underarm himself
    const rec = this.receiverFor(end, f);
    // long way: throw to a relay man in the ring
    if (d > 50) {
      const rx = f.x * (30 / d), rz = sz + (f.z - sz) * (30 / d);
      let relay = null, rd = Infinity;
      for (const p of g.fielders) {
        if (p === f || p === rec.f || p.keeper || p.busyUntil > ts) continue;
        const dd = Math.hypot(p.x - rx, p.z - rz);
        if (dd < rd) { rd = dd; relay = p; }
      }
      if (relay && rd < 18) {
        relay.goal = { x: rx, z: rz };
        return this.launch(f, { x: rx, y: 1.6, z: rz }, 'relay', end, relay, ts);
      }
    }
    // direct hit at the stumps when it is tight and he is close enough
    if (best === end && bm < 0.5 && bm > -1.5 && d < 25 && (rec.t > 0.4 || Math.random() < 0.4)) {
      return this.launch(f, { x: 0, y: 0.45, z: sz }, 'direct', end, null, ts);
    }
    this.launch(f, { x: rec.x, y: 0.9, z: rec.z }, 'receiver', end, rec.f, ts);
  }

  launch(f, to, kind, end, receiver, ts) {
    const g = this.g, b = g.ball;
    const from = { x: f.x, y: 1.9, z: f.z };
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    const v = this.throwSpeed(f, d), T = Math.max(0.12, d / v);
    const sd = kind === 'direct' ? 0.07 + 0.011 * d : 0.2 + 0.02 * d;
    const err = (gauss() * sd) / this.skill;
    const nx = -(to.z - from.z) / (d || 1), nz = (to.x - from.x) / (d || 1);
    this.thr = { from, to: { x: to.x + nx * err, y: to.y, z: to.z + nz * err }, t0: ts, T, kind, end, receiver, err, h: (9.81 * T * T) / 8 };
    this.phase = 'thrown'; this.holder = null;
    g.taker = null;
    f.action = 'throw'; f.actionUntil = ts + 0.5; f.throwTarget = { x: to.x, z: to.z, end, kind };
    if (receiver) receiver.goal = { x: to.x, z: to.z };
    b.stopped = true; b.rolling = false;
    g.emit('throw', { fielder: g.fielders.indexOf(f), end, kind, dist: +d.toFixed(1) });
  }

  stepThrow(ts) {
    const b = this.g.ball, t = this.thr;
    const s = Math.min(1, (ts - t.t0) / t.T);
    const lerp = (a, c) => a + (c - a) * s;
    b.v = { x: (t.to.x - t.from.x) / t.T, y: (t.to.y - t.from.y) / t.T + (4 * t.h * (1 - 2 * s)) / t.T, z: (t.to.z - t.from.z) / t.T };
    b.p = { x: lerp(t.from.x, t.to.x), y: lerp(t.from.y, t.to.y) + 4 * t.h * s * (1 - s), z: lerp(t.from.z, t.to.z) };
    if (s < 1) return;
    const e = Math.abs(t.err);
    if (t.kind === 'relay') {
      const r = t.receiver;
      r.x = b.p.x; r.z = b.p.z;
      this.phase = 'held'; this.holder = r; this.readyAt = ts + 0.28; r.action = 'catch'; r.actionUntil = this.readyAt;
      return;
    }
    if (t.kind === 'direct') {
      if (e < 0.15) {
        this.g.emit('directHit', { end: t.end });
        if (t.end === 'striker') this.g.stumpsBroken = true;
        if (this.runOut(t.end)) return;
      }
      return this.loose(ts, t, 0.55);
    }
    // to a receiver standing at the stumps
    const r = t.receiver, rd = r ? Math.hypot(r.x - t.to.x, r.z - t.to.z) : 99;
    if (rd > 4) return this.loose(ts, t, 0.5);
    if (e < 1.2) return this.reachEnd(t.end, r, ts, BREAK + rd / 6);
    if (e < 2.6) return this.reachEnd(t.end, r, ts, BREAK + 0.25 + 0.2 * e);
    return this.loose(ts, t, 0.6);
  }

  // The throw got past: backed up (a delay) or an overthrow (the ball runs on, live).
  loose(ts, t, backedUp) {
    const g = this.g, b = g.ball;
    if (Math.random() < backedUp) {
      const rec = this.receiverFor(t.end, null);
      return this.reachEnd(t.end, rec.f, ts, 0.7 + rec.t * 0.3);
    }
    const d = Math.hypot(t.to.x - t.from.x, t.to.z - t.from.z) || 1;
    const sp = (d / t.T) * 0.45;
    b.stopped = false; b.rolling = true;
    b.v = { x: ((t.to.x - t.from.x) / d) * sp, y: 0, z: ((t.to.z - t.from.z) / d) * sp };
    b.p.y = 0.036;
    this.phase = 'free'; this.bounced = true; this.pathDirty = true; this.nextPlan = 0;
    if (!this.overthrow) { this.overthrow = true; this.runsAtOverthrow = this.completed; }
    for (const f of this.people) { f.tried = true; f.triedDive = false; f.prevNear = Infinity; }
    g.emit('overthrow', {});
  }

  // A fielder has the ball at the stumps at `end`; he breaks the wicket after `delay`.
  reachEnd(end, f, ts, delay) {
    const g = this.g;
    this.phase = 'atEnd'; this.atEnd = end; this.holder = f; this.readyAt = ts + delay; this.deadAt = null;
    if (f) {
      f.goal = { x: 0.1, z: STUMP_Z[end] + (end === 'striker' ? 0.6 : -0.6) };
      if (!f.bowler) g.take(f, 'field');
      f.action = 'catch'; f.actionUntil = this.readyAt;
    }
    g.ball.stopped = true;
  }

  stepAtEnd(ts) {
    const f = this.holder, end = this.atEnd;
    if (f) this.g.ball.p = { x: f.x, y: 0.9, z: f.z };
    if (ts < this.readyAt) return;
    // in a position to take the bails off: anyone short of his ground at this end is out
    if (this.anyRunning && this.runOut(end, true)) return;
    // a batter running to the other end and in trouble: throw it there
    const o = other(end), tr = this.runnerTime(o);
    if (tr > -Infinity && f && this.ballTime(f, f.x, f.z, ts, o) - ts - tr < 0.3) {
      const rec = this.receiverFor(o, f);
      return this.launch(f, { x: rec.x, y: 0.9, z: rec.z }, 'receiver', o, rec.f, ts);
    }
    if (this.settled()) {
      this.deadAt ??= ts + 0.25;
      if (ts >= this.deadAt) this.dead();
    } else this.deadAt = null;
  }

  // The wicket at `end` is broken: run out whoever is nearer that end and out of his ground.
  runOut(end, quiet = false) {
    const rs = [...this.runners].sort((a, c) => Math.abs(a.z - CREASE[end]) - Math.abs(c.z - CREASE[end]));
    let out = null;
    if (!rs[0].inGround(end)) out = rs[0];
    else if (rs[1].running && rs[1].heading === end && !rs[1].inGround(end)) out = rs[1];
    const g = this.g;
    if (!quiet || out) g.emit('appeal', { kind: 'runout' });
    if (!out) return false;
    this.result = 'out';
    if (end === 'striker') g.stumpsBroken = true;
    g.emit('runout', { end, batter: out.batter, short: +Math.abs(groundZ(end) - out.z).toFixed(2) });
    const ends = {};
    for (const r of this.runners) if (r !== out) ends[r.batter] = this.nearestEnd(r, end);
    g.endBall({ runs: this.completed, kind: this.kind, wicket: 'RUN OUT', outBatter: out.batter, outEnd: end, ends, at: this.fieldedAt, msg: 'RUN OUT' });
    return true;
  }

  // the not-out batter's end after a run-out (the new batter takes the vacant one)
  nearestEnd(r, outEnd) {
    if (r.inGround(outEnd)) return outEnd;
    if (r.running && r.heading !== outEnd) return other(outEnd);
    const e = Math.abs(r.z - CREASE.striker) < Math.abs(r.z - CREASE.bowler) ? 'striker' : 'bowler';
    return e;
  }

  origEnds() { return { [this.striker.batter]: 'striker', [this.non.batter]: 'bowler' }; }

  endsNow() {
    // completed runs decide who is where; a run in progress is not counted
    const odd = this.completed % 2 === 1;
    return { [this.striker.batter]: odd ? 'bowler' : 'striker', [this.non.batter]: odd ? 'striker' : 'bowler' };
  }

  boundary(runs, p, msg) {
    const g = this.g;
    this.result = 'boundary';
    const total = runs + (this.overthrow ? this.completed : 0);
    if (this.overthrow) g.emit('extra', { kind: 'overthrow', runs: total - this.runsAtOverthrow });
    g.emit('boundary', { runs });
    g.endBall({
      runs: total, kind: this.kind, boundary: runs, ends: this.overthrow ? this.endsNow() : this.origEnds(), at: { x: p.x, z: p.z },
      msg: msg || (this.overthrow ? `${total} RUNS (OVERTHROW)` : runs === 6 ? 'SIX' : 'FOUR'),
    });
  }

  dead(msg) {
    const g = this.g;
    this.result = 'dead';
    const n = this.completed;
    if (this.overthrow && n > this.runsAtOverthrow) g.emit('extra', { kind: 'overthrow', runs: n - this.runsAtOverthrow });
    const label = this.kind === 'bye' ? (n === 1 ? 'BYE' : 'BYES') : this.kind === 'legbye' ? (n === 1 ? 'LEG BYE' : 'LEG BYES') : (n === 1 ? 'RUN' : 'RUNS');
    g.endBall({ runs: n, kind: this.kind, ends: this.endsNow(), at: this.fieldedAt, msg: msg || (n === 0 ? 'NO RUN' : `${n} ${label}`) });
  }

  // ---- fielders: who goes for it ----
  plan(ts) {
    const g = this.g;
    if (this.pathDirty || !this.path) { this.path = F.predictPath(g.ball, ts); this.pathDirty = false; }
    const cands = [];
    for (const f of this.people) {
      if (f.busyUntil > ts + 1.5) continue;
      const react = Math.max(0, REACT - ts) + Math.max(0, f.busyUntil - ts);
      const ic = F.intercept(f, this.path, ts, react, this.bounced);
      if (ic) cands.push({ f, ic });
    }
    cands.sort((a, c) => a.ic.t - c.ic.t);
    for (const f of this.people) f.role = null;
    this.best = cands[0] || null;
    if (cands[0]) { cands[0].f.goal = { x: cands[0].ic.x, z: cands[0].ic.z }; cands[0].f.role = 'chase'; }
    if (cands[1]) {
      // the second man backs up behind the first, along the line of the ball
      const p = this.path[Math.min(this.path.length - 1, cands[0].ic.k + 60)];
      cands[1].f.goal = { x: p.x, z: p.z }; cands[1].f.role = 'backup';
    }
    if (!cands.length) {
      // going to the rope: the nearest man chases it anyway (a slide may still save it)
      const e = this.path[this.path.length - 1];
      let best = null, bd = Infinity;
      for (const f of g.fielders) { const d = Math.hypot(f.x - e.x, f.z - e.z); if (d < bd) { bd = d; best = f; } }
      if (best) { best.goal = { x: e.x, z: e.z }; best.role = 'chase'; }
    }
    // keeper and bowler go to their stumps to take the return
    const k = g.fielders[0];
    if (!k.role) k.goal = { x: 0.1, z: 0.8 };
    // (the bowler stays where he is while the ball is loose: he would only get in its way)
    if (!this.bowlerF.role) this.bowlerF.goal = null;
    for (const f of this.people) if (!f.role && f !== k && f !== this.bowlerF) f.goal = null;
  }

  moveFielders(dt, ts) {
    const reacting = ts < REACT;
    for (const f of this.people) {
      if (f.actionUntil && ts > f.actionUntil) { f.action = 'idle'; f.actionUntil = 0; f.throwTarget = null; }
      const busy = f.actionUntil && f.action !== 'run';
      if (f === this.holder || reacting || f.busyUntil > ts || busy || !f.goal) { f.v = 0; if (f.action === 'run') f.action = 'idle'; continue; }
      const dx = f.goal.x - f.x, dz = f.goal.z - f.z, d = Math.hypot(dx, dz);
      if (d < 0.05) { f.v = 0; if (f.action === 'run') f.action = 'idle'; continue; }
      f.v = Math.min(f.speed, (f.v || 0) + F.RUN_ACC * dt);
      const m = Math.min(d, f.v * dt);
      f.x += (dx / d) * m; f.z += (dz / d) * m;
      f.action = 'run';
    }
  }

  // ---- the batters calling for themselves ----
  autoCall(ts) {
    if (ts < Math.max(0.15, this.strikerReady - 0.15) || ts < this.autoNext) return;
    this.autoNext = ts + 0.05;
    // a straight hit: wait to see whether the bowler stops it
    const b = this.g.ball, bw = this.bowlerF;
    if (this.phase === 'free' && !this.called && b.v.z < 0 && b.p.z > bw.z - 1 && Math.abs(b.p.x - bw.x) < 2.5 + (bw.z - b.p.z) * -0.15 && ts < 1.2) return;
    const inProg = this.completed + (this.anyRunning ? 1 : 0);
    if (this.called > inProg) return;                  // already committed to another
    if (this.anyRunning) {
      // nearly at the crease: decide on another one
      if (this.runners.some((r) => r.state === 'start' || (r.state === 'run' && Math.abs(groundZ(r.target) - r.z) > 3.5))) return;
      if (this.estimateMargin(true) > 0.4) this.call('yes');
    } else if (this.phase !== 'atEnd' && this.estimateMargin(false) > (this.completed ? 0.45 : 0.4)) this.call('yes');
  }

  // Safety margin (s) of one more run: the earliest the ball can break the wicket a batter is
  // running to, minus the time he needs to get there.
  estimateMargin(afterThis) {
    let m = Infinity;
    for (const r of this.runners) {
      const from = afterThis ? r.heading : r.end, end = other(from);
      const wait = !afterThis && r === this.striker ? Math.max(0, this.strikerReady - this.ts) : 0;
      m = Math.min(m, this.ballEta(end) - wait - r.timeForNextLeg());
    }
    return m;
  }

  ballEta(end) {
    const ts = this.ts;
    if (this.phase === 'free') {
      const best = this.best;
      if (!best) return 99;
      const sp = this.path?.[best.ic.k]?.speed ?? 10;
      return this.ballTime(best.f, best.ic.x, best.ic.z, best.ic.t + (best.ic.catch ? 0.3 : 0.3 + Math.min(0.25, sp * 0.012)), end) - ts;
    }
    if (this.phase === 'held') return this.ballTime(this.holder, this.holder.x, this.holder.z, this.readyAt, end) - ts;
    if (this.phase === 'thrown') {
      const arr = this.thr.t0 + this.thr.T + BREAK - ts;
      return this.thr.end === end || this.thr.kind === 'relay' ? arr : arr + 0.3 + 19 / 22;
    }
    if (this.phase === 'atEnd') return this.atEnd === end ? Math.max(0, this.readyAt - ts) : 0.3 + 19 / 22;
    return 99;
  }

  // positions for the presentation layer
  publish() {
    const g = this.g, s = this.striker, n = this.non;
    g.runners = { striker: { x: s.x, z: s.z }, nonStriker: { x: n.x, z: n.z }, running: s.running || n.running, completed: this.completed, called: this.called };
    g.nonStriker = g.runners.nonStriker;
  }

  stop() { this.active = false; }
}
