# Encuentrapisofácil: documentación completa del proyecto

Actualizado: 19 de diciembre de 2026

## Qué es y qué queremos lograr

Encuentrapisofácil es un piloto automático para el inquilino que busca piso de alquiler en España: vigila los portales, avisa en minutos cuando sale un piso que encaja y deja listo un primer mensaje completo para el anunciante, con un dossier verificable y una bóveda cifrada de documentos.

El problema: en las ciudades tensionadas un buen anuncio recibe decenas de respuestas en la primera hora. Gana quien responde antes y con un mensaje completo (ingresos, plazo, situación laboral), no quien más vale. Hoy eso exige estar pegado al móvil todo el día.

**Objetivo:** que cualquier inquilino responda a un anuncio que encaja en menos de 5 minutos, con un mensaje que ya contesta lo que el propietario va a preguntar, y que el propietario vea a una persona solvente y organizada.

**De dónde viene:** del caso real de búsqueda de piso en Amposta 29, documentado en «Piloto automático para alquilar piso: del caso Amposta 29 a un producto».

**Quién es el cliente:** el inquilino. El propietario no paga ni instala nada: recibe un mensaje mejor y, si quiere, un enlace al dossier.

## Estado a 19 de diciembre de 2026

El MVP del lado del inquilino funciona y tiene 14 pruebas automáticas pasando. La landing y la página del proyecto están en línea; la aplicación completa todavía no está desplegada en ningún servidor.

| Área | Estado | Detalle |
| --- | --- | --- |
| Landing con lista de espera | Publicada | Sitio estático en Vercel. El formulario aún no guarda correos: falta un backend o un servicio de formularios |
| Página /proyecto | Publicada | Objetivo, fases, métricas, reglas y riesgos |
| Perfil y preferencias de búsqueda | Hecho | Zona, precio, habitaciones, plazo, situación laboral |
| Bóveda cifrada de documentos | Hecho | AES-256-GCM, PDF/JPG/PNG hasta 8 MB, nóminas marcadas como antiguas a los 90 días |
| Dossier compartible | Hecho | Enlace con caducidad, revocable, con registro de accesos |
| Detección de pisos duplicados entre portales | Hecho | Huella del anuncio |
| Mensaje al anunciante (es/en) | Hecho | Plantilla; opcionalmente personalizado con un modelo de lenguaje y validado |
| Entrada de anuncios sin scraping | Hecho | Correo reenviado, texto pegado, formulario manual |
| Avisos por correo y WhatsApp | Hecho, sin probar | Resend y WhatsApp Business Cloud API; necesitan credenciales |
| Modelos abiertos (DeepSeek, Ollama) | Hecho, sin probar con modelo real | DeepSeek sin saldo; Ollama probado en local y descartado por consumo de memoria |
| Despliegue de la aplicación completa | Pendiente | Requiere servidor con disco persistente; hay Dockerfile |
| Formato real de las alertas de Idealista | Sin verificar | El extractor solo se probó con un correo sintético |
| Nombre y correo definitivos | Pendiente | Hay un nombre provisional y un correo de ejemplo |

Landing: https://encuentrapisofacil-t9ne.vercel.app/

## Cómo funciona

El inquilino crea su perfil, sube sus documentos a la bóveda y define qué busca. Los anuncios entran por correo reenviado, texto pegado o formulario; la app detecta duplicados, puntúa el encaje, avisa y prepara el mensaje. El inquilino aprueba con un toque y pulsa enviar él mismo.

1. **Perfil y preferencias:** zona, precio máximo, habitaciones, fecha de entrada, situación laboral e ingresos. No hay ningún criterio de origen, nacionalidad ni similares.
2. **Bóveda:** cada archivo se cifra por separado con AES-256-GCM. Solo se aceptan PDF, JPG y PNG, validados por sus bytes iniciales.
3. **Entrada de anuncios:** el inquilino reenvía a su dirección personal el correo de alerta del portal (`/api/inbound/<token>`), pega el texto del anuncio o lo rellena a mano.
4. **Extracción:** con o sin modelo de lenguaje. Un dato del modelo solo cuenta si aparece literalmente en el texto original.
5. **Encaje y duplicados:** se compara con las preferencias y se detecta el mismo piso publicado en varios portales.
6. **Aviso:** a la bandeja de salida; de ahí por correo (Resend) o WhatsApp (plantilla de WhatsApp Business Cloud API).
7. **Mensaje:** plantilla en español o inglés, con las cifras del inquilino (por ejemplo, ingresos 3,1 veces la renta). Un modelo puede personalizarlo, pero si pierde una cifra o usa una palabra prohibida se descarta y se usa la plantilla.
8. **Aprobación con un toque:** devuelve un enlace de WhatsApp, correo o portal con el mensaje listo. El inquilino pulsa enviar.
9. **Dossier:** enlace con caducidad, revocable y con registro de accesos. Los documentos solo se muestran si el enlace se creó con esa opción.

### Arquitectura

Sin dependencias de npm. Node 24 con `node:sqlite`, `node:http` y `node:crypto`; interfaz en HTML y JavaScript simples.

