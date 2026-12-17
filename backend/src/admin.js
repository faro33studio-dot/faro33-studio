/* Entrada del Worker faro33-admin.
 *
 * Se concatena al final de src/lib/*.js en dist/admin.worker.js; por eso NO usa
 * `import`: `verificarAccess`, `aCSV`, `abrirFila`, `etiquetar`, `ESTADOS`,
 * `hmacHex`, `normalizarTelefono`, `foliosValido`, `ahoraISO`, `claveDeVersion` y
 * `descifrarBytes` viven en el mismo ámbito del módulo generado.
 *
 * Seguridad:
 *   - Cloudflare Access es la primera barrera; aquí se verifica el JWT otra vez.
 *   - Todas las respuestas llevan cabeceras de no-store, nosniff, DENY, etc.
 *   - La lista NO descifra: solo metadatos. El detalle y el CSV sí descifran.
 *   - Las mutaciones exigen Content-Type JSON, X-F33-Admin: 1 y mismo origen.
 *   - Los logs y los errores nunca incluyen respuestas ni mensajes de excepción.
 */

const POR_PAGINA = 25;
const MAX_CUERPO = 4 * 1024;
const MAX_CUERPO_AVANCE = 16 * 1024;
const MAX_EXPORTACION = 2000;

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; " +
  "frame-ancestors 'none'";

const SEGURIDAD = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': CSP
};

function registrar(evento, codigo, folio) {
  const linea = { evento, codigo };
  if (typeof folio === 'string' && folio !== '') linea.folio = folio;
  try {
    console.log(JSON.stringify(linea));
  } catch {
    // Un fallo de consola jamás debe tumbar una petición.
  }
}

function responder(estado, cuerpo, opciones) {
  const extra = opciones || {};
  const cabeceras = { ...SEGURIDAD, ...(extra.cabeceras || {}) };
  if (cuerpo === undefined || cuerpo === null) {
    return new Response(null, { status: estado, headers: cabeceras });
  }
  if (typeof cuerpo === 'string') {
    return new Response(cuerpo, { status: estado, headers: cabeceras });
  }
  cabeceras['Content-Type'] = 'application/json; charset=utf-8';
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: cabeceras });
}

function json(estado, cuerpo, extra) {
  return responder(estado, cuerpo, { cabeceras: extra });
}

function tipoJSON(request) {
  const cabecera = request.headers.get('Content-Type');
  if (typeof cabecera !== 'string') return false;
  return cabecera.split(';')[0].trim().toLowerCase() === 'application/json';
}

/** CSRF: solo peticiones del mismo origen y con las cabeceras esperadas. */
function mutacionPermitida(request) {
  if (!tipoJSON(request)) return false;
  if (request.headers.get('X-F33-Admin') !== '1') return false;
  const origen = request.headers.get('Origin');
  if (origen === null || origen === '') return true;
  try {
    return new URL(origen).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function leerCuerpoJSON(request, maximo) {
  const tope = Number.isSafeInteger(maximo) && maximo > 0 ? maximo : MAX_CUERPO;
  const declarado = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declarado) && declarado > tope) {
    return { ok: false, error: 'tamano' };
  }
  let texto;
  try {
    texto = await request.text();
  } catch {
    return { ok: false, error: 'json' };
  }
  if (new TextEncoder().encode(texto).byteLength > tope) {
    return { ok: false, error: 'tamano' };
  }
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    return { ok: false, error: 'json' };
  }
  if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) {
    return { ok: false, error: 'json' };
  }
  return { ok: true, datos };
}

async function auditar(env, actor, accion, folio) {
  await env.DB.prepare(
    'INSERT INTO audit (at, actor, accion, folio) VALUES (?, ?, ?, ?)'
  ).bind(ahoraISO(), actor, accion, typeof folio === 'string' ? folio : '').run();
}

/**
 * Consultas a `adjuntos` mientras la tabla aún no exista: solo ese caso se
 * ignora. Cualquier otro fallo se propaga (no se da por borrado lo que no se borró).
 */
async function siHayAdjuntos(operacion, porOmision) {
  try {
    return await operacion();
  } catch (error) {
    if (/no such table:\s*(main\.)?adjuntos/i.test(String(error && error.message))) return porOmision;
    throw error;
  }
}

function entero(valor, porOmision) {
  const numero = Number.parseInt(valor, 10);
  return Number.isInteger(numero) && numero > 0 ? numero : porOmision;
}

function condicionesDe(url, permitirTelefono) {
  const condiciones = [];
  const argumentos = [];
  const tipo = (url.searchParams.get('tipo') || '').trim();
  const estado = (url.searchParams.get('estado') || '').trim();
  const telefono = permitirTelefono ? (url.searchParams.get('tel') || '').trim() : '';

  if (tipo !== '') {
    condiciones.push('tipo = ?');
    argumentos.push(tipo.slice(0, 40));
  }
  if (estado !== '') {
    condiciones.push('status = ?');
    argumentos.push(estado.slice(0, 40));
  }
  return { condiciones, argumentos, estado, telefono };
}

async function listarEnvios(request, env) {
  const url = new URL(request.url);
  const pagina = entero(url.searchParams.get('pagina'), 1);
  const { condiciones, argumentos, estado, telefono } = condicionesDe(url, true);

  if (estado !== '' && !ESTADOS.includes(estado)) {
    return json(400, { ok: false, error: 'estado' });
  }

  if (telefono !== '') {
    const normalizado = normalizarTelefono(telefono);
    if (normalizado === '') {
      return json(200, { total: 0, pagina, porPagina: POR_PAGINA, filas: [] });
    }
    const hash = await hmacHex(env.HMAC_KEY, normalizado);
    condiciones.push('phone_hash = ?');
    argumentos.push(hash);
  }

  const where = condiciones.length > 0 ? ' WHERE ' + condiciones.join(' AND ') : '';
  const conteo = await env.DB.prepare(
    'SELECT COUNT(*) AS total FROM submissions' + where
  ).bind(...argumentos).first();
  const total = Number(conteo && conteo.total) || 0;

  const desplazamiento = (pagina - 1) * POR_PAGINA;
  const consulta = await env.DB.prepare(
    'SELECT folio, created_at, tipo, status, origen, cta FROM submissions' + where +
    ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?'
  ).bind(...argumentos, POR_PAGINA, desplazamiento).all();

  const resultados = consulta && Array.isArray(consulta.results) ? consulta.results : [];
  return json(200, {
    total,
    pagina,
    porPagina: POR_PAGINA,
    filas: resultados.map(fila => ({
      folio: fila.folio,
      creado: fila.created_at,
      tipo: fila.tipo,
      estado: fila.status,
      origen: fila.origen,
      cta: fila.cta
    }))
  });
}

async function detalleEnvio(env, folio, correo) {
  if (!foliosValido(folio)) return json(400, { ok: false, error: 'folio' });

  const fila = await env.DB.prepare(
    'SELECT * FROM submissions WHERE folio = ?'
  ).bind(folio).first();
  if (!fila) return json(404, { ok: false, error: 'folio' });

  // Se audita el intento de ver antes de descifrar: si la llave falla, el
  // acceso autorizado a ese folio también queda registrado (sin PII).
  await auditar(env, correo, 'ver', folio);

  let abierto;
  try {
    abierto = await abrirFila(env, fila);
  } catch {
    return json(500, { ok: false, error: 'interno' });
  }

  const campos = etiquetar(SCHEMA, abierto.respuestas);
  const adjuntos = await siHayAdjuntos(() => env.DB.prepare(
    'SELECT n, bytes FROM adjuntos WHERE folio = ? ORDER BY n'
  ).bind(folio).all(), null);
  const fotos = adjuntos && Array.isArray(adjuntos.results)
    ? adjuntos.results.map(foto => ({ n: foto.n, bytes: foto.bytes }))
    : [];
  return json(200, {
    ok: true,
    // Campos planos (cómodos para clientes simples) y agrupados (los usa la UI).
    folio: abierto.folio,
    creado: abierto.creado,
    tipo: abierto.tipo,
    estado: abierto.estado,
    origen: abierto.origen,
    cta: abierto.cta,
    meta: abierto.meta,
    respuestas: abierto.respuestas,
    // El detalle completo también va anidado: algunos clientes prefieren
    // `envio.respuestas` y otros los campos planos.
    envio: abierto,
    campos,
    fotos
  });
}

