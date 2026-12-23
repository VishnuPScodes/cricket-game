// Setup menu, HUD and end screen (plain DOM).
const $ = (id) => document.getElementById(id);

export function initMenu(onStart) {
  const choice = { difficulty: 'easy', target: 30, overs: 2, format: 'Custom', timeOfDay: 'day' };
  const NUM = new Set(['target', 'overs']);
  document.querySelectorAll('.opts').forEach((group) => {
    const key = group.dataset.key;
    group.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        group.querySelectorAll('button').forEach((b) => b.classList.remove('sel'));
        btn.classList.add('sel');
        choice[key] = NUM.has(key) ? Number(btn.dataset.v) : btn.dataset.v;
      });
    });
  });
  $('start').addEventListener('click', () => {
    $('menu').classList.add('hidden');
    $('hud').classList.remove('hidden');
    $('start').blur();
    onStart({ ...choice });
  });
  $('again').addEventListener('click', () => {
    $('end').classList.add('hidden');
    $('hud').classList.add('hidden');
    $('menu').classList.remove('hidden');
  });
}

function msgKind(m) {
  if (/NOT OUT/.test(m)) return 'extra';
  if (/^SIX/.test(m)) return 'six';
  if (/^FOUR/.test(m)) return 'four';
  if (/BOWLED|CAUGHT|LBW/.test(m)) return 'out';
  if (/WIDE|NO BALL/.test(m)) return 'extra';
  return 'small';
}

let last = '', lastMsg = '';

export function updateHUD(g) {
  if (!g.cfg) return;
  const need = Math.max(0, g.target - g.runs);
  const left = g.totalBalls - g.balls;
  const overs = `${Math.floor(g.balls / 6)}.${g.balls % 6}`;
  const pl = g.played;
  const key = [g.runs, g.wkts, g.balls, g.powerOn, pl?.dir, pl?.power, g.message, g.state].join('|');
  if (key === last) return;
  last = key;
  $('score').textContent = `${g.runs}/${g.wkts}`;
  $('overs').textContent = `${overs} (${g.overs})`;
  $('target').textContent = g.target;
  $('need').textContent = need;
  $('left').textContent = left;
  // shot pad: the mode the next arrow will play, and the arrow just played this ball
  $('mode').classList.toggle('power', g.powerOn);
  $('modeName').textContent = g.powerOn ? 'POWER' : 'GROUND';
  document.querySelectorAll('.arrows i').forEach((el) => {
    const on = pl?.dir === el.dataset.d;
    el.classList.toggle('on', on && !pl.power);
    el.classList.toggle('pow', on && pl.power);
  });

  const msg = $('msg');
  if (g.message !== lastMsg) {
    lastMsg = g.message;
    msg.className = '';
    if (g.message) {
      msg.querySelector('span').textContent = g.message;
      void msg.offsetWidth; // restart the pop animation
      msg.className = `show ${msgKind(g.message)}`;
    }
  }

  if (g.state === 'end') {
    const t = $('endTitle');
    t.textContent = g.outcome === 'won' ? 'YOU WON!' : g.outcome === 'tie' ? 'TIED!' : 'YOU LOST';
    t.className = `end-title ${g.outcome}`;
    const res = g.outcome === 'won' ? `Chased ${g.target} with ${g.totalBalls - g.balls} balls to spare` : `Fell ${g.target - g.runs} short of ${g.target}`;
    $('endText').textContent = `${g.runs}/${g.wkts} in ${overs} overs · ${res}`;
    setTimeout(() => $('end').classList.remove('hidden'), 1200);
  }
}

// ---- v2 live extras: bowler + last delivery speed, free hit, field plan, reviews, batters ----
let lastX = '';
export function updateHUDExtras(g, live = {}) {
  if (!g.cfg) return;
  const bat = g.batters;
  const list = Array.isArray(bat) ? bat : bat && typeof bat === 'object' ? Object.values(bat) : null;
  const rev = g.rules?.reviewsLeft;
  const key = [live.speed, live.speedN, g.bowlerInfo?.name, g.freeHit, g.fieldPlan, rev, JSON.stringify(list), g.striker,
    g.partnership?.runs, g.partnership?.balls].join('|');
  if (key === lastX) return;
  lastX = key;
  $('bowlerName').textContent = g.bowlerInfo?.name || (g.del ? (g.del.spinner ? 'Spinner' : 'Seamer') : '-');
  const sp = $('speed');
  const prev = sp.textContent;
  sp.textContent = live.speed ? Math.round(live.speed) : '-';
  if (prev !== sp.textContent) { const box = sp.parentElement; box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); }
  $('freeHit').classList.toggle('hidden', !g.freeHit);
  const fp = $('fieldPlan');
  fp.classList.toggle('hidden', !g.fieldPlan);
  fp.textContent = g.fieldPlan ? `Field: ${g.fieldPlan}` : '';
  const rv = $('reviews');
  rv.classList.toggle('hidden', rev == null);
  rv.textContent = rev == null ? '' : `Reviews: ${rev}`;
  const bx = $('batters');
  bx.classList.toggle('hidden', !list?.length);
  if (list?.length) {
    const esc = (t) => String(t ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const rows = list.slice(0, 2).map((b, i) => {
      const on = b.onStrike ?? (g.striker != null ? g.striker === i : i === 0);
      return `<div class="${on ? 'on' : ''}"><b>${esc(b.name || `Batter ${i + 1}`)}</b><span>${b.runs ?? 0} <i>(${b.balls ?? 0})</i></span></div>`;
    });
    const p = g.partnership;
    if (p) rows.push(`<div class="pship"><span>PARTNERSHIP</span><span>${p.runs ?? 0} (${p.balls ?? 0})</span></div>`);
    bx.innerHTML = rows.join('');
  }
}
