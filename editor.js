'use strict';
// Simple 3-tool image editor: color adjust, crop, background removal.
// Loads the image from chrome.storage.session (set by the context menu).

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const overlay = document.getElementById('cropOverlay');
const infoEl = document.getElementById('info');

let baseCanvas = null;        // full-res source (background-removed version replaces it)
let originalCanvas = null;    // pristine source, for "restore background"
let crop = null;              // {x, y, w, h} in baseCanvas pixels
let filterState = { brightness: 0, contrast: 0, saturate: 0, hue: 0, grayscale: 0, invert: false };
function filterString() {
  const f = filterState;
  return 'brightness(' + (1 + f.brightness / 100) + ') ' +
         'contrast(' + (1 + f.contrast / 100) + ') ' +
         'saturate(' + (1 + f.saturate / 100) + ') ' +
         'hue-rotate(' + f.hue + 'deg) ' +
         'grayscale(' + f.grayscale + '%) ' +
         (f.invert ? 'invert(1)' : '');
}

let zoom = 1;
function applyZoom() {
  if (!canvas.width) return;
  canvas.style.width = Math.round(canvas.width * zoom) + 'px';
  canvas.style.height = Math.round(canvas.height * zoom) + 'px';
  document.getElementById('zoomLabel').textContent = Math.round(zoom * 100) + '%';
}
function zoomFit() {
  if (!canvas.width) return;
  const availW = stage.parentElement.clientWidth - 32;
  const availH = window.innerHeight - 110;
  zoom = Math.max(0.05, Math.min(1, availW / canvas.width, availH / canvas.height));
  applyZoom();
}
document.getElementById('zoomIn').addEventListener('click', () => { zoom = Math.min(5, zoom * 1.25); applyZoom(); });
document.getElementById('zoomOut').addEventListener('click', () => { zoom = Math.max(0.1, zoom / 1.25); applyZoom(); });
document.getElementById('zoomFit').addEventListener('click', zoomFit);

function render() {
  if (!baseCanvas) return;
  const sx = crop ? crop.x : 0, sy = crop ? crop.y : 0;
  const sw = crop ? crop.w : baseCanvas.width, sh = crop ? crop.h : baseCanvas.height;
  canvas.width = sw; canvas.height = sh;
  ctx.filter = filterString();
  ctx.drawImage(baseCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  ctx.filter = 'none';
  infoEl.textContent = sw + ' × ' + sh + ' px' + (crop ? ' (자름)' : '');
  overlay.style.width = canvas.clientWidth + 'px';
  overlay.style.height = canvas.clientHeight + 'px';
  applyZoom();
}

// ---- tabs ----
document.querySelectorAll('.tabs button').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.panel').forEach(p => { p.hidden = p.id !== 'panel-' + b.dataset.tab; });
    overlay.hidden = b.dataset.tab !== 'crop';
    canvas.style.cursor = b.dataset.tab === 'eraser' ? 'crosshair' : '';
    if (b.dataset.tab !== 'eraser') document.getElementById('brushRing').hidden = true;
  });
});

// ---- undo (eraser strokes & background removal) ----
const undoStack = [];
function pushUndo() {
  if (!baseCanvas) return;
  const c = document.createElement('canvas');
  c.width = baseCanvas.width; c.height = baseCanvas.height;
  c.getContext('2d').drawImage(baseCanvas, 0, 0);
  undoStack.push(c);
  if (undoStack.length > 20) undoStack.shift();
  updateUndoBtn();
}
function updateUndoBtn() {
  document.getElementById('undoErase').disabled = undoStack.length === 0;
}
function undoLast() {
  const prev = undoStack.pop();
  if (!prev) return;
  baseCanvas = prev;
  render();
  updateUndoBtn();
}
document.getElementById('undoErase').addEventListener('click', undoLast);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z'
      && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) {
    e.preventDefault();
    undoLast();
  }
});
updateUndoBtn();

