import { getSettings } from '../core/config';
import { t } from '../core/i18n';
import { formatRelativeTime } from '../core/utils';
import { ARTICLE_SELECTOR, POST_TEXT_SELECTOR, handleOf, isPostImage, isVideoTarget, statusLinkOf, tweetIdOf } from '../core/dom';
import {
  clearRepliesCache,
  fetchTweetReplies,
  type ReplyTweet,
} from '../features/tweetReplies';

// Minimal tweet popup (MVP): click a tweet's body to view the tweet
// in place, without navigating away. The main tweet is cloned from
// the timeline DOM (no API call); replies are fetched on demand via
// X's internal GraphQL TweetDetail API and rendered by the script
// (see src/features/tweetReplies.ts). Write actions are a later
// stage, so the footer offers "Open in X". Cloned buttons are
// inert (React never wires them up outside its root), so the action
// bar is made non-interactive via CSS. Long tweets are auto-expanded
// ("显示更多") before cloning so the popup shows the full text.
// (v0.9.9 tried showing replies in a same-origin iframe, but X
// refuses to be framed — the frame only renders Chrome's "refused
// to connect" page — so the iframe was removed in v0.9.10.)
let tpOverlay: HTMLElement | null = null;
let tpModal: HTMLElement | null = null;
let tpBody: HTMLElement | null = null;
let tpTitle: HTMLElement | null = null;
let tpOpenBtn: HTMLAnchorElement | null = null;

function ensureTweetPopup(): void {
  if (tpOverlay) return;
  tpOverlay = document.createElement('div');
  tpOverlay.className = 'omx-tweet-popup';
  tpOverlay.hidden = true;
  tpModal = document.createElement('div');
  tpModal.className = 'omx-tp-modal';
  const head = document.createElement('div');
  head.className = 'omx-tp-head';
  tpTitle = document.createElement('div');
  tpTitle.className = 'omx-tp-title';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'omx-tp-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', t('settings.popup.close'));
  closeBtn.addEventListener('click', () => closeTweetPopup());
  head.append(tpTitle, closeBtn);
  tpBody = document.createElement('div');
  tpBody.className = 'omx-tp-body';
  const foot = document.createElement('div');
  foot.className = 'omx-tp-foot';
  tpOpenBtn = document.createElement('a');
  tpOpenBtn.className = 'omx-tp-open';
  tpOpenBtn.textContent = t('settings.popup.openOriginal');
  tpOpenBtn.target = '_blank';
  tpOpenBtn.rel = 'noopener';
  const closeBtn2 = document.createElement('button');
  closeBtn2.type = 'button';
  closeBtn2.className = 'omx-tp-open';
  closeBtn2.dataset.variant = 'ghost';
  closeBtn2.textContent = t('settings.popup.close');
  closeBtn2.addEventListener('click', () => closeTweetPopup());
  foot.append(tpOpenBtn, closeBtn2);
  tpModal.append(head, tpBody, foot);
  tpOverlay.appendChild(tpModal);
  tpOverlay.addEventListener('click', (event) => {
    if (event.target === tpOverlay) closeTweetPopup();
  });
  // Links inside the popup open with the browser's default
  // behaviour. The clone lives outside X's React root, so X's
  // delegated SPA click handling cannot route these clicks — and
  // if a page-level handler does intercept them it can only
  // preventDefault into a dead end. Shield anchor clicks from
  // every other handler (stopPropagation in the capture phase)
  // but never preventDefault: author/handle/time/mention/hashtag/
  // external links and the comment rows then navigate natively,
  // honouring each anchor's own target. Quoted-post and X Article
  // cards are not anchors at all in X's DOM (React wires their
  // clicks), so cloned cards carry data-omx-quote-url /
  // data-omx-article-url (see markQuotedCard / markArticleCards)
  // and a click on one navigates the same way X would: same tab,
  // new tab on Cmd/Ctrl. Article marking takes precedence when an
  // article card sits inside a quoted-post container.
  tpOverlay.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('a[href]')) {
        event.stopPropagation();
        return;
      }
      const articleCard = target.closest<HTMLElement>('[data-omx-article-url]');
      const card = articleCard || target.closest<HTMLElement>('[data-omx-quote-url]');
      if (!card) return;
      // Media keeps the lightbox / native player, buttons stay inert.
      if (target.closest('button, video, img, [role="group"]')) return;
      const url = articleCard ? card.dataset.omxArticleUrl : card.dataset.omxQuoteUrl;
      if (!url) return;
      event.preventDefault();
      event.stopPropagation();
      const link = document.createElement('a');
      link.href = url;
      if (event.metaKey || event.ctrlKey) {
        link.target = '_blank';
        link.rel = 'noopener';
      }
      document.body.appendChild(link);
      link.click();
      link.remove();
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!tpOverlay || tpOverlay.hidden) return;
      if (event.key !== 'Escape') return;
      // If the lightbox is open above the popup, Esc belongs to it.
      if (document.querySelector('.omx-lightbox:not([hidden])')) return;
      closeTweetPopup();
    },
    true,
  );
  document.body.appendChild(tpOverlay);
}

