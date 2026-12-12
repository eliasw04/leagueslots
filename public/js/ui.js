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
// action: { label, run }: a button inside the notice (the notice then stays until it is used, closed or `ms` is over)
function showToast({ title, sub = '', kind = 'info', icon = '✓', ms = 4200, action = null }) {
  const root = document.getElementById('toasts');
  const el = html(`<div class="toast ${kind}${action ? ' has-action' : ''}" role="status"><div class="ti">${esc(icon)}</div><div><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}${action ? `<div><button class="btn btn-outline btn-sm toast-act">${esc(action.label)}</button></div>` : ''}</div></div>`);
  toastsVisible++;
  root.appendChild(el);
  let gone = false;
  const hide = () => {
    if (gone) return;
    gone = true;
    el.classList.add('out');
    setTimeout(() => { el.remove(); toastsVisible--; pumpToasts(); }, 320);
  };
  el.addEventListener('click', (e) => { if (action && e.target.closest('.toast-act')) action.run(); hide(); });
  setTimeout(hide, ms);
}

export function errorToast(err) {
  const map = { network: 'err.network', db_not_configured: 'err.db', rate_limited: 'err.rate', riot_unavailable: 'err.riot', riot_rate_limited: 'err.rate', match_pending: 'err.matchPending' };
  // (the server's own words are English, and without them the message is only an internal code: they are shown
  // as a second line only to visitors who read the site in English)
  const said = err?.message && err.message !== err.code && !/^HTTP \d+$/.test(err.message) ? err.message : '';
  toast({ title: t(map[err?.code] || 'err.generic'), sub: map[err?.code] || getLang() !== 'en' ? '' : said, kind: 'error', icon: '!' });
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
  if (spinType === 'role') return `<span class="pill">${esc(t('roleonly.toggle'))}</span>`; // a "Role only" challenge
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

// Achievement medallions (own icons). Locked badges show their progress.
const ACH_ICON = {
  first_win: '<path d="M14.5 4.5 20 4l-.5 5.5-8.8 8.8-4.9-4.9z"/><path d="M8.6 13.6 5 17.2M10.4 15.4 6.8 19M4 20l1.5-1.5"/>',
  first_gold: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>',
  all_roles: '<path d="M12 3.5l8.1 5.9-3.1 9.6H7l-3.1-9.6z"/><circle cx="12" cy="12" r="1.6"/>',
  team_win: '<circle cx="9" cy="8.5" r="2.8"/><circle cx="16.2" cy="9.4" r="2.3"/><path d="M3.8 19.5c.4-3.2 2.6-5.2 5.2-5.2s4.8 2 5.2 5.2M14.6 14.4c2.8-.3 5 1.6 5.6 4.6"/>',
  streak_3: '<path d="M12 3.5c.8 3.8 5.2 5.4 5.2 10.2a5.2 5.2 0 0 1-10.4 0c0-2.6 1.5-3.8 2-5.4 1 1.6 1.9 2.1 2.6 2.1-.6-2.6.2-4.8.6-6.9z"/>',
  collector_10: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  gold_5: '<path d="M7 4h10l3.5 5.5L12 20 3.5 9.5z"/><path d="M3.5 9.5h17M9.5 4 12 9.5 14.5 4M12 9.5V20"/>',
  all_classes: '<path d="M12 3.5l7.5 2.8v5.5c0 4.6-3.2 7.6-7.5 8.7-4.3-1.1-7.5-4.1-7.5-8.7V6.3z"/><path d="M12 8v8M8 12h8"/>',
  points_1000: '<path d="M8 20h8M12 16.5V20M7 4h10v4.5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5v1a3 3 0 0 0 3 3M17 6h2.5v1a3 3 0 0 1-3 3"/>',
  season_podium: '<path d="M3.5 8.5 8 12.2l4-6.7 4 6.7 4.5-3.7-1.8 10H5.3z"/>',
};
ACH_ICON.collector_25 = ACH_ICON.collector_10;
ACH_ICON.collector_50 = ACH_ICON.collector_10;

export function achievementHtml(a, lang = getLang(), { extra = false } = {}) {
  const nf = new Intl.NumberFormat(lang);
  const title = `${t(`ach.${a.id}.name`)} – ${t(`ach.${a.id}.desc`)}`;
  return `<div class="ach ${a.tier} ${a.unlocked ? 'on' : 'off'} ${extra ? 'extra' : ''}" title="${esc(title)}">
    <span class="medal" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${ACH_ICON[a.id] || ''}</svg></span>
    <span class="ach-text"><b>${esc(t(`ach.${a.id}.name`))}</b><span>${esc(t(`ach.${a.id}.desc`))}</span>
      ${a.unlocked
        ? `<small>✓ ${esc(a.at ? new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(a.at)) : '')}</small>`
        : `<span class="ach-bar"><span style="width:${Math.round((a.progress / a.target) * 100)}%"></span></span><small>${esc(nf.format(a.progress))} / ${esc(nf.format(a.target))}</small>`}
    </span>
  </div>`;
}

// Small yes/no dialog. Resolves true only when the action button is pressed.
export function confirmDialog(text, { ok = t('close'), danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const dlg = modal(`<p style="color:var(--fg-2);margin:4px 32px 0 0;line-height:1.5">${esc(text)}</p>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap">
        <button class="btn btn-ghost" data-close>${esc(t('cancel'))}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-gold'}" id="cf-ok">${esc(ok)}</button>
      </div>`, { onClose: () => finish(false), label: text });
    dlg.el.querySelector('#cf-ok').addEventListener('click', () => { finish(true); closeModal(); });
  });
}
