# Batsman and shots: what to improve

Written 2026-12-25 after a review of `js/bat.js`, `js/game.js` (shot choice and footwork),
`js/anim.js` (batter animation) and contact sheets of every shot from `lab/batlab.js`
(top of backlift, contact and finish, from point and from the bowler's end).

Status key: **[done]** built in this pass · **[next]** worth doing soon · **[later]** bigger job or needs a decision.

---

## What is already good

- The bat is a real rigid body; every shot is a collision, so direction and power come from footwork, shot and timing.
- 17 shots, combos, leave, edges from geometry, LBW with the pads on the real feet.
- Timing aims the shot: early goes to leg, late goes finer or to off.
- Per-shot body styles (`BAT_STYLE`), footwork steps, kneeling sweeps, hand swap for the reverse sweep, inertialised blending with no pops.

## What the contact sheets show

| Shot | What looks wrong or is missing |
|---|---|
| All drives | Ground drives and lofted drives end in the same high finish over the shoulder. Real batters "check" a ground drive (bat stops high in front, face to the target) and only lofted shots flow all the way over. |
| Straight / cover / on drive | Good stride and head position. The finish never shows the difference between a push and a big hit. |
| Pull, hook | The batter stays planted square-on. A real pull or hook pivots on the back foot: the front leg swings round to the leg side and the chest turns to face mid-wicket / fine leg. |
| Square cut | Fine. The back foot could rise onto its toes for a high cut. |
| Forward defence | Bat comes straight down. Good shape, but the backlift is as high as for a drive. |
| Backlift (all shots) | The same height whatever the batter intends. Arming a power hit (Space) gives no visible sign. |
| Leave | Always lifts the bat over the shoulder, even against a head-high bouncer, where a batter ducks under it. |
| Stance | Static until the trigger. Real batters tap the bat as the bowler runs in. |

## Missing shots

| Shot | When it is played | Why it matters |
|---|---|---|
| Back-foot punch | Back foot, short of a length, near off stump, Right arrow | Today Right on the back foot is always a square cut, even to a ball on the stumps (which should be risky). The punch is the safe back-foot shot through cover/point. |
| Back-foot drive | Back foot, Up arrow | Up on the back foot plays a front-foot straight drive shape. A back-foot drive is played on the toes, back past the bowler. |
| Flick (whip off the pads) | Front foot, full ball on middle/leg, Left arrow | Left on a full straight ball is an on drive or a glance only. The wristy flick through mid-wicket is the most common leg-side shot. |
| Duck | Leave (L) against a ball arriving at head height | Leaving a bouncer should look like ducking under it, not lifting the bat into its path. |
| Paddle / fine sweep | Down+Left to a ball outside leg | **[later]** Fine-leg scoring option for spin. |
| Switch hit | A key to change stance | **[later]** Needs a full left-handed mirror of the batter (feet, pads, LBW). |
| Lofted shot down the pitch to spin with a different finish | Shift + Up + Space | **[later]** Already possible; only the finish could be more distinct. |

---

## The list

### A. Shot repertoire (physics and shot choice)

1. **[done]** Back-foot punch: vertical bat on the back foot through cover/point; Right on the back foot to a ball within about 0.3 m of off stump and below 1.05 m. Wider or higher still plays the square cut.
2. **[done]** Back-foot drive: Up on the back foot, played back past the bowler from the toes.
3. **[done]** Flick off the pads: Left on the front foot to a full ball on middle or leg (just leg of middle stump); goes through mid-wicket. Wider down leg is still the glance, on or outside off stump is still the on drive.
4. **[done]** Every new shot has a height/line window like the others, so playing it to the wrong ball brings edges and misses.
5. **[done]** Headless tests: each new shot middles a suitable delivery and goes in a sensible direction; `chooseShot` picks it from the right keys.
6. **[next]** Defence with the handle ahead of the blade (face angled down) so a block is kept down even off a bouncing ball. Needs re-checking the defence exit-speed test.
7. **[later]** Paddle sweep and switch hit (see above).

### B. Batter animation

8. **[done]** Checked follow-through for ground drives: the bat stops high in front of the body with the face to the target. Lofted drives keep the full flowing finish over the shoulder.
9. **[done]** Pivot on pull and hook: after contact the front foot swings round to the leg side and the hips open to face where the ball went. Visual only, after contact, so pads and LBW are unaffected.
10. **[done]** Backlift shows intent: a higher backlift (about 12 cm) with the toe higher while a power hit is armed. **[next]** A shorter backlift for blocks (the shot is only known at the key press, so it would have to come from the swing itself).
11. **[done]** Duck under a bouncer when leaving a head-high ball: hips drop, chest folds, the head goes down and the bat is tucked down behind.
12. **[done]** Bat taps in the stance while the bowler runs in, then still for the trigger.
13. **[done]** Body styles and finishes for the new shots (punch: up on the toes, short checked finish; back-foot drive: tall, bat straight up; flick: wrists roll, bat finishes low round towards mid-wicket).
14. **[done]** `batLab` set-ups for the new shots, so they can be checked frame by frame.
15. **[next]** Back foot up on its toes for the high square cut and the punch (needs a foot-pitch tweak per shot).
16. **[next]** After the finish, the batter watches the ball for a beat before relaxing (head already tracks it; the body could turn with it on big hits).
17. **[later]** Between balls: walk towards square leg, adjust gloves, re-take guard.
18. **[later]** Motion capture: needs outside animation files.

### C. Feel and feedback

19. **[next]** A short "shot name" flash only on the practice/tutorial screens (keep the match screen clean, per the realism rule: no TV extras).
20. **[later]** Power drain on mistimed lofted shots (they already lose speed from the collision; check that skied mishits feel right in play).

### D. Things deliberately left alone

- **Stance and spine posture.** An upright posture pass (commit c391157) was reverted on 2026-12-24 at the user's request in favour of the earlier, lower action. The crouch, spine search and stride length stay as they are.
- **Timing windows and assist** were re-tuned in the last commit; this pass does not touch them.

---

## Where things live

| Change | Files |
|---|---|
| New shot definitions | `js/bat.js` `SHOT_DEFS` |
| Which keys play which shot | `js/game.js` `chooseShot` |
| Body styles, finishes, pivot, duck, backlift, taps | `js/anim.js` `BAT_STYLE`, `batsman()` |
| Lab set-ups | `lab/batlab.js` `SETUP`, `OUT` |
| Tests | `tests/batting-test.js` |
| Help text | `js/broadcast.js` |
