import { getSettings, onSettingsChange } from '../core/config';
import {
  ARTICLE_SELECTOR,
  COMMUNITY_NOTE_RE,
  POST_TEXT_SELECTOR,
  TRANSLATION_CHROME_RE,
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
const PROMOTED_LABELS_LOWER = PROMOTED_LABELS.map((l) => l.toLowerCase());
/** Cheap textContent pre-check: could this string contain a
 *  promoted label/attribution at all? innerText forces layout,
 *  so it is only read when the pre-check passes (rare); the
 *  common case (repost context, ordinary leaves) never pays
 *  for it. Substring (not exact) matching keeps hidden extra
 *  text from vetoing the visible-text confirmation. */
function mightContainPromoted(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  if (PROMOTED_LABELS_LOWER.some((label) => lower.includes(label))) return true;
  return /(promoted|sponsored)\s+by\s+\S|由\s*.{1,40}?\s*(推广|推廣|赞助|贊助)/i.test(text);
}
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
  // Dedicated context line, so a substring match is safe. Current
  // zh wording is "X 已转帖" (older: 转推了/转发); en is
  // "X reposted" / "Reposted by X" — reposted was missing here.
  if (/reposted|retweeted|已转帖|转帖了|已轉帖|轉帖了|已转推|转推了|已轉推|轉推了|转发|轉發|リポスト|리트윗|리포스트/i.test(ctx?.textContent || '')) return true;
  // New DOM: the social-context line is a small header leaf such as
  // "X 已转帖" / "X reposted" / "Reposted by X". Only look at
  // short leaves in the first child block, anchored to the leaf's
  // end (or the "… by" prefix form), so body text mentioning
  // reposts and nicknames merely ending in 转帖 cannot match.
  const inner = article.querySelector(':scope > article') || article;
  const head = inner.firstElementChild;
  if (!head) return false;
  for (const el of head.querySelectorAll<HTMLElement>('*')) {
    if (el.children.length !== 0) continue;
    const text = (el.textContent || '').trim();
    if (
      text.length > 0 &&
      text.length < 40 &&
      (/^(?:reposted|retweeted) by\b/i.test(text) ||
        /(?:已转帖|转帖了|已轉帖|轉帖了|已转推|转推了|已轉推|轉推了|reposted|retweeted|リポスト(?:しました)?|(?:리트윗|리포스트)(?:했습니다)?)$/i.test(text))
    ) {
      return true;
    }
  }
  return false;
}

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
  // Hidden content is stashed out of the cell; the signature
  // must read the stashed article or it changes between hide
  // (article present) and expand-click (article stashed), and
  // the rescan re-hides the just-expanded ad.
  const stashed = STASHED_CONTENT.get(cell)?.nodes
    .flatMap((n) => n instanceof Element
      ? [n, ...Array.from(n.querySelectorAll(ARTICLE_SELECTOR))]
      : [])
    .find((el) => el.matches(ARTICLE_SELECTOR));
  const article = cell.querySelector(ARTICLE_SELECTOR) || stashed || cell;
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

/**
 * Manual-expand must actually reveal the post (real X,
 * 2026-12-16: bar flipped to 已展开 but the cell stayed ~30px
 * and the article's innerText was empty). Removing
 * .omx-cell-hidden from the one element hideCell happened to
 * record is not enough: the same post can carry a second,
 * nested/ancestor hide — cellOf resolves differently as X
 * recycles/re-renders (li one scan, inner post div or
 * cellInnerDiv the next), so a stale omx-cell-hidden /
 * omx-cell-merged-away / inline display:none / hidden attribute
 * can sit on an ancestor in the <li>, on the article chain, or
 * on a descendant, and keep the content invisible after the
 * recorded cell is unhidden. Worse, that second HIDDEN_CELLS
 * entry then looks "wiped" to the observer recheck, which
 * re-judges and re-hides it. So expanding clears every hiding
 * mark in the cell's scope, marks the scope expanded, and
 * isManuallyExpanded() recognises any cell inside that scope
 * (same post key) so rescans keep it open. What was cleared is
 * recorded so collapsing restores it exactly.
 */
const EXPANDED_MARKER_CLASS = 'omx-cell-expanded';

interface InlineProp {
  value: string;
  priority: string;
}
interface ClearedHidingState {
  el: HTMLElement;
  cellHidden: boolean;
  mergedAway: boolean;
  barMergedAway: boolean;
  hiddenAttr: boolean;
  /** data-omx-hidden value on a non-cell element, if cleared. */
  reasonAttr: string | null;
  display: InlineProp | null;
  visibility: InlineProp | null;
  height: InlineProp | null;
  maxHeight: InlineProp | null;
}
const CLEARED_HIDING = new Map<HTMLElement, ClearedHidingState[]>();

/** Elements whose hiding state decides whether this post shows:
 *  the cell, its ancestors up to the <li> (stopping before any
 *  container that also holds other posts, e.g. a detail thread),
 *  the chain down to the outermost article(s), descendants
 *  carrying our hiding marks, and the placeholder bars. Sibling
 *  subtrees (thread replies, neighbouring posts) are untouched. */
function hidingScopeElements(cell: HTMLElement): HTMLElement[] {
  const scope = new Set<HTMLElement>([cell]);
  // Ancestors up to the <li> at most. A cell that IS the <li>
  // has no per-post ancestor above it: walking on from there
  // (single-post page: no ancestor holds another post, so
  // nothing breaks the walk) reached <body>/<html> and
  // markExpanded stamped the expanded marker + its flex CSS
  // on the whole page, where a later regroup could no longer
  // reach it to clean up (audit P2-2). html/body are never in
  // scope for any cell shape.
  if (cell.tagName !== 'LI') {
    for (let p = cell.parentElement; p; p = p.parentElement) {
      if (p.tagName === 'HTML' || p.tagName === 'BODY') break;
      const holdsOtherPost = Array.from(p.querySelectorAll(ARTICLE_SELECTOR)).some(
        (a) => a !== cell && !cell.contains(a),
      );
      if (holdsOtherPost) break;
      scope.add(p);
      if (p.tagName === 'LI') break;
    }
  }
  // Chain down to every article element in the cell, not just
  // the outermost [role="article"]: real X nests
  // li > div[role="article"] > article[role="none"], and the
  // stale inline display:none/hidden can sit on that inner
  // <article> itself. Quoted-post articles are part of the
  // expanded post, so their chain is included too.
  const articles = cell.matches(ARTICLE_SELECTOR)
    ? [cell]
    : Array.from(
        cell.querySelectorAll<HTMLElement>(`${ARTICLE_SELECTOR}, article`),
      );
  for (const article of articles) {
    for (let el: HTMLElement | null = article; el; el = el.parentElement) {
      scope.add(el);
      if (el === cell) break;
    }
  }
  // Direct children are what .omx-cell-hidden hides; an inline
  // display:none/hidden left on one of them keeps the post
  // invisible even with the class gone.
  for (const child of Array.from(cell.children)) {
    if (child instanceof HTMLElement) scope.add(child);
  }
  cell
    .querySelectorAll<HTMLElement>(
      '.omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden]',
    )
    .forEach((el) => scope.add(el));
  const bar = HIDDEN_BARS.get(cell);
  if (bar) scope.add(bar);
  const groupBar = GROUP_BARS.get(cell);
  if (groupBar) scope.add(groupBar);
  return Array.from(scope);
}

/** Inline height that can only be a collapsed placeholder, not a
 *  real post/media height (the bar itself is ~30px). */
function isCollapsedInlineHeight(value: string): boolean {
  if (!value.endsWith('px')) return false;
  const px = parseFloat(value);
  return Number.isFinite(px) && px <= 64;
}

function hasStaleHidingOn(cell: HTMLElement, el: HTMLElement): boolean {
  return (
    el.classList.contains('omx-cell-hidden') ||
    el.classList.contains('omx-cell-merged-away') ||
    el.classList.contains('omx-bar-merged-away') ||
    el.hasAttribute('hidden') ||
    (el !== cell && el.hasAttribute(HIDDEN_ATTR)) ||
    el.style.display === 'none' ||
    el.style.visibility === 'hidden' ||
    el.style.visibility === 'collapse' ||
    isCollapsedInlineHeight(el.style.height) ||
    isCollapsedInlineHeight(el.style.maxHeight)
  );
}

function hasStaleHiding(cell: HTMLElement): boolean {
  return hidingScopeElements(cell).some((el) => hasStaleHidingOn(cell, el));
}

function inlineProp(el: HTMLElement, prop: string): InlineProp {
  return {
    value: el.style.getPropertyValue(prop),
    priority: el.style.getPropertyPriority(prop),
  };
}

