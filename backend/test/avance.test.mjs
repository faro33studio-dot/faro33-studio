import test from 'node:test';
import assert from 'node:assert/strict';

import {
  adminWorker, cuerpo, crearDB, crearEntorno, jpegPrueba, peticion,
  simularTurnstile, worker, llavesPrueba
} from './soporte.mjs';
import { verificarAccess } from '../src/lib/access.js';
import { claveActiva } from '../src/lib/llaves.js';
import { descifrar, descifrarBytes } from '../src/lib/cripto.js';
import { aadDe, tokenFormatoValido, tokenDeProyecto } from '../src/lib/avance.js';

/* ------------------------------------------------------------------------- *
 * Access de prueba (mismo esquema que admin.test.mjs, aislado aquí).
 * ------------------------------------------------------------------------- */

const DOMINIO = 'avance-pruebas-f33.cloudflareaccess.com';
const AUD = 'aud-avance-f33';
const CORREO = 'duena@faro33.example';
const KID = 'avance-prueba-1';

const par = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
);
const publica = await crypto.subtle.exportKey('jwk', par.publicKey);
const JWKS = { keys: [{ kty: 'RSA', n: publica.n, e: publica.e, alg: 'RS256', use: 'sig', kid: KID }] };

function b64url(valor) {
  return Buffer.from(valor, typeof valor === 'string' ? 'utf8' : undefined).toString('base64url');
}

async function crearToken() {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID }));
  const carga = b64url(JSON.stringify({
    iss: 'https://' + DOMINIO, aud: AUD, email: CORREO,
    exp: ahora + 3600, iat: ahora - 10, nbf: ahora - 10
  }));
  const firma = new Uint8Array(await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', par.privateKey,
    new TextEncoder().encode(cabecera + '.' + carga)
  ));
  return cabecera + '.' + carga + '.' + b64url(firma);
}

const TOKEN = await crearToken();

{
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(JWKS), {
    status: 200, headers: { 'Content-Type': 'application/json' }
  });
  try {
    const caliente = await verificarAccess(
      new Request('https://admin.faro33.example/', {
        headers: { 'Cf-Access-Jwt-Assertion': TOKEN }
      }),
      { ACCESS_TEAM_DOMAIN: DOMINIO, ACCESS_AUD: AUD, ADMIN_EMAILS: CORREO }
    );
    assert.equal(caliente.ok, true, 'no se pudo precalentar el JWKS');
  } finally {
    globalThis.fetch = original;
  }
}

/* ------------------------------------------------------------------------- *
 * Utilidades.
 * ------------------------------------------------------------------------- */

const ORIGEN = 'https://admin.faro33.example';
const ORIGEN_CLIENTE = 'https://faro33studio.com';

function entornoAdmin(db, extra = {}) {
  return crearEntorno(db, {
    ACCESS_TEAM_DOMAIN: DOMINIO,
    ACCESS_AUD: AUD,
    ADMIN_EMAILS: CORREO,
    RATE_LIMIT_PER_HOUR: '1000',
    AVANCE_RATE_LIMIT_PER_HOUR: '1000',
    ...extra
  });
}

function peticionAdmin(ruta, opciones = {}) {
  const cabeceras = { ...(opciones.cabeceras || {}) };
  if (opciones.jwt !== false) cabeceras['Cf-Access-Jwt-Assertion'] = TOKEN;
  let cuerpoPeticion = opciones.body;
  if (cuerpoPeticion !== undefined && typeof cuerpoPeticion !== 'string' &&
      !(cuerpoPeticion instanceof Uint8Array) && !(cuerpoPeticion instanceof ArrayBuffer)) {
    cuerpoPeticion = JSON.stringify(cuerpoPeticion);
  }
  return new Request(ORIGEN + ruta, {
    method: opciones.method || 'GET',
    headers: cabeceras,
    body: cuerpoPeticion
  });
}

