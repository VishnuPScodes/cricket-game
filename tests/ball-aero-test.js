// Ball aerodynamics and seam-on-pitch checks: C_S curves, conventional vs reverse swing, seam
// stability and wobble, seam vs leather landings, release-to-bat speed loss.
import {
  Ball, stepBall, setPitch, setWind, seamSwingCoeff, seamAngleFactor, contrastCoeff, dragCoeff, BALL_R,
} from '../js/physics.js';
import { DIFFICULTY, makeDelivery, launchBall, SIM_DT, ballCondition } from '../js/bowling.js';
import { BOWLERS } from '../js/bowlers.js';

// deterministic
let seed = 4242;
Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const DEG = Math.PI / 180;
const byName = (n) => BOWLERS.find((b) => b.name === n);
setPitch(null);
setWind({ x: 0, z: 0 });

// 1. C_S vs speed at the optimum seam angle (20 deg)
{
  const old = ballCondition(16, 20);
  console.log('     C_S at 20 deg seam angle (+ = towards the seam: conventional, - = reverse); C_D');
  console.log('     m/s  km/h   new     old    old+contrast   C_D new  C_D old');
  for (const v of [15, 20, 25, 28, 30, 32, 34, 36, 38, 40, 42, 44]) {
    const cn = seamSwingCoeff(v, 0) * seamAngleFactor(20 * DEG);
    const co = seamSwingCoeff(v, 1) * seamAngleFactor(20 * DEG);
    const cc = co - contrastCoeff(v, old.contrast); // conventional grip: shiny side opposite the seam
    console.log(`     ${String(v).padStart(3)}  ${String(Math.round(v * 3.6)).padStart(4)}  ${cn.toFixed(3).padStart(6)}  ${co.toFixed(3).padStart(6)}  ${cc.toFixed(3).padStart(10)}      ${dragCoeff(v, 0).toFixed(3)}    ${dragCoeff(v, 1).toFixed(3)}`);
  }
  const peakNew = Math.max(...Array.from({ length: 41 }, (_, i) => seamSwingCoeff(15 + i * 0.75, 0)));
  check(peakNew > 0.25 && peakNew < 0.35, `new-ball peak C_S ${peakNew.toFixed(2)} (~0.3)`);
  check(seamSwingCoeff(31, 0) > seamSwingCoeff(38, 0) && seamSwingCoeff(38, 0) > seamSwingCoeff(42, 0), 'new ball: C_S peaks near 30-32 m/s and collapses above');
  check(seamSwingCoeff(38, 0) > 0 && seamSwingCoeff(38, 1) < 0, 'at 38 m/s a new ball swings conventionally, an old one reverses');
  check(seamAngleFactor(20 * DEG) > seamAngleFactor(8 * DEG) && seamAngleFactor(20 * DEG) > seamAngleFactor(40 * DEG), 'side force peaks near a 20 deg seam angle');
  check(dragCoeff(20) > 0.4 && dragCoeff(36) < 0.33 && dragCoeff(36, 1) < dragCoeff(36, 0), 'C_D ~0.45 subcritical, ~0.3 after the drag crisis, lower for a rough ball');
}

// Fly a delivery to the batter (contact plane z = -1.55); lateral = x at the bat minus the straight
// line of the release direction.
function fly(d) {
  const b = launchBall(new Ball(), d);
  let t = 0, pre = null, maxSeam = 0;
  const n0 = { ...b.seamN };
  while (b.p.z < -1.55 && t < 3) {
    stepBall(b, SIM_DT); t += SIM_DT;
    if (!b.bounces) {
      pre = { x: b.p.x, z: b.p.z, vx: b.v.x, vz: b.v.z };
      const c = n0.x * b.seamN.x + n0.y * b.seamN.y + n0.z * b.seamN.z;
      maxSeam = Math.max(maxSeam, Math.acos(Math.min(1, Math.abs(c))) / DEG);
    }
  }
  const straight = (z) => d.p0.x + (d.v0.x / d.v0.z) * (z - d.p0.z);
  return {
    b, t, maxSeam,
    swingAtBounce: pre.x - straight(pre.z),
    lateral: b.p.x - straight(b.p.z),
    postDev: (b.v.x / b.v.z - pre.vx / pre.vz) * 5,  // deviation off the pitch over 5 m
    speedLoss: 1 - Math.hypot(b.v.x, b.v.y, b.v.z) / d.speed,
  };
}
const bowl = (variation, { level = 'hard', age = 0, bowler = 'Rafe Calloway', length = 6, n = 60 } = {}) =>
  Array.from({ length: n }, () => {
    const d = makeDelivery(DIFFICULTY[level], { bowler: byName(bowler), plan: { variation, line: 0.15, length }, ball: ballCondition(age, 20) });
    return { d, ...fly(d) };
  });

