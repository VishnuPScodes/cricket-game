// Lower-third commentary captions: a short original line per game event.
// commentaryFor(ev, game) -> string | null. {B} = bowler name, {S} = striker name (fallbacks used if absent).

const LINES = {
  four: [
    'Pierced the gap beautifully, and that races away for four.',
    'No need to run for that one. Four runs.',
    'Timed like a dream, the fielder had no chance. FOUR.',
    'Threaded between two of them and into the rope.',
    'That is a cracking shot from {S}, all along the carpet for four.',
    'Short of a length and punished. Boundary.',
  ],
  six: [
    'That has gone a long, long way. SIX!',
    'Into the crowd! A huge hit from {S}.',
    'Cleared the rope with plenty to spare.',
    'Picked the length early and launched it. Maximum!',
    'Up, up and gone. Somebody in the stands has a souvenir.',
    '{B} can only watch that one sail over the boundary.',
  ],
  bowled: [
    'Bowled him! The stumps are in a mess.',
    'Straight through the gate. Timber!',
    'Clean bowled, and {B} is off celebrating.',
    'Missed it completely and the off stump is cartwheeling.',
    'That was too good. Bowled.',
  ],
  caught: [
    'In the air... and taken! Caught.',
    'Straight down the fielder\'s throat. Gone.',
    'Safe hands, no mistake there. {S} has to go.',
    'Went for the big one and found the fielder instead.',
    'Held, and that is a big wicket for {B}.',
  ],
  lbw: [
    'Rapped on the pads, and the finger goes up. LBW.',
    'Trapped in front! That looked plumb.',
    'Struck on the knee roll, dead in line. Out.',
    'Pinned on the crease and the umpire agrees. Leg before.',
  ],
  runout: [
    'A direct hit, and that is a run out!',
    'Terrible mix-up there, and one of them has to go.',
    'Short of the crease by a distance. Run out.',
    'Never a run, and the fielder makes them pay.',
  ],
  stumped: [
    'Down the track, beaten, and the keeper whips off the bails. Stumped.',
    'Lightning work behind the stumps! Stumped.',
    'Dragged out of the crease and the keeper does the rest.',
    'Lost the back foot, and that is stumped.',
  ],
  dropped: [
    'Oh, that\'s been put down! A big let-off.',
    'Dropped! It went straight in and straight out.',
    'A real chance goes begging there.',
    'Hands like a sieve on that occasion. Dropped.',
    '{S} survives. The fielder will want that one back.',
  ],
  edgeOutside: [
    'Thick outside edge, runs away behind square.',
    'Found the edge there, and it flew past the cordon.',
    'Feeling for that one outside off, got a nick.',
    'Edged, but it falls safely.',
  ],
  edgeInside: [
    'Inside edge, just missed the stumps!',
    'Squeezed off the inside half and away it goes.',
    'Chopped onto the pad off the inside edge. Lucky.',
    'An inside edge that could easily have gone onto the stumps.',
  ],
  edgeTop: [
    'Top edge! It loops up into the air.',
    'Got a top edge on the slog, that\'s gone skywards.',
    'Skied off the top of the bat.',
    'Mis-hit on the pull, top edge.',
  ],
  edge: [
    'An edge there, not off the middle.',
    'Off the edge of the bat.',
    'Not the cleanest contact, found the edge.',
    'A thin nick there.',
  ],
  beaten: [
    'Beaten! Lovely delivery from {B}.',
    'Played and missed, just over the top of off stump.',
    'Through the defences, but past the stumps as well.',
    'That one zipped past the outside edge.',
    'Too good for {S}, beaten all ends up.',
  ],
  leave: [
    'Left alone, nicely judged outside off.',
    'Shoulders arms, happy to let that go.',
    'No stroke offered, good leave.',
    'Watched it carefully all the way through to the keeper.',
  ],
  defended: [
    'Solid defence, dead bat.',
    'Blocked back to the bowler.',
    'Smothered the spin, no run.',
    'Good, compact defensive stroke from {S}.',
    'Back and across, played with soft hands.',
  ],
  dot: [
    'No run there.',
    'Straight to the fielder, a dot ball.',
    'Tight from {B}, nothing doing.',
    'Can\'t get it through the infield.',
  ],
  single: [
    'Pushed into the gap for a quick single.',
    'Worked away for one.',
    'Rotates the strike with a single.',
    'Nudged off the hip, they scamper through for one.',
  ],
  two: [
    'Good running, they come back for the second.',
    'Placed into the deep, two runs.',
    'Hard running turns one into two.',
    'Into the gap and they come back for two.',
  ],
  three: [
    'Three runs, outstanding running between the wickets.',
    'Chased down just inside the rope. They take three.',
    'Pushing hard, three to the total.',
    'A long chase in the outfield, three runs.',
  ],
  wide: [
    'Too wide, and the umpire signals it.',
    'Strays down the leg side. Wide.',
    'An extra to the total, that\'s a wide.',
    '{B} loses the line there. Wide ball.',
  ],
  noball: [
    'Overstepped! That\'s a no-ball.',
    'No-ball called, the front foot was over the line.',
    'A free run, and a no-ball to go with it.',
    'The umpire\'s arm goes out. No-ball.',
  ],
  bye: [
    'Beats everyone, and they run a bye.',
    'Through to the keeper and they sneak a bye.',
    'Byes added to the total.',
    'Nobody laid a glove on it. Byes.',
  ],
  legbye: [
    'Off the pad and they run a leg bye.',
    'Deflected off the thigh, leg byes.',
    'Leg byes, the ball ricochets away.',
    'Off the body, and they take the run.',
  ],
  freeHit: [
    'Free hit coming up. Swing away!',
    'Next one is a free hit. No way to be out except a run out.',
    'A free hit for {S}. The crowd are up for this.',
    'Free hit. The bowler has to be accurate here.',
  ],
  perfect: [
    'Sweetly timed, right out of the middle.',
    'Perfect timing there.',
    'Hardly any effort, all timing.',
    'That came off the meat of the bat.',
    'Lovely, beautifully timed.',
  ],
  early: [
    'Through the shot a little early there.',
    'Too early on the stroke.',
    'Played that before the ball arrived.',
    'Early into the shot, could not keep it down.',
  ],
  late: [
    'A touch late on that one.',
    'Hurried by the pace, late on the shot.',
    'The ball was on him quicker than he expected.',
    'Late on the stroke, beaten for pace.',
  ],
  upheld: [
    'The review stands. The original decision is confirmed.',
    'Replays back up the umpire. No change.',
    'The decision stays, and a review is gone.',
    'Ball tracking agrees with the on-field call.',
  ],
  overturned: [
    'The decision is overturned! Big moment.',
    'Review successful, the umpire has to change his call.',
    'Technology to the rescue. Overturned.',
    'A good review, the decision is reversed.',
  ],
  notOut: [
    'Not out, says the umpire.',
    'Shakes his head. Not out.',
    'The appeal is turned down.',
    'Big shout, but not given.',
  ],
  appeal: [
    'Big appeal!',
    'Up go the fielders, a loud shout!',
    'How was that? The whole field is asking.',
    'They\'re all appealing for that.',
  ],
};