/** Descifra una foto y la entrega como image/jpeg, sin caché. */
async function verFoto(env, folio, numero, correo) {
  if (!foliosValido(folio)) return json(400, { ok: false, error: 'folio' });
  if (!/^[1-5]$/.test(numero)) return json(400, { ok: false, error: 'n' });
  const n = Number(numero);

  const fila = await siHayAdjuntos(() => env.DB.prepare(
    'SELECT key_version, iv, datos FROM adjuntos WHERE folio = ? AND n = ?'
  ).bind(folio, n).first(), null);
  if (!fila) return json(404, { ok: false, error: 'foto' });

  await auditar(env, correo, 'foto:' + n, folio);

  let bytes;
  try {
    const { clave } = await claveDeVersion(env, fila.key_version);
    bytes = await descifrarBytes(clave, { iv: fila.iv, datos: fila.datos }, folio + ':' + n);
  } catch {
    return json(500, { ok: false, error: 'interno' });
  }
  return new Response(bytes, {
    status: 200,
    headers: {
      ...SEGURIDAD,
      'Content-Type': 'image/jpeg',
      'Content-Disposition': 'inline; filename="' + folio + '-foto-' + n + '.jpg"'
    }
  });
}

async function cambiarEstado(request, env, folio, correo) {
  if (!mutacionPermitida(request)) {
    return json(403, { ok: false, error: 'origen' });
  }
  if (!foliosValido(folio)) return json(400, { ok: false, error: 'folio' });

  const cuerpo = await leerCuerpoJSON(request);
  if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });
  const estado = cuerpo.datos.estado;
  if (typeof estado !== 'string' || !ESTADOS.includes(estado)) {
    return json(400, { ok: false, error: 'estado' });
  }

  const resultado = await env.DB.prepare(
    'UPDATE submissions SET status = ? WHERE folio = ?'
  ).bind(estado, folio).run();
  const cambios = resultado && resultado.meta ? Number(resultado.meta.changes) : 0;
  if (!cambios) return json(404, { ok: false, error: 'folio' });

  await auditar(env, correo, 'estado:' + estado, folio);
  return json(200, { ok: true, folio, estado });
}

async function borrarEnvio(request, env, folio, correo) {
  if (!mutacionPermitida(request)) {
    return json(403, { ok: false, error: 'origen' });
  }
  if (!foliosValido(folio)) return json(400, { ok: false, error: 'folio' });

  const cuerpo = await leerCuerpoJSON(request);
  if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });
  if (cuerpo.datos.confirmar !== folio) {
    return json(400, { ok: false, error: 'confirmacion' });
  }

  // Primero las fotos: si fallara, el envío sigue ahí y se puede reintentar.
  await siHayAdjuntos(() => env.DB.prepare(
    'DELETE FROM adjuntos WHERE folio = ?'
  ).bind(folio).run(), null);

  const resultado = await env.DB.prepare(
    'DELETE FROM submissions WHERE folio = ?'
  ).bind(folio).run();
  const cambios = resultado && resultado.meta ? Number(resultado.meta.changes) : 0;
  if (!cambios) return json(404, { ok: false, error: 'folio' });

  await auditar(env, correo, 'borrar', folio);
  return json(200, { ok: true, folio });
}

function columnasExportacion() {
  const columnas = [
    { clave: 'folio', etiqueta: 'folio' },
    { clave: 'creado', etiqueta: 'creado' },
    { clave: 'tipo', etiqueta: 'tipo' },
    { clave: 'estado', etiqueta: 'estado' },
    { clave: 'origen', etiqueta: 'origen' },
    { clave: 'cta', etiqueta: 'cta' }
  ];
  const preguntas = [];
  const secciones = SCHEMA && Array.isArray(SCHEMA.secciones) ? SCHEMA.secciones : [];
  for (const seccion of secciones) {
    if (!seccion || !Array.isArray(seccion.campos)) continue;
    const titulo = typeof seccion.titulo === 'string' ? seccion.titulo : seccion.id;
    for (const campo of seccion.campos) {
      if (!campo || typeof campo.id !== 'string') continue;
      preguntas.push({
        clave: 'q:' + campo.id,
        etiqueta: typeof campo.etiqueta === 'string' ? campo.etiqueta : campo.id,
        seccion: titulo
      });
    }
  }
  return { columnas: columnas.concat(preguntas.map(p => ({ clave: p.clave, etiqueta: p.etiqueta }))), preguntas };
}

async function exportarCSV(request, env, correo) {
  const url = new URL(request.url);
  const { condiciones, argumentos, estado } = condicionesDe(url, false);
  if (estado !== '' && !ESTADOS.includes(estado)) {
    return json(400, { ok: false, error: 'estado' });
  }
  const where = condiciones.length > 0 ? ' WHERE ' + condiciones.join(' AND ') : '';

  const consulta = await env.DB.prepare(
    'SELECT * FROM submissions' + where +
    ' ORDER BY created_at DESC, id DESC LIMIT ' + MAX_EXPORTACION
  ).bind(...argumentos).all();
  const filas = consulta && Array.isArray(consulta.results) ? consulta.results : [];

  const { columnas, preguntas } = columnasExportacion();
  const salida = [];
  for (const fila of filas) {
    const abierto = await abrirFila(env, fila);
    const registro = {
      folio: abierto.folio,
      creado: abierto.creado,
      tipo: abierto.tipo,
      estado: abierto.estado,
      origen: abierto.origen,
      cta: abierto.cta
    };
    const porPregunta = new Map();
    for (const campo of etiquetar(SCHEMA, abierto.respuestas)) {
      porPregunta.set(campo.seccion + '\u0000' + campo.etiqueta, campo.valor);
    }
    for (const pregunta of preguntas) {
      registro[pregunta.clave] = porPregunta.get(pregunta.seccion + '\u0000' + pregunta.etiqueta) || '';
    }
    salida.push(registro);
  }

  await auditar(env, correo, 'exportar', '');
  const fecha = new Date().toISOString().slice(0, 10);
  return responder(200, aCSV(salida, columnas, { bom: true }), {
    cabeceras: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="envios-' + fecha + '.csv"'
    }
  });
}

/* ---- Pestaña «Avances»: proyectos, avances y fotos ---- */

function esSinTablaAvance(error) {
  return /no such table:\s*(main\.)?(proyectos|avances|avance_fotos)\b/i
    .test(String(error && error.message));
}

