// Reescribe el mensaje de plantilla con un modelo abierto, sin perder ni añadir datos.
// Si la salida no pasa las comprobaciones, se queda la plantilla.
import { llmEnabled, chat } from './llm.js';

const FORBIDDEN = /nacionalidad|nationality|origen|origin|religi|pa[ií]s de|country of|\bdni\b|\bnie\b|pasaporte|passport|n[oó]mina|payslip|iban|cuenta bancaria/i;

export function validPersonalized(out, base, { mustInclude = [] } = {}) {
  if (!out || out.length < 60 || out.length > 1200) return false;
  if (FORBIDDEN.test(out) && !FORBIDDEN.test(base)) return false;
  return mustInclude.every((s) => !s || out.includes(s));
}

export async function personalize({ base, listing, mustInclude }) {
  if (!llmEnabled()) return null;
  const lang = listing.lang === 'en' ? 'inglés' : 'español';
  const out = await chat([
    { role: 'system', content: `Redactas el primer mensaje de un inquilino a quien anuncia un piso en alquiler. Escribe en ${lang}, tono cercano y educado, máximo 110 palabras, sin emojis ni saludos recargados. Conserva literalmente todos los datos del borrador (cifras, fechas, teléfono, email). No añadas datos que no estén en el borrador. No hables de nacionalidad, origen ni documentos concretos. Responde solo con el mensaje.` },
    { role: 'user', content: `Anuncio: ${listing.title || listing.barrio || 'piso en alquiler'}\n\nBorrador:\n${base}` },
  ], { maxTokens: 350 });
  return validPersonalized(out, base, { mustInclude }) ? out : null;
}