| Pieza | Archivo | Qué hace |
| --- | --- | --- |
| Servidor y rutas | `server.js` | API, páginas públicas del dossier (`/d/:token`), estáticos, cabeceras CSP |
| Base de datos | `lib/db.js` | Esquema SQLite y migraciones |
| Autenticación | `lib/auth.js` | Contraseñas con scrypt, sesiones guardadas como hash, cookie HttpOnly y SameSite=Strict, límite de intentos |
| Bóveda | `lib/vault.js` | Cifrado por archivo; clave en `VAULT_KEY` o generada en `data/vault.key` |
| Encaje | `lib/matching.js` | Coincidencia por preferencias y barrio |
| Mensajes | `lib/message.js`, `lib/personalize.js` | Plantilla y personalización validada |
| Extracción | `lib/extract.js` | Datos del anuncio a partir de texto o correo |
| Modelos | `lib/llm.js` | Cliente compatible con OpenAI: DeepSeek, Ollama o cualquier URL |
| Avisos | `lib/notify.js` | Resend y WhatsApp; sin credenciales el estado es «skipped» |
| Interfaz | `public/app.html`, `public/app.js` | Perfil, Documentos, Búsqueda, Pisos, Dossier |
| Landing | `landing/` | Sitio estático servido por Vercel |

Para probarlo en local: `npm start` y `npm test` (14 pruebas). Para producción hace falta un servidor con disco persistente en `/data`; el Dockerfile expone el puerto 8080.

## Reglas del producto, legal y riesgos

El producto se apoya en siete reglas fijas. Ninguna se negocia por velocidad de crecimiento.

1. **Sin filtros discriminatorios.** No se pregunta ni se filtra por origen, nacionalidad, religión ni similares (Ley 15/2022). El generador de mensajes rechaza esas palabras.
2. **Nunca se guardan ni se piden contraseñas** de portales del inquilino.
3. **No se automatizan los portales ni se evaden sus protecciones antibot.** Los anuncios entran por correo reenviado por el propio usuario, texto pegado o formulario.
4. **No se automatiza el WhatsApp personal.** Solo la API oficial de WhatsApp Business para avisos; el mensaje al anunciante lo envía el inquilino.
5. **Documentos solo después de la visita.** El primer mensaje lleva cifras, no archivos.
6. **Nada de anuncios ficticios.** No se publican pisos falsos para captar contactos: es engaño, no hay base válida del RGPD y el riesgo legal y reputacional es alto.
7. **Todo lo que produce un modelo se valida** antes de mostrarlo; si falla, se usa la plantilla.

| Riesgo | Por qué importa | Mitigación |
| --- | --- | --- |
| Términos de uso de los portales | Pueden limitar el uso automatizado | Sin scraping ni acceso automático; el usuario aporta el anuncio |
| RGPD y datos sensibles | Nóminas, DNI y contratos son datos delicados | Cifrado por archivo, dossier con caducidad, revocación y registro de accesos, borrado de cuenta |
| Cumplimiento de la normativa de vivienda | Ley 12/2023 y Ley 15/2022 | Revisión legal antes de lanzar; sin criterios discriminatorios |
| Formato de alertas de portales | Puede cambiar o diferir del probado | Pedir un correo de alerta real y ajustar el extractor |
| Coste de los modelos | Debe ser muy bajo | Modelos abiertos; la plantilla funciona sin modelo |
| Adquisición de usuarios | Sin canal probado | Lista de espera, y como idea una herramienta gratuita para propietarios |

## Fases, métricas y próximos pasos

El plan tiene cinco fases; no se pasa a la siguiente sin cumplir el criterio.

| Fase | Duración | Qué se hace | Criterio para seguir |
| --- | --- | --- | --- |
| 1. Validar a mano | 2–3 semanas | Servir a 10–20 personas en Barcelona: un agente vigila, redacta y avisa, y la persona aprueba cada envío. Cobrar algo desde el principio | La mitad consigue una visita en la primera semana y más de 5 pagarían por repetir |
| 2. Legal | En paralelo | Protección de datos, condiciones de los portales y Ley de vivienda | Un esquema legal escrito para el MVP |
| 3. MVP | 6–8 semanas | Perfil, bóveda, dossier, filtros, uno o dos portales, alertas oficiales y aprobar con un toque | 100 usuarios activos y aviso en menos de 5 minutos de media |
| 4. Pago y empresas | Por definir | Pases de búsqueda, primeras empresas de relocation o universidades, piloto automático | Por definir |
| 5. Ampliar | Por definir | Madrid, Valencia y Málaga, más portales, seguimiento de respuestas y línea para propietarios | Por definir |

**Métricas:** velocidad (minutos entre la publicación y el aviso), calidad del mensaje (porcentaje que recibe respuesta), resultado (visitas por usuario y semana, días hasta firmar) y riesgo (cuentas o envíos bloqueados por portales o WhatsApp).

**Hipótesis de precio, sin validar:** pase de búsqueda de 19–39 €; con piloto automático, 49–79 €.

### Próximos pasos

- [ ] Elegir el nombre definitivo y un correo real, y sustituir los provisionales en la landing
- [ ] Hacer funcionar la lista de espera (servicio de formularios o backend)
- [ ] Desplegar la aplicación completa en un servidor con disco persistente
- [ ] Conseguir un correo de alerta real de Idealista y ajustar el extractor
- [ ] Conectar avisos reales: claves de Resend y de WhatsApp Business
- [ ] Elegir un modelo abierto con saldo o capa gratuita (DeepSeek con saldo, Gemini gratuito u OpenRouter)
- [ ] Revisión legal: RGPD, condiciones de los portales y si cobrar al inquilino es intermediación (Ley 12/2023)
- [ ] Fase 1: servir a mano a 10–20 personas en Barcelona
- [ ] Estudiar una herramienta gratuita para propietarios como canal de captación
