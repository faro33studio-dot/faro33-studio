/* Faro 33 — motor de formularios declarativos. */
(function () {
  'use strict';

  function presente(valor) {
    if (Array.isArray(valor)) return valor.length > 0;
    if (typeof valor === 'string') return valor.trim() !== '';
    return valor === true;
  }

  function cumple(condicion, activas) {
    if (!condicion) return true;
    if (!activas.has(condicion.campo)) return false;
    const valor = activas.get(condicion.campo);
    if (condicion.presente === true) return presente(valor);
    if ('contiene' in condicion) return Array.isArray(valor) && valor.includes(condicion.contiene);
    const valores = Array.isArray(valor) ? valor : [valor];
    const esperados = condicion.en || [condicion.igual];
    return valores.some(item => esperados.includes(item));
  }

  // Las condiciones sólo pueden leer campos anteriores que sigan visibles.
  function evaluar(schema, leer) {
    const secciones = new Set();
    const activas = new Map();
    schema.secciones.forEach(seccion => {
      if (!cumple(seccion.mostrarSi, activas)) return;
      secciones.add(seccion.id);
      seccion.campos.forEach(campo => {
        if (cumple(campo.mostrarSi, activas)) activas.set(campo.id, leer(campo));
      });
    });
    return { secciones, activas };
  }

  const desdeRespuestas = (schema, respuestas) =>
    evaluar(schema, campo => Object.prototype.hasOwnProperty.call(respuestas, campo.id)
      ? respuestas[campo.id] : undefined);

  function visibles(schema, respuestas) {
    return new Set(desdeRespuestas(schema, respuestas).activas.keys());
  }

  function limpiar(schema, respuestas) {
    const limpias = {};
    visibles(schema, respuestas).forEach(id => {
      if (!Object.prototype.hasOwnProperty.call(respuestas, id)) return;
      const valor = respuestas[id];
      Object.defineProperty(limpias, id, {
        value: Array.isArray(valor) ? valor.slice() : valor,
        enumerable: true, writable: true, configurable: true
      });
    });
    return limpias;
  }

  function payload(schema, respuestas) {
    const datos = limpiar(schema, respuestas);
    Object.keys(datos).forEach(id => {
      if (!presente(datos[id])) delete datos[id];
      else if (typeof datos[id] === 'string') datos[id] = datos[id].trim();
    });
    return datos;
  }

  function validar(schema, respuestas) {
    const { activas } = desdeRespuestas(schema, respuestas);
    const errores = new Map();
    schema.secciones.forEach(seccion => seccion.campos.forEach(campo => {
      const { id, tipo, requerido, max, maxSeleccion } = campo;
      if (!activas.has(id)) return;
      const valor = activas.get(id);
      if (!presente(valor)) {
        if (requerido) errores.set(id, tipo === 'consent'
          ? 'Marca la casilla para aceptar el aviso de privacidad.'
          : 'Responde esta pregunta.');
        return;
      }
      if (tipo === 'checkbox' && maxSeleccion && Array.isArray(valor) && valor.length > maxSeleccion) {
        errores.set(id, 'Elige hasta ' + maxSeleccion + ' opciones.');
      } else if (typeof valor === 'string' && max && valor.length > max) {
        errores.set(id, 'Escribe máximo ' + max + ' caracteres.');
      } else if (tipo === 'tel' && !/^\d{10,}$/.test(valor.replace(/[\s()-]/g, '').replace(/^\+52/, ''))) {
        errores.set(id, 'Escribe un teléfono con al menos 10 dígitos.');
      } else if (tipo === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim())) {
        errores.set(id, 'Escribe un correo válido, por ejemplo, nombre@ejemplo.mx.');
      }
    }));
    return errores;
  }

  function elemento(tag, clase, texto) {
    const nodo = document.createElement(tag);
    if (clase) nodo.className = clase;
    if (texto) nodo.textContent = texto;
    return nodo;
  }

  function textoConsentimiento(etiqueta, enlace) {
    const texto = elemento('span', 'q-choice-text', etiqueta);
    if (!enlace) return texto;
    const posicion = etiqueta.indexOf(enlace.texto);
    const link = elemento('a', '', enlace.texto);
    link.href = enlace.href;
    link.target = '_blank';
    link.rel = 'noopener';
    if (posicion === -1) {
      texto.append(' ', link);
    } else {
      texto.textContent = etiqueta.slice(0, posicion);
      texto.append(link, etiqueta.slice(posicion + enlace.texto.length));
    }
    return texto;
  }

  function renderCampo(campo, prefijo) {
    const id = prefijo + campo.id;
    const grupo = campo.tipo === 'radio' || campo.tipo === 'checkbox';
    const caja = elemento(grupo ? 'fieldset' : 'div', 'q-field');
    caja.dataset.type = campo.tipo;
    caja.hidden = true;
    const controles = [];
    const error = elemento('p', 'q-error');
    error.id = id + '-error';
    error.setAttribute('aria-live', 'polite');
    const limite = campo.maxSeleccion ? 'Elige hasta ' + campo.maxSeleccion : '';
    const textoAyuda = [campo.ayuda, limite].filter(Boolean).join(' · ');
    const ayuda = elemento('p', 'q-help', textoAyuda);
    ayuda.id = id + '-help';
    const descripcion = [textoAyuda && ayuda.id, error.id].filter(Boolean).join(' ');

    if (grupo) {
      // Si la etiqueta ya incluye el límite, se presenta una sola vez en la ayuda.
      const sufijo = ' (' + limite.toLowerCase() + ')';
      const etiqueta = limite && campo.etiqueta.toLowerCase().endsWith(sufijo)
        ? campo.etiqueta.slice(0, -sufijo.length) : campo.etiqueta;
      const leyenda = elemento('legend', 'q-label', etiqueta);
      caja.append(leyenda);
      if (textoAyuda) caja.append(ayuda);
      const opciones = elemento('div', 'q-options');
      campo.opciones.forEach((opcion, indice) => {
        const tarjeta = elemento('label', 'q-choice');
        const input = elemento('input');
        input.type = campo.tipo;
        input.value = opcion.valor;
        input.checked = campo.tipo === 'checkbox'
          ? Array.isArray(campo.valorInicial) && campo.valorInicial.includes(opcion.valor)
          : campo.valorInicial === opcion.valor;
        const texto = elemento('span', 'q-choice-text');
        texto.append(elemento('span', '', opcion.etiqueta));
        let descripcionOpcion = descripcion;
        if (opcion.ayuda) {
          const nota = elemento('span', 'q-help', opcion.ayuda);
          nota.id = id + '-opcion-' + indice;
          texto.append(nota);
          descripcionOpcion += ' ' + nota.id;
          input.setAttribute('aria-labelledby', nota.id + '-etiqueta');
          texto.firstChild.id = nota.id + '-etiqueta';
        }
        input.setAttribute('aria-describedby', descripcionOpcion);
        controles.push(input);
        tarjeta.append(input, texto);
        opciones.append(tarjeta);
      });
      caja.append(opciones);
    } else {
      const consentimiento = campo.tipo === 'consent';
      const label = elemento('label', consentimiento ? 'q-choice' : 'q-label');
      label.htmlFor = id;
      const control = elemento(['select', 'textarea'].includes(campo.tipo) ? campo.tipo : 'input');
      control.id = id;
      control.setAttribute('aria-describedby', descripcion);
      if (consentimiento) {
        control.type = 'checkbox';
        control.checked = campo.valorInicial === true;
        label.append(control, textoConsentimiento(campo.etiqueta, campo.enlace));
        caja.append(label);
      } else {
        if (campo.tipo === 'select') {
          const inicial = elemento('option', '', 'Selecciona una opción');
          inicial.value = '';
          caja.append(label);
          control.append(inicial);
          campo.opciones.forEach(opcion => {
            const item = elemento('option', '', opcion.etiqueta);
            item.value = opcion.valor;
            control.append(item);
          });
        } else if (control.tagName === 'INPUT') {
          control.type = campo.tipo;
        }
        label.textContent = campo.etiqueta;
        control.value = campo.valorInicial || '';
        if (campo.max && campo.tipo !== 'select') control.maxLength = campo.max;
        if (campo.autocompletar) control.setAttribute('autocomplete', campo.autocompletar);
        caja.append(label, control);
      }
      if (campo.ayuda) caja.append(ayuda);
      controles.push(control);
    }

    controles.forEach(control => {
      control.name = id;
      if (campo.requerido && campo.tipo !== 'checkbox') control.required = true;
    });
    if (campo.requerido && campo.tipo === 'checkbox') {
      const indicacion = elemento('span', 'q-sr', ' (elige al menos una opción)');
      caja.querySelector('legend').append(indicacion);
    }
    caja.append(error);
    return { caja, controles, error, campo };
  }

  function leerCampo({ campo, controles }) {
    if (campo.tipo === 'checkbox') return controles.filter(control => control.checked).map(control => control.value);
    if (campo.tipo === 'radio') {
      const marcado = controles.find(control => control.checked);
      return marcado ? marcado.value : '';
    }
    return campo.tipo === 'consent' ? controles[0].checked : controles[0].value;
  }

  function limpiarCampo({ controles }) {
    controles.forEach(control => {
      if (control.type === 'checkbox' || control.type === 'radio') control.checked = false;
      else control.value = '';
    });
  }

  function mostrarError({ controles, error }, mensaje) {
    if (error.textContent !== mensaje) error.textContent = mensaje;
    controles.forEach(control => {
      if (mensaje) control.setAttribute('aria-invalid', 'true');
      else control.removeAttribute('aria-invalid');
    });
  }

  function animarVisibilidad(nodo, visible, animaciones, sinMovimiento) {
    const previa = animaciones.get(nodo);
    if (previa) {
      previa.cancel();
      animaciones.delete(nodo);
    }
    nodo.toggleAttribute('inert', !visible);
    if (visible) nodo.removeAttribute('aria-hidden');
    else nodo.setAttribute('aria-hidden', 'true');
    if (sinMovimiento || typeof nodo.animate !== 'function') {
      nodo.hidden = !visible;
      return;
    }
    nodo.hidden = false;
    const fuera = { opacity: 0, transform: 'translateY(6px)' };
    const dentro = { opacity: 1, transform: 'translateY(0)' };
    const animacion = nodo.animate(visible ? [fuera, dentro] : [dentro, fuera], {
      duration: 180, easing: 'ease-out'
    });
    animaciones.set(nodo, animacion);
    animacion.onfinish = () => {
      nodo.hidden = !visible;
      animaciones.delete(nodo);
    };
  }

  let apiTurnstile;
  function cargarTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!apiTurnstile) {
      apiTurnstile = new Promise((resolve, reject) => {
        const script = elemento('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.onload = () => window.turnstile ? resolve(window.turnstile) : reject();
        script.onerror = () => {
          script.remove();
          reject();
        };
        document.head.append(script);
      }).catch(error => {
        apiTurnstile = null;
        throw error;
      });
    }
    return apiTurnstile;
  }

  function prepararTurnstile(form, sitio) {
    const contenedor = form.querySelector('[data-form-turnstile]');
    let api;
    let widget;
    let token = '';
    let inicio;

    function iniciar() {
      if (!sitio || inicio) return;
      inicio = cargarTurnstile().then(turnstile => {
        api = turnstile;
        const borrarToken = () => { token = ''; };
        widget = api.render(contenedor, {
          sitekey: sitio, size: 'compact', language: 'es',
          'response-field': false,
          callback: respuesta => { token = respuesta; },
          'expired-callback': borrarToken,
          'error-callback': borrarToken,
          'timeout-callback': borrarToken
        });
      }).catch(() => { inicio = null; });
    }

    if (sitio) form.addEventListener('focusin', iniciar, { once: true });
    return {
      token: () => token,
      iniciar,
      reiniciar() {
        token = '';
        if (widget !== undefined) api.reset(widget);
      }
    };
  }

  function generarFolio() {
    const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
    return 'F33-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), numero =>
      alfabeto[Math.floor(numero * alfabeto.length / 256)]).join('');
  }

  /* ---- Fotos opcionales: se reducen en el teléfono y se suben tras el envío. ----
     Nada de esto entra en `respuestas`, ni se registra, ni dispara eventos. */
  const MAX_FOTOS = 5;
  const MAX_BYTES_FOTO = 600 * 1024;
  const LADOS_FOTO = [1600, 1280, 1024, 800, 640];
  const CALIDADES_FOTO = [0.8, 0.7, 0.6, 0.5];

  // Quita APP1 (Exif y XMP) y APP13 (IPTC) de un JPEG. Algunos navegadores
  // escriben un Exif propio al exportar el canvas y el receptor lo rechazaría.
  // Devuelve las partes a conservar, o null si el JPEG no se puede recorrer.
  function quitarMetadatos(bytes) {
    if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    const partes = [bytes.subarray(0, 2)];
    let i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xFF) return null;
      while (bytes[i + 1] === 0xFF) i += 1;
      const marca = bytes[i + 1];
      if (marca === 0xDA) {
        partes.push(bytes.subarray(i));
        return partes;
      }
      if (marca === 0x01 || (marca >= 0xD0 && marca <= 0xD7)) {
        partes.push(bytes.subarray(i, i + 2));
        i += 2;
        continue;
      }
      const tramo = bytes[i + 2] * 256 + bytes[i + 3];
      if (!(tramo >= 2) || i + 2 + tramo > bytes.length) return null;
      if (marca !== 0xE1 && marca !== 0xED) partes.push(bytes.subarray(i, i + 2 + tramo));
      i += 2 + tramo;
    }
    return null;
  }

  // Respeta la orientación EXIF del original: createImageBitmap y, si no, <img>.
  async function decodificarFoto(archivo) {
    if (typeof createImageBitmap === 'function') {
      try {
        const mapa = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
        return { fuente: mapa, ancho: mapa.width, alto: mapa.height, liberar: () => mapa.close && mapa.close() };
      } catch (e) { /* se intenta con <img> */ }
    }
    const url = URL.createObjectURL(archivo);
    const imagen = new Image();
    try {
      await new Promise((resolve, reject) => {
        imagen.onload = resolve;
        imagen.onerror = reject;
        imagen.src = url;
      });
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return {
      fuente: imagen, ancho: imagen.naturalWidth, alto: imagen.naturalHeight,
      liberar: () => URL.revokeObjectURL(url)
    };
  }

  // JPEG de lado mayor 1600 px y calidad 0.8; baja calidad y tamaño hasta 600 KB.
  async function reducirFoto(archivo) {
    const imagen = await decodificarFoto(archivo);
    const lienzo = document.createElement('canvas');
    try {
      const { ancho, alto } = imagen;
      if (!ancho || !alto) throw new Error('imagen vacía');
      for (const lado of LADOS_FOTO) {
        const escala = Math.min(1, lado / Math.max(ancho, alto));
        lienzo.width = Math.max(1, Math.round(ancho * escala));
        lienzo.height = Math.max(1, Math.round(alto * escala));
        const contexto = lienzo.getContext('2d');
        contexto.fillStyle = '#fff'; // las transparencias no deben salir negras
        contexto.fillRect(0, 0, lienzo.width, lienzo.height);
        contexto.drawImage(imagen.fuente, 0, 0, lienzo.width, lienzo.height);
        for (const calidad of CALIDADES_FOTO) {
          const salida = await new Promise(resolve => lienzo.toBlob(resolve, 'image/jpeg', calidad));
          if (!salida) throw new Error('no se pudo convertir');
          const partes = quitarMetadatos(new Uint8Array(await salida.arrayBuffer()));
          if (!partes) throw new Error('no se pudo convertir');
          const limpia = new Blob(partes, { type: 'image/jpeg' });
          if (limpia.size <= MAX_BYTES_FOTO) return limpia;
        }
      }
      throw new Error('demasiado grande');
    } finally {
      lienzo.width = 0;
      lienzo.height = 0;
      imagen.liberar();
    }
  }

  function conLimite(promesa, ms) {
    return new Promise((resolve, reject) => {
      const reloj = setTimeout(() => reject(new Error('tiempo')), ms);
      promesa.then(resolve, reject).finally(() => clearTimeout(reloj));
    });
  }

  function prepararFotos(contenedor, idForm) {
    const caja = elemento('div', 'q-photos');
    const titulo = elemento('p', 'q-label', 'Fotos de tu espacio (opcional)');
    titulo.id = idForm + '-fotos-titulo';
    const ayuda = elemento('p', 'q-help',
      'Hasta 5 fotos. Evita que salgan personas o documentos. Planos en PDF: mándalos por WhatsApp.');
    ayuda.id = idForm + '-fotos-ayuda';
    const lista = elemento('ul', 'q-thumbs');
    const boton = elemento('label', 'q-btn q-photo-add');
    const entrada = elemento('input', 'q-sr');
    entrada.type = 'file';
    entrada.accept = 'image/*';
    entrada.multiple = true;
    entrada.setAttribute('aria-describedby', ayuda.id);
    boton.append(elemento('span', '', 'Agregar fotos'), entrada);
    const aviso = elemento('p', 'q-error');
    aviso.setAttribute('aria-live', 'polite');
    caja.setAttribute('role', 'group');
    caja.setAttribute('aria-labelledby', titulo.id);
    caja.append(titulo, ayuda, lista, boton, aviso);
    contenedor.append(caja);

    let fotos = [];
    let turno = Promise.resolve(); // una a la vez: cuida la memoria del teléfono

    function repintar() {
      fotos.forEach((foto, indice) => {
        foto.quitar.setAttribute('aria-label', 'Quitar foto ' + (indice + 1));
      });
      entrada.disabled = fotos.length >= MAX_FOTOS;
      boton.classList.toggle('q-photo-full', entrada.disabled);
      lista.hidden = !fotos.length;
    }

    function retirar(foto) {
      foto.retirada = true;
      if (foto.url) URL.revokeObjectURL(foto.url);
      foto.nodo.remove();
      fotos = fotos.filter(otra => otra !== foto);
      repintar();
    }

    function agregar(archivo) {
      const foto = { url: '', retirada: false };
      foto.nodo = elemento('li', 'q-thumb');
      const vista = elemento('span', 'q-thumb-view', 'Preparando…');
      foto.quitar = elemento('button', 'q-thumb-remove', 'Quitar');
      foto.quitar.type = 'button';
      foto.quitar.addEventListener('click', () => {
        retirar(foto);
        aviso.textContent = '';
        if (!entrada.disabled) entrada.focus();
      });
      foto.nodo.append(vista, foto.quitar);
      lista.append(foto.nodo);
      fotos.push(foto);
      // La promesa nunca se rechaza: null significa «no se pudo leer».
      foto.lista = turno.then(() => foto.retirada ? null : conLimite(reducirFoto(archivo), 30000))
        .then(blob => {
          if (!blob || foto.retirada || foto.soltada) return blob;
          foto.url = URL.createObjectURL(blob);
          const miniatura = elemento('img');
          miniatura.alt = 'Foto elegida';
          miniatura.src = foto.url;
          vista.textContent = '';
          vista.append(miniatura);
          return blob;
        })
        .catch(() => {
          if (!foto.retirada) {
            retirar(foto);
            aviso.textContent = 'No pudimos leer una de las fotos. Elige otra o mándala por WhatsApp; tu cuestionario se puede enviar igual.';
          }
          return null;
        });
      turno = foto.lista;
    }

    entrada.addEventListener('change', () => {
      const archivos = Array.from(entrada.files || []);
      entrada.value = '';
      const libres = MAX_FOTOS - fotos.length;
      aviso.textContent = archivos.length > libres ? 'Solo se pueden anexar hasta 5 fotos.' : '';
      archivos.slice(0, libres).forEach(agregar);
      repintar();
    });

    repintar();
    return {
      elegidas: () => fotos.map(foto => foto.lista),
      // Tras el envío: limpia la pantalla sin cancelar las que aún se preparan.
      vaciar() {
        fotos.forEach(foto => {
          foto.soltada = true;
          if (foto.url) URL.revokeObjectURL(foto.url);
          foto.nodo.remove();
        });
        fotos = [];
        aviso.textContent = '';
        repintar();
      }
    };
  }

  // Un reintento, y sólo si falló la red, venció la espera o respondió 5xx.
  async function subirFoto(url, blob, token) {
    for (let vez = 0; vez < 2; vez += 1) {
      const solicitud = new AbortController();
      const reloj = setTimeout(() => solicitud.abort(), 60000);
      try {
        const respuesta = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'image/jpeg', 'X-F33-Subida': token },
          body: blob, signal: solicitud.signal
        });
        if (respuesta.ok) return true;
        if (respuesta.status < 500) return false;
      } catch (e) {
        /* se reintenta una vez */
      } finally {
        clearTimeout(reloj);
      }
    }
    return false;
  }

  async function subirFotos({ endpoint, folio, token, elegidas, avisar }) {
    const total = elegidas.length;
    let fallidas = 0;
    const alSalir = evento => {
      evento.preventDefault();
      evento.returnValue = '';
    };
    // Sin token (receptor anterior) no hay a dónde subir: se pide WhatsApp.
    if (!token) {
      avisar({ fase: 'fin', total, fallidas: total });
      return;
    }
    window.addEventListener('beforeunload', alSalir);
    try {
      for (let i = 0; i < total; i += 1) {
        avisar({ fase: 'subiendo', actual: i + 1, total });
        let subida = false;
        try {
          const blob = await elegidas[i];
          if (blob) {
            const url = new URL('/foto', new URL(endpoint, location.href));
            url.searchParams.set('folio', folio);
            url.searchParams.set('n', String(i + 1));
            subida = await subirFoto(url.href, blob, token);
          }
        } catch (e) { /* cuenta como fallida */ }
        if (!subida) fallidas += 1;
      }
    } finally {
      window.removeEventListener('beforeunload', alSalir);
    }
    avisar({ fase: 'fin', total, fallidas });
  }

  async function enviar(endpoint, datos) {
    const solicitud = new AbortController();
    const timeout = setTimeout(() => solicitud.abort(), 10000);
    try {
      const respuesta = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datos), signal: solicitud.signal
      });
      if (!respuesta.ok) {
        const error = new Error('No se pudo enviar');
        error.estado = respuesta.status;
        throw error;
      }
      try { return await respuesta.json(); } catch (e) { return null; }
    } finally {
      clearTimeout(timeout);
    }
  }

  async function montar(form, config = {}) {
    const respuesta = await fetch(form.dataset.schema, { mode: 'same-origin' });
    if (!respuesta.ok) throw new Error('No se pudo cargar el formulario');
    const schema = await respuesta.json();
    const campos = new Map();
    const secciones = new Map();
    const cuerpo = form.querySelector('[data-form-fields]');
    const acciones = form.querySelector('[data-form-actions]');
    const boton = form.querySelector('[type="submit"]');
    const estado = form.querySelector('[data-form-status]');
    const respaldo = form.querySelector('[data-form-fallback]');
    const trampa = form.elements.sitio_web;
    const endpoint = (config.endpoint || '').trim();
    const mock = !endpoint || /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(location.hostname);
    const sitio = mock ? '' : (config.turnstileSiteKey || '').trim();
    const verificacion = prepararTurnstile(form, sitio);
    const animaciones = new WeakMap();
    const movimientoReducido = window.matchMedia('(prefers-reduced-motion: reduce)');
    const etiquetaBoton = boton.textContent;
    let activas = new Set();
    let visiblesAntes = new Set();
    let intento = false;
    let enviando = false;
    let terminado = false;
    let folio;

    schema.secciones.forEach((seccion, indice) => {
      const caja = elemento('section', 'q-section');
      const titulo = elemento('h2', 'q-section-title', seccion.titulo);
      titulo.id = form.id + '-seccion-' + indice;
      caja.setAttribute('aria-labelledby', titulo.id);
      caja.hidden = true;
      if (indice === 0) caja.classList.add('q-section-first');
      caja.append(titulo);
      if (seccion.id === 'diseno') caja.classList.add('q-section-style');
      if (seccion.descripcion) {
        const descripcion = elemento('p', 'q-section-description', seccion.descripcion);
        descripcion.id = titulo.id + '-descripcion';
        caja.setAttribute('aria-describedby', descripcion.id);
        caja.append(descripcion);
      }
      seccion.campos.forEach(campo => {
        const vista = renderCampo(campo, form.id + '-');
        caja.append(vista.caja);
        campos.set(campo.id, vista);
      });
      secciones.set(seccion.id, caja);
      cuerpo.append(caja);
    });

    // Opcional: <form data-fotos="id-de-sección"> añade el bloque al final de ella.
    const fotos = secciones.has(form.dataset.fotos)
      ? prepararFotos(secciones.get(form.dataset.fotos), form.id) : null;
    // Las fotos van antes de la casilla de consentimiento, no después.
    const antes = campos.get(form.dataset.fotosAntes);
    if (fotos && antes) antes.caja.before(secciones.get(form.dataset.fotos).querySelector('.q-photos'));

    function actualizar(animar) {
      const vista = evaluar(schema, campo => leerCampo(campos.get(campo.id)));
      const sinMovimiento = !animar || movimientoReducido.matches;

      // Al salir de una rama se borra su estado en el DOM y se excluye del envío.
      schema.secciones.forEach(seccion => {
        const visible = vista.secciones.has(seccion.id);
        const antes = visiblesAntes.has(seccion.id);
        if (visible !== antes) animarVisibilidad(secciones.get(seccion.id), visible, animaciones, sinMovimiento);
        seccion.campos.forEach(campo => {
          const campoVista = campos.get(campo.id);
          const activo = vista.activas.has(campo.id);
          const activoAntes = activas.has(campo.id);
          const limiteAlcanzado = activo && campo.tipo === 'checkbox' &&
            vista.activas.get(campo.id).length >= campo.maxSeleccion;
          campoVista.controles.forEach(control => {
            control.disabled = !activo || (limiteAlcanzado && !control.checked);
          });
          if (!activo && activoAntes) {
            limpiarCampo(campoVista);
            mostrarError(campoVista, '');
          }
          // Si toda la sección sale, su animación también cubre los campos.
          if (visible && (!antes || activo !== activoAntes)) {
            animarVisibilidad(campoVista.caja, activo, animaciones, sinMovimiento || !antes);
          }
        });
      });
      activas = new Set(vista.activas.keys());
      visiblesAntes = vista.secciones;
      acciones.hidden = !!form.dataset.showAfter && !presente(vista.activas.get(form.dataset.showAfter));
      const respuestas = Object.create(null);
      vista.activas.forEach((valor, id) => { respuestas[id] = valor; });
      return respuestas;
    }

    function revisar(respuestas) {
      const errores = validar(schema, respuestas);
      activas.forEach(id => mostrarError(campos.get(id), errores.get(id) || ''));
      return errores;
    }

    form.addEventListener('input', () => {
      const respuestas = actualizar(true);
      if (intento) revisar(respuestas);
    });

    form.addEventListener('submit', async evento => {
      evento.preventDefault();
      if (enviando || terminado) return;
      const fingido = !!trampa.value;
      let respuestas = {};
      if (!fingido) {
        const actuales = actualizar(false);
        intento = true;
        const errores = revisar(actuales);
        if (errores.size) {
          campos.get(errores.keys().next().value).controles.find(control => !control.disabled)?.focus();
          return;
        }
        if (sitio && !verificacion.token()) {
          verificacion.iniciar();
          estado.textContent = 'Completa la verificación de seguridad e intenta enviar de nuevo.';
          return;
        }
        respuestas = payload(schema, actuales);
      }

      if (!folio) folio = generarFolio();
      const datos = {
        formulario: schema.id, version: schema.version, folio, respuestas,
        meta: config.meta ? config.meta() : { pagina: location.pathname },
        turnstile: verificacion.token()
      };
      // `fotos` sólo dice cuántas son, para que el receptor firme el token de subida.
      const elegidas = fotos && !mock && !fingido ? fotos.elegidas() : [];
      if (elegidas.length) datos.fotos = elegidas.length;
      let token = '';
      enviando = true;
      cuerpo.disabled = true;
      boton.disabled = true;
      boton.textContent = 'Enviando…';
      estado.textContent = 'Enviando tu cuestionario…';
      respaldo.hidden = true;
      try {
        if (mock || fingido) {
          await new Promise(resolve => setTimeout(resolve, 600));
          if (!fingido) console.info('[MOCK cuestionario]', datos);
        } else {
          const confirmacion = await enviar(endpoint, datos);
          if (confirmacion && typeof confirmacion.subida === 'string') token = confirmacion.subida;
          // El servidor es la fuente de verdad del folio (idempotente por folio).
          if (confirmacion && typeof confirmacion.folio === 'string' && /^F33-[A-Z2-9]{6}$/.test(confirmacion.folio)) {
            folio = confirmacion.folio;
            datos.folio = folio;
          }
        }
      } catch (error) {
        estado.textContent = error && error.estado === 429
          ? 'Recibimos varios envíos desde tu conexión. Intenta más tarde o escríbenos por WhatsApp.'
          : error && error.estado === 422
            ? 'Revisa tus respuestas: alguna no se pudo validar. Si el problema sigue, escríbenos por WhatsApp.'
            : 'No pudimos enviar tu cuestionario. Intenta de nuevo o escríbenos por WhatsApp.';
        respaldo.hidden = false;
        verificacion.reiniciar();
        return;
      } finally {
        enviando = false;
        cuerpo.disabled = false;
        boton.disabled = false;
        boton.textContent = etiquetaBoton;
      }
      terminado = true;
      estado.textContent = '';
      campos.forEach(limpiarCampo);
      trampa.value = '';
      form.hidden = true;
      if (config.alEnviar) config.alEnviar({ datos, mock, fingido });
      if (fotos) fotos.vaciar();
      // La confirmación ya está en pantalla: la subida no la retrasa.
      if (elegidas.length) {
        subirFotos({
          endpoint, folio: datos.folio, token, elegidas,
          avisar: avance => { if (config.alFotos) config.alFotos({ ...avance, folio: datos.folio }); }
        });
      }
    });

    actualizar(false);
    return { schema, mock };
  }

  const Cuestionario = { visibles, limpiar, payload, validar, montar, quitarMetadatos, reducirFoto };
  if (typeof module !== 'undefined' && module.exports) module.exports = Cuestionario;
  if (typeof window !== 'undefined') window.Cuestionario = Cuestionario;
})();
