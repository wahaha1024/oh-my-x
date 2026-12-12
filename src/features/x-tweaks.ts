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
     common ones, the structural fallback is the first nav). */
  html[data-omx-nav="comfortable"] header[role="banner"] nav > a,
  html[data-omx-nav="comfortable"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="compact"] header[role="banner"] nav > a,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] > a,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] > a,
  html[data-omx-nav="compact"] nav[aria-label="主要"] > a,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] > a,
  html[data-omx-nav="comfortable"] nav.omx-main-nav > a,
  html[data-omx-nav="compact"] nav.omx-main-nav > a {
    padding-top: 0 !important;
    padding-bottom: 0 !important;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav > a > div,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"] > div,
  html[data-omx-nav="compact"] nav[aria-label="主要"] > a > div,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] > a > div,
  html[data-omx-nav="compact"] nav.omx-main-nav > a > div {
    padding-top: 6px !important;
    padding-bottom: 6px !important;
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
  html[data-omx-hide-suggested="1"] main aside[role="complementary"] {
    display: none !important;
  }

  [data-omx-foryou="1"] { display: none !important; }

  /* 专注模式：只留时间线 */
  html[data-omx-focus="1"] [data-testid="sidebarColumn"],
  html[data-omx-focus="1"] aside { display: none !important; }
  html[data-omx-focus="1"] header[role="banner"] { width: 88px !important; }
  html[data-omx-focus="1"] header[role="banner"] nav a span,
  html[data-omx-focus="1"] header[role="banner"] nav [dir="ltr"] span,
  html[data-omx-focus="1"] nav[aria-label="主要"] > a span,
  html[data-omx-focus="1"] nav[aria-label="Primary"] > a span,
  html[data-omx-focus="1"] nav.omx-main-nav > a span { display: none !important; }
  html[data-omx-focus="1"] [data-testid="SideNav_NewTweet_Button"] { display: none !important; }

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
  article [data-testid="tweet"] [data-testid="tweetText"],
  [role="article"] [role="article"] div[dir="auto"].text-body.font-normal { opacity: .82; }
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
  if (!getSettings().filter.hideForYouTimeline) return;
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
  if (!getSettings().layout.hideMetrics) return;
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
  tagMainNav();
  const s = getSettings();
  const root = document.documentElement;
  root.setAttribute('data-omx-nav', s.layout.navDensity);
  root.setAttribute('data-omx-hide-metrics', s.layout.hideMetrics ? '1' : '0');
  root.setAttribute('data-omx-hide-suggested', s.filter.hideSuggestedContent ? '1' : '0');
  root.setAttribute('data-omx-focus', s.reading.focusMode ? '1' : '0');
  root.setAttribute('data-omx-page-theme', s.reading.theme);
  tagMetricCounts();
  if (!s.filter.hideForYouTimeline) {
    for (const el of document.querySelectorAll('[data-omx-foryou]')) el.removeAttribute('data-omx-foryou');
  } else {
    switchToFollowing();
  }
}

export function startXTweaks(): void {
  installCss();
  apply();
  onSettingsChange(apply);

  const tick = throttle(() => {
    tagMainNav();
    tagMetricCounts();
    if (getSettings().filter.hideForYouTimeline) switchToFollowing();
  }, 700);
  const observer = new MutationObserver(tick);
  observer.observe(document.documentElement, { childList: true, subtree: true });
}
