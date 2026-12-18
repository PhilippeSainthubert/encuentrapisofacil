// Entrega de alertas desde la tabla outbox. Canales oficiales solamente:
// email con Resend (RESEND_API_KEY, EMAIL_FROM) y WhatsApp Business Cloud API
// (WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE con una variable de cuerpo).
// Sin credenciales, la alerta queda como 'skipped' y solo se ve en el log y en la app.
import { db, now } from './db.js';

const emailOn = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
const waOn = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID && process.env.WHATSAPP_TEMPLATE);

async function sendEmail(to, subject, text) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error('email ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

async function sendWhatsApp(phone, text) {
  const to = String(phone || '').replace(/[^\d]/g, '');
  if (!to) throw new Error('sin teléfono');
  const r = await fetch(`https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.WHATSAPP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to, type: 'template',
      template: { name: process.env.WHATSAPP_TEMPLATE, language: { code: process.env.WHATSAPP_LANG || 'es' }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.slice(0, 900) }] }] },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error('whatsapp ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

export async function processOutbox() {
  const rows = db.prepare("SELECT o.*, u.email, u.phone FROM outbox o JOIN users u ON u.id=o.user_id WHERE o.status='pending' AND o.attempts<5 ORDER BY o.id LIMIT 25").all();
  for (const o of rows) {
    try {
      let used = null;
      if (o.channel === 'whatsapp' && waOn() && o.phone) { await sendWhatsApp(o.phone, o.body); used = 'whatsapp'; }
      else if (emailOn()) { await sendEmail(o.email, o.subject || 'Encuentra Piso Fácil', o.body); used = 'email'; }
      db.prepare('UPDATE outbox SET status=?, sent_at=?, attempts=attempts+1, error=NULL, channel=COALESCE(?,channel) WHERE id=?')
        .run(used ? 'sent' : 'skipped', now(), used, o.id);
    } catch (e) {
      db.prepare("UPDATE outbox SET attempts=attempts+1, error=?, status=CASE WHEN attempts+1>=5 THEN 'failed' ELSE 'pending' END WHERE id=?").run(String(e.message).slice(0, 300), o.id);
      console.warn('[outbox]', o.id, e.message);
    }
  }
  return rows.length;
}

export function startOutboxWorker(ms = 15000) {
  const tick = () => processOutbox().catch((e) => console.error('[outbox]', e));
  tick();
  return setInterval(tick, ms);
}
