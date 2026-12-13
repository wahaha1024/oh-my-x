import { getSettings, onSettingsChange } from '../core/config';
import {
  ARTICLE_SELECTOR,
  POST_TEXT_SELECTOR,
  actionBarOf,
  articleTextOf,
  engagementFromLabel,
  handleOf as domHandleOf,
  postElements,
  tweetIdOf as domTweetIdOf,
} from '../core/dom';
import { matchesCustomBlock, onTweet } from '../core/network';
import { debounce } from '../core/utils';
import type { HarvestedTweet } from '../core/types';

const HIDDEN_ATTR = 'data-omx-hidden';
const PROMOTED_LABELS = [
  // (No bare 'Ad': too easily an author nickname leaf.)
  'Promoted', 'Sponsored', '推广', '廣告', '广告', 'プロモーション', '프로모션',
  '推广内容', '推廣內容', '广告帖子', '贊助', '赞助', 'Promoted post', 'Sponsored post',
  'Anzeige', 'Publicité', 'Patrocinado', 'Sponsorizzato', 'Реклама', 'إعلان', 'Sponsorlu',
];
// "由 X 推广" / "Promoted by X" style attribution leaves.
const PROMOTED_ATTRIBUTION_RE =
  /^(promoted|sponsored)\s+by\s+\S|由\s*.{1,40}?\s*(推广|推廣|赞助|贊助)$/i;
const normLabel = (s: string): string =>
  s.replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ')
    .replace(/^[·•|]\s*|\s*[·•|]$/g, '').trim();
const FILTERED_IDS = new Map<string, string>();
// cell -> tweet id it was hidden for. X recycles DOM nodes in the
// virtual timeline: a node hidden for post A can be reused for
// post B, and a WeakSet-only record left B hidden forever with no
// unhide path (toggling the filter off also never restored).
const HIDDEN_CELLS = new Map<HTMLElement, string>();
const hiddenStats: Record<string, number> = {};

export function getHiddenStats(): Record<string, number> {
  return { ...hiddenStats };
}

function isRetweet(article: Element): boolean {
  const ctx = article.querySelector<HTMLElement>('[data-testid="socialContext"]');
  if (/retweeted|转推了|轉推了|转发|リポスト|리트윗/i.test(ctx?.textContent || '')) return true;
  // New DOM: the social-context line is a small header leaf such as
  // "X 转推了" / "X reposted". Only look at short leaves in the
  // first child block so body text mentioning reposts cannot match.
  const inner = article.querySelector(':scope > article') || article;
  const head = inner.firstElementChild;
  if (!head) return false;
  for (const el of head.querySelectorAll<HTMLElement>('*')) {
    if (el.children.length !== 0) continue;
    const text = (el.textContent || '').trim();
    if (text.length > 0 && text.length < 40 && /(转推了|轉推了|reposted|retweeted|リポスト|리트윗)$/i.test(text)) {
      return true;
    }
  }
  return false;
}

function hasQuote(article: Element): boolean {
  // 引用推文块会额外包含一个推文正文容器（旧 DOM），新 DOM 里
  // 引用块是嵌套的帖子元素或第二个正文块。注意新 DOM 每帖都含
  // article[role="none"] 标签，不能再用裸 article 标签判断。
  if (article.querySelector(ARTICLE_SELECTOR)) return true;
  return article.querySelectorAll(POST_TEXT_SELECTOR).length > 1;
}

function parseCount(text: string): number {
  const m = text.trim().replace(/,/g, '').match(/^([\d.]+)\s*([KkMm万億亿]?)/);
  if (!m) return 0;
  let n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === 'k') n *= 1e3;
  else if (unit === 'm') n *= 1e6;
  else if (unit === '万') n *= 1e4;
  else if (unit === '亿' || unit === '億') n *= 1e8;
  return Math.round(n);
}

/** Engagement excluding views; -1 when unparseable (unknown is
 *  not zero — hiding on unknown killed posts whose counts had
 *  not rendered yet). Views excluded: thresholds are <=100 and
 *  a 0-like post with 5000 views is exactly the low-engagement
 *  case the filter exists for. */
