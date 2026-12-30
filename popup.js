let activeTab = null;
let allItems = [];
let currentFilter = 'all';
let previewItem = null;

const totalCountEl = document.getElementById('totalCount');
const siteHostEl = document.getElementById('siteHost');
const overlayToggleEl = document.getElementById('overlayToggle');
const rescanBtn = document.getElementById('rescanBtn');
const emptyRescanBtn = document.getElementById('emptyRescanBtn');
const downloadAllBtn = document.getElementById('downloadAllBtn');
const clearBtn = document.getElementById('clearBtn');
const statusTextEl = document.getElementById('statusText');

const countAllEl = document.getElementById('countAll');
const countVideoEl = document.getElementById('countVideo');
const countImageEl = document.getElementById('countImage');
const countAudioEl = document.getElementById('countAudio');

const mediaTableEl = document.getElementById('mediaTable');
const mediaBodyEl = document.getElementById('mediaBody');
const emptyStateEl = document.getElementById('emptyState');

const previewModal = document.getElementById('previewModal');
const previewTitle = document.getElementById('previewTitle');
const previewContainer = document.getElementById('previewContainer');
const previewMeta = document.getElementById('previewMeta');
const previewUrl = document.getElementById('previewUrl');
const closeModalBtn = document.getElementById('closeModalBtn');
const copyUrlBtn = document.getElementById('copyUrlBtn');
const modalDownloadBtn = document.getElementById('modalDownloadBtn');

function formatDuration(seconds) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function displayTitle(item, num) {
  if (item.kind === 'audio') return `Audio ${num}`;
  if (item.kind === 'image') return `Image ${num}`;
  return `Video ${num}`;
}

function setStatus(text) {
  statusTextEl.textContent = text;
}

function getFilteredItems() {
  if (currentFilter === 'video') return allItems.filter((i) => i.kind === 'video');
  if (currentFilter === 'image') return allItems.filter((i) => i.kind === 'image');
  if (currentFilter === 'audio') return allItems.filter((i) => i.kind === 'audio');
  return allItems;
}

function createThumbSvg(kind) {
  if (kind === 'audio') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  }
  if (kind === 'image') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
}

function renderList() {
  const videoCount = allItems.filter((i) => i.kind === 'video').length;
  const imageCount = allItems.filter((i) => i.kind === 'image').length;
  const audioCount = allItems.filter((i) => i.kind === 'audio').length;

  totalCountEl.textContent = String(allItems.length);
  countAllEl.textContent = String(allItems.length);
  countVideoEl.textContent = String(videoCount);
  if (countImageEl) countImageEl.textContent = String(imageCount);
  countAudioEl.textContent = String(audioCount);

  const items = getFilteredItems();
  downloadAllBtn.disabled = items.length === 0;

  if (items.length === 0) {
    mediaTableEl.hidden = true;
    emptyStateEl.hidden = false;
    mediaBodyEl.innerHTML = '';
    return;
  }

  mediaTableEl.hidden = false;
  emptyStateEl.hidden = true;
  mediaBodyEl.innerHTML = '';

  items.forEach((item, index) => {
    const num = index + 1;
    const tr = document.createElement('tr');

    // # Column
    const tdNum = document.createElement('td');
    tdNum.className = 'row-num';
    tdNum.textContent = String(num);

    // Preview Column
    const tdPrev = document.createElement('td');
    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'thumb-btn';
    thumbBtn.title = 'Click to preview this media';

    const thumbSrc = item.thumbnail || item.poster || '';
    if (thumbSrc) {
      const img = document.createElement('img');
      img.src = thumbSrc;
      img.alt = displayTitle(item, num);
      img.loading = 'lazy';
      img.onerror = () => img.remove();
      thumbBtn.appendChild(img);
    }

    const playOverlay = document.createElement('span');
    playOverlay.className = 'play-overlay';
    playOverlay.innerHTML = createThumbSvg(item.kind);
    thumbBtn.appendChild(playOverlay);
    thumbBtn.addEventListener('click', () => openPreview(item, num));
    tdPrev.appendChild(thumbBtn);

    // Info Column
    const tdInfo = document.createElement('td');
    const titleEl = document.createElement('div');
    titleEl.className = 'info-title';
    const label = displayTitle(item, num);
    titleEl.textContent = label;
    titleEl.title = `${label}\n${item.url}`;

    const metaEl = document.createElement('div');
    metaEl.className = 'info-meta';

    const badge = document.createElement('span');
    badge.className = 'fmt-badge';
    if (item.kind === 'audio') badge.classList.add('audio');
    else if (item.isStream) badge.classList.add('stream');
    badge.textContent = item.format || (item.kind === 'audio' ? 'AUDIO' : 'VIDEO');
    metaEl.appendChild(badge);

    if (item.width > 0 && item.height > 0) {
      const res = document.createElement('span');
      res.textContent = `${item.width}×${item.height}`;
      metaEl.appendChild(res);
    }

    const dur = formatDuration(item.duration);
    if (dur) {
      const durEl = document.createElement('span');
      durEl.textContent = dur;
      metaEl.appendChild(durEl);
    }

    const size = formatSize(item.size);
    if (size) {
      const sizeEl = document.createElement('span');
      sizeEl.textContent = size;
      metaEl.appendChild(sizeEl);
    }

    tdInfo.appendChild(titleEl);
    tdInfo.appendChild(metaEl);

    // Action Column
    const tdAction = document.createElement('td');
    tdAction.className = 'action-cell';
    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn-primary';
    dlBtn.textContent = 'Download';
    dlBtn.addEventListener('click', () => downloadSingle({ ...item, index: num }, dlBtn));
    tdAction.appendChild(dlBtn);

    tr.appendChild(tdNum);
    tr.appendChild(tdPrev);
    tr.appendChild(tdInfo);
    tr.appendChild(tdAction);
    mediaBodyEl.appendChild(tr);
  });
}

