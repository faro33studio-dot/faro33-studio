# Informe · Lote F33_AVANCE_CLIENTES

## Resumen

Se implementó la página privada de avance para clientes y la pestaña **Avances** del panel, con las rutas públicas en `faro33-intake`, la API protegida en `faro33-admin`, las tres tablas nuevas en D1, la página `/avance/` y sus assets, pruebas automatizadas y documentación de despliegue.

Todo el trabajo quedó dentro de `trabajo/`. No se publicó, desplegó ni instaló nada, y no se usó red.

## Qué cambié

### Base de datos

- `trabajo/backend/db/schema.sql`: agregué `proyectos`, `avances` y `avance_fotos` con sus índices, todo `IF NOT EXISTS`.
- `trabajo/backend/db/migracion-avance.sql`: la misma migración idempotente para aplicarla en D1 antes de desplegar los Workers.
- `trabajo/cuestionario/schema.json`: copia del schema del cuestionario que faltaba en la carpeta parcial; es idéntica a `ref/cuestionario-pagina/schema.json` y no se modificó su versión.

### Librería compartida

- `trabajo/backend/src/lib/avance.js` (nueva): etapas fijas, token de 32 bytes en base64url, enlace con el token en el fragmento, AAD `tabla:id`, comparación en tiempo constante, validación de fechas, teléfono, apertura de proyectos/avances/fotos y construcción de las cinco etapas públicas.
- El token se guarda como HMAC-SHA256 (`token_hmac`) y como copia cifrada (`token_iv` + `token_cifrado`). La PII del proyecto y de los avances se cifra con AES-GCM-256 usando la llave activa y `key_version`.

### Receptor público (`src/intake.js`)

- `GET /avance` con cabecera `X-F33-Avance`: devuelve cliente, título, ciudad, fechas, semanas, etapa, porcentaje, «Lo que sigue», las cinco etapas con estado `ok|now|next` y fecha opcional, y novedades publicadas con sus fotos no internas. Nunca devuelve correo ni teléfono.
- `GET /avance/foto?id=&n=`: descifra el JPEG, responde `image/jpeg`, `Cache-Control: no-store` y `X-Content-Type-Options: nosniff`; solo fotos no internas de avances publicados del proyecto del token.
- Token inválido, revocado o proyecto inactivo: mismo `404` con `{ok:false,error:"no_encontrado"}`.
- Límite por IP con la IP hasheada por HMAC y ventana de una hora (`AVANCE_RATE_LIMIT_PER_HOUR`, 60 por omisión). Se aplica a `/avance` y `/avance/foto`.
- `src/lib/util.js`: CORS ahora anuncia `GET` y `X-F33-Avance` además de lo existente.

### Panel (`src/admin.js` y `src/admin-ui.js`)

- Pestaña **Avances** junto a **Cuestionarios**, con la paleta y tipografía aprobadas.
- Formulario «Publicar un avance»: proyecto, etapa, porcentaje, título, texto, fecha, hasta seis fotos con reducción en el navegador (1600 px, JPEG 0.8, ≤ 600 KB, orientación EXIF respetada, sin Exif de salida) y casilla «Solo interno» por foto.
- Tabla «Proyectos en marcha»: copiar enlace, vista previa, editar, revocar/reactivar y regenerar. Alta de proyecto con enlace.
- «Novedades publicadas» del proyecto: editar, borrar, quitar fotos y publicar/despublicar.
- API completa:
  - `GET/POST /api/avances/proyectos`
  - `PATCH/DELETE /api/avances/proyectos/:id`
  - `POST /api/avances/proyectos/:id/regenerar`
  - `POST /api/avances/proyectos/:id/avances`
  - `PATCH/DELETE /api/avances/:id`
  - `POST /api/avances/:id/fotos?n=1..6[&interno=1]`
  - `GET /api/avances/:id/fotos/:n`
- Extras de apoyo para la interfaz: `GET /api/avances/proyectos/:id/avances` y `DELETE /api/avances/:id/fotos/:n`.
- Todas las escrituras van a `audit` con la forma `avance:*`, id interno (`P<id>` o `A<id>`), sin nombre, correo, teléfono ni textos.
- Si faltan las tablas nuevas, `/api/avances/proyectos` responde `disponible:false` y el resto de avances `503`; cuestionarios, exportación y borrado de envíos siguen funcionando.
- Aviso automático: al publicar con la casilla marcada, `AVISO_CLIENTE=1`, correo del proyecto y binding `AVISO`, se manda un correo desde `avisos@faro33studio.com` con solo la frase «Hay un avance nuevo en tu proyecto» y el enlace. Falla en silencio y no afecta la publicación.
- Al publicar se muestran **Abrir WhatsApp** (`wa.me`, con teléfono o sin número para elegir contacto) y **Abrir correo** (`mailto:`), con el mensaje «Hola <nombre>, hay un avance nuevo de tu proyecto: <enlace>» codificado con `encodeURIComponent`.

### Página del cliente

