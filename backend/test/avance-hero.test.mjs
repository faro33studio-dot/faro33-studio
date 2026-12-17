import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

import {
  worker, crearDB, crearEntorno, jpegPrueba, cripto, llaves, avance
} from './soporte.mjs';

const ORIGEN_ADMIN = 'https://admin.faro33.example';
const ORIGEN_CLIENTE = 'https://faro33studio.com';
const DOMINIO = 'hero-pruebas-f33.cloudflareaccess.com';
const AUD = 'aud-hero-f33';
const ACTOR = 'admin@faro33.example';
const CONTACTO = { correo: 'cliente@faro33.example', telefono: '6671234567' };
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=', 'base64');
const MAX = 900 * 1024;
let siguienteIP = 1;

const par = await crypto.subtle.generateKey({
  name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
}, true, ['sign', 'verify']);
const publicaJwk = await crypto.subtle.exportKey('jwk', par.publicKey);
const kid = 'hero-prueba';
const codificar = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
const ahora = Math.floor(Date.now() / 1000);
const sinFirma = codificar({ alg: 'RS256', typ: 'JWT', kid }) + '.' + codificar({
  iss: 'https://' + DOMINIO, aud: AUD, email: ACTOR, exp: ahora + 3600
});
const firma = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', par.privateKey, Buffer.from(sinFirma));
const JWT = sinFirma + '.' + Buffer.from(firma).toString('base64url');
const CONFIG_ACCESS = { ACCESS_TEAM_DOMAIN: DOMINIO, ACCESS_AUD: AUD, ADMIN_EMAILS: ACTOR };

const fuente = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8');
const verificarAccess = compileFunction(
  fuente('../src/lib/access.js').replace('export async function', 'async function') +
  '\nreturn verificarAccess;', ['fetch']
)(async () => Response.json({ keys: [{ ...publicaJwk, kid, alg: 'RS256', use: 'sig' }] }));
const adminWorker = compileFunction(
  fuente('../src/admin.js').replace('export default {', 'return {'), ['verificarAccess']
)(verificarAccess);

function imagenDeTamano(tamano) {
  const bytes = Buffer.alloc(tamano);
  WEBP.copy(bytes);
  return bytes;
}

function admin(env, ruta, metodo = 'GET', datos, opciones = {}) {
  const headers = {
    'Content-Type': opciones.tipo || 'application/json',
    Origin: ORIGEN_ADMIN,
    'X-F33-Admin': '1',
    ...opciones.headers
  };
  if (opciones.jwt !== false) headers['Cf-Access-Jwt-Assertion'] = JWT;
  return adminWorker.fetch(new Request(ORIGEN_ADMIN + '/api/avances/proyectos' + ruta, {
    method: metodo, headers,
    body: datos instanceof Uint8Array || datos === undefined ? datos : JSON.stringify(datos)
  }), env, {});
}

async function proyecto(env) {
  const respuesta = await admin(env, '', 'POST', {
    cliente: 'Familia Ejemplo', titulo: 'Sala', ciudad: 'Culiacán',
    inicio: '2026-11-01', entrega: '2026-12-20', semanas: 8, ...CONTACTO
  });
  assert.equal(respuesta.status, 200);
  const datos = await respuesta.json();
  return { ruta: '/' + datos.id, id: datos.id, token: datos.enlace.split('#t=')[1] };
}

async function escenario(opciones) {
  const db = crearDB();
  const ip = '192.0.2.' + siguienteIP++;
  const env = crearEntorno(db, { ...CONFIG_ACCESS, ...opciones });
  const p = await proyecto(env);
  const publica = (ruta, token = p.token, metodo = 'GET', headers = {}) =>
    worker.fetch(new Request('https://intake.faro33.example/avance' + ruta, {
      method: metodo,
      headers: {
        Origin: ORIGEN_CLIENTE, 'CF-Connecting-IP': ip,
        ...(token ? { 'X-F33-Avance': token } : {}), ...headers
      }
    }), env, {});
  const subir = (bytes = WEBP, opciones = {}) => admin(env, p.ruta + '/hero',
    'PUT', bytes, { tipo: 'image/webp', ...opciones });
  return { db, env, p, publica, subir };
}

