// Entry: renderer, fixed-step loop, input, camera, syncing meshes to simulation, and the v2
// presentation layer (events -> HUD, sound, umpire signals, ball tracking, over stats).
import * as THREE from 'three';
import { BALL_R as BALL_VIS_R } from './ball.js';
import { Game, DT } from './game.js';
import { buildScene, setTimeOfDay, setBallAge, ballShadowLights } from './scene.js';
import { Animator, Presenter } from './anim.js';
import { initMenu, updateHUD, updateHUDExtras } from './ui.js';
import { loadAvatarModel } from './avatar.js';
import { CameraRig } from './camera.js';
import * as sound from './sound.js';
import { Dust } from './dust.js';
import { makePost, setPitchLook } from './look.js';
import * as bc from './broadcast.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // PCF honours light.shadow.radius: soft edges
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);

await loadAvatarModel('assets/models/player.glb');
const S = buildScene(renderer);
const game = new Game();
const anim = new Animator(S);
const presenter = new Presenter(S, anim);
const rig = new CameraRig(S.camera);
const dust = new Dust(S.scene);
window.dust = dust; // debug
bc.initBroadcast();
window.game = game; // handy for debugging in the console
window.S = S;
const post = makePost(renderer, S.scene, S.camera);
S.post = post;
setTimeOfDay(S, 'day');

initMenu((opts) => {
  sound.initSound();
  sound.crowdStart();
  sound.setCrowdLevel(opts.timeOfDay === 'night' ? 0.65 : 0.5);
  setTimeOfDay(S, opts.timeOfDay);
  resetMatch();
  game.start(opts);
  setPitchLook(S, game.pitch);   // the pitch surface for this match's pitch type
});
addEventListener('pointerdown', () => sound.initSound());

addEventListener('resize', () => {
  S.camera.aspect = innerWidth / innerHeight;
  S.camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  post.setSize(innerWidth, innerHeight);
});


// Arrows hit the ball: ↑ straight drive, → cover drive / square cut, ← on drive / pull / hook /
// leg glance, ↓ forward / back defence (the actual shot depends on footwork and the ball).
// Combos (second arrow within 60 ms): ↓+← sweep, ↓+→ late cut, ↑+← leg glance, ↑+→ cover drive.
// Space (tapped beforehand, or held) lofts the shot: Space+↓+← slog sweep, Space+↑+→ inside-out,
// Space+→ becomes an upper cut to a short wide ball. W = scoop, Q = reverse sweep (each swings at
// once, like an arrow). Footwork: hold Shift = dance down the pitch, B (or Ctrl) = back foot,
// F = front foot, otherwise automatic. L or X = leave the ball.
const ARROWS = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', KeyW: 'scoop', KeyQ: 'reverse' };
const footKeys = new Set();
function updateFoot() {
  const mode = footKeys.has('down') ? 'down' : footKeys.has('back') ? 'back' : footKeys.has('front') ? 'front' : null;
  if (game.setFootInput) game.setFootInput(mode); else game.footInput = mode;
}
const FOOT_KEYS = { ShiftLeft: 'down', ShiftRight: 'down', ControlLeft: 'back', ControlRight: 'back', KeyB: 'back', KeyF: 'front' };
addEventListener('keydown', (e) => {
  sound.initSound();
  if (game.state === 'menu' || game.state === 'end') return;
  const k = e.code;
  if (k === 'Space') { if (!e.repeat) { game.powerHeld = true; game.togglePower(); } }
  else if (ARROWS[k]) { if (!e.repeat) game.play(ARROWS[k]); }
  else if (FOOT_KEYS[k]) { footKeys.add(FOOT_KEYS[k] + ':' + k); footKeys.add(FOOT_KEYS[k]); updateFoot(); }
  else if (k === 'KeyL' || k === 'KeyX') { if (!e.repeat) game.leave(); }
  else return;
  e.preventDefault();
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space') game.powerHeld = false;
  const f = FOOT_KEYS[e.code];
  if (f) {
    footKeys.delete(f + ':' + e.code);
    if (![...footKeys].some((x) => x.startsWith(f + ':'))) footKeys.delete(f);
    updateFoot();
  }
});
addEventListener('blur', () => { game.powerHeld = false; footKeys.clear(); updateFoot(); });

