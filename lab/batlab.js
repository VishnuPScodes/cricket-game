// DEV harness for the batter's shot animations: replays one shot without a real ball.
// In the browser console (game page):
//   batLab('cover drive')                 play it on a loop in slow motion (speed 0.25)
//   batLab('pull', 'back', { speed: 1 })  force the footwork, real speed
//   batLab('sweep', null, { loft: true, edge: true })  lofted variant, flinch after an edge
//   batLab.key('contact')                 freeze on a key frame: stance|trigger|top|contact|finish|relax
//   batLab.at(1.2)                        freeze at a lab time (s; release is at 0.6)
//   batLab.view('side'|'front'|'leg'|'back'|'top')   camera presets (window.camOverride)
//   batLab.play(speed) / batLab.stop()
// It freezes the game (game.step is replaced while the lab runs) and rebuilds the whole state
// (feet, bat swing, ball) from scratch at the lab time, so scrubbing backwards works.
// Shots the physics does not know yet get a stand-in bat path (FAKE) here only.
import { SHOT_DEFS, shotDef, PHI_BACK } from '../js/bat.js';

window.batLab?.stop?.();   // re-importing the module: stop the previous instance
document.getElementById('batlabSheet')?.remove();

const DT = 1 / 500;
const REL = 0.6;          // lab time of the release
const RUNUP = 2.4;

// Stand-in swing paths for shots bat.js does not define yet (guesses, harness only).
const DRV = { roll: 0, tilt: 0, phiT: -0.12, faceT: -0.14, drive: 1, grip: 1, loft: { phiT: 0.3, faceT: 0.32 } };
const HOR = { phiT: 0, faceT: 0, drive: 1, grip: 1, yawK: 0.5, pMinY: 0.5, loft: { tilt: 0.32 } };
export const FAKE = {
  'inside-out': { ...DRV, yaw: -0.75, padGap: 0.5, y: [0.05, 0.85], x: [-0.4, 0.2], loft: { phiT: 0.32, faceT: 0.36 } },
  'upper cut': { ...HOR, yaw: -1.2, roll: -1.35, tilt: 0.55, y: [1.1, 1.8], x: [0.2, 0.9], foot: 'back', loft: null },
  'slog sweep': { ...HOR, yaw: 1.25, roll: 1.25, tilt: 0.3, y: [0.12, 0.8], x: [-0.5, 0.55], pMinY: 0.45, foot: 'front', loft: null },
  'reverse sweep': { ...HOR, yaw: -1.1, roll: -1.2, tilt: -0.05, y: [0.12, 0.7], x: [-0.3, 0.6], pMinY: 0.45, foot: 'front', loft: null },
  scoop: { ...HOR, yaw: 0.25, roll: 1.45, tilt: 1.05, drive: 0.45, y: [0.2, 0.9], x: [-0.3, 0.3], pMinY: 0.45, foot: 'front', loft: null },
};
// Where the ball is met (contact-plane x, y) and the default footwork for each shot.
const SETUP = {
  'straight drive': [0.05, 0.35, 'front'], 'cover drive': [0.35, 0.35, 'front'], 'on drive': [-0.1, 0.35, 'front'],
  'inside-out': [-0.05, 0.35, 'front'], 'leg glance': [-0.25, 0.6, 'front'], 'forward defence': [0.1, 0.4, 'front'],
  'back defence': [0.1, 0.85, 'back'], 'square cut': [0.5, 0.8, 'back'], 'late cut': [0.45, 0.6, 'back'],
  'upper cut': [0.5, 1.4, 'back'], pull: [0.05, 1.0, 'back'], hook: [0.0, 1.5, 'back'],
  sweep: [0.1, 0.4, 'front'], 'slog sweep': [0.05, 0.45, 'front'], 'reverse sweep': [0.3, 0.4, 'front'],
  scoop: [0.0, 0.55, 'front'], leave: [0.45, 0.9, 'front'],
};
// where the ball goes after contact (world direction), for the head tracking
const OUT = (name, def) => {
  if (name === 'scoop') return [0.05, 0.6, 0.8];
  if (name === 'late cut') return [0.55, 0.05, 0.55];
  if (name === 'upper cut') return [0.6, 0.6, 0.25];
  const y = def?.yaw || 0;
  return [-Math.sin(y), def?.lofted ? 0.45 : 0.05, -Math.cos(y)];
};
// camera presets, relative to the batter's body root (game.body) so they follow the footwork
const VIEWS = {
  side: { pos: [4.0, 1.1, -0.25], look: [0.1, 0.85, -0.25] },     // from point (off side)
  leg: { pos: [-4.0, 1.1, -0.25], look: [0.1, 0.85, -0.25] },     // from square leg
  front: { pos: [0.15, 1.2, -5.4], look: [0.1, 0.85, -0.2] },     // from the bowler's end
  back: { pos: [-0.2, 1.5, 4.2], look: [0.1, 0.85, -0.2] },       // from behind the keeper
  top: { pos: [0.1, 5.0, -0.2], look: [0.1, 0, -0.21] },
  gully: { pos: [3.0, 1.4, 2.4], look: [0.1, 0.85, -0.2] },
  cover: { pos: [3.0, 1.3, -3.2], look: [0.1, 0.85, -0.2] },
  midwicket: { pos: [-3.0, 1.3, -3.2], look: [0.1, 0.85, -0.2] },
};
const viewAt = (v) => {
  const b = window.game.body, o = VIEWS[v] || v;
  if (o.abs) return o;
  return { pos: [o.pos[0] + b.x, o.pos[1], o.pos[2] + b.z], look: [o.look[0] + b.x, o.look[1], o.look[2] + b.z] };
};

