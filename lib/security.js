import { randomBytes, createHash, createHmac, timingSafeEqual, randomInt } from 'node:crypto';
import { config, isProd } from './config.js';

export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');

// Cryptographically secure float in [0, 1). All spins are rolled on the server with this.
export function secureRandom() {
  return randomInt(0, 2 ** 48 - 1) / (2 ** 48 - 1);
}

function hmac(data) {
  if (!config.sessionSecret || (isProd && config.sessionSecret.length < 32)) throw new Error('SESSION_SECRET must be set (at least 32 characters)');
  return createHmac('sha256', config.sessionSecret).update(data).digest('base64url');
}

// Short-lived signed values (OAuth state). Not encrypted: never put secrets inside.
export function signValue(payload, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlSeconds * 1000 })).toString('base64url');
  return `${body}.${hmac(body)}`;
}

export function verifyValue(signed) {
  if (typeof signed !== 'string' || !signed.includes('.')) return null;
  const [body, mac] = signed.split('.');
  const expected = hmac(body);
  const a = Buffer.from(mac || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function roomCode(length = 6) {
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  return out;
}