// v2 keys, kept out of the gameplay keydown block: H help, Enter closes an overlay.
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'KeyH') { bc.toggleHelp(); return; }
  if ((e.code === 'Enter' || e.code === 'NumpadEnter') && hold && game.state !== 'menu') { e.preventDefault(); skipHold(); }
});

// v2 running between the wickets and DRS (rules.js / running.js), in their own listener:
// R = run / call another run, N or Escape = no / send back, D = review (DRS), A = toggle auto-run
addEventListener('keydown', (e) => {
  if (e.repeat || !game.rules || game.state === 'menu' || game.state === 'end') return;
  const k = e.code;
  if (k === 'KeyR') game.callRun('yes');
  else if (k === 'KeyN' || k === 'Escape') game.callRun('no');
  else if (k === 'KeyD') game.review();
  else if (k === 'KeyA') { game.autoRun = !game.autoRun; game.live.auto = game.autoRun; game.emit('autoRun', { on: game.autoRun }); }
  else return;
  e.preventDefault();
});

// ---------------- holds: overlays that pause play (ball tracking, review, over stats) ----------------
// While a hold runs, game.step() is not called; the world keeps animating with the game frozen.
const holds = [];
let hold = null;
function enqueue(h) { holds.push({ wait: 0, ...h }); }
function skipHold() { if (hold) { hold.end?.(); hold = null; } }
function runHolds(dt) {
  if (!hold && holds.length) {
    holds[0].wait -= dt;
    if (holds[0].wait <= 0) { hold = holds.shift(); hold.t = 0; hold.start?.(); }
  }
  if (hold) {
    hold.t += dt;
    if (hold.update?.(dt) === false || hold.t >= hold.dur) { hold.end?.(); hold = null; }
  }
}

const _cp = new THREE.Vector3(), _cl = new THREE.Vector3();
function trackingHold(tr, out) {
  return {
    kind: 'drs', wait: 0.9, dur: 5.6,
    start() { S.tracking.show(tr); bc.letterbox(true); bc.showDRS(tr, out); },
    update(dt) { S.tracking.update(dt); },
    end() { S.tracking.hide(); bc.letterbox(false); bc.hideDRS(); },
    // high behind the bowler's arm, then easing down the pitch towards the stumps
    cam() {
      const k = Math.min(1, (this.t || 0) / 4.5), s = k * k * (3 - 2 * k);
      _cp.set(THREE.MathUtils.lerp(0.6, 1.9, s), THREE.MathUtils.lerp(4.2, 1.5, s), THREE.MathUtils.lerp(-26, -7.5, s));
      _cl.set(0, THREE.MathUtils.lerp(0.2, 0.35, s), THREE.MathUtils.lerp(-6, 0, s));
      return { pos: _cp, look: _cl, fov: THREE.MathUtils.lerp(34, 40, s), k: 4 };
    },
  };
}

// ---------------- events ----------------
// Gameplay calls game.emit(); we drain once per frame. For event types no gameplay code has emitted
// yet, equivalents are synthesised from state changes, so the presentation works on its own.
const seen = new Set();
const live = { speed: 0, speedN: 0 };
let ball = {};        // per-ball flags so boundary/result/decision don't double up
let lastDecision = null;
let fb = { state: 'menu', balls: 0, overRuns: 0, timing: null };
const localWagon = [];

function resetMatch() {
  holds.length = 0; skipHold();
  bc.hideOverStats(); bc.hideReview(); bc.hideDRS(); S.tracking.hide(); bc.letterbox(false);
  S.wear.clear(); presenter.trigger('reset');
  live.speed = 0; live.speedN = 0; localWagon.length = 0;
  fb = { state: 'menu', balls: 0, overRuns: 0, timing: null };
  ball = {};
}