function openTweetPopup(article: Element): void {
  ensureTweetPopup();
  if (!tpOverlay || !tpBody || !tpTitle || !tpOpenBtn) return;
  const id = tweetIdOf(article);
  const handle = handleOf(article);
  const link = statusLinkOf(article);
  const statusUrl = link?.href || (id ? `https://x.com/${handle}/status/${id}` : 'https://x.com/home');
  // Static title: the cloned tweet below already shows the author,
  // handle and time, so repeating them in the header showed the time
  // twice. The header is just the popup's title now.
  tpTitle.textContent = t('settings.popup.title');
  tpOpenBtn.href = statusUrl;
  // Glass tint: reuse X's own theme background colour. 0.92 let
  // the original post ghost through behind the clone (live
  // 2026-12-14), so light themes go 0.99 / dark 0.97 — a hint of
  // glass, no readable bleed-through. The foot bar gets the solid
  // colour via --omx-tp-bg so image captions never show through
  // it. Without backdrop-filter support, fall back to solid.
  try {
    const cs = getComputedStyle(document.body);
    const m = (cs.backgroundColor || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m && tpModal) {
      const glass =
        typeof CSS !== 'undefined' && CSS.supports && CSS.supports('backdrop-filter', 'blur(10px)');
      const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
      const alpha = glass ? (lum > 0.4 ? 0.99 : 0.97) : 1;
      tpModal.style.backgroundColor = `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})`;
      tpModal.style.setProperty('--omx-tp-bg', `rgb(${m[1]}, ${m[2]}, ${m[3]})`);
      tpModal.style.color = cs.color || '';
    }
  } catch {
    /* ignore */
  }
  tpBody.replaceChildren();
  // Auto-expand "Show more": a long tweet's full text only exists
  // after React re-renders the original article, so click the
  // "显示更多" button in the timeline copy first, then clone once
  // the expanded text is in the DOM. If there is no such button,
  // clone immediately.
  const show = (): void => {
    if (!tpBody || !tpOverlay) return;
    const clone = cloneArticleIntoPopup(article, tpBody, statusUrl);
    attachComments(article, tpBody, clone, statusUrl);
    tpOverlay.hidden = false;
    // tpBody is reused across popups; without this the new popup
    // opens at the previous popup's scroll position with the
    // author/body offscreen (live 2026-12-15, 5/7 popups).
    tpBody.scrollTop = 0;
  };
  // Auto-expand clicks X's own control before cloning (default on
  // since 0.9.36; saved opt-out respected — the TweetDetail full
  // text swap in applyFocalContent still fills the popup).
  if (getSettings().popup.autoExpandShowMore && expandShowMore(article)) {
    window.setTimeout(show, 120);
  } else {
    show();
  }
}

