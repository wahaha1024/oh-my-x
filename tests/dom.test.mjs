import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { indexedDB } from 'fake-indexeddb';

const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');

function makeDom(bodyHtml, seedSettings, url) {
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
    { url: url ?? 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true },
  );
  const { window } = dom;
  const store = new Map();
  if (seedSettings) store.set('ohmyx.settings.v1', seedSettings);
  window.GM_getValue = (key, fallback) => (store.has(key) ? store.get(key) : fallback);
  window.GM_setValue = (key, value) => store.set(key, value);
  window.__gmStore = store;
  window.GM_addStyle = (css) => {
    const style = window.document.createElement('style');
    style.textContent = css;
    window.document.head.appendChild(style);
    return style;
  };
  window.GM_registerMenuCommand = () => {};
  // placeholder.json must go via GM (page fetch is CSP-blocked on X)
  window.GM_xmlhttpRequest = (d) => {
    if (String(d.url).includes('placeholder.json')) {
      d.onload?.({ status: 200, responseText: JSON.stringify({ TweetDetail: { queryId: 'qid12345' } }) });
    } else d.onerror?.(new Error('unexpected GM ' + d.url));
    return { abort() {} };
  };
  window.GM_info = { script: { version: '0.1.0' } };
  window.unsafeWindow = window;
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  window.indexedDB = indexedDB;
  return dom;
}



// window.__omx is read-only (no updateSettings/patchSection/
// importSettings — page scripts must not persist settings or
// custom-JS code through it). Tests flip settings through the
// cross-tab sync route instead: write the GM store and dispatch
// the `storage` event the sandbox adopts external settings from
// (registered when no GM_addValueChangeListener exists, as in
// this harness). Patches accumulate per window on top of the
// seed, mirroring a second tab saving whole-object settings.
const externalSettingsByWindow = new WeakMap();
function deepMergeSettings(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) &&
      out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])
        ? deepMergeSettings(out[k], v)
        : v;
  }
  return out;
}
function applyExternalSettings(window, patch) {
  const prev =
    externalSettingsByWindow.get(window) ??
    structuredClone(window.__gmStore.get('ohmyx.settings.v1') ?? {});
  const next = deepMergeSettings(prev, patch);
  externalSettingsByWindow.set(window, next);
  window.__gmStore.set('ohmyx.settings.v1', structuredClone(next));
  const ev = new window.Event('storage');
  Object.assign(ev, { key: 'ohmyx.settings.v1', newValue: JSON.stringify(next) });
  window.dispatchEvent(ev);
  return next;
}
const patchSectionVia = (window, section, patch) =>
  applyExternalSettings(window, { [section]: patch });
const updateSettingsVia = (window, patch) => applyExternalSettings(window, patch);

// v0.9.33: read-later/copy-link/screenshot live in the action-bar
// overflow menu; open it and click the item with the given label.
function clickOverflowItem(window, label) {
  const more = window.document.querySelector('[data-omx-more]');
  assert.ok(more, 'overflow button should exist');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const item = [...window.document.querySelectorAll('.omx-inline-menu-item')]
    .find((el) => el.textContent.includes(label));
  assert.ok(item, `overflow item ${label} should exist`);
  item.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  return item;
}
const clickShot = (window) => clickOverflowItem(window, '保存帖子截图');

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

  // Inline buttons: copy + overflow resident; download only with
  // media (this fixture is text-only, so no download button);
  // screenshot lives in the overflow menu (v0.9.33).
  assert.equal(window.document.querySelector('[data-omx-download]'), null, 'text-only post: no download button');
  assert.ok(window.document.querySelector('[data-omx-copytext]'), 'copy button should exist');
  assert.ok(window.document.querySelector('[data-omx-more]'), 'overflow button should exist');
  assert.equal(window.document.querySelector('[data-omx-shot]'), null, 'no resident screenshot button');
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

  clickShot(window);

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
  clickShot(window);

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
  clickShot(window);

  const toastText = await waitForToastOrDownload(window, downloads, 5000);
  assert.match(toastText, /截图失败: 截图超时/);
  assert.ok(Date.now() - started < 4000, 'should fail within the timeout budget');
  assert.deepEqual(downloads, []);
});

function captureCardNavigation(window, popup) {
  const navigations = [];
  window.document.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[href]');
      if (a && !popup.contains(a)) {
        navigations.push(a.href);
        e.preventDefault(); // keep jsdom from attempting navigation
      }
    },
    true,
  );
  return navigations;
}

test('popup standalone article card navigates to own permalink', async () => {
  const dom = makeDom(`<main>
    <article data-testid="tweet" role="article">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div data-testid="tweetText">main text</div>
      <div class="article-card">
        <div data-testid="article-cover-image" role="img" aria-label="文章"></div>
        <div class="article-title">Article title</div>
        <div>Article excerpt</div>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const doc = window.document;
  doc.querySelector('[data-testid="tweetText"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup should open');
  const title = popup.querySelector('.article-title');
  assert.equal(
    title.closest('[data-omx-article-url]')?.dataset.omxArticleUrl,
    'https://x.com/alice/status/111',
  );
  const navigations = captureCardNavigation(window, popup);
  title.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(navigations, ['https://x.com/alice/status/111']);
});

const quotedArticleFixture = `<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div role="link" tabindex="0" class="quote-card">
        <div><span>Bob</span><span>@bob</span></div>
        <div class="article-card">
          <div aria-label="文章封面图片"></div>
          <div class="article-title">Quoted article title</div>
          <div>Quoted article excerpt</div>
        </div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
        <a href="/alice/status/111/analytics">views</a>
      </div>
    </article></div>
  </main>`;

test('popup quoted article card resolves target from React props', async () => {
  const dom = makeDom(quotedArticleFixture);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const doc = window.document;
  // Native X wires the quote container through React; the link
  // pathname lives in its props, not in any DOM anchor.
  doc.querySelector('main .quote-card')['__reactProps$test'] = {
    children: [{ props: { href: '/alice/status/111' } }],
    link: { pathname: '/bob/status/222' },
  };
  doc.querySelector('main div[dir="auto"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup should open');
  const title = popup.querySelector('.article-title');
  const card = title.closest('[data-omx-article-url]');
  assert.equal(card?.dataset.omxArticleUrl, 'https://x.com/bob/status/222');
  assert.equal(card?.dataset.omxQuoteUrl, 'https://x.com/bob/status/222');
  assert.equal(card?.hasAttribute('data-omx-article-pending'), false);
  const navigations = captureCardNavigation(window, popup);
  title.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(navigations, ['https://x.com/bob/status/222']);
});

test('popup quoted article card falls back to TweetDetail quoted_status', async () => {
  const dom = makeDom(quotedArticleFixture);
  const { window } = dom;
  const sample = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{
          type: 'TimelineAddEntries',
          entries: [
            {
              entryId: 'tweet-111',
              content: { itemContent: { tweet_results: { result: {
                rest_id: '111',
                core: { user_results: { result: { core: { screen_name: 'alice' } } } },
                legacy: {
                  full_text: 'main text',
                  quoted_status_permalink: {
                    expanded: 'https://twitter.com/bob/status/222',
                  },
                },
                quoted_status_result: { result: {
                  rest_id: '222',
                  core: { user_results: { result: { core: { screen_name: 'bob' } } } },
                  legacy: { full_text: 'quoted article post' },
                } },
              } } } },
            },
            {
              entryId: 'tweet-333',
              content: { itemContent: { tweet_results: { result: {
                rest_id: '333',
                core: { user_results: { result: { core: { screen_name: 'carol' } } } },
                legacy: { full_text: 'a reply' },
              } } } },
            },
          ],
        }],
      },
    },
  };
  window.document.cookie = 'ct0=test-token';
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) {
      return { ok: false, status: 404, text: async () => '' };
    }
    if (u.includes('placeholder.json')) throw new Error('CSP blocked placeholder fetch');
    if (u.includes('/graphql/')) {
      return {
        ok: true,
        json: async () => sample,
        clone: () => ({ text: async () => JSON.stringify(sample) }),
      };
    }
    throw new Error('unexpected fetch ' + u);
  };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const doc = window.document;
  doc.querySelector('main div[dir="auto"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup should open');
  const title = popup.querySelector('.article-title');
  const card = title.closest('[data-omx-article-url]');
  // Before TweetDetail answers: pending, outer permalink placeholder
  // (never a dead click).
  assert.equal(card?.dataset.omxArticleUrl, 'https://x.com/alice/status/111');
  assert.equal(card?.dataset.omxArticlePending, '1');

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(card?.dataset.omxArticleUrl, 'https://x.com/bob/status/222');
  assert.equal(card?.dataset.omxQuoteUrl, 'https://x.com/bob/status/222');
  assert.equal(card?.hasAttribute('data-omx-article-pending'), false);
  assert.match(popup.textContent, /a reply/);
  const navigations = captureCardNavigation(window, popup);
  title.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(navigations, ['https://x.com/bob/status/222']);
});

test('media shells: outer aspect containers are capped, cards are not', async () => {
  const post = (id, inner) => `
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/${id}"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">post ${id}</div>
      <div class="stale-tag omx-media-frame omx-media-cap omx-media-shell">reused node</div>
      ${inner}
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>`;
  const dom = makeDom(`<main>
    ${post(201, `<div class="flex flex-col">
      <div class="video-outer group relative w-full overflow-hidden rounded-md">
        <div class="video-inner relative overflow-hidden w-full">
          <div role="group"><div class="relative isolate flex aspect-video h-full">
            <video src="https://video.twimg.com/v.mp4"></video>
          </div></div>
        </div>
      </div>
    </div>`)}
    ${post(202, `<div class="flex flex-col">
      <div class="carousel-parent relative w-full">
        <div class="carousel-absolute absolute inset-0 overflow-hidden">
          <div class="carousel-track flex h-full w-full">
            <div class="relative overflow-hidden"><img src="https://pbs.twimg.com/media/a.jpg"></div>
            <div class="relative overflow-hidden"><img src="https://pbs.twimg.com/media/b.jpg"></div>
          </div>
        </div>
      </div>
    </div>`)}
    ${post(203, `<div class="flex flex-col">
      <a class="link-card flex flex-col" href="https://example.com/story">
        <div class="card-cover relative overflow-hidden aspect-video">
          <img src="https://pbs.twimg.com/card_img/123.jpg">
        </div>
        <div>A long link card title that keeps going with an excerpt below it</div>
      </a>
    </div>`)}
    ${post(204, `<div class="flex flex-col">
      <div class="article-card flex flex-col">
        <div class="article-cover-shell relative overflow-hidden aspect-video">
          <div data-testid="article-cover-image" role="img" aria-label="文章"></div>
        </div>
        <div>Article title</div>
        <div>A long article excerpt that keeps going well past sixty characters here</div>
      </div>
    </div>`)}
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  const has = (sel, cls) => doc.querySelector(sel)?.classList.contains(cls);

  // Video: the OUTER aspect container is the frame + shell, so its
  // reserved height follows the cap instead of leaving blank.
  assert.equal(has('.video-outer', 'omx-media-frame'), true);
  assert.equal(has('.video-outer', 'omx-media-shell'), true);
  assert.equal(has('.video-outer', 'omx-media-cap'), true);
  assert.equal(has('.video-inner', 'omx-media-cap'), true);
  assert.equal(has('.video-inner', 'omx-media-frame'), false);

  // Carousel: absolute layer and its positioned parent are shells;
  // the parent is the (multi) frame, height-capped but not narrowed.
  assert.equal(has('.carousel-parent', 'omx-media-frame'), true);
  assert.equal(has('.carousel-parent', 'omx-media-shell'), true);
  assert.equal(has('.carousel-parent', 'omx-multi-photo'), true);
  assert.equal(has('.carousel-absolute', 'omx-media-shell'), true);
  assert.equal(has('.carousel-absolute', 'omx-media-cap'), true);

  // Link card / article cover: only the cover box is the frame;
  // the card holding title/excerpt text is never capped.
  assert.equal(has('.card-cover', 'omx-media-frame'), true);
  assert.equal(has('.link-card', 'omx-media-frame'), false);
  assert.equal(has('.link-card', 'omx-media-cap'), false);
  assert.equal(has('.article-cover-shell', 'omx-media-frame'), true);
  assert.equal(has('.article-card', 'omx-media-frame'), false);
  assert.equal(has('.article-card', 'omx-media-cap'), false);

  // Stale tags on React-reused nodes are cleaned up.
  assert.equal(has('.stale-tag', 'omx-media-frame'), false);
  assert.equal(has('.stale-tag', 'omx-media-cap'), false);
  assert.equal(has('.stale-tag', 'omx-media-shell'), false);

  // Post roots themselves are never frames.
  for (const el of doc.querySelectorAll('[role="article"]')) {
    assert.equal(el.classList.contains('omx-media-frame'), false);
  }
});

function tweetResult(id, author, text, legacyExtra = {}) {
  return {
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: author, name: author } } } },
    legacy: { full_text: text, ...legacyExtra },
  };
}

function detailPayload(entries, instructionType = 'TimelineAddEntries') {
  return {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{ type: instructionType, entries }],
      },
    },
  };
}

function tweetEntry(id, result, entryId = `tweet-${id}`) {
  return { entryId, content: { itemContent: { tweet_results: { result } } } };
}

async function openPopupWithFetch(graphqlHandler) {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div role="group" aria-label="9 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.document.cookie = 'ct0=test-token';
  const graphqlUrls = [];
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) return { ok: false, status: 404, text: async () => '' };
    if (u.includes('placeholder.json')) throw new Error('CSP blocked placeholder fetch');
    if (u.includes('/graphql/')) {
      graphqlUrls.push(u);
      const payload = graphqlHandler(u, graphqlUrls.length);
      return { ok: true, status: 200, json: async () => payload };
    }
    throw new Error('unexpected fetch ' + u);
  };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const doc = window.document;
  doc.querySelector('main div[dir="auto"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup should open');
  return { window, doc, popup, graphqlUrls };
}

test('comments: module instructions and pin entry shapes parse', async () => {
  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelinePinEntry',
            entry: tweetEntry('111', tweetResult('111', 'alice', 'main text')),
          },
          {
            type: 'TimelineAddToModule',
            entries: [
              {
                entryId: 'conversationthread-333',
                content: {
                  items: [
                    { item: { itemContent: { tweet_results: { result: tweetResult('333', 'carol', 'module reply') } } } },
                  ],
                },
              },
              {
                entryId: 'cursor-bottom-abc',
                content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: 'CUR1' },
              },
            ],
          },
        ],
      },
    },
  };
  const { popup } = await openPopupWithFetch(() => payload);
  await new Promise((r) => setTimeout(r, 200));
  assert.match(popup.textContent, /module reply/);
  assert.ok(popup.querySelector('.omx-tp-comments-more'), 'load more should show');
  assert.doesNotMatch(popup.textContent, /暂无评论/);
});

test('comments: foreign reply shows Grok translation with original toggle', async () => {
  const reply = tweetResult('222', 'bob', 'This just worked for me, thank you so much!',
    { lang: 'en', in_reply_to_status_id_str: '111' });
  reply.grok_translated_post_with_availability = {
    is_available: true,
    data: {
      translation: '这个方法刚刚对我管用了，非常感谢！',
      preview_translation: '这个方法刚刚对我管用了',
      source_language: 'en',
      destination_language: 'zh',
      entities: { hashtags: [], symbols: [], urls: [], user_mentions: [] },
    },
  };
  const plain = tweetResult('333', 'carol', 'short reply',
    { lang: 'en', in_reply_to_status_id_str: '111' });
  plain.grok_translated_post_with_availability = { is_available: false };
  const payload = detailPayload([
    tweetEntry('111', tweetResult('111', 'alice', 'main text')),
    tweetEntry('222', reply),
    tweetEntry('333', plain),
  ]);
  const { window, popup } = await openPopupWithFetch(() => payload);
  await new Promise((r) => setTimeout(r, 250));
  const comments = [...popup.querySelectorAll('.omx-tp-comment')];
  assert.equal(comments.length, 2, 'both replies render');
  const textOf = (c) => c.querySelector('.omx-tp-comment-text').textContent;
  assert.equal(textOf(comments[0]), '这个方法刚刚对我管用了，非常感谢！',
    'translated text shown by default like native detail');
  assert.match(comments[0].textContent, /翻译自 英语/);
  const toggle = comments[0].querySelector('.omx-tp-comment-translate-toggle');
  assert.ok(toggle, 'toggle present');
  assert.equal(toggle.textContent, '显示原文');
  const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  toggle.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, true, 'toggle does not navigate the comment link');
  assert.equal(textOf(comments[0]), 'This just worked for me, thank you so much!',
    'toggle shows original');
  assert.equal(toggle.textContent, '显示翻译');
  toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(textOf(comments[0]), '这个方法刚刚对我管用了，非常感谢！',
    'toggle back to translation');
  assert.equal(textOf(comments[1]), 'short reply', 'unavailable translation stays original');
  assert.equal(comments[1].querySelector('.omx-tp-comment-translate-toggle'), null,
    'no toggle without translation');
  window.close();
});

test('comments: focal absent still yields replies, ancestors dropped', async () => {
  const payload = detailPayload([
    tweetEntry('100', tweetResult('100', 'zoe', 'ancestor post')),
    {
      entryId: 'conversationthread-333',
      content: {
        items: [
          { item: { itemContent: { tweet_results: { result: tweetResult('333', 'carol', 'direct reply', { in_reply_to_status_id_str: '111' }) } } } },
          { item: { itemContent: { tweet_results: { result: tweetResult('444', 'dan', 'nested reply', { in_reply_to_status_id_str: '333' }) } } } },
        ],
      },
    },
  ]);
  const { popup } = await openPopupWithFetch(() => payload);
  await new Promise((r) => setTimeout(r, 200));
  assert.match(popup.textContent, /direct reply/);
  assert.match(popup.textContent, /nested reply/);
  assert.doesNotMatch(popup.querySelector('.omx-tp-comments').textContent, /ancestor post/);
});

test('comments: GraphQL error retries next queryId source, not empty', async () => {
  const good = detailPayload([
    tweetEntry('111', tweetResult('111', 'alice', 'main text')),
    tweetEntry('333', tweetResult('333', 'carol', 'recovered reply')),
  ]);
  const { popup, graphqlUrls } = await openPopupWithFetch((url) =>
    url.includes('/qid12345/')
      ? { errors: [{ message: 'stale query' }], data: null }
      : good,
  );
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(graphqlUrls.length >= 2, 'should retry with another queryId');
  assert.match(popup.textContent, /recovered reply/);
  assert.doesNotMatch(popup.textContent, /暂无评论/);
});

test('comments: total failure shows retry, retry recovers, never empty', async () => {
  let fail = true;
  const good = detailPayload([
    tweetEntry('111', tweetResult('111', 'alice', 'main text')),
    tweetEntry('333', tweetResult('333', 'carol', 'after retry reply')),
  ]);
  const { window, popup } = await openPopupWithFetch(() =>
    fail ? { errors: [{ message: 'boom' }], data: null } : good,
  );
  await new Promise((r) => setTimeout(r, 250));
  assert.doesNotMatch(popup.textContent, /暂无评论/);
  assert.match(popup.textContent, /评论加载失败/);
  const retryBtn = popup.querySelector('.omx-tp-comments-retry');
  assert.ok(retryBtn, 'retry button should show');
  assert.ok(popup.querySelector('.omx-tp-comments-open'), 'open-in-X fallback should show');
  fail = false;
  retryBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 250));
  assert.match(popup.textContent, /after retry reply/);
});

test('comments: genuine zero replies shows empty without retry', async () => {
  const payload = detailPayload([
    tweetEntry('111', tweetResult('111', 'alice', 'main text')),
  ]);
  const { popup } = await openPopupWithFetch(() => payload);
  await new Promise((r) => setTimeout(r, 200));
  assert.match(popup.textContent, /暂无评论/);
  assert.equal(popup.querySelector('.omx-tp-comments-retry'), null);
});

test('comments: load-more failure is visible and retryable', async () => {
  let failCursor = true;
  const page1 = detailPayload([
    tweetEntry('111', tweetResult('111', 'alice', 'main text')),
    tweetEntry('333', tweetResult('333', 'carol', 'first reply')),
    {
      entryId: 'cursor-bottom-abc',
      content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: 'CUR1' },
    },
  ]);
  const page2 = detailPayload([
    tweetEntry('444', tweetResult('444', 'dan', 'second page reply', { in_reply_to_status_id_str: '333' })),
  ]);
  const { window, popup } = await openPopupWithFetch((url) => {
    const isCursor = decodeURIComponent(url).includes('CUR1');
    if (!isCursor) return page1;
    return failCursor ? { errors: [{ message: 'boom' }], data: null } : page2;
  });
  await new Promise((r) => setTimeout(r, 200));
  assert.match(popup.textContent, /first reply/);
  const moreBtn = [...popup.querySelectorAll('.omx-tp-comments-more')]
    .find((b) => b.textContent.includes('加载更多'));
  assert.ok(moreBtn, 'load more button should show');
  moreBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 300));
  const comments = popup.querySelector('.omx-tp-comments');
  assert.match(comments.textContent, /评论加载失败/);
  const retryBtn = popup.querySelector('.omx-tp-comments-retry');
  assert.ok(retryBtn && retryBtn.isConnected, 'retry should be in the DOM');
  failCursor = false;
  retryBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 300));
  assert.match(popup.textContent, /second page reply/);
});

// ---- 0.9.27 comprehensive-verification FAILs (Windows B grid DOM) ----

const gridShell = `<div class="page"><div class="root">
  <div class="left"><nav aria-label="主要"><a href="/home"><div><span>主页</span></div></a></nav></div>
  <div class="inner"><main><div>timeline</div></main><aside><div>search</div></aside></div>
</div></div>`;

async function layoutCssFor(layoutPatch) {
  const dom = makeDom(gridShell, {
    layout: {
      enabled: true, leftPct: 16, centerPct: 68, rightPct: 16,
      hideLeft: false, hideSidebar: false, fullWidth: false,
      centerFill: true, align: 'left', rightGap: 16,
      imageScale: 0.5, imageMaxHeight: 50, navDensity: 'default',
      ...layoutPatch,
    },
  });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const css = window.document.getElementById('omx-layout-style')?.textContent || '';
  const doc = window.document;
  return {
    css,
    innerTagged: !!doc.querySelector('.inner[data-omx-layout-inner]'),
    rootTagged: !!doc.querySelector('.root[data-omx-layout-root]'),
  };
}

test('grid layout variants pin explicit grid placement', async () => {
  // hideLeft: single root track, inner pinned to column 1 (a native
  // column-2 placement would create an implicit track + left blank),
  // inner split 1fr / rightPct with centre fill on.
  const hideLeft = await layoutCssFor({ hideLeft: true });
  assert.equal(hideLeft.innerTagged, true);
  assert.equal(hideLeft.rootTagged, true);
  assert.match(hideLeft.css, /grid-template-columns: minmax\(0, 1fr\) !important/);
  assert.match(hideLeft.css, /grid-template-columns: minmax\(0, 1fr\) minmax\(min\(320px, 42vw\), 16%\) !important/);
  assert.match(hideLeft.css, /\[data-omx-layout-inner\]:has\(> aside\) \{[^}]*grid-column: 1 !important/);
  assert.match(hideLeft.css, /> main \{[^}]*grid-column: 1 !important/);
  assert.match(hideLeft.css, /> aside \{[^}]*grid-column: 2 !important/);

  // hideLeft + centre fill off: exact centre/right percentages with
  // slack placed by align, inner still column 1.
  const noFill = await layoutCssFor({ hideLeft: true, centerFill: false });
  assert.match(noFill.css, /grid-template-columns: minmax\(0, min\(68%, max\(0px, calc\(100% - max\(min\(320px, 42vw\), 16%\)\)\)\)\) minmax\(min\(320px, 42vw\), 16%\) !important/);
  assert.match(noFill.css, /justify-content: space-between !important/);
  assert.match(noFill.css, /\[data-omx-layout-inner\]:has\(> aside\) \{[^}]*grid-column: 1 !important/);

  // fullWidth: both hidden, single inner track, main full width
  // with 16px padding, inner column 1.
  const full = await layoutCssFor({ fullWidth: true });
  assert.match(full.css, /grid-template-columns: minmax\(0, 1fr\) !important/);
  assert.match(full.css, /\[data-omx-layout-inner\]:has\(> aside\) \{[^}]*grid-column: 1 !important/);
  assert.match(full.css, /padding-left: 16px !important; padding-right: 16px !important/);
  assert.match(full.css, /> aside \{[^}]*display: none !important/);

  // Normal three columns: inner column 2, shares of inner width.
  const normal = await layoutCssFor({});
  assert.match(normal.css, /grid-template-columns: 16% 84% !important/);
  assert.match(normal.css, /\[data-omx-layout-inner\]:has\(> aside\) \{[^}]*grid-column: 2 !important/);
});

test('download: card image collected, failure opens original with terminal toast', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">link card post</div>
      <a href="https://example.com/story">
        <img src="https://pbs.twimg.com/card_img/123.jpg?format=jpg&name=small">
        <div>Story title</div>
      </a>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  const opened = [];
  window.open = (url) => { opened.push(url); return {}; };
  // GM_download fails immediately (proxy/CORS): must fall back to
  // opening the original and end with a failure toast, not silence.
  window.GM_download = ({ onerror }) => { setTimeout(() => onerror(new Error('boom')), 0); };
  window.eval(bundle);
  const doc = window.document;
  // Inline buttons are injected via a requestAnimationFrame
  // queue (inline.ts); under full-suite load that frame can land
  // after a fixed 60ms sleep, leaving a null dispatch. Poll for
  // the button with a deadline instead of sleeping longer.
  let downloadBtn = null;
  for (let i = 0; i < 200 && !downloadBtn; i++) {
    downloadBtn = doc.querySelector('[data-omx-download]');
    if (!downloadBtn) await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(downloadBtn, 'download button injected for card image post');
  downloadBtn
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(opened.length, 1, 'card image original should open as fallback');
  assert.match(opened[0], /card_img\/123\.jpg/);
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent).join(' | ');
  assert.match(toasts, /下载失败 1 个/);
  assert.match(toasts, /boom/);
});

test('download: GM_download success ends with done toast', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">photo post</div>
      <img src="https://pbs.twimg.com/media/abc.jpg">
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  const jobs = [];
  window.GM_download = ({ url, name, onload }) => { jobs.push({ url, name }); setTimeout(onload, 0); };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  doc.querySelector('[data-omx-download]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(jobs.length, 1);
  assert.match(jobs[0].url, /media\/abc\.jpg/);
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent).join(' | ');
  assert.match(toasts, /已下载 1 个媒体/);
});

