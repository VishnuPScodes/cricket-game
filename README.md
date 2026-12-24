# 🏏 Cricket Blast

**A 3D cricket batting game in the browser, built on real ball and bat physics.**

### ▶️ [Play now at cricket-game-sable.vercel.app](https://cricket-game-sable.vercel.app/)

Pick a difficulty, set a target and chase it down before your overs or wickets run out. Every delivery is simulated with drag, spin, swing and bounce. Every shot comes from a real collision between the ball and the bat, so the result depends on your timing.

---

## ✨ Features

- **A realistic, generated ball:** a high-detail cricket ball built in code (no image files): pebbled leather, a raised seam with six rows of twisted cream stitching, quarter seams, lacquer shine and a gold maker's stamp. It ages through the innings (lacquer wears off, scuffs, grass and dust, dirty stitching, one side kept polished). The seam follows the physics, fast spin blurs the stitches into a pale ring, and its shadow is projected from the sun, or from all four floodlights at night.
- **Length glimpse:** just as the bowler lets go, a soft glow briefly marks where the ball will pitch.
- **Physics-driven gameplay:** air drag that varies with Reynolds number, Magnus force from spin, swing from the seam's real orientation (conventional, reverse and contrast swing, after wind-tunnel data), and an impulse-based bounce with friction in which landing on the seam or the leather matters, so spinners really turn and seamers nip off the pitch.
- **Arrow-key batting:** each arrow plays a shot in its direction, along the ground or, with Space, as a lofted power hit.
- **Real bat–ball collision:** the ball (a sphere) hits the moving bat blade (a box), and the result depends on where it lands on the bat. Middle it for a clean strike or nick it for an edge.
- **Varied bowling:** pace and spin deliveries aimed at chosen spots on the pitch, released at 130–150 km/h.
- **Full match rules:** bowled, caught, LBW, wides, no-balls, fours, sixes and runs worked out from fielding time.
- **Procedural stadium:** a striped outfield, floodlights, tiered stands with a crowd, ad boards and sight screens, all generated in code.
- **Animated players:** skinned human models in team kit, driven by a procedural animation rig (IK limbs). The batsman has a realistic stance, backlift, stride and follow-through, alongside a bowler with a full run-up and action, fielders, a keeper and an umpire.
- **Impact sounds:** bat on ball (a deep "tock" when middled, a thin click off the edge), the ball pitching, pads, stumps and bails, and catches. All are synthesised with Web Audio; there are no audio files.
- **Minimal broadcast-style HUD:** score, overs, target, runs needed and balls left, and nothing else.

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

- `tests/physics-test.js`: sanity checks for ball flight, bounce and bat collisions
- `tests/game-test.js`: simulates full matches with a bot batsman at every difficulty

## 📁 Project Structure

```
├── index.html        # Page shell, menu, HUD, import map
├── style.css         # UI styling
├── js/
│   ├── main.js       # Renderer, game loop, input, camera
│   ├── game.js       # Match state machine, rules, scoring, fielding
│   ├── physics.js    # Ball flight, drag, spin, swing, bounce
│   ├── bat.js        # Bat swing and collision
│   ├── bowling.js    # Difficulty settings and delivery generation
│   ├── scene.js      # Scene assembly
│   ├── stadium.js    # Procedural stadium
│   ├── models.js     # Player and bat models
│   ├── anim.js       # Player animation
│   ├── avatar.js     # Skinned player models driven by the animation rig
│   ├── ui.js         # Menu, HUD, end screen
│   ├── sound.js      # Synthesised impact sounds
│   └── vec.js        # Vector maths helpers
├── assets/models/    # Player model (glTF)
└── tests/            # Headless physics and match tests
```

## 🙏 Credits

- Player model: the Ready Player Me sample avatar from the [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf) (© Ready Player Me), restyled at load time into cricket kit.

## 🌐 Deployment

The site deploys to Vercel as a static site (see `vercel.json`). Each push to `main` redeploys it automatically.

**Live:** https://cricket-game-sable.vercel.app/