// Comments (API): fetch the tweet's replies via TweetDetail and
// render them below the cloned tweet. Fetched only when the popup
// opens; page 1 is cached per tweet id. Any failure degrades to the
// footer "Open in X" link (the note says so); nothing is retried
// aggressively.
function attachComments(
  article: Element,
  body: HTMLElement,
  clone: Element,
  statusUrl: string,
): void {
  const id = tweetIdOf(article);
  const comments = document.createElement('div');
  comments.className = 'omx-tp-comments';
  const title = document.createElement('div');
  title.className = 'omx-tp-comments-title';
  title.textContent = t('settings.popup.comments');
  comments.appendChild(title);
  const list = document.createElement('div');
  list.className = 'omx-tp-comments-list';
  comments.appendChild(list);
  const note = document.createElement('div');
  note.className = 'omx-tp-comments-note';
  comments.appendChild(note);
  body.appendChild(comments);

  // Failure is shown as an error with retry + open-in-X, never as
  // "no replies": fetchTweetReplies only resolves for a validated
  // page (a genuinely empty one included) and never caches
  // failures, so retrying here re-runs discovery + request.
  const showError = (retry: (() => void) | null): void => {
    note.textContent = t('settings.popup.commentsError');
    if (!note.isConnected) comments.appendChild(note);
    comments.querySelector('.omx-tp-comments-retry')?.remove();
    comments.querySelector('.omx-tp-comments-open')?.remove();
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'omx-tp-comments-more omx-tp-comments-retry';
    retryBtn.textContent = t('settings.popup.commentsRetry');
    retryBtn.hidden = !retry;
    retryBtn.addEventListener('click', () => {
      retryBtn.remove();
      comments.querySelector('.omx-tp-comments-open')?.remove();
      retry?.();
    });
    const openLink = document.createElement('a');
    openLink.className = 'omx-tp-comments-more omx-tp-comments-open';
    openLink.href = statusUrl;
    openLink.target = '_blank';
    openLink.rel = 'noopener';
    openLink.textContent = t('settings.popup.openOriginal');
    comments.append(retryBtn, openLink);
  };

  if (!id) {
    showError(null);
    return;
  }
  let cursor: string | null = null;
  let loading = false;
  const shownIds = new Set<string>();
  const renderPage = (replies: ReplyTweet[]): number => {
    let added = 0;
    for (const reply of replies) {
      if (shownIds.has(reply.id)) continue;
      shownIds.add(reply.id);
      list.appendChild(renderReply(reply));
      added++;
    }
    return added;
  };
  // Hide load-more when the cursor is exhausted/repeating, a page
  // added nothing new, or every direct reply is already shown.
  const syncLoadMore = (added: number, prevCursor: string | null): void => {
    // Not reply-count based: focalReplyCount can be 0/stale while a
    // live cursor still has pages (comprehensive fixture, live
    // 2026-12-15). Cursor exhaustion / repeat / empty page only.
    const done = !cursor || cursor === prevCursor || added === 0;
    if (done) loadMoreBtn.remove();
    else if (!loadMoreBtn.isConnected) comments.appendChild(loadMoreBtn);
  };
  const loadMoreBtn = document.createElement('button');
  loadMoreBtn.type = 'button';
  loadMoreBtn.className = 'omx-tp-comments-more';
  loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
  const loadMore = (): void => {
    if (loading || !cursor) return;
    loading = true;
    loadMoreBtn.disabled = true;
    loadMoreBtn.textContent = t('settings.popup.commentsLoading');
    const prevCursor = cursor;
    fetchTweetReplies(id, cursor)
      .then((page) => {
        loading = false;
        cursor = page.nextCursor;
        const added = renderPage(page.replies);
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
        syncLoadMore(added, prevCursor);
      })
      .catch(() => {
        loading = false;
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
        if (!loadMoreBtn.isConnected) comments.appendChild(loadMoreBtn);
        // The note was removed after page 1 loaded; showError
        // re-attaches it so the failure is actually visible.
        showError(loadMore);
      });
  };
  loadMoreBtn.addEventListener('click', loadMore);

  const loadFirst = (): void => {
    note.textContent = t('settings.popup.commentsLoading');
    if (!note.isConnected) comments.appendChild(note);
    fetchTweetReplies(id)
      .then((page) => {
        // Scope to this popup's clone: if the user already opened
        // another post, this late response must not retarget its cards.
        updatePendingCardUrls(clone, page.quotedPermalink);
        applyFocalContent(clone, page.focalText, page.focalVideoUrl);
        note.remove();
        cursor = page.nextCursor;
        if (page.replies.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'omx-tp-comments-note omx-tp-comments-empty';
          empty.textContent = t('settings.popup.commentsEmpty');
          comments.appendChild(empty);
          return;
        }
        const added = renderPage(page.replies);
        syncLoadMore(added, null);
      })
      .catch(() => {
        clearRepliesCache(id);
        showError(loadFirst);
      });
  };
  loadFirst();
}

// Render one reply as a link to its status page (opens in a new
// tab). All user text goes through textContent, never innerHTML.
function renderReply(reply: ReplyTweet): HTMLElement {
  const link = document.createElement('a');
  link.className = 'omx-tp-comment';
  if (reply.depth > 0) {
    link.dataset.depth = String(reply.depth);
    link.style.marginLeft = `${Math.min(reply.depth, 4) * 28}px`;
  }
  link.href = `https://x.com/${reply.author}/status/${reply.id}`;
  link.target = '_blank';
  link.rel = 'noopener';
  if (reply.avatarUrl) {
    const avatar = document.createElement('img');
    avatar.className = 'omx-tp-comment-avatar';
    avatar.src = reply.avatarUrl;
    avatar.alt = '';
    avatar.loading = 'lazy';
    link.appendChild(avatar);
  }
  const main = document.createElement('div');
  main.className = 'omx-tp-comment-main';
  const head = document.createElement('div');
  head.className = 'omx-tp-comment-head';
  const name = document.createElement('span');
  name.className = 'omx-tp-comment-name';
  name.textContent = reply.authorName || reply.author;
  head.appendChild(name);
  const handle = document.createElement('span');
  handle.className = 'omx-tp-comment-handle';
  handle.textContent = reply.author ? `@${reply.author}` : '';
  head.appendChild(handle);
  if (reply.createdAtMs) {
    const time = document.createElement('span');
    time.className = 'omx-tp-comment-time';
    time.textContent = formatRelativeTime(reply.createdAtMs);
    head.appendChild(time);
  }
  main.appendChild(head);
  const text = document.createElement('div');
  text.className = 'omx-tp-comment-text';
  text.textContent = reply.text;
  main.appendChild(text);
  const counts: Array<[string, number | undefined]> = [
    [t('settings.popup.commentsCountReplies'), reply.replies],
    [t('settings.popup.commentsCountRetweets'), reply.retweets],
    [t('settings.popup.commentsCountLikes'), reply.likes],
  ];
  const meta = document.createElement('div');
  meta.className = 'omx-tp-comment-meta';
  for (const [label, value] of counts) {
    if (typeof value !== 'number') continue;
    const span = document.createElement('span');
    span.textContent = `${label} ${formatCount(value)}`;
    meta.appendChild(span);
  }
  if (meta.childElementCount > 0) main.appendChild(meta);
  link.appendChild(main);
  return link;
}