test('promoted: label with timestamp and deep label hide, body mention stays', async () => {
  const post = (id, head, body) => `
    <li><div role="article"><article role="none">
      <div>${head}</div>
      <div dir="auto" class="text-body font-normal">${body}</div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>
    ${post(301, `<a href="/ibkr"><span>IBKR</span></a>
      <a href="/ibkr/status/301"><time>2h</time></a><span>广告</span>`, 'trade now')}
    ${post(302, `<a href="/grok"><span>Grok</span></a>
      <a href="/grok/status/302"><time>3h</time></a>`, 'ask anything')}
    ${post(303, `<a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/303"><time>1h</time></a>`, '这条不是广告，只是聊聊广告行业')}
    ${post(304, `<a href="/xbusiness"><span>X Business</span></a>
      <a href="/xbusiness/status/304"><time>1h</time></a><span>· 广告</span>`, 'grow your business')}
    ${post(305, `<a href="/xbusiness"><span>X Business</span></a>
      <a href="/xbusiness/status/305"><time>1h</time></a><span><svg></svg>广告</span>`, 'grow more')}
    ${post(306, `<a href="/vid"><span>Vid</span></a>
      <a href="/vid/status/306"><time>1h</time></a>`,
      'ordinary video post<div data-testid="placementTracking"><div data-testid="videoPlayer"><video src="https://video.twimg.com/v306.mp4"></video></div></div>')}
    ${post(307, `<a href="/advid"><span>AdVid</span></a>
      <a href="/advid/status/307"><time>1h</time></a><span>广告</span>`,
      'promoted video post<div data-testid="placementTracking"><div data-testid="videoPlayer"><video src="https://video.twimg.com/v307.mp4"></video></div></div>')}
  </ul></main>`);
  const { window } = dom;
  // Deep label: pad the Grok post with many leaves before the label
  // (the old scan only looked at the first 60 candidates).
  const grokHead = window.document.querySelectorAll('li')[1].querySelector('article > div');
  for (let i = 0; i < 80; i++) {
    const s = window.document.createElement('span');
    s.textContent = `filler${i}`;
    grokHead.appendChild(s);
  }
  const label = window.document.createElement('span');
  label.textContent = 'Promoted';
  grokHead.appendChild(label);

  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 250));
  const items = [...window.document.querySelectorAll('li')];
  assert.ok(items[0].classList.contains('omx-cell-hidden'), 'promoted with timestamp should hide');
  assert.ok(items[1].classList.contains('omx-cell-hidden'), 'promoted with deep label should hide');
  assert.ok(!items[2].classList.contains('omx-cell-hidden'), 'body mention must stay visible');
  assert.ok(items[3].classList.contains('omx-cell-hidden'), 'separator-prefixed label should hide');
  assert.ok(items[4].classList.contains('omx-cell-hidden'), 'icon+label leaf should hide');
  // placementTracking wraps every video player (view tracking),
  // not just ads: an ordinary video post carrying it must stay
  // visible (live 2026-12-14: clicking play hid the whole post),
  // while a promoted video post (label leaf) still hides.
  assert.ok(!items[5].classList.contains('omx-cell-hidden'), 'ordinary video with placementTracking must stay visible');
  assert.ok(items[6].classList.contains('omx-cell-hidden'), 'promoted video with label should hide');
});

test('image click opens lightbox only, not popup', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">photo post</div>
      <div class="flex flex-col"><div class="relative overflow-hidden">
        <a class="block h-full w-full" href="/alice/status/111/photo/1">
          <img src="https://pbs.twimg.com/media/abc.jpg">
        </a>
        <div class="media-overlay"></div>
      </div></div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  // Click the overlay element inside the frame (not the img itself).
  doc.querySelector('.media-overlay')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const lightbox = doc.querySelector('.omx-lightbox');
  assert.ok(lightbox && !lightbox.hidden, 'lightbox should open');
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(!popup || popup.hidden, 'popup must not open on media click');
});

test('video play click passes through and post survives poster->video swap', async () => {
  const dom = makeDom(`<main><ul><li>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/401"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">video post</div>
      <div class="flex flex-col">
        <div class="video-shell group relative w-full overflow-hidden rounded-md">
          <div class="relative overflow-hidden w-full">
            <img class="poster" alt="" src="https://pbs.twimg.com/media/poster401.jpg">
            <button class="play" aria-label="播放此视频"><svg></svg></button>
            <span class="duration">0:42</span>
          </div>
        </div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </li></ul></main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  const li = doc.querySelector('li');
  const shell = doc.querySelector('.video-shell');
  // Poster shell is classified/scaled before play, not multi.
  assert.equal(shell.classList.contains('omx-media-frame'), true, 'poster shell should be frame');
  assert.equal(shell.classList.contains('omx-multi-photo'), false, 'poster+video is one medium');

  for (const sel of ['.play', '.poster', '.duration']) {
    const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    doc.querySelector(sel).dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false, `${sel} click must not be prevented`);
    const lightbox = doc.querySelector('.omx-lightbox');
    assert.ok(!lightbox || lightbox.hidden, 'lightbox must not open on video click');
    const popup = doc.querySelector('.omx-tweet-popup');
    assert.ok(!popup || popup.hidden, 'popup must not open on video click');
    assert.ok(!li.classList.contains('omx-cell-hidden'), 'post must stay visible');
  }

  // X swaps poster -> <video> and adds player chrome (including a
  // promoted-looking label inside the player); filter/media
  // rescans must not hide or cap the whole post.
  const inner = shell.querySelector('.relative');
  // X inserts placementTracking around the player on play (view
  // tracking for ALL video posts, not an ad marker).
  inner.innerHTML = `<div data-testid="placementTracking"><div data-testid="videoPlayer">
    <video src="https://video.twimg.com/v401.mp4"></video></div></div>
    <span aria-label="广告">广告</span><span>0:42</span>
    <button aria-label="暂停">pause</button>`;
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(!li.classList.contains('omx-cell-hidden'), 'post must survive poster->video rescan');
  assert.equal(li.hasAttribute('data-omx-hidden'), false);
  assert.equal(doc.querySelector('[role="article"]').classList.contains('omx-media-frame'), false);
  assert.equal(doc.querySelector('article').classList.contains('omx-media-cap'), false);
  assert.equal(shell.classList.contains('omx-media-frame'), true);
  assert.equal(shell.classList.contains('omx-multi-photo'), false);
});

test('popup article card: grid-DOM badge leaf and cover img alt mark the card', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div class="article-card">
        <img alt="文章封面" src="https://pbs.twimg.com/media/cover.jpg">
        <span>文章</span>
        <div class="article-title">大V黑匣子</div>
        <div>excerpt text here</div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  doc.querySelector('main div[dir="auto"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup should open');
  const title = popup.querySelector('.article-title');
  assert.equal(
    title.closest('[data-omx-article-url]')?.dataset.omxArticleUrl,
    'https://x.com/alice/status/111',
    'grid-DOM article card should be marked',
  );
});

test('nav density CSS targets descendant links with explicit heights', async () => {
  const dom = makeDom(`<div><nav aria-label="主要">
    ${Array.from({ length: 6 }, (_, i) => `<div><a href="/x${i}"><div><span>导航${i}</span></div></a></div>`).join('')}
  </nav></div>`, { layout: { navDensity: 'compact' } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  assert.equal(doc.documentElement.getAttribute('data-omx-nav'), 'compact');
  assert.ok(doc.querySelector('nav.omx-main-nav'), 'main nav should be tagged');
  const css = doc.getElementById('omx-tweaks-style')?.textContent || '';
  assert.match(css, /nav\.omx-main-nav a,/);
  assert.match(css, /--omx-nav-link-min-height: 36px/);
  assert.match(css, /--omx-nav-link-min-height: 56px/);
  assert.match(css, /min-height: var\(--omx-nav-link-min-height\) !important/);
  assert.match(css, /font-size: var\(--omx-nav-label-size\) !important/);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function postFixture(extra = '') {
  return `<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time datetime="2026-12-12T00:00:00Z">1h</time></a></div>
      <div dir="auto" class="text-body font-normal">hello world</div>
      ${extra}
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`;
}

test('download button only on posts with media', async () => {
  const dom = makeDom(postFixture('<img src="https://pbs.twimg.com/media/abc.jpg">'));
  const { window } = dom;
  window.eval(bundle);
  // Inline injection is rAF/observer-driven; 60ms races under load.
  for (let i = 0; i < 20 && !window.document.querySelector('[data-omx-download]'); i++) {
    await wait(50);
  }
  assert.ok(window.document.querySelector('[data-omx-download]'), 'image post gets download button');
  assert.ok(window.document.querySelector('[data-omx-more]'));
});

test('read-later toggles add/remove with distinct toasts', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  window.eval(bundle);
  // Inline injection is rAF/observer-driven; fixed waits race
  // under parallel test load (empty toast, 2026-12-20 check).
  for (let i = 0; i < 40 && !window.document.querySelector('[data-omx-more]'); i++) {
    await wait(50);
  }
  const doc = window.document;
  clickOverflowItem(window, '稍后读');
  for (let i = 0; i < 40 && !/已加入稍后读/.test(doc.querySelector('.omx-toast')?.textContent || ''); i++) {
    await wait(50);
  }
  assert.match(doc.querySelector('.omx-toast')?.textContent || '', /已加入稍后读/);
  // Reopen the menu: the item reflects the active state.
  const more = doc.querySelector('[data-omx-more]');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(30);
  const item = [...doc.querySelectorAll('.omx-inline-menu-item')]
    .find((el) => el.textContent.includes('稍后读'));
  assert.equal(item.dataset.active, 'true');
  item.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  for (let i = 0; i < 40 && ![...doc.querySelectorAll('.omx-toast')]
    .some((el) => el.textContent.includes('已移除稍后读')); i++) {
    await wait(50);
  }
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent);
  assert.ok(toasts.some((x) => x.includes('已移除稍后读')), `toasts: ${toasts}`);
});

test('copy text and copy link toasts are distinguishable', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: async () => {} },
    configurable: true,
  });
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  doc.querySelector('[data-omx-copytext]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(30);
  clickOverflowItem(window, '复制链接');
  await wait(30);
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent);
  assert.ok(toasts.includes('已复制文本'), `toasts: ${toasts}`);
  assert.ok(toasts.includes('已复制链接'), `toasts: ${toasts}`);
});

test('records paginate at 50, load more, unmount on panel close, per-item delete', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  // Seed 120 records directly into the same IndexedDB.
  await new Promise((resolve, reject) => {
    const req = window.indexedDB.open('oh-my-x', 2);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('posts', 'readwrite');
      const store = tx.objectStore('posts');
      for (let i = 0; i < 120; i++) {
        store.put({
          id: `pg-${i}`, author: 'Pager', handle: 'pager', text: `pageprobe ${i}`,
          createdAt: Date.now(), capturedAt: Date.now() + i, source: 'home',
          url: `https://x.com/pager/status/${i}`, media: [],
          favorite: false, pinned: false, note: '',
        });
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  const doc = window.document;
  const root = doc.getElementById('omx-root');
  // Closed panel must not carry the records DOM.
  assert.equal(root.querySelectorAll('.omx-item').length, 0);
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(120);
  assert.equal(root.querySelectorAll('.omx-item').length, 50, 'first page renders 50');
  const more = root.querySelector('.omx-load-more');
  assert.ok(more, 'load-more button exists');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  assert.equal(root.querySelectorAll('.omx-item').length, 100, 'second page appends 50');
  // Search runs over full data, resets to first page.
  const search = root.querySelector('.omx-input[type="search"]');
  search.value = 'pageprobe 119';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await wait(60);
  assert.equal(root.querySelectorAll('.omx-item').length, 1);
  // Per-item delete.
  root.querySelector('[data-act="delete"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  assert.equal(root.querySelectorAll('.omx-item').length, 0, 'deleted record leaves the list');
  // Close unmounts everything.
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(30);
  assert.equal(root.querySelector('.omx-panel').hidden, true);
  assert.equal(root.querySelectorAll('.omx-item').length, 0, 'records unmounted on close');
  assert.equal(root.querySelector('.omx-body').innerHTML, '');
});

test('range labels snap to slider grid (content width / line height)', async () => {
  const dom = makeDom(postFixture(), {
    reading: { contentWidth: 405, contentFollowCenter: false, lineHeight: 1.69 },
  });
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  const root = doc.getElementById('omx-root');
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  [...root.querySelectorAll('.omx-tab')].find((b) => b.textContent === '设置')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  const rowOf = (label) => [...root.querySelectorAll('.omx-row')]
    .find((r) => r.querySelector('.omx-row-label')?.textContent === label);
  const cw = rowOf('正文宽度');
  assert.equal(cw.querySelector('input[type="range"]').value, '420');
  assert.equal(cw.querySelector('.omx-range-value').textContent, '420px');
  const lh = rowOf('行高');
  assert.equal(lh.querySelector('input[type="range"]').value, '1.7');
  assert.equal(lh.querySelector('.omx-range-value').textContent, '1.70');
  // A11y names + settings search alias: 隐藏 finds 过滤黄推.
  const hideLeft = [...root.querySelectorAll('input[type="checkbox"]')]
    .find((i) => i.getAttribute('aria-label') === '隐藏左侧栏');
  assert.ok(hideLeft, 'hide-left switch has aria-label');
  const search = root.querySelector('.omx-tools input[type="search"]');
  search.value = '隐藏';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await wait(30);
  const adultRow = rowOf('过滤黄推');
  assert.ok(!adultRow.classList.contains('omx-cell-hidden'), 'search 隐藏 should surface 过滤黄推');
  // Panel tab persisted.
  assert.equal(window.__gmStore.get('ohmyx.panelTab'), 'settings');
  // Quote three-state + layout editor undo exist.
  const quoteSelect = [...root.querySelectorAll('select')]
    .find((sel) => sel.getAttribute('aria-label') === '引用推文');
  assert.deepEqual([...quoteSelect.options].map((o) => o.value), ['show', 'dim', 'hide']);
  const undo = [...root.querySelectorAll('.omx-btn')].find((b) => b.textContent === '撤销修改');
  assert.ok(undo, 'layout editor undo button exists');
  undo.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
});

test('panel theme follows X background, not OS scheme', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  window.document.body.style.backgroundColor = 'rgb(0, 0, 0)';
  window.matchMedia = () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} });
  window.eval(bundle);
  await wait(60);
  assert.equal(window.document.getElementById('omx-root').dataset.theme, 'dark');
  assert.equal(window.document.documentElement.dataset.omxXTheme, 'dark');
});

test('focus mode, quote dim, sticky bar and banner CSS present', async () => {
  const dom = makeDom(postFixture(), {
    reading: { focusMode: true },
    filter: { quoteTweets: 'dim' },
  });
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  assert.equal(doc.documentElement.getAttribute('data-omx-focus'), '1');
  assert.equal(doc.documentElement.getAttribute('data-omx-quote'), 'dim');
  const css = doc.getElementById('omx-tweaks-style')?.textContent || '';
  assert.match(css, /data-omx-focus="1"\] body main,[^}]*max-width: min\(900px/);
  assert.match(css, /data-omx-focus="1"\] header\[role="banner"\] \{ display: none/);
  assert.match(css, /data-omx-quote="dim"\][^{]*\{[^}]*opacity: \.55/);
  assert.match(css, /\[role="tablist"\][^{]*\{[^}]*--omx-x-bg/);
  assert.match(css, /profile_banners[^}]*max-height: 220px/);
  assert.match(css, /bg-tertiary\.overflow-hidden\[class\*="aspect-"\][^}]*width: 100%[^}]*height: 200px[^}]*aspect-ratio: auto/, 'no-banner placeholder full width');
  // Profile header: banner link + avatar capped, header parent
  // never pinned (that collapsed info over the timeline).
  assert.doesNotMatch(css, /div:has\(> a\[href\$="\/header_photo"\]\) \{[^}]*height: 200px/, 'profile header parent not pinned');
  assert.match(css, /a\[href\*="\/header_photo"\] \{[^}]*height: min\(200px, 33vw\)[^}]*overflow: hidden/, 'banner link capped');
  assert.match(css, /bg-tertiary[^}]*:not\(:has\(img, video, a, button\)\)/, 'placeholder empty-only');
  assert.doesNotMatch(css, /div:has\(> div > div > div > div > a/, 'no depth-chain avatar pin (Mac new DOM)');
  assert.match(css, /\.omx-profile-avatar-wrap/, 'avatar wrap tagged by geometry');
  assert.match(css, /\.omx-profile-avatar-pull \{[^}]*margin-top: calc\(-1 \* min\(70px/, 'avatar pull-up corrected');
  assert.match(css, /a\[href\$="\/photo"\][^}]*width: min\(140px, 25vw\)/, 'profile avatar capped');
  // Eye-care off: no tint overlay; badge defaults to the right-edge
  // stack above back-to-top; toast clears badge/back-to-top/chat.
  assert.equal(doc.getElementById('omx-eye-care-overlay'), null);
  assert.equal(doc.getElementById('omx-root').style.bottom, '150px');
  assert.equal(doc.getElementById('omx-root').style.top, 'auto');
  const baseCss = [...doc.querySelectorAll('style')].map((el) => el.textContent).join('\n');
  assert.match(baseCss, /\.omx-toast \{[^}]*bottom: 264px/);
  assert.match(css, /data-omx-route="explore"[^}]*max-width: min\(100%, 640px\)/, 'explore ad capped');
  assert.match(css, /data-omx-route="article"\] main \{[^}]*margin-inline: auto/, 'articles centred');
  assert.match(css, /data-omx-route="search"[^}]*object-fit: contain/, 'search media contain');
  assert.match(css, /\.omx-text-collapsed \{[^}]*line-clamp: 6/, 'show-more collapse');
});

test('about tab has check-update button that reports newer version', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  let openedUrl = '';
  window.open = (url) => { openedUrl = url; return null; };
  window.GM_xmlhttpRequest = (details) => {
    setTimeout(() => details.onload({ status: 200, responseText: '// @version      9.9.9\n' }), 0);
    return { abort() {} };
  };
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  const root = doc.getElementById('omx-root');
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  [...root.querySelectorAll('.omx-tab')].find((b) => b.textContent === '关于')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  const btn = [...root.querySelectorAll('.omx-btn')].find((b) => b.textContent === '检查更新');
  assert.ok(btn, 'check-update button exists');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(60);
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent);
  assert.ok(toasts.some((x) => x.includes('发现新版本 v9.9.9')), `toasts: ${toasts}`);
  assert.match(openedUrl, /oh-my-x\.user\.js/);
});

test('detail focal post nested in thread container gets inline buttons', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div dir="auto" class="text-body font-normal">thread container</div>
      <div role="article"><article role="none">
        <div><a href="/alice/status/111"><time datetime="2026-12-12T00:00:00Z">1h</time></a></div>
        <div dir="auto" class="text-body font-normal">focal post</div>
        <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
      </article></div>
      <div role="article"><article role="none">
        <div><a href="/bob/status/222"><time datetime="2026-12-12T00:00:00Z">1h</time></a></div>
        <div dir="auto" class="text-body font-normal">reply post</div>
        <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
      </article></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  const bars = [...doc.querySelectorAll('[role="group"]')];
  assert.equal(bars.length, 2);
  for (const bar of bars) {
    assert.equal(bar.querySelectorAll('[data-omx-copytext]').length, 1, 'each bar injected once');
    assert.equal(bar.querySelectorAll('[data-omx-more]').length, 1);
  }
});

test('malformed stored settings cannot brick the script', async () => {
  const dom = makeDom(postFixture(), {
    layout: 'x',
    filter: { whitelist: 'x', ads: 'yes' },
    download: { filenameTemplate: 123 },
    reading: { fontSize: 'big', theme: 'bogus' },
  });
  const { window } = dom;
  window.eval(bundle);
  const doc = window.document;
  // Inline injection is rAF-queued; poll with a deadline rather
  // than a fixed 60ms sleep that flakes under full-suite load.
  for (let i = 0; i < 200 && !doc.querySelector('[data-omx-copytext]'); i++) {
    await wait(25);
  }
  assert.ok(doc.getElementById('omx-root'), 'panel mounts despite malformed settings');
  assert.ok(doc.querySelector('[data-omx-copytext]'), 'inline buttons injected');
  const stored = window.__gmStore.get('ohmyx.settings.v1');
  assert.equal(typeof stored, 'object');
});

test('reading fontSize default follows X (migration + no override)', async () => {
  const dom = makeDom(postFixture(), { reading: { fontSize: 15, lineHeight: 1.6, fontFamily: 'system' } });
  const { window } = dom;
  window.eval(bundle);
  await wait(120);
  const stored = window.__gmStore.get('ohmyx.settings.v1');
  assert.equal(stored.reading.fontSize, 0, 'untouched 15px default migrates to follow-X');
  const css = window.document.getElementById('omx-reading-style')?.textContent || '';
  assert.ok(!css.includes('font-size: var(--omx-reading-font-size)'), 'no font-size override when following X');
});

test('filter toggle off unhides posts, recycled node restored', async () => {
  const dom = makeDom(`<main><ul><li><div role="article"><article role="none">
    <div><a href="/ibkr"><span>IBKR</span></a><a href="/ibkr/status/301"><time>2h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">trade now</div>
    <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
  </article></div></li></ul></main>`);
  const { window } = dom;
  window.eval(bundle);
  await wait(250);
  const doc = window.document;
  const li = doc.querySelector('li');
  assert.ok(li.classList.contains('omx-cell-hidden'), 'promoted hidden first');
  // Simulate X recycling the cell for a normal post (hidden
  // content is stashed out of the cell; X inserts the new post).
  const fresh = doc.createElement('div');
  fresh.setAttribute('role', 'article');
  fresh.innerHTML = `<article role="none">
    <div><a href="/alice"><span>Alice</span></a><a href="/alice/status/999"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">normal post</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
  </article>`;
  li.appendChild(fresh);
  await wait(400);
  assert.ok(!li.classList.contains('omx-cell-hidden'), 'recycled normal post visible again');
});

test('jpeg screenshot downloads instead of throwing on data URL', async () => {
  const dom = makeDom(shotFixture(), { screenshot: { format: 'jpeg' } });
  const { window } = dom;
  const downloads = [];
  setupCaptureMocks(window, downloads);
  // toJpeg resolves a data URL; captureArticle fetches it to a Blob.
  window.fetch = async () => ({ blob: async () => new window.Blob(['jpg']) });
  window.eval(bundle);
  await wait(60);
  clickShot(window);
  const toastText = await waitForToastOrDownload(window, downloads, 5000);
  assert.doesNotMatch(toastText, /截图失败/);
  assert.deepEqual(downloads, ['x_alice_111.jpg']);
});

test('link-card image click is not hijacked by lightbox', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">card post</div>
      <a class="link-card" href="https://example.com/story">
        <img src="https://pbs.twimg.com/media/card.jpg">
        <div>Story title</div>
      </a>
      <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  doc.querySelector('.link-card img').dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, false, 'card link click passes through');
  const lightbox = doc.querySelector('.omx-lightbox');
  assert.ok(!lightbox || lightbox.hidden, 'lightbox stays closed');
});

test('filter: telegram mention and nickname 广告 stay, low-engagement ignores views', async () => {
  const post = (id, head, body, label) => `
    <li><div role="article"><article role="none">
      <div>${head}</div>
      <div dir="auto" class="text-body font-normal">${body}</div>
      <div role="group" aria-label="${label}">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>
    ${post(401, '<a href="/alice"><span>Alice</span></a><a href="/alice/status/401"><time>1h</time></a>',
      '我们用 Telegram 沟通工作', '5 回复、9 点赞、100 次观看')}
    ${post(402, '<a href="/adman"><span>广告</span></a><a href="/adman/status/402"><time>1h</time></a>',
      'normal post', '5 回复、9 点赞、100 次观看')}
    ${post(403, '<a href="/bob"><span>Bob</span></a><a href="/bob/status/403"><time>1h</time></a>',
      'nobody engaged', '0 回复、0 点赞、5000 次观看')}
  </ul></main>`, { filter: { minEngagement: 5 } });
  const { window } = dom;
  window.eval(bundle);
  await wait(300);
  const items = [...window.document.querySelectorAll('li')];
  assert.ok(!items[0].classList.contains('omx-cell-hidden'), 'telegram mention stays');
  assert.ok(!items[1].classList.contains('omx-cell-hidden'), 'nickname 广告 stays');
  assert.ok(items[2].classList.contains('omx-cell-hidden'), '0 engagement + 5000 views is low');
});

test('popup does not swallow quote role=link clicks', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">outer text</div>
      <div role="link"><div dir="auto" class="text-body font-normal">quoted text</div></div>
      <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  doc.querySelector('[role="link"] div').dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, false, 'quote click passes through');
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(!popup || popup.hidden, 'popup stays closed');
});

test('quote hide removes the whole li shell, nested quoted article included', async () => {
  const dom = makeDom(`<main><ul>
    <li><div role="article"><article role="none">
      <div><a href="/erin"><span>Erin</span></a>
      <a href="/erin/status/401"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">quoting post</div>
      <div role="link"><div role="article"><article role="none">
        <div><a href="/frank"><span>Frank</span></a>
        <a href="/frank/status/402"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted inner</div>
      </article></div></div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>
    <li><div role="article"><article role="none">
      <div><a href="/amy"><span>Amy</span></a>
      <a href="/amy/status/403"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">plain post</div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>
  </ul></main>`, { filter: { quoteTweets: 'hide' } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 250));
  const items = [...window.document.querySelectorAll('li')];
  assert.ok(items[0].classList.contains('omx-cell-hidden'),
    'quoting post li shell must hide, not just the inner post div');
  assert.ok(!items[1].classList.contains('omx-cell-hidden'), 'plain post stays visible');
});

test('filter false positives: nickname, telegram, quoted promoted stay visible', async () => {
  const post = (head, body, extra = '') => `
    <li><div role="article"><article role="none">
      <div>${head}</div>
      <div dir="auto" class="text-body font-normal">${body}</div>
      ${extra}
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>
    ${post('<a href="/adnick"><div dir="auto" class="text-body font-semibold truncate">广告</div><span>@adnick</span></a><a href="/adnick/status/501"><time>1h</time></a>', 'nickname post')}
    ${post('<a href="/omar"><span>Omar</span></a><a href="/omar/status/502"><time>1h</time></a>', '我在 Telegram 上分享日常')}
    ${post('<a href="/erin"><span>Erin</span></a><a href="/erin/status/503"><time>1h</time></a>', 'quoting promoted',
      `<div role="link"><div role="article"><article role="none">
        <div><span>Shop</span><span>广告</span><a href="/shop/status/504"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted promoted inner</div>
      </article></div></div>`)}
  </ul></main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 250));
  const items = [...window.document.querySelectorAll('li')];
  for (const [i, li] of items.entries()) {
    assert.ok(!li.classList.contains('omx-cell-hidden'), `post ${i} must stay visible`);
  }
});

test('minEngagement excludes views and leaves unparseable posts visible', async () => {
  const post = (id, label) => `
    <li><div role="article"><article role="none">
      <div><a href="/u${id}"><span>U${id}</span></a>
      <a href="/u${id}/status/${id}"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">post ${id}</div>
      <div role="group" aria-label="${label}">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>
    ${post(601, '5000 次观看')}
    ${post(602, '互动数据')}
    ${post(603, '5 回复、97 点赞、6061 次观看')}
  </ul></main>`, { filter: { minEngagement: 20 } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 250));
  const items = [...window.document.querySelectorAll('li')];
  assert.ok(items[0].classList.contains('omx-cell-hidden'), '0 engagement + 5000 views hides (views excluded)');
  assert.ok(!items[1].classList.contains('omx-cell-hidden'), 'unparseable metrics stay visible');
  assert.ok(!items[2].classList.contains('omx-cell-hidden'), 'high engagement stays visible');
});

test('auditA: __omx is read-only, settings copy redacts custom-JS code/url', async () => {
  // Import itself is unit-tested against core/config in
  // core.test.mjs; here: the page-visible handle must offer no
  // route to persist settings/code (updateSettings/patchSection/
  // importSettings were callable by any page script while
  // custom JS was enabled).
  const dom = makeDom(undefined, {
    layout: { imageScale: 0.9 },
    customJs: { enabled: true, url: 'https://raw.githubusercontent.com/x/y.js', code: 'secret()' },
  });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 100));
  const omx = window.__omx;
  assert.ok(omx, '__omx exposed while custom JS enabled');
  for (const m of ['updateSettings', 'patchSection', 'importSettings', 'exportSettings', 'toast']) {
    assert.equal(omx[m], undefined, `__omx.${m} must not exist`);
  }
  assert.ok(Object.isFrozen(omx), 'handle frozen');
  const copy = omx.getSettings();
  assert.equal(copy.layout.imageScale, 0.9);
  assert.equal(copy.customJs.enabled, true);
  assert.equal(copy.customJs.code, '', 'snippet code redacted from page-visible copy');
  assert.equal(copy.customJs.url, '', 'snippet url redacted from page-visible copy');
  // Mutating the copy must not reach the live settings.
  copy.layout.imageScale = 0.1;
  copy.customJs.enabled = false;
  assert.equal(omx.getSettings().layout.imageScale, 0.9, 'copy is detached');
  assert.equal(omx.getSettings().customJs.enabled, true);
});

test('big5: cross-tab external settings are adopted (stale-cache guard unit-tested in core)', async () => {
  const shared = new Map([['ohmyx.settings.v1', { customJs: { enabled: true } }]]);
  const mk = () => {
    const dom = makeDom();
    dom.window.GM_getValue = (k, f) => (shared.has(k) ? structuredClone(shared.get(k)) : f);
    dom.window.GM_setValue = (k, v) => shared.set(k, structuredClone(v));
    dom.window.__gmStore = shared;
    dom.window.eval(bundle);
    return dom.window;
  };
  const a = mk(); const b = mk();
  await new Promise((r) => setTimeout(r, 100));
  // Tab B saves ads-off; tab A adopts it via the sync route
  // instead of keeping its stale cache.
  patchSectionVia(b, 'filter', { ads: false });
  const ev = new a.Event('storage');
  Object.assign(ev, {
    key: 'ohmyx.settings.v1',
    newValue: JSON.stringify(shared.get('ohmyx.settings.v1')),
  });
  a.dispatchEvent(ev);
  assert.equal(a.__omx.getSettings().filter.ads, false, 'tab A adopted tab B save');
});

test('big5: filter re-hides after React wipes hidden class', async () => {
  const dom = makeDom(`<main><ul><li id="adcell"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/7001"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 400));
  const cell = window.document.getElementById('adcell');
  assert.ok(cell.classList.contains('omx-cell-hidden'));
  cell.classList.remove('omx-cell-hidden');
  window.document.body.appendChild(window.document.createElement('div'));
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'ad re-hidden after style wipe');
});

