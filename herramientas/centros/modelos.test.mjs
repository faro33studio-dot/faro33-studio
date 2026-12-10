import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
const source = readFileSync(new URL('../../centros-de-entretenimiento/diseno.js', import.meta.url), 'utf8');
runInNewContext(source, { window, atob, btoa });

const { MODELOS, sanitize, fromHash, encode, decode } = window.F33Diseno;
const ids = new Set();

// El modelo original deja implícitos cinco campos de una torre que no aparece.
const camposTorreOriginal = {
  towerW: 28, towerH: 200, towerOffset: 0, towerSide: 'derecha', towerMount: 'lado'
};

// JSON pasa los objetos del contexto vm al contexto donde se hacen las comparaciones.
const normalizarContexto = (valor) => JSON.parse(JSON.stringify(valor));

assert.equal(MODELOS.length, 9);
for (const { id, name, state } of MODELOS) {
  assert.match(id, /^[a-z0-9-]{1,32}$/);
  assert.ok(!ids.has(id), `ID duplicado: ${id}`);
  assert.ok(name.length <= 28, `${id}: nombre de más de 28 caracteres`);
  ids.add(id);

  const esperado = id === 'modelo-nogal-reel' ? { ...camposTorreOriginal, ...state } : state;
  assert.deepEqual(normalizarContexto(sanitize(state)), normalizarContexto(esperado), `${id}: sanitize`);
  assert.deepEqual(normalizarContexto(fromHash('#m=' + id)), normalizarContexto(esperado), `${id}: fromHash`);
  assert.deepEqual(normalizarContexto(decode(encode(state))), normalizarContexto(esperado), `${id}: encode/decode`);
  console.log(`OK ${id}`);
}

console.log(`${ids.size} modelos verificados.`);
