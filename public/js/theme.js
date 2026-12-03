// Map theme. Every player chooses the map the stage shows (the map picker, mappicker.js); the choice is kept in this
// browser. Without a choice the map is "automatic": what the server says is up, which is the winter map while it is
// winter on the Rift (it follows League's own winter map, see lib/maptheme.js) or a themed map the operator has put
// up, and the classic map otherwise.
import { store } from './util.js';

export const THEMES = ['classic', 'winter', 'bloodmoon', 'highnoon', 'katarina'];

// Fallback only, if the server did not say: 1 December – 6 January.
function winterByDate(now = new Date()) {
  const month = now.getMonth();
  return month === 11 || (month === 0 && now.getDate() <= 6);
}
// The winter of 2026/27 is season "2026".
const seasonId = (now = new Date()) => String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1);

// ?map=<theme> shows a theme regardless of what is up and of the saved choice (for previews).
const forced = () => {
  const q = new URLSearchParams(location.search).get('map');
  return THEMES.includes(q) ? q : null;
};

// The map that is up besides the classic one, if any.
const special = (server) => {
  if (!server) return winterByDate() ? 'winter' : null;
  return THEMES.includes(server) && server !== 'classic' ? server : null;
};
// What an earlier "classic, please" belonged to: that winter, or that themed map (from before the map picker).
const choiceKey = (theme) => (theme === 'winter' ? seasonId() : theme);

// What "automatic" shows right now. server: the theme from /api/config (undefined if unknown).
export const autoTheme = (server) => special(server) || 'classic';

// The player's choice: 'auto', or one of THEMES.
export function mapPick(server) {
  const pick = store.get('ls_map_pick', null);
  if (THEMES.includes(pick)) return pick;
  const up = special(server);
  const old = store.get('ls_map', null);
  return up && old && old.s === choiceKey(up) && old.v === 'classic' ? 'classic' : 'auto';
}

// The map to show.
export function mapTheme(server) {
  const pick = forced() || mapPick(server);
  return pick === 'auto' ? autoTheme(server) : pick;
}

// value: 'auto' or one of THEMES. A choice also ends a preview from the address.
export function setMapPick(value) {
  if (THEMES.includes(value)) store.set('ls_map_pick', value);
  else store.remove('ls_map_pick');
  store.remove('ls_map');
  const url = new URL(location.href);
  if (url.searchParams.has('map')) {
    url.searchParams.delete('map');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
}
