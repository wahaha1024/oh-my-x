import { getSettings, onSettingsChange } from '../core/config';
import {
  ARTICLE_SELECTOR,
  POST_TEXT_SELECTOR,
  actionBarOf,
  articleTextOf,
  engagementFromLabel,
  handleOf as domHandleOf,
  quotedRegionsOf,
  tweetIdOf as domTweetIdOf,
} from '../core/dom';
import {
  adultSpamSignals,
  classifyAdultSpam,
  matchesCustomBlock,
  onTweet,
} from '../core/network';
import { t } from '../core/i18n';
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
const FILTERED_IDS_CAP = 2000;

/** Bounded insert: long sessions harvested ids forever (audit #2).
 *  Value is the reason category, optionally `\t<hit detail>` for
 *  the placeholder bar (e.g. adult-spam\t命中「福利姬」+私信我）. */
function setFilteredId(id: string, reason: string, detail = ''): void {
  if (FILTERED_IDS.has(id)) FILTERED_IDS.delete(id);
  FILTERED_IDS.set(id, detail ? `${reason}\t${detail}` : reason);
  while (FILTERED_IDS.size > FILTERED_IDS_CAP) {
    const oldest = FILTERED_IDS.keys().next().value;
    if (oldest === undefined) break;
    FILTERED_IDS.delete(oldest);
  }
}

function filteredEntry(id: string): { reason: string; detail: string } | undefined {
  const raw = FILTERED_IDS.get(id);
  if (raw === undefined) return undefined;
  const tab = raw.indexOf('\t');
  return tab < 0
    ? { reason: raw, detail: '' }
    : { reason: raw.slice(0, tab), detail: raw.slice(tab + 1) };
}

/** Split a `reason` / `reason\thit detail` verdict string. */
function splitVerdict(verdict: string): { reason: string; detail: string } {
  const tab = verdict.indexOf('\t');
  return tab < 0
    ? { reason: verdict, detail: '' }
    : { reason: verdict.slice(0, tab), detail: verdict.slice(tab + 1) };
}

/**
 * Preserved network verdict inputs, keyed by tweet id.
 *
 * FILTERED_IDS alone is not enough to re-judge a post after a
 * settings change: deleting the cached adult-spam verdict and
 * re-judging from the DOM loses the followers/account-age bonus
 * points the network payload carried, so a post hidden by
 * "strong(2) + low followers(1)" at the aggressive level stayed
 * visible after toggling the filter off/on, changing the level
 * away and back, or removing the author from the whitelist —
 * until a fresh payload or a page refresh. Keeping the score
 * inputs (text, handle, promoted flag, followers, account
 * creation time, original spam reason) lets every revalidation
 * re-run the exact network classifier under the CURRENT
 * settings, in both directions: stricter settings unhide,
 * looser settings re-hide, no new payload needed.
 *
 * Only potentially-hideable tweets are kept (promoted, a strong
 * adult signal — the classifier's necessary condition — or a
 * current custom-word match), so ordinary timeline traffic does
 * not accumulate post text in memory.
 */
interface NetworkMeta {
  text: string;
  handle: string;
  isPromoted: boolean;
  spamReason: string;
  followers: number | null;
  userCreatedAt: number | null;
  /** Last verdict + the settings key it was computed under, so
   *  repeated scans of the same post do not re-run the classifier
   *  (observer batches re-judge posts often). */
  verdictKey?: string;
  verdict?: string;
}
const NETWORK_META = new Map<string, NetworkMeta>();
const NETWORK_META_CAP = 2000;

/** Followers / account creation from the raw GraphQL result —
 *  the same fields core/network.ts scores with. HarvestedTweet
 *  does not surface them, so they are read off `raw` here. */
function networkMetaOf(tweet: HarvestedTweet): NetworkMeta {
  const user = (tweet.raw as {
    core?: {
      user_results?: {
        result?: {
          legacy?: { followers_count?: number; created_at?: string };
          core?: { followers_count?: number; created_at?: string };
        };
      };
    };
  } | undefined)?.core?.user_results?.result;
  const followersRaw = user?.legacy?.followers_count ?? user?.core?.followers_count;
  let followers =
    typeof followersRaw === 'number' && Number.isFinite(followersRaw) ? followersRaw : null;
  const createdRaw = user?.legacy?.created_at || user?.core?.created_at;
  const createdParsed = createdRaw ? Date.parse(createdRaw) : NaN;
  let userCreatedAt = Number.isNaN(createdParsed) ? null : createdParsed;
  // Raw shape drifted / absent: the original spam reason still
  // names the bonuses that were applied (+低粉 / +新号), and the
  // text re-derives every other score input exactly, so
  // synthesize bonus-equivalent inputs rather than losing them.
  if (followers === null && tweet.spamReason.includes('低粉')) followers = 0;
  if (userCreatedAt === null && tweet.spamReason.includes('新号')) userCreatedAt = Date.now();
  return {
    text: tweet.text,
    handle: tweet.handle,
    isPromoted: tweet.isPromoted,
    spamReason: tweet.spamReason,
    followers,
    userCreatedAt,
  };
}

function rememberNetworkMeta(tweet: HarvestedTweet): void {
  if (!tweet.id) return;
  if (
    !tweet.isPromoted &&
    !tweet.isAdultSpam &&
    adultSpamSignals(tweet.text).strong.length === 0 &&
    !matchesCustomBlock(tweet.text, tweet.handle)
  ) {
    return;
  }
  if (NETWORK_META.has(tweet.id)) NETWORK_META.delete(tweet.id);
  NETWORK_META.set(tweet.id, networkMetaOf(tweet));
  while (NETWORK_META.size > NETWORK_META_CAP) {
    const oldest = NETWORK_META.keys().next().value;
    if (oldest === undefined) break;
    NETWORK_META.delete(oldest);
  }
}

