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
  var NOTAS_ETAPA = {
    'Medición': 'Medimos tu espacio con detalle.',
    'Diseño y aprobación': 'Damos forma a la propuesta y la revisamos contigo.',
    'Fabricación en taller': 'Talleres aliados fabrican cada pieza sobre nuestros planos.',
    'Instalación': 'Instalamos en tu espacio.',
    'Entrega y revisión': 'Revisamos todo contigo y te entregamos.'
  };
  var token = '';
  var urlsFotos = [];
  var fotosCache = new Map();
  var heroUrl = null;
  var heroPedido = 0;
  var bienvenidaVista = false;
  var propuesta = null;
  var portada = null;
  var lectura = null;
  var porcentajeActual = 0;
  var tituloProyecto = '';
  var observador = null;
  var celebradas = new Set();
  var contadorToken = null;
  var temporizadorHero = null;
  var novedadActual = null;
  var fotosActuales = [];
  var fotoIndice = 0;

  /* iPhone/iPad (incluido iPadOS 13+, que se presenta como Mac con pantalla
   * táctil), Android o computadora. Solo decide qué botones de Wallet se ven. */
  function plataformaDe(agente, toques) {
    var ua = String(agente || '');
    var tactil = Number(toques) || 0;
    if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
    if (/Macintosh/i.test(ua) && tactil > 1) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'computadora';
  }

  var PLATAFORMA = plataformaDe(
    typeof navigator !== 'undefined' ? navigator.userAgent : '',
    typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0
  );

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

  function reducidoMovimiento() {
    return typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      var marca = crear('i', i === actual ? 'current' : '');
      marca.style.setProperty('--i', String(i - 1));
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

  function notaEtapa(nombre) {
    return Object.prototype.hasOwnProperty.call(NOTAS_ETAPA, nombre)
      ? NOTAS_ETAPA[nombre]
      : '';
  }

  function marcaCheck() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'check');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 12 L9 17 L20 6');
    svg.appendChild(path);
    return svg;
  }

  function alternarEtapa(boton, detalle, plus) {
    var abierta = boton.getAttribute('aria-expanded') === 'true';
    boton.setAttribute('aria-expanded', abierta ? 'false' : 'true');
    if (abierta) {
      detalle.setAttribute('inert', '');
      detalle.inert = true;
    } else {
      detalle.removeAttribute('inert');
      detalle.inert = false;
    }
    plus.textContent = abierta ? '+' : '−';
  }

  function pintarEtapas(etapas) {
    var lista = porId('etapas');
    limpiar(lista);
    var validas = Array.isArray(etapas) ? etapas : [];
    validas.forEach(function (etapa, indice) {
      if (!etapa || typeof etapa !== 'object') return;
      var estado = etapa.estado === 'ok' || etapa.estado === 'now' || etapa.estado === 'next'
        ? etapa.estado
        : 'next';
      var elemento = crear('li', 'stage ' + estado);
      if (estado === 'now') elemento.setAttribute('aria-current', 'step');

      var nombre = etapa.nombre === undefined || etapa.nombre === null
        ? ''
        : String(etapa.nombre);
      var nota = notaEtapa(nombre);

      var numero = crear('span', 'number');
      numero.setAttribute('aria-hidden', 'true');
      if (estado === 'ok') numero.appendChild(marcaCheck());
      else numero.textContent = String(indice + 1).padStart(2, '0');

      var texto = crear('span', 'stage-text');
      texto.appendChild(crear('strong', '', nombre));
      texto.appendChild(crear('span', 'status', textoEtapa(etapa)));

      if (nota) {
        var boton = crear('button');
        boton.type = 'button';
        boton.setAttribute('aria-expanded', 'false');
        var idDetalle = 'detalle-etapa-' + indice;
        boton.setAttribute('aria-controls', idDetalle);
        boton.appendChild(numero);
        boton.appendChild(texto);
        var plus = crear('span', 'plus', '+');
        plus.setAttribute('aria-hidden', 'true');
        boton.appendChild(plus);
        elemento.appendChild(boton);

        var detalle = crear('div', 'stage-detail');
        detalle.id = idDetalle;
        detalle.setAttribute('inert', '');
        detalle.inert = true;
        detalle.appendChild(crear('div', '', nota));
        elemento.appendChild(detalle);

        boton.addEventListener('click', function () {
          alternarEtapa(boton, detalle, plus);
        });
        if (estado === 'now') {
          boton.setAttribute('aria-expanded', 'true');
          detalle.removeAttribute('inert');
          detalle.inert = false;
          plus.textContent = '−';
        }
      } else {
        var fila = crear('div', 'stage-cabeza');
        fila.appendChild(numero);
        fila.appendChild(texto);
        elemento.appendChild(fila);
      }
      lista.appendChild(elemento);
    });
  }

  function cargarFotoUrl(idAvance, n) {
    var clave = String(idAvance) + '|' + String(n);
    if (fotosCache.has(clave)) return fotosCache.get(clave);
    var url = API + '/avance/foto?id=' + encodeURIComponent(String(idAvance)) +
      '&n=' + encodeURIComponent(String(n));
    var promesa = fetch(url, {
      headers: { 'X-F33-Avance': token },
      cache: 'no-store'
    }).then(function (respuesta) {
      if (!respuesta.ok) throw new Error('foto');
      return respuesta.blob();
    }).then(function (blob) {
      var objeto = URL.createObjectURL(blob);
      urlsFotos.push(objeto);
      return objeto;
    }).catch(function () {
      fotosCache.delete(clave);
      return null;
    });
    fotosCache.set(clave, promesa);
    return promesa;
  }

  function limpiarHero() {
    heroPedido += 1;
    if (heroUrl) {
      URL.revokeObjectURL(heroUrl);
      heroUrl = null;
    }
    var picture = document.querySelector('.hero-media');
    if (!picture) return;
    picture.hidden = true;
    picture.classList.remove('visible');
    var imagen = picture.querySelector('img');
    if (imagen) imagen.removeAttribute('src');
  }

  function cargarHero() {
    var picture = document.querySelector('.hero-media');
    if (!picture) return;
    var imagen = picture.querySelector('img');
    if (!imagen) return;
    var tokenPedido = token;
    var pedido = ++heroPedido;
    picture.hidden = true;
    picture.classList.remove('visible');
    fetch(API + '/avance/hero', {
      headers: { 'X-F33-Avance': tokenPedido },
      cache: 'no-store'
    }).then(function (respuesta) {
      if (!respuesta.ok) throw new Error('hero');
      return respuesta.blob();
    }).then(function (blob) {
      if (pedido !== heroPedido || tokenPedido !== token) return null;
      if (!blob || !blob.size) throw new Error('hero');
      return new Promise(function (resolve, reject) {
        function listo() {
          imagen.removeEventListener('load', listo);
          imagen.removeEventListener('error', fallo);
          resolve(blob);
        }
        function fallo() {
          imagen.removeEventListener('load', listo);
          imagen.removeEventListener('error', fallo);
          reject(new Error('hero'));
        }
        imagen.addEventListener('load', listo);
        imagen.addEventListener('error', fallo);
        var url = URL.createObjectURL(blob);
        if (heroUrl) URL.revokeObjectURL(heroUrl);
        heroUrl = url;
        imagen.src = url;
      });
    }).then(function (blob) {
      if (!blob || pedido !== heroPedido || tokenPedido !== token) return;
      var fuente = picture.querySelector('source');
      if (fuente) fuente.remove();
      picture.hidden = false;
      if (reducidoMovimiento()) {
        picture.classList.add('visible');
        return;
      }
      function mostrarHero() {
        if (pedido !== heroPedido) return;
        picture.classList.add('visible');
      }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () {
          requestAnimationFrame(mostrarHero);
        });
      } else {
        mostrarHero();
      }
    }).catch(function () {
      if (pedido !== heroPedido || tokenPedido !== token) return;
      if (heroUrl) {
        URL.revokeObjectURL(heroUrl);
        heroUrl = null;
      }
      imagen.removeAttribute('src');
      picture.hidden = true;
      picture.classList.remove('visible');
    });
  }

  function abrirDialogo(dialogo, origen) {
    if (!dialogo) return;
    if (typeof dialogo.showModal === 'function') {
      if (!dialogo.open) dialogo.showModal();
    } else {
      dialogo.setAttribute('open', 'open');
    }
    if (origen && !reducidoMovimiento()) animarApertura(origen, dialogo);
  }

  function cerrarDialogo(dialogo) {
    if (!dialogo) return;
    if (typeof dialogo.close === 'function' && dialogo.open) dialogo.close();
    else dialogo.removeAttribute('open');
  }

  function animarApertura(origen, dialogo) {
    if (!origen || !dialogo || typeof dialogo.animate !== 'function') return;
    var a = origen.getBoundingClientRect();
    var b = dialogo.getBoundingClientRect();
    var ancho = b.width || 1;
    var alto = b.height || 1;
    dialogo.animate([
      {
        transform: 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px) scale(' +
          (a.width / ancho) + ',' + (a.height / alto) + ')',
        opacity: .55,
        transformOrigin: 'top left'
      },
      { transform: 'none', opacity: 1, transformOrigin: 'top left' }
    ], { duration: 480, easing: 'cubic-bezier(.22,1,.36,1)' });
  }

  function actualizarFoto() {
    var total = fotosActuales.length;
    var contador = porId('foto-contador');
    var anterior = porId('foto-anterior');
    var siguiente = porId('foto-siguiente');
    if (!total) {
      contador.textContent = '';
      anterior.disabled = true;
      siguiente.disabled = true;
      return;
    }
    if (fotoIndice < 0) fotoIndice = 0;
    if (fotoIndice > total - 1) fotoIndice = total - 1;
    contador.textContent = 'Foto ' + (fotoIndice + 1) + ' de ' + total;
    anterior.disabled = fotoIndice === 0;
    siguiente.disabled = fotoIndice === total - 1;
    var puntos = porId('novedad-puntos-foto').querySelectorAll('button');
    Array.prototype.forEach.call(puntos, function (b, i) {
      b.setAttribute('aria-current', i === fotoIndice ? 'true' : 'false');
    });
  }

  function irAFoto(indice) {
    var total = fotosActuales.length;
    if (!total) return;
    if (indice < 0) indice = 0;
    if (indice > total - 1) indice = total - 1;
    fotoIndice = indice;
    var cont = porId('novedad-fotos');
    if (cont) {
      cont.scrollTo({
        left: fotoIndice * cont.clientWidth,
        behavior: reducidoMovimiento() ? 'auto' : 'smooth'
      });
    }
    actualizarFoto();
  }

  function moverFoto(delta) {
    irAFoto(fotoIndice + delta);
  }

  function abrirNovedad(avance, origen) {
    var dialogo = porId('visor-novedad');
    novedadActual = avance || {};
    fotosActuales = (Array.isArray(novedadActual.fotos) ? novedadActual.fotos : [])
      .filter(function (foto) { return foto && foto.n !== undefined && foto.n !== null; });
    fotoIndice = 0;
    porId('novedad-titulo').textContent = novedadActual.titulo || '';
    porId('novedad-texto').textContent = novedadActual.texto || '';

    var cont = porId('novedad-fotos');
    var puntos = porId('novedad-puntos-foto');
    limpiar(cont);
    limpiar(puntos);
    porId('novedad-galeria').hidden = fotosActuales.length === 0;

    fotosActuales.forEach(function (foto, i) {
      var div = crear('div', 'photo');
      var img = document.createElement('img');
      img.alt = 'Foto ' + (i + 1) + ' del avance: ' + tituloProyecto;
      img.decoding = 'async';
      div.appendChild(img);
      cont.appendChild(div);
      cargarFotoUrl(novedadActual.id, foto.n).then(function (url) {
        if (url && novedadActual === avance) img.src = url;
      });
      var punto = crear('button');
      punto.type = 'button';
      punto.setAttribute('aria-label', 'Ver foto ' + (i + 1));
      punto.addEventListener('click', function () { irAFoto(i); });
      puntos.appendChild(punto);
    });

    abrirDialogo(dialogo, origen);
    actualizarFoto();
    cont.scrollLeft = 0;
  }

  function cerrarNovedad() {
    cerrarDialogo(porId('visor-novedad'));
    novedadActual = null;
    fotosActuales = [];
    fotoIndice = 0;
  }

  function pintarNovedades(novedades, titulo) {
    var caja = porId('novedades');
    var puntos = porId('novedades-puntos');
    limpiar(caja);
    limpiar(puntos);
    if (!Array.isArray(novedades) || novedades.length === 0) {
      caja.appendChild(crear('p', 'vacio', 'Aquí verás las novedades del proyecto.'));
      return;
    }
    novedades.forEach(function (avance, indice) {
      if (!avance || typeof avance !== 'object') return;
      var articulo = crear('article', 'card news');
      var boton = crear('button');
      boton.type = 'button';
      var thumb = crear('span', 'thumb');
      var fotos = (Array.isArray(avance.fotos) ? avance.fotos : [])
        .filter(function (foto) { return foto && foto.n !== undefined && foto.n !== null; });
      if (fotos.length > 0) {
        thumb.appendChild(crear('span', 'chip',
          fotos.length + (fotos.length === 1 ? ' foto' : ' fotos')));
        var img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        cargarFotoUrl(avance.id, fotos[0].n).then(function (url) {
          if (url) {
            img.src = url;
            if (thumb.firstChild) thumb.insertBefore(img, thumb.firstChild);
            else thumb.appendChild(img);
          }
        });
      }
      boton.appendChild(thumb);
      var copy = crear('span', 'news-copy');
      var fecha = fechaCorta(avance.fecha);
      var etiqueta = fecha + (indice === 0 ? (fecha ? ' · nuevo' : 'nuevo') : '');
      copy.appendChild(crear('span', 'eyebrow muted', etiqueta));
      copy.appendChild(crear('h3', '', avance.titulo || ''));
      copy.appendChild(crear('p', '', avance.texto || ''));
      copy.appendChild(crear('span', 'link', 'Ver novedad →'));
      boton.appendChild(copy);
      boton.addEventListener('click', function () { abrirNovedad(avance, boton); });
      articulo.appendChild(boton);
      caja.appendChild(articulo);

      var punto = crear('button');
      punto.type = 'button';
      punto.setAttribute('aria-label', 'Ver novedad ' + (indice + 1));
      punto.setAttribute('aria-current', indice === 0 ? 'true' : 'false');
      punto.addEventListener('click', function () {
        articulo.scrollIntoView({
          behavior: reducidoMovimiento() ? 'auto' : 'smooth',
          block: 'nearest',
          inline: 'start'
        });
      });
      puntos.appendChild(punto);
    });
    if (!caja.querySelector('.news')) {
      caja.appendChild(crear('p', 'vacio', 'Aquí verás las novedades del proyecto.'));
      limpiar(puntos);
    }
  }

  function actualizarPuntosNovedad() {
    var caja = porId('novedades');
    var botones = porId('novedades-puntos').querySelectorAll('button');
    if (!caja || botones.length === 0) return;
    var tarjetas = caja.querySelectorAll('.news');
    if (!tarjetas.length) return;
    var x = caja.scrollLeft;
    var mejor = 0;
    var mejorDistancia = Infinity;
    for (var j = 0; j < tarjetas.length; j += 1) {
      var distancia = Math.abs(tarjetas[j].offsetLeft - tarjetas[0].offsetLeft - x);
      if (distancia < mejorDistancia) {
        mejorDistancia = distancia;
        mejor = j;
      }
    }
    Array.prototype.forEach.call(botones, function (b, j) {
      b.setAttribute('aria-current', j === mejor ? 'true' : 'false');
    });
  }

  function mostrarProyecto(cliente) {
    try {
      bienvenidaVista = bienvenidaVista ||
        sessionStorage.getItem('f33-avance-bienvenida') === '1';
    } catch {
      // El acceso sigue funcionando con el almacenamiento deshabilitado.
    }
    if (bienvenidaVista) {
      mostrar('contenido');
      prepararContenido();
      return;
    }

    var nombre = String(cliente || '').trim().split(/\s+/)[0];
    var saludo = porId('h-nombre');
    saludo.textContent = nombre ? 'Hola, ' + nombre + '.' : 'Hola.';
    bienvenidaVista = true;
    try {
      sessionStorage.setItem('f33-avance-bienvenida', '1');
    } catch { /* Se conserva en memoria hasta que se recargue la página. */ }
    mostrar('s-home');
  }

  function splitTitle() {
    var h = porId('titulo');
    if (!h || h.querySelector('.w')) return;
    var texto = String(h.textContent || '');
    limpiar(h);
    var trozos = texto.split(/(\s+)/);
    trozos.forEach(function (trozo) {
      if (!trozo) return;
      if (/^\s+$/.test(trozo)) {
        h.appendChild(document.createTextNode(' '));
        return;
      }
      var w = crear('span', 'w');
      w.appendChild(crear('span', '', trozo));
      h.appendChild(w);
    });
  }

  function heroIn(demora) {
    var d = porId('contenido');
    if (!d || d.hidden) return;
    splitTitle();
    if (reducidoMovimiento() || typeof d.animate !== 'function') {
      d.classList.remove('intro');
      activarContenido();
      return;
    }
    d.classList.add('intro');
    var secuencia = [
      ['.hero .top', 0, -10],
      ['.hero-logo', 60, 16],
      ['#saludo', 120, 14],
      ['.hero h1 .w>span', 220, '100%'],
      ['#lugar', 480, 14],
      ['.progress-row', 560, 18],
      ['.bar', 700, 0],
      ['.week-marks', 760, 0],
      ['.weeks', 820, 8]
    ];
    var E = 'cubic-bezier(.22,1,.36,1)';
    secuencia.forEach(function (item) {
      var selector = item[0];
      var t = item[1];
      var y = item[2];
      var ty = typeof y === 'string' ? y : y + 'px';
      var nodos = document.querySelectorAll(selector);
      Array.prototype.forEach.call(nodos, function (el, i) {
        if (typeof el.animate !== 'function') return;
        var esPalabra = selector.indexOf('.w') !== -1;
        el.animate([
          { opacity: 0, transform: 'translateY(' + ty + ')' },
          { opacity: 1, transform: 'none' }
        ], {
          duration: esPalabra ? 900 : 700,
          delay: demora + t + (esPalabra ? i * 90 : 0),
          easing: E,
          fill: 'both'
        });
      });
    });
    clearTimeout(temporizadorHero);
    temporizadorHero = setTimeout(function () {
      d.classList.remove('intro');
      activarContenido();
    }, demora + 560);
  }

  function cineEnter() {
    var w = porId('s-home');
    if (w.hidden) {
      mostrar('contenido');
      prepararContenido();
      return;
    }
    if (reducidoMovimiento() || typeof w.animate !== 'function') {
      w.hidden = true;
      w.classList.remove('cine');
      w.removeAttribute('style');
      mostrar('contenido');
      prepararContenido();
      porId('titulo').focus({ preventScroll: true });
      return;
    }
    var boton = porId('h-entrar');
    if (boton.disabled) return;
    boton.disabled = true;
    window.scrollTo(0, 0);
    var r = w.getBoundingClientRect();
    var lh = w.querySelector('.lighthouse').getBoundingClientRect();
    var lx = lh.left - r.left + lh.width * .5;
    var ly = lh.top - r.top + lh.height * .11;
    w.style.top = (r.top + window.pageYOffset) + 'px';
    w.style.height = r.height + 'px';
    w.classList.add('cine');
    ['cargando', 'invalido', 'error-red'].forEach(function (id) {
      porId(id).hidden = true;
    });
    var d = porId('contenido');
    d.hidden = false;
    d.classList.add('intro');

    var lamp = document.createElement('i');
    lamp.className = 'lamp';
    lamp.style.left = (lx - 7) + 'px';
    lamp.style.top = (ly - 7) + 'px';
    w.appendChild(lamp);

    var E = 'cubic-bezier(.65,0,.35,1)';
    Array.prototype.forEach.call(w.querySelectorAll('h1,p,.btn,small,.brand'), function (el, i) {
      if (typeof el.animate !== 'function') return;
      el.animate([
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-18px)' }
      ], { duration: 380, delay: i * 45, easing: 'ease-in', fill: 'forwards' });
    });
    var haz = w.querySelector('.beam');
    if (haz && typeof haz.animate === 'function') {
      haz.animate([
        { transform: 'translate(-50%,-50%) scaleX(1)', opacity: .8 },
        { transform: 'translate(-50%,-50%) scaleX(2.4) scaleY(1.6)', opacity: 1 }
      ], { duration: 520, easing: 'ease-out', fill: 'forwards' });
    }
    if (typeof lamp.animate === 'function') {
      lamp.animate([
        { opacity: 0, transform: 'scale(.4)' },
        { opacity: 1, transform: 'scale(1.6)', offset: .45 },
        { opacity: 1, transform: 'scale(1)', offset: .8 },
        { opacity: 0, transform: 'scale(.2)' }
      ], { duration: 1300, easing: 'ease-out', fill: 'forwards' });
    }
    var R = Math.hypot(Math.max(lx, r.width - lx), Math.max(ly, r.height - ly));
    var iris = w.animate([
      { clipPath: 'circle(' + R + 'px at ' + lx + 'px ' + ly + 'px)' },
      { clipPath: 'circle(' + R + 'px at ' + lx + 'px ' + ly + 'px)', offset: .3 },
      { clipPath: 'circle(0px at ' + lx + 'px ' + ly + 'px)' }
    ], { duration: 1150, easing: E, fill: 'forwards' });

    function terminarIris() {
      if (w.hidden) return;
      w.hidden = true;
      w.classList.remove('cine');
      w.removeAttribute('style');
      if (lamp.parentNode) lamp.parentNode.removeChild(lamp);
      boton.disabled = false;
      porId('titulo').focus({ preventScroll: true });
    }
    iris.onfinish = terminarIris;
    setTimeout(terminarIris, 1300);
    heroIn(520);
  }

  function prepararContenido() {
    porId('compact').classList.remove('visible');
    window.scrollTo(0, 0);
    heroIn(0);
  }

  function animarProgreso(porcentaje) {
    var anillo = porId('anillo-progreso');
    var numero = porId('porcentaje');
    var barra = porId('barra');
    var medidor = porId('progreso');
    medidor.setAttribute('aria-valuenow', String(porcentaje));
    porId('compact-porcentaje').textContent = porcentaje + '%';
    barra.style.width = porcentaje + '%';
    if (reducidoMovimiento()) {
      anillo.style.transition = 'none';
      anillo.style.strokeDashoffset = String(100 - porcentaje);
      numero.textContent = String(porcentaje);
      barra.style.animation = 'none';
      return;
    }
    barra.style.animation = 'none';
    void barra.offsetWidth;
    barra.style.animation = '';
    anillo.style.transition = 'none';
    anillo.style.strokeDashoffset = '100';
    void anillo.getBoundingClientRect();
    anillo.style.transition = '';
    window.requestAnimationFrame(function () {
      anillo.style.strokeDashoffset = String(100 - porcentaje);
    });
    numero.textContent = '0';
    var inicio = performance.now();
    var duracion = 1000;
    var miToken = {};
    contadorToken = miToken;
    function paso(ahora) {
      if (contadorToken !== miToken) return;
      var q = Math.min(1, (ahora - inicio) / duracion);
      numero.textContent = String(Math.round(porcentaje * (1 - Math.pow(1 - q, 3))));
      if (q < 1) window.requestAnimationFrame(paso);
    }
    window.requestAnimationFrame(paso);
  }

  function observarRevelados() {
    if (typeof IntersectionObserver !== 'function') {
      Array.prototype.forEach.call(
        document.querySelectorAll('.content > .grid > *, .content > .section, .footer'),
        function (el) { el.classList.add('in-view'); }
      );
      Array.prototype.forEach.call(document.querySelectorAll('.stage.ok'), function (el) {
        el.classList.add('seen');
      });
      return;
    }
    if (observador) observador.disconnect();
    observador = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (entrada) {
        if (!entrada.isIntersecting) return;
        var el = entrada.target;
        if (el.classList.contains('stage')) {
          var strong = el.querySelector('strong');
          var clave = strong ? strong.textContent : '';
          if (!celebradas.has(clave)) {
            el.classList.add('seen');
            celebradas.add(clave);
          } else {
            el.classList.add('seen');
            el.classList.add('already');
          }
        } else {
          el.classList.add('in-view');
        }
      });
    }, { threshold: .15 });
    Array.prototype.forEach.call(
      document.querySelectorAll('.content > .grid > *, .content > .section, .footer'),
      function (el) {
        el.classList.add('reveal-section');
        observador.observe(el);
      }
    );
    Array.prototype.forEach.call(document.querySelectorAll('.stage.ok'), function (el) {
      observador.observe(el);
    });
  }

  function actualizarLinea() {
    var contenido = porId('contenido');
    if (!contenido || contenido.hidden) return;
    var hero = document.querySelector('.hero');
    var compact = porId('compact');
    if (hero && compact) {
      compact.classList.toggle('visible', hero.getBoundingClientRect().bottom < 0);
    }
    var stages = porId('etapas');
    if (!stages) return;
    var ahora = stages.querySelector('.stage.now');
    if (!ahora) {
      stages.style.setProperty('--line', '0');
      return;
    }
    var r = stages.getBoundingClientRect();
    var objetivo = ahora.offsetTop + ahora.offsetHeight / 2 - 35;
    var total = Math.max(1, stages.offsetHeight - 70);
    var visible = Math.max(0, Math.min(objetivo, window.innerHeight * .8 - r.top - 35));
    stages.style.setProperty('--line', String(Math.max(0, Math.min(1, visible / total))));
  }

  function activarContenido() {
    animarProgreso(porcentajeActual);
    observarRevelados();
    actualizarLinea();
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
      ? Object.assign({}, actual, {
        marca: (datos.cliente || '') + ' · ' + new Date().toLocaleDateString('es-MX')
      })
      : null;
    porId('bloque-propuesta').hidden = !propuesta;
    var canvas = porId('portada-propuesta');
    vaciarCanvas(canvas);
    portada = null;
    if (!propuesta) return;
    porId('propuesta-titulo').textContent = propuesta.titulo || 'Propuesta de diseño';
    var fechaPropuesta = propuesta.fecha
      ? (fechaCorta(String(propuesta.fecha)) || String(propuesta.fecha))
      : '';
    porId('propuesta-fecha').textContent = fechaPropuesta;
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
    if (!reducidoMovimiento()) animarApertura(porId('abrir-propuesta'), visor);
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

  /* ---- Tarjeta de pases de Wallet ---- */

  /* El token del cliente NUNCA entra en una URL: solo va en la cabecera. La
   * navegación del iPhone lleva el código de un solo uso (y nada más). */
  function urlCodigoApple() {
    return API + '/avance/pase/apple/codigo';
  }

  function urlCanjeApple(codigo) {
    return API + '/avance/pase/apple?c=' + encodeURIComponent(String(codigo));
  }

  function urlPaseGoogle() {
    return API + '/avance/pase/google';
  }

  function iconoCartera() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'wallet-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var cuerpo = document.createElementNS(NS, 'rect');
    cuerpo.setAttribute('x', '3');
    cuerpo.setAttribute('y', '6');
    cuerpo.setAttribute('width', '18');
    cuerpo.setAttribute('height', '13');
    cuerpo.setAttribute('rx', '2.5');
    cuerpo.setAttribute('fill', 'none');
    cuerpo.setAttribute('stroke', 'currentColor');
    cuerpo.setAttribute('stroke-width', '1.8');
    svg.appendChild(cuerpo);
    var linea = document.createElementNS(NS, 'path');
    linea.setAttribute('d', 'M3 9.5h18');
    linea.setAttribute('fill', 'none');
    linea.setAttribute('stroke', 'currentColor');
    linea.setAttribute('stroke-width', '1.8');
    svg.appendChild(linea);
    var broche = document.createElementNS(NS, 'circle');
    broche.setAttribute('cx', '17');
    broche.setAttribute('cy', '13');
    broche.setAttribute('r', '1.3');
    broche.setAttribute('fill', 'currentColor');
    svg.appendChild(broche);
    return svg;
  }

  function botonCartera(tipo, texto, alTocar) {
    var boton = crear('button', 'wallet-btn wallet-' + tipo);
    boton.type = 'button';
    boton.appendChild(iconoCartera());
    boton.appendChild(crear('span', 'wallet-texto', texto));
    boton.addEventListener('click', alTocar);
    return boton;
  }

  function estadoDePase(tarjeta) {
    return tarjeta.querySelector('.pase-estado');
  }

  function deshabilitarPases(acciones, si) {
    Array.prototype.forEach.call(acciones.querySelectorAll('button'), function (boton) {
      boton.disabled = si;
    });
  }

  function preparandoPase(tarjeta, acciones) {
    deshabilitarPases(acciones, true);
    acciones.setAttribute('aria-busy', 'true');
    var estado = estadoDePase(tarjeta);
    limpiar(estado);
    estado.className = 'pase-estado cargando';
    estado.textContent = 'Preparando tu pase…';
  }

  function mostrarErrorPase(tarjeta, acciones, mensaje, alReintentar) {
    acciones.removeAttribute('aria-busy');
    deshabilitarPases(acciones, true);
    var estado = estadoDePase(tarjeta);
    limpiar(estado);
    estado.className = 'pase-estado error';
    estado.appendChild(document.createTextNode(mensaje + ' '));
    var reintentar = crear('button', 'pase-reintentar', 'Reintentar');
    reintentar.type = 'button';
    reintentar.addEventListener('click', alReintentar);
    estado.appendChild(reintentar);
  }

  function pedirPaseApple(tarjeta, acciones) {
    preparandoPase(tarjeta, acciones);
    var control = typeof AbortController === 'function' ? new AbortController() : null;
    var reloj = setTimeout(function () {
      if (control) control.abort();
    }, 20000);
    fetch(urlCodigoApple(), {
      method: 'POST',
      headers: { 'X-F33-Avance': token },
      cache: 'no-store',
      signal: control ? control.signal : undefined
    }).then(function (respuesta) {
      if (respuesta.status === 401) throw new Error('token');
      if (!respuesta.ok) throw new Error('servidor');
      return respuesta.json();
    }).then(function (datos) {
      clearTimeout(reloj);
      acciones.removeAttribute('aria-busy');
      if (!datos || typeof datos.codigo !== 'string' ||
          !/^[A-Za-z0-9_-]{43}$/.test(datos.codigo)) {
        throw new Error('codigo');
      }
      // Navegación real: Safari ofrece «Agregar a Wallet» con el .pkpass.
      location.href = urlCanjeApple(datos.codigo);
    }).catch(function (error) {
      clearTimeout(reloj);
      var mensaje = error && error.message === 'token'
        ? 'Tu enlace privado ya no es válido. Vuelve a abrirlo desde tu enlace de avance.'
        : 'No pudimos preparar tu pase de Apple. Revisa tu conexión e inténtalo de nuevo.';
      mostrarErrorPase(tarjeta, acciones, mensaje, function () {
        pedirPaseApple(tarjeta, acciones);
      });
    });
  }

  function pedirPaseGoogle(tarjeta, acciones) {
    preparandoPase(tarjeta, acciones);
    var control = typeof AbortController === 'function' ? new AbortController() : null;
    var reloj = setTimeout(function () {
      if (control) control.abort();
    }, 20000);
    fetch(urlPaseGoogle(), {
      headers: { 'X-F33-Avance': token },
      cache: 'no-store',
      signal: control ? control.signal : undefined
    }).then(function (respuesta) {
      if (respuesta.status === 401) throw new Error('token');
      if (!respuesta.ok) throw new Error('servidor');
      return respuesta.json();
    }).then(function (datos) {
      clearTimeout(reloj);
      acciones.removeAttribute('aria-busy');
      if (!datos || typeof datos.enlace !== 'string' ||
          !/^https:\/\/pay\.google\.com\/gp\/v\/save\//.test(datos.enlace)) {
        throw new Error('enlace');
      }
      // Sin ventana emergente: el navegador no puede bloquear una navegación.
      location.href = datos.enlace;
    }).catch(function (error) {
      clearTimeout(reloj);
      var mensaje = error && error.message === 'token'
        ? 'Tu enlace privado ya no es válido. Vuelve a abrirlo desde tu enlace de avance.'
        : 'No pudimos preparar tu pase de Google. Revisa tu conexión e inténtalo de nuevo.';
      mostrarErrorPase(tarjeta, acciones, mensaje, function () {
        pedirPaseGoogle(tarjeta, acciones);
      });
    });
  }

  function crearTarjetaPases(pases) {
    var apple = Boolean(pases && pases.apple === true);
    var google = Boolean(pases && pases.google === true);
    if (!apple && !google) return null;

    var seccion = crear('section', 'section pases');
    seccion.id = 'bloque-pases';
    seccion.setAttribute('aria-labelledby', 'pases-rotulo');

    var cabeza = crear('div', 'section-head');
    var titulos = crear('div');
    titulos.appendChild(crear('p', 'eyebrow muted', 'Tu cartera'));
    var titulo = crear('h2', '', 'Lleva tu proyecto en el teléfono');
    titulo.id = 'pases-rotulo';
    titulos.appendChild(titulo);
    cabeza.appendChild(titulos);
    seccion.appendChild(cabeza);

    var tarjeta = crear('div', 'card pase-card');
    tarjeta.appendChild(crear('p', 'pase-linea',
      'Guárdalo en tu cartera y te avisamos cuando tu proyecto cambie de etapa.'));

    var acciones = crear('div', 'pase-acciones');
    var mostrarApple = apple;
    var mostrarGoogle = google;
    if (PLATAFORMA === 'ios') {
      mostrarApple = apple;
      mostrarGoogle = !apple && google;
    } else if (PLATAFORMA === 'android') {
      mostrarGoogle = google;
      mostrarApple = !google && apple;
    }

    if (mostrarApple) {
      acciones.appendChild(botonCartera('apple', 'Agregar a Apple Wallet', function () {
        pedirPaseApple(tarjeta, acciones);
      }));
    }
    if (mostrarGoogle) {
      acciones.appendChild(botonCartera('google', 'Agregar a Google Wallet', function () {
        pedirPaseGoogle(tarjeta, acciones);
      }));
    }
    tarjeta.appendChild(acciones);

    if (PLATAFORMA === 'computadora') {
      tarjeta.appendChild(crear('p', 'pase-nota',
        'Ábrelo desde tu teléfono para guardarlo.'));
    }

    var estado = crear('p', 'pase-estado');
    estado.setAttribute('role', 'status');
    estado.setAttribute('aria-live', 'polite');
    tarjeta.appendChild(estado);
    seccion.appendChild(tarjeta);
    return seccion;
  }

  function pintarPases(pases) {
    var previa = porId('bloque-pases');
    if (previa && previa.parentNode) previa.parentNode.removeChild(previa);
    var seccion = crearTarjetaPases(pases);
    if (!seccion) return;
    var novedades = document.querySelector('section[aria-labelledby="novedades-rotulo"]');
    if (novedades && novedades.parentNode) {
      novedades.parentNode.insertBefore(seccion, novedades);
    } else {
      porId('contenido-principal').appendChild(seccion);
    }
  }

  function pintar(datos) {
    tituloProyecto = datos.titulo === undefined || datos.titulo === null
      ? ''
      : String(datos.titulo);
    porId('saludo').textContent = 'Hola, ' + (datos.cliente || '');
    porId('titulo').textContent = tituloProyecto;

    var lugar = [];
    if (datos.ciudad) lugar.push(datos.ciudad);
    if (fechaCorta(datos.inicio)) lugar.push('Inicio ' + fechaCorta(datos.inicio));
    if (fechaCorta(datos.entrega)) {
      lugar.push('Entrega estimada ' + fechaCorta(datos.entrega));
    }
    porId('lugar').textContent = lugar.join(' · ');

    var porcentaje = Number(datos.porcentaje);
    if (!Number.isFinite(porcentaje)) porcentaje = 0;
    porcentaje = Math.max(0, Math.min(100, Math.round(porcentaje)));
    porcentajeActual = porcentaje;
    porId('porcentaje').textContent = String(porcentaje);
    porId('progreso').setAttribute('role', 'progressbar');
    porId('progreso').setAttribute('aria-valuemin', '0');
    porId('progreso').setAttribute('aria-valuemax', '100');
    porId('progreso').setAttribute('aria-valuenow', String(porcentaje));
    porId('progreso').setAttribute('aria-label', 'Avance del proyecto');
    porId('compact-titulo').textContent = tituloProyecto;
    porId('compact-porcentaje').textContent = porcentaje + '%';

    pintarRegla(datos);
    pintarPropuesta(datos);

    var proximo = datos.proximo || {};
    var hayProximo = String(proximo.titulo || '').trim() !== '' ||
      String(proximo.texto || '').trim() !== '';
    porId('bloque-proximo').hidden = !hayProximo;
    porId('proximo-titulo').textContent = proximo.titulo || '';
    porId('proximo-texto').textContent = proximo.texto || '';

    pintarEtapas(Array.isArray(datos.etapas) ? datos.etapas : []);
    pintarPases(datos.pases);
    pintarNovedades(datos.novedades, tituloProyecto);
    var tarjetas = (hayProximo ? 1 : 0) + (propuesta ? 1 : 0);
    porId('rejilla').classList.toggle('solo', tarjetas === 1);
    prepararWhatsApp(datos.cliente || '', tituloProyecto);
    if (datos.hero === true) cargarHero();
    porId('anuncio').textContent = 'Proyecto cargado.';
  }

  function cargar() {
    limpiarHero();
    urlsFotos.forEach(function (url) { URL.revokeObjectURL(url); });
    urlsFotos = [];
    fotosCache = new Map();
    celebradas = new Set();
    if (observador) {
      observador.disconnect();
      observador = null;
    }
    clearTimeout(temporizadorHero);
    contadorToken = null;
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
      if (typeof datos !== 'object') throw new Error('datos');
      pintar(datos);
      mostrarProyecto(datos.cliente || '');
    }).catch(function () {
      mostrar('error-red');
    });
  }

  function prepararAbanico() {
    var boton = porId('abrir-propuesta');
    if (!boton) return;
    boton.addEventListener('pointerdown', function () { boton.classList.add('fan'); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (tipo) {
      boton.addEventListener(tipo, function () { boton.classList.remove('fan'); });
    });
    if (typeof IntersectionObserver !== 'function') {
      boton.classList.add('fanned');
      return;
    }
    var observadorAbanico = new IntersectionObserver(function (entradas, obs) {
      entradas.forEach(function (entrada) {
        if (entrada.isIntersecting) {
          setTimeout(function () { boton.classList.add('fanned'); }, 250);
          obs.disconnect();
        }
      });
    }, { threshold: .6 });
    observadorAbanico.observe(boton);
  }

  porId('h-entrar').addEventListener('click', cineEnter);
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
    if (lectura) {
      var tecla = evento.key.toLowerCase();
      if ((evento.ctrlKey || evento.metaKey) && ['s', 'p', 'c', 'x', 'a'].includes(tecla)) {
        evento.preventDefault();
      } else if (tecla === 'arrowleft' || tecla === 'arrowright') {
        evento.preventDefault();
        navegarPropuesta(lectura.n + (tecla === 'arrowright' ? 1 : -1));
      }
    } else if (porId('visor-novedad').open &&
      (evento.key === 'ArrowLeft' || evento.key === 'ArrowRight')) {
      evento.preventDefault();
      moverFoto(evento.key === 'ArrowRight' ? 1 : -1);
    }
  });

  window.addEventListener('blur', function () { if (lectura) porId('velo').hidden = false; });
  window.addEventListener('focus', actualizarVelo);
  document.addEventListener('visibilitychange', actualizarVelo);
  window.addEventListener('beforeprint', function () { if (lectura) porId('velo').hidden = false; });
  window.addEventListener('afterprint', actualizarVelo);
  window.addEventListener('scroll', actualizarLinea, { passive: true });
  window.addEventListener('resize', actualizarLinea);

  porId('novedad-cerrar').addEventListener('click', cerrarNovedad);
  porId('foto-anterior').addEventListener('click', function () { moverFoto(-1); });
  porId('foto-siguiente').addEventListener('click', function () { moverFoto(1); });
  porId('novedad-fotos').addEventListener('scroll', function () {
    var ancho = this.clientWidth;
    if (!ancho) return;
    var i = Math.round(this.scrollLeft / ancho);
    if (i !== fotoIndice && fotosActuales[i]) {
      fotoIndice = i;
      actualizarFoto();
    }
  }, { passive: true });
  porId('novedades').addEventListener('scroll', actualizarPuntosNovedad, { passive: true });

  var toqueY = 0;
  var toqueX = 0;
  var dialogoNovedad = porId('visor-novedad');
  dialogoNovedad.addEventListener('touchstart', function (e) {
    if (!e.touches[0]) return;
    toqueY = e.touches[0].clientY;
    toqueX = e.touches[0].clientX;
  }, { passive: true });
  dialogoNovedad.addEventListener('touchend', function (e) {
    if (!e.changedTouches[0]) return;
    var dy = e.changedTouches[0].clientY - toqueY;
    var dx = e.changedTouches[0].clientX - toqueX;
    if (dy > 100 && dy > Math.abs(dx) * 1.5 && dialogoNovedad.scrollTop === 0) {
      cerrarNovedad();
    }
  }, { passive: true });

  prepararGestos();
  prepararAbanico();
  document.querySelectorAll('.reintentar').forEach(function (boton) {
    boton.addEventListener('click', cargar);
  });
  window.addEventListener('pagehide', function () {
    cerrarPropuesta();
    urlsFotos.forEach(function (url) { URL.revokeObjectURL(url); });
    urlsFotos = [];
    limpiarHero();
  });

  cargar();
})();
