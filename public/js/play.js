// Play: solo and team rolls on the map stage, active challenge, team rooms.
import { api } from './api.js';
import { t } from './i18n.js';
import { $, esc, store, sleep, preload, on, emit } from './util.js';
import { POSITIONS, ICON } from './positions.js';
import { createStage } from './stage.js';
import { runReel, runSlots, hideLayer } from './reel.js';
import * as sfx from './sound.js';
import {
  toast, errorToast, modal, closeModal, buildHtml, buildLinks, statusPill, spinPill, positionPill, checksHtml, timeText,
} from './ui.js';
import { state, champImg, setMe, refreshMe, connectFlow, navigate, bumpTracker } from './app.js';

const SIZES = [2, 3, 4, 5];

// Roll history: the last 20 rolls with their builds. Kept in this browser only, nothing is sent anywhere.
const HISTORY_KEY = 'ls_history';
const HISTORY_MAX = 20;
const readHistory = () => { const h = store.get(HISTORY_KEY, []); return Array.isArray(h) ? h : []; };
function remember(entry) {
  const list = readHistory();
  if (list.some((e) => e.id === entry.id)) return;
  store.set(HISTORY_KEY, [entry, ...list].slice(0, HISTORY_MAX));
}
const pickOf = (s, i, extra = {}) => ({
  champion: { id: s.champion.id, name: s.champion.name, img: s.champion.img },
  position: s.position, spinType: s.spinType, build: s.build || null, seat: s.seat ?? i, ...extra,
});
// Why a team seat is not scored.
const REASON = { open_seat: 'practice.open_seat', not_linked: 'team.r.not_linked', open_challenge: 'team.r.open_challenge', cooldown: 'team.r.cooldown' };