/**
 * Re-judge a harvested tweet under the CURRENT settings from its
 * preserved inputs. Returns '' or `reason` / `reason\thit detail`
 * with the same precedence as the live network path
 * (ad > adult-spam > custom-word). '' also when no meta was
 * preserved for the id (never harvested, or evicted).
 */
function networkVerdict(id: string, handleHint = ''): string {
  const meta = NETWORK_META.get(id);
  if (!meta) return '';
  const settings = getSettings();
  const f = settings.filter;
  // Day bucket: the young-account bonus can age out mid-session.
  const key = JSON.stringify([
    settings.enabled, f.ads, f.adultSpam, f.adultSpamLevel,
    f.whitelist, f.customBlockWords, f.excludeWords,
    meta.handle ? '' : handleHint,
    Math.floor(Date.now() / 86_400_000),
  ]);
  if (meta.verdictKey === key && meta.verdict !== undefined) return meta.verdict;
  let verdict = '';
  if (settings.enabled) {
    const handle = meta.handle || handleHint;
    if (meta.isPromoted && f.ads) {
      verdict = 'ad';
    } else if (f.adultSpam && !isWhitelisted(handle)) {
      const detail = classifyAdultSpam(meta.text, {
        level: f.adultSpamLevel,
        followers: meta.followers,
        accountAgeDays:
          meta.userCreatedAt !== null ? (Date.now() - meta.userCreatedAt) / 86_400_000 : null,
      });
      if (detail) verdict = `adult-spam\t${detail}`;
    }
    if (!verdict && matchesCustomBlock(meta.text, handle)) {
      const word = matchedBlockWord(meta.text, handle);
      verdict = word ? `custom-word\t命中「${word}」` : 'custom-word';
    }
  }
  meta.verdictKey = key;
  meta.verdict = verdict;
  return verdict;
}

/** Bring FILTERED_IDS for one id in line with its preserved
 *  network inputs under current settings. Returns the verdict. */
function syncFilteredId(id: string, handleHint = ''): string {
  const verdict = networkVerdict(id, handleHint);
  if (verdict) {
    const { reason, detail } = splitVerdict(verdict);
    const cached = filteredEntry(id);
    if (!cached || cached.reason !== reason || cached.detail !== detail) {
      setFilteredId(id, reason, detail);
    }
  } else if (NETWORK_META.has(id)) {
    FILTERED_IDS.delete(id);
  }
  return verdict;
}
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

const TRANSLATION_CHROME_RE =
  /^(显示原文|顯示原文|Show original|显示翻译|顯示翻譯|Show translation|翻译自|翻譯自|Translated from)/;
const COMMUNITY_NOTE_RE =
  /community notes?|社群附注|社区笔记|社區筆記|コミュニティノート|커뮤니ティ 노트|readers added context|读者添加|讀者添加/i;

function hasQuote(article: Element): boolean {
  // Structural first: nested post element or role="link" quote
  // card (quotedRegionsOf, shared with media attribution).
  if (quotedRegionsOf(article).length > 0) return true;
  // Fallback (old DOM quote block without role="link"): a second
  // body-text block. But translated posts (译文+原文) and
  // community notes also render a second text block — counting
  // those folded normal posts as "quote" (audit P2-4).
  const texts = Array.from(article.querySelectorAll(POST_TEXT_SELECTOR));
  if (texts.length < 2) return false;
  for (const el of article.querySelectorAll('span, div, button, a')) {
    if (el.children.length !== 0) continue;
    if (TRANSLATION_CHROME_RE.test((el.textContent || '').trim())) return false;
  }
  return texts.slice(1).some((text) => {
    for (let node: Element | null = text; node && node !== article; node = node.parentElement) {
      const marker = `${node.getAttribute('data-testid') || ''} ${node.className || ''}`;
      if (/birdwatch|community.?note/i.test(marker)) return false;
      // Note header sits in a sibling/ancestor block of the note text.
      if (node !== text && COMMUNITY_NOTE_RE.test(node.textContent || '')) return false;
    }
    return true;
  });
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

/** Post elements enclosing `article` (quoted post, or the detail
 *  page's thread container), innermost first. */
function ancestorArticles(article: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let p = article.parentElement; p; p = p.parentElement) {
    if (p.matches(ARTICLE_SELECTOR)) out.push(p);
  }
  return out;
}

/**
 * A post nested inside a detail thread container: every enclosing
 * post element is a container with no status link of its own, so
 * the inner focal/reply posts are the real posts. A quoted post
 * is the opposite shape — its enclosing post HAS its own id — and
 * must not be treated as an independent cell (its verdict would
 * hide a slice of the quoting post; the quoting post is judged
 * as a whole, as before).
 */
function isThreadNested(article: Element, idOf: (el: Element) => string = tweetIdOf): boolean {
  const ancestors = ancestorArticles(article);
  return ancestors.length > 0 && ancestors.every((a) => idOf(a) === '');
}

/** The element to hide for a judged post. Thread-nested focal /
 *  reply posts hide as themselves: cellOf would climb to the
 *  thread's cell/li and take the whole conversation down. */
function cellForArticle(article: HTMLElement): HTMLElement | null {
  if (isThreadNested(article)) return article;
  return cellOf(article);
}

