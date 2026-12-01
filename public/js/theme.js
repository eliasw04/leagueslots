// Map theme. During the winter season (1 December – 6 January) the Rift is covered in snow;
// players can switch back to the classic map, and that choice holds for the season.
import { store } from './util.js';

// The season id (its starting year) while it is winter, otherwise null.
export function winterSeason(now = new Date()) {
  const month = now.getMonth();
  if (month === 11) return String(now.getFullYear());
  if (month === 0 && now.getDate() <= 6) return String(now.getFullYear() - 1);
  return null;
}

// ?map=winter or ?map=classic shows a theme regardless of the date and the saved choice (for previews).
const forced = () => {
  const q = new URLSearchParams(location.search).get('map');
  return q === 'winter' || q === 'classic' ? q : null;
};

// Whether there is a choice to offer right now.
export const themeChoice = () => Boolean(winterSeason() || forced());

export function mapTheme() {
  const f = forced();
  if (f) return f;
  const season = winterSeason();
  if (!season) return 'classic';
  const pref = store.get('ls_map', null);
  return pref && pref.s === season && pref.v === 'classic' ? 'classic' : 'winter';
}

export function setMapTheme(value) {
  const v = value === 'winter' ? 'winter' : 'classic';
  const season = winterSeason();
  const url = new URL(location.href);
  if (season) {
    store.set('ls_map', { v, s: season });
    url.searchParams.delete('map');
  } else {
    url.searchParams.set('map', v); // a preview outside the season lives in the address only
  }
  history.replaceState(history.state, '', url.pathname + url.search);
}
