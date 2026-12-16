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
export function isOwnPostNode(article: Element, node: Element): boolean {
  const owner = node.closest(ARTICLE_SELECTOR);
  if (!owner || owner === article) return true;
  return !article.contains(owner);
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
    if (!/\/status\/\d+/.test(path)) continue;
    if (/\/analytics\/?$/.test(path)) continue;
    if (!isOwnPostNode(article, link)) continue;
    let score = 0;
    if (head && head.contains(link)) score += 2;
    if (link.querySelector('time')) score += 1;
    if (link.closest('[role="link"]')) score -= 2;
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
  const direct =
    article.querySelector<HTMLElement>('[data-testid="tweetText"]') ||
    article.querySelector<HTMLElement>('div[dir="auto"].text-body.font-normal') ||
    article.querySelector<HTMLElement>('div[dir="auto"][class~="whitespace-pre-wrap"].font-normal') ||
    article.querySelector<HTMLElement>('div[dir="auto"].text-body:not(.font-semibold)');
  if (direct) return direct;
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
    if (el.closest(ARTICLE_SELECTOR) !== article) continue;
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

/** Post media <img> elements (old tweetPhoto + new pbs.twimg.com/media), deduped. */
export function postImagesOf(article: Element): HTMLImageElement[] {
  const seen = new Set<string>();
  const out: HTMLImageElement[] = [];
  for (const img of article.querySelectorAll<HTMLImageElement>(POST_IMAGE_SELECTOR)) {
    // Own post only: a quoted post's photo must not make the
    // outer single photo count as multi (full-column, unscaled).
    if (img.closest(ARTICLE_SELECTOR) !== article) continue;
    const src = img.src || img.getAttribute('src') || '';
    if (!src || seen.has(src)) continue;
    seen.add(src);
    out.push(img);
  }
  return out;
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

export interface CarouselArrow {
  el: HTMLElement;
  dir: -1 | 1;
}

export function carouselArrowsOf(root: Element): CarouselArrow[] {
  const out: CarouselArrow[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (CAROUSEL_PREV_RE.test(aria)) out.push({ el, dir: -1 });
    else if (CAROUSEL_NEXT_RE.test(aria)) out.push({ el, dir: 1 });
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

/** The horizontally scrollable snap container holding the photos. */
export function carouselContainerOf(root: Element): HTMLElement | null {
  const imgs = postImagesOf(root);
  if (imgs.length < 2) return null;
  const seen = new Set<HTMLElement>();
  for (const img of imgs) {
    for (let el = img.parentElement; el && el !== root; el = el.parentElement) {
      if (seen.has(el)) break;
      seen.add(el);
      if (el.scrollWidth > el.clientWidth + 4) {
        let ox = '';
        try {
          ox = getComputedStyle(el).overflowX;
        } catch {
          /* jsdom */
        }
        if (ox === 'auto' || ox === 'scroll' || el.scrollLeft > 0) return el;
      }
    }
  }
  return null;
}

/** Page the carousel one snap position; wraps at the ends.
 *  Returns false when there is no scrollable carousel. */
export function scrollCarousel(root: Element, dir: -1 | 1): boolean {
  const container = carouselContainerOf(root);
  if (!container) return false;
  const max = container.scrollWidth - container.clientWidth;
  if (max <= 4) return false;
  // Snap targets from photo offsets (slides are not full-width:
  // real X shows ~1.4 photos, step ≈ photo width + gap).
  const containerLeft = container.getBoundingClientRect().left;
  const raw = postImagesOf(root).map((img) => {
    const slide = img.closest('a') || img;
    return container.scrollLeft + slide.getBoundingClientRect().left - containerLeft;
  });
  // Normalise: the first slide sits at a padding/centring offset
  // (~65px real X), not 0 — unnormalised, "next" targeted that
  // offset and mandatory snap pulled straight back to 0.
  const base = Math.min(...raw);
  const targets = raw
    .map((x) => Math.max(0, Math.min(max, x - base)))
    .sort((a, b) => a - b);
  const cur = container.scrollLeft;
  let next: number | undefined;
  // Ignore near-duplicate targets (extra/stray photos offset by
  // a few px gave target=13, snap pulled back to 0 — phaseW).
  if (dir > 0) {
    next = targets.find((x) => x > cur + 80) ?? (cur >= max - 4 ? 0 : max);
  } else {
    next = [...targets].reverse().find((x) => x < cur - 80) ?? (cur <= 4 ? max : 0);
  }
  container.dataset.omxCarouselTarget = String(Math.round(next));
  // Instant, not smooth: smooth scrolls in the popup clone were
  // observed never to move (phaseU/V) while manual smooth from
  // page JS worked; snap-mandatory lands on the same target.
  container.scrollLeft = next;
  return true;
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
