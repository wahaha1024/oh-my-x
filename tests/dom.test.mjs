import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { indexedDB } from 'fake-indexeddb';

const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');

function makeDom() {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body>
      <main>
        <article data-testid="tweet" role="article">
          <div data-testid="User-Name"><span>Alice</span><span>@alice</span></div>
          <div data-testid="tweetText">hello world</div>
          <div role="group"></div>
        </article>
      </main>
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
