import crypto from 'node:crypto';
import { db, now } from './db.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export { sha };

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
export function verifyPassword(pw, stored) {
  const [s, h] = stored.split(':');
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const ref = Buffer.from(h, 'hex');
  return ref.length === calc.length && crypto.timingSafeEqual(calc, ref);
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 30 * 864e5).toISOString();
  db.prepare('INSERT INTO sessions(hash,user_id,expires) VALUES(?,?,?)').run(sha(token), userId, expires);
  return { token, expires };
}
export function userFromToken(token) {
  if (!token) return null;
  const row = db.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.expires>?'
  ).get(sha(token), now());
  return row || null;
}
export function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE hash=?').run(sha(token));
}

// Limitador sencillo en memoria: n peticiones por ventana y clave.
const hits = new Map();
export function rateLimit(key, max = 10, windowMs = 60_000) {
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  return arr.length <= max;
}
