// Result sheet for one roll: headline, champion artwork, role/skill/spells/runes cards and the build as numbered
// item tiles. Used on the play page, in team rows, in the roll history and on shared build links.
import { t, getLang } from './i18n.js';
import { esc } from './util.js';
import { ICON } from './positions.js';
import { buildLinks, toast } from './ui.js';
import { state } from './app.js';

const DD = 'https://ddragon.leagueoflegends.com/cdn';
export const art = {
  loading: (id) => `${DD}/img/champion/loading/${id}_0.jpg`,
  splash: (id) => `${DD}/img/champion/splash/${id}_0.jpg`,
};
const meta = (id) => state.champs.get(id) || {};
const keysOf = (skill) => String(skill || '').match(/[QWER]/g) || [];
const nf = () => new Intl.NumberFormat(getLang());

export function crumbHtml(spin, modeLabel = t('mode.solo')) {
  return `<div class="r-crumb">${esc(modeLabel)} / <b>${esc(t(`pos.${spin.position}`))}</b> / ${esc(t(spin.spinType === 'gold' ? 'spin.gold' : 'spin.normal'))}</div>`;
}

// "Du spielst Diana, der Hohn des Mondes" with the champion name highlighted.
export function headlineHtml(spin, { eyebrow = '', crumb = '', plain = false } = {}) {
  const title = meta(spin.champion.id).title;
  const [before, after = ''] = plain ? ['', ''] : t('res.headline').split('{champion}');
  return `${crumb}
    ${eyebrow ? `<div class="r-eyebrow ${spin.spinType === 'gold' ? 'gold' : ''}">${esc(eyebrow)}</div>` : ''}
    <h1 class="r-title">${esc(before)}<em>${esc(spin.champion.name)}</em>${esc(after)}${title ? `<small><span class="r-sep">${esc(t('res.sep'))}</span>${esc(title)}</small>` : ''}</h1>`;
}

const card = (label, body, { wide = false, note = '' } = {}) => `<div class="r-card ${wide ? 'wide' : ''}">
    <div class="r-lab"><span>${esc(label)}</span>${note ? `<i>${esc(note)}</i>` : ''}</div>${body}</div>`;

const pair = (list, round = false) => `<div class="r-pair">${list.filter(Boolean).map((x) => `
    <div><img class="${round ? 'round' : ''}" src="${esc(x.img)}" alt="">${esc(x.name)}</div>`).join('')}</div>`;

// The cards next to the artwork.
export function cardsHtml(spin) {
  const b = spin.spinType === 'gold' ? spin.build : null;
  const tags = (meta(spin.champion.id).tags || []).map((tag) => `<span class="r-tag">${esc(t(`class.${tag}`))}</span>`).join('');
  const role = card(t('res.role'), `<div class="r-big"><img src="${ICON[spin.position]}" alt="">${esc(t(`pos.${spin.position}`))}</div>${tags ? `<div class="r-tags">${tags}</div>` : ''}`);
  if (!b) {
    return `<div class="r-grid">${role}${card(t('res.yourBuild'), `<p class="r-text">${esc(t('res.yourBuildSub', { champion: spin.champion.name, position: t(`pos.${spin.position}`) }))}</p>${buildLinks(spin.champion.id, spin.position)}`)}</div>`;
  }
  const keys = keysOf(b.skill);
  const skill = keys.length ? card(t('res.skill'), `<div class="r-keys">${keys.map((k, i) => `${i ? '<span class="r-arr" aria-hidden="true">›</span>' : ''}<span class="r-key ${i === 0 ? 'on' : ''}">${k}</span>`).join('')}</div>`, { note: t('res.skillNote') }) : '';
  const tiles = b.core.map((it, i) => `<div class="r-item"><img src="${esc(it.img)}" alt="">
      <div><small>${String(i + 1).padStart(2, '0')}</small><b>${esc(it.name)}</b>${it.gold ? `<em>${nf().format(it.gold)} ${esc(t('res.gold'))}</em>` : ''}</div></div>`).join('');
  const minor = [['build.optional', b.optional], ['build.situational', b.situational], ['build.boots', b.boots]]
    .filter(([, list]) => list?.length)
    .map(([key, list]) => `<div><div class="r-lab"><span>${esc(t(key))}</span></div><div class="r-icons">${list.map((it) => `
      <span class="r-mini" title="${esc(it.name)}"><img src="${esc(it.img)}" alt=""><span>${esc(it.name)}</span></span>`).join('')}</div></div>`).join('');
  const build = card(`${t('build.title')} · ${b.name}`, `<div class="r-items">${tiles}</div>
      ${minor ? `<div class="r-minor">${minor}</div>` : ''}<p class="r-note">${esc(t('build.coreHint'))}</p>`, { wide: true, note: t('res.coreNote') });
  return `<div class="r-grid ${skill ? '' : 'no-skill'}">${role}${skill}${card(t('build.spells'), pair(b.spells))}${card(t('build.runes'), pair([b.keystone, b.secondaryStyle], true))}${build}</div>`;
}

// Artwork + cards. On phones the artwork becomes a wide banner (splash art), loaded only there.
export function layoutHtml(spin) {
  const gold = spin.spinType === 'gold';
  return `<div class="r-layout">
    <div class="r-portrait ${gold ? 'gold' : ''}">
      <picture><source media="(max-width: 860px)" srcset="${art.splash(spin.champion.id)}"><img src="${art.loading(spin.champion.id)}" alt="${esc(spin.champion.name)}"></picture>
      <span class="r-badge ${gold ? 'gold' : ''}">${gold ? `★ ${esc(t('spin.gold'))}` : esc(t('spin.normal'))}</span>
    </div>
    ${cardsHtml(spin)}
  </div>`;
}

// Links under a result: build sites (Gold builds; normal spins show them in their card) and the build link.
export function actionsHtml(spin) {
  return `<div class="r-actions">${spin.spinType === 'gold' ? buildLinks(spin.champion.id, spin.position) : ''}
    ${spin.share ? `<button class="btn btn-ghost btn-sm r-share" data-share="${esc(spin.share)}">⧉ ${esc(t('res.copyLink'))}</button>` : ''}</div>`;
}

export async function copyShare(code) {
  const url = `${location.origin}/b/${code}`;
  try {
    await navigator.clipboard.writeText(url);
    toast({ title: t('toast.copied') });
  } catch {
    window.prompt(t('res.copyLink'), url); // no clipboard access (e.g. older browsers)
  }
}
