// Champion reels. Solo: horizontal case-style reel. Team: vertical slot-machine reels that stop one by one.

// Distance profile 0→1: short acceleration, then a long braking tail that crawls over the last items.
export function motion(u, accel = 0.07, power = 3.2) {
  const total = accel / 2 + (1 - accel) / (power + 1);
  let s;
  if (u <= accel) s = (u * u) / (2 * accel);
  else {
    const w = (u - accel) / (1 - accel);
    s = accel / 2 + ((1 - accel) / (power + 1)) * (1 - Math.pow(1 - w, power + 1));
  }
  return s / total;
}

const pickFrom = (pool) => pool[Math.floor(Math.random() * pool.length)];
const cellHtml = (c) => `<div class="reel-cell${c.gold ? ' gold' : ''}"><img src="${c.img}" alt="" decoding="async" draggable="false">${c.gold ? '<span class="gstar" aria-hidden="true">★</span>' : ''}</div>`;

// Other cells turn gold at the real Gold Spin rate (purely visual, like rare items passing by in a case).
// The winning cell shows the actual result.
function fillItems(pool, winner, count, k, goldRate = 0.1) {
  const items = [];
  for (let i = 0; i < count; i++) {
    if (i === k) { items.push(winner); continue; }
    let c = pickFrom(pool);
    if (c.id === winner.id && pool.length > 2) c = pickFrom(pool);
    items.push({ ...c, gold: Math.random() < goldRate });
  }
  return items;
}

// gold: the frame starts charging with gold light during the final braking phase.
export function runReel(layer, { pool, winner, duration = 7000, skip, onTick, gold = false, goldRate = 0.1 }) {
  layer.classList.remove('gold', 'charging');
  layer.innerHTML = '<div class="reel-frame"><div class="reel-strip"></div></div><div class="marker"></div>';
  const frame = layer.querySelector('.reel-frame');
  const strip = layer.querySelector('.reel-strip');
  layer.classList.add('on');
  const H = frame.clientHeight;
  const cell = Math.max(44, Math.round(H - 18));
  const gap = Math.max(5, Math.round(cell * 0.1));
  layer.style.setProperty('--cell', `${cell}px`);
  layer.style.setProperty('--gap', `${gap}px`);
  strip.style.top = `${Math.round((H - cell) / 2)}px`;
  strip.style.bottom = 'auto';
  const count = 56;
  const k = 48;
  strip.innerHTML = fillItems(pool, winner, count, k, goldRate).map(cellHtml).join('');
  const W = frame.clientWidth;
  const pitch = cell + gap;
  const xStart = W / 2 - (2 * pitch + cell / 2);
  const xEnd = W / 2 - (k * pitch + cell / 2) + (Math.random() - 0.5) * cell * 0.7;
  return new Promise((resolve) => {
    const t0 = performance.now();
    let last = null;
    const step = (now) => {
      const u = skip?.skipped ? 1 : Math.min(1, (now - t0) / duration);
      const x = xStart + (xEnd - xStart) * motion(u);
      strip.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
      const idx = Math.floor((W / 2 - x) / pitch);
      if (idx !== last) { if (last !== null && !skip?.skipped) onTick?.(); last = idx; }
      if (gold && u > 0.8 && !layer.classList.contains('charging')) layer.classList.add('charging');
      if (u < 1) requestAnimationFrame(step);
      else {
        const win = strip.children[k];
        win.classList.add('win');
        resolve(win);
      }
    };
    requestAnimationFrame(step);
  });
}

// columns: [{ pool, winner }] → resolves with the winning cell elements. onStop(i, cell) fires per column.
export function runSlots(layer, { columns, skip, onTick, onStop, base = 2600, stagger = 620, goldRate = 0.1 }) {
  layer.innerHTML = columns.map(() => '<div class="slot-col"><div class="slot-strip"></div><div class="payline"></div></div>').join('');
  layer.classList.add('on');
  const H = layer.clientHeight;
  const W = layer.clientWidth;
  const n = columns.length;
  const gapX = 10;
  const cell = Math.floor(Math.min(H * 0.44, ((W - (n - 1) * gapX) / n) * 0.94));
  const gap = Math.max(4, Math.round(cell * 0.1));
  layer.style.setProperty('--cell', `${cell}px`);
  layer.style.setProperty('--gap', `${gap}px`);
  const pitch = cell + gap;
  const cols = [...layer.querySelectorAll('.slot-col')].map((col, i) => {
    const strip = col.querySelector('.slot-strip');
    const count = 26 + i * 5;
    const k = count - 3;
    strip.innerHTML = fillItems(columns[i].pool, columns[i].winner, count, k, goldRate).map(cellHtml).join('');
    const yStart = H / 2 - (1 * pitch + cell / 2);
    const yEnd = H / 2 - (k * pitch + cell / 2);
    return { col, strip, k, yStart, yEnd, duration: base + i * stagger, done: false, last: null };
  });
  return new Promise((resolve) => {
    const t0 = performance.now();
    let lastTick = 0;
    const step = (now) => {
      let running = 0;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (c.done) continue;
        const u = skip?.skipped ? 1 : Math.min(1, (now - t0) / c.duration);
        const y = c.yStart + (c.yEnd - c.yStart) * motion(u, 0.08, 2.6);
        c.strip.style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
        const idx = Math.floor((H / 2 - y) / pitch);
        if (idx !== c.last) {
          if (c.last !== null && !skip?.skipped && now - lastTick > 40) { onTick?.(); lastTick = now; }
          c.last = idx;
        }
        if (u >= 1) {
          c.done = true;
          const win = c.strip.children[c.k];
          win.classList.add('win');
          onStop?.(i, win, c.col);
        } else running++;
      }
      if (running) requestAnimationFrame(step);
      else resolve(cols.map((c) => c.strip.children[c.k]));
    };
    requestAnimationFrame(step);
  });
}

export function hideLayer(layer) {
  layer.classList.remove('on');
  setTimeout(() => { if (!layer.classList.contains('on')) layer.innerHTML = ''; }, 350);
}