function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}


// Popup media caps: the clone inherits timeline frames sized for
// the widened centre column, so at 66.7vw a 679px-natural photo
// rendered 852px (upscaled, filling the first screen, live
// 2026-12-15). Tag each frame with its image's natural width; CSS
// caps frame width at min(100%, natural, 680px) and height 52vh.
function prepareCloneMedia(clone: Element): void {
  clone.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    if (!/pbs\.twimg\.com\/(media|card_img|amplify_video_thumb|ext_tw_video_thumb)\//.test(img.src)) return;
    const natural = img.naturalWidth;
    if (natural > 0) {
      // Tag every ancestor: mediaFrames may (re)tag the frame only
      // after cloning, and CSS vars inherit downward, so the frame
      // must carry the value itself whenever it gets its class.
      let node: HTMLElement | null = img;
      while (node && node !== clone) {
        node.style.setProperty('--omx-natural-w', `${natural}px`);
        node = node.parentElement;
      }
    }
  });
  // Cloned <video> carries a dead blob: MSE source. Drop it (poster
  // shows), enable native controls; applyFocalContent swaps in the
  // direct mp4 once TweetDetail answers.
  clone.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
    video.removeAttribute('autoplay');
    video.controls = true;
    video.preload = 'metadata';
    if ((video.src || '').startsWith('blob:')) video.removeAttribute('src');
    video.querySelectorAll('source').forEach((src) => {
      if ((src.src || '').startsWith('blob:')) src.remove();
    });
    // X's cloned overlay layers cover the video + native controls
    // (CSS makes them click-through); a click on the video body
    // itself toggles playback, clicks on the controls bar are left
    // to the native controls.
    // Overlay branches (poster img, play badge) can sit outside the
    // tagged frame, beyond the CSS :has(video) rule: walk the media
    // container and make everything except the video + its
    // ancestors click-through.
    const frame = video.closest('.omx-media-frame, .omx-media-shell');
    const container = frame?.parentElement ?? frame;
    if (container) {
      container.querySelectorAll<HTMLElement>('*').forEach((el) => {
        if (el === video || el.contains(video)) return;
        el.style.pointerEvents = 'none';
      });
    }
    video.addEventListener('click', (event) => {
      const rect = video.getBoundingClientRect();
      if (event.clientY > rect.bottom - 44) return;
      event.preventDefault();
      event.stopPropagation();
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    });
  });
}

// Full focal text + playable video from TweetDetail. Long posts
// clone truncated with a dead 显示更多 (React never wires the
// clone); when the API full text is longer, swap it in and remove
// the control. Plain-text swap loses entity links, so only when
// the clone is actually truncated (show-more present or shorter).
function applyFocalContent(
  clone: Element,
  focalText: string | null,
  focalVideoUrl: string | null,
): void {
  if (focalVideoUrl) {
    const video = clone.querySelector<HTMLVideoElement>('video');
    if (video && !video.src) {
      video.src = focalVideoUrl;
      video.controls = true;
      video.preload = 'metadata';
    }
  }
  if (!focalText) return;
  const textEl = clone.querySelector(POST_TEXT_SELECTOR);
  if (!textEl) return;
  const showMore = findShowMoreControl(clone);
  const current = (textEl.textContent || '').trim();
  if (!showMore && focalText.trim().length <= current.length) return;
  textEl.textContent = focalText;
  showMore?.remove();
}

function findShowMoreControl(root: Element): HTMLElement | null {
  for (const el of root.querySelectorAll('*')) {
    if (el.children.length !== 0) continue;
    const text = (el.textContent || '').trim();
    if (!SHOW_MORE_LABELS.includes(text)) continue;
    const btn = el.closest<HTMLElement>('button, [role="button"]');
    if (!btn) continue;
    // A quoted post's control belongs to the quote, not the focal.
    const art = btn.closest(ARTICLE_SELECTOR);
    if (art && art !== root) continue;
    return btn;
  }
  return null;
}