function mutacion(ruta, metodo, datos, extra = {}) {
  return peticionAdmin(ruta, {
    method: metodo,
    body: datos === undefined ? '{}' : datos,
    cabeceras: {
      'Content-Type': 'application/json',
      'X-F33-Admin': '1',
      Origin: ORIGEN,
      ...(extra.cabeceras || {})
    }
  });
}

async function ejecutarAdmin(request, env) {
  const respuesta = await adminWorker.fetch(request, env, {});
  const tipo = respuesta.headers.get('content-type') || '';
  if (tipo.startsWith('image/')) return { respuesta, texto: '', json: null };
  const texto = await respuesta.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* sin JSON */ }
  return { respuesta, texto, json };
}

async function crearProyecto(env, datos = {}) {
  const r = await ejecutarAdmin(mutacion('/api/avances/proyectos', 'POST', {
    cliente: 'Familia Ejemplo',
    titulo: 'Cocina y centro de entretenimiento',
    ciudad: 'Culiacán',
    correo: 'familia@example.com',
    telefono: '6671234567',
    inicio: '2026-11-03',
    entrega: '2026-12-18',
    semanas: 8,
    etapa: 0,
    porcentaje: 0,
    ...datos
  }), env);
  assert.equal(r.respuesta.status, 200, r.texto);
  return r.json;
}

async function publicar(env, proyectoId, datos = {}) {
  const r = await ejecutarAdmin(mutacion('/api/avances/proyectos/' + proyectoId + '/avances', 'POST', {
    titulo: 'Las puertas ya están enchapadas',
    texto: 'Terminamos el enchape de las puertas de la cocina.',
    etapa: 2,
    porcentaje: 62,
    fecha: '2026-12-01',
    ...datos
  }), env);
  assert.equal(r.respuesta.status, 200, r.texto);
  return r.json;
}

function tokenDeEnlace(enlace) {
  const marca = '#t=';
  const indice = String(enlace).indexOf(marca);
  return indice >= 0 ? String(enlace).slice(indice + marca.length) : '';
}

function peticionAvance(token, opciones = {}) {
  return new Request('https://faro33-intake.example/avance', {
    method: opciones.method || 'GET',
    headers: {
      Origin: ORIGEN_CLIENTE,
      'CF-Connecting-IP': opciones.ip || '203.0.113.50',
      ...(token ? { 'X-F33-Avance': token } : {}),
      ...(opciones.cabeceras || {})
    }
  });
}

function peticionFoto(token, avanceId, n, opciones = {}) {
  return new Request('https://faro33-intake.example/avance/foto?id=' +
    encodeURIComponent(String(avanceId)) + '&n=' + encodeURIComponent(String(n)), {
    method: opciones.method || 'GET',
    headers: {
      Origin: ORIGEN_CLIENTE,
      'CF-Connecting-IP': opciones.ip || '203.0.113.51',
      ...(token ? { 'X-F33-Avance': token } : {}),
      ...(opciones.cabeceras || {})
    }
  });
}

async function ejecutarPublico(request, env) {
  const respuesta = await worker.fetch(request, env, {});
  const tipo = respuesta.headers.get('content-type') || '';
  if (tipo.startsWith('image/')) return { respuesta, texto: '', json: null };
  const texto = await respuesta.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* vacío */ }
  return { respuesta, texto, json };
}

async function subirFoto(env, avanceId, n, bytes, interno) {
  return ejecutarAdmin(new Request(ORIGEN + '/api/avances/' + avanceId + '/fotos?n=' + n +
    (interno ? '&interno=1' : ''), {
    method: 'POST',
    headers: {
      'Content-Type': 'image/jpeg',
      'X-F33-Admin': '1',
      Origin: ORIGEN,
      'Cf-Access-Jwt-Assertion': TOKEN
    },
    body: bytes
  }), env);
}

function buzon(falla) {
  const enviados = [];
  return {
    enviados,
    send: async mensaje => {
      if (falla) throw new Error('sin verificar');
      enviados.push(mensaje);
    }
  };
}

