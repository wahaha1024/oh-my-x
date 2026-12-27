import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clamp, debounce, renderFilename, safeFilename, formatRelativeTime, withMediaName, WheelGesturePager, normalizeWheelDelta, textSignal, shapeClassChanged } from './.build/utils.mjs';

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
  // Poll on a wall-clock deadline instead of a fixed sleep: on a slow
  // CI runner timers stretch arbitrarily, while the property under
  // test is only that the flush eventually fires during the burst.
  const waitFor = async (cond) => {
    const deadline = Date.now() + 15_000;
    while (!cond() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    return cond();
  };
  // Call every 20ms: a plain 40ms debounce would never fire.
  const iv = setInterval(fn, 20);
  try {
    assert.ok(await waitFor(() => fired >= 1), 'flush fired despite continuous calls');
    assert.ok(Date.now() - started >= 90);
    // Guarantee at least one call lands after the max-wait flush
    // before ending the burst. Without this, a slow runner can
    // observe fired===1 and clear the interval before the next tick,
    // leaving no pending trailing call at all — the old flake.
    fn();
  } finally {
    clearInterval(iv);
  }
  // Trailing call still fires once after the burst ends.
  assert.ok(await waitFor(() => fired >= 2), 'trailing flush after burst');
});

test('WheelGesturePager: trackpad momentum burst pages once, next gesture pages again', () => {
  const pager = new WheelGesturePager();
  let t = 1000;
  const pages = [];
  // One swipe: small deltas ramp up, then a >1s decaying
  // momentum tail every 16ms. Old 250ms cooldown paged ~4x.
  const burst = [4, 9, 18, 30, 42, 38, 30, 24, 18, 14, 10, 8, 6, 5, 4, 3, 2, 2, 1, 1];
  for (const d of burst) { const dir = pager.feed(d, t); if (dir) pages.push(dir); t += 16; }
  // Tail continues sparse-but-frequent for another second.
  for (let i = 0; i < 40; i++) { const dir = pager.feed(2, t); if (dir) pages.push(dir); t += 25; }
  assert.deepEqual(pages, [1], 'one swipe = one page despite momentum');
  // Fingers lift, momentum decays: gap releases the lock.
  t += 300;
  assert.equal(pager.feed(25, t), 0, 'below threshold accumulates');
  assert.equal(pager.feed(25, t + 16), 1, 'second gesture pages again');
  // Mouse notch: single large delta pages instantly, and a
  // later notch is a new gesture.
  const mouse = new WheelGesturePager();
  assert.equal(mouse.feed(normalizeWheelDelta(120, 0), 0), 1);
  assert.equal(mouse.feed(normalizeWheelDelta(3, 1), 400), 1, 'line-mode notch pages');
  // Tiny accidental deltas never page; reversal restarts.
  const tiny = new WheelGesturePager();
  assert.equal(tiny.feed(10, 0), 0);
  assert.equal(tiny.feed(-10, 16), 0);
  assert.equal(tiny.feed(-50, 32), -1);
  // Decode jank: event delivery stalls >gap right after paging,
  // then the tail resumes — must not false-unlock.
  const jank = new WheelGesturePager();
  assert.equal(jank.feed(60, 0), 1);
  assert.equal(jank.feed(30, 200), 0, 'gap but <min lock: tail swallowed');
  assert.equal(jank.feed(30, 216), 0);
  // Deliberate reversal >30px unlocks early and pages back.
  const rev = new WheelGesturePager();
  assert.equal(rev.feed(60, 0), 1);
  assert.equal(rev.feed(-20, 50), 0);
  assert.equal(rev.feed(-20, 66), -1, 'reverse accumulation pages back');
  // Tiny tail deltas keep the gesture alive indefinitely.
  const tail = new WheelGesturePager();
  assert.equal(tail.feed(60, 0), 1);
  let tt = 0;
  for (let i = 0; i < 20; i++) { tt += 150; assert.equal(tail.feed(1, tt), 0); }
  assert.equal(tail.feed(60, tt + 150), 0, 'still locked: no gap ever exceeded');
  // Off-axis keepalive is capped: endless vertical scroll over
  // the carousel cannot hold the lock and swallow next swipe.
  const keep = new WheelGesturePager();
  assert.equal(keep.feed(60, 0), 1);
  for (let t2 = 100; t2 <= 3000; t2 += 100) keep.touch(t2);
  assert.equal(keep.feed(60, 3100), 1, 'touch cap releases after momentum window');
  // Rapid intentional mouse notches inside the lock window
  // each page (Claude audit P2-3): pixel-mode 120px notches
  // 80ms apart, and line-mode (discrete) notches likewise.
  const rapid = new WheelGesturePager();
  assert.equal(rapid.feed(120, 0), 1);
  assert.equal(rapid.feed(120, 80), 1, 'second rapid notch pages');
  assert.equal(rapid.feed(120, 160), 1, 'third rapid notch pages');
  assert.equal(rapid.feed(-120, 240), -1, 'rapid reverse notch pages back');
  const lines = new WheelGesturePager();
  assert.equal(lines.feed(normalizeWheelDelta(3, 1), 0, true), 1);
  assert.equal(lines.feed(normalizeWheelDelta(3, 1), 90, true), 1,
    'line-mode notch inside lock pages');
  // Trackpad momentum with large deltas at high frequency is
  // still one page: no >=40ms gap before the large deltas.
  const flick = new WheelGesturePager();
  const flickPages = [];
  let ft = 0;
  for (const d of [30, 90, 110, 95, 80, 60, 40, 25, 15, 8, 4, 2]) {
    const dir = flick.feed(d, ft); if (dir) flickPages.push(dir); ft += 16;
  }
  assert.deepEqual(flickPages, [1], 'fast flick momentum pages once');
  // A large delta <50ms after the previous event (free-spin /
  // resumed tail) does not re-page.
  const spin = new WheelGesturePager();
  assert.equal(spin.feed(120, 0), 1);
  assert.equal(spin.feed(120, 20), 0, 'notch <50ms later swallowed');
  // Coalesced momentum after a jank stall can exceed a notch's
  // ~120px; >200px in pixel mode is not treated as a notch.
  const coalesced = new WheelGesturePager();
  assert.equal(coalesced.feed(60, 0), 1);
  assert.equal(coalesced.feed(260, 120), 0, 'oversized delta not a notch');
});

