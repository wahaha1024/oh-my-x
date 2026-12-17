/**
 * DOM anchors for X's rewritten web app (2026-12), with the old
 * data-testid anchors kept alongside so any remaining old DOM (and
 * the flex layout variant) keeps working.
 *
 * The rewrite removed almost every data-testid (tweet, tweetText,
 * tweetPhoto, cellInnerDiv, primaryColumn, User-Name,
 * app-text-transition-container, like/reply/... are all gone).
 * What survived, verified live on x.com/home (grid shell):
 *  - posts are li > div[role="article"] > article[role="none"]
 *    (an <article> with role="article" matches nothing; the role
 *    is on the outer div, the <article> tag inside is role="none")
 *  - post text and the author nickname are both
 *    div[dir="auto"].text-body; the body carries .font-normal,
 *    the nickname .font-semibold.truncate — body selectors must
 *    include .font-normal or they hit the nickname too
 *  - post images are <img src="https://pbs.twimg.com/media/...">
 *    (avatars are /profile_images/, card images /card_img/,
 *    video posters /amplify_video_thumb/)
 *  - the action bar is div[role="group"] whose aria-label carries
 *    the counts, and its buttons carry .x-engagement-button;
 *    count numbers are span.x-animated-count-visual leaves
 *  - post links are a[href*="/status/"] (the views link ends in
 *    /analytics and must be excluded)
 * Prefer these structural/class hooks over aria-label text, which
 * varies with the UI language.
 */

export const ARTICLE_SELECTOR = 'article[data-testid="tweet"], [role="article"]';
export const POST_IMAGE_SELECTOR =
  '[data-testid="tweetPhoto"] img, :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"]';
export const POST_TEXT_SELECTOR =
  '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal, div[dir="auto"][class~="whitespace-pre-wrap"].font-normal';

/**
 * All post elements under root, deduped: an element matching both
 * selector branches is returned once (querySelectorAll already
 * guarantees that), and a post nested inside another matched post
 * (quoted post, or a transitional wrapper matching both DOM
 * generations) is dropped in favour of the outermost element, so
 * a post is never scanned/injected/hidden twice.
 */
export function postElements(root: ParentNode = document): HTMLElement[] {
  const all = Array.from(root.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR));
  if (all.length < 2) return all;
  const set = new Set<Element>(all);
  return all.filter((el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (set.has(p)) return false;
    }
    return true;
  });
}

/**
 * Does `node` belong to `article` itself rather than to a nested
 * quoted/reply post inside it? The nearest post ancestor decides,
 * except when that ancestor is not a proper descendant of
 * `article` (the inner article[role="none"] case: the post element
 * passed in does not match ARTICLE_SELECTOR, its own nodes resolve
 * to the outer wrapper, quoted nodes to the quoted element inside).
 */
/**
 * Is `card` a quoted-post card inside `article`, rather than a
 * link/article card or a bare media wrapper? New-DOM quotes render
 * as div[role="link"] with author/text/time chrome but no nested
 * article element. A pure-media quote may have no body text, so
 * author/status chrome beside media also qualifies; a card holding
 * the main body text or the engagement bar is the post itself.
 */
