import { getSettings, onSettingsChange } from '../core/config';
import { t } from '../core/i18n';
import { formatRelativeTime } from '../core/utils';
import { ARTICLE_SELECTOR, POST_TEXT_SELECTOR, carouselArrowsOf, handleOf, isPostImage, isVideoTarget, scrollCarousel, statusLinkOf, tweetIdOf } from '../core/dom';
import {
  clearRepliesCache,
  fetchTweetReplies,
  type ReplyTweet,
} from '../features/tweetReplies';

// Minimal tweet popup (MVP): click a tweet's body to view the tweet
// in place, without navigating away. The main tweet is cloned from
// the timeline DOM (no API call); replies are fetched on demand via
// X's internal GraphQL TweetDetail API and rendered by the script
// (see src/features/tweetReplies.ts). Cloned buttons are inert
// (React never wires them up outside its root), so clone controls
// are rewired by forwarding clicks to the original post's controls
// where that is safe (translate toggle, like/bookmark/follow/poll
// re-sync or re-clone afterwards; menu-opening controls forward and
// close the popup so X's menu is not trapped under the overlay;
// reply opens the original in a new tab). Anything that cannot be
// forwarded is degraded (data-omx-dead: no tab stop, default
// cursor, dimmed) instead of looking clickable. Long tweets are
// auto-expanded ("显示更多") before cloning so the popup shows the
// full text — except translated posts, whose translated text must
// not be overwritten by the original-language full_text.
// (v0.9.9 tried showing replies in a same-origin iframe, but X
// refuses to be framed — the frame only renders Chrome's "refused
// to connect" page — so the iframe was removed in v0.9.10.)
let tpOverlay: HTMLElement | null = null;
let tpModal: HTMLElement | null = null;
let tpBody: HTMLElement | null = null;
let tpTitle: HTMLElement | null = null;
let tpOpenBtn: HTMLAnchorElement | null = null;
let tpCloseBtn: HTMLButtonElement | null = null;

// One open request's context. `gen` is bumped on every open/close
// so late timers and TweetDetail responses from a superseded
// request can never write into the current popup.
interface PopupCtx {
  gen: number;
  article: Element;
  id: string;
  statusUrl: string;
  clone: Element | null;
  focalText: string | null;
  focalVideoUrl: string | null;
  quotedPermalink: string | null;
  restoreFocus: Element | null;
  /** Bumped per reclone watch so a stale watch stops polling. */
  recloneWatch: number;
}
let openGen = 0;
let currentCtx: PopupCtx | null = null;
let pendingTimer: number | null = null;
// True while we synthetically click an original-post control on
// behalf of the clone; our own body-click handler must ignore it.
let forwardingClick = false;

function isCurrent(ctx: PopupCtx): boolean {
  return ctx.gen === openGen && currentCtx === ctx;
}

function clearPendingTimer(): void {
  if (pendingTimer !== null) {
    window.clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

// Registered once at init (startTweetPopup), NOT lazily in
// ensureTweetPopup: the first real click waits out the 250ms
// double-click window before openTweetPopup ever runs, and Esc
// during that window must already cancel the pending open and be
// swallowed. Registering at init also puts this handler ahead of
// the lightbox's lazily-registered keydown handler, so when the
// lightbox is open above the popup we reliably see it open, leave
// Esc to it, and only the lightbox closes (never both).
let popupKeydownInstalled = false;
function installPopupKeydown(): void {
  if (popupKeydownInstalled) return;
  popupKeydownInstalled = true;
  document.addEventListener(
    'keydown',
    (event) => {
      const popupOpen = !!tpOverlay && !tpOverlay.hidden;
      if (event.key === 'Escape') {
        // Esc during the dblclick/expand delay cancels the pending
        // open; Esc while open closes. Either way it is swallowed
        // so X (or a later-registered page handler) does not also
        // act on it — unless a layer above the popup owns Esc: the
        // lightbox, or our own overflow menu.
        if (!popupOpen && pendingTimer === null) return;
        if (document.querySelector('.omx-lightbox:not([hidden])')) return;
        if (document.querySelector('.omx-inline-menu')) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        closeTweetPopup();
        return;
      }
      if (event.key !== 'Tab' || !popupOpen || !tpModal) return;
      // Focus trap: keep Tab cycling inside the modal.
      const focusables = Array.from(
        tpModal.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), video[controls], [tabindex]',
        ),
      ).filter((el) => {
        if (el.tabIndex < 0 || el.hidden || el.closest('[hidden]')) return false;
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        } catch {
          /* keep it */
        }
        return true;
      });
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Element && tpModal.contains(active);
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        event.stopPropagation();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        event.stopPropagation();
        first.focus({ preventScroll: true });
      }
    },
    true,
  );
}

