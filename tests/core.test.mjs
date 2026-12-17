import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clamp, debounce, renderFilename, safeFilename, formatRelativeTime, withMediaName } from './.build/utils.mjs';

test('renderFilename replaces known vars and keeps unknown ones', () => {
  assert.equal(
    renderFilename('{author}_{postId}_{index}', { author: 'alice', postId: '123', index: 2 }),
    'alice_123_2',
  );
  assert.equal(renderFilename('{author}_{missing}', { author: 'bob' }), 'bob_{missing}');
});

test('safeFilename strips path separators and control chars', () => {
  assert.equal(safeFilename('a/b\\c:d*e?f"g<h>i|j'), 'a_b_c_d_e_f_g_h_i_j');
  assert.ok(safeFilename('  spaced  name  ').length > 0);
});

test('clamp keeps values in range', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(99, 0, 10), 10);
});

test('formatRelativeTime handles recent values', () => {
  const now = Date.now();
  assert.equal(formatRelativeTime(now, now), '刚刚');
  assert.equal(formatRelativeTime(now - 5 * 60_000, now), '5 分钟前');
  assert.equal(formatRelativeTime(now - 3 * 3_600_000, now), '3 小时前');
});

test('withMediaName rewrites the size param without breaking the URL', () => {
  globalThis.location = { href: 'https://x.com/home' };
  // URL already has a format param: must not produce two question marks.
  const out = withMediaName('https://pbs.twimg.com/media/abc.jpg?format=jpg&name=small', 'orig');
  assert.ok(!out.includes('?format=jpg?name='), `broken query: ${out}`);
  assert.equal(new URL(out).searchParams.get('name'), 'orig');
  assert.equal(new URL(out).searchParams.get('format'), 'jpg');

  // No query at all.
  const bare = withMediaName('https://pbs.twimg.com/media/abc.jpg', 'orig');
  assert.equal(new URL(bare).searchParams.get('name'), 'orig');
});

test('clamp with degenerate range (min > max) returns the floor, never negative', () => {
  // Layout editor at 390px viewport: minLeftPct=42, ceiling=-19.
  assert.equal(clamp(16, 42, -19), 42);
  assert.equal(clamp(-5, 0, -1), 0);
});

test('debounce max-wait: continuous calls cannot starve the flush', async () => {
  let fired = 0;
  const fn = debounce(() => { fired += 1; }, 40, 90);
  const started = Date.now();
  // Call every 20ms: a plain 40ms debounce would never fire.
  const iv = setInterval(fn, 20);
  await new Promise((r) => setTimeout(r, 200));
  clearInterval(iv);
  assert.ok(fired >= 1, 'flush fired despite continuous calls');
  assert.ok(Date.now() - started >= 90);
  // Trailing call still fires once after the burst ends.
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(fired >= 2, 'trailing flush after burst');
});

test('shouldInspectUrl: tweet endpoints in, DM/settings/upload out', async () => {
  globalThis.localStorage = {
    getItem: () => null, setItem: () => {}, removeItem: () => {},
    clear: () => {}, key: () => null, length: 0,
  };
  const { shouldInspectUrl } = await import('./.build/network.mjs');
  const yes = [
    'https://x.com/i/api/graphql/abc/HomeTimeline?variables=%7B%7D',
    'https://x.com/i/api/graphql/abc/SearchTimeline',
    'https://x.com/i/api/graphql/abc/TweetDetail',
    'https://x.com/i/api/graphql/abc/UserTweets',
    'https://x.com/i/api/2/timeline/home.json',
    'https://x.com/i/api/2/notifications/all.json',
    'https://x.com/i/api/2/search/adaptive.json?q=x',
  ];
  const no = [
    'https://x.com/i/api/graphql/abc/DMInboxTimeline',
    'https://x.com/i/api/graphql/abc/DirectMessageSearch',
    'https://x.com/i/api/1.1/dm/inbox_initial_state.json',
    'https://x.com/i/api/1.1/account/settings.json',
    'https://x.com/i/api/graphql/abc/SettingsScreenQuery',
    'https://upload.twitter.com/i/media/upload.json',
    'https://x.com/i/api/1.1/media/upload.json',
    'https://x.com/i/api/1.1/live_pipeline/events',
    'https://x.com/i/api/2/badge_count/badge_count.json',
    'https://x.com/i/api/1.1/trends/place.json',
  ];
  for (const u of yes) assert.equal(shouldInspectUrl(u), true, u);
  for (const u of no) assert.equal(shouldInspectUrl(u), false, u);
});

test('settingsHarvestNeeded: master switch gates network harvesting', async () => {
  const { settingsHarvestNeeded } = await import('./.build/network.mjs');
  const base = {
    enabled: true,
    posts: { enabled: false },
    filter: { ads: true, adultSpam: false, customBlockWords: [], excludeWords: [] },
  };
  assert.equal(settingsHarvestNeeded(base), true, 'master on + ad filter on');
  assert.equal(
    settingsHarvestNeeded({ ...base, enabled: false }),
    false,
    'master off gates even with filters on',
  );
  assert.equal(
    settingsHarvestNeeded({
      ...base,
      filter: { ads: false, adultSpam: false, customBlockWords: [], excludeWords: [] },
    }),
    false,
    'no network consumer on',
  );
  assert.equal(
    settingsHarvestNeeded({
      ...base,
      posts: { enabled: true },
      filter: { ads: false, adultSpam: false, customBlockWords: [], excludeWords: [] },
    }),
    true,
    'post recording alone needs harvesting',
  );
});

