// Riot Games API client (server-side only; the API key never reaches the browser).
import { AsyncLocalStorage } from 'node:async_hooks';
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

// How patient the calls are depends on who waits for them. A page (or the stream overlay) waits for its answer:
// one slow or busy moment at Riot must not hold it, so a call gives up after a few seconds, a busy answer (429) is
// not waited out, and all calls of one request share a small budget. The next poll simply asks again. The daily
// job (cron) may wait a little for Riot, within its own time limit. Without a policy (scripts, tests) the calls are
// as patient as they always were.
// retries: further tries after a failure; maxWaitMs: the longest pause before one; retry429 / retryTimeout: whether
// a busy answer / a call that ran out of time is tried again; timeoutMs: per call; budgetMs: for all calls under the
// policy together (0: no limit).
export const RIOT_POLICY = {
  page: { retries: 1, maxWaitMs: 500, retry429: false, retryTimeout: false, timeoutMs: 4000, budgetMs: 12_000 },
  cron: { retries: 2, maxWaitMs: 4000, retry429: true, retryTimeout: true, timeoutMs: 5000, budgetMs: 20_000 },
};
const PATIENT = { retries: 2, maxWaitMs: 8000, retry429: true, retryTimeout: true, timeoutMs: 8000, budgetMs: 0 };
const policyStore = new AsyncLocalStorage();

// Runs fn with this policy for every Riot call made inside it (also in functions it calls).
export function withRiotPolicy(policy, fn) {
  const p = { ...PATIENT, ...policy };
  p.deadline = p.budgetMs ? Date.now() + p.budgetMs : Infinity;
  return policyStore.run(p, fn);
}

// The call itself, given up after `ms` (an answer that never comes would otherwise hold the request).
function fetchWithin(url, headers, ms) {
  const ctrl = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ctrl.abort(); reject(new Error('timeout')); }, ms);
  });
  return Promise.race([fetchImpl(url, { headers, signal: ctrl.signal }), timeout]).finally(() => clearTimeout(timer));
}

async function call(host, path, { bearer } = {}) {
  if (!bearer && !config.riotApiKey) throw new RiotError(503, 'RIOT_API_KEY missing');
  const url = `https://${host}.api.riotgames.com${path}`;
  const pol = policyStore.getStore() || { ...PATIENT, deadline: Infinity };
  const outOfTime = () => { const err = new RiotError(0, path); err.budget = true; return err; };
  for (let attempt = 0; ; attempt++) {
    const left = pol.deadline - Date.now();
    if (left <= 0) throw outOfTime();
    const headers = bearer ? { Authorization: `Bearer ${bearer}` } : { 'X-Riot-Token': config.riotApiKey };
    let res;
    try {
      res = await fetchWithin(url, headers, Math.min(pol.timeoutMs, left));
    } catch (err) {
      const wait = Math.min(pol.maxWaitMs, 1000 * (attempt + 1));
      const again = err?.message !== 'timeout' || pol.retryTimeout;
      if (again && attempt < pol.retries && Date.now() + wait < pol.deadline) { await sleepImpl(wait); continue; }
      throw new RiotError(0, path);
    }
    if (res.status === 404) return null;
    if ((res.status >= 500 || (res.status === 429 && pol.retry429)) && attempt < pol.retries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const wait = Math.min(pol.maxWaitMs, (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 * (attempt + 1)) * 1000);
      if (Date.now() + wait < pol.deadline) { await sleepImpl(wait); continue; }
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
