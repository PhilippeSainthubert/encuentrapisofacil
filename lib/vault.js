import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './db.js';

const DIR = path.join(DATA, 'vault');
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });

function loadKey() {
  if (process.env.VAULT_KEY) {
    const k = Buffer.from(process.env.VAULT_KEY, 'hex');
    if (k.length !== 32) throw new Error('VAULT_KEY debe ser 32 bytes en hex (64 caracteres)');
    return k;
  }
  const f = path.join(DATA, 'vault.key');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
}
const KEY = loadKey();

export function seal(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(buf), c.final()]);
  const file = crypto.randomUUID();
  fs.writeFileSync(path.join(DIR, file), enc, { mode: 0o600 });
  return { file, iv, tag: c.getAuthTag() };
}

export function open({ file, iv, tag }) {
  const enc = fs.readFileSync(path.join(DIR, path.basename(file)));
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]);
}

export function remove(file) {
  fs.rmSync(path.join(DIR, path.basename(file)), { force: true });
}