/* ------------------------------------------------------------------------- *
 * Proyectos: creación, cifrado y enlace.
 * ------------------------------------------------------------------------- */

test('crear proyecto: enlace con token, PII cifrada y token recuperable por el panel', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const creado = await crearProyecto(env, { cliente: 'CENTINELA_CLIENTE', correo: 'centinela@example.com' });

  assert.match(creado.enlace, /^https:\/\/faro33studio\.com\/avance\/#t=[A-Za-z0-9_-]{43}$/);
  const token = tokenDeEnlace(creado.enlace);
  assert.equal(tokenFormatoValido(token), true);

  assert.equal(db.proyectos.length, 1);
  const fila = db.proyectos[0];
  const serializada = JSON.stringify(fila);
  for (const prohibido of ['CENTINELA_CLIENTE', 'centinela@example.com', '6671234567', token]) {
    assert.equal(serializada.includes(prohibido), false, 'la base filtró ' + prohibido);
  }
  assert.match(fila.token_hmac, /^[0-9a-f]{64}$/);
  assert.ok(fila.token_cifrado.length > 0);
  assert.ok(fila.datos_cifrado.length > 0);

  const { clave } = await claveActiva(env);
  const abierto = await descifrar(
    clave, { iv: fila.datos_iv, ciphertext: fila.datos_cifrado }, aadDe('proyectos', fila.id)
  );
  assert.equal(abierto.cliente, 'CENTINELA_CLIENTE');
  assert.equal(abierto.correo, 'centinela@example.com');
  assert.equal(abierto.telefono, '6671234567');
  assert.equal(await tokenDeProyecto(env, fila), token);

  const auditoria = JSON.stringify(db.auditoria);
  assert.equal(auditoria.includes('CENTINELA_CLIENTE'), false);
  assert.equal(auditoria.includes('centinela@example.com'), false);
  assert.equal(auditoria.includes('6671234567'), false);
  assert.equal(db.auditoria.at(-1).accion, 'avance:proyecto:nuevo');

  const editado = await ejecutarAdmin(mutacion('/api/avances/proyectos/1', 'PATCH', {
    etapa: 3,
    porcentaje: 75,
    proximo_titulo: 'Instalación',
    proximo_texto: 'El martes por la mañana.'
  }), env);
  assert.equal(editado.respuesta.status, 200, editado.texto);

  const lista = await ejecutarAdmin(peticionAdmin('/api/avances/proyectos'), env);
  assert.equal(lista.respuesta.status, 200);
  assert.equal(lista.json.disponible, true);
  assert.equal(lista.json.proyectos.length, 1);
  assert.equal(lista.json.proyectos[0].cliente, 'CENTINELA_CLIENTE');
  assert.equal(lista.json.proyectos[0].enlace, creado.enlace);
  assert.equal(lista.json.proyectos[0].etapa, 3);
  assert.equal(lista.json.proyectos[0].porcentaje, 75);
  assert.deepEqual(lista.json.proyectos[0].proximo, {
    titulo: 'Instalación', texto: 'El martes por la mañana.'
  });
});

test('regenerar invalida el token anterior y el panel recupera el nuevo', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const creado = await crearProyecto(env);
  const viejo = tokenDeEnlace(creado.enlace);

  const regenerado = await ejecutarAdmin(
    mutacion('/api/avances/proyectos/1/regenerar', 'POST', {}), env
  );
  assert.equal(regenerado.respuesta.status, 200);
  const nuevo = tokenDeEnlace(regenerado.json.enlace);
  assert.notEqual(nuevo, viejo);
  assert.match(regenerado.json.enlace, /#t=[A-Za-z0-9_-]{43}$/);

  assert.equal((await ejecutarPublico(peticionAvance(viejo), env)).respuesta.status, 404);
  assert.equal((await ejecutarPublico(peticionAvance(nuevo), env)).respuesta.status, 200);

  const lista = await ejecutarAdmin(peticionAdmin('/api/avances/proyectos'), env);
  assert.equal(lista.json.proyectos[0].enlace, regenerado.json.enlace);
});

