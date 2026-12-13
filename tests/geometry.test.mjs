// Real-layout regression test for media frame geometry.
//
// jsdom has no layout engine, so the 2026-12-12 collapse (every
// image/video 0x0: frame had max-width + margin-inline:auto but no
// explicit width, and its absolutely-positioned content gave it no
// intrinsic width) was invisible to the DOM tests. This test runs
// the built bundle in headless Chromium over an X-like fixture
// (flex media column, absolute inset layers, padding-bottom aspect
// spacer, carousel shell) and measures actual boxes. Offline:
// images are data URIs (src still carries the twimg path the
// classifier keys on via a fragment-free URL swap below).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CHROME_CANDIDATES = [
  process.env.OMX_CHROME,
  `${process.env.HOME}/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`,
].filter(Boolean);
const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));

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

// X-like media structures. The media column is a flex row parent
// (the collapse condition: auto margins absorb free space and
// shrink a width:auto frame whose content is absolute layers).
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; }
  main { width: 941px; }
  .flex { display: flex; } .flex-col { flex-direction: column; }
  .relative { position: relative; } .absolute { position: absolute; }
  .inset-0 { inset: 0; } .w-full { width: 100%; } .h-full { height: 100%; }
  .overflow-hidden { overflow: hidden; }
  .aspect-video { aspect-ratio: 16 / 9; }
  img { display: block; }
</style></head><body>
<main>
${post(301, `<div class="flex">
  <div class="single-outer relative w-full overflow-hidden" style="aspect-ratio: 4/3">
    <div class="absolute inset-0">
      <img class="single-img absolute inset-0 w-full h-full" alt=""
        src="https://pbs.twimg.com/media/single.jpg">
    </div>
  </div>
</div>`)}
${post(302, `<div class="flex">
  <div class="video-outer group relative w-full overflow-hidden" style="aspect-ratio: 16/9">
    <div class="absolute inset-0">
      <img class="poster-img absolute inset-0 w-full h-full" alt="嵌入式视频"
        src="https://pbs.twimg.com/amplify_video_thumb/123/img/poster.jpg">
      <button class="play-btn" aria-label="播放此视频"
        style="position:absolute;left:50%;top:50%;width:56px;height:56px">▶</button>
    </div>
  </div>
</div>`)}
${post(303, `<div class="flex flex-col">
  <a class="link-card flex flex-col" href="https://example.com/story">
    <div class="card-cover relative overflow-hidden aspect-video">
      <img class="card-img absolute inset-0 w-full h-full" alt=""
        src="https://pbs.twimg.com/card_img/123.jpg">
    </div>
    <div>A long link card title that keeps going with an excerpt below it</div>
  </a>
</div>`)}
${post(304, `<div class="flex flex-col">
  <div class="carousel-parent relative w-full" style="aspect-ratio: 941/800">
    <div class="carousel-absolute absolute inset-0 overflow-hidden">
      <div class="carousel-track flex h-full" style="width: 150%">
        <div class="relative overflow-hidden" style="flex: 0 0 60%">
          <img class="multi-img absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/a.jpg">
        </div>
        <div class="relative overflow-hidden" style="flex: 0 0 60%">
          <img class="multi-img2 absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/b.jpg">
        </div>
      </div>
    </div>
  </div>
</div>`)}
${post(305, `<div class="flex flex-col">
  <div class="article-card" style="border:1px solid #333;border-radius:16px;overflow:hidden">
    <div class="relative overflow-hidden aspect-video" data-testid="article-cover-image"
         aria-label="文章封面图片">
      <img class="article-cover-img absolute inset-0 w-full h-full" alt="文章封面图片"
           src="https://pbs.twimg.com/card_img/305.jpg">
    </div>
    <div><span>文章</span></div>
    <div>An article title that is long enough to look real</div>
    <div>Article excerpt text below the title.</div>
  </div>
</div>`)}
${post(307, `<div style="display:flex;flex-direction:column">
  <div style="align-self:flex-start;max-width:501px">
    <div class="portrait-frame relative overflow-hidden" style="width:501px;height:510px;border:1px solid #333">
      <img class="portrait-img absolute inset-0 w-full h-full" alt=""
        src="https://pbs.twimg.com/media/portrait.jpg">
    </div>
  </div>
</div>`)}
<ul style="margin:0;padding:0">
<li class="tall-cell" style="list-style:none;height:1100px">
  <div role="article" style="height:100%"><article role="none" style="display:flex;gap:12px;height:100%">
    <div style="display:flex;flex-direction:column;align-items:center;width:40px">
      <div style="width:40px;height:40px"></div>
      <div class="tall-connector" style="flex:1;width:2px;background:#999"></div>
    </div>
    <div style="flex:1;display:flex;flex-direction:column">
      <div><a href="/alice/status/306"><time>1h</time></a></div>
      <div dir="auto" class="text-body font-normal tall-text">long text post</div>
      <div role="group" class="tall-bar" aria-label="5 回复" style="margin-top:auto">
        <button class="x-engagement-button">reply</button>
      </div>
    </div>
  </article></div>
