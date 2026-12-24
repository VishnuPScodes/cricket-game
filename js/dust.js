// Little puffs of pitch dust where the ball lands: nothing on a green pitch, a wisp on a flat one,
// a proper puff on a dry or dusty one (and more as the pitch wears). Soft sprites that kick up and
// out along the ball's path, then drift and fade.
import * as THREE from 'three';

const DRY = { green: 0.05, flat: 0.35, dry: 0.75, dusty: 1 };

function puffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.5, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class Dust {
  constructor(scene, max = 48) {
    const tex = puffTexture();
    this.parts = [];
    for (let i = 0; i < max; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xefe3c4, transparent: true, depthWrite: false, opacity: 0 }));
      m.visible = false;
      m.renderOrder = 5;
      scene.add(m);
      this.parts.push({ m, life: 0, max: 1, v: new THREE.Vector3(), s0: 0.05, s1: 0.3 });
    }
    this.next = 0;
  }

  // p: landing point; v: ball velocity at impact ({x,y,z}); pitch: game.pitch (name, wear)
  burst(p, v, pitch) {
    const dry = Math.min(1, (DRY[pitch?.name] ?? 0.4) + 0.5 * (pitch?.wear ?? 0));
    const speed = Math.hypot(v.x, v.y, v.z);
    const n = Math.round(dry * Math.min(1, speed / 30) * 14);
    for (let i = 0; i < n; i++) {
      const P = this.parts[this.next++ % this.parts.length];
      P.life = 0; P.max = 0.5 + Math.random() * 0.6;
      P.m.position.set(p.x + (Math.random() - 0.5) * 0.06, 0.03, p.z + (Math.random() - 0.5) * 0.06);
      // kicked forward along the ball's path and up, then slowed by the air
      P.v.set(v.x * 0.06 + (Math.random() - 0.5) * 0.6, 0.25 + Math.random() * 0.5, v.z * 0.06 + (Math.random() - 0.5) * 0.6);
      P.s0 = 0.04 + Math.random() * 0.04; P.s1 = 0.25 + Math.random() * 0.25 * dry;
      P.a = (0.25 + 0.35 * dry) * (0.6 + 0.4 * Math.random());
      P.m.visible = true;
    }
  }

  update(dt) {
    for (const P of this.parts) {
      if (!P.m.visible) continue;
      P.life += dt;
      const k = P.life / P.max;
      if (k >= 1) { P.m.visible = false; continue; }
      P.v.multiplyScalar(Math.exp(-3 * dt));
      P.v.y -= 0.15 * dt;
      P.m.position.addScaledVector(P.v, dt);
      const s = P.s0 + (P.s1 - P.s0) * (1 - (1 - k) ** 2);
      P.m.scale.set(s, s, s);
      P.m.material.opacity = P.a * (k < 0.1 ? k / 0.1 : (1 - k) ** 1.5);
    }
  }
}
