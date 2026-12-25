// Broadcast graphics: between-over stats card (wagon wheel, pitch map, speed gun), ball-tracking
// verdict boxes, review banner, letterbox, timing flash, help panel, cut dip.
// Plain DOM + 2D canvas; styles live in broadcast.css.
const GC = { x: 0, z: -10.06 }, BR = 62, INNER = 27.4;
let built = false;
const el = {};
const timers = {};
const mk = (tag, cls, parent = document.body, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  parent.appendChild(e);
  return e;
};
const later = (key, ms, fn) => { clearTimeout(timers[key]); timers[key] = setTimeout(fn, ms); };

export function initBroadcast() {
  if (built || typeof document === 'undefined') return;
  built = true;
  // over stats card
  el.over = mk('div', 'bc-over bc-hidden');
  el.over.id = 'bcOver';
  el.over.innerHTML = `
    <div class="bc-card">
      <div class="bc-title"><span class="bc-title-main"></span><span class="bc-title-sub"></span></div>
      <div class="bc-grid">
        <div class="bc-panel"><h4>WAGON WHEEL</h4><canvas width="300" height="300" class="bc-wagon"></canvas><div class="bc-legend"><i class="l1"></i>1-3 <i class="l4"></i>4 <i class="l6"></i>6</div></div>
        <div class="bc-panel"><h4>PITCH MAP</h4><canvas width="170" height="300" class="bc-pitch"></canvas></div>
        <div class="bc-panel bc-speed"><h4>SPEED GUN</h4><div class="bc-bars"></div><div class="bc-speedsum"></div></div>
      </div>
      <div class="bc-rates"></div>
      <div class="bc-hint">Press <kbd>Enter</kbd> to continue</div>
    </div>`;
  el.overTitle = el.over.querySelector('.bc-title-main');
  el.overSub = el.over.querySelector('.bc-title-sub');
  el.wagon = el.over.querySelector('.bc-wagon');
  el.pitch = el.over.querySelector('.bc-pitch');
  el.bars = el.over.querySelector('.bc-bars');
  el.speedSum = el.over.querySelector('.bc-speedsum');
  el.rates = el.over.querySelector('.bc-rates');
  // DRS verdict boxes
  el.drs = mk('div', 'bc-drs bc-hidden');
  el.drs.id = 'bcDrs';
  // review banner
  el.review = mk('div', 'bc-review bc-hidden');
  el.review.id = 'bcReview';
  // letterbox bars (ball-tracking view)
  el.lbTop = mk('div', 'bc-letterbox top');
  el.lbBot = mk('div', 'bc-letterbox bottom');
  // timing flash
  el.timing = mk('div', 'bc-timing');
  el.timing.id = 'bcTiming';
  // help
  el.help = mk('div', 'bc-help bc-hidden');
  el.help.id = 'bcHelp';
  el.helpExtra = [];
  renderHelp();
  // camera cut dip
  el.cut = mk('div', 'bc-cut');
  // generic banner
  el.banner = mk('div', 'bc-banner');
}

// ---------------- over stats ----------------
const runsColor = (r) => (r >= 6 ? '#ffc21a' : r >= 4 ? '#2bd1a0' : r > 0 ? '#9cc0ff' : '#8892a8');
function outcomeColor(o) {
  if (typeof o === 'number') return o >= 4 ? '#ffc21a' : o > 0 ? '#ffffff' : '#7f889c';
  const s = String(o ?? '').toLowerCase();
  if (/wicket|out|bowled|caught|lbw/.test(s) && !/not out/.test(s)) return '#ff4b4b';
  if (/four|six|boundary/.test(s)) return '#ffc21a';
  if (/dot|^0$|no run|beaten|defended|leave/.test(s)) return '#7f889c';
  if (/wide|no ?ball/.test(s)) return '#ff9a3c';
  return '#ffffff';
}