/** Clear every hiding mark in the cell's scope. With `record`,
 *  the first snapshot of each element is kept so collapse can
 *  restore it; repeated clears (rescans while expanded, React
 *  re-adding a class) must not overwrite that snapshot with the
 *  already-cleared state. */
function clearStaleHiding(cell: HTMLElement, record = true): void {
  let records = CLEARED_HIDING.get(cell);
  if (record && !records) {
    records = [];
    CLEARED_HIDING.set(cell, records);
  }
  for (const el of hidingScopeElements(cell)) {
    if (!hasStaleHidingOn(cell, el)) continue;
    if (record && records && !records.some((r) => r.el === el)) {
      records.push({
        el,
        cellHidden: el.classList.contains('omx-cell-hidden'),
        mergedAway: el.classList.contains('omx-cell-merged-away'),
        barMergedAway: el.classList.contains('omx-bar-merged-away'),
        hiddenAttr: el.hasAttribute('hidden'),
        reasonAttr: el !== cell ? el.getAttribute(HIDDEN_ATTR) : null,
        display: el.style.display === 'none' ? inlineProp(el, 'display') : null,
        visibility:
          el.style.visibility === 'hidden' || el.style.visibility === 'collapse'
            ? inlineProp(el, 'visibility')
            : null,
        height: isCollapsedInlineHeight(el.style.height)
          ? inlineProp(el, 'height')
          : null,
        maxHeight: isCollapsedInlineHeight(el.style.maxHeight)
          ? inlineProp(el, 'max-height')
          : null,
      });
    }
    el.classList.remove(
      'omx-cell-hidden',
      'omx-cell-merged-away',
      'omx-bar-merged-away',
    );
    if (el !== cell) el.removeAttribute(HIDDEN_ATTR);
    el.removeAttribute('hidden');
    if (el.style.display === 'none') el.style.removeProperty('display');
    if (el.style.visibility === 'hidden' || el.style.visibility === 'collapse') {
      el.style.removeProperty('visibility');
    }
    if (isCollapsedInlineHeight(el.style.height)) el.style.removeProperty('height');
    if (isCollapsedInlineHeight(el.style.maxHeight)) {
      el.style.removeProperty('max-height');
    }
  }
}

/** Undo clearStaleHiding for this cell (collapse). */
function restoreClearedHiding(cell: HTMLElement): void {
  const records = CLEARED_HIDING.get(cell);
  CLEARED_HIDING.delete(cell);
  if (!records) return;
  const restoreProp = (el: HTMLElement, prop: string, saved: InlineProp | null) => {
    if (saved) el.style.setProperty(prop, saved.value, saved.priority);
  };
  for (const r of records) {
    r.el.classList.toggle('omx-cell-hidden', r.cellHidden);
    r.el.classList.toggle('omx-cell-merged-away', r.mergedAway);
    r.el.classList.toggle('omx-bar-merged-away', r.barMergedAway);
    if (r.hiddenAttr) r.el.setAttribute('hidden', '');
    if (r.reasonAttr !== null && r.el !== cell) {
      r.el.setAttribute(HIDDEN_ATTR, r.reasonAttr);
    }
    restoreProp(r.el, 'display', r.display);
    restoreProp(r.el, 'visibility', r.visibility);
    restoreProp(r.el, 'height', r.height);
    restoreProp(r.el, 'max-height', r.maxHeight);
  }
}

function markExpanded(cell: HTMLElement): void {
  for (const el of hidingScopeElements(cell)) {
    if (el === cell || el.contains(cell)) {
      el.classList.add(EXPANDED_MARKER_CLASS);
      el.setAttribute('data-omx-expanded', 'true');
    }
  }
}

function removeExpandedMarker(cell: HTMLElement): void {
  const marked = new Set<HTMLElement>(hidingScopeElements(cell));
  cell
    .querySelectorAll<HTMLElement>(`.${EXPANDED_MARKER_CLASS}`)
    .forEach((el) => marked.add(el));
  // Legacy cleanup (audit P2-2): scope no longer reaches
  // html/body, so a marker an older build stamped there would
  // otherwise be unreachable. It is never legitimate there.
  // ownerDocument, not the global: this can run from an
  // observer callback after the document is gone.
  const doc = cell.ownerDocument;
  if (doc?.body) marked.add(doc.body);
  if (doc?.documentElement) marked.add(doc.documentElement);
  for (const el of marked) {
    el.classList.remove(EXPANDED_MARKER_CLASS);
    el.removeAttribute('data-omx-expanded');
  }
}

/** Manually expanded, recognising an expanded entry recorded on
 *  an ancestor/descendant element for the same post (nested
 *  duplicate hide), not just on this exact cell element. The key
 *  must match, so a recycled node showing a different post, and
 *  thread siblings, are not treated as expanded. */
function isManuallyExpanded(
  cell: HTMLElement,
  id: string,
  reason: string,
  detail = '',
): boolean {
  const key = expandedKey(cell, id, reason, detail);
  for (const [el, expanded] of EXPANDED_CELLS) {
    if (
      expanded === key &&
      (el === cell || el.contains(cell) || cell.contains(el))
    ) {
      return true;
    }
  }
  return false;
}

/** Drop expanded entries recorded on this cell or on elements
 *  containing/contained by it (the same post's duplicate hides). */
function deleteExpandedEntries(cell: HTMLElement): void {
  for (const el of Array.from(EXPANDED_CELLS.keys())) {
    if (el === cell || el.contains(cell) || cell.contains(el)) {
      EXPANDED_CELLS.delete(el);
    }
  }
}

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

// Real X (phaseAJ3): a hidden cell ends up containing ONLY our
// bar — React/virtual-list removes the article node while the
// cell is collapsed, whatever CSS hides it, so expanding showed
// an empty ~30px cell. Preserve the content nodes ourselves:
// stash non-bar children on hide, reinsert on expand/unhide.
//
// Lifecycle rules (0.9.41 regression audit #3/#4 + merged list):
//  - A stash is ONE copy of ONE post, identified by id/handle/
//    text signature. Re-stashing never concatenates old + new
//    copies: a React re-render replaces the stash, a clone-only
//    collapse keeps it. Concatenation duplicated the post on
//    the next expand.
//  - A recycled cell (virtual-list reuse for a different post)
//    discards the old stash/clone outright; the old post is
//    never restored into the new post's cell.
//  - Disconnected cells are pruned (stash, bars, hiding marks)
//    and the stash map is capped, so infinite scroll cannot
//    leak detached post subtrees forever.
//  - A restored clone is watched until React takes the cell
//    back over with a real article: React deletes the foreign
//    clone on a later render, which left a blank cell after
//    toggling the filter/master switch off (no observer was
//    left running to reinsert it).
interface PostIdentity {
  id: string;
  handle: string;
  text: string;
}
interface StashEntry extends PostIdentity {
  key: string;
  nodes: ChildNode[];
}
const STASHED_CONTENT = new Map<HTMLElement, StashEntry>();
const STASHED_CONTENT_CAP = 400;

function identityOfArticle(article: Element | null | undefined): PostIdentity {
  if (!article) return { id: '', handle: '', text: '' };
  return {
    id: tweetIdOf(article),
    handle: domHandleOf(article).toLowerCase(),
    text: (articleTextOf(article) || '').trim().slice(0, 80),
  };
}

function articleInNodes(nodes: ChildNode[]): Element | null {
  for (const n of nodes) {
    if (!(n instanceof Element)) continue;
    if (n.matches(ARTICLE_SELECTOR)) return n;
    const inner = n.querySelector(ARTICLE_SELECTOR);
    if (inner) return inner;
  }
  return null;
}

/** Same post? Ids decide when both are known (text can change
 *  under translation / show-more); otherwise handle + body
 *  signature. Unknown fields never prove a mismatch. */
function identitiesMismatch(a: PostIdentity, b: PostIdentity): boolean {
  if (a.id && b.id) return a.id !== b.id;
  if (a.handle && b.handle && a.handle !== b.handle) return true;
  if (a.text && b.text && a.text !== b.text) return true;
  return false;
}

function cloneChildrenOf(cell: HTMLElement): HTMLElement[] {
  return Array.from(cell.children).filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && el.dataset.omxClone !== undefined,
  );
}

function removeCloneChildren(cell: HTMLElement): void {
  for (const clone of cloneChildrenOf(cell)) clone.remove();
}

/** The real (React-owned) article in the cell, if any — an
 *  article inside our clone does not count. For a thread-nested
 *  cell that IS the article, its real content is its non-clone
 *  children; callers handle that shape separately. */
function realArticleIn(cell: HTMLElement): HTMLElement | null {
  if (cell.matches(ARTICLE_SELECTOR)) return null;
  for (const article of cell.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)) {
    if (!article.closest('[data-omx-clone]')) return article;
  }
  return null;
}

