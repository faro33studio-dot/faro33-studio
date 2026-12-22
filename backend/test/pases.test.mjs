import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  crearDB, crearEntorno, pases
} from './soporte.mjs';
import { cifrar, hmacHex } from '../src/lib/cripto.js';
import { claveActiva } from '../src/lib/llaves.js';
import { aadDe, tokenNuevo } from '../src/lib/avance.js';

const {
  alCambiarProyecto,
  asegurarPaseApple,
  avisarApple,
  claseGenerica,
  crearPkpass,
  datosDelPase,
  enlaceGuardar,
  hashTokenPase,
  manejarApple,
  objetoGenerico,
  passJson,
  peticionActualizar,
  porcentajeDeEtapas,
  tokenDePase
} = pases;

/* ------------------------------------------------------------------------- *
 * Certificados de PRUEBA (openssl). Nunca se usan claves reales.
 * ------------------------------------------------------------------------- */

const CARPETA = mkdtempSync(join(tmpdir(), 'f33-pases-'));
const CA = join(CARPETA, 'ca.pem');
const CA_KEY = join(CARPETA, 'ca-key.pem');
const FIRMANTE = join(CARPETA, 'firmante.pem');
const FIRMANTE_KEY = join(CARPETA, 'firmante-key.pem');

function openssl(argumentos, opciones = {}) {
  const resultado = spawnSync('openssl', argumentos, {
    encoding: 'utf8',
    ...opciones
  });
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

/* ------------------------------------------------------------------------- *
 * Utilidades de las pruebas.
 * ------------------------------------------------------------------------- */

function etapasCon(indice, estados) {
  const nombres = [
    'Medición', 'Diseño y aprobación', 'Fabricación en taller',
    'Instalación', 'Entrega y revisión'
  ];
  return nombres.map((nombre, i) => ({
    nombre,
    estado: estados ? estados[i] : (i < indice ? 'ok' : (i === indice ? 'now' : 'next')),
    fecha: null
  }));
}

function datosFicticios(extra = {}) {
  return datosDelPase({
    titulo: 'Cocina Casa Roble',
    etapa: 2,
    etapas: etapasCon(2),
    porcentaje: 99, // debe ignorarse: manda la etapa
    proximo: { titulo: 'Visita de medición', texto: 'martes 10:00' },
    novedades: [{ titulo: 'Puertas enchapadas', texto: 'Ya están listas.' }],
    url: 'https://faro33studio.com/avance/#t=TOKEN_DE_PRUEBA',
    ...extra
  });
}

function passDePrueba(datos = datosFicticios()) {
  return passJson(datos, {
    passTypeIdentifier: 'pass.com.faro33studio.avance.prueba',
    teamIdentifier: 'TEAMTEST123',
    serial: 'F33-PASE-1',
    authenticationToken: 'token-de-prueba',
    webServiceURL: 'https://faro33-intake.example/v1'
  });
}

function peticionApple(ruta, opciones = {}) {
  return new Request('https://faro33-intake.example' + ruta, {
    method: opciones.method || 'GET',
    headers: opciones.cabeceras || {},
    body: opciones.body
  });
}

function pem(etiqueta, bytes) {
  const base64 = Buffer.from(bytes).toString('base64').match(/.{1,64}/g).join('\n');
  return '-----BEGIN ' + etiqueta + '-----\n' + base64 + '\n-----END ' + etiqueta + '-----\n';
}

async function parRsa() {
  return crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify']
  );
}

async function parEc() {
  return crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
}

function b64urlABytes(texto) {
  return new Uint8Array(Buffer.from(texto, 'base64url'));
}

/* ------------------------------------------------------------------------- *
 * Porcentaje y datos neutros.
 * ------------------------------------------------------------------------- */