</li>
</ul>
</main>
<div id="result">pending</div>
<script>
  const store = new Map();
  store.set('ohmyx.settings.v1', { layout: {
    enabled: true, leftPct: 16, centerPct: 68, rightPct: 16,
    hideLeft: false, hideSidebar: false, fullWidth: false,
    centerFill: true, align: 'left', rightGap: 16,
    imageScale: 0.5, imageMaxHeight: 50, navDensity: 'default',
  }});
  window.GM_getValue = (k, f) => (store.has(k) ? store.get(k) : f);
  window.GM_setValue = (k, v) => store.set(k, v);
  window.GM_addStyle = (css) => {
    const s = document.createElement('style');
    s.textContent = css; document.head.appendChild(s); return s;
  };
  window.GM_registerMenuCommand = () => {};
  window.GM_info = { script: { version: '0.0.0-test' } };
  window.unsafeWindow = window;
</script>
<script src="bundle.js"></script>
<script>
  setTimeout(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height),
               x: Math.round(r.x), right: Math.round(r.right),
               cls: el.className };
    };
    const frameOf = (sel) => {
      const el = document.querySelector(sel)?.closest('.omx-media-frame');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height),
               x: Math.round(r.x), right: Math.round(r.right),
               cls: el.className };
    };
    document.getElementById('result').textContent = JSON.stringify({
      innerHeight: window.innerHeight,
      scaleVar: getComputedStyle(document.documentElement)
        .getPropertyValue('--omx-image-scale').trim(),
      singleImg: box('.single-img'), singleFrame: frameOf('.single-img'),
      poster: box('.poster-img'), videoFrame: frameOf('.poster-img'),
      play: box('.play-btn'),
      cardImg: box('.card-img'), cardFrame: frameOf('.card-img'),
      multiImg: box('.multi-img'), multiFrame: frameOf('.multi-img'),
      carouselParent: box('.carousel-parent'),
      articleCover: box('.article-cover-img'), articleCard: box('.article-card'),
      articleFrames: document.querySelectorAll('.article-card .omx-media-frame').length,
      cardIsFrame: document.querySelector('.article-card').classList.contains('omx-media-frame'),
      mainRight: Math.round(document.querySelector('main').getBoundingClientRect().right),
      portraitFrame: frameOf('.portrait-img'), portraitImg: box('.portrait-img'),
      tallCellH: Math.round(document.querySelector('.tall-cell').getBoundingClientRect().height),
      tallGap: Math.round(document.querySelector('.tall-bar').getBoundingClientRect().top -
        document.querySelector('.tall-text').getBoundingClientRect().bottom),
    });
  }, 400);
