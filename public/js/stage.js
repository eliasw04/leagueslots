// Map stage on the floating Summoner's Rift (Riot's client artwork): position badges on the real lanes,
// role roulette, rings, lit lanes, flying portraits and particles. Everything that sits on the map lives in a
// 16:9 "world" that matches the artwork; on phones the world is larger than the frame, so the island is zoomed in.
// Themes: 'classic', 'winter' (the artwork under snow with the real winter map drawn into the island, and snow falling
// over the stage), and the themed maps 'bloodmoon', 'highnoon' and 'katarina' (the classic artwork regraded: same
// picture size, same geometry).
import { ICON, POSITIONS, geometry } from './positions.js';
import { laneLight, laneShade } from './lanes.js';
import { t } from './i18n.js';
import * as sfx from './sound.js';
import { esc, reduceMotion, sleep } from './util.js';

// (assets are cached for a week: a changed picture needs a new ?v= to show up at once)
const ART = {
  classic: '/assets/rift/rift.jpg', winter: '/assets/rift/rift-winter.jpg?v=13',
  bloodmoon: '/assets/rift/rift-bloodmoon.jpg?v=1', highnoon: '/assets/rift/rift-highnoon.jpg?v=1',
  katarina: '/assets/rift/rift-katarina.jpg?v=2',
};
// Pictures that hang at the foot of a themed stage: Riot's own artwork, loaded from Riot's server like every champion
// picture on the site (nothing of it is in this project). The Katarina map shows the two looks it is made after;
// the numbers are the skins' numbers in Riot's data (champion/Katarina.json: 1 Mercenary, 3 Bilgewater).
const LOADING = 'https://ddragon.leagueoflegends.com/cdn/img/champion/loading';
const FIGURES = {
  katarina: [{ src: `${LOADING}/Katarina_1.jpg`, name: 'Mercenary Katarina' }, { src: `${LOADING}/Katarina_3.jpg`, name: 'Bilgewater Katarina' }],
};
// The map's own sign (two crossed blades in a ring; our drawing, the same as on its banners and on the ship's sail).
const CREST = '<svg class="crest" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#04100b" stroke="currentColor" stroke-width="1.2"/><path d="M7 5.5 17 18.5M17 5.5 7 18.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M5.6 8.1 9 6M18.4 8.1 15 6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="12" cy="12" r="3.4" fill="#04100b" stroke="currentColor" stroke-width="1.3"/></svg>';

