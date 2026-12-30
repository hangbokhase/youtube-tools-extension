'use strict';
// Full-page image downloader (REVISION-style): grid + filters + select +
// individual / ZIP download + format conversion + viewer.

const $ = (id) => document.getElementById(id);
const gridEl = $('grid'), statusEl = $('status'), sourceLine = $('sourceLine');

const DEFAULTS = { minW: 0, minH: 0, formats: ['jpg', 'png', 'webp', 'gif', 'avif', 'svg', 'other'], sort: 'order', dedupe: 'all', convert: 'none', quality: 90 };
let settings = { ...DEFAULTS };
let allImages = [];          // from the source page, in page order
let filtered = [];           // after filters
const selected = new Set();  // URLs
let sourceHostname = '';

function formatOf(url) {
  const m = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url);
  if (!m) return 'other';
  const ext = m[1].toLowerCase();
  if (ext === 'jpeg') return 'jpg';
  if (['jpg', 'png', 'webp', 'gif', 'avif', 'svg'].includes(ext)) return ext;
  return 'other';
}

function fileName(url, idx) {
  try {
    let name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    if (!name || !/\.[a-z0-9]{2,5}$/i.test(name)) name = 'image_' + (idx + 1) + '.jpg';
    return name.replace(/[\\/:*?"<>|]/g, '_');
  } catch (e) { return 'image_' + (idx + 1) + '.jpg'; }
}

function uniqueNames(list) {
  const used = new Map();
  return list.map((img, i) => {
    let name = fileName(img.url, i);
    if (settings.convert !== 'none' && formatOf(img.url) !== settings.convert) {
      name = name.replace(/\.[a-z0-9]{2,5}$/i, '.' + settings.convert);
    }
    const n = used.get(name) || 0;
    used.set(name, n + 1);
    if (n) name = name.replace(/(\.[a-z0-9]{2,5})$/i, '_' + (n + 1) + '$1');
    return name;
  });
}

function applyFilters() {
  let list = allImages.filter(img =>
    (img.w === 0 || img.w >= settings.minW) &&
    (img.h === 0 || img.h >= settings.minH) &&
    settings.formats.includes(formatOf(img.url)));
  if (settings.dedupe === 'highest') {
    // Same path, different query params (e.g. ?w=320 vs ?w=1280): keep the largest.
    const byPath = new Map();
    for (const img of list) {
      let key;
      try { key = new URL(img.url).pathname; } catch (e) { key = img.url; }
      const prev = byPath.get(key);
      if (!prev || (img.w * img.h) > (prev.w * prev.h)) byPath.set(key, img);
    }
    list = [...byPath.values()];
  }
  if (settings.sort === 'area') list.sort((a, b) => (b.w * b.h) - (a.w * a.h));
  else if (settings.sort === 'width') list.sort((a, b) => b.w - a.w);
  else if (settings.sort === 'height') list.sort((a, b) => b.h - a.h);
  return list;
}

function render() {
  filtered = applyFilters();
  gridEl.textContent = '';
  $('empty').hidden = filtered.length > 0;
  statusEl.textContent = '전체 ' + allImages.length + '개 중 ' + filtered.length + '개 표시 · 선택 ' + selected.size + '개';
  $('downloadSelected').disabled = selected.size === 0;
  $('downloadZip').disabled = selected.size === 0;
  const frag = document.createDocumentFragment();
  filtered.forEach((img) => {
    const card = document.createElement('div');
    card.className = 'card' + (selected.has(img.url) ? ' selected' : '');
    const thumb = document.createElement('button');
    thumb.className = 'thumb';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = selected.has(img.url);
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      cb.checked ? selected.add(img.url) : selected.delete(img.url);
      card.classList.toggle('selected', cb.checked);
      renderStatusOnly();
    });
    const t = document.createElement('img');
    t.src = img.url; t.loading = 'lazy'; t.alt = '';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = formatOf(img.url).toUpperCase();
    thumb.appendChild(cb); thumb.appendChild(t); thumb.appendChild(badge);
    thumb.addEventListener('click', () => openViewer(img.url));
    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('div');
    name.className = 'name'; name.textContent = fileName(img.url, allImages.indexOf(img));
    name.title = img.url;
    const dim = document.createElement('div');
    dim.className = 'dim';
    dim.textContent = (img.w && img.h) ? img.w + ' × ' + img.h + ' px' : '크기 정보 없음';
    info.appendChild(name); info.appendChild(dim);
    card.appendChild(thumb); card.appendChild(info);
    frag.appendChild(card);
  });
  gridEl.appendChild(frag);
}

