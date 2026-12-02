// Super Video Downloader - Background Service Worker (Manifest V3)

// Detected media per tab lives in storage (not a variable) so it survives the
// MV3 service worker being suspended. Shape: { 'tab_<id>': { <url>: videoData } }
const store = chrome.storage.session || chrome.storage.local;
const tabKey = (tabId) => 'tab_' + tabId;

// Storage is async, so serialise read-modify-write to avoid losing detections.
let queue = Promise.resolve();
function serial(fn) {
  const result = queue.then(fn);
  queue = result.catch((err) => console.error(err));
  return result;
}

async function getVideos(tabId) {
  const data = await store.get(tabKey(tabId));
  return data[tabKey(tabId)] || {};
}

function clearVideos(tabId) {
  return serial(() => store.remove(tabKey(tabId)));
}

// chrome.storage.local (old Chrome without session storage) outlives the browser; drop stale tabs.
if (store === chrome.storage.local) {
  chrome.runtime.onStartup.addListener(async () => {
    const all = await store.get(null);
    await store.remove(Object.keys(all).filter((k) => k.startsWith('tab_')));
  });
}

// Helper to format bytes to human readable format
function formatBytes(bytes) {
  if (!bytes || isNaN(bytes)) return 'نامشخص';
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i];
}

// Media type matcher
const VIDEO_EXTENSIONS = ['.mp4', '.m3u8', '.webm', '.ts', '.mkv', '.flv', '.mov', '.avi', '.m4v', '.mpd'];
const VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/x-matroska',
  'video/quicktime',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/dash+xml',
  'video/mp2t'
];

function isVideoUrl(url, contentType = '') {
  if (!url || url.startsWith('chrome') || url.startsWith('about')) return false;
  
  const lowerUrl = url.toLowerCase().split('?')[0];
  const hasExt = VIDEO_EXTENSIONS.some(ext => lowerUrl.endsWith(ext) || lowerUrl.includes(ext + '?'));
  const hasMime = VIDEO_MIME_TYPES.some(mime => contentType.toLowerCase().includes(mime));
  
  return hasExt || hasMime;
}

function detectFormat(url, contentType) {
  const lowerUrl = url.toLowerCase();
  const lowerType = (contentType || '').toLowerCase();
  if (lowerUrl.includes('.m3u8') || lowerType.includes('mpegurl')) return 'HLS (m3u8)';
  if (lowerUrl.includes('.mpd') || lowerType.includes('dash')) return 'DASH (mpd)';
  if (lowerUrl.includes('.mp4') || lowerType.includes('mp4')) return 'MP4';
  if (lowerUrl.includes('.webm') || lowerType.includes('webm')) return 'WebM';
  if (lowerUrl.includes('.ts') || lowerType.includes('mp2t')) return 'TS Stream';
  return 'Video Stream';
}

function addVideo(tabId, videoData) {
  if (!tabId || tabId < 0) return;

  return serial(async () => {
    const videos = await getVideos(tabId);
    const key = videoData.url.split('#')[0];

    if (!videos[key]) {
      videos[key] = videoData;
      await store.set({ [tabKey(tabId)]: videos });
      updateBadge(tabId, Object.keys(videos).length);
    } else {
      // Update size/info if available
      const existing = videos[key];
      if (videoData.size && (!existing.size || existing.size === 'نامشخص')) {
        existing.size = videoData.size;
        existing.sizeRaw = videoData.sizeRaw;
        await store.set({ [tabKey(tabId)]: videos });
      }
    }
  });
}

// File extension for a download: known MIME type first, then the URL path, else mp4.
const MIME_EXTENSIONS = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/webm': 'webm',
  'video/ogg': 'ogv',
  'audio/ogg': 'ogg',
  'video/x-matroska': 'mkv',
  'video/quicktime': 'mov',
  'video/x-flv': 'flv',
  'video/x-msvideo': 'avi',
  'video/x-m4v': 'm4v',
  'video/mp2t': 'ts',
  'application/vnd.apple.mpegurl': 'm3u8',
  'application/x-mpegurl': 'm3u8',
  'audio/mpegurl': 'm3u8',
  'audio/x-mpegurl': 'm3u8',
  'application/dash+xml': 'mpd',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac'
};
const URL_EXTENSIONS = new Set(Object.values(MIME_EXTENSIONS).concat(['oga', 'opus']));

function mediaExtension(url, contentType) {
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();
  if (MIME_EXTENSIONS[mime]) return MIME_EXTENSIONS[mime];
  let pathname = '';
  try { pathname = new URL(url).pathname; } catch (e) {}
  const match = pathname.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match && URL_EXTENSIONS.has(match[1]) ? match[1] : 'mp4';
}

function withExtension(name, url, contentType) {
  const ext = '.' + mediaExtension(url, contentType);
  return name.toLowerCase().endsWith(ext) ? name : name + ext;
}

function updateBadge(tabId, count) {
  chrome.action.setBadgeText({
    tabId: tabId,
    text: count > 0 ? count.toString() : ''
  });
  chrome.action.setBadgeBackgroundColor({
    tabId: tabId,
    color: '#0284c7'
  });
}

// Sniff network responses for video headers
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    
    let contentType = '';
    let contentLength = 0;
    
    if (details.responseHeaders) {
      for (const header of details.responseHeaders) {
        const name = header.name.toLowerCase();
        if (name === 'content-type') {
          contentType = header.value || '';
        } else if (name === 'content-length') {
          contentLength = parseInt(header.value, 10) || 0;
        }
      }
    }
    
    if (isVideoUrl(details.url, contentType)) {
      const format = detectFormat(details.url, contentType);
      const videoData = {
        id: details.requestId || Math.random().toString(36).substring(2),
        url: details.url,
        title: (details.url.split('/').pop().split('?')[0]) || 'Video File',
        format: format,
        size: contentLength > 0 ? formatBytes(contentLength) : 'نامشخص',
        sizeRaw: contentLength,
        type: contentType,
        timestamp: Date.now()
      };
      
      addVideo(details.tabId, videoData);
    }
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

// Listen to DOM sniffer messages from content.js
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab ? sender.tab.id : null;
  
  if (message.action === 'VIDEO_FOUND' && tabId) {
    message.videos.forEach(v => addVideo(tabId, v));
    sendResponse({ success: true });
    return true;
  }
  
  if (message.action === 'GET_VIDEOS') {
    const requestedTabId = message.tabId || tabId;
    serial(() => getVideos(requestedTabId))
      .then((videos) => sendResponse({ videos: Object.values(videos) }))
      .catch(() => sendResponse({ videos: [] }));
    return true;
  }
  
  if (message.action === 'CLEAR_VIDEOS') {
    if (tabId) {
      clearVideos(tabId);
      updateBadge(tabId, 0);
    }
    sendResponse({ success: true });
    return true;
  }
  
  if (message.action === 'DOWNLOAD_VIDEO') {
    chrome.downloads.download({
      url: message.url,
      filename: withExtension(message.filename || 'video', message.url, message.type),
      saveAs: true
    }, (downloadId) => {
      sendResponse({ downloadId: downloadId });
    });
    return true;
  }
});

// Clean up stored list when tab is closed or navigated
chrome.tabs.onRemoved.addListener((tabId) => {
  clearVideos(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    clearVideos(tabId);
    updateBadge(tabId, 0);
  }
});