// the batsman's timing error, measured when the swing starts (fallback for 'timing' events)
if (typeof game.swing === 'function') {
  const swing0 = game.swing;
  game.swing = function (...a) {
    if (this.state === 'play' && !this.batHit && !this.bat?.started && this.flightTime != null && this.bat?.timeToContact) {
      fb.timing = (this.t - (this.flightTime - this.bat.timeToContact())) * 1000;
    }
    return swing0.apply(this, a);
  };
}

function synthEvents() {
  const g = game, out = [], add = (type, d = {}) => { if (!seen.has(type)) out.push({ type, synthetic: true, ...d }); };
  if (fb.state === 'runup' && g.state === 'play' && g.del) {
    const v = g.del.v0 || { x: 0, y: 0, z: 0 };
    add('delivery', { speedKmh: g.del.speedKmh ?? Math.hypot(v.x, v.y, v.z) * 3.6, kind: g.del.spinner ? 'spin' : 'pace' });
  }
  if (fb.timing != null) {
    const ms = fb.timing; fb.timing = null;
    add('timing', { ms, verdict: Math.abs(ms) < 10 ? 'perfect' : ms < 0 ? 'early' : 'late' });
  }
  const done = (s) => s === 'result' || s === 'end';
  if (done(g.state) && !done(fb.state)) {
    const m = g.message || '';
    if (/\bSIX\b/.test(m)) add('boundary', { runs: 6 });
    else if (/\bFOUR\b/.test(m)) add('boundary', { runs: 4 });
    if (/WIDE/.test(m)) add('extra', { kind: 'wide', runs: 1 });
    if (/NO BALL/.test(m)) add('extra', { kind: 'noball', runs: 1 });
    add('result', { msg: m, wicket: /BOWLED|CAUGHT|LBW|RUN OUT|STUMPED/.test(m) && !/NOT OUT/.test(m) });
  }
  if (g.balls !== fb.balls) {
    if (g.balls > 0 && g.balls % 6 === 0) add('overEnd', { over: g.balls / 6, runs: g.runs - fb.overRuns });
    if (g.balls % 6 === 0) fb.overRuns = g.runs;
    fb.balls = g.balls;
  }
  fb.state = g.state;
  return out;
}

const stats = () => {
  const s = game.stats || {};
  return { wagon: s.wagon?.length ? s.wagon : localWagon, pitchMap: s.pitchMap || [], speeds: s.speeds || [] };
};