function renderStatusOnly() {
  statusEl.textContent = '전체 ' + allImages.length + '개 중 ' + filtered.length + '개 표시 · 선택 ' + selected.size + '개';
  $('downloadSelected').disabled = selected.size === 0;
  $('downloadZip').disabled = selected.size === 0;
}

function saveSettings() {
  chrome.storage.local.set({ dlSettings: settings });
}

function bindSettings() {
  const bindNumber = (numId, rangeId, key) => {
    const num = $(numId), range = $(rangeId);
    num.value = settings[key]; range.value = settings[key];
    const apply = (v) => {
      v = Math.max(0, Math.min(10000, parseInt(v, 10) || 0));
      settings[key] = v; num.value = v; range.value = Math.min(2000, v);
      saveSettings(); render();
    };
    num.addEventListener('change', () => apply(num.value));
    range.addEventListener('input', () => apply(range.value));
  };
  bindNumber('minW', 'minWRange', 'minW');
  bindNumber('minH', 'minHRange', 'minH');
  document.querySelectorAll('.fmt').forEach(cb => {
    cb.checked = settings.formats.includes(cb.value);
    cb.addEventListener('change', () => {
      settings.formats = [...document.querySelectorAll('.fmt:checked')].map(c => c.value);
      saveSettings(); render();
    });
  });
  $('sort').value = settings.sort;
  $('sort').addEventListener('change', () => { settings.sort = $('sort').value; saveSettings(); render(); });
  $('dedupe').value = settings.dedupe;
  $('dedupe').addEventListener('change', () => { settings.dedupe = $('dedupe').value; saveSettings(); render(); });
  $('convert').value = settings.convert;
  $('convert').addEventListener('change', () => { settings.convert = $('convert').value; saveSettings(); });
  $('quality').value = settings.quality;
  $('quality').addEventListener('change', () => {
    settings.quality = Math.max(10, Math.min(100, parseInt($('quality').value, 10) || 90));
    saveSettings();
  });
}

function selectedList() {
  return filtered.filter(img => selected.has(img.url));
}

async function fetchBlob(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.blob();
}

async function convertBlob(blob, target, quality) {
  if (target === 'none' || blob.type === 'image/' + target) return blob;
  if (blob.type === 'image/svg+xml') return blob; // canvas rasterization of SVG is unreliable
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  const mime = target === 'png' ? 'image/png' : 'image/jpeg';
  return await new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('convert failed')), mime, quality / 100));
}

function downloadBlob(blob, filename) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    chrome.downloads.download({ url, filename, saveAs: false }, (id) => {
      if (chrome.runtime.lastError) console.warn('[dl] download failed', chrome.runtime.lastError);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve();
    });
  });
}

async function downloadOne(img, name) {
  try {
    let blob = await fetchBlob(img.url);
    if (settings.convert !== 'none') {
      try { blob = await convertBlob(blob, settings.convert, settings.quality); } catch (e) { /* keep original */ }
    }
    const folder = sourceHostname ? 'YouTubeTools/' + sourceHostname + '/' : 'YouTubeTools/';
    await downloadBlob(blob, folder + name);
  } catch (e) {
    // Fall back to a direct download of the original URL.
    await new Promise((res) => chrome.downloads.download(
      { url: img.url, filename: 'YouTubeTools/' + name, saveAs: false }, () => res()));
  }
}

