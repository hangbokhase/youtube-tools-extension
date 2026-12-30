// Runs in the page's MAIN world (injected by content.js).
// Bridges requests from the isolated content script to the YouTube player API,
// which is only accessible from the main world.
(function () {
  if (window.__ytExtMain) return;
  window.__ytExtMain = true;

  function reply(id, ok, data, error) {
    window.postMessage({ source: 'yt-ext-resp', id, ok, data, error }, '*');
  }

  function qualityLabel(height) {
    if (!height) return 'auto';
    if (height >= 4320) return 'hd4320';
    if (height >= 2160) return 'hd2160';
    if (height >= 1440) return 'hd1440';
    if (height >= 1080) return 'hd1080';
    if (height >= 720) return 'hd720';
    if (height >= 480) return 'large';
    if (height >= 360) return 'medium';
    if (height >= 240) return 'small';
    return 'tiny';
  }

  function extractFromDom() {
    // Fallback: ytInitialPlayerResponse sometimes isn't a global yet.
    // It's embedded in a <script> tag in the page HTML.
    for (const el of document.querySelectorAll('script')) {
      const t = el.textContent || '';
      const marker = 'ytInitialPlayerResponse = ';
      const i = t.indexOf(marker);
      if (i < 0) continue;
      let depth = 0, inStr = false, esc = false;
      for (let j = i + marker.length; j < t.length; j++) {
        const ch = t[j];
        if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; }
        else if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) { try { return JSON.parse(t.slice(i + marker.length, j + 1)); } catch (e) { break; } } }
      }
    }
    return null;
  }

  // Popup shows only 720p and up. 1440p / 4K / 8K are always offered,
  // even if this video's player hasn't reported them yet.
  function normalizeQualities(qualities) {
    const list = qualities.filter(q => q.label === 'auto' || q.height >= 720);
    const presets = [
      { label: 'hd4320', height: 4320, text: '8K' },
      { label: 'hd2160', height: 2160, text: '4K' },
      { label: 'hd1440', height: 1440, text: '1440p' },
    ];
    for (const p of presets) {
      const existing = list.find(q => q.label === p.label);
      if (existing) existing.text = p.text; else list.push(p);
    }
    list.sort((a, b) => b.height - a.height);
    // Auto first, then descending height.
    return [list.find(q => q.label === 'auto') || { label: 'auto', height: 0, text: '자동 (Auto)' }]
      .concat(list.filter(q => q.label !== 'auto'));
  }

  function getInfo() {
    // Preferred source: the player's own quality levels. Modern YouTube
    // (SABR) no longer puts direct URLs in ytInitialPlayerResponse, so
    // filtering formats by `url` yields an empty list and only "auto".
    const player = document.getElementById('movie_player');
    if (player && typeof player.getAvailableQualityLevels === 'function') {
      const heightOf = { hd4320: 4320, hd2160: 2160, hd1440: 1440, hd1080: 1080, hd720: 720, large: 480, medium: 360, small: 240, tiny: 144, auto: 0 };
      const qualities = player.getAvailableQualityLevels()
        .filter(l => l in heightOf)
        .sort((a, b) => heightOf[b] - heightOf[a])
        .map(l => ({ label: l, height: heightOf[l], text: l === 'auto' ? '자동 (Auto)' : heightOf[l] + 'p' }));
      if (qualities.length) return { qualities: normalizeQualities(qualities) };
    }

    const pr = window.ytInitialPlayerResponse || extractFromDom();
    if (!pr || !pr.streamingData) return { error: 'playerResponse not ready yet' };

    const byHeight = new Map();
    for (const f of pr.streamingData.adaptiveFormats || []) {
      if (!f.height) continue;
      if (!/video\/(mp4|webm)/.test(f.mimeType || '')) continue;
      if (!byHeight.has(f.height)) byHeight.set(f.height, f.quality || qualityLabel(f.height));
    }
    const qualities = [{ label: 'auto', height: 0, text: '자동 (Auto)' }]
      .concat([...byHeight.entries()].sort((a, b) => b[0] - a[0])
        .map(([height, label]) => ({ label, height, text: height + 'p' })));

    return { qualities: normalizeQualities(qualities) };
  }

  function setQuality(label) {
    const player = document.getElementById('movie_player');
    if (!player || typeof player.setPlaybackQuality !== 'function') {
      return { error: 'player.setPlaybackQuality unavailable' };
    }
    if (label === 'auto') {
      try { player.setPlaybackQualityRange('auto', 'auto'); } catch (e) { /* ignore */ }
      try { player.setPlaybackQuality('auto'); } catch (e) { /* ignore */ }
      return {};
    }
    // setPlaybackQuality alone is ignored by the modern player unless the
    // allowed range is pinned first (verified live: range -> quality works).
    try { player.setPlaybackQualityRange(label, label); } catch (e) { /* ignore */ }
    player.setPlaybackQuality(label);
    return {};
  }

  window.addEventListener('message', function (e) {
    const d = e.data;
    if (!d || d.source !== 'yt-ext-req') return;
    try {
      if (d.action === 'getInfo') {
        const r = getInfo();
        if (r.error) reply(d.id, false, null, r.error); else reply(d.id, true, r);
      } else if (d.action === 'setQuality') {
        const r = setQuality(d.quality);
        if (r.error) reply(d.id, false, null, r.error); else reply(d.id, true, {});
      }
    } catch (err) {
      reply(d.id, false, null, String(err && err.message || err));
    }
  });
})();