- `trabajo/avance/index.html`: réplica del diseño aprobado, `lang="es"`, `noindex,nofollow`, `Referrer-Policy` por meta `no-referrer`, sin Pixel, analítica ni `consent.js`.
- `trabajo/assets/avance.css`: paleta `#13305C`/`#0E2547`, lino `#FBF8F2`, latón `#B8924A` y texto pequeño en `#856628`; Bodoni MT local con los mismos `@font-face` del sitio. Sin recursos de terceros.
- `trabajo/assets/avance.js`: lee el token de `location.hash`, lo envía solo en `X-F33-Avance`, maneja estados de carga/enlace inválido/error con «Reintentar», pinta la regla de semanas con un tramo por semana hasta la semana actual (tope `semanas`), etapas como `<ol>` con `aria-current="step"`, novedades con fotos por `fetch` + `URL.createObjectURL`, visor grande y botón de WhatsApp al `526675402559`.
- No se tocó `aviso-de-privacidad/` ni ningún sitemap.

### Pruebas y build

- `test/d1falso.mjs`: ahora entiende `proyectos`, `avances` y `avance_fotos`, incluyendo BLOB como arreglo, `sinAvances` para simular la migración ausente y borrados/actualizaciones.
- `test/soporte.mjs`: carga la librería de avance en los globales de las pruebas.
- `test/avance.test.mjs` (nuevo): 16 pruebas de token inválido/revocado/inactivo, datos públicos sin PII, fotos internas y no publicadas, foto de otro proyecto, `n` 0/7, Exif, tamaño, tope total, regeneración, token recuperable, cifrado de nombre/correo/token/fotos, borrado en cascada, CORS, panel sin tablas, rotación de llave, aviso automático y página estática.
- `backend/dist/intake.worker.js` y `backend/dist/admin.worker.js` regenerados y comprobados con `node --check` e importación real.

## Resultado de las pruebas

Desde `trabajo/backend`:

```bash
node --test test/*.test.mjs
```

Resultado final: **142 pruebas, 142 pasan, 0 fallan** (eran 126; se agregaron 16). También pasan las pruebas de build que regeneran ambos `dist` y los importan.

## Decisiones

1. **AAD = tabla:id** (`proyectos:1`, `avances:2`, `avance_fotos:3`). Es estable aunque cambie el contenido y coincide con la regla pedida.
2. **Rotación de llave:** al editar o regenerar un proyecto se vuelven a cifrar token y datos con la llave activa y se actualiza `key_version`; al publicar un avance se actualizan los datos del proyecto con la llave de su propia fila para no romper proyectos creados con una versión anterior. Hay una prueba específica.
3. **Límite por IP en memoria del isolate**, con HMAC de la IP, ventana de una hora y 60 peticiones por omisión. Se eligió no añadir una tabla de rate limit para no aumentar escrituras en D1 ni el esquema; la limitación es que cada isolate tiene su propio contador.
4. **Aviso automático en el Worker admin**, que es quien publica el avance, con el binding `AVISO` y `AVISO_CLIENTE=1`. Es equivalente al comportamiento pedido y evita una llamada de red entre Workers. El panel además siempre ofrece WhatsApp y correo manuales, que funcionan sin plan de pago.
5. **CSP del panel sin relajar.** Las miniaturas usan `data:` (ya permitido por `img-src 'self' data:`) y las fotos del servidor usan `'self'`; no hizo falta `blob:` ni `font-src`.
6. **Fuentes del panel:** se usa Bodoni con respaldo del sistema (`Bodoni Moda`, `Bodoni 72`, `Bodoni MT`, Didot) sin cargar archivos externos, porque la CSP actual no incluye `font-src`. La página del cliente sí usa los `@font-face` locales del sitio.
7. **Borrado en cascada secuencial** (fotos → avances → proyecto). D1 no ofrece una transacción sencilla en este código; si un paso falla, el proyecto sigue visible y el borrado se puede reintentar.
8. **Baja de fotos:** además de «Quitar» antes de publicar, se añadió borrado de fotos ya subidas para poder corregir un avance sin borrarlo completo.

## Dudas y notas

- **Aviso legal:** `salida/AVISO_BORRADOR.md` es una propuesta de texto; debe revisarla el abogado antes de publicarla.
- **Correo automático en plan gratuito:** Cloudflare solo permite enviar a direcciones verificadas del dueño. Por eso `AVISO_CLIENTE` queda apagado por omisión; con plan de pago y dominio verificado funcionaría para clientes.
- **Rate limit en memoria:** si se quiere un límite compartido entre todos los isolates, haría falta una tabla/objeto persistente (por ejemplo, D1 o KV) y una escritura por ventana. No se agregó para no salir del esquema pedido.
- **D1 sin transacciones:** el borrado en cascada y la creación de fotos usan secuencias con limpieza; conviene revisar los logs de `audit` si alguna operación falla a medias.
- **Privacidad del enlace:** cualquiera que tenga el enlace puede ver la página mientras el proyecto esté activo; así lo dice también el borrador del aviso. Revocar el enlace es inmediato.
