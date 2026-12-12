// Play: the floating Rift with role roulette and CS:GO-style reels, the champion card result, the control dock
// (mode, roles, roll) and a drawer with the champion pool and the roll history.
import { api } from './api.js';
import { t, getLang } from './i18n.js';
import { $, esc, store, session, sleep, preload, on, emit, reduceMotion } from './util.js';
import { POSITIONS, ICON } from './positions.js';
import { createStage } from './stage.js';
import { prepareReel, prepareSlots, mountReel, runSlots, hideLayer } from './reel.js';
import * as sfx from './sound.js';
import { toast, errorToast, modal, closeModal, statusPill, checksHtml, timeText } from './ui.js';
import { headlineHtml, crumbHtml, layoutHtml, loadoutHtml, actionsHtml, copyShare, copyItemSet, ambience, art } from './result.js';
import { state, champImg, setMe, refreshMe, connectFlow, navigate, bumpTracker } from './app.js';
import { mapTheme, winterOffered, toggleWinter } from './theme.js';

const SIZES = [2, 3, 4, 5];
// Why a team seat is not scored.
const REASON = { open_seat: 'practice.open_seat', not_linked: 'team.r.not_linked', open_challenge: 'team.r.open_challenge', cooldown: 'team.r.cooldown' };

// Roll history: the last 20 rolls with their builds. Kept in this browser only, nothing is sent anywhere.
const ROLL_KEY = 'ls_roll';          // sessionStorage: the roll on screen (see saveRoll in mount)
const ROLL_KEEP_MS = 12 * 3600_000;  // ... which is kept for half a day at most
const EXCLUDE_KEY = 'ls_excluded';   // localStorage: the champions the visitor took out of their pool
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
  position: s.position, spinType: s.spinType, build: s.build || null, guide: s.guide || null, share: s.share || null, seat: s.seat ?? i,
  // Plan B: the alternatives, by name only
  ...(s.plan?.length ? { plan: s.plan.map((a) => ({ slot: a.slot, position: a.position, champion: { id: a.champion.id, name: a.champion.name, img: a.champion.img } })) } : {}),
  ...extra,
});

