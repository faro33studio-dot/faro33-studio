/* Pases de Apple Wallet y Google Wallet para la página de avance.
 *
 * Módulo puro y autocontenido, como el resto de src/lib: no usa `import` porque
 * build.mjs lo concatena dentro de dist/intake.worker.js. Aquí no hay red ni
 * secretos: las llaves y certificados llegan siempre como argumentos.
 *
 * Decisiones del dueño que este archivo hace cumplir:
 *   - El avance (%) sale de la etapa, nunca del campo `porcentaje`.
 *   - Solo el cambio de etapa notifica; novedad y próxima visita se actualizan
 *     en silencio.
 *   - El token del pase de Apple se deriva con HMAC y en D1 solo se guarda su
 *     SHA-256: nunca se almacena en claro.
 */

export const PASE_NOMBRE_ESTUDIO = 'FARO 33 STUDIO';
export const PASE_ESTUDIO = 'Arquitectura e interiorismo · Culiacán';
export const PASE_LEMA = 'Interiores que inspiran';
export const PASE_WHATSAPP = '526675402559';
export const PASE_ENLACE_BASE = 'https://faro33studio.com/avance/#t=';
export const PASE_LOGO_URL = 'https://faro33studio.com/assets/avance/pase-logo.png';
export const PASE_FONDO = '#13305C';
export const PASE_ETIQUETA = '#C9A86A';
export const PASE_TEXTO = '#F4EFE6';

const PASE_ETAPAS = [
  'Medición',
  'Diseño y aprobación',
  'Fabricación en taller',
  'Instalación',
  'Entrega y revisión'
];

/* Porcentaje por etapa en curso, según la decisión del dueño. */
const PASE_PORCENTAJES = [10, 30, 55, 85, 95];


function paseRecortar(valor, maximo) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  if (texto === '') return '';
  return texto.length > maximo ? texto.slice(0, maximo) : texto;
}

function paseEsObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function paseEstadoDe(etapa) {
  if (typeof etapa === 'string') return etapa;
  if (paseEsObjeto(etapa)) return etapa.estado;
  return '';
}

/**
 * Porcentaje derivado de las 5 etapas públicas (`ok|now|next`).
 * Acepta los objetos de `etapasPublicas` o una lista de estados.
 * Todas `ok` = 100; etapa en curso = 10/30/55/85/95; sin empezar = 0.
 */
export function porcentajeDeEtapas(etapas) {
  const lista = Array.isArray(etapas) ? etapas : [];
  if (lista.length === 0) return 0;
  const estados = lista.map(paseEstadoDe);
  if (estados.every(estado => estado === 'ok')) return 100;
  const enCurso = estados.indexOf('now');
  if (enCurso >= 0) {
    return enCurso < PASE_PORCENTAJES.length ? PASE_PORCENTAJES[enCurso] : 0;
  }
  const terminadas = estados.filter(estado => estado === 'ok').length;
  if (terminadas === 0) return 0;
  const indice = Math.min(terminadas - 1, PASE_PORCENTAJES.length - 1);
  return PASE_PORCENTAJES[indice];
}

function paseTextoDeNovedad(novedad) {
  if (typeof novedad === 'string') return paseRecortar(novedad, 240);
  if (!paseEsObjeto(novedad)) return '';
  const titulo = paseRecortar(novedad.titulo, 90);
  const texto = paseRecortar(novedad.texto, 160);
  if (titulo && texto) return titulo + ': ' + texto;
  return titulo || texto;
}

function paseVisitaDe(proximo) {
  if (typeof proximo === 'string') return paseRecortar(proximo, 120);
  if (!paseEsObjeto(proximo)) return '';
  const titulo = paseRecortar(proximo.titulo, 80);
  const texto = paseRecortar(proximo.texto, 120);
  if (titulo && texto) return titulo + ' · ' + texto;
  return titulo || texto;
}

function paseGarantiaDe(proyecto, titulo) {
  const explicita = Number(proyecto && (proyecto.garantiaMeses || proyecto.garantia_meses));
  const tipo = paseRecortar(proyecto && (proyecto.tipo || proyecto.categoria), 40);
  const esCocina = Boolean(proyecto && proyecto.cocina === true) ||
    /cocina/i.test(tipo) || /cocina/i.test(paseRecortar(titulo, 160));
  const meses = explicita === 3 || explicita === 6 ? explicita : (esCocina ? 6 : 3);
  return {
    meses,
    texto: meses === 6
      ? '6 meses en cocinas (instalación y herrajes).'
      : '3 meses de garantía general en mano de obra.',
    corto: meses === 6 ? '6 meses (cocinas)' : '3 meses'
  };
}

/**
 * Objeto neutro que consumen Apple y Google. La entrada es lo que ya produce
 * `GET /avance` (o el panel): título, etapa, etapas, próximo, novedades, url.
 */
export function datosDelPase(proyecto) {
  const entrada = paseEsObjeto(proyecto) ? proyecto : {};
  const titulo = paseRecortar(entrada.titulo || entrada.proyecto, 120) || 'Tu proyecto';
  const etapaIndice = Number.isInteger(Number(entrada.etapa)) && Number(entrada.etapa) >= 0 &&
    Number(entrada.etapa) < PASE_ETAPAS.length
    ? Number(entrada.etapa)
    : 0;

  let etapas = Array.isArray(entrada.etapas) ? entrada.etapas : null;
  if (!etapas) {
    etapas = PASE_ETAPAS.map((nombre, indice) => ({
      nombre,
      estado: indice < etapaIndice ? 'ok' : (indice === etapaIndice ? 'now' : 'next'),
      fecha: null
    }));
  }

  const etapaNombre = paseRecortar(
    (paseEsObjeto(etapas[etapaIndice]) && etapas[etapaIndice].nombre) ||
    entrada.etapaNombre || PASE_ETAPAS[etapaIndice],
    80
  );

  let novedad = paseTextoDeNovedad(entrada.novedad);
  if (!novedad && Array.isArray(entrada.novedades) && entrada.novedades.length > 0) {
    novedad = paseTextoDeNovedad(entrada.novedades[0]);
  }
  if (!novedad) novedad = 'Todavía no hay novedades publicadas.';

  let url = paseRecortar(entrada.url || entrada.enlace, 500);
  if (!url && typeof entrada.token === 'string' && entrada.token !== '') {
    url = PASE_ENLACE_BASE + entrada.token;
  }
  if (!url) url = 'https://faro33studio.com/avance/';

  const garantia = paseGarantiaDe(entrada, titulo);
  const visita = paseVisitaDe(entrada.proximo ?? entrada.visita) || 'Por confirmar';

  return {
    proyecto: titulo,
    etapa: etapaNombre,
    etapaIndice,
    porcentaje: porcentajeDeEtapas(etapas),
    visita,
    novedad,
    url,
    garantia: garantia.texto,
    garantiaCorta: garantia.corto,
    garantiaMeses: garantia.meses,
    whatsapp: 'https://wa.me/' + PASE_WHATSAPP,
    estudio: PASE_ESTUDIO,
    lema: PASE_LEMA,
    marca: PASE_NOMBRE_ESTUDIO
  };
}