function mutacionCrudaPermitida(request) {
  if (request.headers.get('X-F33-Admin') !== '1') return false;
  const origen = request.headers.get('Origin');
  if (origen === null || origen === '') return true;
  try {
    return new URL(origen).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

function idValido(valor) {
  return /^\d{1,12}$/.test(String(valor || '')) && Number(valor) > 0;
}

function correoValido(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor) && valor.length <= 160;
}

function telefonoValido(valor) {
  return valor === '' || (valor.length >= 10 && valor.length <= 15);
}

function proyectoNormalizado(entrada, base) {
  const datos = { ...base };
  const tiene = campo => Object.prototype.hasOwnProperty.call(entrada, campo);

  if (tiene('cliente') || datos.cliente === undefined) {
    datos.cliente = limitarTexto(entrada.cliente, 120);
  }
  if (tiene('titulo') || datos.titulo === undefined) {
    datos.titulo = limitarTexto(entrada.titulo, 160);
  }
  if (tiene('ciudad') || datos.ciudad === undefined) {
    datos.ciudad = limitarTexto(entrada.ciudad, 80);
  }
  if (tiene('correo') || datos.correo === undefined) {
    datos.correo = limitarTexto(entrada.correo, 160).toLowerCase();
  }
  if (tiene('telefono') || datos.telefono === undefined) {
    datos.telefono = soloDigitos(entrada.telefono, 20);
  }
  if (tiene('inicio') || datos.inicio === undefined) {
    datos.inicio = typeof entrada.inicio === 'string' ? entrada.inicio : '';
  }
  if (tiene('entrega') || datos.entrega === undefined) {
    datos.entrega = typeof entrada.entrega === 'string' ? entrada.entrega : '';
  }
  if (tiene('semanas') || datos.semanas === undefined) {
    datos.semanas = Number(entrada.semanas);
  }
  if (tiene('etapa') || datos.etapa === undefined) {
    datos.etapa = Number(entrada.etapa === undefined ? 0 : entrada.etapa);
  }
  if (tiene('porcentaje') || datos.porcentaje === undefined) {
    datos.porcentaje = Number(entrada.porcentaje === undefined ? 0 : entrada.porcentaje);
  }

  const proximo = entrada.proximo !== null && typeof entrada.proximo === 'object' &&
    !Array.isArray(entrada.proximo) ? entrada.proximo : {};
  if (tiene('proximo_titulo') || tiene('proximo') || datos.proximo_titulo === undefined) {
    datos.proximo_titulo = limitarTexto(
      tiene('proximo_titulo') ? entrada.proximo_titulo : proximo.titulo, 120);
  }
  if (tiene('proximo_texto') || tiene('proximo') || datos.proximo_texto === undefined) {
    datos.proximo_texto = limitarTexto(
      tiene('proximo_texto') ? entrada.proximo_texto : proximo.texto, 500);
  }

  if (!datos.cliente) return { ok: false, error: 'cliente' };
  if (!datos.titulo) return { ok: false, error: 'titulo' };
  if (datos.correo && !correoValido(datos.correo)) return { ok: false, error: 'correo' };
  if (!telefonoValido(datos.telefono)) return { ok: false, error: 'telefono' };
  if (!esFechaISO(datos.inicio)) return { ok: false, error: 'inicio' };
  if (!esFechaISO(datos.entrega)) return { ok: false, error: 'entrega' };
  if (datos.entrega < datos.inicio) return { ok: false, error: 'fechas' };
  if (!Number.isInteger(datos.semanas) || datos.semanas < 1 || datos.semanas > 52) {
    return { ok: false, error: 'semanas' };
  }
  if (!etapaValida(datos.etapa)) return { ok: false, error: 'etapa' };
  if (!porcentajeValido(datos.porcentaje)) return { ok: false, error: 'porcentaje' };
  return { ok: true, datos };
}

function proyectoParaPanel(fila, datos, token, ultimo, hero) {
  return {
    id: Number(fila.id),
    creado: fila.created_at,
    activo: Number(fila.activo) === 1 ? 1 : 0,
    cliente: datos.cliente || '',
    titulo: datos.titulo || '',
    ciudad: datos.ciudad || '',
    correo: datos.correo || '',
    telefono: datos.telefono || '',
    inicio: datos.inicio || '',
    entrega: datos.entrega || '',
    semanas: Number(datos.semanas) || 1,
    etapa: etapaValida(datos.etapa) ? Number(datos.etapa) : 0,
    porcentaje: porcentajeValido(datos.porcentaje) ? Number(datos.porcentaje) : 0,
    proximo: {
      titulo: datos.proximo_titulo || '',
      texto: datos.proximo_texto || ''
    },
    enlace: enlaceAvance(token),
    ultimo: typeof ultimo === 'string' ? ultimo : null,
    hero: hero === true
  };
}

/** Indica si el proyecto tiene foto de portada; sin la migración, no tiene. */
async function proyectoTieneHero(env, id) {
  try {
    const fila = await env.DB.prepare(
      'SELECT proyecto_id FROM proyecto_hero WHERE proyecto_id = ?'
    ).bind(id).first();
    return !!fila;
  } catch (error) {
    if (esSinTablaHero(error)) return false;
    throw error;
  }
}

async function listarProyectos(env) {
  const consulta = await env.DB.prepare(
    'SELECT * FROM proyectos ORDER BY created_at DESC, id DESC'
  ).all();
  const filas = consulta && Array.isArray(consulta.results) ? consulta.results : [];
  const proyectos = [];
  for (const fila of filas) {
    try {
      const datos = await abrirProyecto(env, fila);
      const token = await tokenDeProyecto(env, fila);
      const ultimoFila = await env.DB.prepare(
        'SELECT fecha FROM avances WHERE proyecto_id = ? AND publicado = 1 ' +
        'ORDER BY fecha DESC, id DESC LIMIT 1'
      ).bind(fila.id).first();
      const hero = await proyectoTieneHero(env, fila.id);
      proyectos.push(proyectoParaPanel(
        fila, datos, token, ultimoFila ? ultimoFila.fecha : null, hero
      ));
    } catch {
      // Una fila ilegible no debe impedir administrar las demás.
    }
  }
  return proyectos;
}

async function crearProyecto(request, env, correo) {
  const cuerpo = await leerCuerpoJSON(request, MAX_CUERPO_AVANCE);
  if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });
  const revision = proyectoNormalizado(cuerpo.datos, {});
  if (!revision.ok) return json(400, { ok: false, error: revision.error });

  const token = tokenNuevo();
  const tokenHmac = await hmacHex(env.HMAC_KEY, token);
  const { version, clave } = await claveActiva(env);
  const insercion = await env.DB.prepare(
    'INSERT INTO proyectos (created_at, activo, token_hmac, key_version) VALUES (?, 1, ?, ?)'
  ).bind(ahoraISO(), tokenHmac, version).run();
  const id = Number(insercion && insercion.meta ? insercion.meta.last_row_id : 0);
  if (!id) return json(500, { ok: false, error: 'interno' });

  try {
    const tokenCifrado = await cifrar(clave, { token }, aadDe('proyectos', id));
    const datosCifrados = await cifrar(clave, revision.datos, aadDe('proyectos', id));
    await env.DB.prepare(
      'UPDATE proyectos SET token_iv = ?, token_cifrado = ?, datos_iv = ?, datos_cifrado = ? ' +
      'WHERE id = ?'
    ).bind(tokenCifrado.iv, tokenCifrado.ciphertext,
      datosCifrados.iv, datosCifrados.ciphertext, id).run();
  } catch (error) {
    try {
      await env.DB.prepare('DELETE FROM proyectos WHERE id = ?').bind(id).run();
    } catch {
      // Si tampoco se puede limpiar, la fila queda inservible, nunca con PII en claro.
    }
    throw error;
  }

  await auditar(env, correo, 'avance:proyecto:nuevo', 'P' + id);
  return json(200, {
    ok: true,
    id,
    enlace: enlaceAvance(token),
    proyecto: {
      id,
      cliente: revision.datos.cliente,
      titulo: revision.datos.titulo
    }
  });
}

async function actualizarProyecto(request, env, id, correo) {
  const cuerpo = await leerCuerpoJSON(request, MAX_CUERPO_AVANCE);
  if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });

  /* GANCHO FUTURO (este lote NO lo conecta): al guardar un proyecto de Avance,
   * aquí iría la llamada a `alCambiarProyecto(antes, despues)` con los datos
   * normalizados antes y después. Si devuelve `aviso`, el panel enviaría el
   * push de Apple (`avisarApple`) y el `addMessage` de Google; si devuelve
   * `cambio`, solo marcaría el pase como actualizado con
   * `marcarPaseActualizado`; si es `nada`, no haría nada. Las rutas y la
   * decisión ya están probadas en src/lib/pases.js y en pases.test.mjs. */
  return conProyectoActual(env, id, fila => aplicarEdicionProyecto(env, fila, cuerpo, correo));
}

