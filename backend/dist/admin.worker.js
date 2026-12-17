/*
 * faro33-admin — Worker de administración de envíos (Cloudflare Workers + D1).
 * ARCHIVO GENERADO: no editar a mano
 * Fecha de generación: 2026-12-17T20:21:54.406Z
 * Fuente: src/lib (7 módulos) + src/admin-ui.js + src/admin.js + ../cuestionario/schema.json
 * Schema: cuestionario-proyecto v1 (60 campos)
 * Bindings: DB, ENC_KEY_V1...ENC_KEY_Vn, ACTIVE_KEY_VERSION, HMAC_KEY,
 *           ACCESS_TEAM_DOMAIN, ACCESS_AUD, ADMIN_EMAILS
 * Regenerar: node build.mjs --target admin --schema ../cuestionario/schema.json
 */

// ---- src/lib/cripto.js ----
/* Criptografía del Worker: AES-GCM-256 para el blob y HMAC-SHA256 para hashes.
 *
 * Reglas de seguridad:
 *   - La llave AES viaja en base64 (32 bytes = 256 bits) y se importa como CryptoKey.
 *   - El IV es aleatorio de 12 bytes y NUNCA se reutiliza con la misma llave.
 *   - El AAD es el folio: el texto cifrado queda atado a su fila; moverlo a otra
 *     fila (o cambiar el folio) hace que el descifrado falle.
 *   - Aquí no se registra nada en consola ni se devuelven mensajes con PII.
 */

const LARGO_LLAVE = 32;
const LARGO_IV = 12;
const LARGO_TAG = 128;

/** Convierte bytes (Uint8Array/ArrayBuffer) a base64 estándar. */
function b64(bytes) {
  const arreglo = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binario = '';
  // Por bloques para no desbordar la pila con textos grandes.
  const bloque = 0x8000;
  for (let i = 0; i < arreglo.length; i += bloque) {
    binario += String.fromCharCode.apply(null, arreglo.subarray(i, i + bloque));
  }
  return btoa(binario);
}

/** Decodifica base64 estándar de forma estricta y devuelve Uint8Array. */
function deb64(texto) {
  if (typeof texto !== 'string') throw new Error('base64_invalido');
  const limpio = texto.replace(/\s+/g, '');
  if (limpio.length === 0 || limpio.length % 4 === 1) throw new Error('base64_invalido');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(limpio)) throw new Error('base64_invalido');
  let binario;
  try {
    binario = atob(limpio);
  } catch {
    throw new Error('base64_invalido');
  }
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

function bytesDeLlave(base64) {
  if (typeof base64 !== 'string' || base64.trim() === '') {
    throw new Error('clave_invalida: se esperaba base64 de 32 bytes');
  }
  let bytes;
  try {
    bytes = deb64(base64);
  } catch {
    throw new Error('clave_invalida: base64 mal formado');
  }
  if (bytes.length !== LARGO_LLAVE) {
    throw new Error('clave_invalida: se esperaban 32 bytes (256 bits) y llegaron ' + bytes.length);
  }
  return bytes;
}

/** Importa una llave AES-GCM de 32 bytes en base64. Lanza error claro si no lo es. */
async function importarClaveAES(base64) {
  const bytes = bytesDeLlave(base64);
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Acepta una CryptoKey ya importada o el base64 de 32 bytes. */
async function resolverClave(clave) {
  if (typeof clave === 'string') return importarClaveAES(clave);
  if (clave && typeof clave === 'object' && clave.algorithm) return clave;
  throw new Error('clave_invalida');
}

/** Cifra un objeto JSON con AES-GCM-256. Devuelve {iv, ciphertext} en base64. */
async function cifrar(clave, objeto, folio) {
  if (typeof folio !== 'string' || folio === '') throw new Error('folio_invalido_para_aad');
  const llave = await resolverClave(clave);
  const iv = crypto.getRandomValues(new Uint8Array(LARGO_IV));
  const texto = JSON.stringify(objeto);
  const datos = new TextEncoder().encode(texto);
  const adicional = new TextEncoder().encode(folio);
  const cifrado = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: adicional, tagLength: LARGO_TAG },
    llave,
    datos
  );
  return { iv: b64(iv), ciphertext: b64(new Uint8Array(cifrado)) };
}

/** Descifra {iv, ciphertext} con AAD = folio. Falla si el AAD o los bytes cambian. */
async function descifrar(clave, paquete, folio) {
  if (!paquete || typeof paquete !== 'object') throw new Error('paquete_invalido');
  if (typeof folio !== 'string' || folio === '') throw new Error('folio_invalido_para_aad');
  const llave = await resolverClave(clave);
  const iv = deb64(paquete.iv);
  const ciphertext = deb64(paquete.ciphertext);
  if (iv.length !== LARGO_IV) throw new Error('iv_invalido');
  const adicional = new TextEncoder().encode(folio);
  const plano = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: adicional, tagLength: LARGO_TAG },
    llave,
    ciphertext
  );
  return JSON.parse(new TextDecoder().decode(plano));
}

/** HMAC-SHA256 en hex minúsculas. La llave debe ser base64 de 32 bytes. */
async function hmacHex(claveHmacBase64, texto) {
  const bytes = bytesDeLlave(claveHmacBase64);
  const clave = await crypto.subtle.importKey(
    'raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const firma = await crypto.subtle.sign('HMAC', clave, new TextEncoder().encode(String(texto)));
  return Array.from(new Uint8Array(firma), byte => byte.toString(16).padStart(2, '0')).join('');
}

/* ---- Fotos anexas: bytes crudos, sin base64 ni JSON (límite de CPU). ---- */

/**
 * Cifra bytes con AES-GCM-256. `aad` ata el resultado a su fila (folio:n).
 * Devuelve {iv} en base64 y {datos} como ArrayBuffer, listo para un BLOB.
 */
async function cifrarBytes(clave, bytes, aad) {
  if (typeof aad !== 'string' || aad === '') throw new Error('aad_invalido');
  const llave = await resolverClave(clave);
  const iv = crypto.getRandomValues(new Uint8Array(LARGO_IV));
  const datos = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad), tagLength: LARGO_TAG },
    llave,
    bytes
  );
  return { iv: b64(iv), datos };
}

/** Descifra {iv, datos}. D1 puede entregar el BLOB como arreglo de números o ArrayBuffer. */
async function descifrarBytes(clave, paquete, aad) {
  if (!paquete || typeof paquete !== 'object') throw new Error('paquete_invalido');
  if (typeof aad !== 'string' || aad === '') throw new Error('aad_invalido');
  const llave = await resolverClave(clave);
  const iv = deb64(paquete.iv);
  if (iv.length !== LARGO_IV) throw new Error('iv_invalido');
  let datos = paquete.datos;
  if (Array.isArray(datos)) datos = Uint8Array.from(datos);
  if (!(datos instanceof ArrayBuffer) && !ArrayBuffer.isView(datos)) {
    throw new Error('datos_invalidos');
  }
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad), tagLength: LARGO_TAG },
    llave,
    datos
  );
}

/* ---- Token de subida: «<vencimiento ms>.<HMAC de foto:folio:vencimiento>». ---- */

const VIGENCIA_SUBIDA_MS = 15 * 60 * 1000;

async function crearSubida(claveHmacBase64, folio, ahora = Date.now()) {
  const vence = ahora + VIGENCIA_SUBIDA_MS;
  return vence + '.' + await hmacHex(claveHmacBase64, 'foto:' + folio + ':' + vence);
}

/** Verifica firma (en tiempo constante), folio y vigencia del token de subida. */
async function subidaValida(claveHmacBase64, folio, token, ahora = Date.now()) {
  const partes = typeof token === 'string' ? token.match(/^(\d{1,15})\.([0-9a-f]{64})$/) : null;
  if (!partes) return false;
  const esperada = await hmacHex(claveHmacBase64, 'foto:' + folio + ':' + partes[1]);
  let diferencia = 0;
  for (let i = 0; i < esperada.length; i += 1) {
    diferencia |= esperada.charCodeAt(i) ^ partes[2].charCodeAt(i);
  }
  return diferencia === 0 && Number(partes[1]) > ahora;
}

// ---- src/lib/llaves.js ----
/* Versionado de llaves de cifrado.
 *
 * Convención:
 *   - env.ENC_KEY_V<n> contiene la llave n en base64 (32 bytes).
 *   - env.ACTIVE_KEY_VERSION dice qué versión se usa para cifrar filas nuevas.
 *   - Las filas viejas se descifran con claveDeVersion(env, fila.key_version).
 *
 * Si la llave no existe, el error es siempre 'llave_no_configurada' y sin
 * detalles: no se revela configuración interna en respuestas ni en logs.
 */

function versionDe(texto, porOmision) {
  if (texto === undefined || texto === null || texto === '') return porOmision;
  const numero = Number(texto);
  return Number.isInteger(numero) && numero >= 1 ? numero : null;
}

/** Devuelve {version, clave} para una versión concreta. */
async function claveDeVersion(env, numero) {
  const version = versionDe(numero, null);
  if (version === null) throw new Error('llave_no_configurada');
  const base64 = env ? env['ENC_KEY_V' + version] : undefined;
  if (typeof base64 !== 'string' || base64.trim() === '') {
    throw new Error('llave_no_configurada');
  }
  try {
    const clave = await importarClaveAES(base64);
    return { version, clave };
  } catch {
    // Llave presente pero inválida: para el exterior es el mismo fallo de configuración.
    throw new Error('llave_no_configurada');
  }
}

/** Devuelve {version, clave} de la llave activa (ACTIVE_KEY_VERSION, por omisión 1). */
async function claveActiva(env) {
  const version = versionDe(env ? env.ACTIVE_KEY_VERSION : undefined, 1);
  if (version === null) throw new Error('llave_no_configurada');
  return claveDeVersion(env, version);
}

// ---- src/lib/util.js ----
/* Utilidades sin dependencias: teléfonos, fechas, folios, CORS y respuestas. */

const ORIGENES_POR_OMISION = 'https://faro33studio.com,https://www.faro33studio.com';
const FOLIO_RE = /^F33-[A-Z2-9]{6}$/;

/** Últimos 10 dígitos de un teléfono (sirve para comparar/hashear, no para validar). */
function normalizarTelefono(txt) {
  if (typeof txt !== 'string') return '';
  return txt.replace(/\D/g, '').slice(-10);
}

/** Fecha actual en ISO UTC, formato que guarda D1. */
function ahoraISO() {
  return new Date().toISOString();
}

/** Folio con el formato que genera el cliente: F33- + 6 caracteres A-Z/2-9. */
function foliosValido(folio) {
  return typeof folio === 'string' && FOLIO_RE.test(folio);
}

function conCabecerasBase(cabeceras) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(cabeceras || {})
  };
}

/** Respuesta JSON con no-store. cuerpo null/undefined => respuesta sin cuerpo. */
function respuestaJSON(estado, cuerpo, cabeceras) {
  const opciones = { status: estado, headers: conCabecerasBase(cabeceras) };
  if (cuerpo === undefined || cuerpo === null) return new Response(null, opciones);
  return new Response(JSON.stringify(cuerpo), opciones);
}

/** Convierte la lista de orígenes (texto separado por comas o arreglo) en arreglo. */
function listarOrigenes(permitidos) {
  const texto = Array.isArray(permitidos)
    ? permitidos.join(',')
    : (typeof permitidos === 'string' ? permitidos : ORIGENES_POR_OMISION);
  return texto.split(',').map(origen => origen.trim()).filter(Boolean);
}

/** ¿El Origin de la petición está en la lista permitida? */
function origenPermitido(origen, permitidos) {
  if (typeof origen !== 'string' || origen === '') return false;
  return listarOrigenes(permitidos).includes(origen);
}

/**
 * Cabeceras CORS. Access-Control-Allow-Origin se pone únicamente si el origen
 * está permitido; el resto de cabeceras son inocuas.
 */
function cors(origen, permitidos) {
  const cabeceras = { 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origenPermitido(origen, permitidos)) {
    cabeceras['Access-Control-Allow-Origin'] = origen;
    cabeceras['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    cabeceras['Access-Control-Allow-Headers'] = 'Content-Type, X-F33-Subida, X-F33-Avance';
    cabeceras['Access-Control-Max-Age'] = '86400';
  }
  return cabeceras;
}

/** Recorta a `maximo` caracteres; cualquier valor que no sea texto se vuelve ''. */
function limitarTexto(valor, maximo = 120) {
  if (typeof valor !== 'string') return '';
  const limpio = valor.trim();
  return limpio.length > maximo ? limpio.slice(0, maximo) : limpio;
}

/**
 * Revisa un JPEG recorriendo sus segmentos hasta SOS, sin copiar el contenido.
 * Devuelve 'ok', 'no_jpeg' (sin magia FF D8 FF), 'exif' (trae APP1 «Exif») o
 * 'danado' (estructura que no se puede recorrer: se rechaza por precaución).
 */
function revisarJpeg(bytes) {
  const largo = bytes.length;
  if (largo < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF) return 'no_jpeg';
  let i = 2;
  while (i < largo) {
    if (bytes[i] !== 0xFF) return 'danado';
    while (i < largo && bytes[i] === 0xFF) i += 1; // bytes de relleno
    const marca = bytes[i];
    i += 1;
    if (marca === 0xDA) return 'ok'; // SOS: empiezan los datos de imagen
    if (marca === 0x01 || (marca >= 0xD0 && marca <= 0xD7)) continue; // sin longitud
    if (marca === undefined || marca === 0x00 || marca === 0xD8 || marca === 0xD9) return 'danado';
    if (i + 2 > largo) return 'danado';
    const tramo = bytes[i] * 256 + bytes[i + 1];
    if (tramo < 2 || i + tramo > largo) return 'danado';
    if (marca === 0xE1 && tramo >= 6 && bytes[i + 2] === 0x45 && bytes[i + 3] === 0x78 &&
        bytes[i + 4] === 0x69 && bytes[i + 5] === 0x66) {
      return 'exif';
    }
    i += tramo;
  }
  return 'danado';
}

// ---- src/lib/access.js ----
/* Verificación del JWT de Cloudflare Access (defensa en profundidad).
 *
 * Cloudflare Access ya filtra en el borde, pero el Worker comprueba el token
 * otra vez. Reglas:
 *   - Solo RS256 y una llave del JWKS del equipo, elegida por `kid`.
 *   - `iss`, `aud`, `exp` y `nbf` se validan con tolerancia de 60 s.
 *   - El correo debe estar en ADMIN_EMAILS (lista separada por comas).
 *   - Si ADMIN_EMAILS falta o está vacío, se deniega TODO.
 *   - Cualquier fallo devuelve {ok:false}: nunca se explica el motivo.
 *
 * El JWKS se guarda en memoria 10 minutos. Si la red falla, se rechaza la
 * petición (no se usa una copia vieja: una llave revocada no debe seguir viva).
 */

const VIDA_CACHE_MS = 10 * 60 * 1000;
const TOLERANCIA_MS = 60 * 1000;
const cacheJWKS = new Map(); // url -> { expira: number, llaves: JWK[] }

function normalizarDominio(valor) {
  if (typeof valor !== 'string') return '';
  return valor.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function decodificarBase64Url(texto) {
  if (typeof texto !== 'string' || !/^[A-Za-z0-9_-]+$/.test(texto)) {
    throw new Error('base64url_invalido');
  }
  const normal = texto.replace(/-/g, '+').replace(/_/g, '/');
  const relleno = normal.length % 4 === 0 ? '' : '='.repeat(4 - (normal.length % 4));
  const binario = atob(normal + relleno);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

function leerJSONBase64Url(texto) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodificarBase64Url(texto)));
}

/** URL del JWKS; lanza si el dominio no está configurado. */
function urlJWKS(teamDomain) {
  const dominio = normalizarDominio(teamDomain);
  if (dominio === '') throw new Error('access_sin_dominio');
  return 'https://' + dominio + '/cdn-cgi/access/certs';
}

async function obtenerLlaves(teamDomain) {
  const url = urlJWKS(teamDomain);
  const ahora = Date.now();
  const guardado = cacheJWKS.get(url);
  if (guardado && guardado.expira > ahora) return guardado.llaves;

  const respuesta = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!respuesta || !respuesta.ok) throw new Error('jwks_no_disponible');
  let datos;
  try {
    datos = await respuesta.json();
  } catch {
    throw new Error('jwks_invalido');
  }
  if (!datos || !Array.isArray(datos.keys)) throw new Error('jwks_invalido');
  const llaves = datos.keys.filter(llave =>
    llave && typeof llave === 'object' &&
    typeof llave.kid === 'string' && llave.kid !== '' &&
    typeof llave.n === 'string' && typeof llave.e === 'string'
  );
  if (llaves.length === 0) throw new Error('jwks_invalido');

  // Solo se cachea una respuesta válida y reciente.
  cacheJWKS.set(url, { expira: ahora + VIDA_CACHE_MS, llaves });
  return llaves;
}

function correosPermitidos(env) {
  const crudo = env ? env.ADMIN_EMAILS : '';
  const texto = Array.isArray(crudo) ? crudo.join(',') : (typeof crudo === 'string' ? crudo : '');
  return new Set(
    texto.split(',').map(correo => correo.trim().toLowerCase()).filter(Boolean)
  );
}

/**
 * Verifica `Cf-Access-Jwt-Assertion`. Devuelve {ok:true, correo} o {ok:false}.
 * No se exponen motivos: el llamador solo necesita saber si pasa o no.
 */
