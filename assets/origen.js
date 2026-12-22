/* Faro 33 — código de origen para el mensaje de WhatsApp y para Pixel/GA4.
   1) Código de PÁGINA/BOTÓN: al hacer clic en un enlace wa.me se añade «(ref: <pagina>[-<boton>])» al final
      del texto (p. ej. cocinas-hero, inicio-fab). Es solo texto del mensaje: no guarda nada en el navegador.
      Se puede forzar con data-ref="…" en el enlace.
   2) Código de CANAL/CAMPAÑA (utm_source/utm_campaign/fbclid): se guarda en sessionStorage y se añade como
      «(ref: canal-campana)». Solo con consentimiento; si el visitante rechazó, no se guarda ni se añade.
   3) Pixel y GA4: este script publica el código en window.__f33cta (antes de que corran los manejadores de la página)
      y cada página lo envía como parámetro cta en el Lead de Meta y en generate_lead de GA4.
   No toca el href estático: la reescritura ocurre al hacer clic. */
(function () {
  'use strict';
  var KEY = 'f33-origen';
  var CHANNEL_KEY = 'f33-canal';

  /* Señal de ChatGPT: /assets/chatgpt-origen.js la calcula de forma síncrona, antes del primer
     ViewContent, en las páginas que la cargan. En el resto del sitio se trae desde aquí (defer) para
     conservar la marca de sesión; si ya está cargada no se duplica y nunca crea eventos. */
  if (!window.F33ChatGPT && !document.querySelector('script[src="/assets/chatgpt-origen.js"]')) {
    var f33cg = document.createElement('script');
    f33cg.src = '/assets/chatgpt-origen.js';
    f33cg.async = false;
    (document.head || document.documentElement).appendChild(f33cg);
  }

  function rejected() {
    try {
      var c = JSON.parse(localStorage.getItem('f33-consent') || 'null');
      return !!(c && c.c === 'no' && Date.now() - c.t < 31536e6);
    } catch (e) { return false; }
  }
  function param(name) {
    try { return new URLSearchParams(location.search).get(name) || ''; } catch (e) { return ''; }
  }
  function stored() {
    try { return sessionStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }
  function save(code) {
    try { sessionStorage.setItem(KEY, code); } catch (e) {}
  }
  function calc() {
    var src = param('utm_source').toLowerCase().replace(/^\s+|\s+$/g, '');
    var ch = '';
    if (src === 'facebook' || src === 'fb') ch = 'fb';
    else if (src === 'instagram' || src === 'ig') ch = 'ig';
    else if (src === 'google') ch = 'g';
    else if (src === 'whatsapp') ch = 'wa';
    else if (src) ch = src.replace(/[^a-z0-9]/g, '').slice(0, 6);
    if (!ch && param('fbclid')) ch = 'fb';
    if (!ch) return '';
    var camp = param('utm_campaign').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 14);
    return (ch + (camp ? '-' + camp : '')).slice(0, 22);
  }

  /* Atribución de la visita, independiente de las referencias en WhatsApp. */
  var HOST_CHANNELS = {
    'bing.com': 'bing', 'chatgpt.com': 'chatgpt', 'chat.openai.com': 'chatgpt',
    'perplexity.ai': 'perplexity', 'gemini.google.com': 'gemini', 'claude.ai': 'claude',
    'copilot.microsoft.com': 'copilot', 'instagram.com': 'instagram', 'facebook.com': 'facebook',
    'wa.me': 'whatsapp', 'whatsapp.com': 'whatsapp', 'duckduckgo.com': 'duckduckgo'
  };
  function siteHost(host) { return host.toLowerCase().replace(/^www\.|\.$/g, ''); }
  function matchesHost(host, domain) { return host === domain || host.endsWith('.' + domain); }
  function referrerChannel() {
    try {
      var ref = new URL(document.referrer);
      if (!/^https?:$/.test(ref.protocol)) return 'directo';
      var host = siteHost(ref.hostname);
      if (host === siteHost(location.hostname)) return 'directo';
      var domains = Object.keys(HOST_CHANNELS);
      for (var i = 0; i < domains.length; i++) {
        if (matchesHost(host, domains[i])) return HOST_CHANNELS[domains[i]];
      }
      var search = /(?:^|\.)(google|yahoo)\.(?:com|cat|[a-z]{2}|(?:com|co)\.[a-z]{2})$/.exec(host);
      return search ? search[1] : 'referido';
    } catch (e) { return 'directo'; }
  }
  function channelFromVisit() {
    if (param('gclid') || param('gbraid') || param('wbraid')) return 'google-ads';
    var src = param('utm_source').toLowerCase().trim();
    if (param('fbclid') || src === 'facebook' || src === 'fb') return 'facebook';
    if (src === 'instagram' || src === 'ig') return 'instagram';
    if (src.indexOf('chatgpt') !== -1) return 'chatgpt';
    /* Descarta correos, URLs y números de teléfono reconocibles antes de sanear. */
    var label = /@|:\/\/|^www\.|^\+?[\d\s().-]{7,}$/.test(src) ? '' : src.replace(/[^a-z0-9-]/g, '').slice(0, 20);
    return label || referrerChannel();
  }
  function sessionChannel() {
    try {
      var previous = sessionStorage.getItem(CHANNEL_KEY);
      if (/^[a-z0-9-]{1,20}$/.test(previous || '')) return previous;
    } catch (e) {}
    var canal = channelFromVisit();
    try { sessionStorage.setItem(CHANNEL_KEY, canal); } catch (e) {}
    return canal;
  }
  function withChannel(data, canal) {
    if (data && Object.prototype.hasOwnProperty.call(data, 'canal')) return data;
    return Object.assign({}, data, { canal: canal });
  }

  var local = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(location.hostname);
  var canMeasure = !local && !rejected() && !window.__f33bot && navigator.webdriver !== true;
  var canal = canMeasure && (!window.F33Q || window.F33Q.medir) ? sessionChannel() : '';
  if (canal) {
    window.__f33canal = canal;
    var gtagOriginal = window.gtag;
    if (typeof gtagOriginal === 'function') {
      window.gtag = function (command, event, data) {
        if (command === 'event' && (event === 'generate_lead' || event === 'view_item')) {
          if (rejected()) return;
          var args = [].slice.call(arguments);
          args[2] = withChannel(data, canal);
          return gtagOriginal.apply(this, args);
        }
        return gtagOriginal.apply(this, arguments);
      };
    }
  }

  /* ---------- código de página ---------- */
  var PAGES = {
    'servicios-profesionales': 'servicios',
    '': 'inicio', 'muebles': 'muebles', 'proyecto-integral': 'integral', 'proyectos-integrales': 'integrales', 'cocinas': 'cocinas',
    'acabados-de-pared': 'acabados', 'acabados-cotizacion': 'cotizador-muros', 'cortinas': 'cortinas', 'cortinas-cotizacion': 'cotizador-cortinas', 'centros-de-entretenimiento': 'centros', 'proyectos': 'proyectos',
    'nosotros': 'nosotros', 'contacto': 'contacto', 'cuestionario': 'cuestionario', 'caso-oshio': 'oshio', 'casa-en-la-colina': 'colina',
    'casa-quintas': 'quintas', 'un-rincon-cerca-del-cielo': 'rincon', 'un-pedacito-de-cielo': 'pedacito', 'casa-azul-faro': 'azul', 'habitaciones-infantiles': 'infantiles',
    'cocina-oxford': 'oxford', 'rincon-de-delicias': 'delicias', 'aviso-de-privacidad': 'aviso',
    'faro-33-en-breve': 'breve', 'blog': 'blog',
    'blog/cineteca-nacional-chapultepec': 'blog-cineteca'
  };
  function pageCode() {
    var segs = location.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (segs.length > 1 && segs[0] === 'centros-de-entretenimiento') return segs[1].replace(/[^a-z0-9-]/g, '').slice(0, 14) || 'centros';
    var k = segs[0] || '';
    if (k === 'blog' && segs.length > 1) return PAGES[segs.slice(0, 2).join('/')] || PAGES[k];
    return PAGES[k] || k.replace(/[^a-z0-9-]/g, '').slice(0, 14) || 'sitio';
  }
  var PAGE = pageCode();
  function buttonCode(a) {
    var d = a.getAttribute('data-ref');
    if (d) return d.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
    var part = '';
    if (a.classList && a.classList.contains('wa-fab')) part = 'fab';
    else if (a.closest('#residencial')) part = 'residencial';
    else if (a.closest('#comercial')) part = 'comercial';
    else if (a.closest('#contacto')) part = 'contacto';
    else if (a.closest('.hero')) part = 'hero';
    else if (a.closest('header, .hdr, .nav, .top')) part = 'menu';
    else if (a.closest('footer, .ftr, .foot')) part = 'pie';
    return (PAGE + (part ? '-' + part : '')).slice(0, 30);
  }

  /* ---------- reescritura del texto al hacer clic ---------- */
  function addMark(a, mark) {
    var href = a.getAttribute('href') || '';
    var u;
    try { u = new URL(href, location.href); } catch (err) { return; }
    var text = u.searchParams.get('text') || '';
    if (text.indexOf(mark) > -1) return;
    var q = href.indexOf('?');
    var hash = href.indexOf('#');
    var base = q < 0 ? (hash < 0 ? href : href.slice(0, hash)) : href.slice(0, q);
    var query = q < 0 ? '' : href.slice(q + 1, hash < 0 ? href.length : hash);
    var frag = hash < 0 ? '' : href.slice(hash);
    var parts = query ? query.split('&') : [];
    var extra = (text ? ' ' : '') + mark;
    var found = false;
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      var k = eq < 0 ? parts[i] : parts[i].slice(0, eq);
      if (k === 'text') {
        parts[i] = 'text=' + encodeURIComponent(text + extra);
        found = true;
        break;
      }
    }
    if (!found) parts.push('text=' + encodeURIComponent(text + extra));
    a.setAttribute('href', base + '?' + parts.join('&') + frag);
  }

  if (!window.F33Q) {
    var nuevo = calc();
    if (nuevo && !rejected()) save(nuevo);

  /* Escucha en window (fase de captura): corre ANTES que los manejadores de cada página, que disparan Lead/generate_lead. */
    window.__f33cta = '';
    window.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href*="wa.me"]') : null;
      if (!a) return;
      if (a.closest && a.closest('[data-compartir]')) return;
      var ref = buttonCode(a);
      window.__f33cta = ref;
      addMark(a, '(ref: ' + ref + ')');
      if (!rejected()) {
        var code = stored();
        if (code) addMark(a, '(ref: ' + code + ')');
      }
    }, true);
  }