/**
 * Contexts the filter must never hide posts in (0.9.38 audit
 * subset C #11), however strong the verdict:
 *  - our own tweet-popup clone (and any script UI): the user
 *    explicitly opened this post; hiding the clone left a
 *    placeholder bar inside the popup instead of the post.
 *  - the detail page's focal post (URL /status/<id> == post id):
 *    explicitly navigated to. Replies on the same page are still
 *    judged — only the focal post is exempt.
 *  - DM conversations (/i/chat, /messages): a post someone sent
 *    you is not timeline spam to silently collapse.
 *  - bookmarks (/i/bookmarks, and /i/history whose default tab is
 *    书签 — phaseZ3; /i/history/likes is a different tab and stays
 *    filterable): deliberately saved posts.
 *  - native dialogs (quote/reply compose previews, share sheets):
 *    the post is shown as context for an action in progress.
 * Exclusion is per-context, not a pardon: FILTERED_IDS / network
 * verdicts are left untouched, so the same post is hidden again
 * when it appears on the timeline.
 */
function isFilterExcludedContext(article: Element): boolean {
  if (
    article.closest(
      '.omx-tweet-popup, .omx-lightbox, #omx-root, ' +
        '[role="dialog"], [aria-modal="true"], [data-testid="DMConversation"]',
    )
  ) {
    return true;
  }
  const path = location.pathname;
  if (/^\/(i\/chat|messages)(\/|$)/.test(path)) return true;
  if (/^\/i\/bookmarks(\/|$)/.test(path) || /^\/i\/history\/?$/.test(path)) {
    return true;
  }
  const focalId = path.match(/\/status\/(\d+)/)?.[1];
  if (focalId && tweetIdOf(article) === focalId) return true;
  return false;
}

/**
 * Every post the filter judges independently: outermost posts
 * plus thread-nested focal/reply posts. postElements() alone
 * returns only the outermost element, which on a detail page is
 * the id-less thread container — network verdicts for the inner
 * posts could never be matched to a DOM node, and a settings
 * change never unhid/re-hid them. Quoted posts stay excluded
 * (see isThreadNested), as do the contexts above (popup clone,
 * detail focal, DM, bookmarks, dialogs) so network verdicts
 * (flushHideById indexes through here) cannot hide them either.
 */
function filterableArticles(): HTMLElement[] {
  const all = Array.from(document.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR));
  const idCache = new Map<Element, string>();
  const idOf = (el: Element): string => {
    let id = idCache.get(el);
    if (id === undefined) {
      id = tweetIdOf(el);
      idCache.set(el, id);
    }
    return id;
  };
  return all.filter(
    (article) =>
      !isFilterExcludedContext(article) &&
      ancestorArticles(article).every((a) => idOf(a) === ''),
  );
}

// Placeholder bars (v0.9.32, audit #3): a hidden post leaves a
// low-key bar instead of vanishing silently, so a false positive
// is visible and one click expands the original post.
const HIDDEN_BARS = new Map<HTMLElement, HTMLButtonElement>();
// Cells the user manually expanded, keyed to the tweet id they
// expanded; a recycled cell showing a different post re-hides.
const EXPANDED_CELLS = new Map<HTMLElement, string>();

/** Expanded-state key: tweet id when there is one; for id-less
 *  posts (direct ads) a reason/detail/content signature, so a
 *  manually expanded ad is not re-folded by the next scan just
 *  because its id is '' (audit P2-6), while a recycled cell
 *  showing different content still re-hides. */
function expandedKey(
  cell: HTMLElement,
  id: string,
  reason: string,
  detail = '',
): string {
  if (id) return id;
  const article = cell.querySelector(ARTICLE_SELECTOR) || cell;
  const text = (articleTextOf(article) || '').slice(0, 80);
  return `noid|${reason}|${detail}|${domHandleOf(article)}|${text}`;
}
// Merged placeholder bars (v0.9.33): a run of adjacent hidden
// cells collapses to ONE bar on the first cell ("已隐藏 N 条…"),
// the rest collapse to zero height. Clicking expands to the
// per-post bars (each still expandable to the original post);
// the group bar then reads 收起合并 and merges back. Group state
// is recomputed from the live DOM on every scan, so virtual-list
// recycling cannot leave stale counts: a recycled cell leaves
// HIDDEN_CELLS (unhideCell) and the next regroup recounts.
const GROUP_BARS = new Map<HTMLElement, HTMLButtonElement>();
// Members of groups the user expanded to per-post bars.
const EXPANDED_GROUPS = new Set<HTMLElement>();

const REASON_LABEL_KEYS: Record<string, string> = {
  ad: 'filter.reason.ad',
  'adult-spam': 'filter.reason.adultSpam',
  'custom-word': 'filter.reason.customWord',
  retweet: 'filter.reason.retweet',
  quote: 'filter.reason.quote',
  grok: 'filter.reason.grok',
  'low-engagement': 'filter.reason.lowEngagement',
};

// Hit detail per hidden cell (e.g. 命中「福利姬」+私信我）, shown on
// the placeholder bar so a false positive explains itself.
const HIDDEN_DETAIL = new Map<HTMLElement, string>();
// Reason category per hidden cell. HIDDEN_ATTR mirrors it in the
// DOM, but React can wipe the attribute; the map is the record
// hideCell compares against to decide whether a re-judgement
// actually changed anything (reason/detail/attr refresh).
const HIDDEN_REASON = new Map<HTMLElement, string>();

function barLabel(reason: string, expanded: boolean, detail = ''): string {
  const base = t(REASON_LABEL_KEYS[reason] || 'filter.reason.other');
  const label = detail ? `${base}（${detail}）` : base;
  return expanded
    ? t('filter.hiddenBarCollapse', { label })
    : t('filter.hiddenBar', { label });
}