function ensureTweetPopup(): void {
  if (tpOverlay) return;
  tpOverlay = document.createElement('div');
  tpOverlay.className = 'omx-tweet-popup';
  tpOverlay.hidden = true;
  tpModal = document.createElement('div');
  tpModal.className = 'omx-tp-modal';
  tpModal.setAttribute('role', 'dialog');
  tpModal.setAttribute('aria-modal', 'true');
  tpModal.setAttribute('aria-labelledby', 'omx-tp-title');
  const head = document.createElement('div');
  head.className = 'omx-tp-head';
  tpTitle = document.createElement('div');
  tpTitle.className = 'omx-tp-title';
  tpTitle.id = 'omx-tp-title';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'omx-tp-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', t('settings.popup.close'));
  closeBtn.addEventListener('click', () => closeTweetPopup());
  tpCloseBtn = closeBtn;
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
  // Carousel arrows in the clone: page on pointerup, not click.
  // Real X (Camoucat, phaseW3 trace) delivered pointerdown+up on
  // the wired arrow but NO click event at all, so every click
  // handler (wired button + overlay capture) never ran and the
  // clone never paged, while manual scrollLeft assignment worked.
  // Suppress the click that follows in browsers that do fire it,
  // so one press pages exactly once; keyboard/synthetic clicks
  // (no preceding pointerup) still page via the click handler.
  let carouselPointerBtn: HTMLElement | null = null;
  let carouselPointerUntil = 0;
  tpOverlay.addEventListener(
    'pointerup',
    (event) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const arrowBtn = target.closest<HTMLElement>('button, [role="button"]');
      if (!arrowBtn) return;
      const root = arrowBtn.closest(ARTICLE_SELECTOR);
      const arrow = root
        ? carouselArrowsOf(root).find((a) => a.el === arrowBtn)
        : undefined;
      if (!root || !arrow) return;
      event.preventDefault();
      event.stopPropagation();
      carouselPointerBtn = arrowBtn;
      carouselPointerUntil = Date.now() + 700;
      scrollCarousel(root, arrow.dir);
    },
    true,
  );
  // Links inside the popup open with the browser's default
  // behaviour. The clone lives outside X's React root, so X's
  // delegated SPA click handling cannot route these clicks — and
  // if a page-level handler does intercept them it can only
  // preventDefault into a dead end. Shield anchor clicks from
  // every other handler (stopPropagation in the capture phase)
  // but never preventDefault. x.com links (author/handle/time/
  // mention/hashtag/views/comment rows) open in a new tab so the
  // timeline + popup survive; external links keep their own
  // target. Quoted-post and X Article cards are not anchors at
  // all in X's DOM (React wires their clicks), so cloned cards
  // carry data-omx-quote-url / data-omx-article-url (see
  // markQuotedCard / markArticleCards) and a click on one opens
  // the target in a new tab too. Article marking takes
  // precedence when an article card sits inside a quoted-post
  // container. Degraded (unforwardable) clone controls swallow
  // their click so they cannot trigger card navigation.
  tpOverlay.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // Click trailing a pointerup-paged carousel arrow: swallow
      // it so the carousel does not page twice.
      if (
        carouselPointerBtn &&
        Date.now() < carouselPointerUntil &&
        (target === carouselPointerBtn || carouselPointerBtn.contains(target))
      ) {
        carouselPointerBtn = null;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (target.closest('[data-omx-dead]')) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // Carousel arrows: page the clone here in capture too — the
      // wired button handler alone did not move the clone on real
      // X (phaseU: wired/pe-auto/hit, scrollLeft stayed 0).
      const arrowBtn = target.closest<HTMLElement>('button, [role="button"]');
      if (arrowBtn) {
        const root = arrowBtn.closest(ARTICLE_SELECTOR);
        const arrow = root
          ? carouselArrowsOf(root).find((a) => a.el === arrowBtn)
          : undefined;
        if (root && arrow) {
          event.preventDefault();
          event.stopPropagation();
          scrollCarousel(root, arrow.dir);
          return;
        }
      }
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (anchor) {
        event.stopPropagation();
        try {
          const host = new URL(anchor.href, location.href).hostname;
          if (/(^|\.)(x|twitter)\.com$/.test(host) && anchor.target !== '_blank') {
            anchor.target = '_blank';
            anchor.rel = 'noopener';
          }
        } catch {
          /* leave the anchor as-is */
        }
        return;
      }
      const articleCard = target.closest<HTMLElement>('[data-omx-article-url]');
      const card = articleCard || target.closest<HTMLElement>('[data-omx-quote-url]');
      if (!card) return;
      // Media keeps the lightbox / native player; wired/dead
      // buttons handle (or swallow) their own clicks.
      if (target.closest('button, video, img, [role="group"], [data-omx-wired]')) return;
      const url = articleCard ? card.dataset.omxArticleUrl : card.dataset.omxQuoteUrl;
      if (!url) return;
      event.preventDefault();
      event.stopPropagation();
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
    },
    true,
  );
  document.body.appendChild(tpOverlay);
}

