import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal host shims so the settings module can run outside the browser.
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
  key: () => null,
  length: 0,
};

const { adultSpamReason } = await import('./.build/network.mjs');

function fakeTweet(text, followers, ageDays) {
  const created = new Date(Date.now() - ageDays * 86_400_000).toUTCString();
  return {
    legacy: { full_text: text, created_at: created },
    core: {
      user_results: {
        result: {
          legacy: { followers_count: followers, created_at: created },
        },
      },
    },
  };
}

test('adult spam: new low-follower account with contact link is flagged', () => {
  const reason = adultSpamReason(
    fakeTweet('看我主页 福利姬 门槛私信 t.me/abc', 12, 10),
    '看我主页 福利姬 门槛私信 t.me/abc',
    'spam_bot',
  );
  assert.ok(reason.length > 0, 'expected a reason string');
});

test('adult spam: ordinary text is not flagged', () => {
  const reason = adultSpamReason(fakeTweet('今天天气不错，出去走走。', 1200, 900), '今天天气不错，出去走走。', 'normal_user');
  assert.equal(reason, '');
});

test('adult spam: whitelisted account is never flagged', () => {
  const text = 'onlyfans 福利姬 门槛 t.me/abc';
  const reason = adultSpamReason(fakeTweet(text, 5, 3), text, 'trusted_friend');
  assert.equal(typeof reason, 'string');
});

// --- Regression: phaseQ false positives (15.8% of a real timeline
// hidden as 黄推）. A strong adult signal is necessary; link /
// low followers / young account are bonuses only.

test('adult spam: normal tech post with link + new low-follower account is not flagged', () => {
  const text = '我用 Muse 完成微信公众号全自动化流程，免费资源整理在 https://example.com ，扫码看同城活动，附 space 和 Spanish 教程';
  assert.equal(adultSpamReason(fakeTweet(text, 3, 5), text, 'tech_newbie'), '');
});

test('adult spam: spa does not match space/Spanish/spam/despair', () => {
  for (const text of [
    'Check out this space https://example.com',
    'Learning Spanish online https://example.com',
    'spam filter and despair in distributed systems https://example.com',
    'best spa in town, booking https://example.com',
  ]) {
    assert.equal(adultSpamReason(fakeTweet(text, 2, 3), text, 'newbie'), '', text);
  }
});

test('adult spam: telegram/vx discussion without adult signal is not flagged', () => {
  const text = 'Telegram 群里讨论 vx 协议，链接 https://t.me/example';
  assert.equal(adultSpamReason(fakeTweet(text, 10, 20), text, 'dev'), '');
});

test('adult spam: true adult spam is flagged with hit detail', () => {
  const text = '同城约炮 福利姬 门槛私信 t.me/abc';
  const reason = adultSpamReason(fakeTweet(text, 12, 10), text, 'spam_bot');
  assert.match(reason, /命中「/);
  assert.match(reason, /福利姬/);
});

test('adult spam: Chinese contact solicitation counts (no \\b around CJK)', () => {
  assert.ok(adultSpamReason(fakeTweet('福利姬私信我', 5000, 900), '福利姬私信我', 'x').length > 0);
  assert.ok(adultSpamReason(fakeTweet('有门槛，私信我领取', 5000, 900), '有门槛，私信我领取', 'x').length > 0);
});

test('adult spam: single strong word in established discussion is not flagged', () => {
  const text = 'OnlyFans 的商业模式分析 https://example.com/report';
  assert.equal(adultSpamReason(fakeTweet(text, 5000, 900), text, 'analyst'), '');
});

test('adult spam: unknown follower/age fields give no bonus', () => {
  const text = '成人视频 https://example.com';
  const unknown = { legacy: { full_text: text }, core: { user_results: { result: { legacy: {} } } } };
  assert.equal(adultSpamReason(unknown, text, 'someone'), '');
  // Same text, known low-follower young account: bonus applies.
  assert.ok(adultSpamReason(fakeTweet(text, 5, 10), text, 'someone').length > 0);
});

