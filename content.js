// Isolated-world content script: player-controls buttons + popups.
// Talks to main.js via postMessage for quality changes.
(function () {
  if (window.__ytExtContent) return;
  window.__ytExtContent = true;

  // ---- force-enable text/image dragging on sites that disable it ----
  // Sites usually block dragging with `user-select: none` CSS or by
  // preventDefault()ing selectstart/dragstart. A capture-phase listener on
  // window runs before page handlers (document/body) and before inline
  // ondragstart attributes, so stopImmediatePropagation() lets the native
  // drag/selection proceed. `!important` CSS beats inline user-select:none.
  let dragEnabled = true;
  const dragStyle = document.createElement('style');
  dragStyle.id = 'ytt-drag';
  dragStyle.textContent = '* { -webkit-user-select: text !important; user-select: text !important; -webkit-touch-callout: default !important; } img { -webkit-user-drag: auto !important; }';
  function setDragEnabled(on) {
    dragEnabled = !!on;
    if (dragEnabled) (document.head || document.documentElement).appendChild(dragStyle);
    else dragStyle.remove();
    chrome.storage?.local?.set({ yttDragEnabled: dragEnabled });
  }
  function allowNativeDrag(e) {
    if (dragEnabled) e.stopImmediatePropagation();
  }
  window.addEventListener('selectstart', allowNativeDrag, true);
  window.addEventListener('dragstart', allowNativeDrag, true);
  chrome.storage?.local?.get(['yttDragEnabled'], (v) => {
    if (v && v.yttDragEnabled === false) dragEnabled = false;
    if (dragEnabled) (document.head || document.documentElement).appendChild(dragStyle);
  });
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'yttSetDragEnabled') { setDragEnabled(msg.enabled); sendResponse({ ok: true, enabled: dragEnabled }); return true; }
    if (msg && msg.type === 'yttGetDragEnabled') { sendResponse({ enabled: dragEnabled }); return true; }
  });

  // ---- page image scan (used by the downloader page, works on every page) ----
  function collectImages() {
    const seen = new Set();
    const out = [];
    const add = (url, w, h) => {
      if (!url || seen.has(url) || out.length >= 1000) return;
      if (/^(data:|blob:|about:)/i.test(url)) return;
      seen.add(url);
      out.push({ url, w: w || 0, h: h || 0 });
    };
    document.querySelectorAll('img').forEach(img => {
      add(img.currentSrc || img.src, img.naturalWidth || img.clientWidth || 0, img.naturalHeight || img.clientHeight || 0);
    });
    document.querySelectorAll('[style*="background-image" i]').forEach(el => {
      const m = /url\(["']?([^"')]+)["']?\)/.exec(el.getAttribute('style') || '');
      if (m && /\.(png|jpe?g|webp|gif|avif|svg)(\?|#|$)/i.test(m[1])) add(m[1], 0, 0);
    });
    return { images: out };
  }
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'yttGetImages') { sendResponse(collectImages()); return true; }
  });

  // ---- F = fullscreen for embedded YouTube / direct <video> on other sites ----
  // YouTube's own F handling only fires when the player (inside a
  // cross-origin iframe) has focus. Pressing F on the host page never
  // reaches the iframe, and the early return below skipped non-YouTube
  // hosts entirely. So handle F here, in capture phase, before any
  // host-page handler: request fullscreen on the <iframe> itself
  // (top-page DOM, so cross-origin is no problem) or on a direct <video>.
  const isYtHost = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname);
  function reqFs(el) {
    try { if (el.requestFullscreen) return Promise.resolve(el.requestFullscreen()); } catch (e) { /* fall through */ }
    try { if (el.webkitRequestFullscreen) return Promise.resolve(el.webkitRequestFullscreen()); } catch (e) { /* ignore */ }
    return Promise.reject(new Error('fullscreen unsupported'));
  }
  function fsKeyOk(e) {
    return (e.key || '').toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat;
  }
  function fsTargetOk(e) {
    const t = e.target;
    return !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
  }
  function isYtIframe(el) {
    return el && el.tagName === 'IFRAME' && /youtube(-nocookie)?\.com\/(embed|v|watch)/.test(el.src || '');
  }
  if (!isYtHost) {
    let lastYtIframe = null;
    // Remember the iframe the user last interacted with, so F hits the
    // right one when several embeds are on the page.
    const markIframe = (e) => { const f = e.target && e.target.closest ? e.target.closest('iframe') : null; if (isYtIframe(f)) lastYtIframe = f; };
    document.addEventListener('pointerdown', markIframe, true);
    document.addEventListener('mouseover', markIframe, true);
    document.addEventListener('focusin', markIframe, true);
    const largestVisible = (els) => {
      const vis = [...els].filter(el => el.offsetWidth > 0 && el.offsetHeight > 0);
      return vis.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null;
    };
    document.addEventListener('keydown', (e) => {
      if (!fsKeyOk(e) || !fsTargetOk(e)) return;
      const iframes = [...document.querySelectorAll('iframe')].filter(isYtIframe);
      const target = (lastYtIframe && document.contains(lastYtIframe) && lastYtIframe.offsetWidth > 0 && lastYtIframe.offsetHeight > 0)
        ? lastYtIframe : largestVisible(iframes) || largestVisible(document.querySelectorAll('video'));
      if (!target) return; // no embed/video here: leave F alone
      e.preventDefault(); e.stopPropagation();
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl && (fsEl === target || target.contains(fsEl) || fsEl.contains(target))) {
        (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        return;
      }
      if (target.tagName === 'IFRAME') {
        try { target.allowFullscreen = true; } catch (err) { /* attribute already set / read-only */ }
      }
      reqFs(target).catch(() => { /* e.g. host page forbids allowfullscreen */ });
    }, true);
  } else if (location.pathname.startsWith('/embed/')) {
    // Inside a YouTube embed iframe: the top-page handler never sees
    // keys once the iframe has focus, so toggle the player here.
    // Capture + stopPropagation suppresses any native double-toggle.
    document.addEventListener('keydown', (e) => {
      if (!fsKeyOk(e) || !fsTargetOk(e)) return;
      const target = document.querySelector('.html5-video-player') || document.querySelector('video');
      if (!target) return;
      e.preventDefault(); e.stopPropagation();
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else reqFs(target).catch(() => {});
    }, true);
  }

  // Everything below is YouTube-only.
  if (!isYtHost) return;

  // Inject the main-world bridge.
  const s = document.createElement('script');
  s.src = chrome.runtime.getURL('main.js');
  s.onload = () => s.remove();
  (document.head || document.documentElement).appendChild(s);

  // ---- main-world bridge ----
  let reqId = 0;
  const pending = new Map();
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.source !== 'yt-ext-resp') return;
    const fn = pending.get(d.id);
    if (fn) { pending.delete(d.id); d.ok ? fn.resolve(d.data) : fn.reject(new Error(d.error || 'failed')); }
  });
  function callMain(action, extra) {
    return new Promise((resolve, reject) => {
      const id = ++reqId;
      pending.set(id, { resolve, reject });
      window.postMessage(Object.assign({ source: 'yt-ext-req', id, action }, extra || {}), '*');
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout')); } }, 5000);
    });
  }

  // ---- state ----
  const SPEEDS = [1, 1.5, 2, 2.5, 3];
  const ROTATIONS = [0, 90, 180, 270];
  let speed = 1, shortsSpeed = 1.5, quality = 'auto', qualityFixed = false, rotation = 0;
  let qualities = [{ label: 'auto', height: 0, text: '자동 (Auto)' }];
  chrome.storage?.local?.get(['ytSpeed', 'ytShortsSpeed', 'ytQuality', 'ytQualityFixed', 'ytRotation'], (v) => {
    if (chrome.runtime.lastError || !v) return;
    speed = v.ytSpeed || 1; quality = v.ytQuality || 'auto';
    // Shorts speed is NOT restored: every Shorts open starts at 1.5x,
    // even if the last session left it at another speed.
    shortsSpeed = 1.5;
    qualityFixed = !!v.ytQualityFixed; rotation = v.ytRotation || 0;
    applyAll(); refreshButtons();
  });
  function save() {
    chrome.storage?.local?.set({ ytSpeed: speed, ytShortsSpeed: shortsSpeed, ytQuality: quality, ytQualityFixed: qualityFixed, ytRotation: rotation });
  }
  function isShorts() { return location.pathname.startsWith('/shorts/'); }
  // Shorts gets its own speed (default 1.5x); regular videos keep ytSpeed.
  function effSpeed() { return isShorts() ? shortsSpeed : speed; }
  function videoEl() {
    // Shorts pages keep a hidden preload <video> before the visible one;
    // always pick the visible (largest) element, never just the first.
    const vs = [...document.querySelectorAll('video')];
    if (!vs.length) return null;
    const vis = vs.filter(v => v.offsetWidth > 0 && v.offsetHeight > 0);
    if (vis.length) return vis.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    return vs.find(v => !v.paused) || vs[0];
  }

  function setSpeed(v) {
    const nv = Math.min(5, Math.max(0.1, Math.round(v * 10) / 10));
    if (isShorts()) shortsSpeed = nv; else speed = nv;
    const el = videoEl(); if (el) el.playbackRate = nv;
    refreshButtons(); save();
  }
  function applySpeed() { const v = videoEl(); if (v) v.playbackRate = effSpeed(); }
  // Shorts always starts at 1.5x on entry (SPA navigation included),
  // regardless of the speed used on the previous Shorts.
  function resetShortsSpeed() {
    if (!isShorts()) return;
    shortsSpeed = 1.5; applySpeed(); refreshButtons();
  }
  // Watch the current <video>'s style attribute directly. When YouTube
  // wipes the inline transform on a fullscreen toggle, MutationObserver
  // callbacks run as microtasks before the next paint, so re-applying
  // here restores rotation without a visible un-rotated flash (unlike
  // setTimeout/fullscreenchange, which paint first).
  let rotObserver = null, rotObservedVideo = null;
  function observeRotation(v) {
    if (!v || rotObservedVideo === v) return;
    if (rotObserver) rotObserver.disconnect();
    rotObservedVideo = v;
    rotObserver = new MutationObserver(() => {
      if (!rotation) return;
      if (!v.style.transform.includes('rotate(' + rotation + 'deg)')) applyRotation();
    });
    rotObserver.observe(v, { attributes: true, attributeFilter: ['style'] });
  }
  function applyRotation() {
    const v = videoEl(); if (!v) return;
    observeRotation(v);
    const side = (rotation === 90 || rotation === 270);
    if (!rotation) {
      v.style.transform = '';
      v.style.transformOrigin = '';
      return;
    }
    // Fit the ROTATED video box inside the player, as large as possible
    // (contain, never cropped). After a 90/270° turn the footprint is
    // vh wide x vw tall, so scale by min(pw/vh, ph/vw) using the video's
    // own layout size (offsetWidth/Height, unaffected by the transform).
    // The old min(pw/ph, ph/pw) assumed the video fills the player; on
    // Shorts the video is only height-fitted (e.g. 607x1080 inside a
    // 1920x1080 fullscreen player), so it shrank the rotated frame to
    // ~1/3 of the screen. With the video's own size, the same formula
    // gives 1.78x there and fills the screen exactly.
    const host = v.closest('.html5-video-player') || v.parentElement;
    const pw = host ? host.clientWidth : 0;
    const ph = host ? host.clientHeight : 0;
    const vw = v.offsetWidth, vh = v.offsetHeight;
    if (side && (!pw || !ph || !vw || !vh)) return; // not laid out yet; watchVideo retries
    const s = side ? Math.min(pw / vh, ph / vw) : 1; // 180° needs no shrink
    v.style.transformOrigin = 'center center';
    v.style.transform = 'rotate(' + rotation + 'deg) scale(' + s + ')';
  }
  // Player resizes (theater mode, window resize) change the swap target.
  let rotResizeT = null;
  window.addEventListener('resize', () => {
    if (!rotation) return;
    clearTimeout(rotResizeT);
    rotResizeT = setTimeout(applyRotation, 150);
  });
  // Toggling fullscreen makes YouTube reset the <video> element's inline
  // styles (and re-layout the player), wiping the rotation transform even
  // when the element itself is reused, so watchVideo never re-applies it.
  // Re-apply once the new layout settles (immediate + delayed retries).
  const onFsChange = () => {
    if (!rotation) return;
    applyRotation(); // synchronous: before the next paint
    setTimeout(applyRotation, 50);  // recompute scale after layout settles
    setTimeout(applyRotation, 250);
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  // Watchdog: if YouTube strips the transform at any other moment
  // (ad break, seek, player re-render), put it back.
  setInterval(() => {
    if (!rotation) return;
    const v = videoEl(); if (!v) return;
    if (!v.style.transform.includes('rotate(' + rotation + 'deg)')) applyRotation();
  }, 500);
  async function applyQuality() {
    try { await callMain('setQuality', { quality }); } catch (e) { console.warn('[yt-tools] quality failed', e); }
  }
  function applyAll() { applySpeed(); applyRotation(); if (quality !== 'auto') applyQuality(); }
  // Single entry point for every rotation change (Q key + popup).
  // On Shorts, a sideways turn (90/270) only fills the narrow reel column
  // in place, so enter fullscreen first; onFsChange then re-fits the
  // rotated frame to the screen once the new layout settles.
  function setRotation(d) {
    rotation = ((d % 360) + 360) % 360;
    applyRotation(); refreshButtons(); save();
    if (isShorts() && (rotation === 90 || rotation === 270)
        && !(document.fullscreenElement || document.webkitFullscreenElement)) {
      const target = document.querySelector('#shorts-player') || videoEl();
      if (target) reqFs(target).catch(() => { /* stay in-place if denied */ });
    }
  }

  // Re-apply fixed quality while watching (YouTube resets it on ad / seek sometimes).
  setInterval(() => { if (qualityFixed && quality !== 'auto' && videoEl()) applyQuality(); }, 3000);

  // ---- shortcuts ----
  // a: -0.1x   d: +0.1x   s: toggle 1x<->2x   g: +3s   z: -5s   x: +5s   q: rotate +90°
  function seek(delta) {
    const v = videoEl();
    if (v) v.currentTime = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + delta));
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const k = (e.key || '').toLowerCase();
    if (k === ' ') {
      // Shorts only: Space toggles play/pause instead of scrolling the
      // feed. Skip when a real button/link has focus (native Space
      // activation) and on key repeat (holding Space would flicker).
      if (isShorts() && !e.repeat && !(t && (t.tagName === 'BUTTON' || t.tagName === 'A' || t.getAttribute?.('role') === 'button'))) {
        e.preventDefault(); e.stopPropagation();
        const v = videoEl();
        if (v) v.paused ? v.play().catch(() => {}) : v.pause();
      }
      return;
    }
    if (k === 'a') { e.preventDefault(); e.stopPropagation(); setSpeed(effSpeed() - 0.1); }
    else if (k === 'd') { e.preventDefault(); e.stopPropagation(); setSpeed(effSpeed() + 0.1); }
    else if (k === 's') { e.preventDefault(); e.stopPropagation(); setSpeed(Math.abs(effSpeed() - 1) < 0.001 ? (isShorts() ? 1.5 : 2) : 1); }
    else if (k === 'g') { e.preventDefault(); e.stopPropagation(); seek(3); }
    else if (k === 'z') { e.preventDefault(); e.stopPropagation(); seek(-5); }
    else if (k === 'x') { e.preventDefault(); e.stopPropagation(); seek(5); }
    else if (k === 'q') { e.preventDefault(); e.stopPropagation(); setRotation(rotation + 90); }
    else if (k === 'f' && isShorts()) {
      // Shorts has no native F handling, so toggle #shorts-player
      // fullscreen here (also the way out after Q auto-enters it).
      e.preventDefault(); e.stopPropagation();
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else {
        const target = document.querySelector('#shorts-player') || videoEl();
        if (target) reqFs(target).catch(() => {});
      }
    }
  }, true);

  // ---- player-controls buttons + popups ----
  let popup = null, popupKind = null;

  function fmtSpeed(v) { return (Math.round(v * 100) / 100).toString().replace(/\.0$/, '') + '×'; }
  function qualityText() {
    const q = qualities.find(q => q.label === quality);
    return q ? q.text : '자동 (Auto)';
  }

  function refreshButtons() {
    document.querySelectorAll('.ytt-btn').forEach(b => {
      if (b.dataset.kind === 'speed') b.innerHTML = '⚡ <span>' + fmtSpeed(effSpeed()) + '</span>';
      if (b.dataset.kind === 'quality') b.innerHTML = '📺 <span>' + qualityText() + '</span>';
      if (b.dataset.kind === 'rotation') b.innerHTML = '🔄 <span>' + (rotation ? rotation + '°' : '0°') + '</span>';
    });
    if (popup) renderPopup(popupKind);
  }

  function ensureControls() {
    try {
      const bar = document.querySelector('.ytp-right-controls');
      if (!bar || bar.querySelector('.ytt-btn')) return;
      const mk = (kind, title) => {
        const b = document.createElement('button');
        b.className = 'ytt-btn ytp-button';
        b.dataset.kind = kind;
        b.title = title;
        b.addEventListener('click', (e) => { e.stopPropagation(); togglePopup(kind, b); });
        return b;
      };
      const speedBtn = mk('speed', '배속 (A: -0.1, D: +0.1, S: 1×)');
      const qualityBtn = mk('quality', '해상도');
      const rotBtn = mk('rotation', '회전 (Q: 시계방향 90°)');
      const anchor = bar.querySelector('.ytp-settings-button');
      // Insert into the anchor's real parent, and never throw if the
      // controls re-render mid-flight: fall back to appending.
      const parent = (anchor && anchor.parentElement && anchor.parentElement.contains(anchor))
        ? anchor.parentElement : bar;
      const ref = parent.contains(anchor) ? anchor : null;
      // Element.before() never throws NotFoundError: if the anchor was
      // re-rendered away mid-flight it is simply a no-op.
      for (const b of [speedBtn, qualityBtn, rotBtn]) {
        try {
          if (ref && ref.parentNode === parent) ref.before(b);
          else parent.appendChild(b);
        } catch (e) { try { parent.appendChild(b); } catch (e2) { /* give up quietly */ } }
      }
      refreshButtons();
    } catch (e) { console.warn('[yt-tools] ensureControls failed', e); }
  }

  function closePopup() {
    if (popup) { popup.remove(); popup = null; popupKind = null; }
  }

  function togglePopup(kind, btn) {
    const wasOpen = popupKind === kind;
    // Always drop any existing popup first (including other kinds);
    // otherwise the old one stays orphaned in the DOM forever.
    closePopup();
    if (wasOpen) return;
    const player = document.querySelector('.html5-video-player') || document.body;
    popup = document.createElement('div');
    popup.className = 'ytt-popup';
    popupKind = kind;
    player.appendChild(popup);
    // Position above the clicked button, inside the player.
    const pr = player.getBoundingClientRect(), br = btn.getBoundingClientRect();
    popup.style.left = Math.max(4, br.left - pr.left) + 'px';
    popup.style.bottom = (pr.bottom - br.top + 8) + 'px';
    renderPopup(kind);
  }

  function popupItem(label, active, onClick, hint) {
    const d = document.createElement('div');
    d.className = 'ytt-item' + (active ? ' active' : '');
    d.innerHTML = '<span>' + label + (hint ? ' <em>' + hint + '</em>' : '') + '</span>' +
      '<span class="ytt-check">' + (active ? '✓' : '') + '</span>';
    d.addEventListener('click', () => { onClick(); closePopup(); });
    return d;
  }

  function renderPopup(kind) {
    if (!popup) return;
    popup.innerHTML = '';
    if (kind === 'speed') {
      for (const v of SPEEDS) popup.appendChild(popupItem(fmtSpeed(v), Math.abs(effSpeed() - v) < 0.001, () => setSpeed(v)));
      popup.appendChild(popupItem('현재 ' + fmtSpeed(effSpeed()), false, () => {}, 'A: -0.1 / D: +0.1'));
    } else if (kind === 'quality') {
      for (const q of qualities) {
        popup.appendChild(popupItem(q.text, q.label === quality, () => { quality = q.label; applyQuality(); refreshButtons(); save(); }));
      }
      popup.appendChild(popupItem('🔒 고정', qualityFixed, () => { qualityFixed = !qualityFixed; refreshButtons(); save(); }));
    } else if (kind === 'rotation') {
      for (const d of ROTATIONS) {
        popup.appendChild(popupItem(d + '°', d === rotation, () => setRotation(d)));
      }
    }
  }

  // Close on any outside press. Capture phase: YouTube's player stops
  // propagation on its own mousedown handlers, so a bubble-phase listener
  // on document never sees clicks inside the player.
  function onOutsidePress(e) {
    if (!popup) return;
    if (!e.target.closest('.ytt-popup') && !e.target.closest('.ytt-btn')) {
      closePopup();
      // Belt and suspenders: never leave a stray popup behind.
      document.querySelectorAll('.ytt-popup').forEach(el => el.remove());
    }
  }
  window.addEventListener('mousedown', onOutsidePress, true);
  window.addEventListener('pointerdown', onOutsidePress, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopup(); });

  // ---- force YouTube's own "특수효과" setting OFF, always ----
  // It's a menuitemcheckbox in YouTube's settings (gear) menu with no public
  // API, so watch the DOM: whenever it shows checked, click it back off.
  let fxGuard = false;
  function forceSpecialEffectsOff() {
    const item = document.querySelector('.ytp-menuitem[aria-label="특수효과"]');
    if (!item || item.getAttribute('aria-checked') !== 'true' || fxGuard) return;
    fxGuard = true;
    try { item.click(); } catch (e) { /* ignore */ }
    setTimeout(() => { fxGuard = false; }, 300);
  }
  new MutationObserver(forceSpecialEffectsOff).observe(
    document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-checked'] });
  forceSpecialEffectsOff();

  // ---- quality list ----
  let infoRetry = null;
  async function refreshInfo() {
    try {
      const info = await callMain('getInfo');
      if (infoRetry) { clearInterval(infoRetry); infoRetry = null; }
      if (info.qualities && info.qualities.length) { qualities = info.qualities; refreshButtons(); }
    } catch (e) {
      if (!infoRetry) {
        let tries = 0;
        infoRetry = setInterval(() => {
          if (++tries > 15) { clearInterval(infoRetry); infoRetry = null; return; }
          callMain('getInfo').then((info) => {
            clearInterval(infoRetry); infoRetry = null;
            if (info.qualities && info.qualities.length) { qualities = info.qualities; refreshButtons(); }
          }).catch(() => {});
        }, 1000);
      }
    }
  }

  // ---- Shorts: always-visible playback controls ----
  // The bottom control bar (.player-controls: scrubber + play/pause /
  // volume / fullscreen) is faded to opacity:0 by YouTube whenever the
  // mouse leaves the video. Force it visible with !important CSS (beats
  // the inline opacity YouTube sets). Re-checked on the badge interval
  // so watch -> Shorts SPA navigation picks it up too.
  function ensureShortsControlsStyle() {
    if (!location.pathname.startsWith('/shorts/')) return;
    if (document.getElementById('ytt-shorts-controls-always')) return;
    const st = document.createElement('style');
    st.id = 'ytt-shorts-controls-always';
    st.textContent =
      'ytd-reel-video-renderer .player-controls, ' +
      'ytd-shorts-player-controls .player-controls { ' +
      'opacity: 1 !important; visibility: visible !important; pointer-events: auto !important; } ' +
      'ytd-reel-video-renderer #scrubber { opacity: 1 !important; visibility: visible !important; }';
    (document.head || document.documentElement).appendChild(st);
  }
  ensureShortsControlsStyle();

  // ---- Shorts: double-click = fullscreen toggle ----
  // Capture phase so YouTube's own dblclick (like/heart burst) does not
  // fire. Skip when the double-click lands on a real button/link.
  document.addEventListener('dblclick', (e) => {
    if (!location.pathname.startsWith('/shorts/')) return;
    if (e.target.closest && e.target.closest('button, a, input, [role="button"]')) return;
    if (!e.target.closest || !e.target.closest('#shorts-player, ytd-reel-video-renderer')) return;
    e.preventDefault(); e.stopPropagation();
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      // Fullscreen #shorts-player itself: YouTube sizes the <video>
      // inline for this element, so it paints correctly. The native
      // control bar lives outside it, so buildShortsFsBar() draws a
      // replacement bar inside the fullscreen element.
      const target = document.querySelector('#shorts-player') || document.querySelector('video');
      if (target) reqFs(target).catch(() => {});
    }
  }, true);

  // ---- Shorts: replacement control bar while #shorts-player is fullscreen ----
  // .player-controls / #scrubber are outside #shorts-player, so they are
  // hidden behind the fullscreen video. Draw our own bottom bar inside
  // the fullscreen element: play/pause, seekable progress, time, exit.
  let shortsFsBar = null, shortsFsTimer = null;
  function fmtShortsTime(s) {
    if (!isFinite(s)) return '0:00';
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return m + ':' + String(sec).padStart(2, '0');
  }
  function updateShortsFsBar() {
    if (!shortsFsBar || !document.contains(shortsFsBar)) return;
    // Re-assert visibility every tick: in fullscreen YouTube hides the
    // controls after idle and some fullscreen CSS/JS can fade arbitrary
    // player children; the bar must stay visible (and hit-testable)
    // whenever the mouse is over the player.
    shortsFsBar.style.setProperty('opacity', '1', 'important');
    shortsFsBar.style.setProperty('visibility', 'visible', 'important');
    shortsFsBar.style.setProperty('pointer-events', 'auto', 'important');
    const v = shortsFsBar._video; if (!v) return;
    const fill = shortsFsBar.querySelector('.ytt-fs-fill');
    const time = shortsFsBar.querySelector('.ytt-fs-time');
    const playBtn = shortsFsBar.querySelector('.ytt-fs-play');
    if (v.duration > 0) fill.style.width = (v.currentTime / v.duration * 100) + '%';
    time.textContent = fmtShortsTime(v.currentTime) + ' / ' + fmtShortsTime(v.duration);
    playBtn.textContent = v.paused ? '▶' : '⏸';
  }
  function buildShortsFsBar() {
    const host = document.querySelector('#shorts-player'); if (!host) return;
    const v = host.querySelector('video'); if (!v) return;
    if (shortsFsBar && document.contains(shortsFsBar) && shortsFsBar._video === v) return;
    if (shortsFsBar) shortsFsBar.remove();
    const bar = document.createElement('div');
    bar.id = 'ytt-shorts-fs-bar';
    Object.assign(bar.style, {
      position: 'absolute', left: '0', right: '0', bottom: '0', zIndex: '2147483647',
      display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 16px 10px',
      background: 'linear-gradient(to top, rgba(0,0,0,.75), rgba(0,0,0,0))',
      color: '#fff', font: '14px/1.4 system-ui, sans-serif', cursor: 'default',
    });
    // Inline !important beats any YouTube stylesheet rule (including its
    // own !important hide-controls rules) that would fade the bar away.
    bar.style.setProperty('opacity', '1', 'important');
    bar.style.setProperty('visibility', 'visible', 'important');
    bar.style.setProperty('pointer-events', 'auto', 'important');
    bar.innerHTML =
      '<button class="ytt-fs-play" style="background:none;border:0;color:#fff;font-size:18px;cursor:pointer;padding:4px 6px">▶</button>' +
      '<div class="ytt-fs-track" style="flex:1;height:14px;display:flex;align-items:center;cursor:pointer">' +
      '<div style="width:100%;height:4px;background:rgba(255,255,255,.35);border-radius:2px;overflow:hidden">' +
      '<div class="ytt-fs-fill" style="height:100%;width:0;background:#f00"></div></div></div>' +
      '<span class="ytt-fs-time" style="white-space:nowrap"></span>' +
      '<button class="ytt-fs-exit" style="background:none;border:0;color:#fff;font-size:18px;cursor:pointer;padding:4px 6px">⛶</button>';
    bar._video = v;
    bar.querySelector('.ytt-fs-play').addEventListener('click', (e) => {
      e.stopPropagation();
      v.paused ? v.play().catch(() => {}) : v.pause();
    });
    bar.querySelector('.ytt-fs-track').addEventListener('click', (e) => {
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      if (v.duration > 0) v.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * v.duration;
    });
    bar.querySelector('.ytt-fs-exit').addEventListener('click', (e) => {
      e.stopPropagation();
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    });
    host.appendChild(bar);
    shortsFsBar = bar;
    updateShortsFsBar();
  }
  function teardownShortsFsBar() {
    if (shortsFsTimer) { clearInterval(shortsFsTimer); shortsFsTimer = null; }
    if (shortsFsBar) { shortsFsBar.remove(); shortsFsBar = null; }
  }
  function onShortsFsChange() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.id === 'shorts-player') {
      buildShortsFsBar();
      if (!shortsFsTimer) shortsFsTimer = setInterval(updateShortsFsBar, 250);
    } else teardownShortsFsBar();
  }
  document.addEventListener('fullscreenchange', onShortsFsChange);
  document.addEventListener('webkitfullscreenchange', onShortsFsChange);
  // Bring the bar straight back the moment the mouse moves, instead of
  // waiting for the next 250ms update tick.
  document.addEventListener('mousemove', () => {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.id === 'shorts-player' && shortsFsBar && document.contains(shortsFsBar)) {
      shortsFsBar.style.setProperty('opacity', '1', 'important');
      shortsFsBar.style.setProperty('visibility', 'visible', 'important');
      shortsFsBar.style.setProperty('pointer-events', 'auto', 'important');
    }
  }, true);

  // ---- Shorts: small current-speed badge at the bottom of the player ----
  // The Shorts player has no right-controls bar, so show the live
  // playbackRate as a tiny pill inside #shorts-player instead.
  let shortsBadge = null, shortsBadgeHost = null;
  function updateShortsBadge() {
    if (!location.pathname.startsWith('/shorts/')) {
      if (shortsBadge) { shortsBadge.remove(); shortsBadge = null; shortsBadgeHost = null; }
      return;
    }
    const host = document.querySelector('#shorts-player');
    if (!host) return;
    if (!shortsBadge || shortsBadgeHost !== host) {
      if (shortsBadge) shortsBadge.remove();
      shortsBadge = document.createElement('div');
      shortsBadge.id = 'ytt-shorts-speed';
      Object.assign(shortsBadge.style, {
        position: 'absolute', left: '10px', bottom: '10px', zIndex: '1000',
        padding: '3px 9px', fontSize: '12px', fontWeight: '600', lineHeight: '1.4',
        borderRadius: '999px', background: 'rgba(0,0,0,.55)', color: '#fff',
        pointerEvents: 'none', fontFamily: 'Roboto, Arial, sans-serif',
      });
      host.appendChild(shortsBadge);
      shortsBadgeHost = host;
    }
    const v = videoEl();
    if (v) {
      const text = '⚡ ' + fmtSpeed(v.playbackRate);
      if (shortsBadge.textContent !== text) shortsBadge.textContent = text;
    }
  }
  setInterval(() => {
    ensureShortsControlsStyle(); updateShortsBadge();
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.id === 'shorts-player' && (!shortsFsBar || !document.contains(shortsFsBar) || shortsFsBar._video !== fsEl.querySelector('video'))) buildShortsFsBar();
  }, 500);

  // ---- video lifecycle (SPA navigation replaces the <video> element) ----
  let lastVideo = null;
  function watchVideo() {
    ensureControls();
    const v = videoEl();
    if (v && v !== lastVideo) {
      lastVideo = v;
      applySpeed(); applyRotation();
      if (quality !== 'auto') applyQuality();
      refreshInfo();
    }
  }
  new MutationObserver(watchVideo).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', () => { lastVideo = null; resetShortsSpeed(); watchVideo(); });
  window.addEventListener('load', () => { resetShortsSpeed(); watchVideo(); });
  if (document.readyState === 'complete') watchVideo();
  else { const t = setInterval(() => { if (videoEl()) { watchVideo(); clearInterval(t); } }, 500); }
})();