function engagementOf(article: Element): number {
  // Old DOM: one transition container per count.
  let total = 0;
  let found = false;
  for (const node of article.querySelectorAll<HTMLElement>('[role="group"] [data-testid="app-text-transition-container"]')) {
    total += parseCount(node.textContent || '');
    found = true;
  }
  if (found) return total;
  // New DOM: the action bar's aria-label carries the counts, e.g.
  // "5 回复、16 转帖、97 点赞、122 书签、6061 次观看" — but zero
  // metrics are omitted entirely ("7 回复、19 点赞、2693 次观看"
  // has no repost/bookmark), so extract each metric by its label
  // name; a missing metric is 0. Positional parsing would misalign.
  const bar = actionBarOf(article);
  const label = bar?.getAttribute('aria-label') || '';
  const parsed = engagementFromLabel(label);
  if (parsed.labelled) return parsed.total - parsed.views;
  // Unknown locale: no label matched, but the sum of every number
  // in the label is still the total regardless of omitted zeros.
  // Fallback: parse each engagement button's own aria-label
  // ("97 次点赞。点赞") by label as well.
  let labelled = false;
  if (bar) {
    for (const btn of bar.querySelectorAll<HTMLElement>('.x-engagement-button, button')) {
      const p = engagementFromLabel(btn.getAttribute('aria-label') || '');
      if (p.labelled) labelled = true;
      total += p.total - p.views;
    }
  }
  return labelled ? total : -1;
}

function cellOf(article: Element): HTMLElement | null {
  const cell = article.closest<HTMLElement>('[data-testid="cellInnerDiv"]');
  if (cell) return cell;
  // New DOM: li > div[role="article"] > article[role="none"]. Hide
  // the outermost post element — hiding only the inner <article>
  // would leave an empty shell — and its <li> wrapper when the li
  // holds just this post, so no empty row remains either.
  const post = article.closest<HTMLElement>(ARTICLE_SELECTOR) || (article as HTMLElement);
  const li = post.parentElement;
  if (li && li.tagName === 'LI') {
    // Count only outermost posts: a quoted post nests a second
    // [role="article"] inside the same <li>, and counting it made
    // cellOf return the inner post div, leaving an empty <li>
    // shell (padding + border) behind when the post was hidden
    // (verified in the comprehensive fixture, quoteTweets=hide).
    const outermost = Array.from(li.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)).filter((el) => {
      for (let p = el.parentElement; p && p !== li; p = p.parentElement) {
        if (p.matches(ARTICLE_SELECTOR)) return false;
      }
      return true;
    });
    if (outermost.length === 1) return li;
  }
  return post;
}

function hideCell(cell: HTMLElement, reason: string, id = ''): void {
  const prev = HIDDEN_CELLS.get(cell);
  // React re-render can wipe our display:none; trusting the Map
  // alone meant the ad resurfaced and was never re-hidden.
  if (prev !== undefined && prev === id && cell.style.getPropertyValue('display') === 'none') return;
  HIDDEN_CELLS.set(cell, id);
  cell.setAttribute(HIDDEN_ATTR, reason);
  cell.style.setProperty('display', 'none', 'important');
  if (prev === undefined) hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;
}

function unhideCell(cell: HTMLElement): void {
  if (!HIDDEN_CELLS.has(cell)) return;
  HIDDEN_CELLS.delete(cell);
  cell.removeAttribute(HIDDEN_ATTR);
  cell.style.removeProperty('display');
}

export function tweetIdOf(article: Element): string {
  return domTweetIdOf(article);
}

function articleText(article: Element): string {
  return articleTextOf(article);
}

export function handleOf(article: Element): string {
  return domHandleOf(article);
}

/**
 * Ancestors (below the post root) of every video player / lazy
 * poster / play button in the post. Labels inside that region are
 * player UI (duration, play/pause, captions, ad-break chrome),
 * not promoted markers: after play swaps poster -> <video>, the
 * filter rescan must not reclassify the post from player labels
 * and hide it mid-playback (live 2026-12-12: whole post vanished
 * on play, hidden count unchanged).
 */
function videoRegionAncestors(article: Element): Set<Element> {
  const region = new Set<Element>();
  const seeds = article.querySelectorAll(
    'video, [aria-label="播放此视频"], [aria-label="Play video"], img[alt="嵌入式视频"], img[src*="amplify_video_thumb/"], img[src*="ext_tw_video_thumb/"]',
  );
  for (const seed of seeds) {
    for (let el: Element | null = seed; el && el !== article; el = el.parentElement) {
      // Stop below post chrome: the content column containing the
      // header/body/action bar is not player region.
      if (
        el !== seed &&
        (el.querySelector('.x-engagement-button') ||
          el.querySelector(POST_TEXT_SELECTOR) ||
          el.querySelector('a[href*="/status/"] time'))
      ) {
        break;
      }
      region.add(el);
      if (el.classList.contains('omx-media-frame')) break;
    }
  }
  return region;
}

