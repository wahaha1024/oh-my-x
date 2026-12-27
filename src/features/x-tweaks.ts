import { getSettings, onSettingsChange } from '../core/config';
import { throttle } from '../core/utils';

const STYLE_ID = 'omx-tweaks-style';

/**
 * X-level UI tweaks modeled on Control Panel for Twitter:
 * - nav density (comfortable / compact)
 * - hide interaction counts under tweets
 * - hide suggested-content refill (profile sidebar)
 * - default the home timeline to "Following" and hide the "For you" tab
 * Grok tweets are handled in features/filter.ts (DOM query on the tweet).
 */
const CSS = `
  /* Nav density. Old shell: header[role=banner] nav. New shell:
     nav[aria-label] is the main nav (label is localised; cover the
     common ones, the structural fallback is the tagged
     .omx-main-nav). The old rules only zeroed link padding and
     set inner padding for compact, which changed nothing in the
     grid DOM (verified live 2026-12-12: link height 48, label
     56px wide in every density — links are not direct nav
     children there and height comes from min-height/inner rows).
     Now: descendant link selectors, explicit min-height +
     padding on the link and its inner row, and label font-size,
     so compact < default (48px) < comfortable visibly. */
  html[data-omx-nav="compact"] {
    --omx-nav-link-min-height: 36px;
    --omx-nav-link-padding-y: 2px;
    --omx-nav-inner-padding-y: 4px;
    --omx-nav-label-size: 15px;
    --omx-nav-label-line-height: 20px;
  }
  html[data-omx-nav="comfortable"] {
    --omx-nav-link-min-height: 56px;
    --omx-nav-link-padding-y: 8px;
    --omx-nav-inner-padding-y: 10px;
    --omx-nav-label-size: 19px;
    --omx-nav-label-line-height: 26px;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav a,
  html[data-omx-nav="comfortable"] header[role="banner"] nav a,
  html[data-omx-nav="compact"] nav[aria-label="主要"] a,
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] a,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] a,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] a,
  html[data-omx-nav="compact"] nav.omx-main-nav a,
  html[data-omx-nav="comfortable"] nav.omx-main-nav a,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="comfortable"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="compact"] nav.omx-main-nav > div[role="button"],
  html[data-omx-nav="comfortable"] nav.omx-main-nav > div[role="button"] {
    min-height: var(--omx-nav-link-min-height) !important;
    padding-top: var(--omx-nav-link-padding-y) !important;
    padding-bottom: var(--omx-nav-link-padding-y) !important;
    font-size: var(--omx-nav-label-size) !important;
    line-height: var(--omx-nav-label-line-height) !important;
    box-sizing: border-box !important;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav a > div,
  html[data-omx-nav="comfortable"] header[role="banner"] nav a > div,
  html[data-omx-nav="compact"] nav[aria-label="主要"] a > div,
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] a > div,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] a > div,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] a > div,
  html[data-omx-nav="compact"] nav.omx-main-nav a > div,
  html[data-omx-nav="comfortable"] nav.omx-main-nav a > div {
    padding-top: var(--omx-nav-inner-padding-y) !important;
    padding-bottom: var(--omx-nav-inner-padding-y) !important;
    min-height: 0 !important;
  }
  html[data-omx-nav="compact"] nav.omx-main-nav a span,
  html[data-omx-nav="comfortable"] nav.omx-main-nav a span,
  html[data-omx-nav="compact"] nav[aria-label="主要"] a span,
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] a span,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] a span,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] a span,
  html[data-omx-nav="compact"] header[role="banner"] nav a span,
  html[data-omx-nav="comfortable"] header[role="banner"] nav a span {
    font-size: var(--omx-nav-label-size) !important;
    line-height: var(--omx-nav-label-line-height) !important;
  }

  /* Hide interaction counts. Old DOM: app-text-transition-container
     holds the number. New DOM: the number is a
     span.x-animated-count-visual leaf inside .x-engagement-button
     (and the views link); the icon svg sits outside the leaf, so
     hiding the leaf hides only the number (verified live; the
     transient digit-wheel clones during count animation share the
     class and hide too). JS additionally tags generic numeric
     leaves .omx-metric-count (see tagMetricCounts) as a fallback
     for other DOM variants. aria-labels keep the counts. */
  html[data-omx-hide-metrics="1"] [data-testid="tweet"] [role="group"] [data-testid="app-text-transition-container"],
  html[data-omx-hide-metrics="1"] .x-animated-count-visual,
  html[data-omx-hide-metrics="1"] .omx-metric-count {
    display: none !important;
  }

  html[data-omx-hide-suggested="1"] [data-testid="primaryColumn"] aside[role="complementary"],
  html[data-omx-hide-suggested="1"] main aside[role="complementary"],
  html[data-omx-hide-suggested="1"] [data-omx-layout-inner]:has(> aside) > aside {
    display: none !important;
  }
  /* Flex shell: collapse the sidebar column too, or hiding the
     aside leaves a blank rightPct-wide column. */
  html[data-omx-hide-suggested="1"]
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
    display: none !important;
  }

  [data-omx-foryou="1"] { display: none !important; }

  /* 专注模式：只留时间线，居中阅读列。旧规则只藏右栏、把左栏
     压到 88px 并藏导航文字，结果两侧整列空白、导航不可见、中栏
     既不居中也不扩宽（2026-12-12 实测）。现在左右栏干净隐藏，
     中栏居中并限宽到阅读宽度，grid/flex 两套结构都覆盖。 */
  html[data-omx-focus="1"] [data-testid="sidebarColumn"],
  html[data-omx-focus="1"] aside { display: none !important; }
  /* Flex shell: left rail is header[role=banner]. */
  html[data-omx-focus="1"] header[role="banner"] { display: none !important; }
  /* Flex shell: collapse the sidebar column wrapper too, or hiding
     the aside leaves a blank rightPct-wide column inside the
     centred reading column (comprehensive fixture, 2026-12-13). */
  html[data-omx-focus="1"]
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
    display: none !important;
  }
  /* Grid shell: left rail is the root grid's first child. */
  html[data-omx-focus="1"] [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) {
    grid-template-columns: minmax(0, 1fr) !important;
  }
  html[data-omx-focus="1"] [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) > div:first-child:not([data-omx-layout-inner]) {
    display: none !important;
  }
  html[data-omx-focus="1"] [data-omx-layout-inner]:has(> aside) {
    grid-template-columns: minmax(0, 1fr) !important;
    grid-column: 1 !important;
  }
  /* Centre column: centred reading width in both shells. */
  html[data-omx-focus="1"] body main,
  html[data-omx-focus="1"] [data-omx-layout-inner]:has(> aside) > main {
    max-width: min(900px, 100%) !important;
    margin-left: auto !important;
    margin-right: auto !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html[data-omx-focus="1"] [data-omx-layout-inner]:has(> aside) > main {
    grid-column: 1 !important;
    justify-self: center !important;
  }
  /* Compose must not slide under the sticky tab bar. */
  html[data-omx-focus="1"] main [data-testid="tweetTextarea_0"],
  html[data-omx-focus="1"] main div:has(> [data-testid="tweetTextarea_0"]) {
    position: relative !important;
    z-index: 1 !important;
  }

  /* Sticky timeline tab bar: X paints it near-transparent, so post
     text showed through and overlapped the tabs while scrolling
     (both themes, verified live). Solid X-coloured background +
     blur; --omx-x-bg is published by overlay setTheme from X's
     own body background. Gated on the master switch like every
     other page-facing rule: these two blocks used to apply
     unconditionally, even with the script disabled. */
  html[data-omx-enabled="1"] main [role="tablist"],
  html[data-omx-enabled="1"] main div:has(> [role="tablist"]),
  html[data-omx-enabled="1"] [data-omx-layout-inner]:has(> aside) main header {
    background: var(--omx-x-bg, rgba(128, 128, 128, .88)) !important;
    -webkit-backdrop-filter: blur(12px) saturate(1.2) !important;
    backdrop-filter: blur(12px) saturate(1.2) !important;
  }
  html[data-omx-enabled="1"] main div:has(> [role="tablist"]) {
    position: sticky !important;
    top: 0 !important;
    z-index: 20 !important;
  }

  /* Profile banner: at a 68% centre column the 3:1 banner grows
     excessively tall. Cap its height, crop with cover. */
  html[data-omx-enabled="1"] main img[src*="pbs.twimg.com/profile_banners/"],
  html[data-omx-enabled="1"] main a[href$="/header_photo"] img {
    max-height: 220px !important;
    width: 100% !important;
    object-fit: cover !important;
  }
  /* No-banner profile: the placeholder is an aspect-[5/2]
     bg-tertiary box with no img, so the img cap never applied
     and it grew to ~520px at a 68% column (2026-12-27). */
  html[data-omx-enabled="1"] main div.bg-tertiary.overflow-hidden[class*="aspect-"],
  html[data-omx-enabled="1"] main div:has(> a[href$="/header_photo"]) {
    max-height: 220px !important;
  }

  /* 页面主题 */
  html[data-omx-page-theme="paper"] body,
  html[data-omx-page-theme="paper"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="paper"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="paper"] header[role="banner"],
  html[data-omx-page-theme="paper"] main,
  html[data-omx-page-theme="paper"] aside { background: #f5f0e6 !important; }
  html[data-omx-page-theme="paper"] [data-testid="tweetText"],
  html[data-omx-page-theme="paper"] [data-testid="User-Name"],
  html[data-omx-page-theme="paper"] div[dir="auto"].text-body { color: #3a3226 !important; }
  html[data-omx-page-theme="oled"] body,
  html[data-omx-page-theme="oled"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="oled"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="oled"] header[role="banner"],
  html[data-omx-page-theme="oled"] main,
  html[data-omx-page-theme="oled"] aside { background: #000 !important; }

  /* 引用推文弱化：嵌套帖子（引用块）的正文。旧 DOM 是嵌套
     data-testid="tweet"，新 DOM 是嵌套 [role="article"]；正文用
     .font-normal 锁定，避免弱化昵称（.font-semibold）。 */
  html[data-omx-quote="dim"] article [data-testid="tweet"],
  html[data-omx-quote="dim"] [role="article"] [role="article"] {
    opacity: .55 !important;
    transition: opacity .15s ease;
  }
  html[data-omx-quote="dim"] article [data-testid="tweet"]:hover,
  html[data-omx-quote="dim"] [role="article"] [role="article"]:hover { opacity: 1 !important; }
`;

