// DEVELOPMENT ONLY. Builds a synthetic match-v5 + timeline for the open challenge and runs it through the real
// verifier and point logic. Disabled in production; the UI labels everything it produces as test data.

import { picksOf, rolesOf } from './verify.js';

const OTHER_CHAMPS = [266, 103, 84, 12, 32, 34, 1, 22, 136];

function pickStandardItems(core, buildIds, count) {
  const out = [];
  for (const it of Object.values(core.items)) {
    if (out.length >= count) break;
    if (it.isLegendary && !buildIds.has(it.id) && it.gold >= 2800) out.push(it.id);
  }
  return out;
}

// opts: result 'win' | 'loss'; build 'follow' | 'standard' | 'partial'; position 'wrong'; minutes;
//   play 'a' | 'a2' | 'b' | 'b2' – which pick of the challenge is played (Plan B; 'a' is the champion itself);
//   blocked 'banned' | 'taken' – the first champion of the played pick's role was banned or played by an opponent.
export function simulateMatch({ challenge: given, user, core, opts = {} }) {
  // A "Role only" challenge has no champion: the made-up game is played on its role (play 'b': on the second one)
  // with a champion that stands for "any".
  const roles = given.spin_type === 'role' ? rolesOf(given) : null;
  const full = roles
    ? { ...given, champion_key: 86, champion_id: 'Garen', champion_name: 'Garen', position: (opts.play === 'b' && roles[1]) || roles[0], alts: null, build: null }
    : given;
  const picks = picksOf(full);
  const pick = picks.find((x) => x.slot === opts.play) || picks[0];
  const first = picks.find((x) => x.slot === pick.slot[0]) || picks[0];
  // (the rest of this function reads the pick like a challenge of its own)
  const challenge = { ...full, champion_key: pick.champion.key, champion_id: pick.champion.id, position: pick.position, build: pick.build };
  const minutes = Math.min(45, Math.max(16, Number(opts.minutes) || 26));
  const win = opts.result !== 'loss';
  const wrongPosition = opts.position === 'wrong';
  const style = ['follow', 'standard', 'partial'].includes(opts.build) ? opts.build : 'follow';
  const start = new Date(challenge.created_at).getTime() + 60_000;
  const duration = minutes * 60;
  const gold = Math.round(500 + minutes * 390); // typical laner income

  const b = challenge.build;
  const buildIds = new Set(b ? [...b.core, ...b.optional, ...b.situational].flatMap((x) => x.ids) : []);
  let items = [];
  if (b && style === 'follow') {
    const affordable = Math.max(1, Math.floor((gold - 1500) / 3000));
    items = b.core.slice(0, Math.min(b.core.length, affordable)).map((x) => x.ids[0]);
    if (affordable > b.core.length && b.optional[0]) items.push(b.optional[0].ids[0]);
  } else if (b && style === 'partial') {
    items = [b.core[0].ids[0], ...(core.items[b.core[1]?.ids[0]]?.from || []).slice(0, 2)];
  } else {
    items = pickStandardItems(core, buildIds, Math.max(1, Math.floor((gold - 1500) / 3000)));
  }
  if (b?.boots?.[0]) items.unshift(b.boots[0].ids[0]);

  const positions = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
  const playedPos = wrongPosition ? positions.find((p) => !(roles || [challenge.position]).includes(p)) : challenge.position;
  const spells = b ? b.spells.map((s) => s.key) : (challenge.position === 'JUNGLE' ? [11, 4] : [4, 14]);

  const me = {
    puuid: user.puuid, participantId: 1, teamId: 100, championId: challenge.champion_key, championName: challenge.champion_id,
    teamPosition: playedPos, individualPosition: playedPos, win, gameEndedInEarlySurrender: false,
    summoner1Id: spells[0], summoner2Id: spells[1] ?? 4,
    perks: {
      styles: [
        { description: 'primaryStyle', style: b?.keystone?.styleId ?? 8000, selections: [{ perk: b?.keystone?.id ?? 8005 }] },
        { description: 'subStyle', style: b?.secondaryStyle?.id ?? 8100, selections: [] },
      ],
    },
    goldEarned: gold, kills: 7, deaths: 4, assists: 9,
  };
  items.slice(0, 7).forEach((id, i) => { me[`item${i}`] = id; });
  for (let i = items.length; i < 7; i++) me[`item${i}`] = 0;

  const mine = new Set(picks.map((x) => x.champion.key));
  const others = [...OTHER_CHAMPS, 2, 3, 4, 5, 6, 7, 8, 9].filter((key) => !mine.has(key)).slice(0, 9).map((championId, i) => ({
    puuid: `DEV-OTHER-${i}`, participantId: i + 2, teamId: i < 4 ? 100 : 200, championId, teamPosition: positions[(i + 1) % 5],
    win: i < 4 ? win : !win, goldEarned: 9000, perks: { styles: [] },
  }));
  if (opts.blocked === 'taken') others[8].championId = first.champion.key; // an opponent plays it
  const bans = opts.blocked === 'banned' ? [{ championId: first.champion.key, pickTurn: 1 }] : [];

  const events = items.map((itemId, i) => ({ type: 'ITEM_PURCHASED', participantId: 1, itemId, timestamp: 90_000 + i * 240_000 }));
  return {
    match: {
      metadata: { matchId: `DEV_${start}`, participants: [user.puuid, ...others.map((o) => o.puuid)] },
      info: {
        gameCreation: start - 30_000, gameStartTimestamp: start, gameEndTimestamp: start + duration * 1000,
        gameDuration: duration, queueId: 420, gameMode: 'CLASSIC', participants: [me, ...others],
        teams: [{ teamId: 100, win, bans: [] }, { teamId: 200, win: !win, bans }],
      },
    },
    timeline: { info: { frames: [{ timestamp: 0, events }] } },
  };
}