/** Identifiable post content/identity inside one non-clone
 *  child of a cell-is-article: a status permalink (id), the
 *  author block / @handle, body text, or post chrome that only
 *  a real post carries (avatar/media/engagement). An empty
 *  wrapper, spacer or tracking node React inserts beside the
 *  restored clone carries none of these. */
function hasIdentifiablePostContent(el: HTMLElement): boolean {
  // Shortcuts scan the whole subtree; only trust them when no
  // clone is nested inside (its identity/text is not React's).
  if (!el.querySelector('[data-omx-clone]')) {
    if (domHandleOf(el)) return true;
    if ((articleTextOf(el) || '').trim()) return true;
  }
  const nodes = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))];
  for (const node of nodes) {
    // Never let our own clone/bar nested inside a wrapper
    // vouch for the wrapper as real content.
    if (
      node !== el &&
      node.closest('[data-omx-clone], .omx-hidden-bar')
    ) {
      continue;
    }
    if (node.matches('a[href*="/status/"]')) {
      const href = node.getAttribute('href') || '';
      if (/\/status\/\d+(?:\/|$|[?#])/.test(href)) return true;
    }
    if (
      node.matches('[data-testid="User-Name"]') &&
      (node.textContent || '').trim()
    ) {
      return true;
    }
    if (
      node.matches(POST_TEXT_SELECTOR) &&
      (node.textContent || '').trim()
    ) {
      return true;
    }
    // Renamed-class body text (structural fallback shape): a
    // dir=auto block with real words, not a spacer glyph.
    if (
      node.matches('div[dir="auto"]') &&
      /[\p{L}\p{N}]/u.test(node.textContent || '')
    ) {
      return true;
    }
    if (
      node.matches(
        '.x-engagement-button, [data-testid="tweetPhoto"], ' +
          'img[src*="profile_images/"], img[src*="pbs.twimg.com/media/"]',
      )
    ) {
      return true;
    }
  }
  // A bare @handle leaf as a direct child.
  return /^@[A-Za-z0-9_]+$/.test((el.textContent || '').trim());
}

function hasRealContent(cell: HTMLElement): boolean {
  if (realArticleIn(cell)) return true;
  if (!cell.matches(ARTICLE_SELECTOR)) return false;
  // Cell-is-article (thread-nested): the real content is the
  // article's own children, but ANY non-clone child used to
  // count — React inserting a spacer/tracking/empty wrapper
  // beside the restored clone made stashCellContent replace
  // the full stash with that partial node and checkCloneWatch
  // drop the clone + watch, losing the expanded post
  // (audit P2-1). Only identifiable post content counts.
  return Array.from(cell.children).some(
    (el) =>
      el instanceof HTMLElement &&
      el.dataset.omxClone === undefined &&
      !el.classList.contains('omx-hidden-bar') &&
      hasIdentifiablePostContent(el),
  );
}

/** Drop duplicate copies of the same post from a node list,
 *  keeping the freshest (last) copy of each article id. */
function dedupedNodes(nodes: ChildNode[]): ChildNode[] {
  const lastAt = new Map<string, number>();
  nodes.forEach((node, i) => {
    const article = articleInNodes([node]);
    const id = article ? tweetIdOf(article) : '';
    if (id) lastAt.set(id, i);
  });
  return nodes.filter((node, i) => {
    const article = articleInNodes([node]);
    const id = article ? tweetIdOf(article) : '';
    return !id || lastAt.get(id) === i;
  });
}

function enforceStashCap(keepCell: HTMLElement): void {
  while (STASHED_CONTENT.size > STASHED_CONTENT_CAP) {
    let victim: HTMLElement | null = null;
    for (const cell of STASHED_CONTENT.keys()) {
      if (cell === keepCell) continue;
      // Prefer releasing cells nobody can expand right now:
      // disconnected, or hidden-and-collapsed.
      if (!cell.isConnected || !EXPANDED_CELLS.has(cell)) {
        victim = cell;
        break;
      }
      victim ??= cell;
    }
    if (!victim) break;
    // Evict the WHOLE cell state, not just the stash copy: the
    // old cap dropped only STASHED_CONTENT, leaving the
    // placeholder bar + HIDDEN_CELLS behind — clicking expand
    // then flipped to 已展开 over an empty cell, and filter-off
    // had nothing to restore (audit 0.9.43 P2-1). Releasing
    // everything (bar, hidden/expanded records, marks, clone,
    // watch) leaves no dead expand control; the content copy
    // is the price of the cap, paid openly instead of as a
    // permanently empty expandable cell.
    releaseCellState(victim);
    scheduleRegroup();
  }
}

function stashCellContent(
  cell: HTMLElement,
  key: string,
  article?: Element | null,
): void {
  let existing = STASHED_CONTENT.get(cell);
  const children = Array.from(cell.childNodes);
  const clones = children.filter(
    (n) => n instanceof HTMLElement && n.dataset.omxClone !== undefined,
  );
  const real = children.filter(
    (n) =>
      !(n instanceof HTMLElement && n.classList.contains('omx-hidden-bar')) &&
      !(n instanceof HTMLElement && n.dataset.omxClone !== undefined),
  );
  const realArticle =
    article && cell.contains(article) && !article.closest('[data-omx-clone]')
      ? article
      : realArticleIn(cell);
  const incoming = realArticle
    ? identityOfArticle(realArticle)
    : article && !cell.contains(article)
      ? identityOfArticle(article)
      : identityOfArticle(articleInNodes(clones));
  if (existing && identitiesMismatch(existing, incoming)) {
    // Virtual-list reuse: the stash belongs to a different post
    // than the one now in the cell. Discard it (and its clone)
    // instead of merging or restoring it over the new post.
    STASHED_CONTENT.delete(cell);
    existing = undefined;
    removeCloneChildren(cell);
  }
  const identity: PostIdentity = {
    id: incoming.id || existing?.id || (/^\d+$/.test(key) ? key : ''),
    handle: incoming.handle || existing?.handle || '',
    text: incoming.text || existing?.text || '',
  };
  if (hasRealContent(cell) && real.length > 0) {
    // A full real copy is in the cell (first hide, or React
    // re-rendered the post while it was expanded/hidden): it
    // REPLACES any previous stash. Never concatenate — the old
    // merge kept both copies and the next expand showed the
    // post twice.
    for (const n of real) n.remove();
    removeCloneChildren(cell);
    STASHED_CONTENT.set(cell, { key, nodes: dedupedNodes(real), ...identity });
  } else if (existing) {
    // Only a clone and/or partial React nodes (tracking divs,
    // spacers): the original stash is still the one full copy.
    for (const n of real) n.remove();
    removeCloneChildren(cell);
    existing.key = key;
    if (!existing.id) existing.id = identity.id;
    if (!existing.handle) existing.handle = identity.handle;
    if (!existing.text) existing.text = identity.text;
  } else if (real.length > 0 && clones.length === 0) {
    // No stash, no clone: whatever real nodes are here are the
    // only copy (first hide of a post hasRealContent could not
    // identify, e.g. media-only with no chrome yet). With a
    // clone present, non-identifiable real nodes are spacers/
    // wrappers (hasRealContent above already failed) and must
    // not replace the clone as the stashed copy (audit P2-1).
    for (const n of real) n.remove();
    STASHED_CONTENT.set(cell, { key, nodes: dedupedNodes(real), ...identity });
  } else if (clones.length > 0) {
    // Clone is the only full copy left (unhide dropped the
    // stash and the watch was evicted, or only spacer/wrapper
    // nodes sit beside it): stash it as the original, dropping
    // the partial real nodes.
    for (const n of real) n.remove();
    for (const n of clones) {
      n.remove();
      if (n instanceof HTMLElement) delete n.dataset.omxClone;
    }
    STASHED_CONTENT.set(cell, { key, nodes: dedupedNodes(clones), ...identity });
  } else {
    return;
  }
  enforceStashCap(cell);
}

/** Strip every hiding mark from a clone subtree: our classes/
 *  attrs anywhere, inline display/visibility/collapsed-height
 *  and the `hidden` attribute (except aria-hidden decorative
 *  subtrees, whose display:none is load-bearing). A clone that
 *  still carried omx-cell-hidden / data-omx-hidden made
 *  hasStaleHiding() true on every rescan, so the observer
 *  re-restored (removed + reinserted) it in a loop. Nested
 *  placeholder bars and our own inline buttons are dead copies
 *  and are removed outright. */
function stripCloneMarks(root: HTMLElement, removeDeadUi = true): void {
  if (removeDeadUi) root
    .querySelectorAll(
      '.omx-hidden-bar, .omx-inline-btn, .omx-inline-menu, ' +
        '[data-omx-copytext], [data-omx-more], [data-omx-download]',
    )
    .forEach((el) => el.remove());
  const els = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))];
  for (const el of els) {
    el.classList.remove(
      'omx-cell-hidden',
      'omx-cell-merged-away',
      'omx-bar-merged-away',
      EXPANDED_MARKER_CLASS,
    );
    el.removeAttribute(HIDDEN_ATTR);
    el.removeAttribute('data-omx-expanded');
    if (el !== root) el.removeAttribute('data-omx-clone');
    // X wraps promoted posts in placementTracking and its
    // stylesheet forces it display:none !important (probe
    // phaseAJ3: removing the testid renders h=678).
    if (el.matches('[data-testid="placementTracking"]')) {
      el.removeAttribute('data-testid');
    }
    if (el.getAttribute('aria-hidden') === 'true') continue;
    el.removeAttribute('hidden');
    if (el.style.display === 'none') el.style.removeProperty('display');
    if (el.style.visibility === 'hidden' || el.style.visibility === 'collapse') {
      el.style.removeProperty('visibility');
    }
    if (isCollapsedInlineHeight(el.style.height)) el.style.removeProperty('height');
    if (isCollapsedInlineHeight(el.style.maxHeight)) {
      el.style.removeProperty('max-height');
    }
  }
}

