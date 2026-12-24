// A realistic cricket ball, generated in code: no image files.
//
// The ball is a high-poly sphere with physically based maps computed per texel on the true sphere
// (so nothing pinches at the poles or tears at the texture edge):
//  - albedo: cherry-red dyed leather with slight dye mottling, the cream thread of the stitched
//    seam, crevice darkening and a gold-foil maker's stamp;
//  - height -> normal map: pebbled leather grain, the raised lip of the primary seam with its
//    central join, six rows of stitches (three each side, slanted, sunk into thread holes), and the
//    two quarter seams, one on each half and set 90 degrees apart, as on a real four-piece ball;
//  - roughness/metalness and lacquer (clearcoat) maps.
// Ageing blends in what a ball collects over an innings: the lacquer wears off, the leather
// darkens to maroon-brown, scuffs, grass and pitch dust, dirty stitching and a flatter seam, with
// one side kept polished by the fielding side (the contrast that gives reverse swing).
// Motion: the seam is oriented from the physics (ball.seamN, the seam-plane normal, when present;
// otherwise the spin axis), the ball turns at its real spin rate, and fast spin smears the stitches
// into the pale ring you actually see on a spinning ball. A short streak stands in for the motion
// blur of a fast ball. Shadows are projected from the sun (and the four floodlights at night).
import * as THREE from 'three';

export const BALL_R = 0.036;          // 71-72 mm diameter (MCC Law 4)
const W = 1024, H = 512;              // texture size: ~0.22 mm per texel at the seam (the ball is never
                                      // more than ~100 px on screen)

// ---------------- small helpers ----------------
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const gauss = (x, s) => Math.exp(-(x * x) / (2 * s * s));

// 3D value noise (deterministic), sampled on the sphere surface itself.
function hash(i, j, k) {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const a = mix(hash(xi, yi, zi), hash(xi + 1, yi, zi), u), b = mix(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), u);
  const c = mix(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), u), d = mix(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), u);
  return mix(mix(a, b, v), mix(c, d, v), w);
}
function fbm(x, y, z, oct) {
  let s = 0, a = 0.5, f = 1;
  for (let o = 0; o < oct; o++) { s += a * vnoise(x * f, y * f, z * f); f *= 2.03; a *= 0.5; }
  return s;
}
// cellular-ish pebble grain: distance to the nearest jittered point (one cell layer)
function pebble(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let d1 = 9;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const cx = xi + i + hash(xi + i, yi + j, zi + k), cy = yi + j + hash(yi + j, zi + k, xi + i), cz = zi + k + hash(zi + k, xi + i, yi + j);
    const d = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
    if (d < d1) d1 = d;
  }
  return Math.sqrt(d1);
}

// A noise field over the sphere at lower resolution (for the slowly varying layers), sampled bilinearly.
function sphereField(fw, fh, fn) {
  const f = new Float32Array(fw * fh);
  for (let j = 0; j < fh; j++) {
    const theta = Math.PI * (1 - (j + 0.5) / fh), st = Math.sin(theta), ct = Math.cos(theta);
    for (let i = 0; i < fw; i++) {
      const phi = 2 * Math.PI * (i + 0.5) / fw;
      f[j * fw + i] = fn(-Math.cos(phi) * st, ct, Math.sin(phi) * st);
    }
  }
  return { f, fw, fh };
}
function sampleField(F, u, v) { // u, v in texels of the full map
  const x = (u + 0.5) * F.fw / W - 0.5, y = clamp((v + 0.5) * F.fh / H - 0.5, 0, F.fh - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
  const xa = ((x0 % F.fw) + F.fw) % F.fw, xb = (xa + 1) % F.fw, y1 = Math.min(F.fh - 1, y0 + 1);
  const a = F.f[y0 * F.fw + xa], b = F.f[y0 * F.fw + xb], c = F.f[y1 * F.fw + xa], d = F.f[y1 * F.fw + xb];
  return mix(mix(a, b, tx), mix(c, d, tx), ty);
}

// ---------------- the maker's stamp (gold foil) ----------------
// An original mark: an oval cartouche with the game's name, on one half of the ball.
function stampMask() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 512, 256);
  x.strokeStyle = '#fff'; x.fillStyle = '#fff';
  x.lineWidth = 9;
  x.beginPath(); x.ellipse(256, 128, 236, 112, 0, 0, Math.PI * 2); x.stroke();
  x.lineWidth = 3;
  x.beginPath(); x.ellipse(256, 128, 214, 94, 0, 0, Math.PI * 2); x.stroke();
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '800 62px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  x.fillText('CRICKET BLAST', 256, 108);
  x.font = '700 34px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  x.fillText('\u2605  156 g  \u2605  TEST  \u2605', 256, 166);
  const d = x.getImageData(0, 0, 512, 256).data;
  const m = new Float32Array(512 * 256);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4] / 255;
  return { m, w: 512, h: 256 };
}