const FOR_YOU_RE = /^(For you|为你|為你|为你推荐|推薦|推荐|おすすめ|추천)/i;

function installCss(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);
}

function switchToFollowing(): void {
  const s = getSettings();
  if (!s.enabled || !s.filter.hideForYouTimeline) return;
  if (location.pathname !== '/home' && location.pathname !== '/') return;
  // Home can have several tab lists (timeline tabs + custom lists). Handle each
  // list independently so the "next" tab never crosses into another list.
  for (const list of document.querySelectorAll<HTMLElement>('div[role="tablist"]')) {
    const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
    const forYou = tabs.find((tab) => FOR_YOU_RE.test((tab.textContent || '').trim()));
    if (!forYou) continue;
    forYou.setAttribute('data-omx-foryou', '1');
    if (forYou.getAttribute('aria-selected') === 'true') {
      const index = tabs.indexOf(forYou);
      const next = tabs[index + 1] ?? tabs[index - 1];
      if (next && next !== forYou) next.click();
    }
    break;
  }
}

const COUNT_TEXT_RE = /^[\d][\d,.]*\s*[KkMm万億亿]?$/;

/**
 * Tag the numeric count leaves inside engagement buttons (and the
 * views link) so hide-metrics can hide just the numbers. A count
 * leaf is an element with no element children whose whole text is
 * a count like "97", "1.2万" or "12.3K". Icons (svg) and labels are
 * untouched; aria-labels keep the counts.
 */