// 2. swing amounts for typical deliveries
{
  const out = bowl('outswinger'), inn = bowl('inswinger'), rev = bowl('outswinger', { age: 16 });
  const med = bowl('outswinger', { level: 'medium' });
  const row = (name, r) => console.log(`     ${name.padEnd(28)} ${mean(r.map((x) => x.d.speedKmh)).toFixed(0)} km/h  in the air to pitching ${mean(r.map((x) => x.swingAtBounce)).toFixed(2)} m, release to bat ${mean(r.map((x) => x.lateral)).toFixed(2)} m`);
  row('outswinger (hard, new ball)', out); row('outswinger (medium, new ball)', med);
  row('inswinger (hard, new ball)', inn); row('outswinger grip, old ball', rev);
  const lo = mean(out.map((x) => x.lateral)), li = mean(inn.map((x) => x.lateral)), lr = mean(rev.map((x) => x.lateral));
  check(lo > 0.25 && lo < 0.8, `new-ball outswinger moves away ${lo.toFixed(2)} m release to bat (0.3-0.8)`);
  check(li < -0.25 && li > -0.8, `new-ball inswinger moves in ${li.toFixed(2)} m`);
  check(lr < -0.3 && Math.abs(lr) >= Math.abs(lo) * 0.9 && rev.every((x) => x.d.reverse), `old ball at pace reverses: outswinger grip comes in ${lr.toFixed(2)} m`);
  check(mean(med.map((x) => x.lateral)) > lo, 'a medium-pacer (nearer the 30-32 m/s peak) swings the new ball more than an express');

  // 3. the seam stays steady with a low wobble; a wobble seam precesses
  const wob = bowl('wobbleSeam');
  const steady = Math.max(...out.map((x) => x.maxSeam)), wobMax = mean(wob.map((x) => x.maxSeam));
  check(steady < 12, `seam-up: seam orientation stays within ${steady.toFixed(1)} deg in flight`);
  check(wobMax > 30, `wobble seam precesses (mean max excursion ${wobMax.toFixed(0)} deg)`);

  // 4. wobble seam: less net swing than a seam-up outswinger, more movement off the pitch than a
  //    seam-up delivery
  const stock = bowl('stock', { n: 150 }), wob2 = bowl('wobbleSeam', { n: 150 });
  const swOut = mean(out.map((x) => Math.abs(x.swingAtBounce))), swWob = mean(wob2.map((x) => Math.abs(x.swingAtBounce)));
  const dvStock = mean(stock.map((x) => Math.abs(x.postDev))), dvWob = mean(wob2.map((x) => Math.abs(x.postDev)));
  console.log(`     |swing in the air|: outswinger ${swOut.toFixed(2)} m, wobble seam ${swWob.toFixed(2)} m; |off the pitch over 5 m|: seam-up ${dvStock.toFixed(3)} m, wobble ${dvWob.toFixed(3)} m`);
  check(swWob < swOut * 0.5, 'wobble seam swings much less in the air');
  check(dvWob > dvStock * 1.1, 'wobble seam deviates more off the pitch than a seam-up delivery');

  // 6. speed loss release -> bat for stock pace
  const loss = mean(bowl('stock', { level: 'medium', length: 5, n: 80 }).map((x) => x.speedLoss));
  check(loss > 0.12 && loss < 0.15, `pace speed loss release->bat ${(loss * 100).toFixed(1)}% (12-15%)`);
}

// 5. a seam landing deviates more than a leather landing (and the leather one skids on faster)
{
  const land = (seamOnContact) => {
    const res = [];
    for (let i = 0; i < 200; i++) {
      const b = new Ball();
      b.p = { x: 0, y: BALL_R + 1e-4, z: -6 };
      b.v = { x: 0, y: -7, z: 33 };
      const ang = (Math.random() - 0.5) * 20 * DEG;              // seam angle at impact
      const tilt = seamOnContact ? (Math.random() - 0.5) * 6 * DEG : (50 + Math.random() * 30) * DEG;
      b.seamN = { x: Math.cos(ang) * Math.cos(tilt), y: Math.sin(tilt), z: -Math.sin(ang) * Math.cos(tilt) };
      b.w = { x: -60, y: 0, z: 0 };
      b.pitchRand = Math.sqrt(-2 * Math.log(Math.random() || 1e-9)) * Math.cos(2 * Math.PI * Math.random());
      stepBall(b, SIM_DT);
      res.push({ dev: Math.abs(Math.atan2(b.v.x, b.v.z)) / DEG, speed: Math.hypot(b.v.x, b.v.z), onSeam: b.seamHit.onSeam });
    }
    return { dev: mean(res.map((r) => r.dev)), speed: mean(res.map((r) => r.speed)), onSeam: mean(res.map((r) => r.onSeam)) };
  };
  const s = land(true), l = land(false);
  console.log(`     seam landing: |deviation| ${s.dev.toFixed(2)} deg, ${s.speed.toFixed(2)} m/s on (seam contact ${s.onSeam.toFixed(2)}); leather: ${l.dev.toFixed(2)} deg, ${l.speed.toFixed(2)} m/s (contact ${l.onSeam.toFixed(2)})`);
  check(s.dev > l.dev * 3, 'landing on the seam deviates much more than landing on the leather');
  check(l.speed > s.speed, 'off the leather it skids on and keeps more pace');
}

if (fails) { console.log(`${fails} ball aero check(s) failed`); process.exit(1); }
console.log('ball aero tests passed');