/* ------------------------------------------------------------------------- *
 * Apple Wallet · pass.json
 * ------------------------------------------------------------------------- */

function paseColorRgb(hex) {
  const limpio = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(limpio)) throw new Error('color_invalido');
  const numero = Number.parseInt(limpio, 16);
  return 'rgb(' + ((numero >> 16) & 255) + ',' + ((numero >> 8) & 255) + ',' + (numero & 255) + ')';
}

/**
 * pass.json de un pase `generic`. El único `changeMessage` está en la etapa:
 * Apple solo avisa cuando cambia ese campo.
 */
/** Enlace tocable para el reverso del pase de Apple (attributedValue admite <a href>). */
function paseEnlaceHtml(url, texto) {
  const u = paseRecortar(url, 500);
  if (!/^https:\/\//.test(u)) return paseRecortar(texto, 80);
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<a href="' + esc(u) + '">' + esc(texto) + '</a>';
}

export function passJson(datos, opciones = {}) {
  const d = paseEsObjeto(datos) ? datos : datosDelPase(datos);
  const passTypeIdentifier = paseRecortar(opciones.passTypeIdentifier, 160);
  const teamIdentifier = paseRecortar(opciones.teamIdentifier, 40);
  const serial = paseRecortar(opciones.serial, 120);
  const authenticationToken = paseRecortar(opciones.authenticationToken, 160);
  if (!passTypeIdentifier) throw new Error('pass_type_requerido');
  if (!teamIdentifier) throw new Error('team_requerido');
  if (!serial) throw new Error('serial_requerido');
  if (!authenticationToken) throw new Error('token_requerido');

  const fondo = paseColorRgb(PASE_FONDO);
  const etiqueta = paseColorRgb(PASE_ETIQUETA);
  const texto = paseColorRgb(PASE_TEXTO);

  const pase = {
    formatVersion: 1,
    passTypeIdentifier,
    teamIdentifier,
    serialNumber: serial,
    organizationName: PASE_NOMBRE_ESTUDIO,
    description: 'Avance de tu proyecto · ' + PASE_NOMBRE_ESTUDIO,
    logoText: PASE_NOMBRE_ESTUDIO,
    backgroundColor: fondo,
    foregroundColor: texto,
    labelColor: etiqueta,
    generic: {
      primaryFields: [
        {
          key: 'proyecto',
          label: 'PROYECTO',
          value: paseRecortar(d.proyecto, 120)
        }
      ],
      secondaryFields: [
        {
          key: 'etapa',
          label: 'ETAPA ACTUAL',
          value: paseRecortar(d.etapa, 80),
          changeMessage: 'Tu proyecto pasó a: %@'
        },
        {
          key: 'avance',
          label: 'AVANCE',
          value: String(d.porcentaje) + '%'
        }
      ],
      auxiliaryFields: [
        {
          key: 'visita',
          label: 'PRÓXIMA VISITA',
          value: paseRecortar(d.visita, 120)
        },
        {
          key: 'garantia',
          label: 'GARANTÍA',
          value: paseRecortar(d.garantiaCorta, 40)
        }
      ],
      backFields: [
        {
          key: 'novedad',
          label: 'ÚLTIMA NOVEDAD',
          value: paseRecortar(d.novedad, 240)
        },
        {
          key: 'enlace',
          label: 'TU PÁGINA PRIVADA',
          value: paseRecortar(d.url, 500),
          attributedValue: paseEnlaceHtml(d.url, 'Ver mi avance completo')
        },
        {
          key: 'whatsapp',
          label: 'CONTACTO POR WHATSAPP',
          value: paseRecortar(d.whatsapp, 200),
          attributedValue: paseEnlaceHtml(d.whatsapp, 'Escribir al estudio')
        },
        {
          key: 'garantia_texto',
          label: 'GARANTÍA',
          value: paseRecortar(d.garantia, 160)
        },
        {
          key: 'estudio',
          label: 'ESTUDIO',
          value: PASE_ESTUDIO
        },
        {
          key: 'lema',
          label: 'LEMA',
          value: PASE_LEMA
        }
      ]
    },
    barcodes: [{
      format: 'PKBarcodeFormatQR',
      message: paseRecortar(d.url, 500),
      messageEncoding: 'iso-8859-1',
      altText: 'Ver mi avance'
    }]
  };

  if (opciones.webServiceURL) {
    pase.webServiceURL = paseRecortar(opciones.webServiceURL, 500);
    pase.authenticationToken = authenticationToken;
  }
  return pase;
}

/* ------------------------------------------------------------------------- *
 * PNG mínimo de prueba (fondo navy con «33» en latón). Las imágenes finales
 * se exportan del logo de ref/faro-logo.svg; estas solo sirven para pruebas.
 * ------------------------------------------------------------------------- */

function paseCrc32Tabla() {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tabla[n] = c >>> 0;
  }
  return tabla;
}

const PASE_CRC_TABLA = paseCrc32Tabla();