function tagMetricCounts(): void {
  const s = getSettings();
  if (!s.enabled || !s.layout.hideMetrics) return;
  const bars = new Set(
    document.querySelectorAll<HTMLElement>(
      ':is([role="article"], article[data-testid="tweet"]) [role="group"]',
    ),
  );
  for (const bar of bars) {
    if (!bar.querySelector('.x-engagement-button')) continue;
    for (const el of bar.querySelectorAll<HTMLElement>('button *, a[href*="/analytics"] *')) {
      if (el.children.length !== 0) continue;
      if (el.classList.contains('omx-metric-count')) continue;
      if (el.classList.contains('x-animated-count-visual')) continue;
      if (COUNT_TEXT_RE.test((el.textContent || '').trim())) {
        el.classList.add('omx-metric-count');
      }
    }
  }
}

function tagMainNav(): void {
  // The main nav is the nav with the most links (footer nav has
  // fewer); tagging it makes nav-density/focus rules work in any
  // UI language, not just zh/en aria-labels.
  let best: HTMLElement | null = null;
  let bestCount = 0;
  for (const nav of document.querySelectorAll<HTMLElement>('nav')) {
    const count = nav.querySelectorAll('a').length;
    if (count > bestCount) {
      best = nav;
      bestCount = count;
    }
  }
  for (const nav of document.querySelectorAll<HTMLElement>('nav.omx-main-nav')) {
    if (nav !== best) nav.classList.remove('omx-main-nav');
  }
  if (best && bestCount >= 5) best.classList.add('omx-main-nav');
}