function ensureBar(cell: HTMLElement, reason: string, id: string, detail = ''): void {
  let bar = HIDDEN_BARS.get(cell);
  if (!bar) {
    bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'omx-hidden-bar';
    bar.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const cellId = HIDDEN_CELLS.get(cell) ?? id;
      const cellReason = HIDDEN_REASON.get(cell) || cell.getAttribute(HIDDEN_ATTR) || reason;
      const key = expandedKey(cell, cellId, cellReason, HIDDEN_DETAIL.get(cell) || '');
      if (EXPANDED_CELLS.get(cell) === key && !cell.classList.contains('omx-cell-hidden')) {
        EXPANDED_CELLS.delete(cell);
        cell.classList.add('omx-cell-hidden');
        bar!.textContent = barLabel(cellReason, false, HIDDEN_DETAIL.get(cell) || '');
      } else {
        EXPANDED_CELLS.set(cell, key);
        cell.classList.remove('omx-cell-hidden');
        bar!.textContent = barLabel(cellReason, true, HIDDEN_DETAIL.get(cell) || '');
      }
      scheduleRegroup();
    });
    HIDDEN_BARS.set(cell, bar);
  }
  if (detail) HIDDEN_DETAIL.set(cell, detail);
  else HIDDEN_DETAIL.delete(cell);
  const expanded = EXPANDED_CELLS.get(cell) === expandedKey(cell, id, reason, detail);
  const label = barLabel(reason, expanded, detail);
  // Guarded like setBarText: rewriting identical text still
  // replaces the text node and feeds our own mutation observer.
  if (bar.textContent !== label) bar.textContent = label;
  // Inside the cell, first child: as a sibling the bar reserved no
  // space in X's virtual-list layout and the next post overlapped
  // it (live 2026-12-14). Inside, the cell collapses to bar height
  // and X remeasures it like any other cell.
  if (bar.parentNode !== cell) {
    cell.insertBefore(bar, cell.firstChild);
  }
}

function removeBar(cell: HTMLElement): void {
  const bar = HIDDEN_BARS.get(cell);
  if (bar) {
    bar.remove();
    HIDDEN_BARS.delete(cell);
  }
  const groupBar = GROUP_BARS.get(cell);
  if (groupBar) {
    groupBar.remove();
    GROUP_BARS.delete(cell);
  }
  cell.classList.remove('omx-cell-merged-away');
  EXPANDED_CELLS.delete(cell);
  EXPANDED_GROUPS.delete(cell);
  HIDDEN_DETAIL.delete(cell);
  HIDDEN_REASON.delete(cell);
}

function isExpandedCell(cell: HTMLElement): boolean {
  const id = HIDDEN_CELLS.get(cell);
  if (id === undefined) return false;
  const key = expandedKey(
    cell, id, HIDDEN_REASON.get(cell) || '', HIDDEN_DETAIL.get(cell) || '',
  );
  return EXPANDED_CELLS.get(cell) === key &&
    !cell.classList.contains('omx-cell-hidden');
}

/** Adjacent in the timeline: same parent, nothing but empty
 *  spacer siblings between them. */
function areAdjacent(a: HTMLElement, b: HTMLElement): boolean {
  if (a.parentElement !== b.parentElement || !a.parentElement) return false;
  let node = a.nextElementSibling;
  while (node && node !== b) {
    if (node.querySelector(ARTICLE_SELECTOR)) return false;
    if ((node as HTMLElement).offsetHeight > 0) return false;
    node = node.nextElementSibling;
  }
  return node === b;
}

/** Runs of >=2 adjacent hidden (not user-expanded) cells. */
function hiddenGroups(): HTMLElement[][] {
  const cells = Array.from(HIDDEN_CELLS.keys())
    .filter((cell) => cell.isConnected && !isExpandedCell(cell))
    .sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
  const groups: HTMLElement[][] = [];
  let run: HTMLElement[] = [];
  for (const cell of cells) {
    if (run.length > 0 && areAdjacent(run[run.length - 1], cell)) {
      run.push(cell);
    } else {
      if (run.length >= 2) groups.push(run);
      run = [cell];
    }
  }
  if (run.length >= 2) groups.push(run);
  return groups;
}

function mergedReasonLabel(group: HTMLElement[]): string {
  const reasons = new Set(
    group.map((cell) => HIDDEN_REASON.get(cell) || cell.getAttribute(HIDDEN_ATTR) || ''),
  );
  if (reasons.size === 1) {
    const [only] = reasons;
    return t(REASON_LABEL_KEYS[only] || 'filter.reason.other');
  }
  if ([...reasons].every((r) => r === 'ad' || r === 'adult-spam')) {
    return t('filter.reason.mixed');
  }
  return t('filter.reason.other');
}

function ensureGroupBar(cell: HTMLElement): HTMLButtonElement {
  let bar = GROUP_BARS.get(cell);
  if (!bar) {
    bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'omx-hidden-bar omx-hidden-group-bar';
    bar.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const group = hiddenGroups().find((g) => g[0] === cell) || [cell];
      if (group.some((c) => EXPANDED_GROUPS.has(c))) {
        for (const c of group) EXPANDED_GROUPS.delete(c);
      } else {
        for (const c of group) EXPANDED_GROUPS.add(c);
      }
      regroupBars();
    });
    GROUP_BARS.set(cell, bar);
  }
  if (bar.parentNode !== cell) cell.insertBefore(bar, cell.firstChild);
  return bar;
}

