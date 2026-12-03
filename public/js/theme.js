// Map theme. There are two maps, the classic one and the winter map. Every player chooses what the stage shows: in
// the map picker behind the gear (mappicker.js; kept in this browser), or with one tap on the switch under the stage
// while the winter map is around. Without a choice the map is "automatic": what the server says is up, which is the
// winter map while it is winter on the Rift (it follows League's own winter map, see lib/maptheme.js) or while the
// operator has put it up, and the classic map otherwise.
import { store } from './util.js';

export const THEMES = ['classic', 'winter'];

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
const endPreview = () => {
  const url = new URL(location.href);
  if (!url.searchParams.has('map')) return;
  url.searchParams.delete('map');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
};

// The map that is up besides the classic one, if any.
const special = (server) => {
  if (!server) return winterByDate() ? 'winter' : null;
  return THEMES.includes(server) && server !== 'classic' ? server : null;
};
// What a "classic, please" from the switch belongs to: this winter.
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

// The map picker. value: 'auto' or one of THEMES. A choice also ends a preview from the address.
export function setMapPick(value) {
  if (THEMES.includes(value)) store.set('ls_map_pick', value);
  else store.remove('ls_map_pick');
  store.remove('ls_map');
  endPreview();
}

// The switch under the stage: one tap between the winter map and the classic one. It is offered while the winter
// map is around: while it is up, or while it is the player's own choice.
export const winterOffered = (server) => special(server) === 'winter' || mapTheme(server) === 'winter';
export function toggleWinter(server) {
  const on = mapTheme(server) === 'winter';
  if (special(server) === 'winter') {
    // While the winter map is up: off means the classic map for this winter (next winter it comes again), on means
    // what is up.
    store.remove('ls_map_pick');
    if (on) store.set('ls_map', { v: 'classic', s: choiceKey('winter') });
    else store.remove('ls_map');
    endPreview();
  } else setMapPick(on ? 'auto' : 'winter'); // outside its season the winter map is the player's own choice
}