test('page-world network hook: gate off => no clone/read/postMessage', async () => {
  const { hookSource } = await import('./.build/network.mjs');
  let clones = 0;
  const messages = [];
  class FakeXHR {
    constructor() {
      this.listeners = {};
      this.responseText = '{"a":1}';
    }
    open() {}
    addEventListener(kind, fn) {
      this.listeners[kind] = fn;
    }
    send() {
      this.listeners.load?.();
    }
  }
  const fakeWindow = {
    fetch: async () => ({
      clone() {
        clones += 1;
        return { text: async () => '{"a":1}' };
      },
    }),
    XMLHttpRequest: FakeXHR,
    postMessage: (msg) => messages.push(msg),
  };
  const payloads = () => messages.filter((m) => m.kind === 'payload').length;
  const url = 'https://x.com/i/api/graphql/abc/HomeTimeline';
  const tick = () => new Promise((r) => setTimeout(r, 10));

  // Installed with the gate OFF (master switch off at load).
  new Function('window', 'location', hookSource('chan-test', false))(
    fakeWindow,
    { origin: 'https://x.com' },
  );
  assert.equal(fakeWindow.__omxHarvestEnabled, false);
  await fakeWindow.fetch(url);
  await tick();
  assert.equal(clones, 0, 'fetch response not cloned while gated off');
  assert.equal(payloads(), 0, 'nothing postMessaged while gated off');

  let xhrReads = 0;
  const xhr = new fakeWindow.XMLHttpRequest();
  xhr.open('GET', url);
  Object.defineProperty(xhr, 'responseText', {
    configurable: true,
    get() {
      xhrReads += 1;
      return '{"a":1}';
    },
  });
  xhr.send();
  assert.equal(xhrReads, 0, 'XHR responseText not read while gated off');
  assert.equal(payloads(), 0);

  // Master back on: the synced flag re-enables harvesting.
  fakeWindow.__omxHarvestEnabled = true;
  await fakeWindow.fetch(url);
  await tick();
  assert.equal(clones, 1, 'fetch cloned once gate is on');
  assert.equal(payloads(), 1, 'payload postMessaged once gate is on');
  const xhr2 = new fakeWindow.XMLHttpRequest();
  xhr2.open('GET', url);
  xhr2.send();
  assert.equal(payloads(), 2, 'XHR payload postMessaged once gate is on');

  // And off again mid-session.
  fakeWindow.__omxHarvestEnabled = false;
  await fakeWindow.fetch(url);
  await tick();
  assert.equal(clones, 1, 'no further clones after gate off');
  assert.equal(payloads(), 2, 'no further payloads after gate off');
});

// --- 0.9.39 audit subset C: browse-hotkey guard + native-click ---
import { JSDOM } from 'jsdom';
import { createBrowseHotkeyGuard, isNativeInteractiveClick } from './.build/utils.mjs';

function guardDom(bodyHtml) {
  const dom = new JSDOM(`<!doctype html><body>${bodyHtml}</body>`, {
    url: 'https://x.com/home',
  });
  globalThis.document = dom.window.document;
  globalThis.Element = dom.window.Element;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  return dom.window;
}
const key = (target, k, extra = {}) => ({
  key: k, target, altKey: false, ctrlKey: false, metaKey: false,
  shiftKey: false, repeat: false, isComposing: false, ...extra,
});

test('hotkey guard: bare d/s fire, modified/repeat/IME/CapsLock do not', () => {
  const w = guardDom('<main><div id="tl">timeline</div></main>');
  const tl = w.document.getElementById('tl');
  const g = createBrowseHotkeyGuard();
  assert.equal(g.actionFor(key(tl, 'd')), 'download');
  assert.equal(g.actionFor(key(tl, 's')), 'screenshot');
  assert.equal(g.actionFor(key(tl, 'D', { shiftKey: true })), null, 'Shift+D');
  assert.equal(g.actionFor(key(tl, 'D')), null, 'CapsLock D');
  assert.equal(g.actionFor(key(tl, 'd', { ctrlKey: true })), null);
  assert.equal(g.actionFor(key(tl, 's', { altKey: true })), null);
  assert.equal(g.actionFor(key(tl, 'd', { repeat: true })), null);
  assert.equal(g.actionFor(key(tl, 's', { isComposing: true })), null);
  assert.equal(g.actionFor(key(tl, 'x')), null);
});

test('hotkey guard: g-prefix sequence is X\'s, not ours', () => {
  const w = guardDom('<main><div id="tl">timeline</div></main>');
  const tl = w.document.getElementById('tl');
  const g = createBrowseHotkeyGuard();
  assert.equal(g.actionFor(key(tl, 'g')), null);
  assert.equal(g.actionFor(key(tl, 's')), null, 'g+s = X settings, no screenshot');
  assert.equal(g.actionFor(key(tl, 's')), 'screenshot', 'sequence consumed');
  assert.equal(g.actionFor(key(tl, 'g')), null);
  assert.equal(g.actionFor(key(tl, 'd')), null, 'g+d swallowed');
  // A non-d/s second key also ends the sequence.
  assert.equal(g.actionFor(key(tl, 'g')), null);
  assert.equal(g.actionFor(key(tl, 'h')), null);
  assert.equal(g.actionFor(key(tl, 'd')), 'download');
});

