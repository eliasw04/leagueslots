// Leaderboards: monthly season or all time, everyone (opted in) or only your friends.
import { api } from './api.js';
import { t, getLang } from './i18n.js';
import { $, esc, fmtNum, on, store } from './util.js';
import { errorToast, toast, timeText } from './ui.js';
import { state, navigate, connectFlow, setMe, friendsDialog } from './app.js';

const avatar = (e) => (e.icon ? `<img src="${e.icon}" alt="" loading="lazy">` : `<span class="avatar-fallback">${esc((e.gameName || '?')[0])}</span>`);
const seasonName = (id, lang) => {
  const [y, m] = id.split('-').map(Number);
  return new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
};

export async function mount(root) {
  let period = store.get('ls_lb_period', 'season') === 'all' ? 'all' : 'season';
  let group = store.get('ls_lb_group', 'global') === 'friends' ? 'friends' : 'global';
  let season = null;

  root.innerHTML = `
    <header class="page-head">
      <div><div class="eyebrow">LeagueSlots</div><h1>${esc(t('lb.title'))}</h1><p>${esc(t('lb.sub'))}</p></div>
      <div id="lb-me"></div>
    </header>
    <div class="lb-controls">
      <div class="seg" id="lb-period" role="group">
        <button data-p="season">${esc(t('lb.period.season'))}</button><button data-p="all">${esc(t('lb.period.all'))}</button>
      </div>
      <div class="seg" id="lb-group" role="group">
        <button data-g="global">${esc(t('lb.group.global'))}</button><button data-g="friends">${esc(t('lb.group.friends'))}</button>
      </div>
      <span id="lb-season"></span>
      <span class="spacer"></span>
      <button class="btn btn-ghost btn-sm" id="lb-friends" hidden>${esc(t('lb.manageFriends'))}</button>
    </div>
    <section id="lb-recent" aria-label="${esc(t('lb.recent'))}"></section>
    <section id="lb-table"><p class="empty">${esc(t('loading'))}</p></section>
    <section class="card explain" aria-label="${esc(t('lb.explainTitle'))}">
      <h2>${esc(t('lb.explainTitle'))}</h2>
      <div class="rule"><b class="c">${esc(t('lb.pts50'))}</b><span>– ${esc(t('lb.rule50'))}</span></div>
      <div class="rule"><b class="g">${esc(t('lb.pts200'))}</b><span>– ${esc(t('lb.rule200'))}</span></div>
      <p class="fine">${esc(t('lb.fine'))}</p>
    </section>`;

  function syncControls() {
    root.querySelectorAll('#lb-period [data-p]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === period)));
    root.querySelectorAll('#lb-group [data-g]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.g === group)));
    $('#lb-friends', root).hidden = !(group === 'friends' && state.me?.user);
  }

  // (two requests under way at once: only the newest is shown, even if an older answer arrives after it)
  let loadSeq = 0;
  async function load() {
    const seq = ++loadSeq;
    syncControls();
    const lang = getLang();
    if (group === 'friends' && !state.me?.user) {
      $('#lb-recent', root).innerHTML = '';
      $('#lb-season', root).innerHTML = '';
      $('#lb-table', root).innerHTML = `<div class="card cta"><p>${esc(t('lb.friendsGuest'))}</p><button class="btn btn-gold btn-sm" id="lb-connect2">${esc(t('connect'))}</button></div>`;
      $('#lb-connect2', root).addEventListener('click', connectFlow);
      return;
    }
    const q = new URLSearchParams({ period, group });
    if (period === 'season' && season) q.set('season', season);
    let data;
    try { data = await api(`leaderboard?${q}`); } catch (err) {
      if (seq !== loadSeq) return;
      errorToast(err);
      $('#lb-table', root).innerHTML = `<p class="empty">${esc(t(err.code === 'db_not_configured' ? 'err.db' : 'err.generic'))}</p>`;
      return;
    }
    if (seq !== loadSeq) return;
    season = data.season.id;

    // Season picker and countdown
    const s = data.season;
    $('#lb-season', root).innerHTML = period === 'season'
      ? `<label class="season-pick">${s.list.length > 1
        ? `<select class="input" id="lb-season-select" aria-label="${esc(t('lb.period.season'))}">${s.list.map((id) => `<option value="${id}" ${id === s.id ? 'selected' : ''}>${esc(seasonName(id, lang))}</option>`).join('')}</select>`
        : `<b>${esc(seasonName(s.id, lang))}</b>`}
        <span>${esc(s.current && s.endsAt ? t('lb.seasonEnds', { time: timeText(s.endsAt) }) : t('lb.seasonPast'))}</span></label>`
      : '';
    $('#lb-season-select', root)?.addEventListener('change', (e) => { season = e.target.value; load(); });

    // Own status
    let meHtml = `<span class="pill">${esc(t('lb.players', { n: fmtNum(data.total, lang) }))}</span>`;
    if (!state.me?.user) meHtml += ` <button class="btn btn-outline btn-sm" id="lb-connect">${esc(t('connect'))}</button>`;
    else if (group === 'global' && data.me?.private) meHtml += ` <span class="lb-hidden">${esc(t('lb.hidden'))} <button class="link-btn" id="lb-show">${esc(t('lb.makePublic'))}</button></span>`;
    $('#lb-me', root).innerHTML = `<div class="lb-me">${meHtml}</div>`;
    $('#lb-connect', root)?.addEventListener('click', connectFlow);
    $('#lb-show', root)?.addEventListener('click', async () => {
      try { setMe(await api('me/settings', { method: 'PATCH', body: { publicProfile: true } })); toast({ title: t('toast.saved') }); load(); } catch (err) { errorToast(err); }
    });

    // Recent Gold completions (community highlight)
    $('#lb-recent', root).innerHTML = group === 'global' && data.recentGold.length ? `
      <div class="section-label" style="margin-top:0">★ ${esc(t('lb.recent'))}</div>
      <div class="recent">${data.recentGold.map((r) => `
        <a class="card recent-card" href="/u/${esc(r.slug)}" data-link>
          <img src="${r.champion.img}" alt="">
          <div><b>${esc(r.champion.name)}</b><span>${esc(r.buildName || t('spin.gold'))}</span>
            <span>${esc(r.gameName)}<small style="color:var(--dim)">#${esc(r.tagLine)}</small> · ${esc(timeText(r.at))}</span></div>
        </a>`).join('')}</div>` : '';

    const allTime = period === 'all';
    if (!data.entries.length) {
      const msg = group === 'friends' ? t('lb.friendsEmpty') : period === 'season' ? t('lb.seasonEmpty') : t('lb.empty');
      $('#lb-table', root).innerHTML = `<div class="card empty">${esc(msg)}</div>`;
      return;
    }
    const row = (e) => `
      <tr class="row ${e.rank <= 3 ? `top${e.rank}` : ''} ${e.isMe ? 'me' : ''}" data-slug="${esc(e.slug)}">
        <td><span class="rank ${e.rank <= 3 ? `r${e.rank}` : ''}">${e.rank}</span></td>
        <td class="player"><a class="who" href="/u/${esc(e.slug)}" data-link>${avatar(e)}<span><b>${esc(e.gameName)}</b><small>#${esc(e.tagLine)}</small>${e.isTest ? ` <span class="pill" style="padding:2px 6px;font-size:10px">${esc(t('test'))}</span>` : ''}</span></a></td>
        <td class="pts">${fmtNum(e.points, lang)}</td>
        <td class="hide-sm">${fmtNum(e.normalWins, lang)}</td>
        <td class="hide-sm" style="color:var(--gold-2)">${fmtNum(e.goldWins, lang)}</td>
        ${allTime ? `<td class="hide-xs">${fmtNum(e.champions, lang)}</td><td class="hide-xs" style="color:var(--gold-2)">${fmtNum(e.goldChampions, lang)}</td>` : ''}
      </tr>`;
    // (the player's own row below the list, when they are further down than it goes)
    const me = data.me && !data.me.private && data.me.rank && data.me.listed === false ? data.me : null;
    const cols = allTime ? 7 : 5;
    // The first three stand on a podium (2 · 1 · 3), each with their place. Players level on points share a place
    // and its colour, so a tie at the top shows as pedestals of the same height; the table continues with everyone
    // after them, places shared as well.
    const top = data.entries.slice(0, 3).filter((e) => e.rank <= 3);
    const rest = data.entries.slice(top.length);
    const pod = (e) => `<a class="pod p${e.rank} ${e.isMe ? 'me' : ''}" href="/u/${esc(e.slug)}" data-link>
        <span class="pod-av">${avatar(e)}<span class="pod-rank">${e.rank}</span></span>
        <b class="pod-name">${esc(e.gameName)}<small>#${esc(e.tagLine)}</small></b>
        <span class="pod-pts">${fmtNum(e.points, lang)} <small>${esc(t('lb.points'))}</small></span>
        <span class="pod-base" aria-hidden="true"></span>
      </a>`;
    const order = [top[1], top[0], top[2]].filter(Boolean);
    $('#lb-table', root).innerHTML = `
      <div class="podium n${top.length}">${order.map(pod).join('')}</div>
      ${rest.length || me ? `<div class="table-wrap"><table class="lb">
        <thead><tr>
          <th scope="col">#</th><th scope="col">${esc(t('lb.player'))}</th><th scope="col">${esc(t('lb.points'))}</th>
          <th scope="col" class="hide-sm">${esc(t('lb.normal'))}</th><th scope="col" class="hide-sm">${esc(t('lb.gold'))}</th>
          ${allTime ? `<th scope="col" class="hide-xs">${esc(t('lb.champs'))}</th><th scope="col" class="hide-xs">${esc(t('lb.goldChamps'))}</th>` : ''}
        </tr></thead>
        <tbody>${rest.map(row).join('')}${me ? `<tr class="gap"><td colspan="${cols}">⋯</td></tr>${row(me)}` : ''}</tbody>
      </table></div>` : ''}
      ${group === 'friends' && data.friendCount === 0 ? `<div class="card cta" style="margin-top:12px"><p>${esc(t('lb.friendsEmpty'))}</p><button class="btn btn-gold btn-sm" id="lb-add">${esc(t('fr.add'))}</button></div>` : ''}`;
    $('#lb-add', root)?.addEventListener('click', friendsDialog);
  }

  root.querySelector('#lb-period').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b || b.dataset.p === period) return;
    period = b.dataset.p;
    store.set('ls_lb_period', period);
    load();
  });
  root.querySelector('#lb-group').addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b || b.dataset.g === group) return;
    group = b.dataset.g;
    store.set('ls_lb_group', group);
    load();
  });
  $('#lb-friends', root).addEventListener('click', friendsDialog);
  $('#lb-table', root).addEventListener('click', (e) => {
    if (e.target.closest('a, button')) return;
    const tr = e.target.closest('tr.row');
    if (tr) navigate(`/u/${tr.dataset.slug}`);
  });

  let lastKey = `${state.me?.user?.slug || ''}|${state.me?.stats?.points ?? ''}|${state.me?.user?.publicProfile ?? ''}`;
  const offMe = on('me', () => {
    const key = `${state.me?.user?.slug || ''}|${state.me?.stats?.points ?? ''}|${state.me?.user?.publicProfile ?? ''}`;
    if (key !== lastKey) { lastKey = key; load(); }
  });
  const offFriends = on('friends-changed', () => { if (group === 'friends') load(); });
  await load();
  return () => { offMe(); offFriends(); };
}