// ---------------- map generation ----------------
// Per texel we know the point on the sphere. Coordinates used for the seam:
//   s = signed arc distance from the primary seam (m), + towards the "north" half
//   a = arc distance along the seam (m)
// three.js SphereGeometry: x = -cos(phi) sin(theta), y = cos(theta), z = sin(phi) sin(theta),
// u = phi / 2pi, uv.y = 1 - theta / pi. DataTexture row 0 is uv.y = 0 (the south pole).
const SEAM = {
  lipOff: 0.0007, lipSig: 0.00055, lipH: 0.00055,   // the two raised lips either side of the join
  joinSig: 0.00022, joinD: 0.00035,                  // the join itself
  bandW: 0.0062, bandH: 0.00012,                     // leather bunched up along the seam
  rows: [0.0018, 0.0031, 0.0044],                    // stitch rows each side
  stLen: 0.0031, stW: 0.0011, pitch: 0.0030, stH: 0.00038, slant: 0.55,
  qSig: 0.00018, qD: 0.00016,                        // quarter seams: a fine sunk join
};

function* generateBase() {
  const N = W * H, R = BALL_R;
  const height = new Float32Array(N);
  const thread = new Float32Array(N);   // 0..1 stitch thread coverage
  const cavity = new Float32Array(N);   // 0..1 crevice (ambient occlusion)
  const dye = new Float32Array(N);      // low-frequency dye variation
  const gold = new Float32Array(N);     // stamp
  const scuffN = new Float32Array(N), grassN = new Float32Array(N), dustN = new Float32Array(N);
  const stamp = stampMask();
  // slowly varying layers at reduced resolution
  const Fdye = sphereField(256, 128, (x, y, z) => fbm(x * 7 + 3.1, y * 7, z * 7, 4));
  const Fscuff = sphereField(1024, 512, (x, y, z) => fbm(x * 30 + 11, y * 90, z * 30, 5));
  const Fgrass = sphereField(256, 128, (x, y, z) => fbm(x * 5 + 40, y * 5, z * 5, 4));
  const Fdust = sphereField(512, 256, (x, y, z) => fbm(x * 14 - 7, y * 14, z * 14, 4));
  const Fund = sphereField(512, 256, (x, y, z) => fbm(x * 60, y * 60, z * 60, 3));
  // stamp placement: centred on the north half at phi = pi/2 (between the quarter seams), 17 mm from the seam
  const stampPhi = Math.PI / 2, stampS = 0.0175, stampW = 0.030, stampH = 0.015;

  for (let j = 0; j < H; j++) {
    const theta = Math.PI * (1 - (j + 0.5) / H);
    const st = Math.sin(theta), ct = Math.cos(theta);
    const s = R * (Math.PI / 2 - theta);       // + north
    const as = Math.abs(s);
    for (let i = 0; i < W; i++) {
      const phi = 2 * Math.PI * (i + 0.5) / W;
      const px = -Math.cos(phi) * st, py = ct, pz = Math.sin(phi) * st;
      const k = j * W + i;
      // leather grain: fine pebbling plus a little low-frequency undulation
      // pebbles about 0.5 mm across (72 cells per radian on a 36 mm ball)
      const g = pebble(px * 72, py * 72, pz * 72);
      let h = -0.000022 * g * g + 0.00004 * sampleField(Fund, i, j);
      dye[k] = sampleField(Fdye, i, j);
      scuffN[k] = sampleField(Fscuff, i, j);
      grassN[k] = sampleField(Fgrass, i, j);
      dustN[k] = sampleField(Fdust, i, j);

      // ---- primary seam ----
      let cav = 0, thr = 0;
      if (as < 0.0085) {
        h += SEAM.lipH * (gauss(s - SEAM.lipOff, SEAM.lipSig) + gauss(s + SEAM.lipOff, SEAM.lipSig));
        h -= SEAM.joinD * gauss(s, SEAM.joinSig);
        h += SEAM.bandH * (1 - smooth(SEAM.bandW - 0.0015, SEAM.bandW, as));
        cav += 0.85 * gauss(s, SEAM.joinSig * 1.6);
        // stitches: three rows each side, alternate rows offset, slanted away from the join
        const a = R * phi;
        for (let r = 0; r < 3; r++) {
          const off = SEAM.rows[r];
          for (const side of [1, -1]) {
            const ds = s - side * off;
            if (Math.abs(ds) > 0.0012) continue;
            const shift = (r * SEAM.pitch) / 3 + (side < 0 ? SEAM.pitch / 6 : 0);
            // local frame of the stitch: along the seam with a slant
            let u = ((a - shift) % SEAM.pitch + SEAM.pitch) % SEAM.pitch - SEAM.pitch / 2;
            const sl = SEAM.slant * side;
            const along = u * Math.cos(sl) + ds * Math.sin(sl);
            const across = -u * Math.sin(sl) + ds * Math.cos(sl);
            const e = (along / (SEAM.stLen / 2)) ** 2 + (across / (SEAM.stW / 2)) ** 2;
            if (e < 1) {
              // rounded thread profile, with the twist of the thread showing as fine diagonal ridges
              const id = Math.floor((a - shift) / SEAM.pitch);
              const jitter = 0.85 + 0.3 * hash(id, r, side + 7);
              const twist = 0.82 + 0.18 * Math.sin((along * 2.4 + across) * 2 * Math.PI / 0.00055);
              h += SEAM.stH * jitter * Math.sqrt(1 - e) * twist;
              thr = Math.max(thr, smooth(1, 0.5, e) * (0.88 + 0.12 * twist));
            } else {
              // the holes at each end, where the thread goes into the leather
              const holeA = Math.abs(along) - SEAM.stLen / 2;
              if (holeA > -0.0002 && holeA < 0.00045 && Math.abs(across) < SEAM.stW * 0.6) {
                h -= 0.00016 * gauss(holeA - 0.0001, 0.00015);
                cav = Math.max(cav, 0.6 * gauss(holeA - 0.0001, 0.0002));
              }
              cav = Math.max(cav, 0.35 * smooth(1.9, 1.0, e)); // shadowed edge around the thread
            }
          }
        }
      }
      // ---- quarter seams: north half along phi = 0 / pi, south half along phi = pi/2 / 3pi/2 ----
      if (as > 0.0007) {
        const qphi = s > 0 ? 0 : Math.PI / 2;
        let dphi = ((phi - qphi) % Math.PI + Math.PI) % Math.PI;
        if (dphi > Math.PI / 2) dphi -= Math.PI;
        const dq = R * st * dphi;                       // perpendicular distance to the quarter seam
        const fade = smooth(0.0007, 0.0035, as);        // runs into the primary seam
        h -= fade * SEAM.qD * gauss(dq, SEAM.qSig);
        h += fade * 0.00006 * (gauss(dq - 0.0005, 0.0003) + gauss(dq + 0.0005, 0.0003));
        cav = Math.max(cav, fade * 0.45 * gauss(dq, SEAM.qSig * 1.5));
      }
      // ---- stamp ----
      if (s > 0.006) {
        let dp = phi - stampPhi;
        const u = (R * st * dp) / stampW + 0.5, v = 0.5 - (s - stampS) / stampH;
        if (u > 0 && u < 1 && v > 0 && v < 1) {
          const sx = Math.floor(u * stamp.w), sy = Math.floor(v * stamp.h);
          const m = stamp.m[sy * stamp.w + sx];
          gold[k] = m;
          h -= 0.00004 * m;               // foil is pressed into the leather
        }
      }
      height[k] = h; thread[k] = thr; cavity[k] = clamp(cav, 0, 1);
    }
    yield;
  }

  // normal map from the height field (metric derivatives on the sphere)
  const normal = new Uint8Array(N * 4);
  const dv = (Math.PI * R) / H;
  for (let j = 0; j < H; j++) {
    const theta = Math.PI * (1 - (j + 0.5) / H);
    const du = Math.max((2 * Math.PI * R * Math.sin(theta)) / W, dv * 0.25);
    const jn = Math.min(H - 1, j + 1), js = Math.max(0, j - 1);
    for (let i = 0; i < W; i++) {
      const ie = (i + 1) % W, iw = (i - 1 + W) % W, k = j * W + i;
      const hx = (height[j * W + ie] - height[j * W + iw]) / (2 * du);
      const hy = (height[jn * W + i] - height[js * W + i]) / ((jn - js) * dv);
      let nx = -hx, ny = -hy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      normal[k * 4] = (nx / l * 0.5 + 0.5) * 255;
      normal[k * 4 + 1] = (ny / l * 0.5 + 0.5) * 255;
      normal[k * 4 + 2] = (nz / l * 0.5 + 0.5) * 255;
      normal[k * 4 + 3] = 255;
    }
    if ((j & 7) === 0) yield;
  }
  return { thread, cavity, dye, gold, scuffN, grassN, dustN, normal };
}