test('hotkey guard: compose / dialog / menu / popup contexts block d/s', () => {
  const w = guardDom(`<main>
    <div class="composer"><div data-testid="tweetTextarea_0" contenteditable="true"></div>
    <button id="emoji">emoji</button></div>
    <div id="tl">timeline</div></main>`);
  const doc = w.document;
  const g = createBrowseHotkeyGuard();
  const tl = doc.getElementById('tl');
  assert.equal(g.actionFor(key(doc.querySelector('[data-testid="tweetTextarea_0"]'), 'd')), null, 'typing in composer');
  assert.equal(g.actionFor(key(doc.getElementById('emoji'), 's')), null, 'composer toolbar focus');
  // Visible native menu anywhere blocks, even with focus elsewhere.
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  doc.body.appendChild(menu);
  assert.equal(g.actionFor(key(tl, 'd')), null, 'caret menu open');
  menu.remove();
  const dialog = doc.createElement('div');
  dialog.setAttribute('role', 'dialog');
  doc.body.appendChild(dialog);
  assert.equal(g.actionFor(key(tl, 's')), null, 'compose dialog open');
  dialog.remove();
  const popup = doc.createElement('div');
  popup.className = 'omx-tweet-popup';
  doc.body.appendChild(popup);
  assert.equal(g.actionFor(key(tl, 'd')), null, 'our popup open');
  popup.hidden = true;
  assert.equal(g.actionFor(key(tl, 'd')), 'download', 'popup hidden: fires again');
  // g typed in compose must not arm a sequence for the timeline.
  assert.equal(g.actionFor(key(doc.getElementById('emoji'), 'g')), null);
  assert.equal(g.actionFor(key(tl, 's')), 'screenshot');
});

test('isNativeInteractiveClick: slider/menu/tab/switch/card regions native, body/gap popup', () => {
  const w = guardDom(`<div role="article"><article role="none" id="post">
    <div><a href="/alice"><span>Alice</span></a>
    <a href="/alice/status/111"><time>1h</time></a></div>
    <div data-testid="tweetText" id="body">hello world</div>
    <div class="player"><video></video>
      <div class="seek-track" id="track"><div role="slider" id="thumb"></div></div>
    </div>
    <div role="menu"><div role="menuitem" id="mi">item</div></div>
    <div role="tab" id="tab">tab</div>
    <div role="switch" id="sw"></div>
    <div class="linkcard">
      <img src="https://pbs.twimg.com/card_img/9.jpg">
      <div id="card-title">Card title text</div>
    </div>
    <div class="articlecard">
      <div data-testid="article-cover-image"></div>
      <div id="article-title">Article title</div>
    </div>
    <div role="group" id="bar"><button class="x-engagement-button">like</button><span id="gap"></span></div>
    <button data-omx-skip-capture="1" id="ours">dl</button>
  </article></div>`);
  const doc = w.document;
  const post = doc.getElementById('post');
  const native = (id) => isNativeInteractiveClick(doc.getElementById(id), post);
  assert.equal(native('thumb'), true, 'slider thumb');
  assert.equal(native('track'), true, 'seek track (no role on target)');
  assert.equal(native('mi'), true, 'menuitem');
  assert.equal(native('tab'), true, 'tab');
  assert.equal(native('sw'), true, 'switch');
  assert.equal(native('card-title'), true, 'link-card title region');
  assert.equal(native('article-title'), true, 'article-card region');
  assert.equal(native('ours'), true, 'skip-capture');
  assert.equal(native('body'), false, 'post body opens popup');
  assert.equal(native('gap'), false, 'engagement gap opens popup');
});

// --- 0.9.41 regression audit findings 1/7/8/9: quote scope,
// quote frame, carousel controls, lightbox role=link ---
// dom.ts / mediaFrames.ts / lightbox.ts are bundled on their own
// (scripts/test.mjs only bundles utils/network for this file).
import * as esbuild from 'esbuild';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const quoteScopeModule = (async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omx-quote-scope-'));
  const outfile = join(dir, 'quote-scope.mjs');
  await esbuild.build({
    stdin: {
      contents: [
        "export * from './src/core/dom.ts';",
        "export { isQuoteFrame } from './src/features/mediaFrames.ts';",
        "export { isLightboxFrameClickExcluded } from './src/ui/lightbox.ts';",
      ].join('\n'),
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'ts',
    },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'node20',
    logLevel: 'error',
  });
  return import(outfile);
})();

function quoteDom(inner) {
  const dom = new JSDOM(
    `<!doctype html><body><main>
      <div role="article"><article role="none">
        <div><a href="/alice"><span>Alice</span></a>
        <a href="/alice/status/111"><time>1h</time></a></div>
        ${inner}
        <div role="group" aria-label="1 回复、2 点赞">
          <button class="x-engagement-button">like</button>
        </div>
      </article></div>
    </main></body>`,
    { url: 'https://x.com/home' },
  );
  const { window } = dom;
  globalThis.document = window.document;
  globalThis.Element = window.Element;
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.Node = window.Node;
  globalThis.getComputedStyle = window.getComputedStyle;
  globalThis.location = { href: 'https://x.com/home' };
  return {
    window,
    doc: window.document,
    article: window.document.querySelector('[role="article"]'),
  };
}

