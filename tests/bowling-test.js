// Headless checks for v2 bowling: variations, pitch types, ball age, planner, game wiring.
import { Ball, stepBall, setPitch, setWind } from '../js/physics.js';
import {
  DIFFICULTY, makeDelivery, launchBall, SIM_DT, PACE_VARIATIONS, SPIN_VARIATIONS, ballCondition,
} from '../js/bowling.js';
import { BOWLERS, BowlingPlanner, bowlerInfo, isSpinner } from '../js/bowlers.js';
import { Pitch } from '../js/pitch.js';
import { Game, DT } from '../js/game.js';

let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const CONTACT_Z = -1.55;
const byName = (n) => BOWLERS.find((b) => b.name === n);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// Fly a delivery to the batsman; returns where it pitched and what it looks like at the bat.
// (a yorker pitches beyond the contact plane, so it is followed until just past its pitch spot)
function fly(d) {
  const b = launchBall(new Ball(), d);
  const endZ = Math.max(CONTACT_Z, -d.length + 0.3);
  let t = 0, pre = null;
  while (b.p.z < endZ && t < 2.5) {
    stepBall(b, SIM_DT); t += SIM_DT;
    if (!b.bounces) pre = { vx: b.v.x, vz: b.v.z };
  }
  return { b, t, fb: b.firstBounce, pre, speed: Math.hypot(b.v.x, b.v.y, b.v.z) };
}

setWind({ x: 0, z: 0 });

// 1. every variation gives a legal-looking delivery that reaches the batsman
{
  const cfg = DIFFICULTY.hard;
  const paceBowler = { ...byName('Rafe Calloway') }, spinBowler = byName('Ishan Velloor');
  setPitch(new Pitch('dry'));
  const all = [
    ...Object.keys(PACE_VARIATIONS).map((v) => [paceBowler, v]),
    ...Object.keys(SPIN_VARIATIONS).map((v) => [spinBowler, v]),
  ];
  for (const [bowler, variation] of all) {
    let worst = '';
    for (let i = 0; i < 6; i++) {
      const spin = isSpinner(bowler);
      const length = variation === 'yorker' ? 0.8 : variation === 'bouncer' ? 10 : spin ? 4.5 : 6;
      const d = makeDelivery(cfg, { bowler, plan: { variation, line: 0.15, length } });
      const r = fly(d);
      const pitchErr = r.fb ? Math.hypot(r.fb.x - d.lineX, r.fb.z + d.length) : 9;
      const ok = r.t < 2.5 && Math.abs(r.b.p.x) < 1.2 && r.b.p.y > 0 && r.b.p.y < 3.2
        && pitchErr < 0.12 && r.speed * 3.6 > 50 && d.variation === variation;
      if (!ok) worst = `t=${r.t.toFixed(2)} at bat x=${r.b.p.x.toFixed(2)} y=${r.b.p.y.toFixed(2)} pitchErr=${pitchErr.toFixed(2)}`;
    }
    check(!worst, `variation ${variation.padEnd(15)} reaches the batsman legally ${worst}`);
  }
}

// 2. release-to-bat speed loss for pace (default pitch) is in the 12-15% region
{
  setPitch(null);
  const loss = [];
  for (let i = 0; i < 60; i++) {
    const d = makeDelivery(DIFFICULTY.medium, { bowler: byName('Rafe Calloway'), plan: { variation: 'stock', line: 0.15, length: 3 + Math.random() * 5 } });
    loss.push(1 - fly(d).speed / d.speed);
  }
  const m = mean(loss);
  check(m > 0.11 && m < 0.16, `pace speed loss release->bat ${(m * 100).toFixed(1)}% (target 12-15%)`);
}

