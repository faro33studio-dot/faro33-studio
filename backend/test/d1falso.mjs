/* D1 falso en memoria para las pruebas de los Workers.
 *
 * Implementa lo mínimo que usan intake.js y admin.js:
 *   prepare(sql).bind(...args).run() / .first() / .all()
 * Reconoce las sentencias por patrón (son pocas y fijas). No pretende ser SQL.
 *
 * Además de `submissions`, mantiene `auditoria` (tabla audit) para comprobar
 * que las acciones del panel no guardan PII, y `adjuntos` (fotos cifradas).
 * `db.sinAdjuntos = true` simula que esa tabla aún no existe y
 * `db.blobComoArreglo` entrega el BLOB como lo puede hacer D1 (números).
 */

function normalizar(sql) {
  return String(sql).replace(/\s+/g, ' ').trim().toUpperCase();
}

class Sentencia {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.normalizada = normalizar(sql);
    this.args = args;
  }

  bind(...args) {
    return new Sentencia(this.db, this.sql, args);
  }

  _insertar() {
    const coincidencia = this.normalizada.match(
      /^INSERT INTO SUBMISSIONS \(([^)]+)\) VALUES \(([^)]+)\)(?: ON CONFLICT\(FOLIO\) DO NOTHING)?$/
    );
    if (!coincidencia) throw new Error('d1falso: INSERT no reconocido: ' + this.normalizada);
    const columnas = coincidencia[1].split(',').map(columna => columna.trim().toLowerCase());
    if (columnas.length !== this.args.length) {
      throw new Error('d1falso: columnas (' + columnas.length + ') y valores (' +
        this.args.length + ') no coinciden');
    }
    const fila = {};
    columnas.forEach((columna, indice) => { fila[columna] = this.args[indice]; });

    if (this.normalizada.includes('ON CONFLICT(FOLIO) DO NOTHING') &&
        this.db.filas.some(actual => actual.folio === fila.folio)) {
      return { success: true, meta: { changes: 0, last_row_id: null } };
    }
    if (this.db.filas.some(actual => actual.folio === fila.folio)) {
      throw new Error('d1falso: UNIQUE constraint failed: submissions.folio');
    }
    fila.id = this.db.siguienteId;
    this.db.siguienteId += 1;
    this.db.filas.push(fila);
    return { success: true, meta: { changes: 1, last_row_id: fila.id } };
  }

  _insertarAuditoria() {
    const coincidencia = this.normalizada.match(
      /^INSERT INTO AUDIT \(([^)]+)\) VALUES \(([^)]+)\)$/
    );
    if (!coincidencia) throw new Error('d1falso: INSERT audit no reconocido: ' + this.normalizada);
    const columnas = coincidencia[1].split(',').map(columna => columna.trim().toLowerCase());
    const fila = { id: this.db.siguienteAuditoria };
    this.db.siguienteAuditoria += 1;
    columnas.forEach((columna, indice) => { fila[columna] = this.args[indice]; });
    this.db.auditoria.push(fila);
    return { success: true, meta: { changes: 1, last_row_id: fila.id } };
  }

  /**
   * Aplica el WHERE / ORDER BY / LIMIT de una sentencia de submissions.
   * `cola` es lo que sigue a "FROM SUBMISSIONS". Devuelve las filas y cuántos
   * argumentos consumió.
   */
  _aplicar(cola, args, filasBase) {
    let resto = cola;
    let filas = (filasBase || this.db.filas).slice();
    let pos = 0;

    if (resto.startsWith(' WHERE ')) {
      resto = resto.slice(' WHERE '.length);
      const corte = resto.search(/ ORDER BY | LIMIT | GROUP BY /);
      const donde = corte >= 0 ? resto.slice(0, corte) : resto;
      resto = corte >= 0 ? resto.slice(corte) : '';

      // Los argumentos se consumen UNA vez, en orden, antes de filtrar. Si se
      // hiciera dentro del callback de filter, un `every` que corta en la primera
      // condición falsa desincronizaría las posiciones.
      const condiciones = donde.split(/\s+AND\s+/).map(condicion => condicion.trim()).map(condicion => {
        if (condicion === '1=1') return { constante: true };
        const partes = condicion.match(/^([A-Z_]+)\s*(>=|<=|=|>|<)\s*\?$/);
        if (!partes) throw new Error('d1falso: condición no reconocida: ' + condicion);
        const esperado = args[pos];
        pos += 1;
        return {
          columna: partes[1].toLowerCase(),
          operador: partes[2],
          esperado
        };
      });
      filas = filas.filter(fila => condiciones.every(condicion => {
        if (condicion.constante) return true;
        const actual = fila[condicion.columna];
        if (condicion.operador === '=') return actual === condicion.esperado;
        if (condicion.operador === '>=') return actual >= condicion.esperado;
        if (condicion.operador === '<=') return actual <= condicion.esperado;
        if (condicion.operador === '>') return actual > condicion.esperado;
        return actual < condicion.esperado;
      }));
    }

    const orden = resto.match(/ORDER BY\s+(.+?)(?:\s+LIMIT\b|$)/);
    if (orden) {
      const claves = orden[1].split(',').map(parte => {
        const trozos = parte.trim().split(/\s+/);
        return { columna: trozos[0].toLowerCase(), descendente: trozos[1] === 'DESC' };
      });
      filas.sort((a, b) => {
        for (const clave of claves) {
          const valorA = a[clave.columna];
          const valorB = b[clave.columna];
          if (valorA === valorB) continue;
          const comparacion = valorA < valorB ? -1 : 1;
          return clave.descendente ? -comparacion : comparacion;
        }
        return 0;
      });
    }

    const limite = resto.match(/LIMIT\s+(\?|\d+)(?:\s+OFFSET\s+(\?|\d+))?/);
    if (limite) {
      const cuantos = limite[1] === '?' ? Number(args[pos++]) : Number(limite[1]);
      const desde = limite[2] === undefined
        ? 0
        : (limite[2] === '?' ? Number(args[pos++]) : Number(limite[2]));
      filas = filas.slice(desde, desde + cuantos);
    }

    return { filas, usados: pos };
  }

  _adjuntos() {
    if (this.db.sinAdjuntos) {
      throw new Error('D1_ERROR: no such table: adjuntos: SQLITE_ERROR');
    }
    if (this.db.falloAdjuntos) throw new Error('D1_ERROR: fallo simulado');
    const sql = this.normalizada;
    const [folio, n] = this.args;

    if (sql === 'INSERT INTO ADJUNTOS (FOLIO, N, CREATED_AT, BYTES, KEY_VERSION, IV, DATOS) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(FOLIO, N) DO NOTHING') {
      if (this.db.adjuntos.some(fila => fila.folio === folio && fila.n === n)) {
        return { success: true, meta: { changes: 0 } };
      }
      const [, , created_at, bytes, key_version, iv, datos] = this.args;
      this.db.adjuntos.push({ folio, n, created_at, bytes, key_version, iv, datos });
      return { success: true, meta: { changes: 1 } };
    }
    if (sql === 'SELECT COALESCE(SUM(BYTES),0) AS TOTAL FROM ADJUNTOS') {
      return [{ total: this.db.adjuntos.reduce((suma, fila) => suma + fila.bytes, 0) }];
    }
    if (sql === 'DELETE FROM ADJUNTOS WHERE FOLIO = ?') {
      const antes = this.db.adjuntos.length;
      this.db.adjuntos = this.db.adjuntos.filter(fila => fila.folio !== folio);
      return { success: true, meta: { changes: antes - this.db.adjuntos.length } };
    }
    const copia = fila => ({
      ...fila,
      datos: this.db.blobComoArreglo ? Array.from(new Uint8Array(fila.datos)) : fila.datos
    });
    if (/^SELECT .+ FROM ADJUNTOS WHERE FOLIO = \? AND N = \?$/.test(sql)) {
      return this.db.adjuntos.filter(fila => fila.folio === folio && fila.n === n).map(copia);
    }
    if (sql === 'SELECT N, BYTES FROM ADJUNTOS WHERE FOLIO = ? ORDER BY N') {
      return this.db.adjuntos.filter(fila => fila.folio === folio)
        .sort((a, b) => a.n - b.n)
        .map(fila => ({ n: fila.n, bytes: fila.bytes }));
    }
    throw new Error('d1falso: sentencia de adjuntos no reconocida: ' + sql);
  }

  _desdeTabla(tabla) {
    const marca = ' FROM ' + tabla;
    const indice = this.normalizada.indexOf(marca);
    if (indice < 0) return null;
    return this.normalizada.slice(indice + marca.length);
  }

  _desdeSubmissions() {
    return this._desdeTabla('SUBMISSIONS');
  }

  _actualizar(filas, tabla) {
    const patron = new RegExp('^UPDATE ' + tabla + ' SET (.+) WHERE ID = \\?( AND DATOS_CIFRADO = \\?)?$');
    const coincidencia = this.normalizada.match(patron);
    if (!coincidencia) {
      throw new Error('d1falso: UPDATE ' + tabla + ' no reconocido: ' + this.normalizada);
    }
    const asignaciones = coincidencia[1].split(',').map(parte => parte.trim());
    const id = this.args[asignaciones.length];
    let cambios = 0;
    for (const fila of filas) {
      if (Number(fila.id) !== Number(id)) continue;
      if (coincidencia[2] && fila.datos_cifrado !== this.args[asignaciones.length + 1]) continue;
      asignaciones.forEach((asignacion, indice) => {
        const columna = asignacion.split('=')[0].trim().toLowerCase();
        fila[columna] = this.args[indice];
      });
      cambios += 1;
    }
    return { success: true, meta: { changes: cambios } };
  }

  _proyectos() {
    if (this.db.sinAvances) {
      throw new Error('D1_ERROR: no such table: proyectos: SQLITE_ERROR');
    }
    const sql = this.normalizada;
    const args = this.args;

    if (sql === 'INSERT INTO PROYECTOS (CREATED_AT, ACTIVO, TOKEN_HMAC, KEY_VERSION) ' +
        'VALUES (?, 1, ?, ?)') {
      const [created_at, token_hmac, key_version] = args;
      const fila = {
        id: this.db.siguienteProyecto,
        created_at,
        activo: 1,
        token_hmac,
        token_iv: null,
        token_cifrado: null,
        key_version,
        datos_iv: null,
        datos_cifrado: null
      };
      this.db.siguienteProyecto += 1;
      this.db.proyectos.push(fila);
      return { success: true, meta: { changes: 1, last_row_id: fila.id } };
    }
    if (/^UPDATE PROYECTOS SET .+ WHERE ID = \?( AND DATOS_CIFRADO = \?)?$/.test(sql)) {
      return this._actualizar(this.db.proyectos, 'PROYECTOS');
    }
    if (sql === 'SELECT * FROM PROYECTOS WHERE TOKEN_HMAC = ?') {
      return this.db.proyectos.filter(fila => fila.token_hmac === args[0]).map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT * FROM PROYECTOS WHERE ID = ?') {
      return this.db.proyectos.filter(fila => Number(fila.id) === Number(args[0]))
        .map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT * FROM PROYECTOS ORDER BY CREATED_AT DESC, ID DESC') {
      return this.db.proyectos.slice()
        .sort((a, b) => (a.created_at === b.created_at
          ? Number(b.id) - Number(a.id)
          : (a.created_at < b.created_at ? 1 : -1)))
        .map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT ID FROM PROYECTOS WHERE ID = ?') {
      return this.db.proyectos.filter(fila => Number(fila.id) === Number(args[0]))
        .map(fila => ({ id: fila.id }));
    }
    if (sql === 'DELETE FROM PROYECTOS WHERE ID = ?') {
      const antes = this.db.proyectos.length;
      this.db.proyectos = this.db.proyectos.filter(fila => Number(fila.id) !== Number(args[0]));
      this.db.propuestaPaginas = this.db.propuestaPaginas.filter(fila => fila.proyecto_id !== args[0]);
      this.db.proyectoHero = this.db.proyectoHero.filter(fila => fila.proyecto_id !== args[0]);
      return { success: true, meta: { changes: antes - this.db.proyectos.length } };
    }
    throw new Error('d1falso: sentencia de proyectos no reconocida: ' + sql);
  }

  _avances() {
    if (this.db.sinAvances) {
      throw new Error('D1_ERROR: no such table: avances: SQLITE_ERROR');
    }
    const sql = this.normalizada;
    const args = this.args;

    if (sql === 'INSERT INTO AVANCES (PROYECTO_ID, CREATED_AT, FECHA, KEY_VERSION, PUBLICADO) ' +
        'VALUES (?, ?, ?, ?, 1)') {
      const [proyecto_id, created_at, fecha, key_version] = args;
      const fila = {
        id: this.db.siguienteAvance,
        proyecto_id,
        created_at,
        fecha,
        key_version,
        datos_iv: null,
        datos_cifrado: null,
        publicado: 1
      };
      this.db.siguienteAvance += 1;
      this.db.avances.push(fila);
      return { success: true, meta: { changes: 1, last_row_id: fila.id } };
    }
    if (/^UPDATE AVANCES SET .+ WHERE ID = \?$/.test(sql)) {
      return this._actualizar(this.db.avances, 'AVANCES');
    }
    const ordenar = filas => filas.sort((a, b) => (a.fecha === b.fecha
      ? Number(b.id) - Number(a.id)
      : (a.fecha < b.fecha ? 1 : -1)));

    if (sql === 'SELECT * FROM AVANCES WHERE ID = ?') {
      return this.db.avances.filter(fila => Number(fila.id) === Number(args[0]))
        .map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT ID FROM AVANCES WHERE ID = ?') {
      return this.db.avances.filter(fila => Number(fila.id) === Number(args[0]))
        .map(fila => ({ id: fila.id }));
    }
    if (sql === 'SELECT * FROM AVANCES WHERE ID = ? AND PROYECTO_ID = ? AND PUBLICADO = 1') {
      return this.db.avances.filter(fila => Number(fila.id) === Number(args[0]) &&
        Number(fila.proyecto_id) === Number(args[1]) && Number(fila.publicado) === 1)
        .map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT * FROM AVANCES WHERE PROYECTO_ID = ? AND PUBLICADO = 1 ' +
        'ORDER BY FECHA DESC, ID DESC') {
      return ordenar(this.db.avances.filter(fila =>
        Number(fila.proyecto_id) === Number(args[0]) && Number(fila.publicado) === 1))
        .map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT ID, FECHA, KEY_VERSION, DATOS_IV, DATOS_CIFRADO FROM AVANCES ' +
        'WHERE PROYECTO_ID = ? AND PUBLICADO = 1 ORDER BY FECHA DESC, ID DESC') {
      return ordenar(this.db.avances.filter(fila =>
        Number(fila.proyecto_id) === Number(args[0]) && Number(fila.publicado) === 1))
        .map(fila => ({
          id: fila.id,
          fecha: fila.fecha,
          key_version: fila.key_version,
          datos_iv: fila.datos_iv,
          datos_cifrado: fila.datos_cifrado
        }));
    }
    if (sql === 'SELECT ID FROM AVANCES WHERE ID = ? AND PROYECTO_ID = ? AND PUBLICADO = 1') {
      return this.db.avances.filter(fila => Number(fila.id) === Number(args[0]) &&
        Number(fila.proyecto_id) === Number(args[1]) && Number(fila.publicado) === 1)
        .map(fila => ({ id: fila.id }));
    }
    if (sql === 'SELECT * FROM AVANCES WHERE PROYECTO_ID = ? ORDER BY FECHA DESC, ID DESC') {
      return ordenar(this.db.avances.filter(fila =>
        Number(fila.proyecto_id) === Number(args[0]))).map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT ID FROM AVANCES WHERE PROYECTO_ID = ?') {
      return this.db.avances.filter(fila => Number(fila.proyecto_id) === Number(args[0]))
        .map(fila => ({ id: fila.id }));
    }
    if (sql === 'SELECT FECHA FROM AVANCES WHERE PROYECTO_ID = ? AND PUBLICADO = 1 ' +
        'ORDER BY FECHA DESC, ID DESC LIMIT 1') {
      const filas = ordenar(this.db.avances.filter(fila =>
        Number(fila.proyecto_id) === Number(args[0]) && Number(fila.publicado) === 1));
      return filas.length ? [{ fecha: filas[0].fecha }] : [];
    }
    if (sql === 'DELETE FROM AVANCES WHERE ID = ?') {
      const antes = this.db.avances.length;
      this.db.avances = this.db.avances.filter(fila => Number(fila.id) !== Number(args[0]));
      return { success: true, meta: { changes: antes - this.db.avances.length } };
    }
    if (sql === 'DELETE FROM AVANCES WHERE PROYECTO_ID = ?') {
      const antes = this.db.avances.length;
      this.db.avances = this.db.avances.filter(fila =>
        Number(fila.proyecto_id) !== Number(args[0]));
      return { success: true, meta: { changes: antes - this.db.avances.length } };
    }
    throw new Error('d1falso: sentencia de avances no reconocida: ' + sql);
  }

  _avanceFotos() {
    if (this.db.sinAvances) {
      throw new Error('D1_ERROR: no such table: avance_fotos: SQLITE_ERROR');
    }
    const sql = this.normalizada;
    const args = this.args;
    const copia = fila => ({
      ...fila,
      datos: this.db.blobComoArreglo ? Array.from(new Uint8Array(fila.datos)) : fila.datos
    });

    if (sql === 'INSERT INTO AVANCE_FOTOS (AVANCE_ID, N, CREATED_AT, BYTES, KEY_VERSION, IV, DATOS, INTERNO) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?)') {
      const [avance_id, n, created_at, bytes, key_version, iv, datos, interno] = args;
      if (this.db.avanceFotos.some(fila =>
        Number(fila.avance_id) === Number(avance_id) && Number(fila.n) === Number(n))) {
        throw new Error('d1falso: UNIQUE constraint failed: avance_fotos.avance_id, avance_fotos.n');
      }
      const fila = {
        id: this.db.siguienteAvanceFoto,
        avance_id,
        n,
        created_at,
        bytes,
        key_version,
        iv,
        datos,
        interno
      };
      this.db.siguienteAvanceFoto += 1;
      this.db.avanceFotos.push(fila);
      return { success: true, meta: { changes: 1, last_row_id: fila.id } };
    }
    if (/^UPDATE AVANCE_FOTOS SET .+ WHERE ID = \?$/.test(sql)) {
      return this._actualizar(this.db.avanceFotos, 'AVANCE_FOTOS');
    }
    if (sql === 'SELECT COALESCE(SUM(BYTES),0) AS TOTAL FROM AVANCE_FOTOS') {
      return [{ total: this.db.avanceFotos.reduce((suma, fila) => suma + Number(fila.bytes), 0) }];
    }
    if (sql === 'SELECT * FROM AVANCE_FOTOS WHERE AVANCE_ID = ? AND N = ?') {
      return this.db.avanceFotos.filter(fila =>
        Number(fila.avance_id) === Number(args[0]) && Number(fila.n) === Number(args[1]))
        .map(copia);
    }
    if (sql === 'SELECT * FROM AVANCE_FOTOS WHERE AVANCE_ID = ? AND N = ? AND INTERNO = 0') {
      return this.db.avanceFotos.filter(fila =>
        Number(fila.avance_id) === Number(args[0]) && Number(fila.n) === Number(args[1]) &&
        Number(fila.interno) === 0).map(copia);
    }
    if (sql === 'SELECT ID, BYTES FROM AVANCE_FOTOS WHERE AVANCE_ID = ? AND N = ?') {
      return this.db.avanceFotos.filter(fila =>
        Number(fila.avance_id) === Number(args[0]) && Number(fila.n) === Number(args[1]))
        .map(fila => ({ id: fila.id, bytes: fila.bytes }));
    }
    if (sql === 'SELECT ID FROM AVANCE_FOTOS WHERE AVANCE_ID = ? AND N = ?') {
      return this.db.avanceFotos.filter(fila =>
        Number(fila.avance_id) === Number(args[0]) && Number(fila.n) === Number(args[1]))
        .map(fila => ({ id: fila.id }));
    }
    if (sql === 'SELECT N FROM AVANCE_FOTOS WHERE AVANCE_ID = ? AND INTERNO = 0 ORDER BY N') {
      return this.db.avanceFotos.filter(fila =>
        Number(fila.avance_id) === Number(args[0]) && Number(fila.interno) === 0)
        .sort((a, b) => Number(a.n) - Number(b.n))
        .map(fila => ({ n: fila.n }));
    }
    if (sql === 'SELECT N, BYTES, INTERNO FROM AVANCE_FOTOS WHERE AVANCE_ID = ? ORDER BY N') {
      return this.db.avanceFotos.filter(fila => Number(fila.avance_id) === Number(args[0]))
        .sort((a, b) => Number(a.n) - Number(b.n))
        .map(fila => ({ n: fila.n, bytes: fila.bytes, interno: fila.interno }));
    }
    if (sql === 'DELETE FROM AVANCE_FOTOS WHERE AVANCE_ID = ?') {
      const antes = this.db.avanceFotos.length;
      this.db.avanceFotos = this.db.avanceFotos.filter(fila =>
        Number(fila.avance_id) !== Number(args[0]));
      return { success: true, meta: { changes: antes - this.db.avanceFotos.length } };
    }
    if (sql === 'DELETE FROM AVANCE_FOTOS WHERE ID = ?') {
      const antes = this.db.avanceFotos.length;
      this.db.avanceFotos = this.db.avanceFotos.filter(fila =>
        Number(fila.id) !== Number(args[0]));
      return { success: true, meta: { changes: antes - this.db.avanceFotos.length } };
    }
    if (sql === 'DELETE FROM AVANCE_FOTOS WHERE AVANCE_ID = ? AND N = ?') {
      const antes = this.db.avanceFotos.length;
      this.db.avanceFotos = this.db.avanceFotos.filter(fila =>
        !(Number(fila.avance_id) === Number(args[0]) && Number(fila.n) === Number(args[1])));
      return { success: true, meta: { changes: antes - this.db.avanceFotos.length } };
    }
    throw new Error('d1falso: sentencia de avance_fotos no reconocida: ' + sql);
  }

  _propuestaPaginas() {
    if (this.db.sinPropuesta) {
      throw new Error('D1_ERROR: no such table: propuesta_paginas: SQLITE_ERROR');
    }
    const sql = this.normalizada;
    const args = this.args;
    const filas = this.db.propuestaPaginas;
    const proyecto = id => filas.filter(fila => fila.proyecto_id === id).sort((a, b) => a.n - b.n);
    const copia = fila => ({
      ...fila,
      datos: this.db.blobComoArreglo ? Array.from(new Uint8Array(fila.datos)) : fila.datos
    });
    if (sql.startsWith('INSERT INTO PROPUESTA_PAGINAS ')) {
      const [id, proyecto_id, n, created_at, bytes, key_version, iv, datos, tipo,
        idExistente, idCuota, nCuota, nuevosBytes, tope] = args;
      const total = filas.filter(fila => fila.proyecto_id !== idCuota || fila.n !== nCuota)
        .reduce((suma, fila) => suma + fila.bytes, 0);
      if (!this.db.proyectos.some(fila => fila.id === idExistente) || total + nuevosBytes > tope) {
        return { success: true, meta: { changes: 0 } };
      }
      const nueva = { id, proyecto_id, n, created_at, bytes, key_version, iv, datos, tipo };
      const indice = filas.findIndex(fila => fila.proyecto_id === proyecto_id && fila.n === n);
      if (filas.some(fila => fila.id === id)) throw new Error('d1falso: id duplicado');
      if (indice < 0) filas.push(nueva);
      else filas[indice] = nueva;
      return { success: true, meta: { changes: 1 } };
    }
    if (sql === 'SELECT COUNT(*) AS TOTAL FROM PROPUESTA_PAGINAS WHERE PROYECTO_ID = ?') {
      return [{ total: proyecto(args[0]).length }];
    }
    if (sql === 'SELECT N FROM PROPUESTA_PAGINAS WHERE PROYECTO_ID = ? ORDER BY N') {
      return proyecto(args[0]).map(fila => ({ n: fila.n }));
    }
    if (sql === 'SELECT * FROM PROPUESTA_PAGINAS WHERE PROYECTO_ID = ? ORDER BY N LIMIT 1 OFFSET ?') {
      return proyecto(args[0]).slice(args[1], args[1] + 1).map(copia);
    }
    if (sql === 'SELECT * FROM PROPUESTA_PAGINAS WHERE PROYECTO_ID = ? AND N = ?') {
      return proyecto(args[0]).filter(fila => fila.n === args[1]).map(copia);
    }
    if (sql.startsWith('DELETE FROM PROPUESTA_PAGINAS WHERE PROYECTO_ID = ? AND EXISTS')) {
      const [id, idProyecto, cifrado] = args;
      if (this.db.proyectos.some(fila => fila.id === idProyecto && fila.datos_cifrado === cifrado)) {
        this.db.propuestaPaginas = filas.filter(fila => fila.proyecto_id !== id);
      }
      return { success: true, meta: { changes: filas.length - this.db.propuestaPaginas.length } };
    }
    throw new Error('d1falso: sentencia de propuesta_paginas no reconocida: ' + sql);
  }

  _proyectoHero() {
    if (this.db.sinHero) {
      throw new Error('D1_ERROR: no such table: proyecto_hero: SQLITE_ERROR');
    }
    const sql = this.normalizada;
    const args = this.args;
    const filas = this.db.proyectoHero;
    const copia = fila => ({
      ...fila,
      datos: this.db.blobComoArreglo ? Array.from(new Uint8Array(fila.datos)) : fila.datos
    });
    if (sql.startsWith('INSERT INTO PROYECTO_HERO ')) {
      const [proyecto_id, bytes, key_version, iv, datos, tipo, created_at, updated_at,
        idExistente] = args;
      if (!this.db.proyectos.some(fila => Number(fila.id) === Number(idExistente))) {
        return { success: true, meta: { changes: 0 } };
      }
      const indice = filas.findIndex(fila => Number(fila.proyecto_id) === Number(proyecto_id));
      if (indice < 0) {
        filas.push({ proyecto_id, bytes, key_version, iv, datos, tipo, created_at, updated_at });
      } else {
        const previa = filas[indice];
        filas[indice] = {
          proyecto_id, bytes, key_version, iv, datos, tipo,
          created_at: previa.created_at, updated_at
        };
      }
      return { success: true, meta: { changes: 1 } };
    }
    if (sql === 'SELECT PROYECTO_ID FROM PROYECTO_HERO WHERE PROYECTO_ID = ?') {
      return filas.filter(fila => Number(fila.proyecto_id) === Number(args[0]))
        .map(fila => ({ proyecto_id: fila.proyecto_id }));
    }
    if (sql === 'SELECT * FROM PROYECTO_HERO WHERE PROYECTO_ID = ?') {
      return filas.filter(fila => Number(fila.proyecto_id) === Number(args[0])).map(copia);
    }
    if (sql === 'DELETE FROM PROYECTO_HERO WHERE PROYECTO_ID = ?') {
      const antes = filas.length;
      this.db.proyectoHero = filas.filter(fila =>
        Number(fila.proyecto_id) !== Number(args[0]));
      return { success: true, meta: { changes: antes - this.db.proyectoHero.length } };
    }
    throw new Error('d1falso: sentencia de proyecto_hero no reconocida: ' + sql);
  }

  _pases() {
    const sql = this.normalizada;
    const args = this.args;
    if (sql === 'INSERT INTO PASES (PROYECTO_ID, TIPO, SERIAL, PASS_TYPE, TOKEN_HASH, CREADO_EN, ACTUALIZADO_EN, ACTIVO) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, 1)') {
      const [proyecto_id, tipo, serial, pass_type, token_hash, creado_en, actualizado_en] = args;
      if (this.db.pases.some(fila => fila.tipo === tipo && fila.serial === serial)) {
        throw new Error('d1falso: UNIQUE constraint failed: pases.tipo, pases.serial');
      }
      const fila = {
        id: this.db.siguientePase,
        proyecto_id,
        tipo,
        serial,
        pass_type,
        token_hash,
        creado_en,
        actualizado_en,
        activo: 1
      };
      this.db.siguientePase += 1;
      this.db.pases.push(fila);
      return { success: true, meta: { changes: 1, last_row_id: fila.id } };
    }
    if (sql === 'UPDATE PASES SET ACTUALIZADO_EN = ? WHERE TIPO = ? AND SERIAL = ?') {
      let cambios = 0;
      for (const fila of this.db.pases) {
        if (fila.tipo === args[1] && fila.serial === args[2]) {
          fila.actualizado_en = args[0];
          cambios += 1;
        }
      }
      return { success: true, meta: { changes: cambios } };
    }
    if (sql === 'SELECT * FROM PASES WHERE TIPO = ? AND SERIAL = ?') {
      return this.db.pases
        .filter(fila => fila.tipo === args[0] && fila.serial === args[1])
        .map(fila => ({ ...fila }));
    }
    if (sql === 'SELECT * FROM PASES WHERE PROYECTO_ID = ?') {
      return this.db.pases
        .filter(fila => Number(fila.proyecto_id) === Number(args[0]))
        .map(fila => ({ ...fila }));
    }
    throw new Error('d1falso: sentencia de pases no reconocida: ' + sql);
  }

  _pasesDispositivos() {
    const sql = this.normalizada;
    const args = this.args;
    if (sql === 'INSERT INTO PASES_DISPOSITIVOS (DEVICE_ID, PASS_TYPE, SERIAL, PUSH_TOKEN, CREADO_EN, ACTUALIZADO_EN) ' +
        'VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(DEVICE_ID, PASS_TYPE, SERIAL) DO UPDATE SET ' +
        'PUSH_TOKEN = EXCLUDED.PUSH_TOKEN, ACTUALIZADO_EN = EXCLUDED.ACTUALIZADO_EN') {
      const [device_id, pass_type, serial, push_token, creado_en, actualizado_en] = args;
      const existente = this.db.pasesDispositivos.find(fila =>
        fila.device_id === device_id && fila.pass_type === pass_type && fila.serial === serial);
      if (existente) {
        existente.push_token = push_token;
        existente.actualizado_en = actualizado_en;
        return { success: true, meta: { changes: 1 } };
      }
      this.db.pasesDispositivos.push({
        device_id, pass_type, serial, push_token, creado_en, actualizado_en
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (sql === 'SELECT DEVICE_ID FROM PASES_DISPOSITIVOS WHERE DEVICE_ID = ? AND PASS_TYPE = ? AND SERIAL = ?') {
      return this.db.pasesDispositivos
        .filter(fila => fila.device_id === args[0] && fila.pass_type === args[1] &&
          fila.serial === args[2])
        .map(fila => ({ device_id: fila.device_id }));
    }
    if (sql === 'DELETE FROM PASES_DISPOSITIVOS WHERE DEVICE_ID = ? AND PASS_TYPE = ? AND SERIAL = ?') {
      const antes = this.db.pasesDispositivos.length;
      this.db.pasesDispositivos = this.db.pasesDispositivos.filter(fila =>
        !(fila.device_id === args[0] && fila.pass_type === args[1] && fila.serial === args[2]));
      return { success: true, meta: { changes: antes - this.db.pasesDispositivos.length } };
    }
    if (sql === 'SELECT SERIAL, ACTUALIZADO_EN FROM PASES_DISPOSITIVOS WHERE DEVICE_ID = ? AND PASS_TYPE = ? ORDER BY SERIAL') {
      return this.db.pasesDispositivos
        .filter(fila => fila.device_id === args[0] && fila.pass_type === args[1])
        .sort((a, b) => (a.serial < b.serial ? -1 : (a.serial > b.serial ? 1 : 0)))
        .map(fila => ({ serial: fila.serial, actualizado_en: fila.actualizado_en }));
    }
    if (sql === 'UPDATE PASES_DISPOSITIVOS SET ACTUALIZADO_EN = ? WHERE SERIAL = ?') {
      let cambios = 0;
      for (const fila of this.db.pasesDispositivos) {
        if (fila.serial === args[1]) {
          fila.actualizado_en = args[0];
          cambios += 1;
        }
      }
      return { success: true, meta: { changes: cambios } };
    }
    if (sql === 'SELECT PUSH_TOKEN FROM PASES_DISPOSITIVOS WHERE SERIAL = ?') {
      return this.db.pasesDispositivos
        .filter(fila => fila.serial === args[0])
        .map(fila => ({ push_token: fila.push_token }));
    }
    throw new Error('d1falso: sentencia de pases_dispositivos no reconocida: ' + sql);
  }

  _pasesCodigos() {
    const sql = this.normalizada;
    const args = this.args;
    if (sql === 'INSERT INTO PASES_CODIGOS (PROYECTO_ID, CODIGO_HASH, CREADO_EN, EXPIRA_EN) ' +
        'VALUES (?, ?, ?, ?)') {
      const [proyecto_id, codigo_hash, creado_en, expira_en] = args;
      if (this.db.pasesCodigos.some(fila => fila.codigo_hash === codigo_hash)) {
        throw new Error('d1falso: UNIQUE constraint failed: pases_codigos.codigo_hash');
      }
      const fila = {
        id: this.db.siguientePaseCodigo,
        proyecto_id,
        codigo_hash,
        creado_en,
        expira_en
      };
      this.db.siguientePaseCodigo += 1;
      this.db.pasesCodigos.push(fila);
      return { success: true, meta: { changes: 1, last_row_id: fila.id } };
    }
    if (sql === 'SELECT PROYECTO_ID, EXPIRA_EN FROM PASES_CODIGOS WHERE CODIGO_HASH = ?') {
      return this.db.pasesCodigos
        .filter(fila => fila.codigo_hash === args[0])
        .map(fila => ({ proyecto_id: fila.proyecto_id, expira_en: fila.expira_en }));
    }
    if (sql === 'DELETE FROM PASES_CODIGOS WHERE CODIGO_HASH = ?') {
      const antes = this.db.pasesCodigos.length;
      this.db.pasesCodigos = this.db.pasesCodigos.filter(fila => fila.codigo_hash !== args[0]);
      return { success: true, meta: { changes: antes - this.db.pasesCodigos.length } };
    }
    if (sql === 'DELETE FROM PASES_CODIGOS WHERE EXPIRA_EN < ?') {
      const antes = this.db.pasesCodigos.length;
      this.db.pasesCodigos = this.db.pasesCodigos.filter(fila => !(fila.expira_en < args[0]));
      return { success: true, meta: { changes: antes - this.db.pasesCodigos.length } };
    }
    throw new Error('d1falso: sentencia de pases_codigos no reconocida: ' + sql);
  }

  async run() {
    this.db.consultas.push({ sql: this.normalizada, args: this.args });
    if (/\bPASES_CODIGOS\b/.test(this.normalizada)) return this._pasesCodigos();
    if (/\bPASES_DISPOSITIVOS\b/.test(this.normalizada)) return this._pasesDispositivos();
    if (/\bPASES\b/.test(this.normalizada)) return this._pases();
    if (/\bPROPUESTA_PAGINAS\b/.test(this.normalizada)) return this._propuestaPaginas();
    if (/\bPROYECTO_HERO\b/.test(this.normalizada)) return this._proyectoHero();
    if (/\bAVANCE_FOTOS\b/.test(this.normalizada)) return this._avanceFotos();
    if (/\bPROYECTOS\b/.test(this.normalizada)) return this._proyectos();
    if (/\bAVANCES\b/.test(this.normalizada)) return this._avances();
    if (/\bADJUNTOS\b/.test(this.normalizada)) return this._adjuntos();
    if (this.normalizada.startsWith('INSERT INTO SUBMISSIONS')) return this._insertar();
    if (this.normalizada.startsWith('INSERT INTO AUDIT')) return this._insertarAuditoria();
    if (this.normalizada.startsWith('DELETE FROM SUBMISSIONS WHERE FOLIO = ?')) {
      const antes = this.db.filas.length;
      this.db.filas = this.db.filas.filter(fila => fila.folio !== this.args[0]);
      return { success: true, meta: { changes: antes - this.db.filas.length } };
    }
    if (this.normalizada === 'UPDATE SUBMISSIONS SET STATUS = ? WHERE FOLIO = ?') {
      let cambios = 0;
      for (const fila of this.db.filas) {
        if (fila.folio === this.args[1]) {
          fila.status = this.args[0];
          cambios += 1;
        }
      }
      return { success: true, meta: { changes: cambios } };
    }
    throw new Error('d1falso: run() no reconocido: ' + this.normalizada);
  }

  async first(columna) {
    this.db.consultas.push({ sql: this.normalizada, args: this.args });
    if (/\bPASES_CODIGOS\b/.test(this.normalizada)) return this._pasesCodigos()[0] || null;
    if (/\bPASES_DISPOSITIVOS\b/.test(this.normalizada)) return this._pasesDispositivos()[0] || null;
    if (/\bPASES\b/.test(this.normalizada)) return this._pases()[0] || null;
    if (/\bPROPUESTA_PAGINAS\b/.test(this.normalizada)) return this._propuestaPaginas()[0] || null;
    if (/\bPROYECTO_HERO\b/.test(this.normalizada)) return this._proyectoHero()[0] || null;
    if (/\bAVANCE_FOTOS\b/.test(this.normalizada)) return this._avanceFotos()[0] || null;
    if (/\bPROYECTOS\b/.test(this.normalizada)) return this._proyectos()[0] || null;
    if (/\bAVANCES\b/.test(this.normalizada)) return this._avances()[0] || null;
    if (/\bADJUNTOS\b/.test(this.normalizada)) return this._adjuntos()[0] || null;
    let fila = null;

    if (this.normalizada.startsWith('SELECT COUNT(*) AS TOTAL FROM SUBMISSIONS')) {
      const cola = this._desdeSubmissions();
      const { filas } = this._aplicar(cola, this.args);
      fila = { total: filas.length };
    } else if (this.normalizada.startsWith('SELECT COUNT(*) AS TOTAL FROM AUDIT')) {
      const cola = this._desdeTabla('AUDIT');
      const { filas } = this._aplicar(cola, this.args, this.db.auditoria);
      fila = { total: filas.length };
    } else if (/^SELECT .+ FROM SUBMISSIONS\b/.test(this.normalizada)) {
      const cola = this._desdeSubmissions();
      const { filas } = this._aplicar(cola, this.args);
      fila = filas.length > 0 ? filas[0] : null;
    } else if (/^SELECT .+ FROM AUDIT\b/.test(this.normalizada)) {
      const cola = this._desdeTabla('AUDIT');
      const { filas } = this._aplicar(cola, this.args, this.db.auditoria);
      fila = filas.length > 0 ? filas[0] : null;
    } else {
      throw new Error('d1falso: first() no reconocido: ' + this.normalizada);
    }

    if (fila === null) return null;
    return columna ? fila[columna] : { ...fila };
  }

  async all() {
    this.db.consultas.push({ sql: this.normalizada, args: this.args });
    if (/\bPASES_CODIGOS\b/.test(this.normalizada)) {
      return { success: true, results: this._pasesCodigos() };
    }
    if (/\bPASES_DISPOSITIVOS\b/.test(this.normalizada)) {
      return { success: true, results: this._pasesDispositivos() };
    }
    if (/\bPASES\b/.test(this.normalizada)) {
      return { success: true, results: this._pases() };
    }
    if (/\bPROPUESTA_PAGINAS\b/.test(this.normalizada)) {
      return { success: true, results: this._propuestaPaginas() };
    }
    if (/\bPROYECTO_HERO\b/.test(this.normalizada)) {
      return { success: true, results: this._proyectoHero() };
    }
    if (/\bAVANCE_FOTOS\b/.test(this.normalizada)) {
      return { success: true, results: this._avanceFotos() };
    }
    if (/\bPROYECTOS\b/.test(this.normalizada)) {
      return { success: true, results: this._proyectos() };
    }
    if (/\bAVANCES\b/.test(this.normalizada)) {
      return { success: true, results: this._avances() };
    }
    if (/\bADJUNTOS\b/.test(this.normalizada)) {
      return { success: true, results: this._adjuntos() };
    }
    if (/^SELECT .+ FROM SUBMISSIONS\b/.test(this.normalizada)) {
      const cola = this._desdeSubmissions();
      const { filas } = this._aplicar(cola, this.args);
      return { success: true, results: filas.map(fila => ({ ...fila })) };
    }
    if (/^SELECT .+ FROM AUDIT\b/.test(this.normalizada)) {
      const cola = this._desdeTabla('AUDIT');
      const { filas } = this._aplicar(cola, this.args, this.db.auditoria);
      return { success: true, results: filas.map(fila => ({ ...fila })) };
    }
    throw new Error('d1falso: all() no reconocido: ' + this.normalizada);
  }
}

export class D1Falso {
  constructor() {
    this.filas = [];
    this.auditoria = [];
    this.adjuntos = [];
    this.proyectos = [];
    this.avances = [];
    this.avanceFotos = [];
    this.propuestaPaginas = [];
    this.proyectoHero = [];
    this.pases = [];
    this.pasesDispositivos = [];
    this.pasesCodigos = [];
    this.audit = this.auditoria;
    this.siguienteId = 1;
    this.siguienteAuditoria = 1;
    this.siguienteProyecto = 1;
    this.siguienteAvance = 1;
    this.siguienteAvanceFoto = 1;
    this.siguientePase = 1;
    this.siguientePaseCodigo = 1;
    this.consultas = [];
  }

  prepare(sql) {
    return new Sentencia(this, sql);
  }

  async batch(sentencias) {
    const proyectos = this.proyectos.map(fila => ({ ...fila }));
    const paginas = this.propuestaPaginas.slice();
    try {
      // run aplica cada mutación antes de devolver su promesa.
      const pendientes = sentencias.map(sentencia => sentencia.run());
      const respuestas = await Promise.allSettled(pendientes);
      const fallo = respuestas.find(respuesta => respuesta.status === 'rejected');
      if (fallo) throw fallo.reason;
      return respuestas.map(respuesta => respuesta.value);
    } catch (error) {
      this.proyectos = proyectos;
      this.propuestaPaginas = paginas;
      throw error;
    }
  }

  reiniciar() {
    this.filas = [];
    this.adjuntos = [];
    this.auditoria = [];
    this.proyectos = [];
    this.avances = [];
    this.avanceFotos = [];
    this.propuestaPaginas = [];
    this.proyectoHero = [];
    this.pases = [];
    this.pasesDispositivos = [];
    this.pasesCodigos = [];
    this.audit = this.auditoria;
    this.siguienteId = 1;
    this.siguienteAuditoria = 1;
    this.siguienteProyecto = 1;
    this.siguienteAvance = 1;
    this.siguienteAvanceFoto = 1;
    this.siguientePase = 1;
    this.siguientePaseCodigo = 1;
    this.consultas = [];
  }
}

export function crearDB() {
  return new D1Falso();
}