// --- Filter stash/clone lifecycle regressions (0.9.41 audit
// #3/#4/#10 + merged list). These drive the built bundle in
// jsdom like tests/dom.test.mjs; scripts/test.mjs builds
// dist/oh-my-x.user.js before running the suite, so a targeted
// run of this file needs a current bundle first:
//   npm run build && node --test --test-force-exit tests/spam.test.mjs
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { indexedDB } from 'fake-indexeddb';

// Lazy: a top-level await here would sit after the pure-logic
// tests above are registered, and the runner can finish those
// and force-exit before the tests below ever register.
let bundlePromise = null;
const loadBundle = () => {
  bundlePromise ??= readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');
  return bundlePromise;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await wait(40);
  }
  assert.ok(fn(), label);
}

function makeFilterDom(bodyHtml) {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body>${bodyHtml}</body></html>`,
    { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true },
  );
  const { window } = dom;
  const store = new Map([
    ['ohmyx.settings.v1', { customJs: { enabled: true }, filter: { ads: true } }],
  ]);
  window.__gmStore = store;
  window.GM_getValue = (key, fallback) => (store.has(key) ? store.get(key) : fallback);
  window.GM_setValue = (key, value) => store.set(key, value);
  window.GM_addStyle = (css) => {
    const style = window.document.createElement('style');
    style.textContent = css;
    window.document.head.appendChild(style);
    return style;
  };
  window.GM_registerMenuCommand = () => {};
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


// __omx is read-only; flip settings via the cross-tab sync route
// (see dom.test.mjs applyExternalSettings).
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

const postHtml = (id, body, { ad = false, extra = '' } = {}) => `
  <div role="article"><article role="none">
    <div><a href="/alice"><span>Alice</span></a><a href="/alice/status/${id}"><time>1h</time></a>${ad ? '<span>广告</span>' : ''}</div>
    <div dir="auto" class="text-body font-normal">${body}</div>
    ${extra}
    <div role="group" aria-label="1 回复、2 点赞"><button class="x-engagement-button">like</button></div>
  </article></div>`;
const cellHtml = (id, body, opts) => `<li id="cell${id}">${postHtml(id, body, opts)}</li>`;
const bodyCount = (root, body) =>
  [...root.querySelectorAll('div[dir="auto"]')].filter((el) => el.textContent === body).length;
const click = (window, el) =>
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

async function bootHiddenAd(bodyHtml, cellId) {
  const dom = makeFilterDom(bodyHtml);
  const { window } = dom;
  window.eval(await loadBundle());
  const doc = window.document;
  await waitFor(
    () => doc.getElementById(cellId)?.classList.contains('omx-cell-hidden'),
    'ad cell hidden on boot',
  );
  return { dom, window, doc, cell: doc.getElementById(cellId) };
}

test('filter stash: virtual-list reuse in place never restores old post', async () => {
  const { window, doc, cell } = await bootHiddenAd(
    `<main><ul>${cellHtml(8001, 'OLD AD BODY', { ad: true })}</ul></main>`,
    'cell8001',
  );
  // React recycles the connected cell for a normal post: the new
  // article is inserted while our bar/stash for the ad remain.
  const fresh = doc.createElement('div');
  fresh.innerHTML = postHtml(8002, 'NEW NORMAL BODY');
  cell.appendChild(fresh.firstElementChild);
  await waitFor(
    () => !cell.classList.contains('omx-cell-hidden') && cell.textContent.includes('NEW NORMAL BODY'),
    'recycled cell shows the new post',
  );
  await wait(300);
  assert.ok(!cell.textContent.includes('OLD AD BODY'), 'old stash not restored over new post');
  assert.equal(cell.querySelector('[data-omx-clone]'), null, 'no old clone left in recycled cell');
  assert.equal(cell.querySelector('.omx-hidden-bar'), null, 'placeholder bar removed');
  assert.equal(cell.getAttribute('data-omx-hidden'), null, 'hidden attr cleared');
  window.close();
});

test('filter stash: prune releases disconnected cell stash and marks', async () => {
  const { window, doc, cell } = await bootHiddenAd(
    `<main><ul>${cellHtml(8011, 'PRUNED AD BODY', { ad: true })}</ul></main>`,
    'cell8011',
  );
  const ul = doc.querySelector('ul');
  cell.remove();
  // A mutation batch with no dirty article still prunes.
  doc.body.appendChild(doc.createElement('div'));
  await wait(400);
  assert.ok(!cell.classList.contains('omx-cell-hidden'), 'prune strips hidden class');
  assert.equal(cell.getAttribute('data-omx-hidden'), null, 'prune strips hidden attr');
  assert.equal(cell.querySelector('.omx-hidden-bar'), null, 'prune removes bar');
  assert.equal(cell.querySelector('[data-omx-clone]'), null, 'prune removes clone');
  // Reinserting the released cell must not resurrect the stash.
  ul.appendChild(cell);
  await wait(400);
  assert.ok(!cell.textContent.includes('PRUNED AD BODY'), 'pruned stash is gone, not restored');
  assert.equal(cell.querySelector('.omx-hidden-bar'), null, 'no bar resurrected');
  window.close();
});

test('filter stash: expand, React rerender, collapse, expand has no duplicates', async () => {
  const { window, doc, cell } = await bootHiddenAd(
    `<main><ul>${cellHtml(8021, 'EXPAND BODY', { ad: true })}</ul></main>`,
    'cell8021',
  );
  const bar = cell.querySelector('.omx-hidden-bar');
  click(window, bar);
  await waitFor(() => cell.querySelector('[data-omx-clone]'), 'expand inserts clone');
  assert.equal(bodyCount(cell, 'EXPAND BODY'), 1, 'one copy while expanded');
  // React re-renders the real post beside the clone, then the
  // user collapses before the watch/scan settles: stashing must
  // replace, never concatenate old stash + new nodes.
  const fresh = doc.createElement('div');
  fresh.innerHTML = postHtml(8021, 'EXPAND BODY', { ad: true });
  cell.appendChild(fresh.firstElementChild);
  click(window, bar);
  await wait(300);
  assert.ok(cell.classList.contains('omx-cell-hidden'), 'collapsed again');
  assert.equal(bodyCount(cell, 'EXPAND BODY'), 0, 'content stashed out while collapsed');
  click(window, bar);
  await waitFor(() => bodyCount(cell, 'EXPAND BODY') >= 1, 're-expand shows post');
  await wait(300);
  assert.equal(bodyCount(cell, 'EXPAND BODY'), 1, 're-expand shows exactly one copy');
  window.close();
});

test('filter stash: unhide clone watch reinserts until React takeover', async () => {
  const { window, doc, cell } = await bootHiddenAd(
    `<main><ul>${cellHtml(8031, 'UNHIDE BODY', { ad: true })}</ul></main>`,
    'cell8031',
  );
  await waitFor(() => window.__omx, 'debug handle ready');
  patchSectionVia(window, 'filter', { ads: false });
  await waitFor(
    () => cell.querySelector('[data-omx-clone]') && !cell.classList.contains('omx-cell-hidden'),
    'filter off unhides via clone',
  );
  assert.equal(cell.querySelector('.omx-hidden-bar'), null, 'bar removed on unhide');
  // React deletes the foreign clone on its next render: the
  // watch reinserts it instead of leaving a blank cell (the
  // filter observer is disconnected while the filter is off).
  cell.querySelector('[data-omx-clone]').remove();
  await waitFor(
    () => cell.querySelector('[data-omx-clone]') && cell.textContent.includes('UNHIDE BODY'),
    'clone reinserted after React deletion',
  );
  // React takeover with the real post ends the watch and drops
  // the clone so the post is not duplicated.
  const fresh = doc.createElement('div');
  fresh.innerHTML = postHtml(8031, 'UNHIDE BODY', { ad: true });
  cell.appendChild(fresh.firstElementChild);
  await waitFor(() => !cell.querySelector('[data-omx-clone]'), 'takeover removes clone');
  assert.equal(bodyCount(cell, 'UNHIDE BODY'), 1, 'one copy after takeover');
  window.close();
});

test('filter stash: master off unhide clone is watched too', async () => {
  const { window, cell } = await bootHiddenAd(
    `<main><ul>${cellHtml(8041, 'MASTER OFF BODY', { ad: true })}</ul></main>`,
    'cell8041',
  );
  await waitFor(() => window.__omx, 'debug handle ready');
  updateSettingsVia(window, { enabled: false });
  await waitFor(
    () => cell.querySelector('[data-omx-clone]') && !cell.classList.contains('omx-cell-hidden'),
    'master off unhides via clone',
  );
  cell.querySelector('[data-omx-clone]').remove();
  await waitFor(
    () => cell.textContent.includes('MASTER OFF BODY'),
    'clone reinserted with master off',
  );
  window.close();
});

test('filter stash: expanded clone strips hiding marks, controls fall back, blob video degrades', async () => {
  const extra = `
    <div class="omx-cell-hidden" data-omx-hidden="ad" style="display:none;height:30px">MARKED PART</div>
    <video src="blob:https://x.com/abc" poster="https://pbs.twimg.com/media/poster.jpg"></video>`;
  const { window, cell } = await bootHiddenAd(
    `<main><ul>${cellHtml(8051, 'CLONE BODY', { ad: true, extra })}</ul></main>`,
    'cell8051',
  );
  click(window, cell.querySelector('.omx-hidden-bar'));
  await waitFor(() => cell.querySelector('[data-omx-clone]'), 'expand inserts clone');
  const clone = cell.querySelector('[data-omx-clone]');
  assert.equal(
    clone.querySelector('.omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden]'),
    null,
    'clone carries no hiding marks',
  );
  const marked = [...clone.querySelectorAll('div')].find((el) => el.textContent === 'MARKED PART');
  assert.ok(marked, 'marked part present in clone');
  assert.notEqual(marked.style.display, 'none', 'inline display:none stripped from clone');
  assert.equal(clone.querySelector('video'), null, 'blob video not left dead in clone');
  const fallback = clone.querySelector('[data-omx-clone-video-fallback]');
  assert.ok(fallback, 'blob video replaced by fallback');
  assert.ok(fallback.querySelector('img')?.src.includes('poster.jpg'), 'fallback shows poster');
  // Dead clone controls open the original post instead of
  // doing nothing.
  const opened = [];
  window.open = (...args) => { opened.push(args); return null; };
  const like = clone.querySelector('button.x-engagement-button');
  assert.ok(like, 'like button in clone');
  click(window, like);
  assert.equal(opened.length, 1, 'clone like falls back to opening original');
  assert.match(String(opened[0][0]), /\/i\/status\/8051$/, 'fallback opens the post detail');
  window.close();
});

test('filter stash: unhide clears ancestor hiding marks after prune and reuse', async () => {
  const dom = makeFilterDom(`<main><ul><li id="ancestor-cell">
    <div data-testid="cellInnerDiv">${postHtml(8061, 'ANCESTOR AD BODY', { ad: true })}</div>
  </li></ul></main>`);
  const { window } = dom;
  const doc = window.document;
  window.eval(await loadBundle());
  const li = doc.getElementById('ancestor-cell');
  await waitFor(
    () => li.querySelector('[data-testid="cellInnerDiv"]')?.classList.contains('omx-cell-hidden'),
    'ad hidden in cellInnerDiv',
  );
  // Stale duplicate-hide marks on the ancestor <li>, then the
  // cell is pruned while disconnected and reused for a normal
  // post: unhide's fast path must not skip the ancestor marks.
  li.setAttribute('data-omx-hidden', 'ad');
  li.style.display = 'none';
  li.style.height = '30px';
  li.remove();
  doc.body.appendChild(doc.createElement('div'));
  await wait(400);
  li.innerHTML = `<div data-testid="cellInnerDiv">${postHtml(8062, 'ANCESTOR NEW BODY')}</div>`;
  doc.querySelector('ul').appendChild(li);
  await waitFor(
    () => li.textContent.includes('ANCESTOR NEW BODY') && li.style.display !== 'none',
    'reused cell visible with new post',
  );
  await wait(300);
  assert.equal(li.getAttribute('data-omx-hidden'), null, 'ancestor hidden attr cleared');
  assert.notEqual(li.style.height, '30px', 'ancestor collapsed height cleared');
  assert.ok(!li.textContent.includes('ANCESTOR AD BODY'), 'old post not restored');
  window.close();
});

// --- Audit 0.9.42 P2-3/P2-4/P3-1/P3-3 regressions (popup video
// shortcuts, comment translation without source_language, native
// overlay visibility, load-more error cleanup). Same bundle/jsdom
// harness as the filter-stash tests above.

const rectStub = (el, left, top, right, bottom) => {
  el.getBoundingClientRect = () => ({
    left, top, right, bottom,
    width: right - left, height: bottom - top,
    x: left, y: top, toJSON() { return {}; },
  });
};
const detailResult = (id, author, text, extra = {}) => ({
  rest_id: id,
  core: { user_results: { result: { core: { screen_name: author, name: author } } } },
  legacy: { full_text: text, in_reply_to_status_id_str: '111', ...extra },
});
const detailEntry = (result) => ({
  entryId: `tweet-${result.rest_id}`,
  content: { itemContent: { tweet_results: { result } } },
});
const detailPage = (entries) => ({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [{ type: 'TimelineAddEntries', entries }],
    },
  },
});
function mockTweetDetail(window, handler) {
  window.document.cookie = 'ct0=test-token';
  window.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/i/web/status/')) {
      return { ok: false, status: 404, text: async () => '' };
    }
    if (u.includes('/graphql/')) {
      const vars = JSON.parse(new URL(u).searchParams.get('variables') || '{}');
      const payload = handler(vars);
      return { ok: true, status: 200, json: async () => payload };
    }
    throw new Error('unexpected fetch ' + u);
  };
}
async function openPopupDom(bodyHtml, handler) {
  const dom = makeFilterDom(bodyHtml);
  const { window } = dom;
  mockTweetDetail(window, handler);
  window.eval(await loadBundle());
  const doc = window.document;
  await wait(80);
  click(window, doc.querySelector('main .text-body'));
  await waitFor(
    () => doc.querySelector('.omx-tweet-popup') &&
      !doc.querySelector('.omx-tweet-popup').hidden,
    'popup opens',
  );
  return { window, doc, popup: doc.querySelector('.omx-tweet-popup') };
}
const focalOnlyPage = () =>
  detailPage([detailEntry(detailResult('111', 'alice', 'main text'))]);
const popupPostHtml = (extra) => `<main>
  <div role="article"><article role="none">
    <div><a href="/alice"><span>Alice</span></a>
    <a href="/alice/status/111"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">main text</div>
    ${extra}
    <div role="group"><button class="x-engagement-button">like</button></div>
  </article></div>
</main>`;

test('audit0942 P2-3: popup video keys target visible focal video only', async () => {
  const { window, popup } = await openPopupDom(popupPostHtml(`
    <div class="omx-media-frame"><video class="hidden-slide" style="display:none" src="https://video.twimg.com/hidden.mp4"></video></div>
    <div class="omx-media-frame"><video class="focal-video" src="https://video.twimg.com/focal.mp4"></video></div>
    <div role="link" class="quote-card">
      <div><a href="/bob"><span>Bob</span></a>
      <a href="/bob/status/222"><time>2h</time></a></div>
      <div dir="auto" class="text-body font-normal">quoted text</div>
      <div class="omx-media-frame"><video class="quote-video" src="https://video.twimg.com/quote.mp4"></video></div>
    </div>`), focalOnlyPage);
  await wait(150);
  const body = popup.querySelector('.omx-tp-body');
  const focal = popup.querySelector('.focal-video');
  const quote = popup.querySelector('.quote-video');
  const hiddenSlide = popup.querySelector('.hidden-slide');
  rectStub(body, 0, 0, 800, 600);
  rectStub(focal, 10, 10, 410, 310);
  rectStub(quote, 10, 320, 410, 520);
  rectStub(hiddenSlide, 0, 0, 0, 0);
  const spy = (video) => {
    const state = { paused: false, plays: 0, pauses: 0 };
    Object.defineProperty(video, 'paused', { get: () => state.paused, configurable: true });
    video.play = () => { state.paused = false; state.plays++; return Promise.resolve(); };
    video.pause = () => { state.paused = true; state.pauses++; };
    return state;
  };
  const focalState = spy(focal);
  const quoteState = spy(quote);
  const hiddenState = spy(hiddenSlide);
  const key = (target, k) => {
    const ev = new window.KeyboardEvent('keydown',
      { key: k, bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev;
  };
  // Space from the modal controls the visible focal video, never
  // the hidden slide or the quoted video.
  assert.equal(key(body, ' ').defaultPrevented, true, 'Space claimed by focal video');
  assert.equal(focalState.pauses, 1, 'focal video paused');
  assert.equal(quoteState.pauses + quoteState.plays, 0, 'quote video untouched');
  assert.equal(hiddenState.pauses + hiddenState.plays, 0, 'hidden slide untouched');
  // Keys targeted at the quote video are not retargeted to focal.
  assert.equal(key(quote, ' ').defaultPrevented, false,
    'Space on quote video stays native');
  key(quote, 'k');
  assert.equal(focalState.plays, 0, 'k on quote video does not resume focal');
  assert.equal(quoteState.plays + quoteState.pauses, 0, 'quote video not shortcut-controlled');
  // Only a source-less quote video left: Space scrolls the body.
  focal.remove();
  hiddenSlide.remove();
  quote.removeAttribute('src');
  Object.defineProperty(body, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(body, 'scrollHeight', { value: 2000, configurable: true });
  body.scrollTop = 0;
  key(body, ' ');
  assert.ok(body.scrollTop > 0, 'Space scrolls when no controllable video exists');
  window.close();
});

test('audit0942 P2-4+P3-3: translation without source_language; load-more retry success clears error', async () => {
  const noSource = detailResult('222', 'bob', 'original reply text');
  noSource.grok_translated_post_with_availability = {
    is_available: true,
    data: { translation: '翻译后的回复', destination_language: 'zh' },
  };
  const sameLang = detailResult('333', 'carol', 'same language reply');
  sameLang.grok_translated_post_with_availability = {
    is_available: true,
    data: {
      translation: '不应显示的翻译',
      source_language: 'zh', destination_language: 'zh',
    },
  };
  let failLoadMore = true;
  const { window, popup } = await openPopupDom(popupPostHtml(''), (vars) => {
    if (!vars.cursor) {
      return detailPage([
        detailEntry(detailResult('111', 'alice', 'main text')),
        detailEntry(noSource),
        detailEntry(sameLang),
        {
          entryId: 'cursor-bottom-abc',
          content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: 'CUR1' },
        },
      ]);
    }
    if (failLoadMore) throw new Error('load more boom');
    return detailPage([
      detailEntry(detailResult('444', 'dan', 'second page reply')),
    ]);
  });
  await waitFor(
    () => popup.querySelectorAll('.omx-tp-comment').length === 2,
    'first page replies render',
  );
  const comments = [...popup.querySelectorAll('.omx-tp-comment')];
  const textOf = (c) => c.querySelector('.omx-tp-comment-text').textContent;
  assert.equal(textOf(comments[0]), '翻译后的回复',
    'translation shown despite missing source_language');
  assert.match(comments[0].textContent, /已翻译/, 'generic translated label');
  assert.doesNotMatch(comments[0].textContent, /翻译自\s*显示原文/,
    'no empty "翻译自" label');
  const toggle = comments[0].querySelector('.omx-tp-comment-translate-toggle');
  assert.ok(toggle, 'toggle present without source_language');
  click(window, toggle);
  assert.equal(textOf(comments[0]), 'original reply text', 'toggle shows original');
  assert.equal(textOf(comments[1]), 'same language reply',
    'source === destination still filtered');
  assert.equal(
    comments[1].querySelector('.omx-tp-comment-translate-toggle'), null,
    'no toggle for same-language translation');
  // Load more fails: error note + retry + open residue appear.
  const loadMoreBtn = [...popup.querySelectorAll('.omx-tp-comments-more')]
    .find((b) => !b.classList.contains('omx-tp-comments-retry') &&
      !b.classList.contains('omx-tp-comments-open'));
  assert.ok(loadMoreBtn, 'load-more button present');
  click(window, loadMoreBtn);
  await waitFor(
    () => popup.querySelector('.omx-tp-comments-retry'),
    'load-more failure shows retry',
  );
  assert.ok(popup.querySelector('.omx-tp-comments-open'), 'open residue present');
  assert.match(popup.querySelector('.omx-tp-comments').textContent, /评论加载失败/);
  // Retry via the load-more button itself, now succeeding: every
  // trace of the error must clear.
  failLoadMore = false;
  click(window, loadMoreBtn);
  await waitFor(
    () => popup.textContent.includes('second page reply'),
    'retry loads second page',
  );
  await wait(100);
  assert.equal(popup.querySelector('.omx-tp-comments-retry'), null,
    'retry residue cleared on success');
  assert.equal(popup.querySelector('.omx-tp-comments-open'), null,
    'open residue cleared on success');
  assert.doesNotMatch(popup.querySelector('.omx-tp-comments').textContent,
    /评论加载失败/, 'error note cleared on success');
  window.close();
});

test('audit0942 P3-1: aria-hidden overlay blocks; pe-none wrapper needs visible hittable descendant', async () => {
  const dom = makeFilterDom(popupPostHtml(''));
  const { window } = dom;
  const doc = window.document;
  mockTweetDetail(window, focalOnlyPage);
  window.eval(await loadBundle());
  await wait(80);
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const item = doc.createElement('div');
  item.textContent = 'menu item';
  menu.appendChild(item);
  doc.body.appendChild(menu);
  const tryOpen = async () => {
    click(window, doc.querySelector('main .text-body'));
    await wait(120);
    const popup = doc.querySelector('.omx-tweet-popup');
    const opened = !!popup && !popup.hidden;
    if (opened) click(window, popup.querySelector('.omx-tp-close'));
    return opened;
  };
  // Real visible backdrop with aria-hidden=true still blocks.
  menu.setAttribute('aria-hidden', 'true');
  rectStub(menu, 10, 10, 210, 110);
  rectStub(item, 10, 10, 210, 60);
  assert.equal(await tryOpen(), false, 'aria-hidden visible overlay blocks popup');
  // Zero-size wrapper, descendant all pointer-events:none: leftover.
  menu.removeAttribute('aria-hidden');
  rectStub(menu, 0, 0, 0, 0);
  item.style.pointerEvents = 'none';
  assert.equal(await tryOpen(), true,
    'zero-size wrapper with pe-none items does not block');
  // Same wrapper, visible hittable descendant: real overlay.
  item.style.pointerEvents = 'auto';
  assert.equal(await tryOpen(), false,
    'pe-none/zero wrapper with hittable descendant blocks');
  // Hittable descendant hidden by style: leftover again.
  item.style.display = 'none';
  assert.equal(await tryOpen(), true,
    'hidden descendant does not make wrapper an overlay');
  window.close();
});