// 3. spin turns more on a dusty pitch than a flat one
function turnOn(type, variation = 'offbreak', wear = 0) {
  const p = new Pitch(type); p.wear = wear; p.refresh(); setPitch(p);
  const dev = [];
  for (let i = 0; i < 30; i++) {
    const d = makeDelivery(DIFFICULTY.hard, { bowler: byName('Ishan Velloor'), plan: { variation, line: 0.1, length: 4.5 } });
    const r = fly(d);
    dev.push((r.b.v.x / r.b.v.z - r.pre.vx / r.pre.vz) * 5); // sideways deviation over 5 m after pitching
  }
  return mean(dev);
}
{
  const flat = turnOn('flat'), dusty = turnOn('dusty'), worn = turnOn('dusty', 'offbreak', 1);
  console.log(`     off-break deviation over 5 m: flat ${flat.toFixed(2)} m, dusty ${dusty.toFixed(2)} m, worn dusty ${worn.toFixed(2)} m`);
  check(flat < -0.1, 'off-break turns into the right-hander (towards leg, -x) noticeably on a flat pitch');
  check(dusty < flat * 1.4, 'spin turns at least 40% more on dusty than flat');
  check(worn < dusty, 'a worn dusty pitch turns more than a fresh one');
  const doosra = turnOn('dusty', 'doosra'), arm = turnOn('dusty', 'armBall');
  check(doosra > 0.1, `doosra turns the other way (${doosra.toFixed(2)} m)`);
  check(Math.abs(arm) < 0.06, `arm ball goes straight on (${arm.toFixed(2)} m)`);
  // left-arm orthodox turns away from the right-hander
  const p = new Pitch('dusty'); setPitch(p);
  const d = makeDelivery(DIFFICULTY.hard, { bowler: byName('Noor Fazal'), plan: { variation: 'orthodox', line: 0.05, length: 4.5 } });
  const r = fly(d);
  check(r.b.v.x / r.b.v.z > r.pre.vx / r.pre.vz, 'left-arm orthodox turns away from the right-hander');
}

// 4. reverse swing: an old ball at pace swings the other way for the same grip
{
  setPitch(new Pitch('flat'));
  const cfg = DIFFICULTY.hard, bowler = byName('Rafe Calloway');
  const airSwing = (cond) => {
    const d = makeDelivery(cfg, { bowler, plan: { variation: 'outswinger', line: 0.15, length: 6 }, ball: cond, conditions: { cloud: 0.5, humidity: 0.5 } });
    const r = fly(d);
    return { d, dvx: r.pre.vx - d.v0.x }; // lateral speed gained in the air
  };
  const fresh = airSwing(ballCondition(0, 20)), old = airSwing(ballCondition(16, 20));
  check(fresh.d.swing > 0 && fresh.dvx > 0 && !fresh.d.reverse, `new-ball outswinger swings away (+x, dvx ${fresh.dvx.toFixed(2)})`);
  check(old.d.swing < 0 && old.dvx < 0 && old.d.reverse, `old-ball outswinger reverses (-x, dvx ${old.dvx.toFixed(2)})`);
  check(old.d.hardness < fresh.d.hardness, 'old ball is softer');
  check(ballCondition(31, 50).reverse && !ballCondition(25, 50).reverse, 'long format: reverse after 30 overs');
}

// 5. variable bounce shows up on a worn dusty pitch, almost never on a fresh flat one
{
  const count = (type, wear) => {
    const p = new Pitch(type); p.wear = wear; p.refresh(); setPitch(p);
    let n = 0;
    for (let i = 0; i < 300; i++) {
      const d = makeDelivery(DIFFICULTY.medium, { bowler: byName('Ishan Velloor'), plan: { variation: 'offbreak', line: 0.5, length: 4 }, pitch: p });
      if (d.bounceMul !== 1) n++;
    }
    return n;
  };
  const flat = count('flat', 0), dusty = count('dusty', 1);
  check(dusty > flat * 3 && dusty > 30, `variable bounce: fresh flat ${flat}/300, worn dusty rough ${dusty}/300`);
  const p = new Pitch('dusty'); setPitch(p);
  const low = makeDelivery(DIFFICULTY.medium, { bowler: byName('Kel Marchetti'), plan: { variation: 'stock', line: 0.1, length: 6 } });
  const high = { ...low };
  low.bounceMul = 0.45; high.bounceMul = 1.4;
  check(fly(low).b.p.y < fly(high).b.p.y - 0.3, 'a shooter arrives much lower than one that jumps off a length');
}

