# Publicar faro33studio.com en Cloudflare (Workers con archivos estáticos)

Desde el 2026-11-28 el sitio se publica en Cloudflare Pages: ese día la cuenta de GitHub `faro33studio-dot` dejó de responder y el sitio quedó en 404. GitHub queda, si vuelve, solo como respaldo del historial.

## 1. Armar la carpeta pública (cada vez)
```
herramientas/cloudflare/preparar.sh
```
- Toma el **último commit**. Lo que no está en commit no se publica.
- Deja fuera `backend/`, `herramientas/`, `CLAUDE.md`, los `.md`, `CNAME` y `.nojekyll`.
- Salida: `~/publicar-cloudflare`.
- Revisa los límites de Pages: menos de 20 000 archivos y ninguno de más de 25 MB.

## 2. Sesión de Cloudflare (una sola vez, la hace el dueño)
```
npx wrangler@4 login
```
Abre el navegador para autorizar a Wrangler con la cuenta de Cloudflare del estudio.

## 3. Proyecto (ya creado el 2026-11-28)
Wrangler 4 ya no crea proyectos de Pages clásicos: crea un **Worker con archivos estáticos** llamado `faro33-sitio`. La configuración está en `herramientas/cloudflare/wrangler.jsonc` y apunta SOLO a `~/publicar-cloudflare`.
⚠️ Nunca ejecutar `wrangler deploy` ni `wrangler pages …` sin `--config` desde la carpeta del código: Wrangler crea un `wrangler.jsonc` con `"directory": "."` y publica todo (CLAUDE.md, backend, herramientas). Pasó una vez, unos minutos, en la dirección de prueba.

## 4. Publicar (cada vez, con visto bueno del dueño)
```
npx wrangler@4 deploy --config herramientas/cloudflare/wrangler.jsonc
```
Publica directo en `faro33studio.com` y `www` (dominios propios en `routes`). La dirección `workers.dev` quedó apagada a propósito: así no hay una copia del sitio que mida visitas con GA4, Meta y TikTok fuera del dominio real.

## 5. Dominio (hecho el 2026-11-28)
1. Cloudflare → **Add a domain** → `faro33studio.com` → plan **Free**.
2. Cloudflare copia los registros DNS actuales. **Borra** los 4 registros `A` que apuntan a GitHub (185.199.108–111.153) y el `CNAME` de `www` que apunta a `faro33studio-dot.github.io`.
3. Copia los 2 nameservers que te da Cloudflare y ponlos en Wix, en lugar de `ns8.wixdns.net` y `ns9.wixdns.net`.
4. Cuando Cloudflare marque el dominio como **Active**, ve a Workers & Pages → `faro33-sitio` → **Settings → Domains & Routes → Add → Custom domain** y agrega `faro33studio.com` y `www.faro33studio.com`.
5. Rules → **Redirect Rules** → plantilla «Redirect from WWW to root», para que `www` lleve al dominio sin www, como antes.

## Qué cambia respecto a GitHub Pages
- `404.html` en la raíz funciona igual (`not_found_handling: 404-page`).
- `/pagina` redirige a `/pagina/` (`html_handling: auto-trailing-slash`), como en GitHub.
- Search Console sigue verificado por la etiqueta del home.
