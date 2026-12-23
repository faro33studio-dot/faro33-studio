/* Faro 33 — aviso de cookies (México, LFPDPPP).
   Modelo: consentimiento tácito + opción clara de rechazo para analítica y publicidad.
   - Píldora no bloqueante, encima de WhatsApp en móvil y a su izquierda en escritorio.
   - "Entendido" la oculta. "No, gracias" apaga GA4, Meta Pixel, TikTok Pixel y Clarity desde ese momento y en visitas futuras
     (el bloqueo anticipado vive en el <head> de cada página: ver F33_CONSENT_EARLY en CLAUDE.md).
   - Cualquier enlace con [data-cookie-prefs] vuelve a abrir la barra.
   La elección se guarda 12 meses en localStorage ('f33-consent'). */
(function () {
  'use strict';
  var KEY = 'f33-consent', GA = 'G-91L2N1S9T3', YEAR = 365 * 864e5;
  var doc = document;

  function read() {
    try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Date.now() - v.t < YEAR ? v : null; }
    catch (e) { return null; }
  }
  function save(c) { try { localStorage.setItem(KEY, JSON.stringify({ c: c, t: Date.now() })); } catch (e) {} }

  var css = ''
    + '.f33c{position:fixed;right:var(--f33c-right,16px);bottom:var(--f33c-bottom,calc(16px + env(safe-area-inset-bottom,0px)));'
    + 'z-index:70;box-sizing:border-box;display:flex;align-items:center;gap:4px;'
    + 'padding:5px 6px 5px 12px;border-radius:999px;color:#0a1b36;background:rgba(247,244,238,.86);'
    + '-webkit-backdrop-filter:blur(14px) saturate(1.4);backdrop-filter:blur(14px) saturate(1.4);'
    + 'border:1px solid rgba(255,255,255,.7);box-shadow:0 8px 24px -12px rgba(10,27,54,.45);'
    + 'font:400 12px/1.25 ui-sans-serif,-apple-system,"Inter","Helvetica Neue",Arial,sans-serif;'
    + 'letter-spacing:normal;text-transform:none;white-space:nowrap;'
    + 'visibility:hidden;opacity:0;transform:translateY(8px);pointer-events:none;'
    + 'transition:opacity .25s ease-out,transform .25s ease-out}'
    + '.f33c.on{visibility:visible;opacity:1;transform:none;pointer-events:auto}'
    + '.f33c p{margin:0;flex:1 1 auto;color:inherit;font:inherit}'
    + '.f33c .small{display:none}'
    + '.f33c a,.f33c .no{color:inherit;text-decoration:underline;text-underline-offset:2px}'
    + '.f33c button{position:relative;flex:none;min-height:32px;border:0;border-radius:999px;'
    + 'cursor:pointer;font:inherit;letter-spacing:inherit;text-transform:none;white-space:inherit}'
    + '.f33c button::after{content:"";position:absolute;inset:-6px 0}' /* área táctil de 44 px */
    + '.f33c .no{padding:0 6px;background:none}'
    + '.f33c .ok{padding:0 10px;background:#0a1b36;color:#fff;font-weight:700}'
    + '.f33c .ok:hover{background:#13305c}'
    + '.f33c button:focus-visible,.f33c a:focus-visible{outline:2px solid #0a1b36;outline-offset:2px}'
    /* Estas posiciones reemplazan las que reservaban espacio debajo del botón para el aviso anterior. */
    + 'html.f33c-on body .wa-fab{--f33c-h:0px}'
    + '@media (min-width:641px){html.f33c-on body:has(.f33c.on) .wa-float{bottom:clamp(16px,3vh,28px)}}'
    + '@media (max-width:640px){.f33c{left:10px;right:10px;font-size:11.5px}'
    + '.f33c .wide{display:none}.f33c .small{display:inline}'
    + 'html.f33c-on :is(.hero:has(.hero-rail),.hero-rail,.hero-rail .hero-slide){'
    + 'min-height:calc(100vh - max(84px,var(--f33c-space,0px)));min-height:calc(100svh - max(84px,var(--f33c-space,0px)))}'
    + 'html.f33c-on body:has(.f33c.on) .cfg-cta{bottom:0}}'
    + '@media (prefers-reduced-motion:reduce){.f33c{transition:none;transform:none}}'
    + '@media (prefers-reduced-transparency:reduce){.f33c{background:#f7f4ee;-webkit-backdrop-filter:none;backdrop-filter:none}}';

  var bar = null, showTimer, floater, stickyCta, observer;
  var root = doc.documentElement;
  var mobile = window.matchMedia('(max-width:640px)');
  function build() {
    var st = doc.createElement('style'); st.textContent = css; doc.head.appendChild(st);
    bar = doc.createElement('div');
    bar.className = 'f33c';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Aviso de cookies');
    bar.innerHTML = '<p><span class="wide">Medimos visitas para mejorar el sitio. </span>'
      + '<span class="small">Medimos visitas · </span><a href="/aviso-de-privacidad/#cookies">'
      + '<span class="wide">Aviso de privacidad</span><span class="small">Privacidad</span></a></p>'
      + '<button type="button" class="no">No, gracias</button><button type="button" class="ok">Entendido</button>';
    doc.body.appendChild(bar);
    floater = doc.querySelector('a.wa-fab, a.wa-float, a.fab');
    stickyCta = doc.getElementById('wa-cfg');
    if (stickyCta) stickyCta = stickyCta.closest('.cfg-cta');
    if (window.ResizeObserver) observer = new ResizeObserver(publishLayout);
    bar.querySelector('.ok').addEventListener('click', function () { choose('ok'); });
    bar.querySelector('.no').addEventListener('click', function () { choose('no'); });
  }
  function publishLayout() {
    var height = bar.offsetHeight;
    root.style.setProperty('--f33c-h', (height + 8) + 'px');
    var anchor = mobile.matches && stickyCta ? stickyCta : floater;
    if (!anchor || !anchor.offsetHeight) {
      bar.style.removeProperty('--f33c-bottom');
      bar.style.removeProperty('--f33c-right');
      return;
    }
    /* Usa las dimensiones sin la traslación de entrada o la animación de hover del botón. */
    var style = window.getComputedStyle(anchor);
    var bottom = parseFloat(style.bottom) || 0;
    if (mobile.matches) {
      var above = bottom + anchor.offsetHeight + 8;
      bar.style.setProperty('--f33c-bottom', above + 'px');
      if (!stickyCta) root.style.setProperty('--f33c-space', (above + height) + 'px');
    } else {
      bar.style.setProperty('--f33c-right', (parseFloat(style.right) + anchor.offsetWidth + 10) + 'px');
      bar.style.setProperty('--f33c-bottom', (bottom + (anchor.offsetHeight - height) / 2) + 'px');
    }
  }
  function cancelPrompt() {
    clearTimeout(showTimer);
    window.removeEventListener('scroll', show);
  }
  function show() {
    cancelPrompt();
    if (!bar) build();
    if (bar.classList.contains('on')) return;
    root.classList.add('f33c-on');
    bar.classList.add('on');
    publishLayout();
    window.addEventListener('resize', publishLayout);
    if (observer) {
      observer.observe(bar);
      if (floater) observer.observe(floater);
      if (stickyCta) observer.observe(stickyCta);
    }
  }
  function hide() {
    cancelPrompt();
    if (bar) bar.classList.remove('on');
    root.style.removeProperty('--f33c-h');
    root.style.removeProperty('--f33c-space');
    root.classList.remove('f33c-on');
    window.removeEventListener('resize', publishLayout);
    if (observer) observer.disconnect();
  }

  function choose(c) {
    var prev = read();
    save(c);
    hide();
    if (c === 'no') {
      /* apagar desde este momento, sin recargar */
      window['ga-disable-' + GA] = true;
      window['ga-disable-G-HPXKBVSZ5D'] = true;
      try { if (typeof fbq === 'function') fbq('consent', 'revoke'); } catch (e) {}
      try { if (window.ttq && window.ttq.revokeConsent) { window.ttq.revokeConsent(); window.ttq.disableCookie(); } } catch (e) {}
      try { if (typeof window.clarity === 'function') window.clarity('consent', false); } catch (e) {}
    } else if (prev && prev.c === 'no') {
      /* antes había rechazado: la medición estaba bloqueada desde el inicio de la página */
      location.reload();
    }
  }

  function init() {
    doc.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-cookie-prefs]');
      if (t) { e.preventDefault(); show(); }
    });
    if (!read() && !bar) {
      window.addEventListener('scroll', show, { passive: true });
      showTimer = setTimeout(show, 6000);
    }
  }
  window.f33Consent = { open: function () {
    if (doc.body) show();
    else doc.addEventListener('DOMContentLoaded', show, { once: true });
  } };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})();

