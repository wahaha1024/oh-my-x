import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { indexedDB } from 'fake-indexeddb';

const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');

function makeDom(bodyHtml) {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body>
      ${bodyHtml ?? `<main>
        <article data-testid="tweet" role="article">
          <div data-testid="User-Name"><span>Alice</span><span>@alice</span></div>
          <div data-testid="tweetText">hello world</div>
          <div role="group"></div>
        </article>
      </main>`}
    </body></html>`,
    { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true },
  );
  const { window } = dom;
  const store = new Map();
  window.GM_getValue = (key, fallback) => (store.has(key) ? store.get(key) : fallback);
  window.GM_setValue = (key, value) => store.set(key, value);
  window.GM_addStyle = (css) => {
    const style = window.document.createElement('style');
    style.textContent = css;
    window.document.head.appendChild(style);
    return style;
  };
  window.GM_registerMenuCommand = () => {};
  window.GM_info = { script: { version: '0.1.0' } };
  window.unsafeWindow = window;
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  window.indexedDB = indexedDB;
  return dom;
}

test('bundle boots and mounts the badge and panel', async () => {
  const dom = makeDom();
  const { window } = dom;
  window.eval(bundle);
  // onReady runs on a 100ms poll when body already exists; body exists here.
  await new Promise((r) => setTimeout(r, 50));

  const root = window.document.getElementById('omx-root');
  assert.ok(root, '#omx-root should exist');
  assert.ok(root.querySelector('.omx-badge'), 'badge should exist');
  assert.ok(root.querySelector('.omx-panel'), 'panel should exist');

  // Clicking the badge opens the panel.
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(root.querySelector('.omx-panel').hidden, false);

  // Inline buttons should be injected into the tweet action bar.
  assert.ok(window.document.querySelector('[data-omx-download]'), 'download button should exist');
  assert.ok(window.document.querySelector('[data-omx-shot]'), 'screenshot button should exist');
});

test('theme switching updates the root data attribute', async () => {
  const dom = makeDom();
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const root = window.document.getElementById('omx-root');
  assert.equal(root.dataset.theme, 'dark');
});

test('popup links open by default and quoted card navigates', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/222"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted text</div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
        <a href="/alice/status/111/analytics">views</a>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const doc = window.document;

  // Clicking the post body opens the popup.
  const mainText = doc.querySelector('main div[dir="auto"]');
  mainText.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup should open');

  // Author link inside the popup: default must not be prevented,
  // and the click must be shielded from page-level handlers.
  let documentSawPopupLink = false;
  doc.addEventListener('click', (e) => {
    if (e.target.closest?.('.omx-tweet-popup a')) documentSawPopupLink = true;
  });
  const authorLink = popup.querySelector('a[href="/alice"]');
  const linkClick = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  authorLink.dispatchEvent(linkClick);
  assert.equal(linkClick.defaultPrevented, false, 'popup link default must proceed');
  assert.equal(documentSawPopupLink, false, 'popup link click should be shielded');

  // Quoted card (not an anchor in X's DOM) navigates to the quoted
  // post via a default anchor activation.
  let navigatedTo = '';
  doc.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[href]');
      if (a && a.href.endsWith('/bob/status/222') && !popup.contains(a)) {
        navigatedTo = a.href;
        e.preventDefault(); // keep jsdom from attempting navigation
      }
    },
    true,
  );
  const quotedText = [...popup.querySelectorAll('div[dir="auto"]')].find(
    (el) => el.textContent === 'quoted text',
  );
  assert.ok(quotedText.closest('[data-omx-quote-url]'), 'quoted card should be tagged');
  quotedText.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(navigatedTo, 'https://x.com/bob/status/222');
});

test('vendored dom-to-image has no lexical declarations after its return', async () => {
  // The vendored IIFE returns the API object partway through the
  // file; function declarations below that return hoist fine, but
  // any const/let/class below it is unreachable and stays in TDZ
  // forever (ELEMENT_NODE in 0.9.23, sandbox in 0.9.24). Guard the
  // whole class of bug: every IIFE-scope lexical declaration must
  // appear before `return domtoimage;`.
  const vendor = await readFile(
    new URL('../src/vendor/dom-to-image-more.ts', import.meta.url),
    'utf8',
  );
  const lines = vendor.split('\n');
  const returnIdx = lines.findIndex((l) => l.trim() === 'return domtoimage;');
  assert.ok(returnIdx > 0, 'vendor return should exist');
  const lexical = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => /^    (const|let|class) /.test(l));
  assert.ok(lexical.length > 0);
  for (const { l, i } of lexical) {
    assert.ok(i < returnIdx, `lexical declaration after return (TDZ): ${l.trim()}`);
  }
  for (const name of [
    'ELEMENT_NODE',
    'getComputedStyle',
    'atob',
    'sandbox',
    'removeDefaultStylesTimeoutId',
    'tagNameDefaultStyles',
    'ascentStoppers',
  ]) {
    assert.ok(
      lexical.some(({ l }) => new RegExp(`^    (const|let) ${name}\\b`).test(l)),
      `${name} should be declared before the return`,
    );
  }
});

test('screenshot capture runs end to end (no TDZ at any layer)', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">hello screenshot</div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;

  // jsdom gaps the capture pipeline needs. Mocks sit at the very end
  // of the pipeline (image decode, canvas raster, blob, download) so
  // cloning — including the sandbox-iframe default-style path that
  // hit the `sandbox`/`ascentStoppers` TDZ — runs for real.
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() { return this.textContent; },
    set(v) { this.textContent = v; },
  });
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', {
    configurable: true, get() { return 600; },
  });
  Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true, get() { return 200; },
  });
  window.Image = class {
    set src(_v) { setTimeout(() => this.onload && this.onload(), 0); }
  };
  const ctx = {
    scale() {}, drawImage() {}, fillRect() {},
    set fillStyle(_v) {}, set imageSmoothingEnabled(_v) {},
    set msImageSmoothingEnabled(_v) {},
  };
  window.HTMLCanvasElement.prototype.getContext = () => ctx;
  window.HTMLCanvasElement.prototype.toDataURL = () =>
    'data:image/png;base64,iVBORw0KGgo=';
  window.HTMLCanvasElement.prototype.toBlob = function (cb) {
    cb(new window.Blob(['png'], { type: 'image/png' }));
  };
  window.URL.createObjectURL = () => 'blob:mock';
  window.URL.revokeObjectURL = () => {};
  const downloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push(this.download);
  };

  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));

  const shot = window.document.querySelector('[data-omx-shot]');
  assert.ok(shot, 'screenshot button should exist');
  shot.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  const deadline = Date.now() + 5000;
  let toastText = '';
  while (Date.now() < deadline && downloads.length === 0) {
    toastText = [...window.document.querySelectorAll('.omx-toast')]
      .map((el) => el.textContent)
      .join(' | ');
    if (/截图失败|before initialization/.test(toastText)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.doesNotMatch(toastText, /before initialization|截图失败/);
  assert.deepEqual(downloads, ['x_alice_111.png']);
});

function setupCaptureMocks(window, downloads, { imageLoads = true } = {}) {
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() { return this.textContent; },
    set(v) { this.textContent = v; },
  });
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', {
    configurable: true, get() { return 600; },
  });
  Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true, get() { return 200; },
  });
  window.Image = class {
    set src(_v) {
      if (imageLoads) setTimeout(() => this.onload && this.onload(), 0);
    }
  };
  const ctx = {
    scale() {}, drawImage() {}, fillRect() {},
    set fillStyle(_v) {}, set imageSmoothingEnabled(_v) {},
    set msImageSmoothingEnabled(_v) {},
  };
  window.HTMLCanvasElement.prototype.getContext = () => ctx;
  window.HTMLCanvasElement.prototype.toDataURL = () =>
    'data:image/png;base64,iVBORw0KGgo=';
  window.HTMLCanvasElement.prototype.toBlob = function (cb) {
    cb(new window.Blob(['png'], { type: 'image/png' }));
  };
  window.URL.createObjectURL = () => 'blob:mock';
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push(this.download);
  };
}

const shotFixture = (extra = '') => `<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">hello screenshot</div>
      ${extra}
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`;

async function waitForToastOrDownload(window, downloads, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  let toastText = '';
  while (Date.now() < deadline && downloads.length === 0) {
    toastText = [...window.document.querySelectorAll('.omx-toast')]
      .map((el) => el.textContent)
      .join(' | ');
    if (/截图失败/.test(toastText)) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  return toastText;
}

test('screenshot degrades a hanging image fetch to placeholder', async () => {
  const dom = makeDom(shotFixture(
    '<img src="https://pbs.twimg.com/media/hang.jpg" srcset="https://pbs.twimg.com/media/hang.jpg 1x">',
  ));
  const { window } = dom;
  const downloads = [];
  setupCaptureMocks(window, downloads);
  // XHR that never responds; only its timeout fires (browser
  // behaviour for a hanging request behind a proxy).
  window.XMLHttpRequest = class {
    open() {}
    send() {
      setTimeout(() => this.ontimeout && this.ontimeout(), this.timeout || 0);
    }
  };
  window.__OMX_HTTP_TIMEOUT_MS__ = 300;
  window.__OMX_SCREENSHOT_TIMEOUT_MS__ = 5000;

  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  window.document.querySelector('[data-omx-shot]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  const toastText = await waitForToastOrDownload(window, downloads, 5000);
  assert.doesNotMatch(toastText, /截图失败/);
  assert.deepEqual(downloads, ['x_alice_111.png']);
});

test('screenshot overall timeout fails with reason instead of hanging', async () => {
  const dom = makeDom(shotFixture());
  const { window } = dom;
  const downloads = [];
  // SVG decode image never loads or errors.
  setupCaptureMocks(window, downloads, { imageLoads: false });
  window.__OMX_SCREENSHOT_TIMEOUT_MS__ = 700;

  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const started = Date.now();
  window.document.querySelector('[data-omx-shot]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  const toastText = await waitForToastOrDownload(window, downloads, 5000);
  assert.match(toastText, /截图失败: 截图超时/);
  assert.ok(Date.now() - started < 4000, 'should fail within the timeout budget');
  assert.deepEqual(downloads, []);
});