// Until full text arrives (or if the fetch fails), the cloned
// 显示更多 must not be dead: clicking opens the original post.
function wireCloneShowMore(clone: Element, statusUrl: string): void {
  const btn = findShowMoreControl(clone);
  if (!btn) return;
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    window.open(statusUrl, '_blank', 'noopener');
  });
}

// Clone the article into the popup body. Cloned buttons are inert
// (React never wires them up outside its root), so the action bar is
// made non-interactive via CSS.
function cloneArticleIntoPopup(article: Element, body: HTMLElement, statusUrl: string): Element {
  const clone = article.cloneNode(true) as Element;
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  // Our own inline buttons are dead weight in the clone.
  clone.querySelectorAll('[data-omx-skip-capture]').forEach((el) => el.remove());
  const mainId = tweetIdOf(article);
  markArticleCards(article, clone, mainId, statusUrl);
  markQuotedCard(clone, mainId, statusUrl);
  prepareCloneMedia(clone);
  wireCloneShowMore(clone, statusUrl);
  body.replaceChildren(clone);
  return clone;
}

// X Article cards have no <a href> and no click handler of their
// own: native navigation is wired by React on an ancestor (the
// div[role="link"] quote container for a quoted article, the post
// container for a standalone article post), so the popup clone's
// card is dead. The native target is a status permalink — opening
// it renders the article reader; there is no /i/article/<id> URL
// in the DOM. Detect cards by their cover markers (testid first,
// then localized aria-labels) and tag the clickable region with
// data-omx-article-url for the overlay click handler.
const ARTICLE_LABELS = [
  '文章', 'Article', '記事', '기사', 'Artículo', 'Artigo', 'Artikel',
  'Articolo', 'Статья', 'مقال', 'Makale', 'लेख',
];
const ARTICLE_COVER_LABELS = [
  '文章封面图片', '文章封面圖片', 'Article cover image',
  '記事のカバー画像', '기사 표지 이미지',
  'Imagen de portada del artículo', 'Imagem de capa do artigo',
  "Image de couverture de l’article", 'Artikel-Titelbild',
  "Immagine di copertina dell’articolo", 'Обложка статьи',
  'صورة غلاف المقال', 'Makale kapak resmi', 'लेख कवर छवि',
];
const ARTICLE_CARD_MARKER_SELECTOR = [
  '[data-testid="article-cover-image"]',
  ...ARTICLE_LABELS.map((label) => `[role="img"][aria-label="${label}"]`),
  ...ARTICLE_COVER_LABELS.map((label) => `[aria-label="${label}"]`),
  // Grid/new-DOM variants (verified missing live 2026-12-12: an
  // article card in the popup got no marking at all). Broader
  // hooks: any article-ish testid, aria-labels mentioning the
  // article/cover, cover <img> alt text, and article links.
  // markArticleCards filters out markers that contain the action
  // bar or main text, so a broad match on a post-level container
  // cannot tag the whole post.
  '[data-testid*="article" i]',
  '[aria-label*="文章"]',
  '[aria-label*="article" i]',
  'img[alt*="文章"]',
  'img[alt*="article" i]',
  'a[href*="/i/article/"]',
].join(', ');

// Exact article-label leaves ("文章" / "Article" badge on the card)
// are markers too — in the grid DOM the badge may be a plain text
// leaf with no aria/testid hook at all.
function articleLabelLeaves(root: Element): Element[] {
  const bodyTexts = Array.from(root.querySelectorAll(POST_TEXT_SELECTOR));
  const mainBody = bodyTexts[0] ?? null;
  const out: Element[] = [];
  for (const el of root.querySelectorAll('span, div')) {
    if (el.children.length !== 0) continue;
    if (mainBody && mainBody.contains(el)) continue;
    const text = (el.textContent || '').trim();
    if (ARTICLE_LABELS.includes(text) || ARTICLE_COVER_LABELS.includes(text)) out.push(el);
  }
  return out;
}

function articleMarkersOf(root: Element): Element[] {
  const found = [
    ...Array.from(root.querySelectorAll(ARTICLE_CARD_MARKER_SELECTOR)),
    ...articleLabelLeaves(root),
  ];
  // Drop markers that are clearly post-level containers and
  // markers nested inside another marker (keep the outermost).
  return found.filter((marker, index) => {
    if (marker === root) return false;
    if (containsActionBar(marker)) return false;
    if (marker.closest('[role="group"]')) return false;
    return !found.some((other, otherIndex) => otherIndex !== index && other.contains(marker));
  });
}

