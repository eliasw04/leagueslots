export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function html(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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

export function preload(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve(img);
    img.src = src;
  });
}