const QUOTE_HEAD =
  '<div><a href="/bob"><span>Bob</span></a>' +
  '<a href="/bob/status/222"><time>2h</time></a></div>';
const POST_TEXT = (text) =>
  `<div dir="auto" class="text-body font-normal">${text}</div>`;
const MEDIA_IMG = (name) =>
  `<img src="https://pbs.twimg.com/media/${name}.jpg">`;

test('finding 1: media-only outer post quoting a text post keeps quote scope', async () => {
  const m = await quoteScopeModule;
  const { doc, article } = quoteDom(`
    ${MEDIA_IMG('own')}
    <div role="link" class="quote-card">
      ${QUOTE_HEAD}
      ${POST_TEXT('quoted body')}
      ${MEDIA_IMG('quoted')}
    </div>`);
  const card = doc.querySelector('.quote-card');
  const quotedImg = doc.querySelector('img[src*="quoted"]');
  assert.equal(m.isQuoteCard(article, card), true, 'quote card recognised');
  assert.ok(m.quotedRegionsOf(article).includes(card), 'quote region listed');
  assert.equal(m.mediaScopeOf(article, quotedImg), card, 'quoted media scoped to card');
  assert.equal(m.isOwnPostNode(article, quotedImg), false);
  assert.deepEqual(
    m.postImagesOf(article).map((img) => img.getAttribute('src')),
    ['https://pbs.twimg.com/media/own.jpg'],
    'download/lightbox own images exclude quoted photo',
  );
  assert.equal(m.articleTextOf(article), '', 'outer post has no body of its own');
  assert.match(m.statusLinkOf(article).getAttribute('href'), /\/status\/111$/,
    'own status link, not the quoted one');
});