async function aplicarEdicionProyecto(env, fila, cuerpo, correo) {
  const id = Number(fila.id);
  const actuales = await abrirProyecto(env, fila);
  const revision = proyectoNormalizado(cuerpo.datos, actuales);
  if (!revision.ok) return json(400, { ok: false, error: revision.error });

  let activo = Number(fila.activo) === 1 ? 1 : 0;
  if (Object.prototype.hasOwnProperty.call(cuerpo.datos, 'activo')) {
    const pedido = cuerpo.datos.activo;
    if (pedido === true || pedido === 1 || pedido === '1') activo = 1;
    else if (pedido === false || pedido === 0 || pedido === '0') activo = 0;
    else return json(400, { ok: false, error: 'activo' });
  }

  const token = await tokenDeProyecto(env, fila);
  const { version, clave } = await claveActiva(env);
  const cifrado = await cifrar(clave, revision.datos, aadDe('proyectos', id));
  const cifradoToken = await cifrar(clave, { token }, aadDe('proyectos', id));
  const cambio = await env.DB.prepare(
    'UPDATE proyectos SET token_iv = ?, token_cifrado = ?, datos_iv = ?, datos_cifrado = ?, ' +
    'activo = ?, key_version = ? WHERE id = ? AND datos_cifrado = ?'
  ).bind(cifradoToken.iv, cifradoToken.ciphertext, cifrado.iv, cifrado.ciphertext,
    activo, version, id, fila.datos_cifrado).run();
  if (!cambio.meta.changes) return null;

  await auditar(env, correo, 'avance:proyecto:editar', 'P' + id);
  return json(200, {
    ok: true,
    id,
    activo,
    enlace: enlaceAvance(token),
    proyecto: proyectoParaPanel(
      { ...fila, activo }, revision.datos, token, null, await proyectoTieneHero(env, id)
    )
  });
}

async function regenerarProyecto(env, id, correo) {
  return conProyectoActual(env, id, fila => aplicarRegeneracionProyecto(env, fila, correo));
}

async function aplicarRegeneracionProyecto(env, fila, correo) {
  const id = Number(fila.id);
  const datos = await abrirProyecto(env, fila);
  const token = tokenNuevo();
  const tokenHmac = await hmacHex(env.HMAC_KEY, token);
  const { version, clave } = await claveActiva(env);
  const cifrado = await cifrar(clave, { token }, aadDe('proyectos', id));
  const cifradoDatos = await cifrar(clave, datos, aadDe('proyectos', id));
  const cambio = await env.DB.prepare(
    'UPDATE proyectos SET token_hmac = ?, token_iv = ?, token_cifrado = ?, datos_iv = ?, ' +
    'datos_cifrado = ?, key_version = ? WHERE id = ? AND datos_cifrado = ?'
  ).bind(tokenHmac, cifrado.iv, cifrado.ciphertext, cifradoDatos.iv, cifradoDatos.ciphertext,
    version, id, fila.datos_cifrado).run();
  if (!cambio.meta.changes) return null;

  await auditar(env, correo, 'avance:proyecto:regenerar', 'P' + id);
  return json(200, { ok: true, id, enlace: enlaceAvance(token) });
}

async function borrarProyecto(env, id, correo) {
  const fila = await env.DB.prepare('SELECT id FROM proyectos WHERE id = ?').bind(id).first();
  if (!fila) return json(404, { ok: false, error: 'proyecto' });

  const consulta = await env.DB.prepare(
    'SELECT id FROM avances WHERE proyecto_id = ?'
  ).bind(id).all();
  const avances = consulta && Array.isArray(consulta.results) ? consulta.results : [];
  for (const avance of avances) {
    await env.DB.prepare('DELETE FROM avance_fotos WHERE avance_id = ?').bind(avance.id).run();
  }
  await env.DB.prepare('DELETE FROM avances WHERE proyecto_id = ?').bind(id).run();
  try {
    await env.DB.prepare('DELETE FROM proyecto_hero WHERE proyecto_id = ?').bind(id).run();
  } catch (error) {
    if (!esSinTablaHero(error)) throw error;
  }
  await env.DB.prepare('DELETE FROM proyectos WHERE id = ?').bind(id).run();

  await auditar(env, correo, 'avance:proyecto:borrar', 'P' + id);
  return json(200, { ok: true, id });
}

async function listarAvances(env, proyectoId) {
  const proyecto = await env.DB.prepare(
    'SELECT id FROM proyectos WHERE id = ?'
  ).bind(proyectoId).first();
  if (!proyecto) return json(404, { ok: false, error: 'proyecto' });

  const consulta = await env.DB.prepare(
    'SELECT * FROM avances WHERE proyecto_id = ? ORDER BY fecha DESC, id DESC'
  ).bind(proyectoId).all();
  const filas = consulta && Array.isArray(consulta.results) ? consulta.results : [];
  const avances = [];
  for (const fila of filas) {
    try {
      const datos = await abrirAvance(env, fila);
      const fotosConsulta = await env.DB.prepare(
        'SELECT n, bytes, interno FROM avance_fotos WHERE avance_id = ? ORDER BY n'
      ).bind(fila.id).all();
      const fotos = fotosConsulta && Array.isArray(fotosConsulta.results)
        ? fotosConsulta.results.map(foto => ({
          n: Number(foto.n),
          bytes: Number(foto.bytes),
          interno: Number(foto.interno) === 1 ? 1 : 0
        }))
        : [];
      avances.push({
        id: Number(fila.id),
        fecha: fila.fecha,
        publicado: Number(fila.publicado) === 1 ? 1 : 0,
        titulo: datos.titulo || '',
        texto: datos.texto || '',
        etapa: etapaValida(datos.etapa) ? Number(datos.etapa) : 0,
        porcentaje: porcentajeValido(datos.porcentaje) ? Number(datos.porcentaje) : 0,
        fotos
      });
    } catch {
      // Se omite la fila ilegible.
    }
  }
  return json(200, { ok: true, avances });
}

async function avisarClienteAvance(env, datosProyecto, enlace, pedido) {
  if (!pedido) return { enviado: false, motivo: 'sin_pedido' };
  if (env.AVISO_CLIENTE !== '1') return { enviado: false, motivo: 'apagado' };
  if (!datosProyecto || !datosProyecto.correo) return { enviado: false, motivo: 'sin_correo' };
  if (!env.AVISO || typeof env.AVISO.send !== 'function') {
    return { enviado: false, motivo: 'sin_binding' };
  }
  try {
    await env.AVISO.send({
      from: 'avisos@faro33studio.com',
      to: datosProyecto.correo,
      subject: 'Hay un avance nuevo en tu proyecto',
      text: 'Hay un avance nuevo en tu proyecto.\n\n' + enlace
    });
    return { enviado: true };
  } catch {
    return { enviado: false, motivo: 'fallo' };
  }
}

