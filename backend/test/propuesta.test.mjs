import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';

import {
  worker, crearDB, crearEntorno, jpegPrueba, cripto, llaves, avance
} from './soporte.mjs';

const ORIGEN_ADMIN = 'https://admin.faro33.example';
const ORIGEN_CLIENTE = 'https://faro33studio.com';
const DOMINIO = 'propuesta-pruebas-f33.cloudflareaccess.com';
const AUD = 'aud-propuesta-f33';
const ACTOR = 'admin@faro33.example';
const CONTACTO = { correo: 'cliente@faro33.example', telefono: '6671234567' };
const METADATOS = { titulo: 'Propuesta de diseño', subtitulo: 'Sala <b>principal</b>', fecha: 'Diciembre 2026' };
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=', 'base64');
const MAX = 600 * 1024;
let siguienteIP = 1;

const par = await crypto.subtle.generateKey({
  name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
}, true, ['sign', 'verify']);
const publica = await crypto.subtle.exportKey('jwk', par.publicKey);
const kid = 'propuesta-prueba';
const codificar = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
const ahora = Math.floor(Date.now() / 1000);
const sinFirma = codificar({ alg: 'RS256', typ: 'JWT', kid }) + '.' + codificar({
  iss: 'https://' + DOMINIO, aud: AUD, email: ACTOR, exp: ahora + 3600
});
const firma = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', par.privateKey, Buffer.from(sinFirma));
const JWT = sinFirma + '.' + Buffer.from(firma).toString('base64url');
const CONFIG_ACCESS = { ACCESS_TEAM_DOMAIN: DOMINIO, ACCESS_AUD: AUD, ADMIN_EMAILS: ACTOR };

// Inyecta el JWKS en el mismo verificador, sin modificar fetch de otras pruebas.
const fuente = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8');
const verificarAccess = compileFunction(
  fuente('../src/lib/access.js').replace('export async function', 'async function') +
  '\nreturn verificarAccess;', ['fetch']
)(async () => Response.json({ keys: [{ ...publica, kid, alg: 'RS256', use: 'sig' }] }));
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
  const ip = '198.51.100.' + siguienteIP++;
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
  const subir = (n, bytes = WEBP, opciones = {}) => admin(env, p.ruta + '/propuesta/' + n,
    'PUT', bytes, { tipo: 'image/webp', ...opciones });
  return { db, env, p, publica, subir };
}

async function rechazada(respuesta) {
  assert.equal(respuesta.status, 404);
  assert.deepEqual(await respuesta.json(), { ok: false, error: 'no_encontrado' });
}

