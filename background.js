const MEDIA_EXTENSIONS = {
  video: ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'avi', 'mkv', 'flv', '3gp'],
  stream: ['m3u8', 'mpd'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'wav', 'flac', 'opus', 'weba'],
  image: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']
};

const ALL_EXTENSIONS = new Set([
  ...MEDIA_EXTENSIONS.video,
  ...MEDIA_EXTENSIONS.stream,
  ...MEDIA_EXTENSIONS.audio,
  ...MEDIA_EXTENSIONS.image
]);

// Ignore raw transport chunks when sniffing network requests so lists stay clean
const IGNORED_EXTENSIONS = new Set(['ts', 'm4s', 'cmfv', 'cmfa', 'vtt', 'srt', 'svg', 'ico', 'css', 'js', 'json', 'woff', 'woff2']);

const tabMedia = new Map(); // tabId -> Map<key, MediaItem>
let hydrationPromise = null;

function storageKey(tabId) {
  return `media_tab_${tabId}`;
}

async function ensureTabLoaded(tabId) {
  if (tabMedia.has(tabId)) return tabMedia.get(tabId);
  try {
    const data = await chrome.storage.session.get(storageKey(tabId));
    const list = data[storageKey(tabId)] || [];
    const map = new Map();
    for (const item of list) {
      if (item && item.url) map.set(normalizeKey(item.url), item);
    }
    tabMedia.set(tabId, map);
    return map;
  } catch {
    const map = new Map();
    tabMedia.set(tabId, map);
    return map;
  }
}

async function saveTab(tabId) {
  const map = tabMedia.get(tabId);
  const list = map ? Array.from(map.values()) : [];
  try {
    await chrome.storage.session.set({ [storageKey(tabId)]: list.slice(0, 150) });
  } catch {
    // Ignore storage quota errors
  }
  updateBadge(tabId, list.length);
}

function updateBadge(tabId, count) {
  if (tabId < 0) return;
  const text = count > 0 ? (count > 99 ? '99+' : String(count)) : '';
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (count > 0) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563eb' }).catch(() => {});
    chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' }).catch(() => {});
  }
}