test('rotación de llave: editar el proyecto no rompe token ni datos viejos', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const creado = await crearProyecto(env);
  const token = tokenDeEnlace(creado.enlace);
  assert.equal(db.proyectos[0].key_version, 1);

  env.ENC_KEY_V2 = llavesPrueba(9).aes;
  env.ACTIVE_KEY_VERSION = '2';
  const editado = await ejecutarAdmin(mutacion('/api/avances/proyectos/1', 'PATCH', {
    ciudad: 'Mazatlán'
  }), env);
  assert.equal(editado.respuesta.status, 200, editado.texto);
  assert.equal(db.proyectos[0].key_version, 2);
  assert.equal((await ejecutarPublico(peticionAvance(token), env)).respuesta.status, 200);

  const publicado = await publicar(env, 1, { titulo: 'Avance tras rotar', texto: 'Sigue funcionando.' });
  const publico = await ejecutarPublico(peticionAvance(token), env);
  assert.equal(publico.respuesta.status, 200);
  assert.equal(publico.json.novedades[0].titulo, 'Avance tras rotar');
  assert.equal(publico.json.ciudad, 'Mazatlán');

  const lista = await ejecutarAdmin(peticionAdmin('/api/avances/proyectos'), env);
  assert.equal(lista.json.proyectos[0].enlace, creado.enlace);
  assert.equal(publicado.aviso.enviado, false);
});

/* ------------------------------------------------------------------------- *
 * Página pública.
 * ------------------------------------------------------------------------- */

test('GET /avance: datos del cliente sin correo/teléfono, etapas y fotos no internas', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const proyecto = await crearProyecto(env, {
    proximo: { titulo: 'Instalación de la cocina', texto: 'Necesitamos acceso a la casa.' }
  });
  const token = tokenDeEnlace(proyecto.enlace);
  const avance = await publicar(env, 1, {
    titulo: 'Avance visible', texto: 'Texto público del avance', etapa: 2, porcentaje: 62
  });
  await publicar(env, 1, {
    titulo: 'Avance no publicado', texto: 'NO_DEBE_SALIR', etapa: 2, porcentaje: 62,
    fecha: '2026-11-20'
  });

  const publica = jpegPrueba({ relleno: 2400 });
  const interna = jpegPrueba({ relleno: 1200 });
  assert.equal((await subirFoto(env, avance.id, 1, publica, false)).respuesta.status, 200);
  assert.equal((await subirFoto(env, avance.id, 2, interna, true)).respuesta.status, 200);

  assert.equal((await subirFoto(env, 2, 1, jpegPrueba(), false)).respuesta.status, 200);

  // Se despublica el segundo avance por la API del panel.
  const segundo = db.avances.find(fila => fila.id === 2);
  assert.ok(segundo);
  const despublicado = await ejecutarAdmin(
    mutacion('/api/avances/2', 'PATCH', { publicado: 0 }), env
  );
  assert.equal(despublicado.respuesta.status, 200);

  const { respuesta, json, texto } = await ejecutarPublico(peticionAvance(token), env);
  assert.equal(respuesta.status, 200);
  assert.equal(respuesta.headers.get('cache-control'), 'no-store');
  assert.equal(respuesta.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(respuesta.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(json.cliente, 'Familia Ejemplo');
  assert.equal(json.titulo, 'Cocina y centro de entretenimiento');
  assert.equal(json.ciudad, 'Culiacán');
  assert.equal(json.inicio, '2026-11-03');
  assert.equal(json.entrega, '2026-12-18');
  assert.equal(json.semanas, 8);
  assert.equal(json.etapa, 2);
  assert.equal(json.porcentaje, 62);
  assert.deepEqual(json.proximo, {
    titulo: 'Instalación de la cocina', texto: 'Necesitamos acceso a la casa.'
  });
  assert.equal(json.etapas.length, 5);
  assert.deepEqual(json.etapas.map(etapa => etapa.nombre), [
    'Medición', 'Diseño y aprobación', 'Fabricación en taller', 'Instalación', 'Entrega y revisión'
  ]);
  assert.deepEqual(json.etapas.map(etapa => etapa.estado), ['ok', 'ok', 'now', 'next', 'next']);
  assert.equal(json.etapas[4].fecha, '2026-12-18');
  assert.equal(json.novedades.length, 1);
  assert.equal(json.novedades[0].titulo, 'Avance visible');
  assert.deepEqual(json.novedades[0].fotos, [{ n: 1 }]);

  assert.equal(texto.includes('Texto público del avance'), true);
  for (const prohibido of ['familia@example.com', '6671234567', 'NO_DEBE_SALIR']) {
    assert.equal(texto.includes(prohibido), false, 'la página filtró ' + prohibido);
  }

  const foto = await ejecutarPublico(peticionFoto(token, avance.id, 1), env);
  assert.equal(foto.respuesta.status, 200);
  assert.equal(foto.respuesta.headers.get('content-type'), 'image/jpeg');
  assert.equal(foto.respuesta.headers.get('cache-control'), 'no-store');
  assert.equal(foto.respuesta.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await foto.respuesta.arrayBuffer()), publica);

  const oculta = await ejecutarPublico(peticionFoto(token, avance.id, 2), env);
  assert.equal(oculta.respuesta.status, 404);
  assert.equal((await ejecutarPublico(peticionFoto(token, 2, 1), env)).respuesta.status, 404);

  const filaFoto = db.avanceFotos.find(fila => fila.id === 1);
  const crudo = new Uint8Array(filaFoto.datos);
  assert.equal(crudo[0] === 0xFF && crudo[1] === 0xD8, false);
  const { clave: claveFoto } = await claveActiva(env);
  const descifrada = await descifrarBytes(
    claveFoto, { iv: filaFoto.iv, datos: filaFoto.datos }, aadDe('avance_fotos', filaFoto.id)
  );
  assert.deepEqual(new Uint8Array(descifrada), publica);
});

