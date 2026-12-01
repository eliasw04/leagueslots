// Map theme. The server says whether it is winter on the Rift (it follows League's own winter map, see
// lib/maptheme.js); while it is, players can switch back to the classic map, and that choice holds for the season.
import { store } from './util.js';

// Fallback only, if the server did not say: 1 December – 6 January.
function winterByDate(now = new Date()) {
  const month = now.getMonth();
  return month === 11 || (month === 0 && now.getDate() <= 6);
}
// The winter of 2026/27 is season "2026".
const seasonId = (now = new Date()) => String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1);

// ?map=winter or ?map=classic shows a theme regardless of season and saved choice (for previews).
const forced = () => {
  const q = new URLSearchParams(location.search).get('map');
  return q === 'winter' || q === 'classic' ? q : null;
};

const isWinter = (server) => (server ? server === 'winter' : winterByDate());

// Whether there is a choice to offer right now.
export const themeChoice = (server) => Boolean(forced() || isWinter(server));

// server: 'winter' | 'classic' from /api/config (undefined if unknown).
export function mapTheme(server) {
  const f = forced();
  if (f) return f;
  if (!isWinter(server)) return 'classic';
  const pref = store.get('ls_map', null);
  return pref && pref.s === seasonId() && pref.v === 'classic' ? 'classic' : 'winter';
}

export function setMapTheme(value, server) {
  const v = value === 'winter' ? 'winter' : 'classic';
  const url = new URL(location.href);
  if (isWinter(server)) {
    store.set('ls_map', { v, s: seasonId() });
    url.searchParams.delete('map');
  } else {
    url.searchParams.set('map', v); // a preview outside the season lives in the address only
  }
  history.replaceState(history.state, '', url.pathname + url.search);
}
