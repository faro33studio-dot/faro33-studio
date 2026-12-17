/* Entrada del Worker faro33-intake.
 *
 * Este archivo se concatena al final de src/lib/*.js en dist/intake.worker.js.
 * Por eso NO usa `import`: en el dist las funciones de las librerías viven en el
 * mismo ámbito del módulo. En pruebas se inyectan como globales antes de llamar.
 *
 * Privacidad: el cuerpo de la petición NUNCA se registra. Los logs solo llevan
 * evento, folio (metadato) y código HTTP. Las respuestas de error nunca incluyen
 * valores: como mucho, ids de campo.
 */

const MAX_CUERPO = 32 * 1024; // 32 KB
const HORA_MS = 60 * 60 * 1000;
const MAX_FOTO = 700 * 1024; // 700 KB por foto
const FOTOS_MAX_MB_OMISION = 350;

function registrar(evento, codigo, folio, n) {
  const linea = { evento, codigo };
  if (typeof folio === 'string' && folio !== '') linea.folio = folio;
  if (Number.isInteger(n)) linea.n = n;
  try {
    console.log(JSON.stringify(linea));
  } catch {
    // Un fallo de consola jamás debe tumbar una petición.
  }
}

function ipDe(request) {
  const cf = request.headers.get('CF-Connecting-IP');
  if (typeof cf === 'string' && cf.trim() !== '') return cf.trim();
  const reenviada = request.headers.get('X-Forwarded-For');
  if (typeof reenviada === 'string' && reenviada.trim() !== '') {
    const primera = reenviada.split(',')[0].trim();
    if (primera !== '') return primera;
  }
  return '0.0.0.0';
}

function enteroPositivo(valor, porOmision) {
  const numero = Number.parseInt(valor, 10);
  return Number.isInteger(numero) && numero > 0 ? numero : porOmision;
}

function esObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function tipoJSON(request) {
  const cabecera = request.headers.get('Content-Type');
  if (typeof cabecera !== 'string') return false;
  return cabecera.split(';')[0].trim().toLowerCase() === 'application/json';
}

/**
 * POST /foto?folio=F33-XXXXXX&n=1..5 con los bytes crudos del JPEG. El origen ya
 * se comprobó. No pide Turnstile: lo sustituye el token firmado del envío.
 * Los logs solo llevan evento, folio, n y código.
 */
async function recibirFoto(request, entorno, url, cabecerasCors) {
  let folio = null;
  let n = null;
  const fin = (estado, cuerpo, extra) => {
    registrar(estado === 200 ? 'foto' : (estado >= 500 ? 'error' : 'rechazo'), estado, folio, n);
    return respuestaJSON(estado, cuerpo, extra || cabecerasCors);
  };
  const rechazar = (estado, error) => fin(estado, { ok: false, error });

  try {
    if (request.method.toUpperCase() !== 'POST') {
      return fin(405, { ok: false, error: 'metodo' }, { ...cabecerasCors, Allow: 'POST, OPTIONS' });
    }
    const folioPedido = url.searchParams.get('folio');
    if (!foliosValido(folioPedido)) return rechazar(400, 'folio');
    folio = folioPedido;
    const numero = url.searchParams.get('n') || '';
    if (!/^[1-5]$/.test(numero)) return rechazar(400, 'n');
    n = Number(numero);
    const token = request.headers.get('X-F33-Subida');
    if (!await subidaValida(entorno.HMAC_KEY, folio, token)) return rechazar(403, 'token');

    const tipo = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (tipo !== 'image/jpeg') return rechazar(415, 'contenido');
    const declarado = Number(request.headers.get('Content-Length'));
    if (Number.isFinite(declarado) && declarado > MAX_FOTO) return rechazar(413, 'tamano');
    let cuerpo;
    try {
      cuerpo = await request.arrayBuffer();
    } catch {
      return rechazar(400, 'cuerpo');
    }
    if (cuerpo.byteLength > MAX_FOTO) return rechazar(413, 'tamano');

    const revision = revisarJpeg(new Uint8Array(cuerpo));
    if (revision === 'exif') return rechazar(422, 'exif');
    if (revision !== 'ok') return rechazar(415, 'imagen');

    const envio = await entorno.DB.prepare(
      'SELECT folio FROM submissions WHERE folio = ?'
    ).bind(folio).first();
    if (!envio) return rechazar(404, 'folio');

    // Un reintento de una foto ya guardada responde 200 aunque el tope esté lleno.
    const previa = await entorno.DB.prepare(
      'SELECT n FROM adjuntos WHERE folio = ? AND n = ?'
    ).bind(folio, n).first();
    if (previa) return fin(200, { ok: true, folio, n });

    const suma = await entorno.DB.prepare(
      'SELECT COALESCE(SUM(bytes),0) AS total FROM adjuntos'
    ).first();
    const tope = enteroPositivo(entorno.FOTOS_MAX_MB, FOTOS_MAX_MB_OMISION) * 1024 * 1024;
    if ((Number(suma && suma.total) || 0) + cuerpo.byteLength > tope) {
      return rechazar(507, 'espacio');
    }

    const { version, clave } = await claveActiva(entorno);
    const { iv, datos } = await cifrarBytes(clave, cuerpo, folio + ':' + n);
    await entorno.DB.prepare(
      'INSERT INTO adjuntos (folio, n, created_at, bytes, key_version, iv, datos) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(folio, n) DO NOTHING'
    ).bind(folio, n, ahoraISO(), cuerpo.byteLength, version, iv, datos).run();
    return fin(200, { ok: true, folio, n });
  } catch {
    return rechazar(500, 'interno');
  }
}