function statusUrlFor(id: string): string {
  if (!id) return '';
  const origin = location.origin && location.origin !== 'null'
    ? location.origin
    : 'https://x.com';
  return `${origin}/i/status/${id}`;
}

/** Clone controls (like/reply/retweet/bookmark/menu…) have no
 *  React handlers — clicks were dead. Fall back to opening the
 *  original post (detail) in a new tab, clearly titled; with
 *  no resolvable id, degrade visibly (dimmed, aria-disabled)
 *  instead of looking live. Real anchors inside the clone
 *  (author, timestamp, media, quoted status) keep working.
 *  Blob/MSE video cannot play in a clone: swap it for its
 *  poster (linked to the original) or a labelled placeholder;
 *  plain mp4 video gets native controls so it actually plays. */
function prepareClone(root: HTMLElement, id: string, fresh = true): void {
  stripCloneMarks(root, fresh);
  const statusUrl = statusUrlFor(id);
  const videos: HTMLVideoElement[] = [
    ...(root instanceof HTMLVideoElement ? [root] : []),
    ...Array.from(root.querySelectorAll('video')),
  ];
  for (const video of videos) {
    const sources = Array.from(video.querySelectorAll('source'));
    const blob =
      (video.getAttribute('src') || '').startsWith('blob:') ||
      sources.some((s) => (s.getAttribute('src') || '').startsWith('blob:'));
    if (blob) {
      const poster = video.getAttribute('poster') || '';
      const fallback = document.createElement(statusUrl ? 'a' : 'div');
      fallback.dataset.omxCloneVideoFallback = '1';
      fallback.title = t('posts.open');
      if (fallback instanceof HTMLAnchorElement) {
        fallback.href = statusUrl;
        fallback.target = '_blank';
        fallback.rel = 'noopener noreferrer';
      } else {
        fallback.setAttribute('aria-disabled', 'true');
      }
      if (poster) {
        const img = document.createElement('img');
        img.src = poster;
        img.alt = t('posts.open');
        img.style.maxWidth = '100%';
        img.style.display = 'block';
        fallback.appendChild(img);
      } else {
        fallback.textContent = `▶ ${t('posts.open')}`;
        fallback.style.display = 'block';
        fallback.style.padding = '24px';
        fallback.style.textAlign = 'center';
      }
      if (video.parentNode) video.replaceWith(fallback);
      else {
        video.removeAttribute('src');
        video.controls = false;
        video.dataset.omxCloneVideoFallback = '1';
        video.title = t('posts.open');
      }
    } else if (video.getAttribute('src') || sources.length > 0) {
      video.removeAttribute('autoplay');
      video.controls = true;
      if (!video.getAttribute('preload')) video.preload = 'metadata';
    }
  }
  for (const control of root.querySelectorAll<HTMLElement>(
    'button, [role="button"], [role="link"]',
  )) {
    control.dataset.omxCloneControl = '1';
    if (!control.title) control.title = t('posts.open');
    if (statusUrl) {
      control.style.cursor = 'pointer';
    } else {
      control.setAttribute('aria-disabled', 'true');
      control.style.opacity = '0.55';
      control.style.cursor = 'default';
    }
  }
  if (root.dataset.omxClonePrepared) return;
  root.dataset.omxClonePrepared = '1';
  const activate = (event: Event): void => {
    const target = event.target as Element | null;
    if (!target?.closest) return;
    // A real anchor (author/time/media/quote link) navigates
    // natively; only handler-less controls need the fallback.
    if (target.closest('a[href]')) return;
    const control = target.closest<HTMLElement>(
      'button, [role="button"], [role="link"], video',
    );
    if (!control || !root.contains(control)) return;
    // Native-controls video handles its own clicks.
    if (control instanceof HTMLVideoElement && control.controls) return;
    event.preventDefault();
    event.stopPropagation();
    const innerStatus =
      control.querySelector<HTMLAnchorElement>('a[href*="/status/"]') ||
      control
        .closest('[role="link"]')
        ?.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
    const url = innerStatus?.href || statusUrl;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };
  root.addEventListener('click', activate);
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target as Element | null;
    // Native buttons fire click on Enter/Space themselves.
    if (!target?.closest?.('[role="button"], [role="link"]')) return;
    if (target.closest('button, a[href]')) return;
    activate(event);
  });
}

// --- Clone watch: keep a restored clone alive until React
// takes the cell over with a real article (or the cell is
// recycled / re-hidden / pruned). Independent of the filter
// observer, which disconnects when the filter/master switch
// turns off — exactly when the unhide clone needs watching.
interface CloneWatch {
  entry: StashEntry;
  mode: 'expanded' | 'unhidden';
  reinserts: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** Per-cell observer: MutationObserver has no unobserve, so
   *  one shared observer kept observing (and retaining) every
   *  cell ever watched until the whole map emptied — the cap
   *  bounded the map, not the observer's target list
   *  (audit P3-2). A per-cell observer disconnects exactly
   *  when its watch stops, without dropping other cells'
   *  pending mutation records the way a shared
   *  disconnect/re-observe rebuild would. */
  observer: MutationObserver | null;
}
const CLONE_WATCH = new Map<HTMLElement, CloneWatch>();
const CLONE_WATCH_CAP = 100;
const CLONE_WATCH_MAX_REINSERTS = 200;

function stopCloneWatch(cell: HTMLElement): void {
  const watch = CLONE_WATCH.get(cell);
  if (!watch) return;
  if (watch.timer) clearTimeout(watch.timer);
  watch.observer?.disconnect();
  watch.observer = null;
  CLONE_WATCH.delete(cell);
}

function startCloneWatch(
  cell: HTMLElement,
  entry: StashEntry,
  mode: 'expanded' | 'unhidden',
): void {
  const existing = CLONE_WATCH.get(cell);
  if (existing && existing.entry === entry) {
    existing.mode = mode;
    if (!existing.observer) {
      existing.observer = new MutationObserver(() => checkCloneWatch(cell));
      existing.observer.observe(cell, { childList: true, subtree: true });
    }
    return;
  }
  if (existing) stopCloneWatch(cell);
  const watch: CloneWatch = {
    entry,
    mode,
    reinserts: 0,
    timer: null,
    observer: new MutationObserver(() => checkCloneWatch(cell)),
  };
  CLONE_WATCH.set(cell, watch);
  watch.observer?.observe(cell, { childList: true, subtree: true });
  while (CLONE_WATCH.size > CLONE_WATCH_CAP) {
    const oldest = CLONE_WATCH.keys().next().value;
    if (oldest === undefined || oldest === cell) break;
    stopCloneWatch(oldest);
  }
}