function paseCrc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = PASE_CRC_TABLA[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function paseAdler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function paseZlibGuardado(bytes) {
  const salida = [0x78, 0x01];
  let pos = 0;
  if (bytes.length === 0) {
    salida.push(0x01, 0x00, 0x00, 0xFF, 0xFF);
  }
  while (pos < bytes.length) {
    const bloque = bytes.subarray(pos, Math.min(pos + 65535, bytes.length));
    const final = pos + bloque.length >= bytes.length ? 1 : 0;
    salida.push(final, bloque.length & 0xFF, (bloque.length >>> 8) & 0xFF,
      (~bloque.length) & 0xFF, ((~bloque.length) >>> 8) & 0xFF);
    for (let i = 0; i < bloque.length; i += 1) salida.push(bloque[i]);
    pos += bloque.length;
  }
  const adler = paseAdler32(bytes);
  salida.push((adler >>> 24) & 0xFF, (adler >>> 16) & 0xFF, (adler >>> 8) & 0xFF, adler & 0xFF);
  return Uint8Array.from(salida);
}

function pasePngChunk(tipo, datos) {
  const tipoBytes = Uint8Array.from(String(tipo), letra => letra.charCodeAt(0));
  const contenido = new Uint8Array(tipoBytes.length + datos.length);
  contenido.set(tipoBytes, 0);
  contenido.set(datos, tipoBytes.length);
  const crc = paseCrc32(contenido);
  const salida = new Uint8Array(4 + contenido.length + 4);
  const vista = new DataView(salida.buffer);
  vista.setUint32(0, datos.length);
  salida.set(contenido, 4);
  vista.setUint32(4 + contenido.length, crc);
  return salida;
}

const PASE_GLIFO_3 = [
  '01110',
  '10001',
  '00001',
  '00110',
  '00001',
  '10001',
  '01110'
];

/** PNG RGB de prueba, sin dependencias: fondo navy y el texto en latón. */
export function pngDePrueba(ancho, alto, texto = '33') {
  const w = Math.max(8, Math.floor(Number(ancho) || 29));
  const h = Math.max(8, Math.floor(Number(alto) || 29));
  const letras = String(texto || '33');
  const unidadesAncho = letras.length * 5 + Math.max(0, letras.length - 1);
  const escala = Math.max(1, Math.floor(Math.min((w * 0.8) / unidadesAncho, (h * 0.7) / 7)));
  const anchoTexto = unidadesAncho * escala;
  const altoTexto = 7 * escala;
  const inicioX = Math.floor((w - anchoTexto) / 2);
  const inicioY = Math.floor((h - altoTexto) / 2);

  const fondo = [0x13, 0x30, 0x5C];
  const tinta = [0xC9, 0xA8, 0x6A];
  const filas = [];
  for (let y = 0; y < h; y += 1) {
    const fila = new Uint8Array(1 + w * 3);
    for (let x = 0; x < w; x += 1) {
      let color = fondo;
      const relativoX = x - inicioX;
      const relativoY = y - inicioY;
      if (relativoX >= 0 && relativoY >= 0 &&
          relativoX < anchoTexto && relativoY < altoTexto) {
        const letra = Math.floor(relativoX / ((5 + 1) * escala));
        const dentroLetra = relativoX - letra * (5 + 1) * escala;
        const columna = Math.floor(dentroLetra / escala);
        const filaGlifo = Math.floor(relativoY / escala);
        if (letra < letras.length && letras[letra] === '3' && columna >= 0 && columna < 5 &&
            filaGlifo >= 0 && filaGlifo < 7 && PASE_GLIFO_3[filaGlifo][columna] === '1') {
          color = tinta;
        }
      }
      fila[1 + x * 3] = color[0];
      fila[2 + x * 3] = color[1];
      fila[3 + x * 3] = color[2];
    }
    filas.push(fila);
  }

  const ihdr = new Uint8Array(13);
  const vistaIhdr = new DataView(ihdr.buffer);
  vistaIhdr.setUint32(0, w);
  vistaIhdr.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const crudo = new Uint8Array(filas.reduce((total, fila) => total + fila.length, 0));
  let pos = 0;
  for (const fila of filas) {
    crudo.set(fila, pos);
    pos += fila.length;
  }

  const firma = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const partes = [
    firma,
    pasePngChunk('IHDR', ihdr),
    pasePngChunk('IDAT', paseZlibGuardado(crudo)),
    pasePngChunk('IEND', new Uint8Array(0))
  ];
  return paseConcat(partes);
}

/* ------------------------------------------------------------------------- *
 * ASN.1 / DER mínimo para CMS/PKCS#7 SignedData (detached).
 * ------------------------------------------------------------------------- */

function paseConcat(partes) {
  const total = partes.reduce((suma, parte) => suma + parte.length, 0);
  const salida = new Uint8Array(total);
  let pos = 0;
  for (const parte of partes) {
    salida.set(parte, pos);
    pos += parte.length;
  }
  return salida;
}

function paseDerLongitud(largo) {
  if (largo < 0x80) return Uint8Array.from([largo]);
  const bytes = [];
  let valor = largo;
  while (valor > 0) {
    bytes.unshift(valor & 0xFF);
    valor = Math.floor(valor / 256);
  }
  bytes.unshift(0x80 | bytes.length);
  return Uint8Array.from(bytes);
}

function paseDer(tag, contenido) {
  const cuerpo = contenido || new Uint8Array(0);
  return paseConcat([Uint8Array.from([tag]), paseDerLongitud(cuerpo.length), cuerpo]);
}

function paseDerSecuencia(...partes) {
  return paseDer(0x30, paseConcat(partes));
}

function paseDerConjunto(...partes) {
  const ordenadas = partes.slice().sort(paseCompararBytes);
  return paseDer(0x31, paseConcat(ordenadas));
}

function paseDerContexto(numero, contenido) {
  return paseDer(0xA0 | numero, contenido);
}

function paseDerEntero(valor) {
  let numero = Math.max(0, Math.floor(Number(valor) || 0));
  const bytes = [];
  do {
    bytes.unshift(numero & 0xFF);
    numero = Math.floor(numero / 256);
  } while (numero > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return paseDer(0x02, Uint8Array.from(bytes));
}

function paseDerOid(oid) {
  const arcos = String(oid).split('.').map(Number);
  const bytes = [40 * arcos[0] + arcos[1]];
  for (const arco of arcos.slice(2)) {
    const grupo = [];
    let valor = arco;
    do {
      grupo.unshift(valor & 0x7F);
      valor = Math.floor(valor / 128);
    } while (valor > 0);
    for (let i = 0; i < grupo.length - 1; i += 1) bytes.push(grupo[i] | 0x80);
    bytes.push(grupo[grupo.length - 1]);
  }
  return paseDer(0x06, Uint8Array.from(bytes));
}

function paseDerOctetos(bytes) {
  return paseDer(0x04, bytes);
}

function paseDerNulo() {
  return Uint8Array.from([0x05, 0x00]);
}

function paseDerUtc(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha || Date.now());
  const dos = numero => String(numero).padStart(2, '0');
  const anio = dos(d.getUTCFullYear() % 100);
  const texto = anio + dos(d.getUTCMonth() + 1) + dos(d.getUTCDate()) +
    dos(d.getUTCHours()) + dos(d.getUTCMinutes()) + dos(d.getUTCSeconds()) + 'Z';
  return paseDer(0x17, Uint8Array.from(texto, letra => letra.charCodeAt(0)));
}

function paseCompararBytes(a, b) {
  const minimo = Math.min(a.length, b.length);
  for (let i = 0; i < minimo; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

function paseLeerTlv(bytes, posicion) {
  if (!(bytes instanceof Uint8Array) || posicion < 0 || posicion + 2 > bytes.length) {
    throw new Error('der_invalido');
  }
  const tag = bytes[posicion];
  let pos = posicion + 1;
  let largo = bytes[pos];
  pos += 1;
  if (largo & 0x80) {
    const cuantos = largo & 0x7F;
    if (cuantos === 0 || cuantos > 4 || pos + cuantos > bytes.length) throw new Error('der_invalido');
    largo = 0;
    for (let i = 0; i < cuantos; i += 1) largo = (largo * 256) + bytes[pos + i];
    pos += cuantos;
  }
  const fin = pos + largo;
  if (fin > bytes.length) throw new Error('der_invalido');
  return { tag, inicio: posicion, contenido: pos, fin };
}

function pasePemAder(pem) {
  const texto = String(pem || '').replace(/\\n/g, '\n');
  const coincidencia = texto.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END [A-Z0-9 ]+-----/);
  if (!coincidencia) throw new Error('pem_invalido');
  const etiqueta = coincidencia[1].trim();
  const limpio = coincidencia[2].replace(/\s+/g, '');
  if (limpio === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(limpio)) throw new Error('pem_invalido');
  let binario;
  try {
    binario = atob(limpio);
  } catch {
    throw new Error('pem_invalido');
  }
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return { etiqueta, der: bytes };
}

function paseCertificadoDePem(pem) {
  const { der } = pasePemAder(pem);
  const certificado = paseLeerTlv(der, 0);
  if (certificado.tag !== 0x30) throw new Error('certificado_invalido');
  const tbs = paseLeerTlv(der, certificado.contenido);
  if (tbs.tag !== 0x30) throw new Error('certificado_invalido');
  let pos = tbs.contenido;
  let primero = paseLeerTlv(der, pos);
  if (primero.tag === 0xA0) {
    pos = primero.fin;
    primero = paseLeerTlv(der, pos);
  }
  if (primero.tag !== 0x02) throw new Error('certificado_invalido');
  const serial = der.slice(primero.inicio, primero.fin);
  pos = primero.fin;
  const algoritmo = paseLeerTlv(der, pos);
  pos = algoritmo.fin;
  const emisor = paseLeerTlv(der, pos);
  if (emisor.tag !== 0x30) throw new Error('certificado_invalido');
  const issuer = der.slice(emisor.inicio, emisor.fin);
  return { der, serial, issuer };
}

async function paseImportarLlaveRsa(keyPem) {
  const { etiqueta, der } = pasePemAder(keyPem);
  let pkcs8 = der;
  if (etiqueta === 'RSA PRIVATE KEY') {
    pkcs8 = paseDerSecuencia(
      paseDerEntero(0),
      paseDerSecuencia(paseDerOid('1.2.840.113549.1.1.1'), paseDerNulo()),
      paseDerOctetos(der)
    );
  }
  return crypto.subtle.importKey(
    'pkcs8', pkcs8,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign']
  );
}

function paseHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function paseSha256(texto) {
  const bytes = typeof texto === 'string' ? new TextEncoder().encode(texto) : texto;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function paseSha1(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
}

const PASE_ALG_SHA256 = paseDerSecuencia(paseDerOid('2.16.840.1.101.3.4.2.1'), paseDerNulo());
const PASE_ALG_RSA_SHA256 = paseDerSecuencia(
  paseDerOid('1.2.840.113549.1.1.11'), paseDerNulo()
);
const PASE_OID_DATA = paseDerOid('1.2.840.113549.1.7.1');
const PASE_OID_SIGNED_DATA = paseDerOid('1.2.840.113549.1.7.2');

function paseAtributoFirmado(oid, valor) {
  return paseDerSecuencia(paseDerOid(oid), paseDerConjunto(valor));
}

/**
 * CMS/PKCS#7 SignedData detached en DER sobre `contenido`.
 * Atributos firmados: contentType, signingTime y messageDigest (SHA-256).
 * Incluye el certificado firmante y el certificado WWDR (o CA de prueba).
 */
export async function crearFirmaCms(contenido, certificados, opciones = {}) {
  const bytes = contenido instanceof Uint8Array ? contenido : new Uint8Array(contenido);
  const firmante = paseCertificadoDePem(certificados.certPem);
  const wwdr = paseCertificadoDePem(certificados.wwdrPem);
  const llave = await paseImportarLlaveRsa(certificados.keyPem);

  const digest = await paseSha256(bytes);
  const atributos = [
    paseAtributoFirmado('1.2.840.113549.1.9.3', PASE_OID_DATA),
    paseAtributoFirmado('1.2.840.113549.1.9.4', paseDerOctetos(digest)),
    paseAtributoFirmado('1.2.840.113549.1.9.5', paseDerUtc(opciones.ahora || Date.now()))
  ];
  const conjunto = paseDerConjunto(...atributos);
  const firma = new Uint8Array(await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' }, llave, conjunto
  ));

  /* En SignerInfo los atributos firmados van con etiqueta [0] IMPLICIT; la
   * firma se calculó sobre la etiqueta SET OF, como manda PKCS#7. */
  const atributosImplicitos = conjunto.slice();
  atributosImplicitos[0] = 0xA0;

  const informacionFirmante = paseDerSecuencia(
    paseDerEntero(1),
    paseDerSecuencia(firmante.issuer, firmante.serial),
    PASE_ALG_SHA256,
    atributosImplicitos,
    PASE_ALG_RSA_SHA256,
    paseDerOctetos(firma)
  );

  const conjuntoCertificados = paseDerContexto(0, paseConcat(
    [firmante.der, wwdr.der].sort(paseCompararBytes)
  ));
  const datosFirmados = paseDerSecuencia(
    paseDerEntero(1),
    paseDerConjunto(PASE_ALG_SHA256),
    paseDerSecuencia(PASE_OID_DATA),
    conjuntoCertificados,
    paseDerConjunto(informacionFirmante)
  );
  return paseDerSecuencia(PASE_OID_SIGNED_DATA, paseDerContexto(0, datosFirmados));
}

/* ------------------------------------------------------------------------- *
 * ZIP (método store) para el .pkpass
 * ------------------------------------------------------------------------- */

function paseBytesZip(archivos) {
  const locales = [];
  const centrales = [];
  let offset = 0;
  const hora = 0;
  const fecha = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const archivo of archivos) {
    const nombre = Uint8Array.from(archivo.nombre, letra => letra.charCodeAt(0));
    const datos = archivo.datos;
    const crc = paseCrc32(datos);
    const local = new Uint8Array(30 + nombre.length);
    const vista = new DataView(local.buffer);
    vista.setUint32(0, 0x04034B50, true);
    vista.setUint16(4, 20, true);
    vista.setUint16(6, 0x0800, true);
    vista.setUint16(8, 0, true);
    vista.setUint16(10, hora, true);
    vista.setUint16(12, fecha, true);
    vista.setUint32(14, crc, true);
    vista.setUint32(18, datos.length, true);
    vista.setUint32(22, datos.length, true);
    vista.setUint16(26, nombre.length, true);
    vista.setUint16(28, 0, true);
    local.set(nombre, 30);
    locales.push(local, datos);

    const central = new Uint8Array(46 + nombre.length);
    const vistaCentral = new DataView(central.buffer);
    vistaCentral.setUint32(0, 0x02014B50, true);
    vistaCentral.setUint16(4, 20, true);
    vistaCentral.setUint16(6, 20, true);
    vistaCentral.setUint16(8, 0x0800, true);
    vistaCentral.setUint16(10, 0, true);
    vistaCentral.setUint16(12, hora, true);
    vistaCentral.setUint16(14, fecha, true);
    vistaCentral.setUint32(16, crc, true);
    vistaCentral.setUint32(20, datos.length, true);
    vistaCentral.setUint32(24, datos.length, true);
    vistaCentral.setUint16(28, nombre.length, true);
    vistaCentral.setUint16(30, 0, true);
    vistaCentral.setUint16(32, 0, true);
    vistaCentral.setUint16(34, 0, true);
    vistaCentral.setUint16(36, 0, true);
    vistaCentral.setUint32(38, 0, true);
    vistaCentral.setUint32(42, offset, true);
    central.set(nombre, 46);
    centrales.push(central);
    offset += local.length + datos.length;
  }

  const centralBytes = paseConcat(centrales);
  const fin = new Uint8Array(22);
  const vistaFin = new DataView(fin.buffer);
  vistaFin.setUint32(0, 0x06054B50, true);
  vistaFin.setUint16(8, archivos.length, true);
  vistaFin.setUint16(10, archivos.length, true);
  vistaFin.setUint32(12, centralBytes.length, true);
  vistaFin.setUint32(16, offset, true);
  return paseConcat([...locales, centralBytes, fin]);
}

function paseImagen(valor, ancho, alto, texto) {
  if (valor instanceof Uint8Array) return valor;
  if (valor instanceof ArrayBuffer) return new Uint8Array(valor);
  if (ArrayBuffer.isView(valor)) return new Uint8Array(valor.buffer, valor.byteOffset, valor.byteLength);
  if (typeof valor === 'string' && valor !== '') {
    const sinPrefijo = valor.startsWith('data:') && valor.includes(',')
      ? valor.slice(valor.indexOf(',') + 1)
      : valor;
    const limpio = sinPrefijo.replace(/\s+/g, '');
    const binario = atob(limpio);
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
    return bytes;
  }
  return pngDePrueba(ancho, alto, texto);
}

/**
 * Construye los bytes de un `.pkpass` (ZIP con pass.json, iconos, logo,
 * manifest.json y signature CMS detached).
 */
export async function crearPkpass(entrada = {}) {
  const pass = entrada.passJson;
  if (!paseEsObjeto(pass)) throw new Error('pass_json_requerido');
  for (const campo of ['passTypeIdentifier', 'teamIdentifier', 'serialNumber']) {
    if (typeof pass[campo] !== 'string' || pass[campo].trim() === '') {
      throw new Error(campo + '_requerido');
    }
  }
  const certificados = {
    certPem: entrada.certPem,
    keyPem: entrada.keyPem,
    wwdrPem: entrada.wwdrPem
  };
  if (!certificados.certPem || !certificados.keyPem || !certificados.wwdrPem) {
    throw new Error('certificados_requeridos');
  }
  const imagenes = paseEsObjeto(entrada.imagenes) ? entrada.imagenes : {};
  const archivos = [
    { nombre: 'pass.json', datos: new TextEncoder().encode(JSON.stringify(pass)) },
    { nombre: 'icon.png', datos: paseImagen(imagenes['icon.png'] || imagenes.icon, 29, 29, '33') },
    { nombre: 'icon@2x.png', datos: paseImagen(imagenes['icon@2x.png'] || imagenes.icon2x, 58, 58, '33') },
    { nombre: 'logo.png', datos: paseImagen(imagenes['logo.png'] || imagenes.logo, 160, 50, '33') },
    { nombre: 'logo@2x.png', datos: paseImagen(imagenes['logo@2x.png'] || imagenes.logo2x, 320, 100, '33') }
  ];

  const manifiesto = {};
  for (const archivo of archivos) {
    manifiesto[archivo.nombre] = paseHex(await paseSha1(archivo.datos));
  }
  const manifiestoBytes = new TextEncoder().encode(JSON.stringify(manifiesto));
  archivos.push({ nombre: 'manifest.json', datos: manifiestoBytes });

  const firma = await crearFirmaCms(manifiestoBytes, certificados, { ahora: entrada.ahora });
  archivos.push({ nombre: 'signature', datos: firma });
  return paseBytesZip(archivos);
}

/* ------------------------------------------------------------------------- *
 * Servicio web de Apple (PassKit) sobre D1
 * ------------------------------------------------------------------------- */

function paseIguales(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diferencia = 0;
  for (let i = 0; i < a.length; i += 1) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferencia === 0;
}

function paseB64url(bytes) {
  let binario = '';
  const bloque = 0x8000;
  for (let i = 0; i < bytes.length; i += bloque) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloque));
  }
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function paseDeb64(texto) {
  const limpio = String(texto || '').replace(/\s+/g, '');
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

/** SHA-256 en hex del token del pase. Es lo único que se guarda en D1. */
export async function hashTokenPase(token) {
  return paseHex(await paseSha256(String(token || '')));
}

/**
 * Código de un solo uso para descargar el pase de Apple desde una navegación
 * del iPhone. Son 32 bytes aleatorios (256 bits) en base64url: 43 caracteres.
 */
export function codigoPaseNuevo() {
  return paseB64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Formato estricto del código; no comprueba si existe ni si sigue vigente. */
export function codigoPaseValido(codigo) {
  return typeof codigo === 'string' && /^[A-Za-z0-9_-]{43}$/.test(codigo);
}

/**
 * Token de autenticación del pase, derivado con HMAC del serial. Se puede
 * reconstruir (para firmar el pase) sin guardarlo en claro: D1 solo tiene su hash.
 */
export async function tokenDePase(entorno, serial) {
  const texto = 'pase-apple:' + String(serial || '');
  if (typeof hmacHex === 'function') {
    return hmacHex(entorno && entorno.HMAC_KEY, texto);
  }
  const clave = await crypto.subtle.importKey(
    'raw', paseDeb64(entorno && entorno.HMAC_KEY),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const firma = await crypto.subtle.sign('HMAC', clave, new TextEncoder().encode(texto));
  return paseHex(new Uint8Array(firma));
}

export function configAppleCompleta(entorno) {
  const e = entorno || {};
  return Boolean(e.PASES_APPLE_CERT_PEM && e.PASES_APPLE_KEY_PEM &&
    e.PASES_APPLE_WWDR_PEM && e.PASES_APPLE_PASS_TYPE && e.PASES_APPLE_TEAM_ID);
}

export function configGoogleCompleta(entorno) {
  const e = entorno || {};
  return Boolean(e.PASES_GOOGLE_ISSUER_ID && e.PASES_GOOGLE_SA_EMAIL &&
    e.PASES_GOOGLE_SA_KEY_PEM);
}

function paseAhoraIso() {
  return new Date().toISOString();
}

async function pasePorSerial(entorno, tipo, serial) {
  return entorno.DB.prepare(
    'SELECT * FROM pases WHERE tipo = ? AND serial = ?'
  ).bind(tipo, serial).first();
}

/**
 * Asegura la fila del pase de Apple para un proyecto (serial estable). No
 * devuelve el token en claro: se recalcula con `tokenDePase` cuando hace falta.
 */
export async function asegurarPaseApple(entorno, opciones = {}) {
  const proyectoId = Number(opciones.proyectoId);
  if (!Number.isInteger(proyectoId) || proyectoId < 1) throw new Error('proyecto_invalido');
  const passType = paseRecortar(opciones.passType || entorno.PASES_APPLE_PASS_TYPE, 160);
  if (!passType) throw new Error('pass_type_requerido');
  const serial = paseRecortar(opciones.serial || ('F33-PASE-' + proyectoId), 120);
  const existente = await pasePorSerial(entorno, 'apple', serial);
  if (existente) return { ...existente, serial: existente.serial || serial };

  const token = await tokenDePase(entorno, serial);
  const ahora = paseAhoraIso();
  await entorno.DB.prepare(
    'INSERT INTO pases (proyecto_id, tipo, serial, pass_type, token_hash, creado_en, actualizado_en, activo) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
  ).bind(proyectoId, 'apple', serial, passType, await hashTokenPase(token), ahora, ahora).run();
  return await pasePorSerial(entorno, 'apple', serial);
}

/** Asegura la fila del pase de Google (no usa token: el enlace va firmado). */
export async function asegurarPaseGoogle(entorno, opciones = {}) {
  const proyectoId = Number(opciones.proyectoId);
  if (!Number.isInteger(proyectoId) || proyectoId < 1) throw new Error('proyecto_invalido');
  const serial = paseRecortar(opciones.serial || ('F33-G-' + proyectoId), 120);
  const passType = paseRecortar(
    opciones.passType || ((entorno.PASES_GOOGLE_ISSUER_ID || '') + '.faro33_avance'), 160);
  const existente = await pasePorSerial(entorno, 'google', serial);
  if (existente) return { ...existente, serial: existente.serial || serial };
  const ahora = paseAhoraIso();
  await entorno.DB.prepare(
    'INSERT INTO pases (proyecto_id, tipo, serial, pass_type, token_hash, creado_en, actualizado_en, activo) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
  ).bind(proyectoId, 'google', serial, passType, '', ahora, ahora).run();
  return await pasePorSerial(entorno, 'google', serial);
}

/** Marca el pase (y sus dispositivos) como actualizado; lo usará el panel. */
export async function marcarPaseActualizado(entorno, tipo, serial, fecha) {
  const cuando = typeof fecha === 'string' && fecha !== '' ? fecha : paseAhoraIso();
  await entorno.DB.prepare(
    'UPDATE pases SET actualizado_en = ? WHERE tipo = ? AND serial = ?'
  ).bind(cuando, tipo, serial).run();
  await entorno.DB.prepare(
    'UPDATE pases_dispositivos SET actualizado_en = ? WHERE serial = ?'
  ).bind(cuando, serial).run();
  return cuando;
}

function paseRespuesta(estado, cuerpo, extra) {
  const cabeceras = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(extra || {})
  };
  return new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
    status: estado,
    headers: cabeceras
  });
}

