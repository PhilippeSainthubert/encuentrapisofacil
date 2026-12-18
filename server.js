import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, now } from './lib/db.js';
import { hashPassword, verifyPassword, createSession, userFromToken, destroySession, rateLimit, sha } from './lib/auth.js';
import { seal, open, remove } from './lib/vault.js';
import { matches, coverage, CONTRACTS } from './lib/matching.js';
import { buildMessage, sendLink } from './lib/message.js';
import { extractListings, htmlToText, isGmailForwardConfirmation } from './lib/extract.js';
import { personalize } from './lib/personalize.js';
import { startOutboxWorker } from './lib/notify.js';
import { llmEnabled, llmConfig } from './lib/llm.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const PROD = process.env.NODE_ENV === 'production';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const INBOUND_DOMAIN = process.env.INBOUND_DOMAIN || null;
const newInboundToken = () => crypto.randomBytes(12).toString('hex');
function inboundOf(u) {
  let t = u.inbound_token;
  if (!t) { t = newInboundToken(); db.prepare('UPDATE users SET inbound_token=? WHERE id=?').run(t, u.id); }
  return { email: INBOUND_DOMAIN ? `t_${t}@${INBOUND_DOMAIN}` : null, url: `${BASE_URL}/api/inbound/${t}`, last: u.inbound_last ? JSON.parse(u.inbound_last) : null };
}
const MAX_DOC = 8 * 1024 * 1024;
const DOC_KINDS = ['dni', 'contrato_trabajo', 'nomina', 'renta', 'referencia', 'aval', 'otro'];
const MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
const STATUSES = ['pendiente', 'aprobado', 'enviado', 'contestado', 'visita', 'descartado'];

// ---------- utilidades ----------
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg) => new HttpError(400, msg);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const b2i = (v) => (v == null || v === '' ? null : v ? 1 : 0);
const i2b = (v) => (v == null ? null : !!v);
const str = (v, max, req = false) => {
  const s = v == null ? '' : String(v).trim();
  if (req && !s) throw bad('Falta un campo obligatorio');
  if (s.length > max) throw bad('Texto demasiado largo');
  return s || null;
};
const num = (v, min, max, req = false) => {
  if (v == null || v === '') { if (req) throw bad('Falta un número obligatorio'); return null; }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`Número fuera de rango (${min}–${max})`);
  return n;
};
const date = (v) => {
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw bad('Fecha no válida');
  return v;
};
const emailOk = (e) => /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/.test(e) && e.length <= 160;

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Archivo demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit = 64 * 1024) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Se espera JSON');
  const raw = await readBody(req, limit);
  try { return JSON.parse(raw.toString() || '{}'); } catch { throw bad('JSON no válido'); }
}
function cookies(req) {
  const out = {};
  for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1)); }
  return out;
}
const ipOf = (req) => req.socket.remoteAddress || '';
const sec = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};
const CSP_APP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
function json(res, code, obj, extra = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...sec, ...extra });
  res.end(JSON.stringify(obj));
}
function html(res, code, body, extra = {}) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP_APP, ...sec, ...extra });
  res.end(body);
}
function setSessionCookie(res, token, expires) {
  const c = `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Expires=${new Date(expires).toUTCString()}${PROD ? '; Secure' : ''}`;
  return { 'Set-Cookie': c };
}

// ---------- modelo ----------
const profileOf = (uid) => db.prepare('SELECT * FROM profiles WHERE user_id=?').get(uid) || null;
const prefsOf = (uid) => { const r = db.prepare('SELECT json FROM prefs WHERE user_id=?').get(uid); return r ? JSON.parse(r.json) : {}; };
const publicProfile = (p) => p && ({ people: p.people, income: p.income, contract: p.contract, pets: i2b(p.pets), pets_desc: p.pets_desc, smoker: i2b(p.smoker), move_in: p.move_in, stay_months: p.stay_months });
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, phone: u.phone, state: u.state });
const listingOut = (l) => ({ ...l, furnished: i2b(l.furnished), elevator: i2b(l.elevator), pets_ok: i2b(l.pets_ok) });

