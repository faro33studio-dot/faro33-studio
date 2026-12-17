import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..', '..');
const HTML = readFileSync(join(RAIZ, 'avance', 'index.html'), 'utf8');
const JS = readFileSync(join(RAIZ, 'assets', 'avance.js'), 'utf8');
const CSS = readFileSync(join(RAIZ, 'assets', 'avance.css'), 'utf8');

test('la tarjeta de pases no existe en el HTML inicial', () => {
  for (const texto of [
    'Lleva tu proyecto en el teléfono',
    'Agregar a Apple Wallet',
    'Agregar a Google Wallet',
    'Preparando tu pase',
    'bloque-pases',
    'pase-card'
  ]) {
    assert.equal(HTML.includes(texto), false, 'el HTML inicial ya trae: ' + texto);
  }
});

test('avance.js crea la tarjeta solo cuando pases trae algún true', () => {
  assert.match(JS, /function crearTarjetaPases\(pases\)/);
  assert.match(JS, /var apple = Boolean\(pases && pases\.apple === true\)/);
  assert.match(JS, /var google = Boolean\(pases && pases\.google === true\)/);
  assert.match(JS, /if \(!apple && !google\) return null;/);
  assert.match(JS, /function pintarPases\(pases\)/);
  assert.match(JS, /pintarPases\(datos\.pases\)/);
  // Se inserta después de etapas y antes de novedades.
  assert.match(JS,
    /document\.querySelector\('section\[aria-labelledby="novedades-rotulo"\]'\)/);
  assert.match(JS, /insertBefore\(seccion, novedades\)/);
});

test('detección de plataforma: iPhone/iPad, iPad como Mac táctil y Android', () => {
  assert.match(JS, /function plataformaDe\(agente, toques\)/);
  assert.match(JS, /\/iPad\|iPhone\|iPod\/i\.test/);
  assert.match(JS, /\/Macintosh\/i\.test\(ua\) && tactil > 1/);
  assert.match(JS, /\/Android\/i\.test\(ua\)/);
  assert.match(JS, /navigator\.maxTouchPoints/);
  // Computadora: los dos botones y la nota para abrirlo en el teléfono.
  assert.match(JS, /if \(PLATAFORMA === 'computadora'\) \{/);
  assert.match(JS, /'Ábrelo desde tu teléfono para guardarlo\.'/);
});

test('textos y estados pedidos, todos con textContent', () => {
  for (const texto of [
    "'Lleva tu proyecto en el teléfono'",
    "'Guárdalo en tu cartera y te avisamos cuando tu proyecto cambie de etapa.'",
    "'Agregar a Apple Wallet'",
    "'Agregar a Google Wallet'",
    "'Preparando tu pase…'",
    "'Reintentar'"
  ]) {
    assert.equal(JS.includes(texto), true, 'falta el texto ' + texto);
  }
  assert.equal(JS.includes('.textContent ='), true);
  for (const prohibido of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write']) {
    assert.equal(JS.includes(prohibido), false, 'no debe usarse ' + prohibido);
  }
});

test('el token nunca va en una URL de petición; solo el código en ?c=', () => {
  // Las tres URL de petición se construyen en funciones sin acceso a `token`.
  const desde = JS.indexOf('function urlCodigoApple()');
  const hasta = JS.indexOf('function iconoCartera()');
  assert.ok(desde > 0 && hasta > desde, 'no encontré los constructores de URL');
  const urls = JS.slice(desde, hasta);
  assert.equal(urls.includes('token'), false, 'una URL de pase usa el token');
  assert.match(urls, /return API \+ '\/avance\/pase\/apple\/codigo';/);
  assert.match(urls,
    /return API \+ '\/avance\/pase\/apple\?c=' \+ encodeURIComponent\(String\(codigo\)\);/);
  assert.match(urls, /return API \+ '\/avance\/pase\/google';/);

  assert.equal(JS.includes('/avance/#t='), false, 'el token no debe ir en la URL');
  assert.equal(/\btoken\s*\+|\+\s*token\b/.test(JS), false);
  assert.equal(/encodeURIComponent\s*\(\s*token\s*\)/.test(JS), false);

  // La descarga de Apple navega con el código; Google con el enlace de la API.
  assert.match(JS, /fetch\(urlCodigoApple\(\), \{/);
  assert.match(JS, /fetch\(urlPaseGoogle\(\), \{/);
  assert.match(JS, /location\.href = urlCanjeApple\(datos\.codigo\)/);
  assert.match(JS, /location\.href = datos\.enlace/);
  assert.equal(JS.includes('window.open'), false, 'nada de ventanas emergentes');
});

test('CSS real de la tarjeta, botones negros y reduced-motion sin animación', () => {
  for (const clase of ['.pases', '.pase-card', '.pase-linea', '.pase-acciones',
    '.wallet-btn', '.wallet-apple', '.wallet-google', '.pase-nota', '.pase-estado',
    '.pase-estado.cargando', '.pase-reintentar']) {
    assert.equal(CSS.includes(clase), true, 'falta el estilo ' + clase);
  }
  const boton = CSS.slice(CSS.indexOf('.wallet-btn {'), CSS.indexOf('.wallet-btn:hover'));
  assert.match(boton, /background: #000/);
  assert.match(boton, /border-radius: 12px/);
  assert.match(CSS, /@keyframes girar-pase/);
  assert.match(CSS,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.pase-estado\.cargando::after \{ animation: none; \}/);
});

test('sin analítica nueva ni recursos de terceros', () => {
  for (const prohibido of ['googletagmanager', 'google-analytics', 'connect.facebook',
    'fbq(', 'tiktok', 'clarity', 'hotjar', 'segment.io']) {
    assert.equal(JS.toLowerCase().includes(prohibido), false, 'incluye ' + prohibido);
    assert.equal(HTML.toLowerCase().includes(prohibido), false, 'incluye ' + prohibido);
  }
});