async function paseAutorizado(entorno, pase, request) {
  const cabecera = request.headers.get('Authorization') || '';
  const coincidencia = cabecera.match(/^ApplePass\s+(\S+)$/);
  if (!coincidencia) return false;
  const hash = await hashTokenPase(coincidencia[1]);
  return paseIguales(hash, String(pase.token_hash || ''));
}

async function paseRegistrar(entorno, request, device, passType, serial) {
  const pase = await pasePorSerial(entorno, 'apple', serial);
  if (!pase || String(pase.pass_type || '') !== passType) return paseRespuesta(404, { error: 'pase' });
  if (!await paseAutorizado(entorno, pase, request)) {
    return paseRespuesta(401, { error: 'token' });
  }
  let cuerpo;
  try {
    cuerpo = await request.json();
  } catch {
    return paseRespuesta(400, { error: 'json' });
  }
  const pushToken = paseRecortar(cuerpo && cuerpo.pushToken, 200);
  if (!/^[0-9a-fA-F]{64}$/.test(pushToken)) return paseRespuesta(400, { error: 'pushToken' });

  const existente = await entorno.DB.prepare(
    'SELECT device_id FROM pases_dispositivos WHERE device_id = ? AND pass_type = ? AND serial = ?'
  ).bind(device, passType, serial).first();
  const ahora = paseAhoraIso();
  await entorno.DB.prepare(
    'INSERT INTO pases_dispositivos (device_id, pass_type, serial, push_token, creado_en, actualizado_en) ' +
    'VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(device_id, pass_type, serial) DO UPDATE SET ' +
    'push_token = excluded.push_token, actualizado_en = excluded.actualizado_en'
  ).bind(device, passType, serial, pushToken, ahora, ahora).run();
  return paseRespuesta(existente ? 200 : 201, undefined);
}