// Build albedo, roughness/metalness and lacquer maps for an age 0 (new) .. 1 (an old, used ball).
function* compose(base, age, out) {
  const { thread, cavity, dye, gold, scuffN, grassN, dustN } = base;
  const { albedo, rm, coat } = out;
  const R = BALL_R;
  for (let j = 0; j < H; j++) {
    const theta = Math.PI * (1 - (j + 0.5) / H);
    const s = R * (Math.PI / 2 - theta);
    // the north half is the side the fielders keep polished; the south half is let go rough
    const roughSide = smooth(-0.004, 0.004, -s);
    const seamZone = gauss(s, 0.004);
    for (let i = 0; i < W; i++) {
      const k = j * W + i, k4 = k * 4;
      // ---- leather colour (linear-ish values in sRGB bytes) ----
      const dv = dye[k] - 0.5;
      let r = 128 + 26 * dv, g = 12 + 5 * dv, b = 18 + 5 * dv;
      // ageing: dye darkens towards maroon-brown, more on the rough side
      const darken = age * (0.45 + 0.25 * roughSide);
      r = mix(r, 92, darken); g = mix(g, 26, darken); b = mix(b, 24, darken);
      // scuffs: abraded leather shows lighter, pinkish-tan fibres (mostly on the rough side and the seam)
      const sc = age * smooth(0.64 - 0.07 * roughSide - 0.05 * seamZone, 0.74, scuffN[k]) * (0.25 + 0.75 * roughSide + 0.4 * seamZone);
      r = mix(r, 150, sc * 0.6); g = mix(g, 74, sc * 0.6); b = mix(b, 64, sc * 0.6);
      // grass stain and pitch dust
      const gr = age * 0.18 * smooth(0.58, 0.78, grassN[k]);
      r = mix(r, 74, gr); g = mix(g, 82, gr); b = mix(b, 38, gr);
      const du = age * 0.3 * smooth(0.5, 0.75, dustN[k]);
      r = mix(r, 150, du * 0.6); g = mix(g, 118, du * 0.6); b = mix(b, 92, du * 0.6);
      // gold foil stamp (wears off)
      const gf = gold[k] * (1 - 0.85 * age) * (1 - 0.6 * sc);
      r = mix(r, 222, gf); g = mix(g, 176, gf); b = mix(b, 72, gf);
      // stitch thread: cream when new, dirty with use
      const th = thread[k];
      const tr = mix(226, 160, age), tg = mix(214, 138, age), tb = mix(186, 108, age);
      r = mix(r, tr, th); g = mix(g, tg, th); b = mix(b, tb, th);
      // crevices
      const ao = 1 - 0.55 * cavity[k];
      albedo[k4] = clamp(r * ao, 0, 255); albedo[k4 + 1] = clamp(g * ao, 0, 255); albedo[k4 + 2] = clamp(b * ao, 0, 255); albedo[k4 + 3] = 255;

      // ---- roughness (G) and metalness (B) ----
      let rough = mix(0.36, mix(0.48, 0.78, roughSide), age);
      rough = mix(rough, 0.95, sc * 0.8);
      rough = mix(rough, 0.72, th);
      rough = mix(rough, 0.3, gf);
      rm[k4] = 255; rm[k4 + 1] = rough * 255; rm[k4 + 2] = gf * 0.9 * 255; rm[k4 + 3] = 255;
      // ---- lacquer: full when new; the polished side keeps some, scuffs and thread have none ----
      let c = mix(1, mix(0.45, 0.0, roughSide), age) * (1 - sc) * (1 - 0.85 * th) * (1 - gf);
      coat[k4] = c * 255; coat[k4 + 1] = c * 255; coat[k4 + 2] = c * 255; coat[k4 + 3] = 255;
    }
    if ((j & 3) === 0) yield;
  }
}