test('textSignal / shapeClassChanged: signature + class-observer gates', () => {
  assert.equal(textSignal('hello'), textSignal('hello'));
  assert.notEqual(textSignal('hello'), textSignal('hellp'), 'in-place edit flips');
  assert.notEqual(textSignal('显示原文'), textSignal('翻译自 英语'));
  assert.notEqual(textSignal(''), textSignal('x'));
  // Our own tagging never qualifies; state churn neither.
  assert.equal(shapeClassChanged('a b', 'a b omx-media-frame omx-multi-photo'), false);
  assert.equal(shapeClassChanged('hover:bg-x opacity-50', 'hover:bg-y opacity-100'), false);
  assert.equal(shapeClassChanged('aspect-video overflow-hidden', 'aspect-square overflow-hidden'), true);
  assert.equal(shapeClassChanged('w-full', 'w-1/2'), true);
  assert.equal(shapeClassChanged(null, 'flex flex-col'), true);
  assert.equal(shapeClassChanged('flex', 'flex'), false);
  // RNW atomic r-* churn (colour/hover) must not pass the gate.
  assert.equal(shapeClassChanged('r-1a2b3c', 'r-4d5e6f'), false);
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
        "export { isQuoteFrame, classifyMediaFrames, classifyPerf } from './src/features/mediaFrames.ts';",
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

// --- audit batch A: network walk / config migration / store /
// update / header -------------------------------------------------
import { readFile } from 'node:fs/promises';
import { IDBFactory, IDBKeyRange as FakeIDBKeyRange } from 'fake-indexeddb';
import { pathToFileURL } from 'node:url';

const auditABundles = (async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omx-audit-a-'));
  await esbuild.build({
    entryPoints: [
      join(fileURLToPath(new URL('..', import.meta.url)), 'src/core/config.ts'),
      join(fileURLToPath(new URL('..', import.meta.url)), 'src/core/store.ts'),
      join(fileURLToPath(new URL('..', import.meta.url)), 'src/core/update.ts'),
    ],
    outdir: dir,
    format: 'esm',
    bundle: true,
    platform: 'neutral',
    target: 'node20',
    outExtension: { '.js': '.mjs' },
    logLevel: 'error',
  });
  return dir;
})();
let auditACase = 0;
/** Fresh module instance (config/store caches are module state). */
async function freshAuditAModule(name) {
  const dir = await auditABundles;
  auditACase += 1;
  return import(`${pathToFileURL(join(dir, name)).href}?case=${auditACase}`);
}
function stubGmStore(seed) {
  const store = new Map();
  if (seed !== undefined) store.set('ohmyx.settings.v1', structuredClone(seed));
  globalThis.GM_getValue = (k, f) => (store.has(k) ? structuredClone(store.get(k)) : f);
  globalThis.GM_setValue = (k, v) => store.set(k, structuredClone(v));
  delete globalThis.GM_addValueChangeListener;
  globalThis.localStorage = {
    getItem: () => null, setItem: () => {}, removeItem: () => {},
    clear: () => {}, key: () => null, length: 0,
  };
  globalThis.window = { addEventListener: () => {} };
  return store;
}
function clearAuditAGlobals() {
  delete globalThis.GM_getValue;
  delete globalThis.GM_setValue;
  delete globalThis.GM_addValueChangeListener;
  delete globalThis.GM_xmlhttpRequest;
  delete globalThis.GM_info;
  delete globalThis.unsafeWindow;
  delete globalThis.window;
}

test('auditA walkTweets: retweet/quoted inners harvested, promoted ctx rules, cycles/dupes bounded', async () => {
  const { walkTweets, harvestPayload, onTweet } = await import('./.build/network.mjs');
  const tw = (id, extra = {}) => ({
    __typename: 'Tweet', rest_id: id,
    legacy: { id_str: id, full_text: `text ${id}` },
    core: { user_results: { result: { legacy: { screen_name: `u${id}`, name: `U${id}` } } } },
    ...extra,
  });
  // Retweet: outer + original both collected.
  const rt = tw('1', { legacy: { id_str: '1', full_text: 'RT @u2', retweeted_status_result: { result: tw('2') } } });
  const out1 = [];
  walkTweets({ data: [rt] }, out1);
  assert.deepEqual(out1.map((t) => t.rest_id), ['1', '2'], 'retweet original collected');
  // Quote: outer + quoted both collected.
  const qt = tw('3', { quoted_status_result: { result: tw('4') } });
  const out2 = [];
  walkTweets([qt], out2);
  assert.deepEqual(out2.map((t) => t.rest_id), ['3', '4'], 'quoted post collected');
  // Self-quote cycle + same object twice: terminates, once.
  const cyc = tw('5');
  cyc.quoted_status_result = { result: cyc };
  const out3 = [];
  walkTweets([cyc, cyc], out3);
  assert.deepEqual(out3.map((t) => t.rest_id), ['5'], 'cycle/dup object collected once');

  const got = [];
  const off = onTweet((t) => got.push(t));
  try {
    // Promoted outer quoting an organic post: quoted is NOT an ad.
    harvestPayload([{ entryId: 'promoted-9', content: tw('9', { quoted_status_result: { result: tw('10') } }) }]);
    assert.equal(got.find((t) => t.id === '9').isPromoted, true, 'promoted outer marked');
    assert.equal(got.find((t) => t.id === '10').isPromoted, false, 'quoted inner not promoted');
    got.length = 0;
    // Promoted retweet: the original is the ad content.
    harvestPayload([{ entryId: 'promoted-11', content: tw('11', {
      legacy: { id_str: '11', full_text: 'RT', retweeted_status_result: { result: tw('12') } },
    }) }]);
    assert.equal(got.find((t) => t.id === '12').isPromoted, true, 'retweet original inherits promoted');
    got.length = 0;
    // Same id organic + promoted in one payload: emitted once, promoted wins.
    harvestPayload([tw('13'), { entryId: 'promoted-13', content: tw('13') }]);
    assert.equal(got.filter((t) => t.id === '13').length, 1, 'id deduped per payload');
    assert.equal(got[0].isPromoted, true, 'promoted occurrence not masked');
    got.length = 0;
    // Richer duplicate occurrence fills empty text/author (records
    // author-only rows); article title/preview is record text.
    const shell = tw('14', { legacy: { id_str: '14', full_text: '' }, core: undefined });
    harvestPayload([shell, tw('14')]);
    assert.equal(got.find((t) => t.id === '14').text, 'text 14');
    assert.equal(got.find((t) => t.id === '14').author, 'U14');
    got.length = 0;
    harvestPayload([tw('15', { legacy: { id_str: '15', full_text: '' },
      article: { article_results: { result: { title: '标题', preview_text: '摘要' } } } })]);
    assert.equal(got[0].text, '标题\n摘要');
  } finally {
    off();
  }
});

test('auditA installDirectHooks: fetch(Request-like) duck-typed, not instanceof', async () => {
  const { installDirectHooks, onTweet } = await import('./.build/network.mjs');
  const payload = JSON.stringify([{
    __typename: 'Tweet', rest_id: '21',
    legacy: { id_str: '21', full_text: 'hi' },
    core: { user_results: { result: { legacy: { screen_name: 'u21', name: 'U21' } } } },
  }]);
  class FakeXHR { open() {} send() {} addEventListener() {} }
  const win = {
    fetch: async () => ({ clone: () => ({ text: async () => payload }) }),
    XMLHttpRequest: FakeXHR,
  };
  globalThis.unsafeWindow = win;
  const got = [];
  const off = onTweet((t) => got.push(t));
  try {
    assert.equal(installDirectHooks('chan-audit-a'), true);
    // Page-world Request: not an instance of this realm's Request.
    await win.fetch({ url: 'https://x.com/i/api/graphql/abc/HomeTimeline' });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(got.map((t) => t.id), ['21'], 'Request-like input harvested');
    await win.fetch(new URL('https://x.com/i/api/graphql/abc/HomeTimeline'));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(got.length, 2, 'URL input harvested');
    await win.fetch({ url: 'https://x.com/i/api/graphql/abc/DMInboxTimeline' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(got.length, 2, 'DM operation still skipped');
  } finally {
    off();
    clearAuditAGlobals();
  }
});

test('auditA config: opt-in migration persists, re-enable survives reload', async () => {
  const store = stubGmStore({ posts: { enabled: true } });
  try {
    const cfg = await freshAuditAModule('config.mjs');
    const s = cfg.getSettings();
    assert.equal(s.posts.enabled, false, 'pre-opt-in stored true forced off once');
    assert.equal(s.posts.optInMigrated, true);
    assert.equal(store.get('ohmyx.settings.v1').posts.optInMigrated, true,
      'marker persisted immediately, not on next save');
    cfg.patchSection('posts', { enabled: true });
    assert.equal(store.get('ohmyx.settings.v1').posts.enabled, true);
    assert.equal(store.get('ohmyx.settings.v1').posts.optInMigrated, true,
      're-enable save keeps marker (sync re-read must not revert it)');
    const cfg2 = await freshAuditAModule('config.mjs');
    assert.equal(cfg2.getSettings().posts.enabled, true, 're-enabled recording survives reload');
  } finally {
    clearAuditAGlobals();
  }
});

test('auditA config: px->pct migration persists and survives unrelated patch', async () => {
  const store = stubGmStore({
    layout: { leftWidth: 200, centerWidth: 800, rightWidth: 200 },
    reading: { contentWidth: 700 },
  });
  try {
    const cfg = await freshAuditAModule('config.mjs');
    const s = cfg.getSettings();
    assert.deepEqual(
      [s.layout.leftPct, s.layout.centerPct, s.layout.rightPct], [17, 67, 16],
      'px widths converted by proportion');
    const persisted = store.get('ohmyx.settings.v1');
    assert.equal(persisted.layout.leftPct, 17, 'converted pct persisted immediately');
    assert.equal(persisted.layout.leftWidth, undefined, 'px fields dropped');
    cfg.updateSettings({ hotkeys: true });
    const after = store.get('ohmyx.settings.v1');
    assert.deepEqual(
      [after.layout.leftPct, after.layout.centerPct, after.layout.rightPct], [17, 67, 16],
      'unrelated patch does not resurrect default 16/68/16');
    assert.equal(after.hotkeys, true);
  } finally {
    clearAuditAGlobals();
  }
});

test('auditA config: theme vs reading.theme enums are path-split', async () => {
  stubGmStore({ theme: 'paper', reading: { theme: 'dark' } });
  try {
    const cfg = await freshAuditAModule('config.mjs');
    const s = cfg.getSettings();
    assert.equal(s.theme, 'auto', "reading vocabulary rejected for top-level theme");
    assert.equal(s.reading.theme, 'follow', "top-level vocabulary rejected for reading.theme (not 'auto')");
    cfg.updateSettings({ theme: 'oled' });
    assert.equal(cfg.getSettings().theme, 'auto');
    cfg.patchSection('reading', { theme: 'light' });
    assert.equal(cfg.getSettings().reading.theme, 'follow');
    cfg.updateSettings({ theme: 'dark' });
    cfg.patchSection('reading', { theme: 'paper' });
    assert.equal(cfg.getSettings().theme, 'dark', 'valid top-level theme kept');
    assert.equal(cfg.getSettings().reading.theme, 'paper', 'valid reading theme kept');
  } finally {
    clearAuditAGlobals();
  }
});

test('auditA config: localStorage plant ignored with GM present; storage sync only without GM listener', async () => {
  const store = stubGmStore(undefined);
  const planted = JSON.stringify({ customJs: { enabled: true, code: 'evil()' } });
  globalThis.localStorage = {
    getItem: () => planted, setItem: () => {}, removeItem: () => {},
    clear: () => {}, key: () => null, length: 1,
  };
  const listeners = [];
  globalThis.window = { addEventListener: (kind) => listeners.push(kind) };
  try {
    const cfg = await freshAuditAModule('config.mjs');
    assert.equal(cfg.getSettings().customJs.enabled, false,
      'page-planted localStorage settings not adopted when GM storage exists');
    assert.ok(listeners.includes('storage'), 'storage sync registered without GM listener');
    // With the GM listener available, the forgeable storage
    // event route must not be registered at all.
    globalThis.GM_addValueChangeListener = () => 1;
    listeners.length = 0;
    const cfg2 = await freshAuditAModule('config.mjs');
    cfg2.getSettings();
    assert.ok(!listeners.includes('storage'), 'no storage listener when GM listener exists');
    void store;
  } finally {
    clearAuditAGlobals();
  }
});

test('auditA config: import guards, customJs forced off, markers set; stale tab sync', async () => {
  const store = stubGmStore({ layout: { imageScale: 0.9 }, customJs: { enabled: true } });
  try {
    const cfg = await freshAuditAModule('config.mjs');
    cfg.getSettings();
    assert.throws(() => cfg.importSettings(JSON.stringify({ version: 1, posts: [] })));
    assert.equal(cfg.getSettings().layout.imageScale, 0.9, 'wrong file must not wipe');
    cfg.importSettings(JSON.stringify({
      version: 1,
      settings: {
        theme: 'dark',
        posts: { enabled: true, optInMigrated: false },
        customJs: { enabled: true, url: 'https://raw.githubusercontent.com/x/y.js', code: 'evil()' },
      },
    }));
    const s = cfg.getSettings();
    assert.equal(s.theme, 'dark');
    assert.equal(s.layout.imageScale, 0.9, 'partial import keeps current');
    assert.equal(s.customJs.enabled, false, 'import never leaves customJs enabled');
    assert.equal(s.customJs.url, 'https://raw.githubusercontent.com/x/y.js', 'url kept for review');
    assert.equal(s.posts.optInMigrated, true, 'import does not re-arm opt-in force-off');
    assert.equal(s.posts.enabled, true);
    // Stale tab: B saves, A's patch must not resurrect A's cache.
    const a = await freshAuditAModule('config.mjs');
    const b = await freshAuditAModule('config.mjs');
    a.getSettings(); b.getSettings();
    b.patchSection('filter', { ads: false });
    a.updateSettings({ hotkeys: true });
    const saved = store.get('ohmyx.settings.v1');
    assert.equal(saved.filter.ads, false, 'ads-off survives stale tab save');
    assert.equal(saved.hotkeys, true);
  } finally {
    clearAuditAGlobals();
  }
});

test('auditA store: trim/autoClean single-cursor semantics keep marked posts', async () => {
  globalThis.indexedDB = new IDBFactory();
  globalThis.IDBKeyRange = FakeIDBKeyRange;
  const store = await freshAuditAModule('store.mjs');
  const now = Date.now();
  const rec = (id, capturedAt, extra = {}) => ({
    id, author: 'a', handle: 'a', text: id, createdAt: capturedAt, capturedAt,
    source: 'test', url: `https://x.com/i/status/${id}`, media: [],
    favorite: false, pinned: false, note: '', quickGone: false, readLater: false, ...extra,
  });
  for (let i = 1; i <= 10; i += 1) {
    await store.putPost(rec(String(i), now - (11 - i) * 1000, i === 1 ? { pinned: true } : i === 2 ? { favorite: true } : {}));
  }
  await store.trimPosts(6);
  let ids = (await store.getAllPosts()).map((p) => p.id).sort((x, y) => x - y);
  assert.deepEqual(ids, ['1', '2', '7', '8', '9', '10'],
    'trim deletes oldest removable, keeps pinned/favorite, reaches cap');
  // autoClean: old removable goes, old marked stays, recent stays.
  await store.putPost(rec('old-note', now - 90 * 86_400_000, { note: 'keep' }));
  await store.putPost(rec('old-later', now - 90 * 86_400_000, { readLater: true }));
  await store.putPost(rec('old-plain', now - 90 * 86_400_000));
  await store.autoClean(30);
  ids = (await store.getAllPosts()).map((p) => p.id);
  assert.ok(!ids.includes('old-plain'), 'old removable cleaned');
  assert.ok(ids.includes('old-note') && ids.includes('old-later'), 'old marked kept');
  assert.ok(ids.includes('10'), 'recent kept');
  await store.autoClean(0);
  assert.ok((await store.getAllPosts()).length > 0, 'autoClean(0) is a no-op');
});

test('auditA store: downloads ledger capped with batch trim', async () => {
  globalThis.indexedDB = new IDBFactory();
  globalThis.IDBKeyRange = FakeIDBKeyRange;
  const store = await freshAuditAModule('store.mjs');
  await store.recordDownload('https://pbs.twimg.com/media/seed.jpg', '1', 'seed.jpg');
  // Seed to the cap directly in one raw transaction.
  const db = await new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open('oh-my-x', 2);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise((resolve, reject) => {
    const t = db.transaction('downloads', 'readwrite');
    const os = t.objectStore('downloads');
    for (let i = 0; i < store.DOWNLOADS_CAP; i += 1) {
      os.put({ url: `https://pbs.twimg.com/media/${i}.jpg`, postId: '1', name: `${i}.jpg`, at: i });
    }
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  db.close();
  await store.recordDownload('https://pbs.twimg.com/media/newest.jpg', '2', 'newest.jpg');
  assert.equal(await store.isDownloaded('https://pbs.twimg.com/media/newest.jpg'), true);
  assert.equal(await store.isDownloaded('https://pbs.twimg.com/media/0.jpg'), false,
    'oldest rows trimmed past the cap');
  const count = await new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open('oh-my-x', 2);
    req.onsuccess = () => {
      const c = req.result.transaction('downloads').objectStore('downloads').count();
      c.onsuccess = () => { req.result.close(); resolve(c.result); };
      c.onerror = () => reject(c.error);
    };
    req.onerror = () => reject(req.error);
  });
  assert.ok(count <= store.DOWNLOADS_CAP, `ledger capped (${count} <= ${store.DOWNLOADS_CAP})`);
  assert.equal(await store.isDownloaded('https://pbs.twimg.com/media/nope.jpg'), false);
});

test('auditA update: prerelease compare + onabort unlocks checking', async () => {
  const upd = await freshAuditAModule('update.mjs');
  const cmp = upd.compareVersions;
  assert.ok(cmp('0.9.44', '0.9.44-beta') > 0, 'release outranks its prerelease');
  assert.ok(cmp('0.9.44-beta', '0.9.44') < 0);
  assert.ok(cmp('0.9.44-beta', '0.9.43') > 0, 'prerelease of next still newer');
  assert.ok(cmp('1.0.0-alpha', '1.0.0-alpha.1') < 0, 'shorter prerelease is older');
  assert.ok(cmp('1.0.0-alpha.1', '1.0.0-alpha.beta') < 0, 'numeric < alphanumeric');
  assert.ok(cmp('1.0.0-beta.2', '1.0.0-beta.11') < 0, 'numeric identifiers numerically');
  assert.equal(cmp('1.0.0+build5', '1.0.0'), 0, 'build metadata ignored');
  assert.equal(cmp('0.9.43', '0.9.43'), 0);
  assert.ok(cmp('0.10.0', '0.9.9') > 0);

  let calls = 0;
  let details = null;
  globalThis.GM_info = { script: { version: '0.9.43' } };
  globalThis.GM_xmlhttpRequest = (d) => { calls += 1; details = d; return { abort() {} }; };
  const opened = [];
  globalThis.window = { open: (u) => opened.push(u) };
  const notes = [];
  try {
    upd.checkForUpdate((m) => notes.push(m));
    upd.checkForUpdate((m) => notes.push(m));
    assert.equal(calls, 1, 'reentry blocked while checking');
    assert.equal(typeof details.onabort, 'function', 'onabort handler registered');
    details.onabort();
    assert.match(notes.at(-1), /取消/, 'abort reported');
    assert.equal(opened.length, 0, 'abort does not open update page');
    upd.checkForUpdate((m) => notes.push(m));
    assert.equal(calls, 2, 'checking unlocked after abort');
    details.onload({ status: 200, responseText: '// @version      0.9.44-beta\n' });
    assert.match(notes.at(-1), /发现新版本 v0\.9\.44-beta/, 'prerelease newer than current release');
    assert.equal(opened.length, 1);
  } finally {
    clearAuditAGlobals();
  }
});

test('auditA header: connect hosts cover download/update, unused GM_deleteValue grant removed', async () => {
  const header = await readFile(new URL('../scripts/userscript-header.txt', import.meta.url), 'utf8');
  for (const host of ['twimg.com', 'video.twimg.com', 'pbs.twimg.com', 'x.com', 'twitter.com', 'ton.twitter.com', 'raw.githubusercontent.com']) {
    assert.ok(header.includes(`// @connect      ${host}\n`), `@connect ${host}`);
  }
  assert.ok(!header.includes('GM_deleteValue'), 'unused grant removed');
});

// --- Scroll jank: processed-article signature skip ---
const PERF_MEDIA = (name) => `
  <div class="flex flex-col">
    <div class="frame relative overflow-hidden">
      <img src="https://pbs.twimg.com/media/${name}.jpg">
    </div>
  </div>`;

test('classify signature: unchanged article skipped, wipe/change reclassifies', async () => {
  const m = await quoteScopeModule;
  globalThis.innerWidth = 1600;
  globalThis.innerHeight = 900;
  const { doc, article } = quoteDom(POST_TEXT('body') + PERF_MEDIA('perfskip1'));
  const img = doc.querySelector('img');
  Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: 400, configurable: true });

  const before = { ...m.classifyPerf };
  m.classifyMediaFrames(new Set([article]));
  const frame = doc.querySelector('.omx-media-frame');
  assert.ok(frame, 'frame tagged on first pass');
  assert.equal(frame.style.getPropertyValue('--omx-frame-ratio-num'), '2');
  assert.equal(m.classifyPerf.skipped, before.skipped, 'first pass not skipped');

  // Unchanged: skipped whole, zero verdict work.
  const mid = { ...m.classifyPerf };
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, mid.skipped + 1, 'unchanged article skipped');
  assert.equal(m.classifyPerf.ratioVerdicts, mid.ratioVerdicts, 'no ratio verdict on skip');
  assert.equal(m.classifyPerf.fitVerdicts, mid.fitVerdicts, 'no fit verdict on skip');

  // React wiping our tag reclassifies even with identical inputs.
  frame.classList.remove('omx-media-frame');
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, mid.skipped + 1, 'wiped tag not skipped');
  assert.ok(doc.querySelector('.omx-media-frame'), 'frame tag restored');

  // Real media change (recycle to another post/media) reclassifies
  // and the ratio verdict follows the new intrinsic size.
  img.src = 'https://pbs.twimg.com/media/perfskip2.jpg';
  Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: 800, configurable: true });
  const skippedBeforeChange = m.classifyPerf.skipped;
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, skippedBeforeChange, 'changed media not skipped');
  assert.equal(
    doc.querySelector('.omx-media-frame').style.getPropertyValue('--omx-frame-ratio-num'),
    '0.5',
    'ratio follows recycled media',
  );

  // Force (resize/settings) always classifies.
  const skippedBeforeForce = m.classifyPerf.skipped;
  m.classifyMediaFrames(new Set([article]), { force: true });
  assert.equal(m.classifyPerf.skipped, skippedBeforeForce, 'force bypasses signature');
});

