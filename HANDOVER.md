# Cricket Batting Game: Handover

## Goal
A browser-based 3D cricket batting game: Three.js, plain JavaScript, no paid assets.
The priority is realistic ball and bat physics; graphics stay simple.
The original spec is the user's long prompt asking for stages 1–7.

Main requirements from that spec:
- Third-person camera behind the batsman.
- Real physics: drag, spin, swing, bounce, and genuine bat-ball collision.
- Controls (changed 2026-11-30, see "Update: arrow-key batting"): arrows hit (← leg, ↑ straight, → off) along the ground; Space + arrow is a lofted power hit; ↓ blocks.
- Difficulty comes from delivery variation and timing tolerance. Easy mode must not slow the ball down.
- HUD shows only runs, wickets, overs, target, runs needed and balls left.
- Setup menu: Easy/Medium/Hard; target 20/30/50/100; 2/5/10 overs.

## How to run
```
cd /Users/vishnups/Documents/personalProjects/cricket
python3 -m http.server 8765    # then open http://localhost:8765
node tests/physics-test.js      # headless physics sanity check
node tests/game-test.js         # headless full-match simulation with a bot batsman (~6 s)
```
- Three.js 0.160.0 loads from jsdelivr through an importmap in `index.html`. There is no build step.
- `package.json` contains only `"type": "module"`, so Node can import the `js/` modules in tests.

## Status
All stages (1–7) have a first implementation.
- **Browser test:** the game loads and plays in Chrome with no console errors. A scripted bot swinging with near-perfect timing scored a SIX. A ball left alone while I took a screenshot was BOWLED.
- **Not done:** nobody has played it by hand yet, so the next step is a real playtest and tuning.
- **Unexplained display mismatch:** one screenshot showed the HUD at 0/2 with 0 runs, while the bot's log showed only one BOWLED (then SIX 6/2). Probably a delivery dismissed before the bot started, but it was never checked.

## Update: realistic batting technique (after playtest)
User feedback: "he is not holding the bat as a real batsman does"; everything else was fine. Visual only (`anim.js`, `models.js`); physics and timing are unchanged.
- **Stance:** knees flexed (hips 0.845), hands resting against the front thigh, handle leaning towards the bowler, toe grounded just outside the back toe, top elbow pointing at the bowler.
- **Backlift:** hands at hip height just behind the back hip, toe up towards second slip, face open.
- **Stride:** the front foot strides to the line of the ball (from `bat.Pt`), and the front knee bends as the hips drop and move forward. The top-hand elbow rises through the shot; the bottom elbow stays tucked.
- **Follow-through:** the back heel lifts and the back foot pivots.
- **Head:** `Object3D.lookAt` keeps the eyes level. It watches the bowler's hand in the run-up and the ball after release, with the neck turn capped at 1.75 rad.
- **Gloves:** batting gloves have a palm, four padded finger rolls, a thumb, a back panel and a gauntlet cuff that follows the forearm (`L.cuff`).

## Update: realistic bowler run-up/action and body models
Visual only, except that the release point and run-up times changed to match the new animation.
- **Run-up** (`anim.js`, `gaitPose`/`gaitFoot`): a running gait with planted feet. The stance foot slides back at exactly the run speed, so it never skates. There is a flight phase, cadence rises with speed, and the arms pump opposite the legs. Pace bowlers accelerate from about 2.4 to 6.8 m/s over roughly 11 m; spinners jog in over roughly 3.5 m.
- **Action** (`BOWL` table): take off from the left foot into the bound with a knee drive. Turn side-on in the air with the front arm reaching high. The back foot lands parallel to the crease (`uB`). The braced front foot lands on the popping crease (`ff`). Hips open before the shoulders. The straight arm comes over and releases just past vertical.
- **Follow-through**: the arm sweeps across the body, the back leg drives through, then the bowler runs off decelerating, peels away to the off side, and stands.
- **Release sync**: `d.p0` in `bowling.js` equals the bowler's grip point (`Character.gripW.R`) at release. If you change the action, re-measure it. `relT` uses `game.t` while the ball is live, so the hand and ball meet exactly.
- `d.runup` is now 2.4 s (pace) and 1.5 s (spin). `anim.js` derives the whole path and gait phase from it, so the left foot takes off exactly at the start of the gather.
- **Models** (`models.js`): lathe-built torso (tapered waist, broad chest, sloping trapezius) and muscle-profiled limbs. Face (jaw, nose, ears, eyes, brows). Bare hands with fingers and thumb. Short sleeves with trim. Boots with sole and heel. Batting pads with bolsters, knee roll and straps. `placeSeg(..., front)` orients segments so that pads and knees face the knee direction.
- **Batsman stance**: hips flexed and pushed back, chest over the knees, knees over the toes instead of splayed.
- **Debug harness used**: headless Chrome via CDP with a virtual clock (patched `performance.now`/`requestAnimationFrame`), driven frame by frame with `window.camOverride` for side views. Use `--use-angle=metal`; SwiftShader stalls.