function setBarText(bar: HTMLButtonElement, text: string): void {
  // Guarded: setting textContent replaces the node and would
  // retrigger our own mutation observer into a regroup loop.
  if (bar.textContent !== text) bar.textContent = text;
}

/** Recompute merged/expanded placeholder presentation. Idempotent:
 *  a regroup with no state change mutates nothing. */
function regroupBars(): void {
  const groups = hiddenGroups();
  const grouped = new Set<HTMLElement>();
  for (const group of groups) {
    const expanded = group.some((cell) => EXPANDED_GROUPS.has(cell));
    if (expanded) for (const cell of group) EXPANDED_GROUPS.add(cell);
    const first = group[0];
    const groupBar = ensureGroupBar(first);
    groupBar.dataset.state = expanded ? 'expanded' : 'merged';
    setBarText(
      groupBar,
      expanded
        ? t('filter.hiddenBarMergeBack', { n: group.length })
        : t('filter.hiddenBarMerged', { n: group.length, label: mergedReasonLabel(group) }),
    );
    for (const cell of group) {
      grouped.add(cell);
      const bar = HIDDEN_BARS.get(cell);
      if (expanded) {
        bar?.classList.remove('omx-bar-merged-away');
        cell.classList.remove('omx-cell-merged-away');
      } else {
        bar?.classList.add('omx-bar-merged-away');
        if (cell !== first) cell.classList.add('omx-cell-merged-away');
        else cell.classList.remove('omx-cell-merged-away');
      }
    }
  }
  // Cells no longer in a run: drop group presentation entirely.
  for (const cell of Array.from(HIDDEN_CELLS.keys())) {
    if (grouped.has(cell)) continue;
    const groupBar = GROUP_BARS.get(cell);
    if (groupBar) {
      groupBar.remove();
      GROUP_BARS.delete(cell);
    }
    HIDDEN_BARS.get(cell)?.classList.remove('omx-bar-merged-away');
    cell.classList.remove('omx-cell-merged-away');
    if (!cell.isConnected) EXPANDED_GROUPS.delete(cell);
  }
}

let regroupTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRegroup(): void {
  if (regroupTimer) return;
  regroupTimer = setTimeout(() => {
    regroupTimer = null;
    regroupBars();
  }, 60);
}

function hideCell(cell: HTMLElement, reason: string, id = '', detail = ''): void {
  const prev = HIDDEN_CELLS.get(cell);
  const prevReason = HIDDEN_REASON.get(cell);
  const expanded = EXPANDED_CELLS.get(cell) === expandedKey(cell, id, reason, detail);
  // React re-render can wipe our display:none; trusting the Map
  // alone meant the ad resurfaced and was never re-hidden. The
  // early return must also verify reason/detail/attribute: the
  // same post re-judged under a different category (block word
  // removed, adult-spam now the reason) kept the stale bar label
  // and data-omx-hidden forever, and a lone wiped HIDDEN_ATTR
  // was never restored, so the observer re-queued the cell on
  // every mutation batch without ever fixing it.
  if (
    prev !== undefined && prev === id &&
    prevReason === reason &&
    (HIDDEN_DETAIL.get(cell) || '') === detail &&
    cell.getAttribute(HIDDEN_ATTR) === reason &&
    (expanded || cell.classList.contains('omx-cell-hidden')) &&
    HIDDEN_BARS.get(cell)?.parentNode === cell
  ) return;
  HIDDEN_CELLS.set(cell, id);
  HIDDEN_REASON.set(cell, reason);
  cell.setAttribute(HIDDEN_ATTR, reason);
  // Hide the cell's contents, not the cell: .omx-cell-hidden keeps
  // the placeholder bar visible inside the cell (see ensureBar).
  cell.style.removeProperty('display');
  if (!expanded) cell.classList.add('omx-cell-hidden');
  else cell.classList.remove('omx-cell-hidden');
  ensureBar(cell, reason, id, detail);
  if (prev === undefined || prev !== id) {
    // Newly hidden post (a recycled cell hiding a different post
    // counts too; the old post's count stands).
    hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;
  } else if (prevReason && prevReason !== reason) {
    // Same post, new category: move the count, don't double it.
    if ((hiddenStats[prevReason] || 0) > 0) hiddenStats[prevReason] -= 1;
    hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;
  }
  scheduleRegroup();
}

