// App shell: state, router, navigation, account, notifications.
import { api, setApiLang } from './api.js';
import { t, setLang, detectLang, LANGS, getLang } from './i18n.js';
import { $, esc, html, store, emit, on, fmtNum, patchName, reduceMotion, setMotion, applyMotion, applyLite, systemCalm, motionChoice } from './util.js';
import { toast, errorToast, modal, closeModal } from './ui.js';
import { mapPicker } from './mappicker.js';
import * as sfx from './sound.js';

export const state = { config: null, me: null, static: null, champs: new Map() };

const VIEWS = {
  play: () => import('./play.js'),
  collection: () => import('./collection.js'),
  leaderboard: () => import('./leaderboard.js'),
  profile: () => import('./profile.js'),
  privacy: () => import('./privacy.js'),
  admin: () => import('./admin.js'),
  imprint: () => import('./imprint.js'),
  shared: () => import('./shared.js'),
  notfound: () => import('./notfound.js'),
};

function routeOf(path) {
  let m;
  if ((m = path.match(/^\/room\/([A-Za-z0-9]{6})\/?$/))) return { view: 'play', params: { room: m[1].toUpperCase() } };
  if ((m = path.match(/^\/u\/([^/]+)\/?$/))) return { view: 'profile', params: { slug: m[1] } };
  if ((m = path.match(/^\/b\/([A-Za-z0-9_.-]{10,2000})\/?$/))) return { view: 'shared', params: { code: m[1] } };
  const plain = path.replace(/\/$/, '');
  if (plain === '/collection') return { view: 'collection', params: {} };
  if (plain === '/leaderboard') return { view: 'leaderboard', params: {} };
  if (plain === '/privacy') return { view: 'privacy', params: {} };
  if (plain === '/admin') return { view: 'admin', params: {} };
  if (plain === '/impressum') return { view: 'imprint', params: {} };
  if (plain === '' || plain === '/play' || plain === '/index.html') return { view: 'play', params: {} };
  // Any other address: the server answers it with public/404.html, which is this same page (status 404), and the
  // page then says that there is nothing here.
  return { view: 'notfound', params: {} };
}

// What the browser tab says for a page. (Admin, profiles and shared builds name themselves once their data is there.)
const TITLES = { collection: 'nav.collection', leaderboard: 'nav.leaderboard', privacy: 'footer.privacy', imprint: 'footer.imprint', notfound: 'nf.title' };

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
  const req = state.me.friendRequests || 0;
  return `<button class="account" id="account" aria-haspopup="true">${avatar}<span class="rid">${esc(me.gameName)}<small>#${esc(me.tagLine)}</small></span>${req ? `<span class="req-dot" aria-label="${esc(t('fr.incoming'))}">${req}</span>` : ''}</button>`;
}