function checkCloneWatch(cell: HTMLElement): void {
  const watch = CLONE_WATCH.get(cell);
  if (!watch) return;
  // Disconnected: keep watching the subtree (virtual-list reuse
  // mutates inside the cell and is caught below); prune/scan
  // releases it for good when the filter is active, and the
  // cap bounds it when it is not.
  if (!cell.isConnected) return;
  if (
    (watch.mode === 'expanded' && cell.classList.contains('omx-cell-hidden')) ||
    (watch.mode === 'unhidden' && HIDDEN_CELLS.has(cell))
  ) {
    stopCloneWatch(cell);
    return;
  }
  const real = realArticleIn(cell);
  if (real || hasRealContent(cell)) {
    // React takeover (same post re-rendered) or recycle (new
    // post): either way the clone must go, never duplicate.
    const mismatch = real
      ? identitiesMismatch(watch.entry, identityOfArticle(real))
      : false;
    removeCloneChildren(cell);
    stopCloneWatch(cell);
    if (mismatch) {
      STASHED_CONTENT.delete(cell);
      deleteExpandedEntries(cell);
      removeExpandedMarker(cell);
    }
    return;
  }
  const clones = cloneChildrenOf(cell);
  if (clones.length > 0) {
    for (const extra of clones.slice(1)) extra.remove();
    // Only re-strip when a mark actually reappeared (React
    // re-render touching the clone); otherwise every mutation
    // inside the clone would walk its whole subtree.
    if (
      hasHidingMark(clones[0]) ||
      clones[0].querySelector(
        '.omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden]',
      )
    ) {
      stripCloneMarks(clones[0], false);
    }
    return;
  }
  // Clone deleted by React and nothing real in its place:
  // reinsert (debounced + capped so a delete/reinsert ping-pong
  // with React cannot spin).
  if (watch.timer || watch.reinserts >= CLONE_WATCH_MAX_REINSERTS) return;
  watch.timer = setTimeout(() => {
    watch.timer = null;
    if (CLONE_WATCH.get(cell) !== watch || !cell.isConnected) return;
    if (realArticleIn(cell) || hasRealContent(cell)) {
      checkCloneWatch(cell);
      return;
    }
    if (cloneChildrenOf(cell).length > 0) return;
    watch.reinserts += 1;
    restoreFromEntry(cell, watch.entry, watch.mode);
  }, 60);
}

/** Discard stash/watch/clone state that belongs to a different
 *  post than `identity` (virtual-list reuse). Returns true when
 *  anything was purged. */
function purgeRecycledIdentity(
  cell: HTMLElement,
  identity: PostIdentity,
): boolean {
  let purged = false;
  const stash = STASHED_CONTENT.get(cell);
  if (stash && identitiesMismatch(stash, identity)) {
    STASHED_CONTENT.delete(cell);
    purged = true;
  }
  const watch = CLONE_WATCH.get(cell);
  if (watch && identitiesMismatch(watch.entry, identity)) {
    stopCloneWatch(cell);
    purged = true;
  }
  const cloneArticle = articleInNodes(cloneChildrenOf(cell));
  if (
    cloneArticle &&
    identitiesMismatch(identityOfArticle(cloneArticle), identity)
  ) {
    purged = true;
  }
  if (purged) {
    removeCloneChildren(cell);
    deleteExpandedEntries(cell);
    for (const el of Array.from(CLEARED_HIDING.keys())) {
      if (el === cell || el.contains(cell) || cell.contains(el)) {
        CLEARED_HIDING.delete(el);
      }
    }
    removeExpandedMarker(cell);
  }
  return purged;
}

/** Insert (or keep) the clone copy of a stash entry. No-ops
 *  when React already re-rendered the real post into the cell,
 *  and refuses to restore into a cell recycled for another
 *  post. Starts the clone watch for the inserted clone. */
function restoreFromEntry(
  cell: HTMLElement,
  entry: StashEntry,
  mode?: 'expanded' | 'unhidden',
): void {
  const real = realArticleIn(cell);
  if (real && identitiesMismatch(entry, identityOfArticle(real))) {
    if (STASHED_CONTENT.get(cell) === entry) STASHED_CONTENT.delete(cell);
    removeCloneChildren(cell);
    stopCloneWatch(cell);
    return;
  }
  if (real || hasRealContent(cell)) {
    // React takeover: the real post is showing; a clone beside
    // it would duplicate the post.
    removeCloneChildren(cell);
    stopCloneWatch(cell);
    return;
  }
  const watchMode = mode ?? (HIDDEN_CELLS.has(cell) ? 'expanded' : 'unhidden');
  const existingClones = cloneChildrenOf(cell);
  if (existingClones.length > 0) {
    for (const extra of existingClones.slice(1)) extra.remove();
    prepareClone(existingClones[0], entry.id, false);
    startCloneWatch(cell, entry, watchMode);
    return;
  }
  const bar = HIDDEN_BARS.get(cell);
  const anchor = bar && bar.parentNode === cell ? bar.nextSibling : null;
  // Insert CLONES, not the stashed originals: React removes its
  // own unmounted node on the next render (and reinserting it
  // ping-pongs into an OOM mutation loop), while foreign nodes
  // like our bar survive in the cell.
  let inserted = 0;
  for (const n of dedupedNodes(entry.nodes)) {
    if (
      n instanceof HTMLElement &&
      n.classList.contains('omx-hidden-bar')
    ) {
      continue;
    }
    const clone = n.cloneNode(true);
    if (clone instanceof HTMLElement) {
      clone.dataset.omxClone = '1';
      prepareClone(clone, entry.id);
    }
    cell.insertBefore(clone, anchor);
    inserted += 1;
  }
  if (inserted > 0) startCloneWatch(cell, entry, watchMode);
}

function restoreCellContent(cell: HTMLElement): void {
  const stash = STASHED_CONTENT.get(cell);
  if (!stash) return;
  // Restoring means the post must show: clear any stale hiding
  // React re-added to the expanded cell (omx-cell-hidden on the
  // cell/scope) first, or the reinserted clone lands under the
  // hiding class and the bar reads 已展开 over a collapsed
  // cell (audit P1-3). Every caller is an expand/unhide/
  // repair path, never a collapse.
  if (hasStaleHiding(cell)) clearStaleHiding(cell);
  // Keep the stash record while expanded: React deletes the
  // restored foreign node again on its next render (real X
  // phaseAJ3: restored=1, gone 1.5s later); the clone watch
  // reinserts it until React takes over. Collapse re-stashes,
  // unhide drops the record but the watch keeps the entry.
  restoreFromEntry(cell, stash);
}

/** Release every record for a cell and strip our hiding marks
 *  from its subtree, so a disconnected cell the virtual list
 *  later reuses carries no stale class/attr/inline hiding, no
 *  clone of the old post, and no stash to restore from. */
function releaseCellState(cell: HTMLElement): void {
  stopCloneWatch(cell);
  STASHED_CONTENT.delete(cell);
  HIDDEN_CELLS.delete(cell);
  removeBar(cell);
  removeCloneChildren(cell);
  const marked = [
    cell,
    ...Array.from(
      cell.querySelectorAll<HTMLElement>(
        '.omx-cell-hidden, .omx-cell-merged-away, .omx-bar-merged-away, ' +
          `[${HIDDEN_ATTR}], [data-omx-expanded], .${EXPANDED_MARKER_CLASS}`,
      ),
    ),
  ];
  for (const el of marked) {
    el.classList.remove(
      'omx-cell-hidden',
      'omx-cell-merged-away',
      'omx-bar-merged-away',
      EXPANDED_MARKER_CLASS,
    );
    el.removeAttribute(HIDDEN_ATTR);
    el.removeAttribute('data-omx-expanded');
    el.removeAttribute('hidden');
    if (el.style.display === 'none') el.style.removeProperty('display');
    if (el.style.visibility === 'hidden' || el.style.visibility === 'collapse') {
      el.style.removeProperty('visibility');
    }
    if (isCollapsedInlineHeight(el.style.height)) el.style.removeProperty('height');
    if (isCollapsedInlineHeight(el.style.maxHeight)) {
      el.style.removeProperty('max-height');
    }
  }
}

/** Prune every disconnected cell from all filter maps. The old
 *  prune only dropped HIDDEN_CELLS + bar, leaking the stash
 *  (strong ref to a detached subtree) and leaving hiding marks
 *  that made a recycled cell restore the old post. */
