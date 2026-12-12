// Public player profile (only for players who opted in; owners always see their own).
import { api } from './api.js';
import { t, getLang } from './i18n.js';
import { esc, fmtNum, fmtDate, on, emit } from './util.js';
import { errorToast, toast, positionPill, spinPill, statusPill, timeText, achievementHtml, confirmDialog } from './ui.js';
import { state, settingsDialog, refreshMe } from './app.js';

const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

// Friend button on other players' profiles; both players have to agree.
function friendHtml(f) {
  if (!f) return '';
  if (f === 'friends') return `<span class="pill ok">✓ ${esc(t('fr.friends'))}</span><button class="link-btn" data-fr="remove">${esc(t('fr.remove'))}</button>`;
  if (f === 'outgoing') return `<span class="pill">${esc(t('fr.pending'))}</span><button class="link-btn" data-fr="cancel">${esc(t('fr.cancel'))}</button>`;
  if (f === 'incoming') return `<button class="btn btn-gold btn-sm" data-fr="accept">${esc(t('fr.acceptProfile'))}</button><button class="link-btn" data-fr="decline">${esc(t('fr.decline'))}</button>`;
  return `<button class="btn btn-outline btn-sm" data-fr="add">+ ${esc(t('fr.addProfile'))}</button>`;
}