test('big5: quoted photo does not make outer photo multi', async () => {
  const media = (src) => `<div class="flex flex-col"><div class="relative overflow-hidden w-full">
    <div class="relative h-full w-full"><a class="block h-full w-full" href="/a/status/1/photo/1">
    <img src="${src}"></a></div></div></div>`;
  const dom = makeDom(`<main><ul><li><div role="article"><article role="none">
    <div><span>A</span><a href="/a/status/7002"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">main</div>
    ${media('https://pbs.twimg.com/media/main1.jpg')}
    <div role="link"><div role="article"><article role="none">
      <div dir="auto" class="text-body font-normal">quoted</div>
      ${media('https://pbs.twimg.com/media/quote1.jpg')}
    </article></div></div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { layout: { enabled: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 700));
  const frames = [...window.document.querySelectorAll('.omx-media-frame')];
  assert.ok(frames.length >= 1, 'frames classified');
  assert.equal(frames.some((f) => f.classList.contains('omx-multi-photo')), false, 'no multi from quote');
});

test('big5: autoClean does not delete archive while recording off', async () => {
  const id = 'big5-old-' + Date.now();
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('oh-my-x', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('downloads')) db.createObjectStore('downloads', { keyPath: 'url' });
    };
    req.onsuccess = () => {
      const tx = req.result.transaction('posts', 'readwrite');
      tx.objectStore('posts').put({ id, author: 'Old', handle: 'old', text: 'archive',
        createdAt: Date.now() - 40 * 864e5, capturedAt: Date.now() - 40 * 864e5, source: 'import',
        url: 'https://x.com/i/status/' + id, media: [], favorite: false, pinned: false,
        note: '', quickGone: false, readLater: false });
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  const dom = makeDom(undefined, { posts: { enabled: false, autoCleanDays: 30, optInMigrated: true } });
  dom.window.eval(bundle);
  await new Promise((r) => setTimeout(r, 600));
  const survives = await new Promise((resolve) => {
    const req = indexedDB.open('oh-my-x', 2);
    req.onsuccess = () => {
      const g = req.result.transaction('posts', 'readonly').objectStore('posts').get(id);
      g.onsuccess = () => resolve(!!g.result);
    };
  });
  assert.equal(survives, true, 'old imported record survives with recording off');
});

test('v0.9.32: hidden post leaves placeholder bar, click expands and collapses', async () => {
  const dom = makeDom(`<main><ul><li id="adcell"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/7001"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 400));
  const cell = window.document.getElementById('adcell');
  // Bar lives inside the cell; contents hidden via class so the
  // virtual list reserves the bar's height (style fix 2026-12-14).
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'cell contents hidden');
  const bar = window.document.querySelector('.omx-hidden-bar');
  assert.ok(bar, 'placeholder bar exists');
  assert.equal(bar.parentNode, cell, 'bar inside cell');
  assert.match(bar.textContent, /已隐藏/);
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'click expands original post');
  assert.match(bar.textContent, /已展开/);
  // A mutation batch must not re-hide a manually expanded post.
  window.document.body.appendChild(window.document.createElement('div'));
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'expanded post stays expanded');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'second click collapses');
});

test('v0.9.32: window.__omx absent while custom JS disabled', async () => {
  const dom = makeDom();
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(window.__omx, undefined);
});

test('v0.9.32: body text extraction survives Tailwind class rename', async () => {
  // Renamed classes: no .text-body/.font-normal anywhere. The
  // structural fallback must still find the body (longest
  // dir=auto outside header/action bar), so custom-word filtering
  // keeps working instead of silently dying.
  const dom = makeDom(`<main><ul><li id="cell1"><div role="article"><article role="none">
    <div><span class="font-semibold truncate">Alice</span><span>@alice</span><a href="/alice/status/7009"><time>1h</time></a></div>
    <div dir="auto" class="renamed-body-x">this post mentions BLOCKMEWORD clearly</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { customBlockWords: ['blockmeword'] } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 400));
  const cell = window.document.getElementById('cell1');
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'custom-word filter still hides via fallback text');
  assert.ok(window.document.querySelector('.omx-hidden-bar'), 'placeholder bar shown');
});

test('v0.9.33: adjacent hidden cells merge into one placeholder bar', async () => {
  const ad = (id) => `<li id="ad${id}"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/${id}"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff ${id}</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>${ad(7101)}${ad(7102)}${ad(7103)}
    <li id="normal"><div role="article"><article role="none">
    <div><span>Alice</span><a href="/alice/status/7104"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">hello</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 500));
  const groupBar = doc.querySelector('.omx-hidden-group-bar');
  assert.ok(groupBar, 'merged group bar exists');
  assert.match(groupBar.textContent, /已隐藏 3 条/);
  assert.equal(groupBar.parentNode, doc.getElementById('ad7101'), 'group bar on first cell');
  assert.ok(doc.getElementById('ad7102').classList.contains('omx-cell-merged-away'));
  assert.ok(doc.getElementById('ad7103').classList.contains('omx-cell-merged-away'));
  assert.ok(!doc.getElementById('normal').classList.contains('omx-cell-hidden'), 'normal post untouched');
  // Expand to per-post bars, then expand one original post.
  groupBar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 100));
  assert.match(groupBar.textContent, /收起合并/);
  assert.ok(!doc.getElementById('ad7102').classList.contains('omx-cell-merged-away'));
  const bar2 = doc.getElementById('ad7102').querySelector('.omx-hidden-bar:not(.omx-hidden-group-bar)');
  assert.ok(bar2 && !bar2.classList.contains('omx-bar-merged-away'), 'per-post bar visible');
  bar2.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.ok(!doc.getElementById('ad7102').classList.contains('omx-cell-hidden'), 'original post expands');
  // Collapse the post again, then merge back.
  bar2.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  const groupBar2 = doc.querySelector('.omx-hidden-group-bar');
  assert.ok(groupBar2, 'group bar still present after per-post toggle');
  groupBar2.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 100));
  assert.match(doc.querySelector('.omx-hidden-group-bar').textContent, /已隐藏 3 条/);
  assert.ok(doc.getElementById('ad7103').classList.contains('omx-cell-merged-away'));
});

test('v0.9.33: records empty state centres explanation, hides filter chrome', async () => {
  // fake-indexeddb is shared across this file; earlier tests seeded
  // records, so clear the store to reach a true zero-record state.
  await new Promise((resolve) => {
    const req = indexedDB.open('oh-my-x', 2);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('posts')) return resolve();
      const tx = db.transaction('posts', 'readwrite');
      tx.objectStore('posts').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    };
    req.onerror = () => resolve();
  });
  const dom = makeDom(postFixture(), { posts: { enabled: false } });
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const root = window.document.getElementById('omx-root');
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(150);
  const empty = root.querySelector('.omx-empty-state');
  assert.ok(empty, 'empty state block exists');
  assert.match(empty.textContent, /暂无记录/);
  const chips = root.querySelector('.omx-chips');
  assert.equal(chips.style.display, 'none', 'filter chips collapsed with no records');
});

test('v0.9.36 popup: scroll reset, full text, promoted comments filtered, nested indent, video mp4, no load-more at end', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">truncated text</div>
      <button><span>显示更多</span></button>
      <div class="omx-media-frame"><video src="blob:https://x.com/abc" poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  doc.cookie = 'ct0=testct0';
  const tweet = (id, name, text, extra = {}) => ({
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: name, name } } } },
    legacy: { full_text: text, reply_count: 0, ...extra },
  });
  const entry = (entryId, result, promoted) => ({
    entryId,
    content: { entryType: 'TimelineTimelineItem', itemContent: {
      tweet_results: { result },
      ...(promoted ? { promotedMetadata: { advertiser: 'x' } } : {}),
    } },
  });
  const payload = { data: { threaded_conversation_with_injections_v2: { instructions: [
    { type: 'TimelineAddEntries', entries: [
      entry('tweet-111', tweet('111', 'alice', 'truncated text FULL TAIL', {
        extended_entities: { media: [{ video_info: { variants: [
          { content_type: 'video/mp4', bitrate: 100, url: 'https://video.twimg.com/low.mp4' },
          { content_type: 'video/mp4', bitrate: 900, url: 'https://video.twimg.com/high.mp4' },
        ] } }] },
      })),
      entry('conversationthread-222', tweet('222', 'bob', 'direct reply', { in_reply_to_status_id_str: '111' })),
      entry('conversationthread-333', tweet('333', 'carol', 'nested reply', { in_reply_to_status_id_str: '222' })),
      entry('tweet-444', tweet('444', 'ad', 'PROMOTED JUNK'), true),
      entry('tweet-555', tweet('555', 'spam', 'UNRELATED JUNK', { in_reply_to_status_id_str: '999' })),
      { entryId: 'cursor-bottom-1', content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: 'CURSOR1' } },
    ] },
  ] } } };
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) {
      return { ok: true, status: 200, text: async () =>
        'key:"qid12345{\\"focalTweetId\\":\\"111\\"}",name:"TweetDetail"' };
    }
    if (u.includes('/i/api/graphql/')) {
      return { ok: true, status: 200, json: async () => payload };
    }
    throw new Error('unexpected fetch ' + u);
  };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const mainText = doc.querySelector('main div[dir="auto"]');
  mainText.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 300));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  assert.equal(doc.activeElement, popup.querySelector('.omx-tp-modal'),
    'initial focus is the modal, not the close button (Space must pause, not close)');
  const body = popup.querySelector('.omx-tp-body');
  assert.match(body.textContent, /FULL TAIL/, 'full text swapped in');
  assert.doesNotMatch(body.textContent, /显示更多/, 'dead show-more removed');
  assert.doesNotMatch(body.textContent, /PROMOTED JUNK|UNRELATED JUNK/, 'promoted/unrelated comments filtered');
  const comments = [...popup.querySelectorAll('.omx-tp-comment')];
  assert.equal(comments.length, 2, 'direct + nested only');
  assert.equal(comments[1].dataset.depth, '1', 'nested depth');
  assert.ok(comments[1].style.marginLeft, 'nested indented');
  assert.ok(popup.querySelector('.omx-tp-comments-more'), 'load-more stays while cursor live despite reply_count 0');
  const video = popup.querySelector('video');
  assert.equal(video.src, 'https://video.twimg.com/high.mp4', 'mp4 variant swapped in');
  assert.equal(video.controls, true, 'native controls');
  // Scroll reset: simulate previous popup scroll, reopen.
  body.scrollTop = 300;
  popup.querySelector('.omx-tp-close').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  mainText.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(body.scrollTop, 0, 'scrollTop reset on reopen');
});


// --- Regression batch: 黄推 false positives / filter stickiness /
// import-armed custom JS (audit #2/#4/#3, phaseQ 15.8% FP rate).

const omxPost = (id, handle, text) => `<li id="cell${id}"><div role="article"><article role="none">
  <div><span>Author</span><span>@${handle}</span><a href="/${handle}/status/${id}"><time>1h</time></a></div>
  <div dir="auto" class="text-body font-normal">${text}</div>
  <div role="group"><button class="x-engagement-button">like</button></div>
  </article></div></li>`;

test('regression: tech post stays visible, adult spam hidden with hit reason on bar', async () => {
  const dom = makeDom(`<main><ul>
    ${omxPost(8101, 'techie', '微信公众号自动化，免费资源整理 https://example.com 扫码看同城 space 教程')}
    ${omxPost(8102, 'spambot', '福利姬私信我 t.me/abc')}
  </ul></main>`, { filter: { adultSpam: true, adultSpamLevel: 'standard' } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(!window.document.getElementById('cell8101').classList.contains('omx-cell-hidden'),
    'normal tech post not hidden');
  const spamCell = window.document.getElementById('cell8102');
  assert.ok(spamCell.classList.contains('omx-cell-hidden'), 'true adult spam hidden');
  const bar = spamCell.querySelector('.omx-hidden-bar');
  assert.ok(bar, 'placeholder bar exists');
  assert.match(bar.textContent, /黄推过滤（命中「福利姬」/, 'bar shows hit reason');
});

test('regression: removing block word / lowering adult level unhides without refresh', async () => {
  const dom = makeDom(`<main><ul>
    ${omxPost(8201, 'alice', 'this post mentions BLOCKMEWORD clearly')}
    ${omxPost(8202, 'bob', '成人视频 https://example.com')}
  </ul></main>`, {
    customJs: { enabled: true },
    filter: { customBlockWords: ['blockmeword'], adultSpam: true, adultSpamLevel: 'aggressive' },
  });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(window.document.getElementById('cell8201').classList.contains('omx-cell-hidden'), 'block word hides');
  assert.ok(window.document.getElementById('cell8202').classList.contains('omx-cell-hidden'), 'aggressive hides single strong + link');
  patchSectionVia(window, 'filter', { customBlockWords: [], adultSpamLevel: 'conservative' });
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(!window.document.getElementById('cell8201').classList.contains('omx-cell-hidden'),
    'post recovers after block word removed');
  assert.ok(!window.document.getElementById('cell8202').classList.contains('omx-cell-hidden'),
    'post recovers after adult level lowered');
});

// --- 0.9.37 filter P1s: hideById nested posts / hideCell reason
// refresh / stale-cache invalidation losing network bonuses.
// Network payloads reach the filter through the direct fetch hook,
// which installs ~3s after boot in jsdom (the injected page-world
// script never executes under runScripts:'outside-only').

function networkPayload({ id, handle, text, followers, createdDaysAgo = 900 }) {
  return {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [{
            entries: [{
              entryId: `tweet-${id}`,
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: String(id),
                      core: {
                        user_results: {
                          result: {
                            legacy: {
                              screen_name: handle,
                              name: handle,
                              followers_count: followers,
                              created_at: new Date(Date.now() - createdDaysAgo * 864e5).toUTCString(),
                            },
                          },
                        },
                      },
                      legacy: { full_text: text },
                    },
                  },
                },
              },
            }],
          }],
        },
      },
    },
  };
}

function mockNetworkFetch(window, getPayload) {
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/graphql/')) {
      const payload = getPayload();
      return {
        ok: true,
        status: 200,
        json: async () => payload,
        clone: () => ({ text: async () => JSON.stringify(payload) }),
      };
    }
    return { ok: false, status: 404, text: async () => '', clone: () => ({ text: async () => '{}' }) };
  };
}

async function deliverNetworkPayload(window) {
  await window.fetch('https://x.com/i/api/graphql/qid/HomeTimeline');
  await wait(250);
}

test('0.9.37 filter: network verdict hides nested detail focal post, not the thread', async () => {
  const dom = makeDom(`<main>
    <div role="article" id="thread"><article role="none">
      <div dir="auto" class="text-body font-normal">thread container</div>
      <div role="article" id="focal8301"><article role="none">
        <div><span>@spambot</span><a href="/spambot/status/8301"><time>1h</time></a></div>
        <div dir="auto" class="text-body font-normal">成人视频</div>
        <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
      </article></div>
      <div role="article" id="reply8302"><article role="none">
        <div><span>@bob</span><a href="/bob/status/8302"><time>1h</time></a></div>
        <div dir="auto" class="text-body font-normal">normal reply</div>
        <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
      </article></div>
    </article></div>
  </main>`, {
    customJs: { enabled: true },
    filter: { ads: false, adultSpam: true, adultSpamLevel: 'standard' },
  });
  const { window } = dom;
  // DOM alone scores 2 (one strong signal) < standard 4; only the
  // network low-followers + young-account bonuses reach 4.
  mockNetworkFetch(window, () => networkPayload({
    id: 8301, handle: 'spambot', text: '成人视频', followers: 5, createdDaysAgo: 10,
  }));
  window.eval(bundle);
  await wait(3300);
  const doc = window.document;
  const focal = doc.getElementById('focal8301');
  assert.ok(!focal.classList.contains('omx-cell-hidden'), 'DOM-only score does not hide focal');
  await deliverNetworkPayload(window);
  assert.ok(focal.classList.contains('omx-cell-hidden'), 'network verdict hides nested focal post');
  assert.equal(focal.getAttribute('data-omx-hidden'), 'adult-spam');
  const bar = focal.querySelector(':scope > .omx-hidden-bar');
  assert.ok(bar, 'placeholder bar inside the focal post itself');
  assert.match(bar.textContent, /低粉/, 'bar shows network bonus reason');
  assert.ok(!doc.getElementById('thread').classList.contains('omx-cell-hidden'),
    'thread container stays visible');
  assert.ok(!doc.getElementById('reply8302').classList.contains('omx-cell-hidden'),
    'sibling reply stays visible');
  // Settings round trip re-judges the nested post too.
  patchSectionVia(window, 'filter', { adultSpam: false });
  await wait(250);
  assert.ok(!focal.classList.contains('omx-cell-hidden'), 'toggle off unhides nested focal');
  patchSectionVia(window, 'filter', { adultSpam: true });
  await wait(250);
  assert.ok(focal.classList.contains('omx-cell-hidden'),
    'toggle back on re-hides nested focal without a new payload');
});

test('0.9.37 filter: hideCell refreshes reason/detail/attr when re-judged', async () => {
  const dom = makeDom(`<main><ul>
    ${omxPost(8401, 'spambot', 'blockmeword 福利姬私信我')}
  </ul></main>`, {
    customJs: { enabled: true },
    filter: { customBlockWords: ['blockmeword'], adultSpam: true, adultSpamLevel: 'standard' },
  });
  const { window } = dom;
  window.eval(bundle);
  await wait(400);
  const cell = window.document.getElementById('cell8401');
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'hidden initially');
  assert.equal(cell.getAttribute('data-omx-hidden'), 'custom-word');
  assert.match(cell.querySelector('.omx-hidden-bar').textContent, /blockmeword/);
  // Removing the block word re-judges the same post as adult-spam:
  // attr, bar label and detail must follow, not stay custom-word.
  patchSectionVia(window, 'filter', { customBlockWords: [] });
  await wait(400);
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'still hidden under the new reason');
  assert.equal(cell.getAttribute('data-omx-hidden'), 'adult-spam',
    'hidden attr refreshed to the new reason');
  const bar = cell.querySelector('.omx-hidden-bar');
  assert.match(bar.textContent, /黄推过滤（命中「福利姬」/, 'bar label/detail refreshed');
  // React wiping only the attribute must be repaired by the
  // observer rescan (previously hideCell early-returned and the
  // cell was re-queued on every mutation batch forever).
  cell.removeAttribute('data-omx-hidden');
  window.document.body.appendChild(window.document.createElement('div'));
  await wait(600);
  assert.equal(cell.getAttribute('data-omx-hidden'), 'adult-spam',
    'wiped hidden attr restored');
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'still hidden after attr repair');
});

test('0.9.37 filter: cache invalidation preserves network-scored hide', async () => {
  const dom = makeDom(`<main><ul>
    ${omxPost(8501, 'spambot', '成人视频')}
  </ul></main>`, {
    customJs: { enabled: true },
    filter: { ads: false, adultSpam: true, adultSpamLevel: 'aggressive' },
  });
  const { window } = dom;
  // Strong(2) + low followers(1) = 3: hides only at aggressive,
  // and only with the network bonus — DOM text alone scores 2.
  mockNetworkFetch(window, () => networkPayload({
    id: 8501, handle: 'spambot', text: '成人视频', followers: 5, createdDaysAgo: 900,
  }));
  window.eval(bundle);
  await wait(3300);
  const cell = window.document.getElementById('cell8501');
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'DOM-only score stays visible');
  await deliverNetworkPayload(window);
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'network bonus hides at aggressive');
  assert.match(cell.querySelector('.omx-hidden-bar').textContent, /低粉/);
  // Level round trip: standard unhides, aggressive re-hides from
  // preserved inputs — no new payload is delivered.
  patchSectionVia(window, 'filter', { adultSpamLevel: 'standard' });
  await wait(250);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'standard level unhides (score 3 < 4)');
  patchSectionVia(window, 'filter', { adultSpamLevel: 'aggressive' });
  await wait(250);
  assert.ok(cell.classList.contains('omx-cell-hidden'),
    'aggressive re-hides without a new payload');
  // Whitelist round trip.
  patchSectionVia(window, 'filter', { whitelist: ['spambot'] });
  await wait(250);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'whitelist unhides');
  patchSectionVia(window, 'filter', { whitelist: [] });
  await wait(250);
  assert.ok(cell.classList.contains('omx-cell-hidden'),
    'whitelist removal re-hides without a new payload');
  // Toggle round trip.
  patchSectionVia(window, 'filter', { adultSpam: false });
  await wait(250);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'adult-spam off unhides');
  patchSectionVia(window, 'filter', { adultSpam: true });
  await wait(250);
  assert.ok(cell.classList.contains('omx-cell-hidden'),
    'adult-spam back on re-hides without a new payload');
});

test('regression: __omx not page-writable and carries no write methods (import unit-tested in core)', async () => {
  const dom = makeDom(undefined, { customJs: { enabled: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 150));
  const omx = window.__omx;
  assert.ok(omx, '__omx exposed while custom JS enabled');
  const desc = Object.getOwnPropertyDescriptor(window, '__omx');
  // Non-configurable accessor with no setter: page can neither
  // assign, delete nor redefine it; we retract via the getter.
  assert.equal(desc.configurable, false, '__omx property is not page-redefinable');
  assert.equal(desc.set, undefined, '__omx property is not page-writable');
  assert.ok(Object.isFrozen(omx), '__omx handle is frozen');
  assert.throws(() => { window.__omx = {}; }, 'page assignment to __omx throws in strict mode');
  assert.equal(window.__omx, omx, '__omx unchanged after overwrite attempt');
  // No write route at all: a page script cannot persist
  // customJs code (or any setting) through the handle.
  assert.equal(omx.updateSettings, undefined);
  assert.equal(omx.patchSection, undefined);
  assert.equal(omx.importSettings, undefined);
  patchSectionVia(window, 'customJs', { enabled: false });
  assert.equal(window.__omx, undefined, '__omx retracted once custom JS is off');
});

test('regression: manual custom-JS Run retracts __omx afterwards', async () => {
  const dom = makeDom(undefined, { customJs: { enabled: false, code: 'window.__ran = 1;' } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(window.__omx, undefined, 'no handle while disabled');
  const root = window.document.getElementById('omx-root');
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  [...root.querySelectorAll('.omx-tab')].find((b) => b.textContent === '设置')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 80));
  const runBtn = [...root.querySelectorAll('.omx-btn')].find((b) => b.textContent === '立即运行');
  assert.ok(runBtn, 'run button exists');
  runBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(window.__omx, 'handle exposed during manual run');
  assert.equal(window.__omx.updateSettings, undefined, 'read-only even during manual run');
  // Injected code cannot execute under jsdom, so the run resolves
  // via its 5s no-result timeout; the handle must then be gone.
  await new Promise((r) => setTimeout(r, 5200));
  assert.equal(window.__omx, undefined, 'handle retracted after manual run');
});

test('auditA: custom-JS result event name is per-run random, not forgeable fixed name', async () => {
  const dom = makeDom(undefined, { customJs: { enabled: true, code: 'window.__ran = 1;' } });
  const { window } = dom;
  const injected = [];
  const observer = new window.MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.tagName === 'SCRIPT' && node.textContent.includes('omx-customjs-result')) {
          injected.push(node.textContent);
        }
      }
    }
  });
  observer.observe(window.document.documentElement, { childList: true, subtree: true });
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 400));
  observer.disconnect();
  assert.ok(injected.length >= 1, 'custom JS script injected');
  const text = injected.join('\n');
  assert.match(text, /omx-customjs-result-[0-9a-f]{24}/, 'random per-run event name');
  assert.ok(!text.includes("'omx-customjs-result'") && !text.includes('"omx-customjs-result"'),
    'fixed forgeable event name not used');
  // The handle the snippet receives is the read-only one.
  assert.equal(window.__omx.updateSettings, undefined);
  assert.equal(window.__omx.getSettings().customJs.code, '', 'code redacted in snippet-visible copy');
});

// --- Popup problems 1/3/6/7 (0.9.36 follow-up) -------------------

function popupFetchMock(window, payloadFor) {
  window.document.cookie = 'ct0=testct0';
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) {
      return { ok: true, status: 200, text: async () =>
        'key:"qid12345{\\"focalTweetId\\":\\"111\\"}",name:"TweetDetail"' };
    }
    if (u.includes('/i/api/graphql/')) {
      const payload = await payloadFor(u);
      return { ok: true, status: 200, json: async () => payload };
    }
    throw new Error('unexpected fetch ' + u);
  };
}

function detailPayloadFor(focalId, focalText, replies = []) {
  const tweet = (id, name, text, extra = {}) => ({
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: name, name } } } },
    legacy: { full_text: text, reply_count: replies.length, ...extra },
  });
  return { data: { threaded_conversation_with_injections_v2: { instructions: [
    { type: 'TimelineAddEntries', entries: [
      { entryId: `tweet-${focalId}`, content: { itemContent: {
        tweet_results: { result: tweet(focalId, 'alice', focalText) } } } },
      ...replies.map((r) => ({
        entryId: `conversationthread-${r.id}`,
        content: { itemContent: { tweet_results: { result:
          tweet(r.id, r.name, r.text, { in_reply_to_status_id_str: focalId }) } } },
      })),
    ] },
  ] } } };
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const clickEl = (window, el, init = {}) =>
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init }));

test('popup translation: full_text does not un-translate clone; toggle forwards + re-clones', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a>
      <button data-testid="caret" aria-label="更多"><span>…</span></button></div>
      <div><span class="tr-from">翻译自 英语</span><button class="tr-toggle"><span>显示原文</span></button></div>
      <div dir="auto" class="text-body font-normal" lang="zh">埃隆把 Twitter 改名了，但没人停止叫它 Twitter。为什么？</div>
      <button><span>显示更多</span></button>
      <div role="group"><button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  // Original toggle flips the timeline post between languages,
  // like X does.
  let translated = true;
  doc.querySelector('.tr-toggle').addEventListener('click', () => {
    translated = !translated;
    doc.querySelector('main div[dir="auto"]').textContent = translated
      ? '埃隆把 Twitter 改名了，但没人停止叫它 Twitter。为什么？'
      : 'Elon renamed Twitter, but nobody stopped saying Twitter. Why?';
    doc.querySelector('.tr-toggle span').textContent = translated ? '显示原文' : '显示翻译';
    doc.querySelector('.tr-from').textContent = translated ? '翻译自 英语' : '';
  });
  popupFetchMock(window, () =>
    detailPayloadFor('111', 'Elon renamed Twitter, but nobody stopped saying Twitter. Why? 😂 FULL'));
  window.eval(bundle);
  await sleepMs(50);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(350);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  // Focal full_text (original language, longer) must NOT replace
  // the translated clone text.
  assert.match(popup.querySelector('.omx-tp-body').textContent, /埃隆把 Twitter 改名了/);
  assert.doesNotMatch(popup.querySelector('.omx-tp-body').textContent, /FULL/);
  // Clone toggle is wired: forwards to original, re-clones.
  const cloneToggle = [...popup.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === '显示原文');
  assert.ok(cloneToggle, 'clone toggle exists');
  assert.equal(cloneToggle.hasAttribute('data-omx-dead'), false, 'toggle not degraded');
  clickEl(window, cloneToggle);
  await sleepMs(400);
  assert.equal(translated, false, 'original toggle was clicked');
  assert.match(popup.querySelector('.omx-tp-body').textContent, /Elon renamed Twitter/);
  assert.match(popup.querySelector('.omx-tp-body').textContent, /FULL/,
    'full text swapped in once original language is showing');
  // Toggle back to translated.
  const backToggle = [...popup.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === '显示翻译');
  assert.ok(backToggle, 'toggle flipped label');
  clickEl(window, backToggle);
  await sleepMs(400);
  assert.equal(translated, true);
  assert.match(popup.querySelector('.omx-tp-body').textContent, /埃隆把 Twitter 改名了/);
});

test('popup dead controls: engagement/caret/follow/poll forward, reply new tab, unknown degraded', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a>
      <button data-testid="caret" aria-label="更多">…</button>
      <button class="follow-btn">关注</button></div>
      <div dir="auto" class="text-body font-normal">poll post</div>
      <div class="poll">
        <div role="radio" aria-checked="false"><span>Yes</span></div>
        <div role="radio" aria-checked="false"><span>No</span></div>
      </div>
      <button class="mystery">???</button>
      <div role="group">
        <button data-testid="reply" aria-label="3 回复。回复">3</button>
        <button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button>
        <button aria-label="分享帖子">share</button>
        <a href="/alice/status/111/analytics">100 views</a>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  const hits = { caret: 0, follow: 0, like: 0, share: 0, poll: -1 };
  doc.querySelector('[data-testid="caret"]').addEventListener('click', () => hits.caret++);
  doc.querySelector('.follow-btn').addEventListener('click', (e) => {
    hits.follow++;
    e.currentTarget.textContent = '正在关注';
  });
  doc.querySelector('[data-testid="like"]').addEventListener('click', (e) => {
    hits.like++;
    e.currentTarget.textContent = '10';
    e.currentTarget.setAttribute('aria-label', '10 喜欢次数。喜欢');
  });
  doc.querySelector('main [aria-label="分享帖子"]').addEventListener('click', () => hits.share++);
  doc.querySelectorAll('main [role="radio"]').forEach((opt, i) =>
    opt.addEventListener('click', () => {
      hits.poll = i;
      doc.querySelector('.poll').innerHTML = '<div>Yes 70%</div><div>No 30%</div>';
    }));
  const opened = [];
  window.open = (url) => { opened.push(url); return {}; };
  popupFetchMock(window, () => detailPayloadFor('111', 'poll post'));
  window.eval(bundle);
  await sleepMs(50);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const inPopup = (sel) => popup.querySelector(sel);

  // Unknown button: degraded, no tab stop, click swallowed.
  const mystery = inPopup('.mystery');
  assert.equal(mystery.dataset.omxDead, '1');
  assert.equal(mystery.tabIndex, -1);
  assert.equal(mystery.getAttribute('aria-disabled'), 'true');

  // Like forwards to original and clone state syncs.
  clickEl(window, inPopup('[data-testid="like"]'));
  assert.equal(hits.like, 1, 'like forwarded');
  await sleepMs(550);
  assert.equal(inPopup('[data-testid="like"]').textContent, '10', 'clone like count synced');
  assert.equal(popup.hidden, false, 'popup stays open after like');

  // Follow forwards and syncs label.
  clickEl(window, inPopup('.follow-btn'));
  assert.equal(hits.follow, 1, 'follow forwarded');
  await sleepMs(550);
  assert.equal(inPopup('.follow-btn').textContent, '正在关注');

  // Reply opens original in a new tab, does not forward.
  clickEl(window, inPopup('[data-testid="reply"]'));
  assert.deepEqual(opened, ['https://x.com/alice/status/111']);

  // Poll vote forwards and re-clones with results.
  clickEl(window, popup.querySelectorAll('[role="radio"]')[0]);
  assert.equal(hits.poll, 0, 'poll vote forwarded');
  await sleepMs(800);
  assert.match(popup.querySelector('.omx-tp-body').textContent, /Yes 70%/);

  // Share (menu) forwards and closes popup so X menu is visible.
  clickEl(window, popup.querySelector('[aria-label="分享帖子"]'));
  assert.equal(hits.share, 1, 'share forwarded');
  assert.equal(popup.hidden, true, 'popup closed for menu');

  // Reopen; caret forwards and closes.
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  assert.equal(popup.hidden, false, 'popup reopened');
  // omx overflow button hidden in clone; copy button wired (not dead).
  await sleepMs(100);
  const more = popup.querySelector('[data-omx-more]');
  if (more) assert.equal(window.getComputedStyle(more).display, 'none', 'omx overflow hidden in clone');
  const copy = popup.querySelector('[data-omx-copytext]');
  if (copy) assert.equal(copy.hasAttribute('data-omx-dead'), false, 'omx copy not degraded');
  clickEl(window, popup.querySelector('[data-testid="caret"]'));
  assert.equal(hits.caret, 1, 'caret forwarded');
  assert.equal(popup.hidden, true, 'popup closed for caret menu');
});