async function rechazada(respuesta) {
  assert.equal(respuesta.status, 404);
  assert.deepEqual(await respuesta.json(), { ok: false, error: 'no_encontrado' });
}

test('hero: subir WebP y JPEG, cifrado con AAD por proyecto y auditoría', async () => {
  const { db, env, p, publica, subir } = await escenario();
  const subida = await subir();
  assert.equal(subida.status, 200);
  assert.deepEqual(await subida.json(), { ok: true, bytes: WEBP.length, tipo: 'image/webp' });

  assert.equal(db.proyectoHero.length, 1);
  const fila = db.proyectoHero[0];
  assert.equal(fila.proyecto_id, p.id);
  assert.equal(fila.bytes, WEBP.length);
  assert.equal(fila.tipo, 'image/webp');
  const crudo = Buffer.from(fila.datos);
  assert.equal(crudo.includes(Buffer.from('RIFF')), false);
  assert.equal(crudo.includes(Buffer.from('WEBP')), false);
  assert.equal(crudo.length, WEBP.length + 16);
  const { clave } = await llaves.claveActiva(env);
  assert.deepEqual(Buffer.from(await cripto.descifrarBytes(clave, fila,
    'proyecto_hero:' + p.id)), WEBP);
  await assert.rejects(cripto.descifrarBytes(clave, fila, 'proyecto_hero:' + (p.id + 1)));
  await assert.rejects(cripto.descifrarBytes(clave, fila, 'proyecto_hero:' + fila.id));

  let eventos = db.audit.filter(registro => registro.accion.startsWith('avance:hero:'));
  assert.equal(eventos.length, 1);
  assert.equal(eventos[0].accion, 'avance:hero:subir');
  assert.match(eventos[0].actor, /^[0-9a-f]{64}$/);
  assert.equal(eventos[0].folio, 'P' + p.id);

  // Reemplazar con JPEG conserva una sola fila y actualiza la respuesta pública.
  const jpeg = jpegPrueba();
  const reemplazo = await subir(jpeg, { tipo: 'image/jpeg' });
  assert.equal(reemplazo.status, 200);
  assert.equal(db.proyectoHero.length, 1);
  assert.equal(db.proyectoHero[0].tipo, 'image/jpeg');
  assert.equal(db.proyectoHero[0].bytes, jpeg.length);
  assert.equal(db.proyectoHero[0].created_at, fila.created_at);

  for (const respuesta of [
    await publica('/hero'),
    await admin(env, p.ruta + '/hero')
  ]) {
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get('Content-Type'), 'image/jpeg');
    assert.equal(respuesta.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(Buffer.from(await respuesta.arrayBuffer()), Buffer.from(jpeg));
  }
  eventos = db.audit.filter(registro => registro.accion.startsWith('avance:hero:'));
  assert.deepEqual(eventos.map(registro => registro.accion),
    ['avance:hero:subir', 'avance:hero:subir']);
});

test('hero: rechaza más de 900 KB, vacío, MIME inválido o magia discordante', async () => {
  const { db, subir } = await escenario();
  assert.equal((await subir(imagenDeTamano(MAX + 1))).status, 413);
  assert.equal((await subir(WEBP, {
    headers: { 'Content-Length': String(MAX + 1) }
  })).status, 413);
  assert.equal((await subir(Buffer.alloc(0))).status, 413);
  assert.equal((await subir(WEBP, { tipo: 'image/png' })).status, 415);
  assert.equal((await subir(Buffer.from('<html>'))).status, 415);
  assert.equal((await subir(WEBP, { tipo: 'image/jpeg' })).status, 415);
  assert.equal((await subir(jpegPrueba(), { tipo: 'image/webp' })).status, 415);
  assert.equal(db.proyectoHero.length, 0);

  assert.equal((await subir(imagenDeTamano(MAX))).status, 200);
  assert.equal(db.proyectoHero.length, 1);
  assert.equal(db.proyectoHero[0].bytes, MAX);
});