// Rotational motion blur about the seam normal (the sphere's Y axis): every texel moves along its
// row, so the fully smeared map is each row's average.
function rowAverage(src, dst) {
  for (let j = 0; j < H; j++) {
    let r = 0, g = 0, b = 0;
    const o = j * W * 4;
    for (let i = 0; i < W; i++) { r += src[o + i * 4]; g += src[o + i * 4 + 1]; b += src[o + i * 4 + 2]; }
    r /= W; g /= W; b /= W;
    for (let i = 0; i < W; i++) { dst[o + i * 4] = r; dst[o + i * 4 + 1] = g; dst[o + i * 4 + 2] = b; dst[o + i * 4 + 3] = 255; }
  }
}

function dataTex(data, srgb) {
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// A small sky/ground environment just for the lacquer's reflections.
function ballEnvironment(renderer) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  const gr = x.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#6fa7e6'); gr.addColorStop(0.4, '#c4dcf2'); gr.addColorStop(0.5, '#8ea886');
  gr.addColorStop(0.62, '#4a7a33'); gr.addColorStop(1, '#2f5a22');
  x.fillStyle = gr; x.fillRect(0, 0, 256, 128);
  // stands around the horizon and a bright sun
  x.fillStyle = 'rgba(40,50,80,0.55)'; x.fillRect(0, 50, 256, 12);
  const sg = x.createRadialGradient(70, 26, 0, 70, 26, 18);
  sg.addColorStop(0, 'rgba(255,255,245,1)'); sg.addColorStop(1, 'rgba(255,255,245,0)');
  x.fillStyle = sg; x.fillRect(40, 0, 60, 60);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromEquirectangular(t).texture;
  pm.dispose(); t.dispose();
  return env;
}