function stripRangeParams(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.has('bytestart') || u.searchParams.has('byteend')) {
      u.searchParams.delete('bytestart');
      u.searchParams.delete('byteend');
      return u.href;
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

function normalizeKey(rawUrl) {
  try {
    const u = new URL(stripRangeParams(rawUrl));
    u.hash = '';
    return u.href;
  } catch {
    return rawUrl;
  }
}

function getExtension(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname;
    const match = pathname.match(/\.([a-zA-Z0-9]{2,5})$/);
    return match ? match[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

function detectMetaStreamKind(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const efg = u.searchParams.get('efg');
    if (efg) {
      const padded = efg.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(padded);
      const lower = decoded.toLowerCase();
      if (lower.includes('audio') && !lower.includes('video')) return 'audio';
      if (lower.includes('dash_ln_heaac') || lower.includes('heaac') || lower.includes('aac_')) return 'audio';
      if (lower.includes('dash_baseline') || lower.includes('dash_r2') || lower.includes('vp9') || lower.includes('av1') || lower.includes('h264') || lower.includes('progressive')) return 'video';
    }
    const urlLower = rawUrl.toLowerCase();
    if (urlLower.includes('mime=audio') || urlLower.includes('audio_only') || /[/_-]audio[/_.-]/.test(urlLower)) {
      return 'audio';
    }
  } catch {}
  return null;
}

function classifyMedia(url, contentType = '') {
  const ct = contentType.toLowerCase().split(';')[0].trim();
  const ext = getExtension(url);

  if (IGNORED_EXTENSIONS.has(ext) && !ct.startsWith('video/') && !ct.startsWith('audio/')) {
    return null;
  }

  if (ct === 'application/vnd.apple.mpegurl' || ct === 'application/x-mpegurl' || ext === 'm3u8') {
    return { kind: 'video', format: 'HLS', isStream: true };
  }
  if (ct === 'application/dash+xml' || ext === 'mpd') {
    return { kind: 'video', format: 'DASH', isStream: true };
  }

  // Check Meta/CDN audio-only streams that are mistakenly served with video/mp4
  const metaHint = detectMetaStreamKind(url);
  if (metaHint === 'audio') {
    return { kind: 'audio', format: 'M4A', isStream: false };
  }

  if (ct.startsWith('video/') || MEDIA_EXTENSIONS.video.includes(ext)) {
    const fmt = ext && MEDIA_EXTENSIONS.video.includes(ext)
      ? ext.toUpperCase()
      : (ct.split('/')[1] || 'MP4').replace('x-', '').toUpperCase();
    return { kind: 'video', format: fmt === 'VIDEO' ? 'MP4' : fmt, isStream: false };
  }
  if (ct.startsWith('audio/') || MEDIA_EXTENSIONS.audio.includes(ext)) {
    const fmt = ext && MEDIA_EXTENSIONS.audio.includes(ext)
      ? ext.toUpperCase()
      : (ct.split('/')[1] || 'MP3').replace('mpeg', 'MP3').toUpperCase();
    return { kind: 'audio', format: fmt === 'AUDIO' ? 'MP3' : fmt, isStream: false };
  }

  if (ct.startsWith('image/') && ct !== 'image/svg+xml' && ct !== 'image/x-icon') {
    const fmt = ext && MEDIA_EXTENSIONS.image.includes(ext)
      ? (ext === 'jpeg' ? 'JPG' : ext.toUpperCase())
      : (ct.split('/')[1] || 'JPG').replace('jpeg', 'JPG').toUpperCase();
    return { kind: 'image', format: fmt, isStream: false };
  }
  if (MEDIA_EXTENSIONS.image.includes(ext)) {
    return { kind: 'image', format: ext === 'jpeg' ? 'JPG' : ext.toUpperCase(), isStream: false };
  }

  return null;
}

function cleanFilename(index, format = 'MP4', kind = 'video') {
  let ext = (format || '').toLowerCase();
  if (ext === 'hls') ext = 'm3u8';
  else if (ext === 'dash') ext = 'mpd';
  else if (ext === 'quicktime') ext = 'mov';
  else if (ext === 'jpg') ext = 'jpg';
  else if (!ALL_EXTENSIONS.has(ext)) {
    if (kind === 'audio') ext = 'mp3';
    else if (kind === 'image') ext = 'jpg';
    else ext = 'mp4';
  }
  const label = kind === 'audio' ? `Audio ${index}` : (kind === 'image' ? `Image ${index}` : `Video ${index}`);
  return `${label}.${ext}`;
}

function deriveFilename(_url, _title = '', format = 'MP4', kind = 'video', index = 1) {
  return cleanFilename(index || 1, format, kind);
}

async function upsertMediaItem(tabId, incoming) {
  if (tabId < 0 || !incoming || !incoming.url) return;
  if (incoming.url.startsWith('data:')) return;
  if (incoming.url.startsWith('blob:')) return;

  const cleanUrl = stripRangeParams(incoming.url);
  const map = await ensureTabLoaded(tabId);
  const key = normalizeKey(cleanUrl);
  const existing = map.get(key);

  const kind = incoming.kind || existing?.kind || 'video';
  const format = incoming.format || existing?.format || (kind === 'audio' ? 'MP3' : 'MP4');

  const merged = existing
    ? {
        ...existing,
        ...Object.fromEntries(
          Object.entries(incoming).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== 0)
        ),
        url: cleanUrl,
        kind,
        format,
        thumbnail: incoming.thumbnail || existing.thumbnail || '',
        poster: incoming.poster || existing.poster || '',
        size: Math.max(existing.size || 0, incoming.size || 0),
        width: Math.max(existing.width || 0, incoming.width || 0),
        height: Math.max(existing.height || 0, incoming.height || 0),
        duration: Math.max(existing.duration || 0, incoming.duration || 0),
        seenAt: existing.seenAt || Date.now(),
        source: existing.source === 'dom' || incoming.source === 'dom' ? 'dom' : 'network'
      }
    : {
        id: key,
        url: cleanUrl,
        kind,
        format,
        isStream: Boolean(incoming.isStream),
        title: '',
        filename: '',
        thumbnail: incoming.thumbnail || '',
        poster: incoming.poster || '',
        width: incoming.width || 0,
        height: incoming.height || 0,
        duration: incoming.duration || 0,
        size: incoming.size || 0,
        contentType: incoming.contentType || '',
        source: incoming.source || 'network',
        seenAt: Date.now()
      };

  map.set(key, merged);
  await saveTab(tabId);
}

// Network sniffing for videos/audio/HLS/DASH
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (details.method && details.method !== 'GET' && details.method !== 'HEAD') return;

    const headers = details.responseHeaders || [];
    let contentType = '';
    let contentLength = 0;

    for (const h of headers) {
      const name = h.name.toLowerCase();
      if (name === 'content-type') contentType = h.value || '';
      else if (name === 'content-length') contentLength = parseInt(h.value || '0', 10) || 0;
    }

    const info = classifyMedia(details.url, contentType);
    if (!info) return;

    // Skip tiny non-stream responses (e.g. < 20 KB tracking/probe files)
    if (!info.isStream && contentLength > 0 && contentLength < 20 * 1024) return;

    upsertMediaItem(details.tabId, {
      url: details.url,
      kind: info.kind,
      format: info.format,
      isStream: info.isStream,
      size: contentLength,
      contentType,
      source: 'network'
    });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Clear list on main-frame navigation to a new page
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabMedia.set(tabId, new Map());
    try {
      await chrome.storage.session.remove(storageKey(tabId));
    } catch {}
    updateBadge(tabId, 0);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  tabMedia.delete(tabId);
  try {
    await chrome.storage.session.remove(storageKey(tabId));
  } catch {}
});