export function renderNav() {
  const route = routeOf(location.pathname);
  const skipLink = document.querySelector('a.skip');
  if (skipLink) skipLink.textContent = t('skip.content');
  $('#nav').innerHTML = `
    <a class="brand" href="/play" data-link aria-label="LeagueSlots">
      <img src="/assets/logo.svg?v=2" alt="" width="38" height="38"><span class="brand-word">League<b>Slots</b></span>
      ${state.config && state.config.env !== 'production' ? `<span class="dev-pill" title="${esc(t('test'))}">DEV</span>` : ''}
    </a>
    <nav class="nav-links" aria-label="Main">${navLinks(route.view)}</nav>
    <div class="nav-right">
      ${state.static?.version ? `<span class="patch-pill" title="${esc(`Riot Data Dragon ${state.static.version}`)}"><span class="dot"></span>${esc(t('nav.patch', { v: patchName(state.static.version) }))}</span>` : ''}
      <span class="anchor">${trackerHtml()}</span>
      <span class="anchor"><button class="icon-btn" id="settings" aria-haspopup="true" aria-label="${esc(t('set.title'))}" title="${esc(t('set.title'))}">${GEAR}</button></span>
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
  // The menu stays inside the window: on a narrow phone it moves in from the edge, and on a phone held sideways
  // (or any short window) it scrolls instead of running off the bottom, where nothing could reach it.
  const r = menu.getBoundingClientRect();
  if (r.left < 8) menu.style.right = `${Math.round(r.left - 8)}px`;
  if (r.bottom > window.innerHeight - 8) menu.style.maxHeight = `${Math.max(160, Math.floor(window.innerHeight - r.top - 8))}px`;
  // (A press that began inside the menu never closes it: the volume slider may be let go of outside its edge.)
  let heldInside = false;
  menu.addEventListener('pointerdown', () => { heldInside = true; });
  const close = (e) => {
    const inside = e && (menu.contains(e.target) || heldInside);
    heldInside = false;
    if (inside) return;
    menu.remove();
    document.removeEventListener('click', close, true);
    // a second press on the button that opened the menu only closes it (it would open again at once otherwise)
    if (e && anchorBtn.contains(e.target)) e.stopPropagation();
  };
  setTimeout(() => document.addEventListener('click', close, true));
  return menu;
}

const GEAR = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.1"/><path d="M19.4 14.6a1.6 1.6 0 0 0 .32 1.77l.06.06a1.95 1.95 0 1 1-2.76 2.76l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.47V20.5a1.95 1.95 0 1 1-3.9 0v-.09a1.6 1.6 0 0 0-1.05-1.47 1.6 1.6 0 0 0-1.77.32l-.06.06a1.95 1.95 0 1 1-2.76-2.76l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.47-.97H3.5a1.95 1.95 0 1 1 0-3.9h.09a1.6 1.6 0 0 0 1.47-1.05 1.6 1.6 0 0 0-.32-1.77l-.06-.06a1.95 1.95 0 1 1 2.76-2.76l.06.06a1.6 1.6 0 0 0 1.77.32h.08a1.6 1.6 0 0 0 .97-1.47V3.5a1.95 1.95 0 1 1 3.9 0v.09a1.6 1.6 0 0 0 .97 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a1.95 1.95 0 1 1 2.76 2.76l-.06.06a1.6 1.6 0 0 0-.32 1.77v.08a1.6 1.6 0 0 0 1.47.97h.18a1.95 1.95 0 1 1 0 3.9h-.09a1.6 1.6 0 0 0-1.47.97z"/></svg>';

// The settings behind the gear in the menu bar: the language, and how loud the site is. The slider's middle (50)
// is the level the site has always had (see sound.js).
function settingsMenu(btn) {
  const menu = popMenu(btn, `<div class="set">
      <div class="set-lab" id="set-lang">${esc(t('menu.language'))}</div>
      <div class="set-langs" role="group" aria-labelledby="set-lang">${LANGS.map((l) => `<button role="menuitemradio" aria-checked="${l.code === getLang()}" data-lang="${l.code}"><span class="flag">${l.flag}</span>${esc(l.name)}</button>`).join('')}</div>
      <label class="set-lab" for="set-vol">${esc(t('set.volume'))} <b id="set-vol-val"></b></label>
      <input class="set-range" id="set-vol" type="range" min="0" max="100" step="5" value="${sfx.getVolume()}">
      <button class="set-switch" data-act="motion" role="menuitemcheckbox" aria-checked="${!reduceMotion()}">
        <span><b>${esc(t('set.motion'))}</b><small>${esc(t('set.motionNote'))}</small></span><i class="sw" aria-hidden="true"></i>
      </button>
      <button class="set-switch" data-act="quick" role="menuitemcheckbox" aria-checked="${store.get('ls_quick', false) === true}">
        <span><b>${esc(t('set.quick'))}</b><small>${esc(t('set.quickNote'))}</small></span><i class="sw" aria-hidden="true"></i>
      </button>
      <button class="set-more" data-act="map" role="menuitem">${MAPSIGN}${esc(t('map.title'))}</button>
      <button class="set-more" data-act="stream" role="menuitem">${CAST}${esc(t('stream.menu'))}</button>
    </div>`);
  const range = menu.querySelector('#set-vol');
  const show = () => {
    menu.querySelector('#set-vol-val').textContent = sfx.soundOn() ? `${range.value} %` : t('off');
    range.style.setProperty('--fill', `${range.value}%`);
  };
  show();
  range.addEventListener('input', () => {
    if (!sfx.soundOn()) { sfx.setSound(true); emit('sound'); } // moving the slider turns the sound back on
    sfx.setVolume(range.value);
    show();
  });
  range.addEventListener('change', () => { sfx.unlockAudio(); sfx.tick(); }); // a click at the new level
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (b) { menu.remove(); changeLang(b.dataset.lang); }
    // Quick roll: the switch turns in place (the menu stays open); the game page reads it at the next roll.
    const quick = e.target.closest('[data-act="quick"]');
    if (quick) {
      const on = quick.getAttribute('aria-checked') !== 'true';
      store.set('ls_quick', on);
      quick.setAttribute('aria-checked', String(on));
    }
    // Animations on or off: the switch turns in place, and the page is drawn again in the other manner.
    const motion = e.target.closest('[data-act="motion"]');
    if (motion) {
      const full = motion.getAttribute('aria-checked') !== 'true';
      motion.setAttribute('aria-checked', String(full));
      changeMotion(full);
    }
    if (e.target.closest('[data-act="stream"]')) { menu.remove(); streamDialog(); }
    if (e.target.closest('[data-act="map"]')) { menu.remove(); mapPicker(state.config?.mapTheme); }
  });
}

const MAPSIGN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z"/><path d="M9 4v14M15 6v14"/></svg>';

const CAST = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/><circle cx="12" cy="11" r="2.2"/></svg>';

// Streamer mode: the player's secret link for the stream overlay (an OBS browser source). The server keeps only
// the link's hash, so the link itself can be shown once, right after it was made (see lib/stream.js).
// The entry in the settings menu is there for everyone, so the mode can be found; it needs a connected account.
export async function streamDialog() {
  const u = state.me?.user;
  if (!u) {
    // Not signed in: say what the mode is and what it needs. The overlay shows a player's own rank and games, so
    // there is nothing to set up without an account; while the Riot sign-in is not open, the dialog says so.
    const canConnect = state.config?.rsoEnabled || state.config?.devLinkEnabled;
    const dlg = modal(`
      <h2>${esc(t('stream.title'))}</h2>
      <p style="color:var(--fg-2);margin:0 0 12px">${esc(t('stream.body'))}</p>
      <p class="stream-note">${esc(t('stream.needAccount'))}</p>
      ${canConnect ? '' : `<p class="stream-note">${esc(t('connect.unavailable'))}</p>`}
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px">
        ${canConnect ? `<button class="btn btn-gold btn-sm" id="stream-connect">${esc(t('connect.title'))}</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-close>${esc(t('close'))}</button>
      </div>`, { label: t('stream.title') });
    dlg.el.querySelector('#stream-connect')?.addEventListener('click', () => { closeModal(); connectFlow(); });
    return;
  }
  const dlg = modal(`
    <h2>${esc(t('stream.title'))}</h2>
    ${u.isTest ? `<p class="dev-banner">${esc(t('test'))}</p>` : ''}
    <p style="color:var(--fg-2);margin:0 0 14px">${esc(t('stream.body'))}</p>
    <div id="stream-body"><p style="color:var(--muted)">${esc(t('loading'))}</p></div>`, { label: t('stream.title') });
  const body = dlg.el.querySelector('#stream-body');
  const show = (st) => {
    const link = st.token ? `${location.origin}/stream/${st.token}?lang=${getLang()}` : null;
    body.innerHTML = `
      ${link ? `<div class="stream-link"><input class="input" id="stream-url" readonly value="${esc(link)}" aria-label="${esc(t('stream.title'))}"><button class="btn btn-gold btn-sm" id="stream-copy">${esc(t('stream.copy'))}</button></div>
        <p class="stream-note">${esc(t('stream.once'))}</p><p class="stream-note">${esc(t('stream.how'))}</p>` : ''}
      ${st.active && !link ? `<p style="color:var(--fg-2);margin:0 0 6px">${esc(t('stream.active', { date: new Date(st.createdAt).toLocaleDateString(getLang()) }))}</p>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px">
        ${link ? '' : `<button class="btn btn-gold btn-sm" id="stream-new">${esc(t(st.active ? 'stream.rotate' : 'stream.create'))}</button>`}
        ${st.active ? `<button class="btn btn-ghost btn-sm" id="stream-off">${esc(t('stream.off'))}</button>` : ''}
        ${st.active && !link ? `<span class="stream-note" style="margin:0">${esc(t('stream.rotateHint'))}</span>` : ''}
      </div>`;
    const input = body.querySelector('#stream-url');
    input?.addEventListener('focus', () => input.select());
    body.querySelector('#stream-copy')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(input.value); toast({ title: t('toast.copied') }); } catch { input.select(); }
    });
    // (the button is kept before the await: e.currentTarget is empty once the event is over)
    body.querySelector('#stream-new')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { show(await api('me/stream', { method: 'POST' })); } catch (err) { errorToast(err); btn.disabled = false; }
    });
    body.querySelector('#stream-off')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { show(await api('me/stream', { method: 'DELETE' })); toast({ title: t('stream.offDone') }); } catch (err) { errorToast(err); btn.disabled = false; }
    });
  };
  try { show(await api('me/stream')); } catch (err) { errorToast(err); closeModal(); }
}

function bindNav() {
  $('#settings')?.addEventListener('click', (e) => settingsMenu(e.currentTarget));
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
      <button data-act="friends" role="menuitem">${esc(t('menu.friends'))}${state.me.friendRequests ? ` <span class="req-dot inline">${state.me.friendRequests}</span>` : ''}</button>
      <button data-act="settings" role="menuitem">${esc(t('menu.settings'))}</button>
      <button data-act="lang" role="menuitem">🌐 ${esc(t('menu.language'))}</button>
      <button data-act="logout" role="menuitem">${esc(t('menu.disconnect'))}</button>`);
    menu.addEventListener('click', (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act === 'settings') { menu.remove(); settingsDialog(); }
      if (act === 'friends') { menu.remove(); friendsDialog(); }
      if (act === 'lang') { menu.remove(); settingsMenu($('#settings')); }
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
  // (the language's texts are loaded on the way; without them the page stays as it is)
  if (await setLang(code) !== code) { errorToast({ code: 'network' }); return; }
  setApiLang(code);
  // (should the champion names in the new language not load, the page still changes its language)
  try { await loadStatic(); } catch (err) { errorToast(err); }
  if (state.me?.user) state.me = await api('me').catch(() => state.me);
  renderNav();
  // The page is built anew in the new language. A roll that is on screen comes along: the game page hands it over
  // when it is put away and takes it up again when it is built (state.rollCarry, see play.js).
  state.keepRoll = true;
  try { await render(); } finally { state.keepRoll = false; state.rollCarry = null; }
}

