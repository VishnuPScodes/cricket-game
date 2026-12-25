# 🏏 Cricket Blast

**A 3D cricket batting game in the browser, built on real ball and bat physics.**

### ▶️ [Play now at cricket-game-sable.vercel.app](https://cricket-game-sable.vercel.app/)

Pick a format and difficulty, then chase the target before your overs or wickets run out. Every delivery is simulated with seam-driven swing, spin, drag and bounce. Every shot comes from a real collision between the ball and the bat, so where it goes depends on your footwork, your shot and your timing.

---

## ✨ Features

**Batting**
- **Real shots:** straight, cover, on and inside-out drives, back-foot drive and punch, flick off the pads, defence, cut, late cut, upper cut, pull, hook, glance, sweep, slog sweep, reverse sweep and scoop, plus leaving the ball (ducking under a bouncer). Each one is chosen from your keys, footwork and where the ball arrives.
- **Timing aims the shot:** early goes more to the leg side, late more to the off side or finer, and power peaks at perfect timing. A flash after each ball shows how early or late you were.
- **Footwork:** front foot, back foot or down the pitch, with a real stride; the pads follow the feet, so LBW is judged on where your legs actually are.
- **Real bat–ball collision:** middle it, edge it (inside, outside, top or bottom), or play on.
- **Length glimpse:** just as the bowler lets go, a soft blue glow briefly marks where the ball will pitch.

**Ball and bowling**
- **A realistic, generated ball:** built entirely in code with pebbled leather, a raised seam with six rows of twisted cream stitching, quarter seams, lacquer shine and a gold stamp. It ages through the innings: the lacquer wears off and it picks up scuffs, grass and dust, with one side kept polished. In flight the seam angle follows the physics, and fast spin blurs the stitches into a pale ring.
- **Seam aerodynamics:** conventional, reverse and contrast swing worked out from the seam's angle and the ball's speed (after wind-tunnel data); air drag that changes with speed; spin that turns off the pitch; and a bounce that differs depending on whether the ball lands on the seam or the leather.
- **Pitches and weather:** green, flat, dry or dusty, wearing as the match goes on, plus wind and cloud.
- **Seven fictional bowlers:** pace and spin, left- and right-arm, over and round the wicket, with slower balls, cutters, yorkers, bouncers, wobble-seam, googlies and more. On Hard they bowl to a plan.

**Match**
- **Formats:** T20 and ODI with powerplays, or a custom chase.
- **Running and fielding:** you call your own runs (or turn on auto-run), with a non-striker, throws and run-outs. Fielders dive, misfield and drop catches, and the field changes with the situation.
- **Full rules:** bowled, caught, LBW, run out, wides, no-balls with free hits, byes, leg-byes and overthrows, and an umpire who can get it wrong, plus DRS reviews with ball tracking.

**Look and sound**
- **Stadium and lighting:** a generated stadium with a muted, realistic crowd, haze that gives depth, sky lighting and a gentle colour grade for day, dusk and night under floodlights. The ball's shadow falls along the sun, or four ways under the floodlights.
- **Players:** skinned human models with lifelike batting animation (stance, trigger, backlift, stride, follow-through), better skin, eyes and hair, a bowler with a full run-up and action, fielders, a keeper and an umpire who gives signals.
- **Sound:** synthesised with Web Audio, with no audio files. The bat sounds different depending on where the ball hits it (a crack off the middle, a sting off the toe, a click off the edge), plus a crowd that reacts.
- **Minimal HUD:** score, target, bowler and speed, batters, a timing flash, and the wagon wheel and pitch map between overs.

## 🎮 Controls

Pressing an arrow chooses the shot and swings at once, so the moment you press is your timing. The exact shot depends on your footwork and where the ball arrives.

Timing also aims the shot, as in real cricket. Perfectly timed, the ball goes where the shot points and comes off hardest. Early, the bat has already come through, so the ball goes more to the leg side (an on drive drifts to mid-wicket, a pull goes behind square). Late, the face is still open, so it goes more to the off side or finer (a cover drive goes squarer to point, a cut or a glance goes finer). Late edges are thinner and fly finer.

| Key | Action |
|---|---|
| <kbd>↑</kbd> | Straight drive |
| <kbd>→</kbd> | Cover drive, or a square cut to a short ball |
| <kbd>←</kbd> | On drive, leg glance, pull or hook |
| <kbd>↓</kbd> | Forward or back defence |
| <kbd>↓</kbd>+<kbd>←</kbd> / <kbd>↓</kbd>+<kbd>→</kbd> | Sweep / late cut (second arrow within 60 ms) |
| <kbd>↑</kbd>+<kbd>←</kbd> / <kbd>↑</kbd>+<kbd>→</kbd> | Leg glance / cover drive |
| <kbd>Space</kbd> + arrow | Loft the shot |
| <kbd>Space</kbd> + <kbd>↓</kbd>+<kbd>←</kbd> | Slog sweep over deep mid-wicket |
| <kbd>Space</kbd> + <kbd>↑</kbd>+<kbd>→</kbd> | Inside-out: step to leg and loft over extra cover (<kbd>Space</kbd> + <kbd>→</kbd> does it by itself to a ball on the stumps or leg side) |
| <kbd>Space</kbd> + <kbd>→</kbd> to a short, wide ball | Upper cut over point and third man |
| <kbd>W</kbd> | Scoop over the keeper's head (full balls; very risky off a short one) |
| <kbd>Q</kbd> | Reverse sweep to point and third man (against spin or slower balls; risky against pace) |
| <kbd>L</kbd> / <kbd>X</kbd> | Leave the ball (careful: padding up can be LBW) |
| hold <kbd>Shift</kbd> | Dance down the pitch |
| hold <kbd>B</kbd> / <kbd>F</kbd> | Back foot / front foot (otherwise chosen by length) |
| <kbd>R</kbd> / <kbd>N</kbd> | Run / no (send back) |
| <kbd>A</kbd> | Toggle auto-running (on by default on Easy) |
| <kbd>D</kbd> | Review your dismissal (DRS) within ~3 s |
| <kbd>H</kbd> | Controls help · <kbd>Enter</kbd> closes an overlay |