async function downloadSingle(item, buttonEl) {
  const origText = buttonEl ? buttonEl.textContent : 'Download';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Saving...';
  }
  setStatus(`Starting download: ${item.filename || item.format}`);

  try {
    const res = await chrome.runtime.sendMessage({ type: 'DOWNLOAD_MEDIA', item });
    if (res && res.ok) {
      if (buttonEl) {
        buttonEl.classList.add('done');
        buttonEl.textContent = 'Saved';
      }
      setStatus(`Saved ${res.filename || 'file'}`);
    } else {
      if (buttonEl) {
        buttonEl.classList.add('error');
        buttonEl.textContent = 'Failed';
      }
      setStatus(res?.error || 'Download failed');
    }
  } catch (err) {
    if (buttonEl) {
      buttonEl.classList.add('error');
      buttonEl.textContent = 'Failed';
    }
    setStatus(err?.message || 'Download failed');
  }

  if (buttonEl) {
    setTimeout(() => {
      buttonEl.disabled = false;
      buttonEl.classList.remove('done', 'error');
      buttonEl.textContent = origText;
    }, 1800);
  }
}

function openPreview(item, num) {
  previewItem = item;
  previewTitle.textContent = `${num}. ${displayTitle(item, num)}`;
  previewContainer.innerHTML = '';

  if (item.kind === 'audio') {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = item.url;
    previewContainer.appendChild(audio);
  } else if (item.kind === 'image') {
    const img = document.createElement('img');
    img.src = item.url;
    previewContainer.appendChild(img);
  } else if (item.isStream) {
    if (item.thumbnail || item.poster) {
      const img = document.createElement('img');
      img.src = item.thumbnail || item.poster;
      previewContainer.appendChild(img);
    } else {
      const note = document.createElement('div');
      note.style.cssText = 'padding:24px;color:#94a3b8;font-size:12px;text-align:center;';
      note.textContent = `${item.format} stream playlist. Click Download to save the playlist file.`;
      previewContainer.appendChild(note);
    }
  } else {
    const video = document.createElement('video');
    video.controls = true;
    video.muted = true;
    video.playsInline = true;
    if (item.poster) video.poster = item.poster;
    video.src = item.url;
    previewContainer.appendChild(video);
  }

  const metaParts = [item.format || item.kind.toUpperCase()];
  if (item.width > 0 && item.height > 0) metaParts.push(`${item.width}×${item.height}`);
  const dur = formatDuration(item.duration);
  if (dur) metaParts.push(dur);
  const sz = formatSize(item.size);
  if (sz) metaParts.push(sz);
  previewMeta.textContent = metaParts.join(' • ');
  previewUrl.textContent = item.url;
  previewModal.hidden = false;
}