// The visitor switches the page's animations on or off (see reduceMotion in util.js). The page is built anew, so
// that everything on it follows; a roll that is on screen comes along, as with a change of language.
async function changeMotion(full) {
  setMotion(full);
  state.keepRoll = true;
  try { await render(); } finally { state.keepRoll = false; state.rollCarry = null; }
}

// A visitor whose system asks for less movement is told, once, that this page shows its animations, with a button
// that switches them off. (Why the page does not simply follow the system: see util.js.)
function motionNotice() {
  if (!systemCalm() || motionChoice() || store.get('ls_motion_told', false)) return;
  store.set('ls_motion_told', true);
  toast({ title: t('motion.told'), sub: t('motion.toldSub'), icon: '◐', ms: 20000, action: { label: t('motion.less'), run: () => changeMotion(false) } });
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

// Friends: add by Riot ID, answer requests, remove friends. Both players have to agree.
export function friendsDialog() {
  if (!state.me?.user) { connectFlow(); return; }
  const dlg = modal(`
    <h2>${esc(t('fr.title'))}</h2>
    <p style="color:var(--fg-2);margin:0 0 14px">${esc(t('fr.hint'))}</p>
    <form id="fr-add" class="fr-add">
      <input class="input" name="riotId" placeholder="Name#TAG" autocomplete="off" required aria-label="${esc(t('fr.riotId'))}">
      <button class="btn btn-gold btn-sm" type="submit">${esc(t('fr.send'))}</button>
    </form>
    <div id="fr-body"><p class="empty" style="padding:18px 0">${esc(t('loading'))}</p></div>`, { label: t('fr.title') });
  const body = dlg.el.querySelector('#fr-body');
  const person = (p, actions) => `<li class="fr-row">
      ${p.icon ? `<img src="${p.icon}" alt="">` : `<span class="avatar-fallback">${esc((p.gameName || '?')[0])}</span>`}
      <a href="/u/${esc(p.slug)}" data-link class="fr-name">${esc(p.gameName)}<small>#${esc(p.tagLine)}</small></a>
      ${p.points !== undefined ? `<span class="fr-pts">${fmtNum(p.points, getLang())}</span>` : ''}
      <span class="fr-act">${actions}</span></li>`;
  const act = (slug, kind, label, cls = 'btn-ghost') => `<button class="btn ${cls} btn-sm" data-fr="${kind}" data-slug="${esc(slug)}">${esc(label)}</button>`;
  async function load() {
    let d;
    try { d = await api('friends'); } catch (err) { errorToast(err); return; }
    body.innerHTML = `
      ${d.incoming.length ? `<div class="section-label">${esc(t('fr.incoming'))}</div><ul class="fr-list">${d.incoming.map((p) => person(p, act(p.slug, 'accept', t('fr.accept'), 'btn-gold') + act(p.slug, 'decline', t('fr.decline')))).join('')}</ul>` : ''}
      <div class="section-label">${esc(t('fr.list'))}</div>
      ${d.friends.length ? `<ul class="fr-list">${d.friends.map((p) => person(p, act(p.slug, 'remove', t('fr.remove')))).join('')}</ul>` : `<p style="color:var(--muted);margin:0">${esc(t('fr.none'))}</p>`}
      ${d.outgoing.length ? `<div class="section-label">${esc(t('fr.outgoing'))}</div><ul class="fr-list">${d.outgoing.map((p) => person(p, act(p.slug, 'cancel', t('fr.cancel')))).join('')}</ul>` : ''}`;
  }
  const changed = async () => { await load(); await refreshMe(); emit('friends-changed', { from: 'dialog' }); };
  dlg.el.querySelector('#fr-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = e.target.riotId;
    try {
      const r = await api('friends/requests', { method: 'POST', body: { riotId: input.value.trim() } });
      toast({ title: t(r.status === 'friends' ? 'fr.nowFriends' : 'fr.sent'), icon: '✓' });
      input.value = '';
      await changed();
    } catch (err) {
      if (err.code === 'player_not_found') toast({ title: t('fr.notFound'), kind: 'error', icon: '!' });
      else if (err.code === 'invalid_riot_id') toast({ title: t('fr.riotId'), kind: 'error', icon: '!' });
      else if (err.code === 'cannot_add_self') toast({ title: t('fr.self'), kind: 'error', icon: '!' });
      else if (err.code === 'too_many_requests') toast({ title: t('err.rate'), kind: 'error', icon: '!' });
      else errorToast(err);
    }
  });
  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-fr]');
    if (!b) return;
    // Removing a friend needs a second tap (a confirm dialog would close this one).
    if (b.dataset.fr === 'remove' && !b.dataset.armed) {
      b.dataset.armed = '1';
      b.textContent = `${t('fr.remove')}?`;
      b.classList.replace('btn-ghost', 'btn-danger');
      setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = t('fr.remove'); b.classList.replace('btn-danger', 'btn-ghost'); } }, 4000);
      return;
    }
    const slug = encodeURIComponent(b.dataset.slug);
    const calls = {
      accept: () => api(`friends/requests/${slug}/accept`, { method: 'POST' }),
      decline: () => api(`friends/requests/${slug}/decline`, { method: 'POST' }),
      cancel: () => api(`friends/requests/${slug}`, { method: 'DELETE' }),
      remove: () => api(`friends/${slug}`, { method: 'DELETE' }),
    };
    b.disabled = true;
    try {
      await calls[b.dataset.fr]();
      if (b.dataset.fr === 'accept') toast({ title: t('fr.nowFriends'), icon: '✓' });
      await changed();
    } catch (err) { errorToast(err); b.disabled = false; }
  });
  load();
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
  const save = async (body, box) => {
    try { state.me = await api('me/settings', { method: 'PATCH', body }); toast({ title: t('toast.saved') }); emit('me', state.me); } catch (err) {
      errorToast(err);
      box.checked = !box.checked; // (not saved: the switch shows what holds)
    }
  };
  dlg.el.querySelector('#s-public').addEventListener('change', (e) => save({ publicProfile: e.target.checked }, e.target));
  dlg.el.querySelector('#s-history').addEventListener('change', (e) => save({ publicHistory: e.target.checked }, e.target));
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
    // (a "Role only" challenge names no champion: its role stands in)
    toast({ title: t('toast.completed'), sub: done.champion?.name || `${t('roleonly.toggle')} · ${t(`pos.${done.position}`)}`, kind: done.spinType === 'gold' ? 'gold' : 'info', icon: '✓' });
    toast({ title: t('toast.points', { n: done.points }), kind: done.spinType === 'gold' ? 'gold' : 'info', icon: done.spinType === 'gold' ? '★' : '◆' });
    if (done.unlock && done.champion) toast({ title: t(done.unlock === 'gold' ? 'toast.goldUnlocked' : 'toast.unlocked'), sub: done.champion.name, kind: done.unlock === 'gold' ? 'gold' : 'info', icon: done.unlock === 'gold' ? '★' : '◆' });
  } else if (done.status === 'failed') {
    toast({ title: t('toast.failed'), sub: t('toast.failedSub'), kind: 'error', icon: '✗' });
  }
  const lastRank = store.get('ls_rank', null);
  if (next.rank && lastRank && next.rank < lastRank) toast({ title: t('toast.rank'), sub: t('toast.rankSub', { rank: next.rank }), kind: 'gold', icon: '▲' });
}

