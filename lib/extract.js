// Extrae anuncios de texto que el usuario ya tiene: emails de alerta del portal reenviados
// o el texto de un anuncio pegado. Nunca descarga páginas de los portales.
import { llmEnabled, chat, parseJsonLoose } from './llm.js';

const PORTALS = [
  ['idealista', /https?:\/\/(?:www\.)?idealista\.com\/(?:[a-z]{2}\/)?inmueble\/(\d+)\/?/gi],
  ['fotocasa', /https?:\/\/(?:www\.)?fotocasa\.es\/[^\s"'<>]*?\/(\d{6,})\/d\b/gi],
  ['habitaclia', /https?:\/\/(?:www\.)?habitaclia\.com\/[^\s"'<>]*?-i(\d{6,})\.htm/gi],
];

export function htmlToText(html) {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>/gi, ' $1 ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|td|li|h\d|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&euro;/g, '€').replace(/&sup2;/g, '²').replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

// Los enlaces de los emails suelen ir dentro de redirecciones con la URL codificada.
function decodeUrls(s) {
  return s.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
}

const toNum = (s) => Number(String(s).replace(/[.\s]/g, '').replace(',', '.'));
const digitsOnly = (s) => String(s).replace(/(\d)[.\s](?=\d{3}\b)/g, '$1');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function parseFields(text) {
  const t = text;
  const out = {};
  const price = [...t.matchAll(/(\d{1,3}(?:[.\s]\d{3})+|\d{3,5})(?:,\d{1,2})?\s*(?:€|eur\b|euros)/gi)]
    .map((m) => toNum(m[1])).find((n) => n >= 100 && n <= 20000);
  if (price) out.price = price;
  const sqm = t.match(/(\d{1,4})\s*m(?:²|2)(?![0-9a-z])/i); if (sqm) out.sqm = Number(sqm[1]);
  const rooms = t.match(/(\d{1,2})\s*(?:hab\b\.?|habs?\.|habitaci(?:o|ó)n(?:es)?|dormitorios?|bedrooms?)/i);
  if (rooms) out.rooms = Number(rooms[1]);
  if (/\bbajo\b|planta baja|ground floor/i.test(t)) out.floor = 0;
  else { const f = t.match(/planta\s+(\d{1,2})|(\d{1,2})\s*[ªº]\s*planta|(\d{1,2})(?:st|nd|rd|th) floor/i); if (f) out.floor = Number(f[1] || f[2] || f[3]); }
  if (/sin ascensor|no elevator|without lift/i.test(t)) out.elevator = false; else if (/con ascensor|ascensor\b|elevator|lift\b/i.test(t)) out.elevator = true;
  if (/sin amueblar|unfurnished|sin muebles/i.test(t)) out.furnished = false; else if (/amueblado|furnished/i.test(t)) out.furnished = true;
  if (/no se admiten mascotas|no admite mascotas|no pets/i.test(t)) out.pets_ok = false; else if (/admite mascotas|se admiten mascotas|pets allowed|pet friendly/i.test(t)) out.pets_ok = true;
  const title = t.split('\n').map((l) => l.trim()).find((l) => /\b(piso|ático|atico|apartamento|estudio|dúplex|duplex|casa|loft|flat|apartment)\b/i.test(l) && l.length < 160);
  if (title) out.title = title.replace(/https?:\/\/\S+/g, '').trim().slice(0, 140);
  out.lang = /\b(the|bedrooms?|flat|apartment|rent)\b/i.test(t) && !/\b(piso|alquiler|habitaciones)\b/i.test(t) ? 'en' : 'es';
  return out;
}

// Divide un texto en candidatos: uno por URL de portal; si no hay URLs, el texto entero es un anuncio.
export function splitCandidates(rawText) {
  const text = decodeUrls(rawText);
  const hits = [];
  for (const [portal, re] of PORTALS) {
    for (const m of text.matchAll(re)) hits.push({ portal, id: m[1], url: m[0].replace(/\/$/, '') + (portal === 'idealista' ? '/' : ''), index: m.index, end: m.index + m[0].length });
  }
  hits.sort((a, b) => a.index - b.index);
  const seen = new Set();
  const uniq = hits.filter((h) => { const k = h.portal + h.id; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!uniq.length) {
    const any = text.match(/https?:\/\/[^\s"'<>]+/);
    return [{ portal: null, url: any ? any[0] : null, window: text.slice(0, 4000) }];
  }
  return uniq.map((h, i) => {
    const prevEnd = i ? uniq[i - 1].end : 0;
    const nextStart = i < uniq.length - 1 ? uniq[i + 1].index : text.length;
    const after = text.slice(h.end, Math.min(nextStart, h.end + 900));
    const before = text.slice(Math.max(prevEnd, h.index - 900), h.index);
    const window = /€|eur/i.test(after) ? after : before + '\n' + after;
    return { portal: h.portal, url: h.url, window: window.replace(/https?:\/\/\S+/g, ' ').trim() };
  });
}

// El modelo solo rellena huecos y todo lo que diga tiene que aparecer en el texto. Si no, se descarta.
export function grounded(fields, window) {
  const w = norm(digitsOnly(window));
  const out = {};
  for (const k of ['price', 'sqm', 'rooms']) {
    const v = Number(fields?.[k]);
    if (Number.isFinite(v) && v > 0 && w.includes(String(v))) out[k] = v;
  }
  if (fields?.barrio && typeof fields.barrio === 'string' && fields.barrio.length < 60 && w.includes(norm(fields.barrio))) out.barrio = fields.barrio.trim();
  if (fields?.title && typeof fields.title === 'string') out.title = fields.title.trim().slice(0, 140);
  return out;
}

async function llmFill(window) {
  const content = await chat([
    { role: 'system', content: 'Extraes datos de anuncios de alquiler. Responde solo JSON con las claves: title, barrio, price, sqm, rooms. Usa null si el dato no aparece literalmente en el texto. No inventes nada. barrio es el barrio o zona tal como aparece, sin la ciudad.' },
    { role: 'user', content: window.slice(0, 3000) },
  ], { json: true, maxTokens: 200 });
  return grounded(parseJsonLoose(content), window);
}

export async function extractListings(rawText, { useLlm = llmEnabled() } = {}) {
  const out = [];
  for (const c of splitCandidates(rawText).slice(0, 40)) {
    const f = parseFields(c.window);
    if (useLlm && (!f.price || !f.barrio || !f.title)) {
      try { const g = await llmFill(c.window); for (const k of Object.keys(g)) if (f[k] == null) f[k] = g[k]; } catch (e) { console.warn('[llm] extracción falló:', e.message); }
    }
    out.push({ ...f, url: c.url, portal: c.portal });
  }
  return out;
}

export function isGmailForwardConfirmation(subject, text) {
  return /forwarding confirmation|confirmación de reenvío|confirmacion de reenvio/i.test(subject || '') || /mail-settings\.google\.com\/mail\/vf-/i.test(text || '');
}
