import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { crearDB, crearEntorno, worker } from './soporte.mjs';
import { cifrar, hmacHex } from '../src/lib/cripto.js';
import { claveActiva } from '../src/lib/llaves.js';
import { aadDe, tokenNuevo } from '../src/lib/avance.js';

/* Certificados de PRUEBA (openssl). Nunca se usan claves reales. */
const CARPETA = mkdtempSync(join(tmpdir(), 'f33-pases-descarga-'));
const CA = join(CARPETA, 'ca.pem');
const CA_KEY = join(CARPETA, 'ca-key.pem');
const FIRMANTE = join(CARPETA, 'firmante.pem');
const FIRMANTE_KEY = join(CARPETA, 'firmante-key.pem');

function openssl(argumentos) {
  const resultado = spawnSync('openssl', argumentos, { encoding: 'utf8' });
  if (resultado.status !== 0) {
    throw new Error('openssl falló: ' + (resultado.stderr || resultado.stdout));
  }
  return resultado;
}

openssl([
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
  '-keyout', CA_KEY, '-out', CA,
  '-days', '3650',
  '-subj', '/CN=Faro33 WWDR Test CA/O=Faro 33 Studio (PRUEBA)/C=MX',
  '-addext', 'basicConstraints=critical,CA:TRUE',
  '-addext', 'keyUsage=critical,keyCertSign,cRLSign'
]);
const CSR = join(CARPETA, 'firmante.csr');
const EXT = join(CARPETA, 'firmante.ext');
writeFileSync(EXT, 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n');
openssl([
  'req', '-new', '-newkey', 'rsa:2048', '-nodes',
  '-keyout', FIRMANTE_KEY, '-out', CSR,
  '-subj', '/CN=Faro33 Pass Signer Test/O=Faro 33 Studio (PRUEBA)/C=MX'
]);
openssl([
  'x509', '-req', '-in', CSR, '-CA', CA, '-CAkey', CA_KEY,
  '-CAcreateserial', '-out', FIRMANTE, '-days', '3650', '-extfile', EXT
]);

after(() => {
  rmSync(CARPETA, { recursive: true, force: true });
});

const CERT_PEM = readFileSync(FIRMANTE, 'utf8');
const KEY_PEM = readFileSync(FIRMANTE_KEY, 'utf8');
const CA_PEM = readFileSync(CA, 'utf8');
const PASS_TYPE = 'pass.com.faro33studio.avance.prueba';
const ORIGEN = 'https://faro33studio.com';
const CADUCADO = 'El enlace del pase caducó. Vuelve a tu página de avance y tócalo de nuevo.';

function entornoApple(db, extra = {}) {
  return crearEntorno(db, {
    PASES_ACTIVOS: '1',
    PASES_APPLE_PASS_TYPE: PASS_TYPE,
    PASES_APPLE_TEAM_ID: 'TEAMTEST123',
    PASES_APPLE_CERT_PEM: CERT_PEM,
    PASES_APPLE_KEY_PEM: KEY_PEM,
    PASES_APPLE_WWDR_PEM: CA_PEM,
    PASES_APPLE_WEB_SERVICE_URL: 'https://faro33-intake.example/v1',
    AVANCE_RATE_LIMIT_PER_HOUR: '1000',
    RATE_LIMIT_PER_HOUR: '1000',
    ...extra
  });
}

async function sembrarProyecto(env, db, extra = {}) {
  const token = tokenNuevo();
  const { version, clave } = await claveActiva(env);
  const datosProyecto = {
    cliente: 'Familia Roble',
    titulo: 'Cocina Casa Roble',
    ciudad: 'Culiacán',
    correo: '',
    telefono: '',
    inicio: '2026-01-05',
    entrega: '2026-03-20',
    semanas: 10,
    etapa: 2,
    porcentaje: 99,
    proximo_titulo: 'Visita de medición',
    proximo_texto: 'martes 10:00',
    ...extra
  };
  const cifradoDatos = await cifrar(clave, datosProyecto, aadDe('proyectos', 1));
  const cifradoToken = await cifrar(clave, { token }, aadDe('proyectos', 1));
  db.proyectos.push({
    id: 1,
    created_at: '2026-01-02T10:00:00.000Z',
    activo: 1,
    token_hmac: await hmacHex(env.HMAC_KEY, token),
    token_iv: cifradoToken.iv,
    token_cifrado: cifradoToken.ciphertext,
    key_version: version,
    datos_iv: cifradoDatos.iv,
    datos_cifrado: cifradoDatos.ciphertext
  });
  return token;
}

function peticion(ruta, opciones = {}) {
  const cabeceras = {
    ...(opciones.origen === false ? {} : { Origin: ORIGEN }),
    'CF-Connecting-IP': opciones.ip || '203.0.113.120',
    ...(opciones.token ? { 'X-F33-Avance': opciones.token } : {}),
    ...(opciones.cabeceras || {})
  };
  return new Request('https://faro33-intake.example' + ruta, {
    method: opciones.method || 'GET',
    headers: cabeceras
  });
}

async function emitir(env, token) {
  const respuesta = await worker.fetch(
    peticion('/avance/pase/apple/codigo', { method: 'POST', token }), env, {}
  );
  return { respuesta, json: await respuesta.json() };
}

/* ------------------------------------------------------------------------- *
 * `pases` en GET /avance
 * ------------------------------------------------------------------------- */

test('/avance: pases en false con la bandera apagada y según los secretos', async () => {
  const dbApagada = crearDB();
  const envApagada = crearEntorno(dbApagada, { AVANCE_RATE_LIMIT_PER_HOUR: '1000' });
  const tokenApagada = await sembrarProyecto(envApagada, dbApagada);
  const apagada = await worker.fetch(
    peticion('/avance', { token: tokenApagada, ip: '203.0.113.121' }), envApagada, {}
  );
  assert.equal(apagada.status, 200);
  assert.deepEqual((await apagada.json()).pases, { apple: false, google: false });

  // Bandera encendida pero sin secretos de Google: solo Apple.
  const dbApple = crearDB();
  const envApple = entornoApple(dbApple);
  const tokenApple = await sembrarProyecto(envApple, dbApple);
  const soloApple = await worker.fetch(
    peticion('/avance', { token: tokenApple, ip: '203.0.113.122' }), envApple, {}
  );
  assert.deepEqual((await soloApple.json()).pases, { apple: true, google: false });

  // Ambos configurados.
  const dbAmbos = crearDB();
  const envAmbos = entornoApple(dbAmbos, {
    PASES_GOOGLE_ISSUER_ID: '1234567890',
    PASES_GOOGLE_SA_EMAIL: 'cuenta-servicio@ejemplo.iam.gserviceaccount.com',
    PASES_GOOGLE_SA_KEY_PEM: KEY_PEM
  });
  const tokenAmbos = await sembrarProyecto(envAmbos, dbAmbos);
  const ambos = await worker.fetch(
    peticion('/avance', { token: tokenAmbos, ip: '203.0.113.123' }), envAmbos, {}
  );
  assert.deepEqual((await ambos.json()).pases, { apple: true, google: true });
});

/* ------------------------------------------------------------------------- *
 * Emisión del código
 * ------------------------------------------------------------------------- */

test('código: emisión con token, 401 sin token y solo el hash en D1', async () => {
  const db = crearDB();
  const env = entornoApple(db);
  const token = await sembrarProyecto(env, db);

  const emision = await emitir(env, token);
  assert.equal(emision.respuesta.status, 200, JSON.stringify(emision.json));
  assert.deepEqual(Object.keys(emision.json), ['codigo']);
  assert.match(emision.json.codigo, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(emision.json.codigo, 'base64url').length, 32, 'deben ser 256 bits');

  assert.equal(db.pasesCodigos.length, 1);
  const fila = db.pasesCodigos[0];
  assert.equal(fila.proyecto_id, 1);
  assert.equal(fila.codigo_hash, createHash('sha256').update(emision.json.codigo).digest('hex'));
  assert.equal(fila.codigo_hash.includes(emision.json.codigo), false);
  assert.equal(JSON.stringify(fila).includes(emision.json.codigo), false, 'el código quedó en claro');
  const vida = Date.parse(fila.expira_en) - Date.parse(fila.creado_en);
  assert.equal(vida, 5 * 60 * 1000, 'el código debe vivir 5 minutos');

  const sinToken = await worker.fetch(
    peticion('/avance/pase/apple/codigo', { method: 'POST', ip: '203.0.113.124' }), env, {}
  );
  assert.equal(sinToken.status, 401);
  assert.deepEqual(await sinToken.json(), { ok: false, error: 'token' });

  const tokenFalso = await worker.fetch(
    peticion('/avance/pase/apple/codigo', {
      method: 'POST', token: 'A'.repeat(43), ip: '203.0.113.125'
    }), env, {}
  );
  assert.equal(tokenFalso.status, 401);
  assert.equal(db.pasesCodigos.length, 1, 'un token inválido no debe emitir código');

  const metodo = await worker.fetch(
    peticion('/avance/pase/apple/codigo', { token, ip: '203.0.113.126' }), env, {}
  );
  assert.equal(metodo.status, 405);
});

/* ------------------------------------------------------------------------- *
 * Canje del código y .pkpass
 * ------------------------------------------------------------------------- */

test('canje: .pkpass con sus cabeceras, código borrado y segundo canje 410', async () => {
  const db = crearDB();
  const env = entornoApple(db);
  const token = await sembrarProyecto(env, db);
  const emision = await emitir(env, token);
  assert.equal(emision.respuesta.status, 200);
  const codigo = emision.json.codigo;

  // Navegación del iPhone: sin Origin (no es fetch).
  const canje = await worker.fetch(
    peticion('/avance/pase/apple?c=' + encodeURIComponent(codigo), {
      origen: false, ip: '203.0.113.127'
    }), env, {}
  );
  assert.equal(canje.status, 200);
  assert.equal(canje.headers.get('content-type'), 'application/vnd.apple.pkpass');
  assert.equal(canje.headers.get('content-disposition'),
    'attachment; filename="faro33-avance.pkpass"');
  assert.equal(canje.headers.get('cache-control'), 'no-store');
  assert.equal(canje.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(canje.headers.get('referrer-policy'), 'no-referrer');
  const bytes = new Uint8Array(await canje.arrayBuffer());
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4B);
  assert.equal(db.pasesCodigos.length, 0, 'el código se borra al usarlo');
  assert.equal(db.pases.length, 1);
  assert.equal(db.pases[0].tipo, 'apple');

  const segundo = await worker.fetch(
    peticion('/avance/pase/apple?c=' + encodeURIComponent(codigo), {
      origen: false, ip: '203.0.113.128'
    }), env, {}
  );
  assert.equal(segundo.status, 410);
  assert.equal(segundo.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal((await segundo.text()).trim(), CADUCADO);
});

test('canje: código caducado o inexistente responde 410 y no entrega pase', async () => {
  const db = crearDB();
  const env = entornoApple(db);
  const token = await sembrarProyecto(env, db);
  const emision = await emitir(env, token);
  assert.equal(emision.respuesta.status, 200);

  db.pasesCodigos[0].expira_en = new Date(Date.now() - 60 * 1000).toISOString();
  const caducado = await worker.fetch(
    peticion('/avance/pase/apple?c=' + encodeURIComponent(emision.json.codigo), {
      origen: false, ip: '203.0.113.129'
    }), env, {}
  );
  assert.equal(caducado.status, 410);
  assert.equal((await caducado.text()).trim(), CADUCADO);
  assert.equal(db.pasesCodigos.length, 0, 'el código caducado también se borra');

  for (const codigo of ['A'.repeat(43), 'corto', '']) {
    const respuesta = await worker.fetch(
      peticion('/avance/pase/apple?c=' + encodeURIComponent(codigo), {
        origen: false, ip: '203.0.113.130'
      }), env, {}
    );
    assert.equal(respuesta.status, 410, 'código «' + codigo + '»');
    assert.equal((await respuesta.text()).trim(), CADUCADO);
  }
});

/* ------------------------------------------------------------------------- *
 * Google y rutas apagadas
 * ------------------------------------------------------------------------- */

test('Google: la página recibe el enlace firmado con el token', async () => {
  const db = crearDB();
  const env = entornoApple(db, {
    PASES_GOOGLE_ISSUER_ID: '1234567890',
    PASES_GOOGLE_SA_EMAIL: 'cuenta-servicio@ejemplo.iam.gserviceaccount.com',
    PASES_GOOGLE_SA_KEY_PEM: KEY_PEM
  });
  const token = await sembrarProyecto(env, db);
  const respuesta = await worker.fetch(
    peticion('/avance/pase/google', { token, ip: '203.0.113.131' }), env, {}
  );
  assert.equal(respuesta.status, 200);
  const cuerpo = await respuesta.json();
  assert.equal(cuerpo.ok, true);
  assert.equal(cuerpo.serial, 'F33-G-1');
  assert.match(cuerpo.enlace, /^https:\/\/pay\.google\.com\/gp\/v\/save\//);
});

test('rutas de descarga apagadas o sin certificados', async () => {
  const db = crearDB();
  const envApagado = crearEntorno(db, { AVANCE_RATE_LIMIT_PER_HOUR: '1000' });
  const token = await sembrarProyecto(envApagado, db);

  const emisionApagada = await worker.fetch(
    peticion('/avance/pase/apple/codigo', {
      method: 'POST', token, ip: '203.0.113.132'
    }), envApagado, {}
  );
  assert.equal(emisionApagada.status, 404);

  const canjeApagado = await worker.fetch(
    peticion('/avance/pase/apple?c=' + 'A'.repeat(43), {
      origen: false, ip: '203.0.113.133'
    }), envApagado, {}
  );
  assert.equal(canjeApagado.status, 404);

  const dbSinCert = crearDB();
  const envSinCert = crearEntorno(dbSinCert, {
    PASES_ACTIVOS: '1',
    PASES_APPLE_PASS_TYPE: PASS_TYPE,
    PASES_APPLE_TEAM_ID: 'TEAMTEST123',
    AVANCE_RATE_LIMIT_PER_HOUR: '1000'
  });
  const tokenSinCert = await sembrarProyecto(envSinCert, dbSinCert);
  const sinCert = await worker.fetch(
    peticion('/avance/pase/apple/codigo', {
      method: 'POST', token: tokenSinCert, ip: '203.0.113.134'
    }), envSinCert, {}
  );
  assert.equal(sinCert.status, 503);
  assert.equal((await sinCert.json()).error, 'pases_sin_configurar');
});
