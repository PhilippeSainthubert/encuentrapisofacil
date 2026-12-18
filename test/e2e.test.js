import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epf-'));
process.env.DATA_DIR = tmp;
const { server } = await import('../server.js');
let base;
before(() => new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(method, url, body, cookie) {
  const r = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, headers: r.headers, data: ct.includes('json') ? await r.json() : await r.text(), raw: r };
}
async function signup(email, name) {
  const r = await call('POST', '/api/signup', { email, password: 'una-clave-larga-1', name, phone: '+34600111222', consent: true });
  assert.equal(r.status, 201);
  return r.headers.get('set-cookie').split(';')[0];
}
const PROFILE = { name: 'Ana', phone: '+34600111222', people: 2, income: 3600, contract: 'indefinido', move_in: '2027-01-01', stay_months: 24, smoker: false, pets: false };
const LISTING = { url: 'https://portal.example/1', portal: 'a', title: 'Piso luminoso', barrio: 'Gràcia', price: 1150, sqm: 62, rooms: 2, floor: 3, elevator: true, contact_phone: '+34 603 47 73 21', lang: 'es' };

let ana, bea;

test('registro exige contraseña larga y consentimiento', async () => {
  assert.equal((await call('POST', '/api/signup', { email: 'x@y.es', password: 'corta', name: 'X', consent: true })).status, 400);
  assert.equal((await call('POST', '/api/signup', { email: 'x@y.es', password: 'una-clave-larga-1', name: 'X' })).status, 400);
  assert.equal((await call('GET', '/api/me')).status, 401);
});

test('perfil, búsqueda y alerta con mensaje sin documentos', async () => {
  ana = await signup('ana@example.com', 'Ana');
  assert.equal((await call('PUT', '/api/profile', PROFILE, ana)).status, 200);
  await call('PUT', '/api/prefs', { barrios: ['gracia'], max_price: 1300, min_rooms: 2, no_ground: true, elevator: true, visit_slots: 'de 18:00 a 21:00', channel: 'whatsapp' }, ana);
  bea = await signup('bea@example.com', 'Bea');
  await call('PUT', '/api/profile', { ...PROFILE, name: 'Bea' }, bea);
  await call('PUT', '/api/prefs', { barrios: ['Sants'], max_price: 900 }, bea);

  const r = await call('POST', '/api/listings', LISTING, ana);
  assert.equal(r.status, 201);
  assert.equal(r.data.alerted, 1, 'solo Ana encaja (Bea busca Sants y 900 €)');

  const apps = (await call('GET', '/api/applications', null, ana)).data.applications;
  assert.equal(apps.length, 1);
  const m = apps[0].message;
  assert.match(m, /3,1 veces/);
  assert.match(m, /contrato indefinido/);
  assert.match(m, /de 18:00 a 21:00/);
  assert.doesNotMatch(m, /nacionalidad|origen|religi|dni|n[oó]mina/i, 'el primer mensaje no lleva documentos ni datos sensibles');
  assert.equal((await call('GET', '/api/applications', null, bea)).data.applications.length, 0);
});

test('anuncio duplicado de otro portal no vuelve a alertar', async () => {
  const r = await call('POST', '/api/listings', { ...LISTING, url: 'https://otro.example/99', portal: 'b', barrio: 'gràcia' }, ana);
  assert.equal(r.data.duplicate, true);
  assert.equal(r.data.alerted, 0);
});

test('aprobar devuelve enlace de WhatsApp y no envía nada solo', async () => {
  const id = (await call('GET', '/api/applications', null, ana)).data.applications[0].id;
  const r = await call('POST', `/api/applications/${id}/approve`, {}, ana);
  assert.match(r.data.link, /^https:\/\/wa\.me\/34603477321\?text=/);
  assert.equal((await call('GET', '/api/applications', null, ana)).data.applications[0].status, 'aprobado');
  assert.equal((await call('POST', `/api/applications/${id}/approve`, {}, bea)).status, 404, 'no se puede aprobar lo ajeno');
});