function pruneDisconnectedCells(): number {
  const cells = new Set<HTMLElement>([
    ...HIDDEN_CELLS.keys(),
    ...STASHED_CONTENT.keys(),
    ...HIDDEN_BARS.keys(),
    ...GROUP_BARS.keys(),
    ...EXPANDED_CELLS.keys(),
    ...CLEARED_HIDING.keys(),
    ...EXPANDED_GROUPS,
    ...CLONE_WATCH.keys(),
  ]);
  let pruned = 0;
  for (const cell of cells) {
    if (!cell.isConnected) {
      releaseCellState(cell);
      pruned += 1;
    }
  }
  return pruned;
}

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
      const detail = HIDDEN_DETAIL.get(cell) || '';
      const key = expandedKey(cell, cellId, cellReason, detail);
      if (
        isManuallyExpanded(cell, cellId, cellReason, detail) &&
        !cell.classList.contains('omx-cell-hidden')
      ) {
        // Collapse: restore exactly what expanding cleared
        // (nested/ancestor hiding marks, inline display/hidden),
        // then re-hide the recorded cell itself.
        deleteExpandedEntries(cell);
        removeExpandedMarker(cell);
        restoreClearedHiding(cell);
        cell.classList.add('omx-cell-hidden');
        // Stop the clone watch before stashing removes the
        // clone, or it would reinsert it into the collapsed cell.
        stopCloneWatch(cell);
        stashCellContent(cell, key);
        bar!.textContent = barLabel(cellReason, false, detail);
      } else if (
        !STASHED_CONTENT.has(cell) &&
        !hasRealContent(cell) &&
        cloneChildrenOf(cell).length === 0
      ) {
        // Nothing left to expand (stash cap-evicted before this
        // guard existed, or React took the content and the stash
        // with it): release the dead placeholder instead of
        // flipping to 已展开 over an empty cell (P2-1).
        releaseCellState(cell);
      } else {
        // Expand: clear hiding marks from the cell, its
        // descendants and its ancestors in the <li> — a nested
        // duplicate hide left the bar expanded over an empty
        // ~30px cell on real X — and mark the scope expanded so
        // rescans/the observer recheck do not re-hide it.
        deleteExpandedEntries(cell);
        EXPANDED_CELLS.set(cell, key);
        clearStaleHiding(cell);
        markExpanded(cell);
        restoreCellContent(cell);
        bar!.textContent = barLabel(cellReason, true, detail);
      }
      scheduleRegroup();
    });
    HIDDEN_BARS.set(cell, bar);
  }
  if (detail) HIDDEN_DETAIL.set(cell, detail);
  else HIDDEN_DETAIL.delete(cell);
  const expanded = isManuallyExpanded(cell, id, reason, detail);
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
  // Expanded/cleared state may be recorded on a nested or
  // ancestor element for the same post; drop those too, or a
  // recycled node inherits a stale expanded marker/record.
  deleteExpandedEntries(cell);
  for (const el of Array.from(CLEARED_HIDING.keys())) {
    if (el === cell || el.contains(cell) || cell.contains(el)) {
      CLEARED_HIDING.delete(el);
    }
  }
  for (const el of Array.from(EXPANDED_GROUPS)) {
    if (el === cell || el.contains(cell) || cell.contains(el)) {
      EXPANDED_GROUPS.delete(el);
    }
  }
  removeExpandedMarker(cell);
  HIDDEN_DETAIL.delete(cell);
  HIDDEN_REASON.delete(cell);
}

function isExpandedCell(cell: HTMLElement, ignoreStaleClass = false): boolean {
  const id = HIDDEN_CELLS.get(cell);
  if (id === undefined) return false;
  const expanded = isManuallyExpanded(
    cell, id, HIDDEN_REASON.get(cell) || '', HIDDEN_DETAIL.get(cell) || '',
  );
  // Callers that must recognise an expanded cell even when
  // React re-added omx-cell-hidden (observer repair, grouping)
  // pass ignoreStaleClass=true; the class test remains for
  // callers asking whether the post is actually showing.
  return expanded &&
    (ignoreStaleClass || !cell.classList.contains('omx-cell-hidden'));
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
    .filter((cell) => cell.isConnected && !isExpandedCell(cell, true))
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

function hideCell(
  cell: HTMLElement,
  reason: string,
  id = '',
  detail = '',
  article?: Element | null,
): void {
  // Virtual-list reuse: state belonging to a different post
  // (stash, clone, expanded record) is discarded before it can
  // be restored into, or merged with, this post.
  if (article && !article.closest('[data-omx-clone]')) {
    purgeRecycledIdentity(cell, identityOfArticle(article));
  } else if (id) {
    purgeRecycledIdentity(cell, { id, handle: '', text: '' });
  }
  const prev = HIDDEN_CELLS.get(cell);
  const prevReason = HIDDEN_REASON.get(cell);
  // Expanded via this cell OR a nested/ancestor element recorded
  // for the same post: either way the post must stay revealed.
  const expanded = isManuallyExpanded(cell, id, reason, detail);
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
    (expanded
      // Expanded is only settled when no stale nested/ancestor
      // hiding remains, the expanded marker is in place, and
      // the post is actually showing (real article or clone);
      // otherwise fall through and clear/mark/restore again.
      ? !hasStaleHiding(cell) &&
        cell.classList.contains(EXPANDED_MARKER_CLASS) &&
        (hasRealContent(cell) ||
          cloneChildrenOf(cell).length > 0 ||
          !STASHED_CONTENT.has(cell))
      : cell.classList.contains('omx-cell-hidden')) &&
    HIDDEN_BARS.get(cell)?.parentNode === cell
  ) return;
  HIDDEN_CELLS.set(cell, id);
  HIDDEN_REASON.set(cell, reason);
  cell.setAttribute(HIDDEN_ATTR, reason);
  // Hide the cell's contents, not the cell: .omx-cell-hidden keeps
  // the placeholder bar visible inside the cell (see ensureBar).
  if (expanded) {
    // Record this element as expanded too, then reveal the whole
    // scope (cell + descendants + ancestors in the <li>).
    EXPANDED_CELLS.set(cell, expandedKey(cell, id, reason, detail));
    clearStaleHiding(cell);
    markExpanded(cell);
  } else {
    removeExpandedMarker(cell);
    cell.style.removeProperty('display');
    cell.classList.add('omx-cell-hidden');
    // Re-hiding an unhidden clone: the watch entry still holds
    // the original stash nodes — hand them back so stashing
    // keeps the original copy, then stop watching before the
    // clone is removed (or it would be reinserted collapsed).
    const watch = CLONE_WATCH.get(cell);
    if (watch) {
      if (!STASHED_CONTENT.has(cell)) {
        STASHED_CONTENT.set(cell, watch.entry);
      }
      stopCloneWatch(cell);
    }
  }
  ensureBar(cell, reason, id, detail);
  if (expanded) restoreCellContent(cell);
  else stashCellContent(cell, expandedKey(cell, id, reason, detail), article);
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

/** Any hiding mark on one element: our classes/attrs, the
 *  `hidden` attribute, or inline display/visibility/collapsed
 *  height. Used by unhideCell's fast path, which previously
 *  only checked ancestor classes and so returned early while
 *  an ancestor still carried data-omx-hidden / display:none
 *  (audit #10), leaving the post invisible after filter-off. */
function hasHidingMark(el: HTMLElement): boolean {
  return (
    el.classList.contains('omx-cell-hidden') ||
    el.classList.contains('omx-cell-merged-away') ||
    el.classList.contains('omx-bar-merged-away') ||
    el.classList.contains(EXPANDED_MARKER_CLASS) ||
    el.hasAttribute(HIDDEN_ATTR) ||
    el.hasAttribute('data-omx-expanded') ||
    el.hasAttribute('hidden') ||
    el.style.display === 'none' ||
    el.style.visibility === 'hidden' ||
    el.style.visibility === 'collapse' ||
    isCollapsedInlineHeight(el.style.height) ||
    isCollapsedInlineHeight(el.style.maxHeight)
  );
}

function unhideCell(cell: HTMLElement, article?: Element | null): void {
  // Recycled for a different post: discard the old stash/clone
  // first so unhiding can never restore the old post over the
  // new one (audit #3). The article argument is authoritative;
  // otherwise infer from a real article already in the cell.
  const current =
    article && !article.closest('[data-omx-clone]')
      ? article
      : realArticleIn(cell);
  if (current) purgeRecycledIdentity(cell, identityOfArticle(current));
  // Fast path (called for every judged post with no verdict):
  // nothing recorded on the cell, an ancestor in the <li>, or a
  // descendant means there is nothing to restore. Ancestors are
  // checked for ALL hiding marks (attr/inline included) and
  // for records keyed on the ancestor itself.
  let ancestorMarked = false;
  // Ancestors up to the <li> (a stale duplicate hide lives in
  // that chain); a cell that IS the <li> has no per-post
  // ancestor above it, and walking to <html> would trip on
  // unrelated page chrome. Depth-capped for li-less contexts.
  if (cell.tagName !== 'LI') {
    let depth = 0;
    for (let p = cell.parentElement; p && depth < 6; p = p.parentElement) {
      depth += 1;
      if (
        hasHidingMark(p) ||
        HIDDEN_CELLS.has(p) ||
        STASHED_CONTENT.has(p) ||
        HIDDEN_BARS.has(p) ||
        GROUP_BARS.has(p) ||
        EXPANDED_CELLS.has(p)
      ) {
        ancestorMarked = true;
      }
      if (p.tagName === 'LI') break;
    }
  }
  if (
    !HIDDEN_CELLS.has(cell) &&
    !STASHED_CONTENT.has(cell) &&
    !HIDDEN_BARS.has(cell) &&
    !GROUP_BARS.has(cell) &&
    !EXPANDED_CELLS.has(cell) &&
    !ancestorMarked &&
    !hasHidingMark(cell) &&
    !cell.querySelector(
      '.omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden], ' +
        `.${EXPANDED_MARKER_CLASS}, .omx-hidden-bar`,
    )
  ) {
    return;
  }
  // Duplicate hides for the same post can be recorded on a
  // nested/ancestor element; unhiding only the exact cell left
  // those behind, so the post stayed invisible after the filter
  // was turned off / the node was recycled / it moved into an
  // excluded context. Restore the whole scope.
  const related = Array.from(HIDDEN_CELLS.keys()).filter(
    (el) => el === cell || el.contains(cell) || cell.contains(el),
  );
  const scope = hidingScopeElements(cell);
  const hasMarker = scope.some((el) => el.classList.contains(EXPANDED_MARKER_CLASS));
  const hasStash =
    STASHED_CONTENT.has(cell) ||
    related.some((el) => STASHED_CONTENT.has(el)) ||
    scope.some((el) => STASHED_CONTENT.has(el));
  if (
    related.length === 0 &&
    !hasMarker &&
    !hasStash &&
    !HIDDEN_BARS.has(cell) &&
    !GROUP_BARS.has(cell) &&
    !hasStaleHiding(cell) &&
    !hasHidingMark(cell)
  ) {
    return;
  }
  if (current) {
    for (const el of related) {
      if (el !== cell) purgeRecycledIdentity(el, identityOfArticle(current));
    }
  }
  for (const el of related) {
    HIDDEN_CELLS.delete(el);
    el.removeAttribute(HIDDEN_ATTR);
  }
  cell.removeAttribute(HIDDEN_ATTR);
  // clearStaleHiding clears the whole scope: cell, descendants
  // with marks, and ancestors in the <li> (attr/inline too).
  clearStaleHiding(cell, false);
  for (const el of related) {
    if (el !== cell) clearStaleHiding(el, false);
  }
  // Restore the clone (watched until React takes over, so
  // toggling the filter/master switch off cannot leave a blank
  // cell when React deletes the foreign clone), then drop the
  // stash record — the watch entry keeps the nodes alive.
  restoreCellContent(cell);
  STASHED_CONTENT.delete(cell);
  for (const el of related) {
    if (el === cell) continue;
    restoreCellContent(el);
    STASHED_CONTENT.delete(el);
  }
  removeExpandedMarker(cell);
  for (const el of related) removeExpandedMarker(el);
  for (const el of related) removeBar(el);
  if (!related.includes(cell)) removeBar(cell);
  // Bars recorded on a scope ancestor (duplicate hide) would
  // otherwise linger as a stray placeholder over the post.
  for (const el of scope) {
    if (el !== cell && (HIDDEN_BARS.has(el) || GROUP_BARS.has(el))) {
      removeBar(el);
    }
  }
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
    // textContent pre-check first; innerText (layout-forcing,
    // but excludes hidden descendants — the semantics that
    // matter for this container) only when a label could be
    // present. Empty innerText keeps the old textContent
    // fallback, so a fully hidden label behaves as before.
    const socialRaw = social.textContent || '';
    if (mightContainPromoted(socialRaw)) {
      const socialText = (social.innerText || socialRaw).trim();
      if (PROMOTED_LABELS.includes(normLabel(socialText)) || PROMOTED_ATTRIBUTION_RE.test(socialText)) {
        return true;
      }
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
    // textContent, not innerText: candidates are leaves (no
    // element children but svg), so there is no hidden
    // descendant text for innerText to exclude, and the old
    // `innerText || textContent` already fell back to
    // textContent for a fully hidden leaf. innerText here
    // forced a layout per candidate leaf per scan.
    const text = (el.textContent || '').trim();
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

function scanArticles(
  articles: Iterable<HTMLElement>,
  opts?: { prune?: boolean },
): void {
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
        // No tweetId requirement on the inner post: a hidden
        // nested focal post has its content stashed out, so its
        // id reads '' — requiring it made the container itself
        // get judged (and unhide the nested cell) right after
        // the network verdict hid the focal post.
        (inner) => isThreadNested(inner),
      )
    ) continue;
    // A quoted post nested inside a post with its own id is not
    // judged independently (same rule as filterableArticles):
    // the observer queues inner articles too, and judging the
    // quote separately created a second, nested hide on the
    // quoting post's cell — or unhid the outer post when the
    // quote's own verdict was clean.
    if (ancestorArticles(article).some((a) => tweetIdOf(a) !== '')) continue;
    const cell = cellForArticle(article);
    if (!cell) continue;
    // Excluded context (popup clone, detail focal, DM, bookmarks,
    // dialog): never hide, and restore a cell hidden earlier on
    // the timeline whose node SPA navigation reused here. The
    // cached verdict stays, so returning to the timeline re-hides.
    if (isFilterExcludedContext(article)) {
      unhideCell(cell, article);
      continue;
    }
    // Hidden + stashed + no real content in the cell: there is
    // nothing to judge — the article shell reads empty (no id,
    // no text), so shouldHide would return '' and unhide the
    // post we just hid. Our own stash removal queues exactly
    // this scan via the in-place-recycle observer path.
    // Settings changes re-judge the stash in scanAll; a real
    // React re-render/recycle brings real content back and is
    // judged normally.
    if (
      HIDDEN_CELLS.has(cell) &&
      STASHED_CONTENT.has(cell) &&
      !isExpandedCell(cell) &&
      !hasRealContent(cell)
    ) continue;
    const verdict = shouldHide(article);
    if (verdict) {
      const { reason, detail } = splitVerdict(verdict);
      hideCell(cell, reason, tweetIdOf(article), detail, article);
    } else {
      // Filter turned off / threshold lowered / node recycled
      // for a different post: restore instead of staying
      // hidden. unhideCell discards a recycled cell's old
      // stash/clone by identity before restoring anything.
      unhideCell(cell, article);
    }
  }
  // Prune disconnected cells from every map (stash, bars,
  // hiding marks included) so the maps stay bounded and a
  // reused node cannot resurrect the old post. The immediate
  // observer path skips it (maintenance prunes on its debounce):
  // copying eight maps per mutation batch is the cost the
  // debounce existed for, not the judging itself.
  if (opts?.prune !== false) pruneDisconnectedCells();
  scheduleRegroup();
}