test('classify signature: in-place text/chrome swap reclassifies (P2-2)', async () => {
  const m = await quoteScopeModule;
  globalThis.innerWidth = 1600;
  globalThis.innerHeight = 900;
  // Two body blocks (legacy-quote candidate) + a chrome leaf
  // whose text X can swap in place with no element churn.
  const { doc, article } = quoteDom(
    POST_TEXT('outer body') +
    `<div class="legacy-block">${POST_TEXT('second body')}<span class="chrome-leaf"></span></div>` +
    PERF_MEDIA('textsig1'),
  );
  const img = doc.querySelector('img');
  Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: 400, configurable: true });
  m.classifyMediaFrames(new Set([article]));
  let skipped = m.classifyPerf.skipped;
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, skipped + 1, 'unchanged skipped');

  // Translation chrome appears in the existing leaf: signature
  // must flip (legacy verdict would change), not skip.
  doc.querySelector('.chrome-leaf').textContent = '翻译自 英语';
  skipped = m.classifyPerf.skipped;
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, skipped, 'chrome text swap not skipped');

  // Body text edited in place likewise.
  skipped = m.classifyPerf.skipped;
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, skipped + 1, 'settled again skipped');
  doc.querySelectorAll('.text-body')[1].textContent = 'second body edited';
  skipped = m.classifyPerf.skipped;
  m.classifyMediaFrames(new Set([article]));
  assert.equal(m.classifyPerf.skipped, skipped, 'body text edit not skipped');
});

