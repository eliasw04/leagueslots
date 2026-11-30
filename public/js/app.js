// App shell: state, router, navigation, account, notifications.
import { api, setApiLang } from './api.js';
import { t, setLang, detectLang, LANGS, getLang } from './i18n.js';
import { $, esc, html, store, emit, on, fmtNum } from './util.js';
import { toast, errorToast, modal, closeModal } from './ui.js';
import { unlockAudio } from './sound.js';

export const state = { config: null, me: null, static: null, champs: new Map() };

const VIEWS = {
  play: () => import('./play.js'),
  collection: () => import('./collection.js'),
  leaderboard: () => import('./leaderboard.js'),
  profile: () => import('./profile.js'),
  privacy: () => import('./privacy.js'),
  imprint: () => import('./imprint.js'),
};

function routeOf(path) {
  let m;
  if ((m = path.match(/^\/room\/([A-Za-z0-9]{6})\/?$/))) return { view: 'play', params: { room: m[1].toUpperCase() } };
  if ((m = path.match(/^\/u\/([^/]+)\/?$/))) return { view: 'profile', params: { slug: m[1] } };
  if (path.startsWith('/collection')) return { view: 'collection', params: {} };
  if (path.startsWith('/leaderboard')) return { view: 'leaderboard', params: {} };
  if (path.startsWith('/privacy')) return { view: 'privacy', params: {} };
  if (path.startsWith('/impressum')) return { view: 'imprint', params: {} };
  return { view: 'play', params: {} };
}

export const champImg = (id) => `https://ddragon.leagueoflegends.com/cdn/${state.static?.version}/img/champion/${id}.png`;

/* ---------- navigation ---------- */
const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 8.5v7M12 8.5v7M15.5 8.5v7"/></svg>',
  collection: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/></svg>',
  leaderboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/></svg>',
};

function navLinks(current) {
  return ['play', 'collection', 'leaderboard'].map((v) => `
    <a href="/${v}" data-link ${current === v ? 'aria-current="page"' : ''}>${esc(t(`nav.${v}`))}</a>`).join('');
}

function trackerHtml() {
  const me = state.me;
  const drawn = me?.goldTracker ? me.goldTracker.drawn : store.get('ls_gold_guest', 0);
  const done = me?.goldTracker ? me.goldTracker.completed : null;
  return `<button class="tracker" id="tracker" aria-haspopup="true" title="${esc(t('tracker.title'))}">
    <span class="star" aria-hidden="true">★</span><span>${fmtNum(drawn, getLang())}</span>${done !== null ? `<span class="done">${fmtNum(done, getLang())} ✓</span>` : ''}
  </button>`;
}

function accountHtml() {
  const me = state.me?.user;
  if (!me) return `<button class="btn btn-outline btn-sm connect-btn" id="connect" aria-label="${esc(t('connect'))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="8" r="4"/><path d="M3 20c0-3.6 3.1-6 7-6s7 2.4 7 6M19 8v6M16 11h6"/></svg><span class="lbl">${esc(t('connect'))}</span></button>`;
  const avatar = me.icon ? `<img src="${me.icon}" alt="">` : `<span class="avatar-fallback">${esc(me.gameName[0] || '?')}</span>`;
  return `<button class="account" id="account" aria-haspopup="true">${avatar}<span class="rid">${esc(me.gameName)}<small>#${esc(me.tagLine)}</small></span></button>`;
}

export function renderNav() {
  const route = routeOf(location.pathname);
  const lang = LANGS.find((l) => l.code === getLang());
  $('#nav').innerHTML = `
    <a class="brand" href="/play" data-link aria-label="LeagueSlots">
      <img src="/assets/logo.svg" alt="" width="38" height="38"><span class="brand-word">League<b>Slots</b></span>
      ${state.config && state.config.env !== 'production' ? `<span class="dev-pill" title="${esc(t('test'))}">DEV</span>` : ''}
    </a>
    <nav class="nav-links" aria-label="Main">${navLinks(route.view)}</nav>
    <div class="nav-right">
      <span class="anchor">${trackerHtml()}</span>
      <span class="anchor"><button class="icon-btn" id="lang" aria-haspopup="true" aria-label="${esc(t('menu.language'))}">${lang.flag} <span class="lang-code">${lang.code.toUpperCase()}</span></button></span>
      <span class="anchor">${accountHtml()}</span>
    </div>`;
  $('#tabbar').innerHTML = ['play', 'collection', 'leaderboard'].map((v) => `
    <a href="/${v}" data-link ${route.view === v ? 'aria-current="page"' : ''}>${ICONS[v]}<span>${esc(t(`nav.${v}`))}</span></a>`).join('');
  $('#foot').innerHTML = `<div class="foot-in">
    <p><b style="color:var(--fg-2)">LeagueSlots</b> · <a href="/privacy" data-link>${esc(t('footer.privacy'))}</a> · <a href="/impressum" data-link>${esc(t('footer.imprint'))}</a></p>
    <p>LeagueSlots isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>
  </div>`;
  bindNav();
}

