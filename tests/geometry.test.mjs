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
  .h-0 { height: 0; }
  .overflow-hidden { overflow: hidden; }
  .aspect-video { aspect-ratio: 16 / 9; }
  .w-24 { width: 96px; } .shrink-0 { flex-shrink: 0; }
  .aspect-square { aspect-ratio: 1 / 1; }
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
    <div class="relative aspect-video" data-testid="article-cover-image"
         aria-label="文章封面图片">
      <img class="article-cover-img absolute inset-0 w-full h-full" alt="文章封面图片"
           src="https://pbs.twimg.com/card_img/305.jpg">
    </div>
    <div><span>文章</span></div>
    <div class="article-title">An article title that is long enough to look real</div>
    <div class="article-excerpt">Article excerpt text below the title, long enough that the whole card carries well over sixty characters of non-player text.</div>
  </div>
</div>`)}
${post(308, `<div class="flex flex-col">
  <div class="short-article-card" style="border:1px solid #333;border-radius:16px;overflow:hidden">
    <div class="relative aspect-video" data-testid="article-cover-image"
         aria-label="文章封面图片">
      <img class="short-article-cover-img absolute inset-0 w-full h-full" alt="文章封面图片"
           src="https://pbs.twimg.com/card_img/308.jpg">
    </div>
    <div class="short-article-title">Short title</div>
    <div>Tiny summary.</div>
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
${post(309, `<div class="flex flex-col">
  <div class="selfspacer-frame relative h-0" style="padding-bottom: 124.446%">
    <div class="absolute inset-0 overflow-hidden">
      <div class="flex h-full" style="overflow-x:auto">
        ${[1, 2, 3].map((n) => `<div class="relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:0.46">
          <a class="block h-full w-full" href="/alice/status/309/photo/${n}" style="display:block">
            <img class="selfspacer-img h-full w-full" alt=""
              src="https://pbs.twimg.com/media/selfspacer${n}.jpg"></a>
        </div>`).join('')}
      </div>
    </div>
  </div>
</div>`)}
${post(310, `<div class="flex flex-col">
  <div class="calcspacer-frame relative h-0" style="padding-bottom: calc(77.4698% - 3.099px)">
    <div class="absolute inset-0 overflow-hidden">
      <div class="flex h-full" style="overflow-x:auto">
        ${[1, 2, 3].map((n) => `<div class="relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:0.77">
          <a class="block h-full w-full" href="/alice/status/310/photo/${n}" style="display:block">
            <img class="calcspacer-img h-full w-full" alt=""
              src="https://pbs.twimg.com/media/calcspacer${n}.jpg"></a>
        </div>`).join('')}
      </div>
    </div>
  </div>
</div>`)}

