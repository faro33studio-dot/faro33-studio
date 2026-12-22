'use strict';
/* ?interno=1 debe apagar la medición en TODAS las páginas que miden, recordarse sin parámetro y quitarse con ?interno=0.
   Uso: node herramientas/origen/prueba_interno.js */
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const raiz = path.join(__dirname, '../..');
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile Safari/604.1';
const almacen = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };
function correr(codigo, search, ls) {
  const w = { localStorage: ls, sessionStorage: almacen(), location: { hostname: 'faro33studio.com', search, pathname: '/', href: 'https://faro33studio.com/' + search },
    navigator: { userAgent: UA, webdriver: false }, URLSearchParams, encodeURIComponent, Date, JSON, Math };
  const nodo = () => ({ parentNode: { insertBefore() {} } });
  w.document = { referrer: '', title: '', head: { append() {}, appendChild() {} }, createElement: nodo, getElementsByTagName: () => [nodo()] };
  w.window = w; vm.createContext(w); vm.runInContext(codigo, w);
  return { bot: !!w.__f33bot, ga: w['ga-disable-G-HPXKBVSZ5D'] === true && w['ga-disable-G-91L2N1S9T3'] === true, medir: w.F33Q ? w.F33Q.medir : null };
}
const paginas = execSync("git ls-files '*.html'", { cwd: raiz, encoding: 'utf8' }).trim().split('\n');
let n = 0;
for (const f of paginas) {
  const html = fs.readFileSync(path.join(raiz, f), 'utf8');
  if (!/883854600914341|G-HPXKBVSZ5D/.test(html)) { console.log('no mide: ' + f); continue; }
  const bloque = (html.match(/<script>\s*\/\* F33_CONSENT_EARLY[\s\S]*?<\/script>/) || [''])[0].replace(/<\/?script>/g, '');
  assert.ok(bloque, f + ': falta F33_CONSENT_EARLY');
  const qr = f === 'qr/index.html' ? html.match(/<script>\s*(\(function\(\)\{\s*var raw=[\s\S]*?)<\/script>/)[1] : '';
  const ls = almacen(), r = s => correr(bloque + '\n' + qr, s, ls);
  let x = r(''); assert.ok(!x.bot && !x.ga && x.medir !== false, f + ': una visita normal debe medirse');
  x = r('?interno=1'); assert.ok(x.bot && x.ga && !x.medir, f + ': ?interno=1 debe apagar');
  x = r(''); assert.ok(x.bot && x.ga && !x.medir, f + ': debe recordarse');
  x = r('?utm_source=a&interno=0'); assert.ok(!x.bot && !x.ga && x.medir !== false, f + ': ?interno=0 debe reactivar');
  assert.match(html, /assets\/consent\.js/, f + ': falta consent.js');
  n++;
}
console.log('OK modo interno en ' + n + ' páginas.');