// New badges and friend requests since the last update (never on the first load).
function notifySocial(prev, next) {
  if (!prev?.user || !next?.user || prev.user.slug !== next.user.slug) return;
  const had = new Set(prev.achievements || []);
  for (const id of (next.achievements || []).filter((a) => !had.has(a)).slice(0, 3)) {
    toast({ title: t('toast.achievement'), sub: t(`ach.${id}.name`), kind: 'gold', icon: '★' });
  }
  if ((next.friendRequests || 0) > (prev.friendRequests || 0)) {
    toast({ title: t('toast.friendRequest'), sub: t('menu.friends'), icon: '+' });
  }
}

// The account as the server knows it. Of several requests under way at once only the newest one is taken (an
// older answer arriving late would bring old data back and announce the same news twice). state.meAsked says when
// the data now in state.me was asked for.
let meSeq = 0;
export async function refreshMe({ manual = false } = {}) {
  const prev = state.me;
  const seq = ++meSeq;
  const asked = Date.now();
  let next;
  try {
    next = manual ? await api('challenges/refresh', { method: 'POST' }) : await api('me');
  } catch (err) {
    if (manual) errorToast(err);
    if (seq === meSeq) schedulePoll(); // (one failed poll, say a network blip, must not end the polling)
    return state.me;
  }
  if (seq !== meSeq) return state.me;
  state.me = next?.user ? next : null;
  state.meAsked = asked;
  notifyTransitions(prev, state.me);
  notifySocial(prev, state.me);
  if (state.me?.rank) store.set('ls_rank', state.me.rank);
  const navChanged = Boolean(prev?.user) !== Boolean(state.me?.user) || prev?.goldTracker?.drawn !== state.me?.goldTracker?.drawn
    || (prev?.friendRequests || 0) !== (state.me?.friendRequests || 0);
  if (navChanged) renderNav();
  emit('me', state.me);
  schedulePoll();
  return state.me;
}