export function isQuoteCard(article: Element, card: Element): boolean {
  if (card === article || !article.contains(card)) return false;
  if (card.querySelector('.x-engagement-button')) return false;
  // A card wrapping the post's own header block (and more) is a
  // whole-post clickable wrapper, never a quote card: a quote
  // card cannot contain the outer author/time header.
  const head = contentRootOf(article).firstElementChild;
  if (head && head !== card && card.contains(head)) return false;
  // The OUTER post's body text: the first POST_TEXT that is not
  // inside the candidate card, not inside any other role="link"
  // region and not inside a nested (quoted/reply) article. The
  // old first-match test inverted the verdict for a media-only
  // outer post quoting a text post: the first POST_TEXT was the
  // quoted body inside the card, so the card was dismissed as
  // "holding the main text" and the whole quote scope (download,
  // lightbox, carousel, filter hasQuote) collapsed (audit
  // 2026-12-17 finding 1). quotedRegionsOf cannot be consulted
  // here — it calls back into isQuoteCard — so the exclusion is
  // structural: any role="link" ancestor inside the article
  // disqualifies a text node as proven outer body.
  const outerText = Array.from(
    article.querySelectorAll(POST_TEXT_SELECTOR),
  ).find((el) => {
    if (card.contains(el)) return false;
    const owner = el.closest(ARTICLE_SELECTOR);
    if (owner && owner !== article && article.contains(owner)) return false;
    const link = el.closest('[role="link"]');
    if (link && article.contains(link)) return false;
    return true;
  });
  const statusIdIn = (href: string): string =>
    href.match(/\/status\/(\d+)(?:\/|$|[?#])/)?.[1] ?? '';
  const cardStatusIds = [
    ...(card.matches('a[href*="/status/"]')
      ? [card as HTMLAnchorElement]
      : []),
    ...Array.from(
      card.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'),
    ),
  ]
    .map((a) => statusIdIn(a.getAttribute('href') || a.href))
    .filter(Boolean);
  // The post's own id, from a status link OUTSIDE the card (never
  // statusLinkOf: that consults isQuoteCard via isOwnPostNode and
  // would recurse). A card whose status links all point at the
  // post itself is the post's own chrome — the timestamp wrapper
  // (div[role="link"] around <a …/status/<own>><time>) or a media
  // link — not a quoted region. A real quote's permalink id
  // differs from the outer post's, so it is unaffected.
  // Scored like statusLinkOf (header + <time> + bare permalink,
  // role="link" and media suffixes penalised) and only trusted at
  // a clear score: when the own timestamp is inside the card, the
  // only outside <time> link may be the quoted post's, and taking
  // it as "own" would invert the verdict.
  let ownId = '';
  let ownScore = 2; // require >= 3
  for (const a of article.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/status/"]',
  )) {
    if (card.contains(a)) continue;
    const href = a.getAttribute('href') || a.href;
    const id = statusIdIn(href);
    if (!id || /\/analytics(?:\/|$|[?#])/.test(href)) continue;
    let score = 0;
    if (head && head.contains(a)) score += 2;
    if (a.querySelector('time')) score += 2;
    if (/\/status\/\d+\/?(?:[?#]|$)/.test(href)) score += 1;
    if (/\/status\/\d+\/(?:photo|video)(?:\/|$)/.test(href)) score -= 3;
    if (a.closest('[role="link"]')) score -= 2;
    if (score > ownScore) {
      ownScore = score;
      ownId = id;
    }
  }
  if (
    ownId &&
    cardStatusIds.length > 0 &&
    cardStatusIds.every((id) => id === ownId)
  ) {
    return false;
  }
  // Author/status chrome a quoted post carries beside its body
  // or media: nested post element, permalink, profile link,
  // avatar, author block or timestamp. (A status link pointing
  // only at the outer post was already excluded above.)
  const hasQuoteChrome = !!card.querySelector(
    `${ARTICLE_SELECTOR}, [data-testid="User-Name"], ` +
      'img[src*="profile_images/"], a[href*="/status/"], ' +
      'a[href^="/"]:not([href*="/status/"]):not([href*="/photo/"]), time',
  );
  // Link/article card, not a quote: an external (or /i/article/)
  // anchor or a card_img cover with no quoted-post chrome. Its
  // title can match POST_TEXT_SELECTOR, which used to make the
  // card a quote region — media scope and the quote-frame style
  // then claimed the card cover (finding 7). A real quote card
  // that merely links out from its body keeps its chrome and
  // stays a quote.
  if (!hasQuoteChrome) {
    const hasCardCover = !!card.querySelector('img[src*="card_img/"]');
    const hasExternalAnchor = [
      ...(card.matches('a[href]') ? [card as HTMLAnchorElement] : []),
      ...Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href]')),
    ].some((a) => {
      const href = a.getAttribute('href') || '';
      if (/^\/i\/article\//.test(href)) return true;
      return (
        /^https?:\/\//i.test(href) &&
        !/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)(?:\/|$)/i.test(href)
      );
    });
    if (hasCardCover || hasExternalAnchor) return false;
  }
  if (card.querySelector(POST_TEXT_SELECTOR)) {
    // Outer body exists outside the card: card text is a second
    // body — the quoted post's.
    if (outerText) return true;
    // No outer body (media-only outer post quoting a text post,
    // finding 1): the card text is the quoted body only when
    // quoted-post chrome sits beside it. A bare text+media
    // role="link" with the header/engagement outside it is the
    // outer post's own clickable body wrapper, not a quote.
    return hasQuoteChrome;
  }
  const hasMedia = !!card.querySelector('img, video');
  if (card.querySelector('a[href*="/status/"] time')) {
    // Time-only link card: nothing but the timestamp (plus
    // separators) — no body text (checked above), no media, no
    // author name/handle/avatar. That is the post's own timestamp
    // wrapper even when no outside status link proved the id
    // above; a real quote card carries author chrome beside its
    // time, so residual text / author markers keep it a quote.
    let residual = card.textContent || '';
    for (const time of card.querySelectorAll('time')) {
      residual = residual.replace(time.textContent || '', ' ');
    }
    residual = residual.replace(/[\s\u00b7\u2022|/\\\-\u2013\u2014]+/g, '');
    const hasAuthorChrome = !!card.querySelector(
      '[data-testid="User-Name"], img[src*="profile_images/"], ' +
        'a[href^="/"]:not([href*="/status/"]):not([href*="/photo/"])',
    );
    if (residual || hasMedia || hasAuthorChrome) return true;
    return false;
  }
  const hasAuthorChrome = !!card.querySelector(
    'a[href*="/status/"], a[href^="/"]:not([href*="/status/"]):not([href*="/photo/"]), time',
  );
  return hasMedia && hasAuthorChrome;
}

/** Quoted regions inside a post: nested post elements plus
 *  role="link" quote cards (outermost only, deduped). */
export function quotedRegionsOf(article: Element): Element[] {
  const regions: Element[] = [];
  for (const el of article.querySelectorAll(ARTICLE_SELECTOR)) {
    if (el !== article) regions.push(el);
  }
  for (const card of article.querySelectorAll('[role="link"]')) {
    if (isQuoteCard(article, card)) regions.push(card);
  }
  return regions.filter(
    (region, i) =>
      !regions.some((other, j) => j !== i && other.contains(region)),
  );
}

/**
 * The media scope a node belongs to inside `article`: the article
 * itself, a nested quoted article, or a role="link" quote card.
 * This is THE attribution rule for classification, download,
 * lightbox and carousel alike — when only classification used it,
 * quoted media leaked into the outer post's download/lightbox/
 * carousel (audit 2026-12-16 P1). A bare media link wrapper (no
 * post chrome) stays own-post media.
 */
export function mediaScopeOf(article: Element, node: Element): Element {
  const owner = node.closest(ARTICLE_SELECTOR);
  if (owner && owner !== article && article.contains(owner)) return owner;
  // Walk every role="link" ancestor: a quoted photo's own anchor
  // is also role="link" (real X old DOM) and sits INSIDE the
  // quote card — closest() alone stops at the photo anchor, which
  // is not a quote card, and the quote media leaked (phaseAH).
  for (
    let card = node.closest('[role="link"]');
    card && article.contains(card);
    card = card.parentElement?.closest('[role="link"]') ?? null
  ) {
    if (isQuoteCard(article, card)) return card;
  }
  return article;
}

export function isOwnPostNode(article: Element, node: Element): boolean {
  return mediaScopeOf(article, node) === article;
}

/** The post's own status link (never the /analytics views link,
 *  never a quoted post's link). A main post without a timestamp
 *  (ad / compact view / DOM drift) used to resolve to the quoted
 *  post's timestamp link, so popup/download/filter acted on the
 *  quoted id. Own links are scored: header block and <time> mark
 *  the canonical permalink; a link inside a role="link" quote card
 *  is deprioritised even when the card is not a nested article. */
export function statusLinkOf(article: Element): HTMLAnchorElement | null {
  const links = article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]');
  const head = contentRootOf(article).firstElementChild;
  let best: HTMLAnchorElement | null = null;
  let bestScore = -Infinity;
  for (const link of links) {
    let path = '';
    try {
      path = new URL(link.href, location.href).pathname;
    } catch {
      path = link.getAttribute('href') || '';
    }
    const statusMatch = path.match(/\/status\/\d+(\/.*)?$/);
    if (!statusMatch) continue;
    if (/\/analytics\/?$/.test(path)) continue;
    if (!isOwnPostNode(article, link)) continue;
    let score = 0;
    if (head && head.contains(link)) score += 2;
    if (link.querySelector('time')) score += 1;
    if (link.closest('[role="link"]')) score -= 2;
    // A status link embedded in the body text points at some
    // other post; the bare-permalink bonus below must not let it
    // outrank the post's own (possibly media-suffixed) link.
    if (!link.querySelector('time') && link.closest(POST_TEXT_SELECTOR)) {
      score -= 10;
    }
    // Canonical permalink is the bare /status/<id>: a media link
    // (/status/<id>/photo/1, …/video/1) must never outrank it, or
    // popup/download/filter open the media view instead of the
    // post. Strongly deprioritised rather than dropped, so a post
    // whose ONLY own status link is a media link still yields its
    // id/handle; callers needing a URL rebuild the bare form.
    const suffix = statusMatch[1] || '';
    if (!suffix || suffix === '/') score += 3;
    else if (/^\/(?:photo|video)(?:\/|$)/.test(suffix)) score -= 6;
    else score -= 3;
    if (score > bestScore) {
      bestScore = score;
      best = link;
    }
  }
  return best;
}

export function tweetIdOf(article: Element): string {
  const link = statusLinkOf(article);
  const match = link?.href.match(/\/status\/(\d+)/);
  return match?.[1] ?? '';
}

/**
 * The inner content root of a post: in the new DOM the post element
 * is div[role="article"] wrapping article[role="none"], whose first
 * child is the header block. In the old DOM the post element is the
 * <article> itself.
 */
function contentRootOf(article: Element): Element {
  return article.querySelector(':scope > article') || article;
}

/** Author handle without the @, from the status link path or header text. */
export function handleOf(article: Element): string {
  const link = statusLinkOf(article);
  if (link) {
    try {
      const match = new URL(link.href, location.href).pathname.match(/^\/([A-Za-z0-9_]+)\/status\//);
      if (match && match[1] !== 'i') return match[1];
    } catch {
      /* fall through to text */
    }
  }
  const nameNode = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const fromName = (nameNode?.innerText || nameNode?.textContent || '').match(/@([A-Za-z0-9_]+)/)?.[1];
  if (fromName) return fromName;
  // New DOM: the header block carries "@handle" text.
  const head = contentRootOf(article).firstElementChild as HTMLElement | null;
  return (head?.innerText || head?.textContent || '').match(/@([A-Za-z0-9_]+)/)?.[1] ?? '';
}

/**
 * Post body text (first body block; quoted-post text comes later).
 * The nickname is also div[dir="auto"].text-body, so the body is
 * pinned by .font-normal (nickname is .font-semibold); the
 * :not(.font-semibold) fallback covers a weight-class rename.
 */
export function articleTextNodeOf(article: Element): HTMLElement | null {
  // Own-scope candidates only: a media-only outer post quoting a
  // text post has no body of its own, and the first POST_TEXT in
  // DOM order is the quoted body — returning it made filter /
  // copy / popup treat the quoted text as the outer post's
  // (finding 1, same scope rule as isQuoteCard/mediaScopeOf).
  for (const selector of [
    '[data-testid="tweetText"]',
    'div[dir="auto"].text-body.font-normal',
    'div[dir="auto"][class~="whitespace-pre-wrap"].font-normal',
    'div[dir="auto"].text-body:not(.font-semibold)',
  ]) {
    for (const el of article.querySelectorAll<HTMLElement>(selector)) {
      if (mediaScopeOf(article, el) === article) return el;
    }
  }
  // Structural fallback (v0.9.32): if X renames the Tailwind
  // classes, the selectors above return nothing and filtering /
  // popup / copy silently die while the badge still shows. The
  // body is the longest div[dir="auto"] that is not the nickname
  // (semibold/truncate), not in the header block (author + time),
  // not in the action bar and not inside a nested quoted post.
  const root = contentRootOf(article);
  const head = root.firstElementChild;
  const bar = actionBarOf(article);
  let best: HTMLElement | null = null;
  let bestLen = 0;
  for (const el of article.querySelectorAll<HTMLElement>('div[dir="auto"]')) {
    if (mediaScopeOf(article, el) !== article) continue;
    if (head && head.contains(el)) continue;
    if (bar && bar.contains(el)) continue;
    if (el.classList.contains('font-semibold') || el.classList.contains('truncate')) continue;
    if (el.closest('a[href^="/"]:not([href*="/status/"])')) continue;
    const len = (el.innerText || el.textContent || '').trim().length;
    if (len > bestLen) {
      best = el;
      bestLen = len;
    }
  }
  return best;
}

export function articleTextOf(article: Element): string {
  const node = articleTextNodeOf(article);
  return node?.innerText ?? node?.textContent ?? '';
}

/**
 * The engagement action bar. A video post has an extra
 * div[role="group"] for the player, so prefer the group that holds
 * .x-engagement-button controls (language-agnostic; verified: on
 * video posts with two groups this is always the metrics bar),
 * then a group with several buttons, then the last group.
 */
export function actionBarOf(article: Element): HTMLElement | null {
  const all = Array.from(article.querySelectorAll<HTMLElement>('[role="group"]'));
  if (all.length === 0) return null;
  // Prefer the post's own bar over a nested (quoted/reply) post's:
  // on detail pages the focal post's container also holds reply
  // bars, and picking the first engagement group could inject
  // into a reply instead of the focal post.
  const own = all.filter((g) => g.closest(ARTICLE_SELECTOR) === article);
  const groups = own.length > 0 ? own : all;
  return (
    groups.find((g) => g.querySelector('.x-engagement-button')) ||
    groups.find((g) => g.querySelectorAll('button').length >= 3) ||
    groups[groups.length - 1]
  );
}

/** Every post-media <img> under the article, quoted scopes
 *  included (media classification marks quote frames too). */
export function allPostImagesOf(article: Element): HTMLImageElement[] {
  const seen = new Set<string>();
  const out: HTMLImageElement[] = [];
  // Not POST_IMAGE_SELECTOR: its :is(article) ancestor branch
  // does not match when the scope root is a quote card inside the
  // article (qSA scoping), which emptied quote-scope image lists.
  for (const img of article.querySelectorAll<HTMLImageElement>(
    '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]',
  )) {
    const src = img.src || img.getAttribute('src') || '';
    if (!src || seen.has(src)) continue;
    seen.add(src);
    out.push(img);
  }
  return out;
}

/** The post's OWN media <img> elements (old tweetPhoto + new
 *  pbs.twimg.com/media), deduped. Quoted media (nested article or
 *  role="link" card) is excluded by mediaScopeOf — download,
 *  lightbox, carousel and records must never claim it. */
export function postImagesOf(article: Element): HTMLImageElement[] {
  return allPostImagesOf(article).filter((img) => isOwnPostNode(article, img));
}

// --- Multi-photo carousel ---------------------------------------
// X's multi-photo post is a horizontal scroll-snap container
// (overflow-x:auto; scroll-snap-type:x mandatory, verified real X
// 2026-12-16) with 36px prev/next arrow buttons
// (aria-label 上一个/下一步) that sit at opacity:.5 +
// pointer-events:none until hover — so a click on the arrow area
// hit-tests to the photo underneath. Our lightbox capture handler
// claimed that click and opened the lightbox instead of paging
// the carousel ("多图无法左右浏览"), and in the popup clone the
// arrows were dead-swept. Native paging: shift-wheel / horizontal
// wheel / trackpad swipe scroll the container (vertical wheel
// scrolls the page, script on or off — verified phaseT3).
const CAROUSEL_PREV_RE =
  /^(上一个|上一個|上一张|上一張|上一张幻灯片|previous|prev|前へ|이전|anterior|précédent|zurück|precedente|назад|السابق|önceki)/i;
const CAROUSEL_NEXT_RE =
  /^(下一个|下一個|下一步|下一张|下一張|下一张幻灯片|next|次へ|다음|siguiente|próximo|suivant|weiter|successivo|далее|التالي|sonraki)/i;
// Exact arrow labels (whole aria-label, optionally with a
// slide/photo noun). Real X zh-CN is 上一个 / 下一步 (verified
// 2026-12-16). A mere prefix ("Next video", "下一步：设置",
// "Previous episode") is a playlist/card/player control until a
// real carousel container in its media scope proves otherwise —
// claiming it in the popup clone swallowed its click and left a
// dead control (finding 8).
const CAROUSEL_PREV_EXACT_RE =
  /^(?:上一个|上一個|上一张|上一張|上一张幻灯片|上一張幻燈片|previous|prev|前へ|이전|anterior|précédent|zurück|precedente|назад|السابق|önceki)(?:\s*(?:slide|photo|image|item|幻灯片|幻燈片|照片|图片|圖片))?$/i;
const CAROUSEL_NEXT_EXACT_RE =
  /^(?:下一个|下一個|下一步|下一张|下一張|下一张幻灯片|下一張幻燈片|next|次へ|다음|siguiente|próximo|suivant|weiter|successivo|далее|التالي|sonraki)(?:\s*(?:slide|photo|image|item|幻灯片|幻燈片|照片|图片|圖片))?$/i;

export interface CarouselArrow {
  el: HTMLElement;
  dir: -1 | 1;
}

/** Inside a video-player control container (old-DOM testids) or
 *  the engagement bar: never a carousel arrow/dot, whatever its
 *  label says. A role="group" holding the whole carousel (video
 *  slide + photo slides) is not a player group — it contains at
 *  least two slides when `slides` is known. */
function isPlayerOrEngagementControl(
  el: Element,
  slides?: readonly Element[],
): boolean {
  if (el.classList.contains('x-engagement-button')) return true;
  if (el.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]')) {
    return true;
  }
  const group = el.closest('[role="group"]');
  if (!group) return false;
  if (group.querySelector('.x-engagement-button')) return true;
  if (!group.querySelector('video')) return false;
  // Player chrome wraps one video slide; a carousel group holds
  // the photo slides beside it too.
  if (slides) return slides.filter((s) => group.contains(s)).length < 2;
  if (group.querySelector('img[src*="pbs.twimg.com/media/"]')) return false;
  return group.querySelectorAll('video').length < 2;
}

export function carouselArrowsOf(root: Element): CarouselArrow[] {
  const out: CarouselArrow[] = [];
  // Container verdict per media scope (own vs quoted carousel),
  // computed lazily: exact labels — the real-X common case —
  // never pay the slide/container scan.
  const containerByScope = new Map<Element, boolean>();
  const hasRealCarousel = (el: Element): boolean => {
    const scope = mediaScopeOf(root, el);
    let verdict = containerByScope.get(scope);
    if (verdict === undefined) {
      verdict = carouselContainerOf(scope) !== null;
      containerByScope.set(scope, verdict);
    }
    return verdict;
  };
  for (const el of root.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (!aria) continue;
    const dir: -1 | 1 | 0 = CAROUSEL_PREV_RE.test(aria)
      ? -1
      : CAROUSEL_NEXT_RE.test(aria)
        ? 1
        : 0;
    if (dir === 0) continue;
    if (isPlayerOrEngagementControl(el)) continue;
    const exact =
      dir < 0
        ? CAROUSEL_PREV_EXACT_RE.test(aria)
        : CAROUSEL_NEXT_EXACT_RE.test(aria);
    if (!exact && !hasRealCarousel(el)) continue;
    out.push({ el, dir });
  }
  return out;
}

/** Arrow whose box contains the click point (arrows are
 *  pointer-events:none at rest, so the event target is the photo). */
export function carouselArrowAt(
  root: Element,
  clientX: number,
  clientY: number,
): CarouselArrow | null {
  for (const arrow of carouselArrowsOf(root)) {
    const r = arrow.el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (
      clientX >= r.left - 4 && clientX <= r.right + 4 &&
      clientY >= r.top - 4 && clientY <= r.bottom + 4
    ) {
      return arrow;
    }
  }
  return null;
}

/**
 * One carousel slide's media element, in DOM order. Mixed-media
 * posts (video + photos, lazy poster + photos) are carousels too:
 * counting only post photos made a 1-video+1-photo post invisible
 * to the carousel helpers (arrows fell through to the video /
 * lightbox) and dropped the video slide from the snap targets of
 * a 1-video+2-photo post, so paging skipped / mis-landed.
 * A lazy poster and the <video> that replaces it are one slide,
 * never two: posters are only counted when no video shares their
 * slide wrapper, and a poster inside a video's wrapper is dropped.
 */
export function carouselSlidesOf(root: Element): HTMLElement[] {
  const photos = postImagesOf(root).filter((img) => !isVideoPoster(img));
  const videos = Array.from(root.querySelectorAll<HTMLVideoElement>('video')).filter(
    (v) => isOwnPostNode(root, v),
  );
  const posters = Array.from(root.querySelectorAll<HTMLImageElement>('img')).filter(
    (img) => isVideoPoster(img) && isOwnPostNode(root, img),
  );
  const media: HTMLElement[] = [...photos, ...videos];
  for (const poster of posters) {
    // Poster already represented by a <video> in the same slide
    // wrapper (shared ancestor below the post root that holds no
    // other slide media): one slide, not two.
    const represented = videos.some((video) => {
      for (let el = poster.parentElement; el && el !== root; el = el.parentElement) {
        if (el.contains(video)) {
          const others = [...photos, ...videos].filter((m) => m !== video && el.contains(m));
          return others.length === 0;
        }
      }
      return false;
    });
    if (!represented) media.push(poster);
  }
  // DOM order is slide order (photos/videos were collected apart).
  media.sort((a, b) => {
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
  return media;
}

/**
 * Is `el` a (potential) horizontal scroll container by signals
 * that survive our own CSS? The layout stylesheet forces
 * overflow-x:auto on multi-photo frames, and previously forced
 * overflow:hidden — reading computed overflowX after tagging
 * therefore read our own override back and the scroll-x verdict
 * self-locked to false (audit 2026-12-16 #1). Native signals
 * only: Tailwind overflow/snap classes, inline style, computed
 * scroll-snap-type (never overridden by us), our own sticky
 * omx-scroll-x tag, or computed overflow-x when the element does
 * NOT carry omx-multi-photo (i.e. we have not overridden it).
 */
export function isPotentialScrollX(el: HTMLElement): boolean {
  if (el.classList.contains('omx-scroll-x')) return true;
  const cls = el.classList;
  if (
    cls.contains('overflow-x-auto') ||
    cls.contains('overflow-x-scroll') ||
    cls.contains('overflow-auto') ||
    cls.contains('overflow-scroll') ||
    cls.contains('snap-x')
  ) {
    return true;
  }
  const inlineOx = el.style.overflowX || el.style.overflow;
  if (inlineOx === 'auto' || inlineOx === 'scroll') return true;
  try {
    const cs = getComputedStyle(el);
    const snap = (cs as CSSStyleDeclaration & { scrollSnapType?: string }).scrollSnapType || '';
    if (snap && snap !== 'none' && /(^|\s)x(\s|$)/.test(snap)) return true;
    if (!cls.contains('omx-multi-photo')) {
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return true;
    }
  } catch {
    /* jsdom / detached: class + inline signals only */
  }
  return false;
}

/**
 * The horizontally scrollable snap container holding the slides.
 * Walks the ancestor chain of every slide (photo, video and
 * poster alike) and only accepts an ancestor that actually
 * contains at least two slides, so a slide's own wrapper never
 * qualifies. Preference: innermost ancestor with native scroll
 * signals (isPotentialScrollX); fallback: innermost ancestor
 * whose content geometrically overflows — programmatic
 * scrollLeft paging still works on an overflow:hidden clipper,
 * and claiming the arrow there beats opening the lightbox.
 * No scrollWidth>clientWidth requirement on the signal path:
 * a lazy carousel whose slides have not laid out yet is still
 * the carousel, and must not lose its identity (idempotent).
 */
export function carouselContainerOf(root: Element): HTMLElement | null {
  const slides = carouselSlidesOf(root);
  if (slides.length < 2) return null;
  let geometric: HTMLElement | null = null;
  const seen = new Set<HTMLElement>();
  for (const slide of slides) {
    for (let el = slide.parentElement; el && el !== root; el = el.parentElement) {
      if (seen.has(el)) break;
      seen.add(el);
      const held = slides.filter((s) => el.contains(s)).length;
      if (held < 2) continue;
      if (isPotentialScrollX(el)) return el;
      if (!geometric && el.scrollWidth > el.clientWidth + 4) geometric = el;
    }
  }
  return geometric;
}

/** Snap target (scrollLeft) for each slide, by slide element. */
function carouselTargets(root: Element, container: HTMLElement): number[] {
  const max = Math.max(0, container.scrollWidth - container.clientWidth);
  const containerLeft = container.getBoundingClientRect().left;
  const raw = carouselSlidesOf(root).map((media) => {
    // The media element itself is the slide box (photo img, video,
    // poster img all fill their slide); fall back to the photo
    // anchor only when the img has no box of its own.
    let slide: Element = media;
    if (media.getBoundingClientRect().width === 0) {
      slide = media.closest('a') || media.parentElement || media;
    }
    return container.scrollLeft + slide.getBoundingClientRect().left - containerLeft;
  });
  if (raw.length === 0) return [];
  // Normalise: the first slide sits at a padding/centring offset
  // (~65px real X), not 0 — unnormalised, "next" targeted that
  // offset and mandatory snap pulled straight back to 0.
  const base = Math.min(...raw);
  return raw.map((x) => Math.max(0, Math.min(max, x - base)));
}

function applyCarouselScroll(container: HTMLElement, next: number): void {
  container.dataset.omxCarouselTarget = String(Math.round(next));
  // Instant, not smooth: smooth scrolls in the popup clone were
  // observed never to move (phaseU/V) while manual smooth from
  // page JS worked; snap-mandatory lands on the same target.
  container.scrollLeft = next;
}

/** Page the carousel one snap position; wraps at the ends.
 *  Returns false when there is no scrollable carousel. */
export function scrollCarousel(root: Element, dir: -1 | 1): boolean {
  const container = carouselContainerOf(root);
  if (!container) return false;
  const max = container.scrollWidth - container.clientWidth;
  if (max <= 4) return false;
  const targets = [...carouselTargets(root, container)].sort((a, b) => a - b);
  const cur = container.scrollLeft;
  let next: number | undefined;
  // Ignore near-duplicate targets (extra/stray media offset by
  // a few px gave target=13, snap pulled back to 0 — phaseW).
  if (dir > 0) {
    next = targets.find((x) => x > cur + 80) ?? (cur >= max - 4 ? 0 : max);
  } else {
    next = [...targets].reverse().find((x) => x < cur - 80) ?? (cur <= 4 ? max : 0);
  }
  applyCarouselScroll(container, next);
  return true;
}

/** Scroll the carousel to slide `index` (dot navigation).
 *  Returns false when there is no carousel / that slide. */
export function scrollCarouselTo(root: Element, index: number): boolean {
  const container = carouselContainerOf(root);
  if (!container) return false;
  const targets = carouselTargets(root, container);
  if (index < 0 || index >= targets.length) return false;
  // Already fitting / not yet laid out: the dot click is still
  // ours to claim, there is simply nowhere to scroll yet.
  applyCarouselScroll(container, targets[index]);
  return true;
}

export interface CarouselDot {
  el: HTMLElement;
  index: number;
}

const CAROUSEL_DOT_LABEL_RE =
  /(?:转到第|轉到第|go to slide|slide|幻灯片|幻燈片|第)\s*(\d+)|(\d+)\s*\/\s*\d+\s*[-–—]?\s*(?:轮播|輪播|carousel|幻灯片|幻燈片|slide)/i;
// Labels of known non-dot controls (player chrome, engagement,
// menus): a structural dot candidate carrying one is that
// control, not an indicator dot, however empty its text is.
const NON_DOT_CONTROL_LABEL_RE =
  /播放|暂停|暫停|静音|靜音|音量|全屏|全螢幕|设置|設定|字幕|画质|畫質|倍速|画中画|畫中畫|play|pause|mute|unmute|volume|fullscreen|full screen|settings|captions|subtitles|quality|playback speed|picture.in.picture|seek|rewind|forward|like|reply|repost|share|bookmark|点赞|點讚|回复|回覆|转帖|轉帖|分享|书签|書籤/i;

/**
 * Carousel indicator dots. X's dots carry no stable testid, so
 * they are recognised by (a) a slide-number aria-label /
 * aria-posinset, or (b) structure: a sibling group of >=2 small
 * empty buttons (not arrows, not engagement/video controls)
 * inside the media frame / beside the scroll container, whose
 * count matches the slide count. Index comes from the label
 * when present, else group order. Dots are pointer-events:none
 * at rest like the arrows, so clicks land on the media under
 * them — callers must geometry-hit-test (carouselDotAt) and
 * page via scrollCarouselTo instead of letting the click open
 * the lightbox / popup or die in the popup clone sweep.
 */
export function carouselDotsOf(root: Element): CarouselDot[] {
  const slides = carouselSlidesOf(root);
  if (slides.length < 2) return [];
  const arrows = new Set(carouselArrowsOf(root).map((a) => a.el));
  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>('button, [role="button"], [role="tab"], [role="radio"]'),
  ).filter((el) => {
    if (arrows.has(el)) return false;
    // Video-player / engagement controls are never dots, even
    // when their empty-button group size matches the slide count
    // (finding 8: a player control row inside the media frame
    // was claimed as dots and its clicks swallowed).
    if (isPlayerOrEngagementControl(el, slides)) return false;
    // Inside the media area: a frame/shell ancestor, or sharing an
    // ancestor with a slide below the post root. Action-bar and
    // header buttons never qualify. (The structural fallback
    // below narrows this further to frame/shell/container.)
    if (el.closest('.omx-media-frame, .omx-media-shell')) return true;
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      if (slides.some((s) => p.contains(s))) return true;
    }
    return false;
  });
  const labelled: CarouselDot[] = [];
  for (const el of candidates) {
    const posinset = parseInt(el.getAttribute('aria-posinset') || '', 10);
    const m = (el.getAttribute('aria-label') || '').match(CAROUSEL_DOT_LABEL_RE);
    const n = Number.isFinite(posinset) && posinset > 0 ? posinset : m ? parseInt(m[1] || m[2], 10) : NaN;
    if (Number.isFinite(n) && n >= 1 && n <= slides.length) {
      labelled.push({ el, index: n - 1 });
    }
  }
  if (labelled.length >= 2) {
    const byIndex = new Map<number, CarouselDot>();
    for (const dot of labelled) if (!byIndex.has(dot.index)) byIndex.set(dot.index, dot);
    return [...byIndex.values()].sort((a, b) => a.index - b.index);
  }
  // Structural fallback: sibling groups of empty buttons whose
  // count equals the slide count (the dot row) — but only inside
  // a classified media frame/shell or beside the real carousel
  // container. The old "shares an ancestor with a slide" test
  // let any empty-button row in the post column (player controls
  // under a mixed-media carousel, card actions) qualify when its
  // size happened to equal the slide count (finding 8). Player /
  // engagement controls are already excluded above; known
  // control labels are excluded here too, since a dot row's
  // buttons carry no label or a slide label (handled above).
  const container = carouselContainerOf(root);
  const inDotArea = (el: Element): boolean => {
    if (el.closest('.omx-media-frame, .omx-media-shell')) return true;
    if (!container) return false;
    if (container.contains(el)) return true;
    // Beside the scroller: inside the container's parent shell,
    // in a sub-row that holds no slide media of its own.
    const shell = container.parentElement;
    if (!shell || shell === root || !shell.contains(el)) return false;
    const row = el.parentElement;
    return !!row && !slides.some((s) => row.contains(s));
  };
  const groups = new Map<Element, HTMLElement[]>();
  for (const el of candidates) {
    if (!inDotArea(el)) continue;
    if ((el.textContent || '').trim()) continue;
    const label = el.getAttribute('aria-label') || '';
    if (PLAY_LABEL_RE.test(label)) continue;
    if (NON_DOT_CONTROL_LABEL_RE.test(label)) continue;
    const parent = el.parentElement;
    if (!parent) continue;
    const group = groups.get(parent) ?? [];
    group.push(el);
    groups.set(parent, group);
  }
  for (const group of groups.values()) {
    if (group.length === slides.length) {
      return group.map((el, index) => ({ el, index }));
    }
  }
  return [];
}

/** Dot whose box contains the click point (dots may be
 *  pointer-events:none, so the event target is the media). */
export function carouselDotAt(
  root: Element,
  clientX: number,
  clientY: number,
): CarouselDot | null {
  // A post can hold two carousels (own + quoted); dots are counted
  // per media scope, so hit-test every scope, not just the outer
  // post (whose slide count excludes the quote's).
  const scopes = [root, ...quotedRegionsOf(root)];
  for (const dot of scopes.flatMap((scope) => carouselDotsOf(scope))) {
    const r = dot.el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (
      clientX >= r.left - 4 && clientX <= r.right + 4 &&
      clientY >= r.top - 4 && clientY <= r.bottom + 4
    ) {
      return dot;
    }
  }
  return null;
}

const VIDEO_POSTER_ALT_RE =
  /嵌入式视频|嵌入式影片|embedded video|埋め込み動画|삽입된 동영상|video insertado|vídeo incorporado|vidéo intégrée|eingebettetes video|video incorporato|встроенное видео|فيديو مضمّن|gömülü video/i;
const PLAY_LABEL_RE =
  /播放此视频|播放视频|播放影片|play video|動画を再生|동영상 재생|reproducir video|reproduzir vídeo|lire la vidéo|video abspielen|riproduci video|воспроизвести видео|تشغيل الفيديو|videoyu oynat|^\s*(播放|play)\s*$/i;
const DURATION_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;

/** Lazy video poster <img> (no <video> exists until play is clicked). */
export function isVideoPoster(img: Element): boolean {
  const src = (img as HTMLImageElement).src || img.getAttribute('src') || '';
  if (/pbs\.twimg\.com\/(amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(src)) {
    return true;
  }
  return VIDEO_POSTER_ALT_RE.test(img.getAttribute('alt') || '');
}

/**
 * Is this click aimed at a video player / lazy poster / play
 * button? Such clicks must pass through untouched: the lightbox
 * frame fallback otherwise resolves the poster as a photo and
 * stopImmediatePropagation()s the click X needs to start playback
 * (live 2026-12-12: clicking play made the whole post vanish, no
 * player, no lightbox, no popup).
 */
/** Contextual poster: sole post-image in a container holding a
 *  player / play control / duration badge (ad posters are plain
 *  /media/ imgs). Stops at >1 post-images: carousel photo stays photo. */
export function isLikelyVideoPoster(img: Element): boolean {
  if (isVideoPoster(img)) return true;
  const article = img.closest(ARTICLE_SELECTOR);
  for (let el = img.parentElement; el && el !== article; el = el.parentElement) {
    if (el.querySelector(POST_TEXT_SELECTOR) || el.querySelector('.x-engagement-button')) break;
    const imgs = Array.from(el.querySelectorAll('img')).filter(isPostImage);
    if (imgs.length > 1) break;
    if (el.querySelector('video')) return true;
    for (const n of el.querySelectorAll('[aria-label]')) {
      if (PLAY_LABEL_RE.test(n.getAttribute('aria-label') || '')) return true;
    }
    for (const n of el.querySelectorAll('span, div')) {
      if (n.children.length === 0 && DURATION_RE.test((n.textContent || '').trim())) return true;
    }
  }
  return false;
}

export function isVideoTarget(target: Element): boolean {
  if (target.closest('video')) return true;
  const labelled = target.closest('[aria-label]');
  if (labelled && PLAY_LABEL_RE.test(labelled.getAttribute('aria-label') || '')) return true;
  const img = target.closest('img');
  if (img && isLikelyVideoPoster(img)) return true;
  const frame = target.closest('.omx-media-frame, .omx-media-shell');
  // Ad/lazy posters can be plain /media/ images with no poster alt
  // and no <video> yet (real-X 2026-12-13: click opened lightbox
  // with the cover, video never played). A play-labelled control
  // or poster inside the same frame marks it as video. Multi-photo
  // frames excluded: a photo slide sharing a carousel with a video
  // slide is still a photo click.
  if (frame && !frame.classList.contains('omx-multi-photo')) {
    if (frame.querySelector('video')) return true;
    for (const el of frame.querySelectorAll('[aria-label]')) {
      if (PLAY_LABEL_RE.test(el.getAttribute('aria-label') || '')) return true;
    }
    for (const el of frame.querySelectorAll('img')) {
      if (isVideoPoster(el)) return true;
    }
  }
  if (img && isPostImage(img)) return false;
  if (frame && frame.querySelector('video')) return true;
  return false;
}

export function isPostImage(img: Element): boolean {
  if (img.closest('[data-testid="tweetPhoto"]')) return true;
  const src = (img as HTMLImageElement).src || img.getAttribute('src') || '';
  return src.includes('pbs.twimg.com/media/');
}

export interface EngagementCounts {
  replies: number;
  reposts: number;
  likes: number;
  bookmarks: number;
  views: number;
  total: number;
  /** True when at least one metric was matched by its label. */
  labelled: boolean;
}

/**
 * Metric label names per locale. The action-bar aria-label omits
 * zero metrics entirely (e.g. "7 回复、19 点赞、2693 次观看" has no
 * repost/bookmark entry), so counts must be extracted by label —
 * positional parsing misaligns as soon as a metric is missing.
 * A metric with no labelled entry counts as 0.
 */
const METRIC_LABELS: Record<keyof Omit<EngagementCounts, 'total' | 'labelled'>, string[]> = {
  replies: [
    '回复', '回覆', 'replies', 'reply', '返信', '답글', 'respuestas', 'respostas',
    'réponses', 'antworten', 'risposte', 'ответы', 'ردود', 'yanıtlar',
  ],
  reposts: [
    '转帖', '轉帖', '转推', '轉推', 'reposts', 'repost', 'リポスト', '리포스트', '리트윗',
    'republicaciones', 'repostagens', 'republications', 'retweets', 'retweet',
    'репосты', 'إعادة نشر', 'yeniden gönderiler',
  ],
  likes: [
    '点赞', '點讚', '喜欢', '喜歡', 'likes', 'like', 'いいね', '좋아요', '마음에 들어요',
    'me gusta', 'curtidas', 'j’aime', "j'aime", 'gefällt mir', 'mi piace',
    'лайки', 'إعجاب', 'beğeniler',
  ],
  bookmarks: [
    '书签', '書籤', 'bookmarks', 'bookmark', 'ブックマーク', '북마크', 'marcadores',
    'signets', 'lesezeichen', 'segnalibri', 'закладки', 'علامات مرجعية', 'yer işaretleri',
  ],
  views: [
    '次观看', '观看', '觀看', 'views', 'view', '表示', '조회', 'visualizaciones',
    'visualizações', 'vues', 'aufrufe', 'visualizzazioni', 'просмотры',
    'مشاهدات', 'görüntülemeler',
  ],
};

const COUNT_PATTERN = String.raw`([\d][\d,.]*\s*[KkMm万億亿]?)`;

function parseCountValue(text: string): number {
  const m = text.trim().replace(/,/g, '').match(/^([\d.]+)\s*([KkMm万億亿]?)/);
  if (!m) return 0;
  let n = parseFloat(m[1].replace(/,/g, ''));
  const unit = m[2].toLowerCase();
  if (unit === 'k') n *= 1e3;
  else if (unit === 'm') n *= 1e6;
  else if (unit === '万') n *= 1e4;
  else if (unit === '亿' || unit === '億') n *= 1e8;
  return Math.round(n);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse engagement counts out of an action-bar (or single button)
 * aria-label, by metric label. Handles both "7 回复" / "7 replies"
 * and "回复 7" orderings, plus count units (1.2万 / 12.3K). Each
 * number in the label is consumed at most once, so overlapping
 * labels （次观看 vs 观看） cannot double-count.
 */
export function engagementFromLabel(label: string): EngagementCounts {
  const counts: EngagementCounts = {
    replies: 0,
    reposts: 0,
    likes: 0,
    bookmarks: 0,
    views: 0,
    total: 0,
    labelled: false,
  };
  if (!label) return counts;
  const lower = label.toLowerCase();
  const used: Array<[number, number]> = [];
  const overlaps = (start: number, end: number): boolean =>
    used.some(([s, e]) => start < e && end > s);

  for (const metric of Object.keys(METRIC_LABELS) as Array<keyof typeof METRIC_LABELS>) {
    // Longest labels first so 次观看 wins over 观看， reposts over repost.
    const labels = [...METRIC_LABELS[metric]].sort((a, b) => b.length - a.length);
    for (const name of labels) {
      const escaped = escapeRegExp(name.toLowerCase());
      // "7 回复" / "97 次点赞" / "7 replies" — number before label,
      // with an optional counter word （次/回/個/개) in between.
      const before = new RegExp(`${COUNT_PATTERN}\\s*(?:次|回|個|개)?\\s*${escaped}`, 'i');
      // "回复 7" / "replies: 7" — label before number.
      const after = new RegExp(`${escaped}\\s*[:：]?\\s*${COUNT_PATTERN}`, 'i');
      const match = before.exec(lower) || after.exec(lower);
      if (!match || match.index === undefined) continue;
      const start = match.index;
      const end = start + match[0].length;
      if (overlaps(start, end)) continue;
      used.push([start, end]);
      counts[metric] = parseCountValue(match[1]);
      counts.labelled = true;
      break;
    }
  }
  counts.total = counts.replies + counts.reposts + counts.likes + counts.bookmarks + counts.views;
  return counts;
}