export async function mount(root, { params }) {
  let mode = params.room ? 'team' : store.get('ls_mode', 'solo');
  let teamSize = store.get('ls_team_size', 5);
  const pools = new Set(store.get('ls_pools', POSITIONS));
  let room = params.room ? { code: params.room, token: store.get(`ls_room_${params.room}`, null), data: null, seenSeq: null } : null;
  let animating = false;
  let skip = null;
  let lastSolo = null; // last solo spin response shown in the side panel
  let lastTeam = null; // { slots, labels, practice }
  let disposed = false;
  let roomTimer = null;
  let joinPrompted = false; // visitors get the join dialog once, automatically
  let lastRoomSig = null;   // re-render the side panel only when the room really changed
  const openRows = new Set(); // team rows the player expanded (kept across refreshes)

  root.innerHTML = `
    <section class="play">
      <div class="play-main">
        <div class="play-top">
          <div class="seg" id="mode" role="group" aria-label="Mode">
            <button data-mode="solo">${esc(t('mode.solo'))}</button><button data-mode="team">${esc(t('mode.team'))}</button>
          </div>
          <div class="seg sizes" id="sizes" role="group" aria-label="Team size">
            ${SIZES.map((n) => `<button data-size="${n}">${esc(t(`size.${n}`))}</button>`).join('')}
          </div>
          <span class="spacer"></span>
          <span class="room-chip" id="roomchip" hidden></span>
        </div>
        <div class="roles" id="roles" role="group" aria-label="${esc(t('roles.label'))}">
          <button class="role-chip all" data-role="ALL"><span class="rl">${esc(t('roles.all'))}</span></button>
          ${POSITIONS.map((p) => `<button class="role-chip" data-role="${p}" title="${esc(t(`pos.${p}`))}" aria-label="${esc(t(`pos.${p}`))}"><img src="${ICON[p]}" alt=""><span class="rl">${esc(t(`pos.${p}`))}</span></button>`).join('')}
        </div>
        <p class="roles-hint" id="roles-hint" hidden></p>
        <div class="board" id="board"></div>
        <div class="bar">
          <button class="btn-roll" id="roll">${esc(t('roll'))}</button>
          <div class="bar-links">
            <button class="link-btn" id="reset">${esc(t('reset'))}</button>
            <button class="link-btn" id="history">${esc(t('hist.open'))}</button>
            <button class="link-btn" id="sound"></button>
          </div>
        </div>
      </div>
      <aside class="play-side" id="side" aria-live="polite"></aside>
    </section>`;

  const stage = createStage($('#board', root), { riftImage: state.config?.riftImage, onBadge: (pos) => pickRole(pos), ddVersion: state.static?.version });
  const rollBtn = $('#roll', root);
  const side = $('#side', root);

  /* ---------- helpers ---------- */
  const poolFor = (position) => (state.static.pools[position] || []).map((id) => ({ id, img: champImg(id) }));
  // Share of Gold Spins; the reels show gold champions passing by at this real rate.
  const goldRate = state.config?.rules?.goldChance ?? 0.1;
  const label = (slot, i) => (slot.memberName ? slot.memberName.split('#')[0].slice(0, 12) : `P${i + 1}`);

  function syncControls() {
    root.querySelectorAll('#mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('#sizes', root).hidden = mode !== 'team';
    root.querySelectorAll('#sizes button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.size) === teamSize)));
    $('#sound', root).textContent = `${t('sound')}: ${sfx.soundOn() ? t('on') : t('off')}`;
    $('#sound', root).setAttribute('aria-pressed', String(sfx.soundOn()));
    // Role choice: solo, local team, or the host of a room (members only watch).
    const canPick = !(mode === 'team' && room && !room.data?.you?.isHost);
    const all = pools.size === POSITIONS.length;
    const rolesEl = $('#roles', root);
    rolesEl.hidden = !canPick;
    rolesEl.classList.toggle('subset', !all);
    rolesEl.querySelectorAll('[data-role]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.role === 'ALL' ? all : !all && pools.has(b.dataset.role)));
    });
    stage.setPools(canPick ? pools : new Set(POSITIONS));
    const tooFew = canPick && mode === 'team' && pools.size < teamSize;
    const hint = $('#roles-hint', root);
    hint.hidden = !tooFew;
    if (tooFew) hint.textContent = t('roles.needMore', { n: teamSize });
    const chip = $('#roomchip', root);
    chip.hidden = !(mode === 'team' && room?.data);
    if (room?.data) chip.innerHTML = `Room <code>${esc(room.code)}</code> · ${esc(t('lb.players', { n: room.data.members.length }))}`;
    const visitor = mode === 'team' && room && !room.data?.you; // not (yet) a member of this room
    const waiting = mode === 'team' && room?.data?.you && !room.data.you.isHost;
    rollBtn.disabled = !animating && (waiting || (visitor && !room.data) || (tooFew && !visitor));
    rollBtn.textContent = animating ? t('skip') : waiting ? t('waitingHost') : visitor ? t('team.join') : t('roll');
  }

  /* ---------- side panel ---------- */
  function devSimHtml(ch) {
    if (state.config?.env === 'production' || !state.me?.user?.isTest || !ch || !['active', 'waiting', 'checking'].includes(ch.status)) return '';
    const gold = ch.spinType === 'gold';
    return `<div class="section-label">${esc(t('dev.title'))}</div>
      <div class="ch-actions">
        <button class="btn btn-cyan btn-sm" data-sim="win-follow">${esc(t('dev.win'))}${gold ? ` · ${esc(t('dev.follow'))}` : ''}</button>
        ${gold ? `<button class="btn btn-ghost btn-sm" data-sim="win-standard">${esc(t('dev.win'))} · ${esc(t('dev.standard'))}</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-sim="loss">${esc(t('dev.loss'))}</button>
      </div><p class="item-legend">${esc(t('dev.note'))}</p>`;
  }

  function challengeCard(ch, { title } = {}) {
    const gold = ch.spinType === 'gold';
    const open = ['active', 'waiting', 'checking'].includes(ch.status);
    const me = state.me;
    let line = '';
    if (open) line = t('result.track', { champion: ch.champion.name, position: t(`pos.${ch.position}`) });
    else if (ch.status === 'completed') line = `${t('toast.completed')} ${t('ch.points', { n: ch.points })}`;
    else line = t('toast.failedSub');
    const tracking = me?.user && !me.user.trackingAvailable && open
      ? `<p class="status-line"><span class="ico">ⓘ</span><span>${esc(me.user.isTest ? t('ch.testAccount') : t('ch.noTracking'))}</span></p>` : '';
    return `<div class="card panel">
      <div class="eyebrow">${esc(title || t('ch.title'))}</div>
      <div class="result-head" style="margin-top:12px">
        <div class="result-portrait ${gold ? 'gold' : ''}"><img src="${ch.champion.img}" alt=""></div>
        <div><h2 class="result-name">${esc(ch.champion.name)}</h2>
          <div class="result-meta">${positionPill(ch.position)}${spinPill(ch.spinType)}${statusPill(ch.status)}</div></div>
      </div>
      <p class="status-line ${gold ? 'gold' : ''} ${ch.status === 'failed' ? 'warn' : ''}"><span class="ico">${ch.status === 'failed' ? '✗' : gold ? '★' : '◆'}</span><span>${esc(line)}</span></p>
      ${tracking}
      ${open ? `<div class="ch-actions">
          <button class="btn btn-cyan btn-sm" id="ch-refresh">${esc(t('ch.checkNow'))}</button>
          ${ch.status !== 'checking' ? `<button class="link-btn" id="ch-giveup">${esc(t('ch.giveUp'))}</button>` : ''}
          <span class="ch-timer">${esc(t('ch.expires', { time: timeText(ch.expiresAt) }))}${ch.lastCheckedAt ? ` · ${esc(t('ch.checked', { time: timeText(ch.lastCheckedAt) }))}` : ''}</span>
        </div>` : ''}
      ${ch.result ? checksHtml(ch.result) : ''}
      ${devSimHtml(ch)}
      ${gold ? buildHtml(ch.build) : `<div class="section-label">${esc(t('build.recommended'))}</div>`}
      ${buildLinks(ch.champion.id, ch.position)}
    </div>`;
  }

  function practiceCard(res) {
    const s = res.spin;
    const gold = s.spinType === 'gold';
    const p = res.practice || {};
    const note = t(`practice.${p.reason || 'not_linked'}`, { time: p.until ? timeText(p.until) : '' });
    return `<div class="card panel">
      <div class="eyebrow">${esc(t('spin.practice'))}</div>
      <div class="result-head" style="margin-top:12px">
        <div class="result-portrait ${gold ? 'gold' : ''}"><img src="${s.champion.img}" alt=""></div>
        <div><h2 class="result-name">${esc(s.champion.name)}</h2>
          <div class="result-meta">${positionPill(s.position)}${spinPill(s.spinType)}</div></div>
      </div>
      <p class="status-line"><span class="ico">ⓘ</span><span>${esc(note)}</span></p>
      ${!state.me?.user ? `<div class="ch-actions"><button class="btn btn-outline btn-sm" id="side-connect">${esc(t('connect'))}</button></div>` : ''}
      ${gold ? buildHtml(s.build) : `<div class="section-label">${esc(t('build.recommended'))}</div>`}
      ${buildLinks(s.champion.id, s.position)}
    </div>`;
  }

  function introCard() {
    return `<div class="card panel">
      <div class="eyebrow">LeagueSlots</div>
      <h2 style="margin-top:8px">${esc(t('intro.title'))}</h2>
      <p class="sub">${esc(t('intro.sub'))}</p>
      <ol class="steps">
        <li><span class="n">1</span><span>${esc(t('intro.s1'))}</span></li>
        <li><span class="n">2</span><span>${esc(t('intro.s2'))}</span></li>
        <li><span class="n">3</span><span>${esc(t('intro.s3'))}</span></li>
      </ol>
      ${!state.me?.user ? `<div class="ch-actions" style="margin-top:16px"><button class="btn btn-outline btn-sm" id="side-connect">${esc(t('connect'))}</button><span class="ch-timer">${esc(t('intro.connect'))}</span></div>` : ''}
    </div>`;
  }

  // Compact rows; tapping a row reveals the Fun Build (Gold) and the build links.
  function teamRows(slots) {
    return `<div class="team-list">${slots.map((s, i) => {
      const gold = s.spinType === 'gold';
      const who = [s.memberName || t('team.player', { n: i + 1 }), t(`pos.${s.position}`)];
      const scored = s.scored ? t('team.tracked') : t(REASON[s.practiceReason] || 'team.notTracked');
      return `<div class="team-row ${gold ? 'gold' : ''}">
        <button class="row-main" data-row="${i}" aria-expanded="${openRows.has(i)}" aria-controls="tr-${i}">
          <span class="pos-ic"><img src="${ICON[s.position]}" alt=""></span>
          <span class="pt"><img src="${s.champion.img}" alt=""></span>
          <span class="who"><b>${esc(s.champion.name)}${gold ? ' <span class="pill gold mini">★ Gold</span>' : ''}</b><span>${esc(who.join(' · '))} · ${esc(scored)}</span></span>
          <span class="chev" aria-hidden="true">▾</span>
        </button>
        <div class="details" id="tr-${i}" ${openRows.has(i) ? '' : 'hidden'}>${gold ? buildHtml(s.build) : `<div class="section-label">${esc(t('build.recommended'))}</div>`}${buildLinks(s.champion.id, s.position)}</div>
      </div>`;
    }).join('')}</div>`;
  }

  const membersList = (d) => `<ul class="members">${d.members.map((m) => `<li><span class="seat">${m.seat + 1}</span><span class="nm">${esc(m.name)}</span>${m.isHost ? `<span class="pill">${esc(t('team.host'))}</span>` : ''}${m.linked ? '<span class="pill cyan">Riot</span>' : ''}<span class="on-dot ${m.online ? 'on' : ''}"></span></li>`).join('')}</ul>`;

  function roomCard() {
    if (!room) {
      return `<div class="card panel">
        <div class="eyebrow">${esc(t('team.local'))}</div>
        <h2 style="margin-top:8px">${esc(t('team.title'))}</h2>
        <p class="sub">${esc(t('team.sub'))}</p>
        <div class="ch-actions" style="margin-top:14px"><button class="btn btn-gold btn-sm" id="room-create">${esc(t('team.create'))}</button></div>
      </div>`;
    }
    const d = room.data;
    if (!d) return `<div class="card panel"><p class="sub">${esc(t('loading'))}</p></div>`;
    if (!d.you) {
      return `<div class="card panel">
        <div class="eyebrow">Room ${esc(d.code)}</div>
        <h2 style="margin-top:8px">${esc(t('team.join'))}</h2>
        ${membersList(d)}
        <div class="ch-actions" style="margin-top:14px"><button class="btn btn-gold" id="room-join-open">${esc(t('team.join'))}</button></div>
      </div>`;
    }
    const link = `${location.origin}/room/${d.code}`;
    return `<div class="card panel">
      <div class="eyebrow">Room ${esc(d.code)}</div>
      <h2 style="margin-top:8px">${esc(t('team.members'))}</h2>
      ${membersList(d)}
      <div class="section-label">${esc(t('team.invite'))}</div>
      <div class="invite"><input class="input" id="invite" value="${esc(link)}" readonly><button class="btn btn-outline btn-sm" id="copy">${esc(t('team.copy'))}</button></div>
      <div class="ch-actions"><button class="link-btn" id="room-leave">${esc(t('team.leave'))}</button></div>
    </div>`;
  }

  function renderSide() {
    if (disposed) return;
    const me = state.me;
    let markup = '';
    if (mode === 'team') {
      markup = roomCard();
      if (lastTeam) {
        markup += `<div class="card panel"><div class="eyebrow">${esc(t(`size.${lastTeam.slots.length}`))}</div>
          ${lastTeam.practice ? `<p class="status-line" style="margin-top:10px"><span class="ico">ⓘ</span><span>${esc(t(`practice.${lastTeam.practice}`))}</span></p>` : ''}
          <div style="margin-top:12px">${teamRows(lastTeam.slots)}</div></div>`;
      }
    } else if (lastSolo && !lastSolo.scored) {
      markup = practiceCard(lastSolo);
      if (me?.challenge) markup += challengeCard(me.challenge);
    } else if (me?.challenge) {
      markup = challengeCard(me.challenge);
    } else if (me?.recent) {
      markup = challengeCard(me.recent, { title: t(`status.${me.recent.status}`) }) + introCard();
    } else {
      markup = introCard();
    }
    side.innerHTML = markup;
    bindSide();
  }

  function bindSide() {
    $('#side-connect', side)?.addEventListener('click', connectFlow);
    $('#ch-refresh', side)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      await refreshMe({ manual: true });
    });
    $('#ch-giveup', side)?.addEventListener('click', () => {
      const dlg = modal(`<h2>${esc(t('ch.giveUp'))}</h2><p style="color:var(--fg-2)">${esc(t('ch.giveUpConfirm'))}</p>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px"><button class="btn btn-ghost" data-close>${esc(t('cancel'))}</button><button class="btn btn-danger" id="gu">${esc(t('ch.giveUp'))}</button></div>`);
      dlg.el.querySelector('#gu').addEventListener('click', async () => {
        try { const me = await api('challenges/abandon', { method: 'POST' }); closeModal(); stage.reset(); setMe(me); } catch (err) { errorToast(err); }
      });
    });
    side.querySelectorAll('[data-sim]').forEach((b) => b.addEventListener('click', async () => {
      const [result, build] = b.dataset.sim.split('-');
      try { const me = await api('dev/simulate', { method: 'POST', body: { result, build: build || 'follow', minutes: 27 } }); setMe(me); } catch (err) { errorToast(err); }
    }));
    side.querySelectorAll('[data-row]').forEach((b) => b.addEventListener('click', () => {
      const d = side.querySelector(`#tr-${b.dataset.row}`);
      d.hidden = !d.hidden;
      b.setAttribute('aria-expanded', String(!d.hidden));
      if (d.hidden) openRows.delete(Number(b.dataset.row)); else openRows.add(Number(b.dataset.row));
    }));
    $('#room-create', side)?.addEventListener('click', createRoom);
    $('#room-join-open', side)?.addEventListener('click', openJoinDialog);
    $('#room-leave', side)?.addEventListener('click', leaveRoom);
    $('#copy', side)?.addEventListener('click', async () => {
      const input = $('#invite', side);
      try { await navigator.clipboard.writeText(input.value); toast({ title: t('toast.copied') }); } catch { input.select(); }
    });
  }

  /* ---------- board state ---------- */
  function showChallengeOnBoard() {
    const ch = state.me?.challenge;
    if (mode !== 'solo' || !ch || animating) return;
    stage.reset();
    stage.ring(ch.position, { kind: ch.spinType, portrait: ch.champion.img, name: ch.champion.name });
    stage.drawLane(ch.position, ch.spinType);
  }

  /* ---------- solo roll ---------- */
  async function rollSolo() {
    let res;
    try {
      res = await api('spin', { method: 'POST', body: { mode: 'solo', positions: [...pools] } });
    } catch (err) { errorToast(err); return; }
    const s = res.spin;
    const gold = s.spinType === 'gold';
    stage.reset();
    await stage.rollRole(s.position, { skip, allowed: [...pools] });
    sfx.land();
    stage.ring(s.position);
    stage.drawLane(s.position);
    if (!skip.skipped) await sleep(380);
    await preload(s.champion.img);
    const winCell = await runReel(stage.reelLayer, { pool: poolFor(s.position), winner: { id: s.champion.id, img: s.champion.img, gold }, skip, onTick: sfx.tick, gold, goldRate });
    if (gold) { stage.reelLayer.classList.add('gold'); sfx.gold(); } else sfx.reveal();
    if (!skip.skipped) await sleep(700);
    const ringEl = stage.ring(s.position, { kind: s.spinType, name: s.champion.name });
    await stage.fly(winCell, ringEl, s.champion.img);
    hideLayer(stage.reelLayer);
    if (gold) {
      stage.drawLane(s.position, 'gold');
      stage.burst(s.position);
      toast({ title: t('toast.goldSpin'), sub: t('toast.goldSpinSub'), kind: 'gold', icon: '★' });
    }
    lastSolo = res;
    remember({ id: `s-${Date.now()}`, at: new Date().toISOString(), kind: 'solo', picks: [pickOf(s, 0, { scored: Boolean(res.scored) })] });
    if (state.me?.user) {
      await refreshMe();
      if (gold) bumpTracker();
    } else if (gold) emit('gold-drawn');
    renderSide();
  }

  /* ---------- team roll ---------- */
  async function animateTeam(slots) {
    stage.reset();
    for (let i = 0; i < slots.length; i++) {
      await stage.rollRole(slots[i].position, { duration: skip?.skipped ? 0 : 1500, skip, allowed: slots.slice(i).map((x) => x.position) });
      sfx.land();
      stage.ring(slots[i].position, { label: label(slots[i], i), team: true });
      stage.addLane(slots[i].position, 'normal');
    }
    await Promise.all(slots.map((s) => preload(s.champion.img)));
    const cells = await runSlots(stage.slotsLayer, {
      columns: slots.map((s) => ({ pool: poolFor(s.position), winner: { id: s.champion.id, img: s.champion.img, gold: s.spinType === 'gold' } })),
      goldRate,
      skip,
      onTick: sfx.tick,
      onStop: (i, cell, col) => { if (slots[i].spinType === 'gold') col.classList.add('gold'); },
    });
    const anyGold = slots.some((s) => s.spinType === 'gold');
    if (anyGold) sfx.gold(); else sfx.reveal();
    if (!skip?.skipped) await sleep(600);
    await Promise.all(slots.map((s, i) => stage.fly(cells[i], stage.ring(s.position, { label: label(s, i), kind: s.spinType, team: true, name: s.champion.name }), s.champion.img)));
    hideLayer(stage.slotsLayer);
    stage.setLanes(slots.map((s) => ({ position: s.position, kind: s.spinType })));
    slots.forEach((s) => { if (s.spinType === 'gold') stage.burst(s.position); });
    if (anyGold) toast({ title: t('toast.goldSpin'), sub: t('toast.goldSpinSub'), kind: 'gold', icon: '★' });
  }

  function showTeamStatic(slots) {
    stage.reset();
    slots.forEach((s, i) => {
      stage.ring(s.position, { label: label(s, i), kind: s.spinType, team: true, portrait: s.champion.img, name: s.champion.name });
      stage.addLane(s.position, s.spinType);
    });
  }

  async function rollTeam() {
    if (room?.data?.you?.isHost) {
      try { await api(`rooms/${room.code}/spin`, { method: 'POST', body: { positions: [...pools] }, roomToken: room.token }); } catch (err) { errorToast(err); return; }
      await pollRoom(true);
      return;
    }
    let res;
    try { res = await api('spin', { method: 'POST', body: { mode: 'team', size: teamSize, positions: [...pools] } }); } catch (err) { errorToast(err); return; }
    await animateTeam(res.slots);
    lastTeam = { slots: res.slots, practice: 'local_team' };
    remember({ id: `t-${Date.now()}`, at: new Date().toISOString(), kind: 'team', picks: res.slots.map((x, i) => pickOf(x, i, { scored: false })) });
    const golds = res.slots.filter((s) => s.spinType === 'gold').length;
    for (let i = 0; i < golds; i++) emit('gold-drawn');
    renderSide();
  }

  async function roll() {
    if (animating) { if (skip) skip.skipped = true; return; }
    if (mode === 'team' && room?.data && !room.data.you) { openJoinDialog(); return; }
    animating = true;
    skip = { skipped: false };
    sfx.unlockAudio();
    syncControls();
    try {
      if (mode === 'solo') await rollSolo(); else await rollTeam();
    } finally {
      animating = false;
      skip = null;
      syncControls();
    }
  }

  /* ---------- rooms ---------- */
  async function pollRoom(fromHostSpin = false) {
    if (!room || disposed) return;
    const prev = room.data;
    try {
      room.data = await api(`rooms/${room.code}`, { roomToken: room.token });
    } catch (err) {
      if (err.status === 404) { toast({ title: t('team.notFound'), kind: 'error', icon: '!' }); store.set(`ls_room_${room.code}`, null); room = null; navigate('/play'); }
      return;
    }
    if (disposed || !room) return;
    const d = room.data;
    teamSize = d.size; // the host decides the room size
    // Tell members who joined or left.
    if (prev?.you && d.you) {
      const before = new Set(prev.members.map((m) => m.name));
      const now = new Set(d.members.map((m) => m.name));
      for (const n of now) if (!before.has(n)) toast({ title: t('team.joined', { name: n }), icon: '+' });
      for (const n of before) if (!now.has(n)) toast({ title: t('team.left', { name: n }), icon: '−' });
    }
    const spin = d.lastSpin;
    if (spin && spin.seq !== room.seenSeq) {
      const first = room.seenSeq === null;
      room.seenSeq = spin.seq;
      lastTeam = { slots: spin.slots, practice: null };
      if (d.you) {
        remember({
          id: `r-${room.code}-${spin.seq}`, at: spin.at || new Date().toISOString(), kind: 'room', room: room.code,
          picks: spin.slots.map((x, i) => pickOf(x, i, { scored: Boolean(x.scored), who: x.memberName || null, mine: x.seat === d.you.seat })),
        });
      }
      openRows.clear();
      if (first && !fromHostSpin) showTeamStatic(spin.slots);
      else if (!animating || fromHostSpin) {
        const wasAnimating = animating;
        if (!wasAnimating) { animating = true; skip = { skipped: false }; syncControls(); }
        await animateTeam(spin.slots);
        if (!wasAnimating) { animating = false; skip = null; }
      }
      if (state.me?.user) await refreshMe();
    }
    syncControls();
    const sig = JSON.stringify([d.size, d.you, d.members.map((m) => [m.seat, m.name, m.isHost, m.linked, m.online]), spin?.seq ?? null]);
    if (sig !== lastRoomSig) { lastRoomSig = sig; renderSide(); }
    if (!d.you && !joinPrompted) { joinPrompted = true; openJoinDialog(); }
  }

  function startRoomPolling() {
    clearInterval(roomTimer);
    if (!room) return;
    pollRoom();
    roomTimer = setInterval(() => { if (document.visibilityState === 'visible' && !animating) pollRoom(); }, 2500);
  }

  // Visitors join through a dialog: it is not touched by the room refresh, so typing a name always works.
  function openJoinDialog() {
    const d = room?.data;
    if (!d || d.you) return;
    const u = state.me?.user;
    const dlg = modal(`<h2>${esc(t('team.join'))}</h2>
      <p style="color:var(--fg-2);margin:0 0 4px">Room <code>${esc(d.code)}</code> · ${esc(t('lb.players', { n: d.members.length }))}</p>
      ${membersList(d)}
      <form id="room-join" style="display:grid;gap:12px;margin-top:16px">
        ${u ? '' : `<label class="field">${esc(t('team.name'))}<input class="input" name="displayName" maxlength="20" required autocomplete="nickname" enterkeyhint="go"></label>`}
        <button class="btn btn-gold" type="submit">${esc(u ? t('team.joinAs', { riotId: `${u.gameName}#${u.tagLine}` }) : t('team.join'))}</button>
      </form>`, { label: t('team.join') });
    dlg.el.querySelector('#room-join').addEventListener('submit', joinRoom);
  }

  // Shown to the host right after creating a room.
  function openInviteDialog(code) {
    const link = `${location.origin}/room/${code}`;
    const canShare = typeof navigator.share === 'function';
    const dlg = modal(`<h2>${esc(t('team.created'))}</h2>
      <p style="color:var(--fg-2);margin:0 0 14px">${esc(t('team.inviteHint'))}</p>
      <div class="invite"><input class="input" id="dlg-invite" value="${esc(link)}" readonly><button class="btn btn-outline btn-sm" id="dlg-copy">${esc(t('team.copy'))}</button></div>
      ${canShare ? `<button class="btn btn-gold" id="dlg-share" style="width:100%;margin-top:12px">${esc(t('team.share'))}</button>` : ''}`, { label: t('team.created') });
    dlg.el.querySelector('#dlg-copy').addEventListener('click', async () => {
      const input = dlg.el.querySelector('#dlg-invite');
      try { await navigator.clipboard.writeText(link); toast({ title: t('toast.copied') }); } catch { input.select(); }
    });
    dlg.el.querySelector('#dlg-share')?.addEventListener('click', () => {
      navigator.share({ title: 'LeagueSlots', text: t('team.shareText'), url: link }).catch(() => {});
    });
  }

  async function createRoom() {
    let displayName;
    if (!state.me?.user) {
      const dlg = modal(`<h2>${esc(t('team.create'))}</h2><form id="rn" style="display:grid;gap:12px;margin-top:10px">
        <label class="field">${esc(t('team.name'))}<input class="input" name="n" maxlength="20" required autocomplete="nickname"></label>
        <button class="btn btn-gold" type="submit">${esc(t('team.create'))}</button></form>`);
      displayName = await new Promise((resolve) => {
        dlg.el.querySelector('#rn').addEventListener('submit', (e) => { e.preventDefault(); resolve(new FormData(e.target).get('n')); closeModal(); });
      });
    }
    try {
      const r = await api('rooms', { method: 'POST', body: { displayName, size: teamSize } });
      store.set(`ls_room_${r.code}`, r.token);
      history.pushState({}, '', `/room/${r.code}`);
      room = { code: r.code, token: r.token, data: null, seenSeq: null };
      lastRoomSig = null;
      startRoomPolling();
      openInviteDialog(r.code);
    } catch (err) { errorToast(err); }
  }

  async function joinRoom(e) {
    e.preventDefault();
    const displayName = new FormData(e.target).get('displayName') || undefined;
    try {
      const r = await api(`rooms/${room.code}/join`, { method: 'POST', body: { displayName }, roomToken: room.token });
      room.token = r.token;
      store.set(`ls_room_${room.code}`, r.token);
      closeModal();
      await pollRoom();
    } catch (err) { if (err.code === 'room_full') toast({ title: t('team.full'), kind: 'error', icon: '!' }); else errorToast(err); }
  }

  async function leaveRoom() {
    try { await api(`rooms/${room.code}/leave`, { method: 'POST', roomToken: room.token }); } catch { /* ignore */ }
    store.set(`ls_room_${room.code}`, null);
    room = null;
    clearInterval(roomTimer);
    lastTeam = null;
    navigate('/play');
  }

  /* ---------- controls ---------- */
  rollBtn.addEventListener('click', roll);
  root.querySelectorAll('#mode button').forEach((b) => b.addEventListener('click', () => {
    if (animating || b.dataset.mode === mode) return;
    mode = b.dataset.mode;
    store.set('ls_mode', mode);
    if (mode === 'solo' && room) { navigate('/play'); return; }
    stage.reset();
    if (mode === 'solo') showChallengeOnBoard(); else if (lastTeam) showTeamStatic(lastTeam.slots);
    syncControls();
    renderSide();
  }));
  root.querySelectorAll('#sizes button').forEach((b) => b.addEventListener('click', async () => {
    if (animating) return;
    if (room?.data?.you && !room.data.you.isHost) return;
    teamSize = Number(b.dataset.size);
    store.set('ls_team_size', teamSize);
    if (room?.data?.you?.isHost) { try { await api(`rooms/${room.code}/size`, { method: 'POST', body: { size: teamSize }, roomToken: room.token }); } catch (err) { errorToast(err); } }
    syncControls();
  }));
  $('#sound', root).addEventListener('click', () => { sfx.setSound(!sfx.soundOn()); syncControls(); });
  $('#history', root).addEventListener('click', historyDialog);
  $('#reset', root).addEventListener('click', () => {
    if (animating) return;
    stage.reset();
    lastSolo = null;
    if (mode === 'team' && !room) lastTeam = null;
    showChallengeOnBoard();
    renderSide();
  });
  // "All roles" → tapping one role picks just that role; further taps add or remove roles.
  function pickRole(role) {
    if (animating) return;
    if (mode === 'team' && room && !room.data?.you?.isHost) return;
    const all = pools.size === POSITIONS.length;
    if (role === 'ALL') POSITIONS.forEach((p) => pools.add(p));
    else if (all) { pools.clear(); pools.add(role); }
    else if (pools.has(role)) { pools.delete(role); if (!pools.size) POSITIONS.forEach((p) => pools.add(p)); }
    else pools.add(role);
    store.set('ls_pools', [...pools]);
    syncControls();
  }
  $('#roles', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-role]');
    if (b) pickRole(b.dataset.role);
  });

  const offMe = on('me', () => { if (!animating) { if (mode === 'solo' && !lastSolo) showChallengeOnBoard(); renderSide(); } });

  syncControls();
  showChallengeOnBoard();
  renderSide();
  if (room) startRoomPolling();

  return () => {
    disposed = true;
    if (skip) skip.skipped = true;
    clearInterval(roomTimer);
    offMe();
  };
}

function historyDialog() {
  const list = readHistory();
  const kindLabel = (e) => (e.kind === 'room' ? t('hist.room', { code: e.room }) : e.kind === 'team' ? t(`size.${e.picks.length}`) : t('mode.solo'));
  const who = (e, p) => p.who || (e.picks.length > 1 ? t('team.player', { n: (p.seat ?? 0) + 1 }) : '');
  const title = (e) => (e.picks.length === 1
    ? `${e.picks[0].champion.name} · ${t(`pos.${e.picks[0].position}`)}`
    : e.picks.map((p) => p.champion.name).join(', '));
  const detail = (e, p) => `<div class="rh-pick ${p.spinType === 'gold' ? 'gold' : ''}">
      <div class="rh-pick-head"><img src="${esc(p.champion.img)}" alt=""><b>${esc(p.champion.name)}</b>
        ${positionPill(p.position)}${spinPill(p.spinType)}${who(e, p) ? `<span class="pill ${p.mine ? 'cyan' : ''}">${esc(who(e, p))}</span>` : ''}
        <span class="pill">${esc(p.scored ? t('team.tracked') : t('spin.practice'))}</span></div>
      ${p.spinType === 'gold' && p.build ? buildHtml(p.build) : `<div class="section-label">${esc(t('build.recommended'))}</div>`}
      ${buildLinks(p.champion.id, p.position)}
    </div>`;
  const dlg = modal(`<h2>${esc(t('hist.title'))}</h2>
    <p style="color:var(--muted);margin:0 0 14px">${esc(t('hist.sub'))}</p>
    ${list.length ? `<ul class="rh-list">${list.map((e, i) => `
      <li class="rh ${e.picks.some((p) => p.spinType === 'gold') ? 'gold' : ''}">
        <button class="rh-head" data-rh="${i}" aria-expanded="false" aria-controls="rh-${i}">
          <span class="rh-pics">${e.picks.map((p) => `<img src="${esc(p.champion.img)}" alt="" class="${p.spinType === 'gold' ? 'gold' : ''}">`).join('')}</span>
          <span class="rh-text"><b>${esc(title(e))}</b><small>${esc(kindLabel(e))} · ${esc(timeText(e.at))}</small></span>
          <span class="chev" aria-hidden="true">▾</span>
        </button>
        <div class="rh-body" id="rh-${i}" hidden></div>
      </li>`).join('')}</ul>
      <div style="display:flex;justify-content:flex-end;margin-top:14px"><button class="link-btn" id="rh-clear">${esc(t('hist.clear'))}</button></div>`
    : `<p class="empty" style="padding:24px 0">${esc(t('hist.empty'))}</p>`}`, { label: t('hist.title') });
  dlg.el.querySelector('.rh-list')?.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-rh]');
    if (!b) return;
    const e = list[Number(b.dataset.rh)];
    const body = dlg.el.querySelector(`#rh-${b.dataset.rh}`);
    if (!body.innerHTML) body.innerHTML = e.picks.map((p) => detail(e, p)).join('');
    body.hidden = !body.hidden;
    b.setAttribute('aria-expanded', String(!body.hidden));
  });
  const clear = dlg.el.querySelector('#rh-clear');
  clear?.addEventListener('click', () => {
    if (!clear.dataset.armed) { clear.dataset.armed = '1'; clear.textContent = `${t('hist.clear')}?`; clear.style.color = 'var(--red)'; return; }
    store.set(HISTORY_KEY, []);
    historyDialog();
  });
}
