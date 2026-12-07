// Single serverless entry point for /api/* (vercel.json rewrites /api/:path* here).
import { matchRoute, pickLang } from '../lib/routes.js';
import { HttpError, parseCookies, readBody, assertSameOrigin, clientIp } from '../lib/http.js';
import { userFromCookies, SESSION_COOKIE } from '../lib/auth.js';
import { RiotError, withRiotPolicy, RIOT_POLICY } from '../lib/riot.js';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

function send(res, out) {
  const headers = { 'Cache-Control': 'no-store', ...(out.headers || {}) };
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (out.cookies?.length) res.setHeader('Set-Cookie', out.cookies);
  if (out.redirect) {
    res.statusCode = out.status || 302;
    res.setHeader('Location', out.redirect);
    res.end();
    return;
  }
  res.statusCode = out.status || 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(out.body ?? {}));
}

function toError(err) {
  if (err instanceof HttpError) {
    return { status: err.status, body: { error: err.code, message: err.message, ...err.extra } };
  }
  if (err?.code === 'db_not_configured') return { status: 503, body: { error: 'db_not_configured', message: err.message } };
  if (err instanceof RiotError) {
    const status = err.status === 429 ? 429 : 503;
    return { status, body: { error: status === 429 ? 'riot_rate_limited' : 'riot_unavailable' } };
  }
  console.error('[api]', err);
  return { status: 500, body: { error: 'server_error' } };
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let path = url.searchParams.get('path');
  if (path === null) path = url.pathname.replace(/^\/api\/?/, '');
  url.searchParams.delete('path');
  path = path.replace(/^\/+|\/+$/g, '');
  const method = req.method === 'HEAD' ? 'GET' : req.method;

  try {
    const route = matchRoute(method, path);
    if (!route) throw new HttpError(404, 'not_found');
    if (route.methodNotAllowed) throw new HttpError(405, 'method_not_allowed');
    if (MUTATING.has(method)) assertSameOrigin(req.headers);

    const cookies = parseCookies(req.headers.cookie);
    const query = Object.fromEntries(url.searchParams);
    let cachedUser;
    const ctx = {
      req, method, path, params: route.params, query, cookies,
      headers: req.headers,
      ip: clientIp(req),
      lang: pickLang(query.lang || req.headers['x-lang']),
      roomToken: req.headers['x-room-token'] || null,
      body: MUTATING.has(method) ? await readBody(req) : {},
      async user() {
        if (cachedUser !== undefined) return cachedUser;
        if (!cookies[SESSION_COOKIE]) { cachedUser = null; return null; }
        try { cachedUser = await userFromCookies(cookies); }
        catch (err) { if (err.code === 'db_not_configured') cachedUser = null; else throw err; }
        return cachedUser;
      },
    };
    // (every Riot call made for this request is quick to give up: see RIOT_POLICY)
    send(res, await withRiotPolicy(RIOT_POLICY.page, () => route.handler(ctx)));
  } catch (err) {
    send(res, toError(err));
  }
}
