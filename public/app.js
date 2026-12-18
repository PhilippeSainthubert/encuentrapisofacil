const $root = document.getElementById('root');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KINDS = { dni: 'DNI o NIE', contrato_trabajo: 'Contrato de trabajo', nomina: 'Nómina', renta: 'Declaración de la renta', referencia: 'Referencia del casero anterior', aval: 'Aval o seguro de impago', otro: 'Otro' };
const STATUS = { pendiente: 'Por aprobar', aprobado: 'Aprobado', enviado: 'Enviado', contestado: 'Contestado', visita: 'Visita', descartado: 'Descartado' };
const state = { me: null, tab: (location.hash.slice(1) || 'perfil') };

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Error'); e.status = r.status; throw e; }
  return data;
}
function toast(t, err) {
  const el = document.createElement('div'); el.className = 'toast' + (err ? ' err' : ''); el.textContent = t;
  document.body.appendChild(el); setTimeout(() => el.remove(), 3200);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e.status === 401) { state.me = null; return boot(); } toast(e.message, true); } };
const val = (id) => document.getElementById(id)?.value ?? '';
const chk = (id) => !!document.getElementById(id)?.checked;
const on = (id, ev, fn) => document.getElementById(id)?.addEventListener(ev, guard(fn));

// ---------- acceso ----------
function viewAuth(mode = 'login') {
  const su = mode === 'signup';
  $root.innerHTML = `<div class="wrap"><div class="auth card">
    <div class="logo" style="font-size:1.3rem;margin-bottom:6px">Encuentra<span>PisoFácil</span></div>
    <p class="sub">${su ? 'Crea tu cuenta para montar tu perfil y tu dossier.' : 'Entra para ver tus alertas y tu dossier.'}</p>
    <div class="grid">
      ${su ? '<div class="full"><label for="name">Nombre</label><input id="name" autocomplete="name"></div><div class="full"><label for="phone">WhatsApp</label><input id="phone" type="tel" autocomplete="tel"></div>' : ''}
      <div class="full"><label for="email">Email</label><input id="email" type="email" autocomplete="email"></div>
      <div class="full"><label for="pw">Contraseña${su ? ' (mín. 10 caracteres)' : ''}</label><input id="pw" type="password" autocomplete="${su ? 'new-password' : 'current-password'}"></div>
      ${su ? '<label class="chk full"><input type="checkbox" id="consent"> Acepto que guarden mis datos para prestar el servicio. Puedo borrarlos cuando quiera.</label>' : ''}
      <div class="full row space"><button class="btn" id="go">${su ? 'Crear cuenta' : 'Entrar'}</button><button class="link" id="sw">${su ? 'Ya tengo cuenta' : 'Crear cuenta'}</button></div>
    </div></div></div>`;
  on('go', 'click', async () => {
    const b = { email: val('email'), password: val('pw') };
    if (su) Object.assign(b, { name: val('name'), phone: val('phone'), consent: chk('consent') });
    await api('POST', su ? '/api/signup' : '/api/login', b);
    await boot();
  });
  document.getElementById('sw').onclick = () => viewAuth(su ? 'login' : 'signup');
}

// ---------- marco ----------
const TABS = [['perfil', 'Perfil'], ['docs', 'Documentos'], ['busqueda', 'Búsqueda'], ['pisos', 'Pisos'], ['dossier', 'Dossier']];
async function render() {
  const m = state.me;
  const stBanner = m.user.state === 'housed' ? '<div class="banner off"><b>Marcado como “ya tengo piso”.</b> Las alertas están apagadas. <button class="link" id="reactivate">Volver a buscar</button></div>'
    : m.user.state === 'paused' ? '<div class="banner off"><b>Búsqueda en pausa.</b> No te llegan alertas. <button class="link" id="reactivate">Reanudar</button></div>' : '';
  $root.innerHTML = `<header><div class="wrap"><div class="logo">Encuentra<span>PisoFácil</span></div>
    <nav>${TABS.map(([k, n]) => `<button data-t="${k}" class="${state.tab === k ? 'on' : ''}">${n}</button>`).join('')}</nav>
    <div class="row"><span class="muted">${esc(m.user.name)}</span><button class="link" id="out">Salir</button></div></div></header>
    <main><div class="wrap">${stBanner}<div id="view"></div></div></main>`;
  document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => { state.tab = b.dataset.t; location.hash = state.tab; render(); }));
  document.getElementById('out').onclick = guard(async () => { await api('POST', '/api/logout'); state.me = null; viewAuth(); });
  on('reactivate', 'click', async () => { await api('PUT', '/api/state', { state: 'active' }); await boot(); });
  const v = { perfil: viewPerfil, docs: viewDocs, busqueda: viewBusqueda, pisos: viewPisos, dossier: viewDossier }[state.tab] || viewPerfil;
  await guard(v)();
}