test('hero: X-F33-Admin, mismo origen y Access protegen las rutas; quitar borra', async () => {
  const { db, env, p, publica, subir } = await escenario();
  assert.equal((await subir(WEBP, { headers: { 'X-F33-Admin': '' } })).status, 403);
  assert.equal((await subir(WEBP, { headers: { Origin: 'http://admin.faro33.example' } })).status, 403);
  assert.equal((await subir(WEBP, { jwt: false })).status, 403);
  assert.equal((await admin(env, p.ruta + '/hero', 'GET', undefined, { jwt: false })).status, 403);
  assert.equal(db.proyectoHero.length, 0);

  assert.equal((await subir()).status, 200);
  assert.equal((await admin(env, p.ruta + '/hero', 'DELETE', undefined, {
    headers: { 'X-F33-Admin': '' }
  })).status, 403);
  assert.equal((await admin(env, p.ruta + '/hero', 'DELETE', undefined, {
    headers: { Origin: 'https://otro.example' }
  })).status, 403);
  assert.equal(db.proyectoHero.length, 1);

  const borrada = await admin(env, p.ruta + '/hero', 'DELETE');
  assert.equal(borrada.status, 200);
  assert.deepEqual(await borrada.json(), { ok: true });
  assert.equal(db.proyectoHero.length, 0);
  assert.equal((await publica('/hero')).status, 404);
  assert.equal((await admin(env, p.ruta + '/hero', 'GET')).status, 404);
  assert.equal((await admin(env, p.ruta + '/hero', 'DELETE')).status, 404);
  const eventos = db.audit.filter(registro => registro.accion.startsWith('avance:hero:'));
  assert.deepEqual(eventos.map(registro => registro.accion),
    ['avance:hero:subir', 'avance:hero:quitar']);
  assert.equal(Object.hasOwn(await (await publica('')).json(), 'hero'), true);
  assert.equal((await (await publica('')).json()).hero, false);
});

test('hero: sin la tabla nada se rompe; intake dice false y admin responde migración', async () => {
  const { db, env, p, publica, subir } = await escenario();
  db.sinHero = true;

  const avancePublico = await publica('');
  assert.equal(avancePublico.status, 200);
  assert.equal((await avancePublico.json()).hero, false);
  await rechazada(await publica('/hero'));

  const lista = await admin(env, '');
  assert.equal(lista.status, 200);
  assert.equal((await lista.json()).proyectos[0].hero, false);

  const detalle = await admin(env, p.ruta);
  assert.equal(detalle.status, 200);
  assert.equal((await detalle.json()).proyecto.hero, false);

  for (const respuesta of [
    await subir(),
    await admin(env, p.ruta + '/hero'),
    await admin(env, p.ruta + '/hero', 'DELETE')
  ]) {
    assert.equal(respuesta.status, 503);
    assert.deepEqual(await respuesta.json(), { ok: false, error: 'migracion' });
  }
  assert.equal((await admin(env, p.ruta, 'DELETE')).status, 200);
});

