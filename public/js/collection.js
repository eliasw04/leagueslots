// Collection album: every champion, grey → coloured (normal) → gold (Fun Build). Status is never lost.
import { api } from './api.js';
import { t, getLang } from './i18n.js';
import { $, esc, store, fmtNum, fmtDate, on, picSet, dropSrcset } from './util.js';
import { modal, errorToast, spinPill, positionPill, statusPill } from './ui.js';
import { state, connectFlow } from './app.js';

// a champion's larger picture that is missing: its square one shows (errors of pictures do not bubble, hence capture)
document.addEventListener('error', dropSrcset, true);

const FILTERS = ['all', 'open', 'done', 'gold'];
const MATCH = {
  all: () => true,
  open: (c) => c.state === 'none',
  done: (c) => c.state !== 'none', // Gold includes the normal completion.
  gold: (c) => c.state === 'gold',
};

// Accent- and punctuation-insensitive search ("kogmaw" finds Kog'Maw, "nunu" finds Nunu & Willump).
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const SEARCH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

export async function mount(root) {
  let data = null;
  let filter = store.get('ls_col_filter', 'all');
  if (!FILTERS.includes(filter)) filter = 'all';
  let query = '';

  root.innerHTML = `
    <header class="page-head">
      <div><div class="eyebrow">LeagueSlots</div><h1>${esc(t('col.title'))}</h1><p>${esc(t('col.sub'))}</p></div>
    </header>
    <div id="col-cta"></div>
    <div class="stats" id="col-stats"></div>
    <div class="toolbar">
      <label class="search">${SEARCH_ICON}<span class="sr-only">${esc(t('col.search'))}</span>
        <input class="input" id="col-q" type="search" placeholder="${esc(t('col.search'))}" autocomplete="off" spellcheck="false"></label>
      <div class="seg" id="col-filter" role="group" aria-label="${esc(t('a11y.filter'))}"></div>
    </div>
    <div class="album" id="album" aria-live="polite"><p class="empty">${esc(t('loading'))}</p></div>`;

  async function load() {
    try {
      data = await api('collection');
      data.champions.forEach((c) => { c.key = fold(`${c.name} ${c.id}`); });
    } catch (err) {
      errorToast(err);
      $('#album', root).innerHTML = `<p class="empty">${esc(t('err.generic'))}</p>`;
      return;
    }
    renderAll();
  }

  function renderStats() {
    const s = data.stats;
    const lang = getLang();
    const pct = (v) => `${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(v)} %`;
    $('#col-stats', root).innerHTML = `
      <div class="card stat"><div class="k">${esc(t('col.total'))}</div><div class="v">${fmtNum(s.total, lang)}</div></div>
      <div class="card stat"><div class="k">${esc(t('col.completed'))}</div><div class="v cyan">${fmtNum(s.completed, lang)}</div></div>
      <div class="card stat"><div class="k">${esc(t('col.gold'))}</div><div class="v gold">${fmtNum(s.gold, lang)}</div></div>
      <div class="card stat"><div class="k">${esc(t('col.progress'))}</div><div class="v">${pct(s.completedPct)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, s.completedPct)}%"></div></div></div>
      <div class="card stat"><div class="k">${esc(t('col.goldProgress'))}</div><div class="v gold">${pct(s.goldPct)}</div>
        <div class="bar-track"><div class="bar-fill gold" style="width:${Math.min(100, s.goldPct)}%"></div></div></div>`;
    $('#col-cta', root).innerHTML = data.guest
      ? `<div class="card cta"><p>${esc(t('col.guest'))}</p><button class="btn btn-gold btn-sm" id="col-connect">${esc(t('connect'))}</button></div>` : '';
    $('#col-connect', root)?.addEventListener('click', connectFlow);
  }

  function renderFilters() {
    const counts = Object.fromEntries(FILTERS.map((f) => [f, data ? data.champions.filter(MATCH[f]).length : 0]));
    $('#col-filter', root).innerHTML = FILTERS.map((f) => `
      <button data-f="${f}" aria-pressed="${f === filter}">${esc(t(`col.f.${f}`))} <span class="count">${fmtNum(counts[f], getLang())}</span></button>`).join('');
  }

  function tile(c) {
    // gold badge: from the second Gold Spin won with a champion on, the badge says how many there were
    const times = c.state === 'gold' && c.goldDone > 1 ? c.goldDone : 0;
    const mark = c.state === 'gold' ? `★${times ? `<b>${fmtNum(times, getLang())}</b>` : ''}` : c.state === 'normal' ? '✓' : '';
    const label = `${c.name} — ${t(`col.state.${c.state}`)}${times ? ` — ${t('col.goldTimes', { n: fmtNum(times, getLang()) })}` : ''}`;
    return `<button class="tile ${c.state === 'none' ? '' : c.state}" data-id="${esc(c.id)}" aria-label="${esc(label)}">
      <span class="frame"><img src="${c.img}"${picSet(c.img)} alt="" loading="lazy" decoding="async" width="120" height="120">${mark ? `<span class="mark ${times ? 'n' : ''}" aria-hidden="true">${mark}</span>` : ''}</span>
      <span class="nm">${esc(c.name)}</span>
    </button>`;
  }

  function renderAlbum() {
    const q = fold(query);
    const list = data.champions.filter((c) => MATCH[filter](c) && (!q || c.key.includes(q)));
    $('#album', root).innerHTML = list.length ? list.map(tile).join('') : `<p class="empty">${esc(t('col.none'))}</p>`;
  }

  function renderAll() {
    renderStats();
    renderFilters();
    renderAlbum();
  }

  async function openDetail(id) {
    const c = data.champions.find((x) => x.id === id);
    if (!c) return;
    const lang = getLang();
    const head = (s) => `<div class="detail-head">
        <img src="${c.img}"${picSet(c.img)} alt="" class="${s === 'gold' ? 'gold-frame' : s === 'none' ? 'grey' : ''}">
        <div><h2>${esc(c.name)}</h2><span class="pill ${s === 'gold' ? 'gold' : s === 'normal' ? 'cyan' : ''}">${s === 'gold' ? '★ ' : s === 'normal' ? '✓ ' : ''}${esc(t(`col.state.${s}`))}</span></div>
      </div>`;
    if (data.guest) {
      modal(`${head('none')}<p style="color:var(--fg-2)">${esc(t('col.guest'))}</p>
        <div style="display:flex;justify-content:flex-end;margin-top:14px"><button class="btn btn-gold btn-sm" id="d-connect">${esc(t('connect'))}</button></div>`, { label: c.name })
        .el.querySelector('#d-connect').addEventListener('click', connectFlow);
      return;
    }
    const dlg = modal(`${head(c.state)}<p class="empty" style="padding:16px">${esc(t('loading'))}</p>`, { label: c.name });
    let d;
    try { d = await api(`collection/${encodeURIComponent(id)}`); } catch (err) { errorToast(err); return; }
    if (!dlg.el.isConnected) return;
    const gb = d.goldBuilds; // the champion's Fun Builds: { total, done, left } (a won one does not come again)
    dlg.el.querySelector('.dialog').innerHTML = `<button class="icon-btn x" data-close aria-label="${esc(t('close'))}">✕</button>
      ${head(d.state)}
      <dl class="kv">
        <div><dt>${esc(t('col.wins'))}</dt><dd>${fmtNum(d.wins, lang)}</dd></div>
        <div><dt>${esc(t('col.points'))}</dt><dd style="color:var(--gold-2)">${fmtNum(d.points, lang)}</dd></div>
        <div><dt>${esc(t('col.normalDone'))}</dt><dd style="color:var(--cyan)">${fmtNum(d.normalDone, lang)}</dd></div>
        <div><dt>${esc(t('col.goldDone'))}</dt><dd style="color:var(--gold-2)">${fmtNum(d.goldDone, lang)}</dd></div>
        ${gb?.total ? `<div><dt>${esc(t('col.funBuilds'))}</dt><dd style="color:var(--gold-2)">${fmtNum(gb.done, lang)} / ${fmtNum(gb.total, lang)}</dd></div>` : ''}
        <div ${gb?.total ? '' : 'style="grid-column:1/-1"'}><dt>${esc(t('col.first'))}</dt><dd style="font-size:18px">${esc(fmtDate(d.firstDone, lang))}</dd></div>
      </dl>
      ${gb?.total && gb.done ? `<p class="detail-note">${esc(gb.left ? t('col.goldLeft', { n: fmtNum(gb.left, lang) }) : t('col.goldAll', { champion: d.name }))}</p>` : ''}
      ${d.history.length ? `<div class="section-label">${esc(t('col.history'))}</div>
        <ul class="hist">${d.history.map((h) => `<li><span style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${positionPill(h.position)}${spinPill(h.spinType)}${statusPill(h.status)}${h.buildName ? `<small class="hist-build">${esc(h.buildName)}</small>` : ''}</span>
          <span style="text-align:right">${h.points ? `<b style="color:var(--gold-2)">+${fmtNum(h.points, lang)}</b><br>` : ''}<small style="color:var(--dim)">${esc(fmtDate(h.at, lang))}</small></span></li>`).join('')}</ul>` : ''}`;
  }

  $('#col-q', root).addEventListener('input', (e) => { query = e.target.value; if (data) renderAlbum(); });
  $('#col-filter', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b || !data) return;
    filter = b.dataset.f;
    store.set('ls_col_filter', filter);
    renderFilters();
    renderAlbum();
  });
  $('#album', root).addEventListener('click', (e) => {
    const b = e.target.closest('.tile');
    if (b) openDetail(b.dataset.id);
  });

  // Reload when the account changes (connect, disconnect) or a challenge resolves.
  let lastKey = `${state.me?.user?.slug || ''}|${state.me?.stats?.champions ?? ''}|${state.me?.stats?.goldChampions ?? ''}`;
  const off = on('me', () => {
    const key = `${state.me?.user?.slug || ''}|${state.me?.stats?.champions ?? ''}|${state.me?.stats?.goldChampions ?? ''}`;
    if (key !== lastKey) { lastKey = key; load(); }
  });

  renderFilters();
  await load();
  return off;
}