${post(311, `<div class="flex flex-col">
  <div class="landspacer-frame relative h-0" style="padding-bottom: 68%">
    <div class="absolute inset-0 overflow-hidden">
      <div class="flex h-full" style="overflow-x:auto">
        ${[1, 2, 3].map((n) => `<div class="relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:1.17647">
          <a class="block h-full w-full" href="/alice/status/311/photo/${n}" style="display:block">
            <img class="landspacer-img h-full w-full" alt=""
              src="https://pbs.twimg.com/media/land${n}.jpg"></a>
        </div>`).join('')}
      </div>
    </div>
  </div>
</div>`)}
${post(312, `<div class="flex flex-col">
  <div role="link" class="condensed-quote" style="border:1px solid #333;border-radius:16px">
    <div role="article"><article role="none">
      <div><a href="/bob"><span>Bob</span></a>
      <a href="/bob/status/3120"><time>2h</time></a></div>
      <div style="display:flex;align-items:flex-start;gap:8px;padding:12px">
        <div class="condensed-thumb w-24 shrink-0 relative overflow-hidden aspect-square">
          <a class="block h-full w-full" href="/bob/status/3120/photo/1" style="display:block">
            <img class="condensed-img h-full w-full" alt=""
              src="https://pbs.twimg.com/media/condensed.jpg"></a>
        </div>
        <div dir="auto" class="text-body font-normal">quoted body text beside the thumbnail, long enough to read</div>
      </div>
    </article></div>
  </div>
</div>`)}
${post(313, `<div class="flex flex-col">
  <div class="ancspacer relative h-0" style="padding-bottom: 75.3148%">
    <div class="absolute inset-0 overflow-hidden">
      <div class="flex h-full" style="overflow-x:auto">
        ${[1, 2, 3, 4].map((n) => `<div class="relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:0.8">
          <a class="block h-full w-full" href="/alice/status/313/photo/${n}" style="display:block">
            <img class="ancspacer-img h-full w-full" alt=""
              src="https://pbs.twimg.com/media/anc${n}.jpg"></a>
        </div>`).join('')}
      </div>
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
      shortArticleCover: box('.short-article-cover-img'),
      shortArticleCard: box('.short-article-card'),
      shortCardIsFrame: document.querySelector('.short-article-card').classList.contains('omx-media-frame'),
      shortArticleFrames: document.querySelectorAll('.short-article-card .omx-media-frame').length,
      mainRight: Math.round(document.querySelector('main').getBoundingClientRect().right),
      portraitFrame: frameOf('.portrait-img'), portraitImg: box('.portrait-img'),
      selfSpacerFrame: frameOf('.selfspacer-img'), selfSpacerImg: box('.selfspacer-img'),
      selfSpacerBelow: Math.round(
        document.querySelector('.selfspacer-frame').getBoundingClientRect().bottom -
        document.querySelector('.selfspacer-img').getBoundingClientRect().bottom),
      calcSpacerFrame: frameOf('.calcspacer-img'), calcSpacerImg: box('.calcspacer-img'),
      calcSpacerBelow: Math.round(
        document.querySelector('.calcspacer-frame').getBoundingClientRect().bottom -
        document.querySelector('.calcspacer-img').getBoundingClientRect().bottom),
      landImg: box('.landspacer-img'),
      landFit: getComputedStyle(document.querySelector('.landspacer-img')).objectFit,
      condensedThumb: box('.condensed-thumb'),
      condensedImg: box('.condensed-img'),
      condensedFit: getComputedStyle(document.querySelector('.condensed-img')).objectFit,
      condensedCard: box('.condensed-quote'),
      ancSpacer: box('.ancspacer'), ancImg: box('.ancspacer-img'),
      ancBelow: Math.round(
        document.querySelector('.ancspacer').getBoundingClientRect().bottom -
        document.querySelector('.ancspacer-img').getBoundingClientRect().bottom),
      cardFit: getComputedStyle(document.querySelector('.card-img')).objectFit,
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

  // Short-title article card (title + excerpt <= 60 chars, audit
  // 0.9.43 P1-1): same verdict — cover frame only, card full width.
  assert.equal(r.shortCardIsFrame, false, 'short-title article card is not a frame');
  assert.equal(r.shortArticleFrames, 1, 'exactly one frame inside short article card');
  assert.ok(Math.abs(r.shortArticleCover.w - 470) <= 3, `short article cover width ~470, got ${r.shortArticleCover.w}`);
  assert.ok(r.shortArticleCard.w >= 935, `short article card stays full width, got ${r.shortArticleCard.w}`);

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

  // New-DOM self-spacer multi frame (phaseAW below-image blank):
  // frame is relative h-0 + inline padding-bottom %, whose %
  // resolves against the 941px column, not the capped frame
  // width, and max-height caps only the h-0 content box. Before
  // the fix: width synced to cap*ratio (402px) but height stayed
  // 124.446% of the column (1171px) around cap-height images.
  // One-way geometry now: spacer neutralised, height from
  // aspect-ratio, so frame height == cap and no blank below.
  assert.ok(r.selfSpacerFrame.cls.includes('omx-ratio-frame'),
    `self-spacer frame ratio-tagged, got ${r.selfSpacerFrame.cls}`);
  assert.ok(Math.abs(r.selfSpacerFrame.w - cap * (100 / 124.446)) <= 4,
    `self-spacer frame width ~cap*ratio, got ${r.selfSpacerFrame.w}`);
  assert.ok(Math.abs(r.selfSpacerFrame.h - cap) <= 3,
    `self-spacer frame height ~cap ${cap}, got ${r.selfSpacerFrame.h}`);
  assert.ok(r.selfSpacerBelow <= 2,
    `self-spacer belowBlank <= 2, got ${r.selfSpacerBelow}`);
  assert.ok(r.selfSpacerImg.h >= cap - 4,
    `self-spacer img fills frame height, got ${r.selfSpacerImg.h}`);

  // Calc-form spacer (padding-bottom: calc(77.4698% - 3.099px)):
  // previously unparsed, so no ratio verdict and the frame kept
  // full column width x 726px around capped images.
  assert.ok(r.calcSpacerFrame.cls.includes('omx-ratio-frame'),
    `calc-spacer frame ratio-tagged, got ${r.calcSpacerFrame.cls}`);
  assert.ok(Math.abs(r.calcSpacerFrame.w - cap * (100 / 77.4698)) <= 4,
    `calc-spacer frame width ~cap*ratio, got ${r.calcSpacerFrame.w}`);
  assert.ok(Math.abs(r.calcSpacerFrame.h - cap) <= 3,
    `calc-spacer frame height ~cap ${cap}, got ${r.calcSpacerFrame.h}`);
  assert.ok(r.calcSpacerBelow <= 2,
    `calc-spacer belowBlank <= 2, got ${r.calcSpacerBelow}`);
  // Landscape carousel slides in imposed 1.176-aspect cells
  // (phaseBB user report): contain letterboxed 61-93px blank
  // below the painted image; multi cells cover like native.
  assert.equal(r.landFit, 'cover', `multi slide img cover, got ${r.landFit}`);
  assert.equal(r.cardFit, 'cover', `card img cover, got ${r.cardFit}`);

  // Condensed quote thumb (w-24 shrink-0 aspect-square in a row
  // beside quoted text): frame IS the thumb box; the regular
  // single-frame width ballooned it to 425px square (phaseBB).
  assert.ok(Math.abs(r.condensedThumb.w - 96) <= 3,
    `condensed thumb stays 96px, got ${r.condensedThumb.w}`);
  assert.ok(Math.abs(r.condensedThumb.h - 96) <= 3,
    `condensed thumb square, got ${r.condensedThumb.h}`);
  assert.equal(r.condensedFit, 'cover', `condensed thumb cover, got ${r.condensedFit}`);
  assert.ok(r.condensedCard.w >= 900,
    `condensed quote card not shrunk around thumb, got ${r.condensedCard.w}`);

  // Ancestor spacer above the carousel track (phaseBD screenshot:
  // media row ends ~y360, action bar ~y785): the spacer reserves
  // 75% of the column while slides are height-capped. The spacer
  // box itself must be capped, no blank below the slides.
  assert.ok(r.ancSpacer.h <= cap + 3,
    `ancestor spacer height <= cap ${cap}, got ${r.ancSpacer.h}`);
  assert.ok(r.ancBelow <= 4,
    `ancestor spacer belowBlank <= 4, got ${r.ancBelow}`);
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
  assert.ok(Math.abs(normal.left.w - 256) <= 2, `left ~256 (scrollbar gutter), got ${normal.left.w}`);
  // Right column min-width 320 (16% of 1600 = 256 truncated
  // follow buttons); centre absorbs the difference.
  assert.equal(normal.aside.w, 320);
  assert.ok(Math.abs(normal.main.w - 1024) <= 16, `main ~1024 (scrollbar gutter), got ${normal.main.w}`);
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

// v0.9.40 video letterbox regression (real-X phaseAB): wide
// column (1700px) + short viewport (854px, 50vh cap = 427px) is
// where width/height desync distorted frames (16:9 at 455x427 /
// 910x427) and single videos were mis-tagged multi via their
// poster <img>. Real <video> structure per case; intrinsic sizes
// stubbed (offline fixture, no video file), container aspect set
// the way X sets it. Expected: frame width =
// min(scale * column, column, cap * ratio), height = width /
// ratio, video box = frame box (no letterbox), height <= cap.
function videoFixture(layout) {
  const post = (id, cls, inner) => `
  <div role="article" data-case="${cls}"><article role="none">
    <div><a href="/alice"><span>Alice</span></a>
    <a href="/alice/status/${id}"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">post ${cls}</div>
    ${inner}
    <div role="group" aria-label="1 回复、2 点赞">
      <button class="x-engagement-button">like</button>
    </div>
  </article></div>`;
  const videoCase = (cls, ar, w, h, poster) => `<div class="flex">
    <div class="${cls}-frame relative w-full overflow-hidden" style="aspect-ratio: ${ar}">
      <div class="absolute inset-0">
        <img class="${cls}-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
          data-nw="${w}" data-nh="${h}" src="${poster}">
        <video class="${cls}-video absolute inset-0 w-full h-full"
          data-w="${w}" data-h="${h}" poster="${poster}"></video>
        <button class="${cls}-play" aria-label="播放此视频"
          style="position:absolute;right:8px;bottom:8px;width:40px;height:40px">▶</button>
      </div>
    </div>
  </div>`;
  const thumb = 'https://pbs.twimg.com/amplify_video_thumb/123/img/poster.jpg';
  // Real old-DOM player chain (phaseAC evidence): inner absolute
  // frame inside videoComponent (inline 100% sizing, >60 chars of
  // player chrome) inside videoPlayer/placementTracking inside
  // tweetPhoto inside an aspect spacer inside role=presentation.
  // Round 1 tagged only the inner layer; the outer 868x408 box
  // stayed full-size with controls anchored to its corner.
  const oldChain = (cls, containerAr, w, h) => `<div class="${cls}-wrap">
    <div role="presentation" class="${cls}-presentation" style="position:relative;display:flex">
      <div class="${cls}-frame ${cls}-spacer" style="position:relative;overflow:hidden;aspect-ratio:${containerAr};background:rgba(29,155,240,.1);width:100%">
        <div data-testid="tweetPhoto" class="${cls}-tweetPhoto" style="position:relative;width:100%;height:100%;display:flex">
          <div style="position:relative;display:flex;width:100%">
            <div style="position:relative;overflow:hidden;width:100%">
              <div class="absolute inset-0">
                <div data-testid="placementTracking" class="absolute inset-0" style="display:flex">
                  <div data-testid="videoPlayer" class="${cls}-player absolute inset-0" style="display:flex">
                    <div style="position:relative;overflow:hidden;width:100%">
                      <div class="absolute inset-0">
                        <div data-testid="videoComponent" class="${cls}-component" style="height:100%;position:relative;transform:translateZ(0);width:100%">
                          <div class="${cls}-inner absolute inset-0">
                            <div style="position:relative;overflow:hidden;width:100%;height:100%">
                              <img class="${cls}-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
                                data-nw="${w}" data-nh="${h}" src="${thumb}">
                              <video class="${cls}-video absolute inset-0 w-full h-full"
                                data-w="${w}" data-h="${h}" poster="${thumb}"
                                style="object-fit:cover"></video>
                            </div>
                          </div>
                          <div style="position:absolute;left:0;top:0">player chrome: watch later, settings, captions, playback speed, quality, report</div>
                        </div>
                      </div>
                    </div>
                    <div class="${cls}-controls" style="position:absolute;right:0;bottom:0;width:180px;height:36px">0:04 / 0:59 fullscreen</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; }
  main { width: 1700px; }
  .flex { display: flex; } .flex-col { flex-direction: column; }
  .relative { position: relative; } .absolute { position: absolute; }
  .inset-0 { inset: 0; } .w-full { width: 100%; } .h-full { height: 100%; }
  .overflow-hidden { overflow: hidden; }
  img, video { display: block; }
</style></head><body>
<main>
${post(401, 'land', videoCase('land', '16/9', 1920, 1080, thumb))}
${post(402, 'port', videoCase('port', '9/16', 1080, 1920, thumb))}
${post(403, 'square', videoCase('square', '1/1', 600, 600, thumb))}
${post(404, 'ultra', videoCase('ultra', '64/27', 2560, 1080, thumb))}
${post(405, 'gif', videoCase('gif', '40/21', 1200, 630,
  'https://pbs.twimg.com/tweet_video_thumb/GIF1.jpg'))}
${post(406, 'multi', `<div class="flex flex-col">
  <div class="multi-frame relative w-full" style="aspect-ratio: 1700/800">
    <div class="absolute inset-0 overflow-hidden">
      <div class="multi-track flex h-full" style="width: 150%;overflow-x: auto">
        <div class="relative overflow-hidden" style="flex: 0 0 60%">
          <img class="multi-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
            data-nw="1920" data-nh="1080" src="${thumb}">
          <video class="multi-video absolute inset-0 w-full h-full"
            data-w="1920" data-h="1080" poster="${thumb}"></video>
        </div>
        <div class="relative overflow-hidden" style="flex: 0 0 60%">
          <a href="/alice/status/406/photo/2"><img class="multi-img absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/a.jpg"></a>
        </div>
        <div class="relative overflow-hidden" style="flex: 0 0 60%">
          <a href="/alice/status/406/photo/3"><img class="multi-img2 absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/b.jpg"></a>
        </div>
      </div>
    </div>
  </div>
</div>`)}
${post(407, 'spacer', `<div class="flex">
  <div class="spacer-frame relative w-full overflow-hidden">
    <div style="padding-bottom: 56.25%"></div>
    <div class="absolute inset-0">
      <div data-testid="tweetPhoto" class="relative w-full h-full">
        <img class="spacer-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
          data-nw="1920" data-nh="1080" src="${thumb}">
        <video class="spacer-video absolute inset-0 w-full h-full"
          data-w="1920" data-h="1080" poster="${thumb}"></video>
      </div>
    </div>
  </div>
</div>`)}
${post(408, 'plain', `<div class="flex">
  <div class="plain-frame relative w-full overflow-hidden" style="aspect-ratio: 16/9">
    <div class="absolute inset-0">
      <img class="plain-poster absolute inset-0 w-full h-full" alt=""
        data-nw="1920" data-nh="1080" src="https://pbs.twimg.com/media/plain.jpg">
      <button aria-label="播放此视频"
        style="position:absolute;left:50%;top:50%;width:56px;height:56px">▶</button>
      <span>0:42</span>
    </div>
  </div>
</div>`)}
${post(409, 'quoteWide', `<div role="link" class="quote-card">
    <div><a href="/bob"><span>Bob</span></a>
    <a href="/bob/status/4091"><time>2h</time></a></div>
    <div dir="auto" class="text-body font-normal">quoted portrait video</div>
    ${videoCase('quoteWide', '16/9', 1080, 1920, thumb)}
  </div>`)}
${post(411, 'oldDom', oldChain('oldDom', '868/408', 1920, 1080))}
${post(412, 'oldPort', oldChain('oldPort', '16/9', 1080, 1920))}
${post(413, 'multiGrid', `<div class="multiGrid-wrap">
  <div class="multiGrid-frame relative w-full overflow-hidden" style="aspect-ratio: 2/1">
    <div style="display:grid;grid-template-columns:1fr 1fr;height:100%">
      <div class="multiGrid-cell relative overflow-hidden">
        <div data-testid="tweetPhoto" style="position:relative;width:100%;height:100%">
          <img class="multiGrid-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
            data-nw="1080" data-nh="1920" src="${thumb}">
          <video class="multiGrid-video absolute inset-0 w-full h-full"
            data-w="1080" data-h="1920" poster="${thumb}"></video>
        </div>
      </div>
      <div class="relative overflow-hidden">
        <a href="/alice/status/413/photo/2"><img class="multiGrid-img absolute inset-0 w-full h-full" alt=""
          src="https://pbs.twimg.com/media/grid.jpg"></a>
      </div>
    </div>
  </div>
</div>`)}
${post(414, 'dupPoster', `<div class="flex">
  <div class="dupPoster-frame relative w-full overflow-hidden" style="aspect-ratio: 4/3">
    <div class="absolute inset-0">
      <img class="dupPoster-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
        data-nw="960" data-nh="720"
        src="https://pbs.twimg.com/amplify_video_thumb/777/img/x.jpg">
      <img class="dupPoster-poster2 absolute inset-0 w-full h-full" alt="嵌入式视频"
        data-nw="960" data-nh="720"
        src="https://pbs.twimg.com/amplify_video_thumb/777/img/x.jpg">
      <video class="dupPoster-video absolute inset-0 w-full h-full"
        data-w="960" data-h="720"
        poster="https://pbs.twimg.com/amplify_video_thumb/777/img/x.jpg"></video>
    </div>
  </div>
</div>`)}
${post(415, 'quoteImposed', `<div role="link" class="quoteImposed-card"
    style="aspect-ratio:16/9;overflow:hidden;position:relative">
    <div style="display:flex;flex-direction:column;height:100%">
      <div><a href="/bob"><span>Bob</span></a>
      <a href="/bob/status/4151"><time>2h</time></a></div>
      <div dir="auto" class="text-body font-normal">quoted portrait video in imposed card</div>
      <div class="quoteImposed-frame relative overflow-hidden" style="flex:1">
        <img class="quoteImposed-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
          data-nw="1080" data-nh="1920" src="${thumb}">
        <video class="quoteImposed-video absolute inset-0 w-full h-full"
          data-w="1080" data-h="1920" poster="${thumb}"></video>
      </div>
    </div>
  </div>`)}
${post(410, 'quotePort', `<div role="link" class="quote-card">
    <div><a href="/bob"><span>Bob</span></a>
    <a href="/bob/status/4101"><time>2h</time></a></div>
    <div dir="auto" class="text-body font-normal">quoted portrait video, no container aspect</div>
    <div class="flex">
      <div class="quotePort-frame relative w-full overflow-hidden">
        <div class="absolute inset-0">
          <img class="quotePort-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
            data-nw="1080" data-nh="1920" src="${thumb}">
          <video class="quotePort-video absolute inset-0 w-full h-full"
            data-w="1080" data-h="1920" poster="${thumb}"></video>
        </div>
      </div>
    </div>
  </div>`)}
${post(416, 'quotePure', `<div role="link" class="quote-card" style="display:flex">
    <div style="flex:1">
      <div><a href="/bob"><span>Bob</span></a>
      <a href="/bob/status/4161"><time>2h</time></a></div>
    </div>
    <div style="width:216px;flex:none">
      <div class="quotePure-frame relative w-full overflow-hidden" style="aspect-ratio: 9/16">
        <div class="absolute inset-0">
          <img class="quotePure-poster absolute inset-0 w-full h-full" alt="嵌入式视频"
            data-nw="1080" data-nh="1920" src="${thumb}">
          <video class="quotePure-video absolute inset-0 w-full h-full"
            data-w="1080" data-h="1920" poster="${thumb}"></video>
        </div>
      </div>
    </div>
  </div>`)}
${post(417, 'linkCard', `<div role="link" class="link-card">
    <a href="https://example.com/story">
      <div class="linkCard-frame relative w-full overflow-hidden" style="aspect-ratio: 16/9">
        <img class="linkCard-img absolute inset-0 w-full h-full" alt=""
          data-nw="1200" data-nh="675"
          src="https://pbs.twimg.com/card_img/417.jpg">
      </div>
      <div dir="auto" class="text-body font-normal">A link card title</div>
    </a>
  </div>`)}
${post(418, 'timeOnly', `<div role="link" class="time-card">
    <a href="/alice/status/418"><time>1h</time></a>
  </div>
  ${videoCase('timeOnly', '16/9', 1920, 1080, thumb)}`)}
${post(419, 'quoteMulti', `<div role="link" class="quoteMulti-card"
    style="border:1px solid #333;border-radius:16px;padding:12px">
    <div><a href="/bob"><span>Bob</span></a>
    <a href="/bob/status/4191"><time>2h</time></a></div>
    <div dir="auto" class="text-body font-normal quoteMulti-text">quoted double vertical photos</div>
    <div class="quoteMulti-frame relative w-full overflow-hidden" style="aspect-ratio: 1/1">
      <div style="display:grid;grid-template-columns:1fr 1fr;height:100%">
        <div class="relative overflow-hidden">
          <a href="/bob/status/4191/photo/1"><img class="absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/qm1.jpg"></a>
        </div>
        <div class="relative overflow-hidden">
          <a href="/bob/status/4191/photo/2"><img class="absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/qm2.jpg"></a>
        </div>
      </div>
    </div>
  </div>`)}
${post(420, 'quoteMultiLong', `<div role="link" class="quoteMultiLong-card"
    style="border:1px solid #333;border-radius:16px;padding:12px">
    <div><a href="/bob"><span>Bob</span></a>
    <a href="/bob/status/4201"><time>2h</time></a></div>
    <div dir="auto" class="text-body font-normal quoteMultiLong-text">${'A long quoted post that needs a readable measure and must not be squeezed into the portrait media width. '.repeat(6)}</div>
    <div class="quoteMultiLong-frame relative w-full overflow-hidden" style="aspect-ratio: 3/4">
      <div style="display:grid;grid-template-columns:1fr 1fr;height:100%">
        <div class="relative overflow-hidden">
          <a href="/bob/status/4201/photo/1"><img class="absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/ql1.jpg"></a>
        </div>
        <div class="relative overflow-hidden">
          <a href="/bob/status/4201/photo/2"><img class="absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/ql2.jpg"></a>
        </div>
      </div>
    </div>
  </div>`)}
</main>
<div id="result">pending</div>
<script>
  // Intrinsic sizes: no video file / remote poster offline, so
  // stub the properties classify reads (videoWidth, naturalWidth).
  document.querySelectorAll('video[data-w]').forEach((v) => {
    Object.defineProperty(v, 'videoWidth', { value: +v.dataset.w });
    Object.defineProperty(v, 'videoHeight', { value: +v.dataset.h });
  });
  document.querySelectorAll('img[data-nw]').forEach((img) => {
    Object.defineProperty(img, 'naturalWidth', { value: +img.dataset.nw });
    Object.defineProperty(img, 'naturalHeight', { value: +img.dataset.nh });
  });
  const store = new Map();
  store.set('ohmyx.settings.v1', { layout: ${JSON.stringify(layout)} });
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
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height),
             x: Math.round(r.x), right: Math.round(r.right),
             top: Math.round(r.top), bottom: Math.round(r.bottom),
             cls: el.className,
             ratio: el.style.getPropertyValue('--omx-frame-ratio-num') || null };
  };
  const measure = (cls, root = document) => ({
    // Outermost tagged frame for the case's video (old-DOM chain:
    // the wrapper, not the inner spacer/player layers).
    frame: box(
      root.querySelector('.' + cls + '-video')?.closest('.omx-media-frame') ||
        root.querySelector('.' + cls + '-frame'),
    ),
    video: box(root.querySelector('.' + cls + '-video')),
    poster: box(root.querySelector('.' + cls + '-poster')),
    posterFit: (() => {
      const img = root.querySelector('.' + cls + '-poster');
      if (!img) return null;
      const cs = getComputedStyle(img);
      return { objectFit: cs.objectFit, maxHeight: cs.maxHeight };
    })(),
    play: box(root.querySelector('.' + cls + '-play')),
    videoFit: (() => {
      const v = root.querySelector('.' + cls + '-video');
      return v ? getComputedStyle(v).objectFit : null;
    })(),
  });
  setTimeout(() => {
    const cases = {};
    for (const cls of ['land','port','square','ultra','gif','multi','spacer','plain','quoteWide','quotePort','oldDom','oldPort','multiGrid','dupPoster','quoteImposed']) {
      cases[cls] = measure(cls);
    }
    const track = document.querySelector('.multi-track');
    track.scrollLeft = 120;
    cases.multiTrack = {
      overflowX: getComputedStyle(track).overflowX,
      scrollLeft: track.scrollLeft,
      scrollWidth: track.scrollWidth, clientWidth: track.clientWidth,
      cls: track.className,
    };
    cases.oldDomAncestors = {
      wrap: box(document.querySelector('.oldDom-wrap')),
      presentation: box(document.querySelector('.oldDom-presentation')),
      spacer: box(document.querySelector('.oldDom-spacer')),
      tweetPhoto: box(document.querySelector('.oldDom-tweetPhoto')),
      player: box(document.querySelector('.oldDom-player')),
      component: box(document.querySelector('.oldDom-component')),
      controls: box(document.querySelector('.oldDom-controls')),
    };
    cases.multiGridCell = box(document.querySelector('.multiGrid-cell'));
    // Quote-frame scope sync (finding 7): pure-media quote thumb
    // is tagged, link-card cover and own frame beside a
    // time-only card are not.
    // Quote-box shrink (0.9.47): height-capped wide-quote media
    // must shrink the bordered card to the media width (floored
    // for long text); condensed pure-media quote keeps its box.
    const quoteBox = (cls, root = document) => {
      const card = root.querySelector('.' + cls + '-card');
      const frame = root.querySelector('.' + cls + '-frame');
      const text = root.querySelector('.' + cls + '-text');
      if (!card || !frame) return null;
      const cr = card.getBoundingClientRect();
      const fr = frame.getBoundingClientRect();
      return {
        cardW: Math.round(cr.width), frameW: Math.round(fr.width),
        frameH: Math.round(fr.height),
        blankRight: Math.round(cr.right - fr.right),
        blankLeft: Math.round(fr.left - cr.left),
        tagged: card.classList.contains('omx-quote-box-capped'),
        varW: card.style.getPropertyValue('--omx-quote-box-w') || null,
        textW: text ? Math.round(text.getBoundingClientRect().width) : null,
        textOverflow: text ? text.scrollWidth - text.clientWidth : null,
      };
    };
    cases.quoteMultiBox = quoteBox('quoteMulti');
    cases.quoteMultiLongBox = quoteBox('quoteMultiLong');
    cases.quoteWideBox = (() => {
      const card = document.querySelector('[data-case="quoteWide"] .quote-card');
      const frame = document.querySelector('.quoteWide-frame');
      if (!card || !frame) return null;
      const cr = card.getBoundingClientRect();
      const fr = frame.getBoundingClientRect();
      return { cardW: Math.round(cr.width), frameW: Math.round(fr.width),
        blankRight: Math.round(cr.right - fr.right),
        tagged: card.classList.contains('omx-quote-box-capped') };
    })();
    cases.quotePureBox = (() => {
      const card = document.querySelector('[data-case="quotePure"] .quote-card');
      if (!card) return null;
      return { cardW: Math.round(card.getBoundingClientRect().width),
        tagged: card.classList.contains('omx-quote-box-capped') };
    })();
    cases.quoteFrameTags = {
      quotePure: !!document.querySelector('[data-case="quotePure"] .omx-quote-frame'),
      linkCard: !!document.querySelector('[data-case="linkCard"] .omx-quote-frame'),
      timeOnly: !!document.querySelector('[data-case="timeOnly"] .omx-quote-frame'),
    };
    // Popup clone: portrait frame must shrink to 52vh * ratio
    // instead of the fixed 680x52vh letterbox box; GIF poster
    // gets contain/max-height like the video. Disable the rise
    // animation first: under virtual time the 600ms measure can
    // land mid-animation, and getBoundingClientRect then reports
    // the scale(.92) start size (626px for a 680px frame).
    const noAnim = document.createElement('style');
    noAnim.textContent = '.omx-tweet-popup .omx-tp-modal{animation:none!important}';
    document.head.appendChild(noAnim);
    document.querySelector('[data-case="port"] .text-body').click();
    setTimeout(() => {
      const popup = document.querySelector('.omx-tweet-popup');
      cases.popupPort = popup && !popup.hidden ? measure('port', popup) : null;
      popup?.querySelector('.omx-tp-close')?.click();
      document.querySelector('[data-case="gif"] .text-body').click();
      setTimeout(() => {
        const popup2 = document.querySelector('.omx-tweet-popup');
        cases.popupGif = popup2 && !popup2.hidden ? measure('gif', popup2) : null;
        popup2?.querySelector('.omx-tp-close')?.click();
        document.querySelector('[data-case="oldPort"] .text-body').click();
        setTimeout(() => {
        const popup3 = document.querySelector('.omx-tweet-popup');
        cases.popupOldPort = popup3 && !popup3.hidden ? {
          ...measure('oldPort', popup3),
          wrap: box(popup3.querySelector('.oldPort-wrap')),
          presentation: box(popup3.querySelector('.oldPort-presentation')),
          spacer: box(popup3.querySelector('.oldPort-spacer')),
          player: box(popup3.querySelector('.oldPort-player')),
          component: box(popup3.querySelector('.oldPort-component')),
          controls: box(popup3.querySelector('.oldPort-controls')),
        } : null;
        popup3?.querySelector('.omx-tp-close')?.click();
        document.querySelector('[data-case="quoteMulti"] .text-body').click();
        setTimeout(() => {
        const popup4 = document.querySelector('.omx-tweet-popup');
        cases.popupQuoteMultiBox = popup4 && !popup4.hidden
          ? quoteBox('quoteMulti', popup4) : null;
        popup4?.querySelector('.omx-tp-close')?.click();
        // Ratchet-down guard (Gemini audit): raising the height
        // cap must grow the shrunk quote box back — the frame's
        // 100% is clamped by the shrunk card, so only the
        // un-clamped cap*ratio formula floor can recover it.
        document.documentElement.style.setProperty('--omx-image-max-height', '80vh');
        window.dispatchEvent(new Event('resize'));
        setTimeout(() => {
        cases.quoteMultiBoxCapUp = quoteBox('quoteMulti');
        document.getElementById('result').textContent = JSON.stringify({
          innerWidth: window.innerWidth, innerHeight: window.innerHeight,
          column: Math.round(document.querySelector('main').getBoundingClientRect().width),
          cases,
        });
        }, 900);
        }, 600);
        }, 600);
      }, 600);
    }, 600);
  }, 400);
