// DEVELOPMENT ONLY. Builds a synthetic match-v5 + timeline for the open challenge and runs it through the real
// verifier and point logic. Disabled in production; the UI labels everything it produces as test data.

const OTHER_CHAMPS = [266, 103, 84, 12, 32, 34, 1, 22, 136];

function pickStandardItems(core, buildIds, count) {
  const out = [];
  for (const it of Object.values(core.items)) {
    if (out.length >= count) break;
    if (it.isLegendary && !buildIds.has(it.id) && it.gold >= 2800) out.push(it.id);
  }
  return out;
}

export function simulateMatch({ challenge, user, core, opts = {} }) {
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
  const playedPos = wrongPosition ? positions.find((p) => p !== challenge.position) : challenge.position;
  const spells = b ? b.spells.map((s) => s.key) : (challenge.position === 'JUNGLE' ? [11, 4] : [4, 14]);

  const me = {
    puuid: user.puuid, participantId: 1, championId: challenge.champion_key, championName: challenge.champion_id,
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

  const others = OTHER_CHAMPS.map((championId, i) => ({
    puuid: `DEV-OTHER-${i}`, participantId: i + 2, championId, teamPosition: positions[(i + 1) % 5],
    win: i < 4 ? win : !win, goldEarned: 9000, perks: { styles: [] },
  }));

  const events = items.map((itemId, i) => ({ type: 'ITEM_PURCHASED', participantId: 1, itemId, timestamp: 90_000 + i * 240_000 }));
  return {
    match: {
      metadata: { matchId: `DEV_${start}`, participants: [user.puuid, ...others.map((o) => o.puuid)] },
      info: {
        gameCreation: start - 30_000, gameStartTimestamp: start, gameEndTimestamp: start + duration * 1000,
        gameDuration: duration, queueId: 420, gameMode: 'CLASSIC', participants: [me, ...others],
      },
    },
    timeline: { info: { frames: [{ timestamp: 0, events }] } },
  };
}