const PANEL_URL = 'https://faro33-admin.faro33studio.workers.dev/';
const AVISO_DE = 'avisos@faro33studio.com';

/**
 * Aviso por correo de un cuestionario nuevo. Lleva solo folio, tipo y número de
 * fotos: nunca nombre, teléfono ni respuestas. Un envío por destinatario, para
 * que una dirección sin verificar no deje sin aviso a las demás. Nunca falla.
 */
async function avisarPorCorreo(entorno, folio, tipo, fotos) {
  const para = String(entorno.AVISO_PARA || '').split(',').map(c => c.trim()).filter(Boolean);
  if (!entorno.AVISO || para.length === 0) return;
  const clase = ['residencial', 'comercial', 'oficinas'].includes(tipo) ? tipo : 'sin tipo';
  const lineas = [
    'Llegó un cuestionario nuevo.',
    '',
    'Folio: ' + folio,
    'Tipo de proyecto: ' + clase,
    fotos ? 'Anexó ' + fotos + ' foto(s): aparecen en el panel en unos minutos.' : 'Sin fotos anexas.',
    '',
    'Ver en el panel: ' + PANEL_URL
  ];
  for (const correo of para) {
    try {
      await entorno.AVISO.send({
        from: AVISO_DE,
        to: correo,
        subject: 'Nuevo cuestionario ' + folio + ' (' + clase + ')',
        text: lineas.join('\n')
      });
      registrar('aviso', 200, folio);
    } catch {
      registrar('aviso', 502, folio);
    }
  }
}

/* ---- Página privada de avance del cliente ---- */

const AVANCE_HORA_MS = 60 * 60 * 1000;
const AVANCE_RATE_LIMIT_OMISION = 60;
const visitasAvance = new Map();

function registrarAvance(evento, codigo, id) {
  const linea = { evento, codigo };
  if (Number.isInteger(id) && id > 0) linea.id = id;
  try {
    console.log(JSON.stringify(linea));
  } catch {
    // Un fallo de consola jamás debe tumbar una petición.
  }
}

/** Límite por IP en memoria del isolate, con la IP hasheada (nunca en claro). */
async function avancePermitido(entorno, request) {
  const limite = enteroPositivo(entorno.AVANCE_RATE_LIMIT_PER_HOUR, AVANCE_RATE_LIMIT_OMISION);
  const ip = ipDe(request);
  const clave = await hmacHex(entorno.HMAC_KEY, 'avance:' + ip);
  const ahora = Date.now();
  let registro = visitasAvance.get(clave);
  if (!registro || ahora - registro.inicio >= AVANCE_HORA_MS) {
    registro = { inicio: ahora, cuenta: 0 };
    visitasAvance.set(clave, registro);
  }
  if (registro.cuenta >= limite) return false;
  registro.cuenta += 1;
  // Poda sencilla para que un isolate longevo no acumule hashes sin límite.
  if (visitasAvance.size > 2000) {
    for (const [llave, valor] of visitasAvance) {
      if (ahora - valor.inicio >= AVANCE_HORA_MS) visitasAvance.delete(llave);
    }
  }
  return true;
}

async function proyectoPorToken(entorno, token) {
  if (!tokenFormatoValido(token)) return null;
  const firma = await hmacHex(entorno.HMAC_KEY, token);
  const fila = await entorno.DB.prepare(
    'SELECT * FROM proyectos WHERE token_hmac = ?'
  ).bind(firma).first();
  if (!fila || Number(fila.activo) !== 1) return null;
  // Aunque el índice ya encontró la fila, la comparación se repite sin cortes.
  if (!igualConstante(firma, String(fila.token_hmac || ''))) return null;
  return fila;
}

function textoDe(valor, maximo) {
  return limitarTexto(typeof valor === 'string' ? valor : '', maximo);
}

function enteroEnRango(valor, minimo, maximo, porOmision) {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero >= minimo && numero <= maximo ? numero : porOmision;
}

function fechaONull(valor) {
  return esFechaISO(valor) ? valor : null;
}

function sinDatos(estado, cabeceras) {
  return respuestaJSON(estado, { ok: false, error: 'no_encontrado' }, cabeceras);
}