## Architecture (`js/`)
| File | Role |
|---|---|
| `vec.js` | Small vector helpers on plain `{x,y,z}` objects, so physics runs without Three.js. |
| `physics.js` | `Ball` and `stepBall()`: gravity, quadratic drag, Magnus force, seam swing, and an impulse-based bounce. The bounce applies restitution plus Coulomb friction at the contact point, so spin produces real turn. Also rolling resistance on the outfield, separate pitch and outfield surfaces, and `hitsStumps()`. |
| `bowling.js` | `DIFFICULTY` table and `makeDelivery()`. A delivery is defined by speed, spin, swing and the spot it should pitch on. `solveRelease()` uses Newton iteration over real simulations to find the release velocity that pitches there. |
| `bat.js` | `Bat`: an oriented box blade swung on an arc (angle φ, hands on an arm around pivot P). Sphere-vs-box collision uses the bat's velocity at the contact point (finite difference of poses). Restitution and effective mass depend on distance from the sweet spot and across the blade, which produces edges. Also contains `aimAt()` (auto footwork) and `start(timingError, assist)`. |
| `game.js` | States: `menu → runup → play → result → … → end`. Handles release, bat/pad/stump checks, wides, no-balls, LBW (predicts the path after pad impact), catches, fielding with 2 chasers, boundaries (4 if it bounced, 6 if not), runs from field-and-throw time, and the target-chase end. |
| `scene.js` | Assembles lights, stadium, characters, stumps, bat, ball (+trail, blob shadow). The ball is drawn 1.4× its physical size for visibility. |
| `stadium.js` | Procedural stadium: gradient sky + clouds, striped outfield with 30-yard circle, textured pitch, ad boards, tiered stands with instanced crowd, roof, floodlights, black sight screens. |
| `models.js` | `Character`: FK torso/head, limbs placed between IK-solved world joints (hands grip the physics bat). Also the visual bat model. |
| `anim.js` | `Animator`: per-frame poses for batsman (stride, spine lean search so hands reach the bat, head tracks ball), bowler (run-up, bound, delivery stride, windmill arm, follow-through), fielders (run/ready), keeper, umpire signals, non-striker. Visual only. |
| `main.js` | Renderer, fixed 0.5 ms physics step, keyboard input, camera (fixed behind the batsman, loosely follows the ball after a hit), mesh sync. `window.game` is exposed for debugging. |
| `ui.js` | Menu, HUD, end screen. |

## Coordinates
- Batting stumps at z=0; bowler's stumps at z=-20.12. The ball travels towards +z.
- +x is the off side for a right-handed batsman; +y is up.
- Ideal contact plane `CONTACT_Z = -1.55`. Boundary radius 62 m around (0, -10.06).
- Aim: `game.aim` is the bat's yaw in radians, where positive means leg side (Left arrow). Set per shot from `SHOTS` in `game.js`.
- Shot type: `game.shot` is -2 block, -1 ground, 0 normal (only the stance before an arrow is pressed), 1 lofted. Shot types are defined in `SHOT_TYPES` in `bat.js`.

## Design decisions (and why)
- **Custom physics instead of Rapier.** A generic rigid-body engine doesn't model seam swing or the cricket-specific spin and friction on the bounce. It also risks letting a fast ball pass through a thin bat. Collision is checked every 0.5 ms.
- **Auto footwork.** At release the batsman reads the delivery and moves the swing pivot so the sweet spot lines up with the ball. Difficulty sets how inaccurate this is (`noise`). The player controls timing, direction and loft, which is the N-Power-style control scheme.
- **Timing tolerance.** `timingAssist` (easy 0.65, medium 0.35, hard 0.1) is the fraction of the player's timing error that the batsman corrects, by holding the backlift a little longer or shortening it. `pitchSens`/`yawSens` set how fast the bat face tilts and turns through the swing, so mistiming hurts more on Hard. The physics itself is unchanged.
- **Runs.** T = time for the ball to be fielded + throw distance / 25 m/s + 0.5 s; runs = clamp(floor((T + 0.6) / 3), 0, 3).