</script>
</body></html>`;
}

test('video geometry: aspect-synced frames, no letterbox, wide column short viewport', async (t) => {
  if (!chrome) {
    t.skip('headless Chromium not available');
    return;
  }
  const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'omx-geometry-video-'));
  await writeFile(join(dir, 'bundle.js'), bundle);
  const base = {
    enabled: true, leftPct: 16, centerPct: 68, rightPct: 16,
    hideLeft: false, hideSidebar: false, fullWidth: false,
    centerFill: true, align: 'left', rightGap: 16,
    // defaultsMigrated: imageScale 1 is a legacy default that
    // config migration would otherwise rewrite to 0.5.
    imageScale: 0.5, imageMaxHeight: 50, navDensity: 'default',
    defaultsMigrated: true,
  };
  const runCase = async (layout) => {
    await writeFile(join(dir, 'f.html'), videoFixture(layout));
    const { stdout } = await run(chrome, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--window-size=1900,854', '--virtual-time-budget=9000',
      '--dump-dom', `file://${join(dir, 'f.html')}`,
    ], { timeout: 60000 });
    const m = stdout.match(/<div id="result">(\{.*?\})<\/div>/s);
    assert.ok(m, 'video fixture reports');
    return JSON.parse(m[1]);
  };
  // Aspect per case; expected width/height derive from the
  // measured column + viewport (headless window-size is not the
  // exact viewport): width = min(scale * column, column,
  // cap * aspect) scaled, min(column, cap * aspect) full-width,
  // height = width / aspect, cap = 50vh.
  const aspects = {
    land: 16 / 9, port: 9 / 16, square: 1, ultra: 64 / 27,
    gif: 40 / 21, multi: 1700 / 800, spacer: 16 / 9, plain: 16 / 9,
    // quoteWide: container 16/9 around a portrait video syncs to
    // intrinsic (frame is ours to size); quoteImposed keeps the
    // card-imposed 16/9 and cover-fills.
    quoteWide: 9 / 16, quotePort: 9 / 16,
    oldDom: 16 / 9, oldPort: 9 / 16, multiGrid: 2,
    dupPoster: 4 / 3, quoteImposed: 16 / 9,
  };
  for (const [name, layout, scale] of [
    ['scale 0.5', base, 0.5],
    ['scale 1', { ...base, imageScale: 1 }, 1],
    ['fullWidthMedia', { ...base, fullWidthMedia: true }, Infinity],
  ]) {
    const r = await runCase(layout);
    const cap = r.innerHeight / 2;
    assert.ok(Math.abs(r.column - 1700) <= 3, `${name} column ~1700, got ${r.column}`);
    for (const [cls, aspect] of Object.entries(aspects)) {
      const w = Math.min(scale * r.column, r.column, cap * aspect);
      const h = w / aspect;
      const c = r.cases[cls];
      assert.ok(c.frame, `${name} ${cls} has frame`);
      assert.ok(Math.abs(c.frame.w - w) <= 3,
        `${name} ${cls} frame width ~${Math.round(w)}, got ${c.frame.w} (${c.frame.cls})`);
      assert.ok(Math.abs(c.frame.h - h) <= 3,
        `${name} ${cls} frame height ~${Math.round(h)}, got ${c.frame.h}`);
      assert.ok(c.frame.h <= cap + 2, `${name} ${cls} height <= cap ${cap}`);
      assert.ok(Math.abs(c.frame.w / c.frame.h - aspect) <= 0.02,
        `${name} ${cls} frame aspect ~${aspect.toFixed(3)}, got ${(c.frame.w / c.frame.h).toFixed(3)}`);
      assert.ok(c.frame.cls.includes('omx-ratio-frame'),
        `${name} ${cls} ratio-tagged (${c.frame.cls})`);
      assert.ok(Math.abs(parseFloat(c.frame.ratio) - aspect) <= 0.01,
        `${name} ${cls} ratio var ~${aspect.toFixed(3)}, got ${c.frame.ratio}`);
      if (cls === 'multi' || cls === 'multiGrid') {
        assert.ok(c.frame.cls.includes('omx-multi-photo'), `${name} ${cls} tagged multi`);
      } else {
        assert.ok(!c.frame.cls.includes('omx-multi-photo'),
          `${name} ${cls} single video not multi (${c.frame.cls})`);
      }
      if (c.video && (cls === 'multi' || cls === 'multiGrid')) {
        // A carousel slide fills the container height, not its
        // width (slides page horizontally inside the frame).
        assert.ok(Math.abs(c.video.h - c.frame.h) <= 3 && c.video.w <= c.frame.w,
          `${name} multi slide ${c.video.w}x${c.video.h} inside frame ${c.frame.w}x${c.frame.h}`);
      } else if (c.video) {
        assert.ok(Math.abs(c.video.w - c.frame.w) <= 3 && Math.abs(c.video.h - c.frame.h) <= 3,
          `${name} ${cls} video box ${c.video.w}x${c.video.h} fills frame ${c.frame.w}x${c.frame.h}`);
      }
    }
    // Controls stay inside the synced frame.
    const land = r.cases.land;
    assert.ok(land.play.w > 0 && land.play.right <= land.frame.right + 1,
      `${name} play button inside frame`);
    // Old-DOM chain: every player ancestor shrinks with the frame
    // (no reserved 868x408-style blank), controls inside it.
    const od = r.cases.oldDom;
    for (const [layer, b] of Object.entries(r.cases.oldDomAncestors)) {
      if (layer === 'controls') continue;
      assert.ok(Math.abs(b.w - od.frame.w) <= 3 && Math.abs(b.h - od.frame.h) <= 3,
        `${name} oldDom ${layer} ${b.w}x${b.h} == frame ${od.frame.w}x${od.frame.h}`);
    }
    const ctl = r.cases.oldDomAncestors.controls;
    assert.ok(ctl.right <= od.frame.right + 1 && ctl.bottom <= od.frame.bottom + 1,
      `${name} oldDom controls inside frame (right ${ctl.right}/${od.frame.right}, bottom ${ctl.bottom}/${od.frame.bottom})`);
    assert.equal(od.videoFit, 'contain', `${name} oldDom single video contain`);
    // Multi grid cell: portrait video cover-fills its cell.
    const mg = r.cases.multiGrid;
    assert.equal(mg.videoFit, 'cover', `${name} multiGrid video cover`);
    assert.equal(mg.posterFit.objectFit, 'cover', `${name} multiGrid poster cover`);
    assert.ok(Math.abs(mg.video.w - r.cases.multiGridCell.w) <= 3 &&
      Math.abs(mg.video.h - r.cases.multiGridCell.h) <= 3,
      `${name} multiGrid video fills cell`);
    assert.equal(r.cases.multi.videoFit, 'cover', `${name} carousel slide video cover`);
    // Imposed quote aspect: cover-fill, tagged; synced quote: contain.
    assert.ok(r.cases.quoteImposed.frame.cls.includes('omx-cover-frame'),
      `${name} quoteImposed cover-tagged (${r.cases.quoteImposed.frame.cls})`);
    assert.equal(r.cases.quoteImposed.videoFit, 'cover', `${name} quoteImposed video cover`);
    assert.equal(r.cases.quoteWide.videoFit, 'contain', `${name} quoteWide synced contain`);
    assert.equal(r.cases.quoteFrameTags.quotePure, true,
      `${name} pure-media quote frame tagged omx-quote-frame`);
    assert.equal(r.cases.quoteFrameTags.linkCard, false,
      `${name} link-card cover not a quote frame`);
    assert.equal(r.cases.quoteFrameTags.timeOnly, false,
      `${name} own frame beside time-only card not a quote frame`);
    // Quote-box shrink (0.9.47): double-vertical multi frame
    // caps at cap * 1 = ~427 in the 1700 column; the bordered
    // card must shrink to frame + padding/border instead of
    // leaving ~1250px blank inside its right border.
    const qm = r.cases.quoteMultiBox;
    assert.ok(qm, `${name} quoteMulti box measured`);
    assert.equal(qm.tagged, true, `${name} quoteMulti card shrink-tagged`);
    assert.ok(Math.abs(qm.frameW - cap) <= 3,
      `${name} quoteMulti frame ~cap ${Math.round(cap)}, got ${qm.frameW}`);
    assert.ok(Math.abs(qm.cardW - (qm.frameW + 26)) <= 3,
      `${name} quoteMulti card ${qm.cardW} == frame ${qm.frameW} + chrome`);
    assert.ok(qm.blankRight <= 16 && qm.blankLeft <= 16,
      `${name} quoteMulti blanks L${qm.blankLeft}/R${qm.blankRight} are padding only`);
    assert.ok(qm.textW <= qm.cardW - 24 && qm.textOverflow <= 1,
      `${name} quoteMulti text wraps in box (w ${qm.textW}, overflow ${qm.textOverflow})`);
    // Long quoted text: box floors at 600 inner instead of
    // squeezing into the 3/4 frame (~320), still far below the
    // 1700 column.
    const ql = r.cases.quoteMultiLongBox;
    assert.ok(ql, `${name} quoteMultiLong box measured`);
    assert.equal(ql.tagged, true, `${name} quoteMultiLong card shrink-tagged`);
    assert.ok(Math.abs(ql.frameW - cap * 3 / 4) <= 3,
      `${name} quoteMultiLong frame ~${Math.round(cap * 3 / 4)}, got ${ql.frameW}`);
    assert.ok(ql.cardW >= 600 + 26 - 3 && ql.cardW <= 600 + 26 + 3,
      `${name} quoteMultiLong card floored ~626, got ${ql.cardW}`);
    assert.ok(ql.textW >= 540 && ql.textOverflow <= 1,
      `${name} quoteMultiLong text readable (w ${ql.textW}, overflow ${ql.textOverflow})`);
    // Condensed pure-media quote: thumb beside text, box untouched.
    assert.equal(r.cases.quotePureBox.tagged, false,
      `${name} condensed quote box not shrunk`);
    assert.ok(r.cases.quotePureBox.cardW > 1600,
      `${name} condensed quote card full width, got ${r.cases.quotePureBox.cardW}`);
    // Single wide-quote video: shrinks only when the frame width
    // is stable under the shrink (scale 1 / full-media); at
    // scale 0.5 the % width would spiral, box stays full.
    const qw = r.cases.quoteWideBox;
    if (name === 'scale 0.5') {
      assert.equal(qw.tagged, false, `${name} scaled single quote box not shrunk`);
      assert.ok(qw.cardW > 1600, `${name} scaled single quote card full, got ${qw.cardW}`);
    } else {
      assert.equal(qw.tagged, true, `${name} single quote box shrink-tagged`);
      assert.ok(qw.cardW <= 340 && qw.blankRight <= 64,
        `${name} single quote card ${qw.cardW} hugs frame ${qw.frameW} (blankR ${qw.blankRight})`);
    }
    // Popup clone: quote card shrinks to the popup-capped frame
    // (52vh * 1) + chrome, no large blank inside the border.
    const pq = r.cases.popupQuoteMultiBox;
    assert.ok(pq, `${name} popup quoteMulti box measured`);
    assert.equal(pq.tagged, true, `${name} popup quote card shrink-tagged`);
    assert.ok(pq.blankRight <= 20 && pq.blankLeft <= 20,
      `${name} popup quote blanks L${pq.blankLeft}/R${pq.blankRight} are padding only`);
    assert.ok(Math.abs(pq.cardW - (pq.frameW + 26)) <= 4,
      `${name} popup quote card ${pq.cardW} == frame ${pq.frameW} + chrome`);
    assert.ok(pq.textOverflow <= 1,
      `${name} popup quote text no overflow (${pq.textOverflow})`);
    const qu = r.cases.quoteMultiBoxCapUp;
    assert.ok(qu, `${name} quoteMulti cap-up box measured`);
    assert.equal(qu.tagged, true, `${name} quoteMulti still shrink-tagged after cap up`);
    assert.ok(Math.abs(qu.frameW - r.innerHeight * 0.8) <= 4,
      `${name} quoteMulti frame grows to 80vh cap ${Math.round(r.innerHeight * 0.8)}, got ${qu.frameW}`);
    assert.ok(Math.abs(qu.cardW - (qu.frameW + 26)) <= 4 && qu.blankRight <= 16,
      `${name} quoteMulti card grows with frame (${qu.cardW} vs frame ${qu.frameW}, blankR ${qu.blankRight})`);
    // Carousel still scrolls horizontally inside the shrunk frame.
    assert.equal(r.cases.multiTrack.overflowX, 'auto', `${name} track overflow-x auto`);
    assert.ok(r.cases.multiTrack.scrollWidth > r.cases.multiTrack.clientWidth,
      `${name} track content overflows`);
    assert.ok(r.cases.multiTrack.scrollLeft > 0,
      `${name} track scrolls, scrollLeft ${r.cases.multiTrack.scrollLeft}`);
    // GIF poster geometry matches the video: contain + height cap.
    assert.equal(r.cases.gif.posterFit.objectFit, 'contain', `${name} gif poster contain`);
    assert.ok(Math.abs(parseFloat(r.cases.gif.posterFit.maxHeight) - cap) <= 2,
      `${name} gif poster max-height ~cap, got ${r.cases.gif.posterFit.maxHeight}`);
    // Popup clone: portrait shrinks to 52vh * 9/16 wide, 52vh
    // tall (was fixed 680x52vh, fill 0.354); GIF caps at 680
    // wide with synced height and poster contain/max-height.
    const popupCap = r.innerHeight * 0.52;
    const pp = r.cases.popupPort;
    assert.ok(pp?.frame, `${name} popup portrait frame`);
    assert.ok(Math.abs(pp.frame.w - popupCap * 9 / 16) <= 6,
      `${name} popup portrait width ~${Math.round(popupCap * 9 / 16)}, got ${pp.frame.w}`);
    assert.ok(Math.abs(pp.frame.h - popupCap) <= 6,
      `${name} popup portrait height ~${Math.round(popupCap)}, got ${pp.frame.h}`);
    assert.ok(Math.abs(pp.frame.w / pp.frame.h - 9 / 16) <= 0.02,
      `${name} popup portrait aspect ~0.563, got ${(pp.frame.w / pp.frame.h).toFixed(3)}`);
    assert.ok(Math.abs(pp.video.w - pp.frame.w) <= 3 && Math.abs(pp.video.h - pp.frame.h) <= 3,
      `${name} popup portrait video fills frame`);
    const pg = r.cases.popupGif;
    assert.ok(pg?.frame, `${name} popup gif frame`);
    const gifW = Math.min(r.innerWidth * 0.64, 680, popupCap * 40 / 21);
    // Flex parent may shrink the definite width a few px; the
    // aspect must stay synced regardless.
    assert.ok(Math.abs(pg.frame.w - gifW) <= 10,
      `${name} popup gif width ~${Math.round(gifW)}, got ${pg.frame.w}`);
    assert.ok(Math.abs(pg.frame.h - pg.frame.w * 21 / 40) <= 3,
      `${name} popup gif height synced, got ${pg.frame.h} for width ${pg.frame.w}`);
    assert.equal(pg.posterFit.objectFit, 'contain', `${name} popup gif poster contain`);
    // Inner-chain fill caps the poster at 100% of the synced
    // frame (itself <= 52vh); either computed form is the cap.
    assert.ok(pg.posterFit.maxHeight === '100%' ||
      Math.abs(parseFloat(pg.posterFit.maxHeight) - popupCap) <= 2,
      `${name} popup gif poster max-height capped, got ${pg.posterFit.maxHeight}`);
    // Popup old-DOM portrait: no ancestor clips the frame — every
    // player ancestor box matches the synced portrait frame and
    // the controls land inside it (was 238x424 in a 285x134 strip).
    const po = r.cases.popupOldPort;
    assert.ok(po?.frame, `${name} popup oldPort frame`);
    assert.ok(Math.abs(po.frame.w - popupCap * 9 / 16) <= 6,
      `${name} popup oldPort width ~${Math.round(popupCap * 9 / 16)}, got ${po.frame.w}`);
    assert.ok(Math.abs(po.frame.h - popupCap) <= 6,
      `${name} popup oldPort height ~${Math.round(popupCap)}, got ${po.frame.h}`);
    for (const layer of ['wrap', 'presentation', 'spacer', 'player', 'component']) {
      const b = po[layer];
      assert.ok(b && Math.abs(b.w - po.frame.w) <= 3 && b.h >= po.frame.h - 3,
        `${name} popup oldPort ${layer} ${b?.w}x${b?.h} not clipping frame ${po.frame.w}x${po.frame.h}`);
    }
    assert.ok(Math.abs(po.video.w - po.frame.w) <= 3 && Math.abs(po.video.h - po.frame.h) <= 3,
      `${name} popup oldPort video fills frame`);
    assert.ok(po.controls.right <= po.frame.right + 1 && po.controls.bottom <= po.frame.bottom + 1,
      `${name} popup oldPort controls inside frame`);
  }
});

