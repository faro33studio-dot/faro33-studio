import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import {
  cuerpo, crearDB, crearEntorno, jpegPrueba, ORIGEN_PERMITIDO,
  peticion, simularTurnstile, worker
} from './soporte.mjs';
import {
  cifrarBytes, crearSubida, descifrarBytes, subidaValida
} from '../src/lib/cripto.js';
import { claveActiva } from '../src/lib/llaves.js';
import { revisarJpeg } from '../src/lib/util.js';

const { quitarMetadatos } = createRequire(import.meta.url)('../../assets/cuestionario.js');
const FOLIO = 'F33-ABC234';

async function enviarFormulario(env, campos = { fotos: 2 }, ip = '203.0.113.7') {
  const turnstile = simularTurnstile(true);
  try {
    const respuesta = await worker.fetch(
      peticion(cuerpo(campos), { cabeceras: { 'CF-Connecting-IP': ip } }), env, {});
    return { estado: respuesta.status, json: await respuesta.json() };
  } finally {
    turnstile.restaurar();
  }
}

async function preparar(extra) {
  const db = crearDB();
  const env = crearEntorno(db, extra);
  const { json } = await enviarFormulario(env);
  return { db, env, token: json.subida };
}

async function subir(env, opciones = {}) {
  const {
    folio = FOLIO, n = '1', token, datos = jpegPrueba(), tipo = 'image/jpeg',
    origen = ORIGEN_PERMITIDO, cabeceras = {}, metodo = 'POST'
  } = opciones;
  const todas = { Origin: origen, 'Content-Type': tipo, ...cabeceras };
  if (token !== undefined) todas['X-F33-Subida'] = token;
  const respuesta = await worker.fetch(new Request(
    'https://faro33-intake.example/foto?folio=' + folio + '&n=' + n,
    { method: metodo, headers: todas, body: metodo === 'POST' ? datos : undefined }), env, {});
  const texto = await respuesta.text();
  return { respuesta, estado: respuesta.status, json: texto ? JSON.parse(texto) : null };
}

test('el envío entrega token solo si anuncia fotos y no cambia lo validado', async () => {
  const env = crearEntorno(crearDB());
  const con = await enviarFormulario(env);
  assert.equal(con.estado, 200);
  assert.match(con.json.subida, /^\d{13}\.[0-9a-f]{64}$/);
  assert.equal(await subidaValida(env.HMAC_KEY, FOLIO, con.json.subida), true);
  const vence = Number(con.json.subida.split('.')[0]) - Date.now();
  assert.ok(vence > 14 * 60 * 1000 && vence <= 15 * 60 * 1000);

  for (const fotos of [undefined, 0, 6, '2', true]) {
    const sin = await enviarFormulario(crearEntorno(crearDB()), { fotos });
    assert.deepEqual(sin.json, { ok: true, folio: FOLIO });
  }
});

test('reintento del mismo folio: token solo para la misma conexión', async () => {
  const db = crearDB();
  const env = crearEntorno(db);
  await enviarFormulario(env);
  const misma = await enviarFormulario(env);
  assert.equal(typeof misma.json.subida, 'string');
  const otra = await enviarFormulario(env, { fotos: 2 }, '198.51.100.9');
  assert.deepEqual(otra.json, { ok: true, folio: FOLIO });
  assert.equal(db.filas.length, 1);
});

test('foto válida: se guarda cifrada y se descifra con AAD folio:n', async () => {
  const { db, env, token } = await preparar();
  const original = jpegPrueba({ relleno: 5000 });
  const { estado, json, respuesta } = await subir(env, { token, datos: original, n: '3' });
  assert.equal(estado, 200);
  assert.deepEqual(json, { ok: true, folio: FOLIO, n: 3 });
  assert.equal(respuesta.headers.get('access-control-allow-origin'), ORIGEN_PERMITIDO);
  assert.equal(db.adjuntos.length, 1);
  const fila = db.adjuntos[0];
  assert.equal(fila.bytes, original.length);
  assert.equal(fila.key_version, 1);
  assert.equal(fila.datos.byteLength, original.length + 16);
  assert.notDeepEqual(new Uint8Array(fila.datos).subarray(0, 4), original.subarray(0, 4));
  const { clave } = await claveActiva(env);
  const plano = await descifrarBytes(clave, fila, FOLIO + ':3');
  assert.deepEqual(new Uint8Array(plano), original);
});