/** GET /avance: datos públicos del proyecto, sin correo, teléfono ni fotos internas. */
async function servirAvance(request, entorno, cabecerasCors) {
  const cabeceras = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  let idProyecto = null;
  const responder = (estado, cuerpo, extra) => {
    registrarAvance(estado === 200 ? 'avance' : 'rechazo', estado, idProyecto);
    return respuestaJSON(estado, cuerpo, extra || cabeceras);
  };

  if (request.method.toUpperCase() !== 'GET') {
    return respuestaJSON(405, { ok: false, error: 'metodo' },
      { ...cabeceras, Allow: 'GET' });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return respuestaJSON(429, { ok: false, error: 'limite' }, cabeceras);
  }

  const token = request.headers.get('X-F33-Avance');
  const fila = await proyectoPorToken(entorno, token);
  if (!fila) {
    registrarAvance('rechazo', 404, null);
    return sinDatos(404, cabeceras);
  }
  idProyecto = Number(fila.id);

  const datos = await abrirProyecto(entorno, fila);
  const etapa = etapaValida(datos.etapa) ? Number(datos.etapa) : 0;
  const porcentaje = porcentajeValido(datos.porcentaje) ? Number(datos.porcentaje) : 0;
  const semanas = enteroEnRango(datos.semanas, 1, 52, 1);
  const inicio = fechaONull(datos.inicio);
  const entrega = fechaONull(datos.entrega);

  const consulta = await entorno.DB.prepare(
    'SELECT id, fecha, key_version, datos_iv, datos_cifrado FROM avances ' +
    'WHERE proyecto_id = ? AND publicado = 1 ORDER BY fecha DESC, id DESC'
  ).bind(idProyecto).all();
  const filas = consulta && Array.isArray(consulta.results) ? consulta.results : [];
  const novedades = [];
  const fechas = [null, null, null, null, null];

  for (const avanceFila of filas) {
    let abierto;
    try {
      abierto = await abrirAvance(entorno, avanceFila);
    } catch {
      continue; // una fila dañada no tumba la página completa
    }
    const avanceEtapa = etapaValida(abierto.etapa) ? Number(abierto.etapa) : etapa;
    const avancePorcentaje = porcentajeValido(abierto.porcentaje)
      ? Number(abierto.porcentaje)
      : porcentaje;
    const fecha = fechaONull(avanceFila.fecha) || fechaONull(abierto.fecha);
    if (fecha && !fechas[avanceEtapa]) fechas[avanceEtapa] = fecha;

    let fotos = [];
    try {
      const consultaFotos = await entorno.DB.prepare(
        'SELECT n FROM avance_fotos WHERE avance_id = ? AND interno = 0 ORDER BY n'
      ).bind(avanceFila.id).all();
      const lista = consultaFotos && Array.isArray(consultaFotos.results)
        ? consultaFotos.results
        : [];
      fotos = lista
        .map(foto => Number(foto.n))
        .filter(n => Number.isInteger(n) && n >= 1 && n <= AVANCE_FOTOS_POR_AVANCE)
        .map(n => ({ n }));
    } catch {
      fotos = []; // si aún no existe la tabla, el avance sale sin fotos
    }

    novedades.push({
      id: Number(avanceFila.id),
      fecha,
      titulo: textoDe(abierto.titulo, 160),
      texto: textoDe(abierto.texto, 2000),
      etapa: avanceEtapa,
      porcentaje: avancePorcentaje,
      fotos
    });
  }

  if (!fechas[4] && entrega) fechas[4] = entrega;

  let paginas = 0;
  try {
    const cantidad = await entorno.DB.prepare(
      'SELECT COUNT(*) AS total FROM propuesta_paginas WHERE proyecto_id = ?'
    ).bind(idProyecto).first();
    paginas = Number(cantidad.total);
  } catch (error) {
    if (!esSinTablaPropuesta(error)) throw error;
  }

  let hero = false;
  try {
    const filaHero = await entorno.DB.prepare(
      'SELECT proyecto_id FROM proyecto_hero WHERE proyecto_id = ?'
    ).bind(idProyecto).first();
    hero = !!filaHero;
  } catch (error) {
    if (!esSinTablaHero(error)) throw error;
  }

  return responder(200, {
    cliente: textoDe(datos.cliente, 120),
    titulo: textoDe(datos.titulo, 160),
    ciudad: textoDe(datos.ciudad, 80),
    hero,
    inicio,
    entrega,
    semanas,
    etapa,
    porcentaje,
    proximo: {
      titulo: textoDe(datos.proximo_titulo, 120),
      texto: textoDe(datos.proximo_texto, 500)
    },
    etapas: etapasPublicas(etapa, fechas),
    novedades,
    ...(paginas > 0 ? { propuesta: resumenPropuesta(datos, paginas) } : {}),
    // La página decide con esto si muestra la tarjeta de Wallet. Con la bandera
    // apagada ambos vienen en false; el resto de la respuesta no cambia.
    pases: {
      apple: pasesActivos(entorno) && configAppleCompleta(entorno),
      google: pasesActivos(entorno) && configGoogleCompleta(entorno)
    }
  });
}

/** GET /avance/foto?id=&n=: JPEG descifrado, solo de avances publicados y fotos no internas. */
async function servirFotoAvance(request, entorno, url, cabecerasCors) {
  const cabecerasBase = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  const fallo = () => {
    registrarAvance('rechazo', 404, null);
    return sinDatos(404, cabecerasBase);
  };

  if (request.method.toUpperCase() !== 'GET') {
    return respuestaJSON(405, { ok: false, error: 'metodo' },
      { ...cabecerasBase, Allow: 'GET' });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return respuestaJSON(429, { ok: false, error: 'limite' }, cabecerasBase);
  }

  const token = request.headers.get('X-F33-Avance');
  const fila = await proyectoPorToken(entorno, token);
  if (!fila) return fallo();

  const id = Number(url.searchParams.get('id'));
  const n = Number(url.searchParams.get('n'));
  if (!Number.isInteger(id) || id < 1 ||
      !Number.isInteger(n) || n < 1 || n > AVANCE_FOTOS_POR_AVANCE) {
    return fallo();
  }

  const avanceFila = await entorno.DB.prepare(
    'SELECT id FROM avances WHERE id = ? AND proyecto_id = ? AND publicado = 1'
  ).bind(id, Number(fila.id)).first();
  if (!avanceFila) return fallo();

  const foto = await entorno.DB.prepare(
    'SELECT * FROM avance_fotos WHERE avance_id = ? AND n = ? AND interno = 0'
  ).bind(id, n).first();
  if (!foto) return fallo();

  let bytes;
  try {
    bytes = await abrirFotoAvance(entorno, foto);
  } catch {
    registrarAvance('error', 500, id);
    return respuestaJSON(500, { ok: false, error: 'interno' }, cabecerasBase);
  }

  registrarAvance('avance-foto', 200, id);
  return new Response(bytes, {
    status: 200,
    headers: {
      ...cabecerasBase,
      'Cache-Control': 'no-store',
      'Content-Type': 'image/jpeg',
      'Content-Disposition': 'inline; filename="avance-' + id + '-' + n + '.jpg"'
    }
  });
}

