// Pitch types and wear. The active Pitch is handed to physics.setPitch(); physics asks it for the
// surface under the ball at every bounce/roll (restitution e, grip mu, seam and turn multipliers).
//   e          bounce (restitution of the vertical speed)
//   mu         grip (Coulomb friction at the contact point: slows the ball, lets spin bite)
//   seam       multiplier on seam movement off the pitch
//   turn       multiplier on the sideways part of the friction impulse (how much spin turns)
//   varBounce  chance per ball of variable bounce (a shooter or one that rears off a length)
//   wearRate   how quickly the surface breaks up over the match
import { PITCH } from './physics.js';

export const PITCH_TYPES = {
  green: { name: 'green', label: 'Green seamer', e: 0.56, mu: 0.20, seam: 1.7, turn: 1.1, swing: 1.1, varBounce: 0.02, wearRate: 0.5 },
  flat:  { name: 'flat',  label: 'Flat road',    e: 0.52, mu: 0.20, seam: 0.7, turn: 1.2, swing: 0.9, varBounce: 0.01, wearRate: 0.6 },
  dry:   { name: 'dry',   label: 'Dry',          e: 0.50, mu: 0.25, seam: 0.9, turn: 1.8, swing: 1.0, varBounce: 0.04, wearRate: 1.0 },
  dusty: { name: 'dusty', label: 'Dusty turner', e: 0.47, mu: 0.30, seam: 0.8, turn: 2.6, swing: 1.0, varBounce: 0.07, wearRate: 1.4 },
};

// Footmarks / rough: bowlers following through scuff the surface about 0.3-1.0 m outside the
// right-hander's off stump, on a full-to-good length. It grips and turns more and bounces unevenly.
export const ROUGH = { xMin: 0.3, xMax: 1.0, zMin: -5.5, zMax: -1.8 };

export class Pitch {
  constructor(type = 'flat') {
    const t = PITCH_TYPES[type] || PITCH_TYPES.flat;
    Object.assign(this, t);
    this.type = t;
    this.wear = 0;          // 0 fresh .. 1 badly worn
    this.halfWidth = PITCH.halfWidth;
    // surfaces are preallocated: physics calls surfaceAt() every step while the ball rolls
    this.main = { e: t.e, mu: t.mu, roll: PITCH.roll, seam: t.seam, turn: t.turn, rough: false };
    this.rough = { ...this.main, rough: true };
    this.refresh();
  }

  // Wear grows with balls bowled, scaled by match length so even a 2-over game sees it change.
  // matchBalls ~ the balls the pitch has to last (a Test pitch: ~5 days, so cap the scale at 90 overs).
  update(ballsBowled, matchBalls) {
    const scale = Math.max(12, Math.min(matchBalls || 60, 540));
    this.wear = Math.min(1, (ballsBowled / scale) * this.wearRate * 0.8);
    this.refresh();
  }

  refresh() {
    const w = this.wear, t = this.type;
    // a wearing pitch: a little lower and slower, spin grips more, the seam does less
    Object.assign(this.main, {
      e: t.e * (1 - 0.06 * w), mu: t.mu + 0.05 * w, seam: t.seam * (1 - 0.3 * w), turn: t.turn * (1 + 0.5 * w),
    });
    const r = w > 0.15 ? Math.min(1, (w - 0.15) / 0.6) : 0;    // how developed the rough is
    Object.assign(this.rough, {
      e: this.main.e * (1 - 0.05 * r), mu: this.main.mu + 0.08 * r, seam: this.main.seam, turn: this.main.turn * (1 + 0.6 * r),
    });
    this.roughness = r;
  }

  inRough(p) {
    return this.roughness > 0 && p.x > ROUGH.xMin && p.x < ROUGH.xMax && p.z > ROUGH.zMin && p.z < ROUGH.zMax;
  }

  surfaceAt(p) { return this.inRough(p) ? this.rough : this.main; }

  // Chance that a ball pitching at p misbehaves: more on a worn or dusty surface, more in the rough.
  variableBounceChance(p) {
    return this.varBounce * (1 + 2.5 * this.wear) * (this.inRough(p) ? 2.5 : 1);
  }

  // Plain data for the HUD / other agents (game.pitch is the Pitch itself; this is a snapshot).
  info() { return { name: this.name, label: this.label, wear: this.wear, roughness: this.roughness }; }
}

export const PITCH_NAMES = Object.keys(PITCH_TYPES);
export function randomPitch(rng = Math.random) {
  return new Pitch(PITCH_NAMES[Math.floor(rng() * PITCH_NAMES.length)]);
}