async function paseBaja(entorno, request, device, passType, serial) {
  const pase = await pasePorSerial(entorno, 'apple', serial);
  if (!pase || String(pase.pass_type || '') !== passType) return paseRespuesta(404, { error: 'pase' });
  if (!await paseAutorizado(entorno, pase, request)) {
    return paseRespuesta(401, { error: 'token' });
  }
  await entorno.DB.prepare(
    'DELETE FROM pases_dispositivos WHERE device_id = ? AND pass_type = ? AND serial = ?'
  ).bind(device, passType, serial).run();
  return paseRespuesta(200, undefined);
}

async function paseLista(entorno, url, device, passType) {
  const desde = paseRecortar(url.searchParams.get('passesUpdatedSince'), 80);
  const consulta = await entorno.DB.prepare(
    'SELECT serial, actualizado_en FROM pases_dispositivos ' +
    'WHERE device_id = ? AND pass_type = ? ORDER BY serial'
  ).bind(device, passType).all();
  const filas = consulta && Array.isArray(consulta.results) ? consulta.results : [];
  const seriales = [];
  let ultimo = '';
  for (const fila of filas) {
    const actualizado = String(fila.actualizado_en || '');
    if (desde !== '' && actualizado <= desde) continue;
    seriales.push(String(fila.serial));
    if (actualizado > ultimo) ultimo = actualizado;
  }
  if (seriales.length === 0) return paseRespuesta(204, undefined);
  return paseRespuesta(200, { serialNumbers: seriales, lastUpdated: ultimo });
}