test('porcentajeDeEtapas: 10, 30, 55, 85, 95 y 100 con todas ok', () => {
  assert.equal(porcentajeDeEtapas(etapasCon(0)), 10);
  assert.equal(porcentajeDeEtapas(etapasCon(1)), 30);
  assert.equal(porcentajeDeEtapas(etapasCon(2)), 55);
  assert.equal(porcentajeDeEtapas(etapasCon(3)), 85);
  assert.equal(porcentajeDeEtapas(etapasCon(4)), 95);
  assert.equal(porcentajeDeEtapas(etapasCon(4, ['ok', 'ok', 'ok', 'ok', 'ok'])), 100);
  assert.equal(porcentajeDeEtapas([]), 0);
  assert.equal(porcentajeDeEtapas(['next', 'next', 'next', 'next', 'next']), 0);
  assert.equal(porcentajeDeEtapas(['ok', 'ok', 'ok', 'next', 'next']), 55);
});

test('datosDelPase: etapa, avance desde etapas, garantía de cocina y enlace', () => {
  const datos = datosFicticios();
  assert.equal(datos.proyecto, 'Cocina Casa Roble');
  assert.equal(datos.etapa, 'Fabricación en taller');
  assert.equal(datos.porcentaje, 55, 'el 99 del campo porcentaje no debe usarse');
  assert.equal(datos.garantiaMeses, 6);
  assert.match(datos.garantia, /6 meses en cocinas/);
  assert.equal(datos.url, 'https://faro33studio.com/avance/#t=TOKEN_DE_PRUEBA');
  assert.equal(datos.estudio, 'Arquitectura e interiorismo · Culiacán');
  assert.equal(datos.lema, 'Interiores que inspiran');
  assert.equal(datos.marca, 'FARO 33 STUDIO');
  assert.equal(datos.whatsapp, 'https://wa.me/526675402559');

  const general = datosDelPase({
    titulo: 'Remodelación de sala', etapa: 0, etapas: etapasCon(0),
    url: 'https://faro33studio.com/avance/#t=X'
  });
  assert.equal(general.garantiaMeses, 3);
  assert.match(general.garantia, /3 meses/);
  assert.equal(general.porcentaje, 10);
  assert.equal(general.novedad, 'Todavía no hay novedades publicadas.');
});

/* ------------------------------------------------------------------------- *
 * Apple · pass.json
 * ------------------------------------------------------------------------- */

test('pass.json: generic, QR, colores rgb y changeMessage solo en la etapa', () => {
  const pass = passDePrueba();
  assert.equal(pass.formatVersion, 1);
  assert.equal(pass.passTypeIdentifier, 'pass.com.faro33studio.avance.prueba');
  assert.equal(pass.teamIdentifier, 'TEAMTEST123');
  assert.equal(pass.serialNumber, 'F33-PASE-1');
  assert.equal(pass.logoText, 'FARO 33 STUDIO');
  assert.equal(pass.backgroundColor, 'rgb(19,48,92)');
  assert.equal(pass.labelColor, 'rgb(201,168,106)');
  assert.equal(pass.foregroundColor, 'rgb(244,239,230)');
  assert.equal(pass.webServiceURL, 'https://faro33-intake.example/v1');
  assert.equal(pass.authenticationToken, 'token-de-prueba');
  assert.equal(pass.barcodes[0].format, 'PKBarcodeFormatQR');
  assert.equal(pass.barcodes[0].message, 'https://faro33studio.com/avance/#t=TOKEN_DE_PRUEBA');

  const todos = [
    ...pass.generic.primaryFields,
    ...pass.generic.secondaryFields,
    ...pass.generic.auxiliaryFields,
    ...pass.generic.backFields
  ];
  const conAviso = todos.filter(campo => Object.prototype.hasOwnProperty.call(campo, 'changeMessage'));
  assert.equal(conAviso.length, 1);
  assert.equal(conAviso[0].key, 'etapa');
  assert.equal(conAviso[0].changeMessage, 'Tu proyecto pasó a: %@');
  assert.equal(pass.generic.primaryFields[0].value, 'Cocina Casa Roble');
  assert.deepEqual(pass.generic.secondaryFields.map(campo => campo.value), ['Fabricación en taller', '55%']);
  assert.equal(pass.generic.backFields[0].value, 'Puertas enchapadas: Ya están listas.');
  assert.equal(pass.generic.backFields.at(-1).value, 'Interiores que inspiran');
});