test('finding 1: outer text + quote text, and bare own body wrapper', async () => {
  const m = await quoteScopeModule;
  const withText = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="quote-card">${QUOTE_HEAD}${POST_TEXT('quoted body')}</div>`);
  assert.equal(
    m.isQuoteCard(withText.article, withText.doc.querySelector('.quote-card')),
    true,
  );
  assert.equal(m.articleTextOf(withText.article), 'outer body');

  // Own clickable body+media wrapper: no quoted-post chrome, the
  // header/engagement sit outside it. Not a quote region.
  const own = quoteDom(`
    <div role="link" class="own-wrap">${POST_TEXT('own body')}${MEDIA_IMG('own')}</div>`);
  const wrap = own.doc.querySelector('.own-wrap');
  assert.equal(m.isQuoteCard(own.article, wrap), false, 'own body wrapper not a quote');
  assert.equal(m.mediaScopeOf(own.article, own.doc.querySelector('img')), own.article);
  assert.equal(m.articleTextOf(own.article), 'own body');
  assert.deepEqual(m.quotedRegionsOf(own.article), []);
});

test('finding 7: pure-media quote frame recognised; time-only / link card not', async () => {
  const m = await quoteScopeModule;
  // Pure-media quote: author/time chrome + media, no body text.
  const pure = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="quote-card">
      ${QUOTE_HEAD}
      <div class="thumb"><div class="frame relative overflow-hidden">${MEDIA_IMG('quoted')}</div></div>
    </div>`);
  const pureCard = pure.doc.querySelector('.quote-card');
  assert.equal(m.isQuoteCard(pure.article, pureCard), true, 'pure-media quote card');
  assert.equal(m.isQuoteFrame(pure.doc.querySelector('.frame')), true,
    'pure-media quote frame (jsdom: no geometry, tag kept)');

  // Nested quoted article: frame scoped via the outer post.
  const nested = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link"><div role="article"><article role="none">
      ${QUOTE_HEAD}${POST_TEXT('quoted body')}
      <div class="frame relative overflow-hidden">${MEDIA_IMG('quoted')}</div>
    </article></div></div>`);
  assert.equal(m.isQuoteFrame(nested.doc.querySelector('.frame')), true,
    'nested-article quote frame');
  // Condensed nested quote: the nested article IS the 216px
  // thumb column inside a 900px quote card. The geometry ratio
  // must be judged against the card, not the thumb column
  // itself, or the tag could never apply.
  const nestedFrame = nested.doc.querySelector('.frame');
  const stubWidth = (el, width) => {
    el.getBoundingClientRect = () => ({ width, height: 100, left: 0, right: width, top: 0, bottom: 100 });
  };
  stubWidth(nested.doc.querySelector('[role="link"]'), 900);
  stubWidth(nested.doc.querySelectorAll('[role="article"]')[1], 216);
  stubWidth(nestedFrame.parentElement, 216);
  assert.equal(m.isQuoteFrame(nestedFrame), true,
    'condensed nested-article quote frame at real geometry');

  // Time-only card: the post's own timestamp wrapper.
  const timeOnly = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="time-card"><a href="/alice/status/111"><time>1h</time></a></div>
    <div class="frame relative overflow-hidden">${MEDIA_IMG('own')}</div>`);
  assert.equal(
    m.isQuoteCard(timeOnly.article, timeOnly.doc.querySelector('.time-card')),
    false,
    'time-only card is own chrome',
  );
  assert.equal(m.isQuoteFrame(timeOnly.doc.querySelector('.frame')), false,
    'own frame beside a time-only card is not a quote frame');

  // Link card: external anchor + card cover + title matching
  // POST_TEXT, no quoted-post chrome.
  const link = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="link-card">
      <a href="https://example.com/story">
        <div class="frame relative overflow-hidden">
          <img src="https://pbs.twimg.com/card_img/9.jpg">
        </div>
        ${POST_TEXT('A link card title')}
      </a>
    </div>`);
  const linkCard = link.doc.querySelector('.link-card');
  assert.equal(m.isQuoteCard(link.article, linkCard), false, 'link card not a quote');
  assert.equal(m.isQuoteFrame(link.doc.querySelector('.frame')), false,
    'link-card cover is not a quote frame');
  assert.equal(m.mediaScopeOf(link.article, link.doc.querySelector('img')), link.article);
});

test('finding 8: carousel arrows need exact label or a real container', async () => {
  const m = await quoteScopeModule;
  const carousel = (buttons) => `
    ${POST_TEXT('multi photo')}
    <div class="shell"><div class="car" style="overflow-x:auto">
      ${MEDIA_IMG('p1')}${MEDIA_IMG('p2')}${MEDIA_IMG('p3')}
    </div>${buttons}</div>`;
  const real = quoteDom(carousel(`
    <button aria-label="上一个">‹</button>
    <button aria-label="下一步">›</button>
    <button aria-label="Next slide please">›</button>`));
  assert.deepEqual(
    m.carouselArrowsOf(real.article).map((a) => a.dir),
    [-1, 1, 1],
    'exact labels, plus prefix label backed by a real container',
  );

  // No carousel: prefix-labelled playlist/card controls and an
  // exact-labelled player control are not carousel arrows.
  const none = quoteDom(`
    ${POST_TEXT('single video')}
    ${MEDIA_IMG('own')}
    <button aria-label="Next video">next</button>
    <button aria-label="Previous episode">prev</button>
    <button aria-label="下一步：设置">next</button>
    <div role="group"><video src="https://video.twimg.com/v.mp4"></video>
      <button aria-label="Next">next</button>
    </div>`);
  assert.deepEqual(m.carouselArrowsOf(none.article), [],
    'no carousel container/slides: prefix and player controls unclaimed');
});

test('finding 8: structural dots exclude player controls and off-frame rows', async () => {
  const m = await quoteScopeModule;
  const mixed = quoteDom(`
    ${POST_TEXT('mixed media')}
    <div class="omx-media-frame">
      <div class="car" style="overflow-x:auto">
        <div role="group" class="player">
          <video src="https://video.twimg.com/v1.mp4"></video>
          <div class="player-controls">
            <button aria-label="静音"></button>
            <button aria-label="全屏"></button>
            <button aria-label="设置"></button>
          </div>
        </div>
        ${MEDIA_IMG('p2')}${MEDIA_IMG('p3')}
      </div>
      <div data-testid="videoPlayer"><div class="vp-controls">
        <button></button><button></button><button></button>
      </div></div>
      <div class="dots"><button></button><button></button><button></button></div>
    </div>`);
  const dots = m.carouselDotsOf(mixed.article);
  assert.deepEqual(dots.map((d) => d.index), [0, 1, 2]);
  assert.ok(
    dots.every((d) => d.el.parentElement.classList.contains('dots')),
    'dot row claimed, player control rows (same size) not',
  );

  // Empty-button row elsewhere in the post column, away from the
  // frame/container shell: not dots even at slide count.
  const offFrame = quoteDom(`
    ${POST_TEXT('multi photo')}
    <div class="shell"><div class="car" style="overflow-x:auto">
      ${MEDIA_IMG('p1')}${MEDIA_IMG('p2')}${MEDIA_IMG('p3')}
    </div></div>
    <div class="card-actions"><button></button><button></button><button></button></div>`);
  assert.deepEqual(m.carouselDotsOf(offFrame.article), [],
    'off-frame empty-button row is not a dot row');

  // Labelled dots still recognised beside the container with no
  // classified frame yet (popup clone before classify).
  const labelled = quoteDom(`
    ${POST_TEXT('multi photo')}
    <div class="shell"><div class="car" style="overflow-x:auto">
      ${MEDIA_IMG('p1')}${MEDIA_IMG('p2')}${MEDIA_IMG('p3')}
    </div>
    <div class="dots">
      <button aria-label="转到第 1 张幻灯片"></button>
      <button aria-label="转到第 2 张幻灯片"></button>
      <button aria-label="转到第 3 张幻灯片"></button>
    </div></div>`);
  assert.deepEqual(
    m.carouselDotsOf(labelled.article).map((d) => d.index),
    [0, 1, 2],
    'labelled dots recognised',
  );
});

test('finding 9: lightbox frame exclusion is quote-scope only', async () => {
  const m = await quoteScopeModule;
  const own = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="own-media">
      <div class="overlay"></div>${MEDIA_IMG('own')}
    </div>
    <button class="plain">x</button>`);
  assert.equal(
    m.isLightboxFrameClickExcluded(own.doc.querySelector('.overlay')),
    false,
    'own media in a role=link shell still opens the lightbox',
  );
  assert.equal(
    m.isLightboxFrameClickExcluded(own.doc.querySelector('img')),
    false,
  );
  assert.equal(
    m.isLightboxFrameClickExcluded(own.doc.querySelector('.plain')),
    true,
    'buttons stay excluded',
  );

  const quoted = quoteDom(`
    ${MEDIA_IMG('own')}
    <div role="link" class="quote-card">
      ${QUOTE_HEAD}${POST_TEXT('quoted body')}
      <div class="overlay"></div>${MEDIA_IMG('quoted')}
    </div>`);
  assert.equal(
    m.isLightboxFrameClickExcluded(quoted.doc.querySelector('.overlay')),
    true,
    'quote-scope role=link overlay excluded (media-only outer post)',
  );
});

