// Result of one roll: the champion as a collectible card (loading-screen art, rarity frame, holo shine for Gold)
// next to the loadout (spells, runes, skill to max, core items as numbered slots). Used on the play page, in team
// rows, in the roll history and on shared build links.
import { t, getLang } from './i18n.js';
import { esc } from './util.js';
import { ICON } from './positions.js';
import { buildLinks, toast } from './ui.js';
import { state } from './app.js';
import { itemSet } from './itemset.js';

const DD = 'https://ddragon.leagueoflegends.com/cdn';
const TILE_FILE = { Fiddlesticks: 'FiddleSticks' }; // (Riot still keeps this one picture under the old spelling)
export const art = {
  loading: (id) => `${DD}/img/champion/loading/${id}_0.jpg`,
  splash: (id) => `${DD}/img/champion/splash/${id}_0.jpg`,
  tile: (id) => `${DD}/img/champion/tiles/${TILE_FILE[id] || id}_0.jpg`, // square, 380 px: the cards of the solo reel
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
      <div class="cc-back" aria-hidden="true"><img src="/assets/logo.svg?v=2" alt=""><span>LeagueSlots</span></div></div></div>`;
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
  if (!gold) return `${guideHtml(b, { keys, slots })}${free}`;
  // a build from a community guide: its description (written in German, so shown on the German page) and its credit
  const idea = b.idea && getLang() === 'de' ? `<p class="r-idea">${esc(b.idea)}</p>` : '';
  const by = b.by ? `<p class="r-src">${esc(t('res.buildBy'))}: ${[
    b.by.author ? esc(b.by.author) : '',
    b.by.source ? (b.by.url ? `<a href="${esc(b.by.url)}" target="_blank" rel="noopener noreferrer">${esc(b.by.source)} ↗</a>` : esc(b.by.source)) : '',
    b.by.patch ? esc(t('res.guidePatch', { v: b.by.patch })) : '',
  ].filter(Boolean).join(' · ')}</p>` : '';
  return `${row ? `<div class="pnl">${row}</div>` : ''}<div class="pnl">${lab(`${t('build.title')} · ${b.name}`, t('res.coreNote'))}${idea}
      <div class="r-slots">${slots}</div>${minor ? `<div class="r-minor">${minor}</div>` : ''}
      <p class="r-note">${esc(t('build.coreHint'))}</p>${by}</div>`;
}

// A normal spin's standard build: one panel, marked as a whole as "not checked"; the free choice with the links
// follows below it, as without a standard build. A build the operator entered is their tip. One taken over from a
// statistics site is that site's most played build: it carries the whole rune page, the first items, choices for
// the fourth item and other common cores, the site's figures, and it always names its source.
function guideHtml(b, { keys, slots }) {
  const src = b.src;
  const st = b.stats || {};
  const pct = (v) => `${new Intl.NumberFormat(getLang(), { maximumFractionDigits: 1 }).format(v)} %`;
  const icons = (list) => `<div class="r-icons">${list.map((it) => `
      <span class="r-mini" title="${esc(it.name)}"><img src="${esc(it.img)}" alt=""><span>${esc(it.name)}</span></span>`).join('')}</div>`;
  const dots = (list, cls = '') => list.map((r) => `<img class="r-rune ${cls}" src="${esc(r.img)}" alt="${esc(r.name)}" title="${esc(r.name)}">`).join('');

  const figures = src ? [['res.winRate', st.winRate], ['res.pickRate', st.pickRate], ['res.roleRate', st.roleRate]].filter(([, v]) => v != null)
    .map(([key, v]) => `<span class="r-stat"><b>${esc(pct(v))}</b> ${esc(t(key))}</span>`).join('') : '';
  const page = b.runes && (b.runes.primary.length || b.runes.secondary.length);
  const runes = page ? `<div class="r-page">
        <div class="r-tree">${b.keystone ? `<img class="round big" src="${esc(b.keystone.img)}" alt=""><b>${esc(b.keystone.name)}</b>` : ''}${dots(b.runes.primary)}</div>
        <div class="r-tree">${b.secondaryStyle ? `<img class="round" src="${esc(b.secondaryStyle.img)}" alt=""><b>${esc(b.secondaryStyle.name)}</b>` : ''}${dots(b.runes.secondary)}${b.runes.shards.length ? `<span class="r-shards">${dots(b.runes.shards, 'shard')}</span>` : ''}</div>
      </div>` : pair([b.keystone, b.secondaryStyle], true);
  const cells = [
    b.spells?.length ? `<div>${lab(t('build.spells'))}${pair(b.spells)}</div>` : '',
    b.keystone || b.secondaryStyle || page ? `<div class="${page ? 'wide' : ''}">${lab(t('build.runes'))}${runes}</div>` : '',
    keys.length ? `<div>${lab(t('res.skill'))}<div class="r-keys">${keys.map((k, i) => `${i ? '<span class="r-arr" aria-hidden="true">›</span>' : ''}<span class="r-key ${i === 0 ? 'on' : ''}">${k}</span>`).join('')}</div></div>` : '',
    b.starter?.length ? `<div>${lab(t('res.starter'))}${icons(b.starter)}</div>` : '',
  ].filter(Boolean).join('');
  const minor = [['res.fourth', b.fourth], ['build.optional', b.optional], ['build.situational', b.situational], ['build.boots', b.boots]]
    .filter(([, list]) => list?.length).map(([key, list]) => `<div>${lab(t(key))}${icons(list)}</div>`).join('');
  const alts = b.alts?.length ? `<div class="r-alts">${lab(t('res.altCores'))}${b.alts.map((a) => `<div class="r-alt">
        ${a.label ? `<span class="pill mini">${esc(a.label)}</span>` : ''}
        <span class="r-altitems">${a.items.map((it, i) => `${i ? '<span class="r-arr" aria-hidden="true">›</span>' : ''}<img src="${esc(it.img)}" alt="${esc(it.name)}" title="${esc(it.name)}">`).join('')}</span>
        ${a.pick != null || a.win != null ? `<span class="r-altfig">${[a.pick != null ? t('res.played', { pick: pct(a.pick) }) : '', a.win != null ? `${pct(a.win)} ${t('res.winRate')}` : ''].filter(Boolean).map(esc).join(' · ')}</span>` : ''}
      </div>`).join('')}</div>` : '';
  const date = src?.date ? new Intl.DateTimeFormat(getLang(), { dateStyle: 'medium' }).format(new Date(`${src.date}T12:00:00Z`)) : '';
  const source = src ? `<p class="r-src">${esc(t('res.source'))}: ${src.url ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.name)} ↗</a>` : esc(src.name)}${[src.scope, src.patch ? t('nav.patch', { v: src.patch }) : '', date ? t('res.asOf', { date }) : ''].filter(Boolean).map((x) => ` · ${esc(x)}`).join('')}</p>` : '';
  return `<div class="pnl r-guide">${lab(t(src ? 'res.mostPlayed' : 'res.guide'), t(src ? 'res.notChecked' : 'res.guideNote'))}
      ${figures ? `<div class="r-stats">${figures}</div>` : ''}
      ${cells ? `<div class="r-row3">${cells}</div>` : ''}
      <div class="r-slots">${slots}</div>
      ${src && st.corePick != null && st.coreWin != null ? `<p class="r-corefig">${esc(t('res.coreFig', { pick: pct(st.corePick), win: pct(st.coreWin) }))}</p>` : ''}
      ${minor ? `<div class="r-minor">${minor}</div>` : ''}${alts}${source}</div>`;
}