function handle(e) {
  const g = game;
  switch (e.type) {
    case 'delivery': {
      ball = { wagonLen: g.stats?.wagon?.length ?? 0 };
      lastDecision = null;
      if (Number.isFinite(e.speedKmh)) { live.speed = e.speedKmh; live.speedN++; }
      // the bowler's footmarks at the crease
      const lane = [[0.42, -19.02, 0.13, 0.3], [0.36, -19.62, 0.12, 0.3]];
      for (const [x, z, w, l] of lane) {
        const p = presenter.bowlerWorld({ x: x + (Math.random() - 0.5) * 0.08, y: 0, z: z + (Math.random() - 0.5) * 0.12 }, _cp);
        S.wear.add(p.x, p.z, w, l, (Math.random() - 0.5) * 0.4);
      }
      break;
    }
    case 'timing':
      bc.timingFlash(e.verdict, e.ms);
      break;
    case 'edge':
      if (!ball.groan) { ball.groan = true; sound.groan(); }
      break;
    case 'appeal':
      sound.appeal();
      presenter.trigger('appeal', { kind: e.kind });
      break;
    case 'decision':
      lastDecision = e;
      if (e.out) { presenter.trigger('signal', { sig: 'out' }); presenter.trigger('wicket', { how: e.how }); }
      if (e.tracking) enqueue(trackingHold(e.tracking, !!e.out));
      break;
    case 'review': {
      const upheld = e.upheld;
      enqueue({
        kind: 'review', wait: 0.4, dur: 3.2,
        start() { bc.showReview('DRS REVIEW', 'pending'); sound.crowdSwell(0.6, 3); },
        update() {
          if (this.t > 1.6 && !this.shown) {
            this.shown = true;
            const out = lastDecision?.out;
            const text = out == null ? (upheld ? 'DECISION UPHELD' : 'DECISION OVERTURNED') : out ? 'OUT' : 'NOT OUT';
            bc.showReview(text, out == null ? (upheld ? 'upheld' : 'overturned') : out ? 'out' : 'notout');
            if (out) sound.cheer(0.8); else sound.groan();
          }
        },
        end() { bc.hideReview(); },
      });
      break;
    }
    case 'dropped':
      sound.groan();
      break;
    case 'runout':
      break;
    case 'boundary':
      presenter.trigger('signal', { sig: e.runs >= 6 ? 'six' : 'four' });
      if (!ball.cheer) { ball.cheer = true; sound.cheer(e.runs >= 6 ? 1 : 0.6); }
      break;
    case 'extra': {
      const sig = { wide: 'wide', noball: 'noball', bye: 'bye', legbye: 'legbye' }[e.kind];
      if (sig) presenter.trigger('signal', { sig });
      ball.extraSaid = true;
      break;
    }
    case 'freeHit':
      bc.banner('FREE HIT', 'freehit');
      break;
    case 'overEnd':
      if (g.state === 'end') break;
      enqueue({
        kind: 'stats', wait: 1.3, dur: 4,
        start() { bc.showOverStats(g, { over: e.over, runs: e.runs, stats: stats() }); sound.applause(2); },
        end() { bc.hideOverStats(); },
      });
      break;
    case 'result': {
      const m = e.msg || g.message || '';
      const wicket = e.wicket ?? (/BOWLED|CAUGHT|LBW|RUN OUT|STUMPED/.test(m) && !/NOT OUT/.test(m));
      // crowd
      if (wicket) sound.cheer(1);
      else if (/\bSIX\b/.test(m) && !ball.cheer) sound.cheer(1);
      else if (/\bFOUR\b/.test(m) && !ball.cheer) sound.cheer(0.6);
      else if (/BEATEN/.test(m) && !ball.groan) sound.groan();
      ball.cheer = true;
      // wagon wheel fallback when no gameplay code fills it
      const runs = e.runs ?? 0;
      if (g.batHit && runs > 0 && (g.stats?.wagon?.length ?? 0) === (ball.wagonLen ?? 0)) localWagon.push({ x: g.ball.p.x, z: g.ball.p.z, runs });
      // the batsman's footmarks
      if (g.state !== 'menu' && g.body) {
        const b = g.body;
        S.wear.add(b.x + 0.25 + (Math.random() - 0.5) * 0.12, b.z - 0.55 + (Math.random() - 0.5) * 0.15, 0.13, 0.28, 1.2 + (Math.random() - 0.5) * 0.5);
        S.wear.add(b.x + 0.06 + (Math.random() - 0.5) * 0.06, b.z + 0.25, 0.12, 0.27, 1.5);
      }
      setBallAge(S, Number.isFinite(g.ballAge) ? g.ballAge * 6 : g.balls);
      break;
    }
  }
}

function processEvents() {
  const real = typeof game.drainEvents === 'function' ? game.drainEvents() : [];
  for (const e of real) seen.add(e.type);
  for (const e of [...real, ...synthEvents()]) {
    try { handle(e); } catch (err) { console.warn('event handler failed', e.type, err); }
  }
}