/* ------------------------------------------------------------------------- *
 * Apple · .pkpass, ZIP y CMS
 * ------------------------------------------------------------------------- */

test('crearPkpass: ZIP con manifest SHA-1 correcto y firma CMS verificada por openssl', async () => {
  const bytes = await crearPkpass({
    passJson: passDePrueba(),
    certPem: CERT_PEM,
    keyPem: KEY_PEM,
    wwdrPem: CA_PEM,
    ahora: Date.UTC(2026, 0, 15, 12, 0, 0)
  });
  assert.ok(bytes instanceof Uint8Array);
  const ruta = join(CARPETA, 'ejemplo.pkpass');
  writeFileSync(ruta, bytes);

  const listado = spawnSync('unzip', ['-l', ruta], { encoding: 'utf8' });
  assert.equal(listado.status, 0, listado.stderr);
  for (const nombre of ['pass.json', 'icon.png', 'icon@2x.png', 'logo.png', 'logo@2x.png',
    'manifest.json', 'signature']) {
    assert.match(listado.stdout, new RegExp('\\b' + nombre.replace(/[.@]/g, '\\$&') + '\\b'));
  }

  const extraer = nombre => {
    const salida = spawnSync('unzip', ['-p', ruta, nombre]);
    assert.equal(salida.status, 0, salida.stderr ? String(salida.stderr) : nombre);
    return salida.stdout;
  };
  const manifiesto = JSON.parse(extraer('manifest.json').toString('utf8'));
  for (const nombre of ['pass.json', 'icon.png', 'icon@2x.png', 'logo.png', 'logo@2x.png']) {
    const sha1 = createHash('sha1').update(extraer(nombre)).digest('hex');
    assert.equal(manifiesto[nombre], sha1, 'SHA-1 distinto en ' + nombre);
  }

  const png = extraer('icon.png');
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

  const carpeta = join(CARPETA, 'extraido');
  mkdirSync(carpeta);
  const descomprimir = spawnSync('unzip', ['-o', ruta, '-d', carpeta], { encoding: 'utf8' });
  assert.equal(descomprimir.status, 0, descomprimir.stderr);
  const verificacion = spawnSync('openssl', [
    'smime', '-verify', '-binary', '-inform', 'DER',
    '-in', join(carpeta, 'signature'),
    '-content', join(carpeta, 'manifest.json'),
    '-CAfile', CA, '-purpose', 'any'
  ], { encoding: 'utf8' });
  assert.equal(verificacion.status, 0, verificacion.stderr || verificacion.stdout);
  assert.match(verificacion.stdout + verificacion.stderr, /Verification successful/i);
});

test('crearPkpass exige certificados y un pass.json válido', async () => {
  await assert.rejects(
    () => crearPkpass({ passJson: passDePrueba(), certPem: '', keyPem: '', wwdrPem: '' }),
    /certificados_requeridos/
  );
  await assert.rejects(
    () => crearPkpass({ passJson: {}, certPem: CERT_PEM, keyPem: KEY_PEM, wwdrPem: CA_PEM }),
    /_requerido/
  );
});

/* ------------------------------------------------------------------------- *
 * Servicio web de Apple sobre D1 falso.
 * ------------------------------------------------------------------------- */

const PASS_TYPE = 'pass.com.faro33studio.avance.prueba';
const DISPOSITIVO = 'dispositivo-de-prueba-1';
const PUSH = 'b'.repeat(64);

async function entornoConPase() {
  const db = crearDB();
  const env = crearEntorno(db, { PASES_APPLE_PASS_TYPE: PASS_TYPE });
  const pase = await asegurarPaseApple(env, { proyectoId: 1, passType: PASS_TYPE });
  const token = await tokenDePase(env, pase.serial);
  return { db, env, pase, token };
}

function cabeceraAuth(token) {
  return { Authorization: 'ApplePass ' + token };
}