function unhideCell(cell: HTMLElement): void {
  if (!HIDDEN_CELLS.has(cell)) return;
  HIDDEN_CELLS.delete(cell);
  cell.removeAttribute(HIDDEN_ATTR);
  cell.classList.remove('omx-cell-hidden');
  cell.style.removeProperty('display');
  removeBar(cell);
  scheduleRegroup();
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
  // NOTE: [data-testid="placementTracking"] is NOT a promoted
  // signal. X wraps every video player in it (view/placement
  // tracking, live 2026-12-14 phaseJ: ordinary video post
  // @GothicOrnate carried placementTracking>videoPlayer and was
  // hidden as an ad; clicking play inserted it and the whole
  // post vanished). Promoted detection relies on the exact
  // label leaf / attribution below plus network-level
  // promotedMetadata / entryId markers (core/network.ts).
  // Heuristic: promoted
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
  // Nested post or role="link" quote card — including a
  // pure-media quote with no second body text, whose Promoted
  // leaf used to hide the outer post (audit P2-5).
  const quotedRegions = quotedRegionsOf(article);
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

function isWhitelisted(handle: string): boolean {
  return getSettings().filter.whitelist.some(
    (h) => h.replace(/^@/, '').toLowerCase() === handle.toLowerCase(),
  );
}

/** DOM fallback uses the exact network classifier (core/network.ts)
 *  minus account stats, which the DOM does not carry: unknown
 *  followers/age add no bonus. Returns the hit detail or ''. */
function domAdultSpamDetail(text: string, handle: string): string {
  if (isWhitelisted(handle)) return '';
  return classifyAdultSpam(text, { level: getSettings().filter.adultSpamLevel });
}

/** The block word that matched, for the placeholder detail. */
function matchedBlockWord(text: string, handle: string): string {
  const { customBlockWords, excludeWords } = getSettings().filter;
  const hay = `${text}\n${handle}`.toLowerCase();
  for (const word of [...customBlockWords, ...excludeWords]) {
    const w = word.trim();
    if (w && hay.includes(w.toLowerCase())) return w;
  }
  return '';
}

/** Returns '' or `reason` / `reason\thit detail`. */
function shouldHide(article: Element): string {
  const settings = getSettings();
  if (!settings.enabled) return '';
  // Popup clone / detail focal / DM / bookmarks / dialog contexts
  // are never hidden (see isFilterExcludedContext). scanArticles
  // checks too (to unhide a cell that moved into such a context);
  // this guard keeps every other caller honest.
  if (isFilterExcludedContext(article)) return '';
  const id = tweetIdOf(article);
  const text = articleText(article);
  const handle = handleOf(article);
  // Preserved network inputs are authoritative when present:
  // re-judge with the payload's followers/age bonuses under the
  // CURRENT level/whitelist/switches instead of trusting (or
  // having deleted) the cached verdict. A '' here means the
  // network reasons no longer apply; DOM checks below still run
  // (promoted label, retweet/quote/engagement, DOM text rules).
  if (id && NETWORK_META.has(id)) {
    const verdict = syncFilteredId(id, handle);
    if (verdict) return verdict;
  } else {
    const cached = id ? filteredEntry(id) : undefined;
    if (cached?.reason === 'ad' && settings.filter.ads) return 'ad';
    if (cached?.reason === 'adult-spam' && settings.filter.adultSpam && !isWhitelisted(handle)) {
      return cached.detail ? `adult-spam\t${cached.detail}` : 'adult-spam';
    }
    if (cached?.reason === 'custom-word') {
      // Revalidate against the CURRENT word list: deleting the word
      // (or clearing the list) must restore the post without a
      // refresh. The old unconditional return kept it hidden for
      // the whole page lifetime (audit #4).
      const word = matchedBlockWord(text, handle);
      if (word) return `custom-word\t命中「${word}」`;
      FILTERED_IDS.delete(id);
    }
  }

  if (settings.filter.ads && isPromotedCell(article)) return 'ad';
  if (settings.filter.hideGrokTweets && article.querySelector('a[href^="/i/grok/share/"]')) return 'grok';
  if (settings.filter.retweets === 'hide' && isRetweet(article)) return 'retweet';
  if (settings.filter.quoteTweets === 'hide' && hasQuote(article)) return 'quote';
  if (settings.filter.minEngagement > 0) {
    const engagement = engagementOf(article);
    if (engagement >= 0 && engagement < settings.filter.minEngagement) return 'low-engagement';
  }
  if (matchesCustomBlock(text, handle)) {
    const word = matchedBlockWord(text, handle);
    return word ? `custom-word\t命中「${word}」` : 'custom-word';
  }

  if (settings.filter.adultSpam) {
    const detail = domAdultSpamDetail(text, handle);
    if (detail) return `adult-spam\t${detail}`;
  }
  return '';
}

function scanArticles(articles: Iterable<HTMLElement>): void {
  for (const article of articles) {
    if (!article.isConnected) continue;
    // A pure detail thread container (no id of its own, real
    // posts nested inside) is not a post: judging it reads the
    // focal post's text as its own and can hide the whole
    // conversation. The nested focal/reply posts are judged
    // individually instead.
    if (
      article.querySelector(ARTICLE_SELECTOR) &&
      tweetIdOf(article) === '' &&
      Array.from(article.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)).some(
        (inner) => tweetIdOf(inner) !== '' && isThreadNested(inner),
      )
    ) continue;
    const cell = cellForArticle(article);
    if (!cell) continue;
    // Excluded context (popup clone, detail focal, DM, bookmarks,
    // dialog): never hide, and restore a cell hidden earlier on
    // the timeline whose node SPA navigation reused here. The
    // cached verdict stays, so returning to the timeline re-hides.
    if (isFilterExcludedContext(article)) {
      if (HIDDEN_CELLS.has(cell)) unhideCell(cell);
      continue;
    }
    const verdict = shouldHide(article);
    if (verdict) {
      const { reason, detail } = splitVerdict(verdict);
      hideCell(cell, reason, tweetIdOf(article), detail);
    } else if (HIDDEN_CELLS.has(cell)) {
      // Filter turned off / threshold lowered / node recycled for
      // a different post: restore instead of staying hidden.
      unhideCell(cell);
    }
  }
  // Prune cells no longer in the document so the maps stay bounded.
  for (const cell of Array.from(HIDDEN_CELLS.keys())) {
    if (!cell.isConnected) {
      HIDDEN_CELLS.delete(cell);
      removeBar(cell);
    }
  }
  scheduleRegroup();
}

function scanAll(): void {
  // Outermost posts AND thread-nested focal/reply posts, so a
  // settings change unhides/re-hides detail-page posts that were
  // hidden by a network verdict, not just timeline posts.
  scanArticles(filterableArticles());
}

