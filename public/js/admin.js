// Admin area (/admin): champion pools, Fun Builds, standard builds and the patch check. The server checks the password
// (ADMIN_PASSWORD, HttpOnly cookie) and validates every change; this page only edits drafts and shows the answer.
import { api } from './api.js';
import { t, getLang } from './i18n.js';
import { $, esc, patchName } from './util.js';
import { toast, errorToast, timeText, confirmDialog, modal, closeModal } from './ui.js';
import { POSITIONS, ICON } from './positions.js';
import { convertBuildsFile, convertFunBuildsFile } from './buildimport.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const LISTS = ['core', 'optional', 'situational', 'boots'];
const CLASSES = ['Fighter', 'Mage', 'Assassin', 'Tank', 'Marksman', 'Support'];
const clone = (o) => JSON.parse(JSON.stringify(o ?? {}));

// Next automatic run of the weekly check (vercel.json: Mondays 06:41 UTC).
function nextRun(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 6, 41));
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  if (d <= now) d.setUTCDate(d.getUTCDate() + 7);
  return d;
}

export async function mount(root) {
  document.title = 'Admin · LeagueSlots';
  let data = null;
  let tab = 'check';
  let pools = null;   // draft: { TOP: Set(championId), … }
  let builds = null;  // draft: { curated, themes, policy }
  let open = null;    // build being edited, e.g. "curated:Teemo" or "theme:apnuke"
  let std = null;     // draft of the standard builds: { "<champion name>": { POSITION: build } }
  let stdOpen = null; // standard build being edited: "Ahri|MIDDLE"
  let stdImport = null; // what the last import of a builds file brought (shown until it is saved or discarded)
  let funImport = null; // the same for a file of fun builds
  let dropped = [];   // pool entries that no longer exist on this patch
  const filter = { q: '', none: false };
  const stdFilter = { q: '', missing: false };
  const dirty = { pools: false, builds: false, std: false };
  const problems = { pools: [], builds: [], std: [] };
  let champs = [];
  let byNorm = new Map();
  let byId = new Map();
  let itemSet = new Set();

  const champIcon = (id) => `https://ddragon.leagueoflegends.com/cdn/${data.version}/img/champion/${id}.png`;
  const sourceText = (kind) => t(data.source[kind === 'pools' ? 'pools' : 'funbuilds'] === 'admin' ? 'adm.src.admin' : 'adm.src.file');

  const anyDirty = () => dirty.pools || dirty.builds || dirty.std;
  const onBeforeUnload = (e) => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);

  // Takes the server state; `which` says which drafts start over from it.
  function adopt(d, which = ['pools', 'builds', 'std']) {
    data = d;
    champs = d.options.champions.slice().sort((a, b) => a.name.localeCompare(b.name, 'en'));
    byNorm = new Map(champs.map((c) => [norm(c.name), c]));
    byId = new Map(champs.map((c) => [c.id, c]));
    itemSet = new Set((d.options.itemNames || d.options.items.map((i) => i.name)).map((n) => norm(n))); // what counts as a known item
    if (which.includes('pools')) {
      dropped = [];
      pools = Object.fromEntries(POSITIONS.map((p) => [p, new Set((d.pools[p] || []).map((name) => {
        const c = byNorm.get(norm(name));
        if (!c && !dropped.includes(name)) dropped.push(name);
        return c?.id;
      }).filter(Boolean))]));
      dirty.pools = dropped.length > 0;
      problems.pools = [];
    }
    if (which.includes('builds')) {
      builds = { curated: clone(d.funbuilds.curated), themes: clone(d.funbuilds.themes), policy: clone(d.funbuilds.policy) };
      dirty.builds = false;
      problems.builds = [];
      funImport = null;
    }
    if (which.includes('std')) {
      std = clone(d.stdbuilds?.builds);
      dirty.std = false;
      problems.std = [];
      stdImport = null;
    }
  }

  async function load() {
    root.innerHTML = `<p class="empty">${esc(t('loading'))}</p>`;
    try {
      adopt(await api('admin/data'));
      renderApp();
    } catch (err) {
      if (err.status === 401) renderLogin();
      else if (err.code === 'admin_disabled') renderGate(t('adm.disabled'));
      else { errorToast(err); renderGate(t(err.code === 'db_not_configured' ? 'err.db' : 'err.generic')); }
    }
  }

  /* ---------- sign in ---------- */
  function renderGate(text) {
    root.innerHTML = `<section class="card panel adm-gate"><div class="eyebrow">LeagueSlots</div><h1>${esc(t('adm.title'))}</h1><p class="sub">${esc(text)}</p></section>`;
  }

  function renderLogin() {
    root.innerHTML = `<section class="card panel adm-gate">
      <div class="eyebrow">LeagueSlots</div>
      <h1>${esc(t('adm.title'))}</h1>
      <p class="sub">${esc(t('adm.loginSub'))}</p>
      <form id="adm-login" class="adm-login">
        <label class="field">${esc(t('adm.password'))}<input class="input" type="password" name="password" autocomplete="current-password" required></label>
        <button class="btn btn-gold" type="submit">${esc(t('adm.login'))}</button>
      </form>
    </section>`;
    const form = $('#adm-login', root);
    form.password.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        await api('admin/login', { method: 'POST', body: { password: form.password.value } });
        await load();
      } catch (err) {
        btn.disabled = false;
        if (err.code === 'wrong_password') { toast({ title: t('adm.wrong'), kind: 'error', icon: '!' }); form.password.select(); } else errorToast(err);
      }
    });
  }

  /* ---------- layout ---------- */
  function renderApp() {
    root.innerHTML = `
      <header class="page-head">
        <div><div class="eyebrow">LeagueSlots</div><h1>${esc(t('adm.title'))}</h1><p>${esc(t('adm.sub', { version: patchName(data.version) }))}</p></div>
        <div class="lb-me"><button class="btn btn-ghost btn-sm" id="adm-logout">${esc(t('adm.logout'))}</button></div>
      </header>
      <div class="lb-controls">
        <div class="seg" id="adm-tabs" role="group">
          <button data-tab="check">${esc(t('adm.tab.check'))}</button>
          <button data-tab="pools">${esc(t('adm.tab.pools'))}<span class="count" data-dot="pools"></span></button>
          <button data-tab="builds">${esc(t('adm.tab.builds'))}<span class="count" data-dot="builds"></span></button>
          <button data-tab="std">${esc(t('adm.tab.std'))}<span class="count" data-dot="std"></span></button>
        </div>
      </div>
      <section id="adm-body"></section>
      <datalist id="adm-items">${data.options.items.map((i) => `<option value="${esc(i.name)}"></option>`).join('')}</datalist>
      <datalist id="adm-champs">${champs.map((c) => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>`;
    $('#adm-logout', root).addEventListener('click', async () => {
      if (anyDirty() && !(await confirmDialog(t('adm.leaveConfirm'), { ok: t('adm.logout') }))) return;
      try { await api('admin/logout', { method: 'POST' }); } catch { /* signed out anyway */ }
      dirty.pools = false; dirty.builds = false; dirty.std = false;
      renderLogin();
    });
    $('#adm-tabs', root).addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]');
      if (b && b.dataset.tab !== tab) { tab = b.dataset.tab; renderTab(); }
    });
    const body = $('#adm-body', root);
    body.addEventListener('click', onClick);
    body.addEventListener('change', onChange);
    body.addEventListener('input', onInput);
    body.addEventListener('keydown', onKeydown);
    body.addEventListener('submit', onSubmit);
    renderTab();
  }

  function renderTab() {
    root.querySelectorAll('#adm-tabs [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    const body = $('#adm-body', root);
    body.innerHTML = tab === 'check' ? checkHtml() : tab === 'pools' ? poolsHtml() : tab === 'std' ? stdHtml() : buildsHtml();
    if (tab === 'pools') applyFilter();
    if (tab === 'std') applyStdFilter();
    showDirty();
  }

  function showDirty() {
    root.querySelectorAll('[data-dot]').forEach((el) => { el.textContent = dirty[el.dataset.dot] ? '●' : ''; });
    root.querySelectorAll('[data-dirty]').forEach((el) => { el.hidden = !dirty[el.dataset.dirty]; });
    // The save bar follows the window only while there is something to save.
    root.querySelectorAll('[data-bar]').forEach((el) => el.classList.toggle('sticky', dirty[el.dataset.bar]));
  }
  const setDirty = (kind) => { dirty[kind] = true; showDirty(); };

  const areaLabel = (area) => t(area === 'pools' ? 'adm.tab.pools' : area === 'stdbuilds' ? 'adm.tab.std' : 'adm.tab.builds');
  const problemList = (list) => `<ul class="adm-problems">${list.map((p) => `<li><span class="pill mini">${esc(areaLabel(p.area))}</span><span>${esc(p.message)}</span></li>`).join('')}</ul>`;

  // (standard builds exist in the admin's version only: there is no file to go back to)
  const saveBar = (kind) => `<div class="adm-save card" data-bar="${kind}">
      <button class="btn btn-gold btn-sm" data-act="save" data-kind="${kind}">${esc(t('adm.save'))}</button>
      <span class="adm-dirty" data-dirty="${kind}" hidden>${esc(t('adm.unsaved'))} · <button class="link-btn" data-act="discard" data-kind="${kind}">${esc(t('adm.discard'))}</button></span>
      <span class="spacer"></span>
      ${kind === 'std' ? '' : `<small>${esc(sourceText(kind))}</small>
      ${data.source[kind === 'pools' ? 'pools' : 'funbuilds'] === 'admin' ? `<button class="link-btn" data-act="reset" data-kind="${kind}">${esc(t('adm.reset'))}</button>` : ''}`}
    </div>`;

  /* ---------- patch check ---------- */
  function checkHtml() {
    const pc = data.patchCheck;
    const when = new Intl.DateTimeFormat(getLang(), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(nextRun());
    return `<div class="card panel">
      <div class="adm-kv">
        <div><span>${esc(t('adm.patch'))}</span><b title="${esc(`Riot Data Dragon ${data.version}`)}">${esc(patchName(data.version))}</b></div>
        <div><span>${esc(t('adm.lastCheck'))}</span><b>${esc(pc ? timeText(pc.checkedAt) : t('adm.never'))}</b></div>
        <div><span>${esc(t('adm.result'))}</span><b class="${pc ? (pc.ok ? 'ok' : 'warn') : ''}">${esc(pc ? (pc.ok ? t('adm.ok') : t('adm.problemsN', { n: pc.problems.length })) : '—')}</b></div>
        <div><span>${esc(t('adm.nextRun'))}</span><b>${esc(when)}</b></div>
        <div><span>${esc(t('adm.webhook'))}</span><b>${esc(data.webhook ? t('on') : t('adm.webhookOff'))}</b></div>
        <div><span>${esc(t('adm.tab.pools'))} · ${esc(t('adm.tab.builds'))}</span><b>${esc(sourceText('pools'))} · ${esc(sourceText('builds'))}</b></div>
      </div>
      <div class="ch-actions" style="margin-top:16px">
        <button class="btn btn-gold btn-sm" data-act="run">${esc(t('adm.checkNow'))}</button>
        <span class="ch-timer">${esc(t('adm.checkHint'))}</span>
      </div>
      ${pc?.previousVersion && pc.previousVersion !== pc.version ? `<p class="status-line"><span class="ico">ⓘ</span><span>${esc(t('adm.newPatch', patchName(pc.previousVersion) === patchName(pc.version) ? { from: pc.previousVersion, to: pc.version } : { from: patchName(pc.previousVersion), to: patchName(pc.version) }))}</span></p>` : ''}
      ${pc?.outdatedBuilds?.length ? `<p class="status-line"><span class="ico">ⓘ</span><span>${esc(t('adm.stdOutdated', { list: pc.outdatedBuilds.map((o) => `${o.n} × Patch ${o.patch}`).join(', ') }))}</span></p>` : ''}
      ${pc?.problems?.length ? `<div class="section-label">${esc(t('adm.problems'))}</div>${problemList(pc.problems)}` : ''}
      ${pc?.newChampions?.length ? `<div class="section-label">${esc(t('adm.newChamps'))}</div>
        <p class="item-legend" style="margin-top:0">${esc(t('adm.newChampsHint'))}</p>
        <ul class="adm-new">${pc.newChampions.map((c) => `<li><img src="${champIcon(c.id)}" alt=""><b>${esc(c.name)}</b><span class="pill"><img src="${ICON[c.position]}" alt="" style="width:16px;height:16px">${esc(t(`pos.${c.position}`))}</span></li>`).join('')}</ul>
        <div class="ch-actions"><button class="btn btn-outline btn-sm" data-act="add-new">${esc(t('adm.addNew'))}</button></div>` : ''}
    </div>
    ${mapHtml()}`;
  }

  // Which map the stage shows: it follows League's winter map on its own; the operator can decide instead.
  function mapHtml() {
    const m = data.map;
    if (!m) return '';
    const sig = m.signal;
    const found = !sig?.okAt ? t('adm.map.unknown') : sig.winter.length ? sig.winter.join(', ') : t('adm.map.noWinter');
    return `<div class="card panel">
      <div class="eyebrow">${esc(t('adm.map.title'))}</div>
      <p class="sub">${esc(t('adm.map.hint'))}</p>
      <div class="adm-kv" style="margin-top:14px">
        <div><span>${esc(t('adm.map.now'))}</span><b class="${m.theme !== 'classic' ? 'ok' : ''}">${esc(m.theme === 'winter' ? `❄ ${t('adm.map.winter')}` : t(`adm.map.${m.theme}`))}</b></div>
        <div><span>${esc(t('adm.map.why'))}</span><b>${esc(t(`adm.map.reason.${m.reason}`))}</b></div>
        <div><span>${esc(t('adm.map.inGame'))}</span><b>${esc(found)}</b></div>
        <div><span>${esc(t('adm.map.checked'))}</span><b class="${sig?.error ? 'warn' : ''}">${esc(sig?.checkedAt ? `${timeText(sig.checkedAt)}${sig.error ? ` · ${t('adm.map.failed')}` : ''}` : t('adm.never'))}</b></div>
      </div>
      ${sig?.added?.length || sig?.removed?.length ? `<p class="status-line"><span class="ico">ⓘ</span><span>${sig.added.length ? `${esc(t('adm.map.added'))} ${esc(sig.added.join(', '))}. ` : ''}${sig.removed.length ? `${esc(t('adm.map.removed'))} ${esc(sig.removed.join(', '))}.` : ''}</span></p>` : ''}
      <div class="ch-actions" style="margin-top:16px">
        <div class="seg" id="adm-map" role="group" aria-label="${esc(t('adm.map.title'))}" style="flex-wrap:wrap">
          ${['auto', 'winter', 'classic', 'bloodmoon', 'highnoon', 'katarina'].map((mode) => `<button data-act="map-mode" data-mode="${mode}" aria-pressed="${m.mode === mode}">${esc(t(`adm.map.mode.${mode}`))}</button>`).join('')}
        </div>
        <span class="ch-timer">${esc(t('adm.map.modeHint'))} ${esc(t('adm.map.themedHint'))}</span>
      </div>
    </div>`;
  }

  /* ---------- pools ---------- */
  function poolsHtml() {
    return `<div class="card panel">
      <p class="sub" style="margin-top:0">${esc(t('adm.poolsHint'))}</p>
      ${dropped.length ? `<p class="status-line warn"><span class="ico">!</span><span>${esc(t('adm.dropped', { names: dropped.join(', ') }))}</span></p>` : ''}
      <div class="adm-toolbar">
        <input class="input" id="adm-q" type="search" placeholder="${esc(t('adm.search'))}" value="${esc(filter.q)}" autocomplete="off">
        <label class="adm-check"><input type="checkbox" id="adm-none" ${filter.none ? 'checked' : ''}> ${esc(t('adm.onlyNone'))}</label>
      </div>
      <div class="adm-pools-wrap"><table class="adm-pools">
        <thead><tr><th scope="col">${esc(t('adm.champion'))}</th>${POSITIONS.map((p) => `<th scope="col" title="${esc(t(`pos.${p}`))}"><img src="${ICON[p]}" alt="${esc(t(`pos.${p}`))}"><span data-count="${p}">${pools[p].size}</span></th>`).join('')}</tr></thead>
        <tbody>${champs.map((c) => {
          const none = POSITIONS.every((p) => !pools[p].has(c.id));
          return `<tr data-id="${esc(c.id)}" class="${none ? 'none' : ''}">
            <th scope="row"><span class="adm-champ"><img src="${champIcon(c.id)}" alt="" loading="lazy">${esc(c.name)}</span></th>
            ${POSITIONS.map((p) => `<td><input type="checkbox" data-pos="${p}" aria-label="${esc(`${c.name} · ${t(`pos.${p}`)}`)}" ${pools[p].has(c.id) ? 'checked' : ''}></td>`).join('')}
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>
    ${problems.pools.length ? `<div class="card panel"><div class="section-label" style="margin-top:0">${esc(t('adm.problems'))}</div>${problemList(problems.pools)}</div>` : ''}
    ${saveBar('pools')}`;
  }

  function applyFilter() {
    const q = norm(filter.q);
    root.querySelectorAll('.adm-pools tbody tr').forEach((tr) => {
      const c = byId.get(tr.dataset.id);
      tr.hidden = !((!q || norm(c.name).includes(q)) && (!filter.none || tr.classList.contains('none')));
    });
  }

  const poolsBody = () => Object.fromEntries(POSITIONS.map((p) => [p, [...pools[p]].map((id) => byId.get(id)?.name).filter(Boolean).sort((a, b) => a.localeCompare(b, 'en'))]));

  /* ---------- fun builds ---------- */
  function buildForm(kind, raw) {
    const o = data.options;
    const sel = (name, options, value) => {
      const list = value && !options.some((x) => norm(x) === norm(value)) ? [value, ...options] : options;
      return `<select class="input" name="${name}"><option value="">—</option>${list.map((x) => `<option ${value && norm(x) === norm(value) ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
    };
    const label = (l) => t(kind === 'std' && l === 'core' ? 'adm.stdCore' : kind === 'theme' && (l === 'core' || l === 'optional') ? `adm.${l}Pool` : `adm.${l}`);
    return `<div class="bform">
      <div class="bgrid">
        ${kind === 'std' ? '' : `<label class="field">${esc(t('adm.name'))}<input class="input" name="name" value="${esc(raw.name || '')}" maxlength="60"></label>`}
        <label class="field">${esc(t('adm.keystone'))}${sel('keystone', o.keystones, raw.keystone)}</label>
        <label class="field">${esc(t('adm.secondary'))}${sel('secondary', o.styles, raw.secondary)}</label>
        <label class="field">${esc(t('adm.spell1'))}${sel('spell0', o.spells, raw.spells?.[0])}</label>
        <label class="field">${esc(t('adm.spell2'))}${sel('spell1', o.spells, raw.spells?.[1])}</label>
        ${kind === 'curated' || kind === 'std' ? `
        <label class="field">${esc(t('adm.skill'))}<input class="input" name="skill" value="${esc(raw.skill || '')}" placeholder="Q > E > W" maxlength="20"></label>` : ''}
        ${kind === 'curated' ? `
        <label class="field">${esc(t('adm.minCore'))}<input class="input" type="number" name="minCore" min="1" max="6" value="${esc(raw.minCore ?? '')}"></label>` : ''}
      </div>
      ${LISTS.map((l) => `<div class="section-label">${esc(label(l))}</div>
        <div class="chips" data-list="${l}">${(raw[l] || []).map(chipHtml).join('')}<input class="input chip-input" list="adm-items" placeholder="${esc(t('adm.addItem'))}" aria-label="${esc(label(l))}" autocomplete="off"></div>`).join('')}
      <p class="item-legend">${esc(t(kind === 'std' ? 'adm.stdFormHint' : 'adm.formHint'))}</p>
      ${kind === 'curated' ? `<div class="section-label">${esc(t('adm.funRoles'))}</div>
        <div class="adm-tchips">${POSITIONS.map((p) => `<button type="button" class="tchip" data-act="fun-role" data-pos="${p}" aria-pressed="${(raw.roles || []).includes(p)}">${esc(t(`pos.${p}`))}</button>`).join('')}</div>
        <p class="item-legend">${esc(t('adm.funRolesHint'))}</p>
        ${raw.by ? `<p class="item-legend adm-credit">${esc(t('adm.funBy'))}: ${[raw.by.author ? esc(raw.by.author) : '', raw.by.source ? (raw.by.url ? `<a href="${esc(raw.by.url)}" target="_blank" rel="noopener noreferrer">${esc(raw.by.source)} ↗</a>` : esc(raw.by.source)) : '', raw.by.patch ? `Patch ${esc(raw.by.patch)}` : ''].filter(Boolean).join(' · ')}</p>` : ''}
        ${raw.idea ? `<p class="item-legend">${esc(raw.idea)}</p>` : ''}` : ''}
    </div>`;
  }

  function chipHtml(name) {
    return `<span class="chip ${itemSet.has(norm(name)) ? '' : 'bad'}" data-v="${esc(name)}">${esc(name)}<button type="button" data-act="chip-rm" aria-label="${esc(`${t('adm.delete')}: ${name}`)}">×</button></span>`;
  }

  function buildRow(kind, key, raw) {
    const id = `${kind}:${key}`;
    const c = kind === 'curated' ? byNorm.get(norm(raw.champion || key)) : null; // (a champion's second build names it inside)
    const isOpen = open === id;
    const roles = kind === 'curated' && raw.roles?.length ? ` · ${raw.roles.map((p) => t(`pos.${p}`)).join(', ')}` : '';
    return `<div class="adm-build ${isOpen ? 'open' : ''}" data-build="${esc(id)}">
      <div class="adm-build-head">
        ${c ? `<img src="${champIcon(c.id)}" alt="" loading="lazy">` : '<span class="adm-theme-ic" aria-hidden="true">◆</span>'}
        <span class="adm-build-title"><b>${esc(c?.name || key)}</b><small>${esc(`${raw.name || '—'}${roles}`)}</small></span>
        <button class="btn btn-ghost btn-sm" data-act="toggle">${esc(isOpen ? t('adm.done') : t('adm.edit'))}</button>
        <button class="link-btn" data-act="delete">${esc(t('adm.delete'))}</button>
      </div>
      ${isOpen ? buildForm(kind, raw) : ''}
    </div>`;
  }

  function buildsHtml() {
    const curated = Object.entries(builds.curated).sort(([a], [b]) => a.localeCompare(b, 'en'));
    const themes = Object.entries(builds.themes);
    return `
      <div class="card panel">
        <div class="eyebrow">${esc(t('adm.curated'))}</div>
        <p class="sub">${esc(t('adm.curatedHint'))}</p>
        <form class="adm-add" data-form="curated">
          <input class="input" name="entry" list="adm-champs" placeholder="${esc(t('adm.champion'))}" required autocomplete="off" aria-label="${esc(t('adm.champion'))}">
          <button class="btn btn-outline btn-sm" type="submit">${esc(t('adm.newBuild'))}</button>
        </form>
        <p class="adm-imp"><label class="btn btn-outline btn-sm adm-file">${esc(t('adm.funImport'))}<input type="file" id="adm-fimport" accept="application/json,.json" hidden></label>
          ${funTaken().length ? `<button type="button" class="link-btn" data-act="fun-remove-taken">${esc(t('adm.funRemoveTaken'))}</button>` : ''}</p>
        ${funImportHtml()}
        <div class="adm-builds">${curated.map(([key, raw]) => buildRow('curated', key, raw)).join('')}</div>
      </div>
      <div class="card panel">
        <div class="eyebrow">${esc(t('adm.themes'))}</div>
        <p class="sub">${esc(t('adm.themesHint'))}</p>
        <form class="adm-add" data-form="theme">
          <input class="input" name="entry" placeholder="${esc(t('adm.themeKey'))}" pattern="[a-z0-9_]{2,30}" required autocomplete="off" aria-label="${esc(t('adm.themeKey'))}">
          <button class="btn btn-outline btn-sm" type="submit">${esc(t('adm.newTheme'))}</button>
        </form>
        <div class="adm-builds">${themes.map(([key, raw]) => buildRow('theme', key, raw)).join('')}</div>
      </div>
      <div class="card panel">
        <div class="eyebrow">${esc(t('adm.policy'))}</div>
        <p class="sub">${esc(t('adm.policyHint'))}</p>
        <div class="table-wrap"><table class="adm-policy">
          <thead><tr><th></th><th scope="col">${esc(t('adm.dmg.AD'))}</th><th scope="col">${esc(t('adm.dmg.AP'))}</th></tr></thead>
          <tbody>${CLASSES.map((cls) => `<tr><th scope="row">${esc(t(`adm.class.${cls}`))}</th>${['AD', 'AP'].map((type) => `<td><div class="adm-tchips">${themes.map(([key, th]) => `
            <button type="button" class="tchip" data-act="policy" data-type="${type}" data-cls="${cls}" data-theme="${esc(key)}" aria-pressed="${(builds.policy[type]?.[cls] || []).includes(key)}">${esc(th.name || key)}</button>`).join('')}</div></td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>
      </div>
      ${problems.builds.length ? `<div class="card panel"><div class="section-label" style="margin-top:0">${esc(t('adm.problems'))}</div>${problemList(problems.builds)}</div>` : ''}
      ${saveBar('builds')}`;
  }

  // The hand-made builds of one champion (stored under its name, or under another key with the champion inside).
  const curatedKeys = (name) => Object.keys(builds.curated).filter((k) => norm(builds.curated[k].champion || k) === norm(name));

  // Import of a file of fun builds (see buildimport.js): only the champions in the file are touched. Their
  // hand-made builds so far are replaced by the ones in the file; everything else stays. Nothing is stored
  // before "Save".
  async function importFunBuilds(fileInput) {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    let out;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('too_large');
      out = convertFunBuildsFile(JSON.parse(await file.text()), { boughtAs: data.options.boughtAs || {}, champions: champs.map((c) => c.name) });
      if (!out.info.builds) throw new Error('empty');
    } catch {
      toast({ title: t('adm.funImportBad'), kind: 'error', icon: '!' });
      return;
    }
    const names = [...new Set(out.entries.map((e) => e.champion))];
    const replaced = names.filter((n) => curatedKeys(n).length);
    for (const n of names) for (const k of curatedKeys(n)) delete builds.curated[k];
    for (const e of out.entries) builds.curated[e.key] = e.build;
    // A champion whose build so far fitted every position may now have positions without a hand-made build
    // (the new builds are made for certain roles): there it gets a generated one again. Say where.
    const rolled = (name) => POSITIONS.filter((p) => pools[p].has(byNorm.get(norm(name))?.id));
    const lost = replaced.map((n) => {
      const mine = out.entries.filter((e) => e.champion === n).map((e) => e.build);
      const open = mine.some((b) => !b.roles?.length) ? [] : rolled(n).filter((p) => !mine.some((b) => b.roles.includes(p)));
      return open.length ? `${n} ${open.map((p) => t(`pos.${p}`)).join('/')}` : '';
    }).filter(Boolean);
    funImport = { ...out.info, replaced, lost, entries: out.entries.map((e) => ({ champion: e.champion, name: e.build.name, roles: e.build.roles || [] })) };
    open = null;
    problems.builds = [];
    dirty.builds = true;
    renderTab();
    toast({ title: t('adm.funImported', { builds: out.info.builds, champions: out.info.champions }), icon: '+' });
  }

  // The fun builds taken over from community guides: they are the ones that name whose idea they are.
  const funTaken = () => Object.keys(builds.curated).filter((k) => builds.curated[k]?.by);

  // Imported builds made only for positions their champion is not rolled on (they would never come up).
  const funOutside = () => (funImport?.entries || []).filter((e) => e.roles.length && !e.roles.some((p) => pools[p].has(byNorm.get(norm(e.champion))?.id)));

  function funImportHtml() {
    const i = funImport;
    if (!i) return '';
    const outside = funOutside();
    const lines = [
      esc(t('adm.funImportSum', { builds: i.builds, champions: i.champions, source: i.sources.join(', ') || '—' })),
      i.replaced.length ? esc(t('adm.funImportReplaced', { list: i.replaced.join(', ') })) : '',
      i.lost.length ? esc(t('adm.funImportLost', { list: i.lost.join(', ') })) : '',
      i.incomplete.length || i.unknownChampions.length ? esc(t('adm.funImportSkipped', { list: [...i.incomplete, ...i.unknownChampions].join(', ') })) : '',
      outside.length ? `${esc(t('adm.funImportOutside', { list: outside.map((e) => `${e.champion} ${e.roles.map((p) => t(`pos.${p}`)).join('/')} (${e.name})`).join(', ') }))} <button type="button" class="link-btn" data-act="fun-add-roles">${esc(t('adm.funAddRoles'))}</button>` : '',
      esc(t('adm.stdImportSave')),
    ].filter(Boolean);
    return `<div class="status-line adm-imported"><span class="ico">ⓘ</span><span>${lines.join('<br>')}</span></div>`;
  }

  const buildStore = (kind) => (kind === 'curated' ? builds.curated : builds.themes);
  const rowKey = (el) => {
    const id = el.closest('[data-build]').dataset.build;
    const i = id.indexOf(':');
    return { kind: id.slice(0, i), key: id.slice(i + 1) };
  };

  // Copies the open form into the draft (unknown fields of the build are kept).
  function syncForm(form) {
    const { kind, key } = rowKey(form);
    const v = (n) => form.querySelector(`[name="${n}"]`)?.value.trim() ?? '';
    if (kind === 'std') {
      const [name, pos] = key.split('|');
      const lists = Object.fromEntries(LISTS.map((l) => [l, [...form.querySelectorAll(`[data-list="${l}"] .chip`)].map((c) => c.dataset.v)]));
      const hadSource = Boolean(stdGet(name, pos)?.src);
      stdSet(name, pos, stdEdited(stdGet(name, pos), { keystone: v('keystone'), secondary: v('secondary'), spells: [v('spell0'), v('spell1')].filter(Boolean), skill: v('skill'), ...lists }));
      if (hadSource && !stdGet(name, pos)?.src) form.closest('[data-build]').querySelector('.adm-taken')?.remove(); // it is the operator's own build now
      stdRefresh(name);
      setDirty('std');
      return;
    }
    const store = buildStore(kind);
    const next = { ...store[key], name: v('name'), keystone: v('keystone'), secondary: v('secondary'), spells: [v('spell0'), v('spell1')].filter(Boolean) };
    for (const l of LISTS) next[l] = [...form.querySelectorAll(`[data-list="${l}"] .chip`)].map((c) => c.dataset.v);
    if (kind === 'curated') {
      if (v('skill')) next.skill = v('skill'); else delete next.skill;
      const min = parseInt(v('minCore'), 10);
      if (min >= 1) next.minCore = min; else delete next.minCore;
    }
    store[key] = next;
    const small = form.closest('[data-build]').querySelector('.adm-build-title small');
    if (small) small.textContent = next.name || '—';
    setDirty('builds');
  }

  // Picking from the list adds the item; Enter also adds unknown names (shown in red, the server rejects them).
  function addChip(input, { onlyKnown = false } = {}) {
    const value = input.value.trim();
    if (!value) return;
    const known = data.options.items.find((i) => norm(i.name) === norm(value))?.name
      || (data.options.itemNames || []).find((n) => norm(n) === norm(value)); // (smaller items are not suggested, but they are items)
    if (onlyKnown && !known) return;
    const name = known || value;
    const list = input.closest('[data-list]');
    if (![...list.querySelectorAll('.chip')].some((c) => norm(c.dataset.v) === norm(name))) input.insertAdjacentHTML('beforebegin', chipHtml(name));
    input.value = '';
    syncForm(input.closest('.bform'));
  }

  /* ---------- standard builds ---------- */
  // One build per champion and role, entered by hand. The roles offered are the ones the champion is rolled on.
  // (the same fields, in the same order, as the server stores them: lib/admin.js cleanStdBuild)
  const STD_EXTRA = ['starter', 'fourth'];
  const STD_STATS = ['roleRate', 'winRate', 'pickRate', 'corePick', 'coreWin', 'runePick'];
  const stdTidy = (raw) => {
    const b = {};
    if (raw?.keystone) b.keystone = raw.keystone;
    if (raw?.secondary) b.secondary = raw.secondary;
    if (raw?.spells?.length) b.spells = raw.spells.slice(0, 2);
    if (raw?.skill) b.skill = raw.skill;
    for (const l of [...LISTS, ...STD_EXTRA]) if (raw?.[l]?.length) b[l] = raw[l].slice();
    if (raw?.runes) {
      const r = {};
      for (const k of ['primary', 'secondary', 'shards']) if (raw.runes[k]?.length) r[k] = raw.runes[k].slice();
      if (Object.keys(r).length) b.runes = r;
    }
    if (raw?.alts?.length) {
      b.alts = raw.alts.map((a) => ({ ...(a.label ? { label: a.label } : {}), items: a.items.slice(), ...(a.pick !== undefined ? { pick: a.pick } : {}), ...(a.win !== undefined ? { win: a.win } : {}) }));
    }
    if (raw?.stats) {
      const s = {};
      for (const k of STD_STATS) if (raw.stats[k] !== undefined) s[k] = raw.stats[k];
      if (Object.keys(s).length) b.stats = s;
    }
    if (raw?.src?.name) {
      b.src = { name: raw.src.name };
      for (const k of ['url', 'scope', 'patch', 'date']) if (raw.src[k]) b.src[k] = raw.src[k];
    }
    return b;
  };
  // What the form edits. Changing any of it makes a taken-over build the operator's own: the source and its figures
  // no longer describe it and are dropped (the first items and the fourth-item choices stay, and the small runes
  // as long as keystone and second tree are the same).
  const stdBasic = (raw) => JSON.stringify([raw?.keystone || '', raw?.secondary || '', raw?.spells || [], raw?.skill || '', ...LISTS.map((l) => raw?.[l] || [])]);
  function stdEdited(prev, next) {
    if (!prev || stdBasic(stdTidy(prev)) === stdBasic(stdTidy(next))) return { ...prev, ...next };
    const kept = { ...next };
    for (const l of STD_EXTRA) if (prev[l]?.length) kept[l] = prev[l];
    if (prev.runes && (prev.keystone || '') === (next.keystone || '') && (prev.secondary || '') === (next.secondary || '')) kept.runes = prev.runes;
    return kept;
  }
  const stdGet = (name, pos) => std[name]?.[pos] || null;
  const stdState = (raw) => (raw?.core?.length ? 'full' : raw && Object.keys(raw).length ? 'part' : 'none');
  function stdSet(name, pos, raw) {
    const b = stdTidy(raw);
    if (Object.keys(b).length) { std[name] = std[name] || {}; std[name][pos] = b; return; }
    if (std[name]) { delete std[name][pos]; if (!Object.keys(std[name]).length) delete std[name]; }
  }
  const stdRoles = (c) => POSITIONS.filter((p) => pools[p].has(c.id) || std[c.name]?.[p]);
  const stdOrphans = () => Object.keys(std).filter((name) => !byNorm.has(norm(name)));
  function stdProgress() {
    let n = 0;
    let total = 0;
    for (const c of champs) for (const p of POSITIONS) if (pools[p].has(c.id)) { total++; if (stdState(stdGet(c.name, p)) === 'full') n++; }
    return t('adm.stdProgress', { n, total });
  }
  const sroleHtml = (c, p, openPos) => {
    const state = stdState(stdGet(c.name, p));
    return `<button type="button" class="srole ${state}" data-act="std-open" data-pos="${p}" aria-pressed="${openPos === p}" title="${esc(`${t(`pos.${p}`)} · ${t(`adm.std.${state}`)}`)}">
      <img src="${ICON[p]}" alt=""><span>${esc(t(`pos.${p}`))}</span>${state === 'full' ? '<span class="tick" aria-hidden="true">✓</span>' : ''}${pools[p].has(c.id) ? '' : `<i>${esc(t('adm.stdNotInPool'))}</i>`}</button>`;
  };

  function stdForm(c, pos) {
    const raw = stdGet(c.name, pos) || {};
    const others = POSITIONS.filter((p) => p !== pos && stdState(stdGet(c.name, p)) === 'full');
    return `<div data-build="${esc(`std:${c.name}|${pos}`)}">
      ${stdTakenHtml(raw)}
      ${buildForm('std', raw)}
      <div class="adm-sfoot">
        ${others.length ? `<span>${esc(t('adm.stdCopy'))}</span>${others.map((p) => `<button type="button" class="btn btn-ghost btn-sm" data-act="std-copy" data-from="${p}"><img src="${ICON[p]}" alt="">${esc(t(`pos.${p}`))}</button>`).join('')}` : ''}
        <span class="spacer"></span>
        ${stdState(raw) !== 'none' ? `<button type="button" class="link-btn" data-act="std-clear">${esc(t('adm.stdRemove'))}</button>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" data-act="std-open" data-pos="${pos}">${esc(t('adm.done'))}</button>
      </div>
    </div>`;
  }

  // A build taken over from a statistics site: where it is from and what it carries besides the fields below.
  function stdTakenHtml(raw) {
    if (!raw.src) return '';
    const s = raw.stats || {};
    const pct = (v) => `${new Intl.NumberFormat(getLang(), { maximumFractionDigits: 1 }).format(v)} %`;
    const facts = [
      raw.runes ? `${t('build.runes')}: ${[raw.keystone, ...(raw.runes.primary || [])].filter(Boolean).join(', ')} · ${[raw.secondary, ...(raw.runes.secondary || [])].filter(Boolean).join(', ')}${raw.runes.shards?.length ? ` · ${raw.runes.shards.join(', ')}` : ''}` : '',
      raw.starter?.length ? `${t('adm.stdStarter')}: ${raw.starter.join(', ')}` : '',
      raw.fourth?.length ? `${t('adm.stdFourth')}: ${raw.fourth.join(', ')}` : '',
      raw.alts?.length ? `${t('adm.stdAlts')}: ${raw.alts.map((a) => `${a.label ? `${a.label}: ` : ''}${a.items.join(' › ')}`).join(' · ')}` : '',
      s.winRate !== undefined ? `${t('adm.stdFigures')}: ${[s.winRate !== undefined ? `Win ${pct(s.winRate)}` : '', s.pickRate !== undefined ? `Pick ${pct(s.pickRate)}` : '', s.roleRate !== undefined ? `${t('adm.stdRole')} ${pct(s.roleRate)}` : '', s.corePick !== undefined ? `Core ${pct(s.corePick)} / ${pct(s.coreWin ?? 0)}` : ''].filter(Boolean).join(' · ')}` : '',
    ].filter(Boolean);
    return `<div class="adm-taken">
      <b>${esc(t('adm.stdTaken', { source: raw.src.name, scope: raw.src.scope || '—', patch: raw.src.patch || '—', date: raw.src.date ? new Intl.DateTimeFormat(getLang(), { dateStyle: 'medium' }).format(new Date(`${raw.src.date}T12:00:00Z`)) : '—' }))}</b>
      ${raw.src.url ? `<a href="${esc(raw.src.url)}" target="_blank" rel="noopener noreferrer">${esc(raw.src.name)} ↗</a>` : ''}
      <ul>${facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <p>${esc(t('adm.stdTakenHint'))}</p>
    </div>`;
  }

  // Import of a builds file (see buildimport.js). The builds go into the draft; nothing is stored before "Save".
  async function importBuilds(fileInput) {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    let out;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('too_large');
      out = convertBuildsFile(JSON.parse(await file.text()), { boughtAs: data.options.boughtAs || {}, champions: champs.map((c) => c.name) });
      if (!out.info.roles) throw new Error('empty');
    } catch {
      toast({ title: t('adm.stdImportBad'), kind: 'error', icon: '!' });
      return;
    }
    // A further file adds to what is there: the roles in the file are set, every other build stays as it is.
    let outside = 0;
    let added = 0;
    let replaced = 0;
    for (const [name, byPos] of Object.entries(out.builds)) {
      const c = byNorm.get(norm(name));
      for (const [pos, b] of Object.entries(byPos)) {
        if (stdState(stdGet(name, pos)) === 'none') added += 1; else replaced += 1;
        stdSet(name, pos, b);
        if (c && !pools[pos]?.has(c.id)) outside += 1;
      }
    }
    let open = 0;
    for (const c of champs) for (const p of POSITIONS) if (pools[p].has(c.id) && stdState(stdGet(c.name, p)) !== 'full') open += 1;
    stdImport = { ...out.info, outside, open, added, replaced };
    stdOpen = null;
    problems.std = [];
    dirty.std = true;
    renderTab();
    toast({ title: t('adm.stdImported', { roles: out.info.roles, champions: out.info.champions }), icon: '+' });
  }

  // The builds taken over from a statistics site (the operator's own tips are not among them).
  const stdTaken = () => Object.entries(std).flatMap(([name, byPos]) => Object.entries(byPos).filter(([, b]) => b?.src).map(([pos, b]) => ({ name, pos, source: b.src.name })));

  function stdImportHtml() {
    const i = stdImport;
    if (!i) return '';
    const lines = [
      t('adm.stdImportSum', { roles: i.roles, champions: i.champions, source: i.source, scope: i.scope || '—', patch: i.patch || '—', date: i.date ? new Intl.DateTimeFormat(getLang(), { dateStyle: 'medium' }).format(new Date(`${i.date}T12:00:00Z`)) : '—' }),
      t('adm.stdImportMerge', { added: i.added, replaced: i.replaced }),
      i.renamed.length ? t('adm.stdImportRenamed', { list: i.renamed.map(([a, b]) => `${a} → ${b}`).join(', ') }) : '',
      i.outside ? t('adm.stdImportOutside', { n: i.outside }) : '',
      i.open ? t('adm.stdImportOpen', { n: i.open }) : '',
      i.skipped.length || i.unknownChampions.length ? t('adm.stdImportSkipped', { list: [...i.unknownChampions, ...i.skipped].slice(0, 12).join(', ') }) : '',
      t('adm.stdImportSave'),
    ].filter(Boolean);
    return `<div class="status-line adm-imported"><span class="ico">ⓘ</span><span>${lines.map((l) => esc(l)).join('<br>')}</span></div>`;
  }

  function stdRow(c) {
    const roles = stdRoles(c);
    if (!roles.length) return '';
    const openPos = stdOpen && stdOpen.startsWith(`${c.name}|`) ? stdOpen.slice(c.name.length + 1) : null;
    return `<div class="adm-build adm-srow ${openPos ? 'open' : ''}" data-champ="${esc(c.name)}" data-missing="${roles.some((p) => stdState(stdGet(c.name, p)) !== 'full')}">
      <div class="adm-srow-head">
        <img src="${champIcon(c.id)}" alt="" loading="lazy"><b>${esc(c.name)}</b>
        <span class="adm-sroles">${roles.map((p) => sroleHtml(c, p, openPos)).join('')}</span>
      </div>
      ${openPos ? stdForm(c, openPos) : ''}
    </div>`;
  }

  function stdHtml() {
    const orphans = stdOrphans();
    return `<div class="card panel">
      <div class="eyebrow">${esc(t('adm.tab.std'))}</div>
      <p class="sub">${esc(t('adm.stdHint'))}</p>
      <div class="adm-toolbar">
        <input class="input" id="adm-sq" type="search" placeholder="${esc(t('adm.search'))}" value="${esc(stdFilter.q)}" autocomplete="off">
        <label class="adm-check"><input type="checkbox" id="adm-smissing" ${stdFilter.missing ? 'checked' : ''}> ${esc(t('adm.stdOnlyMissing'))}</label>
        <label class="btn btn-outline btn-sm adm-file">${esc(t('adm.stdImport'))}<input type="file" id="adm-simport" accept="application/json,.json" hidden></label>
        ${stdTaken().length ? `<button type="button" class="link-btn" data-act="std-remove-taken">${esc(t('adm.stdRemoveTaken'))}</button>` : ''}
        <span class="adm-progress" id="adm-sprog">${esc(stdProgress())}</span>
      </div>
      ${stdImportHtml()}
      ${orphans.length ? `<p class="status-line warn"><span class="ico">!</span><span>${esc(t('adm.stdOrphans', { names: orphans.join(', ') }))} · <button type="button" class="link-btn" data-act="std-orphans">${esc(t('adm.stdOrphansRemove'))}</button></span></p>` : ''}
      <div class="adm-std">${champs.map(stdRow).join('')}</div>
    </div>
    ${problems.std.length ? `<div class="card panel"><div class="section-label" style="margin-top:0">${esc(t('adm.problems'))}</div>${problemList(problems.std)}</div>` : ''}
    ${saveBar('std')}`;
  }

  // The row being edited stays in sight whatever the filter says.
  function applyStdFilter() {
    const q = norm(stdFilter.q);
    root.querySelectorAll('.adm-srow').forEach((row) => {
      row.hidden = !(row.classList.contains('open') || ((!q || norm(row.dataset.champ).includes(q)) && (!stdFilter.missing || row.dataset.missing === 'true')));
    });
  }

  // After typing in a form: the role buttons and the counter follow, without rebuilding the row (the cursor stays).
  function stdRefresh(name) {
    const row = root.querySelector(`.adm-srow[data-champ="${CSS.escape(name)}"]`);
    const c = byNorm.get(norm(name));
    if (row && c) {
      const openPos = stdOpen && stdOpen.startsWith(`${name}|`) ? stdOpen.slice(name.length + 1) : null;
      const roles = stdRoles(c);
      row.querySelector('.adm-sroles').innerHTML = roles.map((p) => sroleHtml(c, p, openPos)).join('');
      row.dataset.missing = String(roles.some((p) => stdState(stdGet(name, p)) !== 'full'));
    }
    const prog = $('#adm-sprog', root);
    if (prog) prog.textContent = stdProgress();
  }

  // What a save sends: only the builds that differ from the server's version (null removes one).
  function stdChanges() {
    const before = data.stdbuilds?.builds || {};
    const out = {};
    for (const name of new Set([...Object.keys(before), ...Object.keys(std)])) {
      for (const pos of new Set([...Object.keys(before[name] || {}), ...Object.keys(std[name] || {})])) {
        const was = before[name]?.[pos] ? JSON.stringify(stdTidy(before[name][pos])) : null;
        const now = std[name]?.[pos] ? JSON.stringify(stdTidy(std[name][pos])) : null;
        if (was !== now) { out[name] = out[name] || {}; out[name][pos] = now ? JSON.parse(now) : null; }
      }
    }
    return out;
  }

  /* ---------- events ---------- */
  async function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'run') {
      b.disabled = true;
      try {
        const { map, ...check } = await api('admin/patch-check', { method: 'POST' });
        data.patchCheck = check;
        if (map) data.map = map;
        renderTab();
      } catch (err) { errorToast(err); b.disabled = false; }
    } else if (act === 'map-mode') {
      if (b.dataset.mode === data.map?.mode) return;
      try {
        data.map = await api('admin/map-theme', { method: 'PUT', body: { mode: b.dataset.mode } });
        renderTab();
        toast({ title: t('adm.saved') });
      } catch (err) { errorToast(err); }
    } else if (act === 'add-new') {
      const list = data.patchCheck?.newChampions || [];
      for (const c of list) if (pools[c.position] && byId.has(c.id)) pools[c.position].add(c.id);
      dirty.pools = true;
      tab = 'pools';
      filter.q = '';
      filter.none = false;
      renderTab();
      toast({ title: t('adm.addedNew', { n: list.length }), icon: '+' });
    } else if (act === 'save') {
      await save(b.dataset.kind, b);
    } else if (act === 'discard') {
      adopt(data, [b.dataset.kind]);
      open = null;
      stdOpen = null;
      renderTab();
    } else if (act === 'reset') {
      if (!(await confirmDialog(t('adm.resetConfirm'), { ok: t('adm.reset') }))) return;
      const kind = b.dataset.kind;
      try {
        adopt(await api(`admin/overrides/${kind === 'pools' ? 'pools' : 'funbuilds'}`, { method: 'DELETE' }), [kind]);
        open = null;
        await recheck();
        renderTab();
        toast({ title: t('adm.saved') });
      } catch (err) { errorToast(err); }
    } else if (act === 'toggle') {
      const id = b.closest('[data-build]').dataset.build;
      open = open === id ? null : id;
      renderTab();
      if (open) root.querySelector(`[data-build="${CSS.escape(open)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (act === 'delete') {
      const { kind, key } = rowKey(b);
      const store = buildStore(kind);
      const what = kind === 'curated' ? `${store[key]?.champion || key}${store[key]?.name ? ` · ${store[key].name}` : ''}` : (store[key]?.name || key);
      if (!(await confirmDialog(t('adm.deleteConfirm', { name: what }), { ok: t('adm.delete') }))) return;
      delete store[key];
      if (kind === 'theme') {
        for (const type of ['AD', 'AP']) for (const cls of Object.keys(builds.policy[type] || {})) builds.policy[type][cls] = builds.policy[type][cls].filter((x) => x !== key);
      }
      if (open === `${kind}:${key}`) open = null;
      dirty.builds = true;
      renderTab();
    } else if (act === 'chip-rm') {
      const form = b.closest('.bform');
      b.closest('.chip').remove();
      syncForm(form);
    } else if (act === 'fun-remove-taken') {
      // the counterpart of the import: all fun builds taken over leave the draft at once; nothing is stored before "Save"
      const keys = funTaken();
      const sources = [...new Set(keys.map((k) => builds.curated[k].by.source).filter(Boolean))].join(', ') || '—';
      if (!(await confirmDialog(t('adm.funRemoveTakenConfirm', { n: keys.length, source: sources }), { ok: t('adm.stdRemoveTakenOk') }))) return;
      for (const k of keys) delete builds.curated[k];
      funImport = null;
      open = null;
      problems.builds = [];
      dirty.builds = true;
      renderTab();
      toast({ title: t('adm.funRemovedTaken', { n: keys.length }), icon: '−' });
    } else if (act === 'fun-add-roles') {
      // the roles the imported builds are made for go into the draft of the pools; the operator saves them there
      let n = 0;
      for (const e of funOutside()) {
        const c = byNorm.get(norm(e.champion));
        for (const p of e.roles) if (c && !pools[p].has(c.id)) { pools[p].add(c.id); n += 1; }
      }
      dirty.pools = true;
      renderTab();
      toast({ title: t('adm.funAddedRoles', { n }), icon: '+' });
    } else if (act === 'fun-role') {
      // the positions a hand-made build is made for (none: every position)
      const { key } = rowKey(b);
      const build = builds.curated[key];
      const now = new Set(build.roles || []);
      if (now.has(b.dataset.pos)) now.delete(b.dataset.pos); else now.add(b.dataset.pos);
      const roles = POSITIONS.filter((p) => now.has(p));
      if (roles.length) build.roles = roles; else delete build.roles;
      b.setAttribute('aria-pressed', String(now.has(b.dataset.pos)));
      setDirty('builds');
    } else if (act === 'std-open') {
      const name = b.closest('[data-champ]').dataset.champ;
      const id = `${name}|${b.dataset.pos}`;
      stdOpen = stdOpen === id ? null : id;
      renderTab();
      if (stdOpen) {
        const row = root.querySelector(`.adm-srow[data-champ="${CSS.escape(name)}"]`);
        row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        row?.querySelector('.bform select, .bform input')?.focus({ preventScroll: true });
      }
    } else if (act === 'std-copy') {
      const { key } = rowKey(b);
      const [name, pos] = key.split('|');
      stdSet(name, pos, clone(stdGet(name, b.dataset.from)));
      dirty.std = true;
      renderTab();
    } else if (act === 'std-clear') {
      const { key } = rowKey(b);
      const [name, pos] = key.split('|');
      stdSet(name, pos, {});
      dirty.std = true;
      renderTab();
    } else if (act === 'std-remove-taken') {
      // the counterpart of the import: all builds taken over leave the draft at once; nothing is stored before "Save"
      const taken = stdTaken();
      const sources = [...new Set(taken.map((x) => x.source))].join(', ');
      if (!(await confirmDialog(t('adm.stdRemoveTakenConfirm', { n: taken.length, source: sources }), { ok: t('adm.stdRemoveTakenOk') }))) return;
      for (const { name, pos } of taken) stdSet(name, pos, {});
      stdImport = null;
      stdOpen = null;
      problems.std = [];
      dirty.std = true;
      renderTab();
      toast({ title: t('adm.stdRemovedTaken', { n: taken.length }), icon: '−' });
    } else if (act === 'std-orphans') {
      for (const name of stdOrphans()) delete std[name];
      dirty.std = true;
      renderTab();
    } else if (act === 'policy') {
      const { type, cls, theme } = b.dataset;
      builds.policy[type] = builds.policy[type] || {};
      const list = builds.policy[type][cls] || [];
      builds.policy[type][cls] = list.includes(theme) ? list.filter((x) => x !== theme) : [...list, theme];
      b.setAttribute('aria-pressed', String(builds.policy[type][cls].includes(theme)));
      setDirty('builds');
    }
  }

  function onChange(e) {
    const el = e.target;
    if (el.matches('[data-pos]')) {
      const tr = el.closest('tr');
      const set = pools[el.dataset.pos];
      if (el.checked) set.add(tr.dataset.id); else set.delete(tr.dataset.id);
      tr.classList.toggle('none', POSITIONS.every((p) => !pools[p].has(tr.dataset.id)));
      root.querySelector(`[data-count="${el.dataset.pos}"]`).textContent = set.size;
      setDirty('pools');
    } else if (el.id === 'adm-none') {
      filter.none = el.checked;
      applyFilter();
    } else if (el.id === 'adm-smissing') {
      stdFilter.missing = el.checked;
      applyStdFilter();
    } else if (el.id === 'adm-simport') {
      importBuilds(el);
    } else if (el.id === 'adm-fimport') {
      importFunBuilds(el);
    } else if (el.matches('.chip-input')) {
      addChip(el, { onlyKnown: true });
    } else if (el.closest('.bform')) {
      syncForm(el.closest('.bform'));
    }
  }

  function onInput(e) {
    const el = e.target;
    if (el.id === 'adm-q') { filter.q = el.value; applyFilter(); } else if (el.id === 'adm-sq') { stdFilter.q = el.value; applyStdFilter(); } else if (el.closest('.bform') && !el.matches('.chip-input')) syncForm(el.closest('.bform'));
  }

  function onKeydown(e) {
    if (e.key === 'Enter' && e.target.matches('.chip-input')) { e.preventDefault(); addChip(e.target); }
  }

  function onSubmit(e) {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    const value = form.elements.entry.value.trim();
    if (form.dataset.form === 'curated') {
      const c = byNorm.get(norm(value));
      if (!c) { toast({ title: t('adm.unknownChamp'), kind: 'error', icon: '!' }); return; }
      // (a champion may have several builds, e.g. one per role: a further one gets a key of its own)
      let key = c.name;
      if (curatedKeys(c.name).length) { let n = 2; while (builds.curated[`${c.name}/${n}`]) n += 1; key = `${c.name}/${n}`; }
      builds.curated[key] = { ...(key === c.name ? {} : { champion: c.name }), name: '', keystone: '', secondary: '', spells: ['Flash'], core: [], optional: [], situational: [], boots: [], minCore: 1 };
      open = `curated:${key}`;
    } else {
      const key = value.toLowerCase();
      if (!builds.themes[key]) builds.themes[key] = { name: '', keystone: '', secondary: '', spells: ['Flash'], core: [], optional: [], situational: [], boots: [] };
      open = `theme:${key}`;
    }
    dirty.builds = true;
    renderTab();
    root.querySelector(`[data-build="${CSS.escape(open)}"] input[name="name"]`)?.focus();
  }

  // The changes of the standard builds, a few champions per request: a whole import stays below any size limit.
  // (Should one part be refused, the parts before it are saved already; the next save sends what is left.)
  async function saveStdChanges() {
    const all = stdChanges();
    let res = null;
    let part = {};
    let size = 0;
    const send = async () => { res = await api('admin/stdbuilds', { method: 'PUT', body: { changes: part } }); part = {}; size = 0; };
    for (const [name, change] of Object.entries(all)) {
      const bytes = JSON.stringify(change).length + name.length + 8;
      if (size && size + bytes > 40_000) await send();
      part[name] = change;
      size += bytes;
    }
    if (size || !res) await send();
    return res;
  }

  // After a save the stored check result is refreshed, so the overview shows the current state.
  async function recheck() {
    try {
      const { map, ...check } = await api('admin/patch-check', { method: 'POST' });
      data.patchCheck = check;
      if (map) data.map = map;
    } catch { /* shown on the next manual check */ }
  }

  async function save(kind, btn) {
    btn.disabled = true;
    try {
      const res = kind === 'pools'
        ? await api('admin/pools', { method: 'PUT', body: { pools: poolsBody() } })
        : kind === 'std'
          ? await saveStdChanges()
          : await api('admin/funbuilds', { method: 'PUT', body: { funbuilds: builds } });
      adopt(res, [kind]);
      if (kind === 'builds') open = null;
      if (kind === 'std') stdOpen = null;
      await recheck();
      renderTab();
      toast({ title: t('adm.saved') });
    } catch (err) {
      btn.disabled = false;
      if (err.code === 'invalid_data') {
        problems[kind] = err.data?.problems || [];
        renderTab();
        root.querySelector('.adm-problems')?.closest('.card')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        toast({ title: t('adm.invalid'), kind: 'error', icon: '!' });
      } else if (err.status === 401) {
        if (await relogin()) await save(kind, btn);
      } else errorToast(err);
    }
  }

  // The admin cookie lasts 8 hours; sign in again without losing the drafts.
  function relogin() {
    return new Promise((resolve) => {
      let ok = false;
      const dlg = modal(`<h2>${esc(t('adm.expired'))}</h2>
        <form id="adm-relogin" class="adm-login">
          <label class="field">${esc(t('adm.password'))}<input class="input" type="password" name="password" autocomplete="current-password" required></label>
          <button class="btn btn-gold" type="submit">${esc(t('adm.login'))}</button>
        </form>`, { onClose: () => resolve(ok), label: t('adm.expired') });
      const form = dlg.el.querySelector('#adm-relogin');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('admin/login', { method: 'POST', body: { password: form.password.value } });
          ok = true;
          closeModal();
        } catch (err) {
          if (err.code === 'wrong_password') { toast({ title: t('adm.wrong'), kind: 'error', icon: '!' }); form.password.select(); } else errorToast(err);
        }
      });
    });
  }

  await load();
  return () => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.title = 'LeagueSlots';
  };
}
