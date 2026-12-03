// Champion reels. Solo: a band of big champion cards across the middle of the stage, drawn past a marker.
// Team: vertical slot-machine reels that stop one by one.
//
// The motion follows the roll sound (assets/sounds/champion-roll.mp3): a ratchet that ticks ever more slowly,
// a pause, then the reveal. Every tick is exactly one card passing the marker: they fly by at first and the last
// ones crawl. The reel rests through the pause and the winner lights up on the reveal. The same timeline runs
// without sound (muted, or the sample not loaded yet).

import { esc } from './util.js';

// Seconds in the sound file.
const FIRST_TICK = 0.07;
// From 2.1 s on every tick can be heard on its own, so these are the measured times; the last five are the
// slow "clunks" on which the team slots lock in.
const LATE_TICKS = [2.123, 2.275, 2.414, 2.566, 2.717, 2.891, 3.054, 3.206, 3.45, 3.741, 4.078, 4.526, 5.125];
const EARLY_GAPS = 22; // ticks before that: about 60 ms apart at first, 137 ms at the end
export const TIMELINE = {
  ticks: tickTimes(),
  clunks: 5,      // how many of the last ticks are clunks
  dim: 3.21,      // the stage dims for the clunks
  settle: 0.3,    // the last card eases into place
  reveal: 6.065,  // the reveal sound hits
};

function tickTimes() {
  // each early gap is a fixed factor longer than the one before, and they add up to the first measured tick
  const r = Math.pow(2.3, 1 / (EARLY_GAPS - 1));
  const a = ((LATE_TICKS[0] - FIRST_TICK) * (r - 1)) / (Math.pow(r, EARLY_GAPS) - 1);
  const early = [];
  for (let k = 0; k < EARLY_GAPS; k++) early.push(FIRST_TICK + (a * (Math.pow(r, k) - 1)) / (r - 1));
  return early.concat(LATE_TICKS);
}

// Smooth curve through (time, position) points that never moves backwards (monotone cubic interpolation).
function curve(ts, ps, endSlope = null) {
  const n = ts.length;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((ps[i + 1] - ps[i]) / (ts[i + 1] - ts[i]));
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = endSlope ?? d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  for (let i = 0; i < n - 1; i++) { // keep it monotone
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i]; const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
  }
  let i = 0;
  return (t) => {
    if (t <= ts[0]) return ps[0];
    if (t >= ts[n - 1]) return ps[n - 1];
    while (i < n - 2 && t > ts[i + 1]) i++;
    while (i > 0 && t < ts[i]) i--;
    const h = ts[i + 1] - ts[i]; const u = (t - ts[i]) / h;
    const u2 = u * u; const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * ps[i] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * ps[i + 1] + (u3 - u2) * h * m[i + 1];
  };
}

// Seconds since the roll started, by the wall clock (used when no sound is playing).
// A clock is asked once per frame and is given the frame's own time (the time requestAnimationFrame hands to its
// callback). That time advances evenly from frame to frame; the moment the callback happens to run does not, and
// a reel placed by it moves a little more in one frame and a little less in the next.
export function wallClock() {
  const t0 = performance.now();
  return (now = performance.now()) => Math.max(0, (now - t0) / 1000);
}

const pickFrom = (pool) => pool[Math.floor(Math.random() * pool.length)];
const star = (c) => (c.gold ? '<span class="gstar" aria-hidden="true">★</span>' : '');
const cellHtml = (c) => `<div class="reel-cell${c.gold ? ' gold' : ''}"><img src="${c.img}" alt="" draggable="false">${star(c)}</div>`;
// A card of the solo reel: the champion's large picture (`art`; the small square one stands in should it be
// missing) and nothing else.
const missing = new Set(); // large pictures that did not load
const pic = (c) => (c.art && !missing.has(c.art) ? c.art : c.img);
const cardHtml = (c) => `<div class="reel-cell${c.gold ? ' gold' : ''}"><img src="${pic(c)}" data-alt="${c.img}" alt="" draggable="false">${star(c)}</div>`;