test('Apple Web Service: registro, token incorrecto 401, lista, 204, descarga, 304 y baja', async () => {
  const { db, env, pase, token } = await entornoConPase();
  const bytes = new TextEncoder().encode('PK-DE-PRUEBA');
  const opciones = {
    construirPase: async () => bytes
  };

  assert.equal(await hashTokenPase(token), pase.token_hash);
  assert.equal(db.pases.length, 1);
  assert.equal(JSON.stringify(db.pases[0]).includes(token), false, 'el token quedó en claro en D1');

  const registro = await manejarApple(peticionApple(
    '/v1/devices/' + DISPOSITIVO + '/registrations/' + PASS_TYPE + '/' + pase.serial,
    { method: 'POST', cabeceras: cabeceraAuth(token), body: JSON.stringify({ pushToken: PUSH }) }
  ), env, opciones);
  assert.equal(registro.status, 201, await registro.text());
  assert.equal(db.pasesDispositivos.length, 1);
  assert.equal(db.pasesDispositivos[0].push_token, PUSH);

  const repetido = await manejarApple(peticionApple(
    '/v1/devices/' + DISPOSITIVO + '/registrations/' + PASS_TYPE + '/' + pase.serial,
    { method: 'POST', cabeceras: cabeceraAuth(token), body: JSON.stringify({ pushToken: PUSH }) }
  ), env, opciones);
  assert.equal(repetido.status, 200);

  const malo = await manejarApple(peticionApple(
    '/v1/devices/' + DISPOSITIVO + '/registrations/' + PASS_TYPE + '/' + pase.serial,
    { method: 'POST', cabeceras: cabeceraAuth('token-incorrecto'),
      body: JSON.stringify({ pushToken: PUSH }) }
  ), env, opciones);
  assert.equal(malo.status, 401);
  assert.deepEqual(await malo.json(), { error: 'token' });

  const lista = await manejarApple(peticionApple(
    '/v1/devices/' + DISPOSITIVO + '/registrations/' + PASS_TYPE
  ), env, opciones);
  assert.equal(lista.status, 200);
  const cuerpoLista = await lista.json();
  assert.deepEqual(cuerpoLista.serialNumbers, [pase.serial]);
  assert.equal(typeof cuerpoLista.lastUpdated, 'string');
  assert.ok(cuerpoLista.lastUpdated.length > 0);

  const vacia = await manejarApple(peticionApple(
    '/v1/devices/otro-dispositivo/registrations/' + PASS_TYPE
  ), env, opciones);
  assert.equal(vacia.status, 204);

  const descarga = await manejarApple(peticionApple(
    '/v1/passes/' + PASS_TYPE + '/' + pase.serial,
    { cabeceras: cabeceraAuth(token) }
  ), env, opciones);
  assert.equal(descarga.status, 200);
  assert.equal(descarga.headers.get('content-type'), 'application/vnd.apple.pkpass');
  assert.ok(descarga.headers.get('last-modified'));
  assert.deepEqual(new Uint8Array(await descarga.arrayBuffer()), bytes);

  const sinCambios = await manejarApple(peticionApple(
    '/v1/passes/' + PASS_TYPE + '/' + pase.serial,
    { cabeceras: {
      ...cabeceraAuth(token),
      'If-Modified-Since': descarga.headers.get('last-modified')
    } }
  ), env, opciones);
  assert.equal(sinCambios.status, 304);

  const baja = await manejarApple(peticionApple(
    '/v1/devices/' + DISPOSITIVO + '/registrations/' + PASS_TYPE + '/' + pase.serial,
    { method: 'DELETE', cabeceras: cabeceraAuth(token) }
  ), env, opciones);
  assert.equal(baja.status, 200);
  assert.equal(db.pasesDispositivos.length, 0);

  const despues = await manejarApple(peticionApple(
    '/v1/devices/' + DISPOSITIVO + '/registrations/' + PASS_TYPE
  ), env, opciones);
  assert.equal(despues.status, 204);
});

test('Apple Web Service: pase inexistente y log', async () => {
  const { env } = await entornoConPase();
  const inexistente = await manejarApple(peticionApple(
    '/v1/passes/' + PASS_TYPE + '/NO-EXISTE',
    { cabeceras: { Authorization: 'ApplePass ' + 'x'.repeat(64) } }
  ), env, {});
  assert.equal(inexistente.status, 404);

  const log = await manejarApple(peticionApple('/v1/log', {
    method: 'POST',
    body: JSON.stringify({ logs: ['sin datos personales'] })
  }), env, {});
  assert.equal(log.status, 200);
});