export async function mount(root, { params }) {
  let mode = params.room ? 'team' : store.get('ls_mode', 'solo');
  let teamSize = store.get('ls_team_size', 5);
  const pools = new Set(store.get('ls_pools', POSITIONS));
  let room = params.room ? { code: params.room, token: store.get(`ls_room_${params.room}`, null), data: null, seenSeq: null } : null;
  let animating = false;
  let skip = null;
  // "Quick roll" (behind the gear): a roll then starts as skipped, so the show is left out and the result is there
  // at once. It is the same path as a tap on "Skip".
  const quickRoll = () => store.get('ls_quick', false) === true;
  let infos = [];           // the info points next to the switches (filled further down)
  let rolling = null;       // null | 'role' | position — what the headline says while rolling
  let lastSolo = null;      // last solo spin response
  let lastSoloAt = 0;       // when that response came (account data asked for later knows the roll)
  let hideRecent = false;   // "Reset" hides a finished challenge until the next roll
  let roleNote = null;      // why a linked player's last "Role only" roll was a practice roll: { reason, until, needed }
  // The start screen (map, mode, roles, roll button) although there is a result: after "Roll again" or a click on
  // the logo. The result is only put aside; "Back to the result" brings it back.
  let picking = Boolean(state.goHome);
  state.goHome = false;
  let lastTeam = null;      // { slots, practice }; a team's "Role only" roll: { slots: [{ position, second }], roleOnly: true }
  let tab = store.get('ls_side_tab', 'hist') === 'pool' ? 'pool' : 'hist';
  let drawerOpen = false;
  let openHistory = null;   // history entry opened in the drawer
  // Plan B (solo): the roll comes with a second role and reserve champions. The player's choice, kept in this browser.
  let planOn = store.get('ls_plan', true) !== false;
  let planSel = 'a';        // which pick of such a roll the result shows: 'a' (the roll itself), 'a2', 'b', 'b2'
  const rowSel = new Map(); // the same choice per row of a duo's lineup (row → 'a' | 'a2' | 'b' | 'b2')
  // "Role only" (solo): the roll draws a role and nothing else. The player's choice, kept in this browser.
  let roleOnly = store.get('ls_role_only', false) === true;
  let lastRole = null;      // what such a roll drew: { position, second }; it stands on the map until the stage is cleared
  let reveal = false;       // the champion card flips in once, right after a roll
  let pendingIntro = null;  // the champion intro that is still up when a roll ends: it leaves as the result arrives
  const arrival = { late: null, ghost: null, all: null, intro: null }; // timers of the movement from the stage to the result; the intro still up
  let rolled = false;       // the roll that just ended left its result on the stage
  let disposed = false;
  let roomTimer = null;
  let pending = null;       // the answer of a roll whose show is still running: { solo } or { team }
  // A roll stays until the next one. This page is built anew whenever it is opened: after a change of language
  // (changeLang in app.js), after a visit to another page, after a reload. What was on screen comes along: the
  // roll, and which of its picks was open.
  //   - A change of language hands it over directly (state.rollCarry), with how far the page was moved down.
  //   - Otherwise it is taken from this tab's own memory (sessionStorage, see saveRoll): there it outlives a
  //     reload, and it is gone when the tab is closed. A room keeps no such copy: its lineup comes from the server.
  let carried = state.rollCarry || null;
  state.rollCarry = null;
  if (!carried && !room) carried = storedRoll();
  if (carried) {
    ({ lastSolo, lastSoloAt, lastRole, hideRecent, planSel } = carried);
    picking = picking || Boolean(carried.picking); // (a click on the logo asks for the start screen: the roll is then put aside)
    if (!room) lastTeam = carried.lastTeam;
    for (const [row, sel] of carried.rowSel) rowSel.set(row, sel);
    // A scored roll's copy of its challenge is out of date once the account says something else (see the "me"
    // listener further down): then the account's word is shown.
    if (lastSolo?.scored && (state.meAsked || 0) > lastSoloAt && state.me?.challenge?.id !== lastSolo.challenge?.id) lastSolo = null;
  }
  // What there is to carry: the roll on screen. A roll whose show is still running goes along as its result.
  function rollState() {
    const s = { lastSolo, lastSoloAt, lastTeam, lastRole, hideRecent, picking, planSel, rowSel: [...rowSel] };
    if (pending?.solo) Object.assign(s, { lastSolo: pending.solo, lastSoloAt: pending.at, picking: false, hideRecent: false, lastRole: null });
    if (pending?.team) s.lastTeam = pending.team;
    return s;
  }
  // The copy in this tab's memory. It notes its language (the names in it are in that language) and whose it is.
  function saveRoll() {
    if (room) return;
    const s = rollState();
    if (!s.lastSolo && !s.lastTeam && !s.lastRole && !s.hideRecent) { session.remove(ROLL_KEY); return; }
    session.set(ROLL_KEY, { v: 1, at: Date.now(), lang: getLang(), user: state.me?.user?.slug || null, ...s });
  }
  // ... and reading it back: only a copy that is this visitor's, not older than half a day, and whose champions the
  // game data still knows. Anything else is thrown away.
  function storedRoll() {
    const s = session.get(ROLL_KEY, null);
    if (!s) return null;
    const known = (x) => !x?.champion || state.champs.has(x.champion.id);
    const ok = s.v === 1 && Date.now() - s.at < ROLL_KEEP_MS && s.user === (state.me?.user?.slug || null)
      && Array.isArray(s.rowSel) && (!s.lastSolo || (s.lastSolo.spin && known(s.lastSolo.spin) && (s.lastSolo.spin.plan || []).every(known)))
      && (!s.lastTeam || (Array.isArray(s.lastTeam.slots) && s.lastTeam.slots.length > 0 && (s.lastTeam.roleOnly
        ? s.lastTeam.slots.every((x) => POSITIONS.includes(x?.position) && !x.champion && (x.second == null || POSITIONS.includes(x.second)))
        : s.lastTeam.slots.every((x) => x?.champion && known(x)))))
      && (!s.lastRole || POSITIONS.includes(s.lastRole.position));
    if (!ok) { session.remove(ROLL_KEY); return null; }
    return { ...s, stored: true };
  }
  // The room is asked every 2.5 s while somebody is at the page. Once nothing was touched and nothing changed for
  // three minutes (people have left for their game, the tab stays open), it is watched sparingly: a small signal
  // that all members share ("has anything changed?") every 10 s, and the full room about every 45 s, so the others
  // still see this player as present. Any touch of the page, and any change, brings the quick rhythm back at once.
  const ROOM = { fast: 2500, idleAfter: 180_000, slow: 10_000, heartbeat: 45_000 };
  const roomSeen = { active: Date.now(), full: 0, pulse: 0 };
  const roomIdle = () => Date.now() - roomSeen.active > ROOM.idleAfter;
  let joinPrompted = false; // visitors get the join dialog once, automatically
  let lastRoomSig = null;   // re-render only when the room really changed
  const openRows = new Set(); // team rows the player expanded (kept across refreshes)

  root.innerHTML = `
    <section class="arena" id="arena">
      <header class="a-head">
        <div class="a-title" id="phead"></div>
        <div class="a-tools">
          <button class="chip-btn back-chip" id="backchip" data-act="show-result" hidden></button>
          <span class="room-chip" id="roomchip" hidden></span>
          <button class="chip-btn" data-drawer="pool">${esc(t('side.pool'))} <b id="pool-count"></b></button>
          <button class="chip-btn" data-drawer="hist">${esc(t('hist.open'))} <b id="hist-count"></b></button>
          <span class="plan-group" id="plan-group">
            <button class="chip-btn plan-chip" id="planb" aria-pressed="false">${esc(t('plan.toggle'))}<i class="sw" aria-hidden="true"></i></button>
            <button class="info-dot" id="plan-info" aria-expanded="false" aria-controls="plan-pop" aria-label="${esc(t('plan.infoLabel'))}">i</button>
            <span class="info-pop" id="plan-pop" role="note">${esc(t('plan.info'))}</span>
          </span>
          <span class="plan-group" id="role-group">
            <button class="chip-btn plan-chip" id="roleonly" aria-pressed="false">${esc(t('roleonly.toggle'))}<i class="sw" aria-hidden="true"></i></button>
            <button class="info-dot" id="role-info" aria-expanded="false" aria-controls="role-pop" aria-label="${esc(t('roleonly.infoLabel'))}">i</button>
            <span class="info-pop" id="role-pop" role="note">${esc(t('roleonly.info', { n: state.config?.rules?.points?.role ?? 25 }))}</span>
          </span>
          <div class="stage-slot mini" id="slot-mini" hidden></div>
          <button class="btn-roll js-roll head-roll" hidden>${esc(t('roll'))}</button>
        </div>
      </header>
      <div class="stage-slot" id="slot-main"><div class="board" id="board"></div></div>
      <div class="p-body" id="pbody" aria-live="polite"></div>
      <div class="dock" id="dock">
        <div class="seg two" id="mode" role="group" aria-label="${esc(t('a11y.mode'))}">
          <button data-mode="solo">${esc(t('mode.solo'))}</button><button data-mode="team">${esc(t('mode.team'))}</button>
        </div>
        <div class="seg sizes" id="sizes" role="group" aria-label="${esc(t('a11y.teamSize'))}">
          ${SIZES.map((n) => `<button data-size="${n}">${esc(t(`size.${n}`))}</button>`).join('')}
        </div>
        <div class="roles" id="roles" role="group" aria-label="${esc(t('roles.label'))}">
          <button class="role-chip all" data-role="ALL"><span class="rl">${esc(t('roles.all'))}</span></button>
          ${POSITIONS.map((p) => `<button class="role-chip" data-role="${p}" title="${esc(t(`pos.${p}`))}" aria-label="${esc(t(`pos.${p}`))}"><img src="${ICON[p]}" alt=""><span class="rl">${esc(t(`pos.${p}`))}</span></button>`).join('')}
        </div>
        <button class="btn-roll js-roll" id="roll">${esc(t('roll'))}</button>
        <div class="dock-info">
          <span class="pool-line" id="pool-line"></span>
          <span class="side-links"><button class="link-btn" id="reset">${esc(t('reset'))}</button><button class="link-btn" id="sound"></button><button class="link-btn" id="winter" hidden></button></span>
        </div>
      </div>
      <p class="roles-hint" id="roles-hint" hidden></p>
      <div id="room-box"></div>
      <div class="team-body" id="tbody"></div>
    </section>
    <div class="drawer-bg" id="drawer-bg" hidden></div>
    <aside class="drawer" id="drawer" aria-label="${esc(t('hist.open'))}" hidden>
      <div class="drawer-head">
        <div class="seg two" id="dtabs" role="tablist">
          <button data-tab="pool" role="tab">${esc(t('side.pool'))}</button><button data-tab="hist" role="tab">${esc(t('hist.open'))}</button>
        </div>
        <button class="icon-btn" id="drawer-x" aria-label="${esc(t('close'))}">✕</button>
      </div>
      <div class="drawer-body" id="drawer-body"></div>
    </aside>`;

  const board = $('#board', root);
  // The play page is as wide as the window: the map runs from edge to edge (see "the big stage" in app.css).
  const page = document.getElementById('view');
  page.classList.add('wide');
  sfx.preloadRoll();
  const serverTheme = state.config?.mapTheme; // follows League's own winter map
  const stage = createStage(board, { onBadge: (pos) => pickRole(pos), theme: mapTheme(serverTheme) });
  const rollButtons = [...root.querySelectorAll('.js-roll')];
  const head = $('#phead', root);
  const body = $('#pbody', root);
  const teamBody = $('#tbody', root);
  const slotMain = $('#slot-main', root);
  const slotMini = $('#slot-mini', root);
  const arena = $('#arena', root);

  /* ---------- helpers ---------- */
  // The visitor's own pool: champions taken out in the pool drawer (one they do not own, say). The choice is kept in
  // this browser and goes along with every roll made here; the server leaves those champions out (narrowPools in
  // lib/spin.js). Every role keeps at least `minPool` champions, here and there. A room's roll is the host's and
  // for everybody: there the full pool is used.
  const minPool = state.config?.rules?.minPoolPerRole ?? 5;
  const fullPool = (position) => state.static.pools[position] || [];
  const excluded = new Set([].concat(store.get(EXCLUDE_KEY, [])).filter((id) => state.champs.has(id)));
  // (Pools change with patches: should the stored choice now leave a role too small, champions come back.)
  const storedOut = excluded.size;
  for (const p of POSITIONS) {
    const out = fullPool(p).filter((id) => excluded.has(id));
    for (let left = fullPool(p).length - out.length; left < Math.min(minPool, fullPool(p).length) && out.length; left++) excluded.delete(out.pop());
  }
  if (excluded.size !== storedOut) { if (excluded.size) store.set(EXCLUDE_KEY, [...excluded]); else store.remove(EXCLUDE_KEY); }
  const ownPool = () => !room;
  const poolIds = (position) => (ownPool() && excluded.size ? fullPool(position).filter((id) => !excluded.has(id)) : fullPool(position));
  const excludeList = () => (ownPool() && excluded.size ? [...excluded] : undefined);
  const saveExcluded = () => { if (excluded.size) store.set(EXCLUDE_KEY, [...excluded]); else store.remove(EXCLUDE_KEY); };
  // A roll the server refused: said in the page's words where it has them.
  const rollError = (err) => { if (err?.code === 'pool_too_small') toast({ title: t('pool.min', { n: minPool }), kind: 'error', icon: '!' }); else errorToast(err); };
  const poolFor = (position) => poolIds(position).map((id) => ({ id, img: champImg(id) }));
  // A card of the solo reel is bigger: it shows the champion's large picture.
  const cardOf = (id) => ({ id, img: champImg(id), art: art.tile(id) });
  // Share of Gold Spins; the reels show gold champions passing by at this real rate.
  const goldRate = state.config?.rules?.goldChance ?? 0.1;
  const goldPct = () => new Intl.NumberFormat(getLang(), { style: 'percent', maximumFractionDigits: 1 }).format(goldRate);
  const label = (slot, i) => (slot.memberName ? slot.memberName.split('#')[0].slice(0, 12) : `P${i + 1}`);
  const canPick = () => !(mode === 'team' && room && !room.data?.you?.isHost);
  const planFits = () => mode === 'solo' || (teamSize === 2 && canPick()); // where "2nd Role" can be had
  const activeRoles = () => (canPick() ? POSITIONS.filter((p) => pools.has(p)) : POSITIONS);
  const poolSize = () => new Set(activeRoles().flatMap((p) => poolIds(p))).size;

  // A roll with Plan B is several picks: the roll itself and its alternatives. The one the result shows:
  const planOf = (view) => (view && view.kind !== 'recent' && view.spin.plan?.length ? view.spin.plan : null); // (a decided challenge shows what was played)
  const shownPick = (view) => planOf(view)?.find((a) => a.slot === planSel) || view.spin;

  // The solo result there is to show, if any.
  function soloResult() {
    const me = state.me;
    if (lastSolo && !lastSolo.scored) return { kind: 'practice', spin: lastSolo.spin };
    if (me?.challenge && !isRole(me.challenge)) return { kind: 'challenge', spin: me.challenge };
    if (lastSolo?.challenge) return { kind: 'challenge', spin: lastSolo.challenge };
    if (me?.recent && !hideRecent && !isRole(me.recent)) return { kind: 'recent', spin: me.recent };
    return null;
  }
  // A "Role only" challenge (open, or just decided) names no champion and has no result page: it shows on the
  // start screen, its roles on the map and its status below.
  const isRole = (c) => c?.spinType === 'role';
  function roleResult() {
    const me = state.me;
    if (isRole(me?.challenge)) return me.challenge;
    if (isRole(me?.recent) && !hideRecent) return me.recent;
    return null;
  }
  // What the main area shows in solo mode once nothing is rolling: the result, or the start screen.
  const soloView = () => (picking ? null : soloResult());

  // The map is big while rolling and in team mode; next to a solo result it shrinks into the header.
  function placeBoard() {
    const big = mode === 'team' || animating || !soloView();
    const target = big ? slotMain : slotMini;
    // (while the stage dissolves over a result it sits in a layer of its own and comes back by itself, see arrive)
    const dissolving = target === slotMini && board.parentElement?.classList.contains('stage-ghost');
    if (board.parentElement !== target && !dissolving) {
      if (!shifting) endArrival(); // should the stage still be on its way, it stops here
      target.appendChild(board);
    }
    slotMain.hidden = !big;
    slotMini.hidden = big;
    arena.classList.toggle('has-result', !big);
    // Above the big stage there is one slim row: the tools, and while a roll runs its caption in their place.
    const onAir = big && animating;
    if (!onAir) head.parentElement.style.minHeight = '';
    arena.classList.toggle('on-air', onAir);
    root.querySelector('.head-roll').hidden = big;
    fitStage();
  }

  // On a wide window the control bar floats over the lower edge of the map. What stands in the stage (the reels,
  // the champion's name, the middle of the map) keeps clear of it: the page says how much room the bar takes.
  const floatingDock = window.matchMedia('(min-width: 1160px) and (min-height: 600px)'); // (the same as in app.css)
  const dock = $('#dock', root);
  function fitStage() {
    const floats = floatingDock.matches && !arena.classList.contains('has-result');
    arena.style.setProperty('--dock-h', floats ? `${dock.offsetHeight + 16}px` : '0px');
  }
  const dockSizes = window.ResizeObserver ? new ResizeObserver(fitStage) : null;
  dockSizes?.observe(dock);
  window.addEventListener('resize', fitStage);

  function syncControls() {
    // As a roll starts, the row above the stage keeps the height it has with the tools (on a phone they may fill two
    // lines), so the stage does not move when the caption takes their place.
    if (animating && !arena.classList.contains('on-air') && !arena.classList.contains('has-result')) {
      head.parentElement.style.minHeight = `${head.parentElement.offsetHeight}px`;
    }
    root.querySelectorAll('#mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('#sizes', root).hidden = mode !== 'team';
    root.querySelectorAll('#sizes button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.size) === teamSize)));
    // "2nd Role" (Plan B) is a choice for solo rolls, made on the start screen. In team mode the switch stays in its
    // place, greyed out: the row above the stage keeps its height (on a narrow phone the chips fill two lines), so
    // the stage does not jump when the mode changes.
    // It is there for a solo roll and for a duo (two players have four different roles between them; more
    // players have not), and in a room it is the host's choice.
    const planChip = $('#planb', root);
    const onResult = mode === 'solo' && Boolean(soloView());
    $('#plan-group', root).hidden = onResult;
    planChip.disabled = !planFits();
    planChip.title = planFits() ? '' : t('plan.only');
    planChip.setAttribute('aria-pressed', String(planOn && planFits()));
    if (animating) closeInfos();
    const roleChip = $('#roleonly', root);
    $('#role-group', root).hidden = onResult;
    roleChip.disabled = !canPick(); // (solo and team alike; in a room it is the host's choice)
    roleChip.setAttribute('aria-pressed', String(roleOnly && canPick()));
    $('#sound', root).textContent = `${t('sound')}: ${sfx.soundOn() ? t('on') : t('off')}`;
    $('#sound', root).setAttribute('aria-pressed', String(sfx.soundOn()));
    // The winter map: one tap between it and the classic map, offered while the winter map is around. (The map
    // picker behind the gear has the same choice, and "automatic".)
    const winter = $('#winter', root);
    winter.hidden = !winterOffered(serverTheme);
    const winterOn = mapTheme(serverTheme) === 'winter';
    winter.textContent = `❄ ${t('theme.winter')}: ${winterOn ? t('on') : t('off')}`;
    winter.setAttribute('aria-pressed', String(winterOn));
    // Role choice: solo, local team, or the host of a room (members only watch).
    const pick = canPick();
    const all = pools.size === POSITIONS.length;
    const rolesEl = $('#roles', root);
    rolesEl.classList.toggle('subset', !all);
    rolesEl.classList.toggle('locked', !pick);
    rolesEl.querySelectorAll('[data-role]').forEach((b) => {
      b.disabled = !pick;
      b.setAttribute('aria-pressed', String(b.dataset.role === 'ALL' ? all : !all && pools.has(b.dataset.role)));
    });
    stage.setPools(pick ? pools : new Set(POSITIONS));
    const tooFew = pick && mode === 'team' && pools.size < teamSize;
    const hint = $('#roles-hint', root);
    hint.hidden = !tooFew;
    if (tooFew) hint.textContent = t('roles.needMore', { n: teamSize });
    // On the start screen the result that was put aside (the running challenge above all) stays one tap away.
    const aside = picking && mode === 'solo' && !animating ? soloResult() : null;
    const back = $('#backchip', root);
    back.hidden = !aside;
    if (aside) {
      back.innerHTML = `<img src="${esc(aside.spin.champion.img)}" alt="" width="26" height="26"><span>${esc(t(aside.kind === 'challenge' ? 'back.challenge' : 'back.result'))}: <b>${esc(aside.spin.champion.name)}</b></span>`;
    }
    const chip = $('#roomchip', root);
    chip.hidden = !(mode === 'team' && room?.data);
    if (room?.data) chip.innerHTML = `Room <code>${esc(room.code)}</code> · ${esc(t('lb.players', { n: room.data.members.length }))}`;
    const visitor = mode === 'team' && room && !room.data?.you; // not (yet) a member of this room
    const waiting = mode === 'team' && room?.data?.you && !room.data.you.isHost;
    const hasResult = mode === 'team' ? Boolean(lastTeam) : Boolean(soloView() || lastRole);
    for (const b of rollButtons) {
      b.disabled = !animating && (waiting || (visitor && !room.data) || (tooFew && !visitor));
      b.textContent = animating ? t('skip') : waiting ? t('waitingHost') : visitor ? t('team.join') : hasResult ? t('side.again') : t('roll');
    }
    const n = poolSize();
    $('#pool-line', root).innerHTML = `<span class="dot"></span>${esc(t('side.poolLine', { n, pct: goldPct() }))}`;
    $('#pool-count', root).textContent = n;
    $('#hist-count', root).textContent = readHistory().length || '';
    root.querySelectorAll('#dtabs [data-tab]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
      b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    });
    placeBoard();
  }

  /* ---------- main area ---------- */
  function devSimHtml(ch) {
    if (state.config?.env === 'production' || !state.me?.user?.isTest || !ch || !['active', 'waiting', 'checking'].includes(ch.status)) return '';
    const gold = ch.spinType === 'gold';
    return `<div class="section-label">${esc(t('dev.title'))}</div>
      <div class="ch-actions">
        <button class="btn btn-cyan btn-sm" data-sim="win-follow">${esc(t('dev.win'))}${gold ? ` · ${esc(t('dev.follow'))}` : ''}</button>
        ${gold ? `<button class="btn btn-ghost btn-sm" data-sim="win-standard">${esc(t('dev.win'))} · ${esc(t('dev.standard'))}</button>` : ''}
        ${ch.plan?.some((a) => a.slot === 'b') || ch.second ? `<button class="btn btn-ghost btn-sm" data-sim="win-follow-b">${esc(t('dev.win'))} · ${esc(t('dev.planB'))}</button>` : ''}
        ${ch.plan?.some((a) => a.slot === 'a2') ? `<button class="btn btn-ghost btn-sm" data-sim="win-follow-a2-banned">${esc(t('dev.win'))} · ${esc(t('dev.reserve'))}</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-sim="loss">${esc(t('dev.loss'))}</button>
      </div><p class="item-legend">${esc(t('dev.note'))}</p>`;
  }

  // Status of a scored challenge: live bar while open, outcome with the verification report afterwards.
  function challengeStatusHtml(ch) {
    const open = ['active', 'waiting', 'checking'].includes(ch.status);
    const me = state.me;
    const tracking = me?.user && !me.user.trackingAvailable && open
      ? `<p class="status-line"><span class="ico">ⓘ</span><span>${esc(me.user.isTest ? t('ch.testAccount') : t('ch.noTracking'))}</span></p>` : '';
    if (open) {
      // (past the deadline the challenge only waits for a game begun before it: say so, and it can be ended at once)
      const late = new Date(ch.expiresAt).getTime() < Date.now();
      return `<div class="card r-status">
          <span class="r-live">${statusPill(ch.status)}</span>
          <span class="r-status-text">${esc(ch.champion ? t('result.track', { champion: ch.champion.name, position: t(`pos.${ch.position}`) })
            : t(ch.second ? 'rolech.track2' : 'rolech.track', { position: t(`pos.${ch.position}`), second: ch.second ? t(`pos.${ch.second}`) : '' }))}
            ${ch.plan?.length ? `<small>${esc(t('plan.track'))}</small>` : ''}
            <small>${esc(late ? t('ch.overtime') : t('ch.expires', { time: timeText(ch.expiresAt) }))}${ch.lastCheckedAt ? ` · ${esc(t('ch.checked', { time: timeText(ch.lastCheckedAt) }))}` : ''}</small></span>
          <span class="r-status-btns">
            <button class="btn btn-cyan btn-sm" data-act="ch-refresh">${esc(t('ch.checkNow'))}</button>
            ${ch.status !== 'checking' ? `<button class="btn btn-ghost btn-sm" data-act="ch-giveup">${esc(t(late ? 'ch.end' : 'ch.giveUp'))}</button>` : ''}
          </span>
        </div>${tracking}${ch.result ? checksHtml(ch.result) : ''}${devSimHtml(ch)}`;
    }
    const ok = ch.status === 'completed';
    const line = ok ? `${t('toast.completed')} ${t('ch.points', { n: ch.points })}` : ch.status === 'failed' ? t('toast.failedSub') : t(`status.${ch.status}`);
    // decided through Plan B: say which pick counted, and why
    const via = !ch.via ? '' : ch.via.slot === 'b' ? t('via.b')
      : t(ch.via.why === 'banned' ? 'via.banned' : 'via.taken', { champion: ch.via.stoodFor?.name || ch.via.first?.name || '' });
    return `<div class="card r-status ${ok ? 'done' : 'over'}">
        <span class="r-live">${statusPill(ch.status)}</span><span class="r-status-text">${esc(line)}${via ? `<small>${esc(via)}</small>` : ''}</span>
      </div>${ch.result ? checksHtml(ch.result) : ''}`;
  }

  // Plan B on a result: the picks as tiles, in two pairs (first role, second role), each a champion and its reserve.
  // A tile shows its pick in the card and the build below. `fresh`: right after the roll, the alternatives are
  // dealt one after the other.
  // sel: the pick that is shown. row: the row of a team's lineup the tiles belong to (a solo result has none).
  function planHtml(spin, plan, fresh, { sel = planSel, row = null } = {}) {
    const by = (slot) => plan.find((a) => a.slot === slot);
    const tile = (x, slot, first) => {
      const reserve = slot.endsWith('2');
      // "1st Role · Mid", "2nd Role · ADC"; a reserve is for the role next to it. (On a phone the role's name is left
      // out: its emblem is on the picture.)
      const label = reserve ? esc(t('plan.reserve')) : `${esc(t(slot === 'a' ? 'plan.a' : 'plan.b'))}<span class="pt-role"> · ${esc(t(`pos.${x.position}`))}</span>`;
      const tip = reserve ? t('plan.for', { champion: first.champion.name }) : t(`pos.${x.position}`);
      // (the name in full for a narrow tile that cuts it short, and what the pick is for)
      return `<button class="plan-tile ${reserve ? 'reserve' : ''} ${x.spinType === 'gold' ? 'gold' : ''}" data-plan="${slot}"${row === null ? '' : ` data-prow="${row}"`} aria-pressed="${sel === slot}" title="${esc(`${x.champion.name}${tip ? ` – ${tip}` : ''}`)}">
          <span class="pt-pic"><img src="${esc(x.champion.img)}" alt=""><img class="pt-pos" src="${ICON[x.position]}" alt=""></span>
          <span class="pt-text"><small>${label}</small><b>${esc(x.champion.name)}</b></span>
        </button>`;
    };
    const pair = (first, slot, reserve) => (first ? `<div class="plan-pair">${tile(first, slot)}${reserve ? `<span class="plan-or" aria-hidden="true">›</span>${tile(reserve, reserve.slot, first)}` : ''}</div>` : '');
    return `<div class="plan ${fresh ? 'fresh' : ''}" role="group" aria-label="${esc(t('plan.toggle'))}">
        <div class="plan-pairs">${pair(spin, 'a', by('a2'))}${pair(by('b'), 'b', by('b2'))}</div>
        <p class="plan-rule">${esc(t('plan.rule'))}</p>
      </div>`;
  }

  function practiceStatusHtml(res) {
    const p = res.practice || {};
    const note = t(`practice.${p.reason || 'not_linked'}`, { time: p.until ? timeText(p.until) : '' });
    const ch = state.me?.challenge;
    return `<div class="card r-status">
        <span class="r-live">${esc(t('spin.practice'))}</span><span class="r-status-text">${esc(note)}</span>
        ${!state.me?.user ? `<span class="r-status-btns"><button class="btn btn-outline btn-sm" data-act="connect">${esc(t('connect'))}</button></span>` : ''}
      </div>
      ${ch && !ch.champion ? `<div class="card r-other"><img src="${ICON[ch.position]}" alt=""><span><small>${esc(t('res.activeChallenge'))}</small><b>${esc(t('roleonly.toggle'))} · ${esc(t(`pos.${ch.position}`))}</b></span></div>`
        : ch ? `<div class="card r-other"><img src="${esc(ch.champion.img)}" alt=""><span><small>${esc(t('res.activeChallenge'))}</small><b>${esc(ch.champion.name)} · ${esc(t(`pos.${ch.position}`))}</b></span>
        <button class="btn btn-ghost btn-sm" data-act="show-challenge">${esc(t('res.show'))}</button></div>` : ''}`;
  }

  // A "Role only" challenge under the map: what to do for the points, and its status like any challenge's.
  // note: why the last role roll was a practice roll, for a linked player (e.g. rolled from too few roles).
  function roleChallengeHtml(ch) {
    const open = ['active', 'waiting', 'checking'].includes(ch.status);
    const points = state.config?.rules?.points?.role ?? 25;
    return `<div class="role-ch">
        <div class="t-head">${plainHead(t('roleonly.toggle'), esc(t('ch.title')))}</div>
        ${open ? `<p class="role-ch-task">${esc(t(ch.second ? 'rolech.task2' : 'rolech.task', { position: t(`pos.${ch.position}`), second: ch.second ? t(`pos.${ch.second}`) : '', n: points }))}</p>` : ''}
        ${challengeStatusHtml(ch)}
        ${open ? '' : `<p class="r-next">${esc(t('ch.newSpin'))} →</p>`}
      </div>`;
  }
  const roleNoteHtml = (p) => `<div class="role-ch"><div class="card r-status">
      <span class="r-live">${esc(t('spin.practice'))}</span><span class="r-status-text">${esc(t(`practice.${p.reason}`, { time: p.until ? timeText(p.until) : '', n: p.needed ?? 5 }))}</span>
    </div></div>`;

  function introHtml() {
    return `<ol class="steps intro-steps">
        <li><span class="n">1</span><span>${esc(t('intro.s1'))}</span></li>
        <li><span class="n">2</span><span>${esc(t('intro.s2'))}</span></li>
        <li><span class="n">3</span><span>${esc(t('intro.s3'))}</span></li>
      </ol>
      ${!state.me?.user ? `<div class="ch-actions"><button class="btn btn-outline btn-sm" data-act="connect">${esc(t('connect'))}</button><span class="ch-timer">${esc(t('intro.connect'))}</span></div>` : ''}`;
  }

  const plainHead = (eyebrow, title) => `<div class="r-eyebrow">${esc(eyebrow)}</div><h1 class="r-title">${title}</h1>`;
  // The start screens show no headline: the stage speaks for itself. The page keeps its title for screen readers.
  const quietHead = (title) => `<h1 class="sr-only">${esc(title)}</h1>`;

  // Team rows; tapping a row opens the full build sheet for that player.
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
        ${planLineHtml(s)}
        <div class="details" id="tr-${i}" ${openRows.has(i) ? '' : 'hidden'}>${rowDetailsHtml(s, i)}</div>
      </div>`;
    }).join('')}</div>`;
  }
  // A team's "Role only" roll: who plays where. There is nothing to open: no champion, no build.
  const roleRows = (slots) => `<div class="team-list">${slots.map((s, i) => `<div class="team-row role-row">
      <div class="row-main">
        <span class="pos-ic"><img src="${ICON[s.position]}" alt=""></span>
        <span class="who"><b>${esc(t(`pos.${s.position}`))}</b><span>${esc(s.memberName || t('team.player', { n: i + 1 }))}</span></span>
        ${s.second ? `<span class="role-second"><i>${esc(t('plan.b'))}</i><img src="${ICON[s.second]}" alt=""><span>${esc(t(`pos.${s.second}`))}</span></span>` : ''}
      </div>
    </div>`).join('')}</div>`;
  // A duo's "2nd Role": what else the player may play, in one line under the row …
  const planLineHtml = (p) => (p.plan?.length ? `<p class="rh-plan">${p.plan.map((a) => {
    const what = t(a.slot.endsWith('2') ? 'plan.reserve' : 'plan.b');
    return `<span title="${esc(`${what} · ${t(`pos.${a.position}`)}`)}"><img src="${esc(a.champion.img)}" alt=""><i>${esc(what)}</i> ${esc(a.champion.name)} · ${esc(t(`pos.${a.position}`))}</span>`;
  }).join('')}</p>` : '');
  // … and in the opened row as tiles: the one chosen shows its build and links.
  function rowDetailsHtml(s, i) {
    const sel = s.plan?.some((a) => a.slot === rowSel.get(i)) ? rowSel.get(i) : 'a';
    const pick = sel === 'a' ? s : s.plan.find((a) => a.slot === sel);
    return `${s.plan?.length ? planHtml(s, s.plan, false, { sel, row: i }) : ''}${loadoutHtml(pick)}${actionsHtml(pick)}`;
  }

  // The main area. When the headline changes without the page changing as a whole (see shift), it fades shortly.
  function renderMain() {
    if (disposed) return;
    const before = head.textContent;
    paintMain();
    if (head.textContent !== before && !arena.classList.contains('arrive-wait') && !arena.classList.contains('arriving')) {
      head.classList.remove('swap');
      head.getBoundingClientRect(); // restarts the animation
      head.classList.add('swap');
    }
  }
  function paintMain() {
    if (mode === 'team') {
      const n = lastTeam?.slots.length || teamSize;
      const where = room?.data ? ` · ${t('hist.room', { code: room.code })}` : '';
      const lineup = lastTeam && !animating;
      if (animating) head.innerHTML = plainHead(`${t(`size.${n}`)}${where}`, esc(t('res.teamRolling')));
      else head.innerHTML = lineup ? '' : quietHead(t('team.title')); // a lineup has its headline with the list below
      body.innerHTML = '';
      teamBody.innerHTML = !lineup ? '' : lastTeam.roleOnly ? `
        <div class="t-head">${plainHead(`${t(`size.${n}`)}${where}`, esc(t('roleonly.team')))}</div>
        ${roleRows(lastTeam.slots)}${room && roleResult() ? roleChallengeHtml(roleResult()) : ''}` : `
        <div class="t-head">${plainHead(`${t(`size.${n}`)}${where}`, esc(t('res.teamTitle')))}</div>
        ${lastTeam.practice ? `<p class="status-line"><span class="ico">ⓘ</span><span>${esc(t(`practice.${lastTeam.practice}`))}</span></p>` : ''}
        ${teamRows(lastTeam.slots)}`;
      ambience(null);
      return;
    }
    teamBody.innerHTML = '';
    if (animating) {
      ambience(null);
      // While the champion is drawn the reel fills the stage and carries its own heading (the role, and what is
      // happening); the page keeps the sentence for screen readers only.
      head.innerHTML = rolling && rolling !== 'role'
        ? quietHead(`${t('roll.e2')} – ${t('roll.h2', { position: t(`pos.${rolling}`) })}`)
        : plainHead(t('roll.e1'), esc(t('roll.h1')));
      body.innerHTML = '';
      return;
    }
    const view = soloView();
    if (!view) {
      const rc = roleResult();
      head.innerHTML = quietHead(t('intro.title'));
      body.innerHTML = rc ? roleChallengeHtml(rc) : roleNote && state.me?.user ? roleNoteHtml(roleNote) : introHtml();
      ambience(null);
      return;
    }
    const { kind, spin } = view;
    const gold = spin.spinType === 'gold';
    // With Plan B the result shows one pick at a time: the roll itself, or the alternative whose tile was chosen.
    const plan = planOf(view);
    if (!plan?.some((a) => a.slot === planSel)) planSel = 'a';
    const pick = shownPick(view);
    const first = planSel === 'a2' ? spin : plan?.find((a) => a.slot === 'b'); // the champion a reserve stands in for
    const eyebrow = planSel === 'b' ? t('plan.b')
      : planSel !== 'a' ? t('plan.for', { champion: first?.champion.name || '' })
        : kind === 'practice' ? `${t('spin.practice')}${gold ? ` · ★ ${t('spin.gold')}` : ''}`
          : kind === 'recent' ? t(`status.${spin.status}`)
            : gold ? t('res.goldDrawn') : t('ch.title');
    head.innerHTML = headlineHtml(pick, { eyebrow, crumb: crumbHtml(pick) });
    body.innerHTML = layoutHtml(pick, {
      reveal,
      plan: plan ? planHtml(spin, plan, reveal) : '',
      after: `${kind === 'practice' ? practiceStatusHtml(lastSolo) : challengeStatusHtml(spin)}
        ${actionsHtml(pick)}
        ${kind === 'recent' ? `<p class="r-next">${esc(t('ch.newSpin'))} →</p>` : ''}`,
    });
    if (reveal) setTimeout(() => sfx.flip(), 650); // the card turns over
    reveal = false;
    ambience(pick.champion.id);
  }

  /* ---------- side bar ---------- */
  // The members of a room. manage (the host's own list): every other member's row has a button that takes them out.
  const membersList = (d, { manage = false } = {}) => `<ul class="members">${d.members.map((m) => `<li><span class="seat">${m.seat + 1}</span><span class="nm">${esc(m.name)}</span>${m.isHost ? `<span class="pill">${esc(t('team.host'))}</span>` : ''}${m.linked ? '<span class="pill cyan">Riot</span>' : ''}<span class="on-dot ${m.online ? 'on' : ''}"></span>${
    manage && m.seat !== d.you?.seat ? `<button class="icon-btn kick" data-act="room-kick" data-seat="${m.seat}" data-name="${esc(m.name)}" aria-label="${esc(t('team.kick', { name: m.name }))}" title="${esc(t('team.kick', { name: m.name }))}">✕</button>` : ''}</li>`).join('')}</ul>`;

  function roomHtml() {
    if (mode !== 'team') return '';
    if (!room) {
      return `<div class="side-card"><div class="side-label">${esc(t('team.local'))}</div>
        <p class="side-note">${esc(t('team.sub'))}</p>
        <button class="btn btn-gold btn-sm" data-act="room-create">${esc(t('team.create'))}</button></div>`;
    }
    const d = room.data;
    if (!d) return `<div class="side-card"><p class="side-note">${esc(t('loading'))}</p></div>`;
    if (!d.you) {
      return `<div class="side-card"><div class="side-label">${esc(t('hist.room', { code: d.code }))}</div>${membersList(d)}
        <button class="btn btn-gold btn-sm" data-act="room-join-open" style="margin-top:12px">${esc(t('team.join'))}</button></div>`;
    }
    const link = `${location.origin}/room/${d.code}`;
    return `<div class="side-card"><div class="side-label">${esc(t('team.members'))} · ${esc(t('hist.room', { code: d.code }))}</div>${membersList(d, { manage: d.you.isHost })}
      <div class="invite"><input class="input" id="invite" value="${esc(link)}" readonly aria-label="${esc(t('team.invite'))}"><button class="btn btn-outline btn-sm" data-act="copy-invite">${esc(t('team.copy'))}</button></div>
      <div class="ch-actions"><button class="btn btn-ghost btn-sm" data-act="room-leave">${esc(t('team.leave'))}</button></div></div>`;
  }

  const kindLabel = (e) => (e.kind === 'room' ? t('hist.room', { code: e.room }) : e.kind === 'team' ? t(`size.${e.picks.length}`) : t('mode.solo'));
  const entryTitle = (e) => (e.picks.length === 1 ? `${e.picks[0].champion.name} · ${t(`pos.${e.picks[0].position}`)}` : e.picks.map((p) => p.champion.name).join(', '));
  const entryWho = (e, p) => p.who || (e.picks.length > 1 ? t('team.player', { n: (p.seat ?? 0) + 1 }) : '');

  function historyEntryHtml(e, i, { open = false } = {}) {
    const gold = e.picks.some((p) => p.spinType === 'gold');
    return `<li class="rh ${gold ? 'gold' : ''}">
      <button class="rh-head" data-rh="${i}" aria-expanded="${open}">
        <span class="rh-pics">${e.picks.map((p) => `<img src="${esc(p.champion.img)}" alt="" class="${p.spinType === 'gold' ? 'gold' : ''}">`).join('')}</span>
        <span class="rh-text"><b>${esc(entryTitle(e))}</b><small>${esc(kindLabel(e))} · ${esc(timeText(e.at))}</small></span>
        <span class="chev" aria-hidden="true">▾</span>
      </button>
      ${open ? `<div class="rh-body">${e.picks.map((p) => `<div class="rh-pick ${p.spinType === 'gold' ? 'gold' : ''}">
          <div class="rh-pick-head"><img src="${esc(p.champion.img)}" alt=""><b>${esc(p.champion.name)}</b>
            ${entryWho(e, p) ? `<span class="pill ${p.mine ? 'cyan' : ''}">${esc(entryWho(e, p))}</span>` : ''}
            <span class="pill">${esc(p.scored ? t('team.tracked') : t('spin.practice'))}</span></div>
          ${planLineHtml(p)}
          ${loadoutHtml(p)}${actionsHtml(p)}</div>`).join('')}</div>` : ''}
    </li>`;
  }

  function historyHtml() {
    const list = readHistory();
    if (!list.length) return `<p class="side-note">${esc(t('hist.sub'))}</p><p class="empty" style="padding:20px 0">${esc(t('hist.empty'))}</p>`;
    return `<p class="side-note">${esc(t('hist.sub'))}</p>
      <ul class="rh-list">${list.map((e, i) => historyEntryHtml(e, i, { open: openHistory === i })).join('')}</ul>
      <div class="side-links" style="justify-content:flex-end"><button class="link-btn" data-act="rh-clear">${esc(t('hist.clear'))}</button></div>`;
  }

  // The pool drawer: every champion of the chosen roles. Outside a room each one is a switch: a tap takes the
  // champion out of the visitor's pool or puts it back (see `excluded` above).
  function poolHtml() {
    const roles = activeRoles();
    const own = ownPool();
    const champ = (id) => {
      const name = state.champs.get(id)?.name || id;
      const picture = `<img src="${champImg(id)}" alt="${own ? '' : esc(name)}" title="${esc(name)}" loading="lazy">`;
      return own ? `<button class="pool-champ" data-champ="${esc(id)}" data-name="${esc(name)}" aria-pressed="true">${picture}</button>` : picture;
    };
    return `<p class="side-note">${esc(t('pool.hint'))}</p>
      ${own ? `<p class="side-note">${esc(t('pool.own', { n: minPool }))}</p>
      <div class="pool-bar" id="pool-bar" hidden>
        <span><b id="pool-out"></b>${state.me?.user && state.config?.rules?.ownPoolScored === false ? `<small>${esc(t('pool.ownScore'))}</small>` : ''}</span>
        <button class="btn btn-ghost btn-sm" data-act="pool-all">${esc(t('pool.all'))}</button>
      </div>` : `<p class="side-note">${esc(t('pool.room'))}</p>`}
      ${roles.map((p) => `<div class="pool-role" data-role="${p}"><div class="side-label"><img src="${ICON[p]}" alt="">${esc(t(`pos.${p}`))}<i data-count>${fullPool(p).length}</i></div>
        <div class="pool-icons">${fullPool(p).map(champ).join('')}</div></div>`).join('')}`;
  }
  // ... and what it shows of the visitor's choice: who is out, how many each role has left.
  function syncPool() {
    const body = $('#drawer-body', root);
    if (!ownPool() || !body.querySelector('.pool-role')) return;
    body.querySelectorAll('.pool-champ').forEach((b) => {
      const inPool = !excluded.has(b.dataset.champ);
      b.setAttribute('aria-pressed', String(inPool));
      b.setAttribute('aria-label', t(inPool ? 'pool.in' : 'pool.notIn', { name: b.dataset.name }));
    });
    body.querySelectorAll('.pool-role').forEach((sec) => {
      const all = fullPool(sec.dataset.role).length;
      const left = poolIds(sec.dataset.role).length;
      sec.querySelector('[data-count]').textContent = left === all ? all : `${left} / ${all}`;
    });
    $('#pool-bar', body).hidden = !excluded.size;
    $('#pool-out', body).textContent = t('pool.out', { n: excluded.size });
  }
  let poolNoAt = 0;
  function togglePoolChamp(id) {
    if (excluded.has(id)) excluded.delete(id);
    else {
      // every role this champion is rolled on keeps its minimum
      const short = POSITIONS.find((p) => fullPool(p).includes(id) && poolIds(p).length - 1 < Math.min(minPool, fullPool(p).length));
      if (short) {
        // (said once, not for every further tap)
        if (Date.now() - poolNoAt > 3500) toast({ title: t('pool.min', { n: minPool }), sub: t(`pos.${short}`), kind: 'error', icon: '!' });
        poolNoAt = Date.now();
        return;
      }
      excluded.add(id);
    }
    saveExcluded();
    syncPool();
    syncControls();
  }

  function renderSide() {
    if (disposed) return;
    $('#room-box', root).innerHTML = roomHtml();
    if (drawerOpen) {
      $('#drawer-body', root).innerHTML = tab === 'pool' ? poolHtml() : historyHtml();
      if (tab === 'pool') syncPool();
    }
  }

  // Drawer with the champion pool and the roll history (from the right; a bottom sheet on phones).
  function setDrawer(open, which = tab) {
    drawerOpen = open;
    tab = which;
    store.set('ls_side_tab', tab);
    $('#drawer', root).hidden = !open;
    $('#drawer-bg', root).hidden = !open;
    document.body.classList.toggle('drawer-open', open);
    renderSide();
    syncControls();
    if (open) $('#drawer-x', root).focus();
  }

  function renderAll() {
    renderMain();
    renderSide();
    syncControls();
  }

  /* ---------- board state ---------- */
  // Clears the map: rings, lit lanes, and what a role-only roll left on it.
  let boardPick = null; // the pick the map shows (see showChallengeOnBoard)
  const pickKey = (ch) => `${ch.position}|${ch.champion?.id ?? ch.champion?.name}|${ch.spinType}`;
  function resetStage() {
    lastRole = null;
    boardPick = null;
    stage.reset();
  }

  function showChallengeOnBoard() {
    const view = soloView();
    const ch = view && shownPick(view);
    if (mode !== 'solo' || !ch || animating) return;
    // (the same pick is on the map already, say after the account was asked for again: it stays as it is, rather
    // than coming in again with its entrance and the lane drawn anew)
    const key = pickKey(ch);
    if (key === boardPick && board.querySelector(`.ring[data-pos="${ch.position}"]`)) return;
    resetStage();
    stage.ring(ch.position, { kind: ch.spinType, portrait: ch.champion.img, name: ch.champion.name });
    stage.drawLane(ch.position, ch.spinType);
    boardPick = key;
  }

  /* ---------- solo roll ---------- */
  // "Role only": the roulette draws a role (with "2nd Role" on, two of them) and that is the roll. No champion, no
  // result page: the roles stand on the map, with a few words over it, until the next roll.
  async function rollRoleOnly() {
    let res;
    try {
      res = await api('spin', { method: 'POST', body: { mode: 'solo', roleOnly: true, positions: [...pools], planB: planOn } });
    } catch (err) { errorToast(err); return; }
    const { position, second } = res.spin;
    if (disposed) return;
    roleNote = null;
    resetStage();
    rolling = 'role';
    renderAll();
    await stage.rollRole(position, { skip, allowed: [...pools] });
    if (disposed) return;
    sfx.buzz(25);
    stage.ring(position, { label: second ? t('plan.a') : undefined });
    stage.drawLane(position);
    if (second) {
      if (!skip.skipped) await sleep(480);
      const rest = [...pools].filter((p) => p !== position);
      await stage.rollRole(second, { duration: skip.skipped ? 0 : 1800, skip, allowed: rest.length ? rest : POSITIONS.filter((p) => p !== position) });
      if (disposed) return;
      sfx.buzz(25);
      stage.ring(second, { label: t('plan.b'), team: true });
      stage.addLane(second, 'normal');
    }
    lastRole = { position, second };
    roleBanner(lastRole);
    // For a linked player the roll is a small challenge (a win on the role brings points), or it says why not.
    hideRecent = !res.scored; // (a practice roll: an older decided challenge steps back behind this roll's note)
    roleNote = res.scored || !res.practice || res.practice.reason === 'not_linked' ? null : res.practice;
    if (res.scored) await refreshMe();
  }
  const roleBanner = ({ position, second }) => stage.banner(`<small>${esc(t('roleonly.yours'))}</small>
      <b><img src="${ICON[position]}" alt="">${esc(t(`pos.${position}`))}</b>
      ${second ? `<span><i>${esc(t('plan.b'))}</i><img src="${ICON[second]}" alt="">${esc(t(`pos.${second}`))}</span>` : ''}`);
  // A "Role only" roll as it stands on the map once its show is over (for a page that is built with one).
  function showRoleStatic({ position, second }) {
    stage.ring(position, { label: second ? t('plan.a') : undefined });
    stage.drawLane(position);
    if (second) { stage.ring(second, { label: t('plan.b'), team: true }); stage.addLane(second, 'normal'); }
    roleBanner({ position, second });
  }

  async function rollSolo() {
    if (roleOnly) { await rollRoleOnly(); return; }
    let res;
    try {
      res = await api('spin', { method: 'POST', body: { mode: 'solo', positions: [...pools], planB: planOn, exclude: excludeList() } });
    } catch (err) { rollError(err); return; }
    const answered = Date.now();
    pending = { solo: res, at: answered };
    const s = res.spin;
    planSel = 'a';
    const gold = s.spinType === 'gold';
    const splash = art.splash(s.champion.id);
    const splashReady = preload(splash).catch(() => {}); // for the champion intro, ready long before it is needed
    // The reel's cards are picked now and their pictures load during the role roulette.
    const rolePool = poolIds(s.position);
    const cards = prepareReel({ pool: rolePool.map((id) => cardOf(id)), winner: { ...cardOf(s.champion.id), img: s.champion.img, gold }, goldRate });
    const note = () => remember({ id: `s-${res.spin.id || Date.now()}`, at: new Date().toISOString(), kind: 'solo', picks: [pickOf(s, 0, { scored: Boolean(res.scored) })] });
    if (disposed) { note(); return; } // the page was left while the server answered
    resetStage();
    rolling = 'role';
    renderAll();
    await stage.rollRole(s.position, { skip, allowed: [...pools] });
    if (disposed) { note(); return; } // the page was left in the middle of the roll: it still counts and is in the history
    sfx.buzz(25);
    rolling = s.position;
    renderMain();
    stage.ring(s.position);
    stage.drawLane(s.position);
    if (!skip.skipped) await sleep(320);
    await preload(s.champion.img);
    // The stage turns into the reel: the map dims, the role stands at the top, the cards come on in a band across
    // the middle and stand still for a moment. Then the roll sound starts and the reel runs by it: rattle, five
    // clunks (one card each), a pause, the reveal.
    const reel = mountReel(stage.reelLayer, {
      cards, head: { icon: ICON[s.position], title: t(`pos.${s.position}`), sub: t('roll.e2') },
      foot: t('side.poolLine', { n: rolePool.length, pct: goldPct() }),
    });
    if (!skip.skipped) {
      stage.lift(s.position, stage.reelLayer.querySelector('.rl-emblem')); // the role's emblem rises from the map to the head of the reel
      await sleep(560);
    }
    if (disposed) { note(); return; }
    let sample = skip.skipped ? null : sfx.playRoll();
    const winCell = await reel.run({ skip, gold, clock: sfx.rollClock(sample), onTick: sample ? null : sfx.tick });
    if (disposed) { sfx.stopRoll(); note(); return; }
    if (skip.skipped) sample = sfx.playRoll({ from: sfx.REVEAL_AT - 0.02 }); // skipped: cut to the reveal
    if (gold) {
      stage.reelLayer.classList.add('gold');
      if (sample) sfx.sparkle(); else sfx.gold();
      sfx.buzz([40, 60, 90]);
      if (!skip.skipped) await sleep(950); // the winning card glows gold for a moment
    } else {
      if (!sample) sfx.reveal();
      sfx.buzz(30);
      if (!skip.skipped) await sleep(650);
    }
    // The champion intro covers the stage. Underneath, the stage is tidied (the reel goes, the portrait sits in its
    // ring), and the intro stays up until the page changes to the result (see arrive), so nothing is shown twice.
    const settle = () => {
      const ringEl = stage.ring(s.position, { kind: s.spinType, name: s.champion.name });
      stage.setPortrait(ringEl, s.champion.img);
      hideLayer(stage.reelLayer, true);
      if (gold) stage.drawLane(s.position, 'gold');
    };
    let intro = false;
    if (!skip.skipped) {
      await Promise.race([splashReady, sleep(900)]);
      intro = await stage.intro({
        splash, name: s.champion.name, title: state.champs.get(s.champion.id)?.title || '', gold, skip, stay: true, onCovered: settle, from: winCell,
        eyebrow: `${gold ? `★ ${t('spin.goldShort')} · ` : ''}${t(`pos.${s.position}`)}`,
      });
    }
    if (intro) pendingIntro = intro;
    else if (skip.skipped) settle();
    else {
      // no intro (reduced motion): the portrait flies from the reel into its ring
      const ringEl = stage.ring(s.position, { kind: s.spinType, name: s.champion.name });
      const flight = stage.fly(winCell, ringEl, s.champion.img);
      hideLayer(stage.reelLayer); // (the rings are out of sight while the reel is up)
      await flight;
      if (gold) stage.drawLane(s.position, 'gold');
    }
    if (gold) {
      stage.burst(s.position);
      if (!intro) toast({ title: t('toast.goldSpin'), sub: t('toast.goldSpinSub'), kind: 'gold', icon: '★' });
    }
    rolled = true;
    boardPick = pickKey(s); // (the roll left its pick on the map: ring, portrait and lane)
    lastSolo = res;
    lastSoloAt = answered;
    pending = null;
    hideRecent = false;
    picking = false;
    reveal = true;
    rolling = null;
    note();
    if (state.me?.user) {
      // (the account data is not needed to show the result: the roll's own answer stands in if it takes long)
      await Promise.race([refreshMe(), sleep(1500)]);
      if (gold) bumpTracker();
    } else if (gold) emit('gold-drawn');
  }

  /* ---------- team roll ---------- */
  async function animateTeam(slots) {
    const columns = slots.map((s) => ({ pool: poolFor(s.position), winner: { id: s.champion.id, img: s.champion.img, gold: s.spinType === 'gold' } }));
    const cards = prepareSlots({ columns, goldRate }); // their pictures load during the role roulette
    slots.forEach((s) => stage.prime(s.champion.img));  // … and the large portraits of the five that go onto the map
    resetStage();
    for (let i = 0; i < slots.length; i++) {
      await stage.rollRole(slots[i].position, { duration: skip?.skipped ? 0 : 1500, skip, allowed: slots.slice(i).map((x) => x.position) });
      if (disposed) return;
      stage.ring(slots[i].position, { label: label(slots[i], i), team: true });
      stage.addLane(slots[i].position, 'normal');
    }
    await Promise.all(slots.map((s) => preload(s.champion.img)));
    // The slots run by the roll sound: all spin through the rattle, then one column locks in on each clunk.
    let sample = skip?.skipped ? null : sfx.playRoll();
    const cells = await runSlots(stage.slotsLayer, {
      columns,
      cards,
      skip,
      clock: sfx.rollClock(sample),
      onTick: sample ? null : sfx.tick,
      onStop: (i, cell, col) => { if (slots[i].spinType === 'gold') col.classList.add('gold'); },
    });
    if (disposed) { sfx.stopRoll(); return; }
    if (skip?.skipped) sample = sfx.playRoll({ from: sfx.REVEAL_AT - 0.02 }); // skipped: cut to the reveal
    const anyGold = slots.some((s) => s.spinType === 'gold');
    if (anyGold) {
      if (sample) sfx.sparkle(); else sfx.gold();
      sfx.buzz([40, 60, 90]);
      if (!skip?.skipped) await sleep(900);
    } else {
      if (!sample) sfx.reveal();
      if (!skip?.skipped) await sleep(600);
    }
    await Promise.all(slots.map((s, i) => stage.fly(cells[i], stage.ring(s.position, { label: label(s, i), kind: s.spinType, team: true, name: s.champion.name }), s.champion.img)));
    hideLayer(stage.slotsLayer);
    stage.setLanes(slots.map((s) => ({ position: s.position, kind: s.spinType })));
    slots.forEach((s) => { if (s.spinType === 'gold') stage.burst(s.position); });
    if (anyGold) toast({ title: t('toast.goldSpin'), sub: t('toast.goldSpinSub'), kind: 'gold', icon: '★' });
  }

  // "Role only" for a team: the roulette gives every seat its role, and that is the roll. With "2nd Role" a duo's
  // second roles follow, each with a short roulette of its own. No champions, no reels.
  const secondTag = (s, i) => `${label(s, i)} · ${t('plan.tag')}`; // (short: on a phone two rings stand close together)
  async function animateRoles(slots) {
    resetStage();
    for (let i = 0; i < slots.length; i++) {
      await stage.rollRole(slots[i].position, { duration: skip?.skipped ? 0 : 1500, skip, allowed: slots.slice(i).map((x) => x.position) });
      if (disposed) return;
      sfx.buzz(25);
      stage.ring(slots[i].position, { label: label(slots[i], i), team: true });
      stage.addLane(slots[i].position, 'normal');
    }
    const free = new Set(POSITIONS.filter((p) => !slots.some((x) => x.position === p)));
    for (let i = 0; i < slots.length; i++) {
      if (!slots[i].second) continue;
      if (!skip?.skipped) await sleep(380);
      await stage.rollRole(slots[i].second, { duration: skip?.skipped ? 0 : 1300, skip, allowed: [...free] });
      if (disposed) return;
      free.delete(slots[i].second);
      sfx.buzz(25);
      stage.ring(slots[i].second, { label: secondTag(slots[i], i), team: true, second: true });
      stage.addLane(slots[i].second, 'normal');
    }
  }

  function showTeamStatic(slots) {
    resetStage();
    if (slots.length && !slots[0].champion) { // a "Role only" roll: the roles stand on the map
      slots.forEach((s, i) => { stage.ring(s.position, { label: label(s, i), team: true }); stage.addLane(s.position, 'normal'); });
      slots.forEach((s, i) => { if (s.second) { stage.ring(s.second, { label: secondTag(s, i), team: true, second: true }); stage.addLane(s.second, 'normal'); } });
      return;
    }
    slots.forEach((s, i) => {
      stage.ring(s.position, { label: label(s, i), kind: s.spinType, team: true, portrait: s.champion.img, name: s.champion.name });
      stage.addLane(s.position, s.spinType);
    });
  }

  async function rollTeam() {
    if (room && !room.data?.you?.isHost) return; // (in a room only the host rolls)
    if (room?.data?.you?.isHost) {
      try { await api(`rooms/${room.code}/spin`, { method: 'POST', body: { positions: [...pools], planB: planOn && teamSize === 2, roleOnly }, roomToken: room.token }); } catch (err) { errorToast(err); return; }
      await pollRoom(true);
      return;
    }
    let res;
    // "Role only": every seat gets a role and nobody a champion. Like a solo roll of that kind it is not kept in
    // the history: there is nothing to look up later.
    if (roleOnly) {
      try { res = await api('spin', { method: 'POST', body: { mode: 'team', size: teamSize, positions: [...pools], planB: planOn && teamSize === 2, roleOnly: true } }); } catch (err) { errorToast(err); return; }
      const team = { slots: res.slots, practice: null, roleOnly: true };
      openRows.clear();
      rowSel.clear();
      renderMain();
      pending = { team };
      await animateRoles(res.slots);
      if (disposed) return;
      rolled = true;
      lastTeam = team;
      pending = null;
      return;
    }
    try { res = await api('spin', { method: 'POST', body: { mode: 'team', size: teamSize, positions: [...pools], planB: planOn && teamSize === 2, exclude: excludeList() } }); } catch (err) { rollError(err); return; }
    openRows.clear();
    rowSel.clear();
    renderMain();
    pending = { team: { slots: res.slots, practice: 'local_team' } };
    await animateTeam(res.slots);
    if (disposed) return;
    rolled = true;
    lastTeam = { slots: res.slots, practice: 'local_team' };
    pending = null;
    remember({ id: `t-${Date.now()}`, at: new Date().toISOString(), kind: 'team', picks: res.slots.map((x, i) => pickOf(x, i, { scored: false })) });
    const golds = res.slots.filter((s) => s.spinType === 'gold').length;
    for (let i = 0; i < golds; i++) emit('gold-drawn');
  }

  async function roll() {
    if (animating) { if (skip) skip.skipped = true; return; }
    if (mode === 'team' && room?.data && !room.data.you) { openJoinDialog(); return; }
    animating = true;
    skip = { skipped: quickRoll() };
    try {
      sfx.unlockAudio();
      renderAll();
      if (window.matchMedia('(max-width: 860px)').matches) $('#slot-main', root).scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (mode === 'solo') await rollSolo(); else await rollTeam();
    } finally {
      const intro = pendingIntro;
      const settled = rolled;
      pendingIntro = null;
      rolled = false;
      animating = false;
      skip = null;
      rolling = null;
      if (!disposed) { arrive(intro, settled); saveRoll(); } // (the page may have been left in the middle of the roll)
    }
  }

  /* ---------- a roll arrives at its result ---------- */
  const calmMotion = reduceMotion; // (the visitor's choice on this page, see util.js)

  // Whenever the page changes what it shows (a roll arrives at its result, back to the start screen, to a result
  // that was put aside, solo ⇄ team), it does so with one movement instead of a cut:
  //   - the stage glides from its old place to its new one (big stage ⇄ small map in the header);
  //   - where it has no new place (phones have no small map) it stays for a moment as a layer over the page and
  //     dissolves; where it was not in sight before, it fades in;
  //   - the new content rises in, one part after the other.
  // Building the new page takes the browser a moment, and anything that started moving before that would lose its
  // first frames. So the page is built first, with the stage held where it was and the new content still hidden
  // ("arrive-wait"), and everything starts together once that frame is on screen.
  // With "reduce motion" nothing moves: the new content only fades in softly.
  // change: makes the page show the new thing (it renders). intro: a champion intro that is still up (see intro()).
  let shifting = false;
  function shift(change, { intro = null } = {}) {
    endArrival(); // (should an earlier one still be under way)
    arrival.intro = intro; // (should this movement be cut short, the intro goes with it, see endArrival)
    const calm = calmMotion();
    const from = board.getBoundingClientRect();
    const fromSlot = board.parentElement;
    const seen = from.width > 0 && from.height > 0;
    const hadResult = arena.classList.contains('has-result');
    // how the big stage is laid out right now (should it stay behind as a dissolving layer, it keeps this look)
    const look = seen ? ['--world', '--cy', '--dock-h'].map((k) => [k, getComputedStyle(arena).getPropertyValue(k)]) : [];
    if (!calm) { arena.classList.add('arrive-wait'); intro?.pin(); }
    shifting = true;
    try { change(); } finally { shifting = false; }
    // start screen ⇄ result: the row above the stage changes its layout, so its tools arrive with the rest
    if (arena.classList.contains('has-result') !== hadResult) arena.classList.add('rehead');
    if (calm) {
      intro?.leave(300);
      arena.classList.add('arriving', 'soft');
      arrival.all = setTimeout(endArrival, 700);
      return;
    }
    const to = board.getBoundingClientRect();
    const moved = board.parentElement !== fromSlot;
    const shown = to.width > 0 && to.height > 0;
    // The stage glides to its new place only where both places have nearly the same shape. Gliding stretches the
    // stage from the one shape into the other, and a map or a champion's picture pulled wide looks wrong (the big
    // stage has the shape of the window, the small map is always 16:9). Where the shapes differ, the stage
    // dissolves where it was and comes up where it now is.
    const sameShape = seen && shown && Math.abs(Math.log((from.width / from.height) / (to.width / to.height))) < 0.07;
    const fly = moved && seen && shown && sameShape;
    const smaller = shown && to.width < from.width;
    const dissolves = moved && seen && (!shown || (!sameShape && smaller));
    const rises = moved && shown && (!seen || (!sameShape && !smaller));
    let ghost = null;
    if (fly) {
      // the stage is in its new place already; it only looks as if it had not moved yet
      board.classList.remove('shake'); // (a shake still running, after a skip, would overrule the flight)
      board.style.transition = 'none';
      board.style.transformOrigin = '0 0';
      board.style.transform = `translate(${(from.left - to.left).toFixed(1)}px, ${(from.top - to.top).toFixed(1)}px) scale(${(from.width / to.width).toFixed(4)}, ${(from.height / to.height).toFixed(4)})`;
      board.classList.add('flying');
    } else if (dissolves) {
      ghost = document.createElement('div');
      ghost.className = 'stage-ghost';
      ghost.style.cssText = `left:${from.left.toFixed(1)}px;top:${from.top.toFixed(1)}px;width:${from.width.toFixed(1)}px;height:${from.height.toFixed(1)}px`;
      for (const [k, v] of look) if (v) ghost.style.setProperty(k, v);
      ghost.style.setProperty('--stage-h', `${from.height.toFixed(1)}px`);
      document.body.appendChild(ghost);
      ghost.appendChild(board);
    } else if (rises) arena.classList.add('stage-in');
    let started = false;
    const start = () => {
      if (started || disposed) return;
      started = true;
      arena.classList.remove('arrive-wait');
      arena.classList.add('arriving');
      if (fly) {
        board.style.transition = `transform ${smaller ? '.68s' : '.56s'} cubic-bezier(.45, 0, .2, 1)`;
        board.style.transform = 'none';
      }
      // in flight the intro dissolves on its own; in the dissolving layer it goes with the layer
      if (ghost) { ghost.classList.add('out'); arrival.ghost = setTimeout(() => { intro?.leave(0); endGhost(); }, 480); } else intro?.leave(fly ? 460 : 300);
      arrival.all = setTimeout(endArrival, 1500);
    };
    requestAnimationFrame(() => requestAnimationFrame(start));
    arrival.late = setTimeout(start, 400); // (a hidden tab gets no frames)
  }

  // A roll has ended. `settled`: it left its result on the stage (otherwise, after an error, the stage is put back
  // as it was, without any movement).
  function arrive(intro, settled) {
    if (!settled) {
      endArrival();
      intro?.leave(300);
      renderAll();
      if (mode === 'solo') showChallengeOnBoard();
      return;
    }
    shift(() => {
      renderAll();
      if (window.scrollY > 0 && arena.getBoundingClientRect().top < 0) window.scrollTo(0, 0); // a result is read from its top
    }, { intro });
    showLineup();
  }
  // The map fills the window, so a team's lineup arrives below it: the page moves down until the list stands in
  // the lower half, the map with the champions on it still above.
  let lineupTimer = null;
  function showLineup() {
    clearTimeout(lineupTimer);
    if (mode !== 'team' || !lastTeam) return;
    // (after a moment: first the champions are seen standing on the map)
    lineupTimer = setTimeout(() => {
      if (disposed || animating || mode !== 'team' || !lastTeam) return;
      // (on a phone or tablet the roll button and the tab bar cover the lowest part of the window)
      const room = window.innerHeight - (window.matchMedia('(max-width: 860px)').matches ? 140 : 0);
      const top = teamBody.getBoundingClientRect().top;
      if (top > room - 280) window.scrollTo({ top: window.scrollY + top - room * 0.42, behavior: calmMotion() ? 'auto' : 'smooth' });
    }, 1100);
  }
  // The stage goes back from its layer over the page into the page.
  function endGhost() {
    const ghost = document.querySelector('.stage-ghost');
    if (!ghost) return;
    if (board.parentElement === ghost) {
      (mode === 'team' || animating || !soloView() ? slotMain : slotMini).appendChild(board);
      // (where it now stands, e.g. small in the head of a result, it comes up softly)
      board.classList.add('land');
      setTimeout(() => board.classList.remove('land'), 500);
    }
    ghost.remove();
  }
  function endArrival() {
    clearTimeout(arrival.late); clearTimeout(arrival.ghost); clearTimeout(arrival.all);
    // An intro that has not started to leave yet (its dissolving layer was still waiting for its timer, and another
    // change of the page came first) would stay over the stage for good.
    const intro = arrival.intro;
    arrival.intro = null;
    if (intro && !intro.left) intro.leave(0);
    endGhost();
    arena.classList.remove('arrive-wait', 'arriving', 'soft', 'stage-in', 'rehead');
    board.classList.remove('flying');
    board.style.transition = ''; board.style.transform = ''; board.style.transformOrigin = '';
  }

  /* ---------- rooms ---------- */
  async function pollRoom(fromHostSpin = false) {
    if (!room || disposed) return;
    let arrived = false; // this poll has just shown a roll of the room
    // Two requests may be under way at once (the timer's, and one made right after the player did something).
    // Each answer is compared with what is on screen when it arrives, not with what was there when it was asked
    // for, and an older answer that arrives after a newer one is dropped. So a change is announced once.
    const mine = room;
    const asked = (mine.asked = (mine.asked || 0) + 1);
    roomSeen.full = Date.now();
    let answer;
    try {
      answer = await api(`rooms/${mine.code}`, { roomToken: mine.token });
    } catch (err) {
      if (err.status === 404 && room === mine) exitRoom({ title: t('team.notFound'), kind: 'error', icon: '!' });
      return;
    }
    if (disposed || room !== mine || asked < (mine.applied || 0)) return;
    mine.applied = asked;
    const prev = room.data;
    room.data = answer;
    const d = room.data;
    // A member who is suddenly none: the host has taken this player out of the room.
    if (prev?.you && !d.you) { exitRoom({ title: t('team.kicked'), kind: 'error', icon: '!' }); return; }
    teamSize = d.size; // the host decides the room size
    // Tell members who joined or left.
    if (prev?.you && d.you) {
      const before = new Set(prev.members.map((m) => m.name));
      const now = new Set(d.members.map((m) => m.name));
      for (const n of now) if (!before.has(n)) toast({ title: t('team.joined', { name: n }), icon: '+' });
      for (const n of before) if (!now.has(n)) toast({ title: t('team.left', { name: n }), icon: '−' });
    }
    const spin = d.lastSpin;
    // (no roll yet when the room was opened: the first one is new, not "already there")
    if (!spin && room.seenSeq === null) room.seenSeq = 0;
    // A roll that turns up in an answer while another roll is on the stage (and is not the host's own answer to
    // their roll) is left for the next poll, which shows it; marking it as seen here would lose it.
    const busy = animating && !fromHostSpin && room.seenSeq !== null;
    if (spin && spin.seq !== room.seenSeq && !busy) {
      const first = room.seenSeq === null;
      room.seenSeq = spin.seq;
      roomSeen.active = Date.now(); // a roll: everybody is watching again
      if (d.you && !spin.roleOnly) { // (a "Role only" roll is not kept in the history)
        remember({
          id: `r-${room.code}-${spin.seq}`, at: spin.at || new Date().toISOString(), kind: 'room', room: room.code,
          picks: spin.slots.map((x, i) => pickOf(x, i, { scored: Boolean(x.scored), who: x.memberName || null, mine: x.mine ?? x.seat === d.you.seat })),
        });
      }
      openRows.clear();
      rowSel.clear();
      let fresh = false; // the account data was brought up to date already
      const team = { slots: spin.slots, practice: null, roleOnly: Boolean(spin.roleOnly) };
      if (first && !fromHostSpin) {
        lastTeam = team;
        showTeamStatic(spin.slots);
      } else if (!animating || fromHostSpin) {
        const wasAnimating = animating;
        if (!wasAnimating) { animating = true; skip = { skipped: quickRoll() }; renderAll(); }
        if (spin.roleOnly) await animateRoles(spin.slots); else await animateTeam(spin.slots);
        if (disposed) return;
        lastTeam = team;
        // The player's new challenge is fetched while the roll still counts as running, so the button is never
        // live as "Skip" with nothing to skip (it is not waited for long).
        if (state.me?.user && !fresh) { await Promise.race([refreshMe(), sleep(1500)]); fresh = true; }
        if (disposed) return;
        // the result arrives with a movement: for the host when their roll ends (see roll), for the others below
        if (!wasAnimating) { animating = false; skip = null; arrived = true; } else rolled = true;
      }
      if (state.me?.user && !fresh) await refreshMe();
      if (disposed) return;
      lastRoomSig = null;
    }
    const sig = JSON.stringify([d.size, d.you, d.members.map((m) => [m.seat, m.name, m.isHost, m.linked, m.online]), spin?.seq ?? null]);
    if (sig !== lastRoomSig) {
      if (lastRoomSig !== null) roomSeen.active = Date.now(); // somebody came or went
      lastRoomSig = sig;
      if (arrived && !disposed) { shift(renderAll); showLineup(); } else renderAll();
    } else syncControls();
    if (!d.you && !joinPrompted) { joinPrompted = true; openJoinDialog(); }
  }

  // The small shared signal: only if it shows a change is the full room fetched.
  async function pulseRoom() {
    const code = room.code;
    roomSeen.pulse = Date.now();
    try {
      const p = await api(`rooms/${code}/pulse`);
      if (disposed || room?.code !== code || p.v === room.data?.v) return;
    } catch (err) {
      if (err.status !== 404) return; // (a hiccup: the next signal will tell)
    }
    roomSeen.active = Date.now();
    pollRoom(); // (it also says goodbye if the room is gone)
  }

  function roomTick() {
    if (!room || document.visibilityState !== 'visible' || animating) return;
    const now = Date.now();
    if (!roomIdle() || now - roomSeen.full >= ROOM.heartbeat) pollRoom();
    else if (now - roomSeen.pulse >= ROOM.slow) pulseRoom();
  }

  // Somebody is at the page again: the room is brought up to date at once.
  function roomTouched() {
    const wasIdle = roomIdle();
    roomSeen.active = Date.now();
    if (wasIdle && room && !animating && document.visibilityState === 'visible') pollRoom();
  }
  const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focus', 'visibilitychange'];
  for (const type of TOUCHES) window.addEventListener(type, roomTouched, { passive: true, capture: true });

  function startRoomPolling() {
    clearInterval(roomTimer);
    if (!room) return;
    roomSeen.active = Date.now();
    pollRoom();
    roomTimer = setInterval(roomTick, ROOM.fast);
  }

  // Visitors join through a dialog: it is not touched by the room refresh, so typing a name always works.
  function openJoinDialog() {
    const d = room?.data;
    if (!d || d.you) return;
    const u = state.me?.user;
    const dlg = modal(`<h2>${esc(t('team.join'))}</h2>
      <p style="color:var(--fg-2);margin:0 0 4px">${esc(t('hist.room', { code: d.code }))} · ${esc(t('lb.players', { n: d.members.length }))}</p>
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
      if (disposed) return; // (the page was left meanwhile; the room is kept and can be opened from its link)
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

  // Out of the room and back to rolling on this device. The page stays as it is and only changes what it shows
  // (it is not built anew): the room's lineup and member list go, the address becomes /play.
  // notice: what the player is told (a toast).
  function exitRoom(notice = null) {
    if (!room) return;
    store.remove(`ls_room_${room.code}`);
    room = null;
    clearInterval(roomTimer);
    closeModal(); // (the join or invite dialog of that room, should one be open)
    lastTeam = null;
    lastRoomSig = null;
    joinPrompted = false;
    openRows.clear();
    rowSel.clear();
    teamSize = store.get('ls_team_size', 5); // (in the room the host's size applied)
    if (location.pathname !== '/play') history.pushState({}, '', '/play');
    if (notice) toast(notice);
    shift(() => { resetStage(); renderAll(); });
  }

  // The player leaves the room themselves. (While a roll is on the stage the button waits, like "Reset".)
  async function leaveRoom() {
    if (!room || animating) return;
    const { code, token } = room;
    exitRoom({ title: t('team.youLeft'), icon: '−' });
    try { await api(`rooms/${code}/leave`, { method: 'POST', roomToken: token }); } catch { /* (the seat frees itself when the room runs out) */ }
  }

  // The host takes a member out of the room: asked once more in a dialog (the list itself is redrawn every few
  // seconds, a dialog is not).
  function kickDialog(seat, name) {
    if (!room?.data?.you?.isHost) return;
    const dlg = modal(`<h2>${esc(t('team.kickAsk', { name }))}</h2>
      <p style="color:var(--fg-2);margin:0 0 18px">${esc(t('team.kickNote', { name }))}</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
        <button class="btn btn-ghost" data-close>${esc(t('team.kickCancel'))}</button>
        <button class="btn btn-danger" id="kick-do">${esc(t('team.kickDo'))}</button>
      </div>`, { label: t('team.kickAsk', { name }) });
    dlg.el.querySelector('#kick-do').addEventListener('click', async (e) => {
      if (!room) { closeModal(); return; }
      e.currentTarget.disabled = true;
      try {
        await api(`rooms/${room.code}/kick`, { method: 'POST', body: { seat, name }, roomToken: room.token });
        closeModal();
      } catch (err) {
        closeModal();
        // (somebody else sits there by now, or the player has left meanwhile: the list is brought up to date)
        if (err.code === 'member_changed') toast({ title: t('team.changed'), kind: 'error', icon: '!' }); else errorToast(err);
      }
      pollRoom();
    });
  }

  /* ---------- controls ---------- */
  // The start screen: the result is put aside, the map is big again and the player chooses mode and roles.
  function goHome() {
    if (animating) return;
    shift(() => {
      picking = true;
      if (mode === 'team' && !room) lastTeam = null;
      resetStage();
      renderAll();
      if (mode === 'team' && lastTeam) showTeamStatic(lastTeam.slots);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  // The roll button. Next to a solo result it says "Roll again" and leads to the start screen first, so mode and
  // roles can be chosen; there (and in team mode, where the controls are on screen) it rolls.
  function onRollButton() {
    if (!animating && mode === 'solo' && soloView()) { goHome(); return; }
    roll();
  }
  rollButtons.forEach((b) => b.addEventListener('click', onRollButton));
  const offHome = on('home', goHome);
  root.querySelectorAll('#mode button').forEach((b) => b.addEventListener('click', () => {
    if (animating || b.dataset.mode === mode) return;
    mode = b.dataset.mode;
    store.set('ls_mode', mode);
    if (mode === 'solo' && room) { navigate('/play'); return; }
    shift(() => {
      resetStage();
      renderAll();
      if (mode === 'solo') showChallengeOnBoard(); else if (lastTeam) showTeamStatic(lastTeam.slots);
    });
  }));
  root.querySelectorAll('#sizes button').forEach((b) => b.addEventListener('click', async () => {
    if (animating) return;
    if (room?.data?.you && !room.data.you.isHost) return;
    teamSize = Number(b.dataset.size);
    store.set('ls_team_size', teamSize);
    if (room?.data?.you?.isHost) { try { await api(`rooms/${room.code}/size`, { method: 'POST', body: { size: teamSize }, roomToken: room.token }); } catch (err) { errorToast(err); } }
    renderAll();
  }));
  $('#planb', root).addEventListener('click', () => {
    if (animating) return;
    planOn = !planOn;
    store.set('ls_plan', planOn);
    syncControls(); // (the switch itself shows that it took; what it is for stands behind the info point next to it)
  });
  $('#roleonly', root).addEventListener('click', () => {
    if (animating) return;
    roleOnly = !roleOnly;
    store.set('ls_role_only', roleOnly);
    syncControls(); // (no notice: the switch itself shows that it took)
  });
  // The info points next to the two switches: one sentence on what "2nd Role" and "Role only" are. An explanation
  // shows while the pointer is on its point, and stays open after a tap or click until the next one (anywhere).
  // Only one is open at a time.
  function infoPoint(name) {
    const group = $(`#${name}-group`, root);
    const pop = $(`#${name}-pop`, root);
    const dot = $(`#${name}-info`, root);
    function show(open, how = 'open') {
      if (!open) group.classList.remove('open', 'peek'); else group.classList.add(how);
      const shown = group.classList.contains('open') || group.classList.contains('peek');
      dot.setAttribute('aria-expanded', String(shown));
      if (!shown) return;
      // It hangs from the right edge of its switch. Where that would cut it off at an edge of the window (a narrow
      // phone), it is moved in.
      pop.style.transform = 'none';
      const box = pop.getBoundingClientRect();
      const cut = box.left < 12 ? 12 - box.left : Math.min(0, window.innerWidth - 12 - box.right);
      if (cut) pop.style.transform = `translateX(${cut.toFixed(0)}px)`;
    }
    const isOpen = () => group.classList.contains('open');
    dot.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = !isOpen();
      closeInfos();
      if (open) show(true);
    });
    dot.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') show(true, 'peek'); });
    dot.addEventListener('pointerleave', () => { group.classList.remove('peek'); show(isOpen()); });
    // (a tap anywhere else closes it, and so does a tap on the explanation itself)
    const outside = (e) => { if (isOpen() && (!group.contains(e.target) || pop.contains(e.target))) show(false); };
    return { show, isOpen, outside };
  }
  infos = [infoPoint('plan'), infoPoint('role')];
  function closeInfos() { for (const i of infos) i.show(false); }
  const closeInfosOutside = (e) => { for (const i of infos) i.outside(e); };
  document.addEventListener('click', closeInfosOutside);
  $('#sound', root).addEventListener('click', () => { sfx.setSound(!sfx.soundOn()); syncControls(); });
  $('#winter', root).addEventListener('click', () => {
    toggleWinter(serverTheme);
    stage.setTheme(mapTheme(serverTheme));
    syncControls();
  });
  $('#reset', root).addEventListener('click', () => {
    if (animating) return;
    shift(() => {
      resetStage();
      lastSolo = null;
      hideRecent = true;
      if (mode === 'team' && !room) lastTeam = null;
      lastRole = null;
      saveRoll();
      renderAll();
      showChallengeOnBoard();
      if (mode === 'team' && lastTeam) showTeamStatic(lastTeam.slots); // (a room keeps its lineup)
    });
  });
  // "All roles" → tapping one role picks just that role; further taps add or remove roles.
  function pickRole(role) {
    if (animating || !canPick()) return;
    const all = pools.size === POSITIONS.length;
    if (role === 'ALL') POSITIONS.forEach((p) => pools.add(p));
    else if (all) { pools.clear(); pools.add(role); }
    else if (pools.has(role)) { pools.delete(role); if (!pools.size) POSITIONS.forEach((p) => pools.add(p)); }
    else pools.add(role);
    store.set('ls_pools', [...pools]);
    syncControls();
    if (tab === 'pool') renderSide();
  }
  $('#roles', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-role]');
    if (b) pickRole(b.dataset.role);
  });
  $('#dtabs', root).addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b && b.dataset.tab !== tab) setDrawer(true, b.dataset.tab);
  });
  root.querySelectorAll('[data-drawer]').forEach((b) => b.addEventListener('click', () => setDrawer(true, b.dataset.drawer)));
  $('#drawer-x', root).addEventListener('click', () => setDrawer(false));
  $('#drawer-bg', root).addEventListener('click', () => setDrawer(false));
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    if (infos.some((i) => i.isOpen())) closeInfos();
    else if (drawerOpen) setDrawer(false);
  };
  document.addEventListener('keydown', onKey);

  // One click handler for everything that is re-rendered.
  root.addEventListener('click', async (e) => {
    const share = e.target.closest('[data-share]');
    if (share) { copyShare(share.dataset.share); return; }
    const itemSet = e.target.closest('[data-itemset]');
    if (itemSet) { copyItemSet(itemSet.dataset.itemset); return; }
    const row = e.target.closest('[data-row]');
    if (row) {
      const d = root.querySelector(`#tr-${row.dataset.row}`);
      d.hidden = !d.hidden;
      row.setAttribute('aria-expanded', String(!d.hidden));
      if (d.hidden) openRows.delete(Number(row.dataset.row)); else openRows.add(Number(row.dataset.row));
      return;
    }
    const rh = e.target.closest('[data-rh]');
    if (rh) { openHistory = openHistory === Number(rh.dataset.rh) ? null : Number(rh.dataset.rh); renderSide(); return; }
    const tile = e.target.closest('[data-plan]');
    if (tile && tile.dataset.prow !== undefined) {
      // a row of a duo's lineup: that row shows the pick chosen
      const i = Number(tile.dataset.prow);
      const slot = lastTeam?.slots[i];
      if (!slot || (rowSel.get(i) || 'a') === tile.dataset.plan) return;
      rowSel.set(i, tile.dataset.plan);
      const d = root.querySelector(`#tr-${i}`);
      d.innerHTML = rowDetailsHtml(slot, i);
      d.querySelector(`[data-plan="${tile.dataset.plan}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (tile) {
      // another pick of the roll: the headline, the card and the build change softly, the tiles stay where they are
      if (animating || planSel === tile.dataset.plan) return;
      planSel = tile.dataset.plan;
      renderMain();
      body.querySelector('.r-layout')?.classList.add('repick');
      body.querySelector(`[data-plan="${planSel}"]`)?.focus({ preventScroll: true });
      showChallengeOnBoard();
      return;
    }
    const sim = e.target.closest('[data-sim]');
    if (sim) {
      const [result, build, play, blocked] = sim.dataset.sim.split('-');
      try { setMe(await api('dev/simulate', { method: 'POST', body: { result, build: build || 'follow', minutes: 27, play, blocked } })); } catch (err) { errorToast(err); }
      return;
    }
    const poolChamp = e.target.closest('.pool-champ');
    if (poolChamp) { togglePoolChamp(poolChamp.dataset.champ); return; }
    const actEl = e.target.closest('[data-act]');
    const act = actEl?.dataset.act;
    if (!act) return;
    if (act === 'room-kick') { kickDialog(Number(actEl.dataset.seat), actEl.dataset.name); return; }
    if (act === 'pool-all') { excluded.clear(); saveExcluded(); syncPool(); syncControls(); return; }
    if (act === 'connect') connectFlow();
    else if (act === 'show-challenge') shift(() => { lastSolo = null; planSel = 'a'; picking = false; renderAll(); showChallengeOnBoard(); });
    else if (act === 'show-result') { shift(() => { picking = false; renderAll(); showChallengeOnBoard(); }); window.scrollTo({ top: 0 }); }
    else if (act === 'ch-refresh') {
      const b = e.target.closest('button');
      b.disabled = true;
      await refreshMe({ manual: true });
      b.disabled = false; // (should the check have failed, the button it was asked with is still there)
    }
    else if (act === 'ch-giveup') {
      const ch = state.me?.challenge;
      const late = ch && new Date(ch.expiresAt).getTime() < Date.now(); // (after the deadline: "End", with no pause)
      const word = t(late ? 'ch.end' : 'ch.giveUp');
      const dlg = modal(`<h2>${esc(word)}</h2><p style="color:var(--fg-2)">${esc(t(late ? 'ch.endConfirm' : 'ch.giveUpConfirm'))}</p>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px"><button class="btn btn-ghost" data-close>${esc(t('cancel'))}</button><button class="btn btn-danger" id="gu">${esc(word)}</button></div>`);
      dlg.el.querySelector('#gu').addEventListener('click', async () => {
        try { const me = await api('challenges/abandon', { method: 'POST' }); closeModal(); resetStage(); lastSolo = null; setMe(me); } catch (err) { errorToast(err); }
      });
    } else if (act === 'room-create') createRoom();
    else if (act === 'room-join-open') openJoinDialog();
    else if (act === 'room-leave') leaveRoom();
    else if (act === 'copy-invite') {
      const input = $('#invite', root);
      try { await navigator.clipboard.writeText(input.value); toast({ title: t('toast.copied') }); } catch { input.select(); }
    } else if (act === 'rh-clear') {
      const b = e.target.closest('button');
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = `${t('hist.clear')}?`; b.style.color = 'var(--red)'; return; }
      store.set(HISTORY_KEY, []);
      openHistory = null;
      renderSide();
      syncControls();
    }
  });

  const offSound = on('sound', () => syncControls()); // (the volume slider in the settings turned the sound on)
  const offMap = on('map', () => { stage.setTheme(mapTheme(serverTheme)); syncControls(); }); // (a map was picked)
  const offMe = on('me', () => {
    // The roll's own challenge stands in until the account data knows it. Once the account says that another
    // challenge is open, or none (it was decided, given up, or the player signed out), the roll's copy is out of
    // date: what the account says is shown (the decided challenge with its report).
    // (Only account data asked for after the roll knows about it; an older answer arriving late is not believed.)
    if (lastSolo?.scored && (state.meAsked || 0) > lastSoloAt && state.me?.challenge?.id !== lastSolo.challenge?.id) lastSolo = null;
    if (animating) return;
    // (the page is drawn anew with the account's news; a button that had the focus, say "Check now", keeps it)
    const held = page.contains(document.activeElement) ? document.activeElement : null;
    const again = held?.id ? `#${CSS.escape(held.id)}` : held?.dataset?.act ? `[data-act="${CSS.escape(held.dataset.act)}"]` : null;
    renderAll();
    if (mode === 'solo') showChallengeOnBoard();
    if (again && !held.isConnected) page.querySelector(again)?.focus({ preventScroll: true });
  });

  // A roll that came along may have been made in another language: its names are put into this one. The champions'
  // names are in the game data; builds and guides are asked for again by each pick's share code. (Should that take
  // long, the page comes up as it is and changes once the answers are there; should it fail, the old names stay.)
  if (carried && (!carried.stored || carried.lang !== getLang())) {
    const picks = [];
    const add = (s) => { if (s?.champion) { picks.push(s); for (const a of s.plan || []) if (a?.champion) picks.push(a); } };
    add(lastSolo?.spin); add(lastSolo?.challenge); lastTeam?.slots.forEach(add);
    for (const p of picks) p.champion.name = state.champs.get(p.champion.id)?.name || p.champion.name;
    const builds = Promise.all(picks.filter((p) => p.share).map(async (p) => {
      try { const r = await api(`build/${p.share}`); p.build = r.spin.build; p.guide = r.spin.guide; } catch { /* the names stay as they were */ }
    }));
    const inTime = await Promise.race([builds.then(() => true), sleep(700).then(() => false)]);
    if (!inTime) builds.then(() => { if (!disposed && !animating) renderAll(); });
    builds.then(() => { if (!disposed) saveRoll(); }); // (the copy in the tab's memory, in the new language)
  }

  const firstDraw = () => {
    renderAll();
    showChallengeOnBoard();
    if (mode === 'team' && lastTeam) showTeamStatic(lastTeam.slots);
    if (mode === 'solo' && lastRole && !soloView()) showRoleStatic(lastRole);
  };
  try { firstDraw(); } catch (err) {
    // A copy from the tab's memory that this version of the page cannot draw (it was written by an older one, or
    // is damaged) must not keep the page from coming up: it is thrown away, and the page starts empty.
    if (!carried?.stored) throw err;
    session.remove(ROLL_KEY);
    lastSolo = null; lastTeam = null; lastRole = null; hideRecent = false; picking = false; rowSel.clear(); planSel = 'a';
    resetStage();
    firstDraw();
  }
  if (carried?.scrollY) {
    // Back to where the page stood. The page reaches its full height only over its first frames (the stage is
    // fitted, pictures arrive), so this is tried for a good half second, unless the visitor moves the page.
    let tries = 0; let own = true;
    const stop = () => { own = false; };
    for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown']) window.addEventListener(type, stop, { once: true, passive: true });
    const back = () => {
      if (disposed || !own) return;
      if (Math.abs(window.scrollY - carried.scrollY) > 2) window.scrollTo(0, carried.scrollY);
      if (++tries < 8) setTimeout(back, 90);
    };
    requestAnimationFrame(back);
  }
  if (room) startRoomPolling();
  // The copy is brought up to date whenever the page may be about to go: a reload, a closed or sleeping tab (a
  // phone gives no other notice), and when the page is put away (below).
  const saveWhenHidden = () => { if (document.visibilityState === 'hidden') saveRoll(); };
  window.addEventListener('pagehide', saveRoll);
  document.addEventListener('visibilitychange', saveWhenHidden);

  return () => {
    disposed = true;
    // (a change of language: what is on screen goes along to the page that is built next, see the top of mount;
    // a roll whose show is still running goes along as its result)
    if (state.keepRoll) state.rollCarry = { ...rollState(), scrollY: window.scrollY };
    else saveRoll(); // (for any other way back to this page: the copy in the tab's memory)
    window.removeEventListener('pagehide', saveRoll);
    document.removeEventListener('visibilitychange', saveWhenHidden);
    if (skip) { skip.skipped = true; skip.gone = true; } // a running roll ends at once and without a sound
    sfx.stopRole();
    clearInterval(roomTimer);
    for (const type of TOUCHES) window.removeEventListener(type, roomTouched, { capture: true });
    offMe();
    offSound();
    offMap();
    offHome();
    stage.destroy();
    endArrival();
    sfx.stopRoll();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('click', closeInfosOutside);
    window.removeEventListener('resize', fitStage);
    clearTimeout(lineupTimer);
    dockSizes?.disconnect();
    page.classList.remove('wide');
    document.body.classList.remove('drawer-open');
    ambience(null);
  };
}