function scanAll(): void {
  // Outermost posts AND thread-nested focal/reply posts, so a
  // settings change unhides/re-hides detail-page posts that were
  // hidden by a network verdict, not just timeline posts.
  scanArticles(filterableArticles());
  // Stashed (hidden) posts are out of the document, so the scan
  // above never re-judges them: turning the filter off or
  // removing a block word left them hidden forever. Judge the
  // stashed article directly against current settings.
  for (const [cell, stash] of Array.from(STASHED_CONTENT)) {
    if (!cell.isConnected || !HIDDEN_CELLS.has(cell)) continue;
    const article = stash.nodes
      .flatMap((n) => n instanceof Element
        ? [n, ...Array.from(n.querySelectorAll(ARTICLE_SELECTOR))]
        : [])
      .find((el) => el.matches(ARTICLE_SELECTOR));
    if (article) {
      const verdict = shouldHide(article as HTMLElement);
      if (!verdict) unhideCell(cell, article as HTMLElement);
      else {
        const { reason, detail } = splitVerdict(verdict);
        hideCell(cell, reason, tweetIdOf(article), detail, article as HTMLElement);
      }
      continue;
    }
    // Cell-is-article shape (thread-nested focal/reply): the
    // stash holds the article's content children, no article
    // element to judge. Re-judge from the stash identity —
    // network inputs by id, text rules by stashed text — and
    // keep structural reasons (ad/retweet/quote/low-engagement)
    // while their switch is still on. Skipping here left the
    // post hidden forever after toggling the filter off.
    const settings = getSettings();
    let verdict = '';
    if (settings.enabled) {
      if (stash.id && NETWORK_META.has(stash.id)) {
        verdict = syncFilteredId(stash.id, stash.handle);
      }
      if (!verdict) {
        const word = matchedBlockWord(stash.text, stash.handle);
        if (word) verdict = `custom-word\t命中「${word}」`;
      }
      if (!verdict && settings.filter.adultSpam) {
        const detail = domAdultSpamDetail(stash.text, stash.handle);
        if (detail) verdict = `adult-spam\t${detail}`;
      }
      if (!verdict) {
        const prevReason = HIDDEN_REASON.get(cell) || '';
        const f = settings.filter;
        const structuralOn =
          (prevReason === 'ad' && f.ads) ||
          (prevReason === 'grok' && f.hideGrokTweets) ||
          (prevReason === 'retweet' && f.retweets === 'hide') ||
          (prevReason === 'quote' && f.quoteTweets === 'hide') ||
          (prevReason === 'low-engagement' && f.minEngagement > 0);
        if (structuralOn) {
          const detail = HIDDEN_DETAIL.get(cell) || '';
          verdict = detail ? `${prevReason}\t${detail}` : prevReason;
        }
      }
    }
    if (!verdict) unhideCell(cell, cell);
    else {
      const { reason, detail } = splitVerdict(verdict);
      hideCell(cell, reason, stash.id, detail);
    }
  }
  // Network-verdict posts restored as clones (unhide) may not be
  // re-judged by the DOM scan (nested focal); re-apply preserved
  // network verdicts by id on every settings-change scan.
  for (const id of NETWORK_META.keys()) {
    const verdict = syncFilteredId(id);
    if (verdict) {
      const { reason, detail } = splitVerdict(verdict);
      hideById(id, reason, detail);
    }
  }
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
  // Judging is height-affecting (hide/unhide collapses the cell),
  // so it must not wait out a 120ms debounce: a promoted/spam
  // post painted at full height, then collapsed ~120-480ms
  // later, shifting everything below it mid-scroll (drift).
  // Scan dirty articles in a microtask instead — same checkpoint
  // as the MutationObserver, before paint. Only hidden-cell
  // maintenance stays debounced: pruneDisconnectedCells copies
  // eight maps into a Set and the recheck querySelectors every
  // hidden cell, and doing that on EVERY mutation batch (scroll,
  // video playback, our own bar churn) was constant work
  // proportional to hidden count x batch rate. Debounced
  // (120ms, maxWait-capped) it is at most a few runs/sec, and a
  // repair landing <=480ms later is invisible (the cell is
  // already hidden; only its bar/mark is restored).
  let scanQueued = false;
  const flushScan = (): void => {
    if (scanQueued) return;
    scanQueued = true;
    queueMicrotask(() => {
      scanQueued = false;
      if (dirty.size === 0) return;
      const batch = Array.from(dirty);
      dirty.clear();
      // Small batches judge before paint (anti-drift). Floods
      // (search/detail mount) slice: first chunk sync, rest in
      // macrotask chunks so rendering/input are not starved.
      const CHUNK = 12;
      scanArticles(batch.slice(0, CHUNK), { prune: false });
      let idx = CHUNK;
      const step = (): void => {
        if (idx >= batch.length) return;
        const start = performance.now();
        while (idx < batch.length && performance.now() - start < 8) {
          scanArticles(batch.slice(idx, idx + CHUNK), { prune: false });
          idx += CHUNK;
        }
        if (idx < batch.length) setTimeout(step, 0);
      };
      if (idx < batch.length) setTimeout(step, 0);
    });
  };
  const flushMaintenance = debounce(() => {
    if (observing) maintenance();
    // Maintenance may queue articles (recycled/expanded repair);
    // judge them immediately too, not on the next mutation.
    flushScan();
  }, 120);
  const flush = (): void => {
    flushScan();
    flushMaintenance();
  };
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

  // Prune + hidden-cell repair, run from the debounced flush
  // (see flush above), never per mutation batch.
  function maintenance(): void {
    // Release disconnected cells (stash/bars/marks):
    // scroll-driven virtual-list removal may produce no
    // dirty article to scan, and the old prune-in-scanArticles
    // alone left stashes leaking until the next scan.
    if (pruneDisconnectedCells() > 0) scheduleRegroup();
    // React can wipe our hidden class/attr on a hidden cell
    // without a mutation inside that cell; recheck
    // ONLY the cells whose omx-cell-hidden class, hidden attr or
    // placeholder bar actually went missing (user-expanded cells
    // legitimately lack the class). The old code re-judged every
    // hidden cell (full shouldHide) on every mutation batch —
    // during scroll/video playback that is constant wasted work
    // proportional to hidden count × batch rate.
    for (const cell of HIDDEN_CELLS.keys()) {
      if (!cell.isConnected) continue;
      const article = cell.matches(ARTICLE_SELECTOR)
        ? cell
        : cell.querySelector<HTMLElement>(ARTICLE_SELECTOR);
      if (
        cell.classList.contains(EXPANDED_MARKER_CLASS) &&
        !article &&
        STASHED_CONTENT.has(cell)
      ) {
        // React deleted the restored article again; reinsert.
        restoreCellContent(cell);
        continue;
      }
      // ignoreStaleClass=true, BEFORE the fast-path continue
      // below: an expanded cell React re-stamped with
      // omx-cell-hidden (class + attr + bar all intact) is
      // still expanded — the class test in isExpandedCell
      // made this branch unreachable for exactly that state
      // and the fast path then skipped repair forever, leaving
      // the 已展开 bar over a re-collapsed post (audit P1-3).
      if (isExpandedCell(cell, true)) {
        // Expanded posts legitimately lack the hidden class, but
        // a stale hide reappearing on the cell or in its scope
        // (React re-render, duplicate hide entry) would silently
        // re-collapse the revealed post. Repair directly via
        // hideCell's expanded branch (clears scope, re-marks,
        // restores clone, restarts clone watch): queueing alone
        // is not enough, scanArticles' hidden+stashed guard
        // swallows a clone-only cell. Expanded cells are few,
        // so the scope check stays cheap.
        if (!article && STASHED_CONTENT.has(cell)) {
          // restoreCellContent clears the stale hiding first.
          restoreCellContent(cell);
        } else if (hasStaleHiding(cell)) {
          const real =
            article && !article.closest('[data-omx-clone]') ? article : null;
          const realId = real ? tweetIdOf(real) : '';
          const hiddenId = HIDDEN_CELLS.get(cell) || '';
          if (real && realId && hiddenId && realId !== hiddenId) {
            // Cell recycled for a different post while expanded:
            // that post must be judged, not repaired as the
            // expanded one.
            dirty.add(real);
          } else {
            hideCell(
              cell,
              HIDDEN_REASON.get(cell) || 'ad',
              hiddenId,
              HIDDEN_DETAIL.get(cell) || '',
              article,
            );
          }
        }
        continue;
      }
      // A hidden cell SPA navigation reused in an excluded
      // context (bookmarks/DM/detail focal/dialog) must be
      // restored even though its hidden class/bar are intact —
      // scanArticles unhides it. Route changes always produce a
      // mutation batch, so this recheck sees the new pathname.
      if (article && isFilterExcludedContext(article)) {
        dirty.add(article);
        continue;
      }
      if (
        cell.classList.contains('omx-cell-hidden') &&
        cell.getAttribute(HIDDEN_ATTR) === HIDDEN_REASON.get(cell) &&
        HIDDEN_BARS.get(cell)?.parentNode === cell
      ) continue;
      if (!article && STASHED_CONTENT.has(cell)) {
        // Stashed post: no article in DOM to queue; repair the
        // wiped class/attr/bar directly from the recorded verdict.
        hideCell(
          cell,
          HIDDEN_REASON.get(cell) || 'ad',
          HIDDEN_CELLS.get(cell) || '',
          HIDDEN_DETAIL.get(cell) || '',
        );
        continue;
      }
      if (article) dirty.add(article);
    }
  }

  if (observer) observer.disconnect();
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList' && m.target instanceof Element) {
        // In-place virtual-list recycle: React rewrites the
        // article's text/links without adding an article node.
        // Re-judge hidden cells whose article changed inside, so
        // identity purge / unhide sees the new post.
        const changed = m.target.closest<HTMLElement>(ARTICLE_SELECTOR);
        if (changed) {
          const changedCell = cellForArticle(changed);
          if (changedCell && HIDDEN_CELLS.has(changedCell)) {
            dirty.add(changed);
            flush();
          }
        }
      }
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
    }
    // Always schedule: even a batch with no dirty article can
    // mean a disconnected cell to prune or a wiped hidden mark
    // to repair (maintenance, in the debounced flush).
    flush();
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
      f.hideGrokTweets, f.retweets, f.quoteTweets, f.minEngagement,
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

  let scannedOnce = false;
  const syncObserver = (): void => {
    const prevKey = lastFilterKey;
    invalidateStaleVerdicts();
    // Full scan only when filter-relevant settings changed
    // (layout slider drags patch settings every ~90ms and paid
    // a full timeline rescan each time; cross-review consensus).
    if (!scannedOnce || lastFilterKey !== prevKey) {
      scannedOnce = true;
      scanAll();
    }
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
      if (cell) hideCell(cell, reason, id, detail, article);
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
  // Per-cell observers disconnect inside stopCloneWatch.
  for (const cell of Array.from(CLONE_WATCH.keys())) stopCloneWatch(cell);
  observer?.disconnect();
  observer = null;
  observing = false;
  if (hideByIdTimer !== null) clearTimeout(hideByIdTimer);
  hideByIdTimer = null;
  pendingHideById.clear();
}