// Run a generator in time slices so the page keeps rendering while the maps are built.
function sliced(gen, budget = 7) {
  return new Promise((resolve) => {
    const step = () => {
      const t = performance.now();
      let r;
      do { r = gen.next(); } while (!r.done && performance.now() - t < budget);
      if (r.done) resolve(r.value); else setTimeout(step, 0);
    };
    step();
  });
}

let BASE = null, BASE_P = null; // generated once, shared
function baseReady() { return BASE_P || (BASE_P = sliced(generateBase()).then((b) => (BASE = b))); }

// ---------------- the ball ----------------
export class BallView {
  // opts.variant: 'full' (default) | 'painted' (maps only, no raised seam geometry) | 'modelled'
  // (plain leather plus real seam/stitch geometry). Used by lab/ball.html to compare designs.
  constructor(renderer, opts = {}) {
    this.variant = opts.variant || 'full';
    this.group = new THREE.Group();     // positioned by the game; holds the oriented ball
    this.spinner = new THREE.Group();   // oriented: local Y = seam-plane normal
    this.group.add(this.spinner);
    this.age = -1; this.busy = false; this.wantAge = 0;
    this.spinAngle = 0;
    this.seamN = new THREE.Vector3(1, 0, 0);
    this.visScale = opts.visScale ?? 1.35;    // far away the ball is drawn larger so it stays readable

    const N = W * H * 4;
    this.maps = { albedo: new Uint8Array(N), rm: new Uint8Array(N), coat: new Uint8Array(N), blur: new Uint8Array(N) };
    this.tex = {
      map: dataTex(this.maps.albedo, true), rm: dataTex(this.maps.rm, false), coat: dataTex(this.maps.coat, false),
      blur: dataTex(this.maps.blur, true), normal: dataTex(new Uint8Array(N), false),
    };

    const painted = this.variant !== 'modelled';
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: painted ? this.tex.map : null,
      normalMap: painted ? this.tex.normal : null,
      normalScale: new THREE.Vector2(1, 1),
      roughnessMap: painted ? this.tex.rm : null,
      metalnessMap: painted ? this.tex.rm : null,
      roughness: 1, metalness: 1,
      clearcoat: 1, clearcoatMap: painted ? this.tex.coat : null, clearcoatRoughness: 0.16,
      envMap: renderer ? ballEnvironment(renderer) : null, envMapIntensity: 0.55,
    });
    if (!painted) { mat.color.set(0x9a1219); mat.roughness = 0.4; mat.metalness = 0; }
    // fast spin about the seam normal smears the map along its rows
    this.blurU = { value: 0 };
    if (painted) {
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uSpinBlur = this.blurU;
        sh.uniforms.mapBlur = { value: this.tex.blur };
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform float uSpinBlur;\nuniform sampler2D mapBlur;')
          .replace('#include <map_fragment>', `#ifdef USE_MAP
  vec4 sampledDiffuseColor = mix( texture2D( map, vMapUv ), texture2D( mapBlur, vMapUv ), uSpinBlur );
  diffuseColor *= sampledDiffuseColor;
#endif`);
      };
    }
    this.mat = mat;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 96, 64), mat);
    this.mesh.castShadow = false;       // shadows are projected (see BallShadows)
    this.spinner.add(this.mesh);

    if (this.variant !== 'painted') this.addSeamGeometry(this.variant === 'modelled');

    // motion streak (a stretched, faint copy of the ball behind it)
    this.streakMat = new THREE.MeshBasicMaterial({ color: 0x8a1a1e, transparent: true, opacity: 0, depthWrite: false });
    this.streak = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 16, 10), this.streakMat);
    this.streak.renderOrder = 4;
    this.streak.visible = false;
    this.streak.frustumCulled = false;

    // until the maps are built (a second or so, in slices), show a plain new-ball red
    this.pending = 0;
    this.fallback(true);
    this.ready = baseReady().then((b) => {
      this.tex.normal.image.data = b.normal;
      this.tex.normal.needsUpdate = true;
      return this.setAge(this.wantAge ?? 0, true);
    }).then(() => this.fallback(false));
  }

  fallback(on) {
    const m = this.mat;
    if (this.variant === 'modelled') return;
    if (on) { this._maps = { map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap, metalnessMap: m.metalnessMap, clearcoatMap: m.clearcoatMap };
      Object.assign(m, { map: null, normalMap: null, roughnessMap: null, metalnessMap: null, clearcoatMap: null, roughness: 0.4, metalness: 0 });
      m.color.set(0x8c0f16);
    } else if (this._maps) { Object.assign(m, this._maps, { roughness: 1, metalness: 1 }); m.color.set(0xffffff); this._maps = null; }
    m.needsUpdate = true;
  }

  // Raised seam lip (for the silhouette), and for the 'modelled' design the stitches as geometry.
  addSeamGeometry(withStitches) {
    const lipMat = new THREE.MeshPhysicalMaterial({ color: 0x74101a, roughness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    this.lipMat = lipMat;
    for (const side of [1, -1]) {
      const lip = new THREE.Mesh(new THREE.TorusGeometry(BALL_R * Math.cos(SEAM.lipOff / BALL_R), 0.00048, 8, 160), lipMat);
      lip.rotation.x = Math.PI / 2;
      lip.position.y = side * SEAM.lipOff * 0.98;
      lip.scale.z = 0.9;
      this.spinner.add(lip);
    }
    if (!withStitches) return;
    const thread = new THREE.MeshStandardMaterial({ color: 0xece4d2, roughness: 0.75 });
    this.threadMat = thread;
    const geo = new THREE.CapsuleGeometry(SEAM.stW / 2, SEAM.stLen - SEAM.stW, 3, 6);
    const n = Math.floor((2 * Math.PI * BALL_R) / SEAM.pitch);
    const inst = new THREE.InstancedMesh(geo, thread, n * 6);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qs = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 0.55);
    let c = 0;
    for (let r = 0; r < 3; r++) for (const side of [1, -1]) {
      const off = SEAM.rows[r], lat = (side * off) / BALL_R;
      const shift = (r * SEAM.pitch) / 3 + (side < 0 ? SEAM.pitch / 6 : 0);
      for (let s = 0; s < n; s++) {
        const phi = (s * SEAM.pitch + shift) / BALL_R + SEAM.stLen / 2 / BALL_R;
        const rr = BALL_R + 0.00012;
        p.set(-Math.cos(phi) * Math.cos(lat) * rr, Math.sin(lat) * rr, Math.sin(phi) * Math.cos(lat) * rr);
        // capsule axis (Y) along the seam tangent, slanted; its flat side facing out
        const out = p.clone().normalize();
        const tan = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi));
        const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(tan, out), tan, out);
        q.setFromRotationMatrix(basis);
        qs.setFromAxisAngle(new THREE.Vector3(0, 0, 1), SEAM.slant * side);
        q.multiply(qs);
        m.compose(p, q, sc);
        inst.setMatrixAt(c++, m);
      }
    }
    this.spinner.add(inst);
  }

  addTo(scene) { scene.add(this.group, this.streak); return this; }

  get position() { return this.group.position; }
  set visible(v) { this.group.visible = v; if (!v) this.streak.visible = false; }
  get visible() { return this.group.visible; }

  // age: 0 = new ball .. 1 = an old ball (roughly 40+ overs of use)
  setAge(age, force = false) {
    const a = Math.round(clamp(age, 0, 1) * 16) / 16;  // quantised: maps are rebuilt only on a change
    this.wantAge = a;
    if (!BASE || (a === this.age && !force) || this.busy) return this.ready || Promise.resolve();
    this.busy = true;
    // built in slices into the same arrays; the GPU copies are refreshed only when all is done
    return sliced(compose(BASE, a, this.maps)).then(() => {
      rowAverage(this.maps.albedo, this.maps.blur);
      for (const k of ['map', 'rm', 'coat', 'blur']) this.tex[k].needsUpdate = true;
      this.age = a;
      this.applyAgeLook(a);
      this.busy = false;
      if (this.wantAge !== a) return this.setAge(this.wantAge);
    });
  }

  applyAgeLook(a) {
    // the seam flattens and the lacquer goes with use
    const ns = 1 - 0.35 * a;
    this.mat.normalScale.set(ns, ns);
    this.mat.clearcoatRoughness = 0.16 + 0.3 * a;
    this.mat.envMapIntensity = 0.55 - 0.3 * a;
    if (this.lipMat) { this.lipMat.color.setRGB(0.45 - 0.15 * a, 0.06, 0.09); this.lipMat.clearcoat = 0.6 * (1 - a); }
    if (this.threadMat) this.threadMat.color.setRGB(0.92 - 0.25 * a, 0.89 - 0.3 * a, 0.82 - 0.35 * a);
    if (this.variant === 'modelled') this.mat.color.setRGB(0.6 - 0.2 * a, 0.07 + 0.02 * a, 0.1 - 0.01 * a);
    this.streakMat.color.setRGB(0.55 - 0.15 * a, 0.1, 0.11);
  }

  // Per frame. o: { v, w, seamN?, camera, dt, moving } (game physics vectors as {x,y,z})
  update(o) {
    const dt = o.dt || 1 / 60;
    // ---- orientation: local Y (seam normal) follows the physics seam normal, else the spin axis ----
    const w = o.w || { x: 0, y: 0, z: 0 };
    const wl = Math.hypot(w.x, w.y, w.z);
    if (o.seamN) this.seamN.set(o.seamN.x, o.seamN.y, o.seamN.z).normalize();
    else if (wl > 2 && o.moving) {
      // keep the seam-normal's sign stable as the axis changes
      const nx = w.x / wl, ny = w.y / wl, nz = w.z / wl;
      const sgn = nx * this.seamN.x + ny * this.seamN.y + nz * this.seamN.z < 0 ? -1 : 1;
      this.seamN.lerp(_v.set(nx * sgn, ny * sgn, nz * sgn), 1 - Math.exp(-30 * dt)).normalize();
    }
    // spin about the seam normal at the real rate (the part off the normal tumbles the seam: shown by
    // the normal itself moving, which the physics integrates)
    const wn = o.moving ? w.x * this.seamN.x + w.y * this.seamN.y + w.z * this.seamN.z : 0;
    this.spinAngle = (this.spinAngle + wn * dt) % (Math.PI * 2);
    _q.setFromUnitVectors(_Y, this.seamN);
    _q2.setFromAxisAngle(_Y, this.spinAngle);
    this.spinner.quaternion.copy(_q).multiply(_q2);
    // rotational blur: how far the surface turns during one frame
    const perFrame = Math.abs(wn) / 60;
    this.blurU.value = smooth(0.12, 0.9, perFrame);
    const ns = (1 - 0.35 * Math.max(0, this.age)) * (1 - 0.75 * this.blurU.value);
    this.mat.normalScale.set(ns, ns);
    // the foil stamp smears into the ring too: stop treating the smeared texels as metal
    if (this.mat.metalnessMap) this.mat.metalness = 1 - this.blurU.value;

    // ---- drawn size: true size close to the camera, larger far away so it stays readable ----
    let dist = 10;
    if (o.camera) dist = o.camera.position.distanceTo(this.group.getWorldPosition(_v));
    const sc = 1 + (this.visScale - 1) * smooth(3.5, 14, dist);
    this.group.scale.setScalar(sc);

    // ---- motion streak: the smear a fast ball leaves in the eye (~1/250 s) ----
    const v = o.v || { x: 0, y: 0, z: 0 }, sp = Math.hypot(v.x, v.y, v.z);
    if (o.moving && sp > 8 && this.group.visible) {
      const len = sp / 250;
      const r = BALL_R * sc;
      _v.set(v.x / sp, v.y / sp, v.z / sp);
      this.streak.position.copy(this.group.position).addScaledVector(_v, -len / 2);
      this.streak.quaternion.setFromUnitVectors(_Z, _v);
      this.streak.scale.set(sc * 0.92, sc * 0.92, (len + 2 * r) / (2 * BALL_R));
      // a moving sphere covers each point for 2r/|v| of the exposure
      this.streakMat.opacity = clamp((2 * r) / (len + 2 * r), 0, 0.55) * smooth(8, 20, sp);
      this.streak.visible = true;
    } else this.streak.visible = false;
  }
}
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _Y = new THREE.Vector3(0, 1, 0), _Z = new THREE.Vector3(0, 0, 1);