function closePreview() {
  const media = previewContainer.querySelector('video, audio');
  if (media) {
    media.pause();
    media.removeAttribute('src');
    media.load?.();
  }
  previewContainer.innerHTML = '';
  previewModal.hidden = true;
  previewItem = null;
}

async function fetchMediaFromBackground() {
  if (!activeTab?.id) return;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_TAB_MEDIA', tabId: activeTab.id });
    allItems = Array.isArray(res?.items) ? res.items : [];
    renderList();
    setStatus(allItems.length > 0 ? `${allItems.length} item(s) found` : 'No media detected yet');
  } catch {
    setStatus('Unable to read tab media');
  }
}

async function triggerRescan() {
  if (!activeTab?.id) return;
  rescanBtn.classList.add('spinning');
  setStatus('Scanning page...');

  try {
    // Ask existing content script in all frames to rescan
    await chrome.tabs.sendMessage(activeTab.id, { type: 'SCAN_PAGE' }).catch(async () => {
      // If content script wasn't injected yet (e.g. tab opened before install), inject it
      if (/^https?:\/\//i.test(activeTab.url || '')) {
        await chrome.scripting.executeScript({
          target: { tabId: activeTab.id, allFrames: true },
          files: ['content.js']
        }).catch(() => {});
      }
    });
  } catch {}

  setTimeout(async () => {
    await fetchMediaFromBackground();
    rescanBtn.classList.remove('spinning');
  }, 350);
}

// Event bindings
document.querySelectorAll('.filter-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.dataset.filter || 'all';
    renderList();
  });
});

overlayToggleEl.addEventListener('change', async () => {
  const enabled = overlayToggleEl.checked;
  await chrome.runtime.sendMessage({ type: 'SET_OVERLAY_ENABLED', enabled });
  setStatus(enabled ? 'On-page buttons enabled' : 'On-page buttons hidden');
});

rescanBtn.addEventListener('click', triggerRescan);
emptyRescanBtn.addEventListener('click', triggerRescan);

downloadAllBtn.addEventListener('click', async () => {
  const items = getFilteredItems();
  if (!items.length) return;
  downloadAllBtn.disabled = true;
  setStatus(`Downloading ${items.length} item(s)...`);
  const res = await chrome.runtime.sendMessage({ type: 'DOWNLOAD_ALL', items });
  setStatus(`Started ${res?.succeeded || 0}/${items.length} download(s)`);
  downloadAllBtn.disabled = false;
});

clearBtn.addEventListener('click', async () => {
  if (!activeTab?.id) return;
  await chrome.runtime.sendMessage({ type: 'CLEAR_TAB_MEDIA', tabId: activeTab.id });
  allItems = [];
  renderList();
  setStatus('List cleared');
});

closeModalBtn.addEventListener('click', closePreview);
previewModal.addEventListener('click', (e) => {
  if (e.target === previewModal) closePreview();
});

copyUrlBtn.addEventListener('click', async () => {
  if (!previewItem?.url) return;
  try {
    await navigator.clipboard.writeText(previewItem.url);
    copyUrlBtn.textContent = 'Copied!';
    setTimeout(() => { copyUrlBtn.textContent = 'Copy URL'; }, 1200);
  } catch {
    setStatus('Copy failed');
  }
});

modalDownloadBtn.addEventListener('click', () => {
  if (previewItem) downloadSingle(previewItem, modalDownloadBtn);
});

// Initialize
async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  if (activeTab?.url) {
    try {
      const u = new URL(activeTab.url);
      siteHostEl.textContent = u.hostname || u.protocol;
    } catch {
      siteHostEl.textContent = activeTab.url;
    }
  } else {
    siteHostEl.textContent = 'Unknown tab';
  }

  chrome.storage.local.get({ overlayEnabled: true }, (data) => {
    overlayToggleEl.checked = data.overlayEnabled !== false;
  });

  await triggerRescan();
}

init();