export async function mount(root, { params }) {
  async function load() {
    root.innerHTML = `<p class="empty">${esc(t('loading'))}</p>`;
    let p;
    try { p = await api(`profile/${encodeURIComponent(params.slug)}`); } catch (err) {
      if (err.status === 404) {
        root.innerHTML = `<div class="card empty" style="margin-top:20px"><h1 class="empty-h">${esc(t('pr.notFound'))}</h1><div style="margin-top:14px"><a class="btn btn-ghost btn-sm" href="/leaderboard" data-link>${esc(t('nav.leaderboard'))}</a></div></div>`;
      } else {
        errorToast(err);
        root.innerHTML = `<div class="empty"><h1 class="empty-h">${esc(t('err.generic'))}</h1></div>`;
      }
      return;
    }
    document.title = `${p.gameName}#${p.tagLine} · LeagueSlots`;
    const lang = getLang();
    const s = p.stats;
    const c = p.collection;
    const done = pct(c.completed, c.total);
    const gold = pct(c.gold, c.total);
    const nf = (v) => new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(v);
    // On phones only the unlocked badges and the three closest ones are shown at first.
    const closest = p.achievements.filter((a) => !a.unlocked).sort((x, y) => y.progress / y.target - x.progress / x.target).slice(0, 3).map((a) => a.id);
    const extraBadges = new Set(p.achievements.filter((a) => !a.unlocked && !closest.includes(a.id)).map((a) => a.id));

    root.innerHTML = `
      <section class="card profile-head">
        ${p.icon ? `<img src="${p.icon}" alt="">` : `<span class="avatar-fallback" style="font-size:32px">${esc(p.gameName[0] || '?')}</span>`}
        <div>
          <h1>${esc(p.gameName)} <small>#${esc(p.tagLine)}</small></h1>
          <div class="result-meta" style="margin-top:10px">
            ${p.rank ? `<span class="pill ${p.rank <= 3 ? 'gold' : ''}">${esc(t('pr.rank'))} #${fmtNum(p.rank, lang)}</span>` : ''}
            ${p.isTest ? `<span class="pill">${esc(t('test'))}</span>` : ''}
            ${p.isOwner ? `<button class="btn btn-ghost btn-sm" id="pr-settings">${esc(t('pr.edit'))}</button>` : ''}
            ${state.me?.user ? friendHtml(p.friendship) : ''}
          </div>
        </div>
        <div class="bigs">
          <div class="big"><b>${fmtNum(s.points, lang)}</b><span>${esc(t('pr.points'))}</span></div>
          <div class="big season"><b>${fmtNum(p.season.points, lang)}</b><span>${esc(t('pr.season'))}${p.season.rank ? ` · #${fmtNum(p.season.rank, lang)}` : ''}</span></div>
        </div>
      </section>
      ${p.isOwner && !p.isPublic ? `<p class="status-line" style="margin:0 0 18px"><span class="ico">ⓘ</span><span>${esc(t('pr.private'))}</span></p>` : ''}
      <div class="stats">
        <div class="card stat"><div class="k">${esc(t('lb.normal'))}</div><div class="v cyan">${fmtNum(s.normalWins, lang)}</div></div>
        <div class="card stat"><div class="k">${esc(t('lb.gold'))}</div><div class="v gold">${fmtNum(s.goldWins, lang)}</div></div>
        <div class="card stat"><div class="k">${esc(t('lb.champs'))}</div><div class="v">${fmtNum(c.completed, lang)}<small style="font-size:16px;color:var(--dim)"> / ${fmtNum(c.total, lang)}</small></div></div>
        <div class="card stat"><div class="k">${esc(t('col.progress'))}</div><div class="v">${nf(done)} %</div><div class="bar-track"><div class="bar-fill" style="width:${done}%"></div></div></div>
        <div class="card stat"><div class="k">${esc(t('col.goldProgress'))}</div><div class="v gold">${nf(gold)} %</div><div class="bar-track"><div class="bar-fill gold" style="width:${gold}%"></div></div></div>
      </div>
      <section class="card panel" style="margin-bottom:18px">
        <div class="eyebrow">★ ${esc(t('ach.title'))} <span class="ach-count">${esc(t('ach.count', { n: p.achievements.filter((a) => a.unlocked).length, total: p.achievements.length }))}</span></div>
        <div class="ach-grid">${p.achievements.map((a) => achievementHtml(a, lang, { extra: extraBadges.has(a.id) })).join('')}</div>
        ${extraBadges.size ? `<button class="link-btn ach-more" id="ach-more">${esc(t('ach.showAll', { n: p.achievements.length }))}</button>` : ''}
      </section>
      <div class="two-col">
        <section class="card panel">
          <div class="eyebrow">${esc(t('pr.collection'))}</div>
          ${c.champions.length ? `<div class="mini-album" style="margin-top:14px">${c.champions.map((ch) => `<img src="${ch.img}" alt="${esc(ch.name)}" title="${esc(`${ch.name} — ${t(`col.state.${ch.state}`)}`)}" class="${ch.state === 'gold' ? 'gold' : ''}" loading="lazy">`).join('')}</div>`
            : `<p class="empty" style="padding:24px 0 8px">${esc(t('pr.none'))}</p>`}
        </section>
        <section class="card panel">
          <div class="eyebrow">★ ${esc(t('pr.funBuilds'))}</div>
          ${p.funBuilds.length ? `<ul class="fun-list">${p.funBuilds.map((f) => `
            <li><img src="${f.champion.img}" alt=""><div><b>${esc(f.champion.name)}</b><span>${esc(f.buildName || t('spin.gold'))}</span></div>
              <div class="when">${positionPill(f.position)}<small>${esc(fmtDate(f.at, lang))}</small></div></li>`).join('')}</ul>`
            : `<p class="empty" style="padding:24px 0 8px">${esc(t('pr.none'))}</p>`}
        </section>
      </div>
      ${p.history ? `<section class="card panel" style="margin-top:18px">
        <div class="eyebrow">${esc(t('pr.history'))}</div>
        ${p.history.length ? `<ul class="hist" style="margin-top:12px">${p.history.map((h) => `
          <li><span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${h.champion ? `<img src="${h.champion.img}" alt="" style="width:32px;height:32px;border-radius:8px"><b style="color:var(--fg)">${esc(h.champion.name)}</b>` : ''}${positionPill(h.position)}${spinPill(h.spinType)}${statusPill(h.status)}</span>
            <span style="text-align:right;white-space:nowrap">${h.points ? `<b style="color:var(--gold-2)">+${fmtNum(h.points, lang)}</b> · ` : ''}<small style="color:var(--dim)">${esc(timeText(h.at))}</small></span></li>`).join('')}</ul>`
          : `<p class="empty" style="padding:24px 0 8px">${esc(t('pr.none'))}</p>`}
      </section>` : ''}`;
    root.querySelector('#pr-settings')?.addEventListener('click', settingsDialog);
    root.querySelector('#ach-more')?.addEventListener('click', (e) => {
      root.querySelector('.ach-grid').classList.add('all');
      e.currentTarget.remove();
    });
    root.querySelector('.profile-head')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-fr]');
      if (!b) return;
      const slug = encodeURIComponent(p.slug);
      const kind = b.dataset.fr;
      if (kind === 'remove' && !(await confirmDialog(t('fr.removeConfirm', { name: `${p.gameName}#${p.tagLine}` }), { ok: t('fr.remove') }))) return;
      b.disabled = true;
      try {
        if (kind === 'add') {
          const r = await api('friends/requests', { method: 'POST', body: { slug: p.slug } });
          toast({ title: t(r.status === 'friends' ? 'fr.nowFriends' : 'fr.sent'), icon: '✓' });
        } else if (kind === 'accept') {
          await api(`friends/requests/${slug}/accept`, { method: 'POST' });
          toast({ title: t('fr.nowFriends'), icon: '✓' });
        } else if (kind === 'decline') await api(`friends/requests/${slug}/decline`, { method: 'POST' });
        else if (kind === 'cancel') await api(`friends/requests/${slug}`, { method: 'DELETE' });
        else if (kind === 'remove') await api(`friends/${slug}`, { method: 'DELETE' });
        await refreshMe();
        emit('friends-changed');
        load();
      } catch (err) { errorToast(err); b.disabled = false; }
    });
  }

  let lastKey = `${state.me?.user?.publicProfile}|${state.me?.user?.publicHistory}|${state.me?.stats?.points}`;
  const off = on('me', () => {
    const key = `${state.me?.user?.publicProfile}|${state.me?.user?.publicHistory}|${state.me?.stats?.points}`;
    if (key !== lastKey) { lastKey = key; load(); }
  });
  const offFriends = on('friends-changed', (e) => { if (e.detail?.from === 'dialog') load(); });
  await load();
  return () => { off(); offFriends(); document.title = 'LeagueSlots'; };
}
