'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

try {
  const archivo = path.join(__dirname, '../../acabados-cotizacion/index.html');
  const html = fs.readFileSync(archivo, 'utf8');
  const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), ([, contenido]) => contenido);
  const bloqueDatos = scripts.find(contenido => /^\s*var COTIZADOR_MUROS_DATOS\s*=/m.test(contenido));
  const bloqueCotizador = scripts.find(contenido => /function calcular\(\)/.test(contenido));
  assert.ok(bloqueDatos, 'Falta el script de COTIZADOR_MUROS_DATOS');
  assert.ok(bloqueCotizador, 'Falta el script del cotizador');

  function extraerFuncion(codigo, nombre) {
    const inicio = codigo.indexOf('function ' + nombre + '(');
    assert.ok(inicio >= 0, 'No se encontró la función ' + nombre);
    const abre = codigo.indexOf('{', inicio);
    let nivel = 0;
    for (let i = abre; i < codigo.length; i++) {
      if (codigo[i] === '{') nivel++;
      else if (codigo[i] === '}') {
        nivel--;
        if (nivel === 0) return codigo.slice(inicio, i + 1);
      }
    }
    throw new Error('No se pudo cerrar la función ' + nombre);
  }

  const contexto = vm.createContext({});
  vm.runInContext(bloqueDatos, contexto);
  vm.runInContext('var D = COTIZADOR_MUROS_DATOS; var st = null;', contexto);
  for (const nombre of ['precioDe', 'extra', 'calcular']) {
    vm.runInContext(extraerFuncion(bloqueCotizador, nombre), contexto);
  }
  const datos = vm.runInContext('COTIZADOR_MUROS_DATOS', contexto);
  assert.equal(datos.version, 1);
  assert.equal(datos.acabados.marmol.modelos[0].precio, 2800);
  assert.equal(datos.acabados.marmol.modelos[0].precio2800, 3200);
  assert.equal(datos.acabados.tapiz.precioRollo, 1450);
  assert.equal(datos.extras.ledMl, null);
  assert.equal(datos.extras.contacto, null);
  assert.equal(datos.indirectos, null);
  assert.equal(datos.minimo, null);

  function cotizar(estado) {
    contexto.st = {
      ac: estado.ac,
      mod: Object.assign({ lambrin: 'nogal', marmol: 'blanco' }, estado.mod || {}),
      a: estado.a,
      b: estado.b,
      pvc: !!estado.pvc,
      placas: estado.placas || 1,
      pvcOff: estado.pvcOff || 0,
      led: !!estado.led,
      ct: estado.ct || 0
    };
    return vm.runInContext('calcular()', contexto);
  }

  function conPrecio(nombre, estado, esperado, revisar) {
    const r = cotizar(estado);
    assert.equal(r.conPrecio, true, nombre + ' debe tener precio');
    assert.deepEqual(Array.from(r.faltan), [], nombre + ' no debe tener faltantes');
    assert.equal(r.importe, esperado, nombre + ' importe');
    if (revisar) revisar(r);
    console.log('OK ' + nombre + ' = $' + r.importe.toLocaleString('es-MX') + ' MXN');
  }

  function sinPrecio(nombre, estado, faltante, revisar) {
    const r = cotizar(estado);
    assert.equal(r.conPrecio, false, nombre + ' no debe tener precio');
    assert.ok(r.faltan.includes(faltante), nombre + ' debe reportar faltante ' + faltante);
    assert.equal(typeof r.importe, 'number', nombre + ' importe numérico interno');
    if (revisar) revisar(r);
    console.log('OK ' + nombre + ' = sin precio (' + r.faltan.join(', ') + ')');
  }

  /* Tabla de casos */
  conPrecio('Tapiz 3.20 × 2.60', { ac: 'tapiz', a: 3.2, b: 2.6 }, 4350, r => {
    assert.equal(r.rollos, 3); assert.equal(r.tiras, 7);
  });
  conPrecio('Tapiz 6.00 × 3.40', { ac: 'tapiz', a: 6, b: 3.4 }, 8700, r => {
    assert.equal(r.rollos, 6); assert.equal(r.tiras, 12);
  });
  conPrecio('Tapiz 1.00 × 2.40', { ac: 'tapiz', a: 1, b: 2.4 }, 1450, r => {
    assert.equal(r.rollos, 1);
  });
  conPrecio('Placa blanca 3.20 × 2.40', { ac: 'marmol', mod: { marmol: 'blanco' }, a: 3.2, b: 2.4 }, 8400, r => {
    assert.equal(r.placaAlto, 2440); assert.equal(r.placas, 3);
  });
  conPrecio('Placa negra 4.00 × 2.60', { ac: 'marmol', mod: { marmol: 'negro' }, a: 4, b: 2.6 }, 12800, r => {
    assert.equal(r.placaAlto, 2800); assert.equal(r.placas, 4);
  });
  conPrecio('Lambrín nogal 3.20 × 2.60', { ac: 'lambrin', mod: { lambrin: 'nogal' }, a: 3.2, b: 2.6 }, 8000, r => {
    assert.equal(r.piezas, 20);
  });
  conPrecio('Lambrín 4.00 × 2.60 + 1 placa centrada', { ac: 'lambrin', mod: { lambrin: 'nogal', marmol: 'blanco' }, a: 4, b: 2.6, pvc: true, placas: 1 }, 10400, r => {
    assert.equal(r.piezas, 18); assert.equal(r.placas, 1); assert.equal(r.izq, 1390); assert.equal(r.der, 1390);
  });
  conPrecio('Placa 3.20 × 2.40 + LED (aparte)', { ac: 'marmol', mod: { marmol: 'blanco' }, a: 3.2, b: 2.4, led: true }, 8400, r => {
    assert.deepEqual(Array.from(r.aparte), ['luz LED']);
    assert.equal(r.placaAlto, 2440); assert.equal(r.placas, 3);
  });
  conPrecio('Microcemento 3.20 × 2.50', { ac: 'micro', a: 3.2, b: 2.5 }, 6000);
  sinPrecio('Molduras 3.20 × 2.60', { ac: 'molduras', a: 3.2, b: 2.6 }, 'acabado');
  console.log('OK Tabla de casos de cálculo: 10 de 10.');

  /* HTML y medición */
  assert.match(html, /<meta name="robots" content="noindex,follow">/, 'Falta meta robots noindex,follow');
  assert.match(html, /<link rel="canonical" href="https:\/\/faro33studio\.com\/acabados-cotizacion\/">/, 'Falta canonical');
  assert.match(html, /<title>Cotiza tu muro · Faro 33 Studio<\/title>/, 'Título incorrecto');
  assert.equal((html.match(/<h1\b/gi) || []).length, 1, 'Debe haber un solo <h1>');
  assert.match(html, /F33_CONSENT_EARLY/, 'Falta F33_CONSENT_EARLY');
  assert.match(html, /G-91L2N1S9T3/, 'Falta GA4 G-91L2N1S9T3');
  assert.match(html, /G-HPXKBVSZ5D/, 'Falta GA4 G-HPXKBVSZ5D');
  assert.match(html, /883854600914341/, 'Falta Pixel 883854600914341');
  assert.match(html, /526675402559/, 'Falta el número de WhatsApp');
  assert.match(html, /content_category: 'Cotizador muros'/, 'Falta ViewContent de Cotizador muros');
  assert.match(html, /gtag\('event', 'view_item'/, 'Falta view_item de GA4');
  console.log('OK noindex, canonical, un solo h1, consentimiento, GA4 doble y Pixel.');

  const inicioPrecio = html.indexOf('<div class="precio" id="precio">');
  assert.ok(inicioPrecio >= 0, 'Falta el bloque de precio');
  const finPrecio = html.indexOf('</div>', inicioPrecio);
  const bloquePrecio = html.slice(inicioPrecio, finPrecio + 6);
  for (const prohibido of ['2800', '3200', '1450', '$']) {
    assert.ok(!bloquePrecio.includes(prohibido), 'El marcado inicial del precio contiene ' + prohibido);
  }
  assert.match(html, /<span class="ph" aria-hidden="true">##,###<\/span>/, 'Falta el relleno desenfocado del precio');
  assert.match(html, /<span class="real" id="real" hidden><\/span>/, 'El precio real debe existir vacío y oculto');
  const totalLead = (html.match(/fbq\(\s*['"]track['"]\s*,\s*['"]Lead['"]/g) || []).length;
  assert.equal(totalLead, 1, 'Debe haber un solo fbq Lead en el archivo');
  assert.match(html, /<a\b[^>]*\bdata-no-lead\b[^>]*>\s*Abrir WhatsApp\s*<\/a>/, 'Abrir WhatsApp debe llevar data-no-lead');
  assert.ok(!/same\s+muebles/i.test(html), 'No debe aparecer la frase prohibida de muebles');
  assert.ok(!/innerHTML/.test(html), 'No debe usarse innerHTML');
  assert.match(html, /<a class="sinmed" href="#medir">¿No tienes las medidas\?<\/a>/, 'Falta el ancla a #medir');
  assert.match(html, /<p class="nota" id="nota">Precio estimado con instalación, más IVA\. El final se confirma al ver tu muro: estado de la pared, nivelación y contactos\.<\/p>/, 'Falta la nota del precio');
  console.log('OK precio oculto sin importes, un solo fbq Lead, data-no-lead, sin innerHTML y nota del precio.');
} catch (error) {
  console.error(error && error.message ? error.message : error);
  process.exit(1);
}