function popMenu(anchorBtn, items) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const menu = html(`<div class="menu" role="menu">${items}</div>`);
  anchorBtn.parentElement.appendChild(menu);
  const close = (e) => {
    if (e && menu.contains(e.target)) return;
    menu.remove();
    document.removeEventListener('click', close, true);
  };
  setTimeout(() => document.addEventListener('click', close, true));
  return menu;
}

function languageMenu(btn) {
  const menu = popMenu(btn, LANGS.map((l) => `<button role="menuitemradio" aria-checked="${l.code === getLang()}" data-lang="${l.code}"><span class="flag">${l.flag}</span>${esc(l.name)}</button>`).join(''));
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (b) { menu.remove(); changeLang(b.dataset.lang); }
  });
}

function bindNav() {
  $('#lang')?.addEventListener('click', (e) => languageMenu(e.currentTarget));
  $('#connect')?.addEventListener('click', connectFlow);
  $('#tracker')?.addEventListener('click', (e) => {
    const me = state.me;
    const drawn = me?.goldTracker ? me.goldTracker.drawn : store.get('ls_gold_guest', 0);
    popMenu(e.currentTarget, `<div style="padding:10px 12px;min-width:200px">
      <div class="eyebrow">${esc(t('tracker.title'))}</div>
      <div style="display:flex;gap:18px;margin-top:10px">
        <div><div class="stat-v" style="font:800 26px/1 var(--disp);color:var(--gold-2)">${fmtNum(drawn, getLang())}</div><div style="color:var(--muted);font-size:14px">${esc(t('tracker.drawn'))}</div></div>
        ${me?.goldTracker ? `<div><div style="font:800 26px/1 var(--disp);color:var(--cyan)">${fmtNum(me.goldTracker.completed, getLang())}</div><div style="color:var(--muted);font-size:14px">${esc(t('tracker.completed'))}</div></div>` : ''}
      </div></div>`);
  });
  $('#account')?.addEventListener('click', (e) => {
    const u = state.me.user;
    const menu = popMenu(e.currentTarget, `
      <a href="/u/${u.slug}" data-link role="menuitem">${esc(t('menu.profile'))}</a>
      <button data-act="settings" role="menuitem">${esc(t('menu.settings'))}</button>
      <button data-act="lang" role="menuitem">🌐 ${esc(t('menu.language'))}</button>
      <button data-act="logout" role="menuitem">${esc(t('menu.disconnect'))}</button>`);
    menu.addEventListener('click', (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act === 'settings') { menu.remove(); settingsDialog(); }
      if (act === 'lang') { menu.remove(); languageMenu(e.currentTarget); }
      if (act === 'logout') { menu.remove(); logout(); }
    });
  });
}

export function bumpTracker() {
  const el = $('#tracker');
  if (!el) return;
  el.classList.remove('pop');
  el.getBoundingClientRect();
  el.classList.add('pop');
}

async function changeLang(code) {
  setLang(code);
  setApiLang(code);
  await loadStatic();
  if (state.me?.user) state.me = await api('me').catch(() => state.me);
  renderNav();
  render();
}

/* ---------- account flows ---------- */
export function connectFlow() {
  const cfg = state.config;
  if (cfg?.rsoEnabled) {
    location.href = `/api/auth/login?returnTo=${encodeURIComponent(location.pathname)}`;
    return;
  }
  if (cfg?.devLinkEnabled) {
    const regions = ['euw1', 'eun1', 'na1', 'kr', 'br1', 'la1', 'la2', 'oc1', 'tr1', 'ru', 'jp1', 'me1', 'sg2', 'tw2', 'vn2'];
    const dlg = modal(`
      <h2>${esc(t('connect.devTitle'))}</h2>
      <p class="dev-banner">${esc(t('connect.devBody'))}</p>
      <form id="devlink" style="display:grid;gap:14px">
        <label class="field">${esc(t('connect.riotId'))}<input class="input" name="riotId" placeholder="Name#EUW" required autocomplete="off"></label>
        <label class="field">${esc(t('connect.region'))}<select class="input" name="platform">${regions.map((r) => `<option value="${r}">${r.toUpperCase()}</option>`).join('')}</select></label>
        <button class="btn btn-gold" type="submit">${esc(t('connect.go'))}</button>
      </form>`, { label: t('connect.devTitle') });
    dlg.el.querySelector('#devlink').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api('auth/dev-link', { method: 'POST', body: { riotId: f.get('riotId'), platform: f.get('platform') } });
        closeModal();
        await refreshMe();
        toast({ title: t('toast.linked'), sub: t('test'), icon: '✓' });
        maybeConsent();
      } catch (err) { errorToast(err); }
    });
    return;
  }
  modal(`<h2>${esc(t('connect.title'))}</h2><p style="color:var(--fg-2)">${esc(t('connect.unavailable'))}</p>
    <div style="display:flex;justify-content:flex-end;margin-top:16px"><button class="btn btn-ghost" data-close>${esc(t('close'))}</button></div>`, { label: t('connect.title') });
}