// ---------- perfil ----------
async function viewPerfil() {
  const { user, profile: p = {}, profileComplete } = state.me; const pr = p || {};
  document.getElementById('view').innerHTML = `<h1>Tu perfil</h1><p class="sub">Son justo los datos que el propietario mira primero. Con esto se redacta tu primer mensaje.</p>
    ${profileComplete ? '' : '<div class="banner">Completa personas, ingresos, situación laboral, entrada y estancia para activar las alertas y crear tu dossier.</div>'}
    <div class="card"><div class="grid">
      <div><label for="f_name">Nombre</label><input id="f_name" value="${esc(user.name)}"></div>
      <div><label for="f_phone">WhatsApp</label><input id="f_phone" type="tel" value="${esc(user.phone)}"></div>
      <div><label for="f_people">Personas que vivirían</label><input id="f_people" type="number" min="1" max="10" value="${esc(pr.people)}"></div>
      <div><label for="f_income">Ingresos netos al mes (€, todos juntos)</label><input id="f_income" type="number" min="0" value="${esc(pr.income)}"></div>
      <div><label for="f_contract">Situación laboral</label><select id="f_contract"><option value="">Elige…</option>${Object.entries(state.me.contracts).map(([k, n]) => `<option value="${k}" ${pr.contract === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div><label for="f_move">Fecha de entrada</label><input id="f_move" type="date" value="${esc(pr.move_in)}"></div>
      <div><label for="f_stay">Meses que quieres quedarte</label><input id="f_stay" type="number" min="1" max="120" value="${esc(pr.stay_months)}"></div>
      <div class="row" style="align-self:end;gap:20px"><label class="chk"><input type="checkbox" id="f_smoker" ${pr.smoker ? 'checked' : ''}> Fumador</label><label class="chk"><input type="checkbox" id="f_pets" ${pr.pets ? 'checked' : ''}> Mascotas</label></div>
      <div class="full" id="petsRow" ${pr.pets ? '' : 'hidden'}><label for="f_pd">¿Qué mascota?</label><input id="f_pd" value="${esc(pr.pets_desc)}" placeholder="Un gato, un perro pequeño…"></div>
    </div><div class="row" style="margin-top:16px"><button class="btn" id="save">Guardar perfil</button></div></div>
    <h2>Tu cuenta</h2><div class="card row space"><div><b>Estado de la búsqueda</b><div class="muted">Pausa las alertas o márcalo cuando ya tengas piso. Lo pendiente se descarta.</div></div>
      <div class="row"><button class="btn sec sm" id="pause">Pausar</button><button class="btn sec sm" id="housed">Ya tengo piso</button></div></div>
    <div class="card row space"><div><b>Borrar mi cuenta</b><div class="muted">Elimina tu perfil, tus documentos y tus dossiers de forma definitiva.</div></div><button class="btn danger sm" id="del">Borrar todo</button></div>`;
  document.getElementById('f_pets').onchange = (e) => (document.getElementById('petsRow').hidden = !e.target.checked);
  on('save', 'click', async () => {
    await api('PUT', '/api/profile', { name: val('f_name'), phone: val('f_phone'), people: val('f_people'), income: val('f_income'), contract: val('f_contract'), move_in: val('f_move'), stay_months: val('f_stay'), smoker: chk('f_smoker'), pets: chk('f_pets'), pets_desc: val('f_pd') });
    toast('Perfil guardado'); await boot(true);
  });
  on('pause', 'click', async () => { await api('PUT', '/api/state', { state: 'paused' }); await boot(); });
  on('housed', 'click', async () => { if (confirm('¿Seguro? Se apagan las alertas y se descarta lo pendiente.')) { await api('PUT', '/api/state', { state: 'housed' }); await boot(); } });
  on('del', 'click', async () => { if (confirm('Se borrará todo de forma definitiva. ¿Continuar?')) { await api('DELETE', '/api/me'); state.me = null; viewAuth(); } });
}

// ---------- documentos ----------
const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB');
async function viewDocs() {
  const { docs } = await api('GET', '/api/docs');
  document.getElementById('view').innerHTML = `<h1>Tus documentos</h1><p class="sub">Se guardan cifrados. No salen en el primer mensaje: solo los verá quien tú decidas, con un enlace que caduca.</p>
    ${docs.some((d) => d.stale) ? '<div class="banner"><b>Hay nóminas de hace más de 3 meses.</b> Sube las últimas para que tu dossier no parezca viejo.</div>' : ''}
    <div class="card"><div class="grid"><div><label for="d_kind">Tipo</label><select id="d_kind">${Object.entries(KINDS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
    <div><label for="d_file">Archivo (PDF, JPG o PNG, máx. 8 MB)</label><input id="d_file" type="file" accept="application/pdf,image/jpeg,image/png"></div></div>
    <div style="margin-top:14px"><button class="btn" id="up">Subir</button></div></div>
    ${docs.length ? docs.map((d) => `<div class="card row space"><div><b>${esc(KINDS[d.kind])}</b> ${d.stale ? '<span class="tag warn">Desactualizado</span>' : ''}<div class="muted">${esc(d.filename)} · ${fmtSize(d.size)} · subido ${esc(d.uploaded.slice(0, 10))}${d.expires ? ' · caduca ' + esc(d.expires.slice(0, 10)) : ''}</div></div>
      <div class="row"><a class="btn sec sm" href="/api/docs/${d.id}/download">Descargar</a><button class="btn danger sm" data-del="${d.id}">Borrar</button></div></div>`).join('') : '<p class="muted">Todavía no has subido nada.</p>'}`;
  on('up', 'click', async () => {
    const f = document.getElementById('d_file').files[0];
    if (!f) throw new Error('Elige un archivo');
    if (f.size > 8 * 1048576) throw new Error('Máximo 8 MB');
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
    await api('POST', '/api/docs', { kind: val('d_kind'), filename: f.name, mime: f.type, data });
    toast('Documento guardado'); await boot(true);
  });
  document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = guard(async () => { if (confirm('¿Borrar este documento?')) { await api('DELETE', '/api/docs/' + b.dataset.del); await boot(true); } })));
}

// ---------- búsqueda ----------
async function viewBusqueda() {
  const p = state.me.prefs || {}; const ib = state.me.inbound || {};
  document.getElementById('view').innerHTML = `<h1>Qué piso buscas</h1><p class="sub">Solo te avisamos de pisos que cumplen todo esto.</p>
    <div class="card"><div class="grid">
      <div class="full"><label for="p_barrios">Barrios (separados por comas; vacío = cualquiera)</label><input id="p_barrios" value="${esc((p.barrios || []).join(', '))}" placeholder="Gràcia, Poblenou, Sants"></div>
      <div><label for="p_price">Precio máximo con suministros (€/mes)</label><input id="p_price" type="number" value="${esc(p.max_price)}"></div>
      <div><label for="p_sqm">Metros mínimos</label><input id="p_sqm" type="number" value="${esc(p.min_sqm)}"></div>
      <div><label for="p_rooms">Habitaciones mínimas</label><input id="p_rooms" type="number" value="${esc(p.min_rooms)}"></div>
      <div><label for="p_furn">Amueblado</label><select id="p_furn">${[['any', 'Me da igual'], ['yes', 'Sí'], ['no', 'No']].map(([k, n]) => `<option value="${k}" ${p.furnished === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="row"><label class="chk"><input type="checkbox" id="p_ng" ${p.no_ground ? 'checked' : ''}> Nada de bajos</label><label class="chk"><input type="checkbox" id="p_el" ${p.elevator ? 'checked' : ''}> Con ascensor</label></div>
      <div><label for="p_ch">Dónde quieres las alertas</label><select id="p_ch"><option value="whatsapp" ${p.channel !== 'email' ? 'selected' : ''}>WhatsApp</option><option value="email" ${p.channel === 'email' ? 'selected' : ''}>Email</option></select></div>
      <div class="full"><label for="p_slots">Tus horas libres para visitar (salen en el mensaje)</label><input id="p_slots" value="${esc(p.visit_slots)}" placeholder="entre semana de 18:00 a 21:00 y sábados por la mañana"></div>
    </div><div style="margin-top:16px"><button class="btn" id="saveP">Guardar búsqueda</button></div></div>
    <p class="muted">Nivel de automatización actual: <b>aprobar con un toque</b>. El mensaje nunca sale sin que lo apruebes tú.</p>
    <h2>Recibir las alertas de Idealista y otros portales</h2>
    <div class="card">
      <p style="margin-top:0">1. Crea tu búsqueda en el portal y activa la alerta por email <b>inmediata</b>.<br>2. En tu correo, reenvía automáticamente esos emails a tu dirección personal:</p>
      ${ib.email ? `<div class="code">${esc(ib.email)}</div>` : `<div class="muted">Dirección de email aún no configurada en el servidor. Para pruebas o integraciones, la dirección web es:</div><div class="code">${esc(ib.url)}</div>`}
      <p class="muted">En Gmail: Configuración → Reenvío → Añadir dirección. El código de confirmación de Gmail aparecerá aquí abajo.</p>
      ${ib.last ? `<div class="muted"><b>Último email recibido</b> (${esc(ib.last.at.replace('T', ' ').slice(0, 16))}): ${esc(ib.last.subject || 'sin asunto')}${ib.last.kind === 'alert' ? ` · ${ib.last.ok} anuncio(s) leído(s) de ${ib.last.found}` : ''}</div>${ib.last.snippet ? `<div class="msgbox" style="margin-top:8px;max-height:200px;overflow:auto">${esc(ib.last.snippet)}</div>` : ''}` : '<div class="muted">Todavía no ha llegado ningún email.</div>'}
    </div>
    <p class="muted">${state.me.llm ? 'Modelo de lenguaje activo: ' + esc(state.me.llm) : 'Sin modelo de lenguaje: los mensajes salen de plantilla.'}</p>`;
  on('saveP', 'click', async () => {
    await api('PUT', '/api/prefs', { barrios: val('p_barrios').split(',').map((s) => s.trim()).filter(Boolean), max_price: val('p_price'), min_sqm: val('p_sqm'), min_rooms: val('p_rooms'), furnished: val('p_furn'), no_ground: chk('p_ng'), elevator: chk('p_el'), channel: val('p_ch'), visit_slots: val('p_slots') });
    toast('Búsqueda guardada'); await boot(true);
  });
}

// ---------- pisos y postulaciones ----------
async function viewPisos() {
  const [{ applications }, { listings }] = await Promise.all([api('GET', '/api/applications'), api('GET', '/api/listings')]);
  const mine = new Set(applications.map((a) => a.listing_id));
  const pend = applications.filter((a) => a.status === 'pendiente').length;
  document.getElementById('view').innerHTML = `<h1>Tus pisos</h1><p class="sub">${pend ? `Tienes <b>${pend}</b> por aprobar.` : 'Aquí aparecen los pisos que encajan, con el mensaje ya escrito.'}</p>
    <h2>Postulaciones</h2>
    ${applications.length ? applications.map((a) => `<div class="card" data-app="${a.id}">
      <div class="row space"><div><b>${esc(a.title || a.barrio)}</b> <span class="tag ${a.status === 'pendiente' ? 'warn' : a.status === 'visita' ? 'ok' : ''}">${STATUS[a.status]}</span>
      <div class="muted">${esc(a.barrio)} · ${esc(a.price)} €/mes${a.url ? ` · <a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">ver anuncio</a>` : ''}</div></div></div>
      ${a.status === 'pendiente' || a.status === 'aprobado' ? `<div style="margin-top:10px"><textarea data-msg="${a.id}">${esc(a.message)}</textarea></div>` : `<div class="msgbox" style="margin-top:10px">${esc(a.message)}</div>`}
      <div class="row" style="margin-top:10px">
        ${a.status === 'pendiente' ? `<button class="btn sm" data-ap="${a.id}">Aprobar y abrir</button>` : ''}
        ${a.status === 'aprobado' ? `<button class="btn sm" data-ap="${a.id}">Abrir de nuevo</button><button class="btn sec sm" data-st="${a.id}:enviado">Ya lo envié</button>` : ''}
        ${a.status === 'enviado' ? `<button class="btn sec sm" data-st="${a.id}:contestado">Me contestó</button>` : ''}
        ${['enviado', 'contestado'].includes(a.status) ? `<button class="btn sec sm" data-st="${a.id}:visita">Tengo visita</button>` : ''}
        ${a.status !== 'descartado' ? `<button class="btn danger sm" data-st="${a.id}:descartado">Descartar</button>` : ''}
      </div></div>`).join('') : '<p class="muted">Todavía no hay postulaciones.</p>'}
    <h2>Anuncios recientes</h2>
    ${listings.length ? listings.map((l) => `<div class="card row space"><div><b>${esc(l.title || l.barrio)}</b> ${l.match ? '<span class="tag ok">Encaja</span>' : '<span class="tag">No encaja</span>'}
      <div class="muted">${esc(l.barrio)} · ${esc(l.price)} €${l.sqm ? ' · ' + esc(l.sqm) + ' m²' : ''}${l.rooms != null ? ' · ' + esc(l.rooms) + ' hab' : ''}${l.coverage ? ' · tus ingresos cubren ' + esc(l.coverage) + '×' : ''}</div>
      ${l.reasons.length ? `<div class="muted">Motivo: ${esc(l.reasons.join('; '))}</div>` : ''}${l.flags.length ? `<div class="muted">Sin confirmar: ${esc(l.flags.join('; '))}</div>` : ''}</div>
      ${mine.has(l.id) ? '' : `<button class="btn sec sm" data-new="${l.id}">Preparar mensaje</button>`}</div>`).join('') : '<p class="muted">Aún no hay anuncios.</p>'}
    <h2>Pegar un anuncio o un email de alerta</h2>
    <p class="muted">Copia el texto de un anuncio que estés viendo, o un email de alerta del portal, y pégalo aquí. Sacamos precio, metros, habitaciones y enlace.</p>
    <div class="card"><textarea id="pasteT" placeholder="Pega aquí…"></textarea><div style="margin-top:12px"><button class="btn" id="pasteB">Leer anuncios</button></div></div>
    <h2>Añadir un anuncio a mano</h2>
    <p class="muted">Mientras no hay vigilancia automática de portales, pega aquí los datos de un anuncio. Si ya estaba (aunque venga de otro portal), lo detecta como duplicado.</p>
    <div class="card"><div class="grid">
      <div class="full"><label for="l_url">Enlace al anuncio</label><input id="l_url" type="url" placeholder="https://…"></div>
      <div><label for="l_title">Título</label><input id="l_title"></div><div><label for="l_barrio">Barrio</label><input id="l_barrio"></div>
      <div><label for="l_price">Precio (€/mes)</label><input id="l_price" type="number"></div><div><label for="l_sqm">m²</label><input id="l_sqm" type="number"></div>
      <div><label for="l_rooms">Habitaciones</label><input id="l_rooms" type="number"></div><div><label for="l_floor">Planta (0 = bajo)</label><input id="l_floor" type="number"></div>
      <div><label for="l_phone">WhatsApp del anunciante</label><input id="l_phone" type="tel" placeholder="+34…"></div><div><label for="l_email">Email del anunciante</label><input id="l_email" type="email"></div>
      <div><label for="l_lang">Idioma del anuncio</label><select id="l_lang"><option value="es">Español</option><option value="en">English</option></select></div>
      <div class="row"><label class="chk"><input type="checkbox" id="l_el"> Ascensor</label><label class="chk"><input type="checkbox" id="l_fu"> Amueblado</label><label class="chk"><input type="checkbox" id="l_pe"> Admite mascotas</label></div>
    </div><div style="margin-top:14px"><button class="btn" id="addL">Añadir</button></div></div>`;
  document.querySelectorAll('[data-ap]').forEach((b) => (b.onclick = guard(async () => {
    const id = b.dataset.ap; const ta = document.querySelector(`[data-msg="${id}"]`);
    if (ta) await api('PUT', '/api/applications/' + id, { message: ta.value });
    const r = await api('POST', `/api/applications/${id}/approve`);
    if (r.kind === 'portal' || !r.link) {
      try { await navigator.clipboard.writeText(r.message); toast('Mensaje copiado: pégalo en el formulario del anuncio'); } catch { toast('Copia el mensaje y pégalo en el anuncio'); }
    }
    if (r.link) window.open(r.link, '_blank', 'noopener');
    await viewPisos();
  })));
  document.querySelectorAll('[data-st]').forEach((b) => (b.onclick = guard(async () => { const [id, st] = b.dataset.st.split(':'); await api('PUT', '/api/applications/' + id, { status: st }); await viewPisos(); })));
  document.querySelectorAll('[data-new]').forEach((b) => (b.onclick = guard(async () => { await api('POST', '/api/applications', { listing_id: Number(b.dataset.new) }); await viewPisos(); })));
  on('pasteB', 'click', async () => {
    const { results } = await api('POST', '/api/listings/paste', { text: val('pasteT') });
    const ok = results.filter((r) => r.ok && !r.duplicate).length, dup = results.filter((r) => r.duplicate).length, bad = results.filter((r) => !r.ok);
    toast(`${ok} nuevo(s) · ${dup} repetido(s)${bad.length ? ' · ' + bad.length + ' sin datos suficientes' : ''}`, !ok && !dup);
    await viewPisos();
  });
  on('addL', 'click', async () => {
    const r = await api('POST', '/api/listings', { url: val('l_url'), title: val('l_title'), barrio: val('l_barrio'), price: val('l_price'), sqm: val('l_sqm'), rooms: val('l_rooms'), floor: val('l_floor'), contact_phone: val('l_phone'), contact_email: val('l_email'), lang: val('l_lang'), elevator: chk('l_el') || null, furnished: chk('l_fu') || null, pets_ok: chk('l_pe') || null });
    toast(r.duplicate ? 'Ya estaba (duplicado)' : `Anuncio añadido · ${r.alerted} aviso(s)`); await viewPisos();
  });
}

// ---------- dossier ----------
async function viewDossier() {
  const { dossiers } = await api('GET', '/api/dossiers');
  document.getElementById('view').innerHTML = `<h1>Tu dossier</h1><p class="sub">Una página privada con tu resumen. Cada enlace caduca y registra quién lo abre.</p>
    ${state.me.profileComplete ? '' : '<div class="banner">Completa tu perfil para poder crear un dossier.</div>'}
    <div class="card"><div class="grid">
      <div><label for="x_label">Para quién (solo lo ves tú)</label><input id="x_label" placeholder="Piso de Gràcia, Ana"></div>
      <div><label for="x_days">Caduca en</label><select id="x_days"><option value="3">3 días</option><option value="7" selected>7 días</option><option value="14">14 días</option><option value="30">30 días</option></select></div>
      <label class="chk full"><input type="checkbox" id="x_docs"> Incluir mis documentos (solo cuando la visita ya está hablada)</label>
    </div><div style="margin-top:14px"><button class="btn" id="mk" ${state.me.profileComplete ? '' : 'disabled'}>Crear enlace</button></div>
    <div id="newlink" style="margin-top:12px"></div></div>
    <h2>Enlaces creados</h2>
    ${dossiers.length ? dossiers.map((d) => `<div class="card"><div class="row space"><div><b>${esc(d.label || 'Sin etiqueta')}</b> ${d.active ? '<span class="tag ok">Activo</span>' : '<span class="tag">Inactivo</span>'} ${d.include_docs ? '<span class="tag warn">Con documentos</span>' : ''}
      <div class="muted">Caduca ${esc(d.expires.slice(0, 10))} · ${d.access.length} acceso(s)</div></div>${d.active ? `<button class="btn danger sm" data-rv="${d.id}">Retirar</button>` : ''}</div>
      ${d.access.length ? `<div class="muted" style="margin-top:8px">${d.access.slice(0, 6).map((a) => esc(a.at.replace('T', ' ').slice(0, 16)) + ' · ' + esc(a.what)).join('<br>')}</div>` : ''}</div>`).join('') : '<p class="muted">Todavía no has creado ninguno.</p>'}`;
  on('mk', 'click', async () => {
    const r = await api('POST', '/api/dossiers', { label: val('x_label'), days: val('x_days'), include_docs: chk('x_docs') });
    document.getElementById('newlink').innerHTML = `<div class="muted">Cópialo ahora: por seguridad no se vuelve a mostrar.</div><div class="code">${esc(r.url)}</div>`;
    try { await navigator.clipboard.writeText(r.url); toast('Enlace copiado'); } catch { /* sin permiso de portapapeles */ }
  });
  document.querySelectorAll('[data-rv]').forEach((b) => (b.onclick = guard(async () => { await api('DELETE', '/api/dossiers/' + b.dataset.rv); await viewDossier(); })));
}

async function boot(keepScroll) {
  try { state.me = await api('GET', '/api/me'); } catch { return viewAuth(); }
  const y = scrollY; await render(); if (keepScroll) scrollTo(0, y);
}
boot();