// ---------------- shadows ----------------
// The ball's shadow is projected along the light onto the ground: an ellipse stretched by the
// sun's low angle, sharp when the ball is low and soft and faint when it is high (the penumbra
// grows with height), plus a small contact shadow right under a ball on the ground. At night each
// floodlight tower casts its own faint shadow, the familiar four-way shadow of a floodlit match.
function softDiscTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.45, 'rgba(0,0,0,0.92)');
  g.addColorStop(0.7, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

export class BallShadows {
  constructor(scene, maxLights = 5) {
    const tex = softDiscTexture();
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.casts = [];
    for (let i = 0; i < maxLights; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, color: 0x000000, transparent: true, depthWrite: false, opacity: 0,
        polygonOffset: true, polygonOffsetFactor: -2 }));
      m.renderOrder = 2;
      m.frustumCulled = false;
      scene.add(m);
      this.casts.push(m);
    }
    this.contact = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, color: 0x000000, transparent: true, depthWrite: false, opacity: 0,
      polygonOffset: true, polygonOffsetFactor: -2 }));
    this.contact.renderOrder = 2;
    scene.add(this.contact);
  }

  // p: ball centre (THREE.Vector3); r: drawn radius; lights: [{dir:Vector3 (towards the light)} |
  // {pos:Vector3}], each with a strength 0..1; ground: y of the ground under the ball (0)
  update(p, r, lights, visible = true) {
    const h = Math.max(0, p.y - r);
    this.casts.forEach((m, i) => {
      const L = lights[i];
      if (!visible || !L || L.strength <= 0.01) { m.visible = false; return; }
      let dx, dy, dz;
      if (L.dir) { dx = L.dir.x; dy = L.dir.y; dz = L.dir.z; }
      else { dx = L.pos.x - p.x; dy = L.pos.y - p.y; dz = L.pos.z - p.z; }
      const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
      if (dy < 0.05) { m.visible = false; return; }
      // centre: the ball centre projected along the light ray onto the ground
      const t = p.y / dy;
      m.position.set(p.x - dx * t, 0.012 + i * 0.0004, p.z - dz * t);
      // a sphere's shadow on the ground: width 2r, length 2r / sin(elevation), along the light's azimuth
      const az = Math.atan2(dx, dz);
      m.rotation.set(0, az, 0);
      const pen = 1 + h * (L.dir ? 0.09 : 0.25);          // penumbra spreads with height
      const w = 2.3 * r * pen, l = (2.3 * r / dy) * pen;
      m.scale.set(w, 1, l);
      m.material.opacity = L.strength * clamp(0.85 / (pen * pen), 0.06, 0.85);
      m.visible = true;
    });
    // contact shadow: ambient occlusion right under the ball when it is near the ground
    const c = this.contact;
    c.visible = visible && h < 0.25;
    if (c.visible) {
      c.position.set(p.x, 0.0125, p.z);
      const s = 2.2 * r * (1 + h * 6);
      c.scale.set(s, 1, s);
      c.material.opacity = 0.55 * (1 - h / 0.25);
    }
  }
}