// --- 0.9.42 audit P1-1 / P1-2 / P2-5: article link cards,
// thread-nested own media, own status/media wrappers ---
function rawDom(bodyHtml) {
  const dom = new JSDOM(`<!doctype html><body><main>${bodyHtml}</main></body>`, {
    url: 'https://x.com/home',
  });
  const { window } = dom;
  globalThis.document = window.document;
  globalThis.Element = window.Element;
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.Node = window.Node;
  globalThis.getComputedStyle = window.getComputedStyle;
  globalThis.location = { href: 'https://x.com/home' };
  return { window, doc: window.document };
}

test('P1-1: /i/article/ link card with cover+title is not a quote card', async () => {
  const m = await quoteScopeModule;
  // Internal article anchor + card_img cover + title matching
  // POST_TEXT. The /i/article/ anchor is not quote chrome, so
  // the card is no quoted region (quoteTweets=hide, which keys
  // off quotedRegionsOf, must not hide the post) and the cover
  // scopes to the outer post.
  const articleCard = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="article-card">
      <a href="/i/article/1234567890">
        <div class="frame relative overflow-hidden">
          <img src="https://pbs.twimg.com/card_img/9.jpg">
        </div>
        ${POST_TEXT('An article title')}
      </a>
    </div>`);
  const card = articleCard.doc.querySelector('.article-card');
  assert.equal(m.isQuoteCard(articleCard.article, card), false,
    '/i/article/ card is not a quote');
  assert.deepEqual(m.quotedRegionsOf(articleCard.article), [],
    'no quoted region: quoteTweets=hide cannot hide this post');
  assert.equal(
    m.mediaScopeOf(articleCard.article, articleCard.doc.querySelector('img')),
    articleCard.article,
    'article cover scopes to the outer post',
  );
  assert.equal(m.isQuoteFrame(articleCard.doc.querySelector('.frame')), false,
    'article cover is not a quote frame');

  // Same card with a /media/ cover plus avatar/time beside the
  // title: avatar/time alone are not definitive quote identity
  // against a card-level /i/article/ anchor.
  const withChrome = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="article-card">
      <img src="https://pbs.twimg.com/profile_images/1/avatar.jpg">
      <time>3h</time>
      <a href="/i/article/1234567890">
        <div class="frame relative overflow-hidden">${MEDIA_IMG('cover')}</div>
        ${POST_TEXT('An article title')}
      </a>
    </div>`);
  assert.equal(
    m.isQuoteCard(withChrome.article, withChrome.doc.querySelector('.article-card')),
    false,
    'article card with avatar/time still not a quote',
  );
  assert.deepEqual(m.quotedRegionsOf(withChrome.article), []);
  assert.equal(
    m.mediaScopeOf(withChrome.article, withChrome.doc.querySelector('img[src*="cover"]')),
    withChrome.article,
  );
  assert.equal(m.isQuoteFrame(withChrome.doc.querySelector('.frame')), false);

  // External card, same cover+title shape with avatar/time.
  const external = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="link-card">
      <img src="https://pbs.twimg.com/profile_images/1/avatar.jpg">
      <time>3h</time>
      <a href="https://example.com/story">
        <div class="frame relative overflow-hidden">
          <img src="https://pbs.twimg.com/card_img/9.jpg">
        </div>
        ${POST_TEXT('A link card title')}
      </a>
    </div>`);
  assert.equal(
    m.isQuoteCard(external.article, external.doc.querySelector('.link-card')),
    false,
    'external card with cover+title is not a quote',
  );
  assert.deepEqual(m.quotedRegionsOf(external.article), []);
  assert.equal(m.isQuoteFrame(external.doc.querySelector('.frame')), false);
});

test('P1-2: thread-nested own media is not a quote frame; nested quote still is', async () => {
  const m = await quoteScopeModule;
  // Detail/thread shape: the post sits inside an outer
  // ARTICLE_SELECTOR container with no tweet id of its own
  // (thread container holding the focal post and a reply).
  // Its own media frame must not be tagged a quote frame.
  const thread = rawDom(`
    <div role="article" class="thread">
      <div role="article"><article role="none">
        <div><a href="/alice"><span>Alice</span></a>
        <a href="/alice/status/111"><time>1h</time></a></div>
        ${POST_TEXT('focal body')}
        <div class="thumb"><div class="frame relative overflow-hidden">${MEDIA_IMG('own')}</div></div>
      </article></div>
      <div role="article"><article role="none">
        ${QUOTE_HEAD}
        ${POST_TEXT('reply body')}
      </article></div>
    </div>`);
  const threadEl = thread.doc.querySelector('.thread');
  assert.equal(m.tweetIdOf(threadEl), '', 'thread container has no own tweet id');
  const ownFrame = thread.doc.querySelector('.frame');
  assert.equal(m.isQuoteFrame(ownFrame), false,
    'own media inside an id-less thread container is not a quote frame');
  // Even at condensed-thumb geometry the verdict stays own.
  const stubWidth = (el, width) => {
    el.getBoundingClientRect = () => ({ width, height: 100, left: 0, right: width, top: 0, bottom: 100 });
  };
  stubWidth(threadEl, 900);
  stubWidth(ownFrame.parentElement, 216);
  assert.equal(m.isQuoteFrame(ownFrame), false,
    'thread-nested own frame at thumb geometry still not a quote frame');

  // Positive control, card lookup walk: nested quoted article
  // whose frame sits inside its own role="link" media anchor.
  // The geometry denominator must widen past that anchor to the
  // enclosing quote card (900px), not stop at the nested
  // article thumb column (216px).
  const nested = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="quote-card"><div role="article"><article role="none">
      ${QUOTE_HEAD}${POST_TEXT('quoted body')}
      <a role="link" href="/bob/status/222/photo/1">
        <div class="thumb"><div class="frame relative overflow-hidden">${MEDIA_IMG('quoted')}</div></div>
      </a>
    </article></div></div>`);
  const nestedFrame = nested.doc.querySelector('.frame');
  stubWidth(nested.doc.querySelector('.quote-card'), 900);
  stubWidth(nested.doc.querySelectorAll('[role="article"]')[1], 216);
  stubWidth(nestedFrame.parentElement, 216);
  assert.equal(m.isQuoteFrame(nestedFrame), true,
    'condensed nested quote frame behind a media anchor is a quote frame');
});