## Measured behaviour (headless tests)
- **Deliveries:** pace balls pitch within 1 cm of target. Release at 130–150 km/h arrives at the stumps at about 104–123 km/h (roughly a 20% loss; reality is 10–15%, which could be tuned). Spinners turn about 0.2–0.3 m.
- **Perfect timing:** exit speed about 130 km/h. Lofted shots launch at about 28° and carry about 84 m (six). Normal shots launch at about 1°. Ground shots go into the ground at about -10°.
- **Timing window:** the bat connects within roughly ±20 ms of ideal; inside about ±10 ms the shot is clean.
- **Bot match results:** chase of 100 in 10 overs, 6 matches per row. "Timing spread" is the standard deviation of the bot's timing error.

  | Difficulty | 15 ms spread: wins, run rate | 30 ms spread: wins, run rate |
  |---|---|---|
  | Easy | 6/6, 17.6/over | 2/6, 13.8/over |
  | Medium | 6/6, 16.8/over | 0/6, 8.8/over |
  | Hard | 1/6, 11.4/over | 0/6, 5.8/over |

## Known issues / next steps
1. **Hand playtest.** Check the timing feel at real speed (about 0.5 s of ball flight), whether the ball is easy to see, and whether the camera framing works.
2. **Scoring balance.** Boundaries are frequent and singles and twos are rare. Options: more or better-placed fielders, a larger diving reach for ground balls, or less exit speed from normal shots.
3. **Speed loss.** Release-to-bat loss is about 20%; it could be lowered towards 12–15% (pitch `mu`, `CD` in `physics.js`). Re-check spin turn after any change.
4. **Visuals.** Rebuilt (see models/anim/stadium). The pads collision box still follows `game.body`, so LBW is rare. Debug: `window.S` is the scene bundle; set `window.camOverride = {pos:[x,y,z], look:[x,y,z]}` to free the camera.
5. **No feedback after each ball.** There is no hint about timing (early or late). The spec says to show minimal stats, so this was left out on purpose.
6. **Extras.** Only wides (crease x > 0.95 or < -0.75, or height > 2.0) and no-balls (random overstep). No byes, leg-byes or run-outs.
7. **Pending decision.** The first BOWLED in the browser test happened on a ball nobody swung at. That's correct behaviour, but confirm it with the user if the HUD count seems off.

## Update: skinned player models (branch `skinned-players`)

- `assets/models/player.glb` is the Ready Player Me sample avatar from the three.js examples. `js/avatar.js` loads it once (`loadAvatarModel`, awaited in `main.js` before `buildScene`).
- At load time the model is adapted:
  - The fedora/hair mesh is removed.
  - The tailcoat is cut at the waist, and its small decorative pieces are dropped: bow tie, buttons and buttonhole rose. Collar, cuffs and waistcoat are kept, so it reads as a shirt.
  - Limb bones are stretched to `LEN`, so the joints line up with the procedural IK.
- Each `Character` gets an `Avatar` (`scene.js`).
  - The procedural body meshes are hidden. Kit (helmet/cap/hat, pads, batting and keeping gloves) stays procedural and visible.
  - Headgear and a short-hair cap are re-parented to the avatar's Head bone.
- `Avatar.drive()` runs each frame after `anim.update`:
  - The pelvis, spine chain, neck and head copy the FK groups.
  - Legs and arms re-run the two-bone IK from the avatar's own hip and shoulder joints to the rig's targets (`Character.tg`).
  - Bones are aimed with a (bone axis, hinge axis) frame map from the bind pose.
- Kit colours: shirt, trousers and shoes become plain materials. Skin is the model's texture, tinted in linear space toward the player's tone.
- To revert, check out `main`; the procedural bodies are unchanged there.