/** GET /avance/hero: foto de portada descifrada del proyecto del token. */
async function servirHeroAvance(request, entorno, cabecerasCors) {
  const cabecerasBase = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  const fallo = () => {
    registrarAvance('rechazo', 404, null);
    return sinDatos(404, cabecerasBase);
  };

  if (request.method.toUpperCase() !== 'GET') {
    return respuestaJSON(405, { ok: false, error: 'metodo' },
      { ...cabecerasBase, Allow: 'GET' });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return respuestaJSON(429, { ok: false, error: 'limite' }, cabecerasBase);
  }

  const token = request.headers.get('X-F33-Avance');
  if (typeof token !== 'string' || token.trim() === '') {
    registrarAvance('rechazo', 401, null);
    return respuestaJSON(401, { ok: false, error: 'token' }, cabecerasBase);
  }
  const fila = await proyectoPorToken(entorno, token);
  if (!fila) return fallo();
  const idProyecto = Number(fila.id);

  let hero;
  try {
    hero = await entorno.DB.prepare(
      'SELECT * FROM proyecto_hero WHERE proyecto_id = ?'
    ).bind(idProyecto).first();
  } catch (error) {
    if (esSinTablaHero(error)) return fallo();
    registrarAvance('error', 500, idProyecto);
    return respuestaJSON(500, { ok: false, error: 'interno' }, cabecerasBase);
  }
  if (!hero) return fallo();

  let bytes;
  try {
    bytes = await abrirHeroProyecto(entorno, hero);
  } catch {
    registrarAvance('error', 500, idProyecto);
    return respuestaJSON(500, { ok: false, error: 'interno' }, cabecerasBase);
  }

  const extension = hero.tipo === 'image/webp' ? 'webp' : 'jpg';
  registrarAvance('avance-hero', 200, idProyecto);
  return new Response(bytes, {
    status: 200,
    headers: {
      ...cabecerasBase,
      'Cache-Control': 'no-store',
      'Content-Type': hero.tipo,
      'Content-Disposition': 'inline; filename="hero.' + extension + '"'
    }
  });
}

/** GET /avance/propuesta?n=: página pública en el orden de la propuesta. */
async function servirPaginaPropuesta(request, entorno, url, cabecerasCors) {
  const cabeceras = {
    ...cabecerasCors,
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  if (request.method.toUpperCase() !== 'GET') {
    return respuestaJSON(405, { ok: false, error: 'metodo' }, { ...cabeceras, Allow: 'GET' });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return respuestaJSON(429, { ok: false, error: 'limite' }, cabeceras);
  }

  const fallo = () => {
    registrarAvance('rechazo', 404, null);
    return sinDatos(404, cabeceras);
  };
  const n = numeroPaginaPropuesta(url.searchParams.get('n'));
  const proyecto = await proyectoPorToken(entorno, request.headers.get('X-F33-Avance'));
  if (n === null || !proyecto) return fallo();

  try {
    const pagina = await entorno.DB.prepare(
      'SELECT * FROM propuesta_paginas WHERE proyecto_id = ? ORDER BY n LIMIT 1 OFFSET ?'
    ).bind(proyecto.id, n - 1).first();
    if (!pagina) return fallo();
    const bytes = await abrirPaginaPropuesta(entorno, pagina);
    registrarAvance('avance-propuesta', 200, Number(proyecto.id));
    return new Response(bytes, {
      headers: { ...cabeceras, 'Content-Type': pagina.tipo, 'Content-Disposition': 'inline' }
    });
  } catch (error) {
    if (esSinTablaPropuesta(error)) return fallo();
    registrarAvance('error', 500, Number(proyecto.id));
    return respuestaJSON(500, { ok: false, error: 'interno' }, cabeceras);
  }
}

/* ---- Pases de Wallet (detrás de PASES_ACTIVOS) ---- */

const PASES_MENSAJE_SIN_CONFIG =
  'Los pases todavía no están configurados en este entorno. ' +
  'Faltan los certificados o identificadores de Wallet.';

function pasesActivos(entorno) {
  return ['1', 'true', 'si', 'sí'].includes(
    String(entorno.PASES_ACTIVOS || '').trim().toLowerCase()
  );
}

/* Código de un solo uso para el .pkpass. iPhone solo ofrece «Agregar a Wallet»
 * si NAVEGA a una respuesta application/vnd.apple.pkpass; un fetch + blob no
 * es fiable. El código evita poner el token del cliente en la URL. */
const PASES_CODIGO_VIDA_MS = 5 * 60 * 1000;
const PASES_CODIGO_CADUCADO =
  'El enlace del pase caducó. Vuelve a tu página de avance y tócalo de nuevo.';
const PASES_CODIGO_ERROR =
  'No pudimos preparar tu pase. Vuelve a tu página de avance e inténtalo de nuevo.';

/** Respuesta de texto sencilla para la navegación del iPhone (nunca HTML). */
function respuestaTextoPase(estado, texto, extra) {
  return new Response(texto + '\n', {
    status: estado,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      ...(extra || {})
    }
  });
}