function drawWagon(cv, wagon) {
  const c = cv.getContext('2d'), W = cv.width, H = cv.height, s = (W / 2 - 8) / BR;
  const X = (x) => W / 2 + (x - GC.x) * s, Y = (z) => H / 2 + (z - GC.z) * s; // up = -z, right = +x
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#2f7a33'; c.beginPath(); c.arc(W / 2, H / 2, BR * s, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 2; c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.3)'; c.setLineDash([4, 4]); c.lineWidth = 1;
  c.beginPath(); c.arc(W / 2, H / 2, INNER * s, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
  c.fillStyle = '#c9b78a'; c.fillRect(X(-1.5), Y(-20.12), 3 * s, 20.12 * s);
  const ox = X(0), oy = Y(0);
  c.lineCap = 'round';
  for (const w of wagon || []) {
    c.strokeStyle = runsColor(w.runs); c.lineWidth = w.runs >= 4 ? 2.5 : 1.8;
    c.beginPath(); c.moveTo(ox, oy); c.lineTo(X(w.x), Y(w.z)); c.stroke();
    c.fillStyle = c.strokeStyle; c.beginPath(); c.arc(X(w.x), Y(w.z), 2.5, 0, Math.PI * 2); c.fill();
  }
  c.fillStyle = '#fff'; c.font = '600 11px "Barlow Condensed", sans-serif'; c.textAlign = 'center';
  c.fillText('OFF', W - 22, H / 2); c.fillText('LEG', 22, H / 2);
}

function drawPitch(cv, pm) {
  const c = cv.getContext('2d'), W = cv.width, H = cv.height;
  const top = 18, bot = H - 10, L = 20.12, sy = (bot - top) / L, sx = (W - 40) / 3;
  // viewed from the bowler's end: batter's stumps (z=0) at the top; batter's off side (+x) on screen left
  const X = (x) => W / 2 - x * sx, Y = (z) => top + (-z) * sy;
  c.clearRect(0, 0, W, H);
  const bands = [[0, -2, 'YORKER', '#3a4c7a'], [-2, -5, 'FULL', '#33476f'], [-5, -8, 'GOOD', '#2c3f63'], [-8, -L, 'SHORT', '#263655']];
  for (const [z0, z1, name, col] of bands) {
    c.fillStyle = col; c.fillRect(X(1.5), Y(z0), 3 * sx, (z0 - z1) * sy);
    c.fillStyle = 'rgba(255,255,255,0.45)'; c.font = '600 10px "Barlow Condensed", sans-serif'; c.textAlign = 'left';
    c.save(); c.translate(4, Y(z0) + 4); c.rotate(Math.PI / 2); c.fillText(name, 0, 0); c.restore();
  }
  c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 1;
  for (const z of [-1.22, -L + 1.22]) { c.beginPath(); c.moveTo(X(1.5), Y(z)); c.lineTo(X(-1.5), Y(z)); c.stroke(); }
  c.fillStyle = '#f6efdc';
  for (const z of [0, -L]) c.fillRect(X(0.114), Y(z) - 2, 0.228 * sx, 4);
  const n = (pm || []).length;
  (pm || []).forEach((p, i) => {
    const recent = i >= n - 6;
    c.globalAlpha = recent ? 1 : 0.25;
    c.fillStyle = outcomeColor(p.outcome);
    c.beginPath(); c.arc(X(Math.max(-1.5, Math.min(1.5, p.x))), Y(Math.max(-L, Math.min(0, p.z))), recent ? 5 : 3.5, 0, Math.PI * 2); c.fill();
    if (recent) { c.strokeStyle = 'rgba(0,0,0,0.6)'; c.stroke(); }
  });
  c.globalAlpha = 1;
}

function drawSpeeds(speeds) {
  const last = (speeds || []).slice(-6).filter((v) => Number.isFinite(v));
  const max = Math.max(160, ...last);
  el.bars.innerHTML = last.length ? last.map((v, i) =>
    `<div class="bc-bar"><span class="bc-ball">${i + 1}</span><i style="width:${(100 * v / max).toFixed(1)}%"></i><b>${v.toFixed(1)}</b></div>`).join('')
    : '<div class="bc-empty">No deliveries</div>';
  if (last.length) {
    const avg = last.reduce((a, b) => a + b, 0) / last.length;
    el.speedSum.innerHTML = `<span>MAX <b>${Math.max(...last).toFixed(1)}</b></span><span>AVG <b>${avg.toFixed(1)}</b></span><span>km/h</span>`;
  } else el.speedSum.innerHTML = '';
}

export function showOverStats(game = {}, info = {}) {
  initBroadcast();
  const st = info.stats || game.stats || {};
  el.overTitle.textContent = `END OF OVER ${info.over ?? Math.floor((game.balls || 0) / 6)}`;
  el.overSub.textContent = game.bowlerInfo?.name ? `Bowler: ${game.bowlerInfo.name}` : '';
  drawWagon(el.wagon, st.wagon);
  drawPitch(el.pitch, st.pitchMap);
  drawSpeeds(st.speeds);
  const balls = game.balls || 0, runs = game.runs || 0;
  const crr = balls ? (runs / balls) * 6 : 0;
  let rrr = '-';
  if (game.target && game.totalBalls) {
    const left = game.totalBalls - balls, need = game.target - runs;
    rrr = left > 0 ? Math.max(0, (need / left) * 6).toFixed(2) : '-';
  }
  el.rates.innerHTML = `<div><span>THIS OVER</span><b>${info.runs ?? '-'}</b></div><div><span>SCORE</span><b>${runs}/${game.wkts ?? 0}</b></div>`
    + `<div><span>CURRENT RR</span><b>${crr.toFixed(2)}</b></div><div><span>REQUIRED RR</span><b>${rrr}</b></div>`;
  el.over.classList.remove('bc-hidden', 'bc-out');
  void el.over.offsetWidth;
  el.over.classList.add('bc-in');
}
export function hideOverStats() {
  if (!built || el.over.classList.contains('bc-hidden')) return;
  el.over.classList.remove('bc-in');
  el.over.classList.add('bc-out');
  later('over', 300, () => el.over.classList.add('bc-hidden'));
}
export const overStatsVisible = () => built && !el.over.classList.contains('bc-hidden') && !el.over.classList.contains('bc-out');

// ---------------- ball tracking verdicts ----------------
export function showDRS(tr = {}, out = false) {
  initBroadcast();
  const uc = tr.umpiresCall || {};
  const row = (label, ok, text, call) => ({ label, cls: call ? 'amber' : ok ? 'green' : 'red', text: call ? "UMPIRE'S CALL" : text });
  const pitching = tr.pitchedInLine
    ? row('PITCHING', true, 'IN LINE', uc.pitching)
    : tr.pitchSide === 'off' ? row('PITCHING', true, 'OUTSIDE OFF', uc.pitching) : row('PITCHING', false, 'OUTSIDE LEG', uc.pitching);
  const rows = [pitching, row('IMPACT', !!tr.inLine, tr.inLine ? 'IN LINE' : 'OUTSIDE', uc.impact),
    row('WICKETS', !!tr.hitting, tr.hitting ? 'HITTING' : 'MISSING', uc.wickets)];
  el.drs.innerHTML = '<div class="bc-drs-head">BALL TRACKING</div>'
    + rows.map((r) => `<div class="bc-drs-row"><span>${r.label}</span><b class="${r.cls}">${r.text}</b></div>`).join('')
    + `<div class="bc-drs-final ${out ? 'out' : 'notout'}">${out ? 'OUT' : 'NOT OUT'}</div>`;
  el.drs.classList.remove('bc-hidden');
  const items = el.drs.querySelectorAll('.bc-drs-row, .bc-drs-final');
  items.forEach((it, i) => later('drs' + i, 350 + i * 700, () => it.classList.add('show')));
}
export function hideDRS() {
  if (!built) return;
  for (let i = 0; i < 4; i++) clearTimeout(timers['drs' + i]);
  el.drs.classList.add('bc-hidden');
}

// ---------------- review banner ----------------
export function showReview(text = 'DRS REVIEW', kind = 'pending') {
  initBroadcast();
  el.review.className = `bc-review ${kind}`;
  el.review.innerHTML = `<span>${text}</span>`;
}
export function hideReview() { if (built) el.review.classList.add('bc-hidden'); }

// ---------------- letterbox ----------------
export function letterbox(on) {
  initBroadcast();
  el.lbTop.classList.toggle('on', !!on);
  el.lbBot.classList.toggle('on', !!on);
}


// ---------------- timing flash ----------------
export function timingFlash(verdict, ms) {
  initBroadcast();
  const v = String(verdict || '').toLowerCase();
  const n = Number.isFinite(ms) ? `${Math.round(Math.abs(ms))}ms` : '';
  const text = v === 'perfect' ? 'PERFECT' : v === 'early' ? `EARLY ${n}` : v === 'late' ? `LATE ${n}` : v === 'missed' ? 'MISSED' : v.toUpperCase();
  const t = el.timing;
  t.textContent = text.trim();
  t.className = 'bc-timing';
  void t.offsetWidth;
  t.className = `bc-timing show ${v}`;
  later('timing', 1300, () => t.classList.remove('show'));
}

// ---------------- help ----------------
const HELP = [
  ['↑', 'Straight drive (back-foot drive on the back foot)'],
  ['→', 'Cover drive / back-foot punch (short, near off stump) / square cut (short, wide)'],
  ['←', 'On drive / flick (full, middle or leg) / glance / pull / hook'],
  ['↓', 'Defensive block'],
  ['↓+← / ↓+→', 'Sweep / late cut (second arrow within 60 ms)'],
  ['↑+← / ↑+→', 'Leg glance / cover drive'],
  ['Space + arrow', 'Loft the shot'],
  ['Space + ↓+←', 'Slog sweep over mid-wicket'],
  ['Space + ↑+→', 'Inside-out over extra cover (also Space + → to a ball on the stumps)'],
  ['Space + →', 'Upper cut over third man to a short, wide ball'],
  ['W', 'Scoop over the keeper (full balls only)'],
  ['Q', 'Reverse sweep (best against spin)'],
  ['Timing', 'Early: more to the leg side · late: more to the off side / finer'],
  ['L / X', 'Leave the ball (ducks under a bouncer)'],
  ['Shift (hold)', 'Dance down the pitch'],
  ['B / F (hold)', 'Back foot / front foot (else automatic)'],
  ['Enter', 'Close overlay / ball tracking'],
  ['H', 'Show / hide this help'],
];
function renderHelp() {
  const lines = [...HELP, ...el.helpExtra];
  el.help.innerHTML = '<div class="bc-help-head">CONTROLS</div>'
    + lines.map(([k, d]) => `<div class="bc-help-row"><kbd>${k}</kbd><span>${d}</span></div>`).join('');
}
// lines: [[key, description], ...] or ['K: description', ...]
export function setHelpExtra(lines = []) {
  initBroadcast();
  el.helpExtra = lines.map((l) => (Array.isArray(l) ? l : String(l).split(/:\s*/, 2)));
  renderHelp();
}
export function toggleHelp(force) {
  initBroadcast();
  const show = force ?? el.help.classList.contains('bc-hidden');
  el.help.classList.toggle('bc-hidden', !show);
  return show;
}

// ---------------- camera cut dip ----------------
export function cutFlash() {
  initBroadcast();
  const c = el.cut;
  c.classList.remove('on');
  void c.offsetWidth;
  c.classList.add('on');
  later('cut', 200, () => c.classList.remove('on'));
}

// ---------------- generic banner ----------------
export function banner(text, kind = '', ms = 1800) {
  initBroadcast();
  const b = el.banner;
  b.textContent = text;
  b.className = 'bc-banner';
  void b.offsetWidth;
  b.className = `bc-banner show ${kind}`;
  later('banner', ms, () => b.classList.remove('show'));
}