function openTweetPopup(article: Element): void {
  // Master switch (and the popup's own switch) gate every open
  // path, including a pending click whose 250ms double-click
  // window straddles the user turning the script off.
  const settings = getSettings();
  if (!settings.enabled || !settings.popup?.enabled) return;
  ensureTweetPopup();
  if (!tpOverlay || !tpBody || !tpTitle || !tpOpenBtn) return;
  clearPendingTimer();
  const id = tweetIdOf(article);
  const handle = handleOf(article);
  const link = statusLinkOf(article);
  const statusUrl = link?.href || (id ? `https://x.com/${handle}/status/${id}` : 'https://x.com/home');
  const ctx: PopupCtx = {
    gen: ++openGen,
    article,
    id,
    statusUrl,
    clone: null,
    focalText: null,
    focalVideoUrl: null,
    quotedPermalink: null,
    restoreFocus:
      document.activeElement instanceof Element ? document.activeElement : null,
    recloneWatch: 0,
  };
  currentCtx = ctx;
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
  // clone immediately. The wait is cancellable: Esc or a newer
  // open bumps the generation and this show() becomes a no-op.
  const show = (): void => {
    pendingTimer = null;
    if (!tpBody || !tpOverlay || !isCurrent(ctx)) return;
    const clone = cloneArticleIntoPopup(ctx, tpBody);
    ctx.clone = clone;
    attachComments(ctx, tpBody);
    tpOverlay.hidden = false;
    // tpBody is reused across popups; without this the new popup
    // opens at the previous popup's scroll position with the
    // author/body offscreen (live 2026-12-15, 5/7 popups).
    tpBody.scrollTop = 0;
    tpCloseBtn?.focus({ preventScroll: true });
  };
  // Auto-expand clicks X's own control before cloning (default on
  // since 0.9.36; saved opt-out respected — the TweetDetail full
  // text swap in applyFocalContent still fills the popup).
  if (getSettings().popup.autoExpandShowMore && expandShowMore(article)) {
    pendingTimer = window.setTimeout(show, 120);
  } else {
    show();
  }
}