test('cifrado de bytes: ida y vuelta (arreglo o ArrayBuffer) y AAD cruzado falla', async () => {
  const { clave } = await claveActiva(crearEntorno(crearDB()));
  const original = jpegPrueba();
  const paquete = await cifrarBytes(clave, original, FOLIO + ':1');
  for (const datos of [paquete.datos, Array.from(new Uint8Array(paquete.datos))]) {
    const plano = await descifrarBytes(clave, { iv: paquete.iv, datos }, FOLIO + ':1');
    assert.deepEqual(new Uint8Array(plano), original);
  }
  await assert.rejects(descifrarBytes(clave, paquete, FOLIO + ':2'));
  await assert.rejects(descifrarBytes(clave, paquete, 'F33-ZZZ999:1'));
});

test('token ausente, inválido, vencido o de otro folio: 403 y nada guardado', async () => {
  const { db, env, token } = await preparar();
  const [vence, firma] = token.split('.');
  const casos = [
    undefined,
    'basura',
    vence + '.' + (firma[0] === 'a' ? 'b' : 'a') + firma.slice(1),
    (Number(vence) + 60000) + '.' + firma,
    await crearSubida(env.HMAC_KEY, FOLIO, Date.now() - 16 * 60 * 1000),
    await crearSubida(env.HMAC_KEY, 'F33-ZZZ999')
  ];
  for (const caso of casos) {
    const { estado, json } = await subir(env, { token: caso });
    assert.equal(estado, 403, String(caso));
    assert.deepEqual(json, { ok: false, error: 'token' });
  }
  assert.equal(db.adjuntos.length, 0);
});

test('n fuera de 1–5 o folio mal formado: 400', async () => {
  const { db, env, token } = await preparar();
  for (const n of ['0', '6', '1.5', '01', 'x', '']) {
    assert.equal((await subir(env, { token, n })).estado, 400, 'n=' + n);
  }
  assert.equal((await subir(env, { token, folio: 'MALO' })).estado, 400);
  assert.equal(db.adjuntos.length, 0);
});

test('tipo, magia JPEG, estructura y Exif', async () => {
  const { db, env, token } = await preparar();
  assert.equal((await subir(env, { token, tipo: 'image/png' })).estado, 415);
  const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4]);
  assert.equal((await subir(env, { token, datos: png })).estado, 415);
  const truncado = jpegPrueba().subarray(0, 8);
  assert.equal((await subir(env, { token, datos: truncado })).estado, 415);
  const conExif = jpegPrueba({ segmentos: [[0xE0, 'JFIF\0'], [0xE1, 'Exif\0\0GPS']] });
  const rechazo = await subir(env, { token, datos: conExif });
  assert.equal(rechazo.estado, 422);
  assert.deepEqual(rechazo.json, { ok: false, error: 'exif' });
  assert.equal(db.adjuntos.length, 0);
});

test('quitarMetadatos del navegador deja un JPEG que el receptor acepta', () => {
  const conExif = jpegPrueba({
    segmentos: [[0xE0, 'JFIF\0'], [0xE1, 'Exif\0\0GPS'], [0xE1, 'http://ns.adobe.com/xap/'], [0xED, 'IPTC']]
  });
  assert.equal(revisarJpeg(conExif), 'exif');
  const limpio = new Uint8Array(Buffer.concat(quitarMetadatos(conExif)));
  assert.equal(revisarJpeg(limpio), 'ok');
  assert.deepEqual(limpio, jpegPrueba());
  assert.equal(quitarMetadatos(new Uint8Array([1, 2, 3])), null);
  assert.equal(quitarMetadatos(jpegPrueba().subarray(0, 6)), null);
});

