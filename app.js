/* Trace Fit
 * Scale an image to a paper size (A3, A4, A5 ...) and trace it at true size.
 * Plain JS, no build step, no dependencies.
 *
 * Units: page geometry is in millimetres. Screen drawing is in CSS pixels.
 * "k" below always means CSS pixels per millimetre for the current view.
 */
(function (root) {
  'use strict';

  /* =====================================================================
   * Pure geometry (no DOM). Unit-tested in Node.
   * ===================================================================== */
  const PAPERS = {
    A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148],
    B5: [176, 250], Letter: [215.9, 279.4]
  };
  const CARD = { long: 85.6, short: 53.98 };       // ISO/IEC 7810 ID-1 bank card
  const DEFAULT_PX_PER_MM = 96 / 25.4;             // only a guess until calibrated
  const ZOOM_MIN = 0.2, ZOOM_MAX = 10;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function pageSize(s) {
    if (s.paper === 'Custom') return { w: s.customW, h: s.customH };
    const p = PAPERS[s.paper] || PAPERS.A4;
    const lo = Math.min(p[0], p[1]), hi = Math.max(p[0], p[1]);
    return s.landscape ? { w: hi, h: lo } : { w: lo, h: hi };
  }

  function contentRect(page, m) {
    return {
      x: m.l, y: m.t,
      w: Math.max(10, page.w - m.l - m.r),
      h: Math.max(10, page.h - m.t - m.b)
    };
  }

  function layout(s) {
    const page = pageSize(s);
    return { page, c: contentRect(page, s.margins) };
  }

  function rotatedSize(iw, ih, rot) {
    return rot % 2 ? [ih, iw] : [iw, ih];
  }

  // Where the image sits on the page, in mm.  s = mm per image pixel.
  function placeImage(s, iw, ih) {
    const { page, c } = layout(s);
    const [rw, rh] = rotatedSize(iw, ih, s.rot);
    const fitS = Math.min(c.w / rw, c.h / rh);
    let sc;
    if (s.mode === 'fill') sc = Math.max(c.w / rw, c.h / rh);
    else if (s.mode === 'custom' && s.customS > 0) sc = s.customS;
    else sc = fitS;
    const w = rw * sc, h = rh * sc;
    return {
      page, c, rw, rh, fitS, s: sc, w, h,
      x: c.x + (c.w - w) / 2 + s.off.x,
      y: c.y + (c.h - h) / 2 + s.off.y
    };
  }

  // Maps page mm -> screen px:  px = o + mm * k
  function viewTransform(view, stage, page, pxPerMm, zoom, pan) {
    if (view === 'fit') {
      const pad = 16;
      const k = Math.max(0.01, Math.min((stage.w - 2 * pad) / page.w, (stage.h - 2 * pad) / page.h));
      return { k, ox: (stage.w - page.w * k) / 2, oy: (stage.h - page.h * k) / 2 };
    }
    const k = pxPerMm * zoom;
    return {
      k,
      ox: stage.w / 2 - (page.w / 2) * k + pan.x,
      oy: stage.h / 2 - (page.h / 2) * k + pan.y
    };
  }

  // Zoom the trace view about a screen point so that point stays put.
  function zoomAt(stage, page, pxPerMm, zoom, pan, cx, cy, newZoom) {
    const t = viewTransform('trace', stage, page, pxPerMm, zoom, pan);
    const wx = (cx - t.ox) / t.k, wy = (cy - t.oy) / t.k;
    const k2 = pxPerMm * newZoom;
    return {
      zoom: newZoom,
      pan: {
        x: cx - wx * k2 - (stage.w / 2 - (page.w / 2) * k2),
        y: cy - wy * k2 - (stage.h / 2 - (page.h / 2) * k2)
      }
    };
  }

  // Grid line positions (mm, page coordinates) inside the content rect.
  function gridLines(c, spacing, majorEvery) {
    const v = [], h = [];
    const n = (len) => Math.floor(len / spacing + 1e-9);
    for (let i = 0; i <= n(c.w); i++) v.push({ pos: c.x + i * spacing, major: i % majorEvery === 0 });
    for (let i = 0; i <= n(c.h); i++) h.push({ pos: c.y + i * spacing, major: i % majorEvery === 0 });
    return { v, h };
  }

  const pxPerMmFromBar = (barPx, refMm) => barPx / refMm;

  const api = {
    PAPERS, CARD, DEFAULT_PX_PER_MM, pageSize, contentRect, layout, rotatedSize,
    placeImage, viewTransform, zoomAt, gridLines, pxPerMmFromBar, clamp
  };

  if (typeof document === 'undefined') {            // Node (tests)
    if (typeof module !== 'undefined') module.exports = api;
    return;
  }

  /* =====================================================================
   * App (browser only)
   * ===================================================================== */
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Number(n.toFixed(1));

  const DEFAULTS = {
    paper: 'A4', customW: 210, customH: 297, landscape: false,
    margins: { t: 0, r: 0, b: 0, l: 0 },              // no margins: the image fits the whole page
    mode: 'fit', customS: null, off: { x: 0, y: 0 }, rot: 0,
    opacity: 100, contrast: 100, invert: false,
    grid: false, gridMm: 20, clip: true,
    refKey: 'short', refCustom: 50,
    lockPan: false,
    cal: null
  };
  const STORE_KEY = 'tracefit.v1';

  function loadState() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { /* ignore */ }
    const s = Object.assign({}, DEFAULTS, saved);
    s.margins = { t: 0, r: 0, b: 0, l: 0 };          // margins were removed: ignore any saved ones
    s.clip = true;
    s.off = Object.assign({}, DEFAULTS.off, saved.off);
    return s;
  }
  const state = loadState();
  // Per-session view state (not saved)
  const ui = { view: 'fit', zoom: 1, pan: { x: 0, y: 0 }, locked: false };

  let saveTimer = 0;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
    }, 250);
  }

  /* ---------- image ---------- */
  let img = null;   // { base, view, work, w, h, name }
  const MAX_SIDE = 3500;

  function setImageFromSource(source, sw, sh, name) {
    const sc = Math.min(1, MAX_SIDE / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * sc)), h = Math.max(1, Math.round(sh * sc));
    const base = document.createElement('canvas');
    base.width = w; base.height = h;
    const bctx = base.getContext('2d');
    bctx.fillStyle = '#fff';                         // transparent PNGs become white
    bctx.fillRect(0, 0, w, h);
    bctx.drawImage(source, 0, 0, w, h);
    img = { base, view: base, work: null, w, h, name: name || 'image' };
    state.mode = 'fit'; state.customS = null; state.off = { x: 0, y: 0 }; state.rot = 0;
    if (state.paper !== 'Custom') state.landscape = w > h;   // match paper to the picture
    rebuildView();
    $('empty').hidden = true;
    afterChange();
    toast('Loaded ' + (name || 'image') + ' (' + sw + '\u00d7' + sh + ' px)');
  }

  function loadFile(file) {
    if (!file || !/^image\//.test(file.type)) { toast('That file is not an image'); return; }
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      setImageFromSource(im, im.naturalWidth, im.naturalHeight, file.name);
      URL.revokeObjectURL(url);
    };
    im.onerror = () => { URL.revokeObjectURL(url); toast('Could not read that image'); };
    im.src = url;
  }

  function makeTestPattern() {
    const w = 1200, h = 1697;                        // A4 proportions
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#9ab'; x.lineWidth = 1;
    for (let i = 0; i <= w; i += 60) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, h); x.stroke(); }
    for (let j = 0; j <= h; j += 60) { x.beginPath(); x.moveTo(0, j); x.lineTo(w, j); x.stroke(); }
    x.strokeStyle = '#111'; x.lineWidth = 6;
    x.strokeRect(30, 30, w - 60, h - 60);
    x.beginPath(); x.moveTo(30, 30); x.lineTo(w - 30, h - 30); x.moveTo(w - 30, 30); x.lineTo(30, h - 30); x.stroke();
    x.beginPath(); x.arc(w / 2, h / 2, 360, 0, Math.PI * 2); x.stroke();
    x.beginPath(); x.arc(w / 2, h / 2, 180, 0, Math.PI * 2); x.stroke();
    x.fillStyle = '#111'; x.font = 'bold 64px system-ui, sans-serif'; x.textAlign = 'center';
    x.fillText('TEST PATTERN', w / 2, 150);
    x.font = '36px system-ui, sans-serif';
    x.fillText(w + ' \u00d7 ' + h + ' px', w / 2, h - 90);
    setImageFromSource(c, w, h, 'test pattern');
  }

  // Contrast / invert are baked once into an offscreen canvas, not per frame.
  let rebuildTimer = 0;
  function scheduleRebuild() {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => { rebuildView(); requestRender(); }, 60);
  }
  function rebuildView() {
    if (!img) return;
    if (state.contrast === 100 && !state.invert) { img.view = img.base; return; }
    if (!img.work) img.work = document.createElement('canvas');
    img.work.width = img.w; img.work.height = img.h;
    const wctx = img.work.getContext('2d');
    wctx.drawImage(img.base, 0, 0);
    const data = wctx.getImageData(0, 0, img.w, img.h);
    const a = data.data, f = state.contrast / 100;
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let v = (i - 128) * f + 128;
      if (state.invert) v = 255 - v;
      lut[i] = v;
    }
    for (let i = 0; i < a.length; i += 4) { a[i] = lut[a[i]]; a[i + 1] = lut[a[i + 1]]; a[i + 2] = lut[a[i + 2]]; }
    wctx.putImageData(data, 0, 0);
    img.view = img.work;
  }

  /* ---------- drawing ---------- */
  const stage = $('stage'), canvas = $('canvas'), ctx = canvas.getContext('2d');
  const pxPerMm = () => (state.cal && state.cal.pxPerMm) || DEFAULT_PX_PER_MM;
  const placement = () => (img ? placeImage(state, img.w, img.h) : null);
  const stageSize = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  const currentTransform = () => {
    const { page } = layout(state);
    return viewTransform(ui.view, stageSize(), page, pxPerMm(), ui.zoom, ui.pan);
  };

  // Draws the sheet (white page, image, grid, page edge) with transform t.
  function paintPage(g, t, opts) {
    const print = !!opts.print;
    const { page, c } = layout(state);
    const X = (mm) => t.ox + mm * t.k, Y = (mm) => t.oy + mm * t.k;
    const P = placement();

    g.fillStyle = '#fff';
    g.fillRect(X(0), Y(0), page.w * t.k, page.h * t.k);

    if (P) {
      g.save();
      g.beginPath();
      if (state.clip) g.rect(X(c.x), Y(c.y), c.w * t.k, c.h * t.k);
      else g.rect(X(0), Y(0), page.w * t.k, page.h * t.k);
      g.clip();
      g.globalAlpha = state.opacity / 100;
      g.translate(X(P.x + P.w / 2), Y(P.y + P.h / 2));
      g.rotate(state.rot * Math.PI / 2);
      const dw = (state.rot % 2 ? P.h : P.w) * t.k, dh = (state.rot % 2 ? P.w : P.h) * t.k;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img.view, -dw / 2, -dh / 2, dw, dh);
      g.restore();
    }

    if (state.grid) {
      const gl = gridLines(c, state.gridMm, 5);
      const unit = print ? Math.max(1, 0.2 * t.k) : 1;
      g.save();
      g.beginPath();
      g.rect(X(c.x), Y(c.y), c.w * t.k, c.h * t.k);
      g.clip();
      const draw = (lines, vertical, major) => {
        g.beginPath();
        lines.filter((l) => l.major === major).forEach((l) => {
          if (vertical) { g.moveTo(X(l.pos), Y(c.y)); g.lineTo(X(l.pos), Y(c.y + c.h)); }
          else { g.moveTo(X(c.x), Y(l.pos)); g.lineTo(X(c.x + c.w), Y(l.pos)); }
        });
        g.stroke();
      };
      g.strokeStyle = 'rgba(31,143,191,0.5)'; g.lineWidth = unit;
      draw(gl.v, true, false); draw(gl.h, false, false);
      g.strokeStyle = 'rgba(31,143,191,0.9)'; g.lineWidth = unit * 1.6;
      draw(gl.v, true, true); draw(gl.h, false, true);
      g.restore();
    }

    if (!print) {
      // page edge + corner marks to line the real paper up against
      g.strokeStyle = '#6b7678'; g.lineWidth = 1;
      g.strokeRect(X(0) + 0.5, Y(0) + 0.5, page.w * t.k - 1, page.h * t.k - 1);
      const m = Math.min(24, 6 * t.k);
      g.strokeStyle = '#12343b'; g.lineWidth = 2;
      [[0, 0, 1, 1], [page.w, 0, -1, 1], [0, page.h, 1, -1], [page.w, page.h, -1, -1]].forEach(([px, py, sx, sy]) => {
        g.beginPath();
        g.moveTo(X(px) + sx * m, Y(py)); g.lineTo(X(px), Y(py)); g.lineTo(X(px), Y(py) + sy * m);
        g.stroke();
      });
    }
  }

  let sized = { w: 0, h: 0, dpr: 0 };
  let rafPending = false;
  function requestRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(render);
  }

  function render() {
    rafPending = false;
    const w = stage.clientWidth, h = stage.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (sized.w !== w || sized.h !== h || sized.dpr !== dpr) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      sized = { w, h, dpr };
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = ui.view === 'trace' ? '#e8ecea' : '#c9d1cf';
    ctx.fillRect(0, 0, w, h);

    const { page } = layout(state);
    const t = viewTransform(ui.view, { w, h }, page, pxPerMm(), ui.zoom, ui.pan);

    if (ui.view === 'fit') {                           // soft shadow under the sheet
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 3;
      ctx.fillStyle = '#fff';
      ctx.fillRect(t.ox, t.oy, page.w * t.k, page.h * t.k);
      ctx.restore();
    }
    paintPage(ctx, t, { print: false });

    if (ui.view === 'trace') drawScaleBar(w, h, t.k);
    updateBadge();
  }

  function drawScaleBar(w, h, k) {
    const lens = [50, 20, 10];
    const len = lens.find((l) => l * k <= w - 150) || 10;
    const x = 16, y = h - 18;
    ctx.save();
    ctx.strokeStyle = '#12343b'; ctx.fillStyle = '#12343b'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + len * k, y);
    ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
    ctx.moveTo(x + len * k, y - 6); ctx.lineTo(x + len * k, y + 6);
    ctx.stroke();
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(len + ' mm', x, y - 10);
    ctx.restore();
  }

  /* ---------- badge, banner, readouts ---------- */
  function calIsStale() {
    return !!state.cal && Math.abs((state.cal.dpr || 1) - (window.devicePixelRatio || 1)) > 0.01;
  }

  function updateBadge() {
    const { page } = layout(state);
    const lines = [];
    if (ui.view === 'fit') {
      lines.push((state.paper === 'Custom' ? 'Custom' : state.paper) + ' \u00b7 ' + fmt(page.w) + ' \u00d7 ' + fmt(page.h) + ' mm');
      const P = placement();
      if (P) lines.push('Image ' + fmt(P.w) + ' \u00d7 ' + fmt(P.h) + ' mm \u00b7 ' + fmt(P.s / P.fitS * 100) + '% of fit');
    } else {
      const trueSize = Math.abs(ui.zoom - 1) < 0.005;
      if (!state.cal || calIsStale()) lines.push('Approximate size \u2014 not calibrated');
      else if (trueSize) lines.push('True size 1:1');
      else lines.push('Zoom ' + Math.round(ui.zoom * 100) + '% \u2014 not true size');
      lines.push(fmt(page.w) + ' \u00d7 ' + fmt(page.h) + ' mm page');
    }
    $('badge').textContent = lines.join('\n');
    $('zoomReadout').textContent = Math.round(ui.zoom * 100) + '%';

    const needCal = ui.view === 'trace' && (!state.cal || calIsStale());
    $('calBanner').hidden = !needCal;
    if (needCal) {
      $('calBannerText').textContent = calIsStale()
        ? 'Screen scale changed. Calibrate again for true size.'
        : 'Not calibrated yet, so sizes are only approximate.';
    }
  }

  function setVal(el, v) { if (el !== document.activeElement) el.value = v; }

  function refreshUI() {
    const { page } = layout(state);
    const custom = state.paper === 'Custom';
    $('paper').value = state.paper;
    $('landscape').checked = state.landscape;
    $('landscape').disabled = custom;
    $('customRow').hidden = !custom;
    setVal($('customW'), state.customW); setVal($('customH'), state.customH);
    $('mode').value = state.mode;

    const P = placement();
    $('widthMm').disabled = !P; $('scalePct').disabled = !P;
    if (P) {
      setVal($('widthMm'), fmt(P.w));
      setVal($('scalePct'), fmt(P.s / P.fitS * 100));
      $('imgInfo').textContent = img.name + ' \u00b7 ' + fmt(P.w) + ' \u00d7 ' + fmt(P.h) + ' mm on ' + fmt(page.w) + ' \u00d7 ' + fmt(page.h) + ' mm paper';
    } else {
      setVal($('widthMm'), ''); setVal($('scalePct'), '');
      $('imgInfo').textContent = 'No image yet.';
    }

    $('opacity').value = state.opacity; $('opacityVal').textContent = state.opacity + '%';
    $('contrast').value = state.contrast; $('contrastVal').textContent = state.contrast + '%';
    $('invert').checked = state.invert;
    $('grid').checked = state.grid;
    setVal($('gridMm'), state.gridMm);
    $('lockPan').checked = state.lockPan;

    $('calStatus').textContent = !state.cal
      ? 'Not calibrated. Trace view sizes are only approximate until you calibrate.'
      : calIsStale()
        ? 'Screen scale has changed since you calibrated. Please calibrate again.'
        : 'Calibrated: ' + (state.cal.pxPerMm * 25.4).toFixed(0) + ' screen px per inch on this device.';
    $('empty').hidden = !!img;
  }

  function afterChange() { saveSoon(); refreshUI(); requestRender(); }

  /* ---------- toast ---------- */
  let toastTimer = 0;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ---------- view switching, wake lock ---------- */
  let wake = null;
  async function lockScreen() {
    try {
      if ('wakeLock' in navigator && ui.view === 'trace' && !wake) {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener('release', () => { wake = null; });
      }
    } catch (e) { /* not allowed or not secure context; fine */ }
  }
  function unlockScreen() { if (wake) { wake.release(); wake = null; } }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') lockScreen();
  });

  function setView(v) {
    ui.view = v; ui.zoom = 1; ui.pan = { x: 0, y: 0 };
    document.body.dataset.view = v;
    $('viewFit').setAttribute('aria-pressed', String(v === 'fit'));
    $('viewTrace').setAttribute('aria-pressed', String(v === 'trace'));
    if (v === 'trace') lockScreen(); else { unlockScreen(); document.body.classList.remove('focus'); }
    requestRender();
  }

  /* ---------- pointer: drag, pinch, wheel ---------- */
  const pointers = new Map();
  let gesture = null;
  const posOf = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  function resetGesture() {
    const pts = [...pointers.values()];
    gesture = pts.length === 2 ? { d: dist(pts[0], pts[1]), c: mid(pts[0], pts[1]) } : null;
  }

  function applyZoomAt(cx, cy, nz) {
    const { page } = layout(state);
    const r = zoomAt(stageSize(), page, pxPerMm(), ui.zoom, ui.pan, cx, cy, clamp(nz, ZOOM_MIN, ZOOM_MAX));
    ui.zoom = r.zoom; ui.pan = r.pan;
  }

  // When locked, touches on the page are ignored, unless the user allowed
  // pan and zoom while locked (Trace view only, never moving the image in Fit view).
  const touchOK = () => !ui.locked || (state.lockPan && ui.view === 'trace');

  canvas.addEventListener('pointerdown', (e) => {
    if (!touchOK()) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, posOf(e));
    resetGesture();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId), cur = posOf(e);
    pointers.set(e.pointerId, cur);
    const pts = [...pointers.values()];
    if (pts.length === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      if (ui.view === 'trace') { ui.pan.x += dx; ui.pan.y += dy; }
      else if (img) {
        const k = currentTransform().k;
        state.off.x += dx / k; state.off.y += dy / k;
        saveSoon();
      }
      requestRender();
    } else if (pts.length === 2 && gesture && ui.view === 'trace') {
      const d = dist(pts[0], pts[1]), c = mid(pts[0], pts[1]);
      ui.pan.x += c.x - gesture.c.x; ui.pan.y += c.y - gesture.c.y;
      applyZoomAt(c.x, c.y, ui.zoom * d / gesture.d);
      gesture = { d, c };
      requestRender();
    }
  });
  const endPointer = (e) => { pointers.delete(e.pointerId); resetGesture(); if (ui.view === 'fit') refreshUI(); };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    if (ui.view !== 'trace' || !touchOK()) return;
    e.preventDefault();
    const p = posOf(e);
    applyZoomAt(p.x, p.y, ui.zoom * Math.exp(-e.deltaY * 0.0015));
    requestRender();
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (!img || ui.locked || ui.view !== 'fit' || /INPUT|SELECT|TEXTAREA/.test((e.target || {}).tagName || '')) return;
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    state.off.x += d[0]; state.off.y += d[1];
    afterChange();
  });

  // drop and paste
  stage.addEventListener('dragover', (e) => e.preventDefault());
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });
  window.addEventListener('paste', (e) => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.kind === 'file' && /^image\//.test(it.type)) { loadFile(it.getAsFile()); break; }
    }
  });

  /* ---------- controls ---------- */
  function onNum(id, fn) {
    $(id).addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) { fn(v); afterChange(); }
    });
  }

  const openPicker = () => $('file').click();
  $('openBtn').onclick = openPicker;
  $('emptyOpen').onclick = openPicker;
  $('emptyTest').onclick = makeTestPattern;
  $('file').addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });

  $('viewFit').onclick = () => setView('fit');
  $('viewTrace').onclick = () => setView('trace');
  $('panelBtn').onclick = () => document.body.classList.toggle('panel-closed');
  $('showUiBtn').onclick = () => document.body.classList.toggle('focus');
  $('centerBtn').onclick = () => { ui.pan = { x: 0, y: 0 }; requestRender(); };
  $('zoomOneBtn').onclick = () => { ui.zoom = 1; ui.pan = { x: 0, y: 0 }; requestRender(); };

  $('rotateBtn').onclick = () => { state.rot = (state.rot + 1) % 4; state.off = { x: 0, y: 0 }; afterChange(); };
  $('resetPosBtn').onclick = () => { state.off = { x: 0, y: 0 }; afterChange(); };

  /* ---------- fine adjustment: tap = small step, hold = keep going, faster ---------- */
  function holdRepeat(el, fn) {
    let wait = 0, tick = 0, n = 0;
    const stop = () => { clearTimeout(wait); clearInterval(tick); };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      stop(); n = 0; fn(1);
      wait = setTimeout(() => {
        tick = setInterval(() => { n++; fn(n > 20 ? 5 : n > 8 ? 2 : 1); }, 70);
      }, 400);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, stop));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('keydown', (e) => {                       // keyboard: Enter or Space
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(1); }
    });
  }

  // Zoom in whole percent of true size, about the centre of the screen.
  function stepZoom(points) {
    const s = stageSize();
    applyZoomAt(s.w / 2, s.h / 2, Math.round(ui.zoom * 100 + points) / 100);
    requestRender();
  }
  holdRepeat($('zoomIn'), (m) => stepZoom(m));
  holdRepeat($('zoomOut'), (m) => stepZoom(-m));

  // Image size in 0.5 % steps of the fitted size.
  function stepScale(delta) {
    const P = placement(); if (!P) return;
    const pct = Math.max(1, P.s / P.fitS * 100 + delta);
    state.mode = 'custom'; state.customS = P.fitS * pct / 100;
    afterChange();
  }
  holdRepeat($('scaleUp'), (m) => stepScale(0.5 * m));
  holdRepeat($('scaleDown'), (m) => stepScale(-0.5 * m));

  /* ---------- lock: one tap locks, double tap unlocks ---------- */
  let lastLockTap = 0;
  function setLocked(v) {
    ui.locked = v;
    document.body.classList.toggle('locked', v);
    const b = $('lockBtn');
    b.setAttribute('aria-pressed', String(v));
    b.textContent = v ? 'Locked' : 'Lock';
    if (v) { pointers.clear(); gesture = null; }
    if (navigator.vibrate) navigator.vibrate(v ? 30 : [20, 40, 20]);
  }
  $('lockBtn').addEventListener('click', () => {
    if (!ui.locked) {
      setLocked(true); lastLockTap = 0;
      toast('Locked. Double-tap the Locked button to unlock.');
      return;
    }
    const now = performance.now();
    if (now - lastLockTap < 450) { setLocked(false); lastLockTap = 0; toast('Unlocked'); }
    else { lastLockTap = now; toast('Still locked. Double-tap to unlock.'); }
  });
  $('lockPan').onchange = (e) => { state.lockPan = e.target.checked; afterChange(); };

  $('paper').onchange = (e) => { state.paper = e.target.value; afterChange(); };
  $('landscape').onchange = (e) => { state.landscape = e.target.checked; afterChange(); };
  onNum('customW', (v) => { state.customW = clamp(v, 20, 2000); });
  onNum('customH', (v) => { state.customH = clamp(v, 20, 2000); });

  $('mode').onchange = (e) => {
    const P = placement();
    state.mode = e.target.value;
    if (state.mode === 'custom' && P && !(state.customS > 0)) state.customS = P.s;
    afterChange();
  };
  onNum('widthMm', (v) => {
    const P = placement(); if (!P || v <= 0) return;
    state.mode = 'custom'; state.customS = v / P.rw;
    $('mode').value = 'custom';
  });
  onNum('scalePct', (v) => {
    const P = placement(); if (!P || v <= 0) return;
    state.mode = 'custom'; state.customS = P.fitS * v / 100;
    $('mode').value = 'custom';
  });

  $('opacity').addEventListener('input', (e) => { state.opacity = +e.target.value; afterChange(); });
  $('contrast').addEventListener('input', (e) => { state.contrast = +e.target.value; refreshUI(); saveSoon(); scheduleRebuild(); });
  $('invert').onchange = (e) => { state.invert = e.target.checked; saveSoon(); rebuildView(); afterChange(); };
  $('grid').onchange = (e) => { state.grid = e.target.checked; afterChange(); };
  onNum('gridMm', (v) => { state.gridMm = clamp(v, 2, 100); });

  /* ---------- calibration ---------- */
  const calUI = { px: 0 };
  const refMm = () => (state.refKey === 'long' ? CARD.long : state.refKey === 'custom' ? state.refCustom : CARD.short);

  function calRange() {
    const max = Math.max(120, Math.floor(window.innerWidth - 56));
    $('calSlider').min = 30; $('calSlider').max = max;
    return max;
  }
  function setBar(px) {
    const max = calRange();
    calUI.px = clamp(px, 30, max);
    $('calBar').style.width = calUI.px + 'px';
    $('calSlider').value = calUI.px;
    const ppm = pxPerMmFromBar(calUI.px, refMm());
    $('calReadout').textContent = ppm.toFixed(3) + ' px/mm \u00b7 ' + (ppm * 25.4).toFixed(0) + ' px/in';
  }
  function openCal() {
    $('calRef').value = state.refKey;
    setVal($('calCustom'), state.refCustom);
    $('calCustomWrap').hidden = state.refKey !== 'custom';
    $('calDialog').hidden = false;
    setBar(refMm() * pxPerMm());
  }
  $('calBtn').onclick = openCal;
  $('calBannerBtn').onclick = openCal;
  $('calCancel').onclick = () => { $('calDialog').hidden = true; };
  $('calSlider').addEventListener('input', (e) => setBar(+e.target.value));
  $('calMinus').onclick = () => setBar(calUI.px - 0.5);
  $('calPlus').onclick = () => setBar(calUI.px + 0.5);
  $('calRef').onchange = (e) => {
    state.refKey = e.target.value;
    $('calCustomWrap').hidden = state.refKey !== 'custom';
    setBar(refMm() * pxPerMm());
  };
  $('calCustom').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    if (Number.isFinite(v) && v >= 10) { state.refCustom = v; setBar(calUI.px); }
  });
  $('calSave').onclick = () => {
    state.cal = { pxPerMm: pxPerMmFromBar(calUI.px, refMm()), dpr: window.devicePixelRatio || 1 };
    $('calDialog').hidden = true;
    afterChange();
    toast('Calibrated. Check the 50 mm bar against a ruler.');
  };
  window.addEventListener('resize', () => { if (!$('calDialog').hidden) setBar(calUI.px); });

  /* ---------- print / full screen / install / reset ---------- */
  $('printBtn').onclick = async () => {
    if (!img) { toast('Open an image first'); return; }
    const { page } = layout(state);
    const k = Math.min(300 / 25.4, 4000 / Math.max(page.w, page.h));   // px per mm, capped
    const cv = document.createElement('canvas');
    cv.width = Math.round(page.w * k); cv.height = Math.round(page.h * k);
    paintPage(cv.getContext('2d'), { k, ox: 0, oy: 0 }, { print: true });
    const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
    const url = URL.createObjectURL(blob);
    const pi = $('printImg');
    pi.style.width = page.w + 'mm'; pi.style.height = page.h + 'mm';
    $('pageStyle').textContent = '@page { size: ' + page.w + 'mm ' + page.h + 'mm; margin: 0; }';
    pi.onload = () => {
      window.print();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    pi.src = url;
  };

  $('fullBtn').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  };

  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); deferredInstall = e; $('installBtn').hidden = false;
  });
  window.addEventListener('appinstalled', () => { $('installBtn').hidden = true; deferredInstall = null; });
  $('installBtn').onclick = async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null; $('installBtn').hidden = true;
  };

  $('resetAllBtn').onclick = () => {
    if (!confirm('Reset all settings, including calibration?')) return;
    try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
    location.reload();
  };

  /* ---------- start ---------- */
  if (window.matchMedia('(max-width: 820px)').matches) {
    document.querySelectorAll('#panel details').forEach((d, i) => { if (i > 1) d.open = false; });
  }
  new ResizeObserver(requestRender).observe(stage);
  refreshUI();
  requestRender();

  if ('serviceWorker' in navigator &&
      (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('service-worker.js').catch(() => { /* offline mode optional */ });
  }

  // Handy for debugging in the browser console.
  root.TraceFit = { state, ui, api };
})(typeof window !== 'undefined' ? window : globalThis);
