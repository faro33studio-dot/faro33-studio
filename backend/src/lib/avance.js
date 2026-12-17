/* Piezas compartidas por el receptor y el panel para las páginas de avance.
 *
 * Igual que el resto de src/lib, este archivo se concatena en los dos dist y NO
 * usa imports: `claveDeVersion`, `descifrar`, `descifrarBytes` y `aadDe` viven en
 * el mismo ámbito del módulo generado.
 *
 * Aquí no se registra nada ni se devuelven mensajes con datos personales.
 */

export const ETAPAS = [
  'Medición',
  'Diseño y aprobación',
  'Fabricación en taller',
  'Instalación',
  'Entrega y revisión'
];

/* Nombres cortos que usa el panel, como en la maqueta aprobada. */
export const ETAPAS_CORTAS = ['Medición', 'Diseño', 'Fabricación', 'Instalación', 'Entrega'];

export const AVANCE_FOTO_MAX = 700 * 1024;
export const AVANCE_FOTOS_MAX_MB_OMISION = 1200;
export const AVANCE_FOTOS_POR_AVANCE = 6;
export const AVANCE_ENLACE_BASE = 'https://faro33studio.com/avance/#t=';
export const AVANCE_WHATSAPP = '526675402559';

function enteroDeAvance(valor) {
  const numero = Number(valor);
  return Number.isInteger(numero) ? numero : null;
}

/** Etapa válida: entero de 0 a 4. */
export function etapaValida(valor) {
  const numero = enteroDeAvance(valor);
  return numero !== null && numero >= 0 && numero < ETAPAS.length;
}

/** Porcentaje válido: entero de 0 a 100. */
export function porcentajeValido(valor) {
  const numero = enteroDeAvance(valor);
  return numero !== null && numero >= 0 && numero <= 100;
}

/** Estado de una etapa según la etapa actual (0 = primera). */
export function estadoEtapa(indice, etapa) {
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
export function tokenNuevo() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Formato estricto del token; no comprueba si existe. */
export function tokenFormatoValido(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** AAD de una fila: tabla + id, como exige el diseño. */
export function aadDe(tabla, id) {
  const numero = enteroDeAvance(id);
  if (typeof tabla !== 'string' || tabla === '' || numero === null || numero < 1) {
    throw new Error('aad_invalido');
  }
  return tabla + ':' + numero;
}

/** Enlace completo. El token va en el fragmento: nunca se envía al servidor. */
export function enlaceAvance(token) {
  if (!tokenFormatoValido(token)) throw new Error('token_invalido');
  return AVANCE_ENLACE_BASE + token;
}

/** Comparación en tiempo constante de dos cadenas. */
export function igualConstante(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diferencia = 0;
  for (let i = 0; i < a.length; i += 1) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferencia === 0;
}

/** Fecha YYYY-MM-DD real (rechaza 2026-02-31). */
export function esFechaISO(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [anio, mes, dia] = valor.split('-').map(Number);
  if (anio < 2000 || anio > 2100 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 &&
    fecha.getUTCDate() === dia;
}

/** Fecha de hoy en Culiacán (America/Mazatlan), no en UTC. */
export function fechaHoyISO() {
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
export function soloDigitos(valor, maximo = 20) {
  if (typeof valor !== 'string' && typeof valor !== 'number') return '';
  return String(valor).replace(/\D/g, '').slice(0, maximo);
}

/** Número para wa.me: si son 10 dígitos se asume México (52). */
export function telefonoWhatsApp(telefono) {
  const digitos = soloDigitos(telefono, 20);
  if (digitos === '') return '';
  if (digitos.length === 10) return '52' + digitos;
  return digitos;
}

/** Descifra el JSON de un proyecto. Lanza si la llave o el AAD no cuadran. */
export async function abrirProyecto(entorno, fila) {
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
export async function tokenDeProyecto(entorno, fila) {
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
export async function abrirAvance(entorno, fila) {
  if (!fila || typeof fila !== 'object') throw new Error('avance_invalido');
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrar(
    clave,
    { iv: fila.datos_iv, ciphertext: fila.datos_cifrado },
    aadDe('avances', fila.id)
  );
}

/** Descifra una foto de avance. D1 puede dar el BLOB como números o ArrayBuffer. */
export async function abrirFotoAvance(entorno, fila) {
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
export function etapasPublicas(etapa, fechas) {
  const lista = Array.isArray(fechas) ? fechas : [];
  return ETAPAS.map((nombre, indice) => {
    const estado = estadoEtapa(indice, etapa);
    const fecha = typeof lista[indice] === 'string' && esFechaISO(lista[indice])
      ? lista[indice]
      : null;
    return { nombre, estado, fecha };
  });
}

export const PROPUESTA_MAX_PAGINAS = 40;
export const PROPUESTA_PAGINA_MAX = 600 * 1024;

export function numeroPaginaPropuesta(valor) {
  if (!/^[1-9][0-9]?$/.test(String(valor || ''))) return null;
  const n = Number(valor);
  return n <= PROPUESTA_MAX_PAGINAS ? n : null;
}

export function esSinTablaPropuesta(error) {
  return /no such table:\s*(main\.)?propuesta_paginas\b/i.test(String(error && error.message));
}

export function resumenPropuesta(datos, paginas) {
  const propuesta = datos.propuesta || {};
  return {
    titulo: limitarTexto(propuesta.titulo, 80),
    subtitulo: limitarTexto(propuesta.subtitulo, 120),
    fecha: limitarTexto(propuesta.fecha, 30),
    paginas
  };
}

export async function abrirPaginaPropuesta(entorno, fila) {
  if (fila.tipo !== 'image/jpeg' && fila.tipo !== 'image/webp') {
    throw new Error('tipo_propuesta');
  }
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrarBytes(clave, { iv: fila.iv, datos: fila.datos },
    aadDe('propuesta_paginas', fila.id));
}

export const PROYECTO_HERO_MAX = 900 * 1024;

export function esSinTablaHero(error) {
  return /no such table:\s*(main\.)?proyecto_hero\b/i.test(String(error && error.message));
}

/** Descifra la foto de portada de un proyecto (AAD proyecto_hero:<proyecto_id>). */
export async function abrirHeroProyecto(entorno, fila) {
  if (fila.tipo !== 'image/jpeg' && fila.tipo !== 'image/webp') {
    throw new Error('tipo_hero');
  }
  const { clave } = await claveDeVersion(entorno, fila.key_version);
  return descifrarBytes(clave, { iv: fila.iv, datos: fila.datos },
    aadDe('proyecto_hero', fila.proyecto_id));
}