const L = { view: 'side', on: false, tau: 0, speed: 0.25, loop: true, frozen: false, step0: null, o: {} };

function plan(shot, foot, o) {
  const g = window.game;
  const known = SHOT_DEFS[shot];
  const fake = FAKE[shot];
  const leave = shot === 'leave';
  let def = leave ? null : known ? shotDef(shot, !!o.loft) : fake ? (o.loft && fake.loft ? { ...fake, ...fake.loft, name: shot, lofted: true } : { ...fake, name: shot, lofted: false }) : null;
  if (!leave && !def) throw new Error('unknown shot ' + shot);
  const su = SETUP[shot] || [0.1, 0.5, 'front'];
  const c = { x: o.contact?.x ?? su[0], y: o.contact?.y ?? su[1] };
  let mode = foot || def?.foot || su[2];
  if (o.down) mode = 'down';
  const cz = g.contactZ(mode);
  const tc = o.tc ?? 0.55;                                   // release -> contact (s)
  const ttc = def ? g.bat.timeToContact(def.phiT, def.drive) : 0.2;
  return { shot, def, c: { ...c, z: cz }, mode, cz, tc, tSw: tc - ttc, leave, out: OUT(shot, def) };
}

// Rebuild the game state at lab time tau.
function apply(tau) {
  const g = window.game, P = L.plan, bat = g.bat;
  L.tau = tau;
  if (!g.del) g.del = { runup: RUNUP, spinner: false, length: 6, lineX: 0.1, speedKmh: 140 };
  g.del.runup = RUNUP; g.del.spinner = false; g.del.length = 6; g.del.lineX = P.c.x;
  g.runners = null; g.message = ''; g.batHit = false;
  g.resetBatting();
  bat.reset();
  if (P.def) bat.aimAt(P.c, P.def.yaw, P.def, { x: 0, y: 0 });
  else bat.aimAt(P.c, 0, -1, { x: 0, y: 0 });
  bat.P = { ...bat.Pt };
  const t = tau - REL;
  if (t < 0) {
    g.state = 'runup'; g.t = RUNUP + t;
    g.ball.p = { x: 0.3, y: 2, z: -19 }; g.ball.v = { x: 0, y: 0, z: 0 };
    return;
  }
  g.state = 'play';   // (kept in 'play' so the animator's clock follows the lab time)
  // as in the game: auto footwork from the release, the shot (and its footwork) chosen with the swing
  if (P.def && t >= P.tSw) g.batterShot = P.shot;
  g.setFoot(P.mode, P.c, P.cz, null);
  g.batterFoot.committed = false;
  let tt = 0, set = false;
  for (; tt < t; tt += DT) {
    if (!set && tt >= P.tSw && P.def) { set = true; g.setFoot(P.mode, P.c, P.cz, P.def); g.batterFoot.committed = true; }
    g.t = tt; g.stepFeet(DT);
  }
  g.t = t;
  if (P.leave && t >= P.tSw) { g.leaving = true; bat.leaving = true; g.batterShot = 'leave'; }
  if (P.def && t >= P.tSw) {
    bat.start(0, 0);
    for (let s = P.tSw; s < t; s += DT) bat.update(DT);
  }
  // ball: release -> pitch -> contact, then away in the shot direction
  const r = { x: 0.36, y: 2.2, z: -18.85 }, pz = -6, c = P.c;
  if (t < P.tc || P.leave) {
    const u = t / P.tc;
    const pitchU = (pz - r.z) / (c.z - r.z);
    if (u < pitchU) {
      const k = u / pitchU;
      g.ball.p = { x: r.x + (c.x - r.x) * u, y: r.y * (1 - k), z: r.z + (c.z - r.z) * u };
    } else {
      const k = (u - pitchU) / (1 - pitchU);
      g.ball.p = { x: r.x + (c.x - r.x) * u, y: c.y * Math.sin(k * Math.PI / 2), z: r.z + (c.z - r.z) * u };
    }
    g.ball.v = { x: 0, y: 0, z: 30 };
    g.ball.bounces = u > pitchU ? 1 : 0;
  } else {
    const s = (t - P.tc) * 25, d = P.out;
    g.batHit = true;
    g.ball.p = { x: c.x + d[0] * s, y: Math.max(0.04, c.y + d[1] * s - 4.9 * (t - P.tc) ** 2), z: c.z + d[2] * s };
    g.ball.v = { x: d[0] * 25, y: d[1] * 25, z: d[2] * 25 };
    if (L.o.edge) g.lastEdge = { kind: 'outside', thick: false };
  }
  if (L.o.miss && t >= P.tc) { g.batHit = false; g.timingDone = true; g.lastTiming = { ms: 40, verdict: 'missed' }; }
  if (L.o.edge && t >= P.tc) g.lastEdge = { kind: 'outside', thick: false };
}

