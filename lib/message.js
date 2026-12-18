import { CONTRACTS, coverage } from './matching.js';

const T = {
  es: {
    hi: 'Hola, buenas.',
    interest: (t) => `Me interesa el piso${t ? ` (${t})` : ''}.`,
    who: (n, people) => `Soy ${n} y viviríamos ${people === 1 ? '1 persona' : people + ' personas'}.`,
    income: (cov) => `Los ingresos netos cubren la renta ${String(cov).replace('.', ',')} veces`,
    contract: (c) => `situación: ${c}`,
    pets: (p, d) => (p ? `tenemos mascota${d ? ` (${d})` : ''}` : 'sin mascotas'),
    smoker: (s) => (s ? 'fumador' : 'no fumadores'),
    entry: (d) => `entrada prevista: ${d}`,
    stay: (m) => `estancia de ${m} meses o más`,
    slots: (s) => `Podría visitarlo ${s}.`,
    docs: 'Puedo enseñar la documentación en la visita o antes por un enlace privado si lo prefieres.',
    contact: (p, e) => `Contacto: ${[p, e].filter(Boolean).join(' · ')}.`,
    bye: 'Gracias, un saludo.',
  },
  en: {
    hi: 'Hello,',
    interest: (t) => `I am interested in the flat${t ? ` (${t})` : ''}.`,
    who: (n, people) => `I am ${n} and ${people === 1 ? 'one person' : people + ' people'} would live there.`,
    income: (cov) => `Our net income covers the rent ${cov} times`,
    contract: (c) => `status: ${c}`,
    pets: (p, d) => (p ? `we have a pet${d ? ` (${d})` : ''}` : 'no pets'),
    smoker: (s) => (s ? 'smoker' : 'non-smokers'),
    entry: (d) => `intended move-in: ${d}`,
    stay: (m) => `staying ${m} months or longer`,
    slots: (s) => `I could visit ${s}.`,
    docs: 'I can show the paperwork at the viewing, or earlier through a private link if you prefer.',
    contact: (p, e) => `Contact: ${[p, e].filter(Boolean).join(' · ')}.`,
    bye: 'Thank you, kind regards.',
  },
};

const CONTRACTS_EN = {
  indefinido: 'permanent contract', temporal: 'fixed-term contract', autonomo: 'self-employed',
  estudiante: 'student', otro: 'other',
};

// Primer mensaje: resumen con los datos duros. Nunca lleva documentos ni datos de origen.
export function buildMessage({ user, profile, prefs, listing }) {
  const l = listing.lang === 'en' ? 'en' : 'es';
  const t = T[l];
  const cov = coverage(profile?.income, listing.price);
  const facts = [];
  if (cov) facts.push(t.income(cov));
  if (profile?.contract) facts.push(t.contract((l === 'en' ? CONTRACTS_EN : CONTRACTS)[profile.contract] || profile.contract));
  if (profile) facts.push(t.pets(!!profile.pets, profile.pets_desc), t.smoker(!!profile.smoker));
  if (profile?.move_in) facts.push(t.entry(profile.move_in));
  if (profile?.stay_months) facts.push(t.stay(profile.stay_months));

  const parts = [
    `${t.hi} ${t.interest(listing.title)}`,
    t.who(user.name, profile?.people || 1),
    facts.length ? facts.join('; ') + '.' : '',
    prefs?.visit_slots ? t.slots(prefs.visit_slots) : '',
    t.docs,
    t.contact(user.phone, user.email),
    t.bye,
  ];
  return parts.filter(Boolean).join('\n');
}

// Enlace para que el usuario pulse enviar él mismo. No automatizamos la cuenta de WhatsApp ni del portal.
export function sendLink({ listing, message, channel }) {
  const phone = String(listing.contact_phone || '').replace(/[^\d]/g, '');
  if (channel !== 'email' && phone) return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  if (listing.contact_email) {
    return `mailto:${listing.contact_email}?subject=${encodeURIComponent(listing.title || 'Piso en alquiler')}&body=${encodeURIComponent(message)}`;
  }
  return listing.url || null;
}
