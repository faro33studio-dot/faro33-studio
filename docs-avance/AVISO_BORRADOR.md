# Borrador para el aviso de privacidad

**No modificar `ref/aviso-de-privacidad/index.html` ni `trabajo/` con este texto.** Es una propuesta para que la revise el abogado y, si la aprueba, la integre en la página del aviso.

## Dónde va

En `aviso-de-privacidad/index.html`, insertar el bloque siguiente **después de la sección `#conservacion` (09) y antes de `#cambios`**.

Además:

1. En el `<nav class="toc">`, agregar el enlace:
   ```html
   <a href="#avances">Avances</a>
   ```
2. Cambiar el número de la sección de cambios de `<span>10</span>` a `<span>11</span>`:
   ```html
   <h2 id="cambios"><span>11</span>Cambios a este aviso</h2>
   ```

## Texto exacto propuesto

```html
<h2 id="avances"><span>10</span>Páginas privadas de avance del proyecto</h2>
<p>Si eres cliente y tu proyecto está en marcha, podemos darte acceso a una página privada de avance mediante un enlace único. No requiere usuario ni contraseña: cualquier persona que tenga ese enlace puede ver la página mientras el proyecto esté activo, así que te pedimos no compartirlo ni publicarlo. Si el enlace se comparte por error, podemos revocarlo de inmediato y generarte uno nuevo.</p>
<p>En esa página podemos mostrarte: tu nombre o el de tu familia; el título, la ciudad y las fechas de inicio y entrega estimada del proyecto; el número de semanas; la etapa y el porcentaje de avance; la sección «Lo que sigue»; las novedades que publicamos (título, texto, fecha, etapa y porcentaje), y las fotografías del proyecto que decidamos compartir contigo. Las fotografías marcadas como «solo internas» no se muestran en la página. Tu correo y tu teléfono no se muestran en la página: solo los usa el estudio para contactarte y para enviarte el enlace.</p>
<p>Estos datos se guardan cifrados con AES-GCM-256 en la infraestructura de Cloudflare. El enlace contiene un token aleatorio; en la base de datos se guarda su huella HMAC-SHA256 y una copia cifrada del token, nunca el token en claro. El acceso al panel donde se administran las páginas está restringido al personal autorizado mediante Cloudflare Access. La página del cliente no usa cookies de analítica ni de publicidad, no carga píxeles de Meta, Google o TikTok y no envía tus datos a esas plataformas.</p>
<p>La finalidad de estos datos es informarte del avance del proyecto, coordinar la obra y darte un canal directo para aclaraciones. No los usamos para publicidad ni los vendemos. La base legal es la relación contractual y tu consentimiento para recibir estas comunicaciones; puedes retirarlo en cualquier momento sin afectar el servicio.</p>
<p>Conservamos los datos de la página de avance mientras el proyecto esté en marcha y, después, solo el tiempo necesario para atender garantías y cumplir obligaciones legales o fiscales, que pueden exigir conservar registros hasta por cinco años. Cuando ya no sean necesarios, los eliminamos o los bloqueamos. También puedes pedirnos antes que dejemos de publicar una fotografía o que retiremos la página.</p>
<p>Para ejercer tus derechos de acceso, rectificación, cancelación u oposición, o para pedir el borrado de la página y de los datos asociados, escríbenos a <a href="mailto:faro33studio@gmail.com?subject=Derechos%20ARCO">faro33studio@gmail.com</a> con el asunto «Derechos ARCO», o por WhatsApp al <a href="https://wa.me/526675402559" target="_blank" rel="noopener">+52 667 540 2559</a>. Incluye tu nombre, el proyecto o el enlace de avance y, si es posible, una copia de tu identificación. Te responderemos en un plazo máximo de 20 días desde que recibamos tu solicitud completa y, si procede, la haremos efectiva dentro de los 15 días siguientes. El trámite es gratuito.</p>
```

## Notas para quien revise

- El texto presupone que el enlace es la única barrera de acceso y lo dice con claridad.
- Conviene confirmar con el abogado si la base legal debe mencionar de forma expresa el consentimiento para las comunicaciones por WhatsApp y correo, o si basta la relación contractual.
- Si el estudio decide usar el correo automático de Cloudflare, el aviso ya cubre el envío del enlace; no se envía el texto del avance ni fotografías por correo.
- No se publica nada de esto todavía. La página del aviso no se tocó.