function sortItems(items) {
  const order = { video: 0, image: 1, audio: 2 };
  return [...items].sort((a, b) => {
    const oa = order[a.kind] ?? 3;
    const ob = order[b.kind] ?? 3;
    if (oa !== ob) return oa - ob;
    if (a.source !== b.source) return a.source === 'dom' ? -1 : 1;
    return (a.seenAt || 0) - (b.seenAt || 0);
  });
}

async function triggerDownload(item) {
  if (!item || !item.url) {
    return { ok: false, error: 'Missing media URL' };
  }
  if (item.url.startsWith('blob:')) {
    return { ok: false, error: 'Blob stream cannot be downloaded directly' };
  }

  const downloadUrl = stripRangeParams(item.url);
  const filename = deriveFilename(downloadUrl, '', item.format, item.kind, item.index || 1);
  const safeExt = filename.includes('.') ? filename.split('.').pop() : (item.kind === 'audio' ? 'mp3' : 'mp4');
  const fallbackName = `${item.kind === 'audio' ? 'Audio' : 'Video'} ${item.index || 1}.${safeExt}`;

  try {
    const downloadId = await chrome.downloads.download({
      url: downloadUrl,
      filename,
      saveAs: false
    });
    return { ok: true, downloadId, filename };
  } catch (err) {
    // Fallback with a simple guaranteed filename+extension so Chrome never saves an extensionless file
    try {
      const downloadId = await chrome.downloads.download({
        url: downloadUrl,
        filename: fallbackName,
        saveAs: false
      });
      return { ok: true, downloadId, filename: fallbackName };
    } catch (err2) {
      return { ok: false, error: err2?.message || err?.message || 'Download failed' };
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === 'REPORT_DOM_MEDIA') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number' || tabId < 0) {
      sendResponse({ ok: false });
      return;
    }
    const items = Array.isArray(message.items) ? message.items : [];
    Promise.all(
      items.map((item) => {
        const info = classifyMedia(item.url, item.contentType || '') || {
          kind: item.kind || 'video',
          format: item.format || (item.kind === 'audio' ? 'AUDIO' : 'VIDEO'),
          isStream: false
        };
        return upsertMediaItem(tabId, {
          ...item,
          kind: info.kind,
          format: item.format || info.format,
          isStream: item.isStream ?? info.isStream,
          source: 'dom'
        });
      })
    ).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'GET_TAB_MEDIA') {
    const tabId = message.tabId;
    ensureTabLoaded(tabId).then((map) => {
      const items = sortItems(Array.from(map.values()));
      sendResponse({ ok: true, items });
    });
    return true;
  }

  if (message.type === 'CLEAR_TAB_MEDIA') {
    const tabId = message.tabId;
    tabMedia.set(tabId, new Map());
    chrome.storage.session.remove(storageKey(tabId)).finally(() => {
      updateBadge(tabId, 0);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'REPORT_DOM_COVERS') {
    const tabId = sender.tab?.id;
    const covers = Array.isArray(message.covers) ? message.covers.filter(Boolean) : [];
    if (typeof tabId !== 'number' || tabId < 0 || !covers.length) {
      sendResponse({ ok: false });
      return;
    }
    ensureTabLoaded(tabId).then(async (map) => {
      const latestCover = covers[0];
      let changed = false;
      for (const item of map.values()) {
        if (item.kind === 'video' && !item.thumbnail && !item.poster) {
          item.thumbnail = latestCover;
          changed = true;
        }
      }
      if (changed) await saveTab(tabId);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'HELPER_DOWNLOAD') {
    const pageUrl = (message.url || '').trim();
    if (!pageUrl.startsWith('http')) {
      sendResponse({ ok: false, error: 'Invalid page URL' });
      return;
    }
    fetch('http://127.0.0.1:47654/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: pageUrl })
    })
      .then((r) => r.json())
      .then((data) => sendResponse(data))
      .catch(() => {
        sendResponse({ ok: false, error: 'Start helper first (start_helper.bat)' });
      });
    return true;
  }

  if (message.type === 'DOWNLOAD_LATEST_VIDEO') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number' || tabId < 0) {
      sendResponse({ ok: false, error: 'No active tab' });
      return;
    }
    ensureTabLoaded(tabId).then((map) => {
      const videos = Array.from(map.values())
        .filter((i) => i.kind === 'video' && !i.url.startsWith('blob:') && detectMetaStreamKind(i.url) !== 'audio')
        .sort((a, b) => {
          // Prefer most recently seen first, breaking ties by larger file size
          const timeDiff = (b.seenAt || 0) - (a.seenAt || 0);
          if (Math.abs(timeDiff) > 4000) return timeDiff;
          return (b.size || 0) - (a.size || 0);
        });
      if (!videos.length) {
        sendResponse({ ok: false, error: 'No video found yet' });
        return;
      }
      triggerDownload({ ...videos[0], index: 1 }).then((res) => sendResponse(res));
    });
    return true;
  }

  if (message.type === 'DOWNLOAD_MEDIA') {
    triggerDownload(message.item).then((res) => sendResponse(res));
    return true;
  }

  if (message.type === 'DOWNLOAD_ALL') {
    const items = Array.isArray(message.items) ? message.items : [];
    Promise.all(items.map((it) => triggerDownload(it))).then((results) => {
      const succeeded = results.filter((r) => r.ok).length;
      sendResponse({ ok: true, succeeded, total: items.length, results });
    });
    return true;
  }

  if (message.type === 'SET_OVERLAY_ENABLED') {
    const enabled = Boolean(message.enabled);
    chrome.storage.local.set({ overlayEnabled: enabled }).then(async () => {
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if (t.id) {
          chrome.tabs.sendMessage(t.id, { type: 'OVERLAY_SETTING_CHANGED', enabled }).catch(() => {});
        }
      }
      sendResponse({ ok: true, enabled });
    });
    return true;
  }
});