async function crearAvance(request, env, proyectoId, correo) {
  const fila = await env.DB.prepare('SELECT * FROM proyectos WHERE id = ?')
    .bind(proyectoId).first();
  if (!fila) return json(404, { ok: false, error: 'proyecto' });
  const proyecto = await abrirProyecto(env, fila);
  const token = await tokenDeProyecto(env, fila);
  const enlace = enlaceAvance(token);

  const cuerpo = await leerCuerpoJSON(request, MAX_CUERPO_AVANCE);
  if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });
  const datos = cuerpo.datos;

  const titulo = limitarTexto(datos.titulo, 160);
  const texto = limitarTexto(datos.texto, 2000);
  const etapa = datos.etapa === undefined ? Number(proyecto.etapa) || 0 : Number(datos.etapa);
  const porcentaje = datos.porcentaje === undefined
    ? Number(proyecto.porcentaje) || 0
    : Number(datos.porcentaje);
  const fecha = datos.fecha === undefined ? fechaHoyISO() : datos.fecha;

  if (!titulo) return json(400, { ok: false, error: 'titulo' });
  if (!texto) return json(400, { ok: false, error: 'texto' });
  if (!etapaValida(etapa)) return json(400, { ok: false, error: 'etapa' });
  if (!porcentajeValido(porcentaje)) return json(400, { ok: false, error: 'porcentaje' });
  if (!esFechaISO(fecha)) return json(400, { ok: false, error: 'fecha' });

  const { version, clave } = await claveActiva(env);
  const insercion = await env.DB.prepare(
    'INSERT INTO avances (proyecto_id, created_at, fecha, key_version, publicado) ' +
    'VALUES (?, ?, ?, ?, 1)'
  ).bind(proyectoId, ahoraISO(), fecha, version).run();
  const id = Number(insercion && insercion.meta ? insercion.meta.last_row_id : 0);
  if (!id) return json(500, { ok: false, error: 'interno' });

  const contenido = { titulo, texto, etapa, porcentaje, fecha };
  try {
    const cifrado = await cifrar(clave, contenido, aadDe('avances', id));
    await env.DB.prepare(
      'UPDATE avances SET datos_iv = ?, datos_cifrado = ? WHERE id = ?'
    ).bind(cifrado.iv, cifrado.ciphertext, id).run();
  } catch (error) {
    try {
      await env.DB.prepare('DELETE FROM avances WHERE id = ?').bind(id).run();
    } catch {
      // Sin datos legibles, el avance no se publica.
    }
    throw error;
  }

  // Relee el proyecto si otra escritura cambió su JSON cifrado.
  const resultado = await conProyectoActual(env, proyectoId, async actual => {
    const datosActuales = await abrirProyecto(env, actual);
    const { sentencia } = await prepararDatosProyecto(env, actual, { ...datosActuales, etapa, porcentaje });
    return (await sentencia.run()).meta.changes ? true : null;
  });
  if (resultado !== true) {
    await env.DB.prepare('DELETE FROM avances WHERE id = ?').bind(id).run();
    return resultado;
  }

  await auditar(env, correo, 'avance:nuevo', 'A' + id);
  const aviso = await avisarClienteAvance(env, proyecto, enlace,
    datos.avisar_correo === true || datos.avisar_correo === 1 ||
    datos.avisar_correo === '1' || datos.avisarCorreo === true);

  return json(200, { ok: true, id, enlace, aviso });
}

async function actualizarAvance(request, env, id, correo) {
  const fila = await env.DB.prepare('SELECT * FROM avances WHERE id = ?').bind(id).first();
  if (!fila) return json(404, { ok: false, error: 'avance' });
  const actual = await abrirAvance(env, fila);
  const cuerpo = await leerCuerpoJSON(request, MAX_CUERPO_AVANCE);
  if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });
  const datos = cuerpo.datos;

  const titulo = Object.prototype.hasOwnProperty.call(datos, 'titulo')
    ? limitarTexto(datos.titulo, 160) : actual.titulo;
  const texto = Object.prototype.hasOwnProperty.call(datos, 'texto')
    ? limitarTexto(datos.texto, 2000) : actual.texto;
  const etapa = Object.prototype.hasOwnProperty.call(datos, 'etapa')
    ? Number(datos.etapa) : Number(actual.etapa);
  const porcentaje = Object.prototype.hasOwnProperty.call(datos, 'porcentaje')
    ? Number(datos.porcentaje) : Number(actual.porcentaje);
  const fecha = Object.prototype.hasOwnProperty.call(datos, 'fecha')
    ? datos.fecha : fila.fecha;
  let publicado = Number(fila.publicado) === 1 ? 1 : 0;
  if (Object.prototype.hasOwnProperty.call(datos, 'publicado')) {
    if (datos.publicado === true || datos.publicado === 1 || datos.publicado === '1') publicado = 1;
    else if (datos.publicado === false || datos.publicado === 0 || datos.publicado === '0') publicado = 0;
    else return json(400, { ok: false, error: 'publicado' });
  }

  if (!titulo) return json(400, { ok: false, error: 'titulo' });
  if (!texto) return json(400, { ok: false, error: 'texto' });
  if (!etapaValida(etapa)) return json(400, { ok: false, error: 'etapa' });
  if (!porcentajeValido(porcentaje)) return json(400, { ok: false, error: 'porcentaje' });
  if (!esFechaISO(fecha)) return json(400, { ok: false, error: 'fecha' });

  const { version, clave } = await claveActiva(env);
  const cifrado = await cifrar(clave,
    { titulo, texto, etapa, porcentaje, fecha }, aadDe('avances', id));
  await env.DB.prepare(
    'UPDATE avances SET datos_iv = ?, datos_cifrado = ?, fecha = ?, publicado = ?, key_version = ? ' +
    'WHERE id = ?'
  ).bind(cifrado.iv, cifrado.ciphertext, fecha, publicado, version, id).run();

  await auditar(env, correo, 'avance:editar', 'A' + id);
  return json(200, { ok: true, id });
}

async function borrarAvance(env, id, correo) {
  const fila = await env.DB.prepare('SELECT id FROM avances WHERE id = ?').bind(id).first();
  if (!fila) return json(404, { ok: false, error: 'avance' });
  await env.DB.prepare('DELETE FROM avance_fotos WHERE avance_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM avances WHERE id = ?').bind(id).run();
  await auditar(env, correo, 'avance:borrar', 'A' + id);
  return json(200, { ok: true, id });
}

async function subirFotoAvance(request, env, url, avanceId, correo) {
  if (!mutacionCrudaPermitida(request)) {
    return json(403, { ok: false, error: 'origen' });
  }
  const numero = url.searchParams.get('n') || '';
  if (!/^[1-6]$/.test(numero)) return json(400, { ok: false, error: 'n' });
  const n = Number(numero);
  const interno = url.searchParams.get('interno') === '1' ? 1 : 0;

  const avance = await env.DB.prepare(
    'SELECT id FROM avances WHERE id = ?'
  ).bind(avanceId).first();
  if (!avance) return json(404, { ok: false, error: 'avance' });

  const tipo = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (tipo !== 'image/jpeg') return json(415, { ok: false, error: 'contenido' });
  const declarado = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declarado) && declarado > AVANCE_FOTO_MAX) {
    return json(413, { ok: false, error: 'tamano' });
  }
  let cuerpo;
  try {
    cuerpo = await request.arrayBuffer();
  } catch {
    return json(400, { ok: false, error: 'cuerpo' });
  }
  if (cuerpo.byteLength === 0 || cuerpo.byteLength > AVANCE_FOTO_MAX) {
    return json(413, { ok: false, error: 'tamano' });
  }
  const revision = revisarJpeg(new Uint8Array(cuerpo));
  if (revision === 'exif') return json(422, { ok: false, error: 'exif' });
  if (revision !== 'ok') return json(415, { ok: false, error: 'imagen' });

  const previa = await env.DB.prepare(
    'SELECT id, bytes FROM avance_fotos WHERE avance_id = ? AND n = ?'
  ).bind(avanceId, n).first();
  const suma = await env.DB.prepare(
    'SELECT COALESCE(SUM(bytes),0) AS total FROM avance_fotos'
  ).first();
  const usado = Number(suma && suma.total) || 0;
  const anterior = previa ? Number(previa.bytes) || 0 : 0;
  const tope = entero(env.AVANCE_FOTOS_MAX_MB, AVANCE_FOTOS_MAX_MB_OMISION) * 1024 * 1024;
  if (usado - anterior + cuerpo.byteLength > tope) {
    return json(507, { ok: false, error: 'espacio' });
  }

  const { version, clave } = await claveActiva(env);
  if (previa) {
    const cifrado = await cifrarBytes(clave, cuerpo, aadDe('avance_fotos', previa.id));
    await env.DB.prepare(
      'UPDATE avance_fotos SET bytes = ?, key_version = ?, iv = ?, datos = ?, interno = ?, ' +
      'created_at = ? WHERE id = ?'
    ).bind(cuerpo.byteLength, version, cifrado.iv, cifrado.datos, interno, ahoraISO(),
      previa.id).run();
  } else {
    const insercion = await env.DB.prepare(
      'INSERT INTO avance_fotos (avance_id, n, created_at, bytes, key_version, iv, datos, interno) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(avanceId, n, ahoraISO(), cuerpo.byteLength, version, '', new Uint8Array(0),
      interno).run();
    const id = Number(insercion && insercion.meta ? insercion.meta.last_row_id : 0);
    if (!id) return json(500, { ok: false, error: 'interno' });
    try {
      const cifrado = await cifrarBytes(clave, cuerpo, aadDe('avance_fotos', id));
      await env.DB.prepare(
        'UPDATE avance_fotos SET bytes = ?, key_version = ?, iv = ?, datos = ?, interno = ?, ' +
        'created_at = ? WHERE id = ?'
      ).bind(cuerpo.byteLength, version, cifrado.iv, cifrado.datos, interno, ahoraISO(),
        id).run();
    } catch (error) {
      try {
        await env.DB.prepare('DELETE FROM avance_fotos WHERE id = ?').bind(id).run();
      } catch {
        // La fila queda inservible y sin bytes legibles.
      }
      throw error;
    }
  }

  await auditar(env, correo, 'avance:foto:' + n + (interno ? ':interno' : ''), 'A' + avanceId);
  return json(200, { ok: true, n, bytes: cuerpo.byteLength, interno });
}