async function paseDescarga(entorno, request, passType, serial, opciones) {
  const pase = await pasePorSerial(entorno, 'apple', serial);
  if (!pase || String(pase.pass_type || '') !== passType) return paseRespuesta(404, { error: 'pase' });
  if (!await paseAutorizado(entorno, pase, request)) {
    return paseRespuesta(401, { error: 'token' });
  }
  const actualizado = String(pase.actualizado_en || '');
  const fechaPase = Date.parse(actualizado);
  if (!Number.isFinite(fechaPase)) return paseRespuesta(500, { error: 'pase' });
  const desdeCabecera = request.headers.get('If-Modified-Since');
  if (desdeCabecera) {
    const desde = Date.parse(desdeCabecera);
    if (Number.isFinite(desde) && fechaPase <= desde + 999) {
      return paseRespuesta(304, undefined, { 'Last-Modified': new Date(fechaPase).toUTCString() });
    }
  }
  if (typeof opciones.construirPase !== 'function') {
    return paseRespuesta(503, { error: 'pases_sin_configurar' });
  }
  let bytes;
  try {
    bytes = await opciones.construirPase(pase);
  } catch {
    return paseRespuesta(500, { error: 'pase' });
  }
  if (!(bytes instanceof Uint8Array)) {
    return paseRespuesta(503, { error: 'pases_sin_configurar' });
  }
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.apple.pkpass',
      'Content-Disposition': 'attachment; filename="' + serial + '.pkpass"',
      'Last-Modified': new Date(fechaPase).toUTCString(),
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

/**
 * Manejador puro de las rutas `/v1/...` de PassKit Web Service. Devuelve un
 * `Response`; no conoce certificados salvo por `opciones.construirPase`.
 */
export async function manejarApple(request, entorno, opciones = {}) {
  const url = new URL(request.url);
  const metodo = request.method.toUpperCase();
  const ruta = url.pathname;

  if (ruta === '/v1/log') {
    if (metodo !== 'POST') return paseRespuesta(405, { error: 'metodo' }, { Allow: 'POST' });
    try {
      const texto = await request.text();
      if (texto.length <= 64 * 1024) {
        let cuantos = 0;
        try {
          const datos = JSON.parse(texto);
          cuantos = Array.isArray(datos && datos.logs) ? datos.logs.length : 1;
        } catch {
          cuantos = 1;
        }
        try {
          console.log(JSON.stringify({ evento: 'apple-log', n: cuantos }));
        } catch {
          // Un fallo de consola nunca debe tumbar el log.
        }
      }
    } catch {
      // El log de Apple es best-effort.
    }
    return paseRespuesta(200, undefined);
  }

  let coincidencia = ruta.match(/^\/v1\/devices\/([^/]+)\/registrations\/([^/]+)\/([^/]+)$/);
  if (coincidencia) {
    const device = decodeURIComponent(coincidencia[1]);
    const passType = decodeURIComponent(coincidencia[2]);
    const serial = decodeURIComponent(coincidencia[3]);
    if (metodo === 'POST') return paseRegistrar(entorno, request, device, passType, serial);
    if (metodo === 'DELETE') return paseBaja(entorno, request, device, passType, serial);
    return paseRespuesta(405, { error: 'metodo' }, { Allow: 'POST, DELETE' });
  }

  coincidencia = ruta.match(/^\/v1\/devices\/([^/]+)\/registrations\/([^/]+)$/);
  if (coincidencia) {
    if (metodo !== 'GET') return paseRespuesta(405, { error: 'metodo' }, { Allow: 'GET' });
    return paseLista(entorno, url, decodeURIComponent(coincidencia[1]),
      decodeURIComponent(coincidencia[2]));
  }

  coincidencia = ruta.match(/^\/v1\/passes\/([^/]+)\/([^/]+)$/);
  if (coincidencia) {
    if (metodo !== 'GET') return paseRespuesta(405, { error: 'metodo' }, { Allow: 'GET' });
    return paseDescarga(entorno, request, decodeURIComponent(coincidencia[1]),
      decodeURIComponent(coincidencia[2]), opciones);
  }

  return paseRespuesta(404, { error: 'ruta' });
}

/* ------------------------------------------------------------------------- *
 * APNs · JWT ES256 y peticiones de aviso
 * ------------------------------------------------------------------------- */

function paseB64urlJson(objeto) {
  return paseB64url(new TextEncoder().encode(JSON.stringify(objeto)));
}

async function paseImportarLlaveEc(p8Pem) {
  const { der } = pasePemAder(p8Pem);
  return crypto.subtle.importKey(
    'pkcs8', der,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, ['sign']
  );
}

/** JWT ES256 para APNs: header {alg,kid}, claims {iss,iat}. */
export async function jwtApns(credenciales) {
  const equipo = paseRecortar(credenciales && credenciales.teamId, 20);
  const llaveId = paseRecortar(credenciales && credenciales.keyId, 20);
  const clave = credenciales && (credenciales.claveP8 || credenciales.claveP8Pem);
  if (!equipo || !llaveId || !clave) throw new Error('apns_sin_credenciales');
  const cabecera = paseB64urlJson({ alg: 'ES256', kid: llaveId });
  const carga = paseB64urlJson({
    iss: equipo,
    iat: Math.floor((credenciales.ahora || Date.now()) / 1000)
  });
  const llave = await paseImportarLlaveEc(clave);
  const firma = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, llave,
    new TextEncoder().encode(cabecera + '.' + carga)
  ));
  return cabecera + '.' + carga + '.' + paseB64url(firma);
}