> **Tip:** pulling a full ball, driving a short one, scooping a bouncer or reverse-sweeping a fast bowler is asking for trouble. The timing flash after each ball tells you how early or late you were.

## ⚙️ Match Setup

| Option | Choices |
|---|---|
| Format | T20 (powerplay overs 1–6) · ODI (three powerplays) · Custom |
| Difficulty | Easy · Medium · Hard |
| Target / Overs | for Custom: 20–100 runs, 2–10 overs |
| Light | Day · Dusk · Night |

Every match has a random pitch (green, flat, dry, dusty) that wears as it goes, plus wind and cloud. Seven fictional bowlers rotate by over, each with their own arm, style and variations, and on Hard they bowl to a plan.

## 🛠️ Tech Stack

- **[Three.js](https://threejs.org/) 0.160**: loaded from a CDN through an import map
- **Plain JavaScript (ES modules)**: no framework, no bundler, no build step
- **Custom physics engine**: written specifically for cricket, stepped every 0.5 ms so a fast ball can't pass through the bat
- **[Vercel](https://vercel.com/)**: static hosting

## 🚀 Run Locally

```bash
git clone https://github.com/VishnuPScodes/cricket-game.git
cd cricket-game
npm run dev        # serves at http://localhost:8765
```

Any static file server works. The game has no dependencies to install.

## 🧪 Tests

Headless tests run in Node with no browser needed:

```bash
npm test
```

- `tests/physics-test.js`: ball flight, bounce and bat collisions
- `tests/ball-aero-test.js`: seam aerodynamics (swing curves, reverse swing, seam vs leather bounce, speed loss)
- `tests/bowling-test.js`: deliveries, pitch types, ball ageing and the bowling planner
- `tests/batting-test.js`: every shot, timing-to-direction, edges and LBW
- `tests/game-test.js`: full matches with a bot batter at every difficulty
- `tests/rules-test.js`: running, run-outs, free hits, field settings, umpire and DRS

## 📁 Project Structure

```
├── index.html          # Page shell, menu, HUD, import map
├── style.css, broadcast.css
├── js/
│   ├── main.js         # Renderer, game loop, input, events -> HUD/sound/effects
│   ├── game.js         # Match state machine, batting (shots, footwork, LBW)
│   ├── rules.js        # Formats, extras, free hit, umpire, DRS
│   ├── running.js      # Running between the wickets, throws, run-outs
│   ├── fielding.js     # Field plans, catches, dives, misfields
│   ├── physics.js      # Ball flight: seam aerodynamics, drag, Magnus, bounce
│   ├── bowling.js      # Deliveries, variations, ball condition, planner
│   ├── bowlers.js      # The seven fictional bowlers
│   ├── pitch.js        # Pitch types and wear
│   ├── bat.js          # Shot definitions, bat swing and collision
│   ├── ball.js         # The generated ball, its spin blur, streak and shadows
│   ├── look.js         # Sky lighting, haze, colour grade, pitch surface, skin/cloth
│   ├── scene.js        # Scene assembly, time of day
│   ├── stadium.js      # Generated stadium and crowd
│   ├── models.js       # Player and bat models
│   ├── avatar.js       # Skinned player models (with hair grown from the scalp)
│   ├── anim.js         # Player animation and on-field reactions
│   ├── camera.js       # Batting camera and ball follow
│   ├── broadcast.js    # Overlays: over stats, DRS, timing flash, help
│   ├── dust.js         # Pitch dust puffs
│   ├── ui.js           # Menu, HUD, end screen
│   ├── sound.js        # Synthesised sounds and crowd
│   └── vec.js          # Vector maths helpers
├── lab/                # Dev tools: ball design lab, batting pose lab (not deployed)
├── assets/models/      # Player model (glTF)
└── tests/              # Headless tests
```

## 🙏 Credits

- Player model: the Ready Player Me sample avatar from the [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf) (© Ready Player Me), restyled at load time into cricket kit.

## 🌐 Deployment

The site deploys to Vercel as a static site (see `vercel.json`). Each push to `main` redeploys it automatically.

**Live:** https://cricket-game-sable.vercel.app/