test('popup click semantics: x.com links new tab, ctrl+click detail, dblclick selects, group gap opens', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">body text here</div>
      <div role="group"><button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button><span class="gap"> </span></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  const opened = [];
  window.open = (url) => { opened.push(url); return {}; };
  popupFetchMock(window, () => detailPayloadFor('111', 'body text here'));
  window.eval(bundle);
  await sleepMs(50);
  const body = doc.querySelector('main div[dir="auto"]');

  // Ctrl+click body: detail in new tab, no popup.
  clickEl(window, body, { ctrlKey: true });
  assert.deepEqual(opened, ['https://x.com/alice/status/111']);
  assert.ok(!doc.querySelector('.omx-tweet-popup:not([hidden])'), 'no popup on ctrl+click');

  // Double-click: first click waits, second cancels; popup never opens.
  clickEl(window, body, { detail: 1 });
  await sleepMs(60);
  assert.ok(!doc.querySelector('.omx-tweet-popup:not([hidden])'), 'popup waits out dblclick window');
  clickEl(window, body, { detail: 2 });
  await sleepMs(400);
  assert.ok(!doc.querySelector('.omx-tweet-popup:not([hidden])'), 'dblclick does not open popup');

  // Single real click opens after the delay.
  clickEl(window, body, { detail: 1 });
  await sleepMs(400);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'single click opens after delay');

  // x.com link inside popup gets target=_blank (default proceeds).
  const author = popup.querySelector('a[href="/alice"]');
  doc.addEventListener('click', (e) => {
    if (e.target.closest?.('.omx-tweet-popup a')) e.preventDefault();
  }, true);
  // capture-phase preventDefault in this listener runs after the
  // overlay handler? Both capture on ancestors: document first.
  // So instead dispatch and inspect target set by overlay handler
  // via a bubble listener check below.
  clickEl(window, author);
  assert.equal(author.target, '_blank', 'x.com popup link opens new tab');
  assert.equal(author.rel, 'noopener');

  // Close, then engagement-group gap click opens like body click.
  clickEl(window, popup.querySelector('.omx-tp-close'));
  assert.equal(popup.hidden, true);
  clickEl(window, doc.querySelector('main .gap'));
  await sleepMs(100);
  assert.equal(popup.hidden, false, 'group gap click opens popup');
});

test('popup race/focus: dialog attrs, focus trap + restore, Esc swallowed and cancels pending', async () => {
  const dom = makeDom(`<main>
    <button id="before">before</button>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">truncated…</div>
      <button><span>显示更多</span></button>
      <div role="group"><button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => detailPayloadFor('111', 'truncated… FULL'));
  window.eval(bundle);
  await sleepMs(50);
  const body = doc.querySelector('main div[dir="auto"]');
  const esc = () => {
    const ev = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    doc.body.dispatchEvent(ev);
    return ev;
  };
  // Esc during the 120ms auto-expand delay cancels the open.
  clickEl(window, body);
  const escEv = esc();
  assert.equal(escEv.defaultPrevented, true, 'Esc swallowed during pending open');
  await sleepMs(300);
  assert.ok(!doc.querySelector('.omx-tweet-popup:not([hidden])'), 'pending open cancelled by Esc');

  // Open for real (expand delay), check dialog semantics + focus.
  doc.querySelector('#before').focus();
  clickEl(window, body);
  await sleepMs(300);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const modal = popup.querySelector('.omx-tp-modal');
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(modal.getAttribute('aria-modal'), 'true');
  assert.equal(doc.activeElement, modal, 'focus moves into dialog (modal, not close btn)');

  // Tab from last focusable wraps to first.
  const focusables = [...modal.querySelectorAll('a[href], button:not([disabled])')]
    .filter((el) => el.tabIndex >= 0 && window.getComputedStyle(el).display !== 'none');
  const last = focusables[focusables.length - 1];
  last.focus();
  const tabEv = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  last.dispatchEvent(tabEv);
  assert.equal(tabEv.defaultPrevented, true, 'Tab wrap prevented');
  assert.equal(doc.activeElement, focusables[0], 'Tab wraps to first focusable');

  // Esc closes, is swallowed, focus restored.
  let docSawEsc = false;
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') docSawEsc = true; });
  esc();
  assert.equal(popup.hidden, true, 'Esc closes');
  assert.equal(docSawEsc, false, 'Esc not propagated to page');
  assert.equal(doc.activeElement, doc.querySelector('#before'), 'focus restored');
});

test('popup race: late TweetDetail for previous post does not cross into current popup', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a><a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">post A</div>
      <div role="group"></div>
    </article></div>
    <div role="article"><article role="none">
      <div><a href="/bob"><span>Bob</span></a><a href="/bob/status/222"><time>2h</time></a></div>
      <div dir="auto" class="text-body font-normal">post B</div>
      <div role="group"></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  let resolveA;
  let graphqlCalls = 0;
  popupFetchMock(window, () => {
    graphqlCalls++;
    if (graphqlCalls === 1) {
      return new Promise((resolve) => { resolveA = () => resolve(
        detailPayloadFor('111', 'post A', [{ id: '901', name: 'x', text: 'REPLY FOR A' }])); });
    }
    return detailPayloadFor('222', 'post B', [{ id: '902', name: 'y', text: 'REPLY FOR B' }]);
  });
  window.eval(bundle);
  await sleepMs(50);
  const texts = doc.querySelectorAll('main div[dir="auto"]');
  clickEl(window, texts[0]);
  await sleepMs(150);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup A opens');
  clickEl(window, popup.querySelector('.omx-tp-close'));
  clickEl(window, texts[1]);
  await sleepMs(300);
  assert.match(popup.textContent, /post B/);
  assert.match(popup.textContent, /REPLY FOR B/);
  // A's response lands late; B's popup must be untouched.
  resolveA();
  await sleepMs(300);
  assert.match(popup.textContent, /post B/);
  assert.doesNotMatch(popup.textContent, /REPLY FOR A/);
  assert.match(popup.textContent, /REPLY FOR B/);
});


// --- Popup verify-0937 fixes: group choice, media scope, Esc, async reclone --

test('popup video post: player role=group before engagement bar does not steal wiring', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">video post</div>
      <div class="omx-media-frame"><div role="group" class="player">
        <video poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video>
        <button class="play-btn" aria-label="播放">play</button>
        <button class="mute-btn" aria-label="静音">mute</button>
      </div></div>
      <div role="group" class="bar">
        <button class="x-engagement-button" data-testid="reply" aria-label="3 回复。回复">3</button>
        <button class="x-engagement-button" data-testid="like" aria-label="9 喜欢次数。喜欢">9</button>
        <button class="x-engagement-button" aria-label="分享帖子">share</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  const hits = { like: 0, share: 0, play: 0 };
  doc.querySelector('main [data-testid="like"]').addEventListener('click', () => hits.like++);
  doc.querySelector('main [aria-label="分享帖子"]').addEventListener('click', () => hits.share++);
  doc.querySelector('main .play-btn').addEventListener('click', () => hits.play++);
  const opened = [];
  window.open = (url) => { opened.push(url); return {}; };
  popupFetchMock(window, () => detailPayloadFor('111', 'video post'));
  window.eval(bundle);
  await sleepMs(50);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  for (const sel of ['[data-testid="reply"]', '[data-testid="like"]', '[aria-label="分享帖子"]']) {
    const btn = popup.querySelector(sel);
    assert.ok(btn, `${sel} in clone`);
    assert.equal(btn.hasAttribute('data-omx-dead'), false, `${sel} not degraded`);
    assert.equal(btn.dataset.omxWired, '1', `${sel} wired`);
  }
  clickEl(window, popup.querySelector('[data-testid="like"]'));
  assert.equal(hits.like, 1, 'like forwards to original engagement bar');
  assert.equal(popup.hidden, false, 'popup stays open after like');
  clickEl(window, popup.querySelector('[data-testid="reply"]'));
  assert.deepEqual(opened, ['https://x.com/alice/status/111'], 'reply opens new tab');
  clickEl(window, popup.querySelector('[aria-label="分享帖子"]'));
  assert.equal(hits.share, 1, 'share forwards');
  assert.equal(hits.play, 0, 'player button never forwarded as engagement');
  assert.equal(popup.hidden, true, 'popup closes for share menu');
});

test('popup prepareCloneMedia: frame parent is content root, only frame overlays click-through', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none"><div class="content">
      <div class="head"><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">media post</div>
      <div class="omx-media-frame"><div role="group" class="player">
        <video poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video>
        <div class="poster"></div>
        <button class="play-btn" aria-label="播放">play</button>
      </div></div>
      <div class="omx-media-frame sibling-frame"><img class="sibling-photo" src="https://pbs.twimg.com/media/xyz.jpg"></div>
      <a class="ext-link" href="https://example.com/">link</a>
      <div role="group" class="bar">
        <button class="x-engagement-button" data-testid="like" aria-label="9 喜欢次数。喜欢">9</button>
      </div>
    </div></article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => detailPayloadFor('111', 'media post'));
  window.eval(bundle);
  await sleepMs(50);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const pe = (sel) => popup.querySelector(sel).style.pointerEvents;
  // Header / text / link / action / sibling media stay clickable.
  for (const sel of ['.head', '.head a', 'div[dir="auto"]', '.ext-link',
    '.bar', '[data-testid="like"]', '.sibling-frame', '.sibling-photo']) {
    assert.notEqual(pe(sel), 'none', `${sel} must not be pointer-events:none`);
  }
  // Video overlays inside the frame are click-through; video is not.
  assert.equal(pe('.poster'), 'none', 'poster overlay click-through');
  assert.equal(pe('.play-btn'), 'none', 'player button click-through');
  assert.notEqual(pe('video'), 'none', 'video itself clickable');
});

test('popup Esc on first open: cancels 250ms pending click and is swallowed', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">body text</div>
      <div role="group"><button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => detailPayloadFor('111', 'body text'));
  window.eval(bundle);
  await sleepMs(50);
  // Popup has never opened; a real click is pending for 250ms.
  clickEl(window, doc.querySelector('main div[dir="auto"]'), { detail: 1 });
  let pageSawEsc = false;
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') pageSawEsc = true; }, true);
  const ev = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  doc.body.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, true, 'Esc swallowed during first pending open');
  assert.equal(pageSawEsc, false, 'later page handler does not see Esc');
  await sleepMs(400);
  assert.ok(!doc.querySelector('.omx-tweet-popup:not([hidden])'), 'pending open cancelled');
});

test('popup translation reclone waits for async original state change', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div><span class="tr-from">翻译自 英语</span><button class="tr-toggle"><span>显示原文</span></button></div>
      <div dir="auto" class="text-body font-normal">译文内容</div>
      <div role="group"><button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  // X flips asynchronously (network): 700ms after the forwarded click.
  doc.querySelector('.tr-toggle').addEventListener('click', () => {
    setTimeout(() => {
      doc.querySelector('main div[dir="auto"]').textContent = 'Original text';
      doc.querySelector('.tr-toggle span').textContent = '显示翻译';
      doc.querySelector('.tr-from').textContent = '';
    }, 700);
  });
  popupFetchMock(window, () => detailPayloadFor('111', 'Original text'));
  window.eval(bundle);
  await sleepMs(50);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const toggle = [...popup.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === '显示原文');
  assert.ok(toggle, 'clone toggle exists');
  clickEl(window, toggle);
  await sleepMs(400);
  assert.match(popup.querySelector('.omx-tp-body').textContent, /译文内容/,
    'still translated before original flips');
  await sleepMs(1200);
  assert.match(popup.querySelector('.omx-tp-body').textContent, /Original text/,
    're-cloned once original state changed');
});

test('popup poll reclone waits for async results', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">poll post</div>
      <div class="poll">
        <div role="radio" aria-checked="false"><span>Yes</span></div>
        <div role="radio" aria-checked="false"><span>No</span></div>
      </div>
      <div role="group"><button data-testid="like" aria-label="9 喜欢次数。喜欢">9</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  let voted = -1;
  doc.querySelectorAll('main [role="radio"]').forEach((opt, i) =>
    opt.addEventListener('click', () => {
      voted = i;
      setTimeout(() => {
        doc.querySelector('.poll').innerHTML = '<div>Yes 70%</div><div>No 30%</div>';
      }, 700);
    }));
  popupFetchMock(window, () => detailPayloadFor('111', 'poll post'));
  window.eval(bundle);
  await sleepMs(50);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  clickEl(window, popup.querySelectorAll('[role="radio"]')[0]);
  assert.equal(voted, 0, 'vote forwarded');
  await sleepMs(1600);
  assert.match(popup.querySelector('.omx-tp-body').textContent, /Yes 70%/,
    're-cloned once poll results landed');
});

// --- master switch / download bounds / layout sanitize (audit 5/9/10) ---

test('master enabled=false gates inline buttons, lightbox, hotkeys, x-tweaks and page CSS', async () => {
  const dom = makeDom(`<main>
    <div role="tablist"><div role="tab">For you</div><div role="tab">Following</div></div>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">hello</div>
      <img src="https://pbs.twimg.com/media/abc.jpg">
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, {
    enabled: false,
    hotkeys: true,
    layout: { enabled: true, navDensity: 'compact', hideMetrics: true },
    reading: { focusMode: true, theme: 'paper' },
    filter: { hideSuggestedContent: true, quoteTweets: 'dim', hideForYouTimeline: true },
    eyeCare: { enabled: true },
    download: { lightbox: true, longPressSelect: true },
    appearance: { customCss: 'body { color: red; }' },
  });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(doc.querySelector('[data-omx-copytext]'), null, 'no inline buttons');
  assert.equal(doc.querySelector('[data-omx-download]'), null, 'no download button');
  assert.equal(doc.querySelector('[data-omx-more]'), null, 'no overflow button');
  const html = doc.documentElement;
  assert.equal(html.getAttribute('data-omx-enabled'), '0');
  assert.equal(html.getAttribute('data-omx-nav'), 'default', 'nav density inert');
  assert.equal(html.getAttribute('data-omx-hide-metrics'), '0', 'hide metrics inert');
  assert.equal(html.getAttribute('data-omx-hide-suggested'), '0', 'hide recommended inert');
  assert.equal(html.getAttribute('data-omx-focus'), '0', 'focus inert');
  assert.equal(html.getAttribute('data-omx-quote'), 'show');
  assert.equal(html.getAttribute('data-omx-page-theme'), 'follow');
  assert.equal(doc.getElementById('omx-layout-style'), null, 'no layout CSS');
  assert.equal(doc.getElementById('omx-reading-style'), null, 'no reading CSS');
  assert.equal(doc.getElementById('omx-appearance-style'), null, 'no appearance CSS');
  assert.equal(doc.getElementById('omx-custom-css'), null, 'no custom CSS');
  assert.equal(doc.getElementById('omx-eye-care-overlay'), null, 'no eye-care overlay');
  // Unconditional sticky-tab/banner rules must be master-gated.
  const tweaksCss = doc.getElementById('omx-tweaks-style')?.textContent || '';
  assert.match(tweaksCss, /html\[data-omx-enabled="1"\] main \[role="tablist"\]/);
  assert.doesNotMatch(tweaksCss, /(^|\n)\s*main \[role="tablist"\],/);

  // Lightbox must not claim the image click.
  const img = doc.querySelector('img[src*="pbs.twimg.com/media/"]');
  img.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 30));
  const lb = doc.querySelector('.omx-lightbox');
  assert.ok(!lb || lb.hidden, 'lightbox stays closed');

  // Hotkey d must not download.
  const article = doc.querySelector('[role="article"]');
  article.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 30));
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent).join(' ');
  assert.doesNotMatch(toasts, /下载/);
});

test('blob/MSE video download is an explicit failure, not a poster JPG success', async () => {
  const fixture = `<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">video post</div>
      <video src="blob:https://x.com/abc" poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`;
  const dom = makeDom(fixture, { download: { enabled: true, videos: true, images: true, zip: false } });
  const { window } = dom;
  const doc = window.document;
  const gmCalls = [];
  window.GM_download = (d) => { gmCalls.push(d); d.onload?.(); return { abort() {} }; };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const btn = doc.querySelector('[data-omx-download]');
  assert.ok(btn, 'download button exists so the click can explain');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(gmCalls.length, 0, 'poster must not be downloaded as the video');
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent).join(' | ');
  assert.match(toasts, /失败/, 'explicit failure toast: ' + toasts);
  assert.match(toasts, /流媒体|blob|MSE/, 'reason names the stream: ' + toasts);

  // Video download off: the poster must not sneak in as an image,
  // and no dead download button is shown.
  const dom2 = makeDom(fixture, { download: { enabled: true, videos: false, images: true, zip: false } });
  dom2.window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    dom2.window.document.querySelector('[data-omx-download]'), null,
    'videos off + blob-only media: no download button',
  );
});

test('quoted media is not downloaded; main post id wins without a timestamp', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <img src="https://pbs.twimg.com/media/main.jpg">
      <div role="article"><article role="none">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/222"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted text</div>
        <video src="https://video.twimg.com/quoted.mp4"></video>
        <img src="https://pbs.twimg.com/card_img/quoted.jpg">
      </article></div>
      <div><a href="/alice/status/111">permalink</a></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { download: { enabled: true, videos: true, images: true, zip: false } });
  const { window } = dom;
  const doc = window.document;
  const gmCalls = [];
  window.GM_download = (d) => { gmCalls.push(d); d.onload?.(); return { abort() {} }; };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const btn = doc.querySelector('[data-omx-download]');
  assert.ok(btn, 'download button exists');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(gmCalls.length, 1, 'only the main post image: ' + JSON.stringify(gmCalls.map((c) => c.url)));
  assert.match(gmCalls[0].url, /media\/main\.jpg/);
  assert.match(gmCalls[0].name, /111/, 'filename uses main id');
  assert.doesNotMatch(gmCalls[0].name, /222/, 'not the quoted id');
});

test('zip total cap: overflow files are saved individually, not dropped or ballooned', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">two images</div>
      <img src="https://pbs.twimg.com/media/one.jpg">
      <img src="https://pbs.twimg.com/media/two.jpg">
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { download: { enabled: true, images: true, zip: true } });
  const { window } = dom;
  const doc = window.document;
  window.__OMX_ZIP_CAP_BYTES__ = 10;
  window.GM_xmlhttpRequest = (d) => {
    if (String(d.url).includes('placeholder.json')) {
      d.onload?.({ status: 200, responseText: JSON.stringify({ TweetDetail: { queryId: 'qid12345' } }) });
    } else {
      d.onload?.({ status: 200, response: new ArrayBuffer(8), responseHeaders: 'content-length: 8' });
    }
    return { abort() {} };
  };
  window.URL.createObjectURL = () => 'blob:mock';
  window.URL.revokeObjectURL = () => {};
  const downloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push(this.download);
  };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const btn = doc.querySelector('[data-omx-download]');
  assert.ok(btn, 'download button exists');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(downloads.length, 2, 'zip + overflow file: ' + downloads.join(','));
  assert.ok(downloads.some((n) => n.endsWith('.zip')), 'one zip');
  assert.ok(downloads.some((n) => n.endsWith('.jpg')), 'overflow saved individually');
});

test('long-press download suppresses the subsequent click', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">photo</div>
      <img src="https://pbs.twimg.com/media/abc.jpg">
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { download: { enabled: true, longPressSelect: true, lightbox: false } });
  const { window } = dom;
  const doc = window.document;
  const downloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push(this.download);
  };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const img = doc.querySelector('img[src*="pbs.twimg.com/media/"]');
  const down = new window.Event('pointerdown', { bubbles: true, cancelable: true });
  Object.assign(down, { pointerType: 'touch', button: 0 });
  img.dispatchEvent(down);
  await new Promise((r) => setTimeout(r, 650));
  assert.equal(downloads.length, 1, 'long-press downloaded once');
  let clickReachedPage = false;
  doc.addEventListener('click', () => { clickReachedPage = true; });
  img.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(clickReachedPage, false, 'release click swallowed (no lightbox/popup/photo view)');
});

test('layout percentages are sanitized: >= 0 and sum to 100', async () => {
  const dom = makeDom(undefined, {
    layout: { enabled: true, leftPct: -19, centerPct: 103, rightPct: 16 },
  });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const root = doc.getElementById('omx-root');
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 60));
  [...root.querySelectorAll('.omx-tab')].find((b) => b.textContent === '设置')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  const total = doc.querySelector('.omx-layout-editor-total');
  assert.ok(total, 'layout editor rendered');
  assert.match(total.textContent, /合计 100%/, 'editor total is 100: ' + total.textContent);
  for (const input of doc.querySelectorAll('.omx-lane-num')) {
    assert.ok(Number(input.value) >= 0, 'lane >= 0: ' + input.value);
  }
  // Typing an out-of-range lane goes through patchSection sanitize.
  const leftInput = doc.querySelector('.omx-lane-num');
  leftInput.value = '999';
  leftInput.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  const stored = window.__gmStore.get('ohmyx.settings.v1');
  const l = stored.layout;
  assert.ok(l.leftPct >= 0 && l.centerPct >= 0 && l.rightPct >= 0, JSON.stringify(l));
  assert.ok(Math.abs(l.leftPct + l.centerPct + l.rightPct - 100) < 0.11,
    'stored sum 100: ' + JSON.stringify(l));
});

test('localStorage fallback: cross-tab storage event syncs settings', async () => {
  const dom = makeDom();
  const { window } = dom;
  const doc = window.document;
  window.GM_getValue = undefined;
  window.GM_setValue = undefined;
  window.localStorage.setItem('ohmyx.settings.v1', JSON.stringify({ enabled: true }));
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(doc.querySelector('[data-omx-copytext]'), 'buttons present while enabled');
  const ev = new window.Event('storage');
  Object.assign(ev, {
    key: 'ohmyx.settings.v1',
    newValue: JSON.stringify({ enabled: false }),
  });
  window.dispatchEvent(ev);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(doc.querySelector('[data-omx-copytext]'), null,
    'external disable removes inline buttons');
  assert.equal(doc.documentElement.getAttribute('data-omx-enabled'), '0');
});

test('v0.9.37 popup: master switch gates open and closes open popup', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { customJs: { enabled: true }, popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const doc = window.document;
  const omx = window.__omx;
  assert.ok(omx, '__omx handle for settings flips');
  const mainText = doc.querySelector('main div[dir="auto"]');
  const clickBody = () =>
    mainText.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  clickBody();
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens while enabled');

  // Master switch off: open popup closes, body clicks no longer open it.
  updateSettingsVia(window, { enabled: false });
  assert.equal(popup.hidden, true, 'master switch off closes open popup');
  clickBody();
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(popup.hidden, true, 'body click does not open popup while disabled');

  // Re-enable: popup works again; popup switch off closes it too.
  updateSettingsVia(window, { enabled: true });
  clickBody();
  assert.equal(popup.hidden, false, 'popup opens again after re-enable');
  patchSectionVia(window, 'popup', { enabled: false });
  assert.equal(popup.hidden, true, 'popup switch off closes open popup');
  clickBody();
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(popup.hidden, true, 'body click does not open popup while popup switch off');
});

test('v0.9.37 layout: centerFill-off centerPct survives sanitize, capped at residual', async () => {
  const dom = makeDom(undefined, { customJs: { enabled: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));
  const omx = window.__omx;
  patchSectionVia(window, 'layout', { centerFill: false, leftPct: 16, centerPct: 40, rightPct: 16 });
  assert.equal(omx.getSettings().layout.centerPct, 40, 'explicit centre width kept');
  patchSectionVia(window, 'layout', { centerPct: 95 });
  assert.equal(omx.getSettings().layout.centerPct, 68, 'centre capped at residual, no overflow');
  patchSectionVia(window, 'layout', { centerFill: true, leftPct: 20, rightPct: 20 });
  assert.equal(omx.getSettings().layout.centerPct, 60, 'centerFill on: centre is residual');
});

// --- master switch / security (audit §5/§8/§9/§10) ---------------

test('master switch gates customJs execution and __omx exposure', async () => {
  // Master off at load + customJs on with a remote URL: the remote
  // file must not even be fetched, and no handle is exposed.
  const domOff = makeDom(undefined, {
    enabled: false,
    customJs: { enabled: true, url: 'https://raw.githubusercontent.com/x/custom.js', code: 'window.__ran = 1;' },
  });
  const gmUrls = [];
  domOff.window.GM_xmlhttpRequest = (d) => {
    gmUrls.push(String(d.url));
    d.onerror?.(new Error('offline'));
    return { abort() {} };
  };
  domOff.window.eval(bundle);
  await sleepMs(200);
  assert.equal(domOff.window.__omx, undefined, 'no __omx while master off');
  assert.ok(!gmUrls.some((u) => u.includes('custom.js')), 'remote custom JS not fetched while master off: ' + gmUrls.join(','));

  // Control: master on fetches it (and exposes the handle).
  const domOn = makeDom(undefined, {
    customJs: { enabled: true, url: 'https://raw.githubusercontent.com/x/custom.js' },
  });
  const gmUrlsOn = [];
  domOn.window.GM_xmlhttpRequest = (d) => {
    gmUrlsOn.push(String(d.url));
    d.onerror?.(new Error('offline'));
    return { abort() {} };
  };
  domOn.window.eval(bundle);
  await sleepMs(200);
  assert.ok(gmUrlsOn.some((u) => u.includes('custom.js')), 'remote custom JS fetched while master on');
  assert.ok(domOn.window.__omx, '__omx exposed while master + customJs on');
});

test('manual custom-JS Run is refused while master switch is off', async () => {
  const dom = makeDom(undefined, {
    enabled: false,
    customJs: { enabled: false, code: 'window.__ran = 1;' },
  });
  const { window } = dom;
  window.eval(bundle);
  await sleepMs(150);
  assert.equal(window.__omx, undefined, 'no handle while master off');
  const root = window.document.getElementById('omx-root');
  root.querySelector('.omx-badge').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleepMs(80);
  [...root.querySelectorAll('.omx-tab')].find((b) => b.textContent === '自定义 JS')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleepMs(80);
  const runBtn = [...root.querySelectorAll('.omx-btn')].find((b) => b.textContent === '立即运行');
  assert.ok(runBtn, 'run button exists');
  runBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await sleepMs(300);
  assert.equal(window.__omx, undefined, 'manual run does not expose __omx while master off');
  assert.match(root.textContent, /主开关已关闭/, 'run refusal names the master switch');
});

test('__omx is a non-configurable accessor; master off unexposes the value', async () => {
  const dom = makeDom(undefined, { customJs: { enabled: true } });
  const { window } = dom;
  window.eval(bundle);
  await sleepMs(150);
  const omx = window.__omx;
  assert.ok(omx, '__omx exposed while custom JS enabled');
  const desc = Object.getOwnPropertyDescriptor(window, '__omx');
  assert.equal(desc.configurable, false, '__omx cannot be redefined/deleted by the page');
  assert.equal(desc.enumerable, false);
  assert.equal(typeof desc.get, 'function', 'accessor property (closure-gated value)');
  assert.equal(desc.set, undefined, 'no setter: page assignment cannot replace it');
  assert.throws(() => { window.__omx = {}; }, 'page assignment throws');
  assert.throws(
    () => Object.defineProperty(window, '__omx', { value: {} }),
    'page defineProperty throws',
  );
  assert.throws(() => { delete window.__omx; }, 'page delete throws in strict mode');
  assert.equal(window.__omx, omx, '__omx unchanged after tamper attempts');
  assert.ok(Object.isFrozen(omx), 'handle itself is frozen');

  // Master off: value retracts even though the non-configurable
  // accessor itself necessarily remains (documented residual).
  updateSettingsVia(window, { enabled: false });
  assert.equal(window.__omx, undefined, 'master off unexposes __omx value');
  assert.ok(Object.getOwnPropertyDescriptor(window, '__omx'), 'accessor descriptor remains');
  // Master back on re-exposes the same handle through the getter.
  updateSettingsVia(window, { enabled: true });
  assert.equal(window.__omx, omx, 'master on re-exposes __omx');
  // CustomJs toggle off also retracts.
  patchSectionVia(window, 'customJs', { enabled: false });
  assert.equal(window.__omx, undefined, 'customJs off unexposes __omx value');
});

test('network direct hook: master off => no response clone, master on => clone', async () => {
  const dom = makeDom(undefined, { customJs: { enabled: true } });
  const { window } = dom;
  let clones = 0;
  window.fetch = async () => ({
    clone() {
      clones += 1;
      return { text: async () => '{"x":1}' };
    },
  });
  window.eval(bundle);
  await sleepMs(150);
  const omx = window.__omx;
  assert.ok(omx, '__omx handle for master flips');
  // Injected page-world script cannot run under jsdom, so the
  // direct unsafeWindow fallback installs at ~3s.
  await sleepMs(3200);
  const url = 'https://x.com/i/api/graphql/abc/HomeTimeline';

  updateSettingsVia(window, { enabled: false });
  assert.equal(window.__omxHarvestEnabled, false, 'gate flag synced off');
  await window.fetch(url);
  await sleepMs(30);
  assert.equal(clones, 0, 'response not cloned while master off');

  updateSettingsVia(window, { enabled: true });
  assert.equal(window.__omxHarvestEnabled, true, 'gate flag synced on');
  await window.fetch(url);
  await sleepMs(30);
  assert.equal(clones, 1, 'response cloned while master on');
});

test('screenshot timeout releases the slot promptly; running capture blocks reentry', async () => {
  const dom = makeDom(shotFixture());
  const { window } = dom;
  const downloads = [];
  setupCaptureMocks(window, downloads, { imageLoads: false });
  window.__OMX_SCREENSHOT_TIMEOUT_MS__ = 700;
  window.eval(bundle);
  await sleepMs(50);
  const toastCount = (needle) =>
    [...window.document.querySelectorAll('.omx-toast')]
      .filter((el) => el.textContent.includes(needle)).length;
  const waitForToastCount = async (needle, count, deadlineMs) => {
    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline && toastCount(needle) < count) await sleepMs(25);
    return toastCount(needle);
  };

  clickShot(window);
  // While the capture is running, a second click is refused.
  await sleepMs(150);
  clickShot(window);
  assert.ok(await waitForToastCount('截图正在生成中', 1, 2000) >= 1,
    'reentry refused while capture running');

  // The capture times out; the slot must free immediately, not
  // after the vendor settles (+35s hard unlock previously).
  assert.ok(await waitForToastCount('截图超时', 1, 4000) >= 1, 'first capture timed out');
  const busyBefore = toastCount('截图正在生成中');
  clickShot(window);
  await sleepMs(200);
  assert.equal(toastCount('截图正在生成中'), busyBefore,
    'retry right after timeout is not refused as busy');
  // And the retry really runs (it reaches its own timeout).
  assert.ok(await waitForToastCount('截图超时', 2, 4000) >= 2,
    'retry capture ran to its own timeout');
  assert.deepEqual(downloads, []);
});