test('propuesta: token válido, cabeceras de imagen y CORS igual a fotos', async () => {
  const { publica, subir } = await escenario();
  assert.equal((await subir(1)).status, 200);
  const respuesta = await publica('/propuesta?n=1');
  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.headers.get('Content-Type'), 'image/webp');
  assert.equal(respuesta.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(respuesta.headers.get('Content-Disposition'), 'inline');
  assert.equal(respuesta.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(respuesta.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(respuesta.headers.get('Access-Control-Allow-Origin'), ORIGEN_CLIENTE);
  assert.deepEqual(Buffer.from(await respuesta.arrayBuffer()), WEBP);
  const headers = { 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-f33-avance' };
  const preflight = await publica('/propuesta', '', 'OPTIONS', headers);
  const fotos = await publica('/foto', '', 'OPTIONS', headers);
  assert.equal(preflight.status, 204);
  assert.deepEqual([...preflight.headers], [...fotos.headers]);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /X-F33-Avance/);
  assert.equal((await publica('/propuesta', '', 'OPTIONS', { Origin: 'https://otro.example' })).status, 403);
});

test('propuesta: 404 neutro sin cabecera, con token inválido, de otro proyecto o inactivo', async () => {
  const { env, p, publica, subir } = await escenario();
  const otro = await proyecto(env);
  assert.equal((await subir(1)).status, 200);
  for (const token of ['', 'invalido', avance.tokenNuevo(), otro.token]) {
    await rechazada(await publica('/propuesta?n=1', token));
  }
  await rechazada(await publica('/propuesta?n=1&t=' + p.token, ''));
  assert.equal((await admin(env, p.ruta, 'PATCH', { activo: false })).status, 200);
  await rechazada(await publica('/propuesta?n=1'));
});

test('propuesta: 404 para n ausente, fuera de rango o inexistente', async () => {
  const { publica, subir } = await escenario();
  assert.equal((await subir(1)).status, 200);
  for (const ruta of ['','?n=0', '?n=-1', '?n=2', '?n=41', '?n=1.1', '?n=1e0']) {
    await rechazada(await publica('/propuesta' + ruta));
  }
  assert.equal((await subir(0)).status, 400);
  assert.equal((await subir(41)).status, 400);
});

test('propuesta: límite por IP compartido con el avance y las fotos', async () => {
  const { publica, subir } = await escenario({ AVANCE_RATE_LIMIT_PER_HOUR: '2' });
  assert.equal((await subir(1)).status, 200);
  assert.equal((await publica('')).status, 200);
  await rechazada(await publica('/foto?id=1&n=1'));
  assert.equal((await publica('/propuesta?n=1')).status, 429);
});

test('propuesta: BLOB cifrado, AAD por id y compatibilidad de BLOB como arreglo', async () => {
  const { db, env, publica, subir } = await escenario();
  assert.equal((await subir(1)).status, 200);
  const fila = db.propuestaPaginas[0];
  const bytes = Buffer.from(fila.datos);
  assert.equal(bytes.includes(Buffer.from('RIFF')), false);
  assert.equal(bytes.includes(Buffer.from('WEBP')), false);
  assert.equal(bytes.length, WEBP.length + 16);
  const { clave } = await llaves.claveActiva(env);
  assert.deepEqual(Buffer.from(await cripto.descifrarBytes(clave, fila,
    'propuesta_paginas:' + fila.id)), WEBP);
  await assert.rejects(cripto.descifrarBytes(clave, fila, 'propuesta_paginas:' + (fila.id + 1)));
  db.blobComoArreglo = true;
  assert.deepEqual(Buffer.from(await (await publica('/propuesta?n=1')).arrayBuffer()), WEBP);
});

test('propuesta: rechaza MIME ajeno, firma falsa y discrepancias entre WebP y JPEG', async () => {
  const { db, subir } = await escenario();
  assert.equal((await subir(1, WEBP, { tipo: 'image/png' })).status, 415);
  assert.equal((await subir(1, Buffer.from('<html>'))).status, 415);
  assert.equal((await subir(1, WEBP, { tipo: 'image/jpeg' })).status, 415);
  assert.equal((await subir(1, jpegPrueba())).status, 415);
  assert.equal(db.propuestaPaginas.length, 0);
});

test('propuesta: reemplazo por JPEG no agrega una página y sirve la miniatura admin', async () => {
  const { db, env, p, publica, subir } = await escenario();
  assert.equal((await subir(1)).status, 200);
  const jpeg = jpegPrueba();
  assert.equal((await subir(1, jpeg, { tipo: 'image/jpeg' })).status, 200);
  assert.equal(db.propuestaPaginas.length, 1);
  for (const respuesta of [await publica('/propuesta?n=1'), await admin(env, p.ruta + '/propuesta/1')]) {
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get('Content-Type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await respuesta.arrayBuffer()), Buffer.from(jpeg));
  }
});

test('propuesta: tope de 600 KB por página y cuota global entre proyectos', async () => {
  const { db, env, subir } = await escenario({ AVANCE_FOTOS_MAX_MB: '1' });
  const otro = await proyecto(env);
  assert.equal((await subir(1, imagenDeTamano(MAX + 1))).status, 413);
  assert.equal((await subir(1, WEBP, { headers: { 'Content-Length': String(MAX + 1) } })).status, 413);
  assert.equal((await subir(1, Buffer.alloc(0))).status, 413);
  assert.equal((await subir(1, imagenDeTamano(MAX))).status, 200);
  assert.equal((await admin(env, otro.ruta + '/propuesta/1', 'PUT',
    imagenDeTamano(MAX), { tipo: 'image/webp' })).status, 507);
  assert.equal((await subir(1, imagenDeTamano(MAX))).status, 200);
  assert.equal((await subir(2, imagenDeTamano(1024 * 1024 - MAX))).status, 200);
  assert.equal((await subir(3, WEBP)).status, 507);
  assert.equal(db.propuestaPaginas.reduce((suma, fila) => suma + fila.bytes, 0), 1024 * 1024);
});

test('propuesta: texto cifrado, detalle admin y JSON público sin contacto ni token', async () => {
  const { db, env, p, publica, subir } = await escenario();
  assert.equal((await admin(env, p.ruta + '/propuesta-datos', 'PUT', METADATOS)).status, 200);
  assert.equal(Object.hasOwn(await (await publica('')).json(), 'propuesta'), false);
  assert.equal((await subir(1)).status, 200);
  assert.equal((await admin(env, p.ruta, 'PATCH', { ciudad: 'Culiacán' })).status, 200);
  const { proyecto: detalle, numeros } = await (await admin(env, p.ruta)).json();
  assert.deepEqual(detalle.propuesta, { ...METADATOS, paginas: 1 });
  assert.deepEqual(numeros, [1]);
  const crudo = await (await publica('')).text();
  assert.doesNotMatch(crudo, /"correo"|"telefono"|"token"|"enlace"/);
  for (const dato of [CONTACTO.correo, CONTACTO.telefono, p.token]) assert.ok(!crudo.includes(dato));
  assert.deepEqual(JSON.parse(crudo).propuesta, detalle.propuesta);
  assert.deepEqual((await avance.abrirProyecto(env, db.proyectos[0])).propuesta, METADATOS);
  const datosCifrados = JSON.stringify(db.proyectos[0]);
  const audit = JSON.stringify(db.audit);
  for (const dato of Object.values(METADATOS)) {
    assert.ok(!datosCifrados.includes(dato));
    assert.ok(!audit.includes(dato));
  }
  assert.ok(!audit.includes(CONTACTO.correo));
  assert.ok(!audit.includes(CONTACTO.telefono));
  assert.ok(!audit.includes(p.token));
  const eventos = db.audit.filter(fila => fila.accion.startsWith('avance:propuesta:'));
  assert.equal(eventos.length, 2);
  assert.ok(eventos.every(fila => /^[0-9a-f]{64}$/.test(fila.actor) && fila.folio === 'P' + p.id));
  for (const [campo, largo] of Object.entries({ titulo: 80, subtitulo: 120, fecha: 30 })) {
    const respuesta = await admin(env, p.ruta + '/propuesta-datos', 'PUT',
      { ...METADATOS, [campo]: 'x'.repeat(largo + 1) });
    assert.equal(respuesta.status, 400);
    assert.equal((await respuesta.json()).error, campo);
  }
});

test('propuesta: enumera las páginas guardadas en orden incluso si faltan números de carga', async () => {
  const { publica, subir } = await escenario();
  const jpeg = jpegPrueba();
  assert.equal((await subir(40, jpeg, { tipo: 'image/jpeg' })).status, 200);
  assert.equal((await subir(2)).status, 200);
  assert.equal((await (await publica('')).json()).propuesta.paginas, 2);
  assert.deepEqual(Buffer.from(await (await publica('/propuesta?n=1')).arrayBuffer()), WEBP);
  assert.deepEqual(Buffer.from(await (await publica('/propuesta?n=2')).arrayBuffer()), Buffer.from(jpeg));
  await rechazada(await publica('/propuesta?n=40'));
});

test('propuesta: borrado total quita páginas y metadatos sin afectar otro proyecto', async () => {
  const { db, env, p, publica, subir } = await escenario();
  const otro = await proyecto(env);
  assert.equal((await subir(1)).status, 200);
  assert.equal((await subir(2)).status, 200);
  assert.equal((await admin(env, otro.ruta + '/propuesta/1', 'PUT', WEBP, { tipo: 'image/webp' })).status, 200);
  assert.equal((await admin(env, p.ruta + '/propuesta-datos', 'PUT', METADATOS)).status, 200);
  assert.equal((await admin(env, p.ruta + '/propuesta', 'DELETE')).status, 200);
  assert.deepEqual(db.propuestaPaginas.map(fila => fila.proyecto_id), [otro.id]);
  assert.equal(Object.hasOwn(await avance.abrirProyecto(env, db.proyectos[0]), 'propuesta'), false);
  assert.equal(Object.hasOwn(await (await publica('')).json(), 'propuesta'), false);
  await rechazada(await publica('/propuesta?n=1'));
  assert.equal((await publica('/propuesta?n=1', otro.token)).status, 200);
  assert.equal((await admin(env, otro.ruta, 'DELETE')).status, 200);
  assert.equal(db.propuestaPaginas.length, 0);
});

test('propuesta: Access, cabecera admin y origen protegen las rutas nuevas', async () => {
  const { db, env, p, subir } = await escenario();
  assert.equal((await subir(1, WEBP, { jwt: false })).status, 403);
  assert.equal((await admin(env, p.ruta + '/propuesta/1', 'GET', undefined, { jwt: false })).status, 403);
  assert.equal((await subir(1, WEBP, { headers: { 'X-F33-Admin': '' } })).status, 403);
  assert.equal((await subir(1, WEBP, { headers: { Origin: 'http://admin.faro33.example' } })).status, 403);
  assert.equal((await admin(env, p.ruta + '/propuesta', 'DELETE', undefined,
    { headers: { Origin: 'https://otro.example' } })).status, 403);
  assert.equal((await admin(env, p.ruta + '/propuesta-datos', 'PUT', METADATOS,
    { headers: { 'X-F33-Admin': '' } })).status, 403);
  assert.equal(db.propuestaPaginas.length, 0);
});

test('propuesta: migración pendiente da 503 en admin y conserva las rutas previas', async () => {
  const { db, env, p, publica, subir } = await escenario();
  db.sinPropuesta = true;
  for (const respuesta of [
    await admin(env, p.ruta),
    await subir(1),
    await admin(env, p.ruta + '/propuesta/1'),
    await admin(env, p.ruta + '/propuesta-datos', 'PUT', METADATOS),
    await admin(env, p.ruta + '/propuesta', 'DELETE')
  ]) {
    assert.equal(respuesta.status, 503);
    assert.deepEqual(await respuesta.json(), { ok: false, error: 'migracion' });
  }
  assert.equal((await admin(env, '')).status, 200);
  assert.equal((await admin(env, p.ruta, 'PATCH', { titulo: 'Avance' })).status, 200);
  assert.equal(Object.hasOwn(await (await publica('')).json(), 'propuesta'), false);
  await rechazada(await publica('/propuesta?n=1'));
});

test('propuesta: cargas simultáneas respetan la cuota y la unicidad', async () => {
  const { db, subir } = await escenario({ AVANCE_FOTOS_MAX_MB: '1' });
  const grande = imagenDeTamano(MAX);
  const nuevas = await Promise.all([subir(1, grande), subir(2, grande)]);
  assert.deepEqual(nuevas.map(respuesta => respuesta.status).sort(), [200, 507]);
  const numero = db.propuestaPaginas[0].n;
  const repetidas = await Promise.all([subir(numero, grande), subir(numero, grande)]);
  assert.deepEqual(repetidas.map(respuesta => respuesta.status), [200, 200]);
  assert.equal(db.propuestaPaginas.length, 1);
});

test('propuesta: editar y regenerar el proyecto en paralelo conserva el JSON cifrado', async () => {
  const { env, p, publica, subir } = await escenario();
  assert.equal((await subir(1)).status, 200);
  const resultados = await Promise.all([
    admin(env, p.ruta + '/propuesta-datos', 'PUT', METADATOS),
    admin(env, p.ruta, 'PATCH', { titulo: 'Sala actualizada' }),
    admin(env, p.ruta + '/regenerar', 'POST', {})
  ]);
  assert.deepEqual(resultados.map(respuesta => respuesta.status), [200, 200, 200]);
  const detalle = (await (await admin(env, p.ruta)).json()).proyecto;
  assert.equal(detalle.titulo, 'Sala actualizada');
  assert.deepEqual(detalle.propuesta, { ...METADATOS, paginas: 1 });
  await rechazada(await publica('/propuesta?n=1'));
  assert.equal((await publica('/propuesta?n=1', detalle.enlace.split('#t=')[1])).status, 200);
});