function maybeConsent() {
  const u = state.me?.user;
  if (!u || u.publicProfile || store.get('ls_consent_asked', false)) return;
  store.set('ls_consent_asked', true);
  const dlg = modal(`
    <h2>${esc(t('consent.title'))}</h2>
    <p style="color:var(--fg-2)">${esc(t('consent.body'))}</p>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap">
      <button class="btn btn-ghost" data-close>${esc(t('consent.no'))}</button>
      <button class="btn btn-gold" id="consent-yes">${esc(t('consent.yes'))}</button>
    </div>`, { label: t('consent.title') });
  dlg.el.querySelector('#consent-yes').addEventListener('click', async () => {
    try { state.me = await api('me/settings', { method: 'PATCH', body: { publicProfile: true } }); closeModal(); toast({ title: t('toast.saved') }); emit('me', state.me); } catch (err) { errorToast(err); }
  });
}

export function settingsDialog() {
  const u = state.me?.user;
  if (!u) return;
  const riotId = `${u.gameName}#${u.tagLine}`;
  const dlg = modal(`
    <h2>${esc(t('settings.title'))}</h2>
    ${u.isTest ? `<p class="dev-banner">${esc(t('test'))}</p>` : ''}
    <div class="switch"><div><strong>${esc(t('settings.public'))}</strong><span>${esc(t('settings.publicSub'))}</span></div><input type="checkbox" class="toggle" id="s-public" ${u.publicProfile ? 'checked' : ''}></div>
    <div class="switch"><div><strong>${esc(t('settings.history'))}</strong><span>${esc(t('settings.historySub'))}</span></div><input type="checkbox" class="toggle" id="s-history" ${u.publicHistory ? 'checked' : ''}></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px">
      <a class="btn btn-ghost btn-sm" href="/api/me/export" download>${esc(t('settings.export'))}</a>
      <button class="btn btn-ghost btn-sm" id="s-logout">${esc(t('settings.disconnect'))}</button>
    </div>
    <div class="section-label" style="margin-top:22px">${esc(t('settings.delete'))}</div>
    <p style="color:var(--muted);font-size:15px;margin:0 0 10px">${esc(t('settings.deleteConfirm', { riotId }))}</p>
    <div style="display:flex;gap:10px"><input class="input" id="s-del" placeholder="${esc(riotId)}" autocomplete="off"><button class="btn btn-danger" id="s-delbtn" disabled>${esc(t('settings.deleteBtn'))}</button></div>`,
  { label: t('settings.title') });
  const save = async (body) => {
    try { state.me = await api('me/settings', { method: 'PATCH', body }); toast({ title: t('toast.saved') }); emit('me', state.me); } catch (err) { errorToast(err); }
  };
  dlg.el.querySelector('#s-public').addEventListener('change', (e) => save({ publicProfile: e.target.checked }));
  dlg.el.querySelector('#s-history').addEventListener('change', (e) => save({ publicHistory: e.target.checked }));
  dlg.el.querySelector('#s-logout').addEventListener('click', () => { closeModal(); logout(); });
  const del = dlg.el.querySelector('#s-del');
  const delBtn = dlg.el.querySelector('#s-delbtn');
  del.addEventListener('input', () => { delBtn.disabled = del.value.trim() !== riotId; });
  delBtn.addEventListener('click', async () => {
    try { await api('me', { method: 'DELETE' }); closeModal(); state.me = null; renderNav(); render(); } catch (err) { errorToast(err); }
  });
}