test('zip fetch tolerates object-shaped GM responseHeaders', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">two images</div>
      <img src="https://pbs.twimg.com/media/one.jpg">
      <img src="https://pbs.twimg.com/media/two.jpg">
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { download: { enabled: true, images: true, zip: true } });
  const { window } = dom;
  const doc = window.document;
  window.__OMX_ZIP_CAP_BYTES__ = 10;
  window.GM_xmlhttpRequest = (d) => {
    if (String(d.url).includes('placeholder.json')) {
      d.onload?.({ status: 200, responseText: JSON.stringify({ TweetDetail: { queryId: 'qid12345' } }) });
    } else {
      // Object map instead of a raw header block: previously
      // headers.match threw and both files fell back unzipped.
      d.onload?.({
        status: 200,
        response: new ArrayBuffer(8),
        responseHeaders: { 'content-length': 8, 'content-type': 'image/jpeg' },
      });
    }
    return { abort() {} };
  };
  window.URL.createObjectURL = () => 'blob:mock';
  window.URL.revokeObjectURL = () => {};
  const downloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push(this.download);
  };
  window.eval(bundle);
  await sleepMs(80);
  const btn = doc.querySelector('[data-omx-download]');
  assert.ok(btn, 'download button exists');
  btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await sleepMs(150);
  assert.ok(downloads.some((n) => n.endsWith('.zip')),
    'first file zipped with object headers: ' + downloads.join(','));
  assert.ok(downloads.some((n) => n.endsWith('.jpg')), 'overflow saved individually');
});

// v0.9.38: multi-photo carousel paging. X arrows are
// pointer-events:none at rest, so arrow clicks hit the photo and
// our lightbox claimed them; popup clone arrows were dead-swept;
// lightbox had keyboard-only paging. All three surfaces must page.
test('carousel arrows page timeline + popup, lightbox has nav', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">multi photo post</div>
      <div class="flex flex-col"><div class="relative overflow-hidden">
        <div class="car" style="overflow-x:auto">
          <a href="/alice/status/111/photo/1"><img src="https://pbs.twimg.com/media/p1.jpg"></a>
          <a href="/alice/status/111/photo/2"><img src="https://pbs.twimg.com/media/p2.jpg"></a>
          <a href="/alice/status/111/photo/3"><img src="https://pbs.twimg.com/media/p3.jpg"></a>
        </div>
        <button aria-label="上一个">‹</button>
        <button aria-label="下一步">›</button>
      </div></div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  const stubCarousel = (root) => {
    const car = root.querySelector('.car');
    Object.defineProperty(car, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(car, 'clientWidth', { value: 300, configurable: true });
    car.scrollLeft = 0;
    car.scrollTo = (opts) => { car.scrollLeft = opts.left; };
    car.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 });
    root.querySelectorAll('.car img').forEach((img, i) => {
      img.getBoundingClientRect = () => ({ left: i * 300 - car.scrollLeft, top: 0, right: i * 300 + 300 - car.scrollLeft, bottom: 200, width: 300, height: 200 });
      img.closest('a').getBoundingClientRect = img.getBoundingClientRect;
    });
    const [prev, next] = root.querySelectorAll('button[aria-label="上一个"], button[aria-label="下一步"]');
    prev.getBoundingClientRect = () => ({ left: 0, top: 82, right: 36, bottom: 118, width: 36, height: 36 });
    next.getBoundingClientRect = () => ({ left: 264, top: 82, right: 300, bottom: 118, width: 36, height: 36 });
    return { car, prev, next };
  };
  const tl = stubCarousel(doc);
  const img1 = doc.querySelector('.car img');
  // Click on the next-arrow area (hits the photo, arrows are
  // pointer-events:none in X): pages carousel, no lightbox.
  img1.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 280, clientY: 100 }));
  assert.equal(tl.car.scrollLeft, 300, 'timeline arrow click pages carousel');
  let lb = doc.querySelector('.omx-lightbox');
  assert.ok(!lb || lb.hidden, 'lightbox must not open on arrow click');
  // Photo centre click opens lightbox with nav + counter.
  img1.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 150, clientY: 100 }));
  lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens on photo click');
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '1 / 3');
  assert.equal(lb.querySelector('.omx-lb-next').hidden, false, 'next button visible');
  lb.querySelector('.omx-lb-next').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(lb.querySelector('.omx-lb-img').src.includes('p2.jpg'), 'next button pages');
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '2 / 3');
  // Horizontal wheel pages; vertical wheel zooms.
  lb.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 120, deltaY: 0 }));
  assert.ok(lb.querySelector('.omx-lb-img').src.includes('p3.jpg'), 'horizontal wheel pages');
  // Trackpad momentum tail: many more horizontal events in the
  // same gesture must not page again (one swipe = one photo).
  for (let i = 0; i < 30; i++) {
    lb.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 25, deltaY: 0 }));
  }
  assert.ok(lb.querySelector('.omx-lb-img').src.includes('p3.jpg'), 'momentum burst does not multi-page');
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '3 / 3');
  lb.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 0, deltaY: 100 }));
  assert.ok(lb.querySelector('.omx-lb-img').style.transform.includes('scale(0.85)'), 'vertical wheel zooms');
  // Zoom in and back out, then swipe: floating-point scale
  // (0.9999999999999999) must not kill swipe paging / close lb.
  lb.querySelector('.omx-lb-next').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '1 / 3');
  lb.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 0, deltaY: -100 }));
  lb.dispatchEvent(new window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 0, deltaY: 100 }));
  lb.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 500, clientY: 300 }));
  lb.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
  lb.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '2 / 3', 'swipe after zoom-restore pages');
  lb.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
  assert.equal(lb.hidden, false, 'release click does not close lightbox');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(lb.hidden, true, 'Esc closes lightbox');
  // Popup clone arrows are wired, not dead, and page the clone.
  doc.querySelector('.text-body').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const clone = stubCarousel(popup);
  assert.equal(clone.next.hasAttribute('data-omx-dead'), false, 'clone arrow not dead');
  assert.equal(clone.next.hasAttribute('data-omx-wired'), true, 'clone arrow wired');
  assert.equal(clone.next.style.pointerEvents, 'auto', 'clone arrow clickable');
  // Real X delivered pointerdown+up on the clone arrow but no
  // click (phaseW3 trace), so paging happens on pointerup and
  // the trailing click (browsers that fire it) must not re-page.
  clone.next.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 280, clientY: 100 }));
  assert.equal(clone.car.scrollLeft, 300, 'popup arrow pointerup pages clone carousel');
  clone.next.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 280, clientY: 100 }));
  assert.equal(clone.car.scrollLeft, 300, 'trailing click does not page twice');
  clone.prev.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 18, clientY: 100 }));
  assert.equal(clone.car.scrollLeft, 0, 'popup prev pages back');
});

// 2026-12-20 /i/history: native photo viewer (script lightbox
// off) ate the whole trackpad momentum, photo/1 -> photo/4 in
// one swipe. Claim horizontal wheel in the dialog slide list
// and page once per gesture via Arrow keys; diagonal tail
// events keep the gesture alive.
test('native photo viewer wheel burst pages once', async () => {
  const dom = makeDom(`<main>
    <div role="dialog"><div role="group"><div role="list">
      <div role="listitem"><img src="https://pbs.twimg.com/media/n1.jpg"></div>
      <div role="listitem"><img src="https://pbs.twimg.com/media/n2.jpg"></div>
      <div role="listitem"><img src="https://pbs.twimg.com/media/n3.jpg"></div>
    </div></div></div>
  </main>`, undefined, 'https://x.com/alice/status/111/photo/1');
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  const keys = [];
  doc.addEventListener('keydown', (e) => keys.push(e.key));
  const img = doc.querySelector('[role="listitem"] img');
  const burst = (dx, dy, n) => {
    for (let i = 0; i < n; i++) {
      img.dispatchEvent(new window.WheelEvent('wheel',
        { bubbles: true, cancelable: true, deltaX: dx, deltaY: dy }));
    }
  };
  burst(20, 5, 10);
  burst(3, 8, 20);
  // React replaces the slide list node on photo change; the
  // pager must not re-arm mid-momentum (photo/1 -> /3 live).
  const list = doc.querySelector('[role="list"]');
  const clone = list.cloneNode(true);
  list.replaceWith(clone);
  const img2 = clone.querySelector('[role="listitem"] img');
  for (let i = 0; i < 10; i++) {
    img2.dispatchEvent(new window.WheelEvent('wheel',
      { bubbles: true, cancelable: true, deltaX: 20, deltaY: 5 }));
  }
  assert.deepEqual(keys, ['ArrowRight'], 'one swipe = one native page');
});

// --- 0.9.39: 12 interaction-hijack categories --------------------

test('0.9.39 carousel: mixed media dots page timeline + popup clone, scroll-x tagged', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">mixed media post</div>
      <div class="flex flex-col"><div class="relative overflow-hidden">
        <div class="car snap-x" style="overflow-x:auto">
          <div><video src="https://video.twimg.com/v1.mp4" poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video></div>
          <a href="/alice/status/111/photo/2"><img src="https://pbs.twimg.com/media/p2.jpg"></a>
          <a href="/alice/status/111/photo/3"><img src="https://pbs.twimg.com/media/p3.jpg"></a>
        </div>
        <button aria-label="上一个">‹</button>
        <button aria-label="下一步">›</button>
        <div class="dots">
          <button aria-label="转到第 1 张幻灯片"></button>
          <button aria-label="转到第 2 张幻灯片"></button>
          <button aria-label="转到第 3 张幻灯片"></button>
        </div>
      </div></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
    <div role="article"><article role="none">
      <div><a href="/bob"><span>Bob</span></a>
      <a href="/bob/status/222"><time>2h</time></a></div>
      <div dir="auto" class="text-body font-normal">single video</div>
      <div class="flex flex-col"><div class="relative overflow-hidden single-vid">
        <video src="https://video.twimg.com/v2.mp4"></video>
      </div></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  const stub = (root) => {
    const car = root.querySelector('.car');
    Object.defineProperty(car, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(car, 'clientWidth', { value: 300, configurable: true });
    car.scrollLeft = 0;
    car.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 });
    const slides = [...car.querySelectorAll('video, img')];
    slides.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ left: i * 300 - car.scrollLeft, top: 0, right: i * 300 + 300 - car.scrollLeft, bottom: 200, width: 300, height: 200 });
    });
    const dots = [...root.querySelectorAll('.dots button')];
    dots.forEach((d, i) => {
      d.getBoundingClientRect = () => ({ left: 130 + i * 16, top: 182, right: 138 + i * 16, bottom: 190, width: 8, height: 8 });
    });
    const next = root.querySelector('button[aria-label="下一步"]');
    next.getBoundingClientRect = () => ({ left: 264, top: 82, right: 300, bottom: 118, width: 36, height: 36 });
    return { car, slides, dots, next };
  };
  const tl = stub(doc);
  // Overflow residue: the snap scroller keeps scroll-x identity;
  // a lone video wrapper must not gain it.
  assert.ok(doc.querySelector('.car').classList.contains('omx-scroll-x') ||
    doc.querySelector('.omx-multi-photo .omx-scroll-x, .omx-scroll-x'),
    'carousel scroller tagged omx-scroll-x');
  assert.equal(doc.querySelector('.single-vid').classList.contains('omx-scroll-x'), false,
    'single video wrapper not scroll-x');
  // Dot 3 press lands on the photo under the pointer-events:none
  // dot: pages to slide 3, no lightbox.
  tl.slides[1].dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 166, clientY: 186 }));
  assert.equal(tl.car.scrollLeft, 600, 'timeline dot click pages to slide 3');
  let lb = doc.querySelector('.omx-lightbox');
  assert.ok(!lb || lb.hidden, 'no lightbox on dot click');
  // Next-arrow press over the VIDEO slide pages instead of
  // toggling playback (arrow check precedes video exclusion).
  tl.car.scrollLeft = 0;
  tl.slides[0].dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 280, clientY: 100 }));
  assert.equal(tl.car.scrollLeft, 300, 'arrow over video slide pages carousel');
  // Popup clone: dots wired (not dead-swept), pointerup geometry
  // pages, trailing click does not page twice.
  doc.querySelector('.text-body').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const clone = stub(popup);
  for (const d of clone.dots) {
    assert.equal(d.hasAttribute('data-omx-dead'), false, 'clone dot not dead');
    assert.equal(d.hasAttribute('data-omx-wired'), true, 'clone dot wired');
    assert.equal(d.style.pointerEvents, 'auto', 'clone dot clickable');
  }
  clone.slides[1].dispatchEvent(new window.MouseEvent('pointerup',
    { bubbles: true, cancelable: true, clientX: 150, clientY: 186 }));
  assert.equal(clone.car.scrollLeft, 300, 'popup dot pointerup pages clone');
  clone.slides[1].dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 150, clientY: 186 }));
  assert.equal(clone.car.scrollLeft, 300, 'trailing click does not page twice');
  clone.dots[0].dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 134, clientY: 186 }));
  assert.equal(clone.car.scrollLeft, 0, 'clone dot click pages back to slide 1');
});

test('0.9.39 popup menu scrolls original into view; identity forwarding survives reorder', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a>
      <button data-testid="caret" aria-label="更多">…</button></div>
      <div dir="auto" class="text-body font-normal">menu post</div>
      <div role="group">
        <button class="x-engagement-button" data-testid="reply" aria-label="回复">r</button>
        <button class="x-engagement-button" data-testid="like" aria-label="喜欢 5">l</button>
        <button class="x-engagement-button" data-testid="bookmark" aria-label="书签">b</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  const orig = doc.querySelector('main article');
  const origLike = orig.querySelector('[data-testid="like"]');
  const origBookmark = orig.querySelector('[data-testid="bookmark"]');
  const origCaret = orig.querySelector('[data-testid="caret"]');
  const clicks = [];
  for (const [name, el] of [['like', origLike], ['bookmark', origBookmark], ['caret', origCaret]]) {
    el.addEventListener('click', () => clicks.push(name));
  }
  doc.querySelector('.text-body').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  // React re-renders the original bar in a different order with
  // new counts; index matching would hit bookmark for like.
  const bar = orig.querySelector('[role="group"]');
  bar.append(origLike, origBookmark);
  origLike.setAttribute('aria-label', '喜欢 9');
  popup.querySelector('[data-testid="like"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(clicks, ['like'], 'clone like forwards to original like by identity');
  // Caret menu: original is off-screen; forwarding must scroll it
  // into view first, then close the popup so the portal menu shows.
  let scrolled = 0;
  origCaret.scrollIntoView = () => { scrolled++; };
  origCaret.getBoundingClientRect = () => ({ left: 10, top: -400, right: 40, bottom: -370, width: 30, height: 30 });
  window.scrollBy = () => {};
  popup.querySelector('[data-testid="caret"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(scrolled >= 1, 'original caret scrolled into view before forward');
  assert.deepEqual(clicks, ['like', 'caret'], 'caret forwarded');
  assert.equal(popup.hidden, true, 'popup closes for portal menu');
});

test('0.9.39 popup swallows X shortcuts + scroll keys; drag-select does not navigate', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">shortcut post</div>
      <div role="link" class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/222"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted text here</div>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  // Timeline drag-select: travelled press on body must not pop up.
  const body = doc.querySelector('main .text-body');
  body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  const dragClick = new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 120, clientY: 10 });
  body.dispatchEvent(dragClick);
  let popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(!popup || popup.hidden, 'drag-select does not open popup');
  assert.equal(dragClick.defaultPrevented, true, 'drag trailing click swallowed');
  // Plain click opens.
  body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  body.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 12, clientY: 10 }));
  await new Promise((r) => setTimeout(r, 60));
  popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens on plain click');
  const seen = [];
  doc.addEventListener('keydown', (e) => seen.push(e.key));
  const popupBody = popup.querySelector('.omx-tp-body');
  Object.defineProperty(popupBody, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(popupBody, 'scrollHeight', { value: 2000, configurable: true });
  popupBody.scrollTop = 0;
  for (const k of ['l', 'r', 'n', '/', 'j', 'k', 'g', 'b', 'm', 't', '?']) {
    const ev = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    popupBody.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, `shortcut ${k} swallowed`);
  }
  assert.deepEqual(seen, [], 'no X shortcut reaches page handlers');
  const arrow = new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
  popupBody.dispatchEvent(arrow);
  assert.equal(arrow.defaultPrevented, true, 'scroll key claimed');
  assert.ok(popupBody.scrollTop > 0, 'ArrowDown scrolls popup body, not timeline');
  assert.deepEqual(seen, [], 'scroll key shielded');
  const ctrl = new window.KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true, cancelable: true });
  popupBody.dispatchEvent(ctrl);
  assert.equal(ctrl.defaultPrevented, false, 'Ctrl combo passes through');
  // Drag-select inside the quoted card must not navigate.
  const opened = [];
  window.open = (url) => { opened.push(url); return null; };
  const quoteText = [...popup.querySelectorAll('.text-body')].find((el) => el.textContent.includes('quoted'));
  quoteText.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  quoteText.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 140, clientY: 10 }));
  assert.deepEqual(opened, [], 'quote drag-select does not navigate');
  assert.equal(popup.hidden, false, 'popup stays open after drag-select');
});

test('0.9.39 popup sensitive reveal + ALT badge are wired, not dead', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">sensitive post</div>
      <div class="flex flex-col"><div class="relative overflow-hidden">
        <img src="https://pbs.twimg.com/media/s1.jpg">
        <button class="reveal" aria-label="显示媒体">显示</button>
        <button class="alt" aria-label="替代文本">ALT</button>
      </div></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  const clicks = [];
  doc.querySelector('main .reveal').addEventListener('click', () => clicks.push('reveal'));
  doc.querySelector('main .alt').addEventListener('click', () => clicks.push('alt'));
  window.scrollBy = () => {};
  const open = async () => {
    doc.querySelector('main .text-body')
      .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    return doc.querySelector('.omx-tweet-popup');
  };
  let popup = await open();
  assert.ok(popup && !popup.hidden, 'popup opens');
  for (const sel of ['.reveal', '.alt']) {
    const el = popup.querySelector(sel);
    assert.ok(el, `clone ${sel} exists`);
    assert.equal(el.hasAttribute('data-omx-dead'), false, `clone ${sel} not dead`);
    assert.equal(el.hasAttribute('data-omx-wired'), true, `clone ${sel} wired`);
  }
  // Sensitive reveal forwards and keeps the popup open (re-clone
  // once the original unblurs).
  popup.querySelector('.reveal')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(clicks, ['reveal'], 'reveal forwarded to original');
  assert.equal(popup.hidden, false, 'popup stays open after reveal');
  popup.querySelector('.omx-tp-close')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  // ALT opens X portal UI: forward + close.
  popup = await open();
  popup.querySelector('.alt')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(clicks, ['reveal', 'alt'], 'ALT forwarded to original');
  assert.equal(popup.hidden, true, 'popup closes for ALT portal');
});

test('0.9.39 popup multi-video/GIF identity + rich long-text links', async () => {
  const fullText = 'Hi @bob see #topic and example.com/story plus tail https://t.co/media1';
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">Hi @bob see</div>
      <button><span>显示更多</span></button>
      <div class="omx-media-frame"><video src="blob:https://x.com/a" poster="https://pbs.twimg.com/amplify_video_thumb/VID1/img/a.jpg"></video></div>
      <div class="omx-media-frame"><video src="blob:https://x.com/b" poster="https://pbs.twimg.com/amplify_video_thumb/VID2/img/b.jpg"></video></div>
      <div class="omx-media-frame"><video src="blob:https://x.com/c" poster="https://pbs.twimg.com/tweet_video_thumb/GIF1.jpg"></video></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  doc.cookie = 'ct0=testct0';
  const media = (id, type, poster, url) => ({
    media_key: id, type, media_url_https: poster,
    video_info: { variants: [{ content_type: 'video/mp4', bitrate: 900, url }] },
  });
  const focal = {
    rest_id: '111',
    core: { user_results: { result: { core: { screen_name: 'alice', name: 'alice' } } } },
    legacy: {
      full_text: fullText, reply_count: 0,
      entities: {
        user_mentions: [{ screen_name: 'bob', indices: [3, 7] }],
        hashtags: [{ text: 'topic', indices: [12, 18] }],
        urls: [{ display_url: 'example.com/story', expanded_url: 'https://example.com/story', url: 'https://t.co/x1', indices: [23, 40] }],
        media: [{ display_url: 'pic.x.com/media1', expanded_url: 'https://x.com/alice/status/111/photo/1', url: 'https://t.co/media1', indices: [51, 69] }],
      },
      extended_entities: { media: [
        // Payload order deliberately differs from DOM order:
        // identity (poster key), not position, must assign URLs.
        media('m2', 'video', 'https://pbs.twimg.com/amplify_video_thumb/VID2/img/b.jpg', 'https://video.twimg.com/v2.mp4'),
        media('m1', 'video', 'https://pbs.twimg.com/amplify_video_thumb/VID1/img/a.jpg', 'https://video.twimg.com/v1.mp4'),
        media('m3', 'animated_gif', 'https://pbs.twimg.com/tweet_video_thumb/GIF1.jpg', 'https://video.twimg.com/gif1.mp4'),
      ] },
    },
  };
  const payload = { data: { threaded_conversation_with_injections_v2: { instructions: [
    { type: 'TimelineAddEntries', entries: [
      { entryId: 'tweet-111', content: { entryType: 'TimelineTimelineItem',
        itemContent: { tweet_results: { result: focal } } } },
    ] },
  ] } } };
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) {
      return { ok: true, status: 200, text: async () =>
        'key:"qid12345{\\"focalTweetId\\":\\"111\\"}",name:"TweetDetail"' };
    }
    if (u.includes('/i/api/graphql/')) {
      return { ok: true, status: 200, json: async () => payload };
    }
    throw new Error('unexpected fetch ' + u);
  };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  doc.querySelector('main .text-body')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 350));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const videos = [...popup.querySelectorAll('video')];
  assert.equal(videos.length, 3, 'three clone videos');
  assert.equal(videos[0].src, 'https://video.twimg.com/v1.mp4', 'first video gets its own mp4');
  assert.equal(videos[1].src, 'https://video.twimg.com/v2.mp4', 'second video not dead / not first mp4');
  assert.equal(videos[2].src, 'https://video.twimg.com/gif1.mp4', 'GIF gets its mp4');
  assert.equal(videos[0].controls, true, 'video native controls');
  assert.equal(videos[0].autoplay, false, 'video does not autoplay');
  assert.equal(videos[2].controls, false, 'GIF no controls');
  assert.equal(videos[2].loop, true, 'GIF loops');
  assert.equal(videos[2].muted, true, 'GIF muted');
  const textEl = popup.querySelector('.text-body');
  assert.match(textEl.textContent, /plus tail/, 'full text swapped in');
  assert.doesNotMatch(textEl.textContent, /t\.co\/media1/, 'trailing media t.co dropped');
  const hrefs = [...textEl.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  assert.ok(hrefs.includes('https://x.com/bob'), 'mention link preserved: ' + hrefs);
  assert.ok(hrefs.includes('https://x.com/hashtag/topic'), 'hashtag link preserved: ' + hrefs);
  assert.ok(hrefs.includes('https://example.com/story'), 'url entity expanded: ' + hrefs);
});

test('0.9.39 timeline click exclusion: slider/menu/article/link-card native, body popup', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">body text</div>
      <div class="player"><video src="https://video.twimg.com/v.mp4"></video>
        <div class="seek-track"><div role="slider" aria-label="seek"></div></div>
      </div>
      <div role="menu"><div role="menuitem" class="mi">menu item</div></div>
      <div class="linkcard">
        <img src="https://pbs.twimg.com/card_img/9.jpg">
        <div class="card-title">Card title</div>
      </div>
      <div class="articlecard">
        <div data-testid="article-cover-image"></div>
        <div class="article-title">Article title</div>
      </div>
      <div role="link" class="quote-card">
        <div role="article"><article role="none">
          <div><a href="/bob/status/222"><time>2h</time></a></div>
          <div dir="auto" class="text-body font-normal quoted-body">quoted inner</div>
        </article></div>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  for (const sel of ['.seek-track', '[role="slider"]', '.mi', '.card-title', '.article-title', '.quoted-body']) {
    const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    doc.querySelector(sel).dispatchEvent(ev);
    const popup = doc.querySelector('.omx-tweet-popup');
    assert.ok(!popup || popup.hidden, `${sel} click not hijacked into popup`);
    assert.equal(ev.defaultPrevented, false, `${sel} click left to X`);
  }
  doc.querySelector('.text-body')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(doc.querySelector('.omx-tweet-popup').hidden, false, 'body click still opens popup');
});

