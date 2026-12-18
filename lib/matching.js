// Reglas de encaje entre un anuncio y las preferencias de un usuario.
// Solo criterios del piso y del presupuesto. Ningún dato sobre origen,
// nacionalidad, religión u orientación, ni en filtros ni en mensajes (Ley 15/2022).

export const CONTRACTS = {
  indefinido: 'contrato indefinido',
  temporal: 'contrato temporal',
  autonomo: 'autónomo',
  estudiante: 'estudiante',
  otro: 'otra situación laboral',
};

export function coverage(income, price) {
  if (!income || !price) return null;
  return Math.round((income / price) * 10) / 10;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

// Devuelve { ok, reasons[], flags[] }. flags = datos que el anuncio no trae.
export function matches(listing, prefs, profile) {
  const reasons = [];
  const flags = [];
  const p = prefs || {};

  if (p.max_price && listing.price > p.max_price) reasons.push(`precio ${listing.price} € > máximo ${p.max_price} €`);
  if (p.min_sqm && listing.sqm != null && listing.sqm < p.min_sqm) reasons.push(`${listing.sqm} m² < ${p.min_sqm} m²`);
  if (p.min_rooms && listing.rooms != null && listing.rooms < p.min_rooms) reasons.push(`${listing.rooms} hab < ${p.min_rooms}`);
  if (p.barrios?.length) {
    const wanted = p.barrios.map(norm).filter(Boolean);
    const place = norm(listing.barrio);
    const title = norm(listing.title);
    const hit = wanted.some((w) => (place && (place.includes(w) || w.includes(place))) || (!place && title.includes(w)));
    if (!hit) reasons.push(`barrio ${listing.barrio || 'desconocido'} fuera de la lista`);
  }
  if (p.no_ground && listing.floor === 0) reasons.push('es un bajo');
  if (p.furnished === 'yes' && listing.furnished === 0) reasons.push('sin amueblar');
  if (p.furnished === 'no' && listing.furnished === 1) reasons.push('amueblado');
  if (p.elevator && listing.elevator === 0) reasons.push('sin ascensor');
  if (profile?.pets && listing.pets_ok === 0) reasons.push('no admite mascotas');

  if (p.elevator && listing.elevator == null) flags.push('ascensor sin confirmar');
  if (profile?.pets && listing.pets_ok == null) flags.push('mascotas sin confirmar');
  if (p.no_ground && listing.floor == null) flags.push('planta sin confirmar');
  if (p.furnished && p.furnished !== 'any' && listing.furnished == null) flags.push('amueblado sin confirmar');

  return { ok: reasons.length === 0, reasons, flags };
}