async function verificarAccess(request, env) {
  try {
    const permiso = correosPermitidos(env || {});
    if (permiso.size === 0) return { ok: false };

    const audiencia = env && typeof env.ACCESS_AUD === 'string' ? env.ACCESS_AUD.trim() : '';
    const dominio = normalizarDominio(env && env.ACCESS_TEAM_DOMAIN);
    if (audiencia === '' || dominio === '') return { ok: false };

    const crudo = request && request.headers ? request.headers.get('Cf-Access-Jwt-Assertion') : null;
    if (typeof crudo !== 'string' || crudo.trim() === '') return { ok: false };
    const token = crudo.trim();

    const partes = token.split('.');
    if (partes.length !== 3) return { ok: false };

    let cabecera;
    let carga;
    let firma;
    try {
      cabecera = leerJSONBase64Url(partes[0]);
      carga = leerJSONBase64Url(partes[1]);
      firma = decodificarBase64Url(partes[2]);
    } catch {
      return { ok: false };
    }
    if (!cabecera || cabecera.alg !== 'RS256') return { ok: false };
    if (typeof cabecera.kid !== 'string' || cabecera.kid === '') return { ok: false };
    if (!carga || typeof carga !== 'object' || Array.isArray(carga)) return { ok: false };

    // Tiempos: segundos UNIX. exp debe seguir vigente (60 s de gracia) y nbf
    // no puede estar en el futuro (misma gracia).
    const ahora = Date.now();
    if (typeof carga.exp !== 'number' || !Number.isFinite(carga.exp)) return { ok: false };
    if (carga.exp * 1000 + TOLERANCIA_MS <= ahora) return { ok: false };
    if (carga.nbf !== undefined) {
      if (typeof carga.nbf !== 'number' || !Number.isFinite(carga.nbf)) return { ok: false };
      if (carga.nbf * 1000 > ahora + TOLERANCIA_MS) return { ok: false };
    }

    if (carga.iss !== 'https://' + dominio) return { ok: false };

    const audiencias = Array.isArray(carga.aud) ? carga.aud : [carga.aud];
    if (!audiencias.includes(audiencia)) return { ok: false };

    const correo = typeof carga.email === 'string' ? carga.email.trim().toLowerCase() : '';
    if (correo === '' || !permiso.has(correo)) return { ok: false };

    const llaves = await obtenerLlaves(dominio);
    const llave = llaves.find(candidata => candidata.kid === cabecera.kid);
    if (!llave) return { ok: false };

    let clave;
    try {
      clave = await crypto.subtle.importKey(
        'jwk',
        { kty: llave.kty || 'RSA', n: llave.n, e: llave.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
    } catch {
      return { ok: false };
    }

    const firmado = new TextEncoder().encode(partes[0] + '.' + partes[1]);
    const valida = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', clave, firma, firmado
    );
    if (!valida) return { ok: false };

    return { ok: true, correo };
  } catch {
    // Red caída, JWKS inválido, JSON roto, etc.: se deniega sin detalles.
    return { ok: false };
  }
}

// ---- src/lib/csv.js ----
/* Generación de CSV segura, sin dependencias.
 *
 * Dos riesgos que se atacan aquí:
 *   1. Inyección de fórmulas: una celda que empieza con = + - @ TAB o CR puede
 *      ejecutarse al abrir el archivo en una hoja de cálculo. Se prefija con '
 *      (apóstrofo) para que la hoja la trate como texto.
 *   2. Comillas, comas y saltos de línea: se aplica el escape de RFC 4180
 *      (comillas dobles duplicadas y campo entrecomillado).
 *
 * `columnas` acepta textos ("folio") u objetos {clave, etiqueta}. La etiqueta es
 * el encabezado visible; la clave indica qué propiedad de cada fila se usa.
 */

const PELIGRO_FORMULA = /^[=+\-@\t\r]/;

function etiquetaDe(columna) {
  if (typeof columna === 'string') return columna;
  if (columna && typeof columna === 'object') {
    if (typeof columna.etiqueta === 'string') return columna.etiqueta;
    if (typeof columna.clave === 'string') return columna.clave;
  }
  return '';
}

function claveDe(columna) {
  if (typeof columna === 'string') return columna;
  if (columna && typeof columna === 'object' && typeof columna.clave === 'string') {
    return columna.clave;
  }
  return etiquetaDe(columna);
}

function textoCSV(valor) {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  try {
    return JSON.stringify(valor);
  } catch {
    return '';
  }
}

/** Neutraliza fórmulas antes de escapar. */
function neutralizar(texto) {
  return PELIGRO_FORMULA.test(texto) ? "'" + texto : texto;
}

/** Escapa un campo según RFC 4180. */
function escapar(texto) {
  if (/[",\r\n]/.test(texto)) return '"' + texto.replace(/"/g, '""') + '"';
  return texto;
}

/**
 * Devuelve el CSV completo (texto). `opciones.bom` antepone BOM UTF-8 para que
 * Excel reconozca los acentos; por omisión no se añade.
 */
function aCSV(filas, columnas, opciones = {}) {
  const listaColumnas = Array.isArray(columnas) ? columnas : [];
  const listaFilas = Array.isArray(filas) ? filas : [];
  const lineas = [];

  lineas.push(
    listaColumnas
      .map(columna => escapar(neutralizar(etiquetaDe(columna))))
      .join(',')
  );

  for (const fila of listaFilas) {
    const celdas = listaColumnas.map(columna => {
      const clave = claveDe(columna);
      const valor = fila && typeof fila === 'object' ? fila[clave] : '';
      return escapar(neutralizar(textoCSV(valor)));
    });
    lineas.push(celdas.join(','));
  }

  const bom = opciones && opciones.bom ? '\uFEFF' : '';
  return bom + lineas.join('\r\n') + '\r\n';
}

// ---- src/lib/envio.js ----
/* Funciones puras para leer un envío descifrado y etiquetarlo con el schema.
 *
 * Este archivo se concatena en el dist y NO usa imports: `claveDeVersion` y
 * `descifrar` viven en el mismo ámbito del módulo generado.
 *
 * La PII solo existe aquí, en memoria, después de descifrar. Nunca se registra.
 */

const ESTADOS = [
  'nuevo',
  'contactado',
  'cotizando',
  'ganado',
  'perdido',
  'descartado'
];

function objeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function presente(valor) {
  if (Array.isArray(valor)) return valor.length > 0;
  if (typeof valor === 'string') return valor.trim() !== '';
  return valor === true;
}

/** Traduce un valor de opción a su etiqueta; si no existe, deja el valor crudo. */
function traducirOpcion(campo, valor) {
  const opciones = Array.isArray(campo.opciones) ? campo.opciones : [];
  const encontrada = opciones.find(opcion => opcion && opcion.valor === valor);
  if (encontrada && typeof encontrada.etiqueta === 'string') return encontrada.etiqueta;
  return typeof valor === 'string' ? valor : String(valor);
}

function textoDe(valor) {
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  return '';
}

/** Etiqueta legible de un campo según su tipo. Devuelve '' si está vacío. */
function valorEtiquetado(campo, valor) {
  if (!presente(valor)) return '';

  if (campo.tipo === 'checkbox') {
    if (!Array.isArray(valor)) return textoDe(valor);
    return valor
      .filter(item => item !== null && item !== undefined && item !== '')
      .map(item => traducirOpcion(campo, item))
      .filter(Boolean)
      .join(', ');
  }

  if (campo.tipo === 'select' || campo.tipo === 'radio') {
    return traducirOpcion(campo, valor);
  }

  if (campo.tipo === 'consent') return valor === true ? 'Sí' : '';

  return textoDe(valor);
}

/**
 * Descifra una fila de `submissions` (AAD = folio) y devuelve sus metadatos y
 * respuestas en claro. Lanza si la llave no existe o el cifrado no cuadra; el
 * llamador decide qué responder sin exponer el motivo.
 */
async function abrirFila(env, fila) {
  if (!objeto(fila) || typeof fila.folio !== 'string' || fila.folio === '') {
    throw new Error('fila_invalida');
  }
  const { clave } = await claveDeVersion(env, fila.key_version);
  const blob = await descifrar(
    clave,
    { iv: fila.iv, ciphertext: fila.ciphertext },
    fila.folio
  );
  return {
    folio: fila.folio,
    creado: typeof fila.created_at === 'string' ? fila.created_at : null,
    tipo: typeof fila.tipo === 'string' ? fila.tipo : null,
    estado: typeof fila.status === 'string' ? fila.status : null,
    origen: typeof fila.origen === 'string' ? fila.origen : null,
    cta: typeof fila.cta === 'string' ? fila.cta : null,
    respuestas: objeto(blob) && objeto(blob.respuestas) ? blob.respuestas : {},
    meta: objeto(blob) && objeto(blob.meta) ? blob.meta : {}
  };
}

/**
 * Recorre el schema en orden y devuelve [{seccion, etiqueta, valor}] solo con
 * campos contestados. Los valores de select/radio/checkbox se traducen a la
 * etiqueta que ve la dueña del estudio.
 */
function etiquetar(schema, respuestas) {
  const campos = [];
  const datos = objeto(respuestas) ? respuestas : {};
  const secciones = schema && Array.isArray(schema.secciones) ? schema.secciones : [];

  for (const seccion of secciones) {
    if (!seccion || !Array.isArray(seccion.campos)) continue;
    const titulo = typeof seccion.titulo === 'string' && seccion.titulo !== ''
      ? seccion.titulo
      : (typeof seccion.id === 'string' ? seccion.id : '');

    for (const campo of seccion.campos) {
      if (!campo || typeof campo.id !== 'string') continue;
      if (!Object.prototype.hasOwnProperty.call(datos, campo.id)) continue;
      const valor = valorEtiquetado(campo, datos[campo.id]);
      if (valor === '') continue;
      campos.push({
        seccion: titulo,
        etiqueta: typeof campo.etiqueta === 'string' ? campo.etiqueta : campo.id,
        valor
      });
    }
  }

  return campos;
}

// ---- src/lib/avance.js ----
/* Piezas compartidas por el receptor y el panel para las páginas de avance.
 *
 * Igual que el resto de src/lib, este archivo se concatena en los dos dist y NO
 * usa imports: `claveDeVersion`, `descifrar`, `descifrarBytes` y `aadDe` viven en
 * el mismo ámbito del módulo generado.
 *
 * Aquí no se registra nada ni se devuelven mensajes con datos personales.
 */

const ETAPAS = [
  'Medición',
  'Diseño y aprobación',
  'Fabricación en taller',
  'Instalación',
  'Entrega y revisión'
];

/* Nombres cortos que usa el panel, como en la maqueta aprobada. */
const ETAPAS_CORTAS = ['Medición', 'Diseño', 'Fabricación', 'Instalación', 'Entrega'];

const AVANCE_FOTO_MAX = 700 * 1024;
const AVANCE_FOTOS_MAX_MB_OMISION = 1200;
const AVANCE_FOTOS_POR_AVANCE = 6;
const AVANCE_ENLACE_BASE = 'https://faro33studio.com/avance/#t=';
const AVANCE_WHATSAPP = '526675402559';

function enteroDeAvance(valor) {
  const numero = Number(valor);
  return Number.isInteger(numero) ? numero : null;
}

/** Etapa válida: entero de 0 a 4. */
function etapaValida(valor) {
  const numero = enteroDeAvance(valor);
  return numero !== null && numero >= 0 && numero < ETAPAS.length;
}

/** Porcentaje válido: entero de 0 a 100. */
function porcentajeValido(valor) {
  const numero = enteroDeAvance(valor);
  return numero !== null && numero >= 0 && numero <= 100;
}

/** Estado de una etapa según la etapa actual (0 = primera). */
function estadoEtapa(indice, etapa) {
  if (indice < etapa) return 'ok';
  if (indice === etapa) return 'now';
  return 'next';
}

function base64url(bytes) {
  let binario = '';
  const bloque = 0x8000;
  for (let i = 0; i < bytes.length; i += bloque) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloque));
  }
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Token del cliente: exactamente 32 bytes aleatorios en base64url (43 letras). */
function tokenNuevo() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Formato estricto del token; no comprueba si existe. */
function tokenFormatoValido(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** AAD de una fila: tabla + id, como exige el diseño. */
function aadDe(tabla, id) {
  const numero = enteroDeAvance(id);
  if (typeof tabla !== 'string' || tabla === '' || numero === null || numero < 1) {
    throw new Error('aad_invalido');
  }
  return tabla + ':' + numero;
}

/** Enlace completo. El token va en el fragmento: nunca se envía al servidor. */
function enlaceAvance(token) {
  if (!tokenFormatoValido(token)) throw new Error('token_invalido');
  return AVANCE_ENLACE_BASE + token;
}

/** Comparación en tiempo constante de dos cadenas. */
function igualConstante(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diferencia = 0;
  for (let i = 0; i < a.length; i += 1) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferencia === 0;
}

/** Fecha YYYY-MM-DD real (rechaza 2026-02-31). */
function esFechaISO(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [anio, mes, dia] = valor.split('-').map(Number);
  if (anio < 2000 || anio > 2100 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 &&
    fecha.getUTCDate() === dia;
}

/** Fecha de hoy en Culiacán (America/Mazatlan), no en UTC. */
function fechaHoyISO() {
  const ahora = new Date();
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mazatlan',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(ahora);
    const valor = {};
    for (const parte of partes) {
      if (parte.type === 'year' || parte.type === 'month' || parte.type === 'day') {
        valor[parte.type] = parte.value;
      }
    }
    if (valor.year && valor.month && valor.day) {
      return valor.year + '-' + valor.month + '-' + valor.day;
    }
  } catch {
    // Sin Intl se usa la fecha UTC; es solo el valor por omisión de un campo.
  }
  return ahora.toISOString().slice(0, 10);
}

/** Teléfono de avance: solo dígitos (máximo 20, sin inventar prefijos). */
function soloDigitos(valor, maximo = 20) {
  if (typeof valor !== 'string' && typeof valor !== 'number') return '';
  return String(valor).replace(/\D/g, '').slice(0, maximo);
}

/** Número para wa.me: si son 10 dígitos se asume México (52). */
function telefonoWhatsApp(telefono) {
  const digitos = soloDigitos(telefono, 20);
  if (digitos === '') return '';
  if (digitos.length === 10) return '52' + digitos;
  return digitos;
}

/** Descifra el JSON de un proyecto. Lanza si la llave o el AAD no cuadran. */
async function abrirProyecto(entorno, fila) {
  if (!fila || typeof fila !== 'object') throw new Error('proyecto_invalido');
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  const datos = await descifrar(
    clave,
    { iv: fila.datos_iv, ciphertext: fila.datos_cifrado },
    aadDe('proyectos', fila.id)
  );
  if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) {
    throw new Error('proyecto_invalido');
  }
  return datos;
}

/** Recupera el token en claro de un proyecto (solo para el panel). */
async function tokenDeProyecto(entorno, fila) {
  if (!fila || typeof fila !== 'object') throw new Error('proyecto_invalido');
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  const abierto = await descifrar(
    clave,
    { iv: fila.token_iv, ciphertext: fila.token_cifrado },
    aadDe('proyectos', fila.id)
  );
  if (!abierto || !tokenFormatoValido(abierto.token)) throw new Error('token_invalido');
  return abierto.token;
}

/** Descifra el JSON de un avance. */
async function abrirAvance(entorno, fila) {
  if (!fila || typeof fila !== 'object') throw new Error('avance_invalido');
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrar(
    clave,
    { iv: fila.datos_iv, ciphertext: fila.datos_cifrado },
    aadDe('avances', fila.id)
  );
}

/** Descifra una foto de avance. D1 puede dar el BLOB como números o ArrayBuffer. */
async function abrirFotoAvance(entorno, fila) {
  if (!fila || typeof fila !== 'object') throw new Error('foto_invalida');
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrarBytes(
    clave,
    { iv: fila.iv, datos: fila.datos },
    aadDe('avance_fotos', fila.id)
  );
}

/**
 * Construye las 5 etapas con estado ok|now|next y fecha opcional.
 * `fechas` es un arreglo de 5 valores YYYY-MM-DD o null.
 */
function etapasPublicas(etapa, fechas) {
  const lista = Array.isArray(fechas) ? fechas : [];
  return ETAPAS.map((nombre, indice) => {
    const estado = estadoEtapa(indice, etapa);
    const fecha = typeof lista[indice] === 'string' && esFechaISO(lista[indice])
      ? lista[indice]
      : null;
    return { nombre, estado, fecha };
  });
}

const PROPUESTA_MAX_PAGINAS = 40;
const PROPUESTA_PAGINA_MAX = 600 * 1024;

function numeroPaginaPropuesta(valor) {
  if (!/^[1-9][0-9]?$/.test(String(valor || ''))) return null;
  const n = Number(valor);
  return n <= PROPUESTA_MAX_PAGINAS ? n : null;
}

function esSinTablaPropuesta(error) {
  return /no such table:\s*(main\.)?propuesta_paginas\b/i.test(String(error && error.message));
}

function resumenPropuesta(datos, paginas) {
  const propuesta = datos.propuesta || {};
  return {
    titulo: limitarTexto(propuesta.titulo, 80),
    subtitulo: limitarTexto(propuesta.subtitulo, 120),
    fecha: limitarTexto(propuesta.fecha, 30),
    paginas
  };
}

async function abrirPaginaPropuesta(entorno, fila) {
  if (fila.tipo !== 'image/jpeg' && fila.tipo !== 'image/webp') {
    throw new Error('tipo_propuesta');
  }
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrarBytes(clave, { iv: fila.iv, datos: fila.datos },
    aadDe('propuesta_paginas', fila.id));
}

const PROYECTO_HERO_MAX = 900 * 1024;

function esSinTablaHero(error) {
  return /no such table:\s*(main\.)?proyecto_hero\b/i.test(String(error && error.message));
}

/** Descifra la foto de portada de un proyecto (AAD proyecto_hero:<proyecto_id>). */
async function abrirHeroProyecto(entorno, fila) {
  if (fila.tipo !== 'image/jpeg' && fila.tipo !== 'image/webp') {
    throw new Error('tipo_hero');
  }
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrarBytes(clave, { iv: fila.iv, datos: fila.datos },
    aadDe('proyecto_hero', fila.proyecto_id));
}

// ---- schema embebido (mismo que cuestionario/schema.json) ----
const SCHEMA = {"id":"cuestionario-proyecto","version":1,"titulo":"Cuéntanos de tu proyecto","intro":"Responde lo que sepas; lo demás lo definimos juntos en la primera visita. Tarda unos 6 minutos y las preguntas de diseño son opcionales.","secciones":[{"id":"tipo","titulo":"Tu proyecto","campos":[{"id":"tipo","tipo":"radio","etiqueta":"¿Qué tipo de proyecto es?","requerido":true,"opciones":[{"valor":"residencial","etiqueta":"Residencial","ayuda":"Casa o departamento"},{"valor":"comercial","etiqueta":"Comercial","ayuda":"Restaurante, tienda, clínica, hotel…"},{"valor":"oficinas","etiqueta":"Oficinas","ayuda":"Oficinas corporativas o de equipo"}]}]},{"id":"contacto","titulo":"Cómo contactarte","mostrarSi":{"campo":"tipo","presente":true},"campos":[{"id":"nombre","tipo":"text","etiqueta":"Tu nombre","requerido":true,"max":80,"autocompletar":"name"},{"id":"telefono","tipo":"tel","etiqueta":"Teléfono / WhatsApp","requerido":true,"max":20,"autocompletar":"tel","ayuda":"10 dígitos"},{"id":"correo","tipo":"email","etiqueta":"Correo (opcional)","requerido":false,"max":120,"autocompletar":"email"},{"id":"ciudad","tipo":"text","etiqueta":"Ciudad del proyecto","requerido":true,"max":80,"valorInicial":"Culiacán"},{"id":"contacto_preferido","tipo":"radio","etiqueta":"¿Cómo prefieres que te contactemos?","requerido":true,"opciones":[{"valor":"whatsapp","etiqueta":"WhatsApp"},{"valor":"llamada","etiqueta":"Llamada"},{"valor":"correo","etiqueta":"Correo"}]}]},{"id":"proyecto","titulo":"Sobre el espacio","mostrarSi":{"campo":"tipo","presente":true},"campos":[{"id":"situacion","tipo":"radio","etiqueta":"¿En qué etapa está el inmueble?","requerido":true,"opciones":[{"valor":"obra_nueva","etiqueta":"Obra nueva o en construcción"},{"valor":"obra_gris","etiqueta":"Construido, sin acabados"},{"valor":"remodelacion","etiqueta":"Remodelación de un espacio en uso"}]},{"id":"m2","tipo":"select","etiqueta":"Superficie aproximada","requerido":true,"opciones":[{"valor":"menos_50","etiqueta":"Menos de 50 m²"},{"valor":"50_100","etiqueta":"50 a 100 m²"},{"valor":"100_150","etiqueta":"100 a 150 m²"},{"valor":"150_250","etiqueta":"150 a 250 m²"},{"valor":"250_500","etiqueta":"250 a 500 m²"},{"valor":"mas_500","etiqueta":"Más de 500 m²"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"alcance","tipo":"checkbox","etiqueta":"¿Qué necesitas?","requerido":true,"opciones":[{"valor":"diseno_planos","etiqueta":"Diseño y planos"},{"valor":"obra_acabados","etiqueta":"Obra y acabados"},{"valor":"carpinteria","etiqueta":"Carpintería a medida"},{"valor":"mobiliario","etiqueta":"Mobiliario y decoración"},{"valor":"iluminacion","etiqueta":"Iluminación"},{"valor":"cortinas","etiqueta":"Cortinas"},{"valor":"llave_en_mano","etiqueta":"Todo, llave en mano"}]},{"id":"plazo","tipo":"radio","etiqueta":"¿Cuándo te gustaría empezar?","requerido":true,"opciones":[{"valor":"ya","etiqueta":"Lo antes posible"},{"valor":"1_3_meses","etiqueta":"En 1 a 3 meses"},{"valor":"3_6_meses","etiqueta":"En 3 a 6 meses"},{"valor":"explorando","etiqueta":"Solo estoy explorando"}]},{"id":"inversion","tipo":"select","etiqueta":"Inversión aproximada (con IVA)","requerido":false,"ayuda":"Es solo para orientarnos; cada proyecto se cotiza sobre su levantamiento.","opciones":[{"valor":"menos_250k","etiqueta":"Menos de $250 mil"},{"valor":"250k_700k","etiqueta":"$250 mil a $700 mil"},{"valor":"700k_1_5m","etiqueta":"$700 mil a $1.5 millones"},{"valor":"1_5m_3_5m","etiqueta":"$1.5 a $3.5 millones"},{"valor":"mas_3_5m","etiqueta":"Más de $3.5 millones"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]}]},{"id":"diseno","titulo":"Tu estilo","descripcion":"Opcional, pero nos ayuda mucho a proponerte algo que sí te represente. Si no sabes, déjalo en blanco.","mostrarSi":{"campo":"tipo","presente":true},"campos":[{"id":"d_ambiente","tipo":"checkbox","etiqueta":"¿Cómo quieres que se sienta el espacio? (elige hasta 3)","requerido":false,"opciones":[{"valor":"calido","etiqueta":"Cálido"},{"valor":"sereno","etiqueta":"Sereno"},{"valor":"elegante","etiqueta":"Elegante"},{"valor":"atrevido","etiqueta":"Atrevido"},{"valor":"minimalista","etiqueta":"Minimalista"},{"valor":"acogedor","etiqueta":"Acogedor"},{"valor":"luminoso","etiqueta":"Luminoso"},{"valor":"sobrio","etiqueta":"Sobrio"}],"maxSeleccion":3},{"id":"d_paleta","tipo":"checkbox","etiqueta":"Paleta de colores que te atrae","requerido":false,"opciones":[{"valor":"neutros_claros","etiqueta":"Neutros claros (blancos, beige, arena)"},{"valor":"tierra","etiqueta":"Tonos tierra (café, terracota, oliva)"},{"valor":"oscuros","etiqueta":"Oscuros con contraste (negro, grafito, azul profundo)"},{"valor":"color_vibrante","etiqueta":"Color vibrante en acentos"},{"valor":"blanco_madera","etiqueta":"Blanco con madera"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"d_materiales","tipo":"checkbox","etiqueta":"Materiales que te gustan","requerido":false,"opciones":[{"valor":"madera","etiqueta":"Madera"},{"valor":"piedra_marmol","etiqueta":"Piedra o mármol"},{"valor":"concreto","etiqueta":"Concreto o microcemento"},{"valor":"metal","etiqueta":"Metal (latón, negro)"},{"valor":"vidrio_espejo","etiqueta":"Vidrio y espejos"},{"valor":"textiles","etiqueta":"Textiles y tapices"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"d_luz","tipo":"radio","etiqueta":"Iluminación que prefieres","requerido":false,"opciones":[{"valor":"calida_tenue","etiqueta":"Cálida y tenue"},{"valor":"neutra_clara","etiqueta":"Neutra y clara"},{"valor":"mixta_regulable","etiqueta":"Mixta, con regulación (dimmer)"},{"valor":"acentos_led","etiqueta":"Con acentos LED en muebles y muros"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"d_prioridad","tipo":"radio","etiqueta":"Lo que más pesa en tu decisión","requerido":false,"opciones":[{"valor":"estetica","etiqueta":"Que se vea espectacular"},{"valor":"funcionalidad","etiqueta":"Que funcione perfecto"},{"valor":"durabilidad","etiqueta":"Que dure muchos años"},{"valor":"rapidez","etiqueta":"Que quede pronto"},{"valor":"costo","etiqueta":"Cuidar el presupuesto"}]},{"id":"d_smart","tipo":"radio","etiqueta":"¿Te interesa automatizar luces y cortinas?","requerido":false,"opciones":[{"valor":"si","etiqueta":"Sí"},{"valor":"quizas","etiqueta":"Quizás más adelante"},{"valor":"no","etiqueta":"No"}]},{"id":"d_evitar","tipo":"textarea","etiqueta":"¿Qué NO te gusta o quieres evitar?","requerido":false,"max":300,"ayuda":"Colores, materiales, formas, estilos…"},{"id":"d_decide","tipo":"radio","etiqueta":"¿Quién toma la decisión final?","requerido":false,"opciones":[{"valor":"yo","etiqueta":"Yo"},{"valor":"pareja_familia","etiqueta":"En pareja o familia"},{"valor":"socios","etiqueta":"Socios o comité"}]}]},{"id":"residencial","titulo":"Tu casa o departamento","mostrarSi":{"campo":"tipo","igual":"residencial"},"campos":[{"id":"res_inmueble","tipo":"radio","etiqueta":"¿Qué tipo de inmueble es?","requerido":true,"opciones":[{"valor":"casa","etiqueta":"Casa"},{"valor":"departamento","etiqueta":"Departamento"},{"valor":"casa_fraccionamiento","etiqueta":"Casa en fraccionamiento privado"},{"valor":"otro","etiqueta":"Otro"}]},{"id":"res_espacios","tipo":"checkbox","etiqueta":"¿Qué espacios quieres trabajar?","requerido":true,"opciones":[{"valor":"sala","etiqueta":"Sala"},{"valor":"comedor","etiqueta":"Comedor"},{"valor":"cocina","etiqueta":"Cocina"},{"valor":"recamara_principal","etiqueta":"Recámara principal"},{"valor":"recamaras","etiqueta":"Otras recámaras"},{"valor":"banos","etiqueta":"Baños"},{"valor":"tv","etiqueta":"Cuarto o muro de TV"},{"valor":"estudio","etiqueta":"Estudio / oficina en casa"},{"valor":"terraza","etiqueta":"Terraza o jardín"},{"valor":"todo","etiqueta":"Toda la casa"}]},{"id":"res_ocupantes","tipo":"select","etiqueta":"¿Cuántas personas viven ahí?","requerido":true,"opciones":[{"valor":"1_2","etiqueta":"1 a 2"},{"valor":"3_4","etiqueta":"3 a 4"},{"valor":"5_mas","etiqueta":"5 o más"}]},{"id":"res_hogar","tipo":"checkbox","etiqueta":"En casa hay…","requerido":false,"opciones":[{"valor":"ninos","etiqueta":"Niños"},{"valor":"adultos_mayores","etiqueta":"Adultos mayores"},{"valor":"mascotas","etiqueta":"Mascotas"}]},{"id":"res_estilo","tipo":"checkbox","etiqueta":"¿Qué estilo te atrae?","requerido":false,"opciones":[{"valor":"contemporaneo","etiqueta":"Contemporáneo"},{"valor":"minimalista","etiqueta":"Minimalista"},{"valor":"calido","etiqueta":"Cálido y orgánico"},{"valor":"clasico","etiqueta":"Clásico"},{"valor":"rustico","etiqueta":"Rústico"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"res_ocupada","tipo":"radio","etiqueta":"Durante la obra, la casa estará…","requerido":true,"mostrarSi":{"campo":"situacion","igual":"remodelacion"},"opciones":[{"valor":"habitada","etiqueta":"Habitada"},{"valor":"desocupada","etiqueta":"Desocupada"}]},{"id":"res_muebles","tipo":"radio","etiqueta":"¿Reutilizarías muebles que ya tienes?","requerido":false,"opciones":[{"valor":"mucho","etiqueta":"Sí, la mayoría"},{"valor":"algo","etiqueta":"Algunos"},{"valor":"nada","etiqueta":"Casi ninguno"}]},{"id":"res_vida","tipo":"checkbox","etiqueta":"Lo que más haces en casa","requerido":false,"opciones":[{"valor":"recibir","etiqueta":"Recibir invitados"},{"valor":"cocinar","etiqueta":"Cocinar"},{"valor":"home_office","etiqueta":"Trabajar desde casa"},{"valor":"cine","etiqueta":"Ver TV o cine"},{"valor":"ninos","etiqueta":"Que jueguen los niños"},{"valor":"ejercicio","etiqueta":"Ejercicio o yoga"},{"valor":"jardin","etiqueta":"Estar en terraza o jardín"},{"valor":"descanso","etiqueta":"Descansar y leer"}]},{"id":"res_almacenaje","tipo":"radio","etiqueta":"¿Cuánto espacio de guardado necesitas?","requerido":false,"opciones":[{"valor":"mucho","etiqueta":"Mucho (closets, alacenas, bodega)"},{"valor":"moderado","etiqueta":"Moderado"},{"valor":"poco","etiqueta":"Poco, prefiero lo minimalista"}]},{"id":"res_cocina_tipo","tipo":"radio","etiqueta":"Tu cocina ideal","requerido":false,"opciones":[{"valor":"isla","etiqueta":"Abierta, con isla"},{"valor":"semiabierta","etiqueta":"Semiabierta"},{"valor":"cerrada","etiqueta":"Cerrada"},{"valor":"no_se","etiqueta":"Aún no lo sé"}],"mostrarSi":{"campo":"res_espacios","contiene":"cocina"}},{"id":"res_cocina_uso","tipo":"radio","etiqueta":"¿Qué tanto cocinas?","requerido":false,"opciones":[{"valor":"intenso","etiqueta":"A diario y con ganas"},{"valor":"ligero","etiqueta":"A diario, cosas sencillas"},{"valor":"ocasional","etiqueta":"Ocasionalmente"}],"mostrarSi":{"campo":"res_espacios","contiene":"cocina"}},{"id":"res_recamara","tipo":"checkbox","etiqueta":"En la recámara principal te gustaría…","requerido":false,"opciones":[{"valor":"vestidor","etiqueta":"Vestidor"},{"valor":"closet_medida","etiqueta":"Closet a la medida"},{"valor":"bano_suite","etiqueta":"Baño en suite"},{"valor":"cabecera","etiqueta":"Cabecera de diseño"},{"valor":"escritorio","etiqueta":"Escritorio"}],"mostrarSi":{"campo":"res_espacios","contiene":"recamara_principal"}},{"id":"res_tv_tamano","tipo":"radio","etiqueta":"Tu pantalla de TV","requerido":false,"opciones":[{"valor":"55_65","etiqueta":"55 a 65 pulgadas"},{"valor":"75_mas","etiqueta":"75 pulgadas o más"},{"valor":"proyector","etiqueta":"Proyector"},{"valor":"no_se","etiqueta":"Aún no lo sé"}],"mostrarSi":{"campo":"res_espacios","contiene":"tv"}},{"id":"res_tv_extras","tipo":"checkbox","etiqueta":"En el muro de TV te interesa…","requerido":false,"opciones":[{"valor":"led","etiqueta":"Luz LED"},{"valor":"torres","etiqueta":"Torres con repisas"},{"valor":"cables","etiqueta":"Ocultar cables"},{"valor":"panel_flotante","etiqueta":"Panel flotante"},{"valor":"sonido","etiqueta":"Barra de sonido integrada"}],"mostrarSi":{"campo":"res_espacios","contiene":"tv"}}]},{"id":"comercial","titulo":"Tu negocio","mostrarSi":{"campo":"tipo","igual":"comercial"},"campos":[{"id":"com_giro","tipo":"select","etiqueta":"¿Qué tipo de negocio es?","requerido":true,"opciones":[{"valor":"restaurante","etiqueta":"Restaurante, cafetería o bar"},{"valor":"retail","etiqueta":"Tienda o showroom"},{"valor":"belleza","etiqueta":"Salón, spa o estética"},{"valor":"salud","etiqueta":"Clínica o consultorio"},{"valor":"hospedaje","etiqueta":"Hotel u hospedaje"},{"valor":"gimnasio","etiqueta":"Gimnasio o estudio"},{"valor":"otro","etiqueta":"Otro"}]},{"id":"com_giro_otro","tipo":"text","etiqueta":"Cuéntanos qué giro es","requerido":true,"max":80,"mostrarSi":{"campo":"com_giro","igual":"otro"}},{"id":"com_aforo","tipo":"select","etiqueta":"Personas a la vez en el espacio (aprox.)","requerido":true,"opciones":[{"valor":"menos_20","etiqueta":"Menos de 20"},{"valor":"20_50","etiqueta":"20 a 50"},{"valor":"50_100","etiqueta":"50 a 100"},{"valor":"mas_100","etiqueta":"Más de 100"}]},{"id":"com_marca","tipo":"radio","etiqueta":"¿Tienes identidad de marca?","requerido":true,"opciones":[{"valor":"manual","etiqueta":"Sí, logotipo y manual de marca"},{"valor":"logo","etiqueta":"Tengo logotipo, sin manual"},{"valor":"ninguna","etiqueta":"Todavía no"}]},{"id":"com_apertura","tipo":"radio","etiqueta":"¿Para cuándo necesitas abrir?","requerido":true,"opciones":[{"valor":"menos_3_meses","etiqueta":"En menos de 3 meses"},{"valor":"3_6_meses","etiqueta":"En 3 a 6 meses"},{"valor":"mas_6_meses","etiqueta":"En más de 6 meses"},{"valor":"ya_opera","etiqueta":"Ya opera, es renovación"}]},{"id":"com_cierre","tipo":"radio","etiqueta":"Durante la obra, el negocio…","requerido":true,"mostrarSi":{"campo":"com_apertura","igual":"ya_opera"},"opciones":[{"valor":"cierra","etiqueta":"Puede cerrar"},{"valor":"parcial","etiqueta":"Debe seguir abierto en parte"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"com_permisos","tipo":"radio","etiqueta":"Licencias y permisos del local","requerido":false,"opciones":[{"valor":"listos","etiqueta":"Listos"},{"valor":"tramite","etiqueta":"En trámite"},{"valor":"pendientes","etiqueta":"Aún no los inicio"},{"valor":"no_se","etiqueta":"No sé"}]},{"id":"com_sucursales","tipo":"radio","etiqueta":"¿Será una sola sucursal?","requerido":false,"opciones":[{"valor":"unica","etiqueta":"Sí, única"},{"valor":"varias","etiqueta":"Es la primera de varias"}]},{"id":"com_experiencia","tipo":"checkbox","etiqueta":"¿Qué debe sentir tu cliente al entrar?","requerido":false,"opciones":[{"valor":"rapidez","etiqueta":"Rapidez y orden"},{"valor":"intimidad","etiqueta":"Intimidad"},{"valor":"premium","etiqueta":"Algo premium"},{"valor":"familiar","etiqueta":"Ambiente familiar"},{"valor":"creativo","etiqueta":"Creatividad"},{"valor":"fotos","etiqueta":"Que sea 'fotografiable' para redes"}]},{"id":"com_cliente","tipo":"checkbox","etiqueta":"¿Quién es tu cliente principal?","requerido":false,"opciones":[{"valor":"familias","etiqueta":"Familias"},{"valor":"jovenes","etiqueta":"Jóvenes"},{"valor":"ejecutivos","etiqueta":"Ejecutivos"},{"valor":"turistas","etiqueta":"Turistas"},{"valor":"alto_ingreso","etiqueta":"Clientes de alto ingreso"}]},{"id":"com_zonas","tipo":"checkbox","etiqueta":"Zonas que necesita el espacio","requerido":false,"opciones":[{"valor":"recepcion","etiqueta":"Recepción o mostrador"},{"valor":"barra","etiqueta":"Barra"},{"valor":"cocina_vista","etiqueta":"Cocina a la vista"},{"valor":"mesas","etiqueta":"Zona de mesas"},{"valor":"vitrinas","etiqueta":"Vitrinas o exhibición"},{"valor":"cabinas","etiqueta":"Cabinas o probadores"},{"valor":"espera","etiqueta":"Sala de espera"},{"valor":"fachada","etiqueta":"Fachada y rótulo"}]},{"id":"com_mobiliario","tipo":"radio","etiqueta":"Mobiliario","requerido":false,"opciones":[{"valor":"medida","etiqueta":"A la medida"},{"valor":"comprado","etiqueta":"Comprado"},{"valor":"mixto","etiqueta":"Mezcla de ambos"}]}]},{"id":"oficinas","titulo":"Tus oficinas","mostrarSi":{"campo":"tipo","igual":"oficinas"},"campos":[{"id":"ofi_personas","tipo":"select","etiqueta":"¿Cuántas personas trabajarán ahí?","requerido":true,"opciones":[{"valor":"1_10","etiqueta":"1 a 10"},{"valor":"11_25","etiqueta":"11 a 25"},{"valor":"26_60","etiqueta":"26 a 60"},{"valor":"mas_60","etiqueta":"Más de 60"}]},{"id":"ofi_modelo","tipo":"radio","etiqueta":"¿Cómo trabaja el equipo?","requerido":true,"opciones":[{"valor":"fijos","etiqueta":"Puestos fijos, presencial"},{"valor":"hibrido","etiqueta":"Híbrido, escritorios compartidos"},{"valor":"mixto","etiqueta":"Mixto"}]},{"id":"ofi_espacios","tipo":"checkbox","etiqueta":"¿Qué áreas necesitas?","requerido":true,"opciones":[{"valor":"recepcion","etiqueta":"Recepción y sala de espera"},{"valor":"juntas","etiqueta":"Salas de juntas"},{"valor":"privados","etiqueta":"Oficinas privadas"},{"valor":"operativa","etiqueta":"Área operativa abierta"},{"valor":"cocineta","etiqueta":"Cocineta o comedor"},{"valor":"descanso","etiqueta":"Área de descanso"},{"valor":"capacitacion","etiqueta":"Sala de capacitación"},{"valor":"rack","etiqueta":"Cuarto de servidores o rack"},{"valor":"archivo","etiqueta":"Archivo o bodega"}]},{"id":"ofi_acustica","tipo":"radio","etiqueta":"¿Qué tan importante es el control del ruido?","requerido":false,"opciones":[{"valor":"mucho","etiqueta":"Muy importante"},{"valor":"moderada","etiqueta":"Moderada"},{"valor":"poco","etiqueta":"Poco"}]},{"id":"ofi_cableado","tipo":"radio","etiqueta":"Cableado de datos y eléctrico","requerido":false,"opciones":[{"valor":"existe","etiqueta":"Ya existe"},{"valor":"nuevo","etiqueta":"Hay que hacerlo nuevo"},{"valor":"no_se","etiqueta":"No sé"}]},{"id":"ofi_inmueble","tipo":"radio","etiqueta":"El espacio es…","requerido":true,"opciones":[{"valor":"propio","etiqueta":"Propio"},{"valor":"rentado","etiqueta":"Rentado"}]},{"id":"ofi_horario","tipo":"radio","etiqueta":"Horario para trabajar en obra","requerido":false,"opciones":[{"valor":"libre","etiqueta":"Podemos entrar de noche o fines de semana"},{"valor":"oficina","etiqueta":"Solo en horario de oficina"},{"valor":"no_se","etiqueta":"Aún no lo sé"}]},{"id":"ofi_cultura","tipo":"radio","etiqueta":"Cultura de la empresa","requerido":false,"opciones":[{"valor":"formal","etiqueta":"Formal y corporativa"},{"valor":"creativa","etiqueta":"Creativa y dinámica"},{"valor":"relajada","etiqueta":"Relajada"},{"valor":"mixta","etiqueta":"Mixta"}]},{"id":"ofi_marca_color","tipo":"radio","etiqueta":"Colores de la marca en la oficina","requerido":false,"opciones":[{"valor":"visibles","etiqueta":"Bien visibles"},{"valor":"sutil","etiqueta":"De forma sutil"},{"valor":"no","etiqueta":"No los usaría"}]},{"id":"ofi_privacidad","tipo":"radio","etiqueta":"Distribución","requerido":false,"opciones":[{"valor":"abierta","etiqueta":"Abierta"},{"valor":"mixta","etiqueta":"Mixta"},{"valor":"privada","etiqueta":"Mayormente privada"}]},{"id":"ofi_visitas","tipo":"radio","etiqueta":"¿Reciben clientes en la oficina?","requerido":false,"opciones":[{"valor":"frecuente","etiqueta":"Con frecuencia"},{"valor":"ocasional","etiqueta":"Ocasionalmente"},{"valor":"casi_nunca","etiqueta":"Casi nunca"}]}]},{"id":"cierre","titulo":"Para terminar","mostrarSi":{"campo":"tipo","presente":true},"campos":[{"id":"referencias","tipo":"textarea","etiqueta":"Enlaces de referencia (Pinterest, Instagram…)","requerido":false,"max":500,"ayuda":"Enlaces que te gusten. Las fotos las puedes anexar abajo."},{"id":"comentarios","tipo":"textarea","etiqueta":"¿Algo más que debamos saber?","requerido":false,"max":800},{"id":"origen","tipo":"select","etiqueta":"¿Cómo nos conociste?","requerido":false,"opciones":[{"valor":"instagram","etiqueta":"Instagram"},{"valor":"facebook","etiqueta":"Facebook o anuncio"},{"valor":"google","etiqueta":"Google"},{"valor":"recomendacion","etiqueta":"Recomendación"},{"valor":"ya_conocia","etiqueta":"Ya los conocía"},{"valor":"otro","etiqueta":"Otro"}]},{"id":"consentimiento","tipo":"consent","etiqueta":"He leído el Aviso de privacidad y acepto que Faro 33 Studio use mis datos para contactarme sobre mi proyecto.","enlace":{"texto":"Aviso de privacidad","href":"/aviso-de-privacidad/"},"requerido":true}]}]};

// ---- src/admin-ui.js ----
/* HTML del panel de administración, con CSS y JS embebidos.
 *
 * Reglas que no se deben romper:
 *   - Sin recursos externos: todo vive en esta cadena.
 *   - Todo dato dinámico se pinta con textContent; nunca se interpreta HTML.
 *   - Móvil primero: a 390 px la tabla se convierte en tarjetas sin scroll lateral.
 *   - Objetivos táctiles de 44 px como mínimo y contraste AA.
 *
 * El HTML se construye con una plantilla para que sea fácil de leer; dentro del
 * script embebido no se usan plantillas ni comillas invertidas.
 */

const HTML_ADMIN = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Faro 33 · Envíos</title>
<style>
  :root {
    --navy: #13305C;
    --navy-2: #0E2547;
    --crema: #FBF8F2;
    --crema-2: #F4EFE5;
    --blanco: #ffffff;
    --texto: #1B1612;
    --tenue: #54493A;
    --linea: #C9BCA1;
    --rojo: #8c1d18;
    --verde: #1f5c3a;
    --foco: #0b5cad;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; max-width: 100%; overflow-x: hidden; }
  body {
    background: var(--crema);
    color: var(--texto);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 16px;
    line-height: 1.45;
  }
  h1, h2, h3, h4 {
    color: var(--navy);
    line-height: 1.2;
    margin: 0 0 .5rem;
    font-family: "Bodoni Moda", "Bodoni 72", "Bodoni MT", Didot, Georgia, serif;
    font-weight: 400;
  }
  h1 { font-size: 1.45rem; letter-spacing: .01em; }
  h2 { font-size: 1.15rem; }
  h3 { font-size: 1.05rem; margin-top: 1.1rem; }
  p { margin: .4rem 0; }
  a { color: var(--navy); }
  .cabecera {
    background: var(--navy);
    color: var(--crema);
    padding: 1rem 1rem .85rem;
  }
  .cabecera h1 { color: var(--crema); margin: 0; }
  .cabecera .sub { color: #e8dfca; margin: .25rem 0 0; font-size: .92rem; }
  .aviso {
    position: sticky;
    top: 0;
    z-index: 20;
    background: #fbe9c8;
    color: #5a3a00;
    border-bottom: 2px solid #b07a12;
    padding: .7rem 1rem;
    font-weight: 700;
    text-align: center;
    font-size: .95rem;
  }
  .contenedor { max-width: 1100px; margin: 0 auto; padding: 1rem; }
  .panel {
    background: var(--blanco);
    border: 1px solid var(--linea);
    border-radius: 14px;
    padding: 1rem;
    margin-bottom: 1rem;
    box-shadow: 0 1px 2px rgba(16, 38, 61, .08);
  }
  .filtros {
    display: grid;
    grid-template-columns: 1fr;
    gap: .75rem;
  }
  .filtros label, .detalle-estado label, .detalle-borrar label {
    display: block;
    font-weight: 700;
    color: var(--navy);
    font-size: .92rem;
  }
  input, select, button {
    font: inherit;
    min-height: 44px;
    border-radius: 10px;
  }
  input, select {
    width: 100%;
    margin-top: .25rem;
    padding: .55rem .65rem;
    border: 1px solid #7b8794;
    background: #fffefb;
    color: var(--texto);
  }
  button {
    border: 1px solid var(--navy);
    background: var(--navy);
    color: #fffdf7;
    padding: .6rem 1rem;
    font-weight: 700;
    cursor: pointer;
  }
  button:hover { background: var(--navy-2); }
  button:focus-visible, input:focus-visible, select:focus-visible {
    outline: 3px solid var(--foco);
    outline-offset: 2px;
  }
  button:disabled { opacity: .5; cursor: not-allowed; }
  button.secundario {
    background: transparent;
    color: var(--navy);
    border: 2px solid var(--navy);
  }
  button.secundario:hover { background: var(--crema-2); }
  button.peligro { background: var(--rojo); border-color: var(--rojo); }
  button.peligro:hover { background: #6d1511; }
  .acciones {
    display: flex;
    flex-wrap: wrap;
    gap: .75rem;
    align-items: center;
    margin-top: 1rem;
  }
  .resumen { color: var(--tenue); font-size: .92rem; }
  .tabla-envoltura { width: 100%; overflow-x: hidden; }
  table.tabla {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .tabla th, .tabla td {
    text-align: left;
    padding: .65rem .5rem;
    border-bottom: 1px solid var(--crema-2);
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  .tabla th {
    background: var(--navy);
    color: var(--crema);
    font-size: .85rem;
    text-transform: uppercase;
    letter-spacing: .04em;
  }
  .tabla tbody tr { cursor: pointer; }
  .tabla tbody tr:hover, .tabla tbody tr:focus {
    background: #fdf7e8;
    outline: 2px solid var(--navy);
    outline-offset: -2px;
  }
  .folio { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 700; }
  .chip {
    display: inline-block;
    border: 1px solid var(--navy);
    border-radius: 999px;
    padding: .1rem .55rem;
    font-size: .82rem;
    background: var(--crema-2);
    color: var(--navy);
    white-space: nowrap;
  }
  .paginacion {
    display: flex;
    flex-wrap: wrap;
    gap: .75rem;
    align-items: center;
    justify-content: space-between;
    margin-top: 1rem;
  }
  .paginacion span { color: var(--tenue); }
  .vacio { color: var(--tenue); padding: .75rem 0; }
  .cargando { color: var(--tenue); padding: .5rem 0; }
  dialog {
    width: min(720px, calc(100% - 1.5rem));
    max-height: calc(100% - 2rem);
    overflow-y: auto;
    border: 1px solid var(--linea);
    border-radius: 16px;
    padding: 1rem;
    background: var(--blanco);
    color: var(--texto);
  }
  dialog::backdrop { background: rgba(16, 38, 61, .65); }
  .detalle-cabecera {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: .75rem;
  }
  .detalle-cabecera h2 { margin: 0; }
  .meta { color: var(--tenue); font-size: .92rem; }
  .grupo { border-top: 1px solid var(--crema-2); padding-top: .35rem; }
  dl { margin: 0 0 .5rem; }
  dt { font-weight: 700; color: var(--navy); margin-top: .55rem; }
  dd { margin: .1rem 0 0; overflow-wrap: anywhere; }
  .detalle-estado, .detalle-borrar {
    border-top: 2px solid var(--crema-2);
    margin-top: 1rem;
    padding-top: .75rem;
  }
  .detalle-borrar p { color: var(--tenue); font-size: .92rem; }
  .detalle-borrar input { margin-bottom: .5rem; }
  .aviso-error { color: var(--rojo); font-weight: 700; }
  .aviso-ok { color: var(--verde); font-weight: 700; }
  .pie { color: var(--tenue); font-size: .82rem; text-align: center; padding: 0 1rem 2rem; }
  .fotos { display: flex; flex-wrap: wrap; gap: .6rem; }
  .fotos button { width: 104px; height: 104px; padding: 0; overflow: hidden; background: var(--crema-2); color: var(--navy); }
  .fotos img { display: block; width: 100%; height: 100%; object-fit: cover; }
  #visor img { display: block; max-width: 100%; max-height: 70vh; margin: .75rem auto 0; }
  .guardar {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: .6rem 1rem;
    border-radius: 10px;
    background: var(--navy);
    color: #fffdf7;
    font-weight: 700;
    text-decoration: none;
  }
  .barra { display: flex; flex-wrap: wrap; gap: .75rem; justify-content: space-between; align-items: flex-end; }
  .pestanas { display: flex; flex-wrap: wrap; gap: .35rem; }
  .pestana {
    background: transparent;
    color: #e8dfca;
    border: 1px solid transparent;
    min-height: 44px;
  }
  .pestana[aria-current="page"] { background: #fbf8f2; color: var(--navy); }
  .pestana:hover { background: #1d3a57; color: #fffdf7; }
  .pestana[aria-current="page"]:hover { background: #fffdf7; color: var(--navy); }
  .display {
    font-family: "Bodoni Moda", "Bodoni 72", "Bodoni MT", Didot, Georgia, serif;
    font-weight: 400;
  }
  .display em { font-style: italic; color: #856628; }
  .avance-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; }
  .rotulo {
    color: #856628;
    font-size: 11px;
    letter-spacing: .2em;
    text-transform: uppercase;
    font-weight: 700;
    margin: .7rem 0 .3rem;
  }
  .campo-ancho { grid-column: 1 / -1; }
  .form-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: .65rem; }
  textarea {
    font: inherit;
    width: 100%;
    min-height: 96px;
    padding: .55rem .65rem;
    border: 1px solid #7b8794;
    border-radius: 10px;
    background: #fffefb;
    color: var(--texto);
  }
  textarea:focus-visible { outline: 3px solid var(--foco); outline-offset: 2px; }
  .etapas-chips { display: flex; flex-wrap: wrap; gap: .4rem; margin-bottom: .3rem; }
  .etapas-chips button {
    background: #fff;
    color: var(--navy);
    border: 1px solid var(--navy);
    font-size: .86rem;
    padding: .45rem .7rem;
  }
  .etapas-chips button[aria-pressed="true"] { background: var(--navy); color: #fffdf7; }
  .porcentaje-linea { display: flex; justify-content: space-between; align-items: center; margin-top: .4rem; }
  .porcentaje-linea b {
    font-family: "Bodoni Moda", "Bodoni 72", "Bodoni MT", Didot, Georgia, serif;
    font-size: 1.4rem;
    color: var(--navy);
  }
  input[type="range"] { width: 100%; min-height: 44px; accent-color: #856628; }
  .miniaturas { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; margin-bottom: .5rem; }
  .miniatura {
    position: relative;
    border: 1px solid var(--linea);
    background: #fff;
    padding: .25rem;
    border-radius: 10px;
  }
  .miniatura img { display: block; width: 100%; height: 88px; object-fit: cover; border-radius: 6px; }
  .miniatura .quitar {
    position: absolute;
    top: .2rem;
    right: .2rem;
    width: 44px;
    height: 44px;
    padding: 0;
    border-radius: 999px;
    background: rgba(16, 38, 61, .88);
    color: #fff;
    border: 0;
    font-size: 1.1rem;
  }
  .miniatura label { display: flex; gap: .35rem; align-items: center; font-size: .78rem; min-height: 44px; }
  .miniatura input { width: auto; min-height: auto; margin: 0; }
  .boton-foto {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: .5rem .9rem;
    border: 2px dashed #856628;
    border-radius: 10px;
    color: #856628;
    font-weight: 700;
    cursor: pointer;
  }
  .boton-foto input { position: absolute; width: 1px; height: 1px; opacity: 0; }
  .casilla { display: flex; gap: .6rem; align-items: center; min-height: 44px; font-size: .92rem; }
  .casilla input { width: auto; min-height: auto; margin: 0; }
  .resultado {
    margin-top: 1rem;
    padding: .8rem;
    border-left: 3px solid #b8924a;
    background: #f4efe5;
    color: var(--texto);
  }
  .resultado p { overflow-wrap: anywhere; }
  .boton-enlace {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: .6rem .9rem;
    border: 2px solid var(--navy);
    border-radius: 10px;
    color: var(--navy);
    font-weight: 700;
    text-decoration: none;
  }
  .boton-enlace.wa { border-color: #1f5c3a; color: #1f5c3a; }
  .etapa-pill {
    display: inline-block;
    padding: .15rem .55rem;
    border-radius: 999px;
    background: var(--navy);
    color: #fffdf7;
    font-size: .8rem;
    white-space: nowrap;
  }
  .etapa-pill.e1 { background: #1d3a57; }
  .etapa-pill.e2 { background: #54493a; }
  .etapa-pill.e3 { background: #7a4a12; }
  .etapa-pill.e4 { background: #1f5c3a; }
  .acciones-fila { display: flex; flex-wrap: wrap; gap: .3rem; }
  .acciones-fila button, .acciones-fila a { min-height: 44px; padding: .4rem .6rem; font-size: .78rem; }
  .acciones-fila a {
    display: inline-flex;
    align-items: center;
    border: 2px solid var(--navy);
    border-radius: 10px;
    color: var(--navy);
    font-weight: 700;
    text-decoration: none;
    background: #fff;
  }
  .novedad-admin { border-top: 1px solid var(--crema-2); padding: .7rem 0; }
  .novedad-admin h4 { margin: 0 0 .2rem; }
  .novedad-admin p { font-size: .9rem; color: var(--tenue); overflow-wrap: anywhere; }
  .novedad-fotos { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .4rem; }
  .novedad-fotos figure { margin: 0; width: 88px; }
  .novedad-fotos img { display: block; width: 88px; height: 66px; object-fit: cover; border: 1px solid var(--linea); }
  #ed-propuesta { margin-top: 1.2rem; border-top: 1px solid var(--linea); padding-top: 1rem; }
  #ed-propuesta .form-grid { margin: .6rem 0; }
  #ep-campos { border: 0; padding: 0; margin: 0; min-width: 0; }
  #ep-progreso { width: 100%; margin-top: .6rem; }
  #ep-miniaturas { margin-top: .75rem; }
  #ep-miniaturas img { object-fit: contain; }
  #ep-miniaturas figcaption { text-align: center; font-size: .8rem; }
  #ed-hero, .ed-hero { margin-top: 1.2rem; border-top: 1px solid var(--linea); padding-top: 1rem; }
  #ed-hero .ayuda, .ed-hero .ayuda { color: var(--tenue); font-size: .92rem; }
  .hero-miniatura { margin: .6rem 0; width: 100%; max-width: 360px; }
  .hero-miniatura[hidden] { display: none; }
  .hero-miniatura img {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 7;
    object-fit: cover;
    border: 1px solid var(--linea);
    border-radius: 10px;
    background: var(--crema-2);
  }
  .hero-miniatura figcaption { font-size: .8rem; color: var(--tenue); margin-top: .25rem; }
  .novedad-fotos button { min-height: 44px; width: 88px; font-size: .72rem; padding: .2rem; }
  .aviso-migracion { background: #fbe9c8; color: #5a3a00; border-left: 3px solid #b07a12; padding: .7rem; font-weight: 700; }
  @media (min-width: 980px) {
    .avance-grid { grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 1.6rem; }
    .form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (min-width: 640px) {
    .filtros { grid-template-columns: repeat(3, minmax(0, 1fr)) auto auto; align-items: end; }
  }
  @media (max-width: 639px) {
    .tabla thead { display: none; }
    .tabla, .tabla tbody, .tabla tr, .tabla td { display: block; width: 100%; }
    .tabla tbody tr {
      border: 1px solid var(--linea);
      border-radius: 12px;
      margin-bottom: .75rem;
      padding: .4rem .6rem;
      background: var(--blanco);
    }
    .tabla td {
      display: flex;
      justify-content: space-between;
      gap: .75rem;
      border-bottom: 1px solid var(--crema-2);
      padding: .5rem .1rem;
      text-align: right;
    }
    .tabla td:last-child { border-bottom: 0; }
    .tabla td::before {
      content: attr(data-etiqueta);
      color: var(--navy);
      font-weight: 700;
      text-align: left;
      flex: 0 0 45%;
    }
  }
</style>
</head>
<body>
<header class="cabecera">
  <div class="barra">
    <div>
      <h1>Faro 33 · Envíos</h1>
      <p class="sub">Panel privado de la dueña del estudio. Solo lectura descifrada con su sesión.</p>
    </div>
    <nav class="pestanas" aria-label="Secciones del panel">
      <button type="button" class="pestana" id="tab-envios" aria-current="page">Cuestionarios</button>
      <button type="button" class="pestana" id="tab-avances">Avances</button>
    </nav>
  </div>
</header>
<div class="aviso" role="note">Contiene datos personales: no compartas capturas</div>
<main class="contenedor" id="vista-envios">
  <section class="panel" aria-labelledby="titulo-filtros">
    <h2 id="titulo-filtros">Buscar envíos</h2>
    <form id="filtros" class="filtros">
      <label for="tipo">Tipo
        <select id="tipo">
          <option value="">Todos</option>
          <option value="residencial">Residencial</option>
          <option value="comercial">Comercial</option>
          <option value="oficinas">Oficinas</option>
        </select>
      </label>
      <label for="estado">Estado
        <select id="estado">
          <option value="">Todos</option>
          <option value="nuevo">Nuevo</option>
          <option value="contactado">Contactado</option>
          <option value="cotizando">Cotizando</option>
          <option value="ganado">Ganado</option>
          <option value="perdido">Perdido</option>
          <option value="descartado">Descartado</option>
        </select>
      </label>
      <label for="tel">Teléfono
        <input id="tel" name="tel" type="tel" inputmode="tel" autocomplete="off" placeholder="10 dígitos o +52">
      </label>
      <button type="submit">Buscar</button>
      <button type="button" id="limpiar" class="secundario">Limpiar</button>
    </form>
    <div class="acciones">
      <button type="button" id="exportar">Exportar CSV</button>
      <span id="resumen" class="resumen" aria-live="polite"></span>
    </div>
  </section>

  <section class="panel" aria-labelledby="titulo-lista">
    <h2 id="titulo-lista">Envíos recibidos</h2>
    <p id="cargando" class="cargando" hidden>Cargando…</p>
    <div class="tabla-envoltura">
      <table class="tabla" id="tabla">
        <thead>
          <tr>
            <th scope="col">Folio</th>
            <th scope="col">Fecha</th>
            <th scope="col">Tipo</th>
            <th scope="col">Estado</th>
            <th scope="col">Origen</th>
            <th scope="col">CTA</th>
          </tr>
        </thead>
        <tbody id="filas"></tbody>
      </table>
    </div>
    <p id="vacio" class="vacio" hidden>No hay envíos con estos filtros.</p>
    <nav class="paginacion" aria-label="Paginación">
      <button type="button" id="anterior">Anterior</button>
      <span id="pagina-info" aria-live="polite"></span>
      <button type="button" id="siguiente">Siguiente</button>
    </nav>
  </section>
  <p class="pie">Faro 33 Studio · Los datos se muestran solo en esta sesión y no se guardan en el navegador.</p>
</main>

<main class="contenedor" id="vista-avances" hidden>
  <p id="av-migracion" class="aviso-migracion" hidden>Falta aplicar la migración de avances en D1. Los cuestionarios siguen funcionando.</p>
  <div class="avance-grid">
    <section class="panel" aria-labelledby="avance-titulo">
      <h2 class="display" id="avance-titulo">Publicar <em>un avance.</em></h2>
      <p class="meta">Lo que escribas aquí lo verá el cliente en su página privada.</p>

      <div class="rotulo"><label for="av-proyecto">Proyecto</label></div>
      <select id="av-proyecto"></select>
      <p id="av-sin-proyectos" class="vacio" hidden>Agrega un proyecto para publicar su primer avance.</p>

      <div class="rotulo" id="av-etapas-rotulo">Etapa actual</div>
      <div class="etapas-chips" id="av-etapas" role="group" aria-labelledby="av-etapas-rotulo"></div>

      <div class="porcentaje-linea">
        <span class="rotulo">Avance</span>
        <b id="av-porcentaje-valor">0 %</b>
      </div>
      <input type="range" id="av-porcentaje" min="0" max="100" step="1" value="0" aria-label="Porcentaje de avance">

      <div class="rotulo"><label for="av-titulo">Título y mensaje</label></div>
      <input id="av-titulo" type="text" maxlength="160" autocomplete="off" placeholder="Ej. Las puertas ya están enchapadas">
      <textarea id="av-texto" maxlength="2000" placeholder="Cuenta qué se hizo y qué sigue."></textarea>

      <div class="rotulo"><label for="av-fecha">Fecha del avance</label></div>
      <input id="av-fecha" type="date">

      <div class="rotulo">Fotos (hasta 6)</div>
      <div id="av-miniaturas" class="miniaturas"></div>
      <label class="boton-foto">Agregar fotos
        <input id="av-fotos" type="file" accept="image/jpeg,image/*" multiple>
      </label>
      <p id="av-fotos-aviso" class="ayuda" aria-live="polite"></p>

      <label class="casilla"><input id="av-avisar" type="checkbox"> Avisar al cliente por correo con el enlace</label>

      <div class="acciones">
        <button type="button" id="av-publicar">Publicar avance</button>
        <button type="button" id="av-preview" class="secundario">Vista previa</button>
      </div>
      <p id="av-aviso" role="status"></p>

      <div id="av-resultado" class="resultado" hidden>
        <p id="av-resultado-texto"></p>
        <div class="acciones">
          <a id="av-wa" class="boton-enlace wa" target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
          <a id="av-mail" class="boton-enlace">Abrir correo</a>
        </div>
      </div>
    </section>

    <section class="panel" aria-labelledby="proyectos-titulo">
      <h2 class="display" id="proyectos-titulo">Proyectos <em>en marcha</em></h2>
      <div class="tabla-envoltura">
        <table class="tabla" id="av-tabla">
          <thead>
            <tr>
              <th scope="col">Cliente</th>
              <th scope="col">Etapa</th>
              <th scope="col">Último aviso</th>
              <th scope="col">Acciones</th>
            </tr>
          </thead>
          <tbody id="av-filas"></tbody>
        </table>
      </div>
      <p id="av-vacio" class="vacio" hidden>No hay proyectos todavía.</p>

      <details id="av-nuevo">
        <summary>Agregar proyecto</summary>
        <form id="av-form-proyecto" class="form-grid">
          <label>Cliente <input id="np-cliente" type="text" maxlength="120" required></label>
          <label>Proyecto <input id="np-titulo" type="text" maxlength="160" required></label>
          <label>Ciudad <input id="np-ciudad" type="text" maxlength="80"></label>
          <label>Correo <input id="np-correo" type="email" maxlength="160" autocomplete="off"></label>
          <label>Teléfono (solo dígitos) <input id="np-telefono" type="tel" inputmode="tel" maxlength="20" autocomplete="off"></label>
          <label>Semanas <input id="np-semanas" type="number" min="1" max="52" value="8" required></label>
          <label>Inicio <input id="np-inicio" type="date" required></label>
          <label>Entrega estimada <input id="np-entrega" type="date" required></label>
          <div class="acciones campo-ancho">
            <button type="submit">Crear proyecto y enlace</button>
            <span id="np-aviso" role="status"></span>
          </div>
        </form>
      </details>

      <section aria-labelledby="av-avances-titulo">
        <h3 id="av-avances-titulo">Novedades publicadas</h3>
        <p class="meta" id="av-avances-meta">Elige un proyecto para ver sus avances.</p>
        <div id="av-avances"></div>
      </section>
    </section>
  </div>
  <p class="pie">Faro 33 Studio · La página del cliente usa un enlace privado con token. No lo compartas en capturas.</p>
</main>

<dialog id="detalle" aria-labelledby="detalle-titulo">
  <div class="detalle-cabecera">
    <h2 id="detalle-titulo">Envío</h2>
    <button type="button" id="cerrar" class="secundario">Cerrar</button>
  </div>
  <p id="detalle-meta" class="meta"></p>
  <div id="detalle-campos"></div>
  <section id="detalle-fotos" class="grupo" hidden>
    <h3>Fotos</h3>
    <div id="fotos-lista" class="fotos"></div>
  </section>

  <div class="detalle-estado">
    <label for="nuevo-estado">Estado del envío</label>
    <select id="nuevo-estado">
      <option value="nuevo">Nuevo</option>
      <option value="contactado">Contactado</option>
      <option value="cotizando">Cotizando</option>
      <option value="ganado">Ganado</option>
      <option value="perdido">Perdido</option>
      <option value="descartado">Descartado</option>
    </select>
    <div class="acciones">
      <button type="button" id="guardar-estado">Guardar estado</button>
    </div>
  </div>

  <div class="detalle-borrar">
    <h3>Borrar (ARCO)</h3>
    <p>El borrado es definitivo, incluye las fotos y no se puede deshacer. Para confirmarlo, escribe el folio exacto de este envío.</p>
    <label for="confirmar-folio">Folio de confirmación</label>
    <input id="confirmar-folio" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
    <div class="acciones">
      <button type="button" id="borrar" class="peligro">Borrar (ARCO)</button>
    </div>
  </div>

  <p id="detalle-aviso" role="status"></p>
</dialog>

<dialog id="visor" aria-labelledby="visor-titulo">
  <div class="detalle-cabecera">
    <h2 id="visor-titulo">Foto</h2>
    <button type="button" id="visor-cerrar" class="secundario">Cerrar</button>
  </div>
  <img id="visor-imagen" alt="">
  <div class="acciones">
    <a id="visor-guardar" class="guardar">Guardar foto</a>
  </div>
</dialog>

<dialog id="proyecto-dialog" aria-labelledby="proyecto-dialog-titulo">
  <div class="detalle-cabecera">
    <h2 class="display" id="proyecto-dialog-titulo">Editar proyecto</h2>
    <button type="button" id="ed-cerrar" class="secundario">Cerrar</button>
  </div>
  <div class="form-grid">
    <label>Cliente <input id="ed-cliente" type="text" maxlength="120"></label>
    <label>Proyecto <input id="ed-titulo" type="text" maxlength="160"></label>
    <label>Ciudad <input id="ed-ciudad" type="text" maxlength="80"></label>
    <label>Correo <input id="ed-correo" type="email" maxlength="160" autocomplete="off"></label>
    <label>Teléfono (solo dígitos) <input id="ed-telefono" type="tel" inputmode="tel" maxlength="20" autocomplete="off"></label>
    <label>Semanas <input id="ed-semanas" type="number" min="1" max="52"></label>
    <label>Inicio <input id="ed-inicio" type="date"></label>
    <label>Entrega estimada <input id="ed-entrega" type="date"></label>
    <label>Etapa
      <select id="ed-etapa">
        <option value="0">Medición</option>
        <option value="1">Diseño y aprobación</option>
        <option value="2">Fabricación en taller</option>
        <option value="3">Instalación</option>
        <option value="4">Entrega y revisión</option>
      </select>
    </label>
    <label>Porcentaje <input id="ed-porcentaje" type="number" min="0" max="100"></label>
    <label class="campo-ancho">Lo que sigue (título) <input id="ed-proximo-titulo" type="text" maxlength="120"></label>
    <label class="campo-ancho">Lo que sigue (texto) <textarea id="ed-proximo-texto" maxlength="500"></textarea></label>
    <label class="casilla campo-ancho"><input id="ed-activo" type="checkbox"> Proyecto activo (si se desmarca, el enlace deja de servir)</label>
  </div>
  <div class="acciones">
    <button type="button" id="ed-guardar">Guardar cambios</button>
    <button type="button" id="ed-regenerar" class="secundario">Regenerar enlace</button>
    <button type="button" id="ed-revocar" class="peligro">Revocar</button>
    <button type="button" id="ed-eliminar" class="peligro">Eliminar proyecto</button>
  </div>
  <p id="ed-aviso" role="status"></p>
  <section id="ed-propuesta" aria-labelledby="ep-rotulo">
    <h3 id="ep-rotulo">Propuesta</h3>
    <fieldset id="ep-campos" disabled>
      <div class="form-grid">
        <label>Título <input id="ep-titulo" type="text" maxlength="80"></label>
        <label>Subtítulo <input id="ep-subtitulo" type="text" maxlength="120"></label>
        <label>Fecha <input id="ep-fecha" type="text" maxlength="30"></label>
      </div>
      <p class="ayuda">Convierte tu PDF a páginas con <code>herramientas/avance/pdf_a_paginas.sh</code> y arrastra las imágenes</p>
      <p class="ayuda">Hasta 40 páginas, 600 KB por página. Las imágenes sustituyen las páginas del mismo número. Si sobran páginas de una versión anterior, borra la propuesta antes de subir la nueva.</p>
      <div class="acciones">
        <button type="button" id="ep-guardar" class="secundario">Guardar datos</button>
        <label class="boton-foto" id="ep-arrastrar">Subir páginas
          <input id="ep-archivos" type="file" multiple accept="image/webp,image/jpeg">
        </label>
        <button type="button" id="ep-borrar" class="peligro">Borrar propuesta</button>
      </div>
    </fieldset>
    <progress id="ep-progreso" aria-label="Carga de páginas" hidden></progress>
    <p id="ep-aviso" class="ayuda" role="status"></p>
    <div id="ep-miniaturas" class="novedad-fotos"></div>
  </section>
  <section id="ed-hero" aria-labelledby="eh-rotulo">
    <h3 id="eh-rotulo">Foto de portada</h3>
    <p class="ayuda">Se ve de fondo en la cabecera de la página del cliente, con un velo azul encima. Usa solo fotos reales de la obra.</p>
    <figure id="eh-miniatura" class="hero-miniatura" hidden>
      <img id="eh-imagen" alt="Foto de portada actual">
      <figcaption>Se muestra recortada en la cabecera.</figcaption>
    </figure>
    <input id="eh-archivo" type="file" accept="image/jpeg,image/webp,image/heic,image/heif,.jpg,.jpeg,.webp,.heic,.heif" hidden>
    <div class="acciones">
      <button type="button" id="eh-elegir">Poner foto de portada</button>
      <button type="button" id="eh-quitar" class="peligro" hidden>Quitar foto</button>
      <button type="button" id="eh-reintentar" class="secundario" hidden>Reintentar</button>
    </div>
    <p id="eh-aviso" class="ayuda" role="status"></p>
  </section>
</dialog>

<dialog id="avance-dialog" aria-labelledby="avance-dialog-titulo">
  <div class="detalle-cabecera">
    <h2 class="display" id="avance-dialog-titulo">Editar avance</h2>
    <button type="button" id="ea-cerrar" class="secundario">Cerrar</button>
  </div>
  <div class="form-grid">
    <label class="campo-ancho">Título <input id="ea-titulo" type="text" maxlength="160"></label>
    <label class="campo-ancho">Texto <textarea id="ea-texto" maxlength="2000"></textarea></label>
    <label>Fecha <input id="ea-fecha" type="date"></label>
    <label>Etapa
      <select id="ea-etapa">
        <option value="0">Medición</option>
        <option value="1">Diseño y aprobación</option>
        <option value="2">Fabricación en taller</option>
        <option value="3">Instalación</option>
        <option value="4">Entrega y revisión</option>
      </select>
    </label>
    <label>Porcentaje <input id="ea-porcentaje" type="number" min="0" max="100"></label>
    <label class="casilla"><input id="ea-publicado" type="checkbox"> Publicado en la página del cliente</label>
  </div>
  <p class="rotulo">Fotos</p>
  <div id="ea-fotos" class="novedad-fotos"></div>
  <div class="acciones">
    <button type="button" id="ea-guardar">Guardar avance</button>
    <button type="button" id="ea-borrar" class="peligro">Borrar avance</button>
  </div>
  <p id="ea-aviso" role="status"></p>
</dialog>

<script>
(function () {
  'use strict';

  var POR_PAGINA = 25;
  var pagina = 1;
  var total = 0;
  var filtros = { tipo: '', estado: '', tel: '' };
  var folioActual = null;
  var estadoActual = null;

  var ETIQUETAS_ESTADO = {
    nuevo: 'Nuevo',
    contactado: 'Contactado',
    cotizando: 'Cotizando',
    ganado: 'Ganado',
    perdido: 'Perdido',
    descartado: 'Descartado'
  };

  function porId(id) {
    return document.getElementById(id);
  }

  function crear(tag, clase, texto) {
    var elemento = document.createElement(tag);
    if (clase) elemento.className = clase;
    if (texto !== undefined && texto !== null) elemento.textContent = String(texto);
    return elemento;
  }

  function limpiar(nodo) {
    while (nodo.firstChild) nodo.removeChild(nodo.firstChild);
  }

  function fechaLocal(iso) {
    if (!iso) return '—';
    var fecha = new Date(iso);
    if (isNaN(fecha.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat('es-MX', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'America/Mazatlan'
      }).format(fecha);
    } catch (error) {
      return fecha.toISOString();
    }
  }

  function textoEstado(estado) {
    return ETIQUETAS_ESTADO[estado] || estado || '—';
  }

  function textoONada(valor) {
    return (valor === null || valor === undefined || valor === '') ? '—' : String(valor);
  }

  function consulta() {
    var partes = ['pagina=' + encodeURIComponent(String(pagina))];
    if (filtros.tipo) partes.push('tipo=' + encodeURIComponent(filtros.tipo));
    if (filtros.estado) partes.push('estado=' + encodeURIComponent(filtros.estado));
    if (filtros.tel) partes.push('tel=' + encodeURIComponent(filtros.tel));
    return partes.join('&');
  }

  function pedir(url, opciones) {
    return fetch(url, opciones).then(function (respuesta) {
      return respuesta.text().then(function (texto) {
        var datos = null;
        if (texto) {
          try { datos = JSON.parse(texto); } catch (error) { datos = null; }
        }
        if (!respuesta.ok) {
          var motivo = datos && datos.error ? datos.error : 'Error ' + respuesta.status;
          throw new Error(motivo);
        }
        return datos;
      });
    });
  }

  function avisar(texto, esError) {
    var aviso = porId('detalle-aviso');
    aviso.textContent = texto;
    aviso.className = esError ? 'aviso-error' : 'aviso-ok';
  }

  function filaTabla(fila) {
    var tr = document.createElement('tr');
    tr.tabIndex = 0;
    tr.setAttribute('role', 'button');
    tr.setAttribute('aria-label', 'Abrir envío ' + fila.folio);

    var celdas = [
      ['Folio', fila.folio, 'folio'],
      ['Fecha', fechaLocal(fila.creado), ''],
      ['Tipo', textoONada(fila.tipo), ''],
      ['Estado', textoEstado(fila.estado), ''],
      ['Origen', textoONada(fila.origen), ''],
      ['CTA', textoONada(fila.cta), '']
    ];

    celdas.forEach(function (celda) {
      var td = document.createElement('td');
      td.setAttribute('data-etiqueta', celda[0]);
      if (celda[2]) td.className = celda[2];
      if (celda[0] === 'Estado') {
        var chip = crear('span', 'chip', celda[1]);
        td.appendChild(chip);
      } else {
        td.textContent = celda[1];
      }
      tr.appendChild(td);
    });

    function abrir() { abrirDetalle(fila.folio); }
    tr.addEventListener('click', abrir);
    tr.addEventListener('keydown', function (evento) {
      if (evento.key === 'Enter' || evento.key === ' ') {
        evento.preventDefault();
        abrir();
      }
    });
    return tr;
  }

  function cargarLista() {
    var cargando = porId('cargando');
    var vacio = porId('vacio');
    cargando.hidden = false;
    vacio.hidden = true;

    return pedir('/api/envios?' + consulta(), { headers: { Accept: 'application/json' } })
      .then(function (datos) {
        total = datos && typeof datos.total === 'number' ? datos.total : 0;
        var filas = datos && Array.isArray(datos.filas) ? datos.filas : [];
        var cuerpo = porId('filas');
        limpiar(cuerpo);
        filas.forEach(function (fila) { cuerpo.appendChild(filaTabla(fila)); });

        vacio.hidden = filas.length !== 0;
        porId('resumen').textContent = total + (total === 1 ? ' envío' : ' envíos');

        var paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
        porId('pagina-info').textContent = 'Página ' + pagina + ' de ' + paginas;
        porId('anterior').disabled = pagina <= 1;
        porId('siguiente').disabled = pagina >= paginas;
      })
      .catch(function () {
        var cuerpo = porId('filas');
        limpiar(cuerpo);
        vacio.hidden = false;
        vacio.textContent = 'No se pudo cargar la lista. Vuelve a intentarlo.';
        porId('resumen').textContent = '';
        porId('pagina-info').textContent = '';
      })
      .then(function () {
        cargando.hidden = true;
      });
  }

  function grupoDeCampos(campos) {
    var grupos = [];
    var mapa = {};
    campos.forEach(function (campo) {
      var nombre = campo.seccion || 'Sin sección';
      if (!mapa[nombre]) {
        mapa[nombre] = { seccion: nombre, campos: [] };
        grupos.push(mapa[nombre]);
      }
      mapa[nombre].campos.push(campo);
    });
    return grupos;
  }

  function abrirFoto(url, folio, n) {
    var visor = porId('visor');
    porId('visor-titulo').textContent = 'Foto ' + n;
    porId('visor-imagen').src = url;
    porId('visor-imagen').alt = 'Foto ' + n + ' del envío ' + folio;
    porId('visor-guardar').href = url;
    porId('visor-guardar').setAttribute('download', folio + '-foto-' + n + '.jpg');
    if (typeof visor.showModal === 'function') {
      if (!visor.open) visor.showModal();
    } else {
      visor.setAttribute('open', 'open');
    }
  }

  function cerrarFoto() {
    var visor = porId('visor');
    if (typeof visor.close === 'function' && visor.open) {
      visor.close();
    } else {
      visor.removeAttribute('open');
    }
  }

  function pintarFotos(folio, fotos) {
    var lista = porId('fotos-lista');
    limpiar(lista);
    porId('detalle-fotos').hidden = fotos.length === 0;
    fotos.forEach(function (foto) {
      var n = Number(foto.n);
      var url = '/api/envios/' + encodeURIComponent(folio) + '/fotos/' + n;
      var boton = crear('button', '', '');
      boton.type = 'button';
      boton.setAttribute('aria-label', 'Abrir foto ' + n);
      var imagen = document.createElement('img');
      imagen.alt = 'Foto ' + n;
      imagen.addEventListener('error', function () {
        boton.textContent = 'Foto ' + n + ' no disponible';
      });
      imagen.src = url;
      boton.appendChild(imagen);
      boton.addEventListener('click', function () { abrirFoto(url, folio, n); });
      lista.appendChild(boton);
    });
  }

  function pintarDetalle(datos) {
    var envio = datos.envio || {};
    porId('detalle-titulo').textContent = 'Envío ' + (envio.folio || '');
    porId('detalle-meta').textContent =
      'Creado: ' + fechaLocal(envio.creado) +
      ' · Tipo: ' + textoONada(envio.tipo) +
      ' · Estado: ' + textoEstado(envio.estado) +
      ' · Origen: ' + textoONada(envio.origen) +
      ' · CTA: ' + textoONada(envio.cta);

    var contenedor = porId('detalle-campos');
    limpiar(contenedor);
    var campos = Array.isArray(datos.campos) ? datos.campos : [];
    if (campos.length === 0) {
      contenedor.appendChild(crear('p', 'vacio', 'Este envío no tiene respuestas legibles.'));
    } else {
      grupoDeCampos(campos).forEach(function (grupo) {
        var bloque = crear('section', 'grupo');
        bloque.appendChild(crear('h3', '', grupo.seccion));
        var lista = document.createElement('dl');
        grupo.campos.forEach(function (campo) {
          lista.appendChild(crear('dt', '', campo.etiqueta));
          lista.appendChild(crear('dd', '', campo.valor));
        });
        bloque.appendChild(lista);
        contenedor.appendChild(bloque);
      });
    }

    pintarFotos(envio.folio || '', Array.isArray(datos.fotos) ? datos.fotos : []);

    estadoActual = envio.estado || 'nuevo';
    porId('nuevo-estado').value = estadoActual;
    porId('confirmar-folio').value = '';
    avisar('', false);
  }

  function abrirDetalle(folio) {
    var dialogo = porId('detalle');
    folioActual = folio;
    avisar('', false);
    porId('detalle-titulo').textContent = 'Envío ' + folio;
    porId('detalle-meta').textContent = '';
    limpiar(porId('detalle-campos'));
    pintarFotos(folio, []);

    pedir('/api/envios/' + encodeURIComponent(folio), { headers: { Accept: 'application/json' } })
      .then(function (datos) {
        pintarDetalle(datos);
        if (typeof dialogo.showModal === 'function') {
          if (!dialogo.open) dialogo.showModal();
        } else {
          dialogo.setAttribute('open', 'open');
        }
      })
      .catch(function () {
        avisar('No se pudo abrir el envío. Vuelve a intentarlo.', true);
        if (typeof dialogo.showModal === 'function') {
          if (!dialogo.open) dialogo.showModal();
        } else {
          dialogo.setAttribute('open', 'open');
        }
      });
  }

  function cerrarDetalle() {
    var dialogo = porId('detalle');
    folioActual = null;
    if (typeof dialogo.close === 'function' && dialogo.open) {
      dialogo.close();
    } else {
      dialogo.removeAttribute('open');
    }
  }

  function guardarEstado() {
    if (!folioActual) return;
    var nuevo = porId('nuevo-estado').value;
    avisar('Guardando…', false);

    pedir('/api/envios/' + encodeURIComponent(folioActual) + '/estado', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify({ estado: nuevo })
    }).then(function (datos) {
      estadoActual = datos && datos.estado ? datos.estado : nuevo;
      avisar('Estado guardado.', false);
      return cargarLista();
    }).catch(function () {
      avisar('No se pudo guardar el estado. Vuelve a intentarlo.', true);
    });
  }

  function borrarEnvio() {
    if (!folioActual) return;
    var escrito = porId('confirmar-folio').value.trim();
    if (escrito !== folioActual) {
      avisar('El folio no coincide. Escríbelo exactamente igual para confirmar.', true);
      return;
    }
    avisar('Borrando…', false);

    pedir('/api/envios/' + encodeURIComponent(folioActual), {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify({ confirmar: escrito })
    }).then(function () {
      cerrarDetalle();
      return cargarLista();
    }).catch(function () {
      avisar('No se pudo borrar. Vuelve a intentarlo.', true);
    });
  }

  function leerFiltros() {
    filtros.tipo = porId('tipo').value;
    filtros.estado = porId('estado').value;
    filtros.tel = porId('tel').value.trim();
    pagina = 1;
  }

  porId('filtros').addEventListener('submit', function (evento) {
    evento.preventDefault();
    leerFiltros();
    cargarLista();
  });

  porId('tipo').addEventListener('change', function () {
    leerFiltros();
    cargarLista();
  });

  porId('estado').addEventListener('change', function () {
    leerFiltros();
    cargarLista();
  });

  porId('limpiar').addEventListener('click', function () {
    porId('tipo').value = '';
    porId('estado').value = '';
    porId('tel').value = '';
    leerFiltros();
    cargarLista();
  });

  porId('exportar').addEventListener('click', function () {
    var partes = [];
    if (filtros.tipo) partes.push('tipo=' + encodeURIComponent(filtros.tipo));
    if (filtros.estado) partes.push('estado=' + encodeURIComponent(filtros.estado));
    window.location.href = '/api/exportar.csv' + (partes.length ? '?' + partes.join('&') : '');
  });

  porId('anterior').addEventListener('click', function () {
    if (pagina > 1) {
      pagina -= 1;
      cargarLista();
    }
  });

  porId('siguiente').addEventListener('click', function () {
    pagina += 1;
    cargarLista();
  });

  porId('cerrar').addEventListener('click', cerrarDetalle);
  porId('guardar-estado').addEventListener('click', guardarEstado);
  porId('borrar').addEventListener('click', borrarEnvio);
  porId('visor-cerrar').addEventListener('click', cerrarFoto);

  porId('detalle').addEventListener('click', function (evento) {
    if (evento.target === porId('detalle')) cerrarDetalle();
  });

  /* ---- Pestaña Avances ---- */

  var WA_BASE = 'https' + '://wa.me/';
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun',
    'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var NOMBRES_ETAPA = ['Medición', 'Diseño y aprobación', 'Fabricación en taller',
    'Instalación', 'Entrega y revisión'];
  var ETAPAS_CORTAS = ['Medición', 'Diseño', 'Fabricación', 'Instalación', 'Entrega'];
  var avProyectos = [];
  var avProyectoId = null;
  var avEtapa = 0;
  var avProyectoEditando = null;
  var avAvanceEditando = null;
  var avFotos = [];
  var avCargada = false;
  var epLectura = 0;
  var epCargada = false;
  var epOcupada = false;
  var ehOcupada = false;
  var ehPendiente = null;
  var ehVersion = 0;

  function irA(pestana) {
    var esAvances = pestana === 'avances';
    porId('vista-envios').hidden = esAvances;
    porId('vista-avances').hidden = !esAvances;
    porId('tab-envios').setAttribute('aria-current', esAvances ? 'false' : 'page');
    porId('tab-avances').setAttribute('aria-current', esAvances ? 'page' : 'false');
    if (esAvances) {
      cargarAvances();
    } else {
      cargarLista();
    }
  }

  function fechaCorta(valor) {
    if (!valor || !/^\\d{4}-\\d{2}-\\d{2}$/.test(valor)) return '—';
    var partes = valor.split('-');
    return Number(partes[2]) + ' ' + MESES[Number(partes[1]) - 1] + ' ' + partes[0];
  }

  function fechaRelativa(valor) {
    if (!valor) return '—';
    var hoy = new Date();
    var fecha = new Date(valor + 'T12:00:00');
    if (isNaN(fecha.getTime())) return fechaCorta(valor);
    var dias = Math.round((Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()) -
      Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate())) / 86400000);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Ayer';
    return 'Hace ' + dias + ' días';
  }

  function etapaCorta(indice) {
    return ETAPAS_CORTAS[Number(indice)] || ETAPAS_CORTAS[0];
  }

  function telefonoWa(valor) {
    var digitos = String(valor || '').replace(/\\D/g, '');
    if (digitos === '') return '';
    if (digitos.length === 10) return '52' + digitos;
    return digitos;
  }

  function avisarAvance(texto, esError) {
    var nodo = porId('av-aviso');
    nodo.textContent = texto || '';
    nodo.className = esError ? 'aviso-error' : 'aviso-ok';
  }

  function proyectoSeleccionado() {
    for (var i = 0; i < avProyectos.length; i += 1) {
      if (Number(avProyectos[i].id) === Number(avProyectoId)) return avProyectos[i];
    }
    return null;
  }

  function pintarEtapas() {
    var caja = porId('av-etapas');
    if (caja.firstChild) return;
    ETAPAS_CORTAS.forEach(function (nombre, indice) {
      var boton = crear('button', '', nombre);
      boton.type = 'button';
      boton.setAttribute('data-etapa', String(indice));
      boton.addEventListener('click', function () {
        avEtapa = indice;
        marcarEtapa();
      });
      caja.appendChild(boton);
    });
    marcarEtapa();
  }

  function marcarEtapa() {
    var botones = porId('av-etapas').querySelectorAll('button[data-etapa]');
    for (var i = 0; i < botones.length; i += 1) {
      var activo = Number(botones[i].getAttribute('data-etapa')) === avEtapa;
      botones[i].setAttribute('aria-pressed', activo ? 'true' : 'false');
    }
  }

  function pintarProyectos() {
    var cuerpo = porId('av-filas');
    limpiar(cuerpo);
    var select = porId('av-proyecto');
    var anterior = avProyectoId;
    limpiar(select);
    porId('av-vacio').hidden = avProyectos.length !== 0;
    porId('av-sin-proyectos').hidden = avProyectos.length !== 0;

    avProyectos.forEach(function (proyecto) {
      var opcion = document.createElement('option');
      opcion.value = String(proyecto.id);
      opcion.textContent = proyecto.cliente + ' · ' + proyecto.titulo;
      select.appendChild(opcion);

      var tr = document.createElement('tr');
      var cliente = document.createElement('td');
      cliente.setAttribute('data-etiqueta', 'Cliente');
      var nombre = crear('b', '', proyecto.cliente);
      cliente.appendChild(nombre);
      cliente.appendChild(crear('div', 'meta', proyecto.titulo));
      tr.appendChild(cliente);

      var etapa = document.createElement('td');
      etapa.setAttribute('data-etiqueta', 'Etapa');
      var pill = crear('span', 'etapa-pill e' + Number(proyecto.etapa || 0), etapaCorta(proyecto.etapa));
      etapa.appendChild(pill);
      if (!proyecto.activo) etapa.appendChild(crear('div', 'meta', 'Revocado'));
      tr.appendChild(etapa);

      var ultimo = document.createElement('td');
      ultimo.setAttribute('data-etiqueta', 'Último aviso');
      ultimo.textContent = fechaRelativa(proyecto.ultimo);
      tr.appendChild(ultimo);

      var acciones = document.createElement('td');
      acciones.setAttribute('data-etiqueta', 'Acciones');
      var caja = crear('div', 'acciones-fila');

      var copiar = crear('button', 'secundario', 'Copiar enlace');
      copiar.type = 'button';
      copiar.addEventListener('click', function () { copiarEnlace(proyecto); });
      caja.appendChild(copiar);

      var ver = crear('a', '', 'Vista previa');
      ver.href = proyecto.enlace;
      ver.target = '_blank';
      ver.rel = 'noopener noreferrer';
      caja.appendChild(ver);

      var editar = crear('button', 'secundario', 'Editar');
      editar.type = 'button';
      editar.addEventListener('click', function () { abrirProyectoEdicion(proyecto); });
      caja.appendChild(editar);

      if (proyecto.activo) {
        var revocar = crear('button', 'peligro', 'Revocar');
        revocar.type = 'button';
        revocar.addEventListener('click', function () { revocarProyecto(proyecto); });
        caja.appendChild(revocar);
      } else {
        var reactivar = crear('button', 'secundario', 'Reactivar');
        reactivar.type = 'button';
        reactivar.addEventListener('click', function () {
          cambiarActivo(proyecto, 1);
        });
        caja.appendChild(reactivar);
      }

      acciones.appendChild(caja);
      tr.appendChild(acciones);
      cuerpo.appendChild(tr);
    });

    if (avProyectos.length > 0) {
      var existe = avProyectos.some(function (proyecto) {
        return Number(proyecto.id) === Number(anterior);
      });
      avProyectoId = existe ? anterior : Number(avProyectos[0].id);
      select.value = String(avProyectoId);
      seleccionarProyecto(avProyectoId);
    } else {
      avProyectoId = null;
      porId('av-avances-meta').textContent = 'Elige un proyecto para ver sus avances.';
      limpiar(porId('av-avances'));
    }
  }

  function seleccionarProyecto(id) {
    avProyectoId = Number(id);
    var proyecto = proyectoSeleccionado();
    if (!proyecto) return;
    avEtapa = Number(proyecto.etapa) || 0;
    porId('av-porcentaje').value = String(Number(proyecto.porcentaje) || 0);
    porId('av-porcentaje-valor').textContent = String(Number(proyecto.porcentaje) || 0) + ' %';
    marcarEtapa();
    cargarNovedades(avProyectoId);
  }

  function cargarAvances() {
    if (!avCargada) {
      porId('av-vacio').hidden = true;
    }
    return pedir('/api/avances/proyectos', { headers: { Accept: 'application/json' } })
      .then(function (datos) {
        avCargada = true;
        avProyectos = datos && Array.isArray(datos.proyectos) ? datos.proyectos : [];
        porId('av-migracion').hidden = !(datos && datos.disponible === false);
        pintarProyectos();
      })
      .catch(function () {
        avProyectos = [];
        porId('av-migracion').hidden = true;
        porId('av-vacio').hidden = false;
        porId('av-vacio').textContent = 'No se pudieron cargar los proyectos. Vuelve a intentarlo.';
        pintarProyectos();
      });
  }

  function copiarEnlace(proyecto) {
    var texto = proyecto.enlace;
    function hecho() { avisarAvance('Enlace copiado.', false); }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(texto).then(hecho).catch(function () { copiarManual(texto); });
    } else {
      copiarManual(texto);
    }
  }

  function copiarManual(texto) {
    var campo = document.createElement('textarea');
    campo.value = texto;
    campo.setAttribute('readonly', 'readonly');
    campo.style.position = 'fixed';
    campo.style.left = '-9999px';
    document.body.appendChild(campo);
    campo.select();
    try {
      document.execCommand('copy');
      avisarAvance('Enlace copiado.', false);
    } catch (error) {
      avisarAvance('No se pudo copiar. Selecciona el enlace y cópialo a mano.', true);
    }
    document.body.removeChild(campo);
  }

  function cambiarActivo(proyecto, activo) {
    return pedir('/api/avances/proyectos/' + proyecto.id, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify({ activo: activo })
    }).then(function () {
      return cargarAvances().then(function () { return true; });
    }).catch(function () {
      avisarAvance('No se pudo cambiar el estado del proyecto.', true);
      return false;
    });
  }

  function revocarProyecto(proyecto) {
    if (!window.confirm('¿Revocar el enlace de ' + proyecto.cliente +
        '? El enlace actual dejará de funcionar.')) return;
    cambiarActivo(proyecto, 0).then(function (ok) {
      if (ok) avisarAvance('Proyecto revocado. Puedes regenerar un enlace nuevo.', false);
    });
  }

  function cargarNovedades(id) {
    var caja = porId('av-avances');
    limpiar(caja);
    porId('av-avances-meta').textContent = 'Cargando avances…';
    return pedir('/api/avances/proyectos/' + id + '/avances', {
      headers: { Accept: 'application/json' }
    }).then(function (datos) {
      var avances = datos && Array.isArray(datos.avances) ? datos.avances : [];
      porId('av-avances-meta').textContent = avances.length === 0
        ? 'Este proyecto todavía no tiene avances.'
        : avances.length + (avances.length === 1 ? ' avance publicado' : ' avances publicados');
      avances.forEach(function (avance) {
        caja.appendChild(novedadAdmin(avance));
      });
    }).catch(function () {
      porId('av-avances-meta').textContent = 'No se pudieron cargar los avances.';
    });
  }

  function novedadAdmin(avance) {
    var bloque = crear('article', 'novedad-admin');
    var cabecera = crear('div', 'detalle-cabecera');
    var titulo = crear('h4', 'display', avance.titulo);
    cabecera.appendChild(titulo);
    var acciones = crear('div', 'acciones-fila');
    var editar = crear('button', 'secundario', 'Editar');
    editar.type = 'button';
    editar.addEventListener('click', function () { abrirAvanceEdicion(avance); });
    acciones.appendChild(editar);
    var borrar = crear('button', 'peligro', 'Borrar');
    borrar.type = 'button';
    borrar.addEventListener('click', function () { borrarAvance(avance); });
    acciones.appendChild(borrar);
    cabecera.appendChild(acciones);
    bloque.appendChild(cabecera);
    bloque.appendChild(crear('p', 'meta',
      fechaCorta(avance.fecha) + ' · ' + etapaCorta(avance.etapa) + ' · ' +
      avance.porcentaje + ' %' + (avance.publicado ? '' : ' · No publicado')));
    bloque.appendChild(crear('p', '', avance.texto));
    if (Array.isArray(avance.fotos) && avance.fotos.length > 0) {
      var fotos = crear('div', 'novedad-fotos');
      avance.fotos.forEach(function (foto) {
        var figura = document.createElement('figure');
        var imagen = document.createElement('img');
        imagen.alt = 'Foto ' + foto.n + (foto.interno ? ' (solo interna)' : '');
        imagen.loading = 'lazy';
        imagen.src = '/api/avances/' + avance.id + '/fotos/' + foto.n;
        figura.appendChild(imagen);
        var quitar = crear('button', 'secundario', 'Quitar ' + foto.n);
        quitar.type = 'button';
        quitar.addEventListener('click', function () { quitarFotoAvance(avance, foto.n); });
        figura.appendChild(quitar);
        fotos.appendChild(figura);
      });
      bloque.appendChild(fotos);
    }
    return bloque;
  }

  function abrirProyectoEdicion(proyecto) {
    avProyectoEditando = proyecto;
    porId('proyecto-dialog-titulo').textContent = 'Proyecto: ' + proyecto.cliente;
    porId('ed-cliente').value = proyecto.cliente;
    porId('ed-titulo').value = proyecto.titulo;
    porId('ed-ciudad').value = proyecto.ciudad || '';
    porId('ed-correo').value = proyecto.correo || '';
    porId('ed-telefono').value = proyecto.telefono || '';
    porId('ed-semanas').value = String(proyecto.semanas || 1);
    porId('ed-inicio').value = proyecto.inicio || '';
    porId('ed-entrega').value = proyecto.entrega || '';
    porId('ed-etapa').value = String(proyecto.etapa || 0);
    porId('ed-porcentaje').value = String(proyecto.porcentaje || 0);
    porId('ed-proximo-titulo').value = proyecto.proximo ? proyecto.proximo.titulo : '';
    porId('ed-proximo-texto').value = proyecto.proximo ? proyecto.proximo.texto : '';
    porId('ed-activo').checked = !!proyecto.activo;
    porId('ed-aviso').textContent = '';
    ehOcupada = false;
    ehPendiente = null;
    ehVersion = Date.now();
    porId('eh-archivo').value = '';
    porId('eh-aviso').textContent = '';
    porId('eh-aviso').className = 'ayuda';
    actualizarBotonesHero();
    abrirDialogo('proyecto-dialog');
    cargarPropuestaAdmin(proyecto.id);
  }

  function rutaPropuestaAdmin(id) {
    return '/api/avances/proyectos/' + id;
  }

  function actualizarCamposPropuesta() {
    porId('ep-campos').disabled = epOcupada || !epCargada;
  }

  function esProyectoEditando(id) {
    return avProyectoEditando && avProyectoEditando.id === id;
  }

  async function cargarPropuestaAdmin(id, conservarCampos) {
    var lectura = ++epLectura;
    var aviso = porId('ep-aviso');
    var caja = porId('ep-miniaturas');
    epCargada = false;
    actualizarCamposPropuesta();
    limpiar(caja);
    if (!conservarCampos) {
      aviso.textContent = 'Cargando propuesta…';
      porId('ep-progreso').hidden = true;
      ['titulo', 'subtitulo', 'fecha'].forEach(function (campo) { porId('ep-' + campo).value = ''; });
    }
    try {
      var datos = await pedir(rutaPropuestaAdmin(id), { cache: 'no-store' });
      if (lectura !== epLectura || !esProyectoEditando(id)) return;
      if (datos.proyecto) {
        avProyectoEditando.hero = !!datos.proyecto.hero;
        if (!ehOcupada) actualizarBotonesHero();
      }
      if (!conservarCampos) {
        ['titulo', 'subtitulo', 'fecha'].forEach(function (campo) {
          porId('ep-' + campo).value = datos.proyecto.propuesta[campo];
        });
        aviso.textContent = '';
      }
      datos.numeros.forEach(function (n) {
        var figura = crear('figure');
        var imagen = crear('img');
        imagen.alt = 'Página ' + n;
        imagen.loading = 'lazy';
        imagen.src = rutaPropuestaAdmin(id) + '/propuesta/' + n;
        figura.appendChild(imagen);
        figura.appendChild(crear('figcaption', '', 'Página ' + n));
        caja.appendChild(figura);
      });
      epCargada = true;
    } catch (error) {
      if (lectura === epLectura && esProyectoEditando(id)) {
        aviso.textContent = error.message === 'migracion'
          ? 'Falta aplicar la migración de propuesta en D1.'
          : 'No se pudo cargar la propuesta. Vuelve a abrir el proyecto.';
      }
    } finally {
      if (lectura === epLectura) actualizarCamposPropuesta();
    }
  }

  function encabezadosPropuesta(tipo) {
    return { 'Content-Type': tipo, 'X-F33-Admin': '1', Accept: 'application/json' };
  }

  async function guardarOBorrarPropuesta(borrar) {
    if (!avProyectoEditando || epOcupada || !epCargada) return;
    if (borrar && !window.confirm('¿Borrar la propuesta y todas sus páginas?')) return;
    var id = avProyectoEditando.id;
    var aviso = porId('ep-aviso');
    var ruta = rutaPropuestaAdmin(id) + (borrar ? '/propuesta' : '/propuesta-datos');
    var datos = {};
    ['titulo', 'subtitulo', 'fecha'].forEach(function (campo) {
      datos[campo] = porId('ep-' + campo).value;
    });
    epOcupada = true;
    actualizarCamposPropuesta();
    aviso.textContent = borrar ? 'Borrando propuesta…' : 'Guardando datos…';
    try {
      await pedir(ruta, {
        method: borrar ? 'DELETE' : 'PUT',
        headers: encabezadosPropuesta('application/json'),
        body: borrar ? undefined : JSON.stringify(datos)
      });
      if (esProyectoEditando(id)) {
        if (borrar) await cargarPropuestaAdmin(id);
        if (esProyectoEditando(id) && epCargada) {
          aviso.textContent = borrar ? 'Propuesta borrada.' : 'Datos guardados.';
        }
      }
    } catch (error) {
      if (esProyectoEditando(id)) {
        aviso.textContent = error.message === 'migracion'
          ? 'Falta aplicar la migración de propuesta en D1.'
          : 'No se pudo guardar el cambio de la propuesta.';
      }
    } finally {
      epOcupada = false;
      actualizarCamposPropuesta();
    }
  }

  function tipoArchivoPropuesta(archivo) {
    if (archivo.type) return archivo.type;
    if (/\.webp$/i.test(archivo.name)) return 'image/webp';
    if (/\.jpe?g$/i.test(archivo.name)) return 'image/jpeg';
    return '';
  }

  async function subirPaginasPropuesta(lista) {
    if (!avProyectoEditando || epOcupada || !epCargada || !lista.length) return;
    var archivos = Array.from(lista).sort(function (a, b) {
      return a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' });
    });
    var aviso = porId('ep-aviso');
    if (archivos.length > 40 || archivos.some(function (archivo) {
      return archivo.size < 1 || archivo.size > 600 * 1024 ||
        !['image/webp', 'image/jpeg'].includes(tipoArchivoPropuesta(archivo));
    })) {
      aviso.textContent = 'Elige hasta 40 imágenes WebP o JPEG de hasta 600 KB cada una.';
      return;
    }
    var id = avProyectoEditando.id;
    var progreso = porId('ep-progreso');
    epOcupada = true;
    actualizarCamposPropuesta();
    progreso.max = archivos.length;
    progreso.value = 0;
    progreso.hidden = false;
    var fallos = [];
    try {
      for (var i = 0; i < archivos.length; i += 1) {
        var archivo = archivos[i];
        var n = i + 1;
        var ruta = rutaPropuestaAdmin(id) + '/propuesta/' + n;
        var opciones = {
          method: 'PUT', headers: encabezadosPropuesta(tipoArchivoPropuesta(archivo)), body: archivo
        };
        if (esProyectoEditando(id)) aviso.textContent = 'Subiendo página ' + n + ' de ' + archivos.length + '…';
        try {
          await pedir(ruta, opciones).catch(function () { return pedir(ruta, opciones); });
        } catch {
          fallos.push(n);
        }
        if (esProyectoEditando(id)) progreso.value = n;
      }
      if (esProyectoEditando(id)) {
        await cargarPropuestaAdmin(id, true);
        if (esProyectoEditando(id) && epCargada) {
          aviso.textContent = fallos.length
            ? 'No se pudieron subir las páginas ' + fallos.join(', ') + '.'
            : 'Páginas subidas: ' + archivos.length + '.';
        }
      }
    } finally {
      epOcupada = false;
      actualizarCamposPropuesta();
    }
  }

  /* ---- Foto de portada (hero) del proyecto ---- */

  var HERO_MAX_BYTES = 900 * 1024;

  function rutaHeroAdmin(id) {
    return '/api/avances/proyectos/' + id + '/hero';
  }

  function marcarHeroProyecto(id, tiene) {
    if (avProyectoEditando && Number(avProyectoEditando.id) === Number(id)) {
      avProyectoEditando.hero = tiene === true;
    }
    avProyectos.forEach(function (proyecto) {
      if (Number(proyecto.id) === Number(id)) proyecto.hero = tiene === true;
    });
  }

  function actualizarBotonesHero() {
    var boton = porId('eh-elegir');
    var quitar = porId('eh-quitar');
    var reintentar = porId('eh-reintentar');
    var miniatura = porId('eh-miniatura');
    var imagen = porId('eh-imagen');
    if (!boton || !quitar || !reintentar || !miniatura || !imagen) return;
    var tiene = !!(avProyectoEditando && avProyectoEditando.hero);
    boton.textContent = tiene ? 'Cambiar foto' : 'Poner foto de portada';
    boton.disabled = ehOcupada;
    quitar.hidden = !tiene;
    quitar.disabled = ehOcupada;
    reintentar.hidden = !ehPendiente;
    reintentar.disabled = ehOcupada;
    miniatura.hidden = !tiene;
    if (tiene) {
      var url = rutaHeroAdmin(avProyectoEditando.id) + '?v=' + ehVersion;
      if (imagen.getAttribute('src') !== url) imagen.src = url;
    } else {
      imagen.removeAttribute('src');
    }
  }

  function lienzoABlob(lienzo, tipo, calidad) {
    return new Promise(function (resolve) {
      lienzo.toBlob(resolve, tipo, calidad);
    });
  }

  async function reducirHero(archivo) {
    var imagen = await decodificarFoto(archivo);
    var lienzo = document.createElement('canvas');
    try {
      if (!imagen.ancho || !imagen.alto) throw new Error('imagen vacía');
      var lados = [1800, 1600, 1400, 1200, 1024, 800];
      var calidades = [0.8, 0.7, 0.6, 0.5, 0.4];
      for (var i = 0; i < lados.length; i += 1) {
        var escala = Math.min(1, lados[i] / Math.max(imagen.ancho, imagen.alto));
        lienzo.width = Math.max(1, Math.round(imagen.ancho * escala));
        lienzo.height = Math.max(1, Math.round(imagen.alto * escala));
        var contexto = lienzo.getContext('2d');
        contexto.fillStyle = '#fff';
        contexto.fillRect(0, 0, lienzo.width, lienzo.height);
        contexto.drawImage(imagen.fuente, 0, 0, lienzo.width, lienzo.height);
        var soportaWebp = false;
        for (var j = 0; j < calidades.length; j += 1) {
          var salida = await lienzoABlob(lienzo, 'image/webp', calidades[j]);
          if (!salida || salida.type !== 'image/webp') break;
          soportaWebp = true;
          if (salida.size <= HERO_MAX_BYTES) return salida;
        }
        if (soportaWebp) continue;
        for (var k = 0; k < calidades.length; k += 1) {
          var jpeg = await lienzoABlob(lienzo, 'image/jpeg', calidades[k]);
          if (!jpeg) throw new Error('no se pudo convertir');
          var partes = quitarMetadatos(new Uint8Array(await jpeg.arrayBuffer()));
          if (!partes) throw new Error('no se pudo convertir');
          var limpia = new Blob(partes, { type: 'image/jpeg' });
          if (limpia.size <= HERO_MAX_BYTES) return limpia;
        }
      }
      throw new Error('demasiado grande');
    } finally {
      lienzo.width = 0;
      lienzo.height = 0;
      imagen.liberar();
    }
  }

  async function subirHeroBlob(blob) {
    if (!avProyectoEditando || ehOcupada || !blob) return;
    var id = avProyectoEditando.id;
    var aviso = porId('eh-aviso');
    ehOcupada = true;
    ehPendiente = blob;
    aviso.textContent = 'Subiendo…';
    aviso.className = 'ayuda';
    actualizarBotonesHero();
    try {
      await pedir(rutaHeroAdmin(id), {
        method: 'PUT',
        headers: { 'Content-Type': blob.type, 'X-F33-Admin': '1', Accept: 'application/json' },
        body: blob
      });
      if (!esProyectoEditando(id)) return;
      ehPendiente = null;
      marcarHeroProyecto(id, true);
      ehVersion = Date.now();
      aviso.textContent = 'Foto de portada actualizada.';
      aviso.className = 'aviso-ok';
    } catch (error) {
      if (!esProyectoEditando(id)) return;
      var motivo = error && error.message ? error.message : '';
      if (motivo === 'migracion') {
        aviso.textContent = 'Falta aplicar la migración de la foto de portada en D1.';
      } else if (motivo === 'tamano') {
        aviso.textContent = 'La foto supera 900 KB aun reducida. Prueba con otra.';
      } else if (motivo === 'contenido' || motivo === 'imagen') {
        aviso.textContent = 'La foto debe ser JPEG o WebP válida. Prueba con otra.';
      } else {
        aviso.textContent = 'No se pudo subir la foto de portada. Revisa tu conexión y pulsa Reintentar.';
      }
      aviso.className = 'aviso-error';
    } finally {
      ehOcupada = false;
      actualizarBotonesHero();
    }
  }

  async function prepararYSubirHero(archivo) {
    if (!avProyectoEditando || ehOcupada) return;
    var id = avProyectoEditando.id;
    var aviso = porId('eh-aviso');
    ehOcupada = true;
    ehPendiente = null;
    aviso.textContent = 'Preparando foto…';
    aviso.className = 'ayuda';
    actualizarBotonesHero();
    var blob;
    try {
      blob = await reducirHero(archivo);
    } catch (error) {
      ehOcupada = false;
      if (esProyectoEditando(id)) {
        aviso.textContent = error && error.message === 'demasiado grande'
          ? 'La foto no se pudo reducir a menos de 900 KB. Prueba con otra.'
          : 'No se pudo leer esa imagen. Usa una foto JPEG, WebP o HEIC compatible con tu navegador.';
        aviso.className = 'aviso-error';
        actualizarBotonesHero();
      }
      return;
    }
    if (!esProyectoEditando(id)) {
      ehOcupada = false;
      actualizarBotonesHero();
      return;
    }
    ehOcupada = false;
    await subirHeroBlob(blob);
  }

  function quitarHeroProyecto() {
    if (!avProyectoEditando || ehOcupada) return;
    if (!window.confirm('¿Quitar la foto de portada? La cabecera volverá a verse como antes.')) return;
    var id = avProyectoEditando.id;
    var aviso = porId('eh-aviso');
    ehOcupada = true;
    ehPendiente = null;
    aviso.textContent = 'Quitando foto…';
    aviso.className = 'ayuda';
    actualizarBotonesHero();
    pedir(rutaHeroAdmin(id), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-F33-Admin': '1', Accept: 'application/json' },
      body: '{}'
    }).then(function () {
      if (!esProyectoEditando(id)) return;
      marcarHeroProyecto(id, false);
      ehVersion = Date.now();
      aviso.textContent = 'Foto de portada quitada.';
      aviso.className = 'aviso-ok';
    }).catch(function (error) {
      if (!esProyectoEditando(id)) return;
      aviso.textContent = error && error.message === 'migracion'
        ? 'Falta aplicar la migración de la foto de portada en D1.'
        : 'No se pudo quitar la foto de portada. Inténtalo de nuevo.';
      aviso.className = 'aviso-error';
    }).then(function () {
      ehOcupada = false;
      actualizarBotonesHero();
    });
  }

  function cuerpoProyectoFormulario() {
    return {
      cliente: porId('ed-cliente').value.trim(),
      titulo: porId('ed-titulo').value.trim(),
      ciudad: porId('ed-ciudad').value.trim(),
      correo: porId('ed-correo').value.trim(),
      telefono: porId('ed-telefono').value.trim(),
      semanas: Number(porId('ed-semanas').value),
      inicio: porId('ed-inicio').value,
      entrega: porId('ed-entrega').value,
      etapa: Number(porId('ed-etapa').value),
      porcentaje: Number(porId('ed-porcentaje').value),
      proximo_titulo: porId('ed-proximo-titulo').value.trim(),
      proximo_texto: porId('ed-proximo-texto').value.trim(),
      activo: porId('ed-activo').checked ? 1 : 0
    };
  }

  function guardarProyecto() {
    if (!avProyectoEditando) return;
    porId('ed-aviso').textContent = 'Guardando…';
    porId('ed-aviso').className = '';
    pedir('/api/avances/proyectos/' + avProyectoEditando.id, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify(cuerpoProyectoFormulario())
    }).then(function () {
      porId('ed-aviso').textContent = 'Cambios guardados.';
      porId('ed-aviso').className = 'aviso-ok';
      return cargarAvances();
    }).catch(function () {
      porId('ed-aviso').textContent = 'No se pudieron guardar los cambios. Revisa los campos.';
      porId('ed-aviso').className = 'aviso-error';
    });
  }

  function regenerarProyecto() {
    if (!avProyectoEditando) return;
    if (!window.confirm('¿Generar un enlace nuevo? El enlace anterior dejará de servir.')) return;
    pedir('/api/avances/proyectos/' + avProyectoEditando.id + '/regenerar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: '{}'
    }).then(function (datos) {
      avProyectoEditando.enlace = datos.enlace;
      porId('ed-aviso').textContent = 'Enlace regenerado. El anterior ya no funciona.';
      porId('ed-aviso').className = 'aviso-ok';
      mostrarResultado(datos.enlace, 'Enlace regenerado.');
      return cargarAvances();
    }).catch(function () {
      porId('ed-aviso').textContent = 'No se pudo regenerar el enlace.';
      porId('ed-aviso').className = 'aviso-error';
    });
  }

  function eliminarProyecto() {
    if (!avProyectoEditando) return;
    if (!window.confirm('¿Eliminar el proyecto de ' + avProyectoEditando.cliente +
        '? Se borran también sus avances, fotos y propuesta. No se puede deshacer.')) return;
    pedir('/api/avances/proyectos/' + avProyectoEditando.id, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: '{}'
    }).then(function () {
      cerrarDialogo('proyecto-dialog');
      avProyectoEditando = null;
      avisarAvance('Proyecto eliminado.', false);
      return cargarAvances();
    }).catch(function () {
      porId('ed-aviso').textContent = 'No se pudo eliminar el proyecto.';
      porId('ed-aviso').className = 'aviso-error';
    });
  }

  function abrirAvanceEdicion(avance) {
    avAvanceEditando = avance;
    porId('avance-dialog-titulo').textContent = 'Avance: ' + avance.titulo;
    porId('ea-titulo').value = avance.titulo;
    porId('ea-texto').value = avance.texto;
    porId('ea-fecha').value = avance.fecha;
    porId('ea-etapa').value = String(avance.etapa);
    porId('ea-porcentaje').value = String(avance.porcentaje);
    porId('ea-publicado').checked = !!avance.publicado;
    porId('ea-aviso').textContent = '';
    pintarFotosAvance(avance);
    abrirDialogo('avance-dialog');
  }

  function pintarFotosAvance(avance) {
    var caja = porId('ea-fotos');
    limpiar(caja);
    var fotos = Array.isArray(avance.fotos) ? avance.fotos : [];
    if (fotos.length === 0) {
      caja.appendChild(crear('p', 'meta', 'Sin fotos.'));
      return;
    }
    fotos.forEach(function (foto) {
      var figura = document.createElement('figure');
      var imagen = document.createElement('img');
      imagen.alt = 'Foto ' + foto.n;
      imagen.src = '/api/avances/' + avance.id + '/fotos/' + foto.n;
      figura.appendChild(imagen);
      var quitar = crear('button', 'peligro', 'Quitar ' + foto.n);
      quitar.type = 'button';
      quitar.addEventListener('click', function () { quitarFotoAvance(avance, foto.n, true); });
      figura.appendChild(quitar);
      caja.appendChild(figura);
    });
  }

  function guardarAvance() {
    if (!avAvanceEditando) return;
    porId('ea-aviso').textContent = 'Guardando…';
    porId('ea-aviso').className = '';
    pedir('/api/avances/' + avAvanceEditando.id, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        titulo: porId('ea-titulo').value.trim(),
        texto: porId('ea-texto').value.trim(),
        fecha: porId('ea-fecha').value,
        etapa: Number(porId('ea-etapa').value),
        porcentaje: Number(porId('ea-porcentaje').value),
        publicado: porId('ea-publicado').checked ? 1 : 0
      })
    }).then(function () {
      porId('ea-aviso').textContent = 'Avance guardado.';
      porId('ea-aviso').className = 'aviso-ok';
      return cargarNovedades(avProyectoId);
    }).catch(function () {
      porId('ea-aviso').textContent = 'No se pudo guardar el avance.';
      porId('ea-aviso').className = 'aviso-error';
    });
  }

  function borrarAvance(avance) {
    if (!window.confirm('¿Borrar el avance «' + avance.titulo + '» y sus fotos?')) return;
    pedir('/api/avances/' + avance.id, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: '{}'
    }).then(function () {
      cerrarDialogo('avance-dialog');
      return cargarNovedades(avProyectoId);
    }).catch(function () {
      avisarAvance('No se pudo borrar el avance.', true);
    });
  }

  function quitarFotoAvance(avance, n, enDialogo) {
    if (!window.confirm('¿Quitar la foto ' + n + '?')) return;
    pedir('/api/avances/' + avance.id + '/fotos/' + n, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: '{}'
    }).then(function () {
      avance.fotos = (avance.fotos || []).filter(function (foto) { return Number(foto.n) !== n; });
      if (enDialogo) pintarFotosAvance(avance);
      return cargarNovedades(avProyectoId);
    }).catch(function () {
      avisarAvance('No se pudo quitar la foto.', true);
    });
  }

  function abrirDialogo(id) {
    var dialogo = porId(id);
    if (typeof dialogo.showModal === 'function') {
      if (!dialogo.open) dialogo.showModal();
    } else {
      dialogo.setAttribute('open', 'open');
    }
  }

  function cerrarDialogo(id) {
    var dialogo = porId(id);
    if (typeof dialogo.close === 'function' && dialogo.open) dialogo.close();
    else dialogo.removeAttribute('open');
  }

  function mostrarResultado(enlace, texto) {
    var proyecto = proyectoSeleccionado();
    porId('av-resultado').hidden = false;
    porId('av-resultado-texto').textContent = texto + ' Enlace: ' + enlace + '.';
    var mensaje = proyecto
      ? 'Hola ' + proyecto.cliente + ', hay un avance nuevo de tu proyecto: ' + enlace
      : 'Hay un avance nuevo en tu proyecto: ' + enlace;
    var numero = proyecto ? telefonoWa(proyecto.telefono) : '';
    porId('av-wa').href = WA_BASE + numero + '?text=' + encodeURIComponent(mensaje);
    var correo = proyecto ? proyecto.correo : '';
    if (correo) {
      porId('av-mail').hidden = false;
      porId('av-mail').href = 'mailto:' + correo +
        '?subject=' + encodeURIComponent('Hay un avance nuevo en tu proyecto') +
        '&body=' + encodeURIComponent(mensaje);
    } else {
      porId('av-mail').hidden = true;
      porId('av-mail').removeAttribute('href');
    }
  }

  function leerDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var lector = new FileReader();
      lector.onload = function () { resolve(String(lector.result)); };
      lector.onerror = reject;
      lector.readAsDataURL(blob);
    });
  }

  function quitarMetadatos(bytes) {
    if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    var partes = [bytes.subarray(0, 2)];
    var i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xFF) return null;
      while (bytes[i + 1] === 0xFF) i += 1;
      var marca = bytes[i + 1];
      if (marca === 0xDA) {
        partes.push(bytes.subarray(i));
        return partes;
      }
      if (marca === 0x01 || (marca >= 0xD0 && marca <= 0xD7)) {
        partes.push(bytes.subarray(i, i + 2));
        i += 2;
        continue;
      }
      var tramo = bytes[i + 2] * 256 + bytes[i + 3];
      if (!(tramo >= 2) || i + 2 + tramo > bytes.length) return null;
      if (marca !== 0xE1 && marca !== 0xED) partes.push(bytes.subarray(i, i + 2 + tramo));
      i += 2 + tramo;
    }
    return null;
  }

  async function decodificarFoto(archivo) {
    if (typeof createImageBitmap === 'function') {
      try {
        var mapa = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
        return {
          fuente: mapa, ancho: mapa.width, alto: mapa.height,
          liberar: function () { if (mapa.close) mapa.close(); }
        };
      } catch (error) { /* se intenta con img */ }
    }
    var url = URL.createObjectURL(archivo);
    var imagen = new Image();
    try {
      await new Promise(function (resolve, reject) {
        imagen.onload = resolve;
        imagen.onerror = reject;
        imagen.src = url;
      });
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
    return {
      fuente: imagen, ancho: imagen.naturalWidth, alto: imagen.naturalHeight,
      liberar: function () { URL.revokeObjectURL(url); }
    };
  }

  async function reducirFoto(archivo) {
    var imagen = await decodificarFoto(archivo);
    var lienzo = document.createElement('canvas');
    var lados = [1600, 1280, 1024, 800, 640];
    var calidades = [0.8, 0.7, 0.6, 0.5];
    try {
      if (!imagen.ancho || !imagen.alto) throw new Error('imagen vacía');
      for (var i = 0; i < lados.length; i += 1) {
        var escala = Math.min(1, lados[i] / Math.max(imagen.ancho, imagen.alto));
        lienzo.width = Math.max(1, Math.round(imagen.ancho * escala));
        lienzo.height = Math.max(1, Math.round(imagen.alto * escala));
        var contexto = lienzo.getContext('2d');
        contexto.fillStyle = '#fff';
        contexto.fillRect(0, 0, lienzo.width, lienzo.height);
        contexto.drawImage(imagen.fuente, 0, 0, lienzo.width, lienzo.height);
        for (var j = 0; j < calidades.length; j += 1) {
          var salida = await new Promise(function (resolve) {
            lienzo.toBlob(resolve, 'image/jpeg', calidades[j]);
          });
          if (!salida) throw new Error('no se pudo convertir');
          var partes = quitarMetadatos(new Uint8Array(await salida.arrayBuffer()));
          if (!partes) throw new Error('no se pudo convertir');
          var limpia = new Blob(partes, { type: 'image/jpeg' });
          if (limpia.size <= 600 * 1024) return limpia;
        }
      }
      throw new Error('demasiado grande');
    } finally {
      lienzo.width = 0;
      lienzo.height = 0;
      imagen.liberar();
    }
  }

  function agregarFotos(lista) {
    var archivos = Array.prototype.slice.call(lista || []);
    var aviso = porId('av-fotos-aviso');
    if (archivos.length === 0) return;
    aviso.textContent = 'Preparando fotos…';
    var pendientes = archivos.slice(0, Math.max(0, 6 - avFotos.length));
    if (archivos.length > pendientes.length) {
      aviso.textContent = 'Solo caben 6 fotos por avance.';
    }
    var cadena = Promise.resolve();
    pendientes.forEach(function (archivo) {
      cadena = cadena.then(function () {
        if (!/^image\\//.test(archivo.type)) return null;
        return reducirFoto(archivo).then(function (blob) {
          return leerDataURL(blob).then(function (url) {
            avFotos.push({ blob: blob, url: url, interno: false });
          });
        }).catch(function () {
          aviso.textContent = 'Una foto no se pudo preparar; intenta con otra.';
        });
      });
    });
    cadena.then(function () {
      porId('av-fotos').value = '';
      pintarMiniaturas();
      if (aviso.textContent === 'Preparando fotos…') aviso.textContent = '';
    });
  }

  function pintarMiniaturas() {
    var caja = porId('av-miniaturas');
    limpiar(caja);
    avFotos.forEach(function (foto, indice) {
      var figura = crear('figure', 'miniatura');
      var imagen = document.createElement('img');
      imagen.alt = 'Foto ' + (indice + 1) + ' lista para publicar';
      imagen.src = foto.url;
      figura.appendChild(imagen);
      var quitar = crear('button', 'quitar', '×');
      quitar.type = 'button';
      quitar.setAttribute('aria-label', 'Quitar foto ' + (indice + 1));
      quitar.addEventListener('click', function () {
        avFotos.splice(indice, 1);
        pintarMiniaturas();
      });
      figura.appendChild(quitar);
      var etiqueta = document.createElement('label');
      var casilla = document.createElement('input');
      casilla.type = 'checkbox';
      casilla.checked = foto.interno;
      casilla.addEventListener('change', function () { foto.interno = casilla.checked; });
      etiqueta.appendChild(casilla);
      etiqueta.appendChild(document.createTextNode('Solo interno'));
      figura.appendChild(etiqueta);
      caja.appendChild(figura);
    });
  }

  function subirFotos(avanceId) {
    var fallos = 0;
    var cadena = Promise.resolve();
    avFotos.forEach(function (foto, indice) {
      cadena = cadena.then(function () {
        var n = indice + 1;
        return fetch('/api/avances/' + avanceId + '/fotos?n=' + n +
          (foto.interno ? '&interno=1' : ''), {
          method: 'POST',
          headers: {
            'Content-Type': 'image/jpeg',
            'X-F33-Admin': '1',
            Accept: 'application/json'
          },
          body: foto.blob
        }).then(function (respuesta) {
          if (!respuesta.ok) fallos += 1;
        }).catch(function () { fallos += 1; });
      });
    });
    return cadena.then(function () { return fallos; });
  }

  function publicarAvance() {
    var proyecto = proyectoSeleccionado();
    if (!proyecto) {
      avisarAvance('Primero agrega o elige un proyecto.', true);
      return;
    }
    var titulo = porId('av-titulo').value.trim();
    var texto = porId('av-texto').value.trim();
    if (!titulo || !texto) {
      avisarAvance('Escribe un título y un mensaje.', true);
      return;
    }
    var boton = porId('av-publicar');
    boton.disabled = true;
    avisarAvance('Publicando…', false);

    var datos = {
      titulo: titulo,
      texto: texto,
      etapa: avEtapa,
      porcentaje: Number(porId('av-porcentaje').value),
      avisar_correo: porId('av-avisar').checked
    };
    if (porId('av-fecha').value) datos.fecha = porId('av-fecha').value;

    pedir('/api/avances/proyectos/' + proyecto.id + '/avances', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify(datos)
    }).then(function (resultado) {
      return subirFotos(resultado.id).then(function (fallos) {
        var mensaje = 'Avance publicado.';
        if (fallos > 0) mensaje += ' ' + fallos + ' foto(s) no se pudieron subir.';
        if (resultado.aviso && resultado.aviso.enviado) mensaje += ' Aviso por correo enviado.';
        avisarAvance(mensaje, fallos > 0);
        mostrarResultado(resultado.enlace, mensaje);
        porId('av-titulo').value = '';
        porId('av-texto').value = '';
        porId('av-fotos').value = '';
        avFotos = [];
        pintarMiniaturas();
        porId('av-fotos-aviso').textContent = '';
        return cargarAvances();
      });
    }).catch(function () {
      avisarAvance('No se pudo publicar el avance. Revisa los campos e intenta de nuevo.', true);
    }).then(function () {
      boton.disabled = false;
    });
  }

  function crearProyectoFormulario(evento) {
    evento.preventDefault();
    var aviso = porId('np-aviso');
    aviso.textContent = 'Creando…';
    aviso.className = '';
    var datos = {
      cliente: porId('np-cliente').value.trim(),
      titulo: porId('np-titulo').value.trim(),
      ciudad: porId('np-ciudad').value.trim(),
      correo: porId('np-correo').value.trim(),
      telefono: porId('np-telefono').value.trim(),
      semanas: Number(porId('np-semanas').value),
      inicio: porId('np-inicio').value,
      entrega: porId('np-entrega').value
    };
    pedir('/api/avances/proyectos', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-F33-Admin': '1',
        Accept: 'application/json'
      },
      body: JSON.stringify(datos)
    }).then(function (resultado) {
      aviso.textContent = 'Proyecto creado. Enlace listo para copiar.';
      aviso.className = 'aviso-ok';
      porId('av-form-proyecto').reset();
      avProyectoId = Number(resultado.id);
      porId('av-nuevo').open = false;
      return cargarAvances().then(function () {
        mostrarResultado(resultado.enlace, 'Proyecto creado.');
      });
    }).catch(function () {
      aviso.textContent = 'No se pudo crear. Revisa las fechas y el teléfono (solo dígitos).';
      aviso.className = 'aviso-error';
    });
  }

  pintarEtapas();

  porId('tab-envios').addEventListener('click', function () { irA('envios'); });
  porId('tab-avances').addEventListener('click', function () { irA('avances'); });
  porId('av-proyecto').addEventListener('change', function () {
    seleccionarProyecto(porId('av-proyecto').value);
  });
  porId('av-porcentaje').addEventListener('input', function () {
    porId('av-porcentaje-valor').textContent = porId('av-porcentaje').value + ' %';
  });
  porId('av-fotos').addEventListener('change', function () {
    agregarFotos(porId('av-fotos').files);
  });
  porId('av-publicar').addEventListener('click', publicarAvance);
  porId('av-preview').addEventListener('click', function () {
    var proyecto = proyectoSeleccionado();
    if (proyecto) window.open(proyecto.enlace, '_blank', 'noopener');
    else avisarAvance('Primero agrega o elige un proyecto.', true);
  });
  porId('av-form-proyecto').addEventListener('submit', crearProyectoFormulario);
  porId('ep-guardar').addEventListener('click', function () { guardarOBorrarPropuesta(false); });
  porId('ep-borrar').addEventListener('click', function () { guardarOBorrarPropuesta(true); });
  porId('ep-archivos').addEventListener('change', function () {
    var campo = porId('ep-archivos');
    subirPaginasPropuesta(campo.files);
    campo.value = '';
  });
  porId('ep-arrastrar').addEventListener('dragover', function (evento) { evento.preventDefault(); });
  porId('ep-arrastrar').addEventListener('drop', function (evento) {
    evento.preventDefault();
    subirPaginasPropuesta(evento.dataTransfer.files);
  });
  porId('eh-elegir').addEventListener('click', function () {
    if (!ehOcupada) porId('eh-archivo').click();
  });
  porId('eh-archivo').addEventListener('change', function () {
    var campo = porId('eh-archivo');
    var archivo = campo.files && campo.files[0];
    campo.value = '';
    if (archivo) prepararYSubirHero(archivo);
  });
  porId('eh-quitar').addEventListener('click', quitarHeroProyecto);
  porId('eh-reintentar').addEventListener('click', function () {
    if (ehPendiente && !ehOcupada) subirHeroBlob(ehPendiente);
  });
  porId('ed-guardar').addEventListener('click', guardarProyecto);
  porId('ed-cerrar').addEventListener('click', function () { cerrarDialogo('proyecto-dialog'); });
  porId('ed-regenerar').addEventListener('click', regenerarProyecto);
  porId('ed-revocar').addEventListener('click', function () {
    if (avProyectoEditando) revocarProyecto(avProyectoEditando);
  });
  porId('ed-eliminar').addEventListener('click', eliminarProyecto);
  porId('ea-guardar').addEventListener('click', guardarAvance);
  porId('ea-cerrar').addEventListener('click', function () { cerrarDialogo('avance-dialog'); });
  porId('ea-borrar').addEventListener('click', function () {
    if (avAvanceEditando) borrarAvance(avAvanceEditando);
  });
  porId('proyecto-dialog').addEventListener('click', function (evento) {
    if (evento.target === porId('proyecto-dialog')) cerrarDialogo('proyecto-dialog');
  });
  porId('avance-dialog').addEventListener('click', function (evento) {
    if (evento.target === porId('avance-dialog')) cerrarDialogo('avance-dialog');
  });

  cargarLista();
})();
</script>
</body>
</html>`;

// ---- src/admin.js ----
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

