# Publicar faro33studio.com en Cloudflare Pages

Desde el 2026-11-28 el sitio se publica en Cloudflare Pages: ese día la cuenta de GitHub `faro33studio-dot` dejó de responder y el sitio quedó en 404. GitHub queda, si vuelve, solo como respaldo del historial.

## 1. Armar la carpeta pública (cada vez)
```
herramientas/cloudflare/preparar.sh
```
- Toma el **último commit**. Lo que no está en commit no se publica.
- Deja fuera `backend/`, `herramientas/`, `CLAUDE.md`, los `.md`, `CNAME` y `.nojekyll`.
- Salida: `~/Documents/faro33-sitio/publicar-cloudflare`.
- Revisa los límites de Pages: menos de 20 000 archivos y ninguno de más de 25 MB.

## 2. Sesión de Cloudflare (una sola vez, la hace el dueño)
```
npx wrangler@4 login
```
Abre el navegador para autorizar a Wrangler con la cuenta de Cloudflare del estudio.

## 3. Crear el proyecto (una sola vez)
```
npx wrangler@4 pages project create faro33-sitio --production-branch main
```

## 4. Publicar (cada vez, con visto bueno del dueño)
```
npx wrangler@4 pages deploy ~/Documents/faro33-sitio/publicar-cloudflare --project-name faro33-sitio --branch main --commit-dirty=true
```
Queda en `https://faro33-sitio.pages.dev`. No compartas esa dirección: ahí sí corren GA4, Meta y TikTok, y el cuestionario rechaza envíos porque `faro33-intake` solo acepta el dominio real.

## 5. Dominio (una sola vez, la hace el dueño)
1. Cloudflare → **Add a domain** → `faro33studio.com` → plan **Free**.
2. Cloudflare copia los registros DNS actuales. **Borra** los 4 registros `A` que apuntan a GitHub (185.199.108–111.153) y el `CNAME` de `www` que apunta a `faro33studio-dot.github.io`.
3. Copia los 2 nameservers que te da Cloudflare y ponlos en Wix, en lugar de `ns8.wixdns.net` y `ns9.wixdns.net`.
4. Cuando Cloudflare marque el dominio como **Active**, ve a Workers & Pages → `faro33-sitio` → **Custom domains** y agrega `faro33studio.com` y `www.faro33studio.com`.
5. Rules → **Redirect Rules** → plantilla «Redirect from WWW to root», para que `www` lleve al dominio sin www, como antes.

## Qué cambia respecto a GitHub Pages
- `404.html` en la raíz funciona igual.
- Cloudflare quita `.html` de las URL y redirige `/pagina/index.html` → `/pagina/`. Los enlaces del sitio ya usan `/pagina/`.
- Search Console sigue verificado por la etiqueta del home.
