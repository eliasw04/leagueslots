// Map stage: position badges, the travelling dot trail, rings, lane glow, flying portraits and particles.
import { ANCHOR, ICON, LANE, POSITIONS } from './positions.js';
import { riftSvg, enhanceRift } from './rift.js';
import { shadedRiftUrl } from './mapshade.js';
import { t } from './i18n.js';
import * as sfx from './sound.js';
import { esc, reduceMotion, sleep } from './util.js';
import { motion } from './reel.js';

const SVGNS = 'http://www.w3.org/2000/svg';
// Catmull-Rom spline through points → cubic Bézier path.
function splinePath(pts) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(2)} ${c1[1].toFixed(2)} ${c2[0].toFixed(2)} ${c2[1].toFixed(2)} ${p2[0]} ${p2[1]}`;
  }
  return d;
}

// Snake-like route: visit a few positions, sway between them, end on the target.
// allowed: the roles in play; the trail only hops over those.
function routeTo(target, from, allowed) {
  const pool = allowed && allowed.length > 1 ? allowed : POSITIONS;
  const shuffled = pool.filter((p) => p !== target).sort(() => Math.random() - 0.5);
  const start = from && from !== target ? from : shuffled[0];
  const hops = shuffled.filter((p) => p !== start).slice(0, 2);
  const stops = [start ? ANCHOR[start] : [50, 50], ...hops.map((p) => ANCHOR[p]), ANCHOR[target]];
  const pts = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    pts.push(a);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const sway = (i % 2 ? 1 : -1) * Math.min(13, len * 0.3);
    pts.push([(a[0] + b[0]) / 2 - (dy / len) * sway, (a[1] + b[1]) / 2 + (dx / len) * sway]);
  }
  pts.push(stops[stops.length - 1]);
  return splinePath(pts);
}

// One shaded map per patch, theme and size per page load.
const shadeCache = new Map();
function shadedMap(version, theme, size) {
  const key = `${version}|${theme}|${size}`;
  if (!shadeCache.has(key)) shadeCache.set(key, shadedRiftUrl(version, theme, size).catch((err) => { shadeCache.delete(key); throw err; }));
  return shadeCache.get(key);
}

export function createStage(board, { riftImage = null, onBadge = null, theme = 'classic', ddVersion = null } = {}) {
  board.innerHTML = `
    <div class="rift">${riftSvg(theme)}</div>
    <svg class="lanes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
    <svg class="trail" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="tp" fill="none" stroke="none"/></svg>
    <div class="badges">${POSITIONS.map((p) => `
      <span class="badge" data-pos="${p}" style="left:${ANCHOR[p][0]}%;top:${ANCHOR[p][1]}%" title="${esc(t(`pos.${p}`))}">
        <img src="${ICON[p]}" alt="${esc(t(`pos.${p}`))}" draggable="false">
      </span>`).join('')}
    </div>
    <div class="rings"></div>
    <div class="reel-layer"></div>
    <div class="slots-layer"></div>
    <canvas class="fx"></canvas>`;
  enhanceRift(board.querySelector('.rift'), riftImage);
  board.classList.toggle('winter', theme === 'winter');
  // Shaded relief of the official layout; the drawn map stays as fallback until it is ready.
  if (!riftImage && ddVersion) {
    const riftEl = board.querySelector('.rift');
    const size = Math.min(1024, Math.max(512, Math.ceil((board.clientWidth || 600) * Math.min(2, window.devicePixelRatio || 1) / 128) * 128));
    shadedMap(ddVersion, theme, size).then((url) => {
      const img = new Image();
      img.className = 'rift-shaded';
      img.alt = '';
      img.src = url;
      // Only swap once the picture really decoded; otherwise the drawn map stays.
      img.decode().then(() => {
        riftEl.prepend(img);
        requestAnimationFrame(() => img.classList.add('on'));
        setTimeout(() => riftEl.querySelector('svg')?.remove(), 700);
      }).catch(() => {});
    }).catch(() => { /* keep the drawn map */ });
  }
  if (onBadge) {
    board.classList.add('pickable');
    board.querySelector('.badges').addEventListener('click', (e) => {
      const b = e.target.closest('.badge');
      if (b) onBadge(b.dataset.pos);
    });
  }

  const lanes = board.querySelector('.lanes');
  const trail = board.querySelector('.trail');
  const guide = trail.querySelector('.tp');
  const rings = board.querySelector('.rings');
  const fx = board.querySelector('.fx');
  const badge = (p) => board.querySelector(`.badge[data-pos="${p}"]`);
  let lastPos = null;

  function setPools(enabled) {
    for (const p of POSITIONS) badge(p).classList.toggle('off', !enabled.has(p));
  }

  function clearTrail() {
    trail.querySelectorAll('circle').forEach((c) => c.remove());
  }

  function reset() {
    clearTrail();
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

  // The travelling dot trail. Resolves when the head reaches the target.
  // Short run-up, then a long braking finish onto the drawn position.
  function runTrail(target, { duration = 4300, skip, allowed, profile = [0.12, 2.4] } = {}) {
    clearTrail();
    guide.setAttribute('d', routeTo(target, lastPos, allowed));
    const total = guide.getTotalLength();
    const step = 1.7;
    const count = Math.max(2, Math.floor(total / step));
    const pts = [];
    for (let i = 0; i <= count; i++) {
      const p = guide.getPointAtLength((i / count) * total);
      pts.push([p.x, p.y]);
    }
    const dots = pts.map(([x, y]) => {
      const c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('cx', x.toFixed(2)); c.setAttribute('cy', y.toFixed(2)); c.setAttribute('r', '.62');
      c.setAttribute('fill', '#7fe3f0'); c.setAttribute('opacity', '0');
      trail.appendChild(c);
      return c;
    });
    // Points where the head passes another badge (flash + tick).
    const passes = [];
    for (const p of POSITIONS) {
      if (p === target) continue;
      const [ax, ay] = ANCHOR[p];
      let best = -1; let bestD = 6.5;
      pts.forEach(([x, y], i) => { const d = Math.hypot(x - ax, y - ay); if (d < bestD) { bestD = d; best = i; } });
      if (best >= 0) passes.push({ index: best, pos: p, done: false });
    }
    const tail = 36;
    lastPos = target;
    if (reduceMotion()) { dots.forEach((d) => d.remove()); return Promise.resolve(); }
    return new Promise((resolve) => {
      const start = performance.now();
      let lastTick = 0;
      const frame = (now) => {
        const u = skip?.skipped ? 1 : Math.min(1, (now - start) / duration);
        const head = motion(u, profile[0], profile[1]) * count;
        for (let i = 0; i < dots.length; i++) {
          const behind = head - i;
          if (behind < 0 || behind > tail) { dots[i].setAttribute('opacity', '0'); continue; }
          const a = 1 - behind / tail;
          dots[i].setAttribute('opacity', (a * a).toFixed(3));
          dots[i].setAttribute('r', behind < 1.2 ? '1.05' : '.62');
        }
        for (const pass of passes) {
          if (!pass.done && head >= pass.index) {
            pass.done = true;
            const b = badge(pass.pos);
            b.classList.add('flash');
            setTimeout(() => b.classList.remove('flash'), 220);
            if (now - lastTick > 70) { sfx.tick(); lastTick = now; }
          }
        }
        if (u < 1) requestAnimationFrame(frame);
        else {
          let fade = 1;
          const out = () => {
            fade -= 0.08;
            dots.forEach((d) => { const o = Number(d.getAttribute('opacity')); if (o > 0) d.setAttribute('opacity', Math.max(0, o * fade).toFixed(3)); });
            if (fade > 0) requestAnimationFrame(out); else clearTrail();
          };
          requestAnimationFrame(out);
          resolve();
        }
      };
      requestAnimationFrame(frame);
    });
  }

  function ring(position, { label, kind = 'normal', team = false, portrait = null, name = null } = {}) {
    let el = rings.querySelector(`.ring[data-pos="${position}"]`);
    if (!el) {
      el = document.createElement('div');
      // Rings near the top edge show their label beside them, so it is never cut off.
      // …and rings near the bottom edge show the champion name beside them.
      el.className = `ring${team ? ' team' : ''}${ANCHOR[position][1] < 25 ? ' tag-side' : ''}${ANCHOR[position][1] >= 78 ? ' plate-side' : ''}`;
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
    const rect = board.getBoundingClientRect();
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

  return {
    board, setPools, reset, drawLane, addLane, setLanes, runTrail, ring, setPortrait, fly, burst,
    reelLayer: board.querySelector('.reel-layer'),
    slotsLayer: board.querySelector('.slots-layer'),
    land: sfx.land,
  };
}
