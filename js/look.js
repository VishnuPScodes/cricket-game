// The look of the world: sky lighting (an environment map that matches the time of day), a gentle
// colour grade, atmospheric haze for depth, a generated pitch surface per pitch type, willow grain
// on the bat, and better skin and cloth for the players.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------- per time of day ----------------
// grade: saturation, contrast, shadow tint (lift), highlight tint (gain), vignette; haze: fog density
export const LOOK = {
  day: { sat: 0.92, contrast: 1.1, lift: [0.0, 0.012, 0.03], gain: [1.03, 1.0, 0.95], vign: 0.18, haze: 0.0021, env: 0.9, hemi: 0.5, exposure: 0.9 },
  dusk: { sat: 0.92, contrast: 1.08, lift: [0.02, 0.0, 0.04], gain: [1.08, 0.98, 0.88], vign: 0.24, haze: 0.0026, env: 0.7, hemi: 0.45, exposure: 0.95 },
  night: { sat: 0.88, contrast: 1.1, lift: [0.0, 0.01, 0.04], gain: [1.02, 1.0, 0.96], vign: 0.28, haze: 0.0018, env: 0.45, hemi: 0.3, exposure: 0.95 },
};

// ---------------- sky lighting ----------------
// An equirectangular picture of what surrounds the ground (sky, the sun, the ring of stands, the
// grass) filtered into an environment map, so every material is lit by the sky as well as the sun.
function envCanvas(sky, sunDir, tod) {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const col = (h) => '#' + new THREE.Color(h).getHexString();
  // sky: top -> horizon
  const g = x.createLinearGradient(0, 0, 0, H / 2);
  g.addColorStop(0, col(sky[0])); g.addColorStop(0.6, col(sky[1])); g.addColorStop(1, col(sky[2]));
  x.fillStyle = g; x.fillRect(0, 0, W, H / 2);
  // the ring of stands: up to ~18 degrees above the horizon, darker and busy
  const standTop = H / 2 - (18 / 90) * (H / 2);
  const sg = x.createLinearGradient(0, standTop, 0, H / 2);
  const standCol = tod === 'night' ? ['#141a2a', '#1d2436'] : tod === 'dusk' ? ['#3b3442', '#4c4450'] : ['#59657a', '#6d7486'];
  sg.addColorStop(0, standCol[0]); sg.addColorStop(1, standCol[1]);
  x.fillStyle = sg; x.fillRect(0, standTop, W, H / 2 - standTop);
  // roofs catching light along the top of the stands
  x.fillStyle = tod === 'night' ? 'rgba(255,240,210,0.5)' : 'rgba(235,240,245,0.55)';
  x.fillRect(0, standTop - 3, W, 3);
  // ground: grass, darker towards the nadir
  const gg = x.createLinearGradient(0, H / 2, 0, H);
  const grass = tod === 'night' ? ['#1f3a1a', '#0e1c0c'] : tod === 'dusk' ? ['#4c5a2c', '#26341a'] : ['#5c8f3c', '#33572a'];
  gg.addColorStop(0, grass[0]); gg.addColorStop(1, grass[1]);
  x.fillStyle = gg; x.fillRect(0, H / 2, W, H / 2);
  // the sun (or, at night, the floodlit glow overhead)
  const az = Math.atan2(sunDir.x, sunDir.z), el = Math.asin(clamp(sunDir.y, -1, 1));
  const sx = ((az / (2 * Math.PI)) + 0.5) * W, sy = (0.5 - el / Math.PI) * H;
  const r = tod === 'night' ? 40 : 14;
  const sun = x.createRadialGradient(sx, sy, 0, sx, sy, r * 3);
  const sc = tod === 'dusk' ? '255,190,120' : tod === 'night' ? '255,245,225' : '255,250,235';
  sun.addColorStop(0, `rgba(${sc},1)`); sun.addColorStop(0.25, `rgba(${sc},0.6)`); sun.addColorStop(1, `rgba(${sc},0)`);
  x.fillStyle = sun; x.fillRect(sx - r * 3, sy - r * 3, r * 6, r * 6);
  if (tod === 'night') {
    // four floodlight banks
    for (let k = 0; k < 4; k++) {
      const fx = (k / 4 + 0.125) * W, fy = H / 2 - (24 / 90) * (H / 2);
      const f = x.createRadialGradient(fx, fy, 0, fx, fy, 16);
      f.addColorStop(0, 'rgba(255,248,230,1)'); f.addColorStop(1, 'rgba(255,248,230,0)');
      x.fillStyle = f; x.fillRect(fx - 16, fy - 16, 32, 32);
    }
  }
  return c;
}

