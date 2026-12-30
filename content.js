(() => {
  if (window.__mediaCatchLoaded) return;
  window.__mediaCatchLoaded = true;

  let overlayEnabled = true;
  const videoButtons = new Map(); // HTMLVideoElement -> ShadowHost container
  let overlayRoot = null;
  let lastReportSignature = '';
  let scanTimer = null;

  function ensureOverlayRoot() {
    if (overlayRoot && document.documentElement.contains(overlayRoot)) return overlayRoot;
    // Remove stale overlay roots left behind if the extension was reloaded in an open tab
    document.querySelectorAll('#mediacatch-overlay-root').forEach((el) => el.remove());
    overlayRoot = document.createElement('div');
    overlayRoot.id = 'mediacatch-overlay-root';
    overlayRoot.style.cssText =
      'position:fixed;inset:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483646;';
    (document.body || document.documentElement).appendChild(overlayRoot);
    return overlayRoot;
  }

  function toAbsoluteUrl(raw) {
    if (!raw) return '';
    try {
      return new URL(raw, location.href).href;
    } catch {
      return '';
    }
  }

  function getBestVideoUrl(video) {
    const candidates = [];
    if (video.currentSrc) candidates.push(video.currentSrc);
    if (video.src) candidates.push(video.src);
    const sources = video.querySelectorAll('source');
    for (const s of sources) {
      if (s.src) candidates.push(s.src);
    }
    const absolute = candidates.map(toAbsoluteUrl).filter(Boolean);
    // Prefer direct http/https URLs over blob URLs
    const direct = absolute.find((u) => /^https?:\/\//i.test(u));
    return direct || absolute[0] || '';
  }

  function getBestAudioUrl(audio) {
    const candidates = [];
    if (audio.currentSrc) candidates.push(audio.currentSrc);
    if (audio.src) candidates.push(audio.src);
    for (const s of audio.querySelectorAll('source')) {
      if (s.src) candidates.push(s.src);
    }
    const absolute = candidates.map(toAbsoluteUrl).filter(Boolean);
    const direct = absolute.find((u) => /^https?:\/\//i.test(u));
    return direct || absolute[0] || '';
  }

  function guessMediaTitle(el, url, index) {
    const attrs = [
      el.getAttribute('title'),
      el.getAttribute('aria-label'),
      el.getAttribute('data-title'),
      el.getAttribute('data-name')
    ].filter(Boolean);
    if (attrs.length) return attrs[0].trim();

    // Check nearby figure caption or heading inside parent card
    const container = el.closest('figure, article, section, [class*="video"], [class*="card"], [class*="post"]');
    if (container) {
      const cap = container.querySelector('figcaption, h1, h2, h3, h4, [class*="title"]');
      const txt = cap?.textContent?.trim();
      if (txt && txt.length >= 2 && txt.length <= 120) return txt;
    }

    try {
      const pathname = new URL(url).pathname;
      const base = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '');
      if (base && !/^index\./i.test(base) && !/^playlist\./i.test(base)) {
        return base.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim();
      }
    } catch {}

    const pageTitle = (document.title || '').trim();
    if (pageTitle) return index > 0 ? `${pageTitle} (${index + 1})` : pageTitle;
    return `Media ${index + 1}`;
  }

  function captureVideoThumbnail(video) {
    if (video.poster) return toAbsoluteUrl(video.poster);
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return '';
    try {
      const maxW = 160;
      const scale = Math.min(1, maxW / video.videoWidth);
      const w = Math.max(1, Math.round(video.videoWidth * scale));
      const h = Math.max(1, Math.round(video.videoHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.72);
    } catch {
      // Cross-origin tainted canvas - ignore silently
      return '';
    }
  }

  function getBestImageUrl(img) {
    // Prefer highest-resolution entry from srcset when present
    const srcset = img.getAttribute('srcset');
    if (srcset) {
      const candidates = srcset
        .split(',')
        .map((part) => {
          const [urlPart, sizePart] = part.trim().split(/\s+/);
          const score = sizePart
            ? parseFloat(sizePart.replace(/[^\d.]/g, '')) || 0
            : 0;
          return { url: toAbsoluteUrl(urlPart), score };
        })
        .filter((c) => c.url && /^https?:\/\//i.test(c.url));
      if (candidates.length) {
        candidates.sort((a, b) => b.score - a.score);
        return candidates[0].url;
      }
    }
    const raw = img.currentSrc || img.src || '';
    const abs = toAbsoluteUrl(raw);
    return /^https?:\/\//i.test(abs) ? abs : '';
  }

  function isContentImage(img) {
    if (!img || !img.complete) return false;
    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if (nw < 180 || nh < 140) return false;
    if (rect.width < 150 || rect.height < 110) return false;
    const url = (img.currentSrc || img.src || '').toLowerCase();
    if (!url || url.startsWith('data:image/svg') || url.endsWith('.svg')) return false;
    if (/profile_pic|avatar|emoji|icon|sprite/i.test(url)) return false;
    return true;
  }

  function collectMedia() {
    const items = [];
    const seen = new Set();

    const videos = Array.from(document.querySelectorAll('video'));
    videos.forEach((video, idx) => {
      const url = getBestVideoUrl(video);
      if (!url || url.startsWith('blob:') || seen.has(url)) return;
      seen.add(url);

      const sourceEl = video.querySelector('source');
      const contentType = sourceEl?.type || '';
      const poster = video.poster ? toAbsoluteUrl(video.poster) : '';
      const thumbnail = captureVideoThumbnail(video) || poster;

      items.push({
        url,
        kind: 'video',
        title: guessMediaTitle(video, url, idx),
        poster,
        thumbnail,
        contentType,
        width: video.videoWidth || Math.round(video.getBoundingClientRect().width) || 0,
        height: video.videoHeight || Math.round(video.getBoundingClientRect().height) || 0,
        duration: Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : 0
      });
    });

    const images = Array.from(document.querySelectorAll('img'));
    images.forEach((img, idx) => {
      if (!isContentImage(img)) return;
      const url = getBestImageUrl(img);
      if (!url || seen.has(url)) return;
      seen.add(url);

      items.push({
        url,
        kind: 'image',
        title: img.alt?.trim().slice(0, 60) || `Image ${idx + 1}`,
        thumbnail: url,
        width: img.naturalWidth || Math.round(img.getBoundingClientRect().width) || 0,
        height: img.naturalHeight || Math.round(img.getBoundingClientRect().height) || 0
      });
    });

    const audios = Array.from(document.querySelectorAll('audio'));
    audios.forEach((audio, idx) => {
      const url = getBestAudioUrl(audio);
      if (!url || url.startsWith('blob:') || seen.has(url)) return;
      seen.add(url);

      const sourceEl = audio.querySelector('source');
      items.push({
        url,
        kind: 'audio',
        title: guessMediaTitle(audio, url, idx),
        contentType: sourceEl?.type || '',
        duration: Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration) : 0
      });
    });

    return items;
  }

  function safeSendMessage(msg) {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage(msg)?.catch?.(() => {});
    } catch {
      // Extension was reloaded; ignore stale context errors
    }
  }

  function reportMedia(force = false) {
    const items = collectMedia();
    // Also grab covers/thumbnails from blob: videos (e.g. Instagram Reels, X, Facebook)
    const covers = [];
    for (const video of document.querySelectorAll('video')) {
      const thumb = captureVideoThumbnail(video);
      if (thumb) covers.push(thumb);
    }

    const signature =
      items.map((i) => `${i.url}|${i.width}x${i.height}|${i.duration}|${Boolean(i.thumbnail)}`).join(';') +
      '|covers:' + covers.length;
    if (!force && signature === lastReportSignature) return items;
    lastReportSignature = signature;

    if (items.length > 0) {
      safeSendMessage({ type: 'REPORT_DOM_MEDIA', items });
    }
    if (covers.length > 0) {
      safeSendMessage({ type: 'REPORT_DOM_COVERS', covers });
    }
    return items;
  }

  function createOverlayButton(el, kind = 'video') {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;pointer-events:auto;z-index:2147483646;display:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      .mc-bar {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .mc-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 24px;
        padding: 0 8px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 6px;
        background: rgba(18, 18, 22, 0.72);
        -webkit-backdrop-filter: blur(10px) saturate(160%);
        backdrop-filter: blur(10px) saturate(160%);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 1px 4px rgba(0, 0, 0, 0.35);
        color: rgba(255, 255, 255, 0.92);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 11px;
        font-weight: 500;
        letter-spacing: -0.01em;
        line-height: 1;
        white-space: nowrap;
        user-select: none;
        cursor: pointer;
        will-change: transform;
        transition: transform 100ms cubic-bezier(0.2, 0, 0, 1), background-color 140ms ease, border-color 140ms ease, box-shadow 100ms ease;
      }
      .mc-btn-all {
        display: none;
      }
      .mc-btn:hover {
        background: rgba(28, 28, 34, 0.85);
        border-color: rgba(255, 255, 255, 0.28);
      }
      .mc-btn:hover .mc-arrow {
        transform: translateY(1px);
      }
      .mc-btn:active {
        transform: scale(0.93) translateY(0.5px);
        box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.35);
      }
      .mc-btn.done {
        background: rgba(22, 101, 52, 0.82);
        border-color: rgba(74, 222, 128, 0.35);
      }
      .mc-btn.error {
        background: rgba(127, 29, 29, 0.82);
        border-color: rgba(248, 113, 113, 0.35);
      }
      svg {
        width: 12px;
        height: 12px;
        flex-shrink: 0;
      }
      .mc-arrow {
        transition: transform 120ms cubic-bezier(0.2, 0, 0, 1);
      }
    `;

    const bar = document.createElement('div');
    bar.className = 'mc-bar';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mc-btn';
    btn.title = kind === 'image' ? 'Download this image' : 'Download this video';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <g class="mc-arrow">
          <path d="M12 4v11"></path>
          <path d="m7.5 10.5 4.5 4.5 4.5-4.5"></path>
        </g>
        <path d="M5 19.5h14"></path>
      </svg>
      <span>Download</span>
    `;

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'mc-btn mc-btn-all';
    allBtn.title = 'Download all images/videos in this post';
    allBtn.innerHTML = `<span>Download All</span>`;

    const findExactPostUrl = (node) => {
      const card = node.closest('article, [role="dialog"], main, section') || document;
      const igLink = card.querySelector('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]');
      if (igLink && igLink.href) return igLink.href;
      if (/instagram\.com\/(reel|reels|p|tv)\//i.test(location.href)) return location.href;
      if (/youtube\.com\/(watch|shorts)\b/i.test(location.href)) return location.href;
      if (/tiktok\.com\/.*\/video\//i.test(location.href)) return location.href;
      if (/(x|twitter)\.com\/.*\/status\//i.test(location.href)) return location.href;
      return location.href;
    };

    const flash = (button, ok, okText, errText) => {
      const span = button.querySelector('span');
      const orig = button.classList.contains('mc-btn-all') ? 'Download All' : 'Download';
      button.classList.add(ok ? 'done' : 'error');
      span.textContent = ok ? okText : errText;
      setTimeout(() => {
        button.classList.remove('done', 'error');
        span.textContent = orig;
      }, 2200);
    };

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.querySelector('span').textContent = 'Saving...';

      if (kind === 'image') {
        const imgUrl = getBestImageUrl(el);
        if (!imgUrl) {
          flash(btn, false, 'Saved', 'No image');
          return;
        }
        chrome.runtime.sendMessage(
          { type: 'DOWNLOAD_MEDIA', item: { url: imgUrl, kind: 'image', format: 'JPG' } },
          (res) => flash(btn, Boolean(res?.ok), 'Saved ✓', 'Failed')
        );
        return;
      }

      const url = getBestVideoUrl(el);
      const isBlob = !url || url.startsWith('blob:');
      const isHelperSite = /(instagram|youtube|tiktok|twitter|x|facebook)\.com$/i.test(location.hostname.replace(/^www\./, ''));

      if (isBlob || isHelperSite) {
        chrome.runtime.sendMessage(
          { type: 'HELPER_DOWNLOAD', url: findExactPostUrl(el) },
          (res) => {
            const msg = res?.error || 'Failed';
            flash(btn, Boolean(res?.ok), 'Saved ✓', msg.length > 18 ? 'Error' : msg);
          }
        );
        return;
      }

      chrome.runtime.sendMessage(
        { type: 'DOWNLOAD_MEDIA', item: { url, kind: 'video', format: 'MP4', contentType: el.querySelector('source')?.type || '' } },
        (res) => flash(btn, Boolean(res?.ok), 'Saved ✓', 'Failed')
      );
    });

    allBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      allBtn.querySelector('span').textContent = 'Saving...';

      const card = el.closest('article, [role="dialog"]') || el.closest('section, main') || document;
      const items = [];
      const seen = new Set();

      card.querySelectorAll('img').forEach((img) => {
        if (!isContentImage(img)) return;
        const u = getBestImageUrl(img);
        if (u && !seen.has(u)) {
          seen.add(u);
          items.push({ url: u, kind: 'image', format: 'JPG' });
        }
      });

      card.querySelectorAll('video').forEach((v) => {
        const u = getBestVideoUrl(v);
        if (u && !u.startsWith('blob:') && !seen.has(u)) {
          seen.add(u);
          items.push({ url: u, kind: 'video', format: 'MP4' });
        }
      });

      if (items.length > 1) {
        chrome.runtime.sendMessage({ type: 'DOWNLOAD_ALL', items }, (res) => {
          flash(allBtn, Boolean(res?.ok), `Saved ${res?.succeeded || items.length} ✓`, 'Failed');
        });
      } else {
        chrome.runtime.sendMessage({ type: 'HELPER_DOWNLOAD', url: findExactPostUrl(el) }, (res) => {
          flash(allBtn, Boolean(res?.ok), 'Saved ✓', 'Error');
        });
      }
    });

    bar.appendChild(btn);
    bar.appendChild(allBtn);
    shadow.appendChild(style);
    shadow.appendChild(bar);
    ensureOverlayRoot().appendChild(host);
    return host;
  }

  function updateOverlayPositions() {
    if (!overlayEnabled) {
      for (const host of videoButtons.values()) {
        host.style.display = 'none';
      }
      return;
    }

    function getPostContainer(el) {
      return el.closest('article, [role="dialog"]') || el.closest('section, main') || null;
    }

    function collectPostMediaItems(el) {
      const container = getPostContainer(el);
      if (!container) return [];
      const found = [];
      const seen = new Set();

      container.querySelectorAll('img').forEach((img) => {
        if (!isContentImage(img)) return;
        const url = getBestImageUrl(img);
        if (url && !seen.has(url)) {
          seen.add(url);
          found.push({ url, kind: 'image' });
        }
      });

      container.querySelectorAll('video').forEach((v) => {
        const url = getBestVideoUrl(v);
        if (url && !url.startsWith('blob:') && !seen.has(url)) {
          seen.add(url);
          found.push({ url, kind: 'video' });
        }
      });

      return found;
    }

    function isMultiMediaPost(el) {
      const container = getPostContainer(el);
      if (!container) return false;
      const items = collectPostMediaItems(el);
      if (items.length > 1) return true;
      // Carousel indicators / next-slide arrows (Instagram, Reddit, X, etc.)
      if (container.querySelector('button[aria-label*="Next" i], button[aria-label*="Previous" i], ._acnb')) {
        return true;
      }
      return false;
    }

    const activeMedia = [];
    document.querySelectorAll('video').forEach((v) => activeMedia.push({ el: v, kind: 'video' }));
    document.querySelectorAll('img').forEach((img) => {
      if (isContentImage(img)) activeMedia.push({ el: img, kind: 'image' });
    });

    const activeSet = new Set(activeMedia.map((m) => m.el));

    // Remove buttons for detached elements
    for (const [el, host] of videoButtons.entries()) {
      if (!activeSet.has(el)) {
        host.remove();
        videoButtons.delete(el);
      }
    }

    const placedPositions = [];
    const placedVideoCards = new Set();

    for (const { el: video, kind } of activeMedia) {
      const rect = video.getBoundingClientRect();
      const style = window.getComputedStyle(video);
      const isCssVisible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        parseFloat(style.opacity || '1') > 0.1;

      const visible =
        isCssVisible &&
        rect.width >= 150 &&
        rect.height >= 110 &&
        rect.bottom > 20 &&
        rect.top < window.innerHeight - 20 &&
        rect.right > 20 &&
        rect.left < window.innerWidth - 20;

      if (!visible) {
        const existing = videoButtons.get(video);
        if (existing) existing.style.display = 'none';
        continue;
      }

      // Skip poster/cover images inside a card that already has a visible video button
      const card = getPostContainer(video);
      if (kind === 'image' && card && placedVideoCards.has(card)) {
        const existing = videoButtons.get(video);
        if (existing) existing.style.display = 'none';
        continue;
      }

      const top = Math.max(8, rect.top + 10);
      const right = Math.max(8, window.innerWidth - rect.right + 10);

      // Avoid stacking multiple buttons on the same video/reel slot
      const overlaps = placedPositions.some(
        (p) => Math.abs(p.top - top) < 120 && Math.abs(p.right - right) < 160
      );
      if (overlaps) {
        const existing = videoButtons.get(video);
        if (existing) existing.style.display = 'none';
        continue;
      }

      // On carousels, only show the button if this slide is mostly inside the viewport
      const visibleWidth = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
      if (visibleWidth < rect.width * 0.5) {
        const existing = videoButtons.get(video);
        if (existing) existing.style.display = 'none';
        continue;
      }

      placedPositions.push({ top, right });
      if (kind === 'video' && card) placedVideoCards.add(card);

      let host = videoButtons.get(video);
      if (!host) {
        host = createOverlayButton(video, kind);
        videoButtons.set(video, host);
      }

      // Show "Download All" button when the post contains multiple images/videos
      const allBtn = host.shadowRoot?.querySelector('.mc-btn-all');
      if (allBtn) {
        allBtn.style.display = isMultiMediaPost(video) ? 'inline-flex' : 'none';
      }

      host.style.top = `${top}px`;
      host.style.right = `${right}px`;
      host.style.display = 'block';
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      reportMedia(false);
      updateOverlayPositions();
    }, 250);
  }

  // Load saved overlay toggle
  chrome.storage.local.get({ overlayEnabled: true }, (data) => {
    overlayEnabled = data.overlayEnabled !== false;
    updateOverlayPositions();
  });

  // Listen to messages from popup/background
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === 'SCAN_PAGE') {
      const items = reportMedia(true);
      updateOverlayPositions();
      sendResponse({ ok: true, count: items.length });
      return true;
    }

    if (message.type === 'OVERLAY_SETTING_CHANGED') {
      overlayEnabled = Boolean(message.enabled);
      updateOverlayPositions();
      sendResponse({ ok: true });
      return true;
    }
  });

  // Watch DOM changes, scroll, resize, and video metadata loading
  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('scroll', updateOverlayPositions, { passive: true });
  window.addEventListener('resize', updateOverlayPositions, { passive: true });
  document.addEventListener('loadedmetadata', scheduleScan, true);
  document.addEventListener('loadeddata', scheduleScan, true);

  // Initial scan
  reportMedia(true);
  updateOverlayPositions();
  setInterval(updateOverlayPositions, 1200);
})();