/**
 * Arma (sin enviar) las peticiones de push silencioso a APNs.
 * Devuelve [{ url, opciones: { method, headers, body } }].
 */
export async function avisarApple(pushTokens, opciones = {}) {
  const topic = paseRecortar(opciones.topic, 160);
  if (!topic) throw new Error('apns_topic_requerido');
  let jwt = paseRecortar(opciones.jwt, 2048);
  if (!jwt) {
    if (opciones.certificado && !opciones.teamId) throw new Error('apns_mtls_no_soportado');
    jwt = await jwtApns(opciones);
  }
  const lista = Array.isArray(pushTokens) ? pushTokens : [pushTokens];
  const tokens = [...new Set(lista
    .map(token => String(token || '').trim())
    .filter(token => /^[0-9a-fA-F]{64}$/.test(token)))];
  return tokens.map(token => ({
    url: 'https://api.push.apple.com/3/device/' + token,
    opciones: {
      method: 'POST',
      headers: {
        authorization: 'bearer ' + jwt,
        'apns-topic': topic,
        'apns-push-type': 'background',
        'apns-priority': '5',
        'content-type': 'application/json'
      },
      body: '{}'
    }
  }));
}

/* ------------------------------------------------------------------------- *
 * Google Wallet
 * ------------------------------------------------------------------------- */

function paseJwtRs256(carga, clavePem) {
  return (async () => {
    const cabecera = paseB64urlJson({ alg: 'RS256', typ: 'JWT' });
    const cuerpo = paseB64urlJson(carga);
    const llave = await paseImportarLlaveRsa(clavePem);
    const firma = new Uint8Array(await crypto.subtle.sign(
      { name: 'RSASSA-PKCS1-v1_5' }, llave,
      new TextEncoder().encode(cabecera + '.' + cuerpo)
    ));
    return cabecera + '.' + cuerpo + '.' + paseB64url(firma);
  })();
}

function paseModulo(language, value) {
  return { defaultValue: { language: language || 'es', value: String(value) } };
}

/** GenericClass de Google Wallet (una sola clase para todos los proyectos). */
export function claseGenerica(datos, issuerId) {
  const emisor = paseRecortar(issuerId, 80);
  if (!emisor) throw new Error('issuer_requerido');
  return {
    id: emisor + '.faro33_avance',
    cardTitle: paseModulo('es', PASE_NOMBRE_ESTUDIO),
    hexBackgroundColor: PASE_FONDO,
    logo: { sourceUri: { uri: PASE_LOGO_URL } }
  };
}

