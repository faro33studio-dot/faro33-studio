/* Faro 33 — galería compartida: lightbox + flechas/arrastre en scrollers horizontales.
   Se activa sola sobre fotos conocidas (ver ZOOM); no requiere marcado extra. */
(function () {
  'use strict';
  var doc = document;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var ZOOM = [
    '.gallery .scroller .img', '.twin .panel .img', '.rooms .room .img', '.proyecto .hero-img',
    '.cocina .photo', '.metafora .strip', '.ph.gal', '.finish .ph',
    '.proc-grid .img', '.case-feature .img', '.case-grid .shot',
    /* fotos <img> (acabados de pared) y cualquier figura con data-zoom */
    '.tira .rail .slide', '.obra-fig', '.mo-grid .mo-t', '.neg-fig', '[data-zoom]'
  ].join(',');

  var css = ''
    + '.lb-z{cursor:zoom-in}'
    + '.lb-hint{position:absolute;right:14px;bottom:14px;z-index:3;width:34px;height:34px;border-radius:50%;--lg-alpha:.3;color:#fff;display:flex;align-items:center;justify-content:center;pointer-events:none;opacity:.85;transition:opacity .2s}'
    + '.lb-hint svg{width:16px;height:16px;position:relative;z-index:1}'
    + '@media (hover:hover){.lb-hint{opacity:0}.lb-z:hover .lb-hint{opacity:1}}'
    + '.lb{position:fixed;inset:0;z-index:300;background:rgba(10,27,54,.96);display:flex;align-items:center;justify-content:center;opacity:0;pointer-events:none;transition:opacity .35s ease;touch-action:pinch-zoom;overscroll-behavior:contain}'
    + '.lb.on{opacity:1;pointer-events:auto}'
    + '.lb img{max-width:min(92vw,1600px);max-height:82vh;object-fit:contain;box-shadow:0 30px 80px rgba(0,0,0,.5);transform:scale(.96);transition:transform .45s cubic-bezier(.2,.7,.2,1),opacity .3s ease;opacity:0}'
    + '.lb.on img.ok{transform:none;opacity:1}'
    + '.lb-cap{position:absolute;left:clamp(16px,4vw,48px);right:clamp(16px,4vw,48px);bottom:clamp(14px,3vh,28px);display:flex;justify-content:space-between;align-items:flex-end;gap:16px;color:#fff;font-family:"Bodoni MT","Bodoni Moda",Georgia,serif;font-size:clamp(15px,1.6vw,20px);line-height:1.3}'
    + '.lb-cap .n{font-family:ui-sans-serif,-apple-system,"Inter",Arial,sans-serif;font-size:11px;letter-spacing:.28em;text-transform:uppercase;color:#E2C99A;white-space:nowrap}'
    + '.lb-btn{position:absolute;width:52px;height:52px;border-radius:50%;border:1px solid transparent;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;--lg-alpha:.22}'
    + '.lb-btn svg{width:22px;height:22px;display:block;position:relative;z-index:1}'
    + '.lb-x{top:clamp(10px,2vh,22px);right:clamp(10px,2vw,22px)}'
    + '.lb-p,.lb-n{top:50%;transform:translateY(-50%)}.lb-p{left:clamp(4px,1.5vw,18px)}.lb-n{right:clamp(4px,1.5vw,18px)}'
    + '@media (max-width:640px){.lb-p,.lb-n{top:auto;bottom:calc(clamp(14px,3vh,28px) + 92px);transform:none}.lb-cap{padding-right:0;flex-direction:column;align-items:flex-start;gap:6px}}'
    + '.gallery{position:relative}'
    + '.gsc-btn{position:absolute;top:50%;z-index:4;width:52px;height:52px;border-radius:50%;border:1px solid transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:opacity .25s,scale .45s cubic-bezier(.3,1.35,.5,1)}'
    + '.gsc-btn[disabled]{opacity:0;pointer-events:none}.gsc-btn svg{width:20px;height:20px;position:relative;z-index:1}'
    + '.gsc-btn.p{left:clamp(10px,2vw,28px)}.gsc-btn.n{right:clamp(10px,2vw,28px)}'
    + '.scroller.drag{cursor:grabbing;scroll-snap-type:none!important}.scroller.drag *{pointer-events:none}'
    + (reduce ? '.lb,.lb img,.lb-hint,.gsc-btn{transition:none!important}' : '');
  var st = doc.createElement('style'); st.textContent = css; doc.head.appendChild(st);

  var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 5l14 14M19 5L5 19"/></svg>';
  var ICON_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M15 5l-7 7 7 7"/></svg>';
  var ICON_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 5l7 7-7 7"/></svg>';
  var ICON_Z = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';

  function bgUrl(el) {
    /* foto <img>: data-full (versión grande) o la fuente que eligió el navegador */
    var full = el.getAttribute('data-full');
    if (full) return full;
    var im = el.tagName === 'IMG' ? el : el.querySelector && (el.querySelector('.gal-layer.is-on img') || el.querySelector('img'));
    if (im) {
      if (im.getAttribute('data-full')) return im.getAttribute('data-full');
      if (im.currentSrc) return im.currentSrc;
      var w = im.parentElement && im.parentElement.tagName === 'PICTURE' && im.parentElement.querySelector('source[type="image/webp"]:not([media])');
      return w ? w.getAttribute('srcset').split(/[\s,]/)[0] : im.getAttribute('src');
    }
    var layer = el.querySelector && el.querySelector('.gal-layer.is-on');
    var bg = getComputedStyle(layer || el).backgroundImage || '';
    var m = /url\(["']?([^"')]+)["']?\)/.exec(bg);
    if (!m) { /* fondo diferido aún no hidratado: leer data-bg (preferir webp) */
      var d = el.getAttribute('data-bg') || '';
      m = /url\(["']?([^"')]+\.webp)["']?\)/.exec(d) || /url\(["']?([^"')]+)["']?\)/.exec(d);
    }
    return m ? m[1] : null;
  }
  function captionOf(el) {
    var t = (el.getAttribute('aria-label') || el.getAttribute('data-cap') || '').replace(/^\d+ de \d+:\s*/, '');
    if (!t) { var inner = el.querySelector('.tag, .n, figcaption'); if (inner) t = inner.textContent; }
    if (!t) { var fc = el.closest('figure'); if (fc && fc.querySelector('figcaption')) t = fc.querySelector('figcaption').textContent; }
    if (!t) { var p = el.parentElement; var h = p && p.querySelector('.t, h3, h2'); if (h) t = h.textContent; }
    if (!t) { var a = el.querySelector && el.querySelector('img[alt]'); if (a) t = a.getAttribute('alt'); }
    return (t || '').replace(/\s+/g, ' ').trim();
  }

  /* ---------- lightbox ---------- */
  var items = [], cur = 0, lb, img, cap, num, lastFocus;
  function build() {
    lb = doc.createElement('div'); lb.className = 'lb'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Foto ampliada');
    lb.innerHTML = '<img alt=""><div class="lb-cap"><span class="c"></span><span class="n"></span></div>'
      + '<button class="lb-btn lg lg-press lb-x" aria-label="Cerrar">' + ICON_X + '</button>'
      + '<button class="lb-btn lg lg-press lb-p" aria-label="Anterior">' + ICON_L + '</button>'
      + '<button class="lb-btn lg lg-press lb-n" aria-label="Siguiente">' + ICON_R + '</button>';
    doc.body.appendChild(lb);
    img = lb.querySelector('img'); cap = lb.querySelector('.c'); num = lb.querySelector('.n');
    lb.querySelector('.lb-x').addEventListener('click', close);
    lb.querySelector('.lb-p').addEventListener('click', function (e) { e.stopPropagation(); go(-1); });
    lb.querySelector('.lb-n').addEventListener('click', function (e) { e.stopPropagation(); go(1); });
    /* cerrar: tocar en cualquier parte que no sea un botón */
    lb.addEventListener('click', function (e) { if (!e.target.closest('button')) close(); });
    doc.addEventListener('keydown', function (e) {
      if (!lb.classList.contains('on')) return;
      if (e.key === 'Tab') {
        var f = lb.querySelectorAll('button'), first = f[0], last = f[f.length - 1];
        if (!lb.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
        return;
      }
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    });
    /* gestos: horizontal = otra foto; vertical (arriba o abajo) = cerrar. Con zoom o dos dedos no hacen nada. */
    var x0 = null, y0 = 0, t0 = 0, axis = '';
    var vv = window.visualViewport;
    function zoomed() { return vv && vv.scale > 1.01; }
    if (vv) vv.addEventListener('resize', function () { lb.style.touchAction = zoomed() ? 'auto' : ''; });
    lb.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1 || zoomed()) { x0 = null; settle(); return; }
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); axis = '';
    }, { passive: true });
    lb.addEventListener('touchmove', function (e) {
      if (x0 === null) return;
      if (e.touches.length !== 1) { x0 = null; settle(); return; }
      var dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
      if (!axis && Math.max(Math.abs(dx), Math.abs(dy)) > 10) axis = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
      if (axis !== 'y') return;
      lb.style.transition = img.style.transition = 'none';
      img.style.transform = 'translateY(' + dy + 'px)';
      lb.style.opacity = Math.max(.35, 1 - Math.abs(dy) / 400);
    }, { passive: true });
    lb.addEventListener('touchend', function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (axis === 'y' && (Math.abs(dy) > 70 || (Math.abs(dy) > 30 && Date.now() - t0 < 250))) { lb.style.transition = lb.style.opacity = ''; close(); return; }
      settle();
      if (axis === 'x' && Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
    });
    lb.addEventListener('touchcancel', function () { x0 = null; settle(); });
  }
  function settle() { lb.style.transition = lb.style.opacity = img.style.transition = img.style.transform = ''; }
  function show(i) {
    cur = (i + items.length) % items.length;
    var it = items[cur];
    settle();
    img.classList.remove('ok');
    img.onload = function () { img.classList.add('ok'); };
    img.src = it.src; img.alt = it.cap;
    cap.textContent = it.cap;
    num.textContent = (cur + 1) + ' / ' + items.length;
    lb.querySelector('.lb-p').style.visibility = lb.querySelector('.lb-n').style.visibility = items.length > 1 ? '' : 'hidden';
    /* precarga vecinos */
    [1, -1].forEach(function (d) { var n = items[(cur + d + items.length) % items.length]; if (n) { var pre = new Image(); pre.src = n.src; } });
  }
  function go(d) { show(cur + d); }
  function open(i) {
    if (!lb) build();
    lastFocus = doc.activeElement;
    show(i);
    lb.classList.add('on');
    doc.documentElement.style.overflow = 'hidden';
    lb.querySelector('.lb-x').focus();
  }
  function close() {
    lb.classList.remove('on');
    doc.documentElement.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  function collect() {
    items = [];
    [].forEach.call(doc.querySelectorAll(ZOOM), function (el) {
      if (el.closest('a, .related-projects, .lb')) return;
      var idx = items.length;
      items.push({ el: el, src: null, cap: captionOf(el) });
      el.classList.add('lb-z');
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', el.getAttribute('role') || 'button');
      if (!el.querySelector('.lb-hint')) {
        if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
        var h = doc.createElement('span'); h.className = 'lb-hint lg'; h.setAttribute('aria-hidden', 'true'); h.innerHTML = ICON_Z; el.appendChild(h);
      }
      function act() {
        /* resolver src al momento: los fondos diferidos ya cargaron cuando el usuario llega */
        items.forEach(function (it) { it.src = it.src || bgUrl(it.el); });
        var live = items.filter(function (it) { return it.src && it.el.getClientRects().length; });
        var j = live.indexOf(items[idx]); if (j < 0) return;
        items = live; open(j);
      }
      el.addEventListener('click', function (e) { if (el.__dragged) { el.__dragged = false; return; } e.preventDefault(); act(); });
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    });
  }

  /* ---------- scrollers horizontales: flechas + arrastre ---------- */
  function scrollers() {
    [].forEach.call(doc.querySelectorAll('.gallery .scroller'), function (sc) {
      var host = sc.closest('.gallery') || sc.parentElement;
      var p = doc.createElement('button'), n = doc.createElement('button');
      p.className = 'gsc-btn lg lg-light lg-press p'; n.className = 'gsc-btn lg lg-light lg-press n';
      p.setAttribute('aria-label', 'Fotos anteriores'); n.setAttribute('aria-label', 'Más fotos');
      p.innerHTML = ICON_L; n.innerHTML = ICON_R;
      host.appendChild(p); host.appendChild(n);
      function step() { var k = sc.firstElementChild; return k ? k.getBoundingClientRect().width + 24 : sc.clientWidth * 0.8; }
      function upd() { p.disabled = sc.scrollLeft <= 4; n.disabled = sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 4; }
      p.addEventListener('click', function () { sc.scrollBy({ left: -step(), behavior: reduce ? 'auto' : 'smooth' }); });
      n.addEventListener('click', function () { sc.scrollBy({ left: step(), behavior: reduce ? 'auto' : 'smooth' }); });
      sc.addEventListener('scroll', upd, { passive: true }); window.addEventListener('resize', upd); upd();
      /* posicionar flechas a la altura del scroller */
      function place() { var t = sc.offsetTop + sc.clientHeight / 2; p.style.top = n.style.top = t + 'px'; p.style.transform = n.style.transform = 'translateY(-50%)'; }
      place(); window.addEventListener('resize', place); setTimeout(place, 600);
      /* arrastre con mouse */
      var down = false, sx = 0, sl = 0, moved = 0;
      sc.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') return; down = true; moved = 0; sx = e.clientX; sl = sc.scrollLeft; });
      window.addEventListener('pointermove', function (e) {
        if (!down) return; var dx = e.clientX - sx; moved = Math.max(moved, Math.abs(dx));
        if (moved > 6) { sc.classList.add('drag'); sc.scrollLeft = sl - dx; }
      });
      window.addEventListener('pointerup', function (e) {
        if (!down) return; down = false;
        if (moved > 6) { sc.classList.remove('drag'); [].forEach.call(sc.querySelectorAll('.lb-z'), function (z) { z.__dragged = true; setTimeout(function () { z.__dragged = false; }, 50); }); }
      });
    });
  }

  function init() { collect(); scrollers(); }
  if (doc.readyState === 'complete') init(); else doc.addEventListener('DOMContentLoaded', init);
})();