test('token inválido, revocado y proyecto inactivo: mismo 404 sin detalles', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const proyecto = await crearProyecto(env);
  const token = tokenDeEnlace(proyecto.enlace);
  const inventado = 'A'.repeat(43);

  const invalido = await ejecutarPublico(peticionAvance(inventado), env);
  assert.equal(invalido.respuesta.status, 404);
  assert.deepEqual(invalido.json, { ok: false, error: 'no_encontrado' });

  const revocado = await ejecutarAdmin(
    mutacion('/api/avances/proyectos/1', 'PATCH', { activo: 0 }), env
  );
  assert.equal(revocado.respuesta.status, 200);
  const inactivo = await ejecutarPublico(peticionAvance(token), env);

  assert.equal(inactivo.respuesta.status, invalido.respuesta.status);
  assert.equal(inactivo.texto, invalido.texto);
  assert.equal(inactivo.respuesta.headers.get('cache-control'), 'no-store');

  const regenerado = await ejecutarAdmin(
    mutacion('/api/avances/proyectos/1/regenerar', 'POST', {}), env
  );
  assert.equal(regenerado.respuesta.status, 200);
  const nuevo = tokenDeEnlace(regenerado.json.enlace);
  assert.equal((await ejecutarPublico(peticionAvance(nuevo), env)).respuesta.status, 404);
});

test('foto de otro proyecto y n fuera de rango: 404', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const a = await crearProyecto(env, { cliente: 'Proyecto A' });
  const b = await crearProyecto(env, { cliente: 'Proyecto B', titulo: 'Otro proyecto' });
  const avanceA = await publicar(env, 1);
  await subirFoto(env, avanceA.id, 1, jpegPrueba(), false);

  const tokenA = tokenDeEnlace(a.enlace);
  const tokenB = tokenDeEnlace(b.enlace);
  assert.equal((await ejecutarPublico(peticionFoto(tokenA, avanceA.id, 1), env)).respuesta.status, 200);
  assert.equal((await ejecutarPublico(peticionFoto(tokenB, avanceA.id, 1), env)).respuesta.status, 404);
  assert.equal((await ejecutarPublico(peticionFoto(tokenA, avanceA.id, 0), env)).respuesta.status, 404);
  assert.equal((await ejecutarPublico(peticionFoto(tokenA, avanceA.id, 7), env)).respuesta.status, 404);
});