test('0.9.39 browse hotkeys: g-sequence/compose blocked, hover expiry on scroll', async () => {
  const dom = makeDom(`<main>
    <div class="composer"><div data-testid="tweetTextarea_0" contenteditable="true"></div></div>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">hotkey post</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { hotkeys: true });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  const toasts = () => [...doc.querySelectorAll('.omx-toast')].map((t) => t.textContent);
  const press = (target, k, extra = {}) =>
    target.dispatchEvent(new window.KeyboardEvent('keydown',
      { key: k, bubbles: true, cancelable: true, ...extra }));
  doc.querySelector('.text-body')
    .dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true, cancelable: true }));
  press(doc.body, 'g');
  press(doc.body, 's');
  assert.deepEqual(toasts(), [], 'g+s is X settings, no screenshot');
  press(doc.querySelector('[data-testid="tweetTextarea_0"]'), 's');
  assert.deepEqual(toasts(), [], 's in composer does not screenshot');
  press(doc.body, 'S', { shiftKey: true });
  assert.deepEqual(toasts(), [], 'Shift+S does not screenshot');
  // Scroll that moves the hovered post out from under the
  // pointer expires it; a scroll keeping it under the pointer
  // (scrollIntoView-to-hover) does not.
  const article = doc.querySelector('article');
  article.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200 });
  doc.querySelector('.text-body').dispatchEvent(new window.MouseEvent('mouseover',
    { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
  window.dispatchEvent(new window.Event('scroll'));
  press(doc.body, 'g');
  press(doc.body, 'x'); // consume nothing; hover must survive scroll
  article.getBoundingClientRect = () =>
    ({ left: 0, top: 600, right: 400, bottom: 800, width: 400, height: 200 });
  window.dispatchEvent(new window.Event('scroll'));
  press(doc.body, 's');
  assert.deepEqual(toasts(), [], 's after scroll-away: hover expired');
  // Re-hover: bare s screenshots (toast appears).
  doc.querySelector('.text-body')
    .dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true, cancelable: true }));
  press(doc.body, 's');
  assert.ok(toasts().length >= 1, 'bare s screenshots hovered post: ' + toasts());
});

test('0.9.39 filter contexts: bookmarks/DM/dialog/detail-focal exempt, reply judged', async () => {
  const spam = (id, handle) => omxPost(id, handle, '福利姬私信我 t.me/abc');
  const seed = { filter: { adultSpam: true, adultSpamLevel: 'standard' } };
  const run = async (html, url) => {
    const dom = makeDom(html, seed, url);
    dom.window.eval(bundle);
    await new Promise((r) => setTimeout(r, 450));
    return dom.window.document;
  };
  // Timeline baseline: hidden.
  let doc = await run(`<main><ul>${spam(9101, 'spambot')}</ul></main>`, 'https://x.com/home');
  assert.ok(doc.getElementById('cell9101').classList.contains('omx-cell-hidden'),
    'timeline spam hidden');
  // Bookmarks + DM: exempt.
  doc = await run(`<main><ul>${spam(9102, 'spambot')}</ul></main>`, 'https://x.com/i/bookmarks');
  assert.equal(doc.getElementById('cell9102').classList.contains('omx-cell-hidden'), false,
    'bookmarked post not hidden');
  doc = await run(`<main><ul>${spam(9103, 'spambot')}</ul></main>`, 'https://x.com/messages/123');
  assert.equal(doc.getElementById('cell9103').classList.contains('omx-cell-hidden'), false,
    'DM post not hidden');
  // Native dialog preview: exempt.
  doc = await run(`<main><div role="dialog"><ul>${spam(9104, 'spambot')}</ul></div></main>`,
    'https://x.com/home');
  assert.equal(doc.getElementById('cell9104').classList.contains('omx-cell-hidden'), false,
    'dialog preview not hidden');
  // Detail page: focal exempt, spam reply still judged.
  doc = await run(`<main><ul>${spam(9105, 'spambot')}${spam(9106, 'spambot2')}</ul></main>`,
    'https://x.com/spambot/status/9105');
  assert.equal(doc.getElementById('cell9105').classList.contains('omx-cell-hidden'), false,
    'detail focal not hidden');
  assert.ok(doc.getElementById('cell9106').classList.contains('omx-cell-hidden'),
    'detail reply still filtered');
});

test('0.9.39 popup scroll lock never overflow-hides html/body (virtual list survives)', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">lock post</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  doc.querySelector('.text-body')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  assert.notEqual(doc.documentElement.style.overflow, 'hidden',
    'html overflow not hidden (Firefox scroll reset unmounts original)');
  assert.notEqual(doc.body.style.overflow, 'hidden', 'body overflow not hidden');
  assert.equal(doc.body.style.overscrollBehavior, 'contain', 'overscroll contained');
  popup.querySelector('.omx-tp-close')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(doc.body.style.overscrollBehavior, '', 'overscroll restored on close');
});

// --- 0.9.40 video letterbox: poster counting + ratio tagging ---
test('0.9.40 poster counting: single video not multi, carousel/quote scopes', async () => {
  const post = (id, inner) => `
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/${id}"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">post ${id}</div>
      ${inner}
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>`;
  const dom = makeDom(`<main>
    ${post(501, `<div class="flex flex-col">
      <div class="stale-ratio omx-media-frame omx-ratio-frame"
        style="--omx-frame-ratio-num: 1.5; --omx-frame-ratio: 3 / 2">reused node</div>
      <div class="old-video-frame relative overflow-hidden">
        <div style="padding-bottom: 56.25%"></div>
        <div class="absolute inset-0"><div data-testid="tweetPhoto">
          <img alt="嵌入式视频" src="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg">
          <video src="https://video.twimg.com/v501.mp4"
            poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video>
        </div></div>
      </div>
    </div>`)}
    ${post(502, `<div class="flex flex-col">
      <div class="plain-poster-frame relative overflow-hidden" style="aspect-ratio: 16/9">
        <img alt="" src="https://pbs.twimg.com/media/plain502.jpg">
        <button aria-label="播放此视频">play</button><span>0:42</span>
      </div>
    </div>`)}
    ${post(503, `<div class="flex flex-col">
      <div class="mixed-frame relative overflow-hidden">
        <div><video src="https://video.twimg.com/v503.mp4"
          poster="https://pbs.twimg.com/amplify_video_thumb/3/img/x.jpg"></video></div>
        <a href="/alice/status/503/photo/2"><img src="https://pbs.twimg.com/media/p503.jpg"></a>
      </div>
    </div>`)}
    ${post(504, `<div class="flex flex-col">
      <div class="outer-photo-frame relative overflow-hidden">
        <a href="/alice/status/504/photo/1"><img src="https://pbs.twimg.com/media/outer504.jpg"></a>
      </div>
      <div role="link" class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/5041"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted video</div>
        <div class="quote-video-frame relative overflow-hidden" style="aspect-ratio: 9/16">
          <img alt="嵌入式视频" src="https://pbs.twimg.com/amplify_video_thumb/4/img/x.jpg">
          <video src="https://video.twimg.com/v504.mp4"></video>
        </div>
      </div>
    </div>`)}
    ${post(505, `<div class="flex flex-col">
      <div class="outer-photo2-frame relative overflow-hidden">
        <a href="/alice/status/505/photo/1"><img src="https://pbs.twimg.com/media/outer505.jpg"></a>
      </div>
      <div role="link" class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/5051"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted photos</div>
        <div class="quote-multi-frame relative overflow-hidden" style="aspect-ratio: 1700/800">
          <a href="/bob/status/5051/photo/1"><img src="https://pbs.twimg.com/media/q1.jpg"></a>
          <a href="/bob/status/5051/photo/2"><img src="https://pbs.twimg.com/media/q2.jpg"></a>
        </div>
      </div>
    </div>`)}
    ${post(506, `<div class="flex flex-col"><div style="align-self:flex-start">
      <div class="inline-frame relative overflow-hidden" style="width:501px;height:510px">
        <img src="https://pbs.twimg.com/media/portrait506.jpg">
      </div>
    </div></div>`)}
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  const frame = (sel) => doc.querySelector(sel);
  const ratio = (sel) => parseFloat(frame(sel).style.getPropertyValue('--omx-frame-ratio-num'));

  // Old-DOM single video: poster img inside tweetPhoto is not a
  // second medium (13/14 real-X videos were multi). Ratio from
  // the padding-bottom spacer, legacy var migrated away.
  assert.equal(frame('.old-video-frame').classList.contains('omx-media-frame'), true);
  assert.equal(frame('.old-video-frame').classList.contains('omx-multi-photo'), false,
    'poster+video is one medium');
  assert.equal(frame('.old-video-frame').classList.contains('omx-ratio-frame'), true);
  assert.ok(Math.abs(ratio('.old-video-frame') - 16 / 9) < 0.01,
    `spacer ratio ~1.778, got ${ratio('.old-video-frame')}`);
  assert.equal(frame('.old-video-frame').style.getPropertyValue('--omx-frame-ratio'), '',
    'legacy ratio var removed');

  // Plain /media/ lazy poster (play + duration, no <video> yet):
  // classified as the video medium, not a photo, not multi.
  assert.equal(frame('.plain-poster-frame').classList.contains('omx-media-frame'), true);
  assert.equal(frame('.plain-poster-frame').classList.contains('omx-multi-photo'), false,
    'plain poster alone is one medium');
  assert.ok(Math.abs(ratio('.plain-poster-frame') - 16 / 9) < 0.01);

  // 1 photo + 1 video carousel: the /photo/-linked slide is a
  // photo, not the video's poster, so the frame stays multi.
  assert.equal(frame('.mixed-frame').classList.contains('omx-multi-photo'), true,
    'photo+video carousel is multi');

  // role="link" quote card media does not make the outer single
  // photo multi, and the quoted single video is not multi either.
  assert.equal(frame('.outer-photo-frame').classList.contains('omx-multi-photo'), false,
    'quoted video does not widen outer photo');
  assert.equal(frame('.quote-video-frame').classList.contains('omx-multi-photo'), false,
    'quoted single video not multi');
  assert.ok(Math.abs(ratio('.quote-video-frame') - 9 / 16) < 0.01);

  // The quote's own multi-photo frame still counts multi inside
  // the card, with the container ratio (not a slide ratio).
  assert.equal(frame('.outer-photo2-frame').classList.contains('omx-multi-photo'), false);
  assert.equal(frame('.quote-multi-frame').classList.contains('omx-multi-photo'), true,
    'quoted multi-photo frame is multi');
  assert.ok(Math.abs(ratio('.quote-multi-frame') - 1700 / 800) < 0.01,
    `container ratio ~2.125, got ${ratio('.quote-multi-frame')}`);

  // Inline-px frame: numeric ratio var replaces the legacy
  // "w / h" var, frame width var kept for the scaled-width rule.
  assert.equal(frame('.inline-frame').classList.contains('omx-inline-frame'), true);
  assert.equal(frame('.inline-frame').style.getPropertyValue('--omx-frame-w'), '501px');
  assert.ok(Math.abs(ratio('.inline-frame') - 501 / 510) < 0.01);
  assert.equal(frame('.inline-frame').style.getPropertyValue('--omx-frame-ratio'), '');

  // Stale ratio tags/vars on a React-reused node are cleaned.
  assert.equal(frame('.stale-ratio').classList.contains('omx-ratio-frame'), false);
  assert.equal(frame('.stale-ratio').style.getPropertyValue('--omx-frame-ratio-num'), '');
  assert.equal(frame('.stale-ratio').style.getPropertyValue('--omx-frame-ratio'), '');

  // Quote-card frames are tagged so CSS fills the thumbnail box
  // instead of applying imageScale a second time (85px frame in
  // a 169px box, blank either side — 2026-12-16 screenshot).
  assert.equal(frame('.quote-video-frame').classList.contains('omx-quote-frame'), true,
    'quoted video frame is a quote frame');
  assert.equal(frame('.quote-multi-frame').classList.contains('omx-quote-frame'), true);
  assert.equal(frame('.outer-photo-frame').classList.contains('omx-quote-frame'), false,
    'own photo is not a quote frame');

  // Idempotent steady state (flicker regression, phaseAG3): a
  // multi frame must not flip verdicts between passes because
  // classification read back its own tags, and a settled pass
  // writes nothing (no class/style mutation records).
  const snapshot = () => [...doc.querySelectorAll('.omx-media-frame')]
    .map((f) => [...f.classList].filter((c) => c.startsWith('omx-')).sort().join('.')
      + '|' + f.style.getPropertyValue('--omx-frame-ratio-num'));
  const before = snapshot();
  let classMutations = 0;
  const classLog = [];
  const mo = new window.MutationObserver((ms) => {
    for (const m of ms) if (m.attributeName === 'class') {
      classMutations++;
      classLog.push((m.target.className || '').toString().slice(0, 90));
    }
  });
  mo.observe(doc.documentElement, { attributes: true, subtree: true,
    attributeFilter: ['class', 'style'] });
  // Force two more classify passes via media style churn.
  for (const img of doc.querySelectorAll('img')) img.style.opacity = '1';
  await new Promise((r) => setTimeout(r, 250));
  // Virtual-list transform churn (scroll) must not reclassify:
  // no class writes at all (native-style reads are cached, so
  // no strip/re-add churn either — scroll jank 2026-12-20).
  classMutations = 0; classLog.length = 0;
  for (const f of doc.querySelectorAll('.omx-media-frame')) {
    f.style.transform = 'translateY(120px)';
  }
  await new Promise((r) => setTimeout(r, 250));
  mo.disconnect();
  assert.equal(classMutations, 0,
    'transform churn writes no classes: ' + classLog.join(' || '));
  assert.deepEqual(snapshot(), before, 'verdicts stable across reclassify passes');
});

test('0.9.40 popup prepareCloneMedia: GIF ratio/natural, multi container ratio', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/601"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">gif post</div>
      <div class="flex flex-col">
        <div class="gif-frame relative overflow-hidden">
          <img class="gif-poster" alt="嵌入式视频"
            src="https://pbs.twimg.com/tweet_video_thumb/GIF601.jpg">
          <video src="https://video.twimg.com/gif601.mp4"
            poster="https://pbs.twimg.com/tweet_video_thumb/GIF601.jpg"></video>
        </div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/602"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">multi post</div>
      <div class="flex flex-col">
        <div class="multi-frame relative overflow-hidden" style="aspect-ratio: 1700/800">
          <a href="/alice/status/602/photo/1"><img src="https://pbs.twimg.com/media/m1.jpg"></a>
          <a href="/alice/status/602/photo/2"><img src="https://pbs.twimg.com/media/m2.jpg"></a>
        </div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  // Natural/intrinsic sizes jsdom cannot load: GIF poster/video
  // 1200x630, carousel photos 800x1000 (slide ratio must not
  // overwrite the multi container ratio).
  Object.defineProperty(window.HTMLImageElement.prototype, 'naturalWidth', {
    configurable: true,
    get() { return this.src.includes('tweet_video_thumb') ? 1200 : 800; },
  });
  Object.defineProperty(window.HTMLImageElement.prototype, 'naturalHeight', {
    configurable: true,
    get() { return this.src.includes('tweet_video_thumb') ? 630 : 1000; },
  });
  Object.defineProperty(window.HTMLVideoElement.prototype, 'videoWidth', {
    configurable: true, get() { return 1200; },
  });
  Object.defineProperty(window.HTMLVideoElement.prototype, 'videoHeight', {
    configurable: true, get() { return 630; },
  });
  popupFetchMock(window, () => detailPayloadFor('601', 'gif post'));
  window.eval(bundle);
  await sleepMs(80);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const gifFrame = popup.querySelector('.gif-frame');
  assert.ok(gifFrame, 'clone gif frame');
  assert.equal(gifFrame.style.getPropertyValue('--omx-natural-w'), '1200px',
    'GIF poster/video natural width tagged');
  assert.ok(Math.abs(
    parseFloat(gifFrame.style.getPropertyValue('--omx-frame-ratio-num')) - 1200 / 630,
  ) < 0.01, 'GIF ratio tagged from poster/video size');
  assert.equal(gifFrame.classList.contains('omx-ratio-frame'), true);
  clickEl(window, popup.querySelector('.omx-tp-close'));
  await sleepMs(60);
  clickEl(window, doc.querySelectorAll('main div[dir="auto"]')[1]);
  await sleepMs(200);
  assert.ok(popup && !popup.hidden, 'popup reopens for multi post');
  const multiFrame = popup.querySelector('.multi-frame');
  assert.ok(multiFrame, 'clone multi frame');
  assert.ok(Math.abs(
    parseFloat(multiFrame.style.getPropertyValue('--omx-frame-ratio-num')) - 1700 / 800,
  ) < 0.01, 'multi frame keeps container ratio, not slide ratio');
});

// --- 0.9.40 round 2: old-DOM player ancestors + clone sync ---
test('0.9.40 round2: chain climbs player ancestors, clone ancestors synced', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/701"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">old dom portrait</div>
      <div class="flex flex-col">
        <div class="old-wrap">
          <div role="presentation" class="old-presentation">
            <div class="old-spacer" style="aspect-ratio: 16/9; overflow: hidden">
              <div data-testid="tweetPhoto" class="old-tweetPhoto">
                <div data-testid="placementTracking" class="old-tracking">
                  <div data-testid="videoPlayer" class="old-player">
                    <div data-testid="videoComponent" class="old-component"
                      style="width: 100%; height: 100%; position: relative">
                      <div style="position: relative; overflow: hidden; width: 100%; height: 100%">
                        <div class="old-inner" style="position: absolute; width: 100%; height: 100%">
                          <img alt="嵌入式视频"
                            src="https://pbs.twimg.com/amplify_video_thumb/701/img/x.jpg">
                          <video src="https://video.twimg.com/v701.mp4"
                            poster="https://pbs.twimg.com/amplify_video_thumb/701/img/x.jpg"></video>
                        </div>
                      </div>
                      <div>player chrome text well over sixty characters: settings captions speed quality</div>
                    </div>
                    <div class="old-controls">0:04 / 0:59 fullscreen</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  Object.defineProperty(window.HTMLVideoElement.prototype, 'videoWidth', {
    configurable: true, get() { return 1080; },
  });
  Object.defineProperty(window.HTMLVideoElement.prototype, 'videoHeight', {
    configurable: true, get() { return 1920; },
  });
  popupFetchMock(window, () => detailPayloadFor('701', 'old dom portrait'));
  window.eval(bundle);
  await sleepMs(80);
  const has = (sel, cls, root = doc) =>
    root.querySelector(sel)?.classList.contains(cls);
  // Outermost media-only ancestor is the frame; every player
  // layer above the inner absolute frame is capped/shelled, so
  // no untagged outer box reserves the blank (phaseAC 868x408).
  assert.equal(has('.old-wrap', 'omx-media-frame'), true, 'wrap is frame');
  for (const sel of ['.old-presentation', '.old-spacer', '.old-tweetPhoto',
    '.old-tracking', '.old-player', '.old-component']) {
    assert.equal(has(sel, 'omx-media-cap'), true, `${sel} capped`);
    assert.equal(has(sel, 'omx-media-shell'), true, `${sel} shell`);
  }
  assert.equal(has('.old-wrap', 'omx-multi-photo'), false, 'single video not multi');
  // Intrinsic ratio wins over the 16:9 spacer (frame is ours).
  const wrap = doc.querySelector('.old-wrap');
  assert.ok(Math.abs(
    parseFloat(wrap.style.getPropertyValue('--omx-frame-ratio-num')) - 9 / 16,
  ) < 0.01, 'frame ratio synced to portrait intrinsic');
  assert.equal(has('.old-wrap', 'omx-cover-frame'), false, 'synced, not cover');

  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(200);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  // Clone ancestors carry shell + ratio so nothing clips the
  // portrait frame (was 238x424 inside a 285x134 strip).
  for (const sel of ['.old-wrap', '.old-presentation', '.old-spacer',
    '.old-tweetPhoto', '.old-player', '.old-component']) {
    const el = popup.querySelector(sel);
    assert.ok(el, `clone ${sel} present`);
    assert.equal(
      el.classList.contains('omx-media-shell') ||
        el.classList.contains('omx-media-frame'),
      true, `clone ${sel} shell/frame`,
    );
    assert.equal(el.classList.contains('omx-media-cap'), true, `clone ${sel} cap`);
  }
  const cloneWrap = popup.querySelector('.old-wrap');
  assert.ok(Math.abs(
    parseFloat(cloneWrap.style.getPropertyValue('--omx-frame-ratio-num')) - 9 / 16,
  ) < 0.01, 'clone frame keeps portrait ratio');
  clickEl(window, popup.querySelector('.omx-tp-close'));
  await sleepMs(60);
  window.close();
});

// --- Claude Code 0.9.40 audit regressions -------------------------

test('audit0940 P1: role=link quote media excluded from download/lightbox', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <img class="own-img" src="https://pbs.twimg.com/media/own.jpg">
      <div role="link" class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/222"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted text</div>
        <a role="link" href="/bob/status/222/photo/1"><img class="quote-img" src="https://pbs.twimg.com/media/q1.jpg"></a>
        <a role="link" href="/bob/status/222/photo/2"><img class="quote-img" src="https://pbs.twimg.com/media/q2.jpg"></a>
        <img src="https://pbs.twimg.com/card_img/qcard.jpg">
        <video src="https://video.twimg.com/quoted.mp4"></video>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { download: { enabled: true, videos: true, images: true, zip: false } });
  const { window } = dom;
  const doc = window.document;
  const gmCalls = [];
  window.GM_download = (d) => { gmCalls.push(d); d.onload?.(); return { abort() {} }; };
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  doc.querySelector('[data-omx-download]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(gmCalls.length, 1,
    'only own image downloaded: ' + JSON.stringify(gmCalls.map((c) => c.url)));
  assert.match(gmCalls[0].url, /media\/own\.jpg/);
  // Lightbox on own photo: single, no paging into quote photos.
  doc.querySelector('.own-img')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  let lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens on own photo');
  assert.ok(lb.querySelector('.omx-lb-img').src.includes('own.jpg'));
  assert.equal(lb.querySelector('.omx-lb-counter').hidden, true,
    'own single photo has no counter (quote photos not mixed in)');
  doc.dispatchEvent(new window.KeyboardEvent('keydown',
    { key: 'Escape', bubbles: true, cancelable: true }));
  // Lightbox on quoted photo: pages within the quote only.
  doc.querySelector('.quote-img')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens on quoted photo');
  assert.ok(lb.querySelector('.omx-lb-img').src.includes('q1.jpg'));
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '1 / 2',
    'quote lightbox counts quote photos only');
  window.close();
});

test('audit0940 P2-1: popup own+quote carousels page their own container', async () => {
  const carousel = (cls, prefix, id) => `
      <div class="relative overflow-hidden">
        <div class="${cls}" style="overflow-x:auto">
          <a href="/x/status/${id}/photo/1"><img src="https://pbs.twimg.com/media/${prefix}1.jpg"></a>
          <a href="/x/status/${id}/photo/2"><img src="https://pbs.twimg.com/media/${prefix}2.jpg"></a>
        </div>
        <button aria-label="上一个">‹</button>
        <button aria-label="下一步">›</button>
        <div class="dots-${prefix}">
          <button aria-label="转到第 1 张幻灯片"></button>
          <button aria-label="转到第 2 张幻灯片"></button>
        </div>
      </div>`;
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">two carousels</div>
      ${carousel('car-own', 'o', 111)}
      <div role="link" class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/222"><time>2h</time></a></div>
        <div dir="auto" class="text-body font-normal">quoted carousel</div>
        ${carousel('car-quote', 'q', 222)}
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  doc.querySelector('.text-body')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 80));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const stub = (sel) => {
    const car = popup.querySelector(sel);
    Object.defineProperty(car, 'scrollWidth', { value: 600, configurable: true });
    Object.defineProperty(car, 'clientWidth', { value: 300, configurable: true });
    car.scrollLeft = 0;
    car.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 });
    car.querySelectorAll('img').forEach((img, i) => {
      img.getBoundingClientRect = () =>
        ({ left: i * 300 - car.scrollLeft, top: 0, right: i * 300 + 300 - car.scrollLeft, bottom: 200, width: 300, height: 200 });
    });
    return car;
  };
  const own = stub('.car-own');
  const quote = stub('.car-quote');
  const quoteNext = popup.querySelector('.quote-card button[aria-label="下一步"]');
  quoteNext.dispatchEvent(new window.MouseEvent('pointerup',
    { bubbles: true, cancelable: true, clientX: 280, clientY: 100 }));
  assert.equal(quote.scrollLeft, 300, 'quote arrow pages quote carousel');
  assert.equal(own.scrollLeft, 0, 'own carousel untouched');
  quoteNext.dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 280, clientY: 100 }));
  assert.equal(quote.scrollLeft, 300, 'trailing click does not re-page');
  const ownDot2 = popup.querySelectorAll('.dots-o button')[1];
  ownDot2.dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 150, clientY: 186 }));
  assert.equal(own.scrollLeft, 300, 'own dot pages own carousel');
  assert.equal(quote.scrollLeft, 300, 'quote carousel untouched by own dot');
  window.close();
});

test('audit0940 P2-2: pending popup cancelled when node recycled in 250ms', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a class="status-link" href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">first post</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  doc.querySelector('.text-body').dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, detail: 1 }));
  // Virtual list recycles the node for a different post.
  doc.querySelector('.status-link').setAttribute('href', '/carol/status/999');
  doc.querySelector('.text-body').textContent = 'recycled post';
  await new Promise((r) => setTimeout(r, 400));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(!popup || popup.hidden, 'popup must not open on recycled node');
  window.close();
});

test('audit0940 P2-3: settings panel input not swallowed by popup keyboard layer', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">panel over popup</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  doc.querySelector('.text-body')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  doc.querySelector('.omx-badge')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const panel = doc.querySelector('.omx-panel');
  assert.equal(panel.hidden, false, 'settings panel opens over popup');
  panel.querySelectorAll('.omx-tab')[1]
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 60));
  const input = panel.querySelector('input, textarea');
  assert.ok(input, 'panel has an input');
  const key = new window.KeyboardEvent('keydown',
    { key: 'a', bubbles: true, cancelable: true });
  input.dispatchEvent(key);
  assert.equal(key.defaultPrevented, false, 'printable key reaches panel input');
  const tab = new window.KeyboardEvent('keydown',
    { key: 'Tab', bubbles: true, cancelable: true });
  input.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, false, 'Tab not trapped away from panel');
  window.close();
});

test('audit0940 filter: translation/community not quote, pure-media promoted quote, no-id expand persists', async () => {
  const cell = (id, inner) => `<li id="cell${id}"><div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/${id}"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main ${id}</div>
      ${inner}
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>
    ${cell(701, `<div><span>翻译自 英语</span><button><span>显示原文</span></button></div>
      <div dir="auto" class="text-body font-normal">original text</div>`)}
    ${cell(702, `<div class="note"><div>社群附注</div>
      <div dir="auto" class="text-body font-normal">note text</div></div>`)}
    ${cell(703, `<div role="link"><div><a href="/bob"><span>Bob</span></a>
      <a href="/bob/status/7031"><time>2h</time></a></div>
      <div dir="auto" class="text-body font-normal">quoted</div></div>`)}
    ${cell(704, `<div role="link"><div><a href="/shop"><span>Shop</span></a>
      <span>广告</span></div>
      <img src="https://pbs.twimg.com/media/adquote.jpg"></div>`)}
    <li id="cell705"><div role="article"><article role="none">
      <div><a href="/shop"><span>Shop</span></a><span>广告</span></div>
      <div dir="auto" class="text-body font-normal">direct ad no status</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>
  </ul></main>`, { filter: { quoteTweets: 'hide', ads: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 300));
  const doc = window.document;
  const hidden = (id) => doc.getElementById(`cell${id}`).classList.contains('omx-cell-hidden');
  assert.equal(hidden(701), false, 'translated post is not a quote');
  assert.equal(hidden(702), false, 'community-note post is not a quote');
  assert.equal(hidden(703), true, 'genuine role=link quote hides');
  assert.equal(doc.getElementById('cell704').getAttribute('data-omx-hidden'), 'quote',
    'pure-media quote hides as quote, not as ad (promoted leaf is the quote\'s)');
  assert.equal(hidden(705), true, 'id-less ad hidden');
  const bar = doc.querySelector('#cell705 .omx-hidden-bar');
  assert.ok(bar, 'placeholder bar exists');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(hidden(705), false, 'manual expand shows ad');
  // Mutation triggers a re-scan; expanded state must survive.
  doc.querySelector('#cell705 .text-body').appendChild(doc.createElement('span'));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(hidden(705), false, 'expanded id-less post not re-folded by rescan');
  window.close();
});

test('audit0940 P2-10: lightbox opens at clicked slide via overlay geometry', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">three photos</div>
      <div class="flex flex-col"><div class="relative overflow-hidden">
        <img src="https://pbs.twimg.com/media/s1.jpg">
        <img src="https://pbs.twimg.com/media/s2.jpg">
        <img src="https://pbs.twimg.com/media/s3.jpg">
        <div class="overlay"></div>
      </div></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 80));
  const doc = window.document;
  doc.querySelectorAll('main img').forEach((img, i) => {
    img.getBoundingClientRect = () =>
      ({ left: i * 300, top: 0, right: i * 300 + 300, bottom: 200, width: 300, height: 200 });
  });
  doc.querySelector('.overlay').dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, clientX: 750, clientY: 100 }));
  const lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens from overlay click');
  assert.ok(lb.querySelector('.omx-lb-img').src.includes('s3.jpg'),
    'opens at clicked third slide');
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '3 / 3');
  window.close();
});