// Round 3 (real-X phaseAD residual, detail mixed carousel sid
// 2133060298819154072): fixed-size slides 225 + 301px in a
// full-column 918px frame left ~385px white space with dead
// prev/next arrows at the frame edges. Shrink-to-content fit:
// extent < column -> frame width ~= extent, centred, arrows
// hidden; extent overflow -> frame 100%, scrollable, arrows
// live; photo grid (cells % width) unchanged; %-sized slides
// never fit (shrinking would shrink the slides and iterate);
// ratio fit frame keeps its height; popup clone re-verdicts at
// popup geometry; resize narrower/wider restores/re-applies.
function carouselFitFixture(layout) {
  const post = (id, cls, inner) => `
  <div role="article" data-case="${cls}"><article role="none">
    <div><a href="/alice"><span>Alice</span></a>
    <a href="/alice/status/${id}"><time>1h</time></a></div>
    <div dir="auto" class="text-body font-normal">post ${cls}</div>
    ${inner}
    <div role="group" aria-label="1 回复、2 点赞">
      <button class="x-engagement-button">like</button>
    </div>
  </article></div>`;
  const thumb = 'https://pbs.twimg.com/amplify_video_thumb/123/img/poster.jpg';
  const arrows = (cls) => `
    <button class="${cls}-prev" aria-label="上一个"
      style="position:absolute;left:2px;top:50%;width:36px;height:36px">‹</button>
    <button class="${cls}-next" aria-label="下一步"
      style="position:absolute;right:2px;top:50%;width:36px;height:36px">›</button>`;
  const slide = (cls, style, media) => `
        <div class="${cls}-slide relative overflow-hidden" style="${style}">${media}</div>`;
  const videoSlide = (cls, style) => slide(cls, style, `
          <img class="${cls}-poster absolute inset-0 w-full h-full" alt="嵌入式视频" src="${thumb}">
          <video class="${cls}-video absolute inset-0 w-full h-full" poster="${thumb}"></video>`);
  const photoSlide = (cls, style, name) => slide(cls, style, `
          <a href="/alice/status/1/photo/2"><img class="${cls}-img absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/${name}.jpg"></a>`);
  const carousel = (cls, frameStyle, trackStyle, slides) => `<div class="flex flex-col">
  <div class="${cls}-frame relative w-full" style="${frameStyle}">
    <div class="${cls}-scroller absolute inset-0" style="overflow-x:auto;scroll-snap-type:x mandatory">
      <div class="${cls}-track flex h-full" style="${trackStyle}">${slides}
      </div>
    </div>${arrows(cls)}
  </div>
</div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; }
  main { width: 1700px; }
  .flex { display: flex; } .flex-col { flex-direction: column; }
  .relative { position: relative; } .absolute { position: absolute; }
  .inset-0 { inset: 0; } .w-full { width: 100%; } .h-full { height: 100%; }
  .overflow-hidden { overflow: hidden; }
  img, video { display: block; }
</style></head><body>
<main>
${post(507, 'spacerFit', `<div class="flex flex-col">
  <div class="spacerFit-frame relative w-full">
    <div style="padding-bottom:25%"></div>
    <div class="absolute inset-0">
      <div class="spacerFit-scroller flex h-full" style="margin:0 -14px;padding:0 16px;gap:6px;overflow-x:auto;scroll-snap-type:x mandatory">
        <div class="spacerFit-slide relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:225/402">
          <img class="spacerFit-poster absolute inset-0 w-full h-full" alt="嵌入式视频" src="${thumb}">
          <video class="spacerFit-video absolute inset-0 w-full h-full" poster="${thumb}"></video>
        </div>
        <div class="spacerFit-slide relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:301/402">
          <a href="/alice/status/507/photo/2"><img class="spacerFit-img absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/spacerfit.jpg"></a>
        </div>
      </div>
    </div>${arrows('spacerFit')}
  </div>
</div>`)}
${post(501, 'fit', carousel('fit', 'height:408px', 'gap:6px;width:max-content',
  videoSlide('fit', 'flex:none;height:402px;aspect-ratio:225/402') +
  photoSlide('fit', 'flex:none;height:402px;aspect-ratio:301/402', 'fit')))}
${post(502, 'over', carousel('over', 'height:408px', 'gap:6px;width:max-content',
  videoSlide('over', 'flex:none;height:402px;aspect-ratio:600/402') +
  photoSlide('over', 'flex:none;height:402px;aspect-ratio:600/402', 'over1') +
  photoSlide('over', 'flex:none;height:402px;aspect-ratio:600/402', 'over2')))}
${post(503, 'grid', `<div class="grid-wrap">
  <div class="grid-frame relative w-full overflow-hidden" style="aspect-ratio:2/1">
    <div style="display:grid;grid-template-columns:1fr 1fr;height:100%">
      <div class="grid-cell relative overflow-hidden">
        <div data-testid="tweetPhoto" style="position:relative;width:100%;height:100%">
          <img class="grid-poster absolute inset-0 w-full h-full" alt="嵌入式视频" src="${thumb}">
          <video class="grid-video absolute inset-0 w-full h-full" poster="${thumb}"></video>
        </div>
      </div>
      <div class="grid-cell2 relative overflow-hidden">
        <a href="/alice/status/503/photo/2"><img class="grid-img absolute inset-0 w-full h-full" alt=""
          src="https://pbs.twimg.com/media/grid2.jpg"></a>
      </div>
    </div>
  </div>
</div>`)}
${post(504, 'ratioFit', carousel('ratioFit', 'aspect-ratio:1700/800',
  'gap:6px;width:max-content;align-items:center',
  videoSlide('ratioFit', 'flex:none;height:402px;aspect-ratio:225/402') +
  photoSlide('ratioFit', 'flex:none;height:402px;aspect-ratio:301/402', 'ratioFit')))}
${post(505, 'pct', carousel('pct', 'height:408px', 'width:100%',
  videoSlide('pct', 'flex:0 0 30%;height:402px') +
  photoSlide('pct', 'flex:0 0 30%;height:402px', 'pct')))}
${post(506, 'bleed', `<div class="flex flex-col">
  <div class="bleed-frame relative w-full" style="height:408px">
    <div class="bleed-abs absolute inset-0">
      <div class="bleed-scroller flex h-full" style="margin:0 -14px;padding:0 16px;gap:6px;overflow-x:auto;scroll-snap-type:x mandatory">
        <div class="bleed-slide relative overflow-hidden" style="flex:0 0 auto;height:402px;aspect-ratio:225/402">
          <img class="bleed-poster absolute inset-0 w-full h-full" alt="嵌入式视频" src="${thumb}">
          <video class="bleed-video absolute inset-0 w-full h-full" poster="${thumb}"></video>
        </div>
        <div class="bleed-slide relative overflow-hidden" style="flex:0 0 auto;height:402px;aspect-ratio:301/402">
          <a href="/alice/status/506/photo/2"><img class="bleed-img absolute inset-0 w-full h-full" alt=""
            src="https://pbs.twimg.com/media/bleed.jpg"></a>
        </div>
      </div>
    </div>${arrows('bleed')}
  </div>
</div>`)}

${post(508, 'tall2', `<div class="flex flex-col">
  <nav class="tall2-nav">
    <div class="tall2-row flex" style="gap:6px">
      <div class="tall2-cell" style="flex:1;aspect-ratio:640/1026">
        <a href="/alice/status/508/photo/1" style="display:block;height:100%">
          <div class="relative overflow-hidden" style="height:100%">
            <img class="tall2-img absolute inset-0 w-full h-full" alt=""
              src="https://pbs.twimg.com/media/tall1.jpg">
          </div>
        </a>
      </div>
      <div class="tall2-cell2" style="flex:1;aspect-ratio:640/1026">
        <a href="/alice/status/508/photo/2" style="display:block;height:100%">
          <div class="relative overflow-hidden" style="height:100%">
            <img class="tall2-img2 absolute inset-0 w-full h-full" alt=""
              src="https://pbs.twimg.com/media/tall2.jpg">
          </div>
        </a>
      </div>
    </div>
  </nav>
</div>`)}

${post(509, 'spacerMulti', `<div class="flex flex-col">
  <div class="spacerMulti-frame relative w-full">
    <div style="padding-bottom:25%"></div>
    <div class="absolute inset-0">
      <div class="spacerMulti-scroller flex h-full" style="gap:6px;overflow-x:auto;scroll-snap-type:x mandatory">
        <div class="spacerMulti-slide relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:225/402">
          <div data-testid="tweetPhoto" class="relative w-full h-full">
            <img class="spacerMulti-poster absolute inset-0 w-full h-full" alt="嵌入式视频" src="${thumb}">
            <video class="spacerMulti-video absolute inset-0 w-full h-full" poster="${thumb}"></video>
          </div>
        </div>
        <div class="spacerMulti-slide relative overflow-hidden" style="flex:0 0 auto;height:100%;aspect-ratio:301/402">
          <a href="/alice/status/509/photo/2"><div data-testid="tweetPhoto" class="relative w-full h-full">
            <img class="spacerMulti-img absolute inset-0 w-full h-full" alt=""
              src="https://pbs.twimg.com/media/spacermulti.jpg">
          </div></a>
        </div>
      </div>
    </div>${arrows('spacerMulti')}
  </div>
</div>`)}
${post(510, 'spacerGrid', `<div class="flex flex-col">
  <div class="spacerGrid-frame relative w-full overflow-hidden">
    <div style="padding-bottom:50%"></div>
    <div class="absolute inset-0">
      <div style="display:grid;grid-template-columns:1fr 1fr;height:100%;gap:6px">
        <div class="relative overflow-hidden">
          <div data-testid="tweetPhoto" class="relative w-full h-full">
            <img class="spacerGrid-img absolute inset-0 w-full h-full" alt=""
              src="https://pbs.twimg.com/media/spacergrid1.jpg">
          </div>
        </div>
        <div class="relative overflow-hidden">
          <div data-testid="tweetPhoto" class="relative w-full h-full">
            <img class="spacerGrid-img2 absolute inset-0 w-full h-full" alt=""
              src="https://pbs.twimg.com/media/spacergrid2.jpg">
          </div>
        </div>
      </div>
    </div>
  </div>
</div>`)}
${post(511, 'singlePort', `<div class="flex flex-col">
  <div class="singlePort-frame relative w-full overflow-hidden">
    <div style="padding-bottom:177.78%"></div>
    <div class="absolute inset-0">
      <div data-testid="tweetPhoto" class="relative w-full h-full">
        <img class="singlePort-img absolute inset-0 w-full h-full" alt=""
          src="https://pbs.twimg.com/media/singleport.jpg">
      </div>
    </div>
  </div>
</div>`)}
</main>
<div id="result">pending</div>
<script>
  const store = new Map();
  store.set('ohmyx.settings.v1', { layout: ${JSON.stringify(layout)} });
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
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height),
             x: Math.round(r.x), right: Math.round(r.right),
             cls: el.className,
             display: getComputedStyle(el).display,
             fitW: el.style.getPropertyValue('--omx-frame-fit-w') || null };
  };
  const measure = (cls, root = document) => {
    const frame = root.querySelector('.' + cls + '-frame');
    const scroller = root.querySelector('.' + cls + '-scroller');
    return {
      frame: box(frame),
      prev: box(root.querySelector('.' + cls + '-prev')),
      next: box(root.querySelector('.' + cls + '-next')),
      slide: box(root.querySelector('.' + cls + '-slide')),
      scroller: scroller ? {
        scrollWidth: scroller.scrollWidth, clientWidth: scroller.clientWidth,
        scrollLeft: scroller.scrollLeft,
      } : null,
    };
  };
  (async () => {
    await wait(500);
    const out = { column: Math.round(document.querySelector('main').getBoundingClientRect().width) };
    for (const cls of ['fit', 'over', 'ratioFit', 'pct', 'bleed', 'spacerFit']) out[cls] = measure(cls);
    out.tall2 = {
      frame: box(document.querySelector('.tall2-nav')),
      cell: box(document.querySelector('.tall2-cell')),
      cell2: box(document.querySelector('.tall2-cell2')),
      img: box(document.querySelector('.tall2-img')),
      debug: document.querySelector('.tall2-nav')?.dataset.omxExtentDebug || null,
    };
    out.grid = {
      frame: box(document.querySelector('.grid-frame')),
      cell: box(document.querySelector('.grid-cell')),
      cell2: box(document.querySelector('.grid-cell2')),
    };
    // Overflow carousel still pages.
    const overScroller = document.querySelector('.over-scroller');
    overScroller.scrollLeft = 200;
    out.overScrollLeft = overScroller.scrollLeft;
    overScroller.scrollLeft = 0;
    // Popup clone of the fit post: re-verdict at popup geometry.
    // Rise animation off (see video fixture): rects must not be
    // read at the scale(.92) start size under virtual time.
    const noAnim = document.createElement('style');
    noAnim.textContent = '.omx-tweet-popup .omx-tp-modal{animation:none!important}';
    document.head.appendChild(noAnim);
    document.querySelector('[data-case="fit"] .text-body').click();
    await wait(1000);
    let popup = document.querySelector('.omx-tweet-popup');
    out.popupFit = popup && !popup.hidden ? measure('fit', popup) : null;
    popup?.querySelector('.omx-tp-close')?.click();
    await wait(200);
    // Popup clone of the overflow post: arrows live, scrollable.
    document.querySelector('[data-case="over"] .text-body').click();
    await wait(1000);
    popup = document.querySelector('.omx-tweet-popup');
    out.popupOver = popup && !popup.hidden ? measure('over', popup) : null;
    popup?.querySelector('.omx-tp-close')?.click();
    await wait(200);
    // Resize narrower than the extent: fit drops, arrows return.
    document.querySelector('main').style.width = '400px';
    window.dispatchEvent(new Event('resize'));
    await wait(800);
    out.fitNarrow = measure('fit');
    // Resize back: fit re-applies, arrows hide again.
    document.querySelector('main').style.width = '1700px';
    window.dispatchEvent(new Event('resize'));
    await wait(800);
    out.fitWide = measure('fit');
    out.spacerFitLate = measure('spacerFit');
    // Full-width-media mode: multi frames must stay left-aligned
    // (html[attr] rule outranked .omx-multi-photo margin and
    // re-centred them — /i/history left blank, 2026-12-20).
    document.documentElement.dataset.omxFullMedia = '1';
    await wait(400);
    out.fullMedia = {
      tall2: box(document.querySelector('.tall2-nav')),
      fit: measure('fit').frame,
      grid: box(document.querySelector('.grid-frame')),
      spacerMulti: measure('spacerMulti').frame,
      spacerGrid: box(document.querySelector('.spacerGrid-frame')),
      singlePort: box(document.querySelector('.singlePort-frame')),
    };
    document.getElementById('result').textContent = JSON.stringify(out);
  })();
</script>
</body></html>`;
}

