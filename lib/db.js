import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA = process.env.DATA_DIR || path.resolve('data');
fs.mkdirSync(DATA, { recursive: true });
export const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA, 'app.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, phone TEXT,
  pass TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'active', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profiles(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  people INTEGER, income REAL, contract TEXT, pets INTEGER, pets_desc TEXT, smoker INTEGER,
  move_in TEXT, stay_months INTEGER);
CREATE TABLE IF NOT EXISTS prefs(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS docs(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  file TEXT NOT NULL, iv BLOB NOT NULL, tag BLOB NOT NULL, uploaded TEXT NOT NULL, expires TEXT);
CREATE TABLE IF NOT EXISTS dossiers(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL, label TEXT, include_docs INTEGER NOT NULL DEFAULT 0,
  expires TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dossier_access(
  id INTEGER PRIMARY KEY, dossier_id INTEGER NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
  at TEXT NOT NULL, what TEXT NOT NULL, ip_hash TEXT, ua TEXT);
CREATE TABLE IF NOT EXISTS listings(
  id INTEGER PRIMARY KEY, url TEXT UNIQUE, fingerprint TEXT UNIQUE NOT NULL, portal TEXT, title TEXT,
  barrio TEXT, price REAL NOT NULL, sqm REAL, rooms INTEGER, floor INTEGER,
  furnished INTEGER, elevator INTEGER, pets_ok INTEGER, lang TEXT NOT NULL DEFAULT 'es',
  contact_phone TEXT, contact_email TEXT, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS applications(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendiente', message TEXT NOT NULL, notes TEXT,
  created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(user_id, listing_id));
CREATE TABLE IF NOT EXISTS outbox(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL, subject TEXT, body TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS waitlist(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, json TEXT NOT NULL, created TEXT NOT NULL);
`);

export const now = () => new Date().toISOString();

// Migraciones aditivas.
const addCol = (t, c, def) => {
  const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((x) => x.name);
  if (!cols.includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
};
addCol('users', 'inbound_token', 'TEXT');
addCol('users', 'inbound_last', 'TEXT');
addCol('outbox', 'status', "TEXT NOT NULL DEFAULT 'pending'");
addCol('outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
addCol('outbox', 'sent_at', 'TEXT');
addCol('outbox', 'error', 'TEXT');
addCol('applications', 'edited', 'INTEGER NOT NULL DEFAULT 0');
addCol('listings', 'source', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_inbound ON users(inbound_token)');