function urlServicioApple(entorno, request) {
  const configurada = typeof entorno.PASES_APPLE_WEB_SERVICE_URL === 'string'
    ? entorno.PASES_APPLE_WEB_SERVICE_URL.trim()
    : '';
  if (configurada !== '') return configurada.replace(/\/+$/, '');
  return new URL(request.url).origin + '/v1';
}

/** Datos neutros del pase a partir de la fila cifrada de `proyectos`. */
async function datosPaseDeProyecto(entorno, fila) {
  const datos = await abrirProyecto(entorno, fila);
  const etapa = etapaValida(datos.etapa) ? Number(datos.etapa) : 0;
  const etapas = etapasPublicas(etapa, []);
  const token = await tokenDeProyecto(entorno, fila);

  let novedad = null;
  try {
    const consulta = await entorno.DB.prepare(
      'SELECT id, fecha, key_version, datos_iv, datos_cifrado FROM avances ' +
      'WHERE proyecto_id = ? AND publicado = 1 ORDER BY fecha DESC, id DESC'
    ).bind(Number(fila.id)).all();
    const filas = consulta && Array.isArray(consulta.results) ? consulta.results : [];
    for (const avanceFila of filas) {
      try {
        const abierto = await abrirAvance(entorno, avanceFila);
        novedad = { titulo: abierto.titulo, texto: abierto.texto };
        break;
      } catch {
        // Una fila dañada no impide armar el pase con la siguiente.
      }
    }
  } catch {
    novedad = null;
  }

  return datosDelPase({
    titulo: datos.titulo,
    tipo: datos.tipo,
    etapa,
    etapas,
    proximo: {
      titulo: datos.proximo_titulo,
      texto: datos.proximo_texto
    },
    novedad,
    url: enlaceAvance(token),
    cocina: datos.cocina === true
  });
}

/** Construye los bytes del .pkpass de una fila de `pases`. */
async function bytesPkpassDeProyecto(entorno, pase, urlBase) {
  const fila = await entorno.DB.prepare(
    'SELECT * FROM proyectos WHERE id = ?'
  ).bind(Number(pase.proyecto_id)).first();
  if (!fila || Number(fila.activo) !== 1) throw new Error('proyecto_inactivo');

  const datos = await datosPaseDeProyecto(entorno, fila);
  const token = await tokenDePase(entorno, String(pase.serial));
  const pass = passJson(datos, {
    passTypeIdentifier: pase.pass_type || entorno.PASES_APPLE_PASS_TYPE,
    teamIdentifier: entorno.PASES_APPLE_TEAM_ID,
    serial: String(pase.serial),
    authenticationToken: token,
    webServiceURL: urlBase
  });
  return crearPkpass({
    passJson: pass,
    imagenes: {},
    certPem: entorno.PASES_APPLE_CERT_PEM,
    keyPem: entorno.PASES_APPLE_KEY_PEM,
    wwdrPem: entorno.PASES_APPLE_WWDR_PEM
  });
}

/**
 * POST /avance/pase/apple/codigo: emite un código de un solo uso (5 minutos)
 * para el proyecto del token. En D1 solo se guarda su SHA-256.
 */
async function emitirCodigoApple(request, entorno, cabecerasCors) {
  const cabeceras = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  const responder = (estado, cuerpo) => respuestaJSON(estado, cuerpo, cabeceras);

  if (!pasesActivos(entorno)) {
    return responder(404, { ok: false, error: 'ruta' });
  }
  if (request.method.toUpperCase() !== 'POST') {
    return respuestaJSON(405, { ok: false, error: 'metodo' },
      { ...cabeceras, Allow: 'POST, OPTIONS' });
  }
  if (!configAppleCompleta(entorno)) {
    return responder(503, {
      ok: false,
      error: 'pases_sin_configurar',
      mensaje: PASES_MENSAJE_SIN_CONFIG
    });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return responder(429, { ok: false, error: 'limite' });
  }

  const fila = await proyectoPorToken(entorno, request.headers.get('X-F33-Avance'));
  if (!fila) {
    // A diferencia de /avance, aquí el cliente ya tiene un token: si falta o no
    // sirve, se responde 401 para que la página pueda distinguirlo de «no hay pase».
    registrarAvance('rechazo', 401, null);
    return responder(401, { ok: false, error: 'token' });
  }

  const ahora = new Date();
  const codigo = codigoPaseNuevo();
  // Los códigos que nadie canjeó se quedan en la tabla: se podan al emitir.
  await entorno.DB.prepare(
    'DELETE FROM pases_codigos WHERE expira_en < ?'
  ).bind(ahora.toISOString()).run();
  await entorno.DB.prepare(
    'INSERT INTO pases_codigos (proyecto_id, codigo_hash, creado_en, expira_en) ' +
    'VALUES (?, ?, ?, ?)'
  ).bind(
    Number(fila.id), await hashTokenPase(codigo),
    ahora.toISOString(),
    new Date(ahora.getTime() + PASES_CODIGO_VIDA_MS).toISOString()
  ).run();

  registrarAvance('avance-pase-codigo', 200, Number(fila.id));
  return responder(200, { codigo });
}

/**
 * GET /avance/pase/apple?c=<codigo>: canjea el código (se borra al usarlo) y
 * entrega el .pkpass como descarga directa. Llega como navegación del iPhone,
 * sin cabecera Origin, por eso se atiende antes del filtro CORS.
 */
