// Accounts, sessions and Riot Sign On (RSO).
// LeagueSlots never sees Riot passwords: players sign in on auth.riotgames.com and we receive a one-time code.
// Riot access tokens are used once to read the account and then discarded; match data uses the server API key.
import { getDb } from './db.js';
import { config, RULES, isProd } from './config.js';
import { newToken, sha256, signValue, verifyValue } from './security.js';
import { cookie, clearCookie, HttpError, redirect, str } from './http.js';
import { riot, regionForPlatform, PLATFORMS } from './riot.js';
import { releaseRiotId } from './users.js';

export const SESSION_COOKIE = 'ls_session';
const OAUTH_COOKIE = 'ls_oauth';

let fetchImpl = (url, init) => fetch(url, init);
export function setAuthFetch(fn) { fetchImpl = fn; }

// Next to the session (HttpOnly, the secret) the browser gets a marker the page can read. It says nothing but
// "this browser has signed in": only then does the page ask the server for the account, so a guest's page view
// needs no server call at all. The marker gives no access to anything.
export const SIGNED_IN_COOKIE = 'ls_in';
const clearSignedIn = () => cookie(SIGNED_IN_COOKIE, '', { maxAge: 0, httpOnly: false });

export async function createSessionCookies(db, userId) {
  const token = newToken(32);
  const expires = new Date(Date.now() + RULES.sessionDays * 86_400_000);
  await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), userId, expires]);
  const maxAge = RULES.sessionDays * 86_400;
  return [cookie(SESSION_COOKIE, token, { maxAge }), cookie(SIGNED_IN_COOKIE, '1', { maxAge, httpOnly: false })];
}

export async function userFromCookies(cookies) {
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const db = await getDb();
  const { rows } = await db.query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(token)]);
  return rows[0] || null;
}

export async function requireUser(ctx) {
  const user = await ctx.user();
  if (!user) throw new HttpError(401, 'not_signed_in');
  return user;
}

// Where to go after signing in: a path on this site and nothing else. Browsers read "/\\host" and a slash
// followed by a tab or a line break like "//host" (another site), so only plain path characters are let through.
export function safeReturn(value) {
  if (typeof value !== 'string' || value.length > 200 || !/^\/(?!\/)[A-Za-z0-9_\-./?=&%~+]*$/.test(value)) return '/play';
  return value;
}