function containsActionBar(node: Element): boolean {
  return !!node.querySelector(
    '.x-engagement-button, [data-testid="reply"], [data-testid="like"], [data-testid="retweet"]',
  );
}

// Highest block around an article cover marker that is still just
// the card: climb until the next ancestor would also contain the
// post header (author/time) or the action bar.
function articleCardContainer(marker: Element, clone: Element): Element {
  let card: Element = marker;
  let node = marker.parentElement;
  while (node && node !== clone) {
    if (containsActionBar(node)) break;
    if (node.querySelector('[data-testid="User-Name"], time')) break;
    card = node;
    node = node.parentElement;
  }
  return card;
}

function statusUrlFromString(value: string, mainId: string): string | null {
  const match = value.match(
    /(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]+)\/status\/(\d+)(?:[/?#]|$)/,
  );
  if (!match || match[2] === mainId) return null;
  if (value.includes(`/status/${match[2]}/analytics`)) return null;
  return `https://x.com/${match[1]}/status/${match[2]}`;
}

// Bounded search of a React props/fiber object graph for a status
// permalink string (e.g. a link prop { pathname: '/bob/status/2' }).
// Link-ish keys are searched first; fiber plumbing that would walk
// the whole tree (return/child/sibling/alternate/stateNode) and DOM
// nodes are skipped. Cycles and runaway graphs are capped.
function findStatusUrlInReactValue(root: unknown, mainId: string): string | null {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];
  const seen = new WeakSet<object>();
  let visited = 0;
  while (stack.length > 0 && visited < 4000) {
    const { value, depth } = stack.pop() as { value: unknown; depth: number };
    if (typeof value === 'string') {
      const url = statusUrlFromString(value, mainId);
      if (url) return url;
      continue;
    }
    if (!value || typeof value !== 'object' || depth > 9) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    visited++;
    if ((value as { nodeType?: unknown }).nodeType !== undefined) continue;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }
    const skip = new Set([
      'return', 'child', 'sibling', 'alternate', 'stateNode', '_owner', 'ref',
    ]);
    const score = (key: string): number => {
      if (/link|href|pathname|permalink|status|^to$|url/i.test(key)) return 0;
      if (/memoizedProps|pendingProps|props/.test(key)) return 1;
      if (key === 'children') return 2;
      return 3;
    };
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key, v]) => !skip.has(key) && typeof v !== 'function')
      .sort((a, b) => score(a[0]) - score(b[0]));
    for (let i = entries.length - 1; i >= 0; i--) {
      stack.push({ value: entries[i][1], depth: depth + 1 });
    }
  }
  return null;
}

// Read the quoted permalink out of React's expando props/fiber on
// the ORIGINAL quote container (the clone has no expandos). The
// userscript runs in an isolated world, so page-set expandos may
// not be visible on our element wrappers; also try the page-world
// counterpart element via unsafeWindow. Every step is guarded —
// any failure just falls through to the TweetDetail fallback.
function reactStatusUrlFromElement(
  start: Element | null,
  boundary: Element | null,
  mainId: string,
): string | null {
  let node: Element | null = start;
  while (node) {
    try {
      for (const key of Object.keys(node)) {
        if (!/^__react(Props|Fiber|Container)\$/.test(key)) continue;
        const url = findStatusUrlInReactValue(
          (node as unknown as Record<string, unknown>)[key],
          mainId,
        );
        if (url) return url;
      }
    } catch {
      /* isolated-world access can throw; fall through */
    }
    if (node === boundary) break;
    node = node.parentElement;
  }
  return null;
}

function pageArticleCounterpart(article: Element, mainId: string): Element | null {
  try {
    if (typeof unsafeWindow === 'undefined') return null;
    const pageDoc = unsafeWindow.document;
    if (!pageDoc || pageDoc === document) return null;
    const matches = Array.from(pageDoc.querySelectorAll(ARTICLE_SELECTOR)).filter(
      (el) => tweetIdOf(el) === mainId,
    );
    if (matches.length === 1) return matches[0];
    const localMatches = Array.from(document.querySelectorAll(ARTICLE_SELECTOR)).filter(
      (el) => tweetIdOf(el) === mainId,
    );
    const index = localMatches.indexOf(article);
    return index >= 0 ? matches[index] ?? null : null;
  } catch {
    return null;
  }
}

function quotedUrlFromReact(
  originalArticle: Element,
  originalMarker: Element | null,
  markerIndex: number,
  mainId: string,
): string | null {
  const direct = reactStatusUrlFromElement(originalMarker, originalArticle, mainId);
  if (direct) return direct;
  const pageArticle = pageArticleCounterpart(originalArticle, mainId);
  if (!pageArticle) return null;
  const pageMarker =
    articleMarkersOf(pageArticle)[markerIndex] ?? null;
  return reactStatusUrlFromElement(pageMarker, pageArticle, mainId);
}

