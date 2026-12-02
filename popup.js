// Super Video Downloader - Popup Script

document.addEventListener('DOMContentLoaded', async () => {
  const videoList = document.getElementById('videoList');
  const emptyState = document.getElementById('emptyState');
  const detectedCount = document.getElementById('detectedCount');
  const refreshBtn = document.getElementById('refreshBtn');

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  async function getCurrentTab() {
    const queryOptions = { active: true, currentWindow: true };
    const [tab] = await chrome.tabs.query(queryOptions);
    return tab;
  }

  async function loadVideos() {
    const tab = await getCurrentTab();
    if (!tab) return;

    chrome.runtime.sendMessage({ action: 'GET_VIDEOS', tabId: tab.id }, (response) => {
      if (!response || !response.videos || response.videos.length === 0) {
        emptyState.style.display = 'block';
        videoList.innerHTML = '';
        videoList.appendChild(emptyState);
        detectedCount.textContent = 'ویدیویی شناسایی نشد (ویدیو را پخش کنید)';
        return;
      }

      emptyState.style.display = 'none';
      videoList.innerHTML = '';
      detectedCount.textContent = `${response.videos.length} ویدیوی آماده دانلود پیدا شد`;

      response.videos.forEach((video, index) => {
        const card = document.createElement('div');
        card.className = 'video-card';

        let safeTitle = video.title || `Video_${index + 1}`;
        safeTitle = safeTitle.replace(/[\\/:*?"<>|]/g, '_').substring(0, 50);

        // Video fields come from web pages, so they are only ever set as text.
        const header = el('div', 'video-header');
        const titleEl = el('span', 'video-title', safeTitle);
        titleEl.title = video.url;
        header.append(titleEl, el('span', 'video-format-tag', video.format || 'MP4'));

        const meta = el('div', 'video-meta');
        meta.append(el('span', '', `حجم: ${video.size || 'نامشخص'}`), el('span', '', 'کیفیت: اصلی (HD)'));

        const downloadBtn = el('button', 'btn btn-primary download-btn', '⬇️ دانلود فایل');
        const copyBtn = el('button', 'btn btn-outline copy-btn', '📋 کپی لینک');
        const actions = el('div', 'video-actions');
        actions.append(downloadBtn, copyBtn);

        card.append(header, meta, actions);
        videoList.appendChild(card);

        downloadBtn.addEventListener('click', () => {
          // background.js adds the file extension from the URL / MIME type
          chrome.runtime.sendMessage({
            action: 'DOWNLOAD_VIDEO',
            url: video.url,
            filename: safeTitle,
            type: video.type
          });

          downloadBtn.textContent = '⏳ در حال دانلود...';
          setTimeout(() => {
            downloadBtn.textContent = '✅ شروع شد';
          }, 1500);
        });

        copyBtn.addEventListener('click', () => {
          navigator.clipboard.writeText(video.url);
          const originalText = copyBtn.textContent;
          copyBtn.textContent = '✅ کپی شد!';
          setTimeout(() => {
            copyBtn.textContent = originalText;
          }, 1500);
        });
      });
    });
  }

  refreshBtn.addEventListener('click', () => {
    loadVideos();
  });

  // Initial load
  loadVideos();
});