test('bóveda: cifrada en disco, valida contenido y aísla usuarios', async () => {
  const pdf = Buffer.from('%PDF-1.4 contenido-secreto-nomina');
  const up = await call('POST', '/api/docs', { kind: 'nomina', filename: 'nomina.pdf', mime: 'application/pdf', data: pdf.toString('base64') }, ana);
  assert.equal(up.status, 201);
  const vaultDir = path.join(tmp, 'vault');
  const files = fs.readdirSync(vaultDir);
  assert.equal(files.length, 1);
  assert.ok(!fs.readFileSync(path.join(vaultDir, files[0])).includes('contenido-secreto'), 'el archivo en disco no está en claro');
  const dl = await fetch(`${base}/api/docs/${up.data.id}/download`, { headers: { cookie: ana } });
  assert.equal(Buffer.from(await dl.arrayBuffer()).toString(), pdf.toString());
  assert.equal((await fetch(`${base}/api/docs/${up.data.id}/download`, { headers: { cookie: bea } })).status, 404);
  const fake = await call('POST', '/api/docs', { kind: 'dni', filename: 'x.pdf', mime: 'application/pdf', data: Buffer.from('MZ ejecutable').toString('base64') }, ana);
  assert.equal(fake.status, 400);
  assert.equal((await call('POST', '/api/docs', { kind: 'dni', filename: 'x.exe', mime: 'application/x-msdownload', data: 'QQ==' }, ana)).status, 400);
});

test('dossier: resumen público sin docs, con docs solo si se pide, registra accesos y se retira', async () => {
  const mk = await call('POST', '/api/dossiers', { label: 'Gràcia', days: 7, include_docs: false }, ana);
  const url = new URL(mk.data.url).pathname;
  const page = await call('GET', url);
  assert.equal(page.status, 200);
  assert.match(page.data, /Ana/);
  assert.match(page.data, /3600 €/);
  assert.match(page.headers.get('x-robots-tag') || page.data, /noindex/);
  const docId = (await call('GET', '/api/docs', null, ana)).data.docs[0].id;
  assert.equal((await call('GET', `${url}/doc/${docId}`)).status, 403, 'sin include_docs no hay descarga');

  const mk2 = await call('POST', '/api/dossiers', { label: 'Con docs', days: 3, include_docs: true }, ana);
  const url2 = new URL(mk2.data.url).pathname;
  assert.match((await call('GET', url2)).data, /nomina\.pdf/);
  assert.equal((await call('GET', `${url2}/doc/${docId}`)).status, 200);

  const list = (await call('GET', '/api/dossiers', null, ana)).data.dossiers;
  const withDocs = list.find((d) => d.label === 'Con docs');
  assert.ok(withDocs.access.some((a) => a.what.startsWith('documento:')), 'queda registro del acceso al documento');
  assert.equal((await call('DELETE', `/api/dossiers/${withDocs.id}`, null, ana)).status, 200);
  assert.equal((await call('GET', url2)).status, 404);
  assert.equal((await call('GET', '/d/' + 'x'.repeat(30))).status, 404);
});

test('"ya tengo piso" apaga alertas y descarta lo pendiente', async () => {
  await call('PUT', '/api/state', { state: 'housed' }, ana);
  const r = await call('POST', '/api/listings', { ...LISTING, url: 'https://portal.example/2', barrio: 'Gràcia', price: 1100, sqm: 70 }, bea);
  assert.equal(r.data.alerted, 0);
  const apps = (await call('GET', '/api/applications', null, ana)).data.applications;
  assert.ok(apps.every((a) => ['descartado', 'aprobado'].includes(a.status)), 'nada queda pendiente');
  assert.equal((await call('POST', `/api/applications/${apps[0].id}/approve`, {}, ana)).status, 400);
});

test('lista de espera pública y borrado de cuenta', async () => {
  assert.equal((await call('POST', '/api/waitlist', { email: 'w@example.com', nombre: 'W' })).status, 201);
  assert.equal((await call('POST', '/api/waitlist', { email: 'mal' })).status, 400);
  const before = fs.readdirSync(path.join(tmp, 'vault')).length;
  assert.equal((await call('DELETE', '/api/me', null, ana)).status, 200);
  assert.equal(fs.readdirSync(path.join(tmp, 'vault')).length, before - 1, 'se borran los archivos de la bóveda');
  assert.equal((await call('GET', '/api/me', null, ana)).status, 401);
});