async function canjearCodigoApple(request, entorno, url, cabecerasCors) {
  const cabeceras = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  const caducado = () => respuestaTextoPase(410, PASES_CODIGO_CADUCADO, cabeceras);

  if (!pasesActivos(entorno)) {
    return respuestaTextoPase(404, 'Esta página no está disponible.', cabeceras);
  }
  if (request.method.toUpperCase() !== 'GET') {
    return respuestaTextoPase(405, 'Método no permitido.', { ...cabeceras, Allow: 'GET' });
  }
  if (!configAppleCompleta(entorno)) {
    return respuestaTextoPase(503, PASES_MENSAJE_SIN_CONFIG, cabeceras);
  }
  if (!await avancePermitido(entorno, request)) {
    return respuestaTextoPase(429,
      'Demasiados intentos. Espera un momento y vuelve a tocar el botón.', cabeceras);
  }

  const codigo = url.searchParams.get('c');
  if (!codigoPaseValido(codigo)) return caducado();
  const hash = await hashTokenPase(codigo);
  const fila = await entorno.DB.prepare(
    'SELECT proyecto_id, expira_en FROM pases_codigos WHERE codigo_hash = ?'
  ).bind(hash).first();
  if (!fila) return caducado();

  // Se borra antes de mirar la fecha: un código caducado tampoco se reutiliza.
  const borrado = await entorno.DB.prepare(
    'DELETE FROM pases_codigos WHERE codigo_hash = ?'
  ).bind(hash).run();
  const cambios = borrado && borrado.meta ? Number(borrado.meta.changes) : 0;
  if (cambios !== 1) return caducado();
  if (!(Date.parse(fila.expira_en) > Date.now())) return caducado();

  const proyecto = await entorno.DB.prepare(
    'SELECT * FROM proyectos WHERE id = ?'
  ).bind(Number(fila.proyecto_id)).first();
  if (!proyecto || Number(proyecto.activo) !== 1) return caducado();

  try {
    const pase = await asegurarPaseApple(entorno, {
      proyectoId: Number(proyecto.id),
      passType: entorno.PASES_APPLE_PASS_TYPE
    });
    const bytes = await bytesPkpassDeProyecto(
      entorno, pase, urlServicioApple(entorno, request)
    );
    registrarAvance('avance-pase-apple-codigo', 200, Number(proyecto.id));
    return new Response(bytes, {
      status: 200,
      headers: {
        ...cabeceras,
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'attachment; filename="faro33-avance.pkpass"',
        'Cache-Control': 'no-store'
      }
    });
  } catch {
    registrarAvance('error', 500, Number(proyecto.id));
    return respuestaTextoPase(500, PASES_CODIGO_ERROR, cabeceras);
  }
}

/** GET /avance/pase/apple: descarga el .pkpass del proyecto del token. */
async function servirPaseApple(request, entorno, cabecerasCors) {
  const cabeceras = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  const responder = (estado, cuerpo) =>
    respuestaJSON(estado, cuerpo, cabeceras);

  if (!pasesActivos(entorno)) {
    return responder(404, { ok: false, error: 'ruta' });
  }
  if (request.method.toUpperCase() !== 'GET') {
    return respuestaJSON(405, { ok: false, error: 'metodo' },
      { ...cabeceras, Allow: 'GET' });
  }
  if (!configAppleCompleta(entorno)) {
    return responder(503, {
      ok: false,
      error: 'pases_sin_configurar',
      mensaje: PASES_MENSAJE_SIN_CONFIG
    });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return responder(429, { ok: false, error: 'limite' });
  }
  const fila = await proyectoPorToken(entorno, request.headers.get('X-F33-Avance'));
  if (!fila) {
    registrarAvance('rechazo', 404, null);
    return sinDatos(404, cabeceras);
  }

  try {
    const pase = await asegurarPaseApple(entorno, {
      proyectoId: Number(fila.id),
      passType: entorno.PASES_APPLE_PASS_TYPE
    });
    const bytes = await bytesPkpassDeProyecto(
      entorno, pase, urlServicioApple(entorno, request)
    );
    registrarAvance('avance-pase-apple', 200, Number(fila.id));
    return new Response(bytes, {
      status: 200,
      headers: {
        ...cabeceras,
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'attachment; filename="' + pase.serial + '.pkpass"',
        'Cache-Control': 'no-store'
      }
    });
  } catch {
    registrarAvance('error', 500, Number(fila.id));
    return responder(500, { ok: false, error: 'interno' });
  }
}

/** GET /avance/pase/google: enlace firmado «Guardar en Google Wallet». */
async function servirPaseGoogle(request, entorno, cabecerasCors) {
  const cabeceras = {
    ...cabecerasCors,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  };
  const responder = (estado, cuerpo) =>
    respuestaJSON(estado, cuerpo, cabeceras);

  if (!pasesActivos(entorno)) {
    return responder(404, { ok: false, error: 'ruta' });
  }
  if (request.method.toUpperCase() !== 'GET') {
    return respuestaJSON(405, { ok: false, error: 'metodo' },
      { ...cabeceras, Allow: 'GET' });
  }
  if (!configGoogleCompleta(entorno)) {
    return responder(503, {
      ok: false,
      error: 'pases_sin_configurar',
      mensaje: PASES_MENSAJE_SIN_CONFIG
    });
  }
  if (!await avancePermitido(entorno, request)) {
    registrarAvance('rechazo', 429, null);
    return responder(429, { ok: false, error: 'limite' });
  }
  const fila = await proyectoPorToken(entorno, request.headers.get('X-F33-Avance'));
  if (!fila) {
    registrarAvance('rechazo', 404, null);
    return sinDatos(404, cabeceras);
  }

  try {
    const pase = await asegurarPaseGoogle(entorno, { proyectoId: Number(fila.id) });
    const datos = await datosPaseDeProyecto(entorno, fila);
    const objeto = objetoGenerico(datos, entorno.PASES_GOOGLE_ISSUER_ID, pase.serial);
    const enlace = await enlaceGuardar(objeto, {
      email: entorno.PASES_GOOGLE_SA_EMAIL,
      private_key: entorno.PASES_GOOGLE_SA_KEY_PEM
    });
    registrarAvance('avance-pase-google', 200, Number(fila.id));
    return responder(200, { ok: true, enlace, serial: pase.serial });
  } catch {
    registrarAvance('error', 500, Number(fila.id));
    return responder(500, { ok: false, error: 'interno' });
  }
}