test('demasiado grande por cabecera o por cuerpo real: 413; 700 KB exactos pasan', async () => {
  const { db, env, token } = await preparar();
  const base = jpegPrueba({ relleno: 0 }).length;
  const enorme = jpegPrueba({ relleno: 700 * 1024 - base + 1 });
  assert.equal((await subir(env, { token, datos: enorme })).estado, 413);
  const mentira = await subir(env, { token, cabeceras: { 'Content-Length': String(701 * 1024) } });
  assert.equal(mentira.estado, 413);
  assert.equal(db.adjuntos.length, 0);
  const justo = jpegPrueba({ relleno: 700 * 1024 - base });
  assert.equal((await subir(env, { token, datos: justo })).estado, 200);
});

test('folio inexistente con token válido: 404', async () => {
  const { db, env } = await preparar();
  const token = await crearSubida(env.HMAC_KEY, 'F33-ZZZ999');
  const { estado } = await subir(env, { folio: 'F33-ZZZ999', token });
  assert.equal(estado, 404);
  assert.equal(db.adjuntos.length, 0);
});

test('idempotente por (folio, n), incluso con el tope lleno', async () => {
  const { db, env, token } = await preparar();
  const primera = jpegPrueba({ relleno: 100 });
  assert.equal((await subir(env, { token, datos: primera })).estado, 200);
  assert.equal((await subir(env, { token, datos: jpegPrueba({ relleno: 200 }) })).estado, 200);
  assert.equal(db.adjuntos.length, 1);
  assert.equal(db.adjuntos[0].bytes, primera.length);
  db.adjuntos[0].bytes = 400 * 1024 * 1024;
  assert.equal((await subir(env, { token })).estado, 200);
});

test('tope total de almacenamiento: 507 con FOTOS_MAX_MB y con el 350 por omisión', async () => {
  for (const [extra, mb] of [[{ FOTOS_MAX_MB: '1' }, 1], [{}, 350]]) {
    const { db, env, token } = await preparar(extra);
    db.adjuntos.push({ folio: 'F33-ZZZ999', n: 1, bytes: mb * 1024 * 1024 - 10 });
    const { estado, json } = await subir(env, { token });
    assert.equal(estado, 507);
    assert.deepEqual(json, { ok: false, error: 'espacio' });
    assert.equal(db.adjuntos.length, 1);
  }
});

test('CORS: preflight de /foto, origen ajeno y método', async () => {
  const { env, token } = await preparar();
  const previo = await worker.fetch(new Request(
    'https://faro33-intake.example/foto?folio=' + FOLIO + '&n=1', {
      method: 'OPTIONS',
      headers: {
        Origin: ORIGEN_PERMITIDO,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-f33-subida'
      }
    }), env, {});
  assert.equal(previo.status, 204);
  assert.match(previo.headers.get('access-control-allow-headers'), /X-F33-Subida/);

  const ajeno = await subir(env, { token, origen: 'https://malicioso.example' });
  assert.equal(ajeno.estado, 403);
  assert.equal(ajeno.respuesta.headers.get('access-control-allow-origin'), null);
  assert.equal((await subir(env, { token, metodo: 'GET' })).estado, 405);
});

test('sin la tabla adjuntos: el envío sigue igual y la foto responde 500', async () => {
  const db = crearDB();
  db.sinAdjuntos = true;
  const env = crearEntorno(db);
  const envio = await enviarFormulario(env);
  assert.equal(envio.estado, 200);
  assert.equal((await subir(env, { token: envio.json.subida })).estado, 500);
});

test('los logs de fotos solo llevan evento, código, folio y n', async () => {
  const { env, token } = await preparar();
  const original = console.log;
  const lineas = [];
  console.log = (...partes) => lineas.push(partes.join(' '));
  try {
    await subir(env, { token });
    await subir(env, { token: 'malo' });
  } finally {
    console.log = original;
  }
  assert.equal(lineas.length, 2);
  for (const linea of lineas) {
    assert.deepEqual(Object.keys(JSON.parse(linea)).sort(), ['codigo', 'evento', 'folio', 'n']);
  }
});
