import { getSettings, onSettingsChange } from '../core/config';
import { matchesCustomBlock, onTweet } from '../core/network';
import { debounce } from '../core/utils';
import type { HarvestedTweet } from '../core/types';

const HIDDEN_ATTR = 'data-omx-hidden';
const PROMOTED_LABELS = ['Promoted', '推广', '廣告', '广告', 'Ad', 'プロモーション', '프로모션'];
const FILTERED_IDS = new Set<string>();
const HIDDEN_NODES = new WeakSet<HTMLElement>();
const hiddenStats: Record<string, number> = {};

const REASON_LABEL: Record<string, string> = {
  ad: '广告',
  'adult-spam': '黄推',
  'network-adult-spam': '黄推',
  'custom-word': '关键词',
  grok: 'Grok',
  retweet: '转推',
  quote: '引用',
  'low-engagement': '低互动',
};

export function getHiddenStats(): Record<string, number> {
  return { ...hiddenStats };
}

function isRetweet(article: Element): boolean {
  const ctx = article.querySelector<HTMLElement>('[data-testid="socialContext"]');
  return /retweeted|转推了|轉推了|转发|リポスト|리트윗/i.test(ctx?.textContent || '');
}

function hasQuote(article: Element): boolean {
  // 引用推文块会额外包含一个推文正文容器。
  return article.querySelectorAll('[data-testid="tweetText"]').length > 1;
}

function parseCount(text: string): number {
  const m = text.trim().match(/^([\d.]+)\s*([KkMm万億亿]?)/);
  if (!m) return 0;
  let n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === 'k') n *= 1e3;
  else if (unit === 'm') n *= 1e6;
  else if (unit === '万') n *= 1e4;
  else if (unit === '亿') n *= 1e8;
  return Math.round(n);
}

function engagementOf(article: Element): number {
  let total = 0;
  for (const node of article.querySelectorAll<HTMLElement>('[role="group"] [data-testid="app-text-transition-container"]')) {
    total += parseCount(node.textContent || '');
  }
  return total;
}

function cellOf(article: Element): HTMLElement | null {
  return article.closest<HTMLElement>('[data-testid="cellInnerDiv"]') || article.closest<HTMLElement>('article');
}

function hideCell(cell: HTMLElement, reason: string): void {
  if (HIDDEN_NODES.has(cell)) return;
  HIDDEN_NODES.add(cell);
  cell.setAttribute(HIDDEN_ATTR, reason);
  cell.style.setProperty('display', 'none', 'important');
  hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;

  // 可恢复占位：点击即可把这条推文放回来。
  const parent = cell.parentElement;
  if (parent && !cell.previousElementSibling?.classList.contains('omx-hidden-placeholder')) {
    const ph = document.createElement('div');
    ph.className = 'omx-hidden-placeholder';
    ph.textContent = `已隐藏（${REASON_LABEL[reason] || reason}），点击查看`;
    ph.addEventListener('click', () => {
      cell.style.removeProperty('display');
      cell.removeAttribute(HIDDEN_ATTR);
      HIDDEN_NODES.delete(cell);
      ph.remove();
    });
    parent.insertBefore(ph, cell);
  }
}

function tweetIdOf(article: Element): string {
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const match = link?.href.match(/\/status\/(\d+)/);
  return match?.[1] ?? '';
}

function articleText(article: Element): string {
  const node = article.querySelector<HTMLElement>('[data-testid="tweetText"]');
  return node?.innerText ?? '';
}

function handleOf(article: Element): string {
  const node = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const match = node?.innerText.match(/@([A-Za-z0-9_]+)/);
  return match?.[1] ?? '';
}

function isPromotedCell(article: Element): boolean {
  if (article.querySelector('[data-testid="placementTracking"]')) return true;
  const candidates = article.querySelectorAll<HTMLElement>('[data-testid="socialContext"], span, div');
  for (const el of Array.from(candidates).slice(0, 40)) {
    const text = (el.innerText || '').trim();
    if (text.length > 0 && text.length < 24 && PROMOTED_LABELS.some((label) => text === label || text.includes(label))) {
      return true;
    }
  }
  return false;
}

