# Despliegue · Páginas de avance y pestaña «Avances»

Orden obligatorio: primero la base, después los Workers y al final el sitio.

---

## 1. SQL en D1

1. Entra a Cloudflare → **Workers & Pages → D1** y abre la base del sitio.
2. Abre **Console**.
3. Pega y ejecuta todo el contenido de `trabajo/backend/db/migracion-avance.sql`.
4. Verifica que existan las tres tablas:

```sql
SELECT name FROM sqlite_master
WHERE type = 'table' AND name IN ('proyectos', 'avances', 'avance_fotos');
```

Deben aparecer `proyectos`, `avances` y `avance_fotos`. La migración es idempotente: puedes correrla otra vez sin borrar nada.

**Cómo regresar:** exporta la base antes de tocar nada (D1 → Export). Si necesitas deshacer y **no hay datos que conservar**:

```sql
DROP TABLE IF EXISTS avance_fotos;
DROP TABLE IF EXISTS avances;
DROP TABLE IF EXISTS proyectos;
```

No toca `submissions`, `adjuntos` ni `audit`.

---

## 2. Worker `faro33-intake`

1. Genera el archivo:

```bash
cd trabajo
node backend/build.mjs --target intake --schema cuestionario/schema.json
```

2. Copia `trabajo/backend/dist/intake.worker.js` en el editor del Worker **faro33-intake** (Cloudflare → Workers & Pages → faro33-intake → Edit code). Reemplaza todo el contenido y guarda.
3. Revisa los bindings/variables del Worker:
   - `DB` (D1)
   - `ENC_KEY_V1`, `ACTIVE_KEY_VERSION`
   - `HMAC_KEY`
   - `TURNSTILE_SECRET`
   - `ALLOWED_ORIGINS` (`https://faro33studio.com,https://www.faro33studio.com`)
   - `RATE_LIMIT_PER_HOUR`
   - `FOTOS_MAX_MB`
   - `AVISO` (correo) y `AVISO_PARA`
   - Opcional: `AVANCE_RATE_LIMIT_PER_HOUR` (por omisión 60 por IP y hora)
4. Despliega.

**Verificar:**

- `https://faro33-intake.faro33studio.workers.dev/salud` debe responder `{ "ok": true }`.
- Un preflight desde el sitio debe anunciar `GET` y `X-F33-Avance`:

```bash
curl -i -X OPTIONS 'https://faro33-intake.faro33studio.workers.dev/avance' \
  -H 'Origin: https://faro33studio.com' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: x-f33-avance'
```

Debe dar `204` y en `Access-Control-Allow-Headers` debe aparecer `X-F33-Avance`.

- Sin token, `GET /avance` debe dar `404` con `{"ok":false,"error":"no_encontrado"}` (nunca un error con detalles).

**Cómo regresar:** en Cloudflare → faro33-intake → Deployments, elige la versión anterior y vuelve a desplegarla. La migración de D1 puede quedarse; no estorba a los Workers viejos.

---

## 3. Worker `faro33-admin`

1. Genera el archivo:

```bash
cd trabajo
node backend/build.mjs --target admin --schema cuestionario/schema.json
```

2. Copia `trabajo/backend/dist/admin.worker.js` en el editor del Worker **faro33-admin**. Reemplaza todo y guarda.
3. Revisa los bindings/variables:
   - `DB` (la misma base D1)
   - `ENC_KEY_V1...`, `ACTIVE_KEY_VERSION`, `HMAC_KEY`
   - `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ADMIN_EMAILS`
   - `AVANCE_FOTOS_MAX_MB` (por omisión 1200)
   - `AVISO` (correo) y `AVISO_CLIENTE` (**déjalo apagado** o sin crear hasta que haya plan de pago y correo verificado)
4. Despliega.

**Verificar:**

1. Entra al panel con Cloudflare Access.
2. Debe verse la pestaña **Avances** junto a **Cuestionarios**.
3. Crea un proyecto de prueba: `Familia Ejemplo`, `familia@example.com`, `6670000000`, fechas válidas, 8 semanas.
4. Pulsa **Copiar enlace** y ábrelo en una ventana privada. Debe cargar la página del cliente con la semana, el porcentaje y el botón de WhatsApp.
5. Publica un avance con una foto. La foto debe salir en la página del cliente; una foto marcada «Solo interno» no debe salir.
6. Revisa **Revocar**: el enlace debe dejar de servir con el mismo mensaje de enlace no activo. **Regenerar** debe dar un enlace nuevo y invalidar el anterior.

**Cómo regresar:** Cloudflare → faro33-admin → Deployments → versión anterior. Si el panel se queda sin la pestaña, el resto de cuestionarios sigue funcionando aunque las tablas nuevas existan.

---

## 4. Sitio (lo publica Claude)

Sube estos tres archivos al sitio, respetando rutas:

- `trabajo/avance/index.html` → `/avance/index.html`
- `trabajo/assets/avance.css` → `/assets/avance.css`
- `trabajo/assets/avance.js` → `/assets/avance.js`

No agregues `/avance/` al sitemap. No hace falta tocar `aviso-de-privacidad/`, `consent.js` ni el sitemap.

**Verificar:**

1. Abre `https://faro33studio.com/avance/#t=<token>` con un enlace copiado del panel.
2. En el código fuente debe estar `<meta name="robots" content="noindex,nofollow">` y `<meta name="referrer" content="no-referrer">`.
3. No debe cargar `consent.js`, Google Analytics, Meta Pixel, TikTok ni Clarity.
4. En móvil: textos legibles, botones de al menos 44 px, etapas con su texto de estado (no solo color), fotos que abren en grande y botón de WhatsApp.
5. Prueba un enlace revocado: debe decir «Este enlace ya no está activo. Escríbenos por WhatsApp.»

**Cómo regresar:** borra o reemplaza los tres archivos por la versión anterior. Si no existían antes, elimina `/avance/index.html` y los dos assets; el resto del sitio no depende de ellos.

---

## Notas

- El enlace del cliente lleva el token en el fragmento (`#t=...`), así que no se envía al servidor ni sale en `Referer`.
- No compartas capturas con el enlace completo.
- `AVISO_CLIENTE=1` solo debe activarse cuando el dominio y el correo estén verificados en Cloudflare; si falla, la publicación sigue funcionando.
- Si algo sale mal, primero revisa los logs del Worker: solo muestran evento, código e id interno, nunca datos del cliente.

---

## Propuesta en PDF (2026-12-11)

Orden: 1) D1 → ejecutar `backend/db/migracion-propuesta.sql` (idempotente; consola de D1). 2) Workers → pegar `backend/dist/intake.worker.js` y `backend/dist/admin.worker.js` (regenerar con `node backend/build.mjs --target intake --schema cuestionario/schema.json` y `--target admin`). 3) Sitio → `herramientas/cloudflare/preparar.sh` + wrangler. Para regresar: desplegar la versión anterior de cada Worker; la tabla nueva no estorba.

Cargar una propuesta: `herramientas/avance/pdf_a_paginas.sh archivo.pdf salida/` → en el panel, Avances → Editar proyecto → Propuesta: título, fecha y «Subir páginas». Límite 40 páginas, 600 KB cada una.