test('P2-5: own status/media role=link wrapper is not a quote when ownId is unproven', async () => {
  const m = await quoteScopeModule;
  // No status/time link outside the candidate card (ad /
  // compact view / DOM drift), so ownId is empty. A status or
  // media link alone is not author chrome.
  const noTimestampPost = (inner) => rawDom(`
    <div role="article"><article role="none">
      <div><a href="/alice"><span>Alice</span></a></div>
      ${inner}
      <div role="group" aria-label="1 回复、2 点赞">
        <button class="x-engagement-button">like</button>
      </div>
    </article></div>`);

  const mediaLink = noTimestampPost(`
    ${POST_TEXT('outer body')}
    <div role="link" class="own-media">
      <a href="/alice/status/111/photo/1">
        <div class="frame relative overflow-hidden">${MEDIA_IMG('own')}</div>
      </a>
    </div>`);
  const mediaArticle = mediaLink.doc.querySelector('[role="article"]');
  assert.equal(
    m.isQuoteCard(mediaArticle, mediaLink.doc.querySelector('.own-media')),
    false,
    'own media link wrapper is not a quote card',
  );
  assert.deepEqual(m.quotedRegionsOf(mediaArticle), []);
  assert.equal(
    m.mediaScopeOf(mediaArticle, mediaLink.doc.querySelector('img')),
    mediaArticle,
    'own media scopes to the post, not a quote region',
  );
  assert.equal(m.isQuoteFrame(mediaLink.doc.querySelector('.frame')), false);

  const statusLink = noTimestampPost(`
    ${POST_TEXT('outer body')}
    <div role="link" class="own-media">
      <a href="/alice/status/111">${MEDIA_IMG('own')}</a>
    </div>`);
  const statusArticle = statusLink.doc.querySelector('[role="article"]');
  assert.equal(
    m.isQuoteCard(statusArticle, statusLink.doc.querySelector('.own-media')),
    false,
    'own bare status link wrapper is not a quote card',
  );
  assert.deepEqual(m.quotedRegionsOf(statusArticle), []);
  assert.equal(
    m.mediaScopeOf(statusArticle, statusLink.doc.querySelector('img')),
    statusArticle,
  );

  // Text+media own wrapper whose only link is its own status.
  const bodyWrap = noTimestampPost(`
    <div role="link" class="own-wrap">
      ${POST_TEXT('own body')}
      <a href="/alice/status/111"></a>
      ${MEDIA_IMG('own')}
    </div>`);
  const bodyArticle = bodyWrap.doc.querySelector('[role="article"]');
  assert.equal(
    m.isQuoteCard(bodyArticle, bodyWrap.doc.querySelector('.own-wrap')),
    false,
    'own body wrapper with only a status link is not a quote',
  );
  assert.equal(m.articleTextOf(bodyArticle), 'own body');

  // Positive controls: a different status id (ownId proven by
  // the outer timestamp) is quote chrome on its own, and so
  // are avatar/time when ownId is unproven.
  const diffStatus = quoteDom(`
    ${POST_TEXT('outer body')}
    <div role="link" class="quote-card">
      <a href="/bob/status/222">${MEDIA_IMG('quoted')}</a>
    </div>`);
  assert.equal(
    m.isQuoteCard(diffStatus.article, diffStatus.doc.querySelector('.quote-card')),
    true,
    'pure-media card linking a different status is a quote',
  );

  const avatarTime = noTimestampPost(`
    ${POST_TEXT('outer body')}
    <div role="link" class="quote-card">
      <img src="https://pbs.twimg.com/profile_images/2/avatar.jpg">
      <time>2h</time>
      ${MEDIA_IMG('quoted')}
    </div>`);
  assert.equal(
    m.isQuoteCard(
      avatarTime.doc.querySelector('[role="article"]'),
      avatarTime.doc.querySelector('.quote-card'),
    ),
    true,
    'pure-media card with avatar/time is a quote even without ownId',
  );
});