// dev harness: fakeEvent('decision', { out: true, tracking: {...} }) etc.
window.fakeEvent = (type, data = {}) => handle({ type, ...data });
window.fakeTracking = (out = true) => handle({
  type: 'decision', out, how: 'LBW', reason: 'test',
  tracking: { pitch: { x: 0.05, z: -5.4 }, impact: { x: 0.02, y: 0.38, z: -1.45 }, hitting: out, inLine: true, pitchedInLine: true,
    path: [{ x: 0.42, y: 2.07, z: -18.85 }, { x: 0.25, y: 1.1, z: -12 }, { x: 0.05, y: 0.036, z: -5.4 }, { x: 0.03, y: 0.3, z: -3 }, { x: 0.02, y: 0.38, z: -1.45 }, { x: 0.01, y: 0.42, z: -0.6 }, { x: 0.0, y: 0.45, z: 0 }] },
});

// ---------------- mesh sync ----------------
let brokenT = 0;

// ---- impact sounds: fire on the frame each event first appears ----
const was = { v: { x: 0, y: 0, z: 0 }, bounces: 0, batHit: false, padHit: false, stumps: false, taker: null, vy: 0, speed: 0 };
function playSounds() {
  const b = game.ball, active = game.state === 'play' || game.state === 'result';
  if (active) {
    if (b.bounces > was.bounces && Math.abs(was.vy) > 0.8) sound.groundHit(was.speed);
    // a puff of dust where it lands on the pitch
    if (b.bounces > was.bounces && Math.abs(was.vy) > 1.5 && Math.abs(b.p.x) < 1.6 && b.p.z > -21.5 && b.p.z < 1.5) dust.burst(b.p, was.v, game.pitch);
    if (game.batHit && !was.batHit) {
      const h = game.hitInfo || {};
      const edge = game.lastEdge?.kind ?? (h.edge ? 'outside' : null);
      const soft = /defence/.test(game.batterShot || '') || game.played?.dir === 'down';
      sound.batImpact({ exit: h.exitSpeed ?? 25, bat: h.batSpeed ?? 15, sweet: h.sweetOffset ?? 0, edge, soft });
      rig.kick?.({ power: Math.min(1, (h.exitSpeed ?? 20) / 40), sting: edge ? 0.6 : Math.min(1, Math.abs(h.sweetOffset ?? 0) / 0.2), soft });
    }
    if (game.padHit && !was.padHit) sound.padHit();
    if (game.stumpsBroken && !was.stumps) sound.stumpsHit();
    if (game.taker && !was.taker) sound.handsHit(game.taker.kind === 'catch' ? 0.9 : 0.45);
  }
  was.bounces = b.bounces; was.batHit = game.batHit; was.padHit = game.padHit;
  was.stumps = game.stumpsBroken; was.taker = game.taker;
  was.vy = b.v.y; was.speed = Math.hypot(b.v.x, b.v.y, b.v.z); was.v = { x: b.v.x, y: b.v.y, z: b.v.z };
}
let lastBounces = 0, markT = 9;

// ---- length guide: where the ball will pitch, glimpsed just as the bowler lets go ----
// It fades in over the last ~0.25 s of the run-up, holds briefly and is gone soon after the ball lands,
// so the batter gets a hint of the length but little time to use it.
const GUIDE_LEAD = 0.25;
let guideT = -1, guideDel = null;
function updateLengthGuide(dt) {
  const g = game, m = S.lengthGuide, u = m.material.uniforms.uOpacity, d = g.del;
  let target = 0;
  if (d && g.state === 'runup' && d.runup - g.t <= GUIDE_LEAD) {
    if (guideDel !== d) {
      guideDel = d; guideT = 0;
      // the pitching spot the delivery is aimed at (the release is solved to land there)
      const x = d.lineX ?? 0, z = -(d.length ?? 5);
      m.position.set(x, 0.011, z);
    }
    target = 1;
  } else if (d && guideDel === d && g.state === 'play' && !g.batHit) {
    guideT += dt;
    target = g.ball.bounces > 0 ? 0 : guideT < 0.12 ? 1 : 0.6;   // dims as the ball comes down
  }
  if (g.state !== 'runup' && g.state !== 'play') guideDel = null;
  const k = 1 - Math.exp(-(target > u.value ? 22 : 9) * dt);
  u.value += (target - u.value) * k;
  m.visible = u.value > 0.01;
}