let pmrem = null;
export function applySkyLight(S, tod, T) {
  const r = S.renderer;
  if (!r) return;
  pmrem ??= new THREE.PMREMGenerator(r);
  const dir = new THREE.Vector3().copy(S.sun.position).sub(S.sun.target.position).normalize();
  const tex = new THREE.CanvasTexture(envCanvas(T.sky, dir, tod));
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const env = pmrem.fromEquirectangular(tex).texture;
  tex.dispose();
  S.scene.environment?.dispose?.();
  S.scene.environment = env;
  const L = LOOK[tod] || LOOK.day;
  // the sky now lights everything; the hemisphere light only fills in
  S.hemi.intensity = T.hemi[2] * L.hemi;
  S.scene.traverse((o) => {
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) if (m.isMeshStandardMaterial && m.userData.envK == null) m.envMapIntensity = L.env;
  });
  // haze: distant stands fade a little towards the horizon colour (aerial perspective)
  const horizon = new THREE.Color(T.sky[2]).lerp(new THREE.Color(T.fog), 0.5);
  S.scene.fog = new THREE.FogExp2(horizon, L.haze);
  if (S.post) S.post.setLook(L);
  if (r) r.toneMappingExposure = T.exposure * L.exposure;
}

// ---------------- post-processing: tone map, then a gentle grade ----------------
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, sat: { value: 1 }, contrast: { value: 1 }, vign: { value: 0.2 },
    lift: { value: new THREE.Vector3() }, gain: { value: new THREE.Vector3(1, 1, 1) },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat; uniform float contrast; uniform float vign;
    uniform vec3 lift; uniform vec3 gain; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, sat);
      // soft S-curve around mid grey
      c = clamp((c - 0.5) * contrast + 0.5, 0.0, 1.0);
      c = mix(c, c * c * (3.0 - 2.0 * c), (contrast - 1.0) * 1.5);
      // cool, slightly lifted shadows; warm highlights
      c += lift * (1.0 - l) * (1.0 - l);
      c *= mix(vec3(1.0), gain, smoothstep(0.35, 1.0, l));
      vec2 d = vUv - 0.5;
      c *= 1.0 - vign * smoothstep(0.15, 0.75, dot(d, d) * 2.2);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export function makePost(renderer, scene, camera) {
  // rendered at up to 1.5x pixel density: on high-DPI screens full 2x costs a lot for little gain
  const prOf = () => Math.min(renderer.getPixelRatio(), 1.5);
  const size = renderer.getSize(new THREE.Vector2()), pr = prOf();
  const rt = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pr);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new OutputPass());          // tone mapping + sRGB
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  return {
    composer, grade,
    render() { composer.render(); },
    setSize(w, h) { composer.setPixelRatio(prOf()); composer.setSize(w, h); },
    setLook(L) {
      const u = grade.uniforms;
      u.sat.value = L.sat; u.contrast.value = L.contrast; u.vign.value = L.vign;
      u.lift.value.set(...L.lift); u.gain.value.set(...L.gain);
    },
  };
}