test('intake: /v1 apagado responde 404 y con PASES_ACTIVOS sin certificados 503', async () => {
  const db = crearDB();
  const env = crearEntorno(db);
  const apagado = await (await import('./soporte.mjs')).worker.fetch(
    peticionApple('/v1/log', { method: 'POST', body: '{}' }), env, {}
  );
  assert.equal(apagado.status, 404);

  env.PASES_ACTIVOS = '1';
  const sinCerts = await (await import('./soporte.mjs')).worker.fetch(
    peticionApple('/v1/log', { method: 'POST', body: '{}' }), env, {}
  );
  assert.equal(sinCerts.status, 503);
  assert.match((await sinCerts.json()).mensaje, /no están configurados/);
});

/* ------------------------------------------------------------------------- *
 * Google Wallet
 * ------------------------------------------------------------------------- */

test('Google: clase y objeto con los módulos, QR y colores pedidos', () => {
  const clase = claseGenerica(datosFicticios(), '1234567890');
  assert.equal(clase.id, '1234567890.faro33_avance');
  assert.equal(clase.cardTitle.defaultValue.value, 'FARO 33 STUDIO');
  assert.equal(clase.hexBackgroundColor, '#13305C');
  assert.equal(clase.logo.sourceUri.uri, 'https://faro33studio.com/assets/avance/pase-logo.png');

  const objeto = objetoGenerico(datosFicticios(), '1234567890', 'F33-G-1');
  assert.equal(objeto.id, '1234567890.F33-G-1');
  assert.equal(objeto.classId, clase.id);
  assert.equal(objeto.cardTitle.defaultValue.value, 'FARO 33 STUDIO');
  assert.equal(objeto.header.defaultValue.value, 'Cocina Casa Roble');
  assert.equal(objeto.subheader.defaultValue.value, 'Fabricación en taller');
  assert.equal(objeto.barcode.type, 'QR_CODE');
  assert.equal(objeto.barcode.value, 'https://faro33studio.com/avance/#t=TOKEN_DE_PRUEBA');
  assert.equal(objeto.hexBackgroundColor, '#13305C');
  const modulos = Object.fromEntries(objeto.textModulesData.map(modulo => [modulo.id, modulo.body]));
  assert.equal(modulos.etapa, 'Fabricación en taller');
  assert.equal(modulos.avance, '55%');
  assert.equal(modulos.garantia, '6 meses en cocinas (instalación y herrajes).');
  assert.match(modulos.novedad, /Puertas enchapadas/);
  const enlaces = Object.fromEntries(objeto.linksModuleData.uris.map(u => [u.id, u]));
  assert.match(enlaces.avance.uri, /^https:\/\/faro33studio\.com\/avance\//);
  assert.equal(enlaces.avance.description, 'Ver mi avance completo');
  assert.match(enlaces.whatsapp.uri, /^https:\/\/wa\.me\//);
});

test('Apple: el reverso trae enlaces tocables a la página privada y a WhatsApp', () => {
  const pase = passJson(datosDelPase({ titulo: 'Cocina Casa Roble', etapa: 2, token: 'tok_prueba' }),
    { passTypeIdentifier: 'pass.prueba', teamIdentifier: 'EQUIPO1234', serial: 's1',
      authenticationToken: 'a'.repeat(24), webServiceURL: 'https://ejemplo.test/' });
  const atras = Object.fromEntries(pase.generic.backFields.map(c => [c.key, c]));
  assert.match(atras.enlace.attributedValue, /^<a href="https:\/\/faro33studio\.com\/avance\/#t=tok_prueba">Ver mi avance completo<\/a>$/);
  assert.match(atras.whatsapp.attributedValue, /^<a href="https:\/\/wa\.me\/\d+">/);
});

test('Google: enlaceGuardar firma RS256 verificable y contenido correcto', async () => {
  const par = await parRsa();
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', par.privateKey));
  const objeto = objetoGenerico(datosFicticios(), '1234567890', 'F33-G-1');
  const enlace = await enlaceGuardar(objeto, {
    email: 'cuenta-servicio@ejemplo.iam.gserviceaccount.com',
    private_key: pem('PRIVATE KEY', pkcs8),
    ahora: Date.UTC(2026, 0, 15, 12, 0, 0)
  });
  assert.match(enlace, /^https:\/\/pay\.google\.com\/gp\/v\/save\//);

  const jwt = enlace.slice('https://pay.google.com/gp/v/save/'.length);
  const [cabecera, carga, firma] = jwt.split('.');
  const cabeceraJson = JSON.parse(Buffer.from(cabecera, 'base64url').toString('utf8'));
  const cargaJson = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8'));
  assert.deepEqual(cabeceraJson, { alg: 'RS256', typ: 'JWT' });
  assert.equal(cargaJson.iss, 'cuenta-servicio@ejemplo.iam.gserviceaccount.com');
  assert.equal(cargaJson.aud, 'google');
  assert.equal(cargaJson.typ, 'savetowallet');
  assert.deepEqual(cargaJson.origins, ['https://faro33studio.com']);
  assert.equal(cargaJson.payload.genericObjects[0].id, '1234567890.F33-G-1');

  const valida = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    par.publicKey,
    b64urlABytes(firma),
    new TextEncoder().encode(cabecera + '.' + carga)
  );
  assert.equal(valida, true);
});

test('peticionActualizar: PATCH y addMessage TEXT_AND_NOTIFY solo al cambiar la etapa', () => {
  const objeto = objetoGenerico(datosFicticios(), '1234567890', 'F33-G-1');
  const conAviso = peticionActualizar(objeto, { cambio: true, etapa: 'Instalación' });
  assert.equal(conAviso.metodo, 'PATCH');
  assert.match(conAviso.url, /\/genericObject\/1234567890\.F33-G-1$/);
  assert.equal(conAviso.cuerpo.addMessage.messageType, 'TEXT_AND_NOTIFY');
  assert.equal(conAviso.cuerpo.addMessage.body, 'Tu proyecto pasó a: Instalación');

  const sinAviso = peticionActualizar(objeto, false);
  assert.equal(Object.prototype.hasOwnProperty.call(sinAviso.cuerpo, 'addMessage'), false);
});

/* ------------------------------------------------------------------------- *
 * APNs
 * ------------------------------------------------------------------------- */

test('avisarApple: POST background a APNs con JWT ES256 verificable', async () => {
  const par = await parEc();
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', par.privateKey));
  const peticiones = await avisarApple(['c'.repeat(64), 'token-invalido'], {
    topic: PASS_TYPE,
    teamId: 'TEAMTEST123',
    keyId: 'KEYTEST123',
    claveP8: pem('PRIVATE KEY', pkcs8),
    ahora: Date.UTC(2026, 0, 15, 12, 0, 0)
  });
  assert.equal(peticiones.length, 1);
  const peticion = peticiones[0];
  assert.equal(peticion.url, 'https://api.push.apple.com/3/device/' + 'c'.repeat(64));
  assert.equal(peticion.opciones.method, 'POST');
  assert.equal(peticion.opciones.headers['apns-topic'], PASS_TYPE);
  assert.equal(peticion.opciones.headers['apns-push-type'], 'background');
  assert.equal(peticion.opciones.body, '{}');

  const jwt = peticion.opciones.headers.authorization.replace(/^bearer /, '');
  const [cabecera, carga, firma] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(cabecera, 'base64url').toString('utf8')),
    { alg: 'ES256', kid: 'KEYTEST123' });
  assert.deepEqual(JSON.parse(Buffer.from(carga, 'base64url').toString('utf8')), {
    iss: 'TEAMTEST123', iat: Math.floor(Date.UTC(2026, 0, 15, 12, 0, 0) / 1000)
  });
  const valida = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    par.publicKey,
    b64urlABytes(firma),
    new TextEncoder().encode(cabecera + '.' + carga)
  );
  assert.equal(valida, true);

  await assert.rejects(() => avisarApple(['d'.repeat(64)], { topic: PASS_TYPE }),
    /apns_sin_credenciales/);
});