function decodeJwtPayload(jwt) {
  try { return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

export async function upsertRiotUser(db, { puuid, gameName, tagLine, platform, isTest = false }) {
  let plat = platform ? String(platform).toLowerCase() : null;
  if ((!plat || !PLATFORMS.includes(plat)) && config.riotApiEnabled && !isTest) {
    const shard = await riot.lolShard(puuid).catch(() => null);
    plat = shard?.region?.toLowerCase() || null;
  }
  const region = regionForPlatform(plat);
  let iconId = null;
  if (plat && config.riotApiEnabled && !String(puuid).startsWith('TEST-')) {
    const summoner = await riot.summonerByPuuid(plat, puuid).catch(() => null);
    iconId = summoner?.profileIconId ?? null;
  }
  const { rows } = await db.query(
    `INSERT INTO users (puuid, game_name, tag_line, platform, region, profile_icon_id, is_test, riot_id_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (puuid) DO UPDATE SET
       game_name = EXCLUDED.game_name, tag_line = EXCLUDED.tag_line, riot_id_at = now(),
       platform = COALESCE(EXCLUDED.platform, users.platform), region = COALESCE(EXCLUDED.region, users.region),
       profile_icon_id = COALESCE(EXCLUDED.profile_icon_id, users.profile_icon_id), updated_at = now()
     RETURNING *`,
    [puuid, gameName, tagLine, plat, region, iconId, isTest]);
  // (whoever was stored under this Riot ID before has renamed since: they are asked for their current one)
  await releaseRiotId(db, rows[0]).catch((err) => console.error('[riot-id]', err.message));
  return rows[0];
}

// GET /api/auth/login → redirect to Riot Sign On
export function rsoLogin(ctx) {
  if (!config.rso.enabled) throw new HttpError(503, 'rso_not_configured', 'Riot Sign On is not configured yet.');
  const state = newToken(18);
  const signed = signValue({ state, returnTo: safeReturn(ctx.query.returnTo) }, 600);
  const url = new URL(config.rso.authorizeUrl);
  url.searchParams.set('client_id', config.rso.clientId);
  url.searchParams.set('redirect_uri', config.rso.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', config.rso.scope);
  url.searchParams.set('state', state);
  return redirect(url.toString(), { cookies: [cookie(OAUTH_COOKIE, signed, { maxAge: 600 })] });
}

// GET /api/auth/callback?code=…&state=… (Riot redirects here)
export async function rsoCallback(ctx) {
  const cookies = [clearCookie(OAUTH_COOKIE)];
  if (!config.rso.enabled) return redirect('/play?link=unavailable', { cookies });
  const { code, state, error } = ctx.query;
  const stored = verifyValue(ctx.cookies[OAUTH_COOKIE]);
  if (error) return redirect('/play?link=denied', { cookies });
  if (!code || !state || !stored || stored.state !== state) return redirect('/play?link=invalid', { cookies });

  const basic = Buffer.from(`${config.rso.clientId}:${config.rso.clientSecret}`).toString('base64');
  const tokenRes = await fetchImpl(config.rso.tokenUrl, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: config.rso.redirectUri }).toString(),
  }).catch(() => null);
  if (!tokenRes || !tokenRes.ok) return redirect('/play?link=failed', { cookies });
  const tokens = await tokenRes.json();

  const account = await riot.accountMe(tokens.access_token).catch(() => null);
  if (!account?.puuid) return redirect('/play?link=failed', { cookies });
  const cpid = decodeJwtPayload(tokens.id_token)?.cpid;

  const db = await getDb();
  const user = await upsertRiotUser(db, {
    puuid: account.puuid, gameName: account.gameName, tagLine: account.tagLine, platform: cpid,
  });
  cookies.push(...await createSessionCookies(db, user.id));
  return redirect(`${stored.returnTo}${stored.returnTo.includes('?') ? '&' : '?'}linked=1`, { cookies });
}

// POST /api/auth/dev-link { riotId, platform } — DEVELOPMENT ONLY, clearly labelled in the UI.
// Links without proving ownership, so the account is always flagged as test data.
export async function devLink(ctx) {
  if (isProd || !config.devLinkEnabled) throw new HttpError(404, 'not_found');
  const riotId = str(ctx.body.riotId, { max: 40, min: 3, field: 'riotId' });
  const m = riotId.match(/^(.{2,22})#([A-Za-z0-9]{2,5})$/);
  if (!m) throw new HttpError(400, 'invalid_riot_id', 'Use the format Name#TAG');
  const platform = PLATFORMS.includes(String(ctx.body.platform || '').toLowerCase()) ? ctx.body.platform.toLowerCase() : 'euw1';
  let puuid = `TEST-${sha256(riotId.toLowerCase()).slice(0, 40)}`;
  let gameName = m[1];
  let tagLine = m[2];
  if (config.riotApiEnabled) {
    const acc = await riot.accountByRiotId(m[1], m[2], regionForPlatform(platform)).catch(() => null);
    if (acc?.puuid) ({ puuid, gameName, tagLine } = acc);
  }
  const db = await getDb();
  const user = await upsertRiotUser(db, { puuid, gameName, tagLine, platform, isTest: true });
  await db.query('UPDATE users SET is_test = true WHERE id = $1', [user.id]);
  return { status: 200, body: { ok: true }, cookies: await createSessionCookies(db, user.id) };
}

// POST /api/auth/logout
export async function logout(ctx) {
  const token = ctx.cookies[SESSION_COOKIE];
  if (token) {
    const db = await getDb();
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  }
  return { status: 200, body: { ok: true }, cookies: [clearCookie(SESSION_COOKIE), clearSignedIn()] };
}