// ---- eraser (manual touch-up after AI background removal) ----
canvas.style.touchAction = 'none';
let erasing = false, lastErase = null;
function eraserPos(e) {
  const r = canvas.getBoundingClientRect();
  const ox = crop ? crop.x : 0, oy = crop ? crop.y : 0;
  return {
    x: ox + (e.clientX - r.left) * baseCanvas.width / r.width,
    y: oy + (e.clientY - r.top) * baseCanvas.height / r.height,
  };
}
function eraseStamp(x, y) {
  const bctx = baseCanvas.getContext('2d');
  const r = parseInt(document.getElementById('eraserSize').value, 10) * baseCanvas.width / canvas.clientWidth;
  bctx.save();
  bctx.globalCompositeOperation = 'destination-out';
  bctx.beginPath();
  bctx.arc(x, y, Math.max(1, r), 0, Math.PI * 2);
  bctx.fill();
  bctx.restore();
}
canvas.addEventListener('pointerdown', (e) => {
  if (!baseCanvas || document.getElementById('panel-eraser').hidden) return;
  moveBrushRing(e);
  pushUndo();
  erasing = true;
  lastErase = eraserPos(e);
  canvas.setPointerCapture(e.pointerId);
  eraseStamp(lastErase.x, lastErase.y);
  render();
});
const brushRing = document.getElementById('brushRing');
function moveBrushRing(e) {
  if (!baseCanvas || document.getElementById('panel-eraser').hidden) { brushRing.hidden = true; return; }
  const d = parseInt(document.getElementById('eraserSize').value, 10) * 2;
  brushRing.style.width = d + 'px';
  brushRing.style.height = d + 'px';
  brushRing.style.left = e.clientX + 'px';
  brushRing.style.top = e.clientY + 'px';
  brushRing.hidden = false;
}
canvas.addEventListener('pointermove', (e) => {
  moveBrushRing(e);
  if (!erasing || !baseCanvas) return;
  const p = eraserPos(e);
  const dx = p.x - lastErase.x, dy = p.y - lastErase.y;
  const dist = Math.hypot(dx, dy);
  const r = parseInt(document.getElementById('eraserSize').value, 10) * baseCanvas.width / canvas.clientWidth;
  const steps = Math.max(1, Math.ceil(dist / Math.max(1, r / 3)));
  for (let i = 1; i <= steps; i++) eraseStamp(lastErase.x + dx * i / steps, lastErase.y + dy * i / steps);
  lastErase = p;
  render();
});
const endErase = () => { erasing = false; lastErase = null; };
canvas.addEventListener('pointerup', endErase);
canvas.addEventListener('pointercancel', endErase);
canvas.addEventListener('pointerleave', () => { brushRing.hidden = true; });
document.getElementById('eraserSize').addEventListener('input', (e) => {
  document.getElementById('v-eraserSize').textContent = e.target.value + 'px';
});
document.getElementById('v-eraserSize').textContent = document.getElementById('eraserSize').value + 'px';

// ---- color adjustments ----
function bindAdjust(id, key, fmt) {
  const el = document.getElementById(id);
  const out = document.getElementById('v-' + id);
  el.addEventListener('input', () => {
    filterState[key] = parseInt(el.value, 10);
    out.textContent = fmt(el.value);
    render();
  });
}
bindAdjust('brightness', 'brightness', v => v + '%');
bindAdjust('contrast', 'contrast', v => v + '%');
bindAdjust('saturate', 'saturate', v => v + '%');
bindAdjust('hue', 'hue', v => v + '°');
bindAdjust('grayscale', 'grayscale', v => v + '%');
document.getElementById('invert').addEventListener('change', (e) => { filterState.invert = e.target.checked; render(); });
document.getElementById('resetAdjust').addEventListener('click', () => {
  filterState = { brightness: 0, contrast: 0, saturate: 0, hue: 0, grayscale: 0, invert: false };
  ['brightness', 'contrast', 'saturate', 'hue', 'grayscale'].forEach(id => {
    document.getElementById(id).value = id === 'saturate' ? 0 : 0;
    document.getElementById('v-' + id).textContent = id === 'hue' ? '0°' : '0%';
  });
  document.getElementById('invert').checked = false;
  render();
});

// ---- crop ----
let cropStart = null, cropRect = null;
function overlayPos(e) {
  const r = overlay.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
overlay.addEventListener('pointerdown', (e) => {
  cropStart = overlayPos(e);
  overlay.setPointerCapture(e.pointerId);
  drawCropRect(cropStart, cropStart);
});
overlay.addEventListener('pointermove', (e) => {
  if (!cropStart) return;
  drawCropRect(cropStart, overlayPos(e));
});
overlay.addEventListener('pointerup', (e) => {
  if (!cropStart) return;
  const p = overlayPos(e);
  const w = Math.abs(p.x - cropStart.x), h = Math.abs(p.y - cropStart.y);
  if (w > 10 && h > 10) {
    cropRect = { x: Math.min(p.x, cropStart.x), y: Math.min(p.y, cropStart.y), w, h };
  } else cropRect = null;
  cropStart = null;
});
function drawCropRect(a, b) {
  overlay.querySelectorAll('.rect').forEach(el => el.remove());
  let w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  const ratio = document.getElementById('ratio').value;
  if (ratio !== 'free') {
    const [rw, rh] = ratio.split('/').map(Number);
    if (w / h > rw / rh) w = h * (rw / rh); else h = w * (rh / rw);
  }
  const div = document.createElement('div');
  div.className = 'rect';
  div.style.left = Math.min(a.x, b.x) + 'px';
  div.style.top = Math.min(a.y, b.y) + 'px';
  div.style.width = w + 'px';
  div.style.height = h + 'px';
  overlay.appendChild(div);
  cropRect = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w, h };
}
document.getElementById('applyCrop').addEventListener('click', () => {
  if (!cropRect || !baseCanvas) return;
  const scaleX = baseCanvas.width / canvas.clientWidth;
  const scaleY = baseCanvas.height / canvas.clientHeight;
  const srcX = crop ? crop.x : 0, srcY = crop ? crop.y : 0;
  crop = {
    x: Math.round(srcX + cropRect.x * scaleX),
    y: Math.round(srcY + cropRect.y * scaleY),
    w: Math.max(1, Math.round(cropRect.w * scaleX)),
    h: Math.max(1, Math.round(cropRect.h * scaleY)),
  };
  cropRect = null;
  overlay.querySelectorAll('.rect').forEach(el => el.remove());
  render();
});
document.getElementById('resetCrop').addEventListener('click', () => { crop = null; render(); });