$('downloadSelected').addEventListener('click', async () => {
  const list = selectedList();
  if (!list.length) return;
  const names = uniqueNames(list);
  $('downloadSelected').disabled = true;
  for (let i = 0; i < list.length; i++) {
    statusEl.textContent = '다운로드 중… ' + (i + 1) + '/' + list.length;
    await downloadOne(list[i], names[i]);
  }
  statusEl.textContent = list.length + '개 다운로드 완료';
  $('downloadSelected').disabled = false;
});

$('selectAll').addEventListener('click', () => { filtered.forEach(i => selected.add(i.url)); render(); });
$('selectNone').addEventListener('click', () => { selected.clear(); render(); });

// ---- minimal ZIP writer (STORE, no compression) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosDateTime() {
  const d = new Date();
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31);
  const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, date };
}
function buildZip(entries) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime();
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true); // UTF-8 flag
    lh.setUint16(8, 0, true); // STORE
    lh.setUint16(10, time, true); lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, e.data.length, true); lh.setUint32(22, e.data.length, true);
    lh.setUint16(26, nameBytes.length, true); lh.setUint16(28, 0, true);
    chunks.push(new Uint8Array(lh.buffer), nameBytes, e.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, e.data.length, true); ch.setUint32(24, e.data.length, true);
    ch.setUint16(28, nameBytes.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameBytes);
    offset += 30 + nameBytes.length + e.data.length;
  }
  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) { chunks.push(c); cdSize += c.length; }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, central.length / 2, true); end.setUint16(10, central.length / 2, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, cdStart, true);
  chunks.push(new Uint8Array(end.buffer));
  return new Blob(chunks, { type: 'application/zip' });
}

$('downloadZip').addEventListener('click', async () => {
  const list = selectedList();
  if (!list.length) return;
  const names = uniqueNames(list);
  $('downloadZip').disabled = true;
  const entries = [];
  for (let i = 0; i < list.length; i++) {
    statusEl.textContent = 'ZIP 준비 중… ' + (i + 1) + '/' + list.length;
    try {
      let blob = await fetchBlob(list[i].url);
      if (settings.convert !== 'none') {
        try { blob = await convertBlob(blob, settings.convert, settings.quality); } catch (e) { /* keep original */ }
      }
      entries.push({ name: names[i], data: new Uint8Array(await blob.arrayBuffer()) });
    } catch (e) { console.warn('[dl] zip skip', list[i].url, e); }
  }
  if (!entries.length) { statusEl.textContent = 'ZIP에 넣을 이미지가 없습니다.'; $('downloadZip').disabled = false; return; }
  const zipName = (sourceHostname ? sourceHostname.replace(/[^a-z0-9.-]/gi, '_') + '_' : '') +
    'images_' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.zip';
  await downloadBlob(buildZip(entries), 'YouTubeTools/' + zipName);
  statusEl.textContent = 'ZIP 다운로드 완료 (' + entries.length + '개)';
  $('downloadZip').disabled = false;
});