// --- 0.9.43 audit: short-title text guard, new-DOM player
// chrome, legacy quote scope consistency ---

test('audit0943 P1-1/P2-2: content-text guard is structural, not length', async () => {
  const m = await quoteScopeModule;
  const { doc } = rawDom(`
    <div class="short-card overflow-hidden">
      <div data-testid="article-cover-image"><img src="https://pbs.twimg.com/card_img/1.jpg"></div>
      <div>Short title</div>
      <div>Tiny summary.</div>
    </div>
    <div class="player-shell relative overflow-hidden">
      <video src="https://video.twimg.com/v.mp4"></video>
      <div class="absolute controls">
        <span>0:42 / 12:34</span><span>1080p</span><span>1.5x</span>
        <span>字幕</span><span>画质</span><span>倍速</span>
        <span>Settings quality speed captions fullscreen picture in picture</span>
        <span class="sr-only">Video player controls, seek bar, volume slider, more options</span>
        <span aria-hidden="true">hidden chrome text that must not count at all</span>
        <button>静音</button><button>全屏</button>
      </div>
      <div class="absolute badge">ALT</div>
    </div>
    <div class="adbreak-shell relative overflow-hidden">
      <div class="relative overflow-hidden w-full">
        <div data-testid="placementTracking"><div data-testid="videoPlayer">
          <video src="https://video.twimg.com/v3.mp4"></video>
        </div></div>
        <span aria-label="广告">广告</span><span>0:42</span>
      </div>
    </div>
    <div class="caption-shell flex flex-col">
      <video src="https://video.twimg.com/v2.mp4"></video>
      <div>Credit: bob</div>
    </div>`);
  assert.equal(
    m.hasContentTextOutsidePlayer(doc.querySelector('.short-card')),
    true,
    'short title + excerpt (<=60 chars) is content text',
  );
  assert.equal(
    m.hasContentTextOutsidePlayer(doc.querySelector('.player-shell')),
    false,
    'new-DOM player chrome (no testid, overlay/buttons/sr-only) is not content',
  );
  assert.equal(
    m.hasContentTextOutsidePlayer(doc.querySelector('.adbreak-shell')),
    false,
    'ad-break label inside the player shell is player chrome',
  );
  assert.equal(
    m.hasContentTextOutsidePlayer(doc.querySelector('.caption-shell')),
    true,
    'short static caption beside a video is content',
  );
});

test('audit0943 P1-2/P2-3: legacy quote scope excludes translation/community, matches popup', async () => {
  const m = await quoteScopeModule;
  // Translated post: second POST_TEXT is the other language.
  const translated = quoteDom(`
    ${POST_TEXT('translated body')}
    <div><span>翻译自 英语</span><button>显示原文</button></div>
    <div class="orig">${POST_TEXT('original body')}</div>
    ${MEDIA_IMG('own')}`);
  assert.deepEqual(m.quotedRegionsOf(translated.article), [],
    'translated second text block is not a quote region');
  assert.equal(
    m.mediaScopeOf(translated.article, translated.doc.querySelector('img')),
    translated.article,
  );

  // Community note: second POST_TEXT is the note.
  const noted = quoteDom(`
    ${POST_TEXT('outer body')}
    <div class="note"><div>社区笔记</div>${POST_TEXT('note body')}</div>
    ${MEDIA_IMG('own')}`);
  assert.deepEqual(m.quotedRegionsOf(noted.article), [],
    'community-note second text block is not a quote region');

  // True legacy plain-block quote: no role=link, no nested
  // article. Core scope must claim it so download/lightbox/
  // mediaFrames agree with the popup.
  const legacy = quoteDom(`
    ${POST_TEXT('outer body')}
    ${MEDIA_IMG('own')}
    <div class="legacy-quote">
      ${QUOTE_HEAD}
      ${POST_TEXT('quoted body')}
      ${MEDIA_IMG('quoted')}
    </div>`);
  const card = legacy.doc.querySelector('.legacy-quote');
  assert.deepEqual(m.quotedRegionsOf(legacy.article), [card],
    'legacy plain-block quote is a quoted region');
  assert.equal(
    m.mediaScopeOf(legacy.article, legacy.doc.querySelector('img[src*="quoted"]')),
    card,
    'legacy quoted media scopes to the quote (download/lightbox)',
  );
  assert.deepEqual(
    m.postImagesOf(legacy.article).map((img) => img.getAttribute('src')),
    ['https://pbs.twimg.com/media/own.jpg'],
    'own images exclude legacy quoted photo',
  );
  assert.equal(m.articleTextOf(legacy.article), 'outer body');

  // Article card title as second text block: not a quote.
  const articleCard = quoteDom(`
    ${POST_TEXT('outer body')}
    <div class="article-card">
      <a href="/i/article/123">
        <img src="https://pbs.twimg.com/card_img/9.jpg">
        ${POST_TEXT('Short title')}
      </a>
    </div>`);
  assert.deepEqual(m.quotedRegionsOf(articleCard.article), [],
    'article card title block is not a legacy quote');
});
