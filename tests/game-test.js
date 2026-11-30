import { Game, DT, CONTACT_Z, SHOTS } from '../js/game.js';
import { Bat } from '../js/bat.js';
import { stepBall } from '../js/physics.js';

// Seconds from pressing the arrow until the bat reaches the contact angle for that shot.
function timeToContact(cfg, dir, power) {
  const b = new Bat(); b.configure(cfg);
  b.aimAt({ x: 0, y: 0.5, z: CONTACT_Z }, 0, SHOTS[dir].block ? -2 : power ? 1 : -1, { x: 0, y: 0 });
  return b.timeToContact();
}

// A bot batsman: each ball it picks an arrow (and power half the time) and presses it with a
// gaussian timing error around the ideal moment.
const DIRS = ['left', 'up', 'right'];
for (const diff of ['easy','medium','hard']) {
  for (const sigma of [0.015, 0.03]) {
    const tally = {};
    let matches=0, wins=0, totalRuns=0, totalBalls=0;
    for (let m=0;m<6;m++){
      const g=new Game(); g.start({difficulty:diff,target:100,overs:10});
      let press=null, dir=null, power=false, prevState=null, steps=0;
      while(g.state!=='end' && steps++ < 2e7){
        if(g.state==='play' && prevState!=='play'){
          dir = Math.random() < 0.1 ? 'down' : DIRS[Math.floor(Math.random()*3)];
          power = Math.random() < 0.5;
          const c=g.ball.clone(); let t=0; while(c.p.z<CONTACT_Z){stepBall(c,DT);t+=DT;}
          press = t - timeToContact(g.cfg, dir, power) + gaussian()*sigma;
        }
        if(g.state==='play' && press!==null && g.t>=press){ g.play(dir, power); press=null; }
        if(g.state==='result' && prevState==='play') tally[g.message]=(tally[g.message]||0)+1;
        prevState=g.state;
        g.step(DT);
      }
      if(g.state==='end'){ const msg=g.message; tally[msg]=(tally[msg]||0)+1; }
      matches++; if(g.outcome==='won') wins++; totalRuns+=g.runs; totalBalls+=g.balls;
    }
    console.log(diff, 'timing sd', sigma*1000+'ms', 'wins', wins+'/'+matches, 'RR/over', (totalRuns/totalBalls*6).toFixed(1));
    console.log('  ', JSON.stringify(tally));
  }
}
function gaussian(){ let u=Math.random(),v=Math.random(); return Math.sqrt(-2*Math.log(u||1e-9))*Math.cos(2*Math.PI*v); }