function markArticleCards(
  original: Element,
  clone: Element,
  mainId: string,
  statusUrl: string,
): void {
  const cloneMarkers = articleMarkersOf(clone);
  if (cloneMarkers.length === 0) return;
  const originalMarkers = articleMarkersOf(original);
  const quotedCard = findQuotedCard(clone);
  const texts = clone.querySelectorAll(POST_TEXT_SELECTOR);
  const mainText = texts[0] ?? null;
  const handled = new Set<Element>();

  cloneMarkers.forEach((marker, index) => {
    const roleLink = marker.closest('[role="link"]');
    const roleLinkInClone =
      roleLink && roleLink !== clone && clone.contains(roleLink) ? roleLink : null;
    const inQuotedCard = !!quotedCard?.contains(marker);
    // A role=link wrapper around the card that does not contain the
    // main text (or that carries its own author/time header) is the
    // quote container; a standalone article card has neither.
    const roleLinkLooksQuoted =
      !!roleLinkInClone &&
      ((!!mainText && !roleLinkInClone.contains(mainText)) ||
        !!roleLinkInClone.querySelector('[data-testid="User-Name"], time'));
    const isQuoted = inQuotedCard || roleLinkLooksQuoted;

    let card: Element;
    if (inQuotedCard && quotedCard) card = quotedCard;
    else if (isQuoted && roleLinkInClone) card = roleLinkInClone;
    else card = articleCardContainer(marker, clone);
    if (card === clone || handled.has(card)) return;
    handled.add(card);

    // Resolution order: standalone -> own permalink. Quoted ->
    // React props/fiber on the original container, then the
    // TweetDetail response (updatePendingCardUrls, once comments
    // load), with the outer permalink as the last-resort target so
    // the click is never dead while pending.
    let url = statusUrl;
    let pending = false;
    if (isQuoted) {
      const fromReact = quotedUrlFromReact(
        original,
        originalMarkers[index] ?? null,
        index,
        mainId,
      );
      if (fromReact) url = fromReact;
      else pending = true;
    }
    card.setAttribute('data-omx-article-url', url);
    if (pending) card.setAttribute('data-omx-article-pending', '1');
    if (isQuoted) {
      // Unify with quote-card handling: the whole quote region
      // navigates to the same target, article marking wins clicks.
      card.setAttribute('data-omx-quote-url', url);
      if (pending) card.setAttribute('data-omx-quote-pending', '1');
    }
  });
}

// Once TweetDetail answers, replace pending card targets (outer
// permalink placeholders) with the real quoted permalink.
function updatePendingCardUrls(clone: Element, quotedPermalink: string | null): void {
  if (!quotedPermalink) return;
  clone
    .querySelectorAll('[data-omx-article-pending], [data-omx-quote-pending]')
    .forEach((el) => {
      if (el.hasAttribute('data-omx-article-url')) {
        el.setAttribute('data-omx-article-url', quotedPermalink);
      }
      if (el.hasAttribute('data-omx-quote-url')) {
        el.setAttribute('data-omx-quote-url', quotedPermalink);
      }
      el.removeAttribute('data-omx-article-pending');
      el.removeAttribute('data-omx-quote-pending');
    });
}

// The quoted-post card inside a post is a plain clickable block in
// X's DOM — React's delegated handler does the navigation, and the
// popup clone sits outside React's root, so the cloned card is
// dead. Tag the card with the quoted post's URL; the overlay click
// handler above turns a click on it into a default navigation.
// The card is the nested post element when there is one, else the
// highest block around the second body-text element (the quoted
// text) that contains neither the main text nor the action bar —
// the same shape hasQuote() in features/filter.ts relies on.
function findQuotedCard(clone: Element): Element | null {
  const nested = clone.querySelector(ARTICLE_SELECTOR);
  if (nested && nested !== clone) return nested;
  const texts = clone.querySelectorAll(POST_TEXT_SELECTOR);
  const mainText = texts[0] ?? null;
  const quotedText = texts.length > 1 ? texts[1] : null;
  if (!quotedText) return null;
  const roleLink = quotedText.closest('[role="link"]');
  if (
    roleLink &&
    roleLink !== clone &&
    clone.contains(roleLink) &&
    !(mainText && roleLink.contains(mainText)) &&
    !containsActionBar(roleLink)
  ) {
    return roleLink;
  }
  let card: Element | null = null;
  let node = quotedText.parentElement;
  while (node && node !== clone) {
    if (mainText && node.contains(mainText)) break;
    if (containsActionBar(node)) break;
    card = node;
    node = node.parentElement;
  }
  return card;
}

