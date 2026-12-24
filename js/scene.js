// Builds the 3D world: lighting, stadium, players, stumps, bat and ball.
import * as THREE from 'three';
import { BAT, BLADE_CENTER } from './bat.js';
import { BALL_R, STUMPS } from './physics.js';
import { buildStadium, blobTexture } from './stadium.js';
import { Character, makeBatMeshes, mat } from './models.js';
import { Avatar } from './avatar.js';
import { BallView, BallShadows } from './ball.js';
import { applySkyLight } from './look.js';

function makeStumps(z) {
  const g = new THREE.Group();
  const r = 0.019;
  const wood = mat(0xf6efdc, { roughness: 0.45 });
  const band = mat(0x1f4fbf, { roughness: 0.45 });
  const stumps = [];
  for (const x of [-STUMPS.halfWidth + r, 0, STUMPS.halfWidth - r]) {
    const s = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(r, r, STUMPS.height, 12), wood);
    post.castShadow = true;
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.001, r + 0.001, 0.22, 12), band);
    stripe.position.y = 0.05;
    s.add(post, stripe);
    s.position.set(x, STUMPS.height / 2, 0);
    g.add(s);
    stumps.push(s);
  }
  const bails = [];
  for (const x of [-0.055, 0.055]) {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.095, 3, 8), wood);
    b.rotation.z = Math.PI / 2;
    b.castShadow = true;
    b.position.set(x, STUMPS.height + 0.008, 0);
    g.add(b);
    bails.push(b);
  }
  g.position.z = z;
  g.userData = { stumps, bails };
  return g;
}

function ballTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  // red leather ball with a raised white-stitched seam
  x.fillStyle = '#d01a22'; x.fillRect(0, 0, 256, 128);
  x.fillStyle = '#a3121a'; x.fillRect(0, 58, 256, 12);
  x.fillStyle = '#f3efe4';
  for (let i = 0; i < 256; i += 6) { x.fillRect(i, 55, 3, 2); x.fillRect(i + 3, 71, 3, 2); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SKINS = [0x8d5a3b, 0xc08a5e, 0xa86f48, 0xe0b48f, 0x6e4329, 0xd29e76];
const pick = (a) => a[(Math.random() * a.length) | 0];

export function buildScene(renderer) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfe2f2, 160, 480);

  const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.05, 1200);

  const hemi = new THREE.HemisphereLight(0xd6ebff, 0x5b7d3a, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.position.set(22, 45, 18);
  sun.target.position.set(0, 0, -8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  // soft shadows: a slightly tighter frustum around the square sharpens contact shadows, and a
  // small blur radius softens the edges
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 3;
  Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 31, bottom: -31, near: 1, far: 130 });
  scene.add(sun, sun.target);

  const stadium = buildStadium(scene, renderer);
  const { crowd } = stadium;

  const stumps = makeStumps(0);
  const bowlerStumps = makeStumps(STUMPS.bowlerZ);
  scene.add(stumps, bowlerStumps);

  // ---- people ----
  const batKit = { shirt: 0x1846b8, trousers: 0x14337f, trim: 0xffd400, shoe: 0xffffff, longSleeves: true };
  const batsman = new Character(scene, { ...batKit, pads: true, gloves: 0xf4f4f4, headgear: 'helmet', helmet: 0x0b1d4f, skin: 0xb07a52, number: 7 });
  const nonStriker = new Character(scene, { ...batKit, pads: true, gloves: 0xf4f4f4, headgear: 'helmet', helmet: 0x0b1d4f, skin: 0x8d5a3b, number: 18 });
  const fieldKit = { shirt: 0xe2442f, trousers: 0x2a1a3f, trim: 0xffffff, shoe: 0xf4f4f4 };
  const bowler = new Character(scene, { ...fieldKit, headgear: null, skin: pick(SKINS), number: 9 });
  const fielders = [];
  for (let i = 0; i < 10; i++) {
    const keeper = i === 0;
    fielders.push(new Character(scene, {
      ...fieldKit,
      skin: pick(SKINS),
      headgear: keeper ? 'helmet' : Math.random() < 0.6 ? 'cap' : 'hat',
      helmet: 0x2a1a3f, capColor: 0x2a1a3f, hatColor: 0xf0ead8,
      pads: keeper, gloves: keeper ? 0xf2f2f2 : null, keeper, longSleeves: keeper,
      number: 10 + i,
    }));
  }
  const umpire = new Character(scene, { shirt: 0x9ad0ff, trousers: 0x1a1a1a, trim: 0x9ad0ff, shoe: 0x111111, headgear: 'hat', hatColor: 0xf5f2e8, skin: pick(SKINS), longSleeves: true });

  // skinned human bodies driven by the procedural rigs
  const people = [batsman, nonStriker, bowler, ...fielders, umpire];
  for (const c of people) c.avatar = new Avatar(scene, c);

  // soft blob shadows (players outside the shadow camera stay grounded)
  const blobTex = blobTexture();
  const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false });
  const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const blobs = [];
  for (const c of [bowler, umpire, nonStriker, ...fielders]) {
    const b = new THREE.Mesh(blobGeo, blobMat);
    b.scale.set(0.9, 1, 0.9);
    b.renderOrder = 1;
    scene.add(b);
    blobs.push({ mesh: b, ch: c });
  }

  // ---- bat (physics-driven) and the non-striker's bat ----
  const bat = makeBatMeshes(BAT, BLADE_CENTER);
  bat.matrixAutoUpdate = false;
  scene.add(bat);
  const bat2 = makeBatMeshes(BAT, BLADE_CENTER);
  scene.add(bat2);

  // ---- ball: a generated, physically based cricket ball (see ball.js), with projected shadows ----
  const ballView = new BallView(renderer).addTo(scene);
  const ball = ballView;            // S.ball.position / .visible are what the game drives
  const ballShadows = new BallShadows(scene, 5);
  // where the delivery pitched: a fading ring on the pitch
  const pitchMark = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.11, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  pitchMark.renderOrder = 3;
  scene.add(pitchMark);
  // the predicted pitching spot, shown briefly as the bowler lets go (see main.js)
  // A cool light-blue glow with a bright ring and a thin dark edge: it stands out from the warm clay
  // of every pitch type (light or dark) without looking like a hard target.
  const lengthGuide = new THREE.Mesh(new THREE.CircleGeometry(0.46, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0x2fb8ff) } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz / 0.46; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uOpacity; uniform vec3 uColor; varying vec2 vP;
      void main(){
        float r = length(vP);
        float fill = smoothstep(0.8, 0.0, r) * 0.78;                   // soft glow inside
        float ring = smoothstep(0.1, 0.0, abs(r - 0.64)) * 1.0;        // bright ring
        float edge = smoothstep(0.07, 0.0, abs(r - 0.74)) * 0.55;        // thin dark edge outside it
        float a = max(max(fill, ring), edge);
        vec3 c = mix(uColor, vec3(0.03, 0.08, 0.12), edge / max(a, 1e-3) * step(ring, edge));
        c = mix(c, vec3(0.75, 0.95, 1.0), ring * 0.3);
        gl_FragColor = vec4(c, a * uOpacity);
      }`,
  }));
  lengthGuide.renderOrder = 3;
  lengthGuide.visible = false;
  scene.add(lengthGuide);

  const S = { people, pitchMark, scene, camera, sun, hemi, stadium, renderer, stumps, bowlerStumps, batsman, nonStriker, bat, bat2, ball, ballView, ballShadows, lengthGuide, bowler, fielders, umpire, blobs, crowd };
  S.wear = buildWear(scene, blobTex);
  S.tracking = buildTracking(scene);
  return S;
}

// ---------------- v2: time of day ----------------
// day: high sun; dusk: low warm sun, orange sky, lights coming on; night: floodlit.
const TOD = {
  day: { sky: [0x1d63c4, 0x6fa9e6, 0xdbeaf6], fog: 0xcfe2f2, hemi: [0xd6ebff, 0x5b7d3a, 1.1], sun: [0xfff1dc, 2.6, [22, 45, 18]], lamps: 1.2, flood: 0, exposure: 1.05, clouds: 0.75, cloudTint: 0xffffff },
  dusk: { sky: [0x2b2a5c, 0xc4607a, 0xffb36b], fog: 0xd99a74, hemi: [0xffc9a0, 0x3d4a2a, 0.75], sun: [0xffa860, 2.2, [-50, 16, -28]], lamps: 2.2, flood: 0.4, exposure: 1.0, clouds: 0.85, cloudTint: 0xffb38a },
  night: { sky: [0x02040b, 0x08122a, 0x1a2540], fog: 0x0b1020, hemi: [0x8fa6d8, 0x1d2a16, 0.4], sun: [0xf2f6ff, 1.8, [6, 50, 10]], lamps: 4, flood: 1, exposure: 1.1, clouds: 0.12, cloudTint: 0x404a66 },
};
export const TIMES_OF_DAY = Object.keys(TOD);

export function setTimeOfDay(S, mode = 'day') {
  const T = TOD[mode] || TOD.day, st = S.stadium;
  const u = st.sky.material.uniforms;
  u.top.value.set(T.sky[0]); u.mid.value.set(T.sky[1]); u.bot.value.set(T.sky[2]);
  S.scene.fog.color.set(T.fog);
  S.hemi.color.set(T.hemi[0]); S.hemi.groundColor.set(T.hemi[1]); S.hemi.intensity = T.hemi[2];
  // at night the shadow-casting key light stands in for the floodlights overhead
  S.sun.color.set(T.sun[0]); S.sun.intensity = T.sun[1]; S.sun.position.set(...T.sun[2]);
  st.lampMat.emissiveIntensity = T.lamps;
  st.clouds.forEach((c) => { c.material.opacity = T.clouds; c.material.color.set(T.cloudTint); });
  if (S.renderer) S.renderer.toneMappingExposure = T.exposure;
  // floodlights: spot lights from the four towers (no shadows)
  if (!S.floods) {
    S.floods = st.lampHeads.map((p) => {
      const l = new THREE.SpotLight(0xfff4e0, 0, 0, 0.42, 0.7, 0);
      l.position.copy(p);
      l.target.position.set(0, 0, -10);
      S.scene.add(l, l.target);
      return l;
    });
  }
  S.floods.forEach((l) => { l.intensity = T.flood * 1.4; });
  S.timeOfDay = mode;
  applySkyLight(S, mode, T);   // sky lighting, haze and colour grade for this time of day
}

// ---------------- v2: pitch wear (footmarks, scuffs where the ball pitched) ----------------
function buildWear(scene, blobTex) {
  const MAX = 240;
  const mat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0x5a3c1c, transparent: true, opacity: 0.38, depthWrite: false });
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, mat, MAX);
  mesh.count = 0; mesh.renderOrder = 1; mesh.frustumCulled = false;
  scene.add(mesh);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let n = 0;
  return {
    mesh,
    get count() { return n; },
    // a mark of w x l metres at (x, z), rotated by yaw
    add(x, z, w = 0.14, l = 0.28, yaw = 0) {
      q.setFromAxisAngle(up, yaw);
      p.set(x, 0.009 + (n % 7) * 0.0002, z);
      sc.set(w, 1, l);
      mesh.setMatrixAt(n % MAX, m4.compose(p, q, sc));
      n++;
      mesh.count = Math.min(n, MAX);
      mesh.instanceMatrix.needsUpdate = true;
    },
    clear() { n = 0; mesh.count = 0; },
  };
}

// ---------------- v2: ball tracking (hawk-eye style, for LBW decisions) ----------------
function buildTracking(scene) {
  const g = new THREE.Group();
  g.visible = false;
  scene.add(g);
  const flat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide });
  const W = STUMPS.halfWidth + BALL_R; // the "in line" zone
  const inZone = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, 20.12).rotateX(-Math.PI / 2), flat(0x2bd17e, 0.3));
  inZone.position.set(0, 0.011, -10.06);
  const offZone = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 20.12).rotateX(-Math.PI / 2), flat(0x3a7bd5, 0.2));
  offZone.position.set(W + 0.6, 0.011, -10.06);
  const legZone = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 20.12).rotateX(-Math.PI / 2), flat(0xe2232f, 0.2));
  legZone.position.set(-W - 0.6, 0.011, -10.06);
  const pitchDot = new THREE.Mesh(new THREE.CircleGeometry(0.08, 24).rotateX(-Math.PI / 2), flat(0xffffff, 0.95));
  const impactDot = new THREE.Mesh(new THREE.CircleGeometry(0.065, 24), flat(0xffffff, 0.95));
  const stumpBox = new THREE.Mesh(new THREE.BoxGeometry(STUMPS.halfWidth * 2, STUMPS.height, 0.05), flat(0xffffff, 0.25));
  stumpBox.position.set(0, STUMPS.height / 2, 0);
  const real = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xeef0ff, transparent: true, opacity: 0.9 }));
  const proj = new THREE.Mesh(new THREE.BufferGeometry(), flat(0x6fd3ff, 0.55));
  const ballEnd = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff3b3b }));
  g.add(inZone, offZone, legZone, pitchDot, impactDot, stumpBox, real, proj, ballEnd);
  g.traverse((m) => { m.renderOrder = 4; });
  const GREEN = 0x2bd17e, RED = 0xe2232f, AMBER = 0xffb000;
  const tube = (pts) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(16, pts.length * 8), BALL_R, 10, false);
  const st = { t: 0, dur: 2.4, realN: 0, projN: 0 };
  return {
    group: g,
    get visible() { return g.visible; },
    show(tr) {
      const V = (p) => new THREE.Vector3(p.x, p.y ?? BALL_R, p.z);
      const imp = tr.impact ? V(tr.impact) : new THREE.Vector3(0, 0.4, -1.3);
      const pit = tr.pitch ? new THREE.Vector3(tr.pitch.x, BALL_R, tr.pitch.z) : new THREE.Vector3(imp.x, BALL_R, -6);
      let pts = (tr.path || []).map(V);
      if (pts.length < 3) {
        // no path given: release -> pitch -> impact, then straight on to the stumps
        const rel = new THREE.Vector3(0.4, 2.1, -18.6);
        pts = [rel, rel.clone().lerp(pit, 0.5).setY((rel.y + pit.y) / 2 + 0.15), pit, pit.clone().lerp(imp, 0.5).setY((pit.y + imp.y) / 2 + 0.05), imp];
        const d = imp.clone().sub(pit).normalize();
        const k = (0.05 - imp.z) / Math.max(0.2, d.z);
        pts.push(imp.clone().addScaledVector(d, k * 0.5), imp.clone().addScaledVector(d, k));
      }
      // split at the impact: the real flight, then the projection on to the stumps
      let cut = pts.findIndex((p) => p.z > imp.z - 1e-3);
      if (cut < 0) cut = pts.length;
      const realPts = pts.slice(0, cut).concat([imp]);
      const projPts = [imp].concat(pts.slice(cut));
      real.geometry.dispose(); proj.geometry.dispose();
      real.geometry = realPts.length >= 2 ? tube(realPts) : new THREE.BufferGeometry();
      proj.geometry = projPts.length >= 2 ? tube(projPts) : new THREE.BufferGeometry();
      st.realN = real.geometry.index ? real.geometry.index.count : 0;
      st.projN = proj.geometry.index ? proj.geometry.index.count : 0;
      real.geometry.setDrawRange(0, 0); proj.geometry.setDrawRange(0, 0);
      ballEnd.position.copy(projPts[projPts.length - 1]);
      ballEnd.material.color.set(tr.hitting ? RED : GREEN);
      pitchDot.position.copy(pit).setY(0.013);
      const pitchOk = tr.pitchedInLine || tr.pitchSide === 'off';
      pitchDot.material.color.set(tr.umpiresCall?.pitching ? AMBER : pitchOk ? GREEN : RED);
      impactDot.position.copy(imp).add(new THREE.Vector3(0, 0, -0.05));
      impactDot.material.color.set(tr.umpiresCall?.impact ? AMBER : tr.inLine ? GREEN : RED);
      stumpBox.material.color.set(tr.umpiresCall?.wickets ? AMBER : tr.hitting ? RED : 0xffffff);
      pitchDot.visible = impactDot.visible = ballEnd.visible = false;
      st.t = 0;
      g.visible = true;
    },
    // the path is drawn progressively: the real flight first, then the projection
    update(dt) {
      if (!g.visible) return;
      st.t += dt;
      const a = Math.min(1, st.t / (st.dur * 0.55)), b = Math.min(1, Math.max(0, (st.t - st.dur * 0.6) / (st.dur * 0.4)));
      real.geometry.setDrawRange(0, Math.floor((st.realN * a) / 3) * 3);
      proj.geometry.setDrawRange(0, Math.floor((st.projN * b) / 3) * 3);
      pitchDot.visible = st.t > st.dur * 0.25;
      impactDot.visible = a >= 1;
      ballEnd.visible = b >= 1;
    },
    hide() { g.visible = false; },
  };
}

// ---------------- v2: the ball gets scuffed and darker as it ages ----------------
export function setBallAge(S, balls) {
  // about 40 overs to look properly old
  S.ballView.setAge(Math.max(0, balls) / 240);
}


// The lights the ball's projected shadows come from: the sun by day, the four floodlight towers at night.
export function ballShadowLights(S) {
  const out = [];
  const tod = S.timeOfDay || 'day';
  const sunK = tod === 'night' ? 0.25 : tod === 'dusk' ? 0.75 : 1;
  out.push({ dir: _sd.copy(S.sun.position).sub(S.sun.target.position).normalize(), strength: sunK });
  (S.floods || []).forEach((l, i) => {
    const k = Math.min(1, l.intensity / 1.4);
    if (!_fp[i]) _fp[i] = new THREE.Vector3();
    if (k > 0.05) out.push({ pos: _fp[i].copy(l.position), strength: 0.42 * k });
  });
  return out;
}
const _sd = new THREE.Vector3(), _fp = [];
