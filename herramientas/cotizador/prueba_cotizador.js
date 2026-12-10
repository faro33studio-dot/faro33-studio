'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const archivo = path.join(__dirname, '../../cortinas-cotizacion/index.html');
const html = fs.readFileSync(archivo, 'utf8');
const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), ([, contenido]) => contenido);
const bloqueDatos = scripts.find(contenido => /^\s*window\.COTIZADOR_DATOS\s*=/m.test(contenido));
const bloqueCotizador = scripts.find(contenido => /^  function calcular\(/m.test(contenido));
assert.ok(bloqueDatos, 'Falta el script de COTIZADOR_DATOS');
assert.ok(bloqueCotizador, 'Falta el script del cotizador');

const funcion = bloqueCotizador.match(/^  function calcular\([^\n]*\) \{[\s\S]*?^  \}/m);
assert.ok(funcion, 'No se pudo extraer calcular');
const contexto = vm.createContext({ window: {} });
vm.runInContext(bloqueDatos, contexto);
const calcular = vm.runInContext('(' + funcion[0] + ')', contexto);
const datos = contexto.window.COTIZADOR_DATOS;

const preciosEsperados = {
  blackout: [11910, 6515],
  semi: [10279, 5646],
  traslucida: [8501, 4697],
  doble: [20061, 10862]
};
const montos = new Set();
for (const [tela, [normal, minimo]] of Object.entries(preciosEsperados)) {
  const cotizar = (ancho, alto) => calcular({ tela, ancho, alto }, datos);
  assert.equal(cotizar(3, 2.6), normal, tela + ' a 3.00 × 2.60');
  assert.equal(cotizar(1, 2), minimo, tela + ' a 1.00 × 2.00');
  assert.equal(cotizar(1.6, 2.6), minimo, tela + ' a 1.60 × 2.60');
  montos.add(normal).add(minimo);
  console.log('OK ' + datos.telas[tela].nombre + ' · 3.00 × 2.60 = ' + normal + ' MXN · mínimo = ' + minimo + ' MXN');
}

assert.deepEqual(Array.from(datos.telas.doble.capas), ['blackout', 'traslucida']);
assert.equal(datos.telas.doble.precio_m2, datos.telas.blackout.precio_m2 + datos.telas.traslucida.precio_m2);
const subtotalDoble = 3 * 2.6 * (datos.telas.blackout.precio_m2 + datos.telas.traslucida.precio_m2);
assert.equal(calcular({ tela: 'doble', ancho: 3, alto: 2.6 }, datos), Math.round(subtotalDoble + datos.instalacion.suma_fija));
console.log('OK Doble suma los precios por m² y aplica una sola instalación.');

assert.match(html, /<span[^>]+id="cz-real"[^>]+hidden><\/span>/);
assert.doesNotMatch(html, /\$\s*\d/);
for (const monto of montos) {
  for (const representacion of new Set([String(monto), monto.toLocaleString('es-MX')])) {
    const literal = representacion.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
    assert.doesNotMatch(html, new RegExp('(?<!\\d)' + literal + '(?!\\d)'), 'El HTML inicial contiene ' + representacion);
  }
}
console.log('OK HTML inicial sin importes de cotización y con #cz-real vacío y oculto.');
