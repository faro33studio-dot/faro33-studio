/* Faro 33 — señal de llegada desde ChatGPT.
   Debe cargarse SIN defer y ANTES del bloque de Meta Pixel en las páginas que quieran atribuir
   su primer ViewContent. No crea eventos, no habla con terceros y no guarda datos personales.

   Señal: utm_source normalizado a minúsculas exactamente «chatgpt.com», o el hostname exacto del
   referrer «chatgpt.com» / «chat.openai.com» (sin sufijos). La marca es solo '1' en
   sessionStorage.f33-chatgpt y se guarda únicamente con consentimiento aceptado; sin él la
   bienvenida se puede mostrar en esa carga, pero no se persiste nada. El cierre vive en otra clave
   (sessionStorage.f33-chatgpt-cerrado) y no borra la atribución. Si el almacenamiento falla, ambas
   cosas funcionan en memoria durante la carga actual. */
(function () {
  'use strict';
  var KEY = 'f33-chatgpt';
  var CLOSED = 'f33-chatgpt-cerrado';
  var YEAR = 31536e6;
  var memMark = false;
  var memClosed = false;

  function consent() {
    try { return JSON.parse(localStorage.getItem('f33-consent') || 'null'); } catch (e) { return null; }
  }
  function vigente() {
    var c = consent();
    if (!c || typeof c.t !== 'number' || Date.now() - c.t >= YEAR) return null;
    return (c.c === 'ok' || c.c === 'si' || c.c === 'no') ? c : null;
  }
  /* consent.js guarda «ok» al aceptar y «no» al rechazar. */
  function permite() { var c = vigente(); return !!(c && (c.c === 'ok' || c.c === 'si')); }
  function rechazo() { var c = vigente(); return !!(c && c.c === 'no'); }

  function sget(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function sset(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  function sdel(k) { try { sessionStorage.removeItem(k); } catch (e) {} }

  function host(r) {
    try { return new URL(r).hostname; } catch (e) { return ''; }
  }
  function senalDirecta() {
    var src = '';
    try { src = (new URLSearchParams(location.search).get('utm_source') || '').toLowerCase(); } catch (e) {}
    if (src === 'chatgpt.com') return true;
    var h = host(document.referrer);
    return h === 'chatgpt.com' || h === 'chat.openai.com';
  }
  function marcada() { return memMark || sget(KEY) === '1'; }
  function cerrada() { return memClosed || sget(CLOSED) === '1'; }

  function recordar() {
    if (!senalDirecta() || !permite()) return false;
    memMark = true;
    sset(KEY, '1');
    return true;
  }
  function borrar() { memMark = false; sdel(KEY); }

  /* Atribución para los parámetros origen_ia: señal (directa o de sesión) y sin rechazo. */
  function atribucion() { return !rechazo() && (senalDirecta() || marcada()); }
  function activa() { return senalDirecta() || marcada(); }
  function activaVisible() { return activa() && !cerrada(); }

  /* Al cargar, la marca queda lista antes del primer ViewContent de la página. */
  function sincronizar() {
    if (rechazo()) borrar();
    else if (permite()) recordar();
  }
  sincronizar();

  /* consent.js no recarga al aceptar por primera vez: al pulsar su barra se guarda la señal que
     todavía esté disponible en esta carga, o se borra si se rechaza. No se edita consent.js. */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('.f33c .ok, .f33c .no') : null;
    if (!t) return;
    window.setTimeout(sincronizar, 0);
  }, true);

  window.F33ChatGPT = {
    signal: senalDirecta,
    active: activaVisible,
    attribution: atribucion,
    allows: function () { return !rechazo(); },
    remember: sincronizar,
    close: function () { memClosed = true; sset(CLOSED, '1'); },
    closed: cerrada,
    clear: borrar
  };
})();