test('límite por IP en /avance: la petición que sobra responde 429', async () => {
  const db = crearDB();
  const env = entornoAdmin(db, { AVANCE_RATE_LIMIT_PER_HOUR: '2' });
  const proyecto = await crearProyecto(env);
  const token = tokenDeEnlace(proyecto.enlace);
  const ip = '198.51.100.77';
  assert.equal((await ejecutarPublico(peticionAvance(token, { ip }), env)).respuesta.status, 200);
  assert.equal((await ejecutarPublico(peticionAvance(token, { ip }), env)).respuesta.status, 200);
  const tercera = await ejecutarPublico(peticionAvance(token, { ip }), env);
  assert.equal(tercera.respuesta.status, 429);
  assert.deepEqual(tercera.json, { ok: false, error: 'limite' });
});

/* ------------------------------------------------------------------------- *
 * Fotos del panel.
 * ------------------------------------------------------------------------- */

test('fotos: rechaza Exif, más de 700 KB, n 0/7 y tope total; no guarda de más', async () => {
  const db = crearDB();
  const env = entornoAdmin(db, { AVANCE_FOTOS_MAX_MB: '1' });
  const avance = await publicar(env, (await crearProyecto(env)).id);

  const exif = await subirFoto(env, avance.id, 1,
    jpegPrueba({ segmentos: [[0xE0, 'JFIF\0'], [0xE1, 'Exif\0\0']] }), false);
  assert.equal(exif.respuesta.status, 422);
  assert.deepEqual(exif.json, { ok: false, error: 'exif' });

  const enorme = await subirFoto(env, avance.id, 1, jpegPrueba({ relleno: 701 * 1024 }), false);
  assert.equal(enorme.respuesta.status, 413);

  for (const n of [0, 7]) {
    const malo = await subirFoto(env, avance.id, n, jpegPrueba(), false);
    assert.equal(malo.respuesta.status, 400, String(n));
    assert.deepEqual(malo.json, { ok: false, error: 'n' });
  }
  assert.equal(db.avanceFotos.length, 0);

  const primera = jpegPrueba({ relleno: 600 * 1024 });
  assert.equal((await subirFoto(env, avance.id, 1, primera, false)).respuesta.status, 200);
  assert.equal((await subirFoto(env, avance.id, 2, primera, false)).respuesta.status, 507);
  assert.equal(db.avanceFotos.length, 1);
});

test('fotos del panel: miniaturas, marca de interna y borrado', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const avance = await publicar(env, (await crearProyecto(env)).id);
  const original = jpegPrueba({ relleno: 3000 });
  assert.equal((await subirFoto(env, avance.id, 1, original, false)).respuesta.status, 200);
  assert.equal((await subirFoto(env, avance.id, 2, jpegPrueba(), true)).respuesta.status, 200);

  const lista = await ejecutarAdmin(
    peticionAdmin('/api/avances/proyectos/1/avances'), env
  );
  assert.equal(lista.respuesta.status, 200);
  assert.deepEqual(lista.json.avances[0].fotos.map(foto => [foto.n, foto.interno]),
    [[1, 0], [2, 1]]);

  const miniatura = await ejecutarAdmin(
    peticionAdmin('/api/avances/' + avance.id + '/fotos/1'), env
  );
  assert.equal(miniatura.respuesta.status, 200);
  assert.equal(miniatura.respuesta.headers.get('cache-control'), 'no-store');
  assert.deepEqual(new Uint8Array(await miniatura.respuesta.arrayBuffer()), original);

  const quitada = await ejecutarAdmin(
    mutacion('/api/avances/' + avance.id + '/fotos/2', 'DELETE', undefined,
      { cabeceras: { 'Content-Type': 'application/json' } }), env
  );
  assert.equal(quitada.respuesta.status, 200);
  assert.equal(db.avanceFotos.length, 1);
});

