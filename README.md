# Encuentra Piso Fácil (MVP, lado inquilino)

Sin dependencias: Node ≥ 22.13 (SQLite integrado).

    npm start        # http://localhost:3000  (landing)  ·  /app (la aplicación)
    npm test         # 8 pruebas de extremo a extremo

Variables: `PORT`, `BASE_URL` (para los enlaces de dossier), `DATA_DIR`, `VAULT_KEY` (64 hex; si falta se genera `data/vault.key`), `NODE_ENV=production` (cookie Secure).

## Qué hay
- Perfil del inquilino, preferencias y filtros (solo criterios del piso y del presupuesto).
- Bóveda: AES-256-GCM por archivo, validación de contenido, nóminas marcadas como desactualizadas a los 90 días.
- Dossier: enlace con token (se guarda solo el hash), caduca, se puede retirar, registra accesos; los documentos solo van si el enlace los incluye.
- Anuncios: alta manual, detección de duplicados entre portales, alertas a quien encaja (`outbox` + log).
- Mensaje personalizado (plantilla es/en, sin documentos), "aprobar con un toque" que abre WhatsApp/email con el texto escrito: el usuario pulsa enviar.
- Panel de postulaciones, pausa y "ya tengo piso", borrado de cuenta (RGPD).

## Qué falta (consciente)
- Vigilancia automática de portales: pendiente de la revisión legal de condiciones de uso. Punto de entrada: `ingestListing()` en `server.js`.
- Envío real de alertas: hoy se escriben en la tabla `outbox`. Falta WhatsApp Business API y email con dominio propio.
- Mensaje con LLM (hoy plantilla), Postgres en la UE, HTTPS y copias de seguridad cifradas para producción.