// Loads and decodes the pictures of the cards, so none of that happens while the reel is spinning.
// The pictures are kept (url → Image), so they stay decoded until the reel runs: the small ones of many rolls,
// the large ones of about one roll only – a decoded large picture takes ten times the memory of a small one, and
// a phone should not hold all 170 of them.
const loaded = new Map();
const loadedLarge = new Map();
function preload(items) {
  for (const c of items) {
    const src = pic(c);
    const large = src !== c.img;
    const kept = large ? loadedLarge : loaded;
    if (kept.has(src)) { if (large) { const el = kept.get(src); kept.delete(src); kept.set(src, el); } continue; } // (used again: it is the newest)
    const el = new Image();
    if (large) el.addEventListener('error', () => { missing.add(src); kept.delete(src); preload([{ img: c.img }]); }, { once: true });
    el.src = src;
    el.decode?.().catch(() => { /* shows up when it arrives */ });
    kept.set(src, el);
    if (kept.size > (large ? 64 : 400)) kept.delete(kept.keys().next().value);
  }
}

// The cards that pass by. Other cells turn gold at the real Gold Spin rate (purely visual, like rare items passing by
// in a case); the winning cell shows the actual result.
//
// The same champion twice within sight looks like a mistake, and a second card of the winner next to the real one
// looks like two results. So a card is never the winner (nor one of `never`, the other winners of a team roll) and
// never a champion that is still in sight. Where a pool is too small for that, the rules give way one by one.

// One card for a strip: not in `seen` (ids still in sight), not in `never`.
function pickCard(pool, seen, never) {
  const ok = (c, s, n) => !(s && s.has(c.id)) && !(n && n.has(c.id));
  for (const [s, n] of [[seen, never], [null, never], [seen, null], [null, null]]) {
    const fit = pool.filter((c) => ok(c, s, n));
    if (fit.length) return pickFrom(fit);
  }
  return pool[0];
}
const SOLO_SIGHT = 10; // the solo band shows five to seven cards at once; a champion does not come back that soon either
const SLOT_SIGHT = 6;  // a team column shows two or three

function fillItems(pool, winner, count, k, goldRate = 0.1) {
  const never = new Set([winner.id]);
  const items = [];
  for (let i = 0; i < count; i++) {
    if (i === k) { items.push(winner); continue; }
    const seen = new Set(items.slice(-SOLO_SIGHT).map((c) => c.id));
    items.push({ ...pickCard(pool, seen, never), gold: Math.random() < goldRate });
  }
  return items;
}

// The strips of a team roll, made together. The columns turn in step (card j of each is in sight at the same time
// until a column stops), so besides the rules above: what is in sight in one column is not in sight in another,
// and what stands next to a winner that has stopped does not pass by in the columns still turning.
// columns: [{ pool, winner, k (where the winner sits), count }] → one list of cards per column.
function fillColumns(columns, goldRate = 0.1) {
  const never = new Set(columns.map((c) => c.winner.id));
  const strips = columns.map(() => []);
  const resting = new Set(); // the neighbours of winners that have stopped
  const most = Math.max(...columns.map((c) => c.count));
  for (let j = 0; j < most; j++) {
    columns.forEach((col, i) => {
      if (j >= col.count) return;
      if (j === col.k) { strips[i].push(col.winner); return; }
      const seen = new Set(resting);
      for (const c of strips[i].slice(-SLOT_SIGHT)) seen.add(c.id);
      strips.forEach((other, o) => { if (o !== i) for (const c of other.slice(Math.max(0, j - 2), j + 1)) seen.add(c.id); });
      strips[i].push({ ...pickCard(col.pool, seen, never), gold: Math.random() < goldRate });
    });
    // a column whose winner has just been passed will stop there: its neighbours stay in sight
    columns.forEach((col, i) => { if (j === col.k + 1) for (const c of [strips[i][col.k - 1], strips[i][col.k + 1]]) if (c) resting.add(c.id); });
  }
  return strips;
}

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The visible cards stand in a gentle curve: the one under the marker is a little bigger, the ones towards the
// edges are turned away slightly and dimmer. (Only what changed is written, so cards that stand still cost nothing.)
// Every card of the drum is a layer of its own from the start (will-change in the stylesheet): a card that gets
// its first turn while the reel spins would otherwise be laid out and painted again in that very frame.
function writeDrum(cells, x, W, cell, pitch) {
  const first = Math.max(0, Math.floor(-x / pitch) - 1);
  const last = Math.min(cells.length - 1, Math.ceil((W - x) / pitch) + 1);
  for (let i = first; i <= last; i++) {
    const off = x + i * pitch + cell / 2 - W / 2; // the card's middle, from the marker
    const d = off / (W / 2);
    const a = Math.min(1, Math.abs(d));
    const scale = 1 + 0.09 * Math.max(0, 1 - Math.abs(off) / (pitch * 0.95));
    const transform = `perspective(900px) rotateY(${(-d * 10).toFixed(1)}deg) scale(${scale.toFixed(3)})`;
    const el = cells[i];
    if (el.__t !== transform) { el.style.transform = transform; el.__t = transform; }
    const opacity = (1 - a * 0.45).toFixed(2);
    if (el.__o !== opacity) { el.style.opacity = opacity; el.__o = opacity; }
  }
}