/* Faro 33 — API de conversiones (servidor) para el Lead de WhatsApp.
   Envuelve fbq SOLO si el Pixel real está cargado (con consentimiento, fuera de localhost y de bots: en esos casos
   fbq es un stub y no se toca nada). En cada fbq('track','Lead',…) añade un eventID y envía el mismo evento al
   Worker de Cloudflare, que lo reenvía a Meta con ese event_id: Meta deduplica navegador y servidor.
   No se envía correo, teléfono ni ningún dato personal: solo cookies _fbp/_fbc, URL y parámetros del Lead. */
  var ENDPOINT = 'https://faro33-capi.faro33studio.workers.dev';
  var KEEP = ['value', 'currency', 'content_name', 'content_category', 'content_ids', 'cta', 'canal'];
  function real(f) { return typeof f === 'function' && (Array.isArray(f.queue) || typeof f.callMethod === 'function'); }
  function cookie(n) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function fbc() {
    var c = cookie('_fbc');
    if (c) return c;
    var m = location.search.match(/[?&]fbclid=([^&]+)/);
    return m ? 'fb.1.' + Date.now() + '.' + decodeURIComponent(m[1]) : '';
  }
  function ttclid() {
    var m = location.search.match(/[?&]ttclid=([^&]+)/);
    if (m) return decodeURIComponent(m[1]).slice(0, 200);
    try { return sessionStorage.getItem('f33-ttclid') || ''; } catch (e) { return ''; }
  }
  function send(id, data) {
    var custom = {};
    KEEP.forEach(function (k) { if (data && data[k] !== undefined) custom[k] = data[k]; });
    var body = JSON.stringify({
      event_name: 'Lead', event_id: id, url: location.href.slice(0, 500),
      fbp: cookie('_fbp'), fbc: fbc(), custom: custom,
      /* TikTok Events API (el Worker solo lo usa si tiene TIKTOK_PIXEL_ID y TIKTOK_TOKEN) */
      tt_event: /^\/cuestionario\//.test(location.pathname) ? 'Lead' : 'Contact',
      ttp: cookie('_ttp'), ttclid: ttclid()
    });
    try { fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' } }).catch(function () {}); } catch (e) {}
  }
  function install() {
    var orig = window.fbq;
    if (!canal || !real(orig) || orig.__f33capi) return;
    var wrapped = function () {
      var a = [].slice.call(arguments);
      if (a[0] === 'track' || a[0] === 'trackCustom') {
        if (rejected()) return;
        a[2] = withChannel(a[2], canal);
      }
      if (a[0] === 'track' && a[1] === 'Lead' && !window.F33Q) {
        try {
          var id = (a[3] && a[3].eventID) || ('l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
          a[3] = Object.assign({}, a[3], { eventID: id });
          send(id, a[2]);
        } catch (e) {}
      }
      return orig.apply(this, a);
    };
    for (var k in orig) { try { wrapped[k] = orig[k]; } catch (e) {} }
    /* fbevents.js puede llegar DESPUÉS y asigna callMethod en window.fbq (este envoltorio): hay que pasarlo al
       original, o las llamadas se quedan en una cola que ya nadie lee. */
    Object.defineProperty(wrapped, 'callMethod', { configurable: true, enumerable: true,
      get: function () { return orig.callMethod; }, set: function (v) { orig.callMethod = v; } });
    wrapped.__f33capi = true;
    if (window._fbq === orig) window._fbq = wrapped;
    window.fbq = wrapped;
  }
  install();


/* Faro 33 — TikTok Pixel y Microsoft Clarity (2026-11-26).
   Misma compuerta que Meta/GA4: NO carga si el visitante rechazó cookies, en localhost, ni con bots/automatización.
   Con el ID vacío no carga nada. Los IDs son públicos (como el del Pixel de Meta); los tokens viven solo en Cloudflare.
   TikTok replica los eventos de Meta con el MISMO event_id que recibe el Worker (deduplica navegador + servidor):
     fbq Lead al tocar WhatsApp  → ttq Contact      fbq Lead del cuestionario → ttq Lead
     fbq ViewContent             → ttq ViewContent  (además ttq.page() en cada página)
   Clarity no se carga en /cuestionario/ (formulario con datos personales). Sin datos personales en ningún evento. */
  var TIKTOK_PIXEL_ID = 'DC4I9CJC77U9PR64VN1G';   /* Events Manager de TikTok Ads (2026-11-26) */
  var CLARITY_ID = 'zk2s52vvan';   /* clarity.microsoft.com (2026-11-26) */

  if (!canMeasure || window.F33Q) return;

  /* ---------- Microsoft Clarity ---------- */
  if (CLARITY_ID && !/^\/cuestionario\//.test(location.pathname)) {
    (function (c, l, a, r, i, t, y) {
      c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
      t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
      y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
    })(window, document, 'clarity', 'script', CLARITY_ID);
  }

  /* ---------- TikTok Pixel ---------- */
  if (!TIKTOK_PIXEL_ID) return;
  try {
    var tc = (location.search.match(/[?&]ttclid=([^&]+)/) || [])[1];
    if (tc) sessionStorage.setItem('f33-ttclid', decodeURIComponent(tc).slice(0, 200));
  } catch (e) {}

  /* Código base oficial de TikTok (cola hasta que cargue events.js). */
  !function (w, d, t) {
    w.TiktokAnalyticsObject = t; var ttq = w[t] = w[t] || [];
    ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];
    ttq.setAndDefer = function (t, e) { t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))); }; };
    for (var i = 0; i < ttq.methods.length; i++) ttq.setAndDefer(ttq, ttq.methods[i]);
    ttq.instance = function (t) { for (var e = ttq._i[t] || [], n = 0; n < ttq.methods.length; n++) ttq.setAndDefer(e, ttq.methods[n]); return e; };
    ttq.load = function (e, n) {
      var r = 'https://analytics.tiktok.com/i18n/pixel/events.js';
      ttq._i = ttq._i || {}; ttq._i[e] = []; ttq._i[e]._u = r; ttq._t = ttq._t || {}; ttq._t[e] = +new Date; ttq._o = ttq._o || {}; ttq._o[e] = n || {};
      var s = d.createElement('script'); s.type = 'text/javascript'; s.async = !0; s.src = r + '?sdkid=' + e + '&lib=' + t;
      var f = d.getElementsByTagName('script')[0]; f.parentNode.insertBefore(s, f);
    };
    ttq.load(TIKTOK_PIXEL_ID);
    ttq.page();
  }(window, document, 'ttq');

  function props(p) {
    var o = {};
    if (!p) return o;
    if (p.value !== undefined) o.value = p.value;
    if (p.currency) o.currency = p.currency;
    if (p.content_name) o.content_name = String(p.content_name).slice(0, 100);
    if (p.content_category) o.content_category = String(p.content_category).slice(0, 100);
    if (Array.isArray(p.content_ids) && p.content_ids.length) { o.content_id = String(p.content_ids[0]); o.content_type = 'product'; }
    if (p.tipo_proyecto) o.description = 'Cuestionario ' + String(p.tipo_proyecto).slice(0, 40);
    return o;
  }
  function mirror(args) {
    if (args[0] !== 'track' || rejected()) return;
    var p = args[2], id = args[3] && args[3].eventID;
    if (args[1] === 'ViewContent') {
      window.ttq.track('ViewContent', props(p), id ? { event_id: id } : undefined);
      return true;
    }
    if (args[1] === 'Lead') {
      var ev = /^\/cuestionario\//.test(location.pathname) ? 'Lead' : 'Contact';
      window.ttq.track(ev, props(p), id ? { event_id: id } : undefined);
    }
  }

  /* ViewContent que la página disparó ANTES de cargar este script (sigue en la cola del stub de Meta). */
  try {
    var q = window.fbq && window.fbq.queue;
    if (Array.isArray(q)) q.forEach(function (c) { if (c && c[0] === 'track' && c[1] === 'ViewContent' ) mirror([].slice.call(c)); });
  } catch (e) {}

  /* Envuelve fbq por FUERA del envoltorio de la API de conversiones: crea el event_id del Lead aquí, para que
     Meta (navegador y servidor) y TikTok usen el mismo. */
  var orig = window.fbq;
  if (!real(orig) || orig.__f33tt) return;
  var wrapped = function () {
    var a = [].slice.call(arguments);
    try {
      if (a[0] === 'track' && a[1] === 'Lead' && !(a[3] && a[3].eventID)) {
        a[3] = Object.assign({}, a[3], { eventID: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10) });
      }
      mirror(a);
    } catch (e) {}
    return orig.apply(this, a);
  };
  for (var k in orig) { try { wrapped[k] = orig[k]; } catch (e) {} }
  /* fbevents.js puede llegar DESPUÉS y asigna callMethod en window.fbq (este envoltorio): hay que pasarlo al
     original, o las llamadas se quedan en una cola que ya nadie lee. */
  Object.defineProperty(wrapped, 'callMethod', { configurable: true, enumerable: true,
    get: function () { return orig.callMethod; }, set: function (v) { orig.callMethod = v; } });
  wrapped.__f33tt = true;
  if (window._fbq === orig) window._fbq = wrapped;
  window.fbq = wrapped;
})();
