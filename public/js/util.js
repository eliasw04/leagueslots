export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function html(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How much the page moves is the visitor's choice on this page: "Animations" behind the gear, kept in ls_motion
// ('full' or 'reduced'). Without a choice the page shows its animations.
// The system's own wish for less movement (prefers-reduced-motion) does not decide this by itself: on Windows it is
// also what a PC reports whose owner switched off the animations of Windows for speed, which many players do, and
// they found the page still and jumpy without knowing why. A visitor whose system asks for less movement is told
// once that the animations are on and can switch them off right there (see motionNotice in app.js).
// The page's styles follow through the class "calm" on the root element.
export const systemCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const motionChoice = () => { const v = store.get('ls_motion', null); return v === 'full' || v === 'reduced' ? v : null; };
export const reduceMotion = () => motionChoice() === 'reduced';
export function applyMotion() { document.documentElement.classList.toggle('calm', reduceMotion()); }
export function setMotion(full) { store.set('ls_motion', full ? 'full' : 'reduced'); applyMotion(); }

// A device that does not draw the page fast enough gets a lighter drawing ("lite"), so that what moves, moves
// evenly: the snow stands still, the light on the lanes is drawn without blending, the camera does not move.
// (Measured in a browser without a graphics chip, which is also what a browser with hardware acceleration switched
// off is: these three took the role roulette from 17 to 56 pictures per second in a 1920 x 1080 window, and the snow
// alone halved the start screen at 2560 x 1440.) Whether a device keeps up is measured, not guessed: watchFrames
// looks at the pictures for a moment. It is remembered for the tab, like the plain champion reel (reel.js).
let lite = null;
export function isLite() {
  if (lite === null) lite = session.get('ls_lite', false) === true;
  return lite;
}
export function applyLite() { document.documentElement.classList.toggle('lite', isLite()); }
export function goLite() {
  if (isLite()) return;
  lite = true;
  session.set('ls_lite', true);
  applyLite();
  emit('lite');
}
// Tells whether pictures come too slowly: call the returned function once per picture with its time. It answers
// true once it has seen 24 to 45 of them and more than a third took longer than 24 ms.
export function frameWatch() {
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
// Watches the next pictures (about 45 of them) and switches to the lighter drawing if the device does not keep up.
export function watchFrames() {
  if (isLite()) return;
  const tooSlow = frameWatch();
  let n = 0;
  const step = (now) => {
    if (isLite() || document.visibilityState !== 'visible') return;
    if (tooSlow(now)) { goLite(); return; }
    if (++n < 60) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* private mode */ }
  },
};

// The same for this tab only: kept across a reload and a walk through the pages, gone when the tab is closed.
export const session = {
  get(key, fallback) {
    try { const v = sessionStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode, or full */ }
  },
  remove(key) {
    try { sessionStorage.removeItem(key); } catch { /* private mode */ }
  },
};

export const fmtNum = (n, lang) => new Intl.NumberFormat(lang).format(n || 0);
export const fmtDate = (d, lang) => (d ? new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(d)) : '—');

export function relTime(date, lang) {
  const diff = (new Date(date).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

// The patch as Riot names it. Riot's data files still count seasons ("16.23.1" in 2026), while the official name
// has carried the year since 2025 ("26.23"): season 15 was 2025. The third number is the build of the data files.
export function patchName(version) {
  const m = /^(\d+)\.(\d+)/.exec(String(version || ''));
  if (!m) return String(version || '');
  const season = Number(m[1]);
  return `${season >= 15 ? season + 10 : season}.${Number(m[2])}`;
}

export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => { bus.addEventListener(type, fn); return () => bus.removeEventListener(type, fn); };

// Riot's image server has every champion's picture as a 128 px square (made for small sizes) and as a 380 px one.
// The address of the larger, from the address of the square one (null for anything else).
const TILE_FILE = { Fiddlesticks: 'FiddleSticks' }; // (Riot still keeps this one picture under the old spelling)
export const tileFile = (id) => TILE_FILE[id] || id;
export const largePic = (src) => {
  const m = /^(https:\/\/[^/]+\/cdn\/)[^/]+\/img\/champion\/(\w+)\.png$/.exec(src || '');
  return m ? `${m[1]}img/champion/tiles/${tileFile(m[2])}_0.jpg` : null;
};
// For an <img> drawn at about 100 CSS px: the square picture, and the larger one on dense screens (phones, where
// 100 px are 200 to 300 device pixels). Should the larger one be missing, dropSrcset() goes back to the square one.
export const picSet = (src) => { const big = largePic(src); return big ? ` srcset="${esc(src)} 1x, ${esc(big)} 2x"` : ''; };
export const dropSrcset = (e) => { const el = e.target; if (el?.tagName === 'IMG' && el.hasAttribute('srcset')) el.removeAttribute('srcset'); };

export function preload(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve(img);
    img.src = src;
  });
}