</script>
</body></html>`;

test('media geometry: frames render at scaled width, shells height-capped', async (t) => {
  if (!chrome) {
    t.skip('headless Chromium not available');
    return;
  }
  const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'omx-geometry-'));
  await writeFile(join(dir, 'bundle.js'), bundle);
  await writeFile(join(dir, 'fixture.html'), fixture);
  const { stdout } = await run(
    chrome,
    [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--window-size=1400,1000', '--virtual-time-budget=2500',
      '--dump-dom', `file://${join(dir, 'fixture.html')}`,
    ],
    { timeout: 60000 },
  );
  const m = stdout.match(/<div id="result">(\{.*?\})<\/div>/s);
  assert.ok(m, 'fixture should report measurements');
  const r = JSON.parse(m[1]);
  const cap = r.innerHeight / 2; // imageMaxHeight 50vh

  assert.equal(r.scaleVar, '0.5', '--omx-image-scale defined on :root');

  // Single image: frame ~50% of the 941px column, non-zero height,
  // img fills it. (The collapse regression measured 0x0 here.)
  assert.ok(r.singleFrame, 'single image has a frame');
  assert.ok(Math.abs(r.singleFrame.w - 470) <= 3, `single frame width ~470, got ${r.singleFrame.w}`);
  assert.ok(r.singleFrame.h > 100, `single frame height > 0, got ${r.singleFrame.h}`);
  assert.ok(r.singleImg.w > 100 && r.singleImg.h > 100, 'single img renders');

  // Video poster + play button inside the scaled frame.
  assert.ok(Math.abs(r.videoFrame.w - 470) <= 3, `video frame width ~470, got ${r.videoFrame.w}`);
  assert.ok(r.poster.w > 100 && r.poster.h > 50, 'poster renders');
  assert.ok(r.play.w > 0, 'play button visible');
  assert.ok(
    r.play.x >= r.videoFrame.x && r.play.right <= r.videoFrame.right,
    'play button inside frame',
  );

  // Card image renders inside its cover frame.
  assert.ok(r.cardFrame.w > 100 && r.cardFrame.h > 50, 'card frame renders');
  assert.ok(r.cardImg.w > 100 && r.cardImg.h > 50, 'card img renders');

  // Multi-photo: shell height capped at 50vh (was 800px with 342px
  // blank), frame inside the column, second photo clipped not
  // spilling past the column edge.
  assert.ok(r.carouselParent.h <= cap + 2, `carousel shell h ${r.carouselParent.h} <= cap ${cap}`);
  assert.ok(r.multiFrame.w <= 941, 'multi frame within column');
  assert.ok(r.multiImg.w > 100 && r.multiImg.h > 50, 'multi img renders');

  // Article card: the cover is classified twice (card_img img +
  // cover marker) and the card container is overflow-hidden; the
  // card must not become a second frame around the cover frame or
  // the width scale compounds (cover at scale^2 = 235px, title
  // squeezed into a half-width card).
  assert.equal(r.cardIsFrame, false, 'article card container is not a frame');
  assert.equal(r.articleFrames, 1, 'exactly one frame inside article card');
  assert.ok(Math.abs(r.articleCover.w - 470) <= 3, `article cover width ~470, got ${r.articleCover.w}`);
  assert.ok(r.articleCard.w >= 935, `article card stays full width, got ${r.articleCard.w}`);

  // Portrait inline-px frame in shrink-to-fit wrapper: % width
  // resolved 0 (0x456 blank live Mac). Scaled px: 501*0.5=250.
  assert.ok(r.portraitFrame.w > 200, `portrait frame non-zero, got ${r.portraitFrame.w}`);
  assert.ok(Math.abs(r.portraitFrame.w - 250) <= 3, `portrait frame ~250, got ${r.portraitFrame.w}`);
  assert.ok(r.portraitFrame.h > 100, `portrait frame height, got ${r.portraitFrame.h}`);
  assert.ok(r.portraitImg.w > 100 && r.portraitImg.h > 100, 'portrait img renders');

  // Stale virtual-list cell height (1100px) must not stretch the
  // post: text-to-action-bar gap stays small, cell collapses to
  // content (live 2026-12-13: huge blank + thread connector).
  assert.ok(r.tallGap < 40, `tall cell gap < 40, got ${r.tallGap}`);
  assert.ok(r.tallCellH < 300, `tall cell collapses, got ${r.tallCellH}`);
});

