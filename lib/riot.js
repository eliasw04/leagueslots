// Riot Games API client (server-side only; the API key never reaches the browser).
import { config } from './config.js';

const PLATFORM_REGION = {
  na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas',
  euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe', me1: 'europe',
  kr: 'asia', jp1: 'asia',
  oc1: 'sea', ph2: 'sea', sg2: 'sea', th2: 'sea', tw2: 'sea', vn2: 'sea',
};
export const PLATFORMS = Object.keys(PLATFORM_REGION);
export const regionForPlatform = (p) => PLATFORM_REGION[String(p || '').toLowerCase()] || null;
// Account-v1 is served by these three clusters only.
const accountCluster = (region) => (region === 'americas' || region === 'asia' ? region : 'europe');

export class RiotError extends Error {
  constructor(status, path) {
    super(`Riot API ${status} for ${path}`);
    this.status = status;
    this.path = path;
  }
}

let fetchImpl = (url, init) => fetch(url, init);
let sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms));
export function setRiotFetch(fn, sleep) {
  fetchImpl = fn;
  if (sleep) sleepImpl = sleep;
}

async function call(host, path, { bearer, retries = 2 } = {}) {
  if (!bearer && !config.riotApiKey) throw new RiotError(503, 'RIOT_API_KEY missing');
  const url = `https://${host}.api.riotgames.com${path}`;
  for (let attempt = 0; ; attempt++) {
    const headers = bearer ? { Authorization: `Bearer ${bearer}` } : { 'X-Riot-Token': config.riotApiKey };
    let res;
    try {
      res = await fetchImpl(url, { headers });
    } catch (err) {
      if (attempt < retries) { await sleepImpl(1000 * (attempt + 1)); continue; }
      throw new RiotError(0, path);
    }
    if (res.status === 404) return null;
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleepImpl(Math.min(8, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 * (attempt + 1)) * 1000);
      continue;
    }
    if (!res.ok) throw new RiotError(res.status, path);
    return res.json();
  }
}

const enc = encodeURIComponent;

export const riot = {
  regionForPlatform,

  accountMe: (accessToken) => call('europe', '/riot/account/v1/accounts/me', { bearer: accessToken }),
  accountByPuuid: (puuid, region) => call(accountCluster(region), `/riot/account/v1/accounts/by-puuid/${enc(puuid)}`),
  accountByRiotId: (gameName, tagLine, region) =>
    call(accountCluster(region), `/riot/account/v1/accounts/by-riot-id/${enc(gameName)}/${enc(tagLine)}`),
  // Returns { puuid, game: 'lol', region: 'euw1' } – the player's League shard.
  lolShard: (puuid) => call('europe', `/riot/account/v1/region/by-game/lol/by-puuid/${enc(puuid)}`),

  summonerByPuuid: (platform, puuid) => call(platform, `/lol/summoner/v4/summoners/by-puuid/${enc(puuid)}`),
  // The player's ranked standings, one entry per queue (none while unranked): [{ queueType, tier, rank, leaguePoints }]
  leagueEntries: (platform, puuid) => call(platform, `/lol/league/v4/entries/by-puuid/${enc(puuid)}`),

  matchIds: (region, puuid, { startTime, count = 20 } = {}) => {
    const q = new URLSearchParams({ count: String(count) });
    if (startTime) q.set('startTime', String(startTime));
    return call(region, `/lol/match/v5/matches/by-puuid/${enc(puuid)}/ids?${q}`);
  },
  match: (region, matchId) => call(region, `/lol/match/v5/matches/${enc(matchId)}`),
  timeline: (region, matchId) => call(region, `/lol/match/v5/matches/${enc(matchId)}/timeline`),
};
