/* Faro 33 — saludo de temporada (Navidad y año nuevo).
   Tarjeta no bloqueante bajo el encabezado: el faro del logotipo con la linterna encendida.
   Lo carga el bloque «Saludo de temporada» al final de consent.js, que decide fecha, página y sesión.
   Se quita con la ×, con Escape o solo, a los 12 s (el tiempo se detiene con el cursor o el foco encima).
   No mide nada ni manda eventos. */
(function () {
  'use strict';
  if (window.f33Saludo) return;
  var doc = document, H = '/assets/home/';
  /* consent.js dice cuál toca con data-tema en el <script> */
  var TEMAS = {
    navidad: { aria: 'Saludo de Navidad', titulo: 'Feliz <em>Navidad</em>', texto: 'Que no falte luz en tu casa ni gente querida en la mesa.' },
    anio: { aria: 'Saludo de año nuevo', titulo: 'Feliz <em>2027</em>', texto: 'Que el año empiece en casa, con luz y con los tuyos.', fuegos: true }
  };
  var s0 = doc.currentScript, tema = TEMAS[s0 && s0.getAttribute('data-tema')] || TEMAS.navidad;
  function cara(id, peso, estilo) {
    return '@font-face{font-family:"F33 Bodoni";src:url("' + H + id + '.woff2") format("woff2");font-weight:' + peso
      + ';font-style:' + estilo + ';font-display:swap}';
  }
  var css = cara('4d967a70-ae78-49e6-9bf6-d7663052c2e6', 400, 'normal') + cara('c76eb239-ac22-4440-bb11-60ee5c0f0bb4', 400, 'italic')
    + '.f33n{position:fixed;z-index:65;top:var(--f33n-top,84px);right:max(20px,env(safe-area-inset-right,0px));box-sizing:border-box;'
    + 'width:440px;max-width:calc(100vw - 24px);min-height:212px;overflow:hidden;padding:28px 56px 28px 152px;'
    + 'display:flex;flex-direction:column;justify-content:center;'
    + 'color:#fff;border-radius:18px;'
    /* vidrio sutil: misma receta que glass.css, con más azul para leerse sobre secciones claras */
    + 'background:radial-gradient(140% 110% at 28% -30%,rgba(255,255,255,.12),rgba(255,255,255,0) 55%),rgba(19,48,92,.82);'
    + '-webkit-backdrop-filter:blur(16px) saturate(1.6);backdrop-filter:blur(16px) saturate(1.6);'
    + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 16px 40px -14px rgba(10,27,54,.55),0 2px 8px -3px rgba(10,27,54,.3);'
    + 'font:400 17px/1.45 "F33 Bodoni","Bodoni MT","Bodoni Moda",Didot,serif;letter-spacing:normal;text-transform:none;text-align:left;'
    + 'opacity:0;visibility:hidden;transform:translateY(-16px);transition:opacity .52s ease-out,transform .52s cubic-bezier(.2,.7,.2,1),visibility 0s .52s}'
    + '.f33n.on{opacity:1;visibility:visible;transform:none;transition-delay:0s}'
    + '.f33n *{box-sizing:border-box}'
    + '.f33n::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;'
    + 'background:linear-gradient(160deg,rgba(255,255,255,.5),rgba(226,201,154,.4) 26%,rgba(255,255,255,.08) 52%,rgba(255,255,255,.14) 78%,rgba(226,201,154,.4));'
    + '-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;'
    + 'mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}'
    + '.f33n-faro{position:absolute;left:28px;top:22px;width:104px;height:181px;display:block;max-width:none}'
    /* la linterna está al 49.6 % × 14.6 % del dibujo */
    + '.f33n-luz{position:absolute;left:79.6px;top:48.4px;width:0;height:0}'
    + '.f33n-halo{position:absolute;left:-64px;top:-64px;width:128px;height:128px;border-radius:50%;'
    + 'background:radial-gradient(circle,rgba(255,238,200,.95) 0,rgba(226,201,154,.55) 14%,rgba(226,201,154,.16) 42%,rgba(226,201,154,0) 70%);'
    + 'opacity:0;transform:scale(.4)}'
    + '.f33n-haz{position:absolute;left:0;top:-70px;width:460px;height:140px;transform-origin:0 50%;opacity:0;'
    + 'background:linear-gradient(90deg,rgba(245,235,214,.24),rgba(226,201,154,.07) 55%,rgba(226,201,154,0));'
    + 'clip-path:polygon(0 48%,100% 0,100% 100%,0 52%)}'
    + '.f33n-e{position:absolute;width:3px;height:3px;border-radius:50%;background:#f5ebd6;opacity:.35}'
    /* fuegos artificiales de línea fina: cada rayo sale del centro y se apaga hacia afuera */
    + '.f33n-fg{position:absolute;overflow:visible;fill:none;stroke-width:1.1;stroke-linecap:round;transform:translate(-50%,-50%)}'
    + '.f33n-fg line{stroke-dasharray:100 200;stroke-dashoffset:101;opacity:0}'
    + '.f33n.on .f33n-fg line{animation:f33n-estalla 4.8s cubic-bezier(.15,.6,.3,1) infinite;animation-delay:inherit}'
    + '@keyframes f33n-estalla{0%{stroke-dashoffset:101;opacity:0}4%{opacity:1}26%{stroke-dashoffset:0;opacity:1}58%{stroke-dashoffset:-101;opacity:0}100%{stroke-dashoffset:-101;opacity:0}}'
    + '.f33n p{position:relative;margin:0;color:inherit;font:inherit;letter-spacing:inherit}'
    + '.f33n .f33n-t{font-size:38px;line-height:1.04;color:#fff;margin-bottom:12px}'
    + '.f33n .f33n-t em{font-style:italic;font-weight:400;color:#f5ebd6}'
    + '.f33n .f33n-d{color:#fff}'
    + '.f33n .f33n-f{margin-top:12px;font:400 13px/1.4 "Helvetica Neue",Helvetica,Arial,sans-serif;color:#f2f6fa}'
    + '.f33n-x{position:absolute;right:4px;top:4px;width:44px;height:44px;padding:0;margin:0;border:0;border-radius:50%;background:none;color:#fff;cursor:pointer;'
    + 'display:flex;align-items:center;justify-content:center}'
    + '.f33n-x:hover{background:rgba(255,255,255,.12)}'
    + '.f33n-x:focus-visible{outline:2px solid #e2c99a;outline-offset:-4px}'
    + '.f33n.on .f33n-halo{animation:f33n-enciende .9s ease-out .5s both,f33n-respira 4s ease-in-out 1.4s infinite}'
    + '.f33n.on .f33n-haz{animation:f33n-gira 7s ease-in-out .8s infinite both}'
    + '.f33n.on .f33n-e{animation:f33n-titila 3.2s ease-in-out infinite}'
    + '@keyframes f33n-enciende{from{opacity:0;transform:scale(.4)}to{opacity:1;transform:none}}'
    + '@keyframes f33n-respira{50%{opacity:.78;transform:scale(.94)}}'
    + '@keyframes f33n-gira{0%{opacity:0;transform:rotate(-24deg)}18%{opacity:1}50%{opacity:1;transform:rotate(30deg)}82%{opacity:1}100%{opacity:0;transform:rotate(-24deg)}}'
    + '@keyframes f33n-titila{50%{opacity:.95}}'
    + '@media (max-width:640px){.f33n-tras{visibility:hidden}.f33n{left:12px;right:12px;width:auto;max-width:none;min-height:172px;padding:20px 44px 18px 112px;font-size:16px;line-height:1.4}'
    + '.f33n-faro{left:16px;top:18px;width:80px;height:139px}.f33n-luz{left:55.7px;top:38.3px}'
    + '.f33n .f33n-t{font-size:32px;margin-bottom:8px}.f33n .f33n-d{margin-right:-30px}.f33n .f33n-f{margin-top:8px}}'
    + '@media (prefers-reduced-motion:reduce){.f33n{transform:none;transition:none}'
    + '.f33n.on .f33n-halo,.f33n.on .f33n-haz,.f33n.on .f33n-e,.f33n.on .f33n-fg line{animation:none}'
    + '.f33n-fg line{stroke-dasharray:none;opacity:.55}'
    + '.f33n-halo{opacity:1;transform:none}.f33n-haz{opacity:.8;transform:rotate(8deg)}}'
    + '@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.f33n{background:rgba(19,48,92,.96)}}'
    + '@media (prefers-reduced-transparency:reduce){.f33n{background:#13305c;-webkit-backdrop-filter:none;backdrop-filter:none}}'
    + '@media print{.f33n{display:none}}';

  var estrellas = [[8, 12], [36, 9], [62, 10], [77, 16], [88, 40], [94, 66], [82, 90], [55, 92], [4, 46]];
  /* x %, y %, diámetro px, rayos, color, espera s, opacidad */
  var fuegos = [[9, 24, 84, 14, '#e2c99a', 0.7, .95], [90, 90, 92, 18, '#e2c99a', 1.6, .85], [79, 14, 52, 12, '#f5ebd6', 2.7, .8], [4, 84, 56, 12, '#f5ebd6', 3.6, .6]];
  function fuego(f) {
    var h = '', i, a, largo;
    for (i = 0; i < f[3]; i++) {
      a = 2 * Math.PI * i / f[3]; largo = i % 2 ? 36 : 48;
      h += '<line pathLength="100" x1="' + (Math.cos(a) * 9).toFixed(1) + '" y1="' + (Math.sin(a) * 9).toFixed(1)
        + '" x2="' + (Math.cos(a) * largo).toFixed(1) + '" y2="' + (Math.sin(a) * largo).toFixed(1) + '"/>';
    }
    return '<svg class="f33n-fg" aria-hidden="true" viewBox="-50 -50 100 100" width="' + f[2] + '" height="' + f[2] + '" stroke="' + f[4]
      + '" style="left:' + f[0] + '%;top:' + f[1] + '%;opacity:' + f[6] + ';animation-delay:' + f[5] + 's">' + h + '</svg>';
  }
  var caja, etiqueta, reloj, resta = 12000, desde;

  /* Debajo del encabezado fijo de cada página (su alto cambia entre plantillas). */
  function colocar() {
    var abajo = 0;
    [].forEach.call(doc.querySelectorAll('header,nav,#hdr,.nav'), function (n) {
      var s = getComputedStyle(n), r = n.getBoundingClientRect();
      if ((s.position === 'fixed' || s.position === 'sticky') && s.visibility !== 'hidden' && r.top <= 1 && r.height > 0 && r.height < 160 && r.width > innerWidth / 2)
        abajo = Math.max(abajo, r.bottom);
    });
    /* páginas sin encabezado fijo: solo flota el botón de menú */
    var m = doc.querySelector('.f33m-btn'), q = m && m.getBoundingClientRect();
    if (q && q.height && q.top >= 0 && q.bottom < 160) abajo = Math.max(abajo, q.bottom);
    caja.style.setProperty('--f33n-top', Math.round(abajo + 12) + 'px');
  }
  function pausar() { clearTimeout(reloj); if (desde) { resta -= Date.now() - desde; desde = 0; } }
  function seguir() { clearTimeout(reloj); desde = Date.now(); reloj = setTimeout(cerrar, Math.max(resta, 2500)); }
  function tecla(e) { if (e.key === 'Escape') cerrar(); }
  function cerrar() {
    if (!caja) return;
    var c = caja; caja = null;
    clearTimeout(reloj);
    doc.removeEventListener('keydown', tecla);
    window.removeEventListener('resize', colocar);
    c.classList.remove('on');
    if (etiqueta) { etiqueta.classList.remove('f33n-tras'); etiqueta = null; }
    setTimeout(function () { c.remove(); }, 600);
  }
  function mostrar() {
    if (caja) return;
    if (!doc.getElementById('f33n-css')) {
      var st = doc.createElement('style'); st.id = 'f33n-css'; st.textContent = css; doc.head.appendChild(st);
    }
    resta = 12000;
    caja = doc.createElement('section');
    caja.className = 'f33n';
    caja.setAttribute('aria-label', tema.aria);
    caja.innerHTML = estrellas.map(function (e, i) {
      return '<span class="f33n-e" aria-hidden="true" style="left:' + e[0] + '%;top:' + e[1] + '%;animation-delay:-' + (i * 0.7) + 's"></span>';
    }).join('') + (tema.fuegos ? fuegos.map(fuego).join('') : '')
      + '<span class="f33n-luz" aria-hidden="true"><span class="f33n-haz"></span></span>'
      + '<img class="f33n-faro" src="/assets/avance/faro-logo.svg" alt="" width="104" height="181">'
      + '<span class="f33n-luz" aria-hidden="true"><span class="f33n-halo"></span></span>'
      + '<p class="f33n-t">' + tema.titulo + '</p>'
      + '<p class="f33n-d">' + tema.texto + '</p>'
      + '<p class="f33n-f">Faro 33 Studio</p>'
      + '<button type="button" class="f33n-x" aria-label="Cerrar saludo"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>';
    doc.body.appendChild(caja);
    /* inicio en celular: la etiqueta «01 / 06» quedaría cortada; se oculta mientras dura el saludo */
    var n = doc.getElementById('heroCount');
    etiqueta = n && (n.closest('a') || n.parentNode);
    if (etiqueta) etiqueta.classList.add('f33n-tras');
    colocar();
    caja.querySelector('.f33n-x').addEventListener('click', cerrar);
    caja.addEventListener('mouseenter', pausar);
    caja.addEventListener('mouseleave', seguir);
    caja.addEventListener('focusin', pausar);
    caja.addEventListener('focusout', seguir);
    doc.addEventListener('keydown', tecla);
    window.addEventListener('resize', colocar);
    caja.offsetWidth; /* arranca la transición */
    caja.classList.add('on');
    seguir();
  }
  window.f33Saludo = { mostrar: mostrar, cerrar: cerrar };
  mostrar();
})();