export function setMe(me) {
  const prev = state.me;
  meSeq++; // (an answer still under way is older than this)
  state.me = me?.user ? me : null;
  state.meAsked = Date.now();
  notifyTransitions(prev, state.me);
  notifySocial(prev, state.me);
  renderNav();
  emit('me', state.me);
  schedulePoll();
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!state.me?.user) return;
  const wait = state.me.challenge ? 60_000 : 180_000;
  pollTimer = setTimeout(() => { if (document.visibilityState === 'visible') refreshMe(); else schedulePoll(); }, wait);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.me?.challenge) refreshMe(); });

/* ---------- router ---------- */
let cleanup = null;
let renderSeq = 0;
let shownPath = null; // the address of the page on screen (path and query)

export async function render() {
  const seq = ++renderSeq;
  const route = routeOf(location.pathname);
  shownPath = location.pathname + location.search;
  closeModal(); // (a dialog belongs to the page it was opened on)
  cleanup?.();
  cleanup = null;
  document.title = TITLES[route.view] ? `${t(TITLES[route.view])} · LeagueSlots` : 'LeagueSlots';
  const main = $('#view');
  main.innerHTML = `<p style="color:var(--muted)">${esc(t('loading'))}</p>`;
  // Without the game data (it did not load) no page can be shown: say so, with a way to try again.
  if (!state.static) {
    main.innerHTML = `<div class="empty" style="padding:48px 0"><h1 class="empty-h">${esc(t('err.generic'))}</h1><button class="btn btn-outline" id="boot-retry">${esc(t('err.retry'))}</button></div>`;
    $('#boot-retry', main).addEventListener('click', () => location.reload());
    document.body.classList.add('ready');
    return;
  }
  let mod;
  try { mod = await VIEWS[route.view](); } catch {
    // (the page's script did not arrive, say the connection dropped: say so, with a way to try again)
    if (seq !== renderSeq) return;
    main.innerHTML = `<div class="empty" style="padding:48px 0"><h1 class="empty-h">${esc(t('err.generic'))}</h1><button class="btn btn-outline" id="view-retry">${esc(t('err.retry'))}</button></div>`;
    $('#view-retry', main).addEventListener('click', () => render());
    document.body.classList.add('ready');
    return;
  }
  if (seq !== renderSeq) return;
  // Every page gets a box of its own. A page that is still loading its data when the next one is opened then
  // writes into its own box, which is no longer on screen, and not into the page that replaced it.
  const box = document.createElement('div');
  box.className = 'view-box';
  main.replaceChildren(box);
  const off = (await mod.mount(box, { params: route.params, state })) || null;
  if (seq !== renderSeq) { off?.(); return; } // (another page was opened meanwhile: this one is put away again)
  cleanup = off;
  document.body.classList.add('ready'); // (the footer waits for the first page, see .foot)
  // the page fades in instead of popping up
  main.classList.remove('view-in');
  main.getBoundingClientRect();
  main.classList.add('view-in');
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
  if (a.classList.contains('brand')) { goHome(); return; }
  navigate(a.getAttribute('href'));
});

