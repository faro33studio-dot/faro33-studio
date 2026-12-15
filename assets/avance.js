/* Página privada de avance del cliente.
 *
 * El token viaja en el fragmento de la URL (#t=...) y solo se envía en la
 * cabecera X-F33-Avance. Nunca se pone en la URL de una petición, en el
 * historial de red, en Referer ni en la consola.
 */
(function () {
  'use strict';

  const API = 'https://faro33-intake.faro33studio.workers.dev';
  const WHATSAPP = '526675402559';
  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun',
    'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var token = '';
  var urlsFotos = [];
  var bienvenidaVista = false;
  var propuesta = null;
  var portada = null;
  var lectura = null;

  function porId(id) {
    return document.getElementById(id);
  }

  function crear(tag, clase, texto) {
    var nodo = document.createElement(tag);
    if (clase) nodo.className = clase;
    if (texto !== undefined && texto !== null) nodo.textContent = String(texto);
    return nodo;
  }

  function limpiar(nodo) {
    while (nodo.firstChild) nodo.removeChild(nodo.firstChild);
  }

  function mostrar(estado) {
    var estados = ['cargando', 'invalido', 'error-red', 's-home', 'contenido'];
    estados.forEach(function (nombre) {
      porId(nombre).hidden = nombre !== estado;
    });
  }

  function fechaCorta(valor) {
    if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return '';
    var partes = valor.split('-');
    return Number(partes[2]) + ' ' + MESES[Number(partes[1]) - 1] + ' ' + partes[0];
  }

  function tokenDeHash() {
    var coincidencia = String(location.hash || '').match(/^#t=([A-Za-z0-9_-]{43})$/);
    return coincidencia ? coincidencia[1] : '';
  }

  function whatsappDe(mensaje) {
    return 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(mensaje);
  }

  function prepararWhatsApp(cliente, titulo) {
    var proyecto = porId('wa-proyecto');
    if (proyecto) {
      proyecto.href = whatsappDe('Hola Faro 33, soy ' + cliente +
        '. Sobre mi proyecto: ' + titulo + '.');
    }
    var invalido = porId('wa-invalido');
    if (invalido) {
      invalido.href = whatsappDe('Hola Faro 33, necesito un enlace nuevo para ver mi proyecto.');
    }
  }

  function semanaActual(inicio, semanas) {
    if (!inicio || !/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return 0;
    var partes = inicio.split('-').map(Number);
    var inicioUTC = Date.UTC(partes[0], partes[1] - 1, partes[2]);
    var ahora = new Date();
    var hoyUTC = Date.UTC(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
    var dias = Math.floor((hoyUTC - inicioUTC) / 86400000);
    if (dias < 0) return 0;
    return Math.min(semanas, Math.floor(dias / 7) + 1);
  }

  function pintarRegla(datos) {
    var semanas = Number(datos.semanas);
    if (!Number.isInteger(semanas) || semanas < 1) semanas = 1;
    if (semanas > 52) semanas = 52;
    var actual = semanaActual(datos.inicio, semanas);
    var regla = porId('regla');
    limpiar(regla);
    for (var i = 1; i <= semanas; i += 1) {
      var marca = crear('span', 'marca ' + (i <= actual ? 'hecha' : 'pendiente'));
      marca.setAttribute('aria-hidden', 'true');
      regla.appendChild(marca);
    }
    porId('semana-texto').textContent = actual === 0
      ? 'Aún no empieza'
      : 'Semana ' + actual + ' de ' + semanas;
  }

  function textoEtapa(etapa) {
    var fecha = fechaCorta(etapa.fecha);
    if (etapa.estado === 'ok') return fecha ? 'Terminada · ' + fecha : 'Terminada';
    if (etapa.estado === 'now') return fecha ? 'En curso · ' + fecha : 'En curso';
    return fecha ? 'Programada · ' + fecha : 'Pendiente';
  }

  function pintarEtapas(etapas) {
    var lista = porId('etapas');
    limpiar(lista);
    etapas.forEach(function (etapa, indice) {
      var elemento = crear('li', 'etapa ' + etapa.estado);
      if (etapa.estado === 'now') elemento.setAttribute('aria-current', 'step');

      var marca = crear('div', 'marca');
      var circulo = crear('span', 'circulo');
      if (etapa.estado === 'ok') circulo.textContent = '✓';
      else if (etapa.estado === 'now') circulo.textContent = '●';
      else circulo.textContent = String(indice + 1);
      circulo.setAttribute('aria-hidden', 'true');
      marca.appendChild(circulo);
      marca.appendChild(crear('span', 'linea'));
      elemento.appendChild(marca);

      var texto = crear('div', 'texto');
      texto.appendChild(crear('h3', '', etapa.nombre));
      texto.appendChild(crear('p', '', textoEtapa(etapa)));
      elemento.appendChild(texto);
      lista.appendChild(elemento);
    });
  }

  function abrirVisor(url, alt) {
    var visor = porId('visor');
    var imagen = porId('visor-imagen');
    imagen.src = url;
    imagen.alt = alt || 'Foto del avance';
    porId('visor-titulo').textContent = alt || 'Foto';
    if (typeof visor.showModal === 'function') {
      if (!visor.open) visor.showModal();
    } else {
      visor.setAttribute('open', 'open');
    }
  }

  function cerrarVisor() {
    var visor = porId('visor');
    if (typeof visor.close === 'function' && visor.open) visor.close();
    else {
      visor.removeAttribute('open');
      porId('visor-imagen').removeAttribute('src');
    }
  }

  function cargarFoto(contenedor, avance, n, alt) {
    var boton = crear('button', 'foto');
    boton.type = 'button';
    boton.setAttribute('aria-label', 'Abrir foto ' + n + ' del avance');
    var imagen = document.createElement('img');
    imagen.alt = alt;
    imagen.loading = 'lazy';
    boton.appendChild(imagen);
    contenedor.appendChild(boton);

    var url = API + '/avance/foto?id=' + encodeURIComponent(String(avance.id)) +
      '&n=' + encodeURIComponent(String(n));
    fetch(url, {
      headers: { 'X-F33-Avance': token },
      cache: 'no-store'
    }).then(function (respuesta) {
      if (!respuesta.ok) throw new Error('foto');
      return respuesta.blob();
    }).then(function (blob) {
      var objeto = URL.createObjectURL(blob);
      urlsFotos.push(objeto);
      imagen.src = objeto;
      boton.addEventListener('click', function () { abrirVisor(objeto, alt); });
    }).catch(function () {
      boton.remove();
    });
  }

  function pintarNovedades(novedades, titulo) {
    var caja = porId('novedades');
    limpiar(caja);
    if (!Array.isArray(novedades) || novedades.length === 0) {
      caja.appendChild(crear('p', 'vacio', 'Aquí verás las novedades del proyecto.'));
      return;
    }
    novedades.forEach(function (avance, indice) {
      var articulo = crear('article', 'novedad');
      var fecha = fechaCorta(avance.fecha);
      articulo.appendChild(crear('div', 'lbl fecha',
        fecha + (indice === 0 ? ' · nuevo' : '')));
      articulo.appendChild(crear('h3', '', avance.titulo));
      articulo.appendChild(crear('p', 'texto', avance.texto));

      if (Array.isArray(avance.fotos) && avance.fotos.length > 0) {
        var fotos = crear('div', 'fotos-novedad' +
          (avance.fotos.length === 1 ? ' una' : ''));
        avance.fotos.forEach(function (foto) {
          cargarFoto(fotos, avance, foto.n,
            'Foto ' + foto.n + ' del avance: ' + (titulo || ''));
        });
        articulo.appendChild(fotos);
      }
      caja.appendChild(articulo);
    });
  }

  function mostrarProyecto(cliente) {
    try {
      bienvenidaVista = bienvenidaVista || sessionStorage.getItem('f33-avance-bienvenida') === '1';
    } catch {
      // El acceso sigue funcionando con el almacenamiento deshabilitado.
    }
    if (bienvenidaVista) {
      mostrar('contenido');
      return;
    }

    var titulo = porId('h-nombre');
    var nombre = cliente.trim().split(/\s+/)[0];
    titulo.textContent = nombre ? 'Bienvenido, ' : 'Bienvenido';
    if (nombre) titulo.appendChild(crear('em', '', nombre));
    var estrellas = porId('estrellas');
    if (!estrellas.firstChild) {
      for (var i = 0; i < 38; i += 1) {
        var estrella = crear('i');
        estrella.style.left = Math.random() * 100 + '%';
        estrella.style.top = Math.random() * 62 + '%';
        estrella.style.animationDelay = -Math.random() * 3.4 + 's';
        estrellas.appendChild(estrella);
      }
    }
    bienvenidaVista = true;
    try {
      sessionStorage.setItem('f33-avance-bienvenida', '1');
    } catch { /* Se conserva en memoria hasta que se recargue la página. */ }
    mostrar('s-home');
  }

  async function pedirPagina(n, signal) {
    var respuesta = await fetch(API + '/avance/propuesta?n=' + n, {
      headers: { 'X-F33-Avance': token },
      cache: 'no-store',
      signal: signal
    });
    if (!respuesta.ok) throw new Error('pagina');
    return respuesta.blob();
  }

  /* Marca mínima: una línea pequeña en la esquina inferior derecha. */
  function marcaDeAgua(ctx, ancho, alto, texto) {
    ctx.save();
    ctx.globalAlpha = .4;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#0E2547';
    ctx.lineWidth = Math.max(1, ancho / 900);
    ctx.font = '600 ' + Math.max(7, Math.round(ancho / 105)) + 'px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    var margen = Math.round(ancho / 90);
    ctx.strokeText(texto, ancho - margen, alto - margen);
    ctx.fillText(texto, ancho - margen, alto - margen);
    ctx.restore();
  }

  async function dibujarPagina(blob, canvas, texto, vigente) {
    var url = URL.createObjectURL(blob);
    try {
      var imagen = new Image();
      imagen.src = url;
      await imagen.decode();
      if (!vigente()) return;
      var escala = Math.min(1, 2600 / Math.max(imagen.naturalWidth, imagen.naturalHeight));
      canvas.width = Math.max(1, Math.round(imagen.naturalWidth * escala));
      canvas.height = Math.max(1, Math.round(imagen.naturalHeight * escala));
      var ctx = canvas.getContext('2d');
      ctx.drawImage(imagen, 0, 0, canvas.width, canvas.height);
      marcaDeAgua(ctx, canvas.width, canvas.height, texto);
      canvas.hidden = false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function vaciarCanvas(canvas) {
    canvas.width = 0;
    canvas.height = 0;
    canvas.hidden = true;
  }

  function pintarPropuesta(datos) {
    var actual = datos.propuesta;
    propuesta = actual && Number.isInteger(actual.paginas) && actual.paginas > 0 && actual.paginas <= 40
      ? { ...actual, marca: datos.cliente + ' · ' + new Date().toLocaleDateString('es-MX') }
      : null;
    porId('bloque-propuesta').hidden = !propuesta;
    var canvas = porId('portada-propuesta');
    vaciarCanvas(canvas);
    portada = null;
    if (!propuesta) return;
    porId('propuesta-titulo').textContent = propuesta.titulo || 'Propuesta de diseño';
    porId('propuesta-fecha').textContent = propuesta.fecha;
    porId('propuesta-sub').textContent = [
      propuesta.subtitulo, propuesta.paginas + (propuesta.paginas === 1 ? ' página' : ' páginas')
    ].filter(Boolean).join(' · ');

    var vigente = propuesta;
    portada = pedirPagina(1);
    portada.then(function (blob) {
      return dibujarPagina(blob, canvas, vigente.marca, function () { return propuesta === vigente; });
    }).catch(function () {
      if (propuesta === vigente) portada = null;
    });
  }

  function paginaDeLectura(sesion, n) {
    if (n === 1 && portada) return portada;
    if (!sesion.paginas.has(n)) {
      sesion.paginas.set(n, pedirPagina(n, sesion.control.signal).catch(function (error) {
        sesion.paginas.delete(n);
        throw error;
      }));
    }
    return sesion.paginas.get(n);
  }

  /* La página entra por el lado hacia el que se avanzó; la primera vez, invita a girar el teléfono. */
  function entrarPagina(canvas, sesion) {
    var lado = sesion.lado;
    sesion.lado = 0;
    if (lado && canvas.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      canvas.animate([{ transform: 'translateX(' + (lado * 48) + 'px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 220, easing: 'ease-out' });
    }
    if (!sesion.invitado) {
      sesion.invitado = true;
      if (window.matchMedia('(orientation: portrait) and (pointer: coarse)').matches) {
        porId('v-girar').hidden = false;
        sesion.aviso = setTimeout(ocultarGiro, 4000);
      }
    }
  }

  function ocultarGiro() {
    porId('v-girar').hidden = true;
  }

  async function navegarPropuesta(n) {
    var sesion = lectura;
    if (!sesion || n < 1 || n > propuesta.paginas) return;
    sesion.lado = n > sesion.n ? 1 : n < sesion.n ? -1 : 0;
    sesion.n = n;
    var turno = ++sesion.turno;
    function vigente() { return lectura === sesion && sesion.turno === turno; }
    var canvas = porId('lienzo');
    var estado = porId('v-estado');
    vaciarCanvas(canvas);
    porId('v-pos').textContent = n + ' / ' + propuesta.paginas;
    porId('v-prev').disabled = n <= 1;
    porId('v-next').disabled = n >= propuesta.paginas;
    canvas.style.transform = '';
    estado.textContent = 'Cargando página…';

    try {
      var blob = await paginaDeLectura(sesion, n);
      if (!vigente()) return;
      await dibujarPagina(blob, canvas, propuesta.marca, vigente);
      if (!vigente()) return;
      estado.textContent = '';
      entrarPagina(canvas, sesion);
      sesion.paginas.forEach(function (_pagina, indice) {
        if (indice !== n && indice !== n + 1) sesion.paginas.delete(indice);
      });
      if (n < propuesta.paginas) paginaDeLectura(sesion, n + 1).catch(function () {});
    } catch {
      if (vigente()) {
        var reintentar = crear('button', 'boton', 'Reintentar');
        reintentar.type = 'button';
        reintentar.addEventListener('click', function () { navegarPropuesta(n); });
        estado.textContent = 'No pudimos cargar la página. ';
        estado.appendChild(reintentar);
      }
    }
  }

  function actualizarVelo() {
    porId('velo').hidden = !lectura || (!document.hidden && document.hasFocus());
  }

  function abrirPropuesta() {
    var visor = porId('visor-propuesta');
    if (!propuesta || visor.open) return;
    lectura = { n: 1, turno: 0, paginas: new Map(), control: new AbortController() };
    visor.showModal();
    actualizarVelo();
    navegarPropuesta(1);
  }

  function limpiarLectura() {
    if (lectura) {
      lectura.control.abort();
      clearTimeout(lectura.aviso);
    }
    ocultarGiro();
    porId('lienzo').style.transform = '';
    lectura = null;
    vaciarCanvas(porId('lienzo'));
    porId('v-estado').textContent = '';
    porId('velo').hidden = true;
  }

  function cerrarPropuesta() {
    limpiarLectura();
    var visor = porId('visor-propuesta');
    if (visor.open) visor.close();
  }

  /* Deslizar de lado cambia de página. Con zoom o dos dedos no hace nada. */
  function prepararGestos() {
    var escena = porId('lienzo').parentElement;
    var lienzo = porId('lienzo');
    var x0 = null, y0 = 0, t0 = 0, eje = '';
    var vista = window.visualViewport;
    function conZoom() { return vista && vista.scale > 1.01; }
    function soltar() { x0 = null; lienzo.style.transform = ''; }
    if (vista) vista.addEventListener('resize', function () { escena.style.touchAction = conZoom() ? 'auto' : ''; });
    escena.addEventListener('touchstart', function (e) {
      if (!lectura || e.touches.length !== 1 || conZoom()) { soltar(); return; }
      ocultarGiro();
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); eje = '';
    }, { passive: true });
    escena.addEventListener('touchmove', function (e) {
      if (x0 === null) return;
      if (e.touches.length !== 1) { soltar(); return; }
      var dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
      if (!eje && Math.max(Math.abs(dx), Math.abs(dy)) > 10) eje = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (eje !== 'x') return;
      var tope = (dx > 0 && lectura.n <= 1) || (dx < 0 && lectura.n >= propuesta.paginas);
      lienzo.style.transform = 'translateX(' + (tope ? dx / 4 : dx) + 'px)';
    }, { passive: true });
    escena.addEventListener('touchend', function (e) {
      if (x0 === null || !lectura) return;
      var dx = e.changedTouches[0].clientX - x0;
      var pasa = eje === 'x' && (Math.abs(dx) > 60 || (Math.abs(dx) > 30 && Date.now() - t0 < 250));
      var n = lectura.n + (dx < 0 ? 1 : -1);
      soltar();
      if (pasa && n >= 1 && n <= propuesta.paginas) navegarPropuesta(n);
    });
    escena.addEventListener('touchcancel', soltar);
    window.addEventListener('orientationchange', ocultarGiro);
  }

  function pintar(datos) {
    porId('saludo').textContent = 'Hola, ' + (datos.cliente || '');
    porId('titulo').textContent = datos.titulo || '';

    var lugar = [];
    if (datos.ciudad) lugar.push(datos.ciudad);
    if (fechaCorta(datos.inicio)) lugar.push('inicio ' + fechaCorta(datos.inicio));
    if (fechaCorta(datos.entrega)) {
      lugar.push('entrega estimada ' + fechaCorta(datos.entrega));
    }
    porId('lugar').textContent = lugar.join(' · ');

    var porcentaje = Number(datos.porcentaje);
    if (!Number.isFinite(porcentaje)) porcentaje = 0;
    porcentaje = Math.max(0, Math.min(100, Math.round(porcentaje)));
    porId('porcentaje').textContent = String(porcentaje);
    porId('porcentaje-caja').setAttribute('role', 'progressbar');
    porId('porcentaje-caja').setAttribute('aria-valuemin', '0');
    porId('porcentaje-caja').setAttribute('aria-valuemax', '100');
    porId('porcentaje-caja').setAttribute('aria-valuenow', String(porcentaje));
    porId('porcentaje-caja').setAttribute('aria-label', 'Avance del proyecto');

    pintarRegla(datos);
    pintarPropuesta(datos);

    var proximo = datos.proximo || {};
    var hayProximo = (proximo.titulo || '').trim() !== '' ||
      (proximo.texto || '').trim() !== '';
    porId('bloque-proximo').hidden = !hayProximo;
    porId('proximo-titulo').textContent = proximo.titulo || '';
    porId('proximo-texto').textContent = proximo.texto || '';

    pintarEtapas(Array.isArray(datos.etapas) ? datos.etapas : []);
    pintarNovedades(datos.novedades, datos.titulo);
    prepararWhatsApp(datos.cliente || '', datos.titulo || '');
    porId('anuncio').textContent = 'Proyecto cargado.';
  }

  function cargar() {
    urlsFotos.forEach(function (url) { URL.revokeObjectURL(url); });
    urlsFotos = [];
    mostrar('cargando');
    token = tokenDeHash();
    prepararWhatsApp('', '');
    if (!token) {
      mostrar('invalido');
      return;
    }

    fetch(API + '/avance', {
      headers: { 'X-F33-Avance': token },
      cache: 'no-store'
    }).then(function (respuesta) {
      if (respuesta.status === 404) {
        mostrar('invalido');
        return null;
      }
      if (!respuesta.ok) throw new Error('red');
      return respuesta.json();
    }).then(function (datos) {
      if (!datos) return;
      pintar(datos);
      mostrarProyecto(datos.cliente || '');
    }).catch(function () {
      mostrar('error-red');
    });
  }

  porId('h-entrar').addEventListener('click', function () {
    mostrar('contenido');
    porId('titulo').focus();
  });
  document.querySelector('.salto').addEventListener('click', function (evento) {
    evento.preventDefault();
    if (!porId('contenido').hidden) porId('titulo').focus();
    else if (!porId('s-home').hidden) porId('h-entrar').focus();
  });
  porId('abrir-propuesta').addEventListener('click', abrirPropuesta);
  porId('v-cerrar').addEventListener('click', cerrarPropuesta);
  porId('v-prev').addEventListener('click', function () { if (lectura) navegarPropuesta(lectura.n - 1); });
  porId('v-next').addEventListener('click', function () { if (lectura) navegarPropuesta(lectura.n + 1); });
  porId('visor-propuesta').addEventListener('cancel', function (evento) {
    evento.preventDefault();
    cerrarPropuesta();
  });
  porId('visor-propuesta').addEventListener('close', function () {
    if (!porId('visor-propuesta').open) limpiarLectura();
  });
  ['contextmenu', 'copy', 'cut', 'dragstart', 'selectstart'].forEach(function (tipo) {
    ['visor-propuesta', 'bloque-propuesta'].forEach(function (id) {
      porId(id).addEventListener(tipo, function (evento) { evento.preventDefault(); });
    });
  });
  document.addEventListener('keydown', function (evento) {
    if (!lectura) return;
    var tecla = evento.key.toLowerCase();
    if ((evento.ctrlKey || evento.metaKey) && ['s', 'p', 'c', 'x', 'a'].includes(tecla)) {
      evento.preventDefault();
    } else if (tecla === 'arrowleft' || tecla === 'arrowright') {
      evento.preventDefault();
      navegarPropuesta(lectura.n + (tecla === 'arrowright' ? 1 : -1));
    }
  });
  window.addEventListener('blur', function () { if (lectura) porId('velo').hidden = false; });
  window.addEventListener('focus', actualizarVelo);
  document.addEventListener('visibilitychange', actualizarVelo);
  window.addEventListener('beforeprint', function () { if (lectura) porId('velo').hidden = false; });
  window.addEventListener('afterprint', actualizarVelo);

  prepararGestos();
  porId('reintentar').addEventListener('click', cargar);
  porId('cerrar-visor').addEventListener('click', cerrarVisor);
  porId('visor').addEventListener('click', function (evento) {
    if (evento.target === porId('visor')) cerrarVisor();
  });
  document.addEventListener('keydown', function (evento) {
    if (evento.key === 'Escape') cerrarVisor();
  });
  window.addEventListener('pagehide', function () {
    cerrarPropuesta();
    urlsFotos.forEach(function (url) { URL.revokeObjectURL(url); });
  });

  cargar();
})();
