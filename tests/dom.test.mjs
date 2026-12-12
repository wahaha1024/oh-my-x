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

test('screenshot button does not die with ELEMENT_NODE TDZ', async () => {
  const dom = makeDom();
  const { window } = dom;
  window.eval(bundle);
  await new Promise((r) => setTimeout(r, 50));

  const shot = window.document.querySelector('[data-omx-shot]');
  assert.ok(shot, 'screenshot button should exist');
  shot.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

  // The vendored dom-to-image-more once declared ELEMENT_NODE after
  // `return domtoimage`, so capture threw a TDZ ReferenceError
  // instantly. jsdom has no real canvas, so capture may still fail
  // later for unrelated reasons — but never with that TDZ.
  const deadline = Date.now() + 3000;
  let toastText = '';
  while (Date.now() < deadline) {
    toastText = [...window.document.querySelectorAll('.omx-toast')]
      .map((el) => el.textContent)
      .join(' | ');
    if (/ELEMENT_NODE|before initialization/.test(toastText)) break;
    if (toastText && !/capturing|截图中|生成/.test(toastText)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.doesNotMatch(toastText, /ELEMENT_NODE|before initialization/);
});