// ---- background removal (local AI model, or flood-fill fallback) ----
document.getElementById('bgMode').addEventListener('change', (e) => {
  const ai = e.target.value === 'ai';
  document.getElementById('aiSettings').hidden = !ai;
  document.getElementById('localSettings').hidden = ai;
});
// ---- AI cutout polish: despeckle + despill + feather ----
function polishCutout(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  // 1. remove small disconnected opaque blobs (floating background fragments)
  const opaque = new Uint8Array(w * h);
  let opaqueCount = 0;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    if (d[i + 3] > 128) { opaque[p] = 1; opaqueCount++; }
  }
  if (opaqueCount > 0) {
    const minArea = Math.max(400, Math.floor(opaqueCount * 0.0015));
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    for (let start = 0; start < w * h; start++) {
      if (!opaque[start] || seen[start]) continue;
      let sp = 0;
      const comp = [];
      stack[sp++] = start; seen[start] = 1;
      while (sp > 0) {
        const p = stack[--sp];
        comp.push(p);
        const x = p % w, y = (p / w) | 0;
        if (x > 0 && opaque[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < w - 1 && opaque[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && opaque[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
        if (y < h - 1 && opaque[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
      }
      if (comp.length < minArea) {
        for (const p of comp) d[p * 4 + 3] = 0;
      }
    }
  }
  // 2. despill: kill green cast on semi-transparent edge pixels
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a > 0 && a < 255) {
      const mx = Math.max(d[i], d[i + 2]);
      if (d[i + 1] > mx) d[i + 1] = Math.round(mx + (d[i + 1] - mx) * 0.35);
    }
  }
  // 3. feather: 1px box blur on alpha only
  const srcA = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) srcA[p] = d[i + 3];
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -1; x <= 1; x++) sum += srcA[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = Math.round(sum / 3);
      sum += srcA[y * w + Math.min(w - 1, Math.max(0, x + 2))] - srcA[y * w + Math.min(w - 1, Math.max(0, x - 1))];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -1; y <= 1; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      d[(y * w + x) * 4 + 3] = Math.round(sum / 3);
      sum += tmp[Math.min(h - 1, Math.max(0, y + 2)) * w + x] - tmp[Math.min(h - 1, Math.max(0, y - 1)) * w + x];
    }
  }
  ctx.putImageData(img, 0, 0);
}
document.getElementById('removeBgAi').addEventListener('click', async () => {
  if (!baseCanvas) return;
  const btn = document.getElementById('removeBgAi');
  btn.disabled = true;
  btn.textContent = 'AI 처리 중…';
  try {
    const blob = await new Promise((res, rej) => baseCanvas.toBlob(b => b ? res(b) : rej(new Error('export failed')), 'image/png'));
    const out = await window.ImglyBg.removeBackgroundAI(blob, (key, pct) => {
      btn.textContent = 'AI 처리 중… ' + (key.indexOf('fetch:') === 0 ? '모델 로딩 ' : '') + pct + '%';
    });
    const bmp = await createImageBitmap(out);
    const nc = document.createElement('canvas');
    nc.width = bmp.width; nc.height = bmp.height;
    nc.getContext('2d').drawImage(bmp, 0, 0);
    polishCutout(nc.getContext('2d'), nc.width, nc.height);
    bmp.close();
    pushUndo();
    baseCanvas = nc;
    crop = null;
    render();
    infoEl.textContent += ' · AI 배경 제거됨';
  } catch (e) {
    alert('AI 배경 제거 실패: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'AI로 배경 제거';
  }
});
document.getElementById('tolerance').addEventListener('input', (e) => {
  document.getElementById('v-tolerance').textContent = e.target.value;
});
document.getElementById('v-tolerance').textContent = document.getElementById('tolerance').value;

document.getElementById('removeBg').addEventListener('click', () => {
  if (!baseCanvas) return;
  const tol = parseInt(document.getElementById('tolerance').value, 10);
  const MAX = 1600;
  const scale = Math.min(1, MAX / Math.max(baseCanvas.width, baseCanvas.height));
  const w = Math.round(baseCanvas.width * scale), h = Math.round(baseCanvas.height * scale);
  const work = document.createElement('canvas');
  work.width = w; work.height = h;
  const wctx = work.getContext('2d');
  wctx.drawImage(baseCanvas, 0, 0, w, h);
  const imgData = wctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  // Background color: average of border pixels.
  let br = 0, bg = 0, bb = 0, n = 0;
  const sample = (x, y) => { const i = (y * w + x) * 4; br += d[i]; bg += d[i + 1]; bb += d[i + 2]; n++; };
  for (let x = 0; x < w; x += 3) { sample(x, 0); sample(x, h - 1); }
  for (let y = 0; y < h; y += 3) { sample(0, y); sample(w - 1, y); }
  const dist = (i) => {
    const dr = d[i] - br / n, dg = d[i + 1] - bg / n, db = d[i + 2] - bb / n;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  // Flood fill from every border pixel through pixels within tolerance.
  const removed = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => { const p = y * w + x; if (!removed[p] && dist(p * 4) <= tol) { removed[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const p = stack.pop(), x = p % w, y = (p / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  for (let p = 0; p < w * h; p++) {
    const i = p * 4, dd = dist(i);
    if (removed[p]) d[i + 3] = 0;
    else if (dd <= tol * 0.6) d[i + 3] = 0;
    else if (dd <= tol) d[i + 3] = Math.round(255 * (dd - tol * 0.6) / (tol * 0.4));
  }
  wctx.putImageData(imgData, 0, 0);
  const out = document.createElement('canvas');
  out.width = baseCanvas.width; out.height = baseCanvas.height;
  out.getContext('2d').drawImage(work, 0, 0, out.width, out.height);
  pushUndo();
  baseCanvas = out;
  crop = null;
  render();
  infoEl.textContent += ' · 배경 제거됨';
});
document.getElementById('resetBg').addEventListener('click', () => {
  if (originalCanvas) { undoStack.length = 0; updateUndoBtn(); baseCanvas = originalCanvas; crop = null; render(); }
});

// ---- output ----
function canvasToBlob(type, quality) {
  return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('export failed')), type, quality));
}
function downloadBlob(blob, ext) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'edited-image.' + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
document.getElementById('downloadPng').addEventListener('click', async () => {
  try { downloadBlob(await canvasToBlob('image/png'), 'png'); } catch (e) { alert('PNG 저장 실패: ' + e.message); }
});
document.getElementById('downloadJpg').addEventListener('click', async () => {
  // Fill transparent areas with white for JPG.
  const tmp = document.createElement('canvas');
  tmp.width = canvas.width; tmp.height = canvas.height;
  const tctx = tmp.getContext('2d');
  tctx.fillStyle = '#fff'; tctx.fillRect(0, 0, tmp.width, tmp.height);
  tctx.drawImage(canvas, 0, 0);
  const blob = await new Promise((res, rej) => tmp.toBlob(b => b ? res(b) : rej(new Error('export failed')), 'image/jpeg', 0.92));
  downloadBlob(blob, 'jpg');
});
document.getElementById('copyImage').addEventListener('click', async () => {
  try {
    const blob = await canvasToBlob('image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    infoEl.textContent = '클립보드에 복사됨';
  } catch (e) { alert('복사 실패: ' + e.message); }
});

// ---- load ----
chrome.storage.session.get(['editImageUrl'], async (v) => {
  const url = v && v.editImageUrl;
  if (!url) { infoEl.textContent = '편집할 이미지가 없습니다. 페이지에서 이미지를 우클릭 → "이미지로 편집 열기"를 사용하세요.'; return; }
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    originalCanvas = document.createElement('canvas');
    originalCanvas.width = bmp.width; originalCanvas.height = bmp.height;
    originalCanvas.getContext('2d').drawImage(bmp, 0, 0);
    baseCanvas = originalCanvas;
    bmp.close();
    undoStack.length = 0; updateUndoBtn();
    render();
    zoomFit();
  } catch (e) {
    infoEl.textContent = '이미지를 불러오지 못했습니다: ' + e.message;
  }
});
