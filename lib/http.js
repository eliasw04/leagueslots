// Small HTTP toolkit for the API router.
import { config } from './config.js';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const json = (body, status = 200, extra = {}) => ({ status, body, ...extra });
export const redirect = (location, extra = {}) => ({ status: 302, redirect: location, ...extra });

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

const secureCookies = config.baseUrl.startsWith('https://');

export function cookie(name, value, { maxAge, httpOnly = true, sameSite = 'Lax' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secureCookies) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  return parts.join('; ');
}

export const clearCookie = (name) => cookie(name, '', { maxAge: 0 });

// The body of a request: always an object (the routes read fields from it). JSON that is something else
// (null, a number, a text) is turned away.
const asObject = (value) => {
  if (!value || typeof value !== 'object') throw new HttpError(400, 'invalid_json');
  return value;
};

export async function readBody(req) {
  // On Vercel, req.body is already parsed for JSON requests.
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    let parsed;
    try { parsed = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body)); }
    catch { throw new HttpError(400, 'invalid_json'); }
    return asObject(parsed);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new HttpError(413, 'body_too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'invalid_json'); }
  return asObject(parsed);
}

// Cross-site request protection for state-changing calls (in addition to SameSite=Lax cookies).
export function assertSameOrigin(headers) {
  const origin = headers.origin;
  if (!origin) return;
  const host = headers['x-forwarded-host'] || headers.host;
  let originHost;
  try { originHost = new URL(origin).host; } catch { throw new HttpError(403, 'bad_origin'); }
  const allowed = new Set([host, new URL(config.baseUrl).host].filter(Boolean));
  if (!allowed.has(originHost)) throw new HttpError(403, 'bad_origin');
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

// Best-effort in-memory limiter (per serverless instance). Real abuse limits live in the database rules.
const buckets = new Map();
export function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
    return;
  }
  b.count += 1;
  if (b.count > limit) throw new HttpError(429, 'rate_limited', 'Too many requests', { retryAfter: Math.ceil((b.reset - now) / 1000) });
}

export function str(value, { max = 64, min = 0, field = 'value' } = {}) {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_input', `${field} must be text`);
  const v = value.trim();
  if (v.length < min || v.length > max) throw new HttpError(400, 'invalid_input', `${field} length`);
  return v;
}