async function logout() {
  try { await api('auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  state.me = null;
  renderNav();
  render();
}

/* ---------- me + notifications ---------- */
let pollTimer = null;

function notifyTransitions(prev, next) {
  if (!prev?.challenge || next?.challenge?.id === prev.challenge.id) return;
  const done = next?.recent?.id === prev.challenge.id ? next.recent : null;
  if (!done) return;
  if (done.status === 'completed') {
    toast({ title: t('toast.completed'), sub: done.champion.name, kind: done.spinType === 'gold' ? 'gold' : 'info', icon: '✓' });
    toast({ title: t('toast.points', { n: done.points }), kind: done.spinType === 'gold' ? 'gold' : 'info', icon: done.spinType === 'gold' ? '★' : '◆' });
    if (done.unlock) toast({ title: t(done.unlock === 'gold' ? 'toast.goldUnlocked' : 'toast.unlocked'), sub: done.champion.name, kind: done.unlock === 'gold' ? 'gold' : 'info', icon: done.unlock === 'gold' ? '★' : '◆' });
  } else if (done.status === 'failed') {
    toast({ title: t('toast.failed'), sub: t('toast.failedSub'), kind: 'error', icon: '✗' });
  }
  const lastRank = store.get('ls_rank', null);
  if (next.rank && lastRank && next.rank < lastRank) toast({ title: t('toast.rank'), sub: t('toast.rankSub', { rank: next.rank }), kind: 'gold', icon: '▲' });
}

export async function refreshMe({ manual = false } = {}) {
  const prev = state.me;
  try {
    state.me = manual ? await api('challenges/refresh', { method: 'POST' }) : await api('me');
  } catch (err) {
    if (manual) errorToast(err);
    return state.me;
  }
  if (!state.me?.user) state.me = null;
  notifyTransitions(prev, state.me);
  if (state.me?.rank) store.set('ls_rank', state.me.rank);
  const navChanged = Boolean(prev?.user) !== Boolean(state.me?.user) || prev?.goldTracker?.drawn !== state.me?.goldTracker?.drawn;
  if (navChanged) renderNav();
  emit('me', state.me);
  schedulePoll();
  return state.me;
}

export function setMe(me) {
  const prev = state.me;
  state.me = me?.user ? me : null;
  notifyTransitions(prev, state.me);
  renderNav();
  emit('me', state.me);
  schedulePoll();
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!state.me?.challenge) return;
  pollTimer = setTimeout(() => { if (document.visibilityState === 'visible') refreshMe(); else schedulePoll(); }, 60_000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.me?.challenge) refreshMe(); });

/* ---------- router ---------- */
let cleanup = null;
let renderSeq = 0;

export async function render() {
  const seq = ++renderSeq;
  const route = routeOf(location.pathname);
  cleanup?.();
  cleanup = null;
  const main = $('#view');
  main.innerHTML = `<p style="color:var(--muted)">${esc(t('loading'))}</p>`;
  const mod = await VIEWS[route.view]();
  if (seq !== renderSeq) return;
  main.innerHTML = '';
  cleanup = (await mod.mount(main, { params: route.params, state })) || null;
  document.querySelectorAll('.nav-links a, .tabbar a').forEach((a) => {
    const v = a.getAttribute('href').slice(1);
    if (v === route.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

export function navigate(path) {
  if (path === location.pathname + location.search) return;
  history.pushState({}, '', path);
  render();
  window.scrollTo({ top: 0 });
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', render);
document.addEventListener('pointerdown', unlockAudio, { once: true });

async function loadStatic() {
  state.static = await api(`static?lang=${getLang()}`);
  state.champs = new Map(state.static.champions.map((c) => [c.id, c]));
}

/* ---------- boot ---------- */
async function boot() {
  const lang = detectLang();
  setLang(lang);
  setApiLang(lang);
  try {
    const [config, me] = await Promise.all([api('config'), api('me').catch(() => ({ user: null })), loadStatic()]);
    state.config = config;
    state.me = me?.user ? me : null;
  } catch (err) {
    state.config = state.config || { env: 'production' };
    errorToast(err);
  }
  renderNav();
  await render();

  const params = new URLSearchParams(location.search);
  if (params.has('linked')) {
    toast({ title: t('toast.linked'), icon: '✓' });
    maybeConsent();
  }
  const linkError = params.get('link');
  if (linkError) toast({ title: t(linkError === 'unavailable' ? 'connect.title' : 'err.generic'), sub: linkError === 'unavailable' ? t('connect.unavailable') : '', kind: 'error', icon: '!' });
  if (params.has('linked') || linkError) history.replaceState({}, '', location.pathname);
  if (state.me?.rank) store.set('ls_rank', state.me.rank);
  schedulePoll();
}

on('gold-drawn', () => {
  if (!state.me) store.set('ls_gold_guest', store.get('ls_gold_guest', 0) + 1);
  renderNav();
  bumpTracker();
});

boot();