/* Uso interno: al entrar con ?interno=1 o ?interno=0 confirma en pantalla si este dispositivo se mide.
   El apagado real vive en F33_CONSENT_EARLY (<head>); aquí solo se avisa. */
(function () {
  'use strict';
  var q = /[?&]interno=(\d)/.exec(location.search);
  if (!q) return;
  function avisar() {
    var ok; try { ok = (localStorage.getItem('f33-interno') === '1') === (q[1] === '1'); } catch (e) { ok = false; }
    var d = document.createElement('div');
    d.setAttribute('role', 'status');
    d.style.cssText = 'position:fixed;left:50%;top:84px;transform:translateX(-50%);z-index:400;width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;'
      + 'padding:12px 18px;border-radius:4px;background:#0a1b36;color:#fff;border:1px solid #e2c99a;text-align:center;'
      + 'font:600 14px/1.4 ui-sans-serif,-apple-system,"Helvetica Neue",Arial,sans-serif;pointer-events:none';
    d.textContent = !ok ? 'No se pudo guardar el modo interno en este navegador.'
      : q[1] === '1' ? 'Modo interno activado: tus visitas en este navegador no se cuentan.' : 'Modo interno desactivado: tus visitas vuelven a contarse.';
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 6000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', avisar); else avisar();
})();

/* Saludo de temporada: una vez por sesión, en todas las páginas que cargan este archivo.
   Cada uno se enciende y se apaga solo (horas de Mazatlán). Para quitarlos: borrar este bloque y assets/saludo-temporada.js.
   ?saludo=navidad o ?saludo=anio lo muestra siempre, sin contar como visto; ?saludo=1 muestra el que toca o el siguiente. */
(function () {
  'use strict';
  var SALUDOS = [
    { id: 'navidad', desde: '2026-12-23T00:00:00-07:00', hasta: '2026-12-26T00:00:00-07:00' },
    { id: 'anio', desde: '2026-12-31T00:00:00-07:00', hasta: '2027-01-04T00:00:00-07:00' }
  ];
  var KEY = 'f33-saludo', q = /[?&]saludo=(\w+)/.exec(location.search), hoy = Date.now(), id = '';
  if (window.top !== window || /^\/(contacto|qr)(\/|$)/.test(location.pathname)) return; /* esas dos redirigen solas */
  SALUDOS.forEach(function (s) {
    if (q ? (q[1] === s.id || (q[1] === '1' && !id && (hoy < Date.parse(s.hasta) || s === SALUDOS[SALUDOS.length - 1])))
      : (hoy >= Date.parse(s.desde) && hoy < Date.parse(s.hasta))) id = s.id;
  });
  if (!id) return;
  function visto() { var v = sessionStorage.getItem(KEY); return v === id || (v === '1' && id === 'navidad'); } /* '1': marca de la primera versión */
  if (!q) { try { if (visto()) return; } catch (e) { return; } }
  function poner() {
    if (document.hidden) { document.addEventListener('visibilitychange', poner, { once: true }); return; } /* pestaña de fondo: espera a que la vean */
    if (!q) { try { sessionStorage.setItem(KEY, id); } catch (e) { return; } }
    var s = document.createElement('script'); s.src = '/assets/saludo-temporada.js'; s.setAttribute('data-tema', id); document.body.appendChild(s);
  }
  function cargar() { setTimeout(poner, 1200); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cargar); else cargar();
})();