// 6. planner: no bowler bowls consecutive overs; plans follow patterns on hard
{
  for (const level of ['easy', 'medium', 'hard']) {
    const pl = new BowlingPlanner(DIFFICULTY[level], level);
    let repeat = 0, prev = null;
    const pitch = new Pitch('dusty');
    for (let o = 0; o < 300; o++) {
      const b = pl.startOver(o, { pitch, ball: ballCondition(o, 20) });
      if (b === prev) repeat++;
      prev = b;
      if (level === 'easy') check.easySpin = (check.easySpin || 0) + (isSpinner(b) ? 1 : 0);
    }
    check(repeat === 0, `${level}: no bowler bowls two overs in a row (300 overs)`);
  }
  check(!check.easySpin, 'easy: no spinners');
  const pl = new BowlingPlanner(DIFFICULTY.hard, 'hard');
  pl.startOver(0, {});
  pl.bowler = byName('Rafe Calloway');
  let yorkers = 0, changed = 0;
  for (let i = 0; i < 100; i++) {
    pl.pending = { variation: 'bouncer', line: 0.1, length: 10 };
    pl.observe({ runs: 0, msg: 'NO RUN' });
    if (pl.plan({}).variation === 'yorker') yorkers++;
    pl.pending = { variation: 'stock', line: 0.2, length: 5.5 };
    pl.observe({ runs: 4, msg: 'FOUR' });
    const p = pl.plan({});
    if (p.length > 7 || p.length < 2) changed++;
  }
  check(yorkers > 70, `hard: bouncer is followed by a yorker ${yorkers}/100`);
  check(changed > 70, `hard: length changes after a boundary ${changed}/100`);
  const sp = new BowlingPlanner(DIFFICULTY.hard, 'hard');
  sp.startOver(0, {}); sp.bowler = byName('Bram Hollis');
  let up = 0, fired = 0;
  for (let i = 0; i < 100; i++) {
    sp.memory.clear();
    for (let k = 0; k < 2; k++) { sp.pending = { variation: 'legbreak', line: 0.1, length: 4.5 }; sp.observe({ runs: 0, msg: 'NO RUN' }); }
    if (sp.plan({}).flight > 0) up++;
    sp.observe({ runs: 6, msg: 'SIX' });
    if (sp.plan({}).flight < 0) fired++;
  }
  check(up > 70 && fired > 70, `hard spinner: tosses it up after dots ${up}/100, fires it in when hit ${fired}/100`);
  const ep = new BowlingPlanner(DIFFICULTY.easy, 'easy');
  ep.startOver(0, {});
  const intents = {};
  for (let i = 0; i < 200; i++) { const p = ep.plan({}); intents[p.intent] = (intents[p.intent] || 0) + 1; ep.observe({ runs: 1 }); }
  check((intents.random || 0) > 150, `easy: mostly unplanned (${JSON.stringify(intents)})`);
}

// 7. release points: right-arm over matches the animation; left-arm / round the wicket mirror
{
  const ra = bowlerInfo(byName('Rafe Calloway')), la = bowlerInfo(byName('Dario Venn'));
  const off = bowlerInfo(byName('Ishan Velloor')), round = bowlerInfo(byName('Kel Marchetti'));
  check(Math.abs(ra.release.x - 0.36) < 1e-9 && ra.release.z === -18.85 && Math.abs(off.release.x - 0.2) < 1e-9, 'right-arm over release matches anim (0.36 pace / 0.2 spin)');
  check(Math.abs(la.release.x + 0.36) < 1e-9 && la.mirror, 'left-arm over mirrors x');
  check(round.release.x < -0.6 && round.runupX < 0, 'right-arm round the wicket releases wide on the other side');
}

// 8. game wiring: pitch, conditions, bowlerInfo, delivery events, stats
{
  const g = new Game();
  const events = [];
  g.emit = (type, data) => events.push({ type, ...data });
  g.stats = { wagon: [], pitchMap: [], speeds: [] };
  g.start({ difficulty: 'hard', target: 500, overs: 5 });
  check(g.pitch && g.pitch.name && g.conditions && g.conditions.wind && g.conditions.cloud >= 0, 'game.pitch and game.conditions set');
  const overs = [];
  let steps = 0;
  while (g.state !== 'end' && steps++ < 3e6) {
    if (g.state === 'runup' && g.t === 0) overs[Math.floor(g.balls / 6)] = g.bowlerInfo.name;
    g.step(DT);
  }
  const deliveries = events.filter((e) => e.type === 'delivery');
  check(deliveries.length >= Math.max(1, g.balls) && deliveries.every((e) => e.bowler && e.kind && e.speedKmh > 50 && e.variation && e.pitch), `delivery events emitted (${deliveries.length})`);
  check(g.stats.speeds.length === deliveries.length && g.stats.pitchMap.length === deliveries.length, 'stats.speeds / stats.pitchMap filled per delivery');
  check(overs.every((n, i) => i === 0 || n !== overs[i - 1]), `game: bowlers rotate per over (${overs.join(', ')})`);
  check(Math.abs(g.ballAge - g.balls / 6) < 0.5 && g.ballAge > 0 && g.pitch.wear > 0, `ball age ${g.ballAge.toFixed(1)} overs, pitch wear ${g.pitch.wear.toFixed(2)}`);
  const vars = new Set(deliveries.map((e) => e.variation));
  console.log('     variations seen:', [...vars].join(', '));
}

setPitch(null);
if (fails) { console.log(`${fails} bowling check(s) failed`); process.exit(1); }
console.log('bowling tests passed');