function tick() {
  if (!L.on) return;
  if (!L.frozen) {
    L.tau += (1 / 60) * L.speed;
    const end = REL + L.plan.tc + (L.o.relax ? 3.2 : 1.6);
    if (L.tau > end) L.tau = L.loop ? 0 : end;
  }
  apply(L.tau);
  if (L.view && L.follow !== false) window.camOverride = viewAt(L.view);
}

export function batLab(shot = 'cover drive', foot = null, o = {}) {
  const g = window.game;
  if (!L.step0) {
    L.step0 = g.step;
    g.step = function () { /* frozen by batLab */ };
    const loop = () => { tick(); L.raf = requestAnimationFrame(loop); };
    L.raf = requestAnimationFrame(loop);
    document.getElementById('menu')?.classList.add('hidden');
  }
  L.on = true; L.o = o; L.speed = o.speed ?? 0.25; L.loop = o.loop ?? true; L.frozen = false;
  L.plan = plan(shot, foot, o);
  L.tau = 0;
  if (o.view) L.view = o.view;
  apply(0);
  return { shot, foot: L.plan.mode, tSwing: +(REL + L.plan.tSw).toFixed(3), contact: +(REL + L.plan.tc).toFixed(3), keys: batLab.keys() };
}
batLab.keys = () => {
  const P = L.plan;
  return { stance: 0.05, trigger: REL - 0.05, top: REL + Math.max(0.1, P.tSw - 0.02), contact: REL + P.tc, finish: REL + P.tc + 0.6, relax: REL + P.tc + 2.6 };
};
batLab.at = (tau) => { L.frozen = true; L.tau = tau; apply(tau); return tau; };
batLab.key = (k) => batLab.at(batLab.keys()[k]);
batLab.play = (speed = L.speed) => { L.frozen = false; L.speed = speed; };
batLab.view = (v) => { L.view = v; window.camOverride = viewAt(v); return window.camOverride; };  // name or { pos, look } (add abs: true for world coords)
batLab.stop = () => {
  const g = window.game;
  if (!L.on && !L.step0) return;
  L.on = false; cancelAnimationFrame(L.raf);
  if (L.step0) { g.step = L.step0; L.step0 = null; }
  window.camOverride = null; g.state = 'menu';
  document.getElementById('menu')?.classList.remove('hidden');
};
// Contact sheet: key frames x camera views rendered into one overlay (click it to close).
//   await batLab.sheet('cover drive', { keys: ['stance','top','contact','finish'], views: ['side','front'] })
// Several shots: await batLab.sheet(['pull','hook'], { keys: ['contact','finish'], views: ['side'] })
batLab.sheet = async (shots, o = {}) => {
  const THREE = await import('three');
  const list = Array.isArray(shots) ? shots : [shots];
  const keys = o.keys || ['stance', 'top', 'contact', 'finish'];
  const views = o.views || ['side', 'front'];
  const cols = keys.length * views.length, rows = list.length;
  // tiles sized so the whole sheet fits the window (one screenshot)
  const S = Math.floor(Math.min(innerWidth / cols, innerHeight / rows));
  const W = o.w || S, H = o.h || S;
  if (!L.r) {
    L.r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    L.r.shadowMap.enabled = true;
    L.cam = new THREE.PerspectiveCamera(32, 1, 0.05, 500);
  }
  L.r.setPixelRatio(1); L.r.setSize(W, H); L.cam.aspect = W / H; L.cam.fov = o.fov || 30; L.cam.updateProjectionMatrix();
  let cv = document.getElementById('batlabSheet');
  if (!cv) {
    cv = document.createElement('canvas'); cv.id = 'batlabSheet';
    cv.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;background:#222';
    cv.onclick = () => cv.remove();
    document.body.appendChild(cv);
  }
  cv.width = cols * W; cv.height = rows * H;
  const cx = cv.getContext('2d');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let row = 0; row < rows; row++) {
    const shot = list[row];
    batLab(shot, o.foot ?? null, { ...o, speed: 0 });
    let col = 0;
    for (const v of views) {
      for (const kk of keys) {
        batLab.at(typeof kk === 'number' ? kk : batLab.keys()[kk]);
        await wait(o.settle ?? 250);
        const vw = viewAt(v);
        L.cam.position.set(...vw.pos); L.cam.lookAt(...vw.look);
        L.r.render(window.S.scene, L.cam);
        cx.drawImage(L.r.domElement, col * W, row * H, W, H);
        cx.fillStyle = '#fff'; cx.font = '12px sans-serif';
        cx.fillText(`${shot} | ${kk} | ${typeof v === 'string' ? v : ''}`, col * W + 4, row * H + 13);
        cx.strokeStyle = '#000'; cx.strokeRect(col * W, row * H, W, H);
        col++;
      }
    }
  }
  return `${cols}x${rows}`;
};
batLab.FAKE = FAKE;
window.batLab = batLab;
