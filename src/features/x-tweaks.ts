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
  html[data-omx-nav="comfortable"] header[role="banner"] nav > a,
  html[data-omx-nav="comfortable"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="compact"] header[role="banner"] nav > a,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"] {
    padding-top: 0 !important;
    padding-bottom: 0 !important;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav > a > div,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"] > div {
    padding-top: 6px !important;
    padding-bottom: 6px !important;
  }

  html[data-omx-hide-metrics="1"] [data-testid="tweet"] [role="group"] [data-testid="app-text-transition-container"] {
    display: none !important;
  }

  html[data-omx-hide-suggested="1"] [data-testid="primaryColumn"] aside[role="complementary"] {
    display: none !important;
  }

  [data-omx-foryou="1"] { display: none !important; }

  /* 专注模式：只留时间线 */
  html[data-omx-focus="1"] [data-testid="sidebarColumn"] { display: none !important; }
  html[data-omx-focus="1"] header[role="banner"] { width: 88px !important; }
  html[data-omx-focus="1"] header[role="banner"] nav a span,
  html[data-omx-focus="1"] header[role="banner"] nav [dir="ltr"] span { display: none !important; }
  html[data-omx-focus="1"] [data-testid="SideNav_NewTweet_Button"] { display: none !important; }

  /* 页面主题 */
  html[data-omx-page-theme="paper"] body,
  html[data-omx-page-theme="paper"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="paper"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="paper"] header[role="banner"] { background: #f5f0e6 !important; }
  html[data-omx-page-theme="paper"] [data-testid="tweetText"],
  html[data-omx-page-theme="paper"] [data-testid="User-Name"] { color: #3a3226 !important; }
  html[data-omx-page-theme="oled"] body,
  html[data-omx-page-theme="oled"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="oled"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="oled"] header[role="banner"] { background: #000 !important; }

  /* 引用推文弱化 */
  article [data-testid="tweet"] [data-testid="tweetText"] { opacity: .82; }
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

function apply(): void {
  const s = getSettings();
  const root = document.documentElement;
  root.setAttribute('data-omx-nav', s.layout.navDensity);
  root.setAttribute('data-omx-hide-metrics', s.layout.hideMetrics ? '1' : '0');
  root.setAttribute('data-omx-hide-suggested', s.filter.hideSuggestedContent ? '1' : '0');
  root.setAttribute('data-omx-focus', s.reading.focusMode ? '1' : '0');
  root.setAttribute('data-omx-page-theme', s.reading.theme);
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
    if (getSettings().filter.hideForYouTimeline) switchToFollowing();
  }, 700);
  const observer = new MutationObserver(tick);
  observer.observe(document.documentElement, { childList: true, subtree: true });
}