/** GenericObject de un proyecto concreto. */
export function objetoGenerico(datos, issuerId, serial) {
  const emisor = paseRecortar(issuerId, 80);
  const d = paseEsObjeto(datos) ? datos : datosDelPase(datos);
  const numero = paseRecortar(serial, 120);
  if (!emisor) throw new Error('issuer_requerido');
  if (!numero) throw new Error('serial_requerido');
  const id = emisor + '.' + numero.replace(/[^A-Za-z0-9._-]/g, '_');
  return {
    id,
    classId: emisor + '.faro33_avance',
    state: 'ACTIVE',
    cardTitle: paseModulo('es', PASE_NOMBRE_ESTUDIO),
    header: paseModulo('es', paseRecortar(d.proyecto, 120)),
    subheader: paseModulo('es', paseRecortar(d.etapa, 80)),
    hexBackgroundColor: PASE_FONDO,
    logo: { sourceUri: { uri: PASE_LOGO_URL } },
    barcode: {
      type: 'QR_CODE',
      value: paseRecortar(d.url, 500),
      alternateText: 'Ver mi avance'
    },
    textModulesData: [
      { id: 'etapa', header: 'ETAPA ACTUAL', body: paseRecortar(d.etapa, 80) },
      { id: 'avance', header: 'AVANCE', body: String(d.porcentaje) + '%' },
      { id: 'visita', header: 'PRÓXIMA VISITA', body: paseRecortar(d.visita, 120) },
      { id: 'novedad', header: 'ÚLTIMA NOVEDAD', body: paseRecortar(d.novedad, 240) },
      { id: 'garantia', header: 'GARANTÍA', body: paseRecortar(d.garantia, 160) }
    ],
    linksModuleData: {
      uris: [
        { id: 'avance', uri: paseRecortar(d.url, 500), description: 'Ver mi avance completo' },
        { id: 'whatsapp', uri: paseRecortar(d.whatsapp, 200), description: 'Escribir al estudio por WhatsApp' }
      ]
    }
  };
}

/**
 * Enlace «Guardar en Google Wallet»: JWT RS256 con typ savetowallet y aud
 * google, firmado con la llave de la cuenta de servicio.
 */
export async function enlaceGuardar(objeto, cuentaServicio) {
  let servicio = cuentaServicio;
  if (typeof servicio === 'string') {
    try {
      servicio = JSON.parse(servicio);
    } catch {
      throw new Error('cuenta_servicio_incompleta');
    }
  }
  const cuenta = paseEsObjeto(servicio) ? servicio : {};
  const emisor = paseRecortar(cuenta.email || cuenta.client_email || cuenta.clientEmail, 160);
  const clave = cuenta.clavePem || cuenta.private_key;
  if (!emisor || !clave) throw new Error('cuenta_servicio_incompleta');
  const origenes = Array.isArray(cuenta.origins) && cuenta.origins.length > 0
    ? cuenta.origins.map(origen => paseRecortar(origen, 200)).filter(Boolean)
    : ['https://faro33studio.com'];
  const ahora = Math.floor((cuenta.ahora || Date.now()) / 1000);
  const carga = {
    iss: emisor,
    aud: 'google',
    typ: 'savetowallet',
    iat: ahora,
    origins: origenes,
    payload: { genericObjects: [objeto] }
  };
  const jwt = await paseJwtRs256(carga, clave);
  return 'https://pay.google.com/gp/v/save/' + jwt;
}

/**
 * Petición PATCH para actualizar el objeto en la API de Google Wallet.
 * `addMessage` con TEXT_AND_NOTIFY solo cuando cambió la etapa.
 */
export function peticionActualizar(objeto, etapaCambio) {
  const o = paseEsObjeto(objeto) ? objeto : {};
  if (!o.id) throw new Error('objeto_requerido');
  const aviso = paseEsObjeto(etapaCambio)
    ? etapaCambio
    : { cambio: etapaCambio === true, etapa: o.subheader && o.subheader.defaultValue
      ? o.subheader.defaultValue.value : '' };
  const cuerpo = {
    id: o.id,
    classId: o.classId,
    header: o.header,
    subheader: o.subheader,
    textModulesData: o.textModulesData,
    barcode: o.barcode,
    hexBackgroundColor: o.hexBackgroundColor
  };
  const cambioEtapa = aviso.cambio === true ||
    (aviso.cambio === undefined && typeof aviso.etapa === 'string' && aviso.etapa !== '');
  if (cambioEtapa) {
    const etapa = paseRecortar(aviso.etapa || cuerpo.subheader?.defaultValue?.value, 80);
    cuerpo.addMessage = {
      id: 'aviso-etapa-' + etapa.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      messageType: 'TEXT_AND_NOTIFY',
      header: 'Tu proyecto avanzó',
      body: 'Tu proyecto pasó a: ' + etapa
    };
  }
  return {
    metodo: 'PATCH',
    url: 'https://walletobjects.googleapis.com/walletobjects/v1/genericObject/' +
      encodeURIComponent(o.id),
    cabeceras: { 'Content-Type': 'application/json' },
    requiereAutorizacion: true,
    cuerpo
  };
}

/* ------------------------------------------------------------------------- *
 * Decisión de aviso al guardar un proyecto
 * ------------------------------------------------------------------------- */

const PASE_CAMPOS_COMPARADOS = [
  'proyecto', 'etapa', 'porcentaje', 'visita', 'novedad', 'url',
  'garantia', 'whatsapp', 'estudio', 'lema'
];

function paseNormalizarCambio(valor) {
  if (!paseEsObjeto(valor)) return {};
  if (Object.prototype.hasOwnProperty.call(valor, 'proyecto')) return valor;
  return datosDelPase(valor);
}

/**
 * Decide qué hacer cuando el panel guarda un proyecto:
 *   - cambió la etapa  → actualizar y avisar (push Apple + mensaje Google)
 *   - cambió otra cosa → actualizar en silencio
 *   - nada             → nada
 * Es pura: no envía ni escribe. El panel la usará en src/admin.js.
 */
export function alCambiarProyecto(antes, despues) {
  const previo = paseNormalizarCambio(antes);
  const nuevo = paseNormalizarCambio(despues);
  const campos = PASE_CAMPOS_COMPARADOS.filter(campo =>
    String(previo[campo] ?? '') !== String(nuevo[campo] ?? ''));
  const aviso = String(previo.etapa ?? '') !== String(nuevo.etapa ?? '');
  const cambio = campos.length > 0;
  return {
    cambio,
    aviso,
    notificar: aviso,
    cambioEtapa: aviso,
    accion: aviso ? 'avisar' : (cambio ? 'actualizar' : 'nada'),
    motivo: aviso ? 'etapa' : (cambio ? 'datos' : 'nada'),
    campos,
    pushApple: aviso,
    googleAviso: aviso,
    etapaAnterior: previo.etapa ?? '',
    etapaNueva: nuevo.etapa ?? ''
  };
}
