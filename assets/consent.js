/* Faro 33 — aviso de cookies (México, LFPDPPP).
   Modelo: consentimiento tácito + opción clara de rechazo para analítica y publicidad.
   - Barra no bloqueante, a todo el ancho en móvil y con altura disponible para el botón de WhatsApp.
   - "Aceptar" la oculta. "Rechazar" apaga GA4, Meta Pixel, TikTok Pixel y Clarity desde ese momento y en visitas futuras
     (el bloqueo anticipado vive en el <head> de cada página: ver F33_CONSENT_EARLY en CLAUDE.md).
   - Cualquier enlace con [data-cookie-prefs] vuelve a abrir la barra.
   La elección se guarda 12 meses en localStorage ('f33-consent'). */
(function () {
  'use strict';
  var KEY = 'f33-consent', GA = 'G-91L2N1S9T3', YEAR = 365 * 864e5;
  var doc = document;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function read() {
    try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Date.now() - v.t < YEAR ? v : null; }
    catch (e) { return null; }
  }
  function save(c) { try { localStorage.setItem(KEY, JSON.stringify({ c: c, t: Date.now() })); } catch (e) {} }

  var css = ''
    + '.f33c{position:fixed;left:16px;bottom:16px;z-index:70;width:min(470px,calc(100vw - 32px));display:flex;align-items:center;gap:14px;'
    + 'padding:10px 10px 10px 16px;border-radius:16px;color:#fff;background:rgba(10,27,54,.94);--lg-alpha:.86;'
    + 'font-family:ui-sans-serif,-apple-system,"Inter","Helvetica Neue",Arial,sans-serif;font-size:12px;line-height:1.45;letter-spacing:.01em;'
    + 'box-shadow:0 12px 32px -12px rgba(10,27,54,.55);opacity:0;transform:translateY(12px);pointer-events:none;'
    + 'transition:opacity .45s cubic-bezier(.2,.7,.2,1),transform .55s cubic-bezier(.3,1.2,.5,1)}'
    + '.f33c.on{opacity:1;transform:none;pointer-events:auto}'
    + '.f33c>*{position:relative;z-index:1}'
    + '.f33c p{margin:0;flex:1 1 auto;min-width:0;color:rgba(255,255,255,.86)}'
    + '.f33c a{color:#E2C99A;text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:1px}'
    + '.f33c a:hover{color:#fff}'
    + '.f33c .bt{display:flex;gap:6px;flex:0 0 auto}'
    + '.f33c button{position:relative;min-height:32px;padding:0 13px;border-radius:999px;cursor:pointer;font:inherit;font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;white-space:nowrap;transition:background .2s,color .2s,border-color .2s}'
    + '.f33c button::after{content:"";position:absolute;inset:-6px -3px}' /* área táctil ≥ 44 px */
    + '.f33c .no{background:none;border:1px solid rgba(255,255,255,.28);color:rgba(255,255,255,.82)}'
    + '.f33c .no:hover{border-color:#fff;color:#fff}'
    + '.f33c .ok{background:#E2C99A;border:1px solid #E2C99A;color:#0E2547}'
    + '.f33c .ok:hover{background:#fff;border-color:#fff}'
    + '.f33c button:focus-visible,.f33c a:focus-visible{outline:2px solid #E2C99A;outline-offset:2px}'
    + '@media (max-width:640px){.f33c{left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom,0px));width:auto;flex-direction:column;align-items:stretch;gap:6px;padding:8px 10px;border-radius:14px;font-size:11px;line-height:1.35}'
    + '.f33c .bt button{flex:1}}'
    + '@media (min-width:900px){.f33c{left:auto;right:28px;bottom:calc(94px + env(safe-area-inset-bottom,0px));width:min(470px,calc(100vw - 56px))}}'
    + (reduce ? '.f33c{transition:none;transform:none}' : '');

  var bar = null, showTimer;
  function build() {
    var st = doc.createElement('style'); st.textContent = css; doc.head.appendChild(st);
    bar = doc.createElement('div');
    bar.className = 'f33c lg';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Aviso de cookies');
    bar.innerHTML = '<p>Usamos cookies para medir visitas y mejorar nuestros anuncios. '
      + '<a href="/aviso-de-privacidad/#cookies">Aviso de privacidad</a></p>'
      + '<div class="bt"><button type="button" class="no">Rechazar</button><button type="button" class="ok">Aceptar</button></div>';
    doc.body.appendChild(bar);
    bar.querySelector('.ok').addEventListener('click', function () { choose('ok'); });
    bar.querySelector('.no').addEventListener('click', function () { choose('no'); });
  }
  function publishHeight() {
    doc.documentElement.style.setProperty('--f33c-h', (bar.offsetHeight + 8) + 'px');
  }
  function show(delay) {
    if (!bar) build();
    clearTimeout(showTimer);
    showTimer = setTimeout(function () {
      bar.classList.add('on');
      publishHeight();
      doc.documentElement.classList.add('f33c-on');
      window.addEventListener('resize', publishHeight);
    }, delay || 0);
  }
  function hide() {
    clearTimeout(showTimer);
    if (bar) bar.classList.remove('on');
    doc.documentElement.style.removeProperty('--f33c-h');
    doc.documentElement.classList.remove('f33c-on');
    window.removeEventListener('resize', publishHeight);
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
      if (t) { e.preventDefault(); show(0); }
    });
    if (!read()) show(4000); /* deja ver el hero primero (4 s); nunca bloquea */
  }
  window.f33Consent = { open: function () { show(0); } };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})();
