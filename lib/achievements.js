// Achievements: worked out from verified challenges (and finished seasons) only. Nothing is stored or sent by the
// browser, so a badge can never be faked, and since challenges are never deleted a badge is never lost.

export const ACHIEVEMENTS = [
  { id: 'first_win', tier: 'bronze', target: 1, metric: 'wins' },
  { id: 'first_gold', tier: 'gold', target: 1, metric: 'goldWins' },
  { id: 'all_roles', tier: 'silver', target: 5, metric: 'roles' },
  { id: 'team_win', tier: 'bronze', target: 1, metric: 'teamWins' },
  { id: 'streak_3', tier: 'silver', target: 3, metric: 'streak' },
  { id: 'collector_10', tier: 'bronze', target: 10, metric: 'champions' },
  { id: 'collector_25', tier: 'silver', target: 25, metric: 'champions' },
  { id: 'collector_50', tier: 'gold', target: 50, metric: 'champions' },
  { id: 'gold_5', tier: 'gold', target: 5, metric: 'goldChampions' },
  { id: 'all_classes', tier: 'silver', target: 6, metric: 'classes' },
  { id: 'points_1000', tier: 'gold', target: 1000, metric: 'points' },
  { id: 'season_podium', tier: 'gold', target: 1, metric: 'podiums' },
];

// challenges: resolved rows { status: 'completed'|'failed', spin_type, position, champion_id, team, points, resolved_at }
// classOf(championId): primary class from Data Dragon (Fighter, Mage, Assassin, Tank, Marksman, Support)
// podiums: [{ season, rank, at }] top-3 finishes in finished seasons
export function computeAchievements(challenges, { classOf = () => null, podiums = [] } = {}) {
  const m = {
    wins: 0, goldWins: 0, roles: new Set(), teamWins: 0, streak: 0, bestStreak: 0,
    champions: new Set(), goldChampions: new Set(), classes: new Set(), points: 0, podiums: 0,
  };
  const value = {
    wins: () => m.wins, goldWins: () => m.goldWins, roles: () => m.roles.size, teamWins: () => m.teamWins,
    streak: () => m.bestStreak, champions: () => m.champions.size, goldChampions: () => m.goldChampions.size,
    classes: () => m.classes.size, points: () => m.points, podiums: () => m.podiums,
  };
  const unlockedAt = {};
  const events = [
    ...challenges.filter((c) => c.status === 'completed' || c.status === 'failed').map((c) => ({ at: c.resolved_at, c })),
    ...podiums.map((p) => ({ at: p.at, p })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));

  for (const e of events) {
    if (e.p) {
      m.podiums += 1;
    } else if (e.c.spin_type === 'role') {
      // A "Role only" challenge brings points and nothing else here: it is no win with a rolled champion, opens
      // no role or class, and neither continues nor breaks a streak.
      if (e.c.status === 'completed') m.points += e.c.points || 0;
    } else if (e.c.status === 'completed') {
      const c = e.c;
      m.wins += 1;
      m.points += c.points || 0;
      if (c.spin_type === 'gold') { m.goldWins += 1; m.goldChampions.add(c.champion_id); }
      m.roles.add(c.position);
      m.champions.add(c.champion_id);
      const cls = classOf(c.champion_id);
      if (cls) m.classes.add(cls);
      if (c.team) m.teamWins += 1;
      m.streak += 1;
      m.bestStreak = Math.max(m.bestStreak, m.streak);
    } else {
      m.streak = 0;
    }
    for (const a of ACHIEVEMENTS) {
      if (!unlockedAt[a.id] && value[a.metric]() >= a.target) unlockedAt[a.id] = new Date(e.at).toISOString();
    }
  }
  return ACHIEVEMENTS.map((a) => ({
    id: a.id,
    tier: a.tier,
    target: a.target,
    progress: Math.min(a.target, value[a.metric]()),
    unlocked: Boolean(unlockedAt[a.id]),
    at: unlockedAt[a.id] || null,
  }));
}
