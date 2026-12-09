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
    var estados = ['cargando', 'invalido', 'error-red', 'contenido'];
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
      mostrar('contenido');
    }).catch(function () {
      mostrar('error-red');
    });
  }

  porId('reintentar').addEventListener('click', cargar);
  porId('cerrar-visor').addEventListener('click', cerrarVisor);
  porId('visor').addEventListener('click', function (evento) {
    if (evento.target === porId('visor')) cerrarVisor();
  });
  document.addEventListener('keydown', function (evento) {
    if (evento.key === 'Escape') cerrarVisor();
  });
  window.addEventListener('pagehide', function () {
    urlsFotos.forEach(function (url) { URL.revokeObjectURL(url); });
  });

  cargar();
})();