async function verFotoAvance(env, avanceId, numero) {
  if (!/^[1-6]$/.test(String(numero || ''))) return json(400, { ok: false, error: 'n' });
  const fila = await env.DB.prepare(
    'SELECT * FROM avance_fotos WHERE avance_id = ? AND n = ?'
  ).bind(avanceId, Number(numero)).first();
  if (!fila) return json(404, { ok: false, error: 'foto' });
  let bytes;
  try {
    bytes = await abrirFotoAvance(env, fila);
  } catch {
    return json(500, { ok: false, error: 'interno' });
  }
  return new Response(bytes, {
    status: 200,
    headers: {
      ...SEGURIDAD,
      'Content-Type': 'image/jpeg',
      'Content-Disposition': 'inline; filename="avance-' + avanceId + '-foto-' + numero + '.jpg"'
    }
  });
}

async function borrarFotoAvance(request, env, avanceId, numero, correo) {
  if (!mutacionCrudaPermitida(request)) {
    return json(403, { ok: false, error: 'origen' });
  }
  if (!/^[1-6]$/.test(String(numero || ''))) return json(400, { ok: false, error: 'n' });
  const fila = await env.DB.prepare(
    'SELECT id FROM avance_fotos WHERE avance_id = ? AND n = ?'
  ).bind(avanceId, Number(numero)).first();
  if (!fila) return json(404, { ok: false, error: 'foto' });
  await env.DB.prepare('DELETE FROM avance_fotos WHERE id = ?').bind(fila.id).run();
  await auditar(env, correo, 'avance:foto:quitar:' + numero, 'A' + avanceId);
  return json(200, { ok: true, n: Number(numero) });
}

// Cualquier escritura del JSON parte de la versión que leyó. null indica que
// otro cambio ganó la carrera y se debe releer antes de aplicar el siguiente.
async function conProyectoActual(env, id, aplicar) {
  for (let intento = 0; intento < 4; intento += 1) {
    const fila = await env.DB.prepare('SELECT * FROM proyectos WHERE id = ?').bind(id).first();
    if (!fila) return json(404, { ok: false, error: 'proyecto' });
    const resultado = await aplicar(fila);
    if (resultado !== null) return resultado;
  }
  return json(409, { ok: false, error: 'conflicto' });
}

async function prepararDatosProyecto(env, fila, datos) {
  const { clave } = await claveDeVersion(env, fila.key_version);
  const cifrado = await cifrar(clave, datos, aadDe('proyectos', fila.id));
  const sentencia = env.DB.prepare(
    'UPDATE proyectos SET datos_iv = ?, datos_cifrado = ? WHERE id = ? AND datos_cifrado = ?'
  ).bind(cifrado.iv, cifrado.ciphertext, fila.id, fila.datos_cifrado);
  return { sentencia, ciphertext: cifrado.ciphertext };
}

async function paginasDePropuesta(env, id) {
  const consulta = await env.DB.prepare(
    'SELECT n FROM propuesta_paginas WHERE proyecto_id = ? ORDER BY n'
  ).bind(id).all();
  return consulta.results.map(fila => Number(fila.n));
}

async function detalleProyecto(env, id) {
  const fila = await env.DB.prepare('SELECT * FROM proyectos WHERE id = ?').bind(id).first();
  if (!fila) return json(404, { ok: false, error: 'proyecto' });
  const numeros = await paginasDePropuesta(env, id);
  const datos = await abrirProyecto(env, fila);
  const token = await tokenDeProyecto(env, fila);
  const ultimo = await env.DB.prepare(
    'SELECT fecha FROM avances WHERE proyecto_id = ? AND publicado = 1 ' +
    'ORDER BY fecha DESC, id DESC LIMIT 1'
  ).bind(id).first();
  const hero = await proyectoTieneHero(env, id);
  const proyecto = proyectoParaPanel(fila, datos, token, ultimo?.fecha, hero);
  proyecto.propuesta = resumenPropuesta(datos, numeros.length);
  return json(200, { ok: true, proyecto, numeros });
}

function mutacionPropuestaPermitida(request, url) {
  const origen = request.headers.get('Origin');
  return mutacionCrudaPermitida(request) && (origen === null || origen === url.origin);
}

async function auditarPropuesta(env, correo, accion, id) {
  const actor = await hmacHex(env.HMAC_KEY, 'audit:' + correo);
  await auditar(env, actor, 'avance:propuesta:' + accion, 'P' + id);
}

async function cambiarPropuesta(request, env, id, correo, borrar) {
  let propuesta;
  if (!borrar) {
    const cuerpo = await leerCuerpoJSON(request, MAX_CUERPO);
    if (!cuerpo.ok) return json(400, { ok: false, error: cuerpo.error });
    const limites = { titulo: 80, subtitulo: 120, fecha: 30 };
    propuesta = {};
    for (const [campo, limite] of Object.entries(limites)) {
      const valor = cuerpo.datos[campo] ?? '';
      if (typeof valor !== 'string' || valor.trim().length > limite) {
        return json(400, { ok: false, error: campo });
      }
      propuesta[campo] = valor.trim();
    }
  }

  return conProyectoActual(env, id, async fila => {
    const datos = await abrirProyecto(env, fila);
    if (borrar) delete datos.propuesta;
    else datos.propuesta = propuesta;
    const { sentencia, ciphertext } = await prepararDatosProyecto(env, fila, datos);
    let resultado;
    if (borrar) {
      // Si el UPDATE perdió la carrera, el DELETE tampoco debe ejecutarse.
      [resultado] = await env.DB.batch([sentencia, env.DB.prepare(
        'DELETE FROM propuesta_paginas WHERE proyecto_id = ? ' +
        'AND EXISTS (SELECT 1 FROM proyectos WHERE id = ? AND datos_cifrado = ?)'
      ).bind(id, id, ciphertext)]);
    } else {
      await paginasDePropuesta(env, id);
      resultado = await sentencia.run();
    }
    if (!resultado.meta.changes) return null;
    await auditarPropuesta(env, correo, borrar ? 'borrar' : 'datos', id);
    return json(200, { ok: true });
  });
}

function tipoPaginaPropuesta(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 16 &&
      String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP' &&
      ['VP8 ', 'VP8L', 'VP8X'].includes(String.fromCharCode(...bytes.subarray(12, 16)))) {
    return 'image/webp';
  }
  return null;
}