function sync(dt) {
  presenter.preUpdate();
  anim.update(game, dt); // also places the bat (stance/backlift, then the exact physics pose)
  presenter.update(game, dt); // umpire signals, celebrations, runners, fielder actions
  playSounds();
  for (const c of S.people) c.avatar.drive();
  presenter.postDrive(game); // left-arm mirror / run-up lane

  // ball: in the bowler's hand during the run-up, otherwise the simulated position
  const bp = game.ball.p;
  if (game.state === 'runup') presenter.bowlerWorld(S.bowler.gripW.R, S.ball.position);
  else if (S.heldBall) S.ball.position.copy(S.heldBall); // caught or fielded: in the fielder's hands
  else S.ball.position.set(bp.x, bp.y, bp.z);
  S.ball.visible = game.state !== 'menu';
  // pitch marker: where the delivery bounced, fading out; it also leaves a scuff on the pitch
  const bn = game.ball.bounces;
  if (game.state === 'play' && !game.batHit && bn === 1 && lastBounces === 0) {
    S.pitchMark.position.set(bp.x, 0.013, bp.z); markT = 0;
    if (Math.abs(bp.x) < 1.5 && bp.z > -20 && bp.z < 0) S.wear.add(bp.x, bp.z, 0.08, 0.17, (Math.random() - 0.5) * 0.3);
  }
  lastBounces = game.state === 'runup' ? 0 : bn;
  markT += dt;
  S.pitchMark.material.opacity = game.state === 'runup' ? 0 : 0.75 * Math.max(0, 1 - markT / 1.6);
  // the ball: seam orientation, real spin, spin blur, motion streak (ball.js)
  const ballLive = (game.state === "play" || game.state === "result") && !S.heldBall && !hold;
  S.ballView.update({ dt, v: game.ball.v, w: game.ball.w, seamN: game.ball.seamN, camera: S.camera, moving: ballLive && !game.ball.stopped });
  S.ballShadows.update(S.ball.position, BALL_VIS_R * S.ballView.group.scale.x, ballShadowLights(S), S.ball.visible);
  updateLengthGuide(dt);
  dust.update(dt);

  // stumps: knocked back with flying bails when bowled
  const { stumps, bails } = S.stumps.userData;
  if (game.stumpsBroken) {
    brokenT += dt;
    const k = Math.min(1, brokenT * 6);
    stumps.forEach((s, i) => { s.rotation.x = 0.45 * k; s.rotation.z = (i - 1) * 0.18 * k; });
    bails.forEach((b, i) => {
      const t = Math.min(brokenT, 0.7);
      b.position.set((i ? 0.055 : -0.055) + (i ? 0.6 : -0.4) * t, 0.719 + 3.2 * t - 4.9 * t * t, 1.4 * t);
      b.rotation.set(t * 14, 0, Math.PI / 2 + t * 9);
    });
  } else if (brokenT) {
    brokenT = 0;
    stumps.forEach((s) => s.rotation.set(0, 0, 0));
    bails.forEach((b, i) => { b.position.set(i ? 0.055 : -0.055, 0.719, 0); b.rotation.set(0, 0, Math.PI / 2); });
  }
}

let acc = 0, last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const playing = game.state !== 'menu' && game.state !== 'end';
  if (playing && !hold) {
    acc += dt;
    while (acc >= DT) { game.step(DT); acc -= DT; }
  }
  processEvents();
  if (game.state === 'menu') { holds.length = 0; skipHold(); }
  runHolds(dt);
  sync(dt);
  rig.update(dt, game, hold?.cam ? () => hold.cam() : null);
  updateHUD(game);
  updateHUDExtras(game, live);
  post.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