// Layout-variant geometry: grid shell variants must fill the
// viewport with no side blanks / overflow (the hideLeft/fullWidth
// implicit-track bug measured centre x=853 live), focus mode must
// centre a <=900px main, narrow viewport must not overflow.
function variantFixture(layout, reading = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>
  <div style="max-width:1280px;margin:auto;display:flex">
    <div style="display:grid;grid-template-columns:256px 1024px;width:1280px">
      <div class="left"><nav aria-label="主要">${'<a href="/x">nav</a>'.repeat(6)}</nav></div>
      <div style="display:grid;grid-template-columns:600px 424px">
        <main style="max-width:600px"><div><section>
          <div role="article"><article role="none">
            <div><a href="/alice">Alice</a><a href="/alice/status/1"><time>1h</time></a></div>
            <div dir="auto" class="text-body font-normal">hello</div>
            <div role="group" aria-label="1 回复"><button class="x-engagement-button">like</button></div>
          </article></div>
        </section></div></main>
        <aside><div>side</div></aside>
      </div>
    </div>
  </div>
  <div id="result">pending</div>
  <script>
    const store = new Map();
    store.set('ohmyx.settings.v1', { layout: ${JSON.stringify(layout)}, reading: ${JSON.stringify(reading)} });
    window.GM_getValue=(k,f)=>store.has(k)?store.get(k):f;
    window.GM_setValue=(k,v)=>store.set(k,v);
    window.GM_addStyle=(css)=>{const s=document.createElement('style');s.textContent=css;document.head.appendChild(s);return s;};
    window.GM_registerMenuCommand=()=>{}; window.GM_info={script:{version:'t'}}; window.unsafeWindow=window;
  </script><script src="bundle.js"></script>
  <script>setTimeout(()=>{
    const box=(sel)=>{const el=document.querySelector(sel);if(!el)return null;
      const r=el.getBoundingClientRect();
      return {x:Math.round(r.x),w:Math.round(r.width),right:Math.round(r.right),
              display:getComputedStyle(el).display};};
    document.getElementById('result').textContent=JSON.stringify({
      vw: innerWidth, docW: document.documentElement.scrollWidth,
      left: box('.left'), main: box('main'), aside: box('aside'),
    });
  },400);</script></body></html>`;
}

test('layout variant geometry: grid variants fill, focus centres, narrow no overflow', async (t) => {
  if (!chrome) {
    t.skip('headless Chromium not available');
    return;
  }
  const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'omx-geometry-variants-'));
  await writeFile(join(dir, 'bundle.js'), bundle);
  const base = {
    enabled: true, leftPct: 16, centerPct: 68, rightPct: 16,
    hideLeft: false, hideSidebar: false, fullWidth: false,
    centerFill: true, align: 'left', rightGap: 16,
    imageScale: 0.5, imageMaxHeight: 50, navDensity: 'default',
  };
  const runCase = async (layout, width, reading) => {
    await writeFile(join(dir, 'f.html'), variantFixture(layout, reading));
    const { stdout } = await run(chrome, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      `--window-size=${width},900`, '--virtual-time-budget=2000',
      '--dump-dom', `file://${join(dir, 'f.html')}`,
    ], { timeout: 60000 });
    const m = stdout.match(/<div id="result">(\{.*?\})<\/div>/s);
    assert.ok(m, 'variant fixture reports');
    return JSON.parse(m[1]);
  };

  const normal = await runCase(base, 1600);
  assert.equal(normal.left.w, 256);
  assert.equal(normal.main.w, 1088);
  assert.equal(normal.aside.right, 1600);

  const hideLeft = await runCase({ ...base, hideLeft: true }, 1600);
  assert.equal(hideLeft.left.display, 'none');
  assert.equal(hideLeft.main.x, 0, 'hideLeft main starts at left edge');
  assert.equal(hideLeft.aside.right, 1600);

  const full = await runCase({ ...base, fullWidth: true }, 1600);
  assert.equal(full.main.x, 0);
  assert.equal(full.main.w, 1600);

  const focus = await runCase(base, 1600, { focusMode: true });
  assert.ok(focus.main.w <= 900, `focus main capped, got ${focus.main.w}`);
  assert.ok(Math.abs(focus.main.x - (1600 - focus.main.w) / 2) <= 2, 'focus main centred');
  assert.equal(focus.aside.display, 'none');

  const narrow = await runCase(base, 800);
  assert.ok(narrow.docW <= 800, `narrow no horizontal overflow, docW ${narrow.docW}`);
  assert.equal(narrow.aside.right, 800);
});