function markQuotedCard(clone: Element, mainId: string, statusUrl: string): void {
  const card = findQuotedCard(clone);
  if (!card || card === clone) return;
  // Article marking already unified this region (quoted article).
  if (card.hasAttribute('data-omx-article-url')) return;
  // Prefer a status link inside the card itself; a status link
  // embedded in the main text must not become the card's target.
  const scopes: Element[] = [card, clone];
  for (const scope of scopes) {
    for (const link of scope.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')) {
      const url = statusUrlFromString(link.href, mainId);
      if (!url) continue;
      card.setAttribute('data-omx-quote-url', url);
      return;
    }
  }
  // No quoted anchor in the DOM (quoted article / new-DOM quote):
  // mark pending with the outer permalink as placeholder; the
  // TweetDetail response replaces it once comments load.
  card.setAttribute('data-omx-quote-url', statusUrl);
  card.setAttribute('data-omx-quote-pending', '1');
}

// Find X's "显示更多" / "Show more" control inside the article and
// click it. The full text is not in the DOM until React re-renders
// after the click, so callers must wait a tick before cloning.
// Returns true when a control was clicked.
const SHOW_MORE_LABELS = ['显示更多', '顯示更多', 'Show more', 'もっと見る', '더 보기'];

function expandShowMore(article: Element): boolean {
  const all = article.querySelectorAll('*');
  for (const el of all) {
    // Leaf element whose whole text is exactly the label: the
    // innermost span, not a parent that merely contains it. In the
    // new DOM the label sits inside a <button>; click the button
    // (React listens there), falling back to the leaf itself.
    if (el.children.length !== 0) continue;
    // Only a real control: body text that happens to read
    // 显示更多 must not be clicked (it navigates away), and a
    // quoted post's control belongs to the quote.
    const btn0 = el.closest<HTMLElement>('button, [role="button"]');
    if (!btn0) continue;
    if (el.closest(ARTICLE_SELECTOR) !== article) continue;
    const text = (el.textContent || '').trim();
    if (SHOW_MORE_LABELS.includes(text)) {
      try {
        const btn = el.closest<HTMLElement>('button, [role="button"]');
        (btn || (el as HTMLElement)).click();
        return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}

function closeTweetPopup(): void {
  if (tpOverlay) tpOverlay.hidden = true;
  if (tpBody) {
    tpBody.replaceChildren();
    tpBody.scrollTop = 0;
  }
}

export function startTweetPopup(): void {
  document.addEventListener(
    'click',
    (event) => {
      const settings = getSettings();
      if (!settings.popup?.enabled) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      // Already handled (e.g. lightbox claimed a media click).
      if (event.defaultPrevented) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.omx-tweet-popup')) return;
      // Video player / poster / play button keeps native behaviour.
      if (isVideoTarget(target)) return;
      // Both DOM generations: old article[data-testid="tweet"] and
      // new div[role="article"] wrapping article[role="none"] (flex
      // and grid shells alike — post-level structure is the same).
      const article = target.closest(ARTICLE_SELECTOR);
      if (!article) return;
      // Already viewing this tweet's detail page: no need for a popup.
      const current = location.pathname.match(/\/status\/(\d+)/)?.[1];
      if (current && tweetIdOf(article) === current) return;
      // Exclusions: media (lightbox / native player), the action
      // bar, links (author, time, mentions, cards) and buttons
      // keep their native behaviour; only the post body opens the
      // popup.
      if (target.closest('[data-testid="tweetPhoto"]')) return;
      // Media frames/shells: the click target is often an overlay
      // or aspect-shell element, not the <img> itself, so checking
      // only closest('img') let media clicks fall through to the
      // popup while the lightbox also opened (2026-12-12). But a
      // frame tag can also sit on a container that wraps the whole
      // post (article-cover climb), so only exclude when the frame
      // holds no body text and the click is not on body text.
      const mediaFrame = target.closest('.omx-media-frame, .omx-media-shell');
      if (
        mediaFrame &&
        !target.closest(POST_TEXT_SELECTOR) &&
        !mediaFrame.querySelector(POST_TEXT_SELECTOR)
      ) {
        return;
      }
      const img = target.closest('img');
      if (img && isPostImage(img)) return;
      if (img && /pbs\.twimg\.com\/(media|card_img|amplify_video_thumb)\//.test(img.src)) return;
      if (target.closest('video')) return;
      if (target.closest('[role="group"]')) return;
      if (target.closest('a')) return;
      if (target.closest('button')) return;
      // Quote/article cards and other interactive roles keep
      // native behaviour; drag-selecting text must not pop up.
      if (target.closest('[role="link"], [role="button"]')) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim()) return;
      if (target.closest('[data-omx-skip-capture]')) return;
      event.preventDefault();
      event.stopPropagation();
      openTweetPopup(article);
    },
    true,
  );
}