// Comments (API): fetch the tweet's replies via TweetDetail and
// render them below the cloned tweet. Fetched only when the popup
// opens; page 1 is cached per tweet id. Any failure degrades to the
// footer "Open in X" link (the note says so); nothing is retried
// aggressively.
function attachComments(ctx: PopupCtx, body: HTMLElement): void {
  const id = ctx.id;
  const statusUrl = ctx.statusUrl;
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
        if (!isCurrent(ctx)) return;
        loading = false;
        cursor = page.nextCursor;
        const added = renderPage(page.replies);
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
        syncLoadMore(added, prevCursor);
      })
      .catch(() => {
        if (!isCurrent(ctx)) return;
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
        // Generation guard: a late response for a superseded open
        // must not write into the current popup (cross-content).
        if (!isCurrent(ctx)) return;
        ctx.focalText = page.focalText;
        ctx.focalVideoUrl = page.focalVideoUrl;
        ctx.quotedPermalink = page.quotedPermalink;
        if (ctx.clone) {
          updatePendingCardUrls(ctx.clone, page.quotedPermalink);
          applyFocalContent(ctx.clone, page.focalText, page.focalVideoUrl);
        }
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
        if (!isCurrent(ctx)) return;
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


// An ancestor that holds only media (no body text, header time
// link, action bar or poll): the only kind of container whose
// non-video layers may be made click-through. Anything wider is
// post content and must stay clickable.
function isMediaOnly(el: Element): boolean {
  return (
    !el.querySelector(POST_TEXT_SELECTOR) &&
    !el.querySelector('.x-engagement-button') &&
    !el.querySelector('a[href*="/status/"] time') &&
    !el.querySelector('[role="radio"]')
  );
}

// True when el holds a post photo / another video outside branch
// (a sibling media item that must remain clickable).
function hasOtherMedia(el: Element, branch: Element): boolean {
  for (const m of el.querySelectorAll('video, img')) {
    if (branch.contains(m)) continue;
    if (m.tagName === 'VIDEO') return true;
    if (/pbs\.twimg\.com\/(media|card_img)\//.test((m as HTMLImageElement).src || '')) {
      return true;
    }
  }
  return false;
}

// The subtree whose overlay layers (poster, play badge, gradient,
// dead player buttons) may be made click-through for this video:
// the tagged media frame when it is really just media, extended
// up through media-only ancestors (overlay branches can sit
// outside the frame, in the media column) — but never into the
// post content root, never across a sibling media item, and never
// into an ancestor holding text/header/action bar. A frame
// mis-tagged onto the whole post therefore narrows to the
// video's own media-only branch instead of disabling the post.
function videoOverlayBranch(video: HTMLVideoElement, clone: Element): HTMLElement | null {
  const frame = video.closest<HTMLElement>('.omx-media-frame, .omx-media-shell');
  const start: HTMLElement | null =
    frame && frame !== clone && clone.contains(frame) && isMediaOnly(frame)
      ? frame
      : video.parentElement;
  if (!start || start === clone || !clone.contains(start) || !isMediaOnly(start)) {
    return null;
  }
  let branch: HTMLElement = start;
  while (branch.parentElement && branch.parentElement !== clone) {
    const parent: HTMLElement = branch.parentElement;
    if (!isMediaOnly(parent) || hasOtherMedia(parent, branch)) break;
    branch = parent;
  }
  return branch;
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
        // Shared ancestors (carousel track/frame) keep the MAX
        // natural width, not the last photo's.
        const prev = parseFloat(node.style.getPropertyValue('--omx-natural-w')) || 0;
        if (natural > prev) node.style.setProperty('--omx-natural-w', `${natural}px`);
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
    // tagged frame, beyond the CSS :has(video) rule: make the
    // video's own media branch click-through except the video +
    // its ancestors. Scoped strictly to that branch (frame / media
    // column): header, text, links, action bar and sibling media
    // are never touched — the old frame.parentElement walk set
    // pointer-events:none on the whole post when the frame's
    // parent was the content root.
    const branch = videoOverlayBranch(video, clone);
    if (branch) {
      branch.querySelectorAll<HTMLElement>('*').forEach((el) => {
        if (el === video || el.contains(video)) return;
        // Sibling media inside a shared frame stays clickable:
        // another video's subtree, post photos and their wrappers.
        if (el.querySelector('video')) return;
        if (
          el.tagName === 'IMG' &&
          /pbs\.twimg\.com\/(media|card_img)\//.test((el as HTMLImageElement).src || '')
        ) {
          return;
        }
        if (
          el.querySelector(
            'img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"]',
          )
        ) {
          return;
        }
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

// X's auto-translation chrome. "显示原文 / Show original" (usually
// with a "翻译自 X / Translated from X" label) means the clone is
// currently showing TRANSLATED text; "显示翻译 / Show translation"
// means it is showing the original. TweetDetail's full_text is
// always the original language, so swapping it into a translated
// clone silently un-translates the post ~2s after open (live
// 2026-12-16, phaseP3: zh clone replaced by English full_text
// while the labels still said 翻译自 英语 / 显示原文).
const TRANSLATE_TO_ORIGINAL_LABELS = [
  '显示原文', '顯示原文', 'Show original', '原文を表示', '원본 보기',
];
const TRANSLATE_TO_TRANSLATED_LABELS = [
  '显示翻译', '顯示翻譯', 'Show translation', '翻訳を表示', '번역 보기',
];
const TRANSLATED_FROM_RE =
  /^(翻译自|翻譯自|Translated from|翻訳元|번역됨|Traducido del|Traduzido do|Traduit de|Übersetzt aus|Tradotto da)/;

interface TranslationState {
  /** Clone currently shows translated text. */
  showingTranslated: boolean;
  /** Any translation chrome at all. */
  hasChrome: boolean;
  /** The clickable toggle control in this root, if any. */
  toggle: HTMLElement | null;
  toggleLabel: string;
}

// Focal-scope only: a quoted post's translation chrome belongs to
// the quote, not the focal post.
function translationStateOf(root: Element): TranslationState {
  let showingTranslated = false;
  let hasChrome = false;
  let toggle: HTMLElement | null = null;
  let toggleLabel = '';
  for (const el of root.querySelectorAll('*')) {
    if (el.children.length !== 0) continue;
    if (!isFocalScope(el, root)) continue;
    const text = (el.textContent || '').trim();
    const isToOriginal = TRANSLATE_TO_ORIGINAL_LABELS.includes(text);
    const isToTranslated = TRANSLATE_TO_TRANSLATED_LABELS.includes(text);
    if (isToOriginal || isToTranslated) {
      hasChrome = true;
      if (isToOriginal) showingTranslated = true;
      if (!toggle) {
        toggle =
          el.closest<HTMLElement>('button, [role="button"]') ||
          (el as HTMLElement);
        toggleLabel = text;
      }
    } else if (TRANSLATED_FROM_RE.test(text)) {
      hasChrome = true;
      // "翻译自 X" accompanies the translated rendering; a
      // 显示翻译 toggle (original rendering) overrides it below.
      showingTranslated = showingTranslated || !toggle;
    }
  }
  if (toggle && TRANSLATE_TO_TRANSLATED_LABELS.includes(toggleLabel)) {
    showingTranslated = false;
  }
  return { showingTranslated, hasChrome, toggle, toggleLabel };
}

// True when el belongs to the focal post itself, not a nested
// quoted post / quote card inside root.
function isFocalScope(el: Element, root: Element): boolean {
  const art = el.closest(ARTICLE_SELECTOR);
  if (art && art !== root) return false;
  const quote = el.closest('[data-omx-quote-url], [data-omx-article-url]');
  if (quote && quote !== root && root.contains(quote)) return false;
  return true;
}

// Full focal text + playable video from TweetDetail. Long posts
// clone truncated with a dead 显示更多 (React never wires the
// clone); when the API full text is longer, swap it in and remove
// the control. Plain-text swap loses entity links, so only when
// the clone is actually truncated (show-more present or shorter).
// Translated clones are never overwritten with the original-
// language full_text: the translated text stays, the wired
// translate toggle can flip to the original (re-clone then swaps
// the full text in), and a truncated translated post keeps its
// 显示更多 (wired to open the original).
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
  const translation = translationStateOf(clone);
  if (translation.showingTranslated) return;
  // Original rendering with translation chrome (显示翻译): only a
  // truncated clone (显示更多 present) needs the swap.
  if (translation.hasChrome && !showMore) return;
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
  btn.setAttribute('data-omx-wired', '1');
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    window.open(statusUrl, '_blank', 'noopener');
  });
}

// --- Clone control rewiring -------------------------------------
// The clone is outside React's root, so every X control in it is
// dead unless we rewire it. Strategy per control: forward the
// click to the original post's counterpart (guarded: the original
// must still be connected and still be the same tweet — the
// virtual list recycles nodes), or degrade it so it stops looking
// clickable. Menu-opening controls (caret/retweet/share/grok,
// unfollow confirm) forward and then close the popup, because X
// renders those menus in a portal far below the popup's z-index.

function degradeControl(el: HTMLElement): void {
  el.setAttribute('data-omx-dead', '1');
  el.tabIndex = -1;
  el.setAttribute('aria-disabled', 'true');
}

function markWired(el: HTMLElement): void {
  el.setAttribute('data-omx-wired', '1');
  if (el.tabIndex < 0 && (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button')) {
    el.tabIndex = 0;
  }
}

// The original post is only a safe forwarding target while it is
// still in the document and still renders the same tweet.
function originalAlive(ctx: PopupCtx): boolean {
  if (!ctx.article.isConnected) return false;
  if (ctx.id && tweetIdOf(ctx.article) !== ctx.id) return false;
  return true;
}

function forwardClick(el: HTMLElement): void {
  forwardingClick = true;
  try {
    el.click();
  } catch {
    /* React handler threw; nothing else to do */
  } finally {
    forwardingClick = false;
  }
}

// Find the original counterpart of a clone control: same
// data-testid in focal scope first, then same aria-label.
function counterpartOf(ctx: PopupCtx, cloneEl: HTMLElement): HTMLElement | null {
  const testid = cloneEl.getAttribute('data-testid');
  const aria = cloneEl.getAttribute('aria-label');
  const candidates = Array.from(
    ctx.article.querySelectorAll<HTMLElement>('button, [role="button"], [role="radio"]'),
  ).filter((el) => isFocalScope(el, ctx.article));
  if (testid) {
    const byTestid = candidates.find((el) => el.getAttribute('data-testid') === testid);
    if (byTestid) return byTestid;
  }
  if (aria) {
    const byAria = candidates.find((el) => el.getAttribute('aria-label') === aria);
    if (byAria) return byAria;
  }
  return null;
}

// After a forwarded toggle (like/bookmark/follow), mirror the
// original button's new state into the clone button.
function syncButtonLater(ctx: PopupCtx, cloneBtn: HTMLElement, findOriginal: () => HTMLElement | null): void {
  window.setTimeout(() => {
    if (!isCurrent(ctx) || !cloneBtn.isConnected) return;
    const orig = findOriginal();
    if (!orig) return;
    cloneBtn.className = orig.className;
    const aria = orig.getAttribute('aria-label');
    if (aria) cloneBtn.setAttribute('aria-label', aria);
    cloneBtn.innerHTML = orig.innerHTML;
    cloneBtn.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  }, 450);
}

// Re-clone the (possibly re-rendered) original into the popup,
// preserving comments and scroll position. Used after forwarding
// the translate toggle or a poll vote.
function reclone(ctx: PopupCtx): void {
  if (!tpBody || !isCurrent(ctx) || !ctx.clone) return;
  if (!originalAlive(ctx)) return;
  const scrollTop = tpBody.scrollTop;
  const fresh = cloneArticleIntoPopup(ctx, tpBody, ctx.clone);
  ctx.clone = fresh;
  if (ctx.quotedPermalink) updatePendingCardUrls(fresh, ctx.quotedPermalink);
  applyFocalContent(fresh, ctx.focalText, ctx.focalVideoUrl);
  tpBody.scrollTop = scrollTop;
}

// Forwarded translate/poll clicks complete asynchronously in X
// (network + React re-render), so a fixed 220/600ms delay often
// re-cloned the OLD state and never retried. Instead poll a
// signature of the original DOM state: re-clone once it has
// changed and then held still for two consecutive polls (label
// flips can precede the text/results render by a beat), or at the
// timeout if it changed but never settled. No change at all by
// the timeout means the forward was a no-op — skip the re-clone
// rather than needlessly replacing the clone (video restart).
// Call BEFORE forwardClick so the initial signature is pre-click.
function watchOriginalThenReclone(
  ctx: PopupCtx,
  signature: () => string,
  timeoutMs = 6000,
): void {
  const watch = ++ctx.recloneWatch;
  const read = (): string => {
    try {
      return signature();
    } catch {
      return '';
    }
  };
  const initial = read();
  let last = initial;
  let stablePolls = 0;
  const started = Date.now();
  const timer = window.setInterval(() => {
    if (!isCurrent(ctx) || ctx.recloneWatch !== watch || !originalAlive(ctx)) {
      window.clearInterval(timer);
      return;
    }
    const sig = read();
    if (sig !== initial) {
      stablePolls = sig === last ? stablePolls + 1 : 0;
      if (stablePolls >= 1) {
        window.clearInterval(timer);
        reclone(ctx);
        return;
      }
    }
    last = sig;
    if (Date.now() - started >= timeoutMs) {
      window.clearInterval(timer);
      if (sig !== initial) reclone(ctx);
    }
  }, 60);
}

function translationSignature(ctx: PopupCtx): string {
  const state = translationStateOf(ctx.article);
  const text = ctx.article.querySelector(POST_TEXT_SELECTOR)?.textContent || '';
  return `${state.toggleLabel}|${state.showingTranslated}|${text}`;
}

// Highest ancestor holding all poll options but no post text /
// action bar: the poll area whose text carries the results.
function pollAreaOf(root: Element): Element | null {
  const options = pollOptionsOf(root);
  if (options.length === 0) return null;
  let area: Element = options[0];
  while (area.parentElement && area.parentElement !== root) {
    const parent = area.parentElement;
    if (!options.every((opt) => parent.contains(opt))) break;
    if (parent.querySelector(POST_TEXT_SELECTOR)) break;
    if (parent.querySelector('.x-engagement-button')) break;
    area = parent;
  }
  return area;
}

const FOLLOW_LABELS = ['关注', '關注', 'Follow', 'フォロー', '팔로우'];
const FOLLOWING_LABELS = ['正在关注', '正在關注', 'Following', 'フォロー中', '팔로잉'];

function followButtonOf(root: Element): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    if (!isFocalScope(el, root)) continue;
    const testid = el.getAttribute('data-testid') || '';
    if (/-(follow|unfollow)$/.test(testid)) return el;
    const text = (el.textContent || '').trim();
    if (FOLLOW_LABELS.includes(text) || FOLLOWING_LABELS.includes(text)) return el;
  }
  return null;
}

function pollOptionsOf(root: Element): HTMLElement[] {
  const radios = Array.from(root.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
    (el) => isFocalScope(el, root),
  );
  if (radios.length > 0) return radios;
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-testid*="poll" i] button, [data-testid*="poll" i] [role="button"]',
    ),
  ).filter((el) => isFocalScope(el, root));
}