test('hero: /avance trae hero false/true; /avance/hero exige token y tipo exactos', async () => {
  const { env, p, publica, subir } = await escenario();
  const sinHero = await (await publica('')).json();
  assert.equal(sinHero.hero, false);
  await rechazada(await publica('/hero'));

  const sinToken = await publica('/hero', '');
  assert.equal(sinToken.status, 401);
  assert.deepEqual(await sinToken.json(), { ok: false, error: 'token' });
  await rechazada(await publica('/hero', 'token-invalido'));

  assert.equal((await subir()).status, 200);
  assert.equal((await (await publica('')).json()).hero, true);
  const conHero = await publica('/hero');
  assert.equal(conHero.status, 200);
  assert.equal(conHero.headers.get('Content-Type'), 'image/webp');
  assert.equal(conHero.headers.get('Cache-Control'), 'no-store');
  assert.equal(conHero.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(conHero.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(conHero.headers.get('Access-Control-Allow-Origin'), ORIGEN_CLIENTE);
  assert.deepEqual(Buffer.from(await conHero.arrayBuffer()), WEBP);

  const otro = await proyecto(env);
  await rechazada(await publica('/hero', otro.token));
  assert.equal((await (await publica('', otro.token)).json()).hero, false);

  const headers = {
    'Access-Control-Request-Method': 'GET',
    'Access-Control-Request-Headers': 'x-f33-avance'
  };
  const preflight = await publica('/hero', '', 'OPTIONS', headers);
  const fotos = await publica('/foto', '', 'OPTIONS', headers);
  assert.equal(preflight.status, 204);
  assert.deepEqual([...preflight.headers], [...fotos.headers]);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /X-F33-Avance/);
  assert.equal((await publica('/hero', '', 'OPTIONS', { Origin: 'https://otro.example' })).status, 403);
});

test('hero: BLOB de D1 como arreglo se descifra igual en intake y admin', async () => {
  const { db, env, p, publica, subir } = await escenario();
  assert.equal((await subir()).status, 200);
  db.blobComoArreglo = true;
  for (const respuesta of [
    await publica('/hero'),
    await admin(env, p.ruta + '/hero')
  ]) {
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get('Content-Type'), 'image/webp');
    assert.deepEqual(Buffer.from(await respuesta.arrayBuffer()), WEBP);
  }
});

test('hero: la página no expone el token en URLs, no usa innerHTML y pide /avance/hero', () => {
  const AQUI = dirname(fileURLToPath(import.meta.url));
  const RAIZ = join(AQUI, '..', '..');
  const HTML = readFileSync(join(RAIZ, 'avance', 'index.html'), 'utf8');
  const JS = readFileSync(join(RAIZ, 'assets', 'avance.js'), 'utf8');
  const CSS = readFileSync(join(RAIZ, 'assets', 'avance.css'), 'utf8');

  // El <picture> existe apagado, sin rutas fijas que provoquen 404.
  assert.match(HTML, /<picture class="hero-media" aria-hidden="true" hidden>/);
  assert.equal(HTML.includes('hero-1800'), false);
  assert.match(HTML, /<img alt="" decoding="async">/);
  assert.match(HTML, /Foto de portada/);

  for (const prohibido of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write']) {
    assert.equal(JS.includes(prohibido), false, 'no debe usarse ' + prohibido);
  }

  // El token viaja solo en la cabecera, nunca en una URL de petición.
  assert.equal(JS.includes('/avance/#t='), false, 'el token no debe ir en la URL');
  assert.equal(/\btoken\s*\+|\+\s*token\b/.test(JS), false);
  assert.equal(/encodeURIComponent\s*\(\s*token\s*\)/.test(JS), false);
  const desde = JS.indexOf('function cargarHero()');
  const hasta = JS.indexOf('function abrirDialogo(');
  assert.ok(desde > 0 && hasta > desde, 'no encontré la carga del hero');
  const bloque = JS.slice(desde, hasta);
  assert.match(bloque, /fetch\(API \+ '\/avance\/hero', \{/);
  assert.match(bloque, /'X-F33-Avance': tokenPedido/);
  assert.equal(/API \+ '[^']*token/.test(bloque), false);
  assert.match(bloque, /URL\.createObjectURL\(blob\)/);
  assert.match(bloque, /URL\.revokeObjectURL\(heroUrl\)/);
  assert.match(bloque, /reducidoMovimiento\(\)/);
  assert.match(bloque, /removeAttribute\('src'\)/);
  assert.match(JS, /function limpiarHero\(\)/);
  assert.match(JS, /if \(datos\.hero === true\) cargarHero\(\);/);
  assert.match(JS, /addEventListener\('pagehide',[\s\S]*?limpiarHero\(\)/);

  // Fundido de opacidad real y respeto a prefers-reduced-motion.
  assert.match(CSS, /\.hero-media \{[^}]*opacity: 0;/);
  assert.match(CSS, /\.hero-media\.visible \{ opacity: 1; \}/);
  assert.match(CSS,
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.hero-media \{ transition: none; \}/);

  // El logo flotante no se toca.
  assert.match(HTML, /class="hero-logo"/);
  assert.match(CSS, /\.hero-logo \{/);
});