test('0.9.41 P1: time-only link card is own chrome; popup URL canonical', async () => {
  const dom = makeDom(`<main><ul><li><div role="article"><article role="none">
    <div><a href="/alice"><span>Alice</span></a>
      <div role="link"><a href="/alice/status/111/photo/1"><time>1h</time></a></div></div>
    <div dir="auto" class="text-body font-normal">own text post</div>
    <a href="/alice/status/111/photo/1"><img src="https://pbs.twimg.com/media/a1.jpg"></a>
    <div role="group"><button class="x-engagement-button">like</button></div>
  </article></div></li></ul></main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 120));
  const doc = window.document;
  doc.querySelector('.text-body').dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 500));
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  assert.equal(doc.querySelector('.omx-tp-open').href,
    'https://x.com/alice/status/111', 'open-in-X is bare permalink, not /photo/1');
  assert.ok(bundle.includes('.omx-tp-comments-more[hidden]'),
    'retry hidden rule shipped');
  assert.ok(bundle.includes('overflow-x: clip'), 'popup overflow-x clip shipped');
  // popstate closes popup
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  assert.equal(popup.hidden, true, 'popstate closes popup');
  window.close();
});

test('0.9.41: native menu open -> timeline click not hijacked', async () => {
  const dom = makeDom(`<main><div role="article"><article role="none">
    <div><a href="/alice"><span>Alice</span></a>
    <a href="/alice/status/111"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">menu guard post</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
  </article></div></main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 120));
  const doc = window.document;
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.textContent = 'native menu';
  // Actually visible geometry: an invisible leftover layer must
  // not count (see the geometry regression below).
  menu.getBoundingClientRect = () =>
    ({ left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 });
  doc.body.appendChild(menu);
  const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  doc.querySelector('.text-body').dispatchEvent(ev);
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(ev.defaultPrevented, false, 'click passes through to close native menu');
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(!popup || popup.hidden, 'popup did not open over native menu');
  menu.remove();
  window.close();
});

test('0.9.41: lightbox close button + popstate closes', async () => {
  const dom = makeDom(`<main><div role="article"><article role="none">
    <div><a href="/alice"><span>Alice</span></a>
    <a href="/alice/status/111"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">one photo</div>
    <img src="https://pbs.twimg.com/media/b1.jpg">
    <div role="group"><button class="x-engagement-button">like</button></div>
  </article></div></main>`);
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 120));
  const doc = window.document;
  doc.querySelector('main img').dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens');
  const closeBtn = lb.querySelector('.omx-lb-close');
  assert.ok(closeBtn && !closeBtn.hidden, 'visible close button even single image');
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  assert.equal(lb.hidden, true, 'popstate closes lightbox');
  window.close();
});

test('0.9.41 P2: placeholder expand clears nested stale hiding', async () => {
  const dom = makeDom(`<main><ul>
    <li id="cell801"><div role="article"><article role="none">
      <div><a href="/shop"><span>Shop</span></a><span>广告</span></div>
      <div dir="auto" class="text-body font-normal">direct ad expand me</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 300));
  const doc = window.document;
  const cell = doc.getElementById('cell801');
  const bar = cell.querySelector('.omx-hidden-bar');
  assert.ok(bar, 'placeholder bar exists');
  // Hidden content is stashed out of the cell (React deletes it
  // otherwise on real X); expand must bring the post back.
  assert.equal(cell.querySelector('[role="article"]'), null,
    'content stashed while hidden');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(cell.classList.contains('omx-cell-hidden'), false);
  assert.ok(cell.querySelector('[role="article"]'), 'article restored on expand');
  assert.ok(cell.textContent.includes('direct ad expand me'),
    'expanded content actually present');
  assert.ok(cell.classList.contains('omx-cell-expanded'), 'expanded marker');
  window.close();
});

// --- Regression batch: Claude Code audit 0.9.37-0.9.41 findings
// 2/5/6/8 + popup video keys / native-overlay geometry. ---

test('audit0941 #2: pure-media quote card marked, controls scoped, focal media excludes quote', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time datetime="2026-12-17T00:00:00Z">1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div class="omx-media-frame"><video class="outer-video" src="blob:https://x.com/a" poster="https://pbs.twimg.com/amplify_video_thumb/VID1/img/a.jpg"></video></div>
      <div role="link" class="quote-card">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/bob/status/222"><time>2h</time></a></div>
        <div class="omx-media-frame"><video class="quote-video" src="blob:https://x.com/b" poster="https://pbs.twimg.com/amplify_video_thumb/VID2/img/b.jpg"></video></div>
        <div role="group"><button class="quote-like" data-testid="like" aria-label="喜欢">like</button></div>
      </div>
      <div role="group"><button class="outer-like x-engagement-button" data-testid="like" aria-label="喜欢">like</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  const hits = { outer: 0, quote: 0 };
  doc.querySelector('main .outer-like').addEventListener('click', () => hits.outer++);
  doc.querySelector('main .quote-like').addEventListener('click', () => hits.quote++);
  popupFetchMock(window, () => ({
    data: { threaded_conversation_with_injections_v2: { instructions: [
      { type: 'TimelineAddEntries', entries: [
        { entryId: 'tweet-111', content: { itemContent: { tweet_results: { result: {
          rest_id: '111',
          core: { user_results: { result: { core: { screen_name: 'alice', name: 'alice' } } } },
          legacy: {
            full_text: 'main text', reply_count: 0,
            extended_entities: { media: [{
              media_key: 'm1', type: 'video',
              media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/VID1/img/a.jpg',
              video_info: { variants: [
                { content_type: 'video/mp4', bitrate: 900, url: 'https://video.twimg.com/v1.mp4' },
              ] },
            }] },
          },
        } } } } },
      ] },
    ] } },
  }));
  window.eval(bundle);
  await sleepMs(60);
  clickEl(window, doc.querySelector('main .text-body'));
  await sleepMs(350);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  // No POST_TEXT inside the quote: the old text-only
  // findQuotedCard returned null and left the card unmarked.
  const card = popup.querySelector('.quote-card');
  assert.equal(card.dataset.omxQuoteUrl, 'https://x.com/bob/status/222',
    'pure-media quote card tagged with quoted permalink');
  // Focal mp4 goes to the focal video only; the quoted video is
  // not focal media and keeps no playable source.
  assert.equal(popup.querySelector('.outer-video').src,
    'https://video.twimg.com/v1.mp4', 'focal video gets focal mp4');
  assert.equal(popup.querySelector('.quote-video').src, '',
    'quoted video does not receive focal mp4');
  // Quote controls are wired in the quote scope, not treated as
  // outer controls or dead-swept.
  const cloneQuoteLike = popup.querySelector('.quote-card .quote-like');
  assert.equal(cloneQuoteLike.hasAttribute('data-omx-wired'), true,
    'quote like wired');
  assert.equal(cloneQuoteLike.hasAttribute('data-omx-dead'), false,
    'quote like not dead');
  clickEl(window, cloneQuoteLike);
  assert.deepEqual(hits, { outer: 0, quote: 1 },
    'quote like forwards to original quote like only');
  const navigations = captureCardNavigation(window, popup);
  clickEl(window, card);
  assert.deepEqual(navigations, ['https://x.com/bob/status/222'],
    'pure-media quote card click navigates to quoted post');
  window.close();
});

test('audit0941 #5: pending quote URL resolved fresh at click time', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div role="link" class="quote-card">
        <div><span>Bob</span><span>@bob</span>
        <button class="quote-caret" data-testid="caret" aria-label="更多">…</button></div>
        <div dir="auto" class="text-body font-normal">quoted text</div>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => ({
    data: { threaded_conversation_with_injections_v2: { instructions: [
      { type: 'TimelineAddEntries', entries: [
        { entryId: 'tweet-111', content: { itemContent: { tweet_results: { result: {
          rest_id: '111',
          core: { user_results: { result: { core: { screen_name: 'alice', name: 'alice' } } } },
          legacy: {
            full_text: 'main text', reply_count: 0,
            quoted_status_permalink: { expanded: 'https://twitter.com/bob/status/222' },
          },
        } } } } },
      ] },
    ] } },
  }));
  window.eval(bundle);
  await sleepMs(60);
  clickEl(window, doc.querySelector('main .text-body'));
  await sleepMs(350);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const card = popup.querySelector('.quote-card');
  assert.equal(card.dataset.omxQuoteUrl, 'https://x.com/bob/status/222',
    'pending card URL updated by TweetDetail');
  assert.equal(card.hasAttribute('data-omx-quote-pending'), false);
  // No original counterpart at click time: the fallback must
  // open the quoted post, not the outer URL captured at clone
  // time while the permalink was still pending.
  doc.querySelector('main .quote-caret').remove();
  const opened = [];
  window.open = (url) => { opened.push(url); return null; };
  clickEl(window, popup.querySelector('.quote-card .quote-caret'));
  assert.deepEqual(opened, ['https://x.com/bob/status/222'],
    'quote caret fallback opens quoted post, not outer post');
  window.close();
});

test('audit0941 #6: id-less post forwarding validates identity, recycled node not clicked', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a class="author" href="/alice"><span>Alice</span></a>
      <time datetime="2026-12-17T00:00:00Z">1h</time></div>
      <div dir="auto" class="text-body font-normal">original idless post</div>
      <div role="group"><button class="like-btn" data-testid="like" aria-label="喜欢">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  let likeHits = 0;
  doc.querySelector('main .like-btn').addEventListener('click', () => likeHits++);
  window.eval(bundle);
  await sleepMs(60);
  clickEl(window, doc.querySelector('main .text-body'));
  await sleepMs(60);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens for id-less post');
  const opened = [];
  window.open = (url) => { opened.push(url); return null; };
  const cloneLike = popup.querySelector('.like-btn');
  clickEl(window, cloneLike);
  assert.equal(likeHits, 1, 'forwarding works while identity matches');
  // Virtual list recycles the same node for a different post
  // (still no status id): forwarding must degrade/open instead
  // of clicking the new post's like button.
  const author = doc.querySelector('main .author');
  author.setAttribute('href', '/carol');
  author.textContent = 'Carol';
  const time = doc.querySelector('main time');
  time.setAttribute('datetime', '2026-12-17T01:00:00Z');
  time.textContent = '2h';
  doc.querySelector('main .text-body').textContent = 'recycled different post';
  clickEl(window, cloneLike);
  assert.equal(likeHits, 1, 'recycled node like button not clicked');
  assert.deepEqual(opened, ['https://x.com/home'],
    'degrades to fallback instead of forwarding to new post');
  window.close();
});

test('popup video Space/k toggles playback without scrolling popup body', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">video post</div>
      <div class="omx-media-frame"><video src="https://video.twimg.com/v1.mp4" poster="https://pbs.twimg.com/amplify_video_thumb/VID1/img/a.jpg"></video></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await sleepMs(60);
  clickEl(window, doc.querySelector('main .text-body'));
  await sleepMs(60);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  assert.equal(doc.activeElement, popup.querySelector('.omx-tp-modal'),
    'initial focus is the modal, not the close button (Space must pause, not close)');
  const body = popup.querySelector('.omx-tp-body');
  Object.defineProperty(body, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(body, 'scrollHeight', { value: 2000, configurable: true });
  body.scrollTop = 0;
  const video = popup.querySelector('video');
  let paused = false;
  let plays = 0;
  let pauses = 0;
  Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
  video.play = () => { paused = false; plays++; return Promise.resolve(); };
  video.pause = () => { paused = true; pauses++; };
  const key = (target, k, type = 'keydown') => {
    const ev = new window.KeyboardEvent(type,
      { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev;
  };
  const space = key(video, ' ');
  assert.equal(space.defaultPrevented, true, 'Space claimed by video');
  assert.equal(pauses, 1, 'Space pauses playing video');
  assert.equal(body.scrollTop, 0, 'Space does not scroll popup body');
  const spaceUp = key(video, ' ', 'keyup');
  assert.equal(spaceUp.defaultPrevented, true,
    'Space keyup does not re-toggle via native activation');
  assert.equal(pauses, 1, 'still paused after keyup');
  const kEv = key(body, 'k');
  assert.equal(kEv.defaultPrevented, true, 'k claimed by video');
  assert.equal(plays, 1, 'k resumes video');
  assert.equal(body.scrollTop, 0, 'k does not scroll popup body');
  key(body, 'K');
  assert.equal(pauses, 2, 'K pauses again');
  // Space on a focused button still activates the button.
  const btnSpace = key(popup.querySelector('.omx-tp-close'), ' ');
  assert.equal(btnSpace.defaultPrevented, false,
    'Space on button not hijacked by video');
  assert.equal(pauses, 2, 'button Space does not toggle video');
  window.close();
});

test('native overlay geometry: invisible leftovers do not block, pending open rechecked', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">geometry post</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await sleepMs(80);
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.textContent = 'leftover menu';
  let rect = { left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 };
  menu.getBoundingClientRect = () => rect;
  doc.body.appendChild(menu);
  const openAndClose = async (label) => {
    clickEl(window, doc.querySelector('main .text-body'));
    await sleepMs(60);
    const popup = doc.querySelector('.omx-tweet-popup');
    assert.ok(popup && !popup.hidden, label);
    clickEl(window, popup.querySelector('.omx-tp-close'));
    assert.equal(popup.hidden, true, 'popup closes');
  };
  menu.style.opacity = '0';
  await openAndClose('opacity-0 leftover menu does not block popup');
  menu.style.opacity = '1';
  menu.style.pointerEvents = 'none';
  await openAndClose('pointer-events-none leftover menu does not block popup');
  menu.style.pointerEvents = 'auto';
  rect = { left: 2000, top: 10, right: 2200, bottom: 110, width: 200, height: 100 };
  await openAndClose('offscreen leftover menu does not block popup');
  rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  await openAndClose('zero-size leftover menu does not block popup');
  // Pending open: menu appears during the 250ms double-click
  // window, after the click passed the overlay check.
  rect = { left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 };
  menu.style.display = 'none';
  clickEl(window, doc.querySelector('main .text-body'), { detail: 1 });
  menu.style.display = '';
  await sleepMs(450);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(!popup || popup.hidden,
    'pending open dropped when native menu appears in window');
  window.close();
});

test('audit0941 #8: non-carousel Next/dot buttons neither wired nor dead, click unclaimed', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">not a carousel post</div>
      <button class="next-video" aria-label="Next">Next</button>
      <div class="omx-media-frame">
        <img src="https://pbs.twimg.com/media/p1.jpg">
        <div class="fake-dots"><button class="fake-dot"></button><button class="fake-dot"></button></div>
      </div>
      <div class="omx-media-frame">
        <img src="https://pbs.twimg.com/media/p2.jpg">
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await sleepMs(80);
  clickEl(window, doc.querySelector('main .text-body'));
  await sleepMs(60);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const next = popup.querySelector('.next-video');
  assert.equal(next.hasAttribute('data-omx-wired'), false,
    'non-carousel Next button not marked wired');
  assert.equal(next.hasAttribute('data-omx-dead'), false,
    'non-carousel Next button not dead-swept');
  const nextClick = new window.MouseEvent('click',
    { bubbles: true, cancelable: true });
  next.dispatchEvent(nextClick);
  assert.equal(nextClick.defaultPrevented, false,
    'non-carousel Next click not swallowed');
  const dots = [...popup.querySelectorAll('.fake-dot')];
  assert.equal(dots.length, 2, 'fake dots cloned');
  for (const dot of dots) {
    assert.equal(dot.hasAttribute('data-omx-wired'), false,
      'non-carousel dot not marked wired');
    assert.equal(dot.hasAttribute('data-omx-dead'), false,
      'non-carousel dot not dead-swept');
  }
  const dotClick = new window.MouseEvent('click',
    { bubbles: true, cancelable: true });
  dots[1].dispatchEvent(dotClick);
  assert.equal(dotClick.defaultPrevented, false,
    'non-carousel dot click not swallowed');
  window.close();
});

// --- 0.9.42 audit filter regressions: P1-3 expanded stale
// omx-cell-hidden, P2-1 cell-is-article spacer stash discard,
// P2-2 hiding scope reaching html/body, P3-2 clone-watch
// observer release.

test('audit0942 P1-3: expanded cell re-stamped omx-cell-hidden is repaired by observer', async () => {
  const dom = makeDom(`<main><ul><li id="adcell0942"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/9401"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff 9401</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(400);
  const cell = doc.getElementById('adcell0942');
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'hidden initially');
  const bar = cell.querySelector(':scope > .omx-hidden-bar');
  assert.ok(bar, 'placeholder bar exists');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(100);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'click expands');
  assert.match(bar.textContent, /已展开/);
  assert.match(cell.textContent, /buy stuff 9401/, 'expanded content present');
  // React re-render re-stamps the hiding class while attr + bar
  // stay intact: the observer fast path must not skip repair.
  cell.classList.add('omx-cell-hidden');
  doc.body.appendChild(doc.createElement('div'));
  await wait(600);
  assert.ok(!cell.classList.contains('omx-cell-hidden'),
    'stale omx-cell-hidden cleared on expanded cell');
  assert.match(bar.textContent, /已展开/, 'bar still reads expanded');
  assert.match(cell.textContent, /buy stuff 9401/, 'content still present');
  // Variant: clone deleted AND stale class present — the
  // restore path must clear the class as it reinserts.
  const clone = cell.querySelector(':scope > [data-omx-clone]');
  assert.ok(clone, 'restored clone present');
  cell.classList.add('omx-cell-hidden');
  clone.remove();
  await wait(600);
  assert.ok(!cell.classList.contains('omx-cell-hidden'),
    'restore path clears stale omx-cell-hidden');
  assert.match(cell.textContent, /buy stuff 9401/, 'clone reinserted');
  window.close();
});

test('audit0942 P2-2: single-post page expand never marks html/body', async () => {
  const dom = makeDom(`<main><ul><li id="adcell0943"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/9402"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff 9402</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li></ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(400);
  const cell = doc.getElementById('adcell0943');
  const bar = cell.querySelector(':scope > .omx-hidden-bar');
  assert.ok(bar, 'placeholder bar exists');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(100);
  assert.ok(cell.classList.contains('omx-cell-expanded'), 'cell marked expanded');
  for (const el of [doc.body, doc.documentElement]) {
    assert.ok(!el.classList.contains('omx-cell-expanded'),
      `${el.tagName} must not carry the expanded marker`);
    assert.equal(el.getAttribute('data-omx-expanded'), null,
      `${el.tagName} must not carry data-omx-expanded`);
  }
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(100);
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'collapse re-hides');
  assert.ok(!cell.classList.contains('omx-cell-expanded'), 'marker removed on collapse');
  for (const el of [doc.body, doc.documentElement]) {
    assert.ok(!el.classList.contains('omx-cell-expanded'),
      `${el.tagName} marker-free after collapse`);
  }
  window.close();
});

test('audit0942 P2-1: spacer/tracking beside thread-nested clone does not discard stash or clone', async () => {
  const dom = makeDom(`<main>
    <div role="article" id="thread0942"><article role="none">
      <div dir="auto" class="text-body font-normal">thread container</div>
      <div role="article" id="nested0942"><article role="none">
        <div><span>@spambot</span><a href="/spambot/status/9403"><time>1h</time></a></div>
        <div dir="auto" class="text-body font-normal">blockmeword nested post</div>
        <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
      </article></div>
      <div role="article" id="reply0942"><article role="none">
        <div><span>@bob</span><a href="/bob/status/9404"><time>1h</time></a></div>
        <div dir="auto" class="text-body font-normal">normal reply</div>
        <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
      </article></div>
    </article></div>
  </main>`, {
    customJs: { enabled: true },
    filter: { ads: false, adultSpam: false, customBlockWords: ['blockmeword'] },
  });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(500);
  const cell = doc.getElementById('nested0942');
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'nested post hidden as itself');
  const bar = cell.querySelector(':scope > .omx-hidden-bar');
  assert.ok(bar, 'bar inside the nested article cell');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(150);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'click expands nested post');
  assert.match(cell.textContent, /blockmeword nested post/, 'expanded clone present');
  // React inserts an empty spacer + tracking wrapper beside
  // the clone: neither is identifiable post content, so the
  // clone and the full stash must survive.
  const spacer = doc.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  spacer.style.height = '12px';
  cell.appendChild(spacer);
  const tracking = doc.createElement('div');
  tracking.dataset.testid = 'placementTracking';
  tracking.appendChild(doc.createElement('div'));
  cell.appendChild(tracking);
  await wait(400);
  assert.match(cell.textContent, /blockmeword nested post/,
    'clone survives spacer/tracking insertion');
  assert.ok(cell.querySelector(':scope > [data-omx-clone]'), 'clone not discarded');
  // Collapse + re-expand: the stash must still be the full
  // post, not the spacer.
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'collapse re-hides');
  bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  assert.match(cell.textContent, /blockmeword nested post/,
    'stash intact after collapse/expand with spacer present');
  // Filter off: the clone is now watched in unhidden mode with
  // no filter observer to rescue it. A spacer must not stop
  // the watch, and deleting the clone must reinsert it.
  patchSectionVia(window, 'filter', { customBlockWords: [] });
  await wait(400);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'filter off unhides');
  assert.match(cell.textContent, /blockmeword nested post/, 'clone still showing');
  const spacer2 = doc.createElement('div');
  cell.appendChild(spacer2);
  await wait(300);
  assert.match(cell.textContent, /blockmeword nested post/,
    'unhidden clone survives spacer (watch not stopped)');
  const clone = cell.querySelector(':scope > [data-omx-clone]');
  assert.ok(clone, 'clone present before deletion');
  clone.remove();
  await wait(400);
  assert.match(cell.textContent, /blockmeword nested post/,
    'clone watch reinserts after React deletes the clone');
  window.close();
});

test('audit0942 P3-2: stopping one clone watch releases its observer target, others keep watching', async () => {
  const ad = (id) => `<li id="ad${id}"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/${id}"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff ${id}</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>${ad(9411)}
    <li id="normal9412"><div role="article"><article role="none">
    <div><span>Alice</span><a href="/alice/status/9412"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">hello</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>${ad(9413)}</ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  const doc = window.document;
  // Spy on MutationObserver targets: observe() adds a target,
  // disconnect() releases all of that observer's targets.
  const RealMO = window.MutationObserver;
  const records = [];
  window.MutationObserver = class extends RealMO {
    constructor(cb) {
      super(cb);
      this.__targets = new Set();
      records.push(this);
    }
    observe(target, opts) {
      this.__targets.add(target);
      super.observe(target, opts);
    }
    disconnect() {
      this.__targets.clear();
      super.disconnect();
    }
  };
  window.eval(bundle);
  await wait(500);
  const cell1 = doc.getElementById('ad9411');
  const cell2 = doc.getElementById('ad9413');
  const bar1 = cell1.querySelector(':scope > .omx-hidden-bar');
  const bar2 = cell2.querySelector(':scope > .omx-hidden-bar');
  assert.ok(bar1 && bar2, 'both placeholder bars exist');
  bar1.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  bar2.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(200);
  assert.match(cell1.textContent, /buy stuff 9411/, 'first post expanded');
  assert.match(cell2.textContent, /buy stuff 9413/, 'second post expanded');
  const watching = (cell) => records.some((r) => r.__targets.has(cell));
  assert.ok(watching(cell1), 'clone watch observes first cell');
  assert.ok(watching(cell2), 'clone watch observes second cell');
  // Collapse the first post: its watch stops while the second
  // is still expanded/watched.
  bar1.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  assert.ok(cell1.classList.contains('omx-cell-hidden'), 'first post collapsed');
  assert.equal(watching(cell1), false,
    'stopped clone watch no longer observes its cell');
  assert.ok(watching(cell2), 'remaining clone watch still observes its cell');
  assert.match(cell2.textContent, /buy stuff 9413/, 'second post still expanded');
  window.close();
});

test('audit0943 P1-1: short-title article/link card is not a frame (timeline + popup)', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">main text</div>
      <div class="article-card overflow-hidden" style="border-radius:16px">
        <div class="article-cover relative aspect-video" data-testid="article-cover-image" aria-label="文章封面图片">
          <img src="https://pbs.twimg.com/card_img/111.jpg">
        </div>
        <div class="article-title">Short title</div>
        <div>Tiny summary.</div>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/112"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">link post</div>
      <a class="link-card overflow-hidden" href="https://example.com/story">
        <div class="card-cover relative overflow-hidden aspect-video">
          <img src="https://pbs.twimg.com/card_img/112.jpg">
        </div>
        <div>Short link</div>
        <div>example.com</div>
      </a>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => detailPayloadFor('111', 'main text'));
  window.eval(bundle);
  await sleepMs(150);
  const card = doc.querySelector('main .article-card');
  assert.equal(card.classList.contains('omx-media-frame'), false,
    'short-title article card container is not the frame');
  assert.equal(card.classList.contains('omx-media-cap'), false);
  assert.equal(card.classList.contains('omx-ratio-frame'), false);
  const linkCard = doc.querySelector('main .link-card');
  assert.equal(linkCard.classList.contains('omx-media-frame'), false,
    'short-title link card container is not the frame');
  assert.equal(linkCard.classList.contains('omx-media-cap'), false);

  // Popup clone: syncCloneMediaAncestors must not re-tag the card.
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(300);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const cloneCard = popup.querySelector('.article-card');
  assert.ok(cloneCard, 'article card cloned');
  for (const cls of ['omx-media-frame', 'omx-media-shell', 'omx-media-cap', 'omx-ratio-frame']) {
    assert.equal(cloneCard.classList.contains(cls), false,
      `popup short-title card not tagged ${cls}`);
  }
  window.close();
});

test('audit0943 P1-2: popup translated post second text block is not a quote card', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">translated body</div>
      <div><span>翻译自 英语</span><button class="translate-toggle">显示原文</button></div>
      <div class="orig"><div dir="auto" class="text-body font-normal">original body</div></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => detailPayloadFor('111', 'translated body'));
  window.eval(bundle);
  await sleepMs(80);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(300);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  assert.equal(popup.querySelector('[data-omx-quote-url]'), null,
    'no quote-card marking on a translated post');
  assert.equal(popup.querySelector('.orig').hasAttribute('data-omx-quote-pending'), false);
  window.close();
});

test('audit0943 P2-4/P3-1: open-original DOM-link fallback; focus trap includes inputs', async () => {
  // Only status link sits inside a role=link wrapper scope
  // attribution reads as quoted, so tweetIdOf comes up empty;
  // the footer must still land on the post, not x.com/home.
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span><span>@alice</span></a></div>
      <div dir="auto" class="text-body font-normal">compact post</div>
      <div role="link" class="own-wrap">
        <div><a href="/bob"><span>Bob</span></a>
        <a href="/alice/status/111"><time>1h</time></a></div>
        <div dir="auto" class="text-body font-normal">wrapped text</div>
      </div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  popupFetchMock(window, () => detailPayloadFor('111', 'compact post'));
  window.eval(bundle);
  await sleepMs(80);
  clickEl(window, doc.querySelector('main div[dir="auto"]'));
  await sleepMs(300);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const openBtn = popup.querySelector('.omx-tp-open, a[href*="/status/"]');
  const hrefs = [...popup.querySelectorAll('a')].map((a) => a.href);
  assert.ok(
    hrefs.some((h) => h === 'https://x.com/alice/status/111'),
    `open-original lands on the post, got ${hrefs.join(', ')}`,
  );
  assert.equal(popup.querySelector('.omx-tp-open')?.href,
    'https://x.com/alice/status/111',
    `footer open-original is the post, hrefs: ${hrefs.join(', ')}`);
  assert.ok(openBtn, 'open button present');

  // Focus trap: an input/contenteditable injected into the modal
  // (clone typing surface) is in the Tab cycle.
  const modal = popup.querySelector('.omx-tp-modal');
  const input = doc.createElement('input');
  input.className = 'trap-input';
  modal.appendChild(input);
  const editable = doc.createElement('div');
  editable.setAttribute('contenteditable', 'true');
  editable.className = 'trap-editable';
  modal.appendChild(editable);
  editable.focus();
  assert.equal(doc.activeElement, editable);
  const tabEv = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  editable.dispatchEvent(tabEv);
  assert.equal(tabEv.defaultPrevented, true, 'Tab from last (editable) wraps');
  const firstFocusable = modal.querySelector('a[href], button:not([disabled])');
  assert.equal(doc.activeElement, firstFocusable, 'wraps to first focusable');
  window.close();
});