/* ------------------------------------------------------------------------- *
 * alCambiarProyecto
 * ------------------------------------------------------------------------- */

test('alCambiarProyecto: etapa avisa; otros datos actualizan sin aviso; nada no hace nada', () => {
  const antes = datosFicticios();

  const nada = alCambiarProyecto(antes, { ...antes });
  assert.equal(nada.cambio, false);
  assert.equal(nada.aviso, false);
  assert.equal(nada.motivo, 'nada');
  assert.equal(nada.pushApple, false);
  assert.equal(nada.googleAviso, false);

  const novedad = alCambiarProyecto(antes, { ...antes, novedad: 'Otra novedad distinta' });
  assert.equal(novedad.cambio, true);
  assert.equal(novedad.aviso, false);
  assert.equal(novedad.motivo, 'datos');
  assert.deepEqual(novedad.campos, ['novedad']);

  const etapa = alCambiarProyecto(antes, {
    ...antes,
    etapa: 'Instalación',
    porcentaje: 85
  });
  assert.equal(etapa.cambio, true);
  assert.equal(etapa.aviso, true);
  assert.equal(etapa.motivo, 'etapa');
  assert.equal(etapa.pushApple, true);
  assert.equal(etapa.googleAviso, true);
  assert.deepEqual(etapa.campos.sort(), ['etapa', 'porcentaje']);
  assert.equal(etapa.etapaAnterior, 'Fabricación en taller');
  assert.equal(etapa.etapaNueva, 'Instalación');

  const visita = alCambiarProyecto(antes, { ...antes, visita: 'jueves 9:00' });
  assert.equal(visita.aviso, false);
  assert.equal(visita.cambio, true);
  assert.deepEqual(visita.campos, ['visita']);
});