test('carousel fit geometry: shrink-to-content, dead arrows, grid/overflow unchanged', async (t) => {
  if (!chrome) {
    t.skip('headless Chromium not available');
    return;
  }
  const bundle = await readFile(new URL('../dist/oh-my-x.user.js', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'omx-geometry-fit-'));
  await writeFile(join(dir, 'bundle.js'), bundle);
  const layout = {
    enabled: true, leftPct: 16, centerPct: 68, rightPct: 16,
    hideLeft: false, hideSidebar: false, fullWidth: false,
    centerFill: true, align: 'left', rightGap: 16,
    imageScale: 0.5, imageMaxHeight: 50, navDensity: 'default',
    defaultsMigrated: true,
  };
  await writeFile(join(dir, 'f.html'), carouselFitFixture(layout));
  const { stdout } = await run(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--window-size=1900,941', '--virtual-time-budget=8000',
    '--dump-dom', `file://${join(dir, 'f.html')}`,
  ], { timeout: 60000 });
  const m = stdout.match(/<div id="result">(\{.*?\})<\/div>/s);
  assert.ok(m, 'carousel fit fixture reports');
  const r = JSON.parse(m[1]);
  assert.equal(r.column, 1700);

  // Slides total 225 + 6 + 301 = 532 < column: frame hugs the
  // extent, centred, arrows hidden/tagged.
  assert.ok(Math.abs(r.fit.frame.w - 532) <= 3, `fit frame ~532, got ${r.fit.frame.w} (${r.fit.frame.cls})`);
  assert.ok(r.fit.frame.cls.includes('omx-fit-frame'), `fit tagged (${r.fit.frame.cls})`);
  assert.equal(r.fit.frame.fitW, '532px');
  assert.ok(Math.abs(r.fit.frame.x) <= 3, `fit left-aligned x~0, got ${r.fit.frame.x}`);
  assert.ok(Math.abs(r.fit.frame.h - 408) <= 3, `fit height kept, got ${r.fit.frame.h}`);
  for (const arrow of [r.fit.prev, r.fit.next]) {
    assert.ok(arrow.cls.includes('omx-arrow-hidden'), `fit arrow tagged (${arrow.cls})`);
    assert.equal(arrow.display, 'none', 'fit arrow hidden');
  }

  // Slides overflow the column: frame 100%, scrollable, arrows live.
  assert.ok(Math.abs(r.over.frame.w - 1700) <= 3, `overflow frame full width, got ${r.over.frame.w}`);
  assert.ok(!r.over.frame.cls.includes('omx-fit-frame'), 'overflow frame not fit');
  assert.ok(r.over.scroller.scrollWidth > r.over.scroller.clientWidth,
    `overflow scroller overflows ${r.over.scroller.scrollWidth}/${r.over.scroller.clientWidth}`);
  assert.ok(r.overScrollLeft > 0, `overflow carousel pages, scrollLeft ${r.overScrollLeft}`);
  for (const arrow of [r.over.prev, r.over.next]) {
    assert.ok(!arrow.cls.includes('omx-arrow-hidden'), 'overflow arrow not tagged');
    assert.notEqual(arrow.display, 'none', 'overflow arrow visible');
  }

  // Photo grid: cells % width, frame ratio-capped as before, no fit.
  assert.ok(!r.grid.frame.cls.includes('omx-fit-frame'), 'grid frame not fit');
  assert.ok(Math.abs(r.grid.frame.w - 854) <= 3, `grid frame ~854, got ${r.grid.frame.w}`);
  assert.ok(Math.abs(r.grid.cell.w - r.grid.frame.w / 2) <= 3, 'grid cell half frame');
  assert.ok(Math.abs(r.grid.cell2.w - r.grid.frame.w / 2) <= 3, 'grid cell2 half frame');

  // Two tall posters, plain slide link/cell/track layers (old DOM,
  // 2026-12-20): outer carousel box is the multi frame and the
  // extent ratio syncs it to the height cap instead of leaving
  // each poster letterboxed in a full-column cell.
  assert.ok(r.tall2.frame.cls.includes('omx-media-frame'), `tall2 outer frame (${r.tall2.frame.cls})`);
  assert.ok(r.tall2.frame.cls.includes('omx-multi-photo'), 'tall2 multi');
  assert.ok(r.tall2.frame.cls.includes('omx-ratio-frame'), `tall2 ratio debug=${r.tall2.debug} frame=${JSON.stringify(r.tall2.frame)} cell=${JSON.stringify(r.tall2.cell)} cell2=${JSON.stringify(r.tall2.cell2)}`);
  assert.ok(r.tall2.frame.w < 700, `tall2 frame shrunk from column, got ${r.tall2.frame.w}`);
  assert.ok(Math.abs(r.tall2.cell.w + r.tall2.cell2.w + 6 - r.tall2.frame.w) <= 8,
    `tall2 cells fill frame ${r.tall2.cell.w}+${r.tall2.cell2.w} vs ${r.tall2.frame.w}`);
  assert.ok(Math.abs(r.tall2.img.w - r.tall2.cell.w) <= 3, 'tall2 img fills cell width');

  // Ratio carousel: slides fill the ratio frame height (427, the
  // 50vh cap), so extent is 239 + 6 + 320 = 565; width hugs it,
  // height preserved (not re-derived from the narrower width,
  // which would scale the slides down to ~266px tall).
  assert.ok(Math.abs(r.ratioFit.frame.w - 565) <= 3, `ratioFit frame ~565, got ${r.ratioFit.frame.w}`);
  assert.ok(Math.abs(r.ratioFit.frame.h - 427) <= 3, `ratioFit height ~427, got ${r.ratioFit.frame.h}`);
  assert.ok(Math.abs(r.ratioFit.slide.h - 427) <= 3, `ratioFit slide height kept, got ${r.ratioFit.slide.h}`);
  assert.ok(Math.abs(r.ratioFit.frame.x) <= 3, 'ratioFit left-aligned');
  assert.equal(r.ratioFit.next.display, 'none', 'ratioFit arrow hidden');

  // %-sized slides: no fit (would iterate-shrink), frame full
  // width, but arrows still hidden — every slide is visible.
  assert.ok(!r.pct.frame.cls.includes('omx-fit-frame'), 'pct frame not fit');
  assert.ok(Math.abs(r.pct.frame.w - 1700) <= 3, `pct frame full width, got ${r.pct.frame.w}`);
  assert.equal(r.pct.next.display, 'none', 'pct arrow hidden (all visible)');

  // Real-X ScrollSnap-List bleed (phaseAF dump, sid
  // 2133060298819154072): the snap scroller is wider than the
  // column (margin -14px / padding 16px a side; live clientWidth
  // == scrollWidth == 950 in a 918px column) with flex:0 0 auto
  // aspect-sized slide cells. The 28-32px bleed is not paging
  // overflow: fit still applies and arrows hide. (scrollWidth -
  // available read the bleed as overflow > 24 and the fit never
  // triggered on real X while this fixture passed.)
  // Post-fit the scroller is frame + 28px bleed (pre-fit it was
  // column + 28); either way it is wider than the frame it pages.
  assert.ok(r.bleed.scroller.clientWidth > r.bleed.frame.w + 20,
    `bleed scroller wider than frame, got ${r.bleed.scroller.clientWidth} vs frame ${r.bleed.frame.w}`);
  assert.ok(r.bleed.scroller.scrollWidth <= r.bleed.scroller.clientWidth + 8,
    `bleed scroller has no paging overflow ${r.bleed.scroller.scrollWidth}/${r.bleed.scroller.clientWidth}`);
  assert.ok(Math.abs(r.bleed.frame.w - 532) <= 3, `bleed fit frame ~532, got ${r.bleed.frame.w} (${r.bleed.frame.cls})`);
  assert.ok(r.bleed.frame.cls.includes('omx-fit-frame'), `bleed fit tagged (${r.bleed.frame.cls})`);
  assert.ok(Math.abs(r.bleed.frame.x) <= 3, `bleed fit left-aligned, got ${r.bleed.frame.x}`);
  for (const arrow of [r.bleed.prev, r.bleed.next]) {
    assert.ok(arrow.cls.includes('omx-arrow-hidden'), `bleed arrow tagged (${arrow.cls})`);
    assert.equal(arrow.display, 'none', 'bleed arrow hidden');
  }

  // Popup clone: fit re-verdicts at popup geometry (frame hugs
  // the 532px extent under the 680px cap, arrows hidden);
  // overflow clone keeps live arrows and a scrollable track.
  assert.ok(r.popupFit?.frame, 'popup fit frame');
  assert.ok(Math.abs(r.popupFit.frame.w - 532) <= 3, `popup fit frame ~532, got ${r.popupFit.frame.w} (${r.popupFit.frame.cls})`);
  assert.equal(r.popupFit.next.display, 'none', 'popup fit arrow hidden');
  assert.ok(r.popupOver?.frame, 'popup overflow frame');
  assert.ok(Math.abs(r.popupOver.frame.w - 680) <= 3, `popup overflow frame ~680, got ${r.popupOver.frame.w}`);
  assert.notEqual(r.popupOver.next.display, 'none', 'popup overflow arrow visible');
  // (Clone track width is forced to the frame by the popup
  // nested-shell rule, so scrollWidth does not report the slide
  // overflow in this fixture; timeline overflow above asserts
  // real paging. Here: extent still overflows the 680px frame.)
  assert.ok(r.popupOver.slide.w * 3 > r.popupOver.frame.w,
    `popup overflow extent overflows frame, slide ${r.popupOver.slide.w} frame ${r.popupOver.frame.w}`);

  assert.ok(Math.abs(r.fullMedia.tall2.x) <= 3,
    `full-media tall2 left-aligned, got x=${r.fullMedia.tall2.x}`);
  assert.ok(Math.abs(r.fullMedia.fit.x) <= 3,
    `full-media fit left-aligned, got x=${r.fullMedia.fit.x}`);
  assert.ok(Math.abs(r.fullMedia.grid.x) <= 3,
    `full-media grid left-aligned, got x=${r.fullMedia.grid.x}`);
  // Claude audit P1: old-DOM spacer multi frames (spacer
  // selector outranked the multi left-align) and top-level fit
  // spacer carousels (centring rule, left patch nested-only)
  // must left-align in full-media too.
  assert.ok(r.fullMedia.spacerMulti.cls.includes('omx-multi-photo'),
    `spacerMulti multi (${r.fullMedia.spacerMulti.cls})`);
  assert.ok(Math.abs(r.fullMedia.spacerMulti.x) <= 3,
    `full-media top-level fit spacer left-aligned, got x=${r.fullMedia.spacerMulti.x} w=${r.fullMedia.spacerMulti.w} cls=${r.fullMedia.spacerMulti.cls}`);
  assert.ok(r.fullMedia.spacerGrid.cls.includes('omx-multi-photo'),
    `spacerGrid multi (${r.fullMedia.spacerGrid.cls})`);
  assert.ok(r.fullMedia.spacerGrid.w < 1700,
    `spacerGrid height-capped, got w=${r.fullMedia.spacerGrid.w}`);
  assert.ok(Math.abs(r.fullMedia.spacerGrid.x) <= 3,
    `full-media old-DOM spacer multi left-aligned, got x=${r.fullMedia.spacerGrid.x}`);
  // P2-1 design: a height-capped SINGLE photo centres in
  // full-media (symmetric blank, same as default mode);
  // only multi/carousel frames left-align.
  assert.ok(!r.fullMedia.singlePort.cls.includes('omx-multi-photo'),
    `singlePort single (${r.fullMedia.singlePort.cls})`);
  assert.ok(r.fullMedia.singlePort.w < 600 && r.fullMedia.singlePort.x > 300,
    `full-media single portrait centred by design, got x=${r.fullMedia.singlePort.x} w=${r.fullMedia.singlePort.w}`);

  // Resize: narrower than the extent caps the fit frame at the
  // column and restores arrows (the measured fit is kept, not
  // dropped — dropping it let spacer-height slides shrink and
  // re-fit collapsed, see spacerFit below); wider re-applies.
  assert.ok(Math.abs(r.fitNarrow.frame.w - 400) <= 3, `narrow fit frame ~400, got ${r.fitNarrow.frame.w}`);
  assert.ok(r.fitNarrow.frame.cls.includes('omx-fit-frame'), 'narrow fit kept (capped)');
  assert.notEqual(r.fitNarrow.next.display, 'none', 'narrow arrow restored');
  assert.ok(Math.abs(r.fitWide.frame.w - 532) <= 3, `wide fit frame ~532, got ${r.fitWide.frame.w}`);
  assert.equal(r.fitWide.next.display, 'none', 'wide arrow hidden again');

  // Spacer-height fit (phaseAF live drift): frame height from a
  // padding-bottom % spacer (25% of 1700 = 425), slides height:
  // 100% aspect-sized (238 + 6 + 318 = 562 extent). Narrowing
  // the frame must not drop its height (425 -> spacer % of the
  // fit width) and shrink the slides into a narrower re-fit
  // every pass: measured height is pinned and an existing fit
  // never updates downward. Still ~562x425 after the resize
  // round-trip reclassifies.
  for (const [name, m] of [['spacerFit', r.spacerFit], ['spacerFitLate', r.spacerFitLate]]) {
    assert.ok(m.frame.cls.includes('omx-fit-frame'), `${name} fit tagged (${m.frame.cls})`);
    assert.ok(Math.abs(m.frame.w - 562) <= 6, `${name} frame ~562, got ${m.frame.w}`);
    assert.ok(Math.abs(m.frame.h - 425) <= 6, `${name} height pinned ~425, got ${m.frame.h}`);
    assert.ok(Math.abs(m.slide.h - 425) <= 6, `${name} slide height kept ~425, got ${m.slide.h}`);
    assert.equal(m.next.display, 'none', `${name} arrow hidden`);
  }

});