const DOM_ADULT_RE = /(onlyfans|fansly|fanvue|nsfw|porn|18\+|成人|约炮|裸聊|福利姬|门槛|电报|telegram|加我|私信|包养|外围|楼凤|空降|看片|黄片|主页看|点我主页|看我简介)/i;
const DOM_CONTACT_RE = /(t\.me\/|https?:\/\/|vx|微信|扫码|二维码|telegram)/i;

/** DOM-only fallback: no account stats are available here, so require a contact signal. */
function domAdultSpam(text: string, handle: string): boolean {
  const settings = getSettings().filter;
  const whitelist = settings.whitelist.map((h) => h.replace(/^@/, '').toLowerCase());
  if (whitelist.includes(handle.toLowerCase())) return false;
  if (!DOM_ADULT_RE.test(text)) return false;
  if (settings.adultSpamLevel === 'aggressive') return true;
  return DOM_CONTACT_RE.test(text);
}

function shouldHide(article: Element): string {
  const settings = getSettings();
  if (!settings.enabled) return '';
  const id = tweetIdOf(article);
  if (id && FILTERED_IDS.has(id)) return 'network-adult-spam';
  const text = articleText(article);
  const handle = handleOf(article);

  if (settings.filter.ads && isPromotedCell(article)) return 'ad';
  if (settings.filter.hideGrokTweets && article.querySelector('a[href^="/i/grok/share/"]')) return 'grok';
  if (settings.filter.retweets === 'hide' && isRetweet(article)) return 'retweet';
  if (settings.filter.quoteTweets === 'hide' && hasQuote(article)) return 'quote';
  if (settings.filter.minEngagement > 0 && engagementOf(article) < settings.filter.minEngagement) return 'low-engagement';
  if (matchesCustomBlock(text, handle)) return 'custom-word';

  if (settings.filter.adultSpam && domAdultSpam(text, handle)) return 'adult-spam';
  return '';
}

function scan(root: ParentNode): void {
  const articles = root.querySelectorAll<HTMLElement>('article[data-testid="tweet"], article[role="article"]');
  for (const article of articles) {
    const reason = shouldHide(article);
    if (!reason) continue;
    const cell = cellOf(article);
    if (cell) hideCell(cell, reason);
  }
}

let observer: MutationObserver | null = null;

export function startFiltering(): void {
  const run = debounce(() => scan(document), 120);
  run();
  if (observer) observer.disconnect();
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.addedNodes.length) {
        run();
        return;
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  onTweet((tweet: HarvestedTweet) => {
    const settings = getSettings();
    if (!settings.enabled) return;
    if (tweet.isPromoted && settings.filter.ads) {
      FILTERED_IDS.add(tweet.id);
      hideById(tweet.id, 'ad');
      return;
    }
    if (tweet.isAdultSpam && settings.filter.adultSpam) {
      FILTERED_IDS.add(tweet.id);
      hideById(tweet.id, 'adult-spam');
      return;
    }
    if (matchesCustomBlock(tweet.text, tweet.handle)) {
      FILTERED_IDS.add(tweet.id);
      hideById(tweet.id, 'custom-word');
    }
  });

  onSettingsChange(() => {
    // Re-scan with current settings; previously hidden nodes stay hidden.
    run();
  });
}

function hideById(id: string, reason: string): void {
  const links = document.querySelectorAll<HTMLAnchorElement>(`a[href*="/status/${id}"]`);
  for (const link of links) {
    const article = link.closest<HTMLElement>('article');
    if (!article) continue;
    const cell = cellOf(article);
    if (cell) hideCell(cell, reason);
  }
}

export function stopFiltering(): void {
  observer?.disconnect();
  observer = null;
}