test('audit0943 P2-1: stash cap eviction releases bar/hidden state, no dead expand', async () => {
  const ad = (id) => `<li id="ad${id}"><div role="article"><article role="none">
    <div><span>Author</span><a href="/a/status/${id}"><time>1h</time></a><span>广告</span></div>
    <div dir="auto" class="text-body font-normal">buy stuff ${id}</div>
    <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>`;
  const cells = Array.from({ length: 405 }, (_, i) => ad(20000 + i)).join('');
  const dom = makeDom(`<main><ul>${cells}</ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await sleepMs(1500);
  const first = doc.getElementById('ad20000');
  // Oldest cells were cap-evicted: no placeholder bar, no hidden
  // marks, nothing expandable-but-empty left behind.
  assert.equal(first.querySelector('.omx-hidden-bar'), null,
    'evicted cell has no dead placeholder bar');
  assert.equal(first.classList.contains('omx-cell-hidden'), false,
    'evicted cell hiding marks released');
  assert.equal(first.hasAttribute('data-omx-hidden'), false);
  // Cells within the cap still hide + expand normally.
  const kept = doc.getElementById('ad20404');
  const bar = kept.querySelector(':scope > .omx-hidden-bar:not(.omx-hidden-group-bar)')
    || kept.querySelector('.omx-hidden-bar');
  assert.ok(bar, 'kept cell still has its placeholder bar');
  window.close();
});

// ---- audit0943 batch B (UI) regressions ----

async function openSettingsPanel(window) {
  const doc = window.document;
  const root = doc.getElementById('omx-root');
  if (root.querySelector('.omx-panel').hidden) {
    root.querySelector('.omx-badge')
      .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await wait(60);
  }
  [...root.querySelectorAll('.omx-tab')].find((b) => b.textContent === '设置')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(80);
  return root;
}

test('audit0943 B: layout drag uses drag-start snapshot, Escape cancels drag only', async () => {
  const dom = makeDom(postFixture(), {
    layout: { enabled: true, centerFill: false, leftPct: 20, centerPct: 60, rightPct: 20 },
  });
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(80);
  const root = await openSettingsPanel(window);
  const stage = root.querySelector('.omx-stage');
  const divider = root.querySelectorAll('.omx-divider')[0];
  assert.ok(stage && divider, 'layout editor rendered');
  stage.setPointerCapture = () => {};
  const storedLeft = () => window.__gmStore.get('ohmyx.settings.v1').layout.leftPct;
  const pointer = (type, x) => new window.MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: 10,
  });

  // Stage width falls back to 344 in jsdom: scale 3.44px per %.
  // +34px from start = +9.88% -> left snaps to 30. A second move
  // at the SAME position must keep 30 (the cumulative bug
  // re-applied the total offset and ran to the 40 clamp).
  divider.dispatchEvent(pointer('pointerdown', 100));
  stage.dispatchEvent(pointer('pointermove', 134));
  await wait(50);
  stage.dispatchEvent(pointer('pointermove', 134));
  await wait(50);
  stage.dispatchEvent(pointer('pointerup', 134));
  await wait(150);
  assert.equal(storedLeft(), 30, 'same-position moves do not accumulate');

  // Escape mid-drag restores the drag-start value and must NOT
  // close the panel (focus is on the badge, outside the stage).
  divider.dispatchEvent(pointer('pointerdown', 200));
  stage.dispatchEvent(pointer('pointermove', 234));
  await wait(50);
  doc.body.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }));
  await wait(200);
  assert.equal(root.querySelector('.omx-panel').hidden, false,
    'Escape during drag cancels drag only, panel stays open');
  assert.equal(storedLeft(), 30, 'Escape restores drag-start layout');
  stage.dispatchEvent(pointer('pointerup', 234));
  // No window.close(): health-check timers from this boot read
  // location after close and surface as async test errors.
});

test('audit0943 B: toast and inline menu live in #omx-top above popup/lightbox', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(120);
  const more = doc.querySelector('[data-omx-more]');
  assert.ok(more, 'overflow button exists');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const menu = doc.querySelector('.omx-inline-menu');
  assert.ok(menu, 'overflow menu opens');
  assert.equal(menu.parentElement.id, 'omx-top', 'menu in body-level top layer');
  assert.equal(doc.getElementById('omx-root').contains(menu), false,
    'menu not trapped in #omx-root stacking context');
  // Read-later from the menu fires a toast into the same layer.
  [...doc.querySelectorAll('.omx-inline-menu-item')]
    .find((el) => el.textContent.includes('稍后读'))
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(120);
  const toast = doc.querySelector('.omx-toast');
  assert.ok(toast, 'toast fired');
  assert.equal(toast.parentElement.id, 'omx-top', 'toast in body-level top layer');
  // The layer itself must be in <body>, not <head>: a head-mounted
  // layer never renders (0x0 toast rect on real X, phaseAQ),
  // however correct its z-index is.
  assert.equal(doc.getElementById('omx-top').parentElement, doc.body,
    '#omx-top mounted in body, not head');
  // Stacking contract: root 3000 < popup 3003 < lightbox 3004
  // < menu 3005 < toast/top 3006.
  assert.match(bundle, /#(?:omx-top|\$\{TOP_ID\}) \{[^}]*z-index: 2147483006/);
  assert.match(bundle, /\.omx-inline-menu \{[^}]*z-index: 2147483005/);
  assert.match(bundle, /\.omx-toast \{[^}]*z-index: 2147483006/);
  window.close();
});

test('audit0943 B: lightbox yields keys when focus is inside #omx-root', async () => {
  const dom = makeDom(postFixture(
    '<img src="https://pbs.twimg.com/media/b1.jpg"><img src="https://pbs.twimg.com/media/b2.jpg">',
  ));
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(120);
  doc.querySelector('main img').dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens');
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '1 / 2');

  // Open the panel over it and focus the settings search box:
  // ArrowRight/Escape belong to the panel, not the lightbox.
  const root = await openSettingsPanel(window);
  const search = root.querySelector('.omx-tools input[type="search"]');
  search.focus();
  const arrow = new window.KeyboardEvent('keydown', {
    key: 'ArrowRight', bubbles: true, cancelable: true,
  });
  search.dispatchEvent(arrow);
  assert.equal(arrow.defaultPrevented, false, 'ArrowRight in panel not intercepted');
  assert.equal(lb.querySelector('.omx-lb-counter').textContent, '1 / 2',
    'lightbox did not page');
  search.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }));
  await wait(30);
  assert.equal(lb.hidden, false, 'Escape in panel field does not close lightbox');
  assert.equal(root.querySelector('.omx-panel').hidden, false,
    'Escape in field reverts/blurs, panel stays');

  // Escape with focus on a panel button closes the panel first.
  const settingsTab = [...root.querySelectorAll('.omx-tab')]
    .find((b) => b.textContent === '设置');
  settingsTab.focus();
  settingsTab.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }));
  await wait(30);
  assert.equal(root.querySelector('.omx-panel').hidden, true, 'panel closes first');
  assert.equal(lb.hidden, false, 'lightbox survives panel Escape');

  // Focus back on the page: Escape closes the lightbox again.
  doc.body.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }));
  assert.equal(lb.hidden, true, 'Escape outside panel closes lightbox');
  window.close();
});

test('audit0943 B: settings search matches textarea labels, dispose on close', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(80);
  const root = await openSettingsPanel(window);
  const view = root.querySelector('.omx-body').firstElementChild;
  assert.equal(typeof view.omxDispose, 'function', 'settings view exposes dispose');
  const search = root.querySelector('.omx-tools input[type="search"]');
  const rowOf = (label) => doc.querySelector(`textarea[aria-label^="${label}"]`)
    ?.closest('.omx-textarea-row');
  const blockRow = rowOf('屏蔽词');
  const cssRow = rowOf('自定义 CSS');
  assert.ok(blockRow && cssRow, 'textarea rows exist');

  search.value = '屏蔽词';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.notEqual(blockRow.style.display, 'none', 'search 屏蔽词 surfaces block-words row');
  assert.equal(cssRow.style.display, 'none', 'non-matching textarea row hidden');

  search.value = '自定义 CSS';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.notEqual(cssRow.style.display, 'none', 'search 自定义 CSS surfaces custom-CSS row');
  assert.equal(blockRow.style.display, 'none');

  search.value = 'block words';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.notEqual(blockRow.style.display, 'none', 'English keyword finds block words');

  // Close: body unmounts (dispose runs); reopening renders a
  // fresh, working settings view.
  root.querySelector('.omx-badge')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(30);
  assert.equal(root.querySelector('.omx-body').innerHTML, '', 'body unmounted on close');
  assert.doesNotThrow(() => view.omxDispose(), 'dispose is idempotent');
  await openSettingsPanel(window);
  assert.ok(root.querySelector('.omx-tools input[type="search"]'),
    'settings view re-renders after dispose');
  window.close();
});

test('audit0943 B: pushState/replaceState navigation closes popup and lightbox', async () => {
  const dom = makeDom(postFixture('<img src="https://pbs.twimg.com/media/b1.jpg">'));
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(120);

  // Lightbox: same-URL push is not a navigation; route push is.
  doc.querySelector('main img').dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const lb = doc.querySelector('.omx-lightbox');
  assert.ok(lb && !lb.hidden, 'lightbox opens');
  window.history.pushState({}, '', window.location.pathname);
  assert.equal(lb.hidden, false, 'same-URL pushState keeps lightbox');
  window.history.pushState({}, '', '/alice/status/222');
  assert.equal(lb.hidden, true, 'route pushState closes lightbox');
  assert.equal(window.location.pathname, '/alice/status/222');

  // Popup: query-only replaceState stays; pathname replace closes.
  doc.querySelector('.text-body').dispatchEvent(
    new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(500);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  assert.throws(() => window.history.pushState({}, '', 'https://example.com/x'));
  assert.equal(popup.hidden, false, 'rejected pushState closes nothing');
  window.history.replaceState({}, '', '/alice/status/222?s=20');
  assert.equal(popup.hidden, false, 'query-only replaceState keeps popup');
  window.history.replaceState({}, '', '/home');
  assert.equal(popup.hidden, true, 'pathname replaceState closes popup');
  window.close();
});

test('0.9.44: pushState navigation cancels pending popup open before DOM exists', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  const doc = window.document;
  window.eval(bundle);
  await wait(120);
  const body = doc.querySelector('.text-body');
  assert.ok(body, 'fixture body present');
  assert.equal(doc.querySelector('.omx-tweet-popup'), null,
    'popup DOM does not exist before the first open');

  // First real click: pending open in the 250ms double-click
  // window, still no popup DOM / close button. A route pushState
  // in that window must cancel it (previously the history wrapper
  // could only click a close button that did not exist yet).
  body.dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, detail: 1 }));
  window.history.pushState({}, '', '/alice/status/222');
  await wait(500);
  assert.ok(!doc.querySelector('.omx-tweet-popup:not([hidden])'),
    'pending open cancelled by pushState navigation');

  // Control: a same-URL pushState is not a navigation and must
  // not cancel a pending open.
  window.history.replaceState({}, '', '/home');
  body.dispatchEvent(new window.MouseEvent('click',
    { bubbles: true, cancelable: true, detail: 1 }));
  window.history.pushState({}, '', window.location.pathname);
  await wait(500);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden,
    'same-URL pushState keeps the pending open');
  window.close();
});

test('audit0943 B: document-start with no documentElement does not throw', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  const doc = window.document;
  // Force the non-GM style path, then remove <html> entirely to
  // simulate an engine injecting before it is parsed.
  window.GM_addStyle = undefined;
  const html = doc.documentElement;
  doc.removeChild(html);
  assert.equal(doc.documentElement, null);
  assert.doesNotThrow(() => window.eval(bundle), 'bundle survives document-start');
  doc.appendChild(html);
  doc.dispatchEvent(new window.Event('DOMContentLoaded'));
  await wait(200);
  assert.ok(doc.getElementById('omx-style'), 'base styles installed once root exists');
  assert.ok(doc.getElementById('omx-root'), 'overlay mounts after root returns');
  window.close();
});

// --- audit 0.9.43 batch C: screenshot GM/cache, replies origin
// + cursor priority, download protocol/zip, popup URL protocol,
// filter innerText + debounced observer maintenance.

test('audit0943 C: jpeg screenshot via GM seed, no fetch(data:), cache reseeded', async () => {
  const dom = makeDom(
    shotFixture('<img src="https://pbs.twimg.com/media/shot.jpg">'),
    { screenshot: { format: 'jpeg' } },
  );
  const { window } = dom;
  const downloads = [];
  setupCaptureMocks(window, downloads);
  const gmUrls = [];
  window.GM_xmlhttpRequest = (d) => {
    gmUrls.push(String(d.url));
    if (String(d.url).includes('placeholder.json')) {
      d.onload?.({ status: 200, responseText: JSON.stringify({ TweetDetail: { queryId: 'qid12345' } }) });
    } else {
      d.onload?.({
        status: 200,
        response: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer,
        responseHeaders: 'content-type: image/jpeg',
      });
    }
    return { abort() {} };
  };
  let fetchCalls = 0;
  window.fetch = () => { fetchCalls++; throw new Error('fetch must not be used'); };
  const xhrUrls = [];
  window.XMLHttpRequest = class {
    open(_m, url) { xhrUrls.push(String(url)); }
    send() { setTimeout(() => this.ontimeout && this.ontimeout(), this.timeout || 0); }
  };
  window.__OMX_HTTP_TIMEOUT_MS__ = 500;
  const delays = [];
  const realSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => { delays.push(ms); return realSetTimeout(fn, ms, ...args); };
  window.eval(bundle);
  await wait(60);
  clickShot(window);
  await waitForToastOrDownload(window, downloads, 5000);
  assert.deepEqual(downloads, ['x_alice_111.jpg'], 'jpeg saved');
  assert.equal(fetchCalls, 0, 'data URL converted via atob, not fetch(data:)');
  assert.ok(gmUrls.some((u) => u.includes('pbs.twimg.com/media/shot.jpg')),
    'twimg image fetched via GM_xmlhttpRequest: ' + gmUrls.join(','));
  assert.ok(!xhrUrls.some((u) => u.includes('pbs.twimg.com/media/shot.jpg')),
    'seeded image bypasses vendor XHR');
  assert.ok(delays.includes(60000), 'blob URL revoke delayed 60s');
  // Second capture re-seeds (urlCache cleared after the first).
  const gmBefore = gmUrls.filter((u) => u.includes('shot.jpg')).length;
  clickShot(window);
  const deadline = Date.now() + 5000;
  while (downloads.length < 2 && Date.now() < deadline) await wait(50);
  assert.equal(downloads.length, 2, 'second capture saved');
  assert.ok(gmUrls.filter((u) => u.includes('shot.jpg')).length > gmBefore,
    'GM seed repeated after urlCache clear');
  window.close();
});

test('audit0943 C: screenshot timeout still clears urlCache (retry reseeds GM)', async () => {
  const dom = makeDom(shotFixture('<img src="https://pbs.twimg.com/media/shot2.jpg">'));
  const { window } = dom;
  const downloads = [];
  setupCaptureMocks(window, downloads);
  let imageLoads = false;
  window.Image = class {
    set src(_v) { if (imageLoads) setTimeout(() => this.onload && this.onload(), 0); }
  };
  let gmCount = 0;
  window.GM_xmlhttpRequest = (d) => {
    if (String(d.url).includes('shot2.jpg')) gmCount++;
    d.onload?.({
      status: 200,
      response: new Uint8Array([1, 2, 3]).buffer,
      responseHeaders: 'content-type: image/jpeg',
    });
    return { abort() {} };
  };
  window.__OMX_SCREENSHOT_TIMEOUT_MS__ = 600;
  window.eval(bundle);
  await wait(60);
  clickShot(window);
  await wait(1000);
  assert.deepEqual(downloads, [], 'first capture timed out');
  assert.equal(gmCount, 1);
  imageLoads = true;
  clickShot(window);
  const deadline = Date.now() + 5000;
  while (downloads.length === 0 && Date.now() < deadline) await wait(50);
  assert.deepEqual(downloads, ['x_alice_111.png'], 'retry saved');
  assert.equal(gmCount, 2, 'urlCache cleared in finally, GM reseeded on retry');
  window.close();
});

test('audit0943 C: replies use location.origin; Bottom cursor outranks ShowMore, itemContent cursor found', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">focal text</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { popup: { enabled: true } }, 'https://twitter.com/home');
  const { window } = dom;
  const doc = window.document;
  doc.cookie = 'ct0=testct0';
  const tweet = (id, name, text) => ({
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: name, name } } } },
    legacy: { full_text: text, reply_count: 9, in_reply_to_status_id_str: id === '111' ? undefined : '111' },
  });
  const entry = (entryId, result) => ({
    entryId,
    content: { entryType: 'TimelineTimelineItem', itemContent: { tweet_results: { result } } },
  });
  const showMoreModule = (value) => ({
    entryId: 'conversationthread-900',
    content: { entryType: 'TimelineTimelineModule', items: [
      { entryId: 'sm-1', item: { itemContent: { cursorType: 'ShowMore', value } } },
    ] },
  });
  const page = (entries) => ({ data: { threaded_conversation_with_injections_v2: {
    instructions: [{ type: 'TimelineAddEntries', entries }],
  } } });
  const pages = {
    '': page([
      entry('tweet-111', tweet('111', 'alice', 'focal text')),
      entry('conversationthread-222', tweet('222', 'bob', 'reply one')),
      { entryId: 'cursor-bottom-1', content: { cursorType: 'Bottom', value: 'BOTTOM1' } },
      // ShowMore AFTER Bottom: last-wins would pick this; Bottom must win.
      showMoreModule('SHOWMORE1'),
    ]),
    BOTTOM1: page([
      entry('conversationthread-333', tweet('333', 'carol', 'reply two')),
      // Only an itemContent-nested ShowMore cursor on this page.
      showMoreModule('SHOWMORE2'),
    ]),
    SHOWMORE2: page([
      entry('conversationthread-444', tweet('444', 'dan', 'reply three')),
    ]),
  };
  const fetched = [];
  window.fetch = async (url) => {
    const u = String(url);
    fetched.push(u);
    if (u.includes('/i/web/status/')) {
      return { ok: true, status: 200, text: async () =>
        'key:"qid12345{\\"focalTweetId\\":\\"111\\"}",name:"TweetDetail"' };
    }
    if (u.includes('/i/api/graphql/')) {
      const vars = JSON.parse(new URL(u).searchParams.get('variables'));
      return { ok: true, status: 200, json: async () => pages[vars.cursor || ''] };
    }
    throw new Error('unexpected fetch ' + u);
  };
  window.eval(bundle);
  await wait(60);
  doc.querySelector('main div[dir="auto"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(400);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens on twitter.com');
  assert.match(popup.textContent, /reply one/);
  assert.ok(fetched.length >= 2 && fetched.every((u) => u.startsWith('https://twitter.com/')),
    'SSR + GraphQL same-origin: ' + fetched.join(' | '));
  const cursorsUsed = () => fetched
    .filter((u) => u.includes('/i/api/graphql/'))
    .map((u) => JSON.parse(new URL(u).searchParams.get('variables')).cursor || '');
  let more = popup.querySelector('.omx-tp-comments-more');
  assert.ok(more, 'load-more present');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  assert.deepEqual(cursorsUsed(), ['', 'BOTTOM1'], 'Bottom cursor used, not later ShowMore');
  assert.match(popup.textContent, /reply two/);
  more = popup.querySelector('.omx-tp-comments-more');
  assert.ok(more, 'load-more survives on itemContent ShowMore cursor');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  assert.deepEqual(cursorsUsed(), ['', 'BOTTOM1', 'SHOWMORE2'],
    'itemContent-nested ShowMore cursor used when no Bottom');
  assert.match(popup.textContent, /reply three/);
  window.close();
});

test('audit0943 C: download rejects non-http(s) media URLs', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">media post</div>
      <img src="https://pbs.twimg.com/card_img/123.jpg">
      <video src="javascript:alert(1)"></video>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`);
  const { window } = dom;
  const doc = window.document;
  const gmJobs = [];
  const opened = [];
  window.open = (url) => { opened.push(String(url)); return {}; };
  window.GM_download = ({ url, name, onload }) => {
    gmJobs.push(url);
    setTimeout(onload, 0);
    return { abort() {} };
  };
  window.eval(bundle);
  await wait(80);
  doc.querySelector('[data-omx-download]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(300);
  assert.ok(gmJobs.length >= 1 && gmJobs.every((u) => /^https:\/\//.test(u)),
    'only https jobs reach GM_download: ' + gmJobs.join(','));
  assert.deepEqual(opened, [], 'javascript: URL never opened as fallback');
  const toasts = [...doc.querySelectorAll('.omx-toast')].map((el) => el.textContent).join(' | ');
  assert.match(toasts, /不是 http\(s\)/, 'terminal toast explains the skipped media: ' + toasts);
  window.close();
});

test('audit0943 C: zip stored at level 0, blob revoke after 60s', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">two images</div>
      <img src="https://pbs.twimg.com/media/one.jpg">
      <img src="https://pbs.twimg.com/media/two.jpg">
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { download: { enabled: true, images: true, zip: true } });
  const { window } = dom;
  const doc = window.document;
  window.GM_xmlhttpRequest = (d) => {
    if (String(d.url).includes('placeholder.json')) {
      d.onload?.({ status: 200, responseText: JSON.stringify({ TweetDetail: { queryId: 'qid12345' } }) });
    } else {
      // Highly compressible payload: deflate would shrink it and
      // set method 8; level 0 must store (method 0).
      d.onload?.({ status: 200, response: new ArrayBuffer(4096),
        responseHeaders: 'content-type: image/jpeg' });
    }
    return { abort() {} };
  };
  let zipBlob = null;
  window.URL.createObjectURL = (blob) => { zipBlob = blob; return 'blob:mock'; };
  window.URL.revokeObjectURL = () => {};
  const delays = [];
  const realSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => { delays.push(ms); return realSetTimeout(fn, ms, ...args); };
  const downloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push(this.download);
  };
  window.eval(bundle);
  await wait(80);
  doc.querySelector('[data-omx-download]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(300);
  assert.ok(downloads.some((n) => n.endsWith('.zip')), 'zip saved: ' + downloads.join(','));
  assert.ok(zipBlob, 'zip blob captured');
  const bytes = new Uint8Array(await zipBlob.arrayBuffer());
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'PK\x03\x04');
  assert.equal(bytes[8] | (bytes[9] << 8), 0, 'first entry stored (level 0), not deflated');
  assert.ok(delays.includes(60000), 'zip blob revoke delayed 60s');
  window.close();
});

test('audit0943 C: popup entity/media javascript: URLs never become live', async () => {
  const dom = makeDom(`<main>
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a>
      <a href="/alice/status/111"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">click <a href="javascript:alert(1)">evil</a></div>
      <div class="omx-media-frame"><video src="blob:https://x.com/abc" poster="https://pbs.twimg.com/amplify_video_thumb/1/img/x.jpg"></video></div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div>
  </main>`, { popup: { enabled: true, autoExpandShowMore: false } });
  const { window } = dom;
  const doc = window.document;
  doc.cookie = 'ct0=testct0';
  const payload = { data: { threaded_conversation_with_injections_v2: { instructions: [
    { type: 'TimelineAddEntries', entries: [
      { entryId: 'tweet-111', content: { itemContent: { tweet_results: { result: {
        rest_id: '111',
        core: { user_results: { result: { core: { screen_name: 'alice', name: 'Alice' } } } },
        legacy: {
          full_text: 'click evil now',
          reply_count: 1,
          entities: { urls: [{
            url: 'https://t.co/x', expanded_url: 'javascript:alert(1)',
            display_url: 'evil', indices: [6, 10],
          }] },
          extended_entities: { media: [{ type: 'video', video_info: { variants: [
            { content_type: 'video/mp4', bitrate: 100, url: 'javascript:alert(1)' },
          ] } }] },
        },
      } } } } },
      { entryId: 'conversationthread-222', content: { itemContent: { tweet_results: { result: {
        rest_id: '222',
        core: { user_results: { result: { core: { screen_name: 'bob', name: 'Bob',
          }, legacy: { profile_image_url_https: 'data:image/svg+xml,<svg onload=alert(1)>' } } } },
        legacy: { full_text: 'reply', in_reply_to_status_id_str: '111' },
      } } } } },
    ] },
  ] } } };
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) {
      return { ok: true, status: 200, text: async () =>
        'key:"qid12345{\\"focalTweetId\\":\\"111\\"}",name:"TweetDetail"' };
    }
    if (u.includes('/i/api/graphql/')) {
      return { ok: true, status: 200, json: async () => payload };
    }
    throw new Error('unexpected fetch ' + u);
  };
  window.eval(bundle);
  await wait(60);
  doc.querySelector('main div[dir="auto"]')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(400);
  const popup = doc.querySelector('.omx-tweet-popup');
  assert.ok(popup && !popup.hidden, 'popup opens');
  const badAnchors = [...popup.querySelectorAll('a[href]')]
    .filter((a) => !/^https?:\/\//i.test(a.getAttribute('href') || ''));
  // The cloned original anchor is X DOM; rendered rich-text and
  // comment anchors are ours and must be http(s) or href-less.
  const renderedBad = badAnchors.filter((a) =>
    a.closest('.omx-tp-comments') || a.textContent.trim() === 'evil' &&
    !a.closest('main'));
  assert.ok(renderedBad.every((a) => !(a.getAttribute('href') || '').startsWith('javascript:')),
    'no javascript: href rendered: ' + badAnchors.map((a) => a.getAttribute('href')).join(','));
  const evil = [...popup.querySelectorAll('a')].find((a) => a.textContent.trim() === 'evil');
  assert.ok(evil, 'entity text still rendered');
  assert.ok(!(evil.getAttribute('href') || '').startsWith('javascript:'),
    'entity anchor inert, href=' + evil.getAttribute('href'));
  const video = popup.querySelector('video');
  assert.ok(!video || !(video.getAttribute('src') || '').startsWith('javascript:'),
    'media javascript: URL not assigned to video');
  const avatar = popup.querySelector('.omx-tp-comment-avatar');
  assert.ok(!avatar || /^https:\/\//.test(avatar.getAttribute('src') || ''),
    'non-http avatar omitted');
  window.close();
});

test('audit0943 C: promoted scan avoids innerText; observer repair is debounced', async () => {
  const dom = makeDom(`<main><ul>
    <li id="normalC"><div role="article"><article role="none">
      <div data-testid="socialContext"><span>Carol LEAFMARK reposted</span></div>
      <div><span>Author</span><a href="/a/status/7101"><time>1h</time></a><span>LEAFMARK one</span><span>LEAFMARK two</span></div>
      <div dir="auto" class="text-body font-normal">normal body</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>
    <li id="adC"><div role="article"><article role="none">
      <div><span>Author</span><a href="/a/status/7102"><time>1h</time></a><span>广告</span></div>
      <div dir="auto" class="text-body font-normal">buy stuff</div>
      <div role="group"><button class="x-engagement-button">like</button></div>
    </article></div></li>
  </ul></main>`, { filter: { ads: true } });
  const { window } = dom;
  const doc = window.document;
  let leafInnerTextReads = 0;
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() {
      if ((this.textContent || '').includes('LEAFMARK')) leafInnerTextReads++;
      return this.textContent;
    },
    set(v) { this.textContent = v; },
  });
  window.eval(bundle);
  await wait(500);
  assert.ok(!doc.getElementById('normalC').classList.contains('omx-cell-hidden'),
    'normal post visible');
  const adCell = doc.getElementById('adC');
  assert.ok(adCell.classList.contains('omx-cell-hidden'), 'promoted leaf still detected');
  assert.equal(leafInnerTextReads, 0,
    'candidate leaves + non-promoted socialContext never read innerText');
  // Observer maintenance is debounced with the scan flush:
  // a wiped hidden class is repaired after the debounce, not
  // synchronously per mutation batch.
  adCell.classList.remove('omx-cell-hidden');
  doc.body.appendChild(doc.createElement('div'));
  await wait(40);
  assert.ok(!adCell.classList.contains('omx-cell-hidden'),
    'repair not done per-batch (debounced)');
  await wait(600);
  assert.ok(adCell.classList.contains('omx-cell-hidden'),
    'repair lands in debounced flush');
  window.close();
});

test('filter retweets=hide: 已转帖/转帖了/reposted header variants hide, mentions stay', async () => {
  const post = (id, head, body = 'normal body') => `
    <li><div role="article"><article role="none">
      <div>${head}<a href="/author${id}"><span>Author${id}</span></a><a href="/author${id}/status/${id}"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">${body}</div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>`;
  const dom = makeDom(`<main><ul>
    ${post(8101, '<span>Carol 已转帖</span>')}
    ${post(8102, '<span>Dan 转帖了</span>')}
    ${post(8103, '<span>Eve 已轉帖</span>')}
    ${post(8104, '<span>Frank reposted</span>')}
    ${post(8105, '<span>Reposted by Grace</span>')}
    ${post(8106, '<span>Heidi 已转推</span>')}
    <li><div role="article"><article role="none">
      <div data-testid="socialContext"><span>Ivan 已转帖</span></div>
      <div><a href="/author8107"><span>Author8107</span></a><a href="/author8107/status/8107"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal">normal body</div>
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div></li>
    ${post(8108, '<span>每日转帖</span>')}
    ${post(8109, '', '聊聊已转帖和 reposted 这件事')}
  </ul></main>`, { filter: { retweets: 'hide', ads: false, adultSpam: false } });
  const { window } = dom;
  window.eval(bundle);
  await wait(400);
  const items = [...window.document.querySelectorAll('li')];
  const labels = [
    'X 已转帖 header leaf hides',
    'X 转帖了 header leaf hides',
    'X 已轉帖 header leaf hides',
    'X reposted header leaf hides',
    'Reposted by X header leaf hides',
    'X 已转推 header leaf hides',
    'socialContext 已转帖 hides',
  ];
  labels.forEach((label, i) => {
    assert.ok(items[i].classList.contains('omx-cell-hidden'), label);
  });
  assert.ok(!items[7].classList.contains('omx-cell-hidden'),
    'nickname merely ending in 转帖 stays visible');
  assert.ok(!items[8].classList.contains('omx-cell-hidden'),
    'body mention of 已转帖/reposted stays visible');
  window.close();
});
