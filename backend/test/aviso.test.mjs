import test from 'node:test';
import assert from 'node:assert/strict';

import { cuerpo, crearDB, crearEntorno, peticion, simularTurnstile, worker } from './soporte.mjs';

const PARA = 'uno@example.com, dos@example.com';

async function enviar(env, campos = {}) {
  const turnstile = simularTurnstile(true);
  const pendientes = [];
  try {
    const respuesta = await worker.fetch(peticion(cuerpo(campos)), env,
      { waitUntil: p => pendientes.push(p) });
    await Promise.all(pendientes);
    return { estado: respuesta.status, json: await respuesta.json() };
  } finally {
    turnstile.restaurar();
  }
}

function buzon(fallaPara) {
  const enviados = [];
  return {
    enviados,
    send: async mensaje => {
      if (mensaje.to === fallaPara) throw new Error('sin verificar');
      enviados.push(mensaje);
    }
  };
}

test('aviso: uno por destinatario, con folio y sin datos personales', async () => {
  const AVISO = buzon();
  const env = crearEntorno(crearDB(), { AVISO, AVISO_PARA: PARA });
  const datos = cuerpo();
  assert.equal((await enviar(env, { fotos: 2 })).estado, 200);
  assert.deepEqual(AVISO.enviados.map(m => m.to), ['uno@example.com', 'dos@example.com']);
  const mensaje = AVISO.enviados[0];
  assert.equal(mensaje.from, 'avisos@faro33studio.com');
  assert.match(mensaje.subject, new RegExp(datos.folio));
  assert.match(mensaje.text, /2 foto/);
  for (const [campo, valor] of Object.entries(datos.respuestas)) {
    if (campo === 'tipo' || typeof valor !== 'string' || valor.length < 5) continue;
    assert.ok(!(mensaje.text + mensaje.subject).includes(valor), 'filtra ' + campo);
  }
});

test('aviso: no se repite en un reintento del mismo folio', async () => {
  const AVISO = buzon();
  const env = crearEntorno(crearDB(), { AVISO, AVISO_PARA: PARA });
  await enviar(env);
  await enviar(env);
  assert.equal(AVISO.enviados.length, 2);
});

test('aviso: si un correo falla, el envío se guarda y el otro sí sale', async () => {
  const AVISO = buzon('uno@example.com');
  const db = crearDB();
  const env = crearEntorno(db, { AVISO, AVISO_PARA: PARA });
  const r = await enviar(env);
  assert.equal(r.estado, 200);
  assert.equal(r.json.ok, true);
  assert.equal(db.filas.length, 1);
  assert.deepEqual(AVISO.enviados.map(m => m.to), ['dos@example.com']);
});

test('aviso: sin binding ni destinatarios no hace nada', async () => {
  assert.equal((await enviar(crearEntorno(crearDB()))).estado, 200);
});