// ---------------- the pitch ----------------
// A pitch is rolled clay with a thin cover of shaved grass. Generated per pitch type: base colour,
// how much green shows, the crack network (wider and more open on dry and dusty pitches), roller
// bands, the bowlers' footholes, the batter's guard mark and worn ends, with a height field turned
// into a normal map so the cracks and footholes catch the light.
const PITCH = {
  green: { base: [178, 166, 116], green: 0.55, crack: 0.0, crackW: 0.8, dust: 0.0, rough: 0.85 },
  flat: { base: [196, 178, 136], green: 0.22, crack: 0.25, crackW: 1.0, dust: 0.15, rough: 0.9 },
  dry: { base: [204, 182, 136], green: 0.1, crack: 0.65, crackW: 1.4, dust: 0.35, rough: 0.93 },
  dusty: { base: [212, 190, 146], green: 0.04, crack: 1.0, crackW: 1.9, dust: 0.65, rough: 0.96 },
};
function hash2(i, j) {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return mix(mix(hash2(xi, yi), hash2(xi + 1, yi), u), mix(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
}
const fbm = (x, y, o = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f); f *= 2.1; a *= 0.5; } return s; };

export function makePitchMaps(typeName = 'flat', wear = 0) {
  const P = PITCH[typeName] || PITCH.flat;
  const W = 512, H = 4096;                    // 6 mm per texel across, 5.5 mm along
  const PW = 3.05, PL = 22.6;                 // metres
  const mx = PW / W, mz = PL / H;
  const albedo = new Uint8ClampedArray(W * H * 4), rough = new Uint8ClampedArray(W * H * 4);
  const height = new Float32Array(W * H);
  // row -> z (metres): row 0 is the bowler's end (z = -21.36), the last row the batter's end (z = 1.24)
  const zOf = (j) => -21.36 + (j + 0.5) * mz;
  const cracks = P.crack * (0.7 + 0.6 * wear);
  const cell = 0.09 + 0.05 * (1 - P.crack);   // crack cells ~10-14 cm across
  for (let j = 0; j < H; j++) {
    const z = zOf(j);
    // ends: worn and bare near both creases, the strip between the stumps cleaner
    const nearBat = Math.exp(-((z + 0.9) ** 2) / 1.6), nearBowl = Math.exp(-((z + 19.2) ** 2) / 1.6);
    const ends = Math.max(nearBat, nearBowl);
    for (let i = 0; i < W; i++) {
      const xm = -PW / 2 + (i + 0.5) * mx, k = j * W + i, k4 = k * 4;
      let [r, g, b] = P.base;
      // clay mottling and roller bands
      const mot = fbm(xm * 3 + 7, z * 1.2, 4) - 0.5;
      const fine = vnoise(xm * 160, z * 160) - 0.5;
      const band = Math.sin((xm / 0.62) * Math.PI) * 0.5;
      const lum = 1 + 0.16 * mot + 0.07 * fine + 0.025 * band - 0.06 * ends * fbm(xm * 9, z * 9, 3);
      r *= lum; g *= lum; b *= lum;
      // shaved grass: fine strands, more down the middle than at the worn ends
      const strand = vnoise(xm * 420, z * 55) * vnoise(xm * 90 + 3, z * 90);
      const gk = clamp(P.green * (1.2 - ends) * smooth(0.18, 0.5, strand) * (0.6 + 0.8 * fbm(xm * 2, z * 0.8, 3)), 0, 0.85);
      r = mix(r, 112, gk); g = mix(g, 134, gk); b = mix(b, 70, gk);
      // dust: lighter, chalky patches on dry and dusty pitches, more at the ends
      const dk = P.dust * smooth(0.48, 0.75, fbm(xm * 4 + 30, z * 1.5, 4)) * (0.6 + 0.8 * ends);
      r = mix(r, 226, dk * 0.5); g = mix(g, 210, dk * 0.5); b = mix(b, 172, dk * 0.5);
      let h = 0.0003 * fine + 0.0006 * mot;
      // crack network: edges of jittered cells
      if (cracks > 0) {
        // warp the cell grid so the cracks wander instead of forming tiles
        const wx = (fbm(xm * 6 + 11, z * 6, 3) - 0.5) * 1.4, wz = (fbm(xm * 6 - 5, z * 6 + 9, 3) - 0.5) * 1.4;
        const cx = xm / cell + wx, cz = z / (cell * 1.25) + wz;
        const xi = Math.floor(cx), zi = Math.floor(cz);
        let d1 = 9, d2 = 9;
        for (let a = -1; a <= 1; a++) for (let c2 = -1; c2 <= 1; c2++) {
          const px = xi + a + hash2(xi + a, zi + c2), pz = zi + c2 + hash2(zi + c2 + 91, xi + a);
          const d = (cx - px) ** 2 + (cz - pz) ** 2;
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        const edge = Math.sqrt(d2) - Math.sqrt(d1);
        // not every cell edge has opened: the crack strength varies along the pitch
        // only some cell edges have opened, in runs along the pitch; the rest are hairline or closed
        const runs = fbm(xm * 5 + 50, z * 3.5, 4);
        const open = smooth(0.58 - 0.12 * cracks, 0.72 - 0.1 * cracks, runs) * cracks;
        const w = (0.02 + 0.03 * smooth(0.6, 0.85, runs)) * P.crackW;
        const ck = open * (1 - smooth(w * 0.4, w, edge));
        if (ck > 0) {
          r = mix(r, 92, ck * 0.85); g = mix(g, 74, ck * 0.85); b = mix(b, 50, ck * 0.85);
          h -= 0.004 * ck;
        }
      }
      // bowlers' footholes at the bowling end (both sides of the stumps) and the batter's guard mark
      for (const fx of [0.55, -0.55]) {
        const fh = Math.exp(-(((xm - fx) / 0.22) ** 2) - (((z + 19.6) / 0.45) ** 2)) * (0.45 + 0.55 * wear);
        if (fh > 0.02) { const t = fh * (0.6 + 0.4 * vnoise(xm * 60, z * 60)); r = mix(r, 150, t); g = mix(g, 124, t); b = mix(b, 88, t); h -= 0.012 * t; }
      }
      const guard = Math.exp(-((xm / 0.012) ** 2)) * smooth(-1.9, -1.4, z) * (1 - smooth(-1.25, -1.15, z));
      if (guard > 0.05) { r = mix(r, 140, guard * 0.7); g = mix(g, 118, guard * 0.7); b = mix(b, 86, guard * 0.7); h -= 0.0015 * guard; }
      // edges blend into the outfield grass
      const edgeK = smooth(PW / 2 - 0.18, PW / 2, Math.abs(xm));
      r = mix(r, 92, edgeK * 0.75); g = mix(g, 140, edgeK * 0.75); b = mix(b, 62, edgeK * 0.75);
      albedo[k4] = r; albedo[k4 + 1] = g; albedo[k4 + 2] = b; albedo[k4 + 3] = 255;
      const rr = clamp(P.rough - 0.08 * gk + 0.04 * fine, 0.5, 1);
      rough[k4] = 255; rough[k4 + 1] = rr * 255; rough[k4 + 2] = 0; rough[k4 + 3] = 255;
      height[k] = h;
    }
  }
  const normal = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    const hx = (height[j * W + Math.min(W - 1, i + 1)] - height[j * W + Math.max(0, i - 1)]) / (2 * mx);
    // rows run from the bowler's end (top of the texture, +v) to the batter's end
    const hy = (height[Math.max(0, j - 1) * W + i] - height[Math.min(H - 1, j + 1) * W + i]) / (2 * mz);
    const l = Math.hypot(hx, hy, 1);
    normal[k * 4] = (-hx / l * 0.5 + 0.5) * 255; normal[k * 4 + 1] = (-hy / l * 0.5 + 0.5) * 255;
    normal[k * 4 + 2] = (1 / l * 0.5 + 0.5) * 255; normal[k * 4 + 3] = 255;
  }
  const tex = (data, srgb) => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').putImageData(new ImageData(data, W, H), 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { map: tex(albedo, true), normalMap: tex(normal, false), roughnessMap: tex(rough, false) };
}