test('alCambiarProyecto acepta proyectos crudos del panel y normaliza la etapa', () => {
  const antes = { titulo: 'Cocina Casa Roble', etapa: 2, etapas: etapasCon(2), url: 'https://x' };
  const despues = { ...antes, etapa: 3, etapas: etapasCon(3) };
  const decision = alCambiarProyecto(antes, despues);
  assert.equal(decision.cambio, true);
  assert.equal(decision.aviso, true);
  assert.equal(decision.etapaAnterior, 'Fabricación en taller');
  assert.equal(decision.etapaNueva, 'Instalación');

  // Cambiar solo el campo `porcentaje` no cuenta: manda la etapa.
  const soloPorcentaje = alCambiarProyecto(
    { ...antes, porcentaje: 55 },
    { ...antes, porcentaje: 77 }
  );
  assert.equal(soloPorcentaje.cambio, false);
  assert.equal(soloPorcentaje.aviso, false);
});

/* ------------------------------------------------------------------------- *
 * Integración con intake
 * ------------------------------------------------------------------------- */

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

test('intake: /avance/pase/apple entrega un .pkpass del proyecto del token', async () => {
  const db = crearDB();
  const env = crearEntorno(db, {
    PASES_ACTIVOS: '1',
    PASES_APPLE_PASS_TYPE: PASS_TYPE,
    PASES_APPLE_TEAM_ID: 'TEAMTEST123',
    PASES_APPLE_CERT_PEM: CERT_PEM,
    PASES_APPLE_KEY_PEM: KEY_PEM,
    PASES_APPLE_WWDR_PEM: CA_PEM,
    PASES_APPLE_WEB_SERVICE_URL: 'https://faro33-intake.example/v1',
    AVANCE_RATE_LIMIT_PER_HOUR: '1000',
    RATE_LIMIT_PER_HOUR: '1000'
  });
  const token = await sembrarProyecto(env, db);

  const respuesta = await (await import('./soporte.mjs')).worker.fetch(new Request(
    'https://faro33-intake.example/avance/pase/apple', {
      headers: {
        Origin: 'https://faro33studio.com',
        'X-F33-Avance': token,
        'CF-Connecting-IP': '203.0.113.90'
      }
    }
  ), env, {});
  assert.equal(respuesta.status, 200, await respuesta.clone().text());
  assert.equal(respuesta.headers.get('content-type'), 'application/vnd.apple.pkpass');
  const bytes = new Uint8Array(await respuesta.arrayBuffer());
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4B);

  const ruta = join(CARPETA, 'integracion.pkpass');
  writeFileSync(ruta, bytes);
  const listado = spawnSync('unzip', ['-l', ruta], { encoding: 'utf8' });
  assert.equal(listado.status, 0, listado.stderr);
  assert.match(listado.stdout, /signature/);
  assert.equal(db.pases.length, 1);
  assert.equal(db.pases[0].tipo, 'apple');

  const sinToken = await (await import('./soporte.mjs')).worker.fetch(new Request(
    'https://faro33-intake.example/avance/pase/apple', {
      headers: { Origin: 'https://faro33studio.com', 'CF-Connecting-IP': '203.0.113.91' }
    }
  ), env, {});
  assert.equal(sinToken.status, 404);
});