type EngagementKind = 'reply' | 'toggle' | 'menu';

function engagementKind(btn: HTMLElement): EngagementKind {
  const testid = btn.getAttribute('data-testid') || '';
  const aria = btn.getAttribute('aria-label') || '';
  if (testid === 'reply' || /回复|回覆|Reply|返信|답글/.test(aria)) return 'reply';
  if (
    testid === 'like' || testid === 'unlike' || testid === 'bookmark' ||
    /喜欢|喜歡|点赞|點讚|Like|いいね|마음|书签|書籤|Bookmark|ブックマーク|북마크/.test(aria)
  ) {
    return 'toggle';
  }
  // retweet / share / grok / unknown: opens an X menu or panel.
  return 'menu';
}

// The focal post's engagement bar among its [role="group"]s,
// mirroring actionBarOf(): a video post's player is also a
// role=group (with play/mute buttons) and usually comes FIRST,
// and a poll can be a group too — picking the first group wired
// the player buttons as "menu" controls and left the real
// like/reply/share to the dead sweep, and poll options got bound
// twice. Exclude player groups (hold a <video> / video poster, or
// sit in a media frame that holds no engagement buttons) and poll
// groups, then prefer the group holding .x-engagement-button
// controls, then known engagement testids, then several buttons.
function engagementGroupOf(root: Element): HTMLElement | null {
  const pollOptions = pollOptionsOf(root);
  const groups = Array.from(root.querySelectorAll<HTMLElement>('[role="group"]')).filter(
    (el) => {
      if (!isFocalScope(el, root)) return false;
      if (!el.querySelector('button, [role="button"]')) return false;
      if (el.querySelector('video')) return false;
      if (
        el.querySelector(
          'img[src*="amplify_video_thumb/"], img[src*="ext_tw_video_thumb/"]',
        )
      ) {
        return false;
      }
      const frame = el.closest('.omx-media-frame, .omx-media-shell');
      if (frame && root.contains(frame) && !frame.querySelector('.x-engagement-button')) {
        return false;
      }
      if (el.matches('[data-testid*="poll" i]')) return false;
      if (el.querySelector('[role="radio"], [data-testid*="poll" i]')) return false;
      if (pollOptions.some((opt) => el.contains(opt))) return false;
      return true;
    },
  );
  return (
    groups.find((g) => g.querySelector('.x-engagement-button')) ||
    groups.find((g) =>
      g.querySelector(
        '[data-testid="reply"], [data-testid="like"], [data-testid="unlike"], ' +
          '[data-testid="retweet"], [data-testid="bookmark"]',
      ),
    ) ||
    groups.find((g) => g.querySelectorAll('button, [role="button"]').length >= 3) ||
    groups[groups.length - 1] ||
    null
  );
}