// How much show a device gets. Touch devices never get the motion blur (re-blurring the whole strip on every
// frame is costly, above all in Safari on iPad). And where frames still come in too slowly, the drum goes too:
// the reel then is a plain strip, which every device moves smoothly. That is remembered for the session.
const LITE_KEY = 'ls_reel_plain';
const touchDevice = () => navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
let plain = null;
function isPlain() {
  if (plain === null) { try { plain = sessionStorage.getItem(LITE_KEY) === '1'; } catch { plain = false; } }
  return plain;
}
function goPlain() {
  plain = true;
  try { sessionStorage.setItem(LITE_KEY, '1'); } catch { /* private mode */ }
}
// Watches the first frames of a roll: true once more than a third of them took longer than 24 ms.
function frameWatch() {
  let prev = null; let slow = 0; let seen = 0;
  return (now) => {
    if (prev !== null && seen < 45) {
      const dt = now - prev;
      if (dt < 250) { seen++; if (dt > 24) slow++; } // a longer gap is a hidden tab, not a slow device
    }
    prev = now;
    return seen >= 24 && seen <= 45 && slow > seen / 3;
  };
}

const REEL_START = 3; // the marker starts on the middle of card 3 (the band is full to its left edge)
// Picks the cards of a reel and loads their pictures. Call it as soon as the result is known (the role roulette
// runs for a few seconds first), then hand the result to runReel as `cards`.
export function prepareReel({ pool, winner, goldRate = 0.1 }) {
  const k = REEL_START + TIMELINE.ticks.length;
  const items = fillItems(pool, winner, k + 8, k, goldRate);
  preload(items);
  return items;
}