/* ------------------------------------------------------------------------- *
 * Borrado en cascada y migración ausente.
 * ------------------------------------------------------------------------- */

test('borrar proyecto borra avances y fotos solo del proyecto', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const a = await crearProyecto(env, { cliente: 'Proyecto A' });
  const b = await crearProyecto(env, { cliente: 'Proyecto B', titulo: 'Otro proyecto' });
  const avanceA = await publicar(env, a.id);
  const avanceB = await publicar(env, b.id, { titulo: 'Avance B' });
  await subirFoto(env, avanceA.id, 1, jpegPrueba(), false);
  await subirFoto(env, avanceB.id, 1, jpegPrueba(), false);

  const borrado = await ejecutarAdmin(
    mutacion('/api/avances/proyectos/' + a.id, 'DELETE', undefined), env
  );
  assert.equal(borrado.respuesta.status, 200);
  assert.deepEqual(db.proyectos.map(fila => fila.id), [b.id]);
  assert.deepEqual(db.avances.map(fila => fila.proyecto_id), [b.id]);
  assert.deepEqual(db.avanceFotos.map(fila => fila.avance_id), [avanceB.id]);
  assert.equal(JSON.stringify(db.auditoria).includes('Proyecto A'), false);

  const borrarAvance = await ejecutarAdmin(
    mutacion('/api/avances/' + avanceB.id, 'DELETE', undefined), env
  );
  assert.equal(borrarAvance.respuesta.status, 200);
  assert.equal(db.avances.length, 0);
  assert.equal(db.avanceFotos.length, 0);
});

test('panel sin tablas nuevas: cuestionarios y borrado siguen; avances responde 503', async () => {
  const db = crearDB();
  const env = entornoAdmin(db);
  const turnstile = simularTurnstile(true);
  try {
    const envio = await worker.fetch(peticion(cuerpo({ folio: 'F33-ABC234' })), env, {});
    assert.equal(envio.status, 200);
  } finally {
    turnstile.restaurar();
  }

  db.sinAvances = true;
  const lista = await ejecutarAdmin(peticionAdmin('/api/avances/proyectos'), env);
  assert.equal(lista.respuesta.status, 200);
  assert.deepEqual(lista.json, { ok: true, disponible: false, proyectos: [] });

  const envios = await ejecutarAdmin(peticionAdmin('/api/envios'), env);
  assert.equal(envios.respuesta.status, 200);
  assert.equal(envios.json.total, 1);

  const crear = await ejecutarAdmin(mutacion('/api/avances/proyectos', 'POST', {
    cliente: 'Familia Ejemplo', titulo: 'Proyecto', inicio: '2026-01-01',
    entrega: '2026-02-01', semanas: 4
  }), env);
  assert.equal(crear.respuesta.status, 503);
  assert.deepEqual(crear.json, { ok: false, error: 'migracion' });

  const borrado = await ejecutarAdmin(
    mutacion('/api/envios/F33-ABC234', 'DELETE', { confirmar: 'F33-ABC234' }), env
  );
  assert.equal(borrado.respuesta.status, 200);
  assert.equal(db.filas.length, 0);
});

/* ------------------------------------------------------------------------- *
 * Aviso automático por correo.
 * ------------------------------------------------------------------------- */

test('aviso automático: apagado por omisión y sin afectar la publicación', async () => {
  const db = crearDB();
  const AVISO = buzon();
  const env = entornoAdmin(db, { AVISO });
  const proyecto = await crearProyecto(env);
  const aviso = await publicar(env, proyecto.id, { avisar_correo: true });
  assert.equal(aviso.aviso.enviado, false);
  assert.equal(AVISO.enviados.length, 0);
  assert.equal(db.avances.length, 1);
});