function wireCloneControls(clone: Element, ctx: PopupCtx): void {
  // Multi-photo carousel arrows: page the clone's own snap
  // container locally (forwarding would scroll the timeline post
  // behind the popup). Arrows are pointer-events:none at rest in
  // X's CSS, so force them clickable in the clone; horizontal /
  // shift wheel already scrolls the cloned container natively.
  for (const { el, dir } of carouselArrowsOf(clone)) {
    markWired(el);
    el.style.pointerEvents = 'auto';
    el.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      scrollCarousel(clone, dir);
    });
  }

  // Translate toggle: forward to the original, then re-clone so
  // the popup shows the other language. No original → degrade
  // and keep the text as cloned.
  const translation = translationStateOf(clone);
  if (translation.toggle) {
    const toggle = translation.toggle;
    const originalToggle = (): HTMLElement | null =>
      originalAlive(ctx) ? translationStateOf(ctx.article).toggle : null;
    if (originalToggle()) {
      markWired(toggle);
      toggle.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const orig = originalToggle();
        if (!orig) {
          degradeControl(toggle);
          return;
        }
        watchOriginalThenReclone(ctx, () => translationSignature(ctx));
        forwardClick(orig);
      });
    } else {
      degradeControl(toggle);
    }
  }

  // Caret (post menu): forward + close so the menu is visible.
  const caret = Array.from(
    clone.querySelectorAll<HTMLElement>('[data-testid="caret"], button[aria-label="更多"], button[aria-label="More"]'),
  ).find((el) => isFocalScope(el, clone));
  if (caret) {
    if (originalAlive(ctx) && counterpartOf(ctx, caret)) {
      markWired(caret);
      caret.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const orig = originalAlive(ctx) ? counterpartOf(ctx, caret) : null;
        if (!orig) {
          degradeControl(caret);
          return;
        }
        forwardClick(orig);
        closeTweetPopup(false);
      });
    } else {
      degradeControl(caret);
    }
  }

  // Follow: forward; following→unfollow opens a confirm dialog
  // under the overlay, so that direction closes the popup.
  const follow = followButtonOf(clone);
  if (follow) {
    const findOriginal = (): HTMLElement | null =>
      originalAlive(ctx) ? followButtonOf(ctx.article) : null;
    if (findOriginal()) {
      markWired(follow);
      follow.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const orig = findOriginal();
        if (!orig) {
          degradeControl(follow);
          return;
        }
        const wasFollowing = FOLLOWING_LABELS.includes((follow.textContent || '').trim()) ||
          /-unfollow$/.test(follow.getAttribute('data-testid') || '');
        forwardClick(orig);
        if (wasFollowing) closeTweetPopup(false);
        else syncButtonLater(ctx, follow, findOriginal);
      });
    } else {
      degradeControl(follow);
    }
  }

  // Poll options: forward the vote, re-clone to show results.
  const pollOptions = pollOptionsOf(clone);
  pollOptions.forEach((option, index) => {
    const findOriginal = (): HTMLElement | null =>
      originalAlive(ctx) ? pollOptionsOf(ctx.article)[index] ?? null : null;
    if (!findOriginal()) {
      degradeControl(option);
      return;
    }
    markWired(option);
    option.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const orig = findOriginal();
      if (!orig) {
        degradeControl(option);
        return;
      }
      // Signature: option checked-state/text, the poll area's text
      // (results replace the options), and any result percentages
      // in the post (covers the area node itself being replaced).
      const area = pollAreaOf(ctx.article);
      watchOriginalThenReclone(ctx, () => {
        const options = pollOptionsOf(ctx.article)
          .map((opt) => `${opt.getAttribute('aria-checked')}:${opt.textContent || ''}`)
          .join('|');
        const percents = (ctx.article.textContent || '').match(/\d+(?:\.\d+)?%/g) || [];
        return `${options}#${area?.isConnected ? area.textContent || '' : ''}#${percents.join(',')}`;
      });
      forwardClick(orig);
    });
  });

  // Engagement bar (focal group only; a quoted post's bar is
  // degraded by the sweep below). Buttons are matched to the
  // original bar by index among non-omx buttons — new-DOM buttons
  // have no testids and their aria-labels carry live counts.
  const group = engagementGroupOf(clone);
  if (group) {
    const clonePollOptions = pollOptionsOf(clone);
    const cloneBtns = Array.from(
      group.querySelectorAll<HTMLElement>('button, [role="button"]'),
    ).filter((el) => !el.hasAttribute('data-omx-skip-capture'));
    const originalBtns = (): HTMLElement[] => {
      if (!originalAlive(ctx)) return [];
      const origGroup = engagementGroupOf(ctx.article);
      if (!origGroup) return [];
      return Array.from(
        origGroup.querySelectorAll<HTMLElement>('button, [role="button"]'),
      ).filter((el) => !el.hasAttribute('data-omx-skip-capture'));
    };
    cloneBtns.forEach((btn, index) => {
      // Never double-bind: controls already wired/degraded above
      // (translate/caret/follow) or poll options keep their single
      // handler. Index is preserved for original-bar matching.
      if (btn.hasAttribute('data-omx-wired') || btn.hasAttribute('data-omx-dead')) return;
      if (clonePollOptions.includes(btn)) return;
      const kind = engagementKind(btn);
      if (kind === 'reply') {
        // Replying needs X's composer: open the original post.
        markWired(btn);
        btn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          window.open(ctx.statusUrl, '_blank', 'noopener');
        });
        return;
      }
      const findOriginal = (): HTMLElement | null => {
        // A testid/aria counterpart only counts inside the original
        // engagement bar — never a player/poll button elsewhere.
        const btns = originalBtns();
        const counterpart = counterpartOf(ctx, btn);
        if (counterpart && btns.includes(counterpart)) return counterpart;
        return btns[index] || null;
      };
      if (!findOriginal()) {
        degradeControl(btn);
        return;
      }
      markWired(btn);
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const orig = findOriginal();
        if (!orig) {
          degradeControl(btn);
          return;
        }
        forwardClick(orig);
        if (kind === 'menu') closeTweetPopup(false);
        else syncButtonLater(ctx, btn, findOriginal);
      });
    });
  }

  // Dead-control sweep: anything button-like that was not wired
  // above (quoted-post controls, card buttons, video overlays,
  // unknown chrome) must not look clickable or take tab stops.
  // Our own injected copy/download buttons arrive after cloning
  // with live handlers (inline.ts) and are left alone; the
  // overflow button is hidden by CSS (its menu would render
  // under the popup).
  clone
    .querySelectorAll<HTMLElement>('button, [role="button"], [role="radio"]')
    .forEach((el) => {
      if (el.hasAttribute('data-omx-wired') || el.hasAttribute('data-omx-dead')) return;
      if (el.hasAttribute('data-omx-skip-capture')) return;
      if (el.closest('a[href]')) return;
      degradeControl(el);
    });
}

