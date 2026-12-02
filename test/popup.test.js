// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8');

// Just enough DOM for popup.js. Every innerHTML write is recorded.
function fakeDom() {
  const htmlWrites = [];
  function el(tag) {
    const node = {
      tag, className: '', title: '', style: {}, children: [], listeners: {}, attrs: {}, _text: '',
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v); this.children = []; },
      set innerHTML(v) { htmlWrites.push(String(v)); this._text = ''; this.children = []; },
      appendChild(c) { this.children.push(c); return c; },
      append(...cs) { cs.forEach((c) => this.children.push(typeof c === 'string' ? Object.assign(el('#text'), { _text: c }) : c)); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      addEventListener(type, fn) { this.listeners[type] = fn; }
    };
    return node;
  }
  const byId = { videoList: el('div'), emptyState: el('div'), detectedCount: el('span'), refreshBtn: el('button') };
  const document = {
    listeners: {},
    getElementById: (id) => byId[id],
    createElement: el,
    querySelectorAll: () => [],
    addEventListener(type, fn) { this.listeners[type] = fn; }
  };
  const all = (n) => [n, ...n.children.flatMap(all)];
  return { document, byId, htmlWrites, all };
}

const EVIL = {
  url: 'https://evil.test/a.webm?x="><img src=x onerror=alert(1)>',
  title: 'clip.webm',
  format: '<b>fmt</b>',
  size: '<i>size</i>',
  type: 'video/webm'
};

async function openPopup(videos) {
  const dom = fakeDom();
  const sent = [];
  const chrome = {
    tabs: { query: async () => [{ id: 5 }] },
    runtime: {
      sendMessage(msg, cb) {
        sent.push(msg);
        if (msg.action === 'GET_VIDEOS') cb({ videos });
      }
    }
  };
  const ctx = vm.createContext({ document: dom.document, chrome, setTimeout, navigator: { clipboard: { writeText() {} } } });
  vm.runInContext(SOURCE, ctx);
  await dom.document.listeners.DOMContentLoaded();
  await new Promise((r) => setTimeout(r, 0));
  return { ...dom, sent };
}

test('untrusted video fields never reach innerHTML', async () => {
  const { htmlWrites, byId, all } = await openPopup([EVIL]);
  for (const html of htmlWrites) {
    assert.ok(!/<img|<b>|<i>/.test(html), `untrusted markup written via innerHTML: ${html.trim().slice(0, 200)}`);
  }
  const text = byId.videoList.textContent;
  assert.ok(text.includes('<b>fmt</b>') && text.includes('<i>size</i>'), 'fields should be shown as plain text');
  const title = all(byId.videoList).find((n) => n.className === 'video-title');
  assert.strictEqual(title.title, EVIL.url);
});

test('download button sends the raw URL, a base filename and the MIME type', async () => {
  const { byId, all, sent } = await openPopup([EVIL]);
  const btn = all(byId.videoList).find((n) => /download-btn/.test(n.className));
  assert.ok(btn, 'download button rendered');
  btn.listeners.click({ currentTarget: btn });
  const msg = sent.find((m) => m.action === 'DOWNLOAD_VIDEO');
  assert.strictEqual(msg.url, EVIL.url);
  assert.strictEqual(msg.filename, 'clip.webm'); // background adds the extension only if missing
  assert.strictEqual(msg.type, 'video/webm');
});