function apply(): void {
  const s = getSettings();
  const root = document.documentElement;
  // Master switch: every tweak attribute goes to its inert value
  // (focus / hide-recommended / nav density / hide metrics / quote
  // dim / page theme / For-you hiding), and the unconditional
  // sticky-bar + banner rules key off data-omx-enabled.
  root.setAttribute('data-omx-enabled', s.enabled ? '1' : '0');
  if (!s.enabled) {
    root.setAttribute('data-omx-nav', 'default');
    root.setAttribute('data-omx-hide-metrics', '0');
    root.setAttribute('data-omx-hide-suggested', '0');
    root.setAttribute('data-omx-focus', '0');
    root.setAttribute('data-omx-quote', 'show');
    root.setAttribute('data-omx-page-theme', 'follow');
    for (const el of document.querySelectorAll('[data-omx-foryou]')) el.removeAttribute('data-omx-foryou');
    for (const el of document.querySelectorAll('.omx-metric-count')) el.classList.remove('omx-metric-count');
    for (const nav of document.querySelectorAll('nav.omx-main-nav')) nav.classList.remove('omx-main-nav');
    return;
  }
  tagMainNav();
  root.setAttribute('data-omx-nav', s.layout.navDensity);
  root.setAttribute('data-omx-hide-metrics', s.layout.hideMetrics ? '1' : '0');
  root.setAttribute('data-omx-hide-suggested', s.filter.hideSuggestedContent ? '1' : '0');
  root.setAttribute('data-omx-focus', s.reading.focusMode ? '1' : '0');
  root.setAttribute('data-omx-quote', s.filter.quoteTweets);
  root.setAttribute('data-omx-page-theme', s.reading.theme);
  tagMetricCounts();
  if (!s.filter.hideForYouTimeline) {
    for (const el of document.querySelectorAll('[data-omx-foryou]')) el.removeAttribute('data-omx-foryou');
  } else {
    switchToFollowing();
  }
}

/** Anything the mutation tick actually needs to maintain? */
function tweaksNeedObserver(): boolean {
  const s = getSettings();
  if (!s.enabled) return false;
  return Boolean(
    s.layout.navDensity !== 'default' ||
    s.reading.focusMode ||
    s.layout.hideMetrics ||
    s.filter.hideForYouTimeline,
  );
}

export function startXTweaks(): void {
  installCss();
  apply();

  const tick = throttle(() => {
    const s = getSettings();
    if (!s.enabled) return;
    if (s.layout.navDensity !== 'default' || s.reading.focusMode) tagMainNav();
    if (s.layout.hideMetrics) tagMetricCounts();
    if (s.filter.hideForYouTimeline) switchToFollowing();
  }, 700);
  const observer = new MutationObserver(tick);
  let observing = false;
  const syncObserver = (): void => {
    apply();
    if (tweaksNeedObserver() && !observing) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      observing = true;
    } else if (!tweaksNeedObserver() && observing) {
      observer.disconnect();
      observing = false;
    }
  };
  syncObserver();
  onSettingsChange(syncObserver);
}
