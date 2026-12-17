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

export const HTML_ADMIN = `<!DOCTYPE html>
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
