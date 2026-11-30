// Global leaderboard: connected players who opted in, ranked by verified points.
import { api } from './api.js';
import { t, getLang } from './i18n.js';
import { $, esc, fmtNum, on } from './util.js';
import { errorToast, toast, timeText } from './ui.js';
import { state, navigate, connectFlow, setMe } from './app.js';

const avatar = (e) => (e.icon ? `<img src="${e.icon}" alt="" loading="lazy">` : `<span class="avatar-fallback">${esc((e.gameName || '?')[0])}</span>`);

export async function mount(root) {
  root.innerHTML = `
    <header class="page-head">
      <div><div class="eyebrow">LeagueSlots</div><h1>${esc(t('lb.title'))}</h1><p>${esc(t('lb.sub'))}</p></div>
      <div id="lb-me"></div>
    </header>
    <section id="lb-recent" aria-label="${esc(t('lb.recent'))}"></section>
    <section id="lb-table"><p class="empty">${esc(t('loading'))}</p></section>
    <section class="card explain" aria-label="${esc(t('lb.explainTitle'))}">
      <h2>${esc(t('lb.explainTitle'))}</h2>
      <div class="rule"><b class="c">${esc(t('lb.pts50'))}</b><span>– ${esc(t('lb.rule50'))}</span></div>
      <div class="rule"><b class="g">${esc(t('lb.pts200'))}</b><span>– ${esc(t('lb.rule200'))}</span></div>
      <p class="fine">${esc(t('lb.fine'))}</p>
    </section>`;

  async function load() {
    let data;
    try { data = await api('leaderboard'); } catch (err) {
      errorToast(err);
      $('#lb-table', root).innerHTML = `<p class="empty">${esc(t(err.code === 'db_not_configured' ? 'err.db' : 'err.generic'))}</p>`;
      return;
    }
    const lang = getLang();

    // Own status: hidden → offer to show; guest → connect.
    let meHtml = `<span class="pill">${esc(t('lb.players', { n: fmtNum(data.total, lang) }))}</span>`;
    if (!state.me?.user) meHtml += ` <button class="btn btn-outline btn-sm" id="lb-connect">${esc(t('connect'))}</button>`;
    else if (data.me?.private) meHtml += ` <span class="lb-hidden">${esc(t('lb.hidden'))} <button class="link-btn" id="lb-show">${esc(t('lb.makePublic'))}</button></span>`;
    $('#lb-me', root).innerHTML = `<div class="lb-me">${meHtml}</div>`;
    $('#lb-connect', root)?.addEventListener('click', connectFlow);
    $('#lb-show', root)?.addEventListener('click', async () => {
      try { setMe(await api('me/settings', { method: 'PATCH', body: { publicProfile: true } })); toast({ title: t('toast.saved') }); load(); } catch (err) { errorToast(err); }
    });

    // Recent Gold completions.
    $('#lb-recent', root).innerHTML = data.recentGold.length ? `
      <div class="section-label" style="margin-top:0">★ ${esc(t('lb.recent'))}</div>
      <div class="recent">${data.recentGold.map((r) => `
        <a class="card recent-card" href="/u/${esc(r.slug)}" data-link>
          <img src="${r.champion.img}" alt="">
          <div><b>${esc(r.champion.name)}</b><span>${esc(r.buildName || t('spin.gold'))}</span>
            <span>${esc(r.gameName)}<small style="color:var(--dim)">#${esc(r.tagLine)}</small> · ${esc(timeText(r.at))}</span></div>
        </a>`).join('')}</div>` : '';

    if (!data.entries.length) {
      $('#lb-table', root).innerHTML = `<div class="card empty">${esc(t('lb.empty'))}</div>`;
      return;
    }
    const row = (e) => `
      <tr class="row ${e.rank <= 3 ? `top${e.rank}` : ''} ${e.isMe ? 'me' : ''}" data-slug="${esc(e.slug)}">
        <td><span class="rank ${e.rank <= 3 ? `r${e.rank}` : ''}">${e.rank}</span></td>
        <td class="player"><a class="who" href="/u/${esc(e.slug)}" data-link>${avatar(e)}<span><b>${esc(e.gameName)}</b><small>#${esc(e.tagLine)}</small>${e.isTest ? ` <span class="pill" style="padding:2px 6px;font-size:10px">${esc(t('test'))}</span>` : ''}</span></a></td>
        <td class="pts">${fmtNum(e.points, lang)}</td>
        <td class="hide-sm">${fmtNum(e.normalWins, lang)}</td>
        <td class="hide-sm" style="color:var(--gold-2)">${fmtNum(e.goldWins, lang)}</td>
        <td class="hide-xs">${fmtNum(e.champions, lang)}</td>
        <td class="hide-xs" style="color:var(--gold-2)">${fmtNum(e.goldChampions, lang)}</td>
      </tr>`;
    const me = data.me && !data.me.private && data.me.rank > 100 ? data.me : null;
    $('#lb-table', root).innerHTML = `
      <div class="table-wrap"><table class="lb">
        <thead><tr>
          <th scope="col">#</th><th scope="col">${esc(t('lb.player'))}</th><th scope="col">${esc(t('lb.points'))}</th>
          <th scope="col" class="hide-sm">${esc(t('lb.normal'))}</th><th scope="col" class="hide-sm">${esc(t('lb.gold'))}</th>
          <th scope="col" class="hide-xs">${esc(t('lb.champs'))}</th><th scope="col" class="hide-xs">${esc(t('lb.goldChamps'))}</th>
        </tr></thead>
        <tbody>${data.entries.map(row).join('')}${me ? `<tr class="gap"><td colspan="7">⋯</td></tr>${row(me)}` : ''}</tbody>
      </table></div>`;
  }

  $('#lb-table', root).addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const tr = e.target.closest('tr.row');
    if (tr) navigate(`/u/${tr.dataset.slug}`);
  });

  let lastKey = `${state.me?.user?.slug || ''}|${state.me?.stats?.points ?? ''}|${state.me?.user?.publicProfile ?? ''}`;
  const off = on('me', () => {
    const key = `${state.me?.user?.slug || ''}|${state.me?.stats?.points ?? ''}|${state.me?.user?.publicProfile ?? ''}`;
    if (key !== lastKey) { lastKey = key; load(); }
  });
  await load();
  return off;
}