async function subirPaginaPropuesta(request, env, id, n, correo) {
  const declarado = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (declarado !== 'image/webp' && declarado !== 'image/jpeg') {
    return json(415, { ok: false, error: 'contenido' });
  }
  if (Number(request.headers.get('Content-Length')) > PROPUESTA_PAGINA_MAX) {
    return json(413, { ok: false, error: 'tamano' });
  }
  const bytes = new Uint8Array(PROPUESTA_PAGINA_MAX);
  const lector = request.body?.getReader();
  let largo = 0;
  try {
    if (lector) {
      for (;;) {
        const bloque = await lector.read();
        if (bloque.done) break;
        if (largo + bloque.value.byteLength > PROPUESTA_PAGINA_MAX) {
          await lector.cancel();
          return json(413, { ok: false, error: 'tamano' });
        }
        bytes.set(bloque.value, largo);
        largo += bloque.value.byteLength;
      }
    }
  } catch {
    return json(400, { ok: false, error: 'cuerpo' });
  } finally {
    lector?.releaseLock();
  }
  if (!largo) return json(413, { ok: false, error: 'tamano' });
  const cuerpo = bytes.subarray(0, largo);
  if (tipoPaginaPropuesta(cuerpo) !== declarado) return json(415, { ok: false, error: 'imagen' });

  // El AAD necesita el id antes de guardar. Se inserta la fila completa en una
  // sentencia que también verifica existencia y cuota, sin reservar filas vacías.
  const azar = crypto.getRandomValues(new Uint32Array(2));
  const paginaId = 1 + (azar[0] & 0xfffff) * 0x100000000 + azar[1];
  const { version, clave } = await claveActiva(env);
  const cifrado = await cifrarBytes(clave, cuerpo, aadDe('propuesta_paginas', paginaId));
  const tope = entero(env.AVANCE_FOTOS_MAX_MB, AVANCE_FOTOS_MAX_MB_OMISION) * 1024 * 1024;
  const cambio = await env.DB.prepare(
    'INSERT INTO propuesta_paginas (id, proyecto_id, n, created_at, bytes, key_version, iv, datos, tipo) ' +
    'SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM proyectos WHERE id = ?) ' +
    'AND (SELECT COALESCE(SUM(bytes),0) FROM propuesta_paginas WHERE proyecto_id != ? OR n != ?) + ? <= ? ' +
    'ON CONFLICT (proyecto_id, n) DO UPDATE SET id = excluded.id, created_at = excluded.created_at, ' +
    'bytes = excluded.bytes, key_version = excluded.key_version, iv = excluded.iv, ' +
    'datos = excluded.datos, tipo = excluded.tipo'
  ).bind(paginaId, id, n, ahoraISO(), largo, version, cifrado.iv, cifrado.datos, declarado,
    id, id, n, largo, tope).run();
  if (!cambio.meta.changes) {
    const proyecto = await env.DB.prepare('SELECT id FROM proyectos WHERE id = ?').bind(id).first();
    if (!proyecto) return json(404, { ok: false, error: 'proyecto' });
    return json(507, { ok: false, error: 'espacio' });
  }
  await auditarPropuesta(env, correo, 'pagina:' + n, id);
  return json(200, { ok: true, n, bytes: largo });
}

async function verPaginaPropuestaAdmin(env, id, n) {
  const fila = await env.DB.prepare(
    'SELECT * FROM propuesta_paginas WHERE proyecto_id = ? AND n = ?'
  ).bind(id, n).first();
  if (!fila) return json(404, { ok: false, error: 'pagina' });
  const bytes = await abrirPaginaPropuesta(env, fila);
  return new Response(bytes, {
    headers: { ...SEGURIDAD, 'Content-Type': fila.tipo, 'Content-Disposition': 'inline' }
  });
}

/* ---- Foto de portada (hero) del proyecto ---- */

async function auditarHero(env, correo, accion, id) {
  const actor = await hmacHex(env.HMAC_KEY, 'audit:' + correo);
  await auditar(env, actor, 'avance:hero:' + accion, 'P' + id);
}

async function subirHeroProyecto(request, env, id, correo) {
  const declarado = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (declarado !== 'image/webp' && declarado !== 'image/jpeg') {
    return json(415, { ok: false, error: 'contenido' });
  }
  if (Number(request.headers.get('Content-Length')) > PROYECTO_HERO_MAX) {
    return json(413, { ok: false, error: 'tamano' });
  }
  const bytes = new Uint8Array(PROYECTO_HERO_MAX);
  const lector = request.body?.getReader();
  let largo = 0;
  try {
    if (lector) {
      for (;;) {
        const bloque = await lector.read();
        if (bloque.done) break;
        if (largo + bloque.value.byteLength > PROYECTO_HERO_MAX) {
          await lector.cancel();
          return json(413, { ok: false, error: 'tamano' });
        }
        bytes.set(bloque.value, largo);
        largo += bloque.value.byteLength;
      }
    }
  } catch {
    return json(400, { ok: false, error: 'cuerpo' });
  } finally {
    lector?.releaseLock();
  }
  if (!largo) return json(413, { ok: false, error: 'tamano' });
  const cuerpo = bytes.subarray(0, largo);
  if (tipoPaginaPropuesta(cuerpo) !== declarado) return json(415, { ok: false, error: 'imagen' });

  const { version, clave } = await claveActiva(env);
  const cifrado = await cifrarBytes(clave, cuerpo, aadDe('proyecto_hero', id));
  const ahora = ahoraISO();
  const cambio = await env.DB.prepare(
    'INSERT INTO proyecto_hero (proyecto_id, bytes, key_version, iv, datos, tipo, created_at, updated_at) ' +
    'SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM proyectos WHERE id = ?) ' +
    'ON CONFLICT (proyecto_id) DO UPDATE SET bytes = excluded.bytes, ' +
    'key_version = excluded.key_version, iv = excluded.iv, datos = excluded.datos, ' +
    'tipo = excluded.tipo, updated_at = excluded.updated_at'
  ).bind(id, largo, version, cifrado.iv, cifrado.datos, declarado, ahora, ahora, id).run();
  if (!cambio.meta.changes) return json(404, { ok: false, error: 'proyecto' });
  await auditarHero(env, correo, 'subir', id);
  return json(200, { ok: true, bytes: largo, tipo: declarado });
}

async function quitarHeroProyecto(env, id, correo) {
  const borrado = await env.DB.prepare(
    'DELETE FROM proyecto_hero WHERE proyecto_id = ?'
  ).bind(id).run();
  if (!borrado.meta.changes) return json(404, { ok: false, error: 'hero' });
  await auditarHero(env, correo, 'quitar', id);
  return json(200, { ok: true });
}

async function verHeroProyectoAdmin(env, id) {
  const fila = await env.DB.prepare(
    'SELECT * FROM proyecto_hero WHERE proyecto_id = ?'
  ).bind(id).first();
  if (!fila) return json(404, { ok: false, error: 'hero' });
  let bytes;
  try {
    bytes = await abrirHeroProyecto(env, fila);
  } catch {
    return json(500, { ok: false, error: 'interno' });
  }
  const extension = fila.tipo === 'image/webp' ? 'webp' : 'jpg';
  return new Response(bytes, {
    headers: {
      ...SEGURIDAD,
      'Content-Type': fila.tipo,
      'Content-Disposition': 'inline; filename="hero-' + id + '.' + extension + '"'
    }
  });
}

