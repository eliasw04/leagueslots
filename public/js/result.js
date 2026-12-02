// Result of one roll: the champion as a collectible card (loading-screen art, rarity frame, holo shine for Gold)
// next to the loadout (spells, runes, skill to max, core items as numbered slots). Used on the play page, in team
// rows, in the roll history and on shared build links.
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
  return `${esc(modeLabel)} · ${esc(t(`pos.${spin.position}`))}`;
}

// "Du spielst Diana" with the champion name in gold; the title stands on the card.
export function headlineHtml(spin, { eyebrow = '', crumb = '', plain = false } = {}) {
  const [before, after = ''] = plain ? ['', ''] : t('res.headline').split('{champion}');
  const gold = spin.spinType === 'gold';
  return `<div class="r-eyebrow ${gold ? 'gold' : ''}">${esc(eyebrow)}${crumb ? ` <span>· ${crumb}</span>` : ''}</div>
    <h1 class="r-title">${esc(before)}<em>${esc(spin.champion.name)}</em>${esc(after)}</h1>`;
}

// The champion card. `reveal` (right after a roll): the card arrives face down, its back glows in the rarity
// colour (blue or gold), then it turns over.
export function cardHtml(spin, { reveal = false } = {}) {
  const gold = spin.spinType === 'gold';
  const m = meta(spin.champion.id);
  const tags = (m.tags || []).map((tag) => `<i>${esc(t(`class.${tag}`))}</i>`).join('');
  const front = `<div class="ccard ${gold ? 'gold' : ''}"><div class="cc-in">
      <picture><source media="(max-width: 860px)" srcset="${art.splash(spin.champion.id)}"><img src="${art.loading(spin.champion.id)}" alt="${esc(spin.champion.name)}"></picture>
      ${gold ? '<div class="cc-holo" aria-hidden="true"></div>' : ''}
      <span class="cc-gem">${gold ? `★ ${esc(t('spin.goldShort'))}` : esc(t('spin.normal'))}</span>
      <span class="cc-pos" title="${esc(t(`pos.${spin.position}`))}"><img src="${ICON[spin.position]}" alt="${esc(t(`pos.${spin.position}`))}"></span>
      <div class="cc-name"><b>${esc(spin.champion.name)}</b>${m.title ? `<span>${esc(m.title)}</span>` : ''}${tags ? `<small>${tags}</small>` : ''}</div>
    </div></div>`;
  if (!reveal) return front;
  return `<div class="cflip ${gold ? 'gold' : ''}"><div class="cflip-in">${front}
      <div class="cc-back" aria-hidden="true"><img src="/assets/logo.svg" alt=""><span>LeagueSlots</span></div></div></div>`;
}

const lab = (label, note = '') => `<div class="r-lab"><span>${esc(label)}</span>${note ? `<i>${esc(note)}</i>` : ''}</div>`;
const pair = (list, round = false) => `<div class="r-pair">${list.filter(Boolean).map((x) => `
    <div><img class="${round ? 'round' : ''}" src="${esc(x.img)}" alt="">${esc(x.name)}</div>`).join('')}</div>`;

// Spells, runes, skill and the build. Gold spins: the Fun Build that has to be played. Normal spins: any build
// counts, with links to build sites, and LeagueSlots' own standard build as a tip where one is entered.
export function loadoutHtml(spin) {
  const gold = spin.spinType === 'gold';
  const b = gold ? spin.build : (spin.guide || null);
  const free = `<div class="pnl">${lab(t('res.yourBuild'))}
      <p class="r-text">${esc(t('res.yourBuildSub', { champion: spin.champion.name, position: t(`pos.${spin.position}`) }))}</p>
      ${buildLinks(spin.champion.id, spin.position)}</div>`;
  if (!b) return free;
  const keys = keysOf(b.skill);
  // (a standard build may leave runes, spells or the skill order out)
  const cells = [
    b.spells?.length ? `<div>${lab(t('build.spells'))}${pair(b.spells)}</div>` : '',
    b.keystone || b.secondaryStyle ? `<div>${lab(t('build.runes'))}${pair([b.keystone, b.secondaryStyle], true)}</div>` : '',
    keys.length ? `<div>${lab(t('res.skill'), gold ? t('res.skillNote') : '')}<div class="r-keys">${keys.map((k, i) => `${i ? '<span class="r-arr" aria-hidden="true">›</span>' : ''}<span class="r-key ${i === 0 ? 'on' : ''}">${k}</span>`).join('')}</div></div>` : '',
  ].filter(Boolean).join('');
  const row = cells ? `<div class="r-row3">${cells}</div>` : '';
  const slots = b.core.map((it, i) => `<div class="r-slot"><span class="num">${String(i + 1).padStart(2, '0')}</span><img src="${esc(it.img)}" alt="">
      <div><b>${esc(it.name)}</b>${it.gold ? `<em>${nf().format(it.gold)} ${esc(t('res.gold'))}</em>` : ''}</div></div>`).join('');
  const minor = [['build.optional', b.optional], ['build.situational', b.situational], ['build.boots', b.boots]]
    .filter(([, list]) => list?.length)
    .map(([key, list]) => `<div>${lab(t(key))}<div class="r-icons">${list.map((it) => `
      <span class="r-mini" title="${esc(it.name)}"><img src="${esc(it.img)}" alt=""><span>${esc(it.name)}</span></span>`).join('')}</div></div>`).join('');
  if (!gold) {
    // one panel, marked as a tip as a whole; below it the free choice with the links, as without a standard build
    return `<div class="pnl r-guide">${lab(t('res.guide'), t('res.guideNote'))}${row}
      <div class="r-slots">${slots}</div>${minor ? `<div class="r-minor">${minor}</div>` : ''}</div>${free}`;
  }
  return `${row ? `<div class="pnl">${row}</div>` : ''}<div class="pnl">${lab(`${t('build.title')} · ${b.name}`, t('res.coreNote'))}
      <div class="r-slots">${slots}</div>${minor ? `<div class="r-minor">${minor}</div>` : ''}
      <p class="r-note">${esc(t('build.coreHint'))}</p></div>`;
}

// Card + loadout; `after` goes under the loadout (challenge status, links).
export function layoutHtml(spin, { reveal = false, after = '' } = {}) {
  return `<div class="r-layout">${cardHtml(spin, { reveal })}<div class="r-load">${loadoutHtml(spin)}${after}</div></div>`;
}

// Links under a result: build sites (Gold builds; normal spins show them in their panel) and the build link.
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

// Page ambience: the rolled champion's splash art, blurred, behind the whole page.
let ambId = null;
export function ambience(championId) {
  const el = document.getElementById('amb');
  if (!el || ambId === championId) return;
  ambId = championId;
  if (!championId) { el.classList.remove('on'); return; }
  const img = new Image();
  img.onload = () => {
    if (ambId !== championId) return;
    el.style.backgroundImage = `url("${img.src}")`;
    el.classList.add('on');
  };
  img.src = art.splash(championId);
}
