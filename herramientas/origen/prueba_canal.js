'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = new vm.Script(fs.readFileSync(path.join(__dirname, '../../assets/origen.js'), 'utf8'));
const key = 'f33-canal';
const base = 'https://faro33studio.com/';
const rejection = JSON.stringify({ c: 'no', t: Date.now() });

function visit({ url = base, referrer = '', session = new Map(), local = new Map(), stub = false, qr } = {}) {
  const pixels = [], ga = [], requests = [], clicks = [], scripts = [];
  function original(...args) {
    if (original.callMethod) return original.callMethod(...args);
    if (!stub) pixels.push(args);
  }
  if (!stub) original.queue = [];
  const storage = map => ({
    getItem: name => map.get(name) ?? null,
    setItem: (name, value) => map.set(name, value)
  });
  const context = {
    URL, URLSearchParams,
    location: new URL(url),
    document: {
      referrer,
      cookie: '',
      createElement: () => ({}),
      querySelector: () => null,
      head: { appendChild: () => {} },
      getElementsByTagName: () => [{ parentNode: { insertBefore: element => scripts.push(element.src) } }]
    },
    navigator: { webdriver: false },
    localStorage: storage(local),
    sessionStorage: storage(session),
    fbq: original,
    _fbq: original,
    gtag: (...args) => ga.push(args),
    F33Q: qr,
    F33ChatGPT: {},
    addEventListener: (name, callback) => { if (name === 'click') clicks.push(callback); },
    fetch: (_url, request) => { requests.push(JSON.parse(request.body)); return Promise.resolve(); }
  };
  context.window = context;
  script.runInNewContext(context);
  return { context, session, local, pixels, ga, requests, clicks, scripts, original };
}

function test(label, run) {
  run();
  console.log('✓ ' + label);
}

const arrivals = [
  ['gclid antes de fbclid y UTM', '?gclid=1&fbclid=2&utm_source=ig', '', 'google-ads'],
  ['gbraid', '?gbraid=1', '', 'google-ads'],
  ['wbraid', '?wbraid=1', '', 'google-ads'],
  ['fbclid antes de UTM', '?fbclid=1&utm_source=ig', '', 'facebook'],
  ['utm facebook/fb', '?utm_source=FB', '', 'facebook'],
  ['utm instagram/ig', '?utm_source=IG', '', 'instagram'],
  ['utm chatgpt', '?utm_source=Links-ChatGPT', '', 'chatgpt'],
  ['UTM saneada y limitada a 20 caracteres', '?utm_source=%20Boletin-2026_Hola*123456789%20', '', 'boletin-2026hola1234'],
  ['utm omitida si parece correo', '?utm_source=persona%40ejemplo.com', '', 'directo'],
  ['utm tiene prioridad sobre el referrer', '?utm_source=boletin', 'https://bing.com/', 'boletin'],
  ['referrer google.com.mx', '', 'https://www.google.com.mx/search?q=privado', 'google'],
  ['referrer bing', '', 'https://www.bing.com/search', 'bing'],
  ['referrer chatgpt.com', '', 'https://chatgpt.com/c/conversacion', 'chatgpt'],
  ['referrer chat.openai.com', '', 'https://chat.openai.com/', 'chatgpt'],
  ['referrer perplexity', '', 'https://www.perplexity.ai/', 'perplexity'],
  ['referrer gemini queda fuera de google', '', 'https://gemini.google.com/', 'gemini'],
  ['referrer claude', '', 'https://claude.ai/', 'claude'],
  ['referrer copilot', '', 'https://copilot.microsoft.com/', 'copilot'],
  ['referrer l.instagram.com', '', 'https://l.instagram.com/?u=privado', 'instagram'],
  ['referrer m.facebook.com', '', 'https://m.facebook.com/', 'facebook'],
  ['referrer l.facebook.com', '', 'https://l.facebook.com/', 'facebook'],
  ['referrer wa.me', '', 'https://wa.me/ejemplo', 'whatsapp'],
  ['referrer whatsapp.com', '', 'https://web.whatsapp.com/', 'whatsapp'],
  ['referrer duckduckgo', '', 'https://duckduckgo.com/', 'duckduckgo'],
  ['referrer yahoo', '', 'https://mx.search.yahoo.com/', 'yahoo'],
  ['referrer externo con Google en ruta y query', '', 'https://ejemplo.test/google.com?utm_source=google', 'referido'],
  ['host con prefijo engañoso', '', 'https://chatgpt.com.ejemplo.test/', 'referido'],
  ['referrer interno sin canal previo', '', 'https://www.faro33studio.com/proyectos/', 'directo'],
  ['sin parámetros ni referrer', '', '', 'directo']
];
for (const [label, query, referrer, expected] of arrivals) {
  test(label, () => {
    const { context, session } = visit({ url: base + query, referrer });
    assert.equal(context.__f33canal, expected);
    assert.equal(session.get(key), expected);
  });
}

test('el canal se conserva al navegar dentro del sitio, sin referrer y con una UTM posterior', () => {
  const { session } = visit({ referrer: 'https://www.bing.com/' });
  for (const [url, referrer] of [
    [base + 'proyectos/', 'https://www.faro33studio.com/'],
    [base + 'contacto/', ''],
    [base + 'cocinas/?gclid=2', 'https://www.google.com/']
  ]) {
    assert.equal(visit({ url, referrer, session }).context.__f33canal, 'bing');
    assert.equal(session.get(key), 'bing');
  }
});