/** Any filter that can hide a post currently switched on? */
function filterActive(): boolean {
  const s = getSettings();
  if (!s.enabled) return false;
  const f = s.filter;
  return Boolean(
    f.ads || f.adultSpam || f.hideGrokTweets ||
    f.retweets === 'hide' || f.quoteTweets === 'hide' ||
    f.minEngagement > 0 ||
    f.customBlockWords.length > 0 || f.excludeWords.length > 0,
  );
}

let observer: MutationObserver | null = null;
let observing = false;

export function startFiltering(): void {
  // Incremental scanning (v0.9.32, audit #2): only articles that
  // actually changed are re-judged, instead of a full-document
  // scan on every mutation batch. Our own injected nodes
  // (placeholder bars, inline buttons) never queue work.
  const dirty = new Set<HTMLElement>();
  const flush = debounce(() => {
    const batch = Array.from(dirty);
    dirty.clear();
    scanArticles(batch);
  }, 120);
  const queueArticle = (el: Element | null): void => {
    const article = el?.closest?.<HTMLElement>(ARTICLE_SELECTOR);
    if (article) {
      dirty.add(article);
      flush();
    }
  };
  const isOwnNode = (node: Node): boolean =>
    node instanceof Element &&
    (node.classList.contains('omx-hidden-bar') ||
      node.classList.contains('omx-inline-btn') ||
      node.id === 'omx-root' ||
      // Popup clone churn (open, comment load, media wiring) is
      // an excluded context; never queue scans for it.
      node.closest('.omx-tweet-popup, .omx-lightbox, #omx-root') !== null);

  if (observer) observer.disconnect();
  observer = new MutationObserver((mutations) => {
    // React can wipe our hidden class/attr on a hidden cell
    // without a mutation inside that cell; on any batch, recheck
    // ONLY the cells whose omx-cell-hidden class, hidden attr or
    // placeholder bar actually went missing (user-expanded cells
    // legitimately lack the class). The old code re-judged every
    // hidden cell (full shouldHide) on every mutation batch —
    // during scroll/video playback that is constant wasted work
    // proportional to hidden count × batch rate.
    for (const cell of HIDDEN_CELLS.keys()) {
      if (!cell.isConnected || isExpandedCell(cell)) continue;
      const article = cell.matches(ARTICLE_SELECTOR)
        ? cell
        : cell.querySelector<HTMLElement>(ARTICLE_SELECTOR);
      // A hidden cell SPA navigation reused in an excluded
      // context (bookmarks/DM/detail focal/dialog) must be
      // restored even though its hidden class/bar are intact —
      // scanArticles unhides it. Route changes always produce a
      // mutation batch, so this recheck sees the new pathname.
      if (article && isFilterExcludedContext(article)) {
        dirty.add(article);
        flush();
        continue;
      }
      if (
        cell.classList.contains('omx-cell-hidden') &&
        cell.getAttribute(HIDDEN_ATTR) === HIDDEN_REASON.get(cell) &&
        HIDDEN_BARS.get(cell)?.parentNode === cell
      ) continue;
      if (article) {
        dirty.add(article);
        flush();
      }
    }
    for (const m of mutations) {
      if (m.type === 'attributes') {
        // href change = virtual-list cell recycled for a new post.
        queueArticle(m.target as Element);
        continue;
      }
      for (const node of m.addedNodes) {
        if (!(node instanceof Element) || isOwnNode(node)) continue;
        if (node.matches(ARTICLE_SELECTOR)) dirty.add(node as HTMLElement);
        for (const inner of node.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)) {
          dirty.add(inner);
        }
        // Content arriving inside an existing post (promoted
        // label, late text) re-judges that post.
        queueArticle(node);
      }
      if (dirty.size > 0) flush();
    }
  });

  // Cached network verdicts must not outlive the settings that
  // produced them (audit #4) — but simply deleting the cache and
  // re-judging from the DOM loses the network followers/age
  // bonuses, so posts that only crossed the threshold with those
  // bonuses never re-hid after a level/whitelist/toggle round
  // trip. Instead: ids with preserved network inputs are
  // RE-JUDGED under the new settings (syncFilteredId — stricter
  // settings clear them, looser settings restore/keep them,
  // including ids that were not hidden before, e.g. whitelist
  // removal or adult-spam switched on). Only ids whose inputs
  // were not preserved (evicted) fall back to the old selective
  // per-category clear, so clearing custom words still cannot
  // resurface a network-detected ad whose DOM label is absent.
  let lastFilterKey = '';
  const invalidateStaleVerdicts = (): void => {
    const settings = getSettings();
    const f = settings.filter;
    const key = JSON.stringify([
      settings.enabled,
      f.customBlockWords, f.excludeWords, f.whitelist,
      f.adultSpam, f.adultSpamLevel, f.ads,
    ]);
    if (lastFilterKey && key !== lastFilterKey) {
      const prev = JSON.parse(lastFilterKey) as unknown[];
      const next = JSON.parse(key) as unknown[];
      const staleReasons = new Set<string>();
      if (JSON.stringify(prev[1]) !== JSON.stringify(next[1]) ||
          JSON.stringify(prev[2]) !== JSON.stringify(next[2])) {
        staleReasons.add('custom-word');
      }
      if (JSON.stringify(prev[3]) !== JSON.stringify(next[3]) ||
          prev[4] !== next[4] || prev[5] !== next[5]) {
        staleReasons.add('adult-spam');
      }
      if (prev[6] !== next[6]) staleReasons.add('ad');
      if (prev[0] !== next[0]) {
        staleReasons.add('custom-word');
        staleReasons.add('adult-spam');
        staleReasons.add('ad');
      }
      // Re-judge everything with preserved inputs, in both
      // directions (also picks up newly-hideable ids).
      for (const id of NETWORK_META.keys()) syncFilteredId(id);
      // No preserved inputs: drop only the affected categories.
      for (const [id, raw] of FILTERED_IDS) {
        if (NETWORK_META.has(id)) continue;
        if (staleReasons.has(splitVerdict(raw).reason)) FILTERED_IDS.delete(id);
      }
    }
    lastFilterKey = key;
  };

  const syncObserver = (): void => {
    invalidateStaleVerdicts();
    // One full scan on every settings change: applies new rules
    // and unhides cells that no longer match.
    scanAll();
    if (filterActive() && !observing) {
      observer?.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['href'],
      });
      observing = true;
    } else if (!filterActive() && observing) {
      observer?.disconnect();
      observing = false;
    }
  };
  syncObserver();
  onSettingsChange(syncObserver);

  onTweet((tweet: HarvestedTweet) => {
    const settings = getSettings();
    if (!settings.enabled) return;
    // Preserve the score inputs BEFORE judging, and judge from
    // them under current settings — not from the harvest-time
    // isAdultSpam flag, which was computed under whatever
    // level/whitelist/toggle happened to be set then. A tweet
    // harvested while adult-spam was off, its author whitelisted,
    // or the level too strict is remembered, so flipping the
    // setting later re-judges it without a new payload.
    rememberNetworkMeta(tweet);
    const verdict = NETWORK_META.has(tweet.id)
      ? syncFilteredId(tweet.id, tweet.handle)
      : '';
    if (!verdict) return;
    const { reason, detail } = splitVerdict(verdict);
    hideById(tweet.id, reason, detail, tweet.handle);
  });
}

