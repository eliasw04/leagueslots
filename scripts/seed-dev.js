// DEVELOPMENT ONLY: fills the local database with clearly labelled TEST players (is_test = true) so the leaderboard,
// collection and profiles can be previewed. Test players are never shown in production.
// Usage: npm run seed:dev        (refuses to run in production or against a remote DATABASE_URL)
import './env.js';

const { isProd, config } = await import('../lib/config.js');
if (isProd) { console.error('Refusing to seed: APP_ENV is production.'); process.exit(1); }
if (config.databaseUrl && !process.argv.includes('--allow-remote')) {
  console.error('Refusing to seed a remote DATABASE_URL. Unset it to use the embedded dev database, or pass --allow-remote for a dev database.');
  process.exit(1);
}

const { getDb } = await import('../lib/db.js');
const { getCore } = await import('../lib/ddragon.js');
const { getPools, rawBuildFor, resolveBuild } = await import('../lib/gamedata.js');
const { POSITIONS } = await import('../lib/config.js');

const db = await getDb();
const core = await getCore();
const pools = getPools(core);
const rnd = (n) => Math.floor(Math.random() * n);

const PLAYERS = [['Test Player One', 'TEST'], ['Test Player Two', 'TEST'], ['Test Player Three', 'TEST'], ['Test Player Four', 'TEST']];
let made = 0;
for (const [i, [gameName, tagLine]] of PLAYERS.entries()) {
  const puuid = `TEST-SEED-${i + 1}`;
  const { rows } = await db.query(
    `INSERT INTO users (puuid, game_name, tag_line, platform, region, profile_icon_id, is_test, public_profile, public_history)
     VALUES ($1, $2, $3, 'euw1', 'europe', $4, true, true, true)
     ON CONFLICT (puuid) DO UPDATE SET is_test = true RETURNING *`, [puuid, gameName, tagLine, 20 + i]);
  const user = rows[0];
  const wins = 2 + rnd(6 - i);
  for (let w = 0; w < wins; w++) {
    const position = POSITIONS[rnd(POSITIONS.length)];
    const champ = pools[position][rnd(pools[position].length)];
    const gold = rnd(5) === 0;
    const build = gold ? resolveBuild(rawBuildFor(champ), position, core) : null;
    const points = gold ? 200 : 50;
    const matchId = `TEST_SEED_${i + 1}_${w + 1}`;
    const daysAgo = rnd(10);
    const result = { outcome: 'completed', checks: [], match: { matchId }, points, testData: true };
    const ch = await db.query(
      `INSERT INTO challenges (user_id, spin_type, champion_id, champion_key, champion_name, position, build, status,
         created_at, expires_at, resolved_at, match_id, result, points)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'completed', now() - make_interval(days => $8::int, hours => 1),
         now() - make_interval(days => $8::int) + interval '23 hours', now() - make_interval(days => $8::int), $9, $10::jsonb, $11)
       ON CONFLICT DO NOTHING RETURNING id`,
      [user.id, gold ? 'gold' : 'normal', champ.id, champ.key, champ.name, position, build ? JSON.stringify(build) : null,
        daysAgo, matchId, JSON.stringify(result), points]);
    if (!ch.rows[0]) continue;
    await db.query(
      `INSERT INTO point_events (user_id, challenge_id, match_id, points, reason) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [user.id, ch.rows[0].id, matchId, points, gold ? 'gold_win' : 'normal_win']);
    made++;
  }
}
console.log(`Seeded ${PLAYERS.length} TEST players with ${made} completed test challenges (development only, hidden in production).`);
process.exit(0);