test('aviso automático encendido: solo enlace y frase, nunca el texto del avance', async () => {
  const db = crearDB();
  const AVISO = buzon();
  const env = entornoAdmin(db, { AVISO, AVISO_CLIENTE: '1' });
  const proyecto = await crearProyecto(env);
  const avance = await publicar(env, proyecto.id, {
    titulo: 'CENTINELA_TITULO',
    texto: 'CENTINELA_TEXTO',
    avisar_correo: true
  });

  assert.equal(avance.aviso.enviado, true);
  assert.equal(AVISO.enviados.length, 1);
  const mensaje = AVISO.enviados[0];
  assert.equal(mensaje.from, 'avisos@faro33studio.com');
  assert.equal(mensaje.to, 'familia@example.com');
  assert.match(mensaje.subject, /avance nuevo/i);
  assert.match(mensaje.text, /Hay un avance nuevo en tu proyecto/);
  assert.ok(mensaje.text.includes('#t='));
  assert.equal(mensaje.text.includes('CENTINELA_TEXTO'), false);
  assert.equal(mensaje.subject.includes('CENTINELA_TITULO'), false);
});

test('aviso automático: si falla o no hay correo, la publicación sigue', async () => {
  const db = crearDB();
  const AVISO = buzon(true);
  const env = entornoAdmin(db, { AVISO, AVISO_CLIENTE: '1' });
  const conCorreo = await crearProyecto(env);
  const falla = await publicar(env, conCorreo.id, { avisar_correo: true });
  assert.equal(falla.aviso.enviado, false);
  assert.equal(falla.aviso.motivo, 'fallo');
  assert.equal(db.avances.length, 1);

  const sinCorreo = await crearProyecto(env, {
    cliente: 'Sin correo', titulo: 'Proyecto sin correo', correo: ''
  });
  const omitido = await publicar(env, sinCorreo.id, { avisar_correo: true });
  assert.equal(omitido.aviso.enviado, false);
  assert.equal(omitido.aviso.motivo, 'sin_correo');
  assert.equal(db.avances.length, 2);
});

/* ------------------------------------------------------------------------- *
 * CORS y página estática.
 * ------------------------------------------------------------------------- */

test('preflight CORS de /avance anuncia X-F33-Avance y GET', async () => {
  const respuesta = await worker.fetch(new Request('https://faro33-intake.example/avance', {
    method: 'OPTIONS',
    headers: {
      Origin: ORIGEN_CLIENTE,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'x-f33-avance'
    }
  }), entornoAdmin(crearDB()), {});
  assert.equal(respuesta.status, 204);
  assert.equal(respuesta.headers.get('access-control-allow-origin'), ORIGEN_CLIENTE);
  assert.match(respuesta.headers.get('access-control-allow-headers'), /X-F33-Avance/);
  assert.match(respuesta.headers.get('access-control-allow-methods'), /GET/);
  assert.equal(respuesta.headers.get('cache-control'), 'no-store');
});

test('la página del cliente es privada, sin analítica y el token va en el fragmento', async () => {
  const { readFileSync } = await import('node:fs');
  const { dirname, join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const html = readFileSync(join(RAIZ, 'avance', 'index.html'), 'utf8');
  const js = readFileSync(join(RAIZ, 'assets', 'avance.js'), 'utf8');

  assert.match(html, /<html lang="es">/);
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.match(html, /\/assets\/avance\.css/);
  assert.match(html, /\/assets\/avance\.js/);
  for (const prohibido of ['consent.js', 'googletagmanager', 'connect.facebook',
    'fbq(', 'tiktok', 'clarity']) {
    assert.equal(html.toLowerCase().includes(prohibido.toLowerCase()), false,
      'la página incluye ' + prohibido);
  }
  assert.equal(js.includes('X-F33-Avance'), true);
  assert.equal(js.includes('/avance/#t='), false);
  assert.equal(js.includes("location.hash"), true);
  assert.equal(js.includes('https://wa.me/'), true);
  assert.equal(js.includes("WHATSAPP = '526675402559'"), true);
});