// The solo reel takes the whole stage: the role it draws for at the top, the cards in a band across the middle
// with the marker at its centre, a line about the pool at the bottom. mountReel puts it on the stage, standing
// still on its first cards; `run` then spins it.
// head: { icon, title, sub } – the role the champion is drawn for and a line on what is happening. foot: one line of text.
// run({ skip, clock, onTick, onFocus, gold }):
//   clock: seconds since the roll sound started (the audio clock when the sample plays, else the wall clock).
//   onTick fires for every card passing the marker (for the built-in tick when the sample is not playing).
//   onFocus fires once when the clunks begin (the stage dims further).
//   gold: the band charges with gold light during the clunks.
//   Resolves with the winning cell at the reveal (or at once when skipped).
const CARD_SHAPE = 1; // a card's height by its width: the picture is square
export function mountReel(layer, { pool, winner, cards, goldRate = 0.1, head = null, foot = '' }) {
  layer.classList.remove('gold', 'charging', 'focus', 'done');
  layer.innerHTML = `${head ? `<div class="rl-head"><span class="rl-emblem"><img src="${esc(head.icon)}" alt=""></span><b class="rl-role">${esc(head.title)}</b>${head.sub ? `<small class="rl-sub">${esc(head.sub)}</small>` : ''}</div>` : '<span></span>'}
    <div class="rl-window"><div class="reel-frame"><div class="reel-strip"></div></div><div class="marker"></div></div>
    ${foot ? `<div class="rl-foot">${esc(foot)}</div>` : '<span></span>'}`;
  const frame = layer.querySelector('.reel-frame');
  const strip = layer.querySelector('.reel-strip');
  // Sizes in pixels. They are measured again when the frame changes size (a tablet turned in the middle of a
  // roll), so the marker stays on the right card.
  let W = 0; let cell = 0; let pitch = 0;
  const measure = () => {
    const H = frame.clientHeight;
    if (!H) return;
    const high = Math.max(56, Math.round(H * 0.84)); // room above and below for the card under the marker, which is bigger
    cell = Math.round(high / CARD_SHAPE);
    const gap = Math.max(6, Math.round(cell * 0.075));
    layer.style.setProperty('--cell', `${cell}px`);
    layer.style.setProperty('--cellh', `${high}px`);
    layer.style.setProperty('--gap', `${gap}px`);
    strip.style.top = `${Math.round((H - high) / 2)}px`;
    strip.style.bottom = 'auto';
    W = frame.clientWidth;
    pitch = cell + gap;
  };
  // Positions in cards: p = (marker − strip start) / pitch. The marker starts on the middle of card 3;
  // card m passes it when p = m; the winner is card k and the reel rests somewhere inside it.
  const start = REEL_START;
  const cross = TIMELINE.ticks;
  const k = start + cross.length;
  strip.innerHTML = (cards || prepareReel({ pool, winner, goldRate })).map(cardHtml).join('');
  // a large picture that fails after all gives way to the small one
  for (const img of strip.querySelectorAll('img')) {
    img.addEventListener('error', () => { if (img.dataset.alt && img.src !== img.dataset.alt) { missing.add(img.src); img.src = img.dataset.alt; } }, { once: true });
  }
  layer.classList.add('on');
  measure();
  const xOf = (p) => W / 2 - p * pitch;
  let fancy = !calm() && !isPlain();
  layer.classList.toggle('plain', !fancy);
  const half = () => (pitch ? cell / (2 * pitch) : 0.465);
  let at = start + half(); // where the reel stands, in cards
  const place = () => {
    const x = xOf(at);
    strip.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
    if (fancy) writeDrum(strip.children, x, W, cell, pitch);
    return x;
  };
  place();
  let moving = false;
  const sizes = window.ResizeObserver ? new ResizeObserver(() => {
    if (!strip.isConnected) { sizes.disconnect(); return; }
    measure();
    if (!moving) place(); // (while it spins, the next frame puts it right)
  }) : null;
  sizes?.observe(frame);

  function run({ skip, clock = wallClock(), onTick, onFocus, gold = false } = {}) {
    if (!W) measure();
    const h = half();
    const rest = k + h + ((Math.random() - 0.5) * 0.6 * cell) / (pitch || 1);
    const stopAt = cross[cross.length - 1] + TIMELINE.settle;
    const pos = curve([0, ...cross, stopAt], [start + h, ...cross.map((_, j) => start + 1 + j), rest], 0);
    const blurOk = fancy && W > 520 && !touchDevice(); // motion blur only where there is power to spare
    const tooSlow = frameWatch();
    let blurNow = 0;
    moving = true;
    return new Promise((resolve) => {
      let last = null;
      let prevX = xOf(at);
      const finish = () => {
        moving = false;
        at = rest;
        place();
        strip.style.filter = 'none';
        const win = strip.children[k];
        win.classList.add('win');
        layer.classList.add('done');
        resolve(win);
      };
      const step = (frameTime) => {
        if (skip?.skipped) { finish(); return; }
        const t = clock(frameTime);
        if (t >= TIMELINE.reveal) { finish(); return; }
        at = pos(t);
        if (fancy && tooSlow(frameTime)) {
          // this device cannot keep up: a plain strip from here on
          fancy = false;
          goPlain();
          layer.classList.add('plain');
          strip.style.filter = 'none';
          for (const el of strip.children) { el.style.transform = ''; el.style.opacity = ''; }
        }
        const x = place();
        if (fancy && blurOk) {
          // in steps of half a pixel, so the strip is not blurred anew on every frame
          const speed = Math.abs(x - prevX);
          const blur = speed > 6 ? Math.min(2.5, Math.round(speed / 8) / 2) : 0;
          if (blur !== blurNow) { strip.style.filter = blur ? `blur(${blur}px)` : 'none'; blurNow = blur; }
        }
        prevX = x;
        if (pitch) { // (a stage that is not laid out has no cards to count)
          const idx = Math.floor((W / 2 - x) / pitch + 1e-6);
          if (idx !== last) { if (last !== null) onTick?.(); last = idx; }
        }
        if (t >= TIMELINE.dim && !layer.classList.contains('focus')) {
          layer.classList.add('focus');
          if (gold) layer.classList.add('charging');
          onFocus?.();
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }
  return { run };
}

// Picks the cards of every team column and loads their pictures (see prepareReel); hand the result to runSlots
// as `cards`.
const SLOT_START = 1;
let slotSizes = null; // watches the team reels' size while they are up
const slotStop = (i, n) => TIMELINE.ticks.length - (n - i); // the tick on which column i of n locks in
export function prepareSlots({ columns, goldRate = 0.1 }) {
  const strips = fillColumns(columns.map((c, i) => {
    const k = SLOT_START + slotStop(i, columns.length) + 1;
    return { pool: c.pool, winner: c.winner, k, count: k + 3 };
  }), goldRate);
  strips.forEach(preload);
  return strips;
}

// columns: [{ pool, winner }] → resolves with the winning cell elements at the reveal. onStop(i, cell, col)
// fires per column. The columns spin together, one card per tick; then one column locks in on each clunk (the
// last column on the last clunk) while the others move on. With fewer than five columns the first clunks only
// move the cards on.
export function runSlots(layer, { columns, cards, skip, clock = wallClock(), onTick, onStop, goldRate = 0.1 }) {
  layer.innerHTML = columns.map(() => '<div class="slot-col"><div class="slot-strip"></div><div class="payline"></div></div>').join('');
  layer.classList.add('on');
  const n = columns.length;
  const gapX = 10;
  // Sizes in pixels, measured again when the layer changes size (see runReel).
  let H = 0; let pitch = 0; let half = 0.45; // half: half a card, in units of the distance between cards
  const measure = () => {
    if (!layer.clientHeight) return;
    H = layer.clientHeight;
    const cell = Math.floor(Math.min(H * 0.44, ((layer.clientWidth - (n - 1) * gapX) / n) * 0.94));
    const gap = Math.max(4, Math.round(cell * 0.1));
    layer.style.setProperty('--cell', `${cell}px`);
    layer.style.setProperty('--gap', `${gap}px`);
    pitch = cell + gap;
    half = cell / (2 * pitch);
  };
  measure();
  const start = SLOT_START;
  const items = cards || prepareSlots({ columns, goldRate });
  const cols = [...layer.querySelectorAll('.slot-col')].map((col, i) => {
    const strip = col.querySelector('.slot-strip');
    // This column comes to rest exactly on its clunk; until then one card passes on every earlier tick.
    const own = slotStop(i, n);
    const cross = TIMELINE.ticks.slice(0, own);
    const k = start + cross.length + 1;
    strip.innerHTML = items[i].map(cellHtml).join('');
    const stopAt = TIMELINE.ticks[own];
    const pos = curve([0, ...cross, stopAt], [start + half, ...cross.map((_, j) => start + 1 + j), k + half], 0);
    return { col, strip, k, pos, stopAt, done: false, last: null };
  });
  const yOf = (p) => H / 2 - p * pitch;
  const lock = (c, i) => {
    c.done = true;
    c.strip.style.transform = `translate3d(0,${yOf(c.k + half).toFixed(1)}px,0)`;
    const win = c.strip.children[c.k];
    win.classList.add('win');
    onStop?.(i, win, c.col);
  };
  // after a resize the columns that already stand are put back on their winner
  slotSizes?.disconnect(); // (the watcher of the roll before; the layer itself stays)
  const sizes = window.ResizeObserver ? new ResizeObserver(() => {
    if (!cols[0].strip.isConnected) { sizes.disconnect(); return; }
    measure();
    for (const c of cols) if (c.done) c.strip.style.transform = `translate3d(0,${yOf(c.k + half).toFixed(1)}px,0)`;
  }) : null;
  slotSizes = sizes;
  sizes?.observe(layer);
  return new Promise((resolve) => {
    let lastTick = -1;
    const step = (frameTime) => {
      const skipped = Boolean(skip?.skipped);
      const t = skipped ? Infinity : clock(frameTime);
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (c.done) continue;
        if (t >= c.stopAt) { lock(c, i); continue; }
        const p = c.pos(t);
        c.strip.style.transform = `translate3d(0,${yOf(p).toFixed(1)}px,0)`;
        const idx = Math.floor(p + 1e-6);
        if (idx !== c.last) {
          if (c.last !== null && t - lastTick > 0.04) { onTick?.(); lastTick = t; }
          c.last = idx;
        }
      }
      if (skipped || t >= TIMELINE.reveal) resolve(cols.map((c) => c.strip.children[c.k]));
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// now: at once (when nothing of the layer can be seen anyway), otherwise it fades out first.
export function hideLayer(layer, now = false) {
  layer.classList.remove('on', 'focus');
  if (now) { layer.innerHTML = ''; return; }
  setTimeout(() => { if (!layer.classList.contains('on')) layer.innerHTML = ''; }, 350);
}