test('rechazo: sin almacenamiento, canal ni envío; el stub queda intacto', () => {
  const local = new Map([['f33-consent', rejection]]);
  const site = visit({ url: base + '?gclid=1', local, stub: true });
  assert.equal(site.context.__f33canal, undefined);
  assert.equal(site.session.size, 0);
  assert.equal(site.context.fbq, site.original);
  site.context.fbq('track', 'Lead', {});
  assert.equal(site.requests.length, 0);
  assert.equal(site.scripts.length, 0);
  assert.equal(site.ga.length, 0);
});

test('localhost y enlace QR de prueba: sin canal ni solicitudes de medición', () => {
  for (const options of [
    { url: 'http://localhost:8080/?gclid=1', stub: true },
    { url: base + 'qr/?o=prueba-uno', qr: { medir: false }, stub: true }
  ]) {
    const site = visit(options);
    assert.equal(site.context.__f33canal, undefined);
    assert.equal(site.session.size, 0);
    assert.equal(site.scripts.length, 0);
    assert.equal(site.context.fbq, site.original);
  }
});

test('Meta y CAPI: PageView, eventos estándar y personalizados, canal previo y Lead deduplicado', () => {
  const { context, original, pixels, requests } = visit({ url: base + '?fbclid=1' });
  const product = { content_name: 'Cocina' };
  context.fbq('track', 'PageView');
  context.fbq('track', 'ViewContent', product);
  context.fbq('trackCustom', 'Galeria', { canal: 'manual' });
  assert.equal(requests.length, 0);
  context.fbq('track', 'Lead', { value: 1660, currency: 'MXN', cta: 'inicio-fab' }, { eventID: 'lead-123' });
  context.fbq('track', 'Lead', { canal: 'manual' });
  assert.deepEqual(pixels.map(event => event[2].canal), ['facebook', 'facebook', 'manual', 'facebook', 'manual']);
  assert.equal(product.canal, undefined);
  assert.deepEqual(requests[0].custom, { value: 1660, currency: 'MXN', cta: 'inicio-fab', canal: 'facebook' });
  assert.equal(requests[0].event_id, 'lead-123');
  assert.equal(pixels[3][3].eventID, requests[0].event_id);
  assert.equal(context.ttq.at(-2)[3].event_id, requests[0].event_id);
  assert.ok(requests[1].event_id);
  assert.equal(pixels[4][3].eventID, requests[1].event_id);
  assert.equal(requests[1].custom.canal, 'manual');
  assert.equal(context.fbq, context._fbq);
  const callMethod = (...args) => pixels.push(args);
  context.fbq.callMethod = callMethod;
  assert.equal(original.callMethod, callMethod);
  context.fbq('consent', 'grant');
  assert.deepEqual(pixels.at(-1), ['consent', 'grant']);
});

test('GA4: solo generate_lead y view_item reciben canal', () => {
  const { context, ga } = visit({ url: base + '?gclid=1' });
  context.gtag('event', 'generate_lead', { cta: 'inicio-fab' });
  context.gtag('event', 'view_item', { items: [{ item_id: 'cocina' }] });
  context.gtag('event', 'gallery_swipe', { foto: 2 });
  assert.equal(ga[0][2].canal, 'google-ads');
  assert.equal(ga[0][2].cta, 'inicio-fab');
  assert.equal(ga[1][2].canal, 'google-ads');
  assert.equal(ga[1][2].items[0].item_id, 'cocina');
  assert.deepEqual(ga[2], ['event', 'gallery_swipe', { foto: 2 }]);
});

test('rechazo durante la visita bloquea nuevos eventos con canal', () => {
  const { context, local, ga, pixels, requests } = visit();
  local.set('f33-consent', rejection);
  context.fbq('track', 'Lead');
  context.fbq('trackCustom', 'Galeria');
  context.gtag('event', 'generate_lead');
  assert.equal(pixels.length + requests.length + ga.length, 0);
});

test('QR recibe canal sin incorporar CAPI, TikTok, Clarity ni referencias de WhatsApp', () => {
  const site = visit({ url: base + 'qr/?o=local-demo', qr: { medir: true } });
  site.context.fbq('trackCustom', 'ContactoQR', { origen: 'local-demo' });
  site.context.gtag('event', 'generate_lead', { origen: 'local-demo' });
  assert.equal(site.pixels[0][2].canal, 'directo');
  assert.equal(site.ga[0][2].canal, 'directo');
  assert.equal(site.requests.length + site.scripts.length + site.clicks.length, 0);
});

test('WhatsApp conserva la referencia de botón y el código de campaña existente', () => {
  const { context, clicks } = visit({ url: base + '?utm_source=instagram&utm_campaign=Primavera&gclid=1' });
  const attrs = { href: 'https://wa.me/123?text=Hola', 'data-ref': 'inicio-fab' };
  const link = { getAttribute: name => attrs[name], setAttribute: (name, value) => { attrs[name] = value; } };
  clicks[0]({ target: { closest: () => link } });
  assert.equal(context.__f33canal, 'google-ads');
  assert.equal(context.__f33cta, 'inicio-fab');
  assert.equal(new URL(attrs.href).searchParams.get('text'), 'Hola (ref: inicio-fab) (ref: ig-primavera)');
});

console.log('Todos los casos pasaron.');