/** Despacha /api/avances/*; si falta la migración responde 503 sin romper el resto. */
async function manejarAvances(request, env, correo, url, metodo) {
  const ruta = url.pathname.length > 1 && url.pathname.endsWith('/')
    ? url.pathname.slice(0, -1)
    : url.pathname;
  const partes = ruta.split('/').filter(Boolean);

  try {
    if (partes.length === 3 && partes[2] === 'proyectos') {
      if (metodo === 'GET') {
        try {
          return json(200, { ok: true, disponible: true, proyectos: await listarProyectos(env) });
        } catch (error) {
          if (esSinTablaAvance(error)) {
            return json(200, { ok: true, disponible: false, proyectos: [] });
          }
          throw error;
        }
      }
      if (metodo === 'POST') {
        if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
        return await crearProyecto(request, env, correo);
      }
      return json(405, { ok: false, error: 'metodo' },
        { Allow: 'GET, POST' });
    }

    if (partes.length === 4 && partes[2] === 'proyectos' && idValido(partes[3])) {
      const id = Number(partes[3]);
      if (metodo === 'GET') return await detalleProyecto(env, id);
      if (metodo === 'PATCH') {
        if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
        return await actualizarProyecto(request, env, id, correo);
      }
      if (metodo === 'DELETE') {
        if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
        return await borrarProyecto(env, id, correo);
      }
      return json(405, { ok: false, error: 'metodo' }, { Allow: 'GET, PATCH, DELETE' });
    }

    if (partes.length === 5 && partes[2] === 'proyectos' && idValido(partes[3])) {
      const id = Number(partes[3]);
      if (partes[4] === 'propuesta' || partes[4] === 'propuesta-datos') {
        const borrar = partes[4] === 'propuesta';
        const permitido = borrar ? 'DELETE' : 'PUT';
        if (metodo !== permitido) return json(405, { ok: false, error: 'metodo' }, { Allow: permitido });
        if (!mutacionPropuestaPermitida(request, url) || (!borrar && !tipoJSON(request))) {
          return json(403, { ok: false, error: 'origen' });
        }
        return await cambiarPropuesta(request, env, id, correo, borrar);
      }
      if (partes[4] === 'hero') {
        if (metodo === 'GET') return await verHeroProyectoAdmin(env, id);
        if (metodo === 'PUT') {
          if (!mutacionPropuestaPermitida(request, url)) {
            return json(403, { ok: false, error: 'origen' });
          }
          return await subirHeroProyecto(request, env, id, correo);
        }
        if (metodo === 'DELETE') {
          if (!mutacionPropuestaPermitida(request, url)) {
            return json(403, { ok: false, error: 'origen' });
          }
          return await quitarHeroProyecto(env, id, correo);
        }
        return json(405, { ok: false, error: 'metodo' }, { Allow: 'GET, PUT, DELETE' });
      }
      if (partes[4] === 'regenerar') {
        if (metodo !== 'POST') {
          return json(405, { ok: false, error: 'metodo' }, { Allow: 'POST' });
        }
        if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
        return await regenerarProyecto(env, id, correo);
      }
      if (partes[4] === 'avances') {
        if (metodo === 'POST') {
          if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
          return await crearAvance(request, env, id, correo);
        }
        if (metodo === 'GET') return await listarAvances(env, id);
        return json(405, { ok: false, error: 'metodo' }, { Allow: 'GET, POST' });
      }
    }

    if (partes.length === 6 && partes[2] === 'proyectos' &&
        idValido(partes[3]) && partes[4] === 'propuesta') {
      const id = Number(partes[3]);
      const n = numeroPaginaPropuesta(partes[5]);
      if (n === null) return json(400, { ok: false, error: 'n' });
      if (metodo === 'GET') return await verPaginaPropuestaAdmin(env, id, n);
      if (metodo !== 'PUT') return json(405, { ok: false, error: 'metodo' }, { Allow: 'GET, PUT' });
      if (!mutacionPropuestaPermitida(request, url)) {
        return json(403, { ok: false, error: 'origen' });
      }
      return await subirPaginaPropuesta(request, env, id, n, correo);
    }

    if (partes.length === 4 && idValido(partes[2]) && partes[3] === 'fotos') {
      const id = Number(partes[2]);
      if (metodo !== 'POST') {
        return json(405, { ok: false, error: 'metodo' }, { Allow: 'POST' });
      }
      return await subirFotoAvance(request, env, url, id, correo);
    }

    if (partes.length === 5 && idValido(partes[2]) && partes[3] === 'fotos') {
      const id = Number(partes[2]);
      if (metodo === 'GET') return await verFotoAvance(env, id, partes[4]);
      if (metodo === 'DELETE') return await borrarFotoAvance(request, env, id, partes[4], correo);
      return json(405, { ok: false, error: 'metodo' }, { Allow: 'GET, DELETE' });
    }

    if (partes.length === 3 && idValido(partes[2])) {
      const id = Number(partes[2]);
      if (metodo === 'PATCH') {
        if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
        return await actualizarAvance(request, env, id, correo);
      }
      if (metodo === 'DELETE') {
        if (!mutacionPermitida(request)) return json(403, { ok: false, error: 'origen' });
        return await borrarAvance(env, id, correo);
      }
      return json(405, { ok: false, error: 'metodo' }, { Allow: 'PATCH, DELETE' });
    }

    return json(404, { ok: false, error: 'ruta' });
  } catch (error) {
    if (esSinTablaAvance(error) || esSinTablaPropuesta(error) || esSinTablaHero(error)) {
      return json(503, { ok: false, error: 'migracion' });
    }
    throw error;
  }
}

async function manejar(request, env, marcarFolio) {
  let acceso;
  try {
    acceso = await verificarAccess(request, env);
  } catch {
    acceso = { ok: false };
  }
  if (!acceso || acceso.ok !== true) {
    return responder(403, null);
  }
  const correo = typeof acceso.correo === 'string' ? acceso.correo : '';

  const url = new URL(request.url);
  const metodo = request.method.toUpperCase();
  // Se tolera la barra final (/api/envios/), pero no se altera la raíz.
  const ruta = url.pathname.length > 1 && url.pathname.endsWith('/')
    ? url.pathname.slice(0, -1)
    : url.pathname;
  const partes = ruta.split('/').filter(Boolean);

  // Pestaña «Avances». Va antes de la portada y de envíos para no mezclar rutas.
  if (partes.length >= 2 && partes[0] === 'api' && partes[1] === 'avances') {
    return manejarAvances(request, env, correo, url, metodo);
  }

  // Portada.
  if (ruta === '/' || ruta === '') {
    if (metodo !== 'GET') return responder(405, { ok: false, error: 'metodo' }, {
      cabeceras: { Allow: 'GET' }
    });
    return responder(200, HTML_ADMIN, {
      cabeceras: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  // Lista paginada (solo metadatos, sin descifrar).
  if (ruta === '/api/envios') {
    if (metodo !== 'GET') return responder(405, { ok: false, error: 'metodo' }, {
      cabeceras: { Allow: 'GET' }
    });
    return listarEnvios(request, env);
  }

  // Exportación CSV (respeta tipo/estado; no acepta búsqueda por teléfono).
  if (ruta === '/api/exportar.csv') {
    if (metodo !== 'GET') return responder(405, { ok: false, error: 'metodo' }, {
      cabeceras: { Allow: 'GET' }
    });
    return exportarCSV(request, env, correo);
  }

  // /api/envios/:folio, /api/envios/:folio/estado y /api/envios/:folio/fotos/:n
  if (partes.length >= 3 && partes[0] === 'api' && partes[1] === 'envios') {
    const folio = partes[2];
    marcarFolio(folio);

    if (partes.length === 3) {
      if (metodo === 'GET') return detalleEnvio(env, folio, correo);
      if (metodo === 'DELETE') return borrarEnvio(request, env, folio, correo);
      return responder(405, { ok: false, error: 'metodo' }, {
        cabeceras: { Allow: 'GET, DELETE' }
      });
    }

    if (partes.length === 4 && partes[3] === 'estado') {
      if (metodo !== 'POST') return responder(405, { ok: false, error: 'metodo' }, {
        cabeceras: { Allow: 'POST' }
      });
      return cambiarEstado(request, env, folio, correo);
    }

    if (partes.length === 5 && partes[3] === 'fotos') {
      if (metodo !== 'GET') return responder(405, { ok: false, error: 'metodo' }, {
        cabeceras: { Allow: 'GET' }
      });
      return verFoto(env, folio, partes[4], correo);
    }
  }

  return responder(404, { ok: false, error: 'ruta' });
}

export default {
  async fetch(request, env) {
    let folio = null;
    let estadoFinal = 500;
    let eventoFinal = 'error';
    try {
      const respuesta = await manejar(request, env || {}, valor => { folio = valor; });
      estadoFinal = respuesta.status;
      eventoFinal = estadoFinal === 200 ? 'admin' : (estadoFinal >= 500 ? 'error' : 'rechazo');
      return respuesta;
    } catch {
      estadoFinal = 500;
      eventoFinal = 'error';
      return responder(500, { ok: false, error: 'interno' });
    } finally {
      registrar(eventoFinal, estadoFinal, folio);
    }
  }
};
