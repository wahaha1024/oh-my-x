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

  /* Compact type: shrink text and tighten tweet padding without touching the
     column layout (CSS zoom breaks X's centred layout). */
  html[data-omx-font="small"] [data-testid="tweetText"] { font-size: 13px !important; line-height: 1.4 !important; }
  html[data-omx-font="small"] [data-testid="User-Name"] { font-size: 13px !important; }
  html[data-omx-font="small"] [data-testid="User-Name"] span { font-size: 13px !important; }
  html[data-omx-font="small"] header nav a span { font-size: 18px !important; }
  html[data-omx-font="small"] [data-testid="cellInnerDiv"] article { padding-top: 8px !important; padding-bottom: 8px !important; }

  html[data-omx-font="large"] [data-testid="tweetText"] { font-size: 16px !important; line-height: 1.5 !important; }
  html[data-omx-font="large"] [data-testid="User-Name"] { font-size: 16px !important; }
  html[data-omx-font="large"] [data-testid="User-Name"] span { font-size: 16px !important; }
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
  root.setAttribute('data-omx-font', s.layout.fontSize);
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
