// Builders for match-v5 / timeline-v5 payloads and an in-process API client.
import { Readable } from 'node:stream';
import handler from '../api/router.js';

export function participant({
  puuid, championKey, position, win = true, items = [], spells = [4, 14], keystone = 8005, primaryStyle = 8000,
  subStyle = 8100, gold = 11000, earlySurrender = false, participantId = 1,
}) {
  const p = {
    puuid, participantId, championId: championKey, teamPosition: position, individualPosition: position, win,
    gameEndedInEarlySurrender: earlySurrender, summoner1Id: spells[0], summoner2Id: spells[1],
    perks: { styles: [
      { description: 'primaryStyle', style: primaryStyle, selections: [{ perk: keystone }] },
      { description: 'subStyle', style: subStyle, selections: [] },
    ] },
    goldEarned: gold, kills: 5, deaths: 3, assists: 7,
  };
  for (let i = 0; i < 7; i++) p[`item${i}`] = items[i] || 0;
  return p;
}

// bans: champion keys banned in the game. mate / opponent: a champion key played by a team mate / an opponent.
export function match({ id = 'EUW1_1', start = Date.now() + 1000, minutes = 28, queueId = 420, me, bans = [], mate = null, opponent = null }) {
  me.teamId ??= 100;
  const others = Array.from({ length: 9 }, (_, i) => ({
    puuid: `OTHER-${i}`, participantId: i + 2, teamId: i < 4 ? 100 : 200, championId: 1, teamPosition: 'TOP', win: i < 4 ? me.win : !me.win, perks: { styles: [] },
  }));
  if (mate) others[0].championId = mate;
  if (opponent) others[8].championId = opponent;
  const teams = [{ teamId: 100, win: me.win, bans: [] }, { teamId: 200, win: !me.win, bans: bans.map((championId, i) => ({ championId, pickTurn: i + 1 })) }];
  return {
    metadata: { matchId: id, participants: [me.puuid, ...others.map((o) => o.puuid)] },
    info: {
      gameCreation: start - 20_000, gameStartTimestamp: start, gameEndTimestamp: start + minutes * 60_000,
      gameDuration: minutes * 60, queueId, gameMode: 'CLASSIC', participants: [me, ...others], teams,
    },
  };
}

// events: [['buy', itemId] | ['sell', itemId] | ['undo', itemId]] in order.
export function timeline(events, participantId = 1) {
  return {
    info: {
      frames: [{
        timestamp: 0,
        events: events.map(([kind, itemId], i) => {
          const timestamp = 60_000 + i * 120_000;
          if (kind === 'buy') return { type: 'ITEM_PURCHASED', participantId, itemId, timestamp };
          if (kind === 'sell') return { type: 'ITEM_SOLD', participantId, itemId, timestamp };
          return { type: 'ITEM_UNDO', participantId, beforeId: itemId, afterId: 0, goldGain: 0, timestamp };
        }),
      }],
    },
  };
}

// In-process HTTP call through the real serverless handler.
export async function call(method, path, { body, cookie, origin = 'http://localhost:3000', roomToken, ip = '10.0.0.1', lang = 'en', headers: extra = {} } = {}) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(payload);
  req.method = method;
  req.url = `/api/${path}`;
  req.headers = { host: 'localhost:3000', 'x-forwarded-for': ip, 'x-lang': lang, ...extra };
  if (method !== 'GET' && origin) req.headers.origin = origin;
  if (cookie) req.headers.cookie = cookie;
  if (roomToken) req.headers['x-room-token'] = roomToken;
  if (body !== undefined) req.headers['content-type'] = 'application/json';
  const headers = {};
  let raw = '';
  const res = {
    statusCode: 200,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    end(data) { raw = data || ''; },
  };
  await handler(req, res);
  let json = null;
  try { json = raw ? JSON.parse(raw) : null; } catch { /* not json */ }
  const setCookie = [].concat(headers['set-cookie'] || []);
  return { status: res.statusCode, body: json, headers, setCookie };
}

export const sessionCookie = (r) => r.setCookie.map((c) => c.split(';')[0]).find((c) => c.startsWith('ls_session=')) || null;

// Programmable Riot API mock.
export function riotMock() {
  const state = { accounts: {}, matchIds: {}, matches: {}, timelines: {}, calls: [] };
  const ok = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  const notFound = () => new Response('{}', { status: 404 });
  async function fetch(url) {
    const u = new URL(url);
    const p = decodeURIComponent(u.pathname);
    state.calls.push(p);
    let m;
    if ((m = p.match(/^\/riot\/account\/v1\/accounts\/by-riot-id\/(.+)\/(.+)$/))) {
      const acc = state.accounts[`${m[1]}#${m[2]}`.toLowerCase()];
      return acc ? ok(acc) : notFound();
    }
    if ((m = p.match(/^\/riot\/account\/v1\/region\/by-game\/lol\/by-puuid\/(.+)$/))) return ok({ puuid: m[1], game: 'lol', region: 'euw1' });
    if ((m = p.match(/^\/riot\/account\/v1\/accounts\/by-puuid\/(.+)$/))) {
      // (the account's current Riot ID: the newest entry for this PUUID)
      const acc = Object.values(state.accounts).filter((a) => a.puuid === m[1]).pop();
      return acc ? ok(acc) : notFound();
    }
    if (p.startsWith('/lol/summoner/v4/summoners/by-puuid/')) return ok({ profileIconId: 29, summonerLevel: 100 });
    if ((m = p.match(/^\/lol\/match\/v5\/matches\/by-puuid\/(.+)\/ids$/))) return ok(state.matchIds[m[1]] || []);
    if ((m = p.match(/^\/lol\/match\/v5\/matches\/([^/]+)\/timeline$/))) return state.timelines[m[1]] ? ok(state.timelines[m[1]]) : notFound();
    if ((m = p.match(/^\/lol\/match\/v5\/matches\/([^/]+)$/))) return state.matches[m[1]] ? ok(state.matches[m[1]]) : notFound();
    throw new Error(`unexpected Riot call ${p}`);
  }
  return { state, fetch };
}
