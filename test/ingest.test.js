// Extracción de anuncios, emails reenviados y modelo de lenguaje (con un servidor falso compatible con OpenAI).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epf-'));
process.env.DATA_DIR = tmp;

// Servidor LLM falso: responde según lo que se le pide y a veces "alucina".
let llmMode = 'good';
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const body = JSON.parse(b);
    const sys = body.messages[0].content;
    let content;
    if (sys.startsWith('Extraes')) content = llmMode === 'good'
      ? '<think>busco el barrio</think>{"title":"Piso en Sants","barrio":"Sants","price":999,"sqm":null,"rooms":null}'
      : '{"barrio":"Pedralbes","price":450}';
    else content = llmMode === 'good'
      ? body.messages[1].content.split('Borrador:\n')[1].replace('Hola, buenas.', 'Hola,')
      : 'Hola, soy de nacionalidad X y te mando mi DNI.';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});

const { extractListings, splitCandidates, parseFields, htmlToText, grounded } = await import('../lib/extract.js');
const { server, settle } = await import('../server.js');
let base;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fake.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const call = async (method, url, body, cookie, ct = 'application/json') => {
  const r = await fetch(base + url, { method, headers: { ...(body != null ? { 'Content-Type': ct } : {}), ...(cookie ? { cookie } : {}) }, body: body == null ? undefined : ct === 'application/json' ? JSON.stringify(body) : body });
  return { status: r.status, headers: r.headers, data: await r.json().catch(() => null) };
};

// Email de alerta sintético con la forma habitual: enlace de seguimiento con la URL codificada.
const ALERT_HTML = `<html><body>
<h2>Nuevos pisos para tu búsqueda</h2>
<table><tr><td><a href="https://click.example/track?u=https%3A%2F%2Fwww.idealista.com%2Finmueble%2F111111%2F%3Fxts%3D1">Piso en calle de Verdi, Vila de Gràcia, Barcelona</a></td></tr>
<tr><td>1.150 &euro;/mes · 2 hab. · 62 m&sup2; · Planta 3ª exterior con ascensor</td></tr></table>
<table><tr><td><a href="https://www.idealista.com/inmueble/222222/">Ático en Poblenou</a></td></tr>
<tr><td>1.900 €/mes · 3 hab. · 90 m² · bajo</td></tr></table>
</body></html>`;

test('extrae dos anuncios de un email de alerta sin modelo', async () => {
  const list = await extractListings(htmlToText(ALERT_HTML), { useLlm: false });
  assert.equal(list.length, 2);
  assert.equal(list[0].url, 'https://www.idealista.com/inmueble/111111/');
  assert.equal(list[0].price, 1150); assert.equal(list[0].rooms, 2); assert.equal(list[0].sqm, 62);
  assert.equal(list[0].floor, 3); assert.equal(list[0].elevator, true);
  assert.match(list[0].title, /Gràcia/);
  assert.equal(list[1].price, 1900); assert.equal(list[1].floor, 0);
});

test('anuncio pegado sin URL de portal', () => {
  const [c] = splitCandidates('Alquiler de piso en Sants\n850 € al mes, 1 habitación, 45 m2, amueblado, no se admiten mascotas');
  const f = parseFields(c.window);
  assert.deepEqual([f.price, f.rooms, f.sqm, f.furnished, f.pets_ok], [850, 1, 45, true, false]);
});

test('lo que dice el modelo solo cuenta si aparece en el texto', () => {
  const w = 'Piso en Sants, 999 € al mes';
  assert.deepEqual(grounded({ barrio: 'Sants', price: 999, sqm: 70 }, w), { barrio: 'Sants', price: 999 });
  assert.deepEqual(grounded({ barrio: 'Pedralbes', price: 450 }, w), {});
});

let ana;
test('email reenviado crea anuncios y alerta; confirmación de Gmail queda visible', async () => {
  const r = await call('POST', '/api/signup', { email: 'ana@example.com', password: 'una-clave-larga-1', name: 'Ana', phone: '+34600111222', consent: true });
  ana = r.headers.get('set-cookie').split(';')[0];
  await call('PUT', '/api/profile', { name: 'Ana', phone: '+34600111222', people: 2, income: 3600, contract: 'indefinido', move_in: '2027-01-01', stay_months: 24 }, ana);
  await call('PUT', '/api/prefs', { barrios: ['Gràcia'], max_price: 1300 }, ana);
  const me = (await call('GET', '/api/me', null, ana)).data;
  const token = me.inbound.url.split('/').pop();

  const gm = await call('POST', '/api/inbound/' + token, { subject: '(#123) Confirmación de reenvío de Gmail', text: 'Código de confirmación: 98765 https://mail-settings.google.com/mail/vf-abc' });
  assert.equal(gm.data.kind, 'gmail-confirmation');
  assert.match((await call('GET', '/api/me', null, ana)).data.inbound.last.snippet, /98765/);

  const res = await call('POST', '/api/inbound', { to: `t_${token}@alertas.example`, subject: 'Nuevos pisos', html: ALERT_HTML });
  assert.equal(res.status, 200);
  assert.equal(res.data.results.filter((x) => x.ok).length, 2);
  const apps = (await call('GET', '/api/applications', null, ana)).data.applications;
  assert.equal(apps.length, 1, 'solo el de Gràcia por debajo de 1.300 €');
  assert.equal((await call('POST', '/api/inbound/' + 'f'.repeat(24), 'x', null, 'text/plain')).status, 404);
});

test('aprobar un anuncio de portal sin contacto devuelve el mensaje para copiar', async () => {
  const id = (await call('GET', '/api/applications', null, ana)).data.applications[0].id;
  const r = await call('POST', `/api/applications/${id}/approve`, {}, ana);
  assert.equal(r.data.kind, 'portal');
  assert.equal(r.data.link, 'https://www.idealista.com/inmueble/111111/');
  assert.match(r.data.message, /3,1 veces/);
});

test('con modelo: rellena huecos, quita <think> y descarta alucinaciones y mensajes inseguros', async () => {
  process.env.LLM_BASE_URL = `http://127.0.0.1:${fake.address().port}/v1`;
  process.env.LLM_MODEL = 'deepseek-r1:8b';
  llmMode = 'good';
  await call('PUT', '/api/prefs', { barrios: ['Sants'], max_price: 1300 }, ana);
  const p1 = await call('POST', '/api/listings/paste', { text: 'Alquilo piso luminoso en Sants por 999 € al mes, 2 habitaciones. Tel 600000000' }, ana);
  assert.equal(p1.data.results[0].listing.barrio, 'Sants');
  await settle();
  let app = (await call('GET', '/api/applications', null, ana)).data.applications.find((a) => a.barrio === 'Sants');
  assert.match(app.message, /^Hola, Me interesa/);

  llmMode = 'bad';
  const p2 = await call('POST', '/api/listings/paste', { text: 'Piso exterior en Sants-Badal, 1.050 € al mes, 3 habitaciones, 75 m2' }, ana);
  assert.equal(p2.data.results[0].listing.barrio, null, 'Pedralbes no aparece en el texto: se descarta');
  await settle();
  app = (await call('GET', '/api/applications', null, ana)).data.applications.find((a) => a.price === 1050);
  assert.match(app.message, /^Hola, buenas\./, 'el mensaje inseguro se descarta y queda la plantilla');
  assert.doesNotMatch(app.message, /nacionalidad|DNI/);
});