export default {
  async fetch(request, env, ctx) {
    const entorno = env || {};
    const url = new URL(request.url);
    const metodo = request.method.toUpperCase();
    const origen = request.headers.get('Origin');
    const permitidos = entorno.ALLOWED_ORIGINS;
    const cabecerasCors = cors(origen, permitidos);
    const permitido = origenPermitido(origen, permitidos);
    let folio = null;

    const responder = (estado, cuerpo, extra) => {
      const evento = estado === 200 ? 'envio' : (estado >= 500 ? 'error' : 'rechazo');
      registrar(evento, estado, folio);
      return respuestaJSON(estado, cuerpo, extra || cabecerasCors);
    };

    try {
      // 1. Preflight CORS. Sin origen permitido no se anuncia nada.
      if (metodo === 'OPTIONS') {
        if (!permitido) {
          registrar('rechazo', 403, null);
          return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
        }
        return new Response(null, { status: 204, headers: cabecerasCors });
      }

      // 2. Salud: pública, sin datos, útil para monitoreo.
      if (metodo === 'GET' && url.pathname === '/salud') {
        return respuestaJSON(200, { ok: true }, cabecerasCors);
      }

      // 2b. PassKit Web Service de Apple. No lleva Origin (no es un navegador),
      // por eso se atiende antes del filtro CORS. Va apagado por omisión.
      if (url.pathname.startsWith('/v1/')) {
        if (!pasesActivos(entorno)) {
          return respuestaJSON(404, { ok: false, error: 'ruta' });
        }
        if (!configAppleCompleta(entorno)) {
          return respuestaJSON(503, {
            ok: false,
            error: 'pases_sin_configurar',
            mensaje: PASES_MENSAJE_SIN_CONFIG
          });
        }
        return await manejarApple(request, entorno, {
          construirPase: pase => bytesPkpassDeProyecto(
            entorno, pase, urlServicioApple(entorno, request)
          )
        });
      }

      // 2c. Canje del .pkpass con código de un solo uso. Es una navegación del
      // iPhone y no lleva Origin; por eso se atiende antes del filtro CORS.
      if (metodo === 'GET' && url.pathname === '/avance/pase/apple' &&
          url.searchParams.has('c')) {
        return await canjearCodigoApple(request, entorno, url, cabecerasCors);
      }

      // 3. CORS: el origen debe estar permitido (el navegador siempre lo envía).
      if (!permitido) {
        registrar('rechazo', 403, null);
        return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
      }

      // 4. Rutas y métodos.
      if (url.pathname === '/avance') {
        return await servirAvance(request, entorno, cabecerasCors);
      }
      if (url.pathname === '/avance/hero') {
        return await servirHeroAvance(request, entorno, cabecerasCors);
      }
      if (url.pathname === '/avance/foto') {
        return await servirFotoAvance(request, entorno, url, cabecerasCors);
      }
      if (url.pathname === '/avance/propuesta') {
        return await servirPaginaPropuesta(request, entorno, url, cabecerasCors);
      }
      if (url.pathname === '/avance/pase/apple') {
        return await servirPaseApple(request, entorno, cabecerasCors);
      }
      if (url.pathname === '/avance/pase/apple/codigo') {
        return await emitirCodigoApple(request, entorno, cabecerasCors);
      }
      if (url.pathname === '/avance/pase/google') {
        return await servirPaseGoogle(request, entorno, cabecerasCors);
      }
      if (url.pathname === '/foto') {
        return await recibirFoto(request, entorno, url, cabecerasCors);
      }
      if (url.pathname !== '/' && url.pathname !== '/enviar') {
        return responder(404, { ok: false, error: 'ruta' });
      }
      if (metodo !== 'POST') {
        return responder(405, { ok: false, error: 'metodo' },
          { ...cabecerasCors, Allow: 'POST, OPTIONS' });
      }

      // 5. Content-Type y tamaño. Se comprueba la cabecera y el cuerpo real.
      if (!tipoJSON(request)) {
        return responder(415, { ok: false, error: 'contenido' });
      }
      const declarado = Number(request.headers.get('Content-Length'));
      if (Number.isFinite(declarado) && declarado > MAX_CUERPO) {
        return responder(413, { ok: false, error: 'tamano' });
      }
      let texto;
      try {
        texto = await request.text();
      } catch {
        return responder(400, { ok: false, error: 'json' });
      }
      if (new TextEncoder().encode(texto).byteLength > MAX_CUERPO) {
        return responder(413, { ok: false, error: 'tamano' });
      }

      let datos;
      try {
        datos = JSON.parse(texto);
      } catch {
        return responder(400, { ok: false, error: 'json' });
      }
      if (!esObjeto(datos)) {
        return responder(400, { ok: false, error: 'json' });
      }

      // 6. Identidad del formulario y versión.
      if (datos.formulario !== SCHEMA.id) {
        return responder(400, { ok: false, error: 'formulario' });
      }
      if (datos.version !== SCHEMA.version) {
        return responder(409, { ok: false, error: 'version' });
      }
      if (!foliosValido(datos.folio)) {
        return responder(400, { ok: false, error: 'folio' });
      }
      folio = datos.folio;
      if (!esObjeto(datos.respuestas)) {
        return responder(400, { ok: false, error: 'datos' });
      }

      // 7. Turnstile: obligatorio salvo el escape explícito para pruebas.
      const haySecreto = typeof entorno.TURNSTILE_SECRET === 'string' &&
        entorno.TURNSTILE_SECRET.trim() !== '';
      if (!haySecreto) {
        if (entorno.ALLOW_NO_TURNSTILE !== '1') {
          return responder(503, { ok: false, error: 'config' });
        }
      } else {
        const token = datos.turnstile;
        if (typeof token !== 'string' || token.trim() === '') {
          return responder(403, { ok: false, error: 'verificacion' });
        }
        const verificacion = await verificarTurnstile(token, entorno.TURNSTILE_SECRET, ipDe(request));
        if (!verificacion.ok) {
          return responder(403, { ok: false, error: 'verificacion' });
        }
      }

      // 8. Validación estricta con el schema embebido. Solo ids en la respuesta.
      const revision = validarRespuestas(SCHEMA, datos.respuestas);
      if (!revision.ok) {
        return responder(422, { ok: false, error: 'datos', campos: revision.errores });
      }
      const limpias = revision.respuestas;

      // El token de subida solo se firma si el navegador dice que trae fotos
      // (`fotos`: 1 a 5, fuera de `respuestas`).
      const traeFotos = Number.isInteger(datos.fotos) && datos.fotos >= 1 && datos.fotos <= 5;
      const confirmar = async (conSubida) => {
        const salida = { ok: true, folio };
        if (conSubida && traeFotos) {
          try {
            salida.subida = await crearSubida(entorno.HMAC_KEY, folio);
          } catch {
            // Sin token el envío sigue siendo válido: las fotos van por WhatsApp.
          }
        }
        return responder(200, salida);
      };
      const ip = ipDe(request);
      const ipHash = (await hmacHex(entorno.HMAC_KEY, ip)).slice(0, 32);

      // 9. Idempotencia por folio: un reintento del navegador no duplica ni cobra tasa.
      // El token solo se entrega a la misma conexión que creó el envío.
      const existente = await entorno.DB.prepare(
        'SELECT folio, ip_hash FROM submissions WHERE folio = ?'
      ).bind(folio).first();
      if (existente && existente.folio) {
        return confirmar(existente.ip_hash === ipHash);
      }

      // 10. Límite por IP (hash HMAC; nunca la IP en claro).
      const limite = enteroPositivo(entorno.RATE_LIMIT_PER_HOUR, 5);
      const desde = new Date(Date.now() - HORA_MS).toISOString();
      const conteo = await entorno.DB.prepare(
        'SELECT COUNT(*) AS total FROM submissions WHERE ip_hash = ? AND created_at >= ?'
      ).bind(ipHash, desde).first();
      const usadas = Number(conteo && conteo.total) || 0;
      if (usadas >= limite) {
        return responder(429, { ok: false, error: 'limite' });
      }

      // 11. Cifrado del blob. La PII solo vive dentro de ciphertext.
      const telefono = typeof limpias.telefono === 'string' ? limpias.telefono : '';
      const telefonoNormalizado = normalizarTelefono(telefono);
      const phoneHash = telefonoNormalizado === ''
        ? null
        : await hmacHex(entorno.HMAC_KEY, telefonoNormalizado);

      const meta = esObjeto(datos.meta) ? datos.meta : {};
      const pagina = limitarTexto(meta.pagina, 120);
      const cta = limitarTexto(meta.cta, 120);
      const origenMeta = limitarTexto(meta.origen, 120);

      const { version: keyVersion, clave } = await claveActiva(entorno);
      const recibido = ahoraISO();
      const blob = {
        respuestas: limpias,
        meta: { pagina, cta, origen: origenMeta },
        recibido
      };
      const { iv, ciphertext } = await cifrar(clave, blob, folio);

      const tipo = typeof limpias.tipo === 'string' ? limpias.tipo : null;
      const insercion = await entorno.DB.prepare(
        'INSERT INTO submissions (folio, created_at, formulario, version, tipo, origen, cta, status, phone_hash, ip_hash, key_version, iv, ciphertext) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(folio) DO NOTHING'
      ).bind(
        folio, recibido, SCHEMA.id, SCHEMA.version, tipo,
        origenMeta === '' ? null : origenMeta,
        cta === '' ? null : cta,
        'nuevo', phoneHash, ipHash, keyVersion, iv, ciphertext
      ).run();

      // Si otra petición simultánea ganó la carrera, tampoco hay error: es idempotente.
      const cambios = insercion && insercion.meta ? Number(insercion.meta.changes) : 1;
      if (!cambios) {
        return confirmar(false);
      }
      // El aviso sale después de responder: no retrasa ni condiciona el envío.
      const aviso = avisarPorCorreo(entorno, folio, tipo, traeFotos ? datos.fotos : 0);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(aviso);
      else await aviso;
      return confirmar(true);
    } catch {
      // Nunca se expone el mensaje de la excepción (podría contener datos).
      registrar('error', 500, folio);
      return respuestaJSON(500, { ok: false, error: 'interno' }, cabecerasCors);
    }
  }
};