// Clone the article into the popup body. With `replace` set, the
// fresh clone swaps in for the previous clone in place (comments
// below it survive); otherwise it becomes the body's only child.
function cloneArticleIntoPopup(
  ctx: PopupCtx,
  body: HTMLElement,
  replace?: Element,
): Element {
  const article = ctx.article;
  const statusUrl = ctx.statusUrl;
  const clone = article.cloneNode(true) as Element;
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  // Our own inline buttons are dead weight in the clone (fresh
  // wired copies are re-injected by inline.ts; see styles for the
  // hidden overflow button).
  clone.querySelectorAll('[data-omx-skip-capture]').forEach((el) => el.remove());
  const mainId = tweetIdOf(article);
  markArticleCards(article, clone, mainId, statusUrl);
  markQuotedCard(clone, mainId, statusUrl);
  prepareCloneMedia(clone);
  wireCloneShowMore(clone, statusUrl);
  wireCloneControls(clone, ctx);
  if (replace && replace.isConnected) replace.replaceWith(clone);
  else body.replaceChildren(clone);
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

// restoreFocus=false when closing because a forwarded control
// opened an X menu/dialog: yanking focus back could dismiss it.
function closeTweetPopup(restoreFocus = true): void {
  clearPendingTimer();
  openGen++;
  const ctx = currentCtx;
  currentCtx = null;
  if (tpOverlay) tpOverlay.hidden = true;
  if (tpBody) {
    tpBody.replaceChildren();
    tpBody.scrollTop = 0;
  }
  if (restoreFocus && ctx?.restoreFocus instanceof HTMLElement && ctx.restoreFocus.isConnected) {
    ctx.restoreFocus.focus({ preventScroll: true });
  }
}

export function startTweetPopup(): void {
  // Esc/Tab handling from init, so Esc already works (and is
  // swallowed) during the first click's 250ms pending window,
  // before the popup DOM exists.
  installPopupKeydown();
  // A real mouse click (detail>=1) waits out the double-click
  // window before opening, so dblclick-to-select-a-word keeps
  // working: the second click cancels the pending open and the
  // selection made on mousedown is left untouched. Synthetic /
  // keyboard clicks (detail=0) cannot be half of a double-click
  // and open immediately.
  let pendingArticle: Element | null = null;
  const cancelPendingOpen = (): void => {
    clearPendingTimer();
    pendingArticle = null;
  };
  // Master switch (or popup switch) turned off while the popup is
  // open: close it and drop any pending open, instead of leaving
  // script UI floating over a disabled script (same rule as the
  // lightbox).
  onSettingsChange((settings) => {
    if (!settings.enabled || !settings.popup?.enabled) {
      cancelPendingOpen();
      closeTweetPopup();
    }
  });
  document.addEventListener(
    'dblclick',
    () => {
      if (pendingTimer !== null) cancelPendingOpen();
    },
    true,
  );
  document.addEventListener(
    'click',
    (event) => {
      const settings = getSettings();
      if (!settings.enabled || !settings.popup?.enabled) return;
      if (forwardingClick) return;
      if (event.button !== 0 || event.shiftKey || event.altKey) return;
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
      if (target.closest('a')) return;
      if (target.closest('button')) return;
      // Quote/article cards and other interactive roles keep
      // native behaviour; drag-selecting text must not pop up.
      // The engagement bar's gaps (the group itself, spacers
      // between buttons) are post body for click purposes — they
      // used to fall through to X's same-tab navigation while the
      // rest of the body opened the popup. Buttons/links inside
      // the group were excluded above. The translate toggle is a
      // plain div in some DOM generations; never hijack it.
      if (target.closest('[role="link"], [role="button"], [role="radio"]')) return;
      if (translationStateOf(article).toggle?.contains(target)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim()) {
        cancelPendingOpen();
        return;
      }
      if (target.closest('[data-omx-skip-capture]')) return;
      event.preventDefault();
      event.stopPropagation();
      // Ctrl/Cmd+click on the body: detail page in a new tab,
      // like a link, instead of the popup (or X's same-tab nav).
      if (event.metaKey || event.ctrlKey) {
        cancelPendingOpen();
        const id = tweetIdOf(article);
        const url =
          statusLinkOf(article)?.href ||
          (id ? `https://x.com/${handleOf(article)}/status/${id}` : null);
        if (url) window.open(url, '_blank', 'noopener');
        return;
      }
      if (event.detail >= 2) {
        // Second half of a double-click: cancel the pending open
        // and leave the word selection alone.
        cancelPendingOpen();
        return;
      }
      if (event.detail === 1) {
        cancelPendingOpen();
        pendingArticle = article;
        pendingTimer = window.setTimeout(() => {
          pendingTimer = null;
          const pending = pendingArticle;
          pendingArticle = null;
          if (pending) openTweetPopup(pending);
        }, 250);
        return;
      }
      cancelPendingOpen();
      openTweetPopup(article);
    },
    true,
  );
}