function isPromotedCell(article: Element): boolean {
  if (article.querySelector('[data-testid="placementTracking"]')) return true;
  // Heuristic (new DOM has no placementTracking marker): promoted
  // posts carry an exact label leaf ("广告" / "Promoted" / ...) in
  // the header/meta area. The previous rule also required NO <time>
  // and only scanned the first 60 candidate leaves; live promoted
  // posts (IBKR, Grok, 2026-12-12 Windows B) stayed visible, i.e.
  // they carry a timestamp and/or the label sits deeper. Now: an
  // exact label leaf anywhere outside the body text, the quoted
  // post and the action bar counts, timestamp or not. A normal
  // post merely mentioning the word keeps it inside the body text
  // element, so it stays visible (covered by test).
  const social = article.querySelector<HTMLElement>('[data-testid="socialContext"]');
  if (social) {
    const socialText = (social.innerText || social.textContent || '').trim();
    if (PROMOTED_LABELS.includes(normLabel(socialText)) || PROMOTED_ATTRIBUTION_RE.test(socialText)) {
      return true;
    }
  }
  const videoRegion = videoRegionAncestors(article);
  const inVideoRegion = (el: Element) => {
    for (let node: Element | null = el; node && node !== article; node = node.parentElement) {
      if (videoRegion.has(node)) return true;
    }
    return false;
  };
  // aria-labels on the post/header sometimes carry the label.
  for (const el of article.querySelectorAll<HTMLElement>('[aria-label]')) {
    if (inVideoRegion(el)) continue;
    const label = (el.getAttribute('aria-label') || '').trim();
    if (PROMOTED_LABELS.includes(normLabel(label))) return true;
    if (el === article && PROMOTED_ATTRIBUTION_RE.test(label)) return true;
  }
  const bodyTexts = Array.from(article.querySelectorAll(POST_TEXT_SELECTOR));
  const mainBody = bodyTexts[0] ?? null;
  // Quoted region: nested post element, or the role=link block
  // holding the second body text. A promoted label in there
  // belongs to the quoted post, not this one.
  const quotedRegions: Element[] = [];
  const nested = article.querySelector(ARTICLE_SELECTOR);
  if (nested && nested !== article) quotedRegions.push(nested);
  if (bodyTexts.length > 1) {
    const roleLink = bodyTexts[1].closest('[role="link"]');
    if (roleLink && roleLink !== article && article.contains(roleLink)) {
      quotedRegions.push(roleLink);
    }
  }
  const inQuoted = (el: Element) => quotedRegions.some((region) => region.contains(el));
  const actionBar = actionBarOf(article);

  const candidates = article.querySelectorAll<HTMLElement>('span, div, a');
  for (const el of candidates) {
    // Label leaf may carry an icon/svg child beside the text.
    if (el.children.length !== 0 && ![...el.children].every((c) => c.tagName === 'svg' || c.tagName === 'SVG')) continue;
    if (inVideoRegion(el)) continue;
    if (mainBody && mainBody.contains(el)) continue;
    // Author nickname leaf exactly "广告"/"Promoted" is a name,
    // not a promoted marker.
    if (el.closest('[data-testid="User-Name"]')) continue;
    const head = article.querySelector(':scope > article')?.firstElementChild;
    if (head && head.contains(el) && el.closest('a[href^="/"]:not([href*="/status/"])')) continue;
    if (inQuoted(el)) continue;
    if (actionBar && actionBar.contains(el)) continue;
    // Link-card titles/domains are leaves too; an exact label
    // there is card content, not a promoted marker. Card anchors
    // point off-site (or to /i/article/); header/meta leaves are
    // not inside such anchors.
    const anchor = el.closest('a[href]');
    if (anchor) {
      const href = anchor.getAttribute('href') || '';
      if (/^https?:\/\//.test(href) && !/^https?:\/\/(www\.)?(x|twitter)\.com\//.test(href)) {
        continue;
      }
      if (href.includes('/i/article/')) continue;
    }
    const text = (el.innerText || el.textContent || '').trim();
    if (!text || text.length > 40) continue;
    if (PROMOTED_LABELS.includes(normLabel(text))) return true;
    if (PROMOTED_ATTRIBUTION_RE.test(text)) return true;
  }
  return false;
}

