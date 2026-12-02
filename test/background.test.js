// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));

function memoryArea(backing) {
  return {
    async get(keys) {
      if (keys == null) return { ...backing };
      const out = {};
      for (const k of [].concat(keys)) if (k in backing) out[k] = structuredClone(backing[k]);
      return out;
    },
    async set(items) { for (const [k, v] of Object.entries(items)) backing[k] = structuredClone(v); },
    async remove(keys) { for (const k of [].concat(keys)) delete backing[k]; }
  };
}

// Loads background.js in a fresh context, like a service-worker (re)start.
// `backing` is the storage that survives the restart.
function startWorker(backing) {
  const on = {};
  const hook = (name) => ({ addListener: (fn) => { on[name] = fn; } });
  const downloads = [];
  const chrome = {
    storage: { session: memoryArea(backing) },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    webRequest: { onHeadersReceived: hook('headers') },
    runtime: { onMessage: hook('message'), onStartup: hook('startup') },
    tabs: { onRemoved: hook('removed'), onUpdated: hook('updated') },
    downloads: { download: (opts, cb) => { downloads.push(opts); cb && cb(1); } }
  };
  const ctx = vm.createContext({ chrome, console, setTimeout, structuredClone, URL });
  vm.runInContext(SOURCE, ctx);
  // JSON round-trip mirrors Chrome's message serialisation (and leaves the vm realm).
  const send = (message, sender = {}) => new Promise((resolve) => on.message(message, sender, (r) => resolve(JSON.parse(JSON.stringify(r)))));
  return { on, send, downloads, ctx };
}

function sniff(worker, tabId, url, contentType = 'video/mp4') {
  worker.on.headers({
    tabId, url, requestId: url,
    responseHeaders: [{ name: 'Content-Type', value: contentType }, { name: 'Content-Length', value: '2048' }]
  });
}

test('detected media survives a service-worker restart', async () => {
  const backing = {};
  const first = startWorker(backing);
  sniff(first, 7, 'https://cdn.test/a.mp4');
  sniff(first, 7, 'https://cdn.test/b.webm', 'video/webm');
  await tick();

  const restarted = startWorker(backing); // in-memory state is gone, storage is not
  const { videos } = await restarted.send({ action: 'GET_VIDEOS', tabId: 7 });
  assert.deepStrictEqual(videos.map((v) => v.url), ['https://cdn.test/a.mp4', 'https://cdn.test/b.webm']);
});

test('many rapid detections are all kept (no lost writes)', async () => {
  const backing = {};
  const w = startWorker(backing);
  for (let i = 0; i < 20; i++) sniff(w, 3, `https://cdn.test/${i}.mp4`);
  const { videos } = await w.send({ action: 'GET_VIDEOS', tabId: 3 });
  assert.strictEqual(videos.length, 20);
});

test('tab close and navigation clear the stored list', async () => {
  const backing = {};
  const w = startWorker(backing);
  sniff(w, 1, 'https://cdn.test/x.mp4');
  sniff(w, 2, 'https://cdn.test/y.mp4');
  await tick();
  w.on.removed(1);
  w.on.updated(2, { status: 'loading' });
  await tick();
  assert.deepStrictEqual((await w.send({ action: 'GET_VIDEOS', tabId: 1 })).videos, []);
  assert.deepStrictEqual((await w.send({ action: 'GET_VIDEOS', tabId: 2 })).videos, []);
  assert.deepStrictEqual(Object.keys(backing), []);
});

test('download filename gets the real media extension', async () => {
  const w = startWorker({});
  const cases = [
    [{ url: 'https://cdn.test/v/clip.webm?sig=1', filename: 'clip' }, 'clip.webm'],
    [{ url: 'https://cdn.test/v/clip.webm', filename: 'clip.webm' }, 'clip.webm'],
    [{ url: 'https://cdn.test/live/index.m3u8', filename: 'Course/01 - Intro' }, 'Course/01 - Intro.m3u8'],
    [{ url: 'https://cdn.test/song.MP3', filename: 'song' }, 'song.mp3'],
    [{ url: 'https://cdn.test/stream?id=9', filename: 'track', type: 'audio/mp4' }, 'track.m4a'],
    [{ url: 'https://cdn.test/stream?id=9', filename: 'v', type: 'video/webm; codecs="vp9"' }, 'v.webm'],
    [{ url: 'https://cdn.test/watch.php', filename: 'unknown' }, 'unknown.mp4']
  ];
  for (const [msg] of cases) await w.send({ action: 'DOWNLOAD_VIDEO', ...msg });
  assert.deepStrictEqual(w.downloads.map((d) => d.filename), cases.map(([, want]) => want));
});