export function createStage(board, { onBadge = null, theme = 'classic' } = {}) {
  // where the badges, lanes and jungle are on the map that is showing (it changes with the theme, see setTheme)
  let G = geometry(theme);
  let ANCHOR = G.ANCHOR;
  board.classList.add('rift3d');
  board.innerHTML = `
    <div class="world">
      <img class="rift-art" src="${ART[theme] || ART.classic}" alt="" draggable="false">
      <div class="veil" aria-hidden="true"></div>
      <div class="laneshade" aria-hidden="true"></div>
      <div class="lanes" aria-hidden="true"></div>
      <div class="badges">${POSITIONS.map((p) => `
        <span class="badge" data-pos="${p}" style="left:${ANCHOR[p][0]}%;top:${ANCHOR[p][1]}%" title="${esc(t(`pos.${p}`))}">
          <img src="${ICON[p]}" alt="${esc(t(`pos.${p}`))}" draggable="false">
        </span>`).join('')}
      </div>
      <div class="laneflash" aria-hidden="true">${POSITIONS.map((p) => laneLight(G, p, 'normal', 'flash')).join('')}</div>
      <div class="pillars" aria-hidden="true">${POSITIONS.map((p) => `<i class="pillar" data-pos="${p}" style="left:${ANCHOR[p][0]}%;height:${ANCHOR[p][1] + 2}%"></i>`).join('')}</div>
      <div class="strike-flash" aria-hidden="true"></div>
      <div class="roleball" aria-hidden="true"></div>
      <div class="rings"></div>
      <canvas class="fx"></canvas>
    </div>
    <div class="figures" aria-hidden="true"></div>
    <canvas class="snow" aria-hidden="true"></canvas>
    <div class="focus-veil" aria-hidden="true"></div>
    <div class="reel-layer"></div>
    <div class="slots-layer"></div>
    <div class="show-layer"></div>`;
  const world = board.querySelector('.world');
  const show = board.querySelector('.show-layer');
  const snow = board.querySelector('.snow');
  const reels = [board.querySelector('.reel-layer'), board.querySelector('.slots-layer')];
  if (onBadge) {
    board.classList.add('pickable');
    board.querySelector('.badges').addEventListener('click', (e) => {
      const b = e.target.closest('.badge');
      if (b) onBadge(b.dataset.pos);
    });
  }

  const lanes = board.querySelector('.lanes');
  const shade = board.querySelector('.laneshade');
  let lit = []; // the positions whose ground is lit: [{ position, kind }]
  const ball = board.querySelector('.roleball');
  const rings = board.querySelector('.rings');
  const fx = board.querySelector('.fx');
  const badge = (p) => board.querySelector(`.badge[data-pos="${p}"]`);
  let lastPos = null;

  function setPools(enabled) {
    for (const p of POSITIONS) badge(p).classList.toggle('off', !enabled.has(p));
    board.classList.toggle('subset', POSITIONS.some((p) => !enabled.has(p))); // only some roles are in the pool
  }

  // A few words over the map: what a roll drew that ends on the map (a role only). `html` is trusted markup made
  // by the page; without it the words go.
  function banner(html) {
    let el = board.querySelector('.stage-banner');
    if (!html) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.className = 'stage-banner';
      board.appendChild(el);
    }
    el.innerHTML = html;
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
  }

  function reset() {
    banner(null);
    ball.classList.remove('on');
    board.classList.remove('roulette');
    world.style.transition = '';
    world.style.transform = '';
    board.querySelectorAll('.pillar').forEach((el) => el.classList.remove('zap', 'charge', 'final'));
    board.querySelectorAll('.badge.hot, .badge.locked').forEach((b) => b.classList.remove('hot', 'locked'));
    lit = [];
    lanes.innerHTML = '';
    shade.classList.remove('on');
    rings.innerHTML = '';
    board.querySelectorAll('.badge').forEach((b) => b.classList.remove('hidden-by-ring', 'flash'));
  }

  /* ---------- lit lanes ---------- */
  // The ground of a rolled position glows and the rest of the map dims (see lanes.js). The light spreads from
  // the blue base when a lane is lit.
  function shadeLanes() {
    if (lit.length) shade.innerHTML = laneShade(G, lit.map((l) => l.position));
    shade.classList.toggle('on', lit.length > 0);
  }

  // One position on its own (solo): replaces what was lit before.
  function drawLane(position, kind = 'normal') {
    lit = [{ position, kind }];
    lanes.innerHTML = laneLight(G, position, kind, 'on wipe');
    shadeLanes();
  }

  // One more position (team).
  function addLane(position, kind = 'normal') {
    lit.push({ position, kind });
    lanes.insertAdjacentHTML('beforeend', laneLight(G, position, kind, 'on wipe'));
    shadeLanes();
  }

  // All positions at once, without the light spreading again, e.g. to recolour Gold lanes after a team reveal.
  function setLanes(list) {
    lit = list.map(({ position, kind }) => ({ position, kind }));
    lanes.innerHTML = lit.map((l) => laneLight(G, l.position, l.kind, 'on')).join('');
    shadeLanes();
  }

  /* ---------- role roulette ---------- */
  // Lightning roulette: on every hop a bolt of light drops on a role and its lane flashes. The stage darkens and
  // the camera creeps closer while the hops slow down (each pause a little longer than the last) and the bolts
  // grow; the last one charges for a moment and then strikes with a flash, a shockwave and a camera punch.
  // With "reduce motion" a plain selector jumps from role to role instead, with the same timing.
  const pillar = (p) => board.querySelector(`.pillar[data-pos="${p}"]`);
  const laneFlash = (p) => board.querySelector(`.laneflash .lanelight[data-pos="${p}"]`);
  // Restart a CSS animation (getBoundingClientRect forces the style update for SVG elements, too).
  const restart = (el, cls) => { el.classList.remove(cls); el.getBoundingClientRect(); el.classList.add(cls); };
  // Zoom the world by `scale` around a point given in % of the artwork.
  const zoomAbout = (x, y, scale) => `translate(${(x * (1 - scale)).toFixed(2)}%, ${(y * (1 - scale)).toFixed(2)}%) scale(${scale})`;
  function camera(transform, ms, ease = 'cubic-bezier(.2, .7, .2, 1)') {
    world.style.transition = `transform ${ms}ms ${ease}`;
    world.style.transform = transform;
  }

  function bolt(position, power) {
    for (const el of [pillar(position), laneFlash(position)]) {
      el.style.setProperty('--k', power.toFixed(2));
      restart(el, 'zap');
    }
  }

  function strike(position) {
    const [x, y] = ANCHOR[position];
    const el = pillar(position);
    el.classList.remove('charge', 'zap');
    restart(el, 'final');
    const flash = board.querySelector('.strike-flash');
    flash.style.left = `${x}%`;
    flash.style.top = `${y}%`;
    restart(flash, 'on');
    restart(laneFlash(position), 'zap');
    camera(zoomAbout(x, y, 1.13), 130, 'cubic-bezier(.2, .9, .3, 1)');
    setTimeout(() => camera('none', 850), 190);
  }

  function rollRole(target, { allowed = POSITIONS, duration = 5200, skip } = {}) {
    const pool = allowed.filter((p) => POSITIONS.includes(p));
    if (!pool.includes(target)) pool.push(target);
    const calm = reduceMotion();
    const badgesEl = board.querySelector('.badges');
    const clearHot = () => board.querySelectorAll('.badge.hot').forEach((b) => b.classList.remove('hot'));
    // The sound: a ratchet tick per hop and a deep hit when the role locks in (the built-in sounds stand in
    // while the sample is not loaded).
    let ticks = null;
    const lockIn = () => {
      ticks?.stop();
      if (!skip?.gone && !sfx.roleHit({ light: duration < 2500 })) { sfx.zap(); sfx.impact(); } // gone: the page was left
      clearHot();
      ball.classList.remove('on');
      badgesEl.classList.remove('rolling');
      board.classList.remove('roulette');
      const b = badge(target);
      b.classList.add('locked');
      setTimeout(() => b.classList.remove('locked'), 1000);
      lastPos = target;
      if (calm || skip?.skipped) {
        pillar(target).classList.remove('charge');
        camera('none', 200);
      } else strike(target);
      shockwave(target);
      shake();
    };
    if (pool.length < 2 || duration <= 0 || skip?.skipped) {
      // Only one role possible: no roulette, the bolt strikes right away.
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
    ticks = sfx.roleTicks(times.map((ms) => ms / 1000));
    ball.style.transitionDuration = '0ms';
    if (!calm) {
      board.classList.add('roulette');
      camera(zoomAbout(49, 45, 1.07), duration + 480, 'cubic-bezier(.3, 0, .7, 1)');
    }
    return new Promise((resolve) => {
      const start = performance.now();
      let k = -1;
      const show = (p) => {
        clearHot();
        badge(p).classList.add('hot');
        const u = times[k] / duration; // how far the roulette is, 0 → 1
        if (calm) {
          ball.style.left = `${ANCHOR[p][0]}%`;
          ball.style.top = `${ANCHOR[p][1]}%`;
          ball.classList.add('on');
        } else {
          bolt(p, 0.15 + 0.85 * u * u);
        }
        if (!ticks) sfx.tick();
      };
      const frame = (now) => {
        if (skip?.skipped) { lockIn(); resolve(); return; }
        const t = now - start;
        while (k + 1 < hops && times[k + 1] <= t) {
          k++;
          show(seq[k]);
        }
        if (k === hops - 1) {
          // The last bolt hangs over the role and charges, then strikes.
          if (!calm) pillar(target).classList.add('charge');
          setTimeout(() => { lockIn(); resolve(); }, 480);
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

  // The role's emblem rises from its ring on the map to `toEl` (the head of the champion reel), which shows it from
  // then on. Only its place and size change on the way, so the browser can move it without redrawing anything.
  async function lift(position, toEl) {
    const disc = rings.querySelector(`.ring[data-pos="${position}"] .disc`);
    if (!disc || !toEl) return;
    const a = disc.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    if (reduceMotion() || !a.width || !b.width) return;
    const ghost = document.createElement('span');
    ghost.className = 'rl-emblem';
    ghost.innerHTML = `<img src="${ICON[position]}" alt="">`;
    Object.assign(ghost.style, {
      position: 'fixed', left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, zIndex: 70, pointerEvents: 'none',
      transformOrigin: '0 0', transform: `translate(${(a.left - b.left).toFixed(1)}px, ${(a.top - b.top).toFixed(1)}px) scale(${(a.width / b.width).toFixed(4)})`,
    });
    toEl.classList.add('away');
    document.body.appendChild(ghost);
    ghost.getBoundingClientRect();
    ghost.style.transition = 'transform .5s cubic-bezier(.35, .05, .2, 1)';
    ghost.style.transform = 'none';
    await sleep(520);
    toEl.classList.remove('away');
    ghost.remove();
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

  /* ---------- theme ---------- */
  // Snow drifts over the stage in winter. The loop stops by itself when the theme changes or the stage is gone,
  // and it rests while the tab is hidden or the stage is too small to see (the little map next to a result).
  let snowRun = 0;
  function snowfall() {
    const run = ++snowRun;
    const ctx = snow.getContext('2d');
    let flakes = [];
    let w = 0; let h = 0; let last = performance.now();
    const fit = () => {
      const r = board.getBoundingClientRect();
      if (Math.abs(r.width - w) < 1 && Math.abs(r.height - h) < 1) return;
      w = r.width; h = r.height;
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      snow.width = Math.round(w * dpr); snow.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(110, Math.max(24, (w * h) / 6200)));
      flakes = Array.from({ length: count }, () => ({
        x: Math.random() * w, y: Math.random() * h, r: 0.7 + Math.random() * 2.1,
        v: 16 + Math.random() * 38, sway: 6 + Math.random() * 16, phase: Math.random() * 6.28, a: 0.35 + Math.random() * 0.55,
      }));
    };
    const draw = (dt, now) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#fff';
      for (const f of flakes) {
        f.y += f.v * (0.6 + f.r / 3) * dt;
        f.x += Math.sin(now / 1400 + f.phase) * f.sway * dt;
        if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
        if (f.x < -4) f.x = w + 4; else if (f.x > w + 4) f.x = -4;
        ctx.globalAlpha = f.a;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fill();
      }
    };
    // Size and visibility are watched, not measured on every frame; off screen and in a hidden tab the snow rests.
    let seen = true;
    const ro = window.ResizeObserver ? new ResizeObserver(fit) : null;
    ro?.observe(board);
    const io = window.IntersectionObserver ? new IntersectionObserver((entries) => { seen = entries[entries.length - 1].isIntersecting; }) : null;
    io?.observe(board);
    let blank = false;
    const frame = (now) => {
      if (run !== snowRun || !board.isConnected) { ro?.disconnect(); io?.disconnect(); return; }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!ro) fit();
      // (while a reel spins the snow rests, faded out by the stylesheet: the frames belong to the reel then)
      if (document.visibilityState === 'visible' && seen && !reels.some((el) => el.classList.contains('on'))) {
        if (w >= 300) { draw(dt, now); blank = false; } else if (!blank) { ctx.clearRect(0, 0, w, h); blank = true; }
      }
      requestAnimationFrame(frame);
    };
    fit();
    if (reduceMotion()) { ro?.disconnect(); io?.disconnect(); if (w >= 300) draw(0, 0); return; } // a still snowfall
    requestAnimationFrame(frame);
  }

  function setTheme(next) {
    const name = ART[next] ? next : 'classic';
    // the other map is another picture: everything that sits on it moves to its place there
    G = geometry(name);
    ANCHOR = G.ANCHOR;
    for (const p of POSITIONS) {
      const [x, y] = ANCHOR[p];
      for (const el of board.querySelectorAll(`.badge[data-pos="${p}"], .ring[data-pos="${p}"]`)) { el.style.left = `${x}%`; el.style.top = `${y}%`; }
      const bolt = board.querySelector(`.pillar[data-pos="${p}"]`);
      bolt.style.left = `${x}%`;
      bolt.style.height = `${y + 2}%`;
    }
    board.querySelector('.laneflash').innerHTML = POSITIONS.map((p) => laneLight(G, p, 'normal', 'flash')).join('');
    if (lit.length) setLanes(lit);
    for (const cls of ['winter', 'bloodmoon', 'highnoon', 'katarina']) board.classList.toggle(cls, name === cls);
    const figures = board.querySelector('.figures');
    figures.innerHTML = (FIGURES[name] || []).map((f, i) => `<figure class="figure f${i}">${CREST}<img src="${f.src}" alt="" draggable="false"><figcaption>${esc(f.name)}</figcaption></figure>`).join('');
    for (const img of figures.querySelectorAll('img')) img.addEventListener('error', () => img.closest('.figure').remove()); // (no picture, no frame)
    const art = board.querySelector('.rift-art');
    if (!art.src.endsWith(ART[name])) art.src = ART[name];
    snowRun++; // stops a running snowfall
    snow.getContext('2d').clearRect(0, 0, snow.width, snow.height);
    if (name === 'winter') snowfall();
  }
  setTheme(theme);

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

  // Cinematic intro: the champion's splash art sweeps over the stage with the name, then fades away.
  // The champion intro: the splash fills the stage, with the name. `onCovered` fires once the stage is hidden behind
  // it (the moment to tidy the stage). With `stay` the intro remains up when its time is over and resolves with
  // { leave(ms), pin() }, so the page can change underneath and the intro dissolves into it (pin: the picture
  // holds still where it is, because moving the stage in the page would make its slow zoom jump to the end);
  // otherwise it fades by itself and resolves with true. Resolves with false when there is no intro (reduced
  // motion, skipped).
  // from (optional): the element the intro grows out of – the winning card of the reel. The picture then opens up
  // from that card until it fills the stage (only its size and opacity change, so the browser moves it cheaply).
  function intro({ splash, name, title = '', eyebrow = '', gold = false, skip, stay = false, onCovered = null, from = null }) {
    if (reduceMotion() || skip?.skipped) return Promise.resolve(false);
    const el = document.createElement('div');
    el.className = `intro ${gold ? 'gold' : ''}`;
    const a = from?.getBoundingClientRect();
    const b = show.getBoundingClientRect();
    if (a?.width && b.width) {
      el.classList.add('grow');
      el.style.transformOrigin = `${(((a.left + a.width / 2 - b.left) / b.width) * 100).toFixed(1)}% ${(((a.top + a.height / 2 - b.top) / b.height) * 100).toFixed(1)}%`;
    }
    el.innerHTML = `<div class="intro-art" style="background-image:url('${splash}')"></div><div class="intro-shade"></div>
      ${gold ? '<div class="intro-rays"></div>' : ''}
      <div class="intro-text">${eyebrow ? `<small>${esc(eyebrow)}</small>` : ''}<b>${esc(name)}</b>${title ? `<span>${esc(title)}</span>` : ''}</div>`;
    show.appendChild(el);
    const hold = gold ? 1700 : 1150;
    return new Promise((resolve) => {
      let done = false;
      let covered = false;
      const cover = () => { if (!covered) { covered = true; onCovered?.(); } };
      const handle = { left: false };
      const leave = (ms = 380) => {
        if (handle.left) return;
        handle.left = true;
        el.style.transitionDuration = `${ms}ms`;
        el.classList.add('out');
        setTimeout(() => el.remove(), ms + 60);
      };
      const finish = () => {
        if (done) return;
        done = true;
        cover();
        if (stay) {
          const art = el.querySelector('.intro-art');
          resolve(Object.assign(handle, { leave, pin: () => { art.style.transform = getComputedStyle(art).transform; art.style.transition = 'none'; } }));
          return;
        }
        leave();
        setTimeout(() => resolve(true), 380);
      };
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
      const start = performance.now();
      const watch = () => {
        if (done) return;
        const dt = performance.now() - start;
        if (dt > 520) cover(); // the intro has come in and hides the stage
        if (skip?.skipped || dt > hold) finish(); else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
  }

  return {
    board, setPools, reset, drawLane, addLane, setLanes, rollRole, ring, setPortrait, fly, lift, burst, shockwave, shake, intro, setTheme, banner,
    reelLayer: board.querySelector('.reel-layer'),
    slotsLayer: board.querySelector('.slots-layer'),
  };
}
