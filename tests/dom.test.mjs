import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { indexedDB } from 'fake-indexeddb';

const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');

function makeDom(bodyHtml, seedSettings) {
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
  assert.match(hideLeft.css, /grid-template-columns: minmax\(0, 1fr\) 16% !important/);
  assert.match(hideLeft.css, /\[data-omx-layout-inner\]:has\(> aside\) \{[^}]*grid-column: 1 !important/);
  assert.match(hideLeft.css, /> main \{[^}]*grid-column: 1 !important/);
  assert.match(hideLeft.css, /> aside \{[^}]*grid-column: 2 !important/);

  // hideLeft + centre fill off: exact centre/right percentages with
  // slack placed by align, inner still column 1.
  const noFill = await layoutCssFor({ hideLeft: true, centerFill: false });
  assert.match(noFill.css, /grid-template-columns: 68% 16% !important/);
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
  await new Promise((r) => setTimeout(r, 60));
  const doc = window.document;
  doc.querySelector('[data-omx-download]')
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
  await wait(60);
  assert.ok(window.document.querySelector('[data-omx-download]'), 'image post gets download button');
  assert.ok(window.document.querySelector('[data-omx-more]'));
});

test('read-later toggles add/remove with distinct toasts', async () => {
  const dom = makeDom(postFixture());
  const { window } = dom;
  window.eval(bundle);
  await wait(60);
  const doc = window.document;
  clickOverflowItem(window, '稍后读');
  await wait(80);
  assert.match(doc.querySelector('.omx-toast')?.textContent || '', /已加入稍后读/);
  // Reopen the menu: the item reflects the active state.
  const more = doc.querySelector('[data-omx-more]');
  more.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(30);
  const item = [...doc.querySelectorAll('.omx-inline-menu-item')]
    .find((el) => el.textContent.includes('稍后读'));
  assert.equal(item.dataset.active, 'true');
  item.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(80);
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
  // Eye-care off: no tint overlay; badge defaults to the right-edge
  // stack above back-to-top; toast clears badge/back-to-top/chat.
  assert.equal(doc.getElementById('omx-eye-care-overlay'), null);
  assert.equal(doc.getElementById('omx-root').style.bottom, '222px');
  const baseCss = [...doc.querySelectorAll('style')].map((el) => el.textContent).join('\n');
  assert.match(baseCss, /\.omx-toast \{[^}]*bottom: 282px/);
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
  await wait(60);
  const doc = window.document;
  assert.ok(doc.getElementById('omx-root'), 'panel mounts despite malformed settings');
  assert.ok(doc.querySelector('[data-omx-copytext]'), 'inline buttons injected');
  const stored = window.__gmStore.get('ohmyx.settings.v1');
  assert.equal(typeof stored, 'object');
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
  // Simulate X recycling the node for a normal post.
  li.querySelector('span:last-child')?.remove();
  li.querySelector('a[href="/ibkr/status/301"]').setAttribute('href', '/alice/status/999');
  const label = [...li.querySelectorAll('span')].find((s) => s.textContent === '广告');
  label?.remove();
  li.appendChild(doc.createElement('div'));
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

test('big5: settings import rejects wrong file, partial import keeps current', async () => {
  // window.__omx is exposed only while custom JS is enabled (v0.9.32).
  const dom = makeDom(undefined, { layout: { imageScale: 0.9 }, customJs: { enabled: true } });
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 100));
  assert.throws(() => window.__omx.importSettings(JSON.stringify({ version: 1, posts: [] })));
  assert.equal(window.__omx.getSettings().layout.imageScale, 0.9, 'wrong file must not wipe');
  window.__omx.importSettings(JSON.stringify({ version: 1, settings: { theme: 'dark' } }));
  assert.equal(window.__omx.getSettings().theme, 'dark');
  assert.equal(window.__omx.getSettings().layout.imageScale, 0.9, 'partial import keeps current');
});

test('big5: stale tab patch does not resurrect other tab settings', async () => {
  const shared = new Map([['ohmyx.settings.v1', { customJs: { enabled: true } }]]);
  const mk = () => {
    const dom = makeDom();
    dom.window.GM_getValue = (k, f) => (shared.has(k) ? structuredClone(shared.get(k)) : f);
    dom.window.GM_setValue = (k, v) => shared.set(k, structuredClone(v));
    dom.window.eval(bundle);
    return dom.window;
  };
  const a = mk(); const b = mk();
  await new Promise((r) => setTimeout(r, 100));
  b.__omx.patchSection('filter', { ads: false });
  a.__omx.updateSettings({ hotkeys: true });
  assert.equal(shared.get('ohmyx.settings.v1').filter.ads, false, 'ads-off survives stale tab save');
  assert.equal(shared.get('ohmyx.settings.v1').hotkeys, true);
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
