// Camera: behind the batsman at the crease; loosely follows the ball after a hit. The menu orbits
// the ground. A hold (the DRS ball-tracking view) can take over through `override`.
import * as THREE from 'three';
import { GROUND_CENTER } from './game.js';

// lower and closer than a broadcast view, so the ball's flight is seen against the dark sight screen
const CAM_POS = new THREE.Vector3(1.0, 1.95, 4.4);
const CAM_LOOK = new THREE.Vector3(0.1, 0.95, -12);
const CAM_FOV = 48;

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.pos = new THREE.Vector3(40, 25, 20);
    this.look = new THREE.Vector3(0, 0, -10);
    this.fov = camera.fov;
    this.tPos = new THREE.Vector3(); this.tLook = new THREE.Vector3();
    this.menuT = 0;
    this.overridden = false;
  }

  // override: { pos: Vector3, look: Vector3, fov?, k? } or a function (dt) => that
  update(dt, g, override) {
    const b = g.ball.p;
    let kPos, kLook, fov = CAM_FOV, snap = false;
    if (override) {
      const o = typeof override === 'function' ? override(dt) : override;
      if (!this.overridden) snap = true;
      this.overridden = true;
      this.tPos.copy(o.pos); this.tLook.copy(o.look); fov = o.fov ?? CAM_FOV;
      kPos = 1 - Math.exp(-(o.k ?? 3) * dt); kLook = 1 - Math.exp(-(o.k ?? 3) * 1.5 * dt);
    } else {
      if (this.overridden) snap = true; // cut straight back to the batting view
      this.overridden = false;
      if (g.state === 'menu') {
        this.menuT += dt * 0.06;
        const t = this.menuT;
        this.tPos.set(GROUND_CENTER.x + Math.sin(t) * 48, 16 + Math.sin(t * 1.7) * 3, GROUND_CENTER.z + Math.cos(t) * 48);
        this.tLook.set(0, 1, GROUND_CENTER.z);
        kPos = kLook = 1 - Math.exp(-2 * dt);
      } else {
        const following = g.batHit && (g.state === 'play' || g.state === 'result' || g.state === 'end');
        if (following) {
          const dist = Math.hypot(b.x, b.z + 1.5);
          this.tLook.set(b.x, Math.max(0, b.y), b.z);
          this.tPos.set(CAM_POS.x + b.x * 0.06, CAM_POS.y + Math.min(10, dist * 0.15), CAM_POS.z + Math.min(6, dist * 0.06));
        } else {
          this.tLook.copy(CAM_LOOK);
          this.tPos.copy(CAM_POS);
        }
        kPos = 1 - Math.exp(-(following ? 1.5 : 3) * dt);
        kLook = 1 - Math.exp(-(following ? 3 : 4) * dt);
      }
    }
    if (snap) { this.pos.copy(this.tPos); this.look.copy(this.tLook); this.fov = fov; }
    else {
      this.pos.lerp(this.tPos, kPos);
      this.look.lerp(this.tLook, kLook);
      this.fov += (fov - this.fov) * (1 - Math.exp(-4 * dt));
    }

    const o = window.camOverride; // debug: { pos: [x,y,z], look: [x,y,z] }
    const cam = this.cam;
    if (o) { cam.position.set(...o.pos); cam.lookAt(...o.look); return; }
    cam.position.copy(this.pos);
    cam.lookAt(this.look);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