const last = {};

function pick(cat, game) {
  const arr = LINES[cat];
  if (!arr) return null;
  let i = Math.floor(Math.random() * arr.length);
  if (arr.length > 1 && i === last[cat]) i = (i + 1 + Math.floor(Math.random() * (arr.length - 1))) % arr.length;
  last[cat] = i;
  const bowler = game?.bowlerInfo?.name || 'the bowler';
  const striker = game?.batters?.[game?.striker ?? 0]?.name || 'the batter';
  let s = arr[i].replace(/\{B\}/g, bowler).replace(/\{S\}/g, striker);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function wicketCat(how = '') {
  const h = String(how).toUpperCase();
  if (/BOWLED/.test(h)) return 'bowled';
  if (/CAUGHT/.test(h)) return 'caught';
  if (/LBW|LEG BEFORE/.test(h)) return 'lbw';
  if (/RUN ?OUT/.test(h)) return 'runout';
  if (/STUMP/.test(h)) return 'stumped';
  return null;
}

function resultCat(m) {
  m = String(m || '').toUpperCase();
  if (/NOT OUT/.test(m)) return /NO BALL/.test(m) ? 'noball' : 'notOut';
  if (/^SIX/.test(m)) return 'six';
  if (/^FOUR/.test(m)) return 'four';
  const w = wicketCat(m);
  if (w) return w;
  if (/WIDE/.test(m)) return 'wide';
  if (/LEG ?BYE/.test(m)) return 'legbye';
  if (/BYE/.test(m)) return 'bye';
  if (/NO BALL/.test(m) && /^NO BALL/.test(m)) return 'noball';
  if (/DEFENDED/.test(m)) return 'defended';
  if (/BEATEN/.test(m)) return 'beaten';
  if (/LEFT|LEAVE/.test(m)) return 'leave';
  if (/^3 RUNS/.test(m)) return 'three';
  if (/^2 RUNS/.test(m)) return 'two';
  if (/^1 RUN/.test(m)) return 'single';
  if (/NO RUN/.test(m)) return 'dot';
  if (/NO BALL/.test(m)) return 'noball';
  return null;
}

export function commentaryFor(ev, game) {
  if (!ev || !ev.type) return null;
  switch (ev.type) {
    case 'result': return pick(resultCat(ev.msg), game);
    case 'boundary': return pick(ev.runs >= 6 ? 'six' : 'four', game);
    case 'decision':
      if (ev.out) return pick(wicketCat(ev.how || ev.reason) || 'notOut', game);
      return pick('notOut', game);
    case 'dropped': return pick('dropped', game);
    case 'edge': {
      const k = ev.kind;
      return pick(k === 'outside' ? 'edgeOutside' : k === 'inside' ? 'edgeInside' : k === 'top' ? 'edgeTop' : 'edge', game);
    }
    case 'timing': {
      if (ev.verdict === 'perfect') return pick('perfect', game);
      const ms = Math.abs(ev.ms ?? 0);
      if ((ev.verdict === 'early' || ev.verdict === 'late') && ms > 25 && Math.random() < 0.35) return pick(ev.verdict, game);
      return null;
    }
    case 'runout': return pick('runout', game);
    case 'freeHit': return pick('freeHit', game);
    case 'review': return pick(ev.upheld ? 'upheld' : 'overturned', game);
    case 'appeal': return pick('appeal', game);
    case 'extra': {
      const k = ev.kind;
      return pick(k === 'wide' ? 'wide' : k === 'noball' ? 'noball' : k === 'bye' ? 'bye' : k === 'legbye' ? 'legbye' : null, game);
    }
    case 'leave': return pick('leave', game);
    case 'beaten': return pick('beaten', game);
    default: return null;
  }
}

export function resetCommentary() {
  for (const k of Object.keys(last)) delete last[k];
}
