// Map stage on the floating Summoner's Rift (Riot's client artwork): position badges on the real lanes,
// role roulette, rings, lane glow, flying portraits and particles. Everything that sits on the map lives in a
// 16:9 "world" that matches the artwork; on phones the world is larger than the frame, so the island is zoomed in.
import { ANCHOR, ICON, LANE, POSITIONS } from './positions.js';
import { t } from './i18n.js';
import * as sfx from './sound.js';
import { esc, reduceMotion, sleep } from './util.js';

export function createStage(board, { onBadge = null } = {}) {
  board.classList.add('rift3d');
  board.innerHTML = `
    <div class="world">
      <img class="rift-art" src="/assets/rift/rift.jpg" alt="" draggable="false">
      <svg class="lanes" viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true"></svg>
      <div class="badges">${POSITIONS.map((p) => `
        <span class="badge" data-pos="${p}" style="left:${ANCHOR[p][0]}%;top:${ANCHOR[p][1]}%" title="${esc(t(`pos.${p}`))}">
          <img src="${ICON[p]}" alt="${esc(t(`pos.${p}`))}" draggable="false">
        </span>`).join('')}
      </div>
      <div class="roleball" aria-hidden="true"></div>
      <div class="rings"></div>
      <canvas class="fx"></canvas>
    </div>
    <div class="reel-layer"></div>
    <div class="slots-layer"></div>
    <div class="show-layer"></div>
    <canvas class="fx2"></canvas>`;
  const world = board.querySelector('.world');
  const show = board.querySelector('.show-layer');
  const fx2 = board.querySelector('.fx2');
  if (onBadge) {
    board.classList.add('pickable');
    board.querySelector('.badges').addEventListener('click', (e) => {
      const b = e.target.closest('.badge');
      if (b) onBadge(b.dataset.pos);
    });
  }

  const lanes = board.querySelector('.lanes');
  const ball = board.querySelector('.roleball');
  const rings = board.querySelector('.rings');
  const fx = board.querySelector('.fx');
  const badge = (p) => board.querySelector(`.badge[data-pos="${p}"]`);
  let lastPos = null;

  function setPools(enabled) {
    for (const p of POSITIONS) badge(p).classList.toggle('off', !enabled.has(p));
  }

  function reset() {
    ball.classList.remove('on');
    board.querySelectorAll('.badge.hot, .badge.locked').forEach((b) => b.classList.remove('hot', 'locked'));
    lanes.innerHTML = '';
    rings.innerHTML = '';
    board.querySelectorAll('.badge').forEach((b) => b.classList.remove('hidden-by-ring', 'flash'));
  }

  function drawLane(position, kind = 'normal') {
    const color = kind === 'gold' ? '#f0c766' : '#5ccfe0';
    lanes.innerHTML = `<path class="lane-glow" d="${LANE[position]}" stroke="${color}"/><path class="lane-core" d="${LANE[position]}" stroke="${color}"/>`;
    for (const path of lanes.querySelectorAll('path')) {
      const len = path.getTotalLength();
      path.style.strokeDasharray = `${len}`;
      path.style.strokeDashoffset = `${len}`;
      path.getBoundingClientRect();
      path.style.transition = reduceMotion() ? 'none' : 'stroke-dashoffset .9s cubic-bezier(.3,.7,.2,1)';
      path.style.strokeDashoffset = '0';
    }
  }

  // Redraw all lanes at once, e.g. to recolour Gold Spin lanes after a team reveal.
  function setLanes(list) {
    lanes.innerHTML = '';
    for (const { position, kind } of list) addLane(position, kind);
  }

  function addLane(position, kind) {
    const color = kind === 'gold' ? '#f0c766' : '#5ccfe0';
    lanes.insertAdjacentHTML('beforeend', `<path class="lane-glow" d="${LANE[position]}" stroke="${color}" opacity=".5"/><path class="lane-core" d="${LANE[position]}" stroke="${color}" opacity=".7"/>`);
  }

  // Role roulette: a glowing selector hops from role to role with a tick, fast at first and then slower and
  // slower (each pause a little longer than the last) until it locks onto the drawn role.
  // With "reduce motion" the selector jumps without travelling, but the roll keeps its timing.
  function rollRole(target, { allowed = POSITIONS, duration = 5200, skip } = {}) {
    const pool = allowed.filter((p) => POSITIONS.includes(p));
    if (!pool.includes(target)) pool.push(target);
    const calm = reduceMotion();
    const badgesEl = board.querySelector('.badges');
    const clearHot = () => board.querySelectorAll('.badge.hot').forEach((b) => b.classList.remove('hot'));
    const lockIn = () => {
      clearHot();
      ball.classList.remove('on');
      badgesEl.classList.remove('rolling');
      const b = badge(target);
      b.classList.add('locked');
      setTimeout(() => b.classList.remove('locked'), 1000);
      lastPos = target;
      shockwave(target);
      shake();
    };
    if (pool.length < 2 || duration <= 0 || skip?.skipped) {
      // Only one role possible: no roll, just a short lock-in.
      lockIn();
      return new Promise((r) => setTimeout(r, skip?.skipped || duration <= 0 ? 0 : 650));
    }
    // Hops: never the same role twice in a row, ending on the target.
    const hops = Math.max(6, Math.round(duration / 235));
    const seq = [];
    let prev = lastPos;
    for (let i = 0; i < hops; i++) {
      let p = target;
      if (i < hops - 1) {
        const opts = pool.filter((q) => q !== prev && (i < hops - 2 || q !== target));
        p = opts.length ? opts[Math.floor(Math.random() * opts.length)] : pool.find((q) => q !== prev) || target;
      }
      seq.push(p);
      prev = p;
    }
    // Geometric slow-down: pauses grow by a constant factor so that they add up to `duration`.
    const first = 55;
    const n = hops - 1;
    let lo = 1; let hi = 1.6;
    for (let k = 0; k < 40; k++) {
      const r = (lo + hi) / 2;
      const total = first * (Math.pow(r, n) - 1) / (r - 1);
      if (total > duration) hi = r; else lo = r;
    }
    const ratio = (lo + hi) / 2;
    const times = [0];
    for (let k = 1; k < hops; k++) times.push(times[k - 1] + first * Math.pow(ratio, k - 1));
    badgesEl.classList.add('rolling');
    ball.style.transitionDuration = '0ms';
    return new Promise((resolve) => {
      const start = performance.now();
      let k = -1;
      const show = (p, pause) => {
        clearHot();
        badge(p).classList.add('hot');
        ball.style.transitionDuration = calm || k === 0 ? '0ms' : `${Math.round(Math.min(280, Math.max(45, pause * 0.7)))}ms`;
        ball.style.left = `${ANCHOR[p][0]}%`;
        ball.style.top = `${ANCHOR[p][1]}%`;
        ball.classList.add('on');
        sfx.tick();
      };
      const frame = (now) => {
        if (skip?.skipped) { lockIn(); resolve(); return; }
        const t = now - start;
        while (k + 1 < hops && times[k + 1] <= t) {
          k++;
          show(seq[k], k + 1 < hops ? times[k + 1] - times[k] : 500);
        }
        if (k === hops - 1) {
          setTimeout(() => { lockIn(); resolve(); }, 480); // the selector rests on the final role, then locks in
          return;
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }

  function ring(position, { label, kind = 'normal', team = false, portrait = null, name = null } = {}) {
    let el = rings.querySelector(`.ring[data-pos="${position}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = `ring${team ? ' team' : ''}`;
      el.dataset.pos = position;
      el.style.left = `${ANCHOR[position][0]}%`;
      el.style.top = `${ANCHOR[position][1]}%`;
      el.innerHTML = `<div class="spark"></div><div class="disc"><img class="pos" src="${ICON[position]}" alt=""></div><div class="tag"></div><div class="plate" hidden></div>`;
      rings.appendChild(el);
      badge(position).classList.add('hidden-by-ring');
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
    }
    el.classList.toggle('gold', kind === 'gold');
    el.querySelector('.tag').textContent = label ?? t(`pos.${position}`);
    if (portrait) setPortrait(el, portrait);
    if (name) { const plate = el.querySelector('.plate'); plate.textContent = name; plate.hidden = false; }
    return el;
  }

  function setPortrait(el, src) {
    const disc = el.querySelector('.disc');
    disc.innerHTML = `<img class="portrait" src="${src}" alt="">`;
  }

  // Animate a portrait from a reel cell into a ring.
  async function fly(fromEl, ringEl, src) {
    const disc = ringEl.querySelector('.disc');
    if (!fromEl || reduceMotion()) { setPortrait(ringEl, src); return; }
    const a = fromEl.getBoundingClientRect();
    const b = disc.getBoundingClientRect();
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    Object.assign(img.style, {
      position: 'fixed', left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px`,
      borderRadius: '10px', zIndex: 70, objectFit: 'cover', transition: 'all .62s cubic-bezier(.25,.85,.25,1)',
      boxShadow: '0 12px 30px rgba(0,0,0,.6)', pointerEvents: 'none',
    });
    document.body.appendChild(img);
    img.getBoundingClientRect();
    Object.assign(img.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, borderRadius: '50%' });
    await sleep(640);
    setPortrait(ringEl, src);
    img.remove();
  }

  // Particle bursts for Gold Spins. Several bursts (team reveal) share one canvas loop.
  let particles = [];
  let fxRunning = false;
  function burst(position, { gold = true, count = 70 } = {}) {
    if (reduceMotion()) return;
    const rect = world.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!fxRunning) { fx.width = rect.width * dpr; fx.height = rect.height * dpr; }
    const cx = (ANCHOR[position][0] / 100) * rect.width;
    const cy = (ANCHOR[position][1] / 100) * rect.height;
    const colors = gold ? ['#fff4c2', '#f0c766', '#ffd76a', '#c89b3c'] : ['#bff6ff', '#5ccfe0', '#2aa9bd'];
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 1.5 + Math.random() * 4.2;
      particles.push({ x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 1.5, life: 1, size: 1 + Math.random() * 2.4, c: colors[(Math.random() * colors.length) | 0] });
    }
    if (fxRunning) return;
    fxRunning = true;
    const ctx = fx.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const frame = () => {
      ctx.clearRect(0, 0, rect.width, rect.height);
      particles = particles.filter((p) => p.life > 0);
      for (const p of particles) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.07; p.vx *= 0.985; p.life -= 0.012;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
      }
      if (particles.length) requestAnimationFrame(frame);
      else { ctx.clearRect(0, 0, rect.width, rect.height); fxRunning = false; }
    };
    requestAnimationFrame(frame);
  }

  /* ---------- roll show ---------- */
  // A ring of light that runs outwards from a badge when its role locks in.
  function shockwave(position, kind = 'normal') {
    if (reduceMotion()) return;
    const el = document.createElement('div');
    el.className = `shock ${kind}`;
    el.style.left = `${ANCHOR[position][0]}%`;
    el.style.top = `${ANCHOR[position][1]}%`;
    world.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  function shake() {
    if (reduceMotion()) return;
    board.classList.remove('shake');
    void board.offsetWidth; // restart the animation
    board.classList.add('shake');
    setTimeout(() => board.classList.remove('shake'), 450);
  }

  // Gold: light rays behind the winning reel card, a banner that slams in and gold confetti.
  function goldMoment(cell, label) {
    if (reduceMotion()) return false;
    const b = board.getBoundingClientRect();
    if (cell) {
      const c = cell.getBoundingClientRect();
      const rays = document.createElement('div');
      rays.className = 'godrays';
      rays.style.left = `${c.left + c.width / 2 - b.left}px`;
      rays.style.top = `${c.top + c.height / 2 - b.top}px`;
      show.appendChild(rays);
      setTimeout(() => rays.remove(), 1900);
    }
    const banner = document.createElement('div');
    banner.className = 'gold-banner';
    banner.innerHTML = `<span>★ ${esc(label)} ★</span>`;
    show.appendChild(banner);
    setTimeout(() => banner.remove(), 1900);
    confetti();
    return true;
  }

  function confetti(count = 140) {
    const rect = board.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    fx2.width = rect.width * dpr; fx2.height = rect.height * dpr;
    const ctx = fx2.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#fff4c2', '#f0c766', '#ffd76a', '#c89b3c', '#ffe9a6'];
    const bits = Array.from({ length: count }, () => ({
      x: Math.random() * rect.width, y: -20 - Math.random() * rect.height * 0.5,
      vx: (Math.random() - 0.5) * 2.2, vy: 2 + Math.random() * 3.2, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3,
      w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, c: colors[(Math.random() * colors.length) | 0],
    }));
    const t0 = performance.now();
    const frame = (now) => {
      const age = now - t0;
      ctx.clearRect(0, 0, rect.width, rect.height);
      ctx.globalAlpha = Math.max(0, Math.min(1, (2600 - age) / 600));
      for (const p of bits) {
        p.x += p.vx + Math.sin((now + p.rot * 300) / 380) * 0.6; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, Math.abs(Math.cos(p.rot)) * p.h + 1); ctx.restore();
      }
      if (age < 2600) requestAnimationFrame(frame); else ctx.clearRect(0, 0, rect.width, rect.height);
    };
    requestAnimationFrame(frame);
  }

  // Cinematic intro: the champion's splash art sweeps over the stage with the name, then fades away.
  function intro({ splash, name, title = '', eyebrow = '', gold = false, skip }) {
    if (reduceMotion() || skip?.skipped) return Promise.resolve();
    const el = document.createElement('div');
    el.className = `intro ${gold ? 'gold' : ''}`;
    el.innerHTML = `<div class="intro-art" style="background-image:url('${splash}')"></div><div class="intro-shade"></div>
      ${gold ? '<div class="intro-rays"></div>' : ''}
      <div class="intro-text">${eyebrow ? `<small>${esc(eyebrow)}</small>` : ''}<b>${esc(name)}</b>${title ? `<span>${esc(title)}</span>` : ''}</div>`;
    show.appendChild(el);
    const hold = gold ? 1700 : 1150;
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        el.classList.add('out');
        setTimeout(() => { el.remove(); resolve(); }, 380);
      };
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
      const start = performance.now();
      const watch = () => {
        if (done) return;
        if (skip?.skipped || performance.now() - start > hold) finish(); else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
  }

  return {
    board, setPools, reset, drawLane, addLane, setLanes, rollRole, ring, setPortrait, fly, burst, shockwave, shake, goldMoment, intro,
    reelLayer: board.querySelector('.reel-layer'),
    slotsLayer: board.querySelector('.slots-layer'),
    land: sfx.land,
  };
}
