// The map picker: every player chooses the map the stage shows. The choice is kept in this browser (theme.js);
// "Automatic" follows what is up (the winter map in its season, or a themed map the operator has put up).
// It opens from the gear in the menu bar and from the "Map" button under the stage.
import { esc, emit } from './util.js';
import { t } from './i18n.js';
import { modal, closeModal } from './ui.js';
import { THEMES, mapPick, setMapPick, autoTheme } from './theme.js';

// (assets are cached for a week: a changed thumbnail needs a new ?v= to show up at once)
const thumb = (name) => `/assets/rift/thumbs/${name}.jpg?v=1`;
export const MAP_ICON = { classic: '◆', winter: '❄', bloodmoon: '☾', highnoon: '☀', katarina: '⚔' };

// server: the theme from /api/config (undefined if unknown).
export function mapPicker(server) {
  const pick = mapPick(server);
  const auto = autoTheme(server);
  const card = (value, name, picture, note = '') => `
    <button class="map-card" role="radio" aria-checked="${value === pick}" data-map="${value}">
      <span class="map-pic"><img src="${thumb(picture)}" alt="" width="480" height="270" loading="lazy" draggable="false">${value === 'auto' ? `<span class="map-badge">${esc(t('map.auto'))}</span>` : ''}</span>
      <span class="map-name"><span aria-hidden="true">${MAP_ICON[picture]}</span> ${esc(name)}</span>
      ${note ? `<span class="map-note">${esc(note)}</span>` : ''}
    </button>`;
  const dlg = modal(`
    <h2>${esc(t('map.title'))}</h2>
    <p class="map-lead">${esc(t('map.body'))}</p>
    <div class="map-grid" role="radiogroup" aria-label="${esc(t('map.title'))}">
      ${card('auto', t('map.auto'), auto, t('map.autoNote', { map: t(`theme.${auto}`) }))}
      ${THEMES.map((name) => card(name, t(`theme.${name}`), name)).join('')}
    </div>`, { label: t('map.title') });
  dlg.el.querySelector('.dialog').classList.add('map-dialog');
  dlg.el.querySelector('[aria-checked="true"]')?.focus();
  dlg.el.querySelector('.map-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-map]');
    if (!b) return;
    setMapPick(b.dataset.map);
    closeModal();
    emit('map'); // the stage takes the new map (play.js)
  });
}
