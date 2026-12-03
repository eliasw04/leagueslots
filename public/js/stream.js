// The stream overlay (OBS browser source), opened as /stream/<secret>. It asks the server every half minute and
// draws one bar: rank wings with the profile picture, Riot ID and league points, the games of the session and the
// session's balance. Nothing here is decided in the browser; it only shows what the server says (lib/stream.js).

// Tiers whose wings are in /assets/ranks (see SOURCE.md there). The others get a plain ring in their colour.
const WINGS = ['gold', 'emerald', 'master'];
const COLORS = {
  iron: '#a39c97', bronze: '#c98f6b', silver: '#c3d0d6', gold: '#f0c766', platinum: '#6fd6d0', emerald: '#7ff0b8',
  diamond: '#9db8ff', master: '#d9a6ff', grandmaster: '#ff8a80', challenger: '#8fe3ff',
};
const TEXT = {
  en: { w: 'W', l: 'L', session: 'Session', unranked: 'Unranked', test: 'Test data', invalid: 'This overlay link is not valid (any more).',
    tiers: ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Master', 'Grandmaster', 'Challenger'] },
  de: { w: 'S', l: 'N', session: 'Session', unranked: 'Ohne Rang', test: 'Testdaten', invalid: 'Dieser Overlay-Link ist nicht (mehr) gültig.',
    tiers: ['Eisen', 'Bronze', 'Silber', 'Gold', 'Platin', 'Smaragd', 'Diamant', 'Master', 'Grandmaster', 'Challenger'] },
  es: { w: 'V', l: 'D', session: 'Sesión', unranked: 'Sin rango', test: 'Datos de prueba', invalid: 'Este enlace del overlay ya no es válido.',
    tiers: ['Hierro', 'Bronce', 'Plata', 'Oro', 'Platino', 'Esmeralda', 'Diamante', 'Maestro', 'Gran Maestro', 'Aspirante'] },
  fr: { w: 'V', l: 'D', session: 'Session', unranked: 'Non classé', test: 'Données de test', invalid: 'Ce lien d’overlay n’est pas (ou plus) valide.',
    tiers: ['Fer', 'Bronze', 'Argent', 'Or', 'Platine', 'Émeraude', 'Diamant', 'Maître', 'Grand Maître', 'Challenger'] },
  zh: { w: '胜', l: '负', session: '本场直播', unranked: '未定级', test: '测试数据', invalid: '此叠加层链接已失效。',
    tiers: ['黑铁', '青铜', '白银', '黄金', '铂金', '翡翠', '钻石', '大师', '宗师', '王者'] },
  ja: { w: '勝', l: '敗', session: 'セッション', unranked: 'ランクなし', test: 'テストデータ', invalid: 'このオーバーレイのリンクは無効です。',
    tiers: ['アイアン', 'ブロンズ', 'シルバー', 'ゴールド', 'プラチナ', 'エメラルド', 'ダイヤモンド', 'マスター', 'グランドマスター', 'チャレンジャー'] },
  ko: { w: '승', l: '패', session: '세션', unranked: '랭크 없음', test: '테스트 데이터', invalid: '이 오버레이 링크는 더 이상 유효하지 않습니다.',
    tiers: ['아이언', '브론즈', '실버', '골드', '플래티넘', '에메랄드', '다이아몬드', '마스터', '그랜드마스터', '챌린저'] },
};
const TIER_IDS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger'];
const SLOTS = 6;

const token = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '');
const wanted = (new URLSearchParams(location.search).get('lang') || navigator.language || 'en').slice(0, 2).toLowerCase();
const L = TEXT[wanted] || TEXT.en;
document.documentElement.lang = TEXT[wanted] ? wanted : 'en';

const root = document.getElementById('overlay');
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
};
const picture = (src, cls) => { const i = el('img', cls); i.src = src; i.alt = ''; return i; };
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}`;

function crest(d) {
  const tier = d.rank ? String(d.rank.tier).toLowerCase() : null;
  const hasWings = WINGS.includes(tier);
  const box = el('div', `crest${hasWings ? '' : ' plain'}`);
  if (tier && COLORS[tier]) box.style.color = COLORS[tier];
  box.append(d.player.icon ? picture(d.player.icon, 'me') : el('span', 'me none', (d.player.gameName || '?')[0]));
  if (hasWings) {
    const wings = picture(`/assets/ranks/wings-${tier}.webp?v=1`, 'wings');
    wings.addEventListener('error', () => { wings.remove(); box.classList.add('plain'); });
    box.append(wings);
  }
  const name = tier ? (L.tiers[TIER_IDS.indexOf(tier)] || d.rank.tier) : L.unranked;
  box.append(el('b', '', d.rank?.division ? `${name} ${d.rank.division}` : name));
  return box;
}

function game(g) {
  const box = el('div', `g ${g ? (g.win ? 'win' : 'loss') : 'empty'}`);
  const pic = el('span', 'pic');
  if (g) {
    pic.append(picture(g.img, ''));
    if (g.mark) pic.append(el('i', `ls ${g.mark === 'gold' ? 'gold' : 'normal'}`, g.mark === 'gold' ? '★' : '✓'));
  }
  box.append(pic, g && Number.isFinite(g.lp) ? el('em', '', signed(g.lp)) : el('em', 'none', g ? '–' : ''));
  return box;
}

function draw(d) {
  const bar = el('div', 'bar');
  const mid = el('div', 'mid');
  const id = el('div', 'id');
  const who = el('span');
  who.append(el('b', '', d.player.gameName), el('small', '', `#${d.player.tagLine}`));
  id.append(who, el('em', '', d.rank ? `${d.rank.lp} LP` : ''));
  const games = el('div', 'games');
  for (let i = 0; i < SLOTS; i++) games.append(game(d.games[i] || null));
  mid.append(id, games);

  const session = el('div', 'session');
  const balance = el('b');
  balance.append(el('i', 'up', `${d.session.wins} ${L.w}`), ' – ', el('i', 'down', `${d.session.losses} ${L.l}`));
  const lp = d.session.lp;
  session.append(el('small', '', L.session), balance,
    Number.isFinite(lp) ? el('em', lp >= 0 ? 'up' : 'down', `${signed(lp)} LP`) : el('em', 'none', ''));

  bar.append(crest(d), mid, session);
  if (d.test) bar.append(el('span', 'stamp', L.test));
  root.replaceChildren(bar);
}

let timer = null;
async function load() {
  let wait = 30;
  try {
    const res = await fetch(`/api/overlay/${encodeURIComponent(token)}`, { cache: 'no-store' });
    if (res.status === 404) { root.replaceChildren(el('div', 'notice', L.invalid)); wait = 300; }
    else if (res.ok) { const d = await res.json(); draw(d); wait = Math.max(15, Number(d.pollSeconds) || 30); }
    else wait = 60; // (busy or down: the last picture stays)
  } catch { wait = 60; }
  clearTimeout(timer);
  timer = setTimeout(load, wait * 1000);
}
load();
