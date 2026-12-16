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