// ---- viewer ----
let viewerIndex = 0, zoom = 1;
function openViewer(url) {
  viewerIndex = filtered.findIndex(i => i.url === url);
  zoom = 1;
  $('viewer').hidden = false;
  showViewer();
}
function showViewer() {
  const img = filtered[viewerIndex];
  if (!img) { $('viewer').hidden = true; return; }
  const el = $('viewerImg');
  el.src = img.url;
  el.style.width = zoom === 1 ? '' : 'auto';
  el.style.height = zoom === 1 ? '' : 'auto';
  el.style.transform = zoom === 1 ? '' : 'scale(' + zoom + ')';
  el.style.maxWidth = zoom === 1 ? '100%' : 'none';
  el.style.maxHeight = zoom === 1 ? '100%' : 'none';
  $('viewerInfo').textContent = fileName(img.url, allImages.indexOf(img)) + (img.w && img.h ? ' · ' + img.w + ' × ' + img.h : '') + ' · ' + (viewerIndex + 1) + '/' + filtered.length;
}
$('viewerClose').addEventListener('click', () => { $('viewer').hidden = true; $('viewerImg').src = ''; });
$('viewerPrev').addEventListener('click', () => { viewerIndex = (viewerIndex - 1 + filtered.length) % filtered.length; showViewer(); });
$('viewerNext').addEventListener('click', () => { viewerIndex = (viewerIndex + 1) % filtered.length; showViewer(); });
$('zoomIn').addEventListener('click', () => { zoom = Math.min(5, zoom * 1.25); showViewer(); });
$('zoomOut').addEventListener('click', () => { zoom = Math.max(0.2, zoom / 1.25); showViewer(); });
$('zoomReset').addEventListener('click', () => { zoom = 1; showViewer(); });
$('copyImage').addEventListener('click', async () => {
  const img = filtered[viewerIndex];
  if (!img) return;
  try {
    const blob = await fetchBlob(img.url);
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
    statusEl.textContent = '클립보드에 복사됨';
  } catch (e) { statusEl.textContent = '복사 실패: ' + (e.message || e); }
});
document.addEventListener('keydown', (e) => {
  if ($('viewer').hidden) return;
  if (e.key === 'Escape') $('viewerClose').click();
  else if (e.key === 'ArrowLeft') $('viewerPrev').click();
  else if (e.key === 'ArrowRight') $('viewerNext').click();
});

// ---- load / scan ----
async function scan() {
  statusEl.textContent = '페이지 이미지를 찾는 중…';
  let tabId = null;
  try { tabId = (await chrome.storage.session.get('dlSourceTabId')).dlSourceTabId; } catch (e) { /* ignore */ }
  if (tabId == null) {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tabs[0] && tabs[0].id;
  }
  if (tabId == null) { sourceLine.textContent = '출처 탭을 찾을 수 없습니다.'; return; }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) { sourceLine.textContent = '출처 탭을 찾을 수 없습니다.'; return; }
  sourceLine.textContent = '출처: ' + (tab.url || '');
  try { sourceHostname = new URL(tab.url).hostname; } catch (e) { sourceHostname = ''; }
  chrome.tabs.sendMessage(tabId, { type: 'yttGetImages' }, (resp) => {
    if (chrome.runtime.lastError || !resp || !Array.isArray(resp.images)) {
      sourceLine.textContent = '페이지에 연결할 수 없습니다. 출처 탭을 새로고침한 뒤 다시 스캔하세요.';
      return;
    }
    allImages = resp.images;
    selected.clear();
    render();
  });
}
$('rescan').addEventListener('click', scan);

// Drag-enable toggle (applies to the source tab).
async function currentSourceTabId() {
  try {
    const v = await chrome.storage.session.get('dlSourceTabId');
    if (v.dlSourceTabId != null) return v.dlSourceTabId;
  } catch (e) { /* ignore */ }
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] && tabs[0].id;
}
async function refreshDragToggle() {
  const btn = $('dragToggle');
  const tabId = await currentSourceTabId();
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { type: 'yttGetDragEnabled' }, (resp) => {
    if (chrome.runtime.lastError || !resp) return;
    btn.textContent = '드래그 허용: ' + (resp.enabled ? '켜짐' : '꺼짐');
  });
}
$('dragToggle').addEventListener('click', async () => {
  const tabId = await currentSourceTabId();
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { type: 'yttSetDragEnabled', enabled: $('dragToggle').textContent.includes('꺼짐') }, (resp) => {
    if (chrome.runtime.lastError || !resp) return;
    $('dragToggle').textContent = '드래그 허용: ' + (resp.enabled ? '켜짐' : '꺼짐');
  });
});
refreshDragToggle();

chrome.storage.local.get(['dlSettings'], (v) => {
  if (v && v.dlSettings) settings = { ...DEFAULTS, ...v.dlSettings };
  bindSettings();
  scan();
});