// Network verdicts arrive in bursts (one payload = many onTweet
// calls in one synchronous walk). Queue them and flush once per
// tick with a single id -> article index built from the live
// posts, instead of a full-document status-link scan per verdict.
// setFilteredId already ran synchronously, so posts rendered
// after the flush are still hidden by the observer scan path.
const pendingHideById = new Map<
  string,
  { reason: string; detail: string; handle: string }
>();
let hideByIdTimer: ReturnType<typeof setTimeout> | null = null;

/** Is a queued verdict still allowed by the CURRENT switches?
 *  Fallback for ids whose network inputs were evicted between
 *  queue and flush; with inputs preserved, flush re-judges the
 *  full verdict instead. */
function pendingStillAllowed(reason: string, detail: string, handle: string): boolean {
  const settings = getSettings();
  if (!settings.enabled) return false;
  if (reason === 'ad') return settings.filter.ads;
  if (reason === 'adult-spam') {
    return settings.filter.adultSpam && !isWhitelisted(handle);
  }
  if (reason === 'custom-word') {
    const words = [...settings.filter.customBlockWords, ...settings.filter.excludeWords];
    const hit = detail.match(/命中「(.+)」/)?.[1];
    if (!hit) return words.length > 0;
    return words.some((w) => w.trim().toLowerCase() === hit.toLowerCase());
  }
  return false;
}

function flushHideById(): void {
  hideByIdTimer = null;
  if (pendingHideById.size === 0) return;
  const pending = new Map(pendingHideById);
  pendingHideById.clear();
  // Re-validate against the settings in force NOW, not at queue
  // time: a verdict queued in a payload burst must not hide a
  // post after the user flipped the master/filter switch, raised
  // the adult level, or whitelisted the author in the same tick.
  // (Re-enabling later re-hides via the settings-change scan
  // over preserved inputs, so dropping here loses nothing.)
  if (!getSettings().enabled) return;
  const approved = new Map<string, { reason: string; detail: string }>();
  for (const [id, queued] of pending) {
    if (NETWORK_META.has(id)) {
      const verdict = syncFilteredId(id, queued.handle);
      if (verdict) approved.set(id, splitVerdict(verdict));
    } else if (pendingStillAllowed(queued.reason, queued.detail, queued.handle)) {
      approved.set(id, { reason: queued.reason, detail: queued.detail });
    }
  }
  if (approved.size === 0) return;
  // Index every independently-judged post by its OWN id
  // (tweetIdOf excludes quoted-post links): outermost posts AND
  // thread-nested focal/reply posts on detail pages, whose
  // enclosing container has no id of its own. Indexing only
  // outermost posts (the old postElements batch) meant a network
  // verdict could never locate a nested focal/reply post.
  // Quoted posts stay unindexed, so their verdict can never hide
  // the quoting post, and exact-id matching cannot
  // prefix-collide.
  const byId = new Map<string, HTMLElement[]>();
  for (const article of filterableArticles()) {
    const id = tweetIdOf(article);
    if (!id || !approved.has(id)) continue;
    const list = byId.get(id);
    if (list) list.push(article);
    else byId.set(id, [article]);
  }
  for (const [id, { reason, detail }] of approved) {
    for (const article of byId.get(id) ?? []) {
      const cell = cellForArticle(article);
      if (cell) hideCell(cell, reason, id, detail);
    }
  }
}

function hideById(id: string, reason: string, detail = '', handle = ''): void {
  pendingHideById.set(id, { reason, detail, handle });
  if (hideByIdTimer === null) {
    hideByIdTimer = setTimeout(flushHideById, 0);
  }
}

export function stopFiltering(): void {
  observer?.disconnect();
  observer = null;
  observing = false;
  if (hideByIdTimer !== null) clearTimeout(hideByIdTimer);
  hideByIdTimer = null;
  pendingHideById.clear();
}