test('scrollCarousel: snap-align center slides page repeatedly (phaseBA5)', async () => {
  const m = await quoteScopeModule;
  const slide = (n) =>
    `<div class="slide" style="scroll-snap-align:center"><img src="https://pbs.twimg.com/media/snap${n}.jpg"></div>`;
  const { doc, article } = quoteDom(
    POST_TEXT('carousel') +
    `<div class="cont" style="overflow-x:auto;scroll-snap-type:x mandatory">${slide(1)}${slide(2)}${slide(3)}</div>`,
  );
  const cont = doc.querySelector('.cont');
  Object.defineProperty(cont, 'clientWidth', { value: 579, configurable: true });
  Object.defineProperty(cont, 'scrollWidth', { value: 1200, configurable: true });
  cont.getBoundingClientRect = () => ({ left: 0, width: 579, height: 400, right: 579, top: 0, bottom: 400 });
  // Slide content lefts 13/311/608, width 292 (real-X quote
  // carousel geometry): centre-snap landings are
  // left - (579-292)/2 = -130/168/465, clamped to 0/168/465.
  const lefts = [13, 311, 608];
  doc.querySelectorAll('img').forEach((img, i) => {
    img.getBoundingClientRect = () => ({
      left: lefts[i] - cont.scrollLeft, width: 292, height: 400,
      right: lefts[i] - cont.scrollLeft + 292, top: 0, bottom: 400,
    });
  });
  cont.scrollLeft = 0;
  assert.equal(m.scrollCarousel(article, 1), true);
  assert.equal(Math.round(cont.scrollLeft), 168, 'first page lands at centre snap');
  assert.equal(m.scrollCarousel(article, 1), true);
  assert.equal(Math.round(cont.scrollLeft), 465, 'second page advances (not stuck)');
  assert.equal(m.scrollCarousel(article, -1), true);
  assert.equal(Math.round(cont.scrollLeft), 168, 'page back');
});

test('classify ratio cache: known media ratio reused before load', async () => {
  const m = await quoteScopeModule;
  globalThis.innerWidth = 1600;
  globalThis.innerHeight = 900;
  // First render measures the media (natural size present).
  const first = quoteDom(POST_TEXT('body') + PERF_MEDIA('perfcache1'));
  const img1 = first.doc.querySelector('img');
  Object.defineProperty(img1, 'naturalWidth', { value: 1200, configurable: true });
  Object.defineProperty(img1, 'naturalHeight', { value: 400, configurable: true });
  m.classifyMediaFrames(new Set([first.article]));
  assert.equal(
    first.doc.querySelector('.omx-media-frame').style.getPropertyValue('--omx-frame-ratio-num'),
    '3',
  );
  // Fresh element, same media id, not loaded yet (natural 0): the
  // bounded cache supplies the ratio instead of leaving the frame
  // unsynced until load.
  const second = quoteDom(POST_TEXT('body') + PERF_MEDIA('perfcache1'));
  m.classifyMediaFrames(new Set([second.article]));
  assert.equal(
    second.doc.querySelector('.omx-media-frame').style.getPropertyValue('--omx-frame-ratio-num'),
    '3',
    'cached ratio applied pre-load',
  );
});