// The logo leads to the start screen of the play page: also from a result, where the address stays the same.
function goHome() {
  const route = routeOf(location.pathname);
  if (route.view === 'play' && !route.params.room) { emit('home'); return; }
  state.goHome = true;
  navigate('/play');
}
// Back and forward. (Only a mark after "#" came or went on the page that is on screen: it stays as it is. The play
// page changes its own address between /play and /room/... without being built anew, so anything else is drawn.)
window.addEventListener('popstate', () => {
  if (location.hash && location.pathname + location.search === shownPath) return;
  render();
});
// The skip link ("Skip to content") only moves the focus: as a plain link it would add "#view" to the address.
document.addEventListener('click', (e) => {
  const skip = e.target.closest('a.skip');
  if (!skip) return;
  e.preventDefault();
  $('#view').focus();
});
document.addEventListener('pointerdown', sfx.unlockAudio, { once: true });

// (code: the language to ask in; at the start of the page that is the one whose texts are still loading)
async function loadStatic(code = getLang()) {
  state.static = await api(`static?lang=${code}`);
  state.champs = new Map(state.static.champions.map((c) => [c.id, c]));
}

/* ---------- boot ---------- */
async function boot() {
  applyMotion(); // (the calm page, should the visitor have chosen it)
  applyLite();   // (the lighter drawing, should this tab have found earlier that the device needs it)
  // The visitor's language. Its texts load while the page asks for its data. Should they not arrive, the page
  // comes up in English for this visit (the stored choice stays).
  const wanted = detectLang();
  const texts = setLang(wanted);
  setApiLang(wanted);
  try {
    // Only a browser that has signed in is asked for its account (the server sets a marker next to the session):
    // a guest's page view needs no server call of its own.
    const signedIn = () => document.cookie.split('; ').includes('ls_in=1');
    const [config, me] = await Promise.all([api('config'), signedIn() ? api('me').catch(() => null) : { user: null }, loadStatic(wanted), texts]);
    state.config = config;
    state.me = me?.user ? me : null;
    state.meAsked = Date.now();
    // Only the server's own "nobody is signed in" ends the marker. A request that failed says nothing about the
    // session: the marker stays, and the account is asked for again in a moment.
    if (me && !me.user && signedIn()) document.cookie = 'ls_in=; Max-Age=0; Path=/';
    if (!me) setTimeout(() => refreshMe(), 5000);
  } catch (err) {
    state.config = state.config || { env: 'production' };
    errorToast(err);
  }
  await texts; // (never fails; the page is not drawn in one language and then switched to another)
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
  motionNotice();
  // /play?check (or any page with ?check): what this browser reports, for finding out why a page does not run well
  if (params.has('check')) import('./check.js').then((m) => m.checkDialog()).catch(() => {});
  schedulePoll();
}

on('gold-drawn', () => {
  if (!state.me) store.set('ls_gold_guest', store.get('ls_gold_guest', 0) + 1);
  renderNav();
  bumpTracker();
});

boot();