test('intake: /avance/pase/google entrega un enlace firmado del proyecto', async () => {
  const db = crearDB();
  const env = crearEntorno(db, {
    PASES_ACTIVOS: '1',
    PASES_GOOGLE_ISSUER_ID: '1234567890',
    PASES_GOOGLE_SA_EMAIL: 'cuenta-servicio@ejemplo.iam.gserviceaccount.com',
    PASES_GOOGLE_SA_KEY_PEM: KEY_PEM,
    AVANCE_RATE_LIMIT_PER_HOUR: '1000',
    RATE_LIMIT_PER_HOUR: '1000'
  });
  const token = await sembrarProyecto(env, db);

  const respuesta = await (await import('./soporte.mjs')).worker.fetch(new Request(
    'https://faro33-intake.example/avance/pase/google', {
      headers: {
        Origin: 'https://faro33studio.com',
        'X-F33-Avance': token,
        'CF-Connecting-IP': '203.0.113.92'
      }
    }
  ), env, {});
  assert.equal(respuesta.status, 200, await respuesta.clone().text());
  const cuerpo = await respuesta.json();
  assert.equal(cuerpo.ok, true);
  assert.equal(cuerpo.serial, 'F33-G-1');
  assert.match(cuerpo.enlace, /^https:\/\/pay\.google\.com\/gp\/v\/save\//);

  const jwt = cuerpo.enlace.slice('https://pay.google.com/gp/v/save/'.length);
  const [cabecera, carga, firma] = jwt.split('.');
  const certificado = new (await import('node:crypto')).X509Certificate(CERT_PEM);
  const publica = await crypto.subtle.importKey(
    'spki', certificado.publicKey.export({ type: 'spki', format: 'der' }),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']
  );
  const valida = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' }, publica, b64urlABytes(firma),
    new TextEncoder().encode(cabecera + '.' + carga)
  );
  assert.equal(valida, true);
  const cargaJson = JSON.parse(Buffer.from(carga, 'base64url').toString('utf8'));
  assert.equal(cargaJson.typ, 'savetowallet');
  assert.equal(cargaJson.payload.genericObjects[0].header.defaultValue.value, 'Cocina Casa Roble');
  assert.equal(db.pases[0].tipo, 'google');
});

test('intake: rutas de pase apagadas responden 404', async () => {
  const db = crearDB();
  const env = crearEntorno(db, { AVANCE_RATE_LIMIT_PER_HOUR: '1000' });
  const token = await sembrarProyecto(env, db);
  for (const ruta of ['/avance/pase/apple', '/avance/pase/google']) {
    const respuesta = await (await import('./soporte.mjs')).worker.fetch(new Request(
      'https://faro33-intake.example' + ruta, {
        headers: {
          Origin: 'https://faro33studio.com',
          'X-F33-Avance': token,
          'CF-Connecting-IP': '203.0.113.93'
        }
      }
    ), env, {});
    assert.equal(respuesta.status, 404, ruta);
  }
});
