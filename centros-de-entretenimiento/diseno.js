/* Faro 33 — esquema compartido del diseño de centro de entretenimiento.
   Una sola fuente de verdad para rangos, nombres y el enlace `#d=` entre
   /configurador/ (lo escribe y lo restaura) y /maqueta/ (lo dibuja en 3D).
   Todo lo que llega por URL se sanea aquí: solo números acotados y valores de listas cerradas.
   Los enlaces viejos (con `towerStart` y `wallFinish`) se convierten al esquema actual. */
(function () {
  'use strict';

  // [mín, máx, por defecto] — deben coincidir con los <input type="range"> del configurador
  var NUM = {
    w: [180, 450, 280], h: [150, 280, 220], d: [30, 60, 40],
    consoleLen: [120, 320, 200], consoleH: [20, 45, 35], cols: [2, 6, 4],
    tvW: [40, 260, 130], tvH: [30, 120, 70],
    towerCount: [0, 2, 0], towerW: [20, 35, 28], towerH: [80, 240, 200], towerOffset: [0, 120, 0]
  };
  var ENUM = {
    towerSide: ['derecha', 'izquierda'],
    towerMount: ['lado', 'sobre'],        // al lado del mueble (en el piso) · sobre el mueble
    finish: ['navy', 'blanco', 'roble', 'nogal']
  };
  var BOOL = { tvOn: true, towersLit: true, tvPanel: false, tvPanelLit: true };

  var PANEL_TYPES = ['lambrin', 'marmol', 'piedra', 'papel'];
  var PANEL_TONES = ['roble', 'nogal', 'blanco', 'negro'];
  var MAX_PANELS = 3;

  var FINISH_NAMES = { navy: 'Navy lacado', blanco: 'Blanco mate', roble: 'Roble natural', nogal: 'Nogal' };
  var PANEL_NAMES = { lambrin: 'Lambrín', marmol: 'Mármol', piedra: 'Piedra mosaico', papel: 'Papel tapiz' };
  var TONE_NAMES = { roble: 'roble', nogal: 'nogal', blanco: 'blanco', negro: 'negro' };
  var DOOR_NAMES = ['Abierto', 'Puerta lisa', 'Puerta con vidrio', 'Cajón'];

  function clampInt(v, r) {
    var n = Number(v);
    if (!isFinite(n)) return r[2];
    return Math.round(Math.min(r[1], Math.max(r[0], n)));
  }

  /* Acabados atrás: franjas a todo lo alto del muro, cada una con tipo, tono, posición (x) y ancho (w) en cm. */
  function sanitizePanels(list, wall) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && out.length < MAX_PANELS; i++) {
      var p = list[i];
      if (!p || typeof p !== 'object' || PANEL_TYPES.indexOf(p.type) < 0) continue;
      var x = clampInt(p.x, [0, wall - 10, 0]);
      var w = clampInt(p.w, [10, wall - x, wall - x]);
      out.push({ type: p.type, tone: PANEL_TONES.indexOf(p.tone) >= 0 ? p.tone : 'roble', x: x, w: w });
    }
    return out;
  }

  function sanitize(o) {
    o = o && typeof o === 'object' ? o : {};
    // enlaces anteriores: torre "desde el piso / sobre la consola" y acabado de muro completo
    if (!o.towerMount && o.towerStart) o = Object.assign({}, o, { towerMount: o.towerStart === 'consola' ? 'sobre' : 'lado' });
    if (!o.panels && ['marmol', 'piedra', 'papel'].indexOf(o.wallFinish) >= 0) o = Object.assign({}, o, { panels: [{ type: o.wallFinish, x: 0, w: 9999 }] });

    var s = {}, k;
    for (k in NUM) s[k] = clampInt(o[k], NUM[k]);
    for (k in ENUM) s[k] = ENUM[k].indexOf(o[k]) >= 0 ? o[k] : ENUM[k][0];
    for (k in BOOL) s[k] = typeof o[k] === 'boolean' ? o[k] : BOOL[k];
    var src = Array.isArray(o.doors) ? o.doors : [];
    s.doors = [];
    for (var i = 0; i < s.cols; i++) s.doors.push(clampInt(src[i], [0, 3, 1]));
    s.panels = sanitizePanels(o.panels, s.w);
    return s;
  }

  function encode(state) {
    return btoa(JSON.stringify(sanitize(state))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decode(str) {
    try {
      var b = String(str).replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      return sanitize(JSON.parse(atob(b)));
    } catch (e) {
      return null;
    }
  }

  /* Modelos predefinidos: el visitante los abre desde el configurador (chips «Modelos») o con #m=<id>
     (también en la maqueta 3D: /maqueta/#m=modelo-nogal-reel). Cada uno es un diseño completo que pasa por sanitize(). */
  var MODELOS = [
    {
      id: 'modelo-nogal-reel',
      name: 'Nogal y mármol',
      desc: 'Lambrín nogal a los lados, mármol blanco al centro y consola larga de cuatro puertas y un nicho abierto.',
      state: {
        w: 320, h: 280, d: 40, consoleLen: 300, consoleH: 40, cols: 5, doors: [1, 1, 0, 1, 1],
        tvOn: true, tvW: 140, tvH: 80, towerCount: 0, towersLit: true, tvPanel: false, tvPanelLit: true,
        finish: 'nogal',
        panels: [
          { type: 'lambrin', tone: 'nogal', x: 8, w: 62 },
          { type: 'marmol', tone: 'blanco', x: 74, w: 172 },
          { type: 'lambrin', tone: 'nogal', x: 250, w: 62 }
        ]
      }
    },
    {
      id: 'idea-nogal-marmol-torre',
      name: 'Nogal con torre',
      desc: 'Lambrín de nogal a la izquierda, piedra clara al centro y una torre iluminada a la derecha.',
      state: {
        w: 420, h: 260, d: 40, consoleLen: 240, consoleH: 38, cols: 4, doors: [1, 1, 1, 1],
        tvOn: true, tvW: 144, tvH: 81, tvPanel: true, tvPanelLit: true,
        towerCount: 1, towerW: 35, towerH: 240, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: true,
        finish: 'nogal',
        panels: [
          { type: 'marmol', tone: 'blanco', x: 108, w: 204 },
          { type: 'lambrin', tone: 'nogal', x: 0, w: 80 }
        ]
      }
    },
    {
      id: 'idea-gris-lambrin-flotado',
      name: 'Roble y nogal',
      desc: 'Consola de roble entre una torre iluminada a la izquierda y un lambrín de nogal a la derecha.',
      state: {
        w: 440, h: 265, d: 30, consoleLen: 240, consoleH: 37, cols: 4, doors: [1, 1, 1, 1],
        tvOn: true, tvW: 144, tvH: 81, tvPanel: false, tvPanelLit: false,
        towerCount: 1, towerW: 35, towerH: 240, towerSide: 'izquierda', towerMount: 'lado', towerOffset: 0, towersLit: true,
        finish: 'roble',
        panels: [{ type: 'lambrin', tone: 'nogal', x: 350, w: 90 }]
      }
    },
    {
      id: 'idea-beige-monocromo-placas',
      name: 'Placas claras',
      desc: 'Lambrín fino a la izquierda, placas claras en torno a la pantalla y una torre iluminada a la derecha.',
      state: {
        w: 450, h: 270, d: 35, consoleLen: 300, consoleH: 32, cols: 4, doors: [1, 1, 1, 1],
        tvOn: true, tvW: 144, tvH: 81, tvPanel: true, tvPanelLit: true,
        towerCount: 1, towerW: 35, towerH: 240, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: true,
        finish: 'blanco',
        panels: [
          { type: 'marmol', tone: 'blanco', x: 95, w: 260 },
          { type: 'lambrin', tone: 'blanco', x: 0, w: 70 }
        ]
      }
    },
    {
      id: 'idea-marmol-calacatta-roble',
      name: 'Mármol y roble',
      desc: 'Mármol claro en torno a la pantalla, listones de roble y una consola clara con luz de acento.',
      state: {
        w: 400, h: 260, d: 40, consoleLen: 280, consoleH: 35, cols: 3, doors: [1, 1, 1],
        tvOn: true, tvW: 166, tvH: 93, tvPanel: true, tvPanelLit: true,
        towerCount: 0, towerW: 28, towerH: 200, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: false,
        finish: 'blanco',
        panels: [
          { type: 'marmol', tone: 'blanco', x: 60, w: 280 },
          { type: 'lambrin', tone: 'roble', x: 0, w: 60 }
        ]
      }
    },
    {
      id: 'idea-simetria-marmol-nogal',
      name: 'Nogal simétrico',
      desc: 'Mármol blanco al centro, lambrines de nogal a ambos lados y una consola baja.',
      state: {
        w: 450, h: 270, d: 45, consoleLen: 240, consoleH: 40, cols: 4, doors: [1, 1, 1, 1],
        tvOn: true, tvW: 166, tvH: 93, tvPanel: true, tvPanelLit: true,
        towerCount: 0, towerW: 28, towerH: 200, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: false,
        finish: 'nogal',
        panels: [
          { type: 'marmol', tone: 'blanco', x: 95, w: 260 },
          { type: 'lambrin', tone: 'nogal', x: 0, w: 70 },
          { type: 'lambrin', tone: 'nogal', x: 380, w: 70 }
        ]
      }
    },
    {
      id: 'idea-minimal-flotado-nogal',
      name: 'Tres cajones',
      desc: 'Consola de nogal con tres cajones al ras y pantalla sobre un muro liso.',
      state: {
        w: 360, h: 250, d: 30, consoleLen: 200, consoleH: 32, cols: 3, doors: [3, 3, 3],
        tvOn: true, tvW: 122, tvH: 68, tvPanel: false, tvPanelLit: false,
        towerCount: 0, towerW: 28, towerH: 200, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: false,
        finish: 'nogal',
        panels: []
      }
    },
    {
      id: 'idea-lambrin-perimetral-vitrina',
      name: 'Lambrín y vitrina',
      desc: 'Listones de nogal a la izquierda, un paño claro al centro y una vitrina iluminada a la derecha.',
      state: {
        w: 440, h: 270, d: 33, consoleLen: 220, consoleH: 38, cols: 4, doors: [1, 1, 1, 1],
        tvOn: true, tvW: 144, tvH: 81, tvPanel: false, tvPanelLit: false,
        towerCount: 1, towerW: 35, towerH: 240, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: true,
        finish: 'navy',
        panels: [
          { type: 'marmol', tone: 'blanco', x: 128, w: 184 },
          { type: 'lambrin', tone: 'nogal', x: 0, w: 85 }
        ]
      }
    },
    {
      id: 'idea-pvc-ranurado-linea-de-luz',
      name: 'Panel con halo',
      desc: 'Panel claro de gran formato con luz de acento y listones de roble a la izquierda.',
      state: {
        w: 420, h: 260, d: 38, consoleLen: 280, consoleH: 34, cols: 3, doors: [1, 1, 1],
        tvOn: true, tvW: 144, tvH: 81, tvPanel: true, tvPanelLit: true,
        towerCount: 0, towerW: 28, towerH: 200, towerSide: 'derecha', towerMount: 'lado', towerOffset: 0, towersLit: false,
        finish: 'blanco',
        panels: [
          { type: 'marmol', tone: 'blanco', x: 50, w: 320 },
          { type: 'lambrin', tone: 'roble', x: 0, w: 50 }
        ]
      }
    }
  ];
  function modelo(id) {
    for (var i = 0; i < MODELOS.length; i++) if (MODELOS[i].id === id) return MODELOS[i];
    return null;
  }

  function fromHash(hash) {
    var mm = /(?:^#|&)m=([a-z0-9-]{1,32})/.exec(hash || '');
    if (mm) { var mo = modelo(mm[1]); if (mo) return sanitize(mo.state); }
    var m = /(?:^#|&)d=([A-Za-z0-9_-]{8,3000})/.exec(hash || '');
    return m ? decode(m[1]) : null;
  }

  /* Descripción corta de los acabados, para resúmenes y WhatsApp. */
  function describePanels(panels) {
    return panels.map(function (p) {
      return PANEL_NAMES[p.type] + (p.type === 'lambrin' ? ' ' + TONE_NAMES[p.tone] : '') + ' ' + p.w + ' cm';
    }).join(', ');
  }

  window.F33Diseno = {
    NUM: NUM, ENUM: ENUM, PANEL_TYPES: PANEL_TYPES, PANEL_TONES: PANEL_TONES, MAX_PANELS: MAX_PANELS,
    FINISH_NAMES: FINISH_NAMES, PANEL_NAMES: PANEL_NAMES, TONE_NAMES: TONE_NAMES, DOOR_NAMES: DOOR_NAMES,
    sanitize: sanitize, sanitizePanels: sanitizePanels, encode: encode, decode: decode, fromHash: fromHash,
    describePanels: describePanels, MODELOS: MODELOS, modelo: modelo
  };
})();
