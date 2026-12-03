// Map theme. The server says which map is up: the winter map while it is winter on the Rift (it follows League's
// own winter map, see lib/maptheme.js), or a themed map the operator has put up (Blood Moon, High Noon). While a
// map other than the classic one is up, players can switch back to the classic map, and that choice holds for as
// long as that map stays (for winter: the season).
import { store } from './util.js';

export const THEMES = ['classic', 'winter', 'bloodmoon', 'highnoon'];

// Fallback only, if the server did not say: 1 December – 6 January.
function winterByDate(now = new Date()) {
  const month = now.getMonth();
  return month === 11 || (month === 0 && now.getDate() <= 6);
}
// The winter of 2026/27 is season "2026".
const seasonId = (now = new Date()) => String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1);

// ?map=winter, ?map=bloodmoon, ?map=highnoon or ?map=classic shows a theme regardless of what is up and of the
// saved choice (for previews).
const forced = () => {
  const q = new URLSearchParams(location.search).get('map');
  return THEMES.includes(q) ? q : null;
};

// The map that is up besides the classic one, if any.
const special = (server) => {
  if (!server) return winterByDate() ? 'winter' : null;
  return THEMES.includes(server) && server !== 'classic' ? server : null;
};
// What a saved "classic, please" belongs to: this winter, or this themed map.
const choiceKey = (theme) => (theme === 'winter' ? seasonId() : theme);

// Whether there is a choice to offer right now, and between the classic map and which other.
export const themeChoice = (server) => Boolean((forced() && forced() !== 'classic') || special(server));
export const themeOffered = (server) => (forced() && forced() !== 'classic' ? forced() : special(server) || 'winter');

// server: the theme from /api/config (undefined if unknown).
export function mapTheme(server) {
  const f = forced();
  if (f) return f;
  const up = special(server);
  if (!up) return 'classic';
  const pref = store.get('ls_map', null);
  return pref && pref.s === choiceKey(up) && pref.v === 'classic' ? 'classic' : up;
}

export function setMapTheme(value, server) {
  const v = THEMES.includes(value) ? value : 'classic';
  const up = special(server);
  const url = new URL(location.href);
  if (up && (v === 'classic' || v === up)) {
    store.set('ls_map', { v: v === 'classic' ? 'classic' : up, s: choiceKey(up) });
    url.searchParams.delete('map');
  } else {
    url.searchParams.set('map', v); // a preview of a map that is not up lives in the address only
  }
  history.replaceState(history.state, '', url.pathname + url.search);
}
