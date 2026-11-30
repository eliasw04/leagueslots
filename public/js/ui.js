// Toasts, dialogs and shared renderers (builds, links, verification report).
import { t, getLang } from './i18n.js';
import { esc, html, relTime } from './util.js';
import { LOLA_LANE, UGG_ROLE, OPGG_ROLE, ICON } from './positions.js';

// Toasts are queued so that at most two are visible; tap to dismiss.
const toastQueue = [];
let toastsVisible = 0;
export function toast(opts) {
  toastQueue.push(opts);
  pumpToasts();
}
function pumpToasts() {
  while (toastsVisible < 2 && toastQueue.length) showToast(toastQueue.shift());
}
function showToast({ title, sub = '', kind = 'info', icon = '✓', ms = 4200 }) {
  const root = document.getElementById('toasts');
  const el = html(`<div class="toast ${kind}" role="status"><div class="ti">${esc(icon)}</div><div><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div></div>`);
  toastsVisible++;
  root.appendChild(el);
  let gone = false;
  const hide = () => {
    if (gone) return;
    gone = true;
    el.classList.add('out');
    setTimeout(() => { el.remove(); toastsVisible--; pumpToasts(); }, 320);
  };
  el.addEventListener('click', hide);
  setTimeout(hide, ms);
}

export function errorToast(err) {
  const map = { network: 'err.network', db_not_configured: 'err.db', rate_limited: 'err.rate', riot_unavailable: 'err.riot', riot_rate_limited: 'err.rate' };
  toast({ title: t(map[err?.code] || 'err.generic'), sub: map[err?.code] ? '' : (err?.message || ''), kind: 'error', icon: '!' });
}

let openDialog = null;
export function modal(inner, { onClose, label = '' } = {}) {
  closeModal();
  const root = document.getElementById('modal-root');
  const overlay = html(`<div class="overlay"><div class="dialog card" role="dialog" aria-modal="true" aria-label="${esc(label)}">
    <button class="icon-btn x" data-close aria-label="${esc(t('close'))}">✕</button>${inner}</div></div>`);
  const last = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    openDialog = null;
    onClose?.();
    last?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(overlay);
  overlay.querySelector('input, button:not(.x), a')?.focus();
  openDialog = { close, el: overlay };
  return openDialog;
}
export function closeModal() { openDialog?.close(); }

const slug = (championId) => {
  const s = String(championId).toLowerCase();
  return s === 'monkeyking' ? 'wukong' : s;
};

export function buildLinks(championId, position) {
  const lang = getLang();
  const s = slug(championId);
  const lola = `https://lolalytics.com/${lang === 'en' ? '' : `${lang}/`}lol/${s}/build/?lane=${LOLA_LANE[position]}`;
  return `<div class="links">
    <a class="btn btn-outline btn-sm" href="${lola}" target="_blank" rel="noopener noreferrer">Lolalytics ↗</a>
    <a class="btn btn-ghost btn-sm" href="https://u.gg/lol/champions/${s}/build/${UGG_ROLE[position]}" target="_blank" rel="noopener noreferrer">U.GG ↗</a>
    <a class="btn btn-ghost btn-sm" href="https://op.gg/lol/champions/${s}/build/${OPGG_ROLE[position]}" target="_blank" rel="noopener noreferrer">OP.GG ↗</a>
  </div>`;
}

const itemTile = (it, cls = '') => `<span class="item ${cls}" title="${esc(it.name)}"><img src="${it.img}" alt="${esc(it.name)}" loading="lazy"></span>`;

export function buildHtml(b) {
  if (!b) return '';
  return `
    <div class="section-label">${esc(t('build.title'))}</div>
    <div class="build-name">${esc(b.name)} ${b.generated ? `<span class="tag-mini">${esc(t('build.random'))}</span>` : ''}</div>
    <div class="section-label">${esc(t('build.spells'))} · ${esc(t('build.runes'))}</div>
    <div class="req-row">
      ${b.spells.map((s) => `<span class="req"><img src="${s.img}" alt="">${esc(s.name)}</span>`).join('')}
      ${b.keystone ? `<span class="req round"><img src="${b.keystone.img}" alt="">${esc(b.keystone.name)}</span>` : ''}
      ${b.secondaryStyle ? `<span class="req round"><img src="${b.secondaryStyle.img}" alt="">${esc(b.secondaryStyle.name)}</span>` : ''}
    </div>
    <div class="section-label">${esc(t('build.core'))}</div>
    <div class="req-row">${b.core.map((it) => `<span class="req"><span class="item core small"><img src="${it.img}" alt=""></span>${esc(it.name)}</span>`).join('')}</div>
    <p class="item-legend">${esc(t('build.coreHint'))}</p>
    ${b.optional.length ? `<div class="section-label">${esc(t('build.optional'))}</div><div class="items">${b.optional.map((it) => itemTile(it)).join('')}</div>` : ''}
    ${b.situational.length ? `<div class="section-label">${esc(t('build.situational'))}</div><div class="items">${b.situational.map((it) => itemTile(it, 'small')).join('')}</div>` : ''}
    ${b.boots.length ? `<div class="section-label">${esc(t('build.boots'))}</div><div class="items">${b.boots.map((it) => itemTile(it, 'small')).join('')}</div>` : ''}
    ${b.skill ? `<div class="section-label">${esc(t('build.skill'))}</div><div class="req-row"><span class="req" style="padding-left:10px">${esc(b.skill)}</span></div>` : ''}`;
}

const STATUS_STYLE = { active: 'cyan', waiting: 'cyan', checking: 'cyan', completed: 'ok', failed: 'red', expired: '', abandoned: '' };
export function statusPill(status) {
  const live = ['active', 'waiting', 'checking'].includes(status);
  return `<span class="pill ${STATUS_STYLE[status] || ''}">${live ? '<span class="dot live"></span>' : ''}${esc(t(`status.${status}`))}</span>`;
}

export function spinPill(spinType) {
  return spinType === 'gold' ? `<span class="pill gold">★ ${esc(t('spin.gold'))}</span>` : `<span class="pill cyan">${esc(t('spin.normal'))}</span>`;
}

export function positionPill(position) {
  return `<span class="pill"><img src="${ICON[position]}" alt="" style="width:16px;height:16px">${esc(t(`pos.${position}`))}</span>`;
}

export function checksHtml(result, lang = getLang()) {
  if (!result?.checks?.length) return '';
  const nf = new Intl.NumberFormat(lang);
  const row = (ok, label, detail = '') => `<li><span class="${ok ? 'ok' : 'no'}">${ok ? '✓' : '✗'}</span><div>${esc(label)}${detail ? `<small>${esc(detail)}</small>` : ''}</div></li>`;
  return `<ul class="checks">${result.checks.map((c) => {
    const d = c.data || {};
    switch (c.id) {
      case 'position': return row(c.ok, t('check.position', { expected: t(`pos.${d.expected}`) }), !c.ok && d.actual ? t('check.positionActual', { actual: t(`pos.${d.actual}`) }) : '');
      case 'core': return row(c.ok, t('check.core'), t('check.coreDetail', { completed: d.completed, partial: d.partial, extras: d.extras, score: d.score, required: d.required, gold: nf.format(d.gold) }));
      case 'identity': return row(c.ok, t('check.identity'), t('check.identityDetail', { pct: Math.round((d.ratio || 0) * 100) }));
      case 'order': return row(c.ok, t('check.order'), d.first ? t('check.orderDetail', { item: d.first.name }) : '');
      default: return row(c.ok, t(`check.${c.id}`));
    }
  }).join('')}</ul>`;
}

export const timeText = (date) => relTime(date, getLang());