// telegram only as contact signal, not adult signal: mentioning
// Telegram alone must not hide a post. vx needs word boundaries.
const DOM_ADULT_RE = /(onlyfans|fansly|fanvue|nsfw|porn|18\+|成人|约炮|裸聊|福利姬|门槛|电报|加我|私信|包养|外围|楼凤|空降|看片|黄片|主页看|点我主页|看我简介)/i;
const DOM_CONTACT_RE = /(t\.me\/|https?:\/\/|\bvx\b|微信|扫码|二维码|telegram)/i;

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
  const networkReason = id ? FILTERED_IDS.get(id) : undefined;
  if (networkReason === 'ad' && settings.filter.ads) return 'ad';
  if (networkReason === 'adult-spam' && settings.filter.adultSpam) return 'adult-spam';
  if (networkReason === 'custom-word') return 'custom-word';
  const text = articleText(article);
  const handle = handleOf(article);

  if (settings.filter.ads && isPromotedCell(article)) return 'ad';
  if (settings.filter.hideGrokTweets && article.querySelector('a[href^="/i/grok/share/"]')) return 'grok';
  if (settings.filter.retweets === 'hide' && isRetweet(article)) return 'retweet';
  if (settings.filter.quoteTweets === 'hide' && hasQuote(article)) return 'quote';
  if (settings.filter.minEngagement > 0) {
    const engagement = engagementOf(article);
    if (engagement >= 0 && engagement < settings.filter.minEngagement) return 'low-engagement';
  }
  if (matchesCustomBlock(text, handle)) return 'custom-word';

  if (settings.filter.adultSpam && domAdultSpam(text, handle)) return 'adult-spam';
  return '';
}

function scan(root: ParentNode): void {
  const articles = postElements(root);
  for (const article of articles) {
    const cell = cellOf(article);
    if (!cell) continue;
    const reason = shouldHide(article);
    if (reason) {
      hideCell(cell, reason, tweetIdOf(article));
    } else if (HIDDEN_CELLS.has(cell)) {
      // Filter turned off / threshold lowered / node recycled for
      // a different post: restore instead of staying hidden.
      unhideCell(cell);
    }
  }
  // Prune cells no longer in the document so the map stays bounded.
  for (const cell of Array.from(HIDDEN_CELLS.keys())) {
    if (!cell.isConnected) HIDDEN_CELLS.delete(cell);
  }
}

let observer: MutationObserver | null = null;

export function startFiltering(): void {
  const run = debounce(() => scan(document), 120);
  run();
  if (observer) observer.disconnect();
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.addedNodes.length || m.type === 'attributes') {
        run();
        return;
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });

  onTweet((tweet: HarvestedTweet) => {
    const settings = getSettings();
    if (!settings.enabled) return;
    if (tweet.isPromoted && settings.filter.ads) {
      FILTERED_IDS.set(tweet.id, 'ad');
      hideById(tweet.id, 'ad');
      return;
    }
    if (tweet.isAdultSpam && settings.filter.adultSpam) {
      FILTERED_IDS.set(tweet.id, 'adult-spam');
      hideById(tweet.id, 'adult-spam');
      return;
    }
    if (matchesCustomBlock(tweet.text, tweet.handle)) {
      FILTERED_IDS.set(tweet.id, 'custom-word');
      hideById(tweet.id, 'custom-word');
    }
  });

  onSettingsChange(() => {
    // Re-scan with current settings; scan() unhides cells that no
    // longer match, so toggling a filter off restores posts.
    run();
  });
}

function hideById(id: string, reason: string): void {
  const links = document.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]');
  for (const link of links) {
    // Exact id (substring matched longer ids with this prefix) and
    // only the post's OWN link: a quoted post's link inside an
    // outer post must not hide the outer post.
    if (link.href.match(/\/status\/(\d+)/)?.[1] !== id) continue;
    const article = link.closest<HTMLElement>(ARTICLE_SELECTOR);
    if (!article || tweetIdOf(article) !== id) continue;
    const cell = cellOf(article);
    if (cell) hideCell(cell, reason, id);
  }
}

export function stopFiltering(): void {
  observer?.disconnect();
  observer = null;
}