## Update: arrow-key batting (2026-11-30)
User request: "arrow for hitting; Space + arrow is a power hit (six); arrow without Space is a ground shot; make the ball red."
- **Input** (`main.js`): an arrow calls `game.play(dir)`, which sets the shot and swings at once, so the key press is the timing. Space toggles `game.power` (armed until an arrow uses it), and holding Space sets `game.powerHeld`; `game.powerOn` is either. Key repeats are ignored.
- **Shots** (`SHOTS` in `game.js`): ← yaw +0.6 rad (leg), ↑ 0, → −0.6 rad (off), all ground shots (-1); with power they are lofted (1). ↓ is a block (-2) whatever the power state. Space no longer swings, and `setAim`/`setShot` are gone.
- **Why ±0.6 rad:** with good timing (12 ms spread, Medium), ±1.0 rad (the old full aim) connected only 60–78% of the time, ±0.5 about 95%, ±0.6 about 85–98%. Shots leave the bat at about ±45–55°, into the mid-wicket and cover gaps.
- **Footwork** (`bat.js`): the shot is now chosen at the swing, so the pivot moves to the new target at 10 m/s once the swing starts (4 m/s before). Measured: this barely changes connection rates.
- **Block:** `SHOT_TYPES[-2]` has `drive: 0.2` (bat speed fraction) and `grip: 0.35` (scales effective bat mass, i.e. soft hands). Exit speed is about 25 km/h. `timeToContact()` accounts for `drive`, so the timing window is the same as for other shots.
- **Dead-ball rule** (`stepLive`): a hit ball that has bounced, is slower than 3 m/s and is within 22 m of the striker ends as no run ("DEFENDED" after a block). Without it a block was a guaranteed single every ball, because nobody fields near the pitch (the bowler isn't a fielder).
- **HUD:** the direction/shot-type pad is replaced by an arrow pad (the arrow played lights blue, or gold for power) and a GROUND/POWER mode panel.
- **Ball:** the leather is a brighter red (`#d01a22`) and the speed trail is red instead of white.
- **Measured (12 ms timing spread, perfect footwork aside from difficulty noise):** ↑ ground gives mostly FOURs; ↑ power gives SIXes; ←/→ ground give mostly singles; ←/→ power give mostly SIXes with some catches; ↓ gives DEFENDED. On Hard, ← power connects only about 51%, because slogging across the line at balls outside off misses.
- **Not browser-verified locally** in this update: starting a local server was blocked in the session. The logic is covered by the headless tests and a stubbed-DOM HUD check.

## v2 realism (2026-12-23)
Built by four parallel agents against `V2_CONTRACT.md` (event channel `game.emit` / `game.drainEvents`, shared fields on `game`).
- **Bowling & physics:** `js/pitch.js`, `js/bowlers.js`, `bowling.js` (variations, `BowlingPlanner`), `physics.js` (active pitch, wind, ball hardness). Pace speed loss is 14% (CD 0.31, pitch mu 0.22, sideways `turn` multiplier).
- **Ball aerodynamics (v2.1):** swing is no longer a scripted acceleration. The ball carries `seamN` (unit normal of the seam plane, turned with `w` every step) and its surface state (`rough`, `contrast`, `shiny`). Side force = 0.5 rho A v^2 C_S, with C_S from seam angle (peak ~20 deg) x speed x roughness (new ball peaks ~0.30 at 32 m/s and is gone by ~44 m/s; old ball reverses above ~33 m/s), plus contrast swing (Mehta 2005, Scobie et al. 2013). C_D and the Magnus lift coefficient depend on Re / spin parameter. Bowling sets seam angle, wobble and tilt from the variation and presentation quality (`DIFFICULTY.seamPresentation`). Off the pitch, landing on the seam (grip, ploughing across the seam line, off-centre ridge, stitching irregularity) vs the leather (skids on) comes from the orientation at impact. `d.swing` is now only a diagnostic (mean lateral swing accel). Tests: `tests/ball-aero-test.js`.
- **Batting:** footwork changes the contact point (`FOOT_CONTACT`), shot repertoire (`SHOT_DEFS` in bat.js, `chooseShot` in game.js), leave, edges from geometry, timing events, pads on real feet, `lbwVerdict()`.
- **Rules/fielding:** `js/rules.js` (formats, extras, free hit, Umpire with error, DRS), `js/fielding.js` (plans, circle limits, catch/drop odds), `js/running.js` (runners, throws, run-outs, auto-run). T20 headless: about 37–42% dots, 36–38% singles, 8–14% fours, about 4% sixes.
- **Presentation:** `js/camera.js` (batting camera + ball follow only), `js/broadcast.js` (over card, DRS boxes, timing flash, help), `Presenter` in anim.js (umpire signals, celebrations, runners, fielder poses). Replays, extra TV cameras and commentary were left out on purpose: the user wants only what a player on the field would see.
- **Known gaps:** the drawn bowler doesn't move with `game.bowlerFielder`; field plans are tuned to the test bot's shots; night lighting is still bright; the new crowd sounds haven't been checked by ear; motion-capture animation hasn't been done (it would need outside animation files).

## Batter shot animations (2026-12-24)
Visual only (`anim.js` batter section); physics and timing are unchanged.
- **`BAT_STYLE`** (anim.js): per shot, the body at contact (`C`) and at the finish (`F`): hip yaw, shoulder counter-rotation, preferred spine lean/roll, weight between the feet, crouch, back knee down, elbow poles, the finish (hands, bat direction, face, relative to the hips), the hold time, `freeze` (blocks and dabs: no follow-through, soft hands) and `rev` (hands swap, also from `game.batterHands === 'reversed'`). Unknown names fall back by keyword (`batStyle`).
- **Phases:** stance -> trigger (back foot back and across, front foot press) -> high backlift (face open to gully, rides with the hips) -> the physics bat from `PHI_BLEND` through contact -> the shot's finish on its own clock (0.42 s ease-out from just past contact) -> hold -> relax to neutral. Weight, lean and crouch arrive with the footwork; the hips and shoulders turn with the swing.
- **Feet:** steps lift (a hump over the step), dancing down the pitch shows two chasse steps, the back heel lifts as the weight goes forward, and a leg guard lowers the hips so no knee straightens past 0.885 m.
- **Arms:** IK to the handle. A spine search (lean/roll) reaches the hands and keeps the head still. If the hands are still out of reach (the physics bat is out where the ball is), the hips shift towards them.
- **No pops:** a new ball or a re-chosen shot is inertialised from what was rendered last frame (feet, bat and hip scalars decay into the new pose). Edges and misses trigger a short wince.
- **Dev harness:** `lab/batlab.js`. In the console: `await import('/lab/batlab.js')`, then `batLab('cover drive')` (slow-motion loop), `batLab('pull', 'back', { speed: 1, loft, edge, miss, down })`, `batLab.key('contact')`, `batLab.at(1.2)`, `batLab.view('side'|'front'|'leg'|'back'|'gully'|'cover'|'midwicket'|'top')` and `await batLab.sheet(['sweep','scoop'], { keys: ['top','contact','finish'], views: ['side','front'] })`, which renders a contact sheet of key frames (click to close). `batLab.stop()` gives the game back. While it runs it replaces `game.step` and rebuilds the feet, bat and ball from scratch at the lab time, so scrubbing works.

## Look pass (2026-12-24)
`js/look.js` holds the visual look: a per-time-of-day sky environment map (PMREM) so materials are lit by the sky, FogExp2 haze for depth, a post chain (RenderPass, then OutputPass for tone mapping, then a grade pass for saturation, contrast, split toning and vignette; capped at 1.5x pixel ratio), a generated pitch per pitch type (`setPitchLook`, called at match start: clay mottling, shaved grass, warped crack network, footholes, guard mark, normal map), a willow grain shader for the bat, and skin/eye/cloth materials (`upgradeAvatarMaterials`). Hair is now grown from the head mesh's scalp (`buildScalpHair` in avatar.js) with a soft alpha hairline. Crowd colours are muted with shade under the upper tier and roof.

## Batting posture and length guide (2026-12-24)
- anim.js batter: the head-steady reference used to be last frame's head, which ratcheted the batter lower every frame until he bowed over the ball. It now drifts towards the pose's natural head position. The spine search is limited to about −10..40° forward with little sideways bend, and favours each shot's lean; the stance is taller.
- game.js `setFoot`: a non-kneeling front-foot stride is capped at 0.98 m (the back foot drags forward), so long reaches don't split the legs; the pads use the same feet.
- Length guide (scene.js `lengthGuide`): a blue glow with a dark edge (radius 0.46 m), changed from pale yellow, which vanished on the lighter pitch after the look pass. Timing is unchanged: the last 0.25 s of the run-up until the bounce.
- Workflow: finished, tested work is pushed to `main` straight away (Vercel deploys from it).

## Batsman and shots pass (2026-12-25)
The full review and to-do list is in `improvements/batting-and-shots.md` (done / next / later).
- New shots (`SHOT_DEFS`, `chooseShot`): **back-foot punch** (Right on the back foot, ball within ~0.3 m of off stump and below 1.05 m; wider or higher is still the square cut), **back-foot drive** (Up on the back foot), **flick** (Left on the front foot, x between -0.32 and -0.06; further down leg is the glance). Each has a height/line window, so the wrong ball brings edges and misses (tested).
- Animation (`anim.js`): ground drives get a **checked** finish (`finG`/`FG`: bat stops high in front, face to the target); lofted drives keep the full finish. Pull and hook **pivot** on the back foot after contact (`pivot`, visual only). A power hit armed with Space shows a **bigger backlift**. The batter **taps the bat** while the bowler runs in. Leaving a ball that arrives above 1.2 m **ducks** (`game.duckCheck()`, `BS_DUCK`).
- `batLab('duck')`, `batLab('flick')`, `batLab('back-foot punch')`, `batLab('back-foot drive')` are set up.
- Posture (stance crouch, spine search, stride) was deliberately left as restored on 2026-12-24.
- `tests/batting-test.js` reseeds its random generator at the timing-direction section, so adding tests above it no longer shifts that section's results.