function docStatus(d) {
  const expired = d.expires && d.expires < now();
  return { id: d.id, kind: d.kind, filename: d.filename, mime: d.mime, size: d.size, uploaded: d.uploaded, expires: d.expires, stale: !!expired };
}
function profileComplete(p) {
  return !!(p && p.people && p.income && p.contract && p.move_in && p.stay_months);
}

function queueAlert(user, listing) {
  const prefs = prefsOf(user.id);
  const channel = prefs.channel === 'email' ? 'email' : 'whatsapp';
  const body = `Nuevo piso que encaja: ${listing.title || listing.barrio} · ${listing.price} €/mes. Revisa y aprueba el mensaje en ${BASE_URL}/app#pisos`;
  db.prepare('INSERT INTO outbox(user_id,channel,subject,body,created) VALUES(?,?,?,?,?)').run(user.id, channel, 'Piso nuevo que encaja', body, now());
  console.log(`[alerta:${channel}] → ${user.email}: ${body}`);
}

// Entrada de anuncios. Detecta duplicados entre portales por huella y avisa a quien encaje.
const cleanUrl = (u) => u.replace(/[?#].*$/, '');
function ingestListing(raw, source = 'manual') {
  const price = num(raw.price, 100, 20000, true);
  const sqm = num(raw.sqm, 5, 1000);
  const rooms = num(raw.rooms, 0, 20);
  const barrio = str(raw.barrio, 80);
  const title = str(raw.title, 140);
  let url = str(raw.url, 500);
  if (url && !/^https?:\/\//i.test(url)) throw bad('El enlace debe empezar por http(s)://');
  if (url) url = cleanUrl(url);
  if (!barrio && !url && !title) throw bad('Falta el barrio, el título o el enlace');
  const fp = barrio && sqm
    ? sha([barrio.toLowerCase(), Math.round(price / 10), Math.round(sqm / 2), rooms ?? ''].join('|'))
    : sha(['u', url || '', (title || '').toLowerCase(), price].join('|'));
  const dupe = db.prepare('SELECT * FROM listings WHERE fingerprint=? OR (url IS NOT NULL AND url=?)').get(fp, url);
  if (dupe) return { listing: listingOut(dupe), duplicate: true, alerted: 0 };

  const r = db.prepare(`INSERT INTO listings(url,fingerprint,portal,title,barrio,price,sqm,rooms,floor,furnished,elevator,pets_ok,lang,contact_phone,contact_email,source,created)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    url, fp, str(raw.portal, 40), title, barrio, price, sqm, rooms, num(raw.floor, 0, 60),
    b2i(raw.furnished), b2i(raw.elevator), b2i(raw.pets_ok), raw.lang === 'en' ? 'en' : 'es',
    str(raw.contact_phone, 30), str(raw.contact_email, 160), source, now());
  const listing = db.prepare('SELECT * FROM listings WHERE id=?').get(r.lastInsertRowid);

  let alerted = 0;
  for (const user of db.prepare("SELECT * FROM users WHERE state='active'").all()) {
    const profile = profileOf(user.id);
    if (!profileComplete(profile)) continue;
    const prefs = prefsOf(user.id);
    if (!matches(listing, prefs, profile).ok) continue;
    const message = buildMessage({ user, profile, prefs, listing });
    const ins = db.prepare('INSERT OR IGNORE INTO applications(user_id,listing_id,status,message,created,updated) VALUES(?,?,?,?,?,?)')
      .run(user.id, listing.id, 'pendiente', message, now(), now());
    if (!ins.changes) continue;
    queueAlert(user, listing);
    personalizeLater(Number(ins.lastInsertRowid), { user, profile, listing, base: message });
    alerted++;
  }
  return { listing: listingOut(listing), duplicate: false, alerted };
}

// La alerta sale ya con la plantilla; el modelo mejora el texto después si el usuario no lo ha tocado.
const pendingPersonalize = new Set();
function personalizeLater(appId, { user, profile, listing, base }) {
  if (!llmEnabled()) return;
  const cov = coverage(profile.income, listing.price);
  const covStr = cov == null ? null : listing.lang === 'en' ? String(cov) : String(cov).replace('.', ',');
  const p = personalize({ base, listing, mustInclude: [covStr, user.phone || user.email] })
    .then((txt) => { if (txt) db.prepare("UPDATE applications SET message=?, updated=? WHERE id=? AND edited=0 AND status='pendiente'").run(txt, now(), appId); })
    .catch((e) => console.warn('[llm] personalización falló:', e.message))
    .finally(() => pendingPersonalize.delete(p));
  pendingPersonalize.add(p);
}
export const settle = () => Promise.all([...pendingPersonalize]);

async function ingestText(text, source) {
  const found = await extractListings(text);
  const results = [];
  for (const f of found) {
    try { results.push({ ok: true, ...ingestListing(f, source) }); }
    catch (e) { results.push({ ok: false, error: e.message, url: f.url || null }); }
  }
  return results;
}

// ---------- rutas de API ----------
const routes = [];
const route = (method, pattern, handler, { auth = true } = {}) => routes.push({ method, re: new RegExp('^' + pattern + '$'), handler, auth });

route('POST', '/api/signup', async (ctx) => {
  if (!rateLimit('signup:' + ctx.ip, 8)) throw new HttpError(429, 'Demasiados intentos');
  const b = await readJson(ctx.req);
  const email = str(b.email, 160, true).toLowerCase();
  if (!emailOk(email)) throw bad('Email no válido');
  if (typeof b.password !== 'string' || b.password.length < 10) throw bad('La contraseña necesita al menos 10 caracteres');
  if (!b.consent) throw bad('Hace falta aceptar el tratamiento de datos');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw bad('Ya existe una cuenta con ese email');
  const r = db.prepare('INSERT INTO users(email,name,phone,pass,created,inbound_token) VALUES(?,?,?,?,?,?)')
    .run(email, str(b.name, 80, true), str(b.phone, 30), hashPassword(b.password), now(), newInboundToken());
  const s = createSession(Number(r.lastInsertRowid));
  json(ctx.res, 201, { ok: true }, setSessionCookie(ctx.res, s.token, s.expires));
}, { auth: false });

route('POST', '/api/login', async (ctx) => {
  if (!rateLimit('login:' + ctx.ip, 10)) throw new HttpError(429, 'Demasiados intentos, espera un minuto');
  const b = await readJson(ctx.req);
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(b.email || '').toLowerCase());
  const ok = u && typeof b.password === 'string' && verifyPassword(b.password, u.pass);
  if (!ok) throw new HttpError(401, 'Email o contraseña incorrectos');
  const s = createSession(u.id);
  json(ctx.res, 200, { ok: true }, setSessionCookie(ctx.res, s.token, s.expires));
}, { auth: false });

route('POST', '/api/logout', async (ctx) => {
  destroySession(cookies(ctx.req).sid);
  json(ctx.res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
}, { auth: false });

route('GET', '/api/me', async (ctx) => {
  const u = ctx.user;
  const docs = db.prepare('SELECT * FROM docs WHERE user_id=?').all(u.id);
  json(ctx.res, 200, {
    user: publicUser(u), profile: publicProfile(profileOf(u.id)), prefs: prefsOf(u.id),
    profileComplete: profileComplete(profileOf(u.id)), staleDocs: docs.filter((d) => d.expires && d.expires < now()).length,
    contracts: CONTRACTS, inbound: inboundOf(u), llm: llmEnabled() ? llmConfig().model : null,
  });
});

route('PUT', '/api/profile', async (ctx) => {
  const b = await readJson(ctx.req);
  const name = str(b.name, 80, true);
  const phone = str(b.phone, 30);
  const contract = b.contract ? String(b.contract) : null;
  if (contract && !CONTRACTS[contract]) throw bad('Situación laboral no válida');
  db.prepare('UPDATE users SET name=?, phone=? WHERE id=?').run(name, phone, ctx.user.id);
  db.prepare(`INSERT INTO profiles(user_id,people,income,contract,pets,pets_desc,smoker,move_in,stay_months) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET people=excluded.people,income=excluded.income,contract=excluded.contract,pets=excluded.pets,
    pets_desc=excluded.pets_desc,smoker=excluded.smoker,move_in=excluded.move_in,stay_months=excluded.stay_months`)
    .run(ctx.user.id, num(b.people, 1, 10), num(b.income, 0, 100000), contract, b2i(b.pets), b.pets ? str(b.pets_desc, 80) : null,
      b2i(b.smoker), date(b.move_in), num(b.stay_months, 1, 120));
  json(ctx.res, 200, { ok: true });
});

route('PUT', '/api/prefs', async (ctx) => {
  const b = await readJson(ctx.req);
  const barrios = Array.isArray(b.barrios) ? b.barrios.map((x) => str(x, 60)).filter(Boolean).slice(0, 40) : [];
  const prefs = {
    barrios, max_price: num(b.max_price, 100, 20000), min_sqm: num(b.min_sqm, 5, 1000), min_rooms: num(b.min_rooms, 0, 20),
    no_ground: !!b.no_ground, elevator: !!b.elevator, furnished: ['any', 'yes', 'no'].includes(b.furnished) ? b.furnished : 'any',
    visit_slots: str(b.visit_slots, 200), channel: b.channel === 'email' ? 'email' : 'whatsapp',
  };
  db.prepare('INSERT INTO prefs(user_id,json) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET json=excluded.json').run(ctx.user.id, JSON.stringify(prefs));
  json(ctx.res, 200, { ok: true });
});

// Interruptor: pausa o "ya tengo piso" paran las alertas y descartan lo pendiente.
route('PUT', '/api/state', async (ctx) => {
  const b = await readJson(ctx.req);
  if (!['active', 'paused', 'housed'].includes(b.state)) throw bad('Estado no válido');
  db.prepare('UPDATE users SET state=? WHERE id=?').run(b.state, ctx.user.id);
  if (b.state !== 'active') {
    db.prepare("UPDATE applications SET status='descartado', updated=? WHERE user_id=? AND status IN ('pendiente','aprobado')").run(now(), ctx.user.id);
  }
  json(ctx.res, 200, { ok: true, state: b.state });
});

route('DELETE', '/api/me', async (ctx) => {
  for (const d of db.prepare('SELECT file FROM docs WHERE user_id=?').all(ctx.user.id)) remove(d.file);
  db.prepare('DELETE FROM users WHERE id=?').run(ctx.user.id);
  json(ctx.res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
});

// --- bóveda ---
route('GET', '/api/docs', async (ctx) => {
  json(ctx.res, 200, { docs: db.prepare('SELECT * FROM docs WHERE user_id=? ORDER BY uploaded DESC').all(ctx.user.id).map(docStatus) });
});
route('POST', '/api/docs', async (ctx) => {
  const b = await readJson(ctx.req, Math.ceil(MAX_DOC * 1.4));
  if (!DOC_KINDS.includes(b.kind)) throw bad('Tipo de documento no válido');
  if (!MIMES.includes(b.mime)) throw bad('Solo PDF, JPG o PNG');
  const buf = Buffer.from(String(b.data || ''), 'base64');
  if (!buf.length) throw bad('Archivo vacío');
  if (buf.length > MAX_DOC) throw new HttpError(413, 'Máximo 8 MB por archivo');
  const magic = { 'application/pdf': '%PDF', 'image/png': '\x89PNG', 'image/jpeg': '\xff\xd8\xff' }[b.mime];
  if (buf.subarray(0, magic.length).toString('latin1') !== magic) throw bad('El contenido no coincide con el tipo de archivo');
  const { file, iv, tag } = seal(buf);
  const expires = b.kind === 'nomina' ? new Date(Date.now() + 90 * 864e5).toISOString() : null;
  const filename = (str(b.filename, 120, true)).replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_');
  const r = db.prepare('INSERT INTO docs(user_id,kind,filename,mime,size,file,iv,tag,uploaded,expires) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(ctx.user.id, b.kind, filename, b.mime, buf.length, file, iv, tag, now(), expires);
  json(ctx.res, 201, { ok: true, id: Number(r.lastInsertRowid) });
});
route('GET', '/api/docs/(\\d+)/download', async (ctx, id) => {
  const d = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(id, ctx.user.id);
  if (!d) throw new HttpError(404, 'No existe');
  sendDoc(ctx.res, d);
});
route('DELETE', '/api/docs/(\\d+)', async (ctx, id) => {
  const d = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(id, ctx.user.id);
  if (!d) throw new HttpError(404, 'No existe');
  remove(d.file);
  db.prepare('DELETE FROM docs WHERE id=?').run(d.id);
  json(ctx.res, 200, { ok: true });
});
function sendDoc(res, d) {
  const buf = open(d);
  res.writeHead(200, { 'Content-Type': d.mime, 'Content-Length': buf.length, 'Content-Disposition': `attachment; filename="${encodeURIComponent(d.filename)}"`, 'Cache-Control': 'no-store', ...sec });
  res.end(buf);
}

// --- dossier ---
route('GET', '/api/dossiers', async (ctx) => {
  const rows = db.prepare('SELECT * FROM dossiers WHERE user_id=? ORDER BY created DESC').all(ctx.user.id).map((d) => ({
    id: d.id, label: d.label, include_docs: !!d.include_docs, expires: d.expires, revoked: !!d.revoked, created: d.created,
    active: !d.revoked && d.expires > now(),
    access: db.prepare('SELECT at, what FROM dossier_access WHERE dossier_id=? ORDER BY at DESC LIMIT 50').all(d.id),
  }));
  json(ctx.res, 200, { dossiers: rows });
});
route('POST', '/api/dossiers', async (ctx) => {
  const b = await readJson(ctx.req);
  if (!profileComplete(profileOf(ctx.user.id))) throw bad('Completa tu perfil antes de crear un dossier');
  const days = num(b.days ?? 7, 1, 30);
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO dossiers(user_id,token_hash,label,include_docs,expires,created) VALUES(?,?,?,?,?,?)')
    .run(ctx.user.id, sha(token), str(b.label, 80), b.include_docs ? 1 : 0, new Date(Date.now() + days * 864e5).toISOString(), now());
  json(ctx.res, 201, { ok: true, url: `${BASE_URL}/d/${token}` });
});
route('DELETE', '/api/dossiers/(\\d+)', async (ctx, id) => {
  const r = db.prepare('UPDATE dossiers SET revoked=1 WHERE id=? AND user_id=?').run(id, ctx.user.id);
  if (!r.changes) throw new HttpError(404, 'No existe');
  json(ctx.res, 200, { ok: true });
});

// --- anuncios y postulaciones ---
route('POST', '/api/listings', async (ctx) => {
  const b = await readJson(ctx.req);
  json(ctx.res, 201, ingestListing(b));
});
route('GET', '/api/listings', async (ctx) => {
  const profile = profileOf(ctx.user.id); const prefs = prefsOf(ctx.user.id);
  const rows = db.prepare('SELECT * FROM listings ORDER BY created DESC LIMIT 100').all().map((l) => {
    const m = matches(l, prefs, profile);
    return { ...listingOut(l), match: m.ok, reasons: m.reasons, flags: m.flags, coverage: coverage(profile?.income, l.price) };
  });
  json(ctx.res, 200, { listings: rows });
});
route('GET', '/api/applications', async (ctx) => {
  const rows = db.prepare(`SELECT a.*, l.title, l.barrio, l.price, l.url, l.portal FROM applications a JOIN listings l ON l.id=a.listing_id
    WHERE a.user_id=? ORDER BY a.created DESC`).all(ctx.user.id);
  json(ctx.res, 200, { applications: rows });
});
// Genera una postulación a mano para un anuncio que no encajó del todo.
route('POST', '/api/applications', async (ctx) => {
  const b = await readJson(ctx.req);
  const listing = db.prepare('SELECT * FROM listings WHERE id=?').get(num(b.listing_id, 1, 1e12, true));
  if (!listing) throw new HttpError(404, 'Anuncio no encontrado');
  const profile = profileOf(ctx.user.id);
  if (!profileComplete(profile)) throw bad('Completa tu perfil primero');
  const message = buildMessage({ user: ctx.user, profile, prefs: prefsOf(ctx.user.id), listing });
  db.prepare('INSERT OR IGNORE INTO applications(user_id,listing_id,status,message,created,updated) VALUES(?,?,?,?,?,?)').run(ctx.user.id, listing.id, 'pendiente', message, now(), now());
  json(ctx.res, 201, { ok: true });
});
const ownApp = (ctx, id) => {
  const a = db.prepare('SELECT * FROM applications WHERE id=? AND user_id=?').get(id, ctx.user.id);
  if (!a) throw new HttpError(404, 'No existe');
  return a;
};
route('PUT', '/api/applications/(\\d+)', async (ctx, id) => {
  const a = ownApp(ctx, id); const b = await readJson(ctx.req);
  const message = b.message != null ? str(b.message, 3000, true) : a.message;
  const status = b.status != null ? (STATUSES.includes(b.status) ? b.status : (() => { throw bad('Estado no válido'); })()) : a.status;
  db.prepare('UPDATE applications SET message=?, status=?, notes=?, edited=?, updated=? WHERE id=?')
    .run(message, status, b.notes != null ? str(b.notes, 500) : a.notes, b.message != null && message !== a.message ? 1 : a.edited, now(), a.id);
  json(ctx.res, 200, { ok: true });
});
// "Aprobar con un toque": devuelve el enlace que abre WhatsApp o el correo con el texto escrito. Pulsa enviar el usuario.
route('POST', '/api/applications/(\\d+)/approve', async (ctx, id) => {
  const a = ownApp(ctx, id);
  if (ctx.user.state !== 'active') throw bad('Tu búsqueda está en pausa');
  const listing = db.prepare('SELECT * FROM listings WHERE id=?').get(a.listing_id);
  db.prepare("UPDATE applications SET status='aprobado', updated=? WHERE id=? AND status='pendiente'").run(now(), a.id);
  const channel = prefsOf(ctx.user.id).channel;
  const link = sendLink({ listing, message: a.message, channel });
  const kind = !link ? null : link.startsWith('https://wa.me/') ? 'whatsapp' : link.startsWith('mailto:') ? 'email' : 'portal';
  json(ctx.res, 200, { ok: true, link, kind, message: a.message });
});

// Pegar un anuncio o un email de alerta: se extraen los anuncios del texto, sin descargar nada del portal.
route('POST', '/api/listings/paste', async (ctx) => {
  const b = await readJson(ctx.req, 1024 * 1024);
  const text = str(b.text, 500000, true);
  json(ctx.res, 200, { results: await ingestText(/<[a-z][\s\S]*>/i.test(text) ? htmlToText(text) : text, 'paste') });
});

// Emails de alerta reenviados. Acepta JSON (Postmark, Cloudflare Email Workers, etc.) o texto plano.
// La ruta lleva el token del usuario; también vale /api/inbound con el destinatario t_<token>@INBOUND_DOMAIN.
async function inbound(ctx, token) {
  const ct = ctx.req.headers['content-type'] || '';
  let subject = '', text = '', html = '', to = '';
  if (ct.startsWith('application/json')) {
    const b = await readJson(ctx.req, 3 * 1024 * 1024);
    subject = String(b.subject || b.Subject || '');
    text = String(b.text || b.TextBody || b.plain || b['body-plain'] || '');
    html = String(b.html || b.HtmlBody || b['body-html'] || '');
    to = String(b.to || b.To || b.recipient || b.OriginalRecipient || '');
  } else {
    text = (await readBody(ctx.req, 3 * 1024 * 1024)).toString('utf8');
  }
  if (!token) token = (to.match(/t_([a-f0-9]{24})@/i) || [])[1];
  const user = token && db.prepare('SELECT * FROM users WHERE inbound_token=?').get(String(token).toLowerCase());
  if (!user) throw new HttpError(404, 'Destino desconocido');
  if (!rateLimit('in:' + user.id, 60)) throw new HttpError(429, 'Demasiados emails');
  const body = (text || '') + '\n' + (html ? htmlToText(html) : '');
  if (isGmailForwardConfirmation(subject, body)) {
    db.prepare('UPDATE users SET inbound_last=? WHERE id=?').run(JSON.stringify({ at: now(), kind: 'gmail', subject: subject.slice(0, 200), snippet: body.slice(0, 1500) }), user.id);
    return json(ctx.res, 200, { ok: true, kind: 'gmail-confirmation' });
  }
  const results = await ingestText(body, 'email');
  const ok = results.filter((r) => r.ok).length;
  db.prepare('UPDATE users SET inbound_last=? WHERE id=?').run(JSON.stringify({ at: now(), kind: 'alert', subject: subject.slice(0, 200), found: results.length, ok, snippet: ok ? null : body.slice(0, 800) }), user.id);
  json(ctx.res, 200, { ok: true, results });
}
route('POST', '/api/inbound/([a-f0-9]{24})', (ctx, t) => inbound(ctx, t), { auth: false });
route('POST', '/api/inbound', (ctx) => inbound(ctx, null), { auth: false });

// --- lista de espera (pública) ---
route('POST', '/api/waitlist', async (ctx) => {
  if (!rateLimit('wl:' + ctx.ip, 6)) throw new HttpError(429, 'Demasiados intentos');
  const b = await readJson(ctx.req);
  const email = str(b.email, 160, true).toLowerCase();
  if (!emailOk(email)) throw bad('Email no válido');
  const data = { nombre: str(b.nombre, 80), telefono: str(b.telefono, 30), presupuesto: str(b.presupuesto, 30), busca: str(b.busca, 40), ciudad: str(b.ciudad, 30) };
  db.prepare('INSERT OR REPLACE INTO waitlist(email,json,created) VALUES(?,?,?)').run(email, JSON.stringify(data), now());
  json(ctx.res, 201, { ok: true }, { 'Access-Control-Allow-Origin': '*' });
}, { auth: false });

// ---------- página pública del dossier ----------
function dossierPage(res, token, extra) {
  const d = db.prepare('SELECT * FROM dossiers WHERE token_hash=?').get(sha(token));
  if (!d || d.revoked || d.expires < now()) {
    return html(res, 404, '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Enlace caducado</title><body style="font-family:system-ui;padding:3rem;text-align:center"><h1>Este enlace ha caducado o se ha retirado</h1><p>Pide uno nuevo a quien te lo envió.</p></body>');
  }
  return extra(d);
}
function logAccess(req, dossierId, what) {
  db.prepare('INSERT INTO dossier_access(dossier_id,at,what,ip_hash,ua) VALUES(?,?,?,?,?)').run(dossierId, now(), what, sha(ipOf(req)).slice(0, 16), String(req.headers['user-agent'] || '').slice(0, 120));
}
function serveDossier(req, res, token) {
  dossierPage(res, token, (d) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(d.user_id);
    const p = profileOf(u.id);
    logAccess(req, d.id, 'vista');
    const docs = d.include_docs ? db.prepare('SELECT * FROM docs WHERE user_id=? ORDER BY kind').all(u.id) : [];
    const row = (k, v) => v == null || v === '' ? '' : `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`;
    const body = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Dossier de ${esc(u.name)}</title>
<style>body{font-family:system-ui,sans-serif;background:#faf7f2;color:#1d2433;margin:0;padding:24px}main{max-width:640px;margin:0 auto;background:#fff;border:1px solid #e6dfd3;border-radius:14px;padding:28px}
h1{margin:0 0 4px}small{color:#5b6475}table{width:100%;border-collapse:collapse;margin:18px 0}th{text-align:left;color:#5b6475;font-weight:600;padding:8px 0;width:48%;border-bottom:1px solid #eee}td{padding:8px 0;border-bottom:1px solid #eee}
a.doc{display:block;padding:10px 14px;border:1px solid #e6dfd3;border-radius:10px;margin:8px 0;text-decoration:none;color:inherit}.warn{color:#b3411f}</style></head><body><main>
<h1>${esc(u.name)}</h1><small>Dossier de inquilino · válido hasta ${esc(d.expires.slice(0, 10))}</small>
<table>${row('Personas que vivirían', p?.people)}${row('Ingresos netos al mes', p?.income != null ? p.income + ' €' : null)}${row('Situación laboral', CONTRACTS[p?.contract])}
${row('Mascotas', p ? (p.pets ? 'Sí' + (p.pets_desc ? ' (' + p.pets_desc + ')' : '') : 'No') : null)}${row('Fumador', p ? (p.smoker ? 'Sí' : 'No') : null)}
${row('Entrada prevista', p?.move_in)}${row('Estancia', p?.stay_months ? p.stay_months + ' meses o más' : null)}${row('Contacto', [u.phone, u.email].filter(Boolean).join(' · '))}</table>
${d.include_docs ? `<h2>Documentación</h2>${docs.map((x) => `<a class="doc" href="/d/${esc(token)}/doc/${x.id}">${esc(x.kind.replace('_', ' '))} · ${esc(x.filename)}${x.expires && x.expires < now() ? ' <span class="warn">(puede estar desactualizado)</span>' : ''}</a>`).join('') || '<p>Sin documentos.</p>'}
<small>El acceso a cada documento queda registrado.</small>` : '<p><small>La documentación se comparte con permiso del inquilino cuando la visita está acordada.</small></p>'}
</main></body></html>`;
    html(res, 200, body);
  });
}
function serveDossierDoc(req, res, token, id) {
  dossierPage(res, token, (d) => {
    if (!d.include_docs) throw new HttpError(403, 'Este enlace no incluye documentos');
    const doc = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(id, d.user_id);
    if (!doc) throw new HttpError(404, 'No existe');
    logAccess(req, d.id, `documento:${doc.kind}`);
    sendDoc(res, doc);
  });
}

// ---------- estáticos ----------
const STATIC = {
  '/': ['landing/index.html', 'text/html; charset=utf-8', false],
  '/proyecto': ['landing/proyecto.html', 'text/html; charset=utf-8', false],
  '/app': ['public/app.html', 'text/html; charset=utf-8', true],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8', true],
};

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  try {
    if (req.method === 'OPTIONS' && p === '/api/waitlist') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' });
      return res.end();
    }
    if (req.method === 'GET' && STATIC[p]) {
      const [f, type, csp] = STATIC[p];
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...sec, ...(csp ? { 'Content-Security-Policy': CSP_APP } : {}) });
      return res.end(fs.readFileSync(path.join(ROOT, f)));
    }
    let m;
    if (req.method === 'GET' && (m = p.match(/^\/d\/([\w-]{20,})$/))) return serveDossier(req, res, m[1]);
    if (req.method === 'GET' && (m = p.match(/^\/d\/([\w-]{20,})\/doc\/(\d+)$/))) return serveDossierDoc(req, res, m[1], m[2]);

    for (const r of routes) {
      if (r.method !== req.method) continue;
      const mm = p.match(r.re);
      if (!mm) continue;
      const ctx = { req, res, ip: ipOf(req), user: null };
      if (r.auth) {
        ctx.user = userFromToken(cookies(req).sid);
        if (!ctx.user) throw new HttpError(401, 'Inicia sesión');
      }
      return await r.handler(ctx, ...mm.slice(1));
    }
    json(res, 404, { error: 'No encontrado' });
  } catch (e) {
    if (e instanceof HttpError) return json(res, e.code, { error: e.message });
    console.error(e);
    json(res, 500, { error: 'Error interno' });
  }
});

export { server, ingestListing };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => {
    console.log(`Encuentra Piso Fácil en ${BASE_URL}  (app: ${BASE_URL}/app)`);
    console.log(llmEnabled() ? `Modelo: ${llmConfig().model} en ${llmConfig().base}` : 'Sin modelo de lenguaje: plantillas y reglas.');
  });
  startOutboxWorker();
}