export function setPitchLook(S, pitch) {
  const mesh = S.stadium?.pitch;
  if (!mesh) return;
  const key = `${pitch?.name || 'flat'}:${Math.round((pitch?.wear || 0) * 4)}`;
  if (mesh.userData.lookKey === key) return;
  mesh.userData.lookKey = key;
  const m = makePitchMaps(pitch?.name || 'flat', pitch?.wear || 0);
  const old = mesh.material;
  mesh.material = new THREE.MeshStandardMaterial({ map: m.map, normalMap: m.normalMap, normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: m.roughnessMap, roughness: 1, metalness: 0, envMapIntensity: old.envMapIntensity ?? 1 });
  mesh.receiveShadow = true;
  for (const k of ['map', 'normalMap', 'roughnessMap']) old[k]?.dispose?.();
  old.dispose();
}

// ---------------- the bat: willow grain ----------------
// Straight grains running down the blade (a good bat has 8-12 visible on the face), slightly wavy,
// darker where the edges are oiled and towards the toe, computed in the shader from the blade's
// own coordinates so it wraps the edges and back correctly.
export function willowMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xe9cf9e, roughness: 0.5 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBatP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBatP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBatP;
float h1(float n){ return fract(sin(n) * 43758.5453); }
float n1(float x){ float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  // grain lines across the width (x), wavering gently down the blade (y)
  float x = vBatP.x * 95.0 + n1(vBatP.y * 6.0) * 0.8 + n1(vBatP.y * 23.0 + 4.0) * 0.15;
  float line = smoothstep(0.82, 0.97, abs(sin(x * 3.14159)));
  float fine = n1(vBatP.x * 900.0 + n1(vBatP.y * 40.0) * 3.0);
  float g = 1.0 - 0.16 * line - 0.05 * fine;
  // oiled edges and toe a touch darker and warmer
  float edge = smoothstep(0.042, 0.056, abs(vBatP.x));
  float toe = smoothstep(-0.36, -0.42, vBatP.y);
  diffuseColor.rgb *= g * mix(vec3(1.0), vec3(0.86, 0.76, 0.62), max(edge, toe * 0.6));
}`);
  };
  return m;
}

// ---------------- players: skin and cloth ----------------
// Skin gets a soft sheen at grazing angles (a stand-in for light scattering under the skin), a
// little specular, and no longer goes muddy when tinted dark; eyes get a wet glint; kit cloth gets
// a fabric sheen.
export function upgradeAvatarMaterials(obj, opts = {}) {
  obj.traverse((m) => {
    if (!m.isSkinnedMesh || !m.material) return;
    const src = m.material, mn = src.name || '';
    if (mn === 'Wolf3D_Skin' || mn === 'Wolf3D_Body') {
      const p = new THREE.MeshPhysicalMaterial({
        name: mn, map: src.map, normalMap: src.normalMap, color: src.color.clone(),
        roughness: 0.56, metalness: 0, specularIntensity: 0.45,
        sheen: 0.55, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.75, 0.42, 0.34),
      });
      // dark tones keep some of the texture's detail instead of going flat
      const c = p.color, lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      if (lum < 0.45) c.lerp(new THREE.Color(c.r * 1.25, c.g * 1.2, c.b * 1.15), 0.6);
      // less green bounce from the grass under the chin
      p.envMapIntensity = 0.6; p.userData.envK = 1;
      m.material = p;
    } else if (mn === 'Wolf3D_Eye') {
      m.material = src.clone(); m.material.roughness = 0.06; m.material.metalness = 0; m.material.envMapIntensity = 1.4;
    } else if (mn === 'Wolf3D_Teeth') {
      m.material = src.clone(); m.material.roughness = 0.35;
    } else if (mn === 'Wolf3D_Beard') {
      // facial hair on some players only
      if (!opts.beard) m.visible = false;
      else { m.material = src.clone(); m.material.color.setRGB(0.22, 0.17, 0.14); m.material.roughness = 0.8; }
    } else if (/Hair/i.test(mn)) {
      m.material = src.clone(); m.material.roughness = 0.62; m.material.color.multiplyScalar(0.85);
    } else if (/Outfit_Top|Outfit_Bottom/.test(mn)) {
      // kit: polyester sheen
      const p = new THREE.MeshPhysicalMaterial({
        name: mn, color: src.color.clone(), roughness: 0.88, metalness: 0,
        normalMap: src.normalMap, normalScale: src.normalScale?.clone?.() ?? new THREE.Vector2(0.6, 0.6),
        sheen: 0.35, sheenRoughness: 0.5, sheenColor: src.color.clone().lerp(new THREE.Color(1, 1, 1), 0.25),
      });
      m.material = p;
    }
  });
}