// Card + loadout; `after` goes under the loadout (challenge status, links). `plan` (the tiles of a roll with
// Plan B) stands above the loadout next to the card; on a phone it comes first, above the card it switches.
export function layoutHtml(spin, { reveal = false, after = '', plan = '' } = {}) {
  return `<div class="r-layout${plan ? ' with-plan' : ''}">${cardHtml(spin, { reveal })}${plan}<div class="r-load">${loadoutHtml(spin)}${after}</div></div>`;
}

// Links under a result: build sites (Gold builds; normal spins show them in their panel) and the build link.
export function actionsHtml(spin) {
  return `<div class="r-actions">${spin.spinType === 'gold' ? buildLinks(spin.champion.id, spin.position) : ''}
    ${spin.share ? `<button class="btn btn-ghost btn-sm r-share" data-share="${esc(spin.share)}">⧉ ${esc(t('res.copyLink'))}</button>` : ''}
    ${itemSetButton(spin)}</div>`;
}

// The build's items as an item set for the League client (see itemset.js): a Gold Spin gives its Fun Build, a
// normal spin the recommended build where there is one.
const SET_LABEL = { starter: 'res.starter', core: 'iset.core', fourth: 'res.fourth', boots: 'build.boots', optional: 'build.optional', situational: 'build.situational', alt: 'res.altCores' };
export const itemSetOf = (spin) => itemSet(spin, { label: (part) => t(SET_LABEL[part]), positionName: t(`pos.${spin.position}`), championKey: meta(spin.champion.id).key });
export function itemSetButton(spin) {
  const set = itemSetOf(spin);
  return set ? `<button class="btn btn-ghost btn-sm r-itemset" data-itemset="${esc(JSON.stringify(set))}">⧉ ${esc(t('iset.copy'))}</button>` : '';
}
export async function copyItemSet(json) {
  try {
    await navigator.clipboard.writeText(json);
    toast({ title: t('iset.copied'), sub: t('iset.how'), icon: '✓' });
  } catch {
    window.prompt(t('iset.prompt'), json); // no clipboard access (e.g. older browsers)
  }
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
