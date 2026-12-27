import { getSettings, onSettingsChange } from '../core/config';
import { detectXTheme } from '../core/styles';
import { t } from '../core/i18n';
import { formatRelativeTime, isNativeInteractiveClick } from '../core/utils';
import { ARTICLE_SELECTOR, POST_TEXT_SELECTOR, carouselArrowsOf, carouselContainerOf, carouselDotAt, carouselDotsOf, handleOf, hasContentTextOutsidePlayer, isPostImage, mediaScopeOf, isVideoTarget, quotedRegionsOf, scrollCarousel, scrollCarouselTo, tweetIdOf } from '../core/dom';
import {
  clearRepliesCache,
  fetchTweetReplies,
  type FocalEntity,
  type FocalMedia,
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

// One open request's context. `gen` is bumped on every open/close
// so late timers and TweetDetail responses from a superseded
// request can never write into the current popup.
interface PopupCtx {
  gen: number;
  article: Element;
  id: string;
  /** Stable identity captured at open; forwarding re-validates it
   *  so a virtual-list-recycled node is never clicked for the
   *  post the popup was opened on (also when id === ''). */
  identity: PostIdentity;
  statusUrl: string;
  clone: Element | null;
  focalText: string | null;
  focalVideoUrl: string | null;
  focalMedia: FocalMedia[];
  focalEntities: FocalEntity[];
  quotedMedia: FocalMedia[];
  quotedText: string | null;
  quotedEntities: FocalEntity[];
  quotedPermalink: string | null;
  /** Grok translations from TweetDetail for the popup's own
   *  toggle when the clone carries no native translation entry;
   *  showing-state survives re-clones (translate/poll/show-more). */
  focalTranslatedText: string | null;
  focalSourceLanguage: string | null;
  quotedTranslatedText: string | null;
  quotedSourceLanguage: string | null;
  focalShowingTranslated: boolean;
  quotedShowingTranslated: boolean;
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

/** Identity of the clicked post, captured at click/open time. The
 *  250ms double-click window (and the 120ms show-more wait) is
 *  long enough for the virtual list to unmount/recycle the node:
 *  opening then clones a detached or different post and the
 *  footer link falls back to /home (audit P2-2). The same identity
 *  guards forwarding for the popup's whole life: with no status
 *  id (ad/compact/DOM drift) there is nothing else to tell the
 *  original post from whatever the node was recycled into, and
 *  forwarding a like/bookmark/menu click to that new post is the
 *  worst outcome here — degrade/open instead (audit 0.9.41 #6).
 *  Fields are focal-scope only: a quoted post's handle/text/time
 *  must not stand in for the outer post's. */
interface PostIdentity {
  id: string;
  handle: string;
  /** <time datetime> when present (precise), else its text. */
  time: string;
  timePrecise: boolean;
  /** Focal body-text prefix (stable across show-more expansion). */
  text: string;
  /** Focal media srcs/posters, first two. */
  media: string;
}

function postIdentity(article: Element): PostIdentity {
  const isLocal = scopeChecker(article);
  const local = <T extends Element>(selector: string): T | null =>
    Array.from(article.querySelectorAll<T>(selector)).find((el) =>
      isLocal(el),
    ) ?? null;
  const authorLink = Array.from(
    article.querySelectorAll<HTMLAnchorElement>('a[href^="/"]'),
  ).find((a) => {
    if (!isLocal(a)) return false;
    const path = a.getAttribute('href') || '';
    return /^\/[A-Za-z0-9_]+\/?$/.test(path) && path !== '/home';
  });
  const handle =
    authorLink?.getAttribute('href')?.replace(/\//g, '') ||
    handleOf(article);
  const timeEl = local<HTMLTimeElement>('time');
  const datetime = timeEl?.getAttribute('datetime') || '';
  const text = (local(POST_TEXT_SELECTOR)?.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const media = Array.from(
    article.querySelectorAll<HTMLImageElement | HTMLVideoElement>(
      'img[src*="pbs.twimg.com/media/"], video',
    ),
  )
    .filter((el) => isLocal(el))
    .slice(0, 2)
    .map((el) =>
      el.tagName === 'VIDEO'
        ? (el as HTMLVideoElement).getAttribute('poster') || ''
        : (el as HTMLImageElement).src || '',
    )
    .filter(Boolean)
    .join('|');
  return {
    id: tweetIdOf(article),
    handle: handle.replace(/^@/, ''),
    time: datetime || (timeEl?.textContent || '').trim(),
    timePrecise: !!datetime,
    text,
    media,
  };
}

/** Does `article` still render the captured post? With an id the
 *  id decides. Without one, require a positive match (body-text
 *  prefix, media, or handle + precise timestamp) and no
 *  contradiction in handle/time; a text change alone is allowed
 *  when handle+precise-time or media still match (translate
 *  toggle / sensitive reveal re-render the same post). No stable
 *  field captured at all means identity cannot be proven, so
 *  forwarding must degrade rather than guess. */
function identityMatches(captured: PostIdentity, article: Element): boolean {
  if (!article.isConnected) return false;
  const now = postIdentity(article);
  if (captured.id) return now.id === captured.id;
  if (captured.handle && now.handle && captured.handle !== now.handle) {
    return false;
  }
  if (captured.time && now.time && captured.time !== now.time) return false;
  const prefix = (s: string): string => s.slice(0, 40);
  const textMatch = !!(
    captured.text &&
    now.text &&
    (now.text.startsWith(prefix(captured.text)) ||
      captured.text.startsWith(prefix(now.text)))
  );
  const mediaMatch = !!(
    captured.media && now.media && captured.media === now.media
  );
  const handleTimeMatch = !!(
    captured.handle &&
    captured.timePrecise &&
    captured.handle === now.handle &&
    captured.time === now.time
  );
  if (!textMatch && !mediaMatch && !handleTimeMatch) return false;
  // Changed body text with only a coarse (relative) time or a
  // handle in common is a different post by the same author;
  // identical media only excuses it for the same author
  // (translated media post), never on its own (reposted media).
  const sameHandle = !!(
    captured.handle && captured.handle === now.handle
  );
  if (
    captured.text &&
    now.text &&
    !textMatch &&
    !handleTimeMatch &&
    !(mediaMatch && sameHandle)
  ) {
    return false;
  }
  if (captured.media && now.media && !mediaMatch && !textMatch && !handleTimeMatch) {
    return false;
  }
  return true;
}

function stillSamePost(article: Element, identity: PostIdentity): boolean {
  return identityMatches(identity, article);
}

function clearPendingTimer(): void {
  if (pendingTimer !== null) {
    window.clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

// The pending (250ms double-click) open's article/identity live at
// module scope, not in startTweetPopup's closure, so navigation
// teardown (popstate below, and the history wrapper in
// lightbox.ts via closeTweetPopupOnNavigation) can cancel a
// pending open even before the popup DOM was ever created.
let pendingArticle: Element | null = null;
let pendingIdentity: PostIdentity | null = null;

function cancelPendingOpen(): void {
  clearPendingTimer();
  pendingArticle = null;
  pendingIdentity = null;
}

/** Payload/DOM-supplied URLs (entity expanded_url, harvested
 *  anchor href, media/avatar/poster URLs, card dataset) may
 *  only reach href/src/window.open as http(s). A javascript:
 *  or data:text/html value from a crafted payload or tampered
 *  DOM attribute would otherwise execute on click in page
 *  context. Returns the trimmed URL or null. */
function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

/** Canonical permalink rebuilt from the id — never the raw href,
 *  which may be a media view (/status/<id>/photo/1, …/video/1),
 *  carry tracking params, or point at twitter.com. Handle when
 *  known (and not the /i/ placeholder), else /i/status/<id>. */
function canonicalStatusUrl(id: string, handle?: string | null): string {
  if (!id) return 'https://x.com/home';
  const clean = (handle || '').replace(/^@/, '');
  return /^[A-Za-z0-9_]+$/.test(clean) && clean !== 'i'
    ? `https://x.com/${clean}/status/${id}`
    : `https://x.com/i/status/${id}`;
}

/**
 * Own status id + canonical URL, with a DOM-link fallback.
 * tweetIdOf (statusLinkOf) can return '' while a usable
 * /status/<id> link sits in the DOM — e.g. the only permalink
 * is inside a wrapper scope attribution reads as quoted, or
 * DOM drift moved it out of the header — and the footer
 * "open original" then fell back to x.com/home (audit 0.9.43
 * P2-4). Fallback scan: every status link outside the quoted
 * regions, analytics excluded, scored like statusLinkOf
 * (header/time/bare permalink win, media suffix and body-text
 * embeds lose); a quoted post's permalink never qualifies.
 */
function statusIdentityOf(article: Element): { id: string; url: string } {
  const id = tweetIdOf(article);
  if (id) return { id, url: canonicalStatusUrl(id, handleOf(article)) };
  const quoted = quotedRegionsOf(article);
  // The post's own handle, from the header profile link / @text:
  // a permalink by the same author inside a region scope
  // attribution misread as quoted is still the post's own link
  // (that misread is exactly why tweetIdOf came up empty). A
  // different author's permalink in a quoted region never is.
  const head = article.querySelector(':scope > article')?.firstElementChild
    || article.firstElementChild;
  const ownHandle = (
    head?.querySelector<HTMLAnchorElement>('a[href^="/"]')
      ?.getAttribute('href')
      ?.match(/^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/)?.[1] ||
    handleOf(article) ||
    ''
  ).toLowerCase();
  let best: { id: string; handle: string; score: number } | null = null;
  for (const link of article.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/status/"]',
  )) {
    const inQuoted = quoted.some((region) => region.contains(link));
    const href = link.getAttribute('href') || link.href;
    const match = href.match(
      /\/([A-Za-z0-9_]+)\/status\/(\d+)(\/(?:photo|video)\/\d+)?(?:[/?#]|$)/,
    );
    if (!match || /\/analytics(?:\/|$|[?#])/.test(href)) continue;
    if (inQuoted && match[1].toLowerCase() !== ownHandle) continue;
    let score = inQuoted ? -1 : 0;
    if (link.querySelector('time')) score += 2;
    if (!match[3]) score += 1;
    else score -= 3;
    if (!link.querySelector('time') && link.closest(POST_TEXT_SELECTOR)) {
      score -= 10;
    }
    if (!best || score > best.score) {
      best = { id: match[2], handle: match[1], score };
    }
  }
  if (best) {
    return { id: best.id, url: canonicalStatusUrl(best.id, best.handle) };
  }
  return { id: '', url: canonicalStatusUrl('', handleOf(article)) };
}

function canonicalStatusUrlOf(article: Element): string {
  return statusIdentityOf(article).url;
}

// Background scroll lock while the popup is open: wheel/touch at
// the tpBody boundary (or on the overlay) must not scroll the
// timeline behind the modal, and X's own scroll handlers must not
// see those gestures — handled by the overlay wheel/touch handlers
// and the popup keydown handler. This lock only adds
// overscroll-behavior containment. It must NOT set
// overflow:hidden on html/body: in Firefox that resets the page
// scroll to the top, X's virtual list unmounts the original post,
// and every clone control forwarding (caret menu, like, ALT...)
// falls back to opening a new tab (real X phaseAA, 0.9.39).
// Saved inline styles are restored verbatim on close.
let savedScrollLock: {
  htmlOverscroll: string;
  bodyOverscroll: string;
} | null = null;

function lockBackgroundScroll(): void {
  if (savedScrollLock || !document.body) return;
  const html = document.documentElement;
  const body = document.body;
  savedScrollLock = {
    htmlOverscroll: html.style.overscrollBehavior,
    bodyOverscroll: body.style.overscrollBehavior,
  };
  html.style.overscrollBehavior = 'contain';
  body.style.overscrollBehavior = 'contain';
}

function unlockBackgroundScroll(): void {
  if (!savedScrollLock || !document.body) {
    savedScrollLock = null;
    return;
  }
  const html = document.documentElement;
  const body = document.body;
  html.style.overscrollBehavior = savedScrollLock.htmlOverscroll;
  body.style.overscrollBehavior = savedScrollLock.bodyOverscroll;
  savedScrollLock = null;
}

function isTypingInPopup(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  // Typing surfaces above the popup (settings panel in #omx-root,
  // a native X dialog) own their keys too: the popup keyboard
  // layer used to swallow every printable key typed into the
  // settings panel opened over the popup (audit P2-3).
  const surface = target.closest('.omx-tp-modal, #omx-root, [role="dialog"]');
  if (!surface) return false;
  const el = target.closest(
    'input, textarea, select, [contenteditable="true"], [contenteditable=""], ' +
      '[role="textbox"], [role="combobox"], [role="searchbox"]',
  );
  return !!el && surface.contains(el);
}

/** Target sits in a layer above the popup (settings panel /
 *  native dialog): its Tab order and native controls are its own,
 *  only X-shortcut printable keys are still swallowed. */
function isAbovePopupSurface(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (tpModal?.contains(target)) return false;
  return !!target.closest('#omx-root, [role="dialog"]');
}

/** A native X menu/dialog/listbox overlay is open (outside every
 *  omx surface). While one is up, a timeline click is X's
 *  dismiss gesture for it — hijacking that click into the popup
 *  (preventDefault + stopPropagation in capture) left the menu
 *  stranded open over the popup. Our own surfaces are excluded:
 *  the popup modal itself is role="dialog", settings live in
 *  #omx-root, the lightbox/inline menu have their own classes.
 *  Presence alone is not enough: X leaves dismissed layers in
 *  the DOM at opacity 0 / pointer-events none / zero size /
 *  parked offscreen, and counting those blocked every popup
 *  open forever. A candidate must be actually visible and
 *  hit-testable — non-zero box intersecting the viewport,
 *  opacity above zero on itself and its ancestors, and either
 *  the candidate itself or a visible descendant actually
 *  hit-testable (pointer-events not none). A pe-none layer
 *  wrapper whose menu items re-enable pe still counts; a
 *  display:contents / zero-size wrapper whose items are all
 *  pe-none does not. aria-hidden is NOT invisibility: X marks
 *  real, click-intercepting backdrops aria-hidden="true".
 *  getBoundingClientRect forces layout, so a just-mounted menu
 *  is measured at its real size, not a pre-layout zero. */
function nativeOverlayVisible(el: Element): boolean {
  if ((el as HTMLElement).hidden) return false;
  let ownPointerEventsNone = false;
  try {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const opacity = parseFloat(cs.opacity);
      if (Number.isFinite(opacity) && opacity <= 0.01) return false;
      if (node === el && cs.pointerEvents === 'none') {
        ownPointerEventsNone = true;
      }
      if (node === document.body) break;
    }
  } catch {
    /* style unavailable: geometry below still decides */
  }
  const rectOf = (node: Element): DOMRect | null => {
    try {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 ? rect : null;
    } catch {
      return null;
    }
  };
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const intersectsViewport = (rect: DOMRect): boolean =>
    !(vw > 0 && vh > 0) ||
    !(
      rect.right <= 0 ||
      rect.bottom <= 0 ||
      rect.left >= vw ||
      rect.top >= vh
    );
  // The candidate itself hittable: sized, onscreen, pe not none.
  const ownRect = rectOf(el);
  if (!ownPointerEventsNone && ownRect && intersectsViewport(ownRect)) {
    return true;
  }
  // Otherwise (pe-none shell, display:contents / zero-size /
  // offscreen wrapper) only a visible, sized, onscreen,
  // hit-testable descendant makes it a real overlay. Descendants
  // are capped; a real menu's items come first.
  const descendants = el.querySelectorAll('*');
  for (let i = 0; i < Math.min(descendants.length, 200); i++) {
    const desc = descendants[i];
    if ((desc as HTMLElement).hidden) continue;
    const rect = rectOf(desc);
    if (!rect || !intersectsViewport(rect)) continue;
    try {
      if (getComputedStyle(desc).pointerEvents === 'none') continue;
      // Intermediate ancestors can hide the descendant even when
      // the candidate itself is shown (display/visibility/opacity
      // only — pe-none ancestors do not block a re-enabled child).
      let hiddenByAncestor = false;
      for (
        let node: Element | null = desc;
        node && node !== el;
        node = node.parentElement
      ) {
        if ((node as HTMLElement).hidden) {
          hiddenByAncestor = true;
          break;
        }
        const cs = getComputedStyle(node);
        if (cs.display === 'none' || cs.visibility === 'hidden') {
          hiddenByAncestor = true;
          break;
        }
        const opacity = parseFloat(cs.opacity);
        if (Number.isFinite(opacity) && opacity <= 0.01) {
          hiddenByAncestor = true;
          break;
        }
      }
      if (!hiddenByAncestor) return true;
    } catch {
      /* style unavailable: sized + onscreen descendant counts */
      return true;
    }
  }
  return false;
}

function nativeOverlayOpen(): boolean {
  const candidates = document.querySelectorAll(
    '[role="menu"], [role="dialog"], [role="listbox"], ' +
      '[data-testid="Dropdown"], [data-testid="mask"]',
  );
  for (const el of candidates) {
    if (
      el.closest(
        '.omx-tweet-popup, #omx-root, .omx-lightbox, .omx-inline-menu',
      )
    ) {
      continue;
    }
    // A menu/listbox rendered INSIDE a post is an inline region
    // of that post, not a portal overlay: X's real menus/dialogs
    // mount in a layer outside the article. Counting inline ones
    // would block every body click on such a post forever.
    if (el.closest(ARTICLE_SELECTOR)) continue;
    if (nativeOverlayVisible(el)) return true;
  }
  return false;
}

// Controls whose native keyboard behaviour must survive inside the
// popup (button Space/Enter activation, video seek/volume, slider
// and radio arrows): their keys are shielded from X's document
// handlers but never preventDefaulted.
function isNativeKeyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (!tpModal?.contains(target) && !isAbovePopupSurface(target)) return false;
  return !!target.closest(
    'button, a[href], video, input, textarea, select, [contenteditable="true"], ' +
      '[role="button"], [role="link"], [role="radio"], [role="slider"], ' +
      '[role="spinbutton"], [role="tab"], [role="menuitem"], [role="option"]',
  );
}

const POPUP_SCROLL_KEYS = new Set([
  'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight',
  'PageDown', 'PageUp', 'Home', 'End', ' ',
]);

/** Videos the popup video shortcuts (Space/k/f/m) may control:
 *  visible FOCAL-scope clone videos with a playable source only.
 *  Quoted-scope videos are excluded (their keys stay native /
 *  open-the-quote), as are hidden, zero-size, clipped-away
 *  (off-slide carousel, below the popup body's fold) and
 *  source-less videos — claiming Space for any of those ate the
 *  key, did nothing, and blocked body scrolling (audit P2-3).
 *  With no controllable video the caller must not preventDefault
 *  Space: it falls through to popup-body scrolling.
 *  Geometry-unknown fallback: when the popup body itself has no
 *  layout box (jsdom), a style-visible sourced focal video still
 *  counts, but only if no definitely-visible video exists — a
 *  sized visible slide always beats a zero-size hidden one. */
function controllablePopupVideos(): HTMLVideoElement[] {
  if (!tpBody) return [];
  const clone =
    currentCtx?.clone && tpBody.contains(currentCtx.clone)
      ? currentCtx.clone
      : tpBody.querySelector(ARTICLE_SELECTOR);
  if (!clone) return [];
  const isFocal = scopeChecker(clone);
  const rectOf = (node: Element): DOMRect | null => {
    try {
      return node.getBoundingClientRect();
    } catch {
      return null;
    }
  };
  const bodyRect = rectOf(tpBody);
  const bodySized = !!bodyRect && bodyRect.width > 0 && bodyRect.height > 0;
  const definite: Array<{ video: HTMLVideoElement; area: number }> = [];
  const unknown: HTMLVideoElement[] = [];
  for (const video of clone.querySelectorAll<HTMLVideoElement>('video')) {
    if (!isFocal(video)) continue;
    const source =
      video.currentSrc ||
      video.src ||
      video.querySelector('source[src]')?.getAttribute('src') ||
      '';
    if (!source.trim() || source.startsWith('blob:')) continue;
    // Hidden by attribute or style on itself / an ancestor up to
    // the popup body.
    let styleHidden = false;
    for (
      let node: Element | null = video;
      node;
      node = node.parentElement
    ) {
      if ((node as HTMLElement).hidden) {
        styleHidden = true;
        break;
      }
      try {
        const cs = getComputedStyle(node);
        if (
          cs.display === 'none' ||
          cs.visibility === 'hidden' ||
          cs.visibility === 'collapse'
        ) {
          styleHidden = true;
          break;
        }
        const opacity = parseFloat(cs.opacity);
        if (Number.isFinite(opacity) && opacity <= 0.01) {
          styleHidden = true;
          break;
        }
      } catch {
        /* style unavailable: geometry below still decides */
      }
      if (node === tpBody) break;
    }
    if (styleHidden) continue;
    const rect = rectOf(video);
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      // Zero-size in a laid-out popup is a hidden slide; with no
      // layout at all it is merely unmeasured.
      if (!bodySized) unknown.push(video);
      continue;
    }
    // Visible area after clipping by the popup body (or viewport
    // when the body is unmeasured) and any clipping ancestor
    // (carousel track viewport, media frame, …).
    let clip = bodySized
      ? {
          left: (bodyRect as DOMRect).left,
          top: (bodyRect as DOMRect).top,
          right: (bodyRect as DOMRect).right,
          bottom: (bodyRect as DOMRect).bottom,
        }
      : {
          left: 0,
          top: 0,
          right: window.innerWidth || rect.right,
          bottom: window.innerHeight || rect.bottom,
        };
    for (
      let node = video.parentElement;
      node && node !== tpBody;
      node = node.parentElement
    ) {
      try {
        const cs = getComputedStyle(node);
        if (!/(hidden|clip|auto|scroll)/.test(cs.overflowX + cs.overflowY)) {
          continue;
        }
      } catch {
        continue;
      }
      const ancestorRect = rectOf(node);
      if (!ancestorRect || ancestorRect.width <= 0 || ancestorRect.height <= 0) {
        continue;
      }
      clip = {
        left: Math.max(clip.left, ancestorRect.left),
        top: Math.max(clip.top, ancestorRect.top),
        right: Math.min(clip.right, ancestorRect.right),
        bottom: Math.min(clip.bottom, ancestorRect.bottom),
      };
    }
    const area =
      Math.max(0, Math.min(rect.right, clip.right) - Math.max(rect.left, clip.left)) *
      Math.max(0, Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top));
    if (area > 0) definite.push({ video, area });
  }
  if (definite.length > 0) {
    // Most-visible first (the on-slide carousel video wins).
    definite.sort((a, b) => b.area - a.area);
    return definite.map((d) => d.video);
  }
  return unknown;
}

// Registered once at init (startTweetPopup), NOT lazily in
// ensureTweetPopup: the first real click waits out the 250ms
// double-click window before openTweetPopup ever runs, and Esc
// during that window must already cancel the pending open and be
// swallowed. Registering at init also puts this handler ahead of
// the lightbox's lazily-registered keydown handler, so when the
// lightbox is open above the popup we reliably see it open, leave
// Esc to it, and only the lightbox closes (never both).
//
// While open the popup is modal for the keyboard too: X's native
// single-key shortcuts (l like, r reply, n compose, / search,
// j/k navigate, g… sequences, b/m/s/t/… ) must not act on the
// timeline behind it. Every unmodified printable key is swallowed
// unless the user is typing in a popup field; scroll keys scroll
// tpBody instead of the background. Browser/OS combos
// (Ctrl/Cmd/Alt+…) and function keys pass through untouched.
let popupKeydownInstalled = false;
function installPopupKeydown(): void {
  if (popupKeydownInstalled) return;
  popupKeydownInstalled = true;
  const handler = (event: KeyboardEvent): void => {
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
      // Settings panel / native dialog above the popup owns Esc
      // (overlay.ts closes the panel when focus is inside it).
      if (popupOpen && isAbovePopupSurface(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      closeTweetPopup();
      return;
    }
    if (!popupOpen || !tpModal) return;
    // A layer above the popup owns the keyboard while it is open.
    if (document.querySelector('.omx-lightbox:not([hidden])')) return;
    if (document.querySelector('.omx-inline-menu')) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^F\d{1,2}$/.test(event.key)) return;

    if (event.type !== 'keydown') {
      // keyup/keypress: shield X shortcut keys from page handlers
      // without breaking native activation (Space/Enter keyup on a
      // focused popup button/link/video must still fire).
      if (isTypingInPopup(event.target)) {
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      if (event.key.length === 1 || POPUP_SCROLL_KEYS.has(event.key)) {
        // Space on a controllable focal video toggles playback
        // on keydown (below); the native keyup activation must
        // not toggle it straight back, and must not scroll the
        // popup body. A quoted / hidden / source-less video is
        // not shortcut-controlled, so its Space stays native.
        const targetVideo =
          event.key === ' ' && event.target instanceof Element
            ? event.target.closest<HTMLVideoElement>('video')
            : null;
        const videoSpace =
          !!targetVideo &&
          !!tpBody?.contains(targetVideo) &&
          controllablePopupVideos().includes(targetVideo);
        const nativeActivation =
          !videoSpace &&
          (event.key === ' ' || event.key === 'Enter') &&
          isNativeKeyTarget(event.target);
        if (videoSpace || (!nativeActivation && event.type === 'keypress')) {
          event.preventDefault();
        }
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
      return;
    }

    if (event.key === 'Tab' && isAbovePopupSurface(event.target)) {
      // Tab belongs to the settings panel / native dialog above.
      event.stopPropagation();
      event.stopImmediatePropagation();
      return;
    }
    if (event.key === 'Tab') {
      // Focus trap: keep Tab cycling inside the modal.
      const focusables = Array.from(
        tpModal.querySelectorAll<HTMLElement>(
          // Same typing surfaces isTypingInPopup recognises:
          // omitting input/contenteditable/textbox left them
          // unreachable by Tab and broke the trap boundary
          // when focus sat in one (audit 0.9.43 P3-1).
          'a[href], button:not([disabled]), video[controls], ' +
            'input:not([disabled]), textarea:not([disabled]), ' +
            'select:not([disabled]), [contenteditable="true"], ' +
            '[contenteditable=""], [role="textbox"], ' +
            '[role="combobox"], [role="searchbox"], [tabindex]',
        ),
      ).filter((el) => {
        // Explicit tabindex<0 opts out; a contenteditable /
        // textbox surface without one is tabbable in browsers
        // even where tabIndex reports -1 (jsdom).
        const explicitTab = el.getAttribute('tabindex');
        if (explicitTab !== null && parseInt(explicitTab, 10) < 0) return false;
        if (
          el.tabIndex < 0 &&
          !el.matches(
            '[contenteditable="true"], [contenteditable=""], ' +
              '[role="textbox"], [role="combobox"], [role="searchbox"]',
          )
        ) {
          return false;
        }
        if (el.hidden || el.closest('[hidden]')) return false;
        if (
          el instanceof HTMLInputElement &&
          el.type === 'hidden'
        ) {
          return false;
        }
        try {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        } catch {
          /* keep it */
        }
        return true;
      });
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Element && tpModal.contains(active);
      if (event.shiftKey && (!inside || active === first || active === tpModal)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
      return;
    }

    // Typing in a popup field: keys belong to the field, shielded
    // from X's document-level shortcut handler.
    if (isTypingInPopup(event.target)) {
      event.stopPropagation();
      event.stopImmediatePropagation();
      return;
    }
    // Popup video keys: f = fullscreen, m = mute, Space/k =
    // play/pause toggle (X's native player shortcuts, which the
    // generic printable-key swallow / scroll-key handling below
    // used to eat — Space scrolled the popup body instead of
    // pausing). Acts only on a visible focal-scope video with a
    // source (controllablePopupVideos): the target video when it
    // is one, else the playing / most-visible one. A quoted,
    // hidden or source-less target video is never claimed and
    // never redirects the key to another video. A layer above
    // the popup (settings/native dialog) keeps its keys; with
    // no controllable video, f/m/k fall through to the swallow
    // and Space to body scrolling. Space on a focused button/link/
    // slider still activates that control — only a video target
    // or a non-interactive target toggles playback, and
    // Shift+Space keeps its scroll-up meaning.
    const spaceOnControl =
      event.key === ' ' &&
      event.target instanceof Element &&
      !event.target.closest('video') &&
      !!event.target.closest(
        'button, a[href], input, textarea, select, ' +
          '[contenteditable="true"], [role="button"], [role="link"], ' +
          '[role="radio"], [role="slider"], [role="tab"], ' +
          '[role="menuitem"], [role="option"]',
      );
    if (
      (event.key === 'f' || event.key === 'F' ||
        event.key === 'm' || event.key === 'M' ||
        event.key === 'k' || event.key === 'K' ||
        (event.key === ' ' && !event.shiftKey && !spaceOnControl)) &&
      !isAbovePopupSurface(event.target) &&
      tpBody
    ) {
      const videos = controllablePopupVideos();
      const targetVideo =
        event.target instanceof Element
          ? event.target.closest<HTMLVideoElement>('video')
          : null;
      // A video target that is not controllable (quoted scope,
      // hidden/zero-size, no source) keeps its native behaviour;
      // do not retarget the key at the focal video.
      const video =
        targetVideo && tpBody.contains(targetVideo)
          ? videos.includes(targetVideo)
            ? targetVideo
            : null
          : videos.find((v) => !v.paused && !v.ended) || videos[0];
      if (video) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (event.key === 'm' || event.key === 'M') {
          video.muted = !video.muted;
          if (!video.muted && video.volume === 0) video.volume = 1;
        } else if (
          event.key === 'k' || event.key === 'K' || event.key === ' '
        ) {
          if (video.paused || video.ended) playCloneVideo(video);
          else video.pause();
        } else if (document.fullscreenElement) {
          try {
            const exited = document.exitFullscreen() as
              | Promise<void>
              | undefined;
            exited?.catch?.(() => {});
          } catch {
            /* fullscreen unavailable */
          }
        } else {
          try {
            const entered = video.requestFullscreen?.() as
              | Promise<void>
              | undefined;
            if (entered && typeof entered.catch === 'function') {
              entered.catch(() => {});
            } else if (!video.requestFullscreen) {
              const webkit = (
                video as HTMLVideoElement & {
                  webkitEnterFullscreen?: () => void;
                }
              ).webkitEnterFullscreen;
              webkit?.call(video);
            }
          } catch {
            /* fullscreen unavailable / not allowed */
          }
        }
        return;
      }
    }
    // Native control keys (Space/Enter/arrows on a focused popup
    // button, link, video, slider, radio): shield, do not prevent.
    if (
      isNativeKeyTarget(event.target) &&
      (POPUP_SCROLL_KEYS.has(event.key) || event.key === 'Enter')
    ) {
      event.stopPropagation();
      event.stopImmediatePropagation();
      return;
    }
    // Scroll keys scroll the popup body (or a horizontal carousel
    // under the target), never the background timeline.
    if (POPUP_SCROLL_KEYS.has(event.key) && tpBody) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const page = Math.max(120, tpBody.clientHeight * 0.9);
      if (event.key === 'ArrowDown') tpBody.scrollTop += 48;
      else if (event.key === 'ArrowUp') tpBody.scrollTop -= 48;
      else if (event.key === 'PageDown' || (event.key === ' ' && !event.shiftKey)) {
        tpBody.scrollTop += page;
      } else if (event.key === 'PageUp' || (event.key === ' ' && event.shiftKey)) {
        tpBody.scrollTop -= page;
      } else if (event.key === 'Home') tpBody.scrollTop = 0;
      else if (event.key === 'End') tpBody.scrollTop = tpBody.scrollHeight;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const dir = event.key === 'ArrowRight' ? 1 : -1;
        let node =
          event.target instanceof Element ? event.target : null;
        let scrolled = false;
        while (node && node !== tpBody) {
          const el = node as HTMLElement;
          if (el.scrollWidth > el.clientWidth + 4) {
            el.scrollLeft += dir * Math.max(120, el.clientWidth * 0.8);
            scrolled = true;
            break;
          }
          node = node.parentElement;
        }
        if (!scrolled) tpBody.scrollLeft += dir * 120;
      }
      return;
    }
    // Every other unmodified printable key is an X shortcut
    // candidate (l/r/n///j/k/g/b/m/s/t/./?/…): swallow it whole.
    if (event.key.length === 1) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      return;
    }
    // Remaining named keys (Insert, Delete outside fields, media
    // keys, …): keep them from the background page.
    if (!isNativeKeyTarget(event.target)) {
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
  };
  document.addEventListener('keydown', handler, true);
  document.addEventListener('keyup', handler, true);
  document.addEventListener('keypress', handler, true);
}

function ensureTweetPopup(): void {
  if (tpOverlay) return;
  tpOverlay = document.createElement('div');
  tpOverlay.className = 'omx-tweet-popup';
  tpOverlay.hidden = true;
  tpOverlay.style.overscrollBehavior = 'contain';
  tpModal = document.createElement('div');
  tpModal.className = 'omx-tp-modal';
  tpModal.setAttribute('role', 'dialog');
  tpModal.setAttribute('aria-modal', 'true');
  tpModal.setAttribute('aria-labelledby', 'omx-tp-title');
  // Programmatically focusable (not in Tab order): initial focus
  // lands on the modal, not the close button, so Space pauses a
  // popup video instead of activating "close" (real X phaseAL).
  tpModal.tabIndex = -1;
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
  head.append(tpTitle, closeBtn);
  tpBody = document.createElement('div');
  tpBody.className = 'omx-tp-body';
  // Inline (styles.ts is not the only place this must hold): scroll
  // chaining out of the popup body into the timeline is refused.
  tpBody.style.overscrollBehavior = 'contain';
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
  // Wheel/touch scroll lock: gestures on the overlay/head/foot, or
  // at the tpBody scroll boundary, are refused instead of chaining
  // into the background timeline. Horizontal wheel over a carousel
  // that can still move that way is left to the carousel.
  const canScrollBody = (deltaY: number): boolean => {
    if (!tpBody) return false;
    if (deltaY < 0) return tpBody.scrollTop > 0;
    if (deltaY > 0) {
      return tpBody.scrollTop + tpBody.clientHeight < tpBody.scrollHeight - 1;
    }
    return false;
  };
  tpOverlay.addEventListener(
    'wheel',
    (event) => {
      event.stopPropagation();
      const target = event.target;
      const inBody =
        target instanceof Element && !!tpBody?.contains(target);
      if (!inBody) {
        event.preventDefault();
        return;
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0) {
        let node: Element | null = target as Element;
        while (node && node !== tpBody) {
          const el = node as HTMLElement;
          if (el.scrollWidth > el.clientWidth + 4) {
            const canMove =
              event.deltaX < 0
                ? el.scrollLeft > 0
                : el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
            if (canMove) return;
            break;
          }
          node = node.parentElement;
        }
        // No horizontal room: do not chain to the background.
        event.preventDefault();
        return;
      }
      if (!canScrollBody(event.deltaY)) event.preventDefault();
    },
    { capture: true, passive: false },
  );
  let touchStartY: number | null = null;
  tpOverlay.addEventListener(
    'touchstart',
    (event) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    },
    { capture: true, passive: true },
  );
  tpOverlay.addEventListener(
    'touchmove',
    (event) => {
      event.stopPropagation();
      const target = event.target;
      const inBody =
        target instanceof Element && !!tpBody?.contains(target);
      if (!inBody || touchStartY === null) {
        event.preventDefault();
        return;
      }
      const y = event.touches[0]?.clientY;
      if (typeof y !== 'number') return;
      // Finger moving up scrolls content down (deltaY > 0).
      if (!canScrollBody(touchStartY - y)) event.preventDefault();
    },
    { capture: true, passive: false },
  );
  // Drag-select guard state for the click handler below: a press
  // that travelled is a text selection, not a quote/reply click.
  let overlayPointerDown: { x: number; y: number } | null = null;
  tpOverlay.addEventListener(
    'pointerdown',
    (event) => {
      overlayPointerDown = { x: event.clientX, y: event.clientY };
    },
    true,
  );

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
      const root =
        arrowBtn?.closest(ARTICLE_SELECTOR) ??
        target.closest(ARTICLE_SELECTOR);
      const arrow =
        root && arrowBtn
          ? carouselArrowsOf(root).find((a) => a.el === arrowBtn)
          : undefined;
      if (root && arrow && arrowBtn) {
        // Own vs quoted carousel: page the arrow's media scope,
        // not the whole clone (first carousel won before). Claim
        // the press only when paging actually happens: an
        // aria-label prefix match ("Next video", …) with no
        // carousel behind it must keep its native behaviour
        // instead of becoming a dead button (audit 0.9.41 #8).
        if (scrollCarousel(mediaScopeOf(root, arrowBtn), arrow.dir)) {
          event.preventDefault();
          event.stopPropagation();
          carouselPointerBtn = arrowBtn;
          carouselPointerUntil = Date.now() + 700;
          return;
        }
      }
      // Carousel dots: pointer-events:none at rest, so the press
      // lands on the media under the dot — geometry-hit-test.
      // A travelled press is a drag-select / swipe, not a dot tap.
      if (!root) return;
      const travelled =
        overlayPointerDown !== null &&
        Math.hypot(
          event.clientX - overlayPointerDown.x,
          event.clientY - overlayPointerDown.y,
        ) > 8;
      if (travelled) return;
      const dot = carouselDotAt(root, event.clientX, event.clientY);
      if (!dot) return;
      if (scrollCarouselTo(mediaScopeOf(root, dot.el), dot.index)) {
        event.preventDefault();
        event.stopPropagation();
        carouselPointerBtn = dot.el;
        carouselPointerUntil = Date.now() + 700;
      }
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
      // Comment translation toggle owns its click (preventDefault
      // in its own handler); the capture shield below would
      // stopPropagation before it ever runs.
      if (target.closest('.omx-tp-comment-translate-toggle')) return;
      // Own … overflow menu button (re-injected into the clone by
      // inline.ts), other inline buttons, the caret and the own
      // translation toggle own their click: the carousel-dot
      // geometry hit-test / card handling below must not claim a
      // press that lands on them (click-through to paging / quote
      // navigation instead of opening the menu).
      if (
        target.closest(
          '[data-omx-more], .omx-inline-btn, [data-testid="caret"], ' +
            '.omx-tp-own-translate',
        )
      ) {
        return;
      }
      // Drag-select guard: selecting text inside a quoted card,
      // article card or reply row must not navigate on mouseup.
      // Both signals are checked — a live non-collapsed selection
      // intersecting the click target, and press travel distance
      // (the selection may already have collapsed by click time).
      const inNavigableCard = !!target.closest(
        '[data-omx-quote-url], [data-omx-article-url], .omx-tp-comment',
      );
      if (inNavigableCard) {
        const travelled =
          overlayPointerDown !== null &&
          Math.hypot(
            event.clientX - overlayPointerDown.x,
            event.clientY - overlayPointerDown.y,
          ) > 8;
        let selecting: boolean = false;
        try {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim()) {
            selecting = !!(
              (sel.anchorNode !== null &&
                tpOverlay?.contains(sel.anchorNode)) ||
              (sel.focusNode !== null && tpOverlay?.contains(sel.focusNode))
            );
            if (selecting && sel.rangeCount > 0) {
              try {
                selecting = sel.getRangeAt(0).intersectsNode(target);
              } catch {
                /* keep the anchor/focus verdict */
              }
            }
          }
        } catch {
          /* selection API unavailable: travel distance still guards */
        }
        if (travelled || selecting) {
          overlayPointerDown = null;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      overlayPointerDown = null;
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
        if (
          root &&
          arrow &&
          scrollCarousel(mediaScopeOf(root, arrowBtn), arrow.dir)
        ) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      // Carousel dots (keyboard/synthetic click, or a click whose
      // target is the media under a pointer-events:none dot):
      // geometry-hit-test before anchor/card handling so the dot
      // press pages instead of opening the lightbox. The trailing
      // click after a pointerup-paged dot is swallowed above via
      // carouselPointerBtn when its target is the dot itself; a
      // media-target trailing click is caught here by the same
      // suppression window.
      {
        const root = target.closest(ARTICLE_SELECTOR);
        const dot = root
          ? carouselDotAt(root, event.clientX, event.clientY)
          : null;
        if (root && dot) {
          if (
            carouselPointerBtn === dot.el &&
            Date.now() < carouselPointerUntil
          ) {
            // Trailing click of a pointerup-paged dot: swallow.
            carouselPointerBtn = null;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (scrollCarouselTo(mediaScopeOf(root, dot.el), dot.index)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
      }
      const anchor = target.closest<HTMLAnchorElement>('a[href]');
      if (anchor) {
        // Clone anchors come from X's DOM; a javascript:/data:
        // href must not execute/navigate from inside the popup.
        if (!safeHttpUrl(anchor.href)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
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
      // Resolve at click time: a pending card still carrying the
      // outer permalink placeholder must open the quoted post
      // once TweetDetail has supplied it, even if the attribute
      // update was missed (reclone race).
      const pending =
        card.hasAttribute('data-omx-quote-pending') ||
        card.hasAttribute('data-omx-article-pending');
      const url =
        pending && currentCtx?.quotedPermalink
          ? currentCtx.quotedPermalink
          : articleCard
            ? card.dataset.omxArticleUrl
            : card.dataset.omxQuoteUrl;
      const safeUrl = safeHttpUrl(url);
      if (!safeUrl) return;
      event.preventDefault();
      event.stopPropagation();
      const link = document.createElement('a');
      link.href = safeUrl;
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
  // Rebuilt from the id, not link.href: the chosen link can be a
  // /photo/1 or /video/1 media view, and the footer's "open
  // original" must land on the post, not the media viewer (P1).
  // statusIdentityOf falls back to a DOM status link when
  // tweetIdOf comes up empty, so the footer/card targets land
  // on the post instead of x.com/home (audit 0.9.43 P2-4); the
  // recovered id also drives comment loading.
  const { id, url: statusUrl } = statusIdentityOf(article);
  const ctx: PopupCtx = {
    gen: ++openGen,
    article,
    id,
    identity: postIdentity(article),
    statusUrl,
    clone: null,
    focalText: null,
    focalVideoUrl: null,
    focalMedia: [],
    focalEntities: [],
    quotedMedia: [],
    quotedText: null,
    quotedEntities: [],
    quotedPermalink: null,
    focalTranslatedText: null,
    focalSourceLanguage: null,
    quotedTranslatedText: null,
    quotedSourceLanguage: null,
    focalShowingTranslated: false,
    quotedShowingTranslated: false,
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
    // detectXTheme skips transparent layers (alpha < 0.5): a
    // transparent body rgba(0,0,0,0) read as black here and gave
    // a black modal under dark-theme text (audit B2).
    const m = (detectXTheme()?.cssBackground || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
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
    if (!stillSamePost(article, ctx.identity)) return;
    // A native menu/dialog may have opened during the pending
    // (250ms double-click / 120ms show-more) window, after the
    // timeline click already passed the overlay check: opening
    // now would strand it over the popup, so re-check at show
    // time and drop this open instead.
    if (nativeOverlayOpen()) return;
    const clone = cloneArticleIntoPopup(ctx, tpBody);
    ctx.clone = clone;
    attachComments(ctx, tpBody);
    tpOverlay.hidden = false;
    lockBackgroundScroll();
    // tpBody is reused across popups; without this the new popup
    // opens at the previous popup's scroll position with the
    // author/body offscreen (live 2026-12-15, 5/7 popups).
    tpBody.scrollTop = 0;
    tpModal?.focus({ preventScroll: true });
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
  // A successful (re)load clears every trace of a previous
  // failure: the error note plus the retry / open-in-X residue
  // (audit P3-3 — load-more retry success used to leave the
  // error note up forever, and retrying via the load-more
  // button itself left retry/open behind too).
  const clearError = (): void => {
    note.textContent = '';
    note.remove();
    comments.querySelector('.omx-tp-comments-retry')?.remove();
    comments.querySelector('.omx-tp-comments-open')?.remove();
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
        clearError();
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
        ctx.focalMedia = page.focalMedia ?? [];
        ctx.focalEntities = page.focalEntities ?? [];
        ctx.quotedMedia = page.quotedMedia ?? [];
        ctx.quotedText = page.quotedText ?? null;
        ctx.quotedEntities = page.quotedEntities ?? [];
        ctx.quotedPermalink = page.quotedPermalink;
        ctx.focalTranslatedText = page.focalTranslatedText ?? null;
        ctx.focalSourceLanguage = page.focalSourceLanguage ?? null;
        ctx.quotedTranslatedText = page.quotedTranslatedText ?? null;
        ctx.quotedSourceLanguage = page.quotedSourceLanguage ?? null;
        if (ctx.clone) {
          updatePendingCardUrls(ctx.clone, page.quotedPermalink);
          applyFocalContent(ctx.clone, page.focalText, page.focalVideoUrl, ctx.focalMedia, ctx.focalEntities, ctx.quotedMedia, ctx.quotedText, ctx.quotedEntities, focalContentOpts(ctx));
        }
        clearError();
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

const LANGUAGE_NAMES: Record<string, string> = {
  en: '英语', ja: '日语', ko: '韩语', zh: '中文', es: '西班牙语',
  fr: '法语', de: '德语', pt: '葡萄牙语', ru: '俄语', ar: '阿拉伯语',
  hi: '印地语', id: '印尼语', tr: '土耳其语', it: '意大利语',
  nl: '荷兰语', pl: '波兰语', uk: '乌克兰语', th: '泰语',
  vi: '越南语', fa: '波斯语', ur: '乌尔都语', bn: '孟加拉语',
  ta: '泰米尔语', te: '泰卢固语', mr: '马拉地语', he: '希伯来语',
  el: '希腊语', sv: '瑞典语', da: '丹麦语', fi: '芬兰语',
  no: '挪威语', cs: '捷克语', hu: '匈牙利语', ro: '罗马尼亚语',
  ms: '马来语', tl: '菲律宾语',
};

function languageName(code: string | undefined): string {
  if (!code) return '';
  return LANGUAGE_NAMES[code.toLowerCase()] || code;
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
  const avatarUrl = safeHttpUrl(reply.avatarUrl);
  if (avatarUrl) {
    const avatar = document.createElement('img');
    avatar.className = 'omx-tp-comment-avatar';
    avatar.src = avatarUrl;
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
  // Native detail auto-shows X's Grok translation for foreign
  // replies (翻译自 英语 / 显示原文); popup comments rendered from
  // TweetDetail used to always show the original text with no
  // toggle (phaseAM live check). Default to the translation,
  // toggle back to the original in place.
  const hasTranslation = Boolean(
    reply.translatedText && reply.translatedText !== reply.text,
  );
  let showingTranslated = hasTranslation;
  text.textContent = showingTranslated
    ? (reply.translatedText as string)
    : reply.text;
  main.appendChild(text);
  if (hasTranslation) {
    const chrome = document.createElement('div');
    chrome.className = 'omx-tp-comment-translate';
    const from = document.createElement('span');
    // source_language may be absent while the translation is
    // real (audit P2-4): generic label instead of "翻译自 ".
    const sourceName = languageName(reply.sourceLanguage);
    from.textContent = sourceName
      ? t('settings.popup.translatedFrom', { lang: sourceName })
      : t('settings.popup.showTranslation') === 'Show translation'
        ? 'Translated'
        : '已翻译';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'omx-tp-comment-translate-toggle';
    toggle.textContent = t('settings.popup.showOriginal');
    toggle.addEventListener('click', (event) => {
      // Inside the comment <a>: never navigate on toggle.
      event.preventDefault();
      event.stopPropagation();
      showingTranslated = !showingTranslated;
      text.textContent = showingTranslated
        ? (reply.translatedText as string)
        : reply.text;
      from.hidden = !showingTranslated;
      toggle.textContent = showingTranslated
        ? t('settings.popup.showOriginal')
        : t('settings.popup.showTranslation');
    });
    chrome.append(from, toggle);
    main.appendChild(chrome);
  }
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
  if (
    el.querySelector(POST_TEXT_SELECTOR) ||
    el.querySelector('.x-engagement-button') ||
    el.querySelector('a[href*="/status/"] time') ||
    el.querySelector('[role="radio"]')
  ) {
    return false;
  }
  // Article/link cards hold title + excerpt beside the cover, in
  // plain divs none of the selectors above match: syncing shell/
  // ratio tags onto the card container aspect-squeezed it to the
  // cover ratio and title/summary overflowed under the engagement
  // bar (phaseAO). Any content text outside player chrome — a
  // short title included, no length threshold (audit 0.9.43
  // P1-1) — means this ancestor is content, not a media shell.
  // Shared structural guard with mediaFrames (P2-2: new-DOM
  // player chrome has no testid to key on).
  return !hasContentTextOutsidePlayer(el);
}

// True when el holds a post photo / another video outside branch
// (a sibling media item that must remain clickable).
function hasOtherMedia(el: Element, branch: Element): boolean {
  for (const m of el.querySelectorAll('video, img')) {
    if (branch.contains(m)) continue;
    if (m.tagName === 'VIDEO') return true;
    if ((m as HTMLElement).classList?.contains('omx-video-poster')) continue;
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


// --- Clone media identity / GIF handling -------------------------
// A cloned <video> is matched to its TweetDetail media item by
// poster identity (the thumb id in the poster URL / media key),
// never by "first video in the clone": a quoted post's video or a
// second focal video must not receive the first video's mp4.
function mediaKeyFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(
    /(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb|media|card_img)\/([^/?#]+)/,
  );
  if (m) return m[1].replace(/\.[a-z0-9]+$/i, '');
  const v = url.match(/\/video\/([^/?#]+)/);
  return v ? v[1] : null;
}

function isGifVideo(video: HTMLVideoElement): boolean {
  if (video.dataset.omxMediaKind === 'animated_gif') return true;
  const poster = video.getAttribute('poster') || video.poster || '';
  if (/tweet_video_thumb\//.test(poster)) return true;
  const label = `${video.getAttribute('aria-label') || ''} ${video.title || ''}`;
  if (/\bGIF\b/i.test(label)) return true;
  // X renders GIFs as muted looping autoplaying <video> with no
  // controls; a regular video is never loop+muted+autoplay at once.
  return video.loop && video.muted && video.hasAttribute('autoplay');
}

function playCloneVideo(video: HTMLVideoElement): void {
  try {
    const played = video.play() as unknown as Promise<void> | undefined;
    if (played && typeof played.catch === 'function') {
      played.catch(() => {});
    }
  } catch {
    /* jsdom / autoplay policy: poster + click-to-play remain */
  }
}

// GIFs keep X's behaviour in the popup: muted, looping, inline,
// autoplaying, no native controls. Regular videos get native
// controls and never autoplay.
function applyVideoKind(
  video: HTMLVideoElement,
  kind: 'video' | 'animated_gif',
): void {
  video.dataset.omxMediaKind = kind;
  if (kind === 'animated_gif') {
    video.loop = true;
    video.muted = true;
    video.setAttribute('muted', '');
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.autoplay = true;
    video.setAttribute('autoplay', '');
    video.controls = false;
    video.preload = 'auto';
    if (video.src) playCloneVideo(video);
  } else {
    video.removeAttribute('autoplay');
    video.autoplay = false;
    video.controls = true;
    video.preload = 'metadata';
  }
}

// Popup media caps: the clone inherits timeline frames sized for
// the widened centre column, so at 66.7vw a 679px-natural photo
// rendered 852px (upscaled, filling the first screen, live
// 2026-12-15). Tag each frame with its media's natural width and
// aspect ratio; CSS caps frame width at min(64vw, natural, 680px,
// 52vh * ratio) and derives height from aspect-ratio, so a
// portrait clone shrinks instead of letterboxing in a fixed
// 680x52vh box (fill 0.354, phaseAB v0.9.40).
function tagCloneMediaSize(
  clone: Element,
  media: HTMLElement,
  naturalW: number,
  naturalH: number,
): void {
  if (!(naturalW > 0)) return;
  const ratio =
    naturalH > 0 && naturalW / naturalH >= 0.1 && naturalW / naturalH <= 10
      ? naturalW / naturalH
      : null;
  // Tag every ancestor with natural width: mediaFrames may (re)tag
  // the frame only after cloning, and CSS vars inherit downward,
  // so the frame must carry the value itself whenever it gets its
  // class. The ratio var/class go only on frame/shell ancestors:
  // spraying them on shared ancestors would let the last carousel
  // slide's ratio inherit into the multi frame, whose ratio is
  // the container's, not a slide's.
  let node: HTMLElement | null = media;
  while (node && node !== clone) {
    // Shared ancestors (carousel track/frame) keep the MAX
    // natural width, not the last photo's.
    const prev = parseFloat(node.style.getPropertyValue('--omx-natural-w')) || 0;
    if (naturalW > prev) node.style.setProperty('--omx-natural-w', `${naturalW}px`);
    if (
      node.classList.contains('omx-media-frame') ||
      node.classList.contains('omx-media-shell')
    ) {
      if (node.classList.contains('omx-multi-photo')) {
        // Multi frame ratio is the container's: keep the cloned
        // classify verdict, or derive it from the container's own
        // inline px / spacer / computed aspect when classify had
        // no verdict to clone.
        if (!node.style.getPropertyValue('--omx-frame-ratio-num')) {
          const containerRatio = cloneContainerRatio(node);
          if (containerRatio) {
            node.style.setProperty(
              '--omx-frame-ratio-num',
              String(Math.round(containerRatio * 1e6) / 1e6),
            );
            node.classList.add('omx-ratio-frame');
          }
        }
      } else if (ratio) {
        node.style.setProperty(
          '--omx-frame-ratio-num',
          String(Math.round(ratio * 1e6) / 1e6),
        );
        node.classList.add('omx-ratio-frame');
      }
    }
    node = node.parentElement;
  }
}

/** Container aspect of a multi frame in the clone (inline px,
 *  direct padding-bottom spacer, computed aspect-ratio), mirroring
 *  mediaFrames' container sources. Null when none is readable. */
function cloneContainerRatio(frame: HTMLElement): number | null {
  const sane = (r: number): number | null =>
    Number.isFinite(r) && r >= 0.1 && r <= 10 ? r : null;
  const iw = parseFloat(frame.style.width);
  const ih = parseFloat(frame.style.height);
  if (frame.style.width.endsWith('px') && frame.style.height.endsWith('px') && iw > 0 && ih > 0) {
    const ratio = sane(iw / ih);
    if (ratio) return ratio;
  }
  for (const el of [frame, ...Array.from(frame.children) as HTMLElement[]]) {
    const pct = parseFloat(el.style?.paddingBottom || '');
    if ((el.style?.paddingBottom || '').endsWith('%') && pct > 0) {
      const ratio = sane(100 / pct);
      if (ratio) return ratio;
    }
  }
  // Descendant spacer shell (old-DOM outer spacer inside the
  // frame): its parent must hold every medium in the frame, so a
  // slide spacer never becomes the container ratio.
  const media = Array.from(
    frame.querySelectorAll('video, img[src*="pbs.twimg.com/media/"]'),
  );
  for (const spacer of frame.querySelectorAll<HTMLElement>(
    'div[style*="padding-bottom"]',
  )) {
    const pct = parseFloat(spacer.style.paddingBottom || '');
    const parent = spacer.parentElement;
    if (
      spacer.style.paddingBottom.endsWith('%') &&
      pct > 0 &&
      parent &&
      media.length > 0 &&
      media.every((m) => parent.contains(m))
    ) {
      const ratio = sane(100 / pct);
      if (ratio) return ratio;
    }
  }
  try {
    const value = (getComputedStyle(frame).aspectRatio || '').trim();
    const parts = value.split('/').map((p) => parseFloat(p));
    if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
      return sane(parts[0] / parts[1]);
    }
    if (parts.length === 1) return sane(parts[0]);
  } catch {
    /* jsdom / detached: inline sources only */
  }
  return null;
}

/**
 * Sync clone ancestors with the frame (phaseAC round 2): the
 * portrait popup clone's frame was 238x424 inside an untagged
 * 285x134 overflow-hidden player ancestor, so only a strip was
 * visible. Timeline classification now climbs through those
 * ancestors, but a clone taken before classification (or from an
 * older tag set) still carries them untagged. Tag every
 * media-only ancestor above an outermost frame as a shell/cap and
 * copy the frame's ratio/multi/natural-width verdict onto it, so
 * the popup width/aspect rules size the whole chain as one box
 * and nothing clips the frame. Stops at post chrome (text, time
 * link, action bar, quote card) and at ancestors holding sibling
 * media (a grid container must not inherit one cell's ratio).
 * Player layers inside the frame get the cap tag so the inner
 * chain fills the synced frame.
 */
function syncCloneMediaAncestors(clone: Element): void {
  clone
    .querySelectorAll<HTMLElement>(
      '[data-testid="videoComponent"], [data-testid="videoPlayer"], ' +
        '[data-testid="tweetPhoto"], [data-testid="placementTracking"]',
    )
    .forEach((el) => el.classList.add('omx-media-cap'));
  // A clone taken before any classification has no frame at all:
  // build one from the outermost media-only ancestor of each
  // video/poster, so the popup caps have a box to size.
  clone
    .querySelectorAll<HTMLElement>(
      'video, img[src*="pbs.twimg.com/amplify_video_thumb/"], ' +
        'img[src*="pbs.twimg.com/ext_tw_video_thumb/"], ' +
        'img[src*="pbs.twimg.com/tweet_video_thumb/"]',
    )
    .forEach((media) => {
      if (media.closest('.omx-media-frame, .omx-media-shell')) return;
      let outermost: HTMLElement | null = null;
      let node = media.parentElement;
      while (node && node !== clone) {
        if (
          node.getAttribute('role') === 'link' ||
          !isMediaOnly(node) ||
          hasOtherMedia(node, media)
        ) {
          break;
        }
        node.classList.add('omx-media-cap');
        outermost = node;
        node = node.parentElement;
      }
      outermost?.classList.add('omx-media-frame', 'omx-media-shell');
    });
  const frames = Array.from(
    clone.querySelectorAll<HTMLElement>('.omx-media-frame, .omx-media-shell'),
  ).filter(
    (frame) =>
      !frame.parentElement?.closest('.omx-media-frame, .omx-media-shell'),
  );
  for (const frame of frames) {
    let node = frame.parentElement;
    while (node && node !== clone) {
      if (
        node.getAttribute('role') === 'link' ||
        !isMediaOnly(node) ||
        hasOtherMedia(node, frame)
      ) {
        break;
      }
      node.classList.add('omx-media-shell', 'omx-media-cap');
      if (frame.classList.contains('omx-multi-photo')) {
        node.classList.add('omx-multi-photo');
      }
      const ratio = frame.style.getPropertyValue('--omx-frame-ratio-num');
      if (ratio && !node.style.getPropertyValue('--omx-frame-ratio-num')) {
        node.style.setProperty('--omx-frame-ratio-num', ratio);
        node.classList.add('omx-ratio-frame');
      }
      if (frame.classList.contains('omx-cover-frame')) {
        node.classList.add('omx-cover-frame');
      }
      const naturalW = frame.style.getPropertyValue('--omx-natural-w');
      if (naturalW && !node.style.getPropertyValue('--omx-natural-w')) {
        node.style.setProperty('--omx-natural-w', naturalW);
      }
      node = node.parentElement;
    }
  }
}

function prepareCloneMedia(clone: Element): void {
  // Shrink-to-content fit + dead-arrow tags were measured at
  // timeline/detail geometry; in the clone the frame caps at
  // 680px/52vh and slides resize with it, so the inherited fit
  // width could clip a now-scrollable carousel and inherited
  // hidden arrows could strand it. Strip both: classify
  // re-verdicts the clone at popup geometry (the clone article
  // mutation queues it), arrows live until then.
  clone.querySelectorAll<HTMLElement>('.omx-fit-frame').forEach((el) => {
    el.classList.remove('omx-fit-frame');
    el.style.removeProperty('--omx-frame-fit-w');
    el.style.removeProperty('--omx-frame-fit-h');
  });
  clone.querySelectorAll<HTMLElement>('.omx-arrow-hidden').forEach((el) => {
    el.classList.remove('omx-arrow-hidden');
  });
  // Quote-box shrink was measured at timeline column geometry;
  // in the clone the frame caps at 680px/52vh, so the inherited
  // box width could clip or over-shrink the card. Strip it:
  // classify re-verdicts the clone at popup geometry.
  clone.querySelectorAll<HTMLElement>('.omx-quote-box-capped').forEach((el) => {
    el.classList.remove('omx-quote-box-capped');
    el.style.removeProperty('--omx-quote-box-w');
  });
  syncCloneMediaAncestors(clone);
  clone.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    if (!/pbs\.twimg\.com\/(media|card_img|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(img.src)) return;
    if (/pbs\.twimg\.com\/(amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(img.src)) {
      img.classList.add('omx-video-poster');
    }
    if (img.naturalWidth > 0) {
      tagCloneMediaSize(clone, img, img.naturalWidth, img.naturalHeight);
    } else if (!img.complete) {
      // Poster/photo not loaded at clone time: tag on arrival
      // instead of leaving the frame at the fixed-box caps.
      img.addEventListener(
        'load',
        () => tagCloneMediaSize(clone, img, img.naturalWidth, img.naturalHeight),
        { once: true },
      );
    }
  });
  // Cloned <video> carries a dead blob: MSE source. Drop it (poster
  // shows); applyFocalContent swaps in each video's own direct mp4
  // once TweetDetail answers. GIFs keep autoplay/loop/muted so they
  // animate in the popup exactly as on the timeline.
  clone.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
    const gif = isGifVideo(video);
    const posterKey = mediaKeyFromUrl(
      video.getAttribute('poster') || video.poster,
    );
    if (posterKey) video.dataset.omxPosterKey = posterKey;
    applyVideoKind(video, gif ? 'animated_gif' : 'video');
    if ((video.src || '').startsWith('blob:')) video.removeAttribute('src');
    video.querySelectorAll('source').forEach((src) => {
      if ((src.src || '').startsWith('blob:')) src.remove();
    });
    // Ratio + natural width from the video's intrinsic size; the
    // direct mp4 swapped in later reports the same size on
    // loadedmetadata, and a poster (GIF tweet_video_thumb
    // included) covers the gap before metadata arrives, so the
    // frame geometry is consistent poster-first and playing.
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      tagCloneMediaSize(clone, video, video.videoWidth, video.videoHeight);
    } else {
      const posterUrl = video.getAttribute('poster') || video.poster;
      const frame = video.closest<HTMLElement>('.omx-media-frame, .omx-media-shell');
      const frameHasRatio = !!frame?.style.getPropertyValue('--omx-frame-ratio-num');
      const safePosterUrl = safeHttpUrl(posterUrl);
      if (safePosterUrl && !frameHasRatio) {
        const posterImg = new Image();
        posterImg.onload = () =>
          tagCloneMediaSize(clone, video, posterImg.naturalWidth, posterImg.naturalHeight);
        posterImg.src = safePosterUrl;
      }
    }
    video.addEventListener(
      'loadedmetadata',
      () => tagCloneMediaSize(clone, video, video.videoWidth, video.videoHeight),
      { once: true },
    );
    if (gif && video.src) playCloneVideo(video);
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
    // parent was the content root. Special clone controls inside
    // the branch (sensitive reveal, ALT badge, Space/community
    // note) are exempt and forced clickable: they are wired in
    // wireCloneControls and must not be click-through.
    const branch = videoOverlayBranch(video, clone);
    if (branch) {
      branch.querySelectorAll<HTMLElement>('*').forEach((el) => {
        if (el === video || el.contains(video)) return;
        if (isSpecialCloneControl(el)) {
          el.style.setProperty('pointer-events', 'auto', 'important');
          return;
        }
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
      const isGif = video.dataset.omxMediaKind === 'animated_gif';
      const rect = video.getBoundingClientRect();
      if (!isGif && event.clientY > rect.bottom - 44) return;
      event.preventDefault();
      event.stopPropagation();
      if (!video.src && !video.querySelector('source[src]')) {
        // No playable source (quoted video, or TweetDetail has not
        // answered / failed): a quoted video opens the quoted post
        // instead of sitting dead; a focal video waits for its mp4.
        const quoteCard = video.closest<HTMLElement>(
          '[data-omx-quote-url], [data-omx-article-url]',
        );
        // Fresh at click time, like the card handler: a pending
        // placeholder must not open the outer post once the
        // quoted permalink is known.
        const pending = !!(
          quoteCard?.hasAttribute('data-omx-quote-pending') ||
          quoteCard?.hasAttribute('data-omx-article-pending')
        );
        const url =
          pending && currentCtx?.quotedPermalink
            ? currentCtx.quotedPermalink
            : quoteCard?.dataset.omxQuoteUrl ||
              quoteCard?.dataset.omxArticleUrl;
        const safeUrl = safeHttpUrl(url);
        if (safeUrl) window.open(safeUrl, '_blank', 'noopener');
        return;
      }
      if (video.paused) playCloneVideo(video);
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
  'Mostrar original', 'Mostrar o original', "Afficher l'original",
  'Afficher le texte original', 'Original anzeigen', 'Mostra originale',
  'Показать оригинал', 'إظهار الأصل', 'Orijinali göster', 'मूल देखें',
  'Tampilkan asli', 'Origineel weergeven', 'Pokaż oryginał',
  'Показати оригінал', 'Hiển thị bản gốc', 'แสดงต้นฉบับ',
  'Visa original', 'Vis original', 'Näytä alkuperäinen',
  'Zobrazit originál', 'Εμφάνιση πρωτοτύπου', 'הצג מקור',
  'نمایش اصل', 'اصل دکھائیں', 'মূল দেখুন', 'Ipakita ang orihinal',
  'Tunjukkan asal', 'Afișează originalul', 'Eredeti megjelenítése',
];
const TRANSLATE_TO_TRANSLATED_LABELS = [
  '显示翻译', '顯示翻譯', 'Show translation', '翻訳を表示', '번역 보기',
  'Mostrar traducción', 'Mostrar tradução', 'Afficher la traduction',
  'Übersetzung anzeigen', 'Mostra traduzione', 'Показать перевод',
  'إظهار الترجمة', 'Çeviriyi göster', 'अनुवाद देखें',
  'Tampilkan terjemahan', 'Vertaling weergeven', 'Pokaż tłumaczenie',
  'Показати переклад', 'Hiển thị bản dịch', 'แสดงคำแปล',
  'Visa översättning', 'Vis oversættelse', 'Näytä käännös',
  'Zobrazit překlad', 'Εμφάνιση μετάφρασης', 'הצג תרגום',
  'نمایش ترجمه', 'ترجمہ دکھائیں', 'অনুবাদ দেখুন', 'Ipakita ang salin',
  'Tunjukkan terjemahan', 'Afișează traducerea', 'Fordítás megjelenítése',
];
const TRANSLATED_FROM_RE =
  /^(翻译自|翻譯自|Translated from|翻訳元|번역됨|Traducido del|Traduzido do|Traduit de|Übersetzt aus|Tradotto da|Переведено с|مترجم من|.*dilinden çevrildi|से अनुवादित|Diterjemahkan dari|Vertaald uit|Przetłumaczono z|Перекладено з|Đã dịch từ|แปลจาก|Översatt från|Oversat fra|Käännetty|Přeloženo z|Μεταφράστηκε από|תורגם מ|ترجمه‌شده از|سے ترجمہ|থেকে অনূদিত|Isinalin mula|Diterjemah dari|Tradus din|Fordítva)/;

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
  const isLocal = scopeChecker(root);
  let showingTranslated = false;
  let hasChrome = false;
  let toggle: HTMLElement | null = null;
  let toggleLabel = '';
  for (const el of root.querySelectorAll('*')) {
    if (el.children.length !== 0) continue;
    if (!isLocal(el)) continue;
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

// True when el belongs to `root`'s own post, not a nested quoted
// post / quote card inside root. Works for the focal clone, a
// quoted scope inside it, and the original article (whose quote
// card carries no data-omx-* marking, so the quoted regions are
// excluded explicitly). The regions come from the one shared
// determination (quotedRegionsForPopup: core quotedRegionsOf/isQuoteCard,
// pure-media quotes included, plus the legacy plain-block card),
// so focal media/controls can never claim the quote's — and the
// quote's controls are wired in their own scope, not as outer
// controls (audit 0.9.41 #2). The checker computes the regions
// once per root.
function scopeChecker(root: Element): (el: Element) => boolean {
  let quoted: Element[] = [];
  try {
    quoted = quotedRegionsForPopup(root);
  } catch {
    quoted = [];
  }
  return (el: Element): boolean => {
    if (el === root) return true;
    if (!root.contains(el)) return false;
    if (quoted.some((region) => region !== root && region.contains(el))) {
      return false;
    }
    let node = el.parentElement;
    while (node && node !== root) {
      if (
        node.matches(ARTICLE_SELECTOR) ||
        node.hasAttribute('data-omx-quote-url') ||
        node.hasAttribute('data-omx-article-url')
      ) {
        return false;
      }
      node = node.parentElement;
    }
    return true;
  };
}


// --- Rich long-text rendering -----------------------------------
// Replacing a truncated clone's text with focalText via textContent
// destroyed every link/@/hashtag, emoji image and paragraph break
// React had rendered. Instead the full text is re-rendered from
// TweetDetail entities (indices validated against the text), with
// anchor classes / emoji images harvested from the clone itself so
// the result keeps X's own styling, and a strict tokeniser as
// fallback for entities the payload did not carry. All user text
// goes through textContent / createTextNode, never innerHTML.
interface HarvestedTextChrome {
  anchorClassByKind: Record<string, string>;
  anchorByText: Map<string, { href: string; className: string }>;
  emojiByAlt: Map<string, HTMLImageElement>;
}

function harvestTextChrome(textEl: Element): HarvestedTextChrome {
  const anchorClassByKind: Record<string, string> = {};
  const anchorByText = new Map<string, { href: string; className: string }>();
  textEl.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
    const text = (a.textContent || '').trim();
    if (text && !anchorByText.has(text)) {
      anchorByText.set(text, { href: a.href, className: a.className });
    }
    const href = a.getAttribute('href') || '';
    const kind = /^\/[A-Za-z0-9_]+$/.test(href)
      ? 'mention'
      : /\/hashtag\//.test(href)
        ? 'hashtag'
        : /search\?q=%24|cashtag/.test(href)
          ? 'cashtag'
          : 'url';
    if (!anchorClassByKind[kind] && a.className) {
      anchorClassByKind[kind] = a.className;
    }
  });
  const emojiByAlt = new Map<string, HTMLImageElement>();
  textEl.querySelectorAll<HTMLImageElement>('img[alt]').forEach((img) => {
    if (img.alt && !emojiByAlt.has(img.alt)) emojiByAlt.set(img.alt, img);
  });
  return { anchorClassByKind, anchorByText, emojiByAlt };
}

function makeTextAnchor(
  chrome: HarvestedTextChrome,
  kind: string,
  display: string,
  href: string,
): HTMLAnchorElement {
  const a = document.createElement('a');
  const harvested = chrome.anchorByText.get(display.trim());
  // Entity expanded_url / harvested href are payload/DOM data:
  // only http(s) becomes a live link; anything else renders as
  // inert text (no href attribute) instead of a clickable
  // javascript:/data: URL.
  const safeHref = safeHttpUrl(harvested?.href) || safeHttpUrl(href);
  if (safeHref) a.href = safeHref;
  a.className = harvested?.className || chrome.anchorClassByKind[kind] || '';
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = display;
  return a;
}

const EMOJI_RE =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu;

// Append plain text preserving paragraph breaks (\n -> <br>) and
// X emoji images (harvested by alt text; unknown emoji stay as the
// unicode character, which still renders as emoji).
function appendPlainText(
  parent: Node,
  text: string,
  chrome: HarvestedTextChrome,
): void {
  const lines = text.split('\n');
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) parent.appendChild(document.createElement('br'));
    let last = 0;
    for (const match of line.matchAll(EMOJI_RE)) {
      const emoji = match[0];
      // ASCII pictographs (#, *, digits) are not emoji here.
      if (!emoji || /^[\x00-\x7F]+$/.test(emoji)) continue;
      const img = chrome.emojiByAlt.get(emoji);
      if (!img) continue;
      const at = match.index ?? 0;
      if (at > last) {
        parent.appendChild(document.createTextNode(line.slice(last, at)));
      }
      const cloneImg = img.cloneNode(true) as HTMLImageElement;
      cloneImg.removeAttribute('id');
      parent.appendChild(cloneImg);
      last = at + emoji.length;
    }
    if (last < line.length) {
      parent.appendChild(document.createTextNode(line.slice(last)));
    }
  });
}

// Strict fallback tokeniser for plain segments the entity list did
// not cover: URLs, @mentions, #hashtags, $cashtags. Guards keep
// emails, mid-word @/# and trailing sentence punctuation out.
const TEXT_TOKEN_RE =
  /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)|(?<![A-Za-z0-9_@])@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])|(?<![A-Za-z0-9_#])#([\p{L}\p{N}_]+)|(?<![A-Za-z0-9_$])\$([A-Za-z]{1,6})(?![A-Za-z0-9_])/gu;

function appendTokenisedText(
  parent: Node,
  text: string,
  chrome: HarvestedTextChrome,
): void {
  let last = 0;
  for (const match of text.matchAll(TEXT_TOKEN_RE)) {
    const at = match.index ?? 0;
    let token = match[0];
    let kind = 'url';
    let display = token;
    let href = token;
    if (match[1]) {
      // Trim trailing punctuation / unbalanced closers from URLs.
      const trimmed = token.replace(/[.,;:!?'"”’]+$/u, '');
      token = trimmed.replace(/\)+$/u, (closers) =>
        (trimmed.match(/\(/g) || []).length >= closers.length ? closers : '',
      );
      if (!token) continue;
      href = token.startsWith('www.') ? `https://${token}` : token;
      const harvested = [...chrome.anchorByText.entries()].find(
        ([, v]) => v.href === href || v.href === token,
      );
      display = harvested ? harvested[0] : token.replace(/^https?:\/\//, '');
    } else if (match[2]) {
      kind = 'mention';
      display = `@${match[2]}`;
      href = `https://x.com/${match[2]}`;
    } else if (match[3]) {
      kind = 'hashtag';
      display = `#${match[3]}`;
      href = `https://x.com/hashtag/${encodeURIComponent(match[3])}`;
    } else if (match[4]) {
      kind = 'cashtag';
      display = `$${match[4]}`;
      href = `https://x.com/search?q=${encodeURIComponent(display)}&src=cashtag_click`;
    }
    if (at > last) appendPlainText(parent, text.slice(last, at), chrome);
    parent.appendChild(makeTextAnchor(chrome, kind, display, href));
    last = at + token.length;
  }
  if (last < text.length) appendPlainText(parent, text.slice(last), chrome);
}

// Validate an entity's indices against the text and return UTF-16
// offsets. X has shipped both UTF-16 and code-point indices; the
// slice itself decides which interpretation is correct.
function entityOffsets(
  text: string,
  entity: FocalEntity,
): [number, number] | null {
  if (!entity.indices) return null;
  const [start, end] = entity.indices;
  const expected = (slice: string): boolean => {
    if (entity.type === 'mention') return slice === `@${entity.text}`;
    if (entity.type === 'hashtag') return slice === `#${entity.text}`;
    if (entity.type === 'cashtag') return slice === `$${entity.text}`;
    return /^https?:\/\//.test(slice) || slice === entity.text;
  };
  if (end <= text.length && expected(text.slice(start, end))) {
    return [start, end];
  }
  const codePoints = Array.from(text);
  if (end <= codePoints.length && expected(codePoints.slice(start, end).join(''))) {
    const toUtf16 = (cpIndex: number): number =>
      codePoints.slice(0, cpIndex).join('').length;
    return [toUtf16(start), toUtf16(end)];
  }
  // Indices do not describe this text (stale shape): locate the
  // entity's literal form instead of trusting the offsets.
  const literal =
    entity.type === 'mention'
      ? `@${entity.text}`
      : entity.type === 'hashtag'
        ? `#${entity.text}`
        : entity.type === 'cashtag'
          ? `$${entity.text}`
          : '';
  if (literal) {
    const at = text.indexOf(literal);
    if (at >= 0) return [at, at + literal.length];
  }
  return null;
}

function renderRichText(
  textEl: Element,
  focalText: string,
  entities: FocalEntity[],
): void {
  const chrome = harvestTextChrome(textEl);
  const cloneText = textEl.textContent || '';
  interface Segment {
    start: number;
    end: number;
    entity: FocalEntity;
    drop: boolean;
  }
  const segments: Segment[] = [];
  for (const entity of entities) {
    const offsets = entityOffsets(focalText, entity);
    if (!offsets) continue;
    const [start, end] = offsets;
    // Media entities (and a trailing quoted-status t.co X hides)
    // are dropped, exactly as X's own rendering hides them; a
    // media t.co duplicated as a url entity drops with it.
    let drop = entity.type === 'media';
    if (
      !drop &&
      entity.type === 'url' &&
      end >= focalText.trimEnd().length &&
      entity.expandedUrl &&
      /\/(photo|video)\/\d+/.test(entity.expandedUrl)
    ) {
      drop = true;
    }
    if (
      !drop &&
      entity.type === 'url' &&
      end >= focalText.trimEnd().length &&
      entity.expandedUrl &&
      /\/status\/\d+/.test(entity.expandedUrl) &&
      !cloneText.includes(entity.text)
    ) {
      drop = true;
    }
    segments.push({ start, end, entity, drop });
  }
  segments.sort((a, b) => a.start - b.start || b.end - a.end);
  const frag = document.createDocumentFragment();
  let cursor = 0;
  for (const seg of segments) {
    if (seg.start < cursor) continue; // overlap: first wins
    if (seg.start > cursor) {
      let plain = focalText.slice(cursor, seg.start);
      // Dropping a trailing media/quote link also drops the space
      // that separated it from the text.
      if (seg.drop && seg.end >= focalText.trimEnd().length) {
        plain = plain.replace(/[ \t]+$/, '');
      }
      appendTokenisedText(frag, plain, chrome);
    }
    if (!seg.drop) {
      const display =
        seg.entity.type === 'mention'
          ? `@${seg.entity.text}`
          : seg.entity.type === 'hashtag'
            ? `#${seg.entity.text}`
            : seg.entity.type === 'cashtag'
              ? `$${seg.entity.text}`
              : seg.entity.text || focalText.slice(seg.start, seg.end);
      const href =
        seg.entity.expandedUrl ||
        (seg.entity.type === 'mention'
          ? `https://x.com/${seg.entity.text}`
          : focalText.slice(seg.start, seg.end));
      frag.appendChild(
        makeTextAnchor(chrome, seg.entity.type, display, href),
      );
    }
    cursor = seg.end;
  }
  if (cursor < focalText.length) {
    appendTokenisedText(frag, focalText.slice(cursor), chrome);
  }
  textEl.replaceChildren(frag);
}

// Assign each focal-scope cloned video its own TweetDetail media
// item. Matching is by poster/media identity first; document order
// is used only when the focal video count exactly equals the
// payload video/GIF count (payload order is render order). A
// quoted video is never touched, and when identity and counts both
// fail the video keeps its poster rather than playing the wrong
// media.
function applyMediaToVideos(
  videos: HTMLVideoElement[],
  focalVideoUrl: string | null,
  focalMedia: FocalMedia[],
): void {
  if (videos.length === 0) return;
  const videoMedia = focalMedia.filter((m) => m.type !== 'photo' && m.url);
  const assign = (video: HTMLVideoElement, media: FocalMedia): void => {
    const mediaUrl = safeHttpUrl(media.url);
    if (mediaUrl && video.src !== mediaUrl) video.src = mediaUrl;
    applyVideoKind(
      video,
      media.type === 'animated_gif' ? 'animated_gif' : 'video',
    );
  };
  if (videoMedia.length === 0) {
    // Legacy single-URL payload: only unambiguous with one video.
    const safeFocalVideoUrl = safeHttpUrl(focalVideoUrl);
    if (safeFocalVideoUrl && videos.length === 1) {
      const video = videos[0];
      if (!video.src) video.src = safeFocalVideoUrl;
      applyVideoKind(
        video,
        isGifVideo(video) ? 'animated_gif' : 'video',
      );
    }
    return;
  }
  const remaining = [...videoMedia];
  const unmatched: HTMLVideoElement[] = [];
  for (const video of videos) {
    const posterKey =
      video.dataset.omxPosterKey ||
      mediaKeyFromUrl(video.getAttribute('poster') || video.poster);
    const label = video.getAttribute('aria-label') || '';
    let best: FocalMedia | null = null;
    let bestScore = 0;
    let tied = false;
    for (const media of remaining) {
      let score = 0;
      const mediaPosterKey = mediaKeyFromUrl(media.posterUrl);
      if (posterKey && mediaPosterKey && posterKey === mediaPosterKey) {
        score += 100;
      }
      if (posterKey && media.id && posterKey === media.id) score += 90;
      if (media.id && (video.getAttribute('poster') || '').includes(media.id)) {
        score += 80;
      }
      if (label && media.altText && label === media.altText) score += 60;
      if (video.src && media.url && video.src === media.url) score += 100;
      if (score > bestScore) {
        best = media;
        bestScore = score;
        tied = false;
      } else if (score > 0 && score === bestScore) {
        tied = true;
      }
    }
    if (best && bestScore > 0 && !tied) {
      assign(video, best);
      remaining.splice(remaining.indexOf(best), 1);
    } else {
      unmatched.push(video);
    }
  }
  // Order fallback only on an exact count match: payload order is
  // the order X renders focal media, so remaining items line up
  // with remaining videos. Any other shape keeps posters — except
  // a lone unmatched video with a lone remaining item (embedded /
  // quoted video whose poster key shape differs from the payload
  // thumb): that pairing is unambiguous within its scope, and
  // leaving it sourceless rendered a greyed-out disabled player.
  if (
    unmatched.length > 0 &&
    unmatched.length === remaining.length &&
    (videos.length === videoMedia.length || unmatched.length === 1)
  ) {
    unmatched.forEach((video, i) => assign(video, remaining[i]));
  }
}

interface FocalContentOpts {
  focalTranslatedText?: string | null;
  focalSourceLanguage?: string | null;
  quotedTranslatedText?: string | null;
  quotedSourceLanguage?: string | null;
  focalShowingTranslated?: boolean;
  quotedShowingTranslated?: boolean;
  onFocalToggle?: (showing: boolean) => void;
  onQuotedToggle?: (showing: boolean) => void;
}

function focalContentOpts(ctx: PopupCtx): FocalContentOpts {
  return {
    focalTranslatedText: ctx.focalTranslatedText,
    focalSourceLanguage: ctx.focalSourceLanguage,
    quotedTranslatedText: ctx.quotedTranslatedText,
    quotedSourceLanguage: ctx.quotedSourceLanguage,
    focalShowingTranslated: ctx.focalShowingTranslated,
    quotedShowingTranslated: ctx.quotedShowingTranslated,
    onFocalToggle: (showing) => {
      ctx.focalShowingTranslated = showing;
    },
    onQuotedToggle: (showing) => {
      ctx.quotedShowingTranslated = showing;
    },
  };
}

/** Own translation entry for a clone scope with NO native X
 *  translation chrome (e.g. an English post when auto-translate
 *  is off: the timeline shows no 显示翻译, so the popup had no
 *  way to translate at all). Uses TweetDetail's Grok translation;
 *  toggling restores the exact original nodes (links/emoji), and
 *  the showing-state is reported back so a re-clone re-renders
 *  the same language instead of snapping to the original. */
function installOwnTranslationToggle(
  textEl: Element,
  translatedText: string | null | undefined,
  sourceLanguage: string | null | undefined,
  showingInitially: boolean,
  onToggle?: (showing: boolean) => void,
): void {
  const translated = (translatedText || '').trim();
  if (!translated) return;
  const originalText = (textEl.textContent || '').trim();
  if (!originalText || translated === originalText) return;
  const next = textEl.nextElementSibling as HTMLElement | null;
  if (next?.dataset.omxOwnTranslate) return;
  const originalNodes = Array.from(textEl.childNodes).map((node) =>
    node.cloneNode(true),
  );
  const chrome = harvestTextChrome(textEl);
  let showing = showingInitially;
  const container = document.createElement('div');
  container.className = 'omx-tp-own-translate';
  container.dataset.omxOwnTranslate = '1';
  container.style.cssText =
    'display:flex;gap:8px;align-items:baseline;font-size:13px;opacity:.75;margin-top:2px;';
  const from = document.createElement('span');
  const sourceName = languageName(sourceLanguage || undefined);
  from.textContent = sourceName
    ? t('settings.popup.translatedFrom', { lang: sourceName })
    : t('settings.popup.showTranslation') === 'Show translation'
      ? 'Translated'
      : '已翻译';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'omx-tp-own-translate-toggle';
  toggle.style.cssText =
    'background:none;border:none;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;';
  const render = (): void => {
    if (showing) {
      const frag = document.createDocumentFragment();
      appendTokenisedText(frag, translated, chrome);
      textEl.replaceChildren(frag);
    } else {
      textEl.replaceChildren(
        ...originalNodes.map((node) => node.cloneNode(true)),
      );
    }
    from.hidden = !showing;
    toggle.textContent = showing
      ? t('settings.popup.showOriginal')
      : t('settings.popup.showTranslation');
  };
  toggle.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    showing = !showing;
    onToggle?.(showing);
    render();
  });
  // Presses on the toggle must not read as quote-card / body
  // clicks in document capture handlers.
  container.addEventListener('pointerdown', (event) =>
    event.stopPropagation(),
  );
  container.append(from, toggle);
  textEl.after(container);
  render();
}

// Full focal text + playable media from TweetDetail. Long posts
// clone truncated with a dead 显示更多 (React never wires the
// clone); when the API full text is longer, swap it in (richly,
// via entities) and remove the control. Translated clones are
// never overwritten with the original-language full_text: the
// translated text stays, the wired translate toggle can flip to
// the original (re-clone then swaps the full text in), and a
// truncated translated post keeps its 显示更多 (wired to expand).
function applyFocalContent(
  clone: Element,
  focalText: string | null,
  focalVideoUrl: string | null,
  focalMedia: FocalMedia[] = [],
  focalEntities: FocalEntity[] = [],
  quotedMedia: FocalMedia[] = [],
  quotedText: string | null = null,
  quotedEntities: FocalEntity[] = [],
  opts: FocalContentOpts = {},
): void {
  const focalChecker = scopeChecker(clone);
  applyMediaToVideos(
    Array.from(clone.querySelectorAll<HTMLVideoElement>('video')).filter(
      (v) => focalChecker(v),
    ),
    focalVideoUrl,
    focalMedia,
  );
  // Quoted-scope videos/text get the quoted post's own media and
  // full text — never the focal post's. Every quoted region is
  // visited (nested article AND its card wrapper can both exist;
  // the old first-root-only pass left an embedded quote video
  // sourceless/disabled when the chosen root's scope excluded it).
  const quoteRoots = [
    ...Array.from(clone.querySelectorAll(ARTICLE_SELECTOR)),
    ...quotedRegionsForPopup(clone),
  ].filter(
    (el, i, all) => el !== clone && all.indexOf(el) === i,
  );
  const handledQuoteVideos = new Set<HTMLVideoElement>();
  const handledQuoteTexts = new Set<Element>();
  for (const quoteRoot of quoteRoots) {
    const quoteChecker = scopeChecker(quoteRoot);
    if (quotedMedia.length > 0) {
      const videos = Array.from(
        quoteRoot.querySelectorAll<HTMLVideoElement>('video'),
      ).filter((v) => quoteChecker(v) && !handledQuoteVideos.has(v));
      videos.forEach((v) => handledQuoteVideos.add(v));
      if (videos.length > 0) {
        applyMediaToVideos(videos, null, quotedMedia);
      }
    }
    const quoteTranslation = translationStateOf(quoteRoot);
    if (quoteTranslation.showingTranslated) continue;
    const quoteTextEl = Array.from(
      quoteRoot.querySelectorAll(POST_TEXT_SELECTOR),
    ).find((el) => quoteChecker(el) && !handledQuoteTexts.has(el));
    if (!quoteTextEl) continue;
    handledQuoteTexts.add(quoteTextEl);
    if (quotedText) {
      const quoteShowMore = findShowMoreControl(quoteRoot);
      if (
        quoteShowMore ||
        quotedText.trim().length >
          (quoteTextEl.textContent || '').trim().length
      ) {
        renderRichText(quoteTextEl, quotedText, quotedEntities);
        quoteShowMore?.remove();
      }
    }
    if (!quoteTranslation.hasChrome) {
      installOwnTranslationToggle(
        quoteTextEl,
        opts.quotedTranslatedText,
        opts.quotedSourceLanguage,
        !!opts.quotedShowingTranslated,
        opts.onQuotedToggle,
      );
    }
  }
  // A video still sourceless after TweetDetail answered will not
  // gain a source: native controls on it render greyed/disabled
  // and eat clicks. Drop the controls (poster + click-to-open /
  // click-to-play handling in prepareCloneMedia remains).
  clone.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
    const hasSource = !!(
      video.src || video.querySelector('source[src]')
    );
    if (hasSource) {
      delete video.dataset.omxNoSource;
    } else if (video.dataset.omxMediaKind !== 'animated_gif') {
      video.controls = false;
      video.dataset.omxNoSource = '1';
      video.style.cursor = 'pointer';
    }
  });
  const isLocal = scopeChecker(clone);
  const textEl = Array.from(clone.querySelectorAll(POST_TEXT_SELECTOR)).find(
    (el) => isLocal(el),
  );
  if (!textEl) return;
  const showMore = findShowMoreControl(clone);
  const translation = translationStateOf(clone);
  if (translation.showingTranslated) return;
  // Original rendering with translation chrome (显示翻译): only a
  // truncated clone (显示更多 present) needs the swap. Without
  // chrome, swap only when the API text is actually longer. The
  // own-translation toggle below must run even when no swap is
  // needed (short English post, no native entry) — the old early
  // returns skipped it entirely.
  const current = (textEl.textContent || '').trim();
  const shouldSwap =
    !!focalText &&
    (!!showMore ||
      (!translation.hasChrome &&
        focalText.trim().length > current.length));
  if (shouldSwap && focalText) {
    renderRichText(textEl, focalText, focalEntities);
    showMore?.remove();
  }
  if (!translation.hasChrome) {
    installOwnTranslationToggle(
      textEl,
      opts.focalTranslatedText,
      opts.focalSourceLanguage,
      !!opts.focalShowingTranslated,
      opts.onFocalToggle,
    );
  }
}

const SHOW_MORE_HINT_RE =
  /more|plus|más|mais|mehr|altro|ещё|еще|المزيد|fazla|और|lebih|meer|więcej|більше|thêm|เพิ่มเติม|\bmer\b|mere|lisää|více|περισσότερ|עוד|بیشتر|مزید|আরও|lagi|mult|további|显示|顯示|もっと|더/i;
const COMMUNITY_NOTE_RE =
  /community notes?|社群附注|社区笔记|社區筆記|コミュニティノート|커뮤니티 노트|notas de la comunidad|notas da comunidade|notes de la communauté|community-notes|note della community|примечания сообщества|ملاحظات المجتمع|topluluk notları|readers added context|读者添加|讀者添加/i;

function findShowMoreControl(root: Element): HTMLElement | null {
  const isLocal = scopeChecker(root);
  const textEl = Array.from(root.querySelectorAll(POST_TEXT_SELECTOR)).find(
    (el) => isLocal(el),
  );
  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>('button, [role="button"]'),
  ).filter((el) => isLocal(el));
  const inCommunityNote = (el: HTMLElement): boolean => {
    let node: Element | null = el;
    for (let depth = 0; node && node !== root && depth < 5; depth++) {
      if (
        /birdwatch|community.?note/i.test(
          node.getAttribute('data-testid') || '',
        )
      ) {
        return true;
      }
      node = node.parentElement;
    }
    return false;
  };
  // Exact label (broad i18n set) on the control or a leaf inside it.
  for (const btn of candidates) {
    if (inCommunityNote(btn)) continue;
    const aria = (btn.getAttribute('aria-label') || '').trim();
    const text = (btn.textContent || '').trim();
    if (SHOW_MORE_LABELS.includes(aria) || SHOW_MORE_LABELS.includes(text)) {
      return btn;
    }
    for (const leaf of btn.querySelectorAll('*')) {
      if (leaf.children.length !== 0) continue;
      if (SHOW_MORE_LABELS.includes((leaf.textContent || '').trim())) {
        return btn;
      }
    }
  }
  // Structural fallback for unlisted UI languages: a short control
  // directly after the post text whose label hints "more", and
  // which is not the translate toggle / follow / engagement /
  // special control. Position + hint, never a bare guess.
  if (!textEl) return null;
  for (const btn of candidates) {
    if (inCommunityNote(btn)) continue;
    const text = (btn.textContent || '').trim();
    if (!text || text.length > 40) continue;
    if (!SHOW_MORE_HINT_RE.test(text)) continue;
    if (
      TRANSLATE_TO_ORIGINAL_LABELS.includes(text) ||
      TRANSLATE_TO_TRANSLATED_LABELS.includes(text) ||
      TRANSLATED_FROM_RE.test(text)
    ) {
      continue;
    }
    if (isSpecialCloneControl(btn)) continue;
    if (btn.closest('[role="group"]')) continue;
    const pos = textEl.compareDocumentPosition(btn);
    if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    return btn;
  }
  return null;
}

// --- Clone control rewiring -------------------------------------
// The clone is outside React's root, so every X control in it is
// dead unless we rewire it. Strategy per control, per scope (the
// focal post and any quoted post inside it): forward the click to
// the original scope's counterpart — matched by stable identity
// (testid / normalised aria-label / text / icon), never by index,
// so a reordered or state-flipped original bar cannot receive a
// click meant for another button — or open that scope's status
// page as a clear fallback. Menu-opening controls (caret, share,
// retweet, Grok, ALT, Space, community note, unfollow confirm)
// first scroll the original into the viewport, then forward and
// close the popup, because X renders those menus in a portal
// anchored to the original button: forwarding while the original
// sits off-viewport opens the menu off-screen. Anything with no
// counterpart and no meaningful fallback is degraded
// (data-omx-dead: no tab stop, default cursor, dimmed, titled
// with the open-in-X hint) instead of looking clickable.

function degradeControl(el: HTMLElement, reason = 'unforwardable'): void {
  el.setAttribute('data-omx-dead', '1');
  el.setAttribute('data-omx-dead-reason', reason);
  el.tabIndex = -1;
  el.setAttribute('aria-disabled', 'true');
  if (!el.title) el.title = t('settings.popup.openOriginal');
}

function markWired(el: HTMLElement): void {
  el.setAttribute('data-omx-wired', '1');
  el.removeAttribute('data-omx-dead');
  el.removeAttribute('aria-disabled');
  // A wired control must actually receive the press: the clone's
  // video-overlay click-through rules (styles :has(video) frame
  // rule / prepareCloneMedia branch pass) can land on a frame
  // that also wraps header chrome, making the … caret (and other
  // wired buttons) pointer-events:none — clicks fell through to
  // the post body / quote card behind them.
  el.style.setProperty('pointer-events', 'auto', 'important');
  if (el.tabIndex < 0 && (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button')) {
    el.tabIndex = 0;
  }
}

// The original post is only a safe forwarding target while it is
// still in the document and still renders the same tweet —
// validated against the identity captured at open, including
// when ctx.id === '' (previously the id check was skipped and a
// recycled node received the forwarded click for its new post).
function originalAlive(ctx: PopupCtx): boolean {
  return identityMatches(ctx.identity, ctx.article);
}

// Forward a click the way a real press arrives: pointerdown,
// mousedown, pointerup, mouseup, click, at the control's centre.
// X wires some controls (menus, player, poll) on pointerdown/up
// rather than click, so a bare el.click() silently no-ops there.
function forwardClick(el: HTMLElement): void {
  forwardingClick = true;
  try {
    try {
      el.focus({ preventScroll: true });
    } catch {
      /* not focusable */
    }
    let x = 0;
    let y = 0;
    try {
      const rect = el.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    } catch {
      /* jsdom geometry */
    }
    const sequence: Array<[string, number]> = [
      ['pointerdown', 1],
      ['mousedown', 1],
      ['pointerup', 0],
      ['mouseup', 0],
      ['click', 0],
    ];
    for (const [type, buttons] of sequence) {
      if (!el.isConnected && type !== 'pointerdown') break;
      const init: PointerEventInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: 0,
        buttons,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      };
      let event: Event;
      try {
        event =
          typeof PointerEvent !== 'undefined' && type.startsWith('pointer')
            ? new PointerEvent(type, init)
            : new MouseEvent(type, init);
      } catch {
        event = new MouseEvent(type, init);
      }
      el.dispatchEvent(event);
    }
  } catch {
    /* React handler threw; nothing else to do */
  } finally {
    forwardingClick = false;
  }
}

// --- Stable-identity counterpart matching ------------------------
function normalizeControlLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\d][\d,.]*\s*(?:k|m|万|萬|亿|億)?/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const TESTID_STATE_PAIRS: Record<string, string> = {
  like: 'unlike',
  unlike: 'like',
  retweet: 'unretweet',
  unretweet: 'retweet',
  bookmark: 'removebookmark',
  removebookmark: 'bookmark',
};

function controlIconSignature(el: HTMLElement): string {
  const paths = Array.from(el.querySelectorAll('svg path'))
    .map((path) => path.getAttribute('d') || '')
    .filter(Boolean)
    .join('|');
  return paths.slice(0, 400);
}

function identityScore(cloneEl: HTMLElement, orig: HTMLElement): number {
  let score = 0;
  const cloneTestid = (cloneEl.getAttribute('data-testid') || '').toLowerCase();
  const origTestid = (orig.getAttribute('data-testid') || '').toLowerCase();
  if (cloneTestid && origTestid) {
    if (cloneTestid === origTestid) score += 100;
    else if (TESTID_STATE_PAIRS[cloneTestid] === origTestid) score += 90;
    else if (
      /-(follow|unfollow)$/.test(cloneTestid) &&
      /-(follow|unfollow)$/.test(origTestid) &&
      cloneTestid.replace(/-(follow|unfollow)$/, '') ===
        origTestid.replace(/-(follow|unfollow)$/, '')
    ) {
      score += 90;
    }
  }
  const cloneAria = (cloneEl.getAttribute('aria-label') || '').trim();
  const origAria = (orig.getAttribute('aria-label') || '').trim();
  if (cloneAria && origAria) {
    if (cloneAria === origAria) score += 85;
    else {
      const a = normalizeControlLabel(cloneAria);
      const b = normalizeControlLabel(origAria);
      if (a && a === b) score += 75;
      else if (a.length > 3 && b.length > 3 && (a.includes(b) || b.includes(a))) {
        score += 40;
      }
    }
  }
  const cloneText = (cloneEl.textContent || '').trim().replace(/\s+/g, ' ');
  const origText = (orig.textContent || '').trim().replace(/\s+/g, ' ');
  if (cloneText && origText && !/^[\d,.kKmM万萬]+$/.test(cloneText)) {
    if (cloneText === origText) score += 55;
    else if (
      normalizeControlLabel(cloneText) &&
      normalizeControlLabel(cloneText) === normalizeControlLabel(origText)
    ) {
      score += 50;
    }
  }
  const cloneIcon = controlIconSignature(cloneEl);
  if (cloneIcon && cloneIcon === controlIconSignature(orig)) score += 45;
  const cloneTitle = (cloneEl.getAttribute('title') || '').trim();
  if (cloneTitle && cloneTitle === (orig.getAttribute('title') || '').trim()) {
    score += 30;
  }
  const cloneHref = cloneEl.getAttribute('href');
  if (cloneHref && cloneHref === orig.getAttribute('href')) score += 80;
  return score;
}

// Unique best identity match among candidates, or null. A tie is
// ambiguity (e.g. two identical poll options): refusing to guess
// beats clicking the wrong control by position.
function counterpartAmong(
  cloneEl: HTMLElement,
  candidates: HTMLElement[],
): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestScore = 0;
  let tied = false;
  for (const candidate of candidates) {
    if (candidate.hasAttribute('data-omx-skip-capture')) continue;
    const score = identityScore(cloneEl, candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
      tied = false;
    } else if (score > 0 && score === bestScore) {
      tied = true;
    }
  }
  return best && bestScore >= 40 && !tied ? best : null;
}

function scopeButtons(root: Element): HTMLElement[] {
  const isLocal = scopeChecker(root);
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, [role="button"], [role="radio"], [role="link"]',
    ),
  ).filter((el) => isLocal(el));
}

function counterpartInScope(
  cloneEl: HTMLElement,
  originalRoot: Element | null,
  candidates?: HTMLElement[],
): HTMLElement | null {
  if (!originalRoot || !originalRoot.isConnected) return null;
  return counterpartAmong(cloneEl, candidates ?? scopeButtons(originalRoot));
}


// Scroll the original control into the viewport before forwarding
// a menu-opening click, so X's portal menu (anchored to the
// original) renders on-screen — but ONLY when it is actually
// off-viewport: an unconditional scrollIntoView yanked the
// timeline (and the user's place in it) even when the original
// was already fully visible behind the popup. The background
// scroll lock is released first when scrolling — it would
// otherwise refuse the scroll; closeTweetPopup releases it on
// the no-scroll path.
function scrollOriginalIntoView(orig: HTMLElement): void {
  try {
    const rect = orig.getBoundingClientRect();
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.top >= 0 &&
      rect.left >= 0 &&
      rect.bottom <= window.innerHeight &&
      rect.right <= window.innerWidth
    ) {
      return;
    }
  } catch {
    /* geometry unavailable: fall through and scroll */
  }
  unlockBackgroundScroll();
  try {
    orig.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
  } catch {
    try {
      orig.scrollIntoView();
    } catch {
      /* jsdom */
    }
  }
  try {
    const rect = orig.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    if (rect.top < 64) window.scrollBy(0, rect.top - 96);
    else if (rect.bottom > window.innerHeight - 16) {
      window.scrollBy(0, rect.bottom - window.innerHeight + 96);
    }
    const after = orig.getBoundingClientRect();
    if (after.left < 8) window.scrollBy(after.left - 24, 0);
    else if (after.right > window.innerWidth - 8) {
      window.scrollBy(after.right - window.innerWidth + 24, 0);
    }
  } catch {
    /* geometry unavailable: scrollIntoView already ran */
  }
}

// Forward a menu/dialog-opening control: original into view,
// forward, close the popup so the menu is visible and usable.
// No counterpart -> open the scope's status page in a new tab
// (popup stays open and re-locks) instead of a dead button.
function forwardMenuControl(
  ctx: PopupCtx,
  orig: HTMLElement | null,
  fallbackUrl: string,
): boolean {
  if (orig && originalAlive(ctx) && orig.isConnected) {
    scrollOriginalIntoView(orig);
    forwardClick(orig);
    closeTweetPopup(false);
    return true;
  }
  const safeFallbackUrl = safeHttpUrl(fallbackUrl);
  if (safeFallbackUrl) window.open(safeFallbackUrl, '_blank', 'noopener');
  if (tpOverlay && !tpOverlay.hidden) lockBackgroundScroll();
  return false;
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

interface ClonePlaybackState {
  videos: Array<{
    index: number;
    posterKey: string;
    currentTime: number;
    playing: boolean;
    muted: boolean;
    playbackRate: number;
  }>;
  /** Horizontal scroll (carousel) positions, keyed by the
   *  element's preorder index in the clone — the fresh clone is
   *  the same article re-rendered, so indices line up; tag name
   *  is checked before restoring. */
  scrollers: Array<{ index: number; tag: string; scrollLeft: number }>;
}

function captureClonePlayback(clone: Element): ClonePlaybackState {
  const videos = Array.from(
    clone.querySelectorAll<HTMLVideoElement>('video'),
  ).map((video, index) => ({
    index,
    posterKey: video.dataset.omxPosterKey || '',
    currentTime:
      Number.isFinite(video.currentTime) && video.currentTime > 0
        ? video.currentTime
        : 0,
    playing: !video.paused && !video.ended,
    muted: video.muted,
    playbackRate: video.playbackRate || 1,
  }));
  const scrollers: ClonePlaybackState['scrollers'] = [];
  Array.from(clone.querySelectorAll<HTMLElement>('*')).forEach((el, index) => {
    if (el.scrollLeft > 0) {
      scrollers.push({ index, tag: el.tagName, scrollLeft: el.scrollLeft });
    }
  });
  return { videos, scrollers };
}

function restoreClonePlayback(
  fresh: Element,
  state: ClonePlaybackState,
): void {
  const freshVideos = Array.from(
    fresh.querySelectorAll<HTMLVideoElement>('video'),
  );
  for (const saved of state.videos) {
    if (!saved.currentTime && !saved.playing) continue;
    const video =
      (saved.posterKey
        ? freshVideos.find(
            (v) => v.dataset.omxPosterKey === saved.posterKey,
          )
        : undefined) || freshVideos[saved.index];
    if (!video) continue;
    video.muted = saved.muted;
    try {
      video.playbackRate = saved.playbackRate;
    } catch {
      /* rate unsupported */
    }
    const apply = (): void => {
      if (!video.isConnected) return;
      if (saved.currentTime > 0) {
        try {
          // Only seek when it would actually move playback; a
          // fresh clone starts at 0, and seeking a not-yet-loaded
          // video is deferred to loadedmetadata below.
          if (Math.abs(video.currentTime - saved.currentTime) > 0.25) {
            video.currentTime = saved.currentTime;
          }
        } catch {
          /* seek not ready */
        }
      }
      if (saved.playing && video.paused) playCloneVideo(video);
    };
    // The fresh clone's mp4 is swapped in by applyFocalContent
    // (already run by the caller); if metadata has not arrived,
    // seeking now would be dropped, so re-apply on arrival.
    if (video.readyState >= 1) apply();
    else {
      video.addEventListener('loadedmetadata', apply, { once: true });
      // Still try now: a video with a source may accept the seek
      // (and a playing GIF must not wait for metadata to resume).
      apply();
    }
  }
  if (state.scrollers.length > 0) {
    const freshEls = Array.from(fresh.querySelectorAll<HTMLElement>('*'));
    const applyScrollers = (): void => {
      for (const saved of state.scrollers) {
        const el = freshEls[saved.index];
        if (el && el.tagName === saved.tag && el.isConnected) {
          el.scrollLeft = saved.scrollLeft;
          el.dataset.omxCarouselTarget = String(
            Math.round(saved.scrollLeft),
          );
        }
      }
    };
    applyScrollers();
    // Snap/layout settling after insertion can pull scrollLeft
    // back to the first slide; re-apply next frame.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(applyScrollers);
    }
    window.setTimeout(applyScrollers, 60);
  }
}

// Re-clone the (possibly re-rendered) original into the popup,
// preserving comments, scroll position, video playback
// (currentTime / playing / muted / rate) and carousel scroll
// positions — a translate/poll/show-more reclone used to restart
// a playing video at 0 and snap every carousel back to slide 1.
// Used after forwarding the translate toggle, a poll vote,
// show-more or sensitive reveal.
function reclone(ctx: PopupCtx): void {
  if (!tpBody || !isCurrent(ctx) || !ctx.clone) return;
  if (!originalAlive(ctx)) return;
  const scrollTop = tpBody.scrollTop;
  const playback = captureClonePlayback(ctx.clone);
  const fresh = cloneArticleIntoPopup(ctx, tpBody, ctx.clone);
  ctx.clone = fresh;
  if (ctx.quotedPermalink) updatePendingCardUrls(fresh, ctx.quotedPermalink);
  applyFocalContent(fresh, ctx.focalText, ctx.focalVideoUrl, ctx.focalMedia, ctx.focalEntities, ctx.quotedMedia, ctx.quotedText, ctx.quotedEntities, focalContentOpts(ctx));
  restoreClonePlayback(fresh, playback);
  tpBody.scrollTop = scrollTop;
}

// Forwarded translate/poll/show-more/reveal clicks complete
// asynchronously in X (network + React re-render), so a fixed
// delay often re-cloned the OLD state and never retried. Instead
// poll a signature of the original DOM state: re-clone once it has
// changed and then held still for two consecutive polls, or at the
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

function scopeSignature(root: Element | null): string {
  if (!root) return '';
  const state = translationStateOf(root);
  const texts = Array.from(root.querySelectorAll(POST_TEXT_SELECTOR))
    .map((el) => el.textContent || '')
    .join('|');
  const media = Array.from(root.querySelectorAll('img, video'))
    .map((el) =>
      el.tagName === 'VIDEO'
        ? `v:${(el as HTMLVideoElement).poster}`
        : `i:${(el as HTMLImageElement).src}`,
    )
    .join('|');
  const buttons = scopeButtons(root)
    .map((el) => (el.textContent || '').trim())
    .join('|');
  const poll = pollAreaOf(root)?.textContent || '';
  return `${state.toggleLabel}|${state.showingTranslated}|${texts}|${media}|${buttons}|${poll}`;
}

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

const FOLLOW_LABELS = [
  '关注', '關注', 'Follow', 'フォロー', '팔로우', 'Seguir', 'Suivre',
  'Folgen', 'Segui', 'Подписаться', 'متابعة', 'Takip et', 'फ़ॉलो करें',
  'Ikuti', 'Volgen', 'Obserwuj', 'Стежити', 'Theo dõi', 'ติดตาม',
  'Följ', 'Følg', 'Seuraa', 'Sledovat', 'Ακολούθησε', 'עקוב',
  'دنبال کردن', 'فالو کریں', 'ফলো করুন', 'Sundan', 'Ikut',
  'Urmărește', 'Követés', 'Sledovať', 'Prati', 'Sledi', 'Sekti',
  'Sekot', 'Jälgi', 'Prati', 'Следвай', 'Fylgja', 'Lean', 'Seguir',
];
const FOLLOWING_LABELS = [
  '正在关注', '正在關注', 'Following', 'フォロー中', '팔로잉',
  'Siguiendo', 'Seguindo', 'Abonné', 'Folge ich', 'Seguiti',
  'Вы подписаны', 'Подписки', 'تتم متابعته', 'يُتابع',
  'Takip ediliyor', 'फ़ॉलो कर रहे हैं', 'Mengikuti', 'Volgend',
  'Obserwujesz', 'Стежите', 'Đang theo dõi', 'กำลังติดตาม',
  'Följer', 'Følger', 'Seuraat', 'Sledujete', 'Ακολουθείς', 'עוקב',
  'دنبال می‌کنید', 'فالو کر رہے ہیں', 'ফলো করছেন', 'Sinusundan',
  'Mengikut', 'Urmărești', 'Követed', 'Sledujete', 'Pratite',
  'Sledite', 'Sekate', 'Seko', 'Jälgite', 'Следвате', 'Fylgir',
];
const FOLLOW_ARIA_RE =
  /^(follow|following|unfollow|seguir|siguiendo|seguindo|suivre|abonné|folgen|folge ich|segui|подписаться|вы подписаны|متابعة|تتم متابعته|takip et|takip ediliyor|फ़ॉलो|ikuti|mengikuti|volgen|volgend|obserwuj|obserwujesz|стежити|стежите|theo dõi|đang theo dõi|ติดตาม|กำลังติดตาม|följ|följer|følg|følger|seuraa|seuraat|sledovat|sledujete|ακολούθησε|ακολουθείς|עקוב|עוקב|دنبال|فالو|ফলো|sundan|sinusundan|ikut|mengikut|urmărește|követés|关注|關注|正在关注|正在關注|フォロー|팔로우|팔로잉)\b/i;
const FOLLOWING_ARIA_RE =
  /^(following|unfollow|siguiendo|seguindo|abonné|folge ich|seguiti|вы подписаны|подписки|تتم متابعته|يُتابع|takip ediliyor|फ़ॉलो कर रहे|mengikuti|volgend|obserwujesz|стежите|đang theo dõi|กำลังติดตาม|följer|følger|seuraat|sledujete|ακολουθείς|עוקב|دنبال می‌کنید|فالو کر رہے|ফলো করছেন|sinusundan|mengikut|urmărești|követed|正在关注|正在關注|フォロー中|팔로잉)\b/i;

function isFollowingButton(el: HTMLElement): boolean {
  if (/-unfollow$/.test(el.getAttribute('data-testid') || '')) return true;
  const text = (el.textContent || '').trim();
  if (FOLLOWING_LABELS.includes(text)) return true;
  return FOLLOWING_ARIA_RE.test((el.getAttribute('aria-label') || '').trim());
}

function followButtonOf(root: Element): HTMLElement | null {
  const isLocal = scopeChecker(root);
  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>('button, [role="button"]'),
  ).filter((el) => isLocal(el));
  for (const el of candidates) {
    const testid = el.getAttribute('data-testid') || '';
    if (/-(follow|unfollow)$/.test(testid)) return el;
    const text = (el.textContent || '').trim();
    if (FOLLOW_LABELS.includes(text) || FOLLOWING_LABELS.includes(text)) return el;
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (aria && FOLLOW_ARIA_RE.test(aria)) return el;
  }
  // Structural fallback for unlisted UI languages: the sole short
  // header control before the post text, beside the author/time,
  // that is not caret/Grok/translate/special. Forwarding it clicks
  // the very same original button, so even a Subscribe-style
  // header control behaves correctly.
  const textEl = Array.from(root.querySelectorAll(POST_TEXT_SELECTOR)).find(
    (el) => isLocal(el),
  );
  if (!textEl) return null;
  const headerCandidates = candidates.filter((el) => {
    const text = (el.textContent || '').trim();
    if (!text || text.length > 28) return false;
    if (el.closest('[role="group"]')) return false;
    if (isSpecialCloneControl(el) || isCaretControl(el) || isGrokControl(el)) {
      return false;
    }
    if (
      TRANSLATE_TO_ORIGINAL_LABELS.includes(text) ||
      TRANSLATE_TO_TRANSLATED_LABELS.includes(text) ||
      SHOW_MORE_LABELS.includes(text)
    ) {
      return false;
    }
    const pos = el.compareDocumentPosition(textEl);
    if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    let node: Element | null = el.parentElement;
    for (let depth = 0; node && node !== root && depth < 5; depth++) {
      if (node.querySelector('time, [data-testid="User-Name"]')) return true;
      node = node.parentElement;
    }
    return false;
  });
  return headerCandidates.length === 1 ? headerCandidates[0] : null;
}

function pollOptionsOf(root: Element): HTMLElement[] {
  const isLocal = scopeChecker(root);
  const radios = Array.from(root.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
    (el) => isLocal(el),
  );
  if (radios.length > 0) return radios;
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-testid*="poll" i] button, [data-testid*="poll" i] [role="button"], ' +
        '[data-testid*="poll" i] [role="radio"]',
    ),
  ).filter((el) => isLocal(el));
}

type EngagementKind = 'reply' | 'toggle' | 'menu';

function engagementKind(btn: HTMLElement): EngagementKind {
  const testid = btn.getAttribute('data-testid') || '';
  const aria = btn.getAttribute('aria-label') || '';
  if (
    testid === 'reply' ||
    /回复|回覆|reply|返信|답글|responder|répondre|antworten|rispondi|ответить|رد|yanıtla|जवाब|balas|reageren|odpowiedz|відповісти|trả lời|ตอบกลับ|svara|svare|vastaa|odpovědět|απάντηση|השב|پاسخ|جواب|উত্তর/i.test(aria)
  ) {
    return 'reply';
  }
  if (
    testid === 'like' || testid === 'unlike' || testid === 'bookmark' ||
    testid === 'removeBookmark' ||
    /喜欢|喜歡|点赞|點讚|like|いいね|마음|me gusta|curtir|j'aime|gefällt|mi piace|нравится|إعجاب|beğen|पसंद|suka|leuk|lubię|подобається|thích|ถูกใจ|gilla|synes godt|tykkää|líbí|μου αρέσει|אהבתי|پسند|পছন্দ|书签|書籤|bookmark|ブックマーク|북마크|guardar|salvar|enregistrer|merken|salva|закладк|حفظ|yer işareti|बुकमार्क|simpan|opslaan|zapisz|зберегти|lưu|บันทึก|bokmärke|bogmærke|kirjanmerkki|záložka|σελιδοδείκτης|סימנייה|نشانک|বুকমার্ক/i.test(aria)
  ) {
    return 'toggle';
  }
  // retweet / share / grok / unknown: opens an X menu or panel.
  return 'menu';
}

// The scope's engagement bar among its [role="group"]s: a video
// post's player is also a role=group (with play/mute buttons) and
// usually comes FIRST, and a poll can be a group too — picking the
// first group wired the player buttons as "menu" controls and left
// the real like/reply/share to the dead sweep. Exclude player and
// poll groups, then prefer .x-engagement-button / known testids.
function engagementGroupOf(root: Element): HTMLElement | null {
  const isLocal = scopeChecker(root);
  const pollOptions = pollOptionsOf(root);
  const groups = Array.from(root.querySelectorAll<HTMLElement>('[role="group"]')).filter(
    (el) => {
      if (!isLocal(el)) return false;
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

// --- Special clone controls --------------------------------------
// Sensitive-media reveal, ALT badge, Space card and community-note
// controls: each is wired to its original counterpart (reveal
// re-clones once the media unblurs; the rest open X portal UI, so
// they scroll the original into view, forward and close), or
// falls back to opening the scope's status page. None is left as
// a grey dead button.
type SpecialKind = 'sensitive' | 'alt' | 'space' | 'community-note';

const SENSITIVE_RE =
  /sensitive|敏感|露骨|graphic|nsfw|content warning|警告|查看媒体|顯示媒體|显示媒体|show (the )?(media|photo|video|content)|view (the )?(media|content)|reveal|contenido sensible|conteúdo sensível|contenu sensible|empfindlich|contenuto sensibile|чувствит|محتوى حساس|hassas içerik|संवेदनशील|konten sensitif|gevoelige|wrażliw|чутлив|nhạy cảm|ละเอียดอ่อน|känsligt|følsomt|herkkä|citliv|ευαίσθητο|רגיש|حساس|حساس مواد|সংবেদনশীল/i;
const GENERIC_SHOW_LABELS = [
  '显示', '顯示', 'Show', 'View', '查看', '表示', '보기', 'Mostrar',
  'Afficher', 'Anzeigen', 'Mostra', 'Показать', 'عرض', 'Göster',
  'दिखाएँ', 'Tampilkan', 'Weergeven', 'Pokaż', 'Показати',
  'Hiển thị', 'แสดง', 'Visa', 'Vis', 'Näytä', 'Zobrazit',
  'Εμφάνιση', 'הצג', 'نمایش', 'دکھائیں', 'দেখুন',
];
const ALT_RE =
  /alt text|替代文本|代替テキスト|대체 텍스트|texto alternativo|texte alternatif|alternativtext|testo alternativo|альтернативный текст|النص البديل|alternatif metin|वैकल्पिक टेक्स्ट|teks alternatif|alternatieve tekst|tekst alternatywny|альтернативний текст|văn bản thay thế|ข้อความแสดงแทน|alternativtext|alternativ tekst|vaihtoehtoinen teksti|alternativní text|εναλλακτικό κείμενο|טקסט חלופי|متن جایگزین|متبادل متن|বিকল্প পাঠ্য/i;

function specialKindOf(el: HTMLElement): SpecialKind | null {
  const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
  const aria = (el.getAttribute('aria-label') || '').trim();
  const testid = el.getAttribute('data-testid') || '';
  const combined = `${aria} ${text}`;
  if (
    text === 'ALT' ||
    ALT_RE.test(combined) ||
    /(^|[-_])alt($|[-_])/i.test(testid)
  ) {
    return 'alt';
  }
  if (
    /sensitive|interstitial|reveal|show-media|content-warning/i.test(testid) ||
    SENSITIVE_RE.test(combined)
  ) {
    return 'sensitive';
  }
  if (
    GENERIC_SHOW_LABELS.includes(text) &&
    (el.closest('.omx-media-frame, .omx-media-shell') ||
      el.closest('[data-testid="tweetPhoto"]'))
  ) {
    return 'sensitive';
  }
  if (
    /birdwatch|community.?note/i.test(testid) ||
    COMMUNITY_NOTE_RE.test(combined)
  ) {
    return 'community-note';
  }
  // Rating controls inside a community-note block, and Join
  // controls inside a Space card, belong to those surfaces even
  // though their own labels do not say so.
  let ancestor: Element | null = el.parentElement;
  for (let depth = 0; ancestor && depth < 5; depth++) {
    const ancestorTestid = ancestor.getAttribute('data-testid') || '';
    if (
      (/birdwatch|community.?note/i.test(ancestorTestid) ||
        COMMUNITY_NOTE_RE.test(ancestor.textContent || '')) &&
      /helpful|not helpful|rate|有帮助|沒有幫助|没有帮助|评价|评分|útil|utile|hilfreich|utile|полезно|مفيد|yararlı|उपयोगी|membantu|behulpzaam|pomocne|корисно|hữu ích|มีประโยชน์|hjälpsam|nyttig|hyödyllinen|užitečné|χρήσιμο|מועיל|مفید|সহায়ক/i.test(
        combined,
      )
    ) {
      return 'community-note';
    }
    if (
      (/space/i.test(ancestorTestid) ||
        ancestor.querySelector('a[href*="/i/spaces/"]')) &&
      /^(join|加入|参加|참여|unirse|entrar|rejoindre|beitreten|unisciti|присоединиться|انضم|katıl|शामिल|gabung|deelnemen|dołącz|приєднатися|tham gia|เข้าร่วม|gå med|liity|připojit|συμμετοχή|הצטרף|پیوستن|যোগ)/i.test(
        text,
      )
    ) {
      return 'space';
    }
    ancestor = ancestor.parentElement;
  }
  const spaceHref = el.closest<HTMLAnchorElement>('a[href*="/i/spaces/"]');
  if (
    /space/i.test(testid) ||
    spaceHref ||
    (/\bSpaces?\b|直播|スペース|스페이스/.test(combined) &&
      !!el.closest('[data-testid*="card" i], [role="link"]'))
  ) {
    return 'space';
  }
  return null;
}

function isSpecialCloneControl(el: Element): boolean {
  if (
    !(el instanceof HTMLElement) ||
    !el.matches('button, [role="button"], [role="link"], [role="radio"], a')
  ) {
    return false;
  }
  return specialKindOf(el) !== null;
}

const MORE_LABELS = [
  '更多', 'More', 'Más', 'Mais', 'Plus', 'Mehr', 'Altro', 'Ещё',
  'المزيد', 'Daha fazla', 'और', 'Lainnya', 'Meer', 'Więcej',
  'Більше', 'Thêm', 'เพิ่มเติม', 'Mer', 'Mere', 'Lisää', 'Více',
  'Περισσότερα', 'עוד', 'بیشتر', 'مزید', 'আরও', 'その他', '더 보기',
];

function isCaretControl(el: HTMLElement): boolean {
  if (el.getAttribute('data-testid') === 'caret') return true;
  const aria = (el.getAttribute('aria-label') || '').trim();
  return MORE_LABELS.includes(aria);
}

function isGrokControl(el: HTMLElement): boolean {
  const testid = el.getAttribute('data-testid') || '';
  if (/grok/i.test(testid)) return true;
  const aria = el.getAttribute('aria-label') || '';
  const text = (el.textContent || '').trim();
  return /\bgrok\b/i.test(aria) || text === 'Grok';
}

interface CloneScope {
  cloneRoot: Element;
  originalRoot: Element | null;
  statusUrl: string;
  isQuote: boolean;
}

// Focal scope plus quoted scope(s): a nested quoted article and/or
// the marked quote card, each mapped to the matching original
// subtree by quoted status id (never by position alone when an id
// is available).
function cloneScopes(clone: Element, ctx: PopupCtx): CloneScope[] {
  const scopes: CloneScope[] = [
    { cloneRoot: clone, originalRoot: ctx.article, statusUrl: ctx.statusUrl, isQuote: false },
  ];
  const originalNested = Array.from(
    ctx.article.querySelectorAll(ARTICLE_SELECTOR),
  ).filter((el) => el !== ctx.article);
  const originalCard = findQuotedCard(ctx.article);
  const quoteUrlOf = (el: Element): string | null => {
    const markedEl =
      el.hasAttribute('data-omx-quote-url') ||
      el.hasAttribute('data-omx-article-url')
        ? el
        : el.closest('[data-omx-quote-url], [data-omx-article-url]');
    const marked =
      markedEl?.getAttribute('data-omx-quote-url') ||
      markedEl?.getAttribute('data-omx-article-url');
    const pending = !!(
      markedEl?.hasAttribute('data-omx-quote-pending') ||
      markedEl?.hasAttribute('data-omx-article-pending')
    );
    // A pending mark still carries the outer permalink as a
    // placeholder; once TweetDetail has supplied the quoted
    // permalink it wins, at clone time and (via statusUrlNow in
    // wireScopeControls) at click time alike.
    if (ctx.quotedPermalink && (pending || !marked || marked === ctx.statusUrl)) {
      return ctx.quotedPermalink;
    }
    if (marked && marked !== ctx.statusUrl) return marked;
    const id = tweetIdOf(el);
    if (id && id !== ctx.id) {
      // Rebuilt bare permalink, never a /photo|/video raw href.
      return canonicalStatusUrl(id, handleOf(el));
    }
    return ctx.quotedPermalink || marked || null;
  };
  const originalFor = (cloneRoot: Element): Element | null => {
    const url = quoteUrlOf(cloneRoot);
    const quotedId = url?.match(/\/status\/(\d+)/)?.[1];
    if (quotedId) {
      const byId = originalNested.find((el) => tweetIdOf(el) === quotedId);
      if (byId) return byId;
    }
    const cloneId = tweetIdOf(cloneRoot);
    if (cloneId && cloneId !== ctx.id) {
      const byId = originalNested.find((el) => tweetIdOf(el) === cloneId);
      if (byId) return byId;
    }
    // No id to match on (pure-media quote): map by shape — a
    // nested-article clone scope forwards into the original's
    // nested article, a card clone scope into the original card.
    // Returning the card for a nested scope would hide the
    // nested controls from scopeButtons(card) and strand them.
    if (cloneRoot.matches(ARTICLE_SELECTOR)) {
      const nestedInCard = originalCard
        ? originalNested.filter((el) => originalCard.contains(el))
        : [];
      if (nestedInCard.length === 1) return nestedInCard[0];
      return originalNested.length === 1 ? originalNested[0] : null;
    }
    if (originalCard && originalCard !== ctx.article) return originalCard;
    return originalNested.length === 1 ? originalNested[0] : null;
  };
  const seen = new Set<Element>([clone]);
  const addScope = (cloneRoot: Element | null): void => {
    if (!cloneRoot || cloneRoot === clone || seen.has(cloneRoot)) return;
    seen.add(cloneRoot);
    scopes.push({
      cloneRoot,
      originalRoot: originalFor(cloneRoot),
      statusUrl: quoteUrlOf(cloneRoot) || ctx.statusUrl,
      isQuote: true,
    });
  };
  // Nested quoted article first (its controls are local to it),
  // then the quote card itself (controls sitting in the card but
  // outside the nested article: follow/poll/translate/show-more).
  // Same region determination as scopeChecker/markQuotedCard —
  // pure-media role="link" quotes get a scope too — plus any
  // card markArticleCards tagged as quoted.
  for (const nested of clone.querySelectorAll(ARTICLE_SELECTOR)) {
    if (nested !== clone) addScope(nested);
  }
  for (const region of quotedRegionsForPopup(clone)) addScope(region);
  for (const marked of clone.querySelectorAll('[data-omx-quote-url]')) {
    addScope(marked);
  }
  return scopes;
}

function wireScopeControls(scope: CloneScope, ctx: PopupCtx): void {
  const { cloneRoot } = scope;
  // Resolved at click time, never captured at clone time: a
  // quote card cloned while its permalink was still pending
  // carries the outer URL as placeholder, and the TweetDetail
  // answer (ctx.quotedPermalink + updatePendingCardUrls writing
  // data-omx-quote-url) lands after wiring. The stale closure
  // opened the OUTER post from quote controls with no original
  // counterpart (audit 0.9.41 #5).
  const statusUrlNowUnchecked = (): string => {
    if (!scope.isQuote) return ctx.statusUrl;
    const markedEl =
      cloneRoot.hasAttribute('data-omx-quote-url') ||
      cloneRoot.hasAttribute('data-omx-article-url')
        ? cloneRoot
        : cloneRoot.closest('[data-omx-quote-url], [data-omx-article-url]') ||
          cloneRoot.querySelector('[data-omx-quote-url]');
    const marked =
      markedEl?.getAttribute('data-omx-quote-url') ||
      markedEl?.getAttribute('data-omx-article-url');
    const pending = !!(
      markedEl?.hasAttribute('data-omx-quote-pending') ||
      markedEl?.hasAttribute('data-omx-article-pending')
    );
    if (
      ctx.quotedPermalink &&
      (pending || !marked || marked === ctx.statusUrl)
    ) {
      return ctx.quotedPermalink;
    }
    if (marked && marked !== ctx.statusUrl) return marked;
    const id = tweetIdOf(cloneRoot);
    if (id && id !== ctx.id) {
      return canonicalStatusUrl(id, handleOf(cloneRoot));
    }
    return ctx.quotedPermalink || marked || scope.statusUrl || ctx.statusUrl;
  };
  // Marked card URLs are DOM dataset values; never hand a
  // non-http(s) one to window.open (see safeHttpUrl).
  const statusUrlNow = (): string =>
    safeHttpUrl(statusUrlNowUnchecked()) || ctx.statusUrl;
  const originalRoot = (): Element | null =>
    originalAlive(ctx) &&
    scope.originalRoot &&
    scope.originalRoot.isConnected &&
    (scope.originalRoot === ctx.article ||
      ctx.article.contains(scope.originalRoot))
      ? scope.originalRoot
      : null;
  const counterpart = (
    cloneEl: HTMLElement,
    candidates?: HTMLElement[],
  ): HTMLElement | null => {
    const origRoot = originalRoot();
    return origRoot ? counterpartInScope(cloneEl, origRoot, candidates) : null;
  };
  const alreadyHandled = (el: HTMLElement): boolean =>
    el.hasAttribute('data-omx-wired') ||
    el.hasAttribute('data-omx-dead') ||
    el.hasAttribute('data-omx-skip-capture');

  // Show more (focal and quoted): forward to the original expand
  // control and re-clone once the full text lands; no counterpart
  // opens the scope's status page. (Focal full text usually
  // replaces this control via applyFocalContent before any click.)
  const showMore = findShowMoreControl(cloneRoot);
  if (showMore && !alreadyHandled(showMore)) {
    markWired(showMore);
    showMore.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origRoot = originalRoot();
      const orig = origRoot ? findShowMoreControl(origRoot) : null;
      if (!orig) {
        window.open(statusUrlNow(), '_blank', 'noopener');
        return;
      }
      watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
      forwardClick(orig);
    });
  }

  // Translate toggle (focal and quoted): forward, then re-clone so
  // the popup shows the other language.
  const translation = translationStateOf(cloneRoot);
  if (translation.toggle && !alreadyHandled(translation.toggle)) {
    const toggle = translation.toggle;
    markWired(toggle);
    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origRoot = originalRoot();
      const orig = origRoot ? translationStateOf(origRoot).toggle : null;
      if (!orig) {
        window.open(statusUrlNow(), '_blank', 'noopener');
        return;
      }
      watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
      forwardClick(orig);
    });
  }

  // Caret (post menu): scroll original into view, forward, close.
  const caret = scopeButtons(cloneRoot).find(
    (el) => isCaretControl(el) && !alreadyHandled(el),
  );
  if (caret) {
    markWired(caret);
    // Own the whole press, not just the click: pointerdown/up
    // bubbling out read as a body/quote-card press in document
    // handlers (drag-select guard, inline-menu outside-close)
    // before the click ever forwarded to X's menu.
    caret.addEventListener('pointerdown', (event) =>
      event.stopPropagation(),
    );
    caret.addEventListener('pointerup', (event) =>
      event.stopPropagation(),
    );
    caret.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origRoot = originalRoot();
      const orig = origRoot
        ? counterpart(
            caret,
            scopeButtons(origRoot).filter((el) => isCaretControl(el)),
          ) ||
          scopeButtons(origRoot).find((el) => isCaretControl(el)) ||
          null
        : null;
      forwardMenuControl(ctx, orig, statusUrlNow());
    });
  }

  // Grok button (may sit outside the engagement group).
  for (const grok of scopeButtons(cloneRoot).filter(
    (el) => isGrokControl(el) && !alreadyHandled(el),
  )) {
    markWired(grok);
    grok.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origRoot = originalRoot();
      const orig = origRoot
        ? counterpart(
            grok,
            scopeButtons(origRoot).filter((el) => isGrokControl(el)),
          )
        : null;
      forwardMenuControl(ctx, orig, statusUrlNow());
    });
  }

  // Special controls: sensitive reveal / ALT / Space / community
  // note. Anchors with a real href already navigate via the
  // overlay handler; everything else forwards or falls back.
  for (const el of scopeButtons(cloneRoot)) {
    if (alreadyHandled(el)) continue;
    const kind = specialKindOf(el);
    if (!kind) continue;
    if (el.tagName === 'A' && el.getAttribute('href')) continue;
    el.style.setProperty('pointer-events', 'auto', 'important');
    markWired(el);
    el.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const spaceLink = el.closest<HTMLAnchorElement>('a[href*="/i/spaces/"]');
      if (kind === 'space' && spaceLink?.href) {
        const safeSpaceUrl = safeHttpUrl(spaceLink.href);
        if (safeSpaceUrl) window.open(safeSpaceUrl, '_blank', 'noopener');
        return;
      }
      const origRoot = originalRoot();
      const orig = origRoot
        ? counterpart(
            el,
            scopeButtons(origRoot).filter(
              (candidate) => specialKindOf(candidate) === kind,
            ),
          )
        : null;
      if (kind === 'sensitive') {
        if (!orig) {
          window.open(statusUrlNow(), '_blank', 'noopener');
          return;
        }
        watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
        forwardClick(orig);
        return;
      }
      // ALT / Space / community note open portal UI anchored to
      // the original: into view, forward, close.
      forwardMenuControl(ctx, orig, statusUrlNow());
    });
  }

  // Follow (focal and quoted): forward; following->unfollow opens
  // a confirm dialog, so that direction is a menu forward.
  const follow = followButtonOf(cloneRoot);
  if (follow && !alreadyHandled(follow)) {
    markWired(follow);
    follow.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origRoot = originalRoot();
      const orig = origRoot ? followButtonOf(origRoot) : null;
      if (!orig) {
        window.open(statusUrlNow(), '_blank', 'noopener');
        return;
      }
      if (isFollowingButton(follow)) {
        forwardMenuControl(ctx, orig, statusUrlNow());
      } else {
        forwardClick(orig);
        syncButtonLater(ctx, follow, () => {
          const root = originalRoot();
          return root ? followButtonOf(root) : null;
        });
      }
    });
  }

  // Poll options (focal and quoted): forward the vote by option
  // identity, re-clone to show results. Ambiguous/absent identity
  // opens the status page instead of voting for the wrong option.
  for (const option of pollOptionsOf(cloneRoot)) {
    if (alreadyHandled(option)) continue;
    markWired(option);
    option.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origRoot = originalRoot();
      const orig = origRoot
        ? counterpart(option, pollOptionsOf(origRoot))
        : null;
      if (!orig) {
        window.open(statusUrlNow(), '_blank', 'noopener');
        return;
      }
      watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
      forwardClick(orig);
    });
  }

  // Engagement bar (focal and quoted scopes): reply opens the
  // scope's status page; toggles forward + sync; menu controls
  // (retweet/share/Grok/unknown) scroll into view, forward, close.
  const group = engagementGroupOf(cloneRoot);
  if (group) {
    const clonePollOptions = pollOptionsOf(cloneRoot);
    const cloneBtns = Array.from(
      group.querySelectorAll<HTMLElement>('button, [role="button"]'),
    ).filter((el) => !el.hasAttribute('data-omx-skip-capture'));
    for (const btn of cloneBtns) {
      if (alreadyHandled(btn)) continue;
      if (clonePollOptions.includes(btn)) continue;
      const kind = engagementKind(btn);
      markWired(btn);
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (kind === 'reply') {
          window.open(statusUrlNow(), '_blank', 'noopener');
          return;
        }
        const origRoot = originalRoot();
        const origGroup = origRoot ? engagementGroupOf(origRoot) : null;
        const orig = origGroup
          ? counterpart(
              btn,
              Array.from(
                origGroup.querySelectorAll<HTMLElement>(
                  'button, [role="button"]',
                ),
              ),
            )
          : null;
        if (kind === 'menu') {
          forwardMenuControl(ctx, orig, statusUrlNow());
        } else if (!orig) {
          window.open(statusUrlNow(), '_blank', 'noopener');
        } else {
          forwardClick(orig);
          syncButtonLater(ctx, btn, () => {
            const root = originalRoot();
            const groupNow = root ? engagementGroupOf(root) : null;
            return groupNow
              ? counterpart(
                  btn,
                  Array.from(
                    groupNow.querySelectorAll<HTMLElement>(
                      'button, [role="button"]',
                    ),
                  ),
                )
              : null;
          });
        }
      });
    }
  }
}

function wireCloneControls(clone: Element, ctx: PopupCtx): void {
  // Multi-photo carousel arrows/dots: page the clone's own snap
  // container locally (forwarding would scroll the timeline post
  // behind the popup). Arrows/dots are pointer-events:none at
  // rest in X's CSS, so genuine ones are forced clickable in the
  // clone and marked wired (the dead sweep must not degrade
  // them); the overlay pointerup/click capture also
  // geometry-hit-tests dots for presses whose target is the
  // media under the dot or that never produce a click on real X.
  //
  // Candidate recognition is loose (aria-label prefix for
  // arrows, empty-button-group structure for dots), so a button
  // is only marked wired when its media scope actually has a
  // carousel container, and its click is only claimed when
  // scrolling succeeds. A non-carousel "Next …" button or a
  // video-control group mistaken for dots is neither wired nor
  // dead-swept: scope wiring below may still forward it, and
  // otherwise its click passes through unclaimed instead of
  // being swallowed (audit 0.9.41 #8).
  const arrowCandidates = carouselArrowsOf(clone);
  for (const { el, dir } of arrowCandidates) {
    if (carouselContainerOf(mediaScopeOf(clone, el))) {
      // markWired sets pointer-events auto !important; a plain
      // style.pointerEvents='auto' here stripped the importance
      // and lost to the video-overlay none !important rule, so
      // mixed-media carousel arrows were unclickable (audit B1).
      markWired(el);
    }
    el.addEventListener('click', (event) => {
      if (scrollCarousel(mediaScopeOf(clone, el), dir)) {
        event.preventDefault();
        event.stopPropagation();
      }
    });
  }
  const dotCandidates: Array<{ el: HTMLElement; index: number }> = [];
  {
    const seenDots = new Set<HTMLElement>();
    // Own scope plus quoted scopes: carouselDotsOf(clone) counts
    // only focal slides, so a quoted carousel's dots would
    // otherwise be dead-swept.
    for (const scopeRoot of [clone, ...quotedRegionsForPopup(clone)]) {
      for (const dot of carouselDotsOf(scopeRoot)) {
        if (seenDots.has(dot.el)) continue;
        seenDots.add(dot.el);
        dotCandidates.push(dot);
      }
    }
  }
  for (const { el, index } of dotCandidates) {
    if (carouselContainerOf(mediaScopeOf(clone, el))) {
      markWired(el); // !important pointer-events; see arrows above
    }
    el.addEventListener('click', (event) => {
      if (scrollCarouselTo(mediaScopeOf(clone, el), index)) {
        event.preventDefault();
        event.stopPropagation();
      }
    });
  }

  for (const scope of cloneScopes(clone, ctx)) {
    wireScopeControls(scope, ctx);
  }

  // Dead-control sweep: anything button-like that was not wired
  // above (card buttons, video overlays, unknown chrome) must not
  // look clickable or take tab stops. Our own injected
  // copy/download buttons arrive after cloning with live handlers
  // (inline.ts) and are left alone; the overflow button is hidden
  // by CSS (its menu would render under the popup).
  // Carousel candidates are exempt even when not marked wired
  // (no container yet / not really a carousel): degrading them
  // would make a possibly-native button look dead and swallow
  // its click in the overlay handler.
  const carouselEls = new Set<HTMLElement>([
    ...arrowCandidates.map((a) => a.el),
    ...dotCandidates.map((d) => d.el),
  ]);
  clone
    .querySelectorAll<HTMLElement>('button, [role="button"], [role="radio"], [role="tab"]')
    .forEach((el) => {
      if (el.hasAttribute('data-omx-wired') || el.hasAttribute('data-omx-dead')) return;
      if (carouselEls.has(el)) return;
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
    /(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]+)\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?(?:[/?#]|$)/,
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
//
// Region determination is the shared core one —
// quotedRegionsOf/isQuoteCard via quotedRegionsForPopup — for
// marking, scopeChecker, cloneScopes and focal-media exclusion
// alike. The popup previously used its own text-only heuristic
// (a second POST_TEXT element was required), so a pure-media
// quoted post (role="link" card, author/time chrome + media, no
// body text) was treated as part of the outer post: unmarked
// (click dead), its controls wired as outer controls, its media
// claimed as focal (audit 0.9.41 #2).
function quotedRegionsForPopup(root: Element): Element[] {
  // Core determination only (nested article / role="link" card /
  // legacy plain-block quote with translation + community-note
  // exclusions): the popup's old private legacy fallback marked
  // a translated post's second text block as a quote card and
  // disagreed with download/lightbox/mediaFrames scope
  // (audit 0.9.43 P1-2 / P2-3).
  return quotedRegionsOf(root).filter(
    (region) => region !== root && root.contains(region),
  );
}

function findQuotedCard(clone: Element): Element | null {
  return quotedRegionsForPopup(clone)[0] ?? null;
}

function markQuotedCard(clone: Element, mainId: string, statusUrl: string): void {
  const card = findQuotedCard(clone);
  if (!card || card === clone) return;
  // Article marking already unified this region (quoted article).
  if (card.hasAttribute('data-omx-article-url')) return;
  if (card.hasAttribute('data-omx-quote-url')) return;
  // Only a status link inside the card itself counts; a status
  // link embedded in the focal text (or anywhere else in the
  // clone) must not become the card's target — with no anchor in
  // the card the pending/TweetDetail path below resolves it.
  for (const link of card.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')) {
    const url = statusUrlFromString(link.href, mainId);
    if (!url) continue;
    card.setAttribute('data-omx-quote-url', url);
    return;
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
const SHOW_MORE_LABELS = [
  '显示更多', '顯示更多', 'Show more', 'もっと見る', '더 보기',
  'Mostrar más', 'Mostrar mais', 'Afficher plus', 'Voir plus',
  'Mehr anzeigen', 'Mostra altro', 'Показать ещё', 'Показать еще',
  'عرض المزيد', 'إظهار المزيد', 'Daha fazla göster', 'और दिखाएँ',
  'और दिखाएं', 'Tampilkan lebih banyak', 'Meer weergeven',
  'Pokaż więcej', 'Показати більше', 'Hiển thị thêm',
  'แสดงเพิ่มเติม', 'Visa mer', 'Vis mere', 'Vis mer', 'Näytä lisää',
  'Zobrazit více', 'Εμφάνιση περισσότερων', 'הצג עוד',
  'نمایش بیشتر', 'مزید دکھائیں', 'আরও দেখুন', 'Ipakita pa',
  'Tunjukkan lagi', 'Afișează mai mult', 'Továbbiak megjelenítése',
  'Zobraziť viac', 'Prikaži više', 'Prikaži več', 'Rodyti daugiau',
  'Rādīt vairāk', 'Näita rohkem', 'Pokaži više', 'Покажи още',
  'Zobraz více', 'Vis mere', 'Sjá meira', 'Taispeáin níos mó',
];

function expandShowMore(article: Element): boolean {
  // Focal scope only: a quoted post's control belongs to the quote,
  // and body text that happens to read 显示更多 is not a control
  // (findShowMoreControl requires a real button-like element).
  const btn = findShowMoreControl(article);
  if (!btn) return false;
  try {
    forwardClick(btn);
    return true;
  } catch {
    return false;
  }
}

// restoreFocus=false when closing because a forwarded control
// opened an X menu/dialog: yanking focus back could dismiss it.
function closeTweetPopup(restoreFocus = true): void {
  clearPendingTimer();
  unlockBackgroundScroll();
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

/**
 * SPA navigation teardown, shared by popstate (below) and the
 * pushState/replaceState wrapper in lightbox.ts: cancel any
 * pending open (250ms double-click / 120ms show-more — including
 * a first click whose popup DOM does not exist yet, so there is
 * no close button to click) and close an open popup without
 * restoring focus (the route change owns focus now). No-op when
 * nothing is open or pending, so ordinary navigation is
 * untouched.
 */
export function closeTweetPopupOnNavigation(): void {
  if (pendingTimer === null && (!tpOverlay || tpOverlay.hidden)) {
    return;
  }
  cancelPendingOpen();
  closeTweetPopup(false);
}

let popupPopstateInstalled = false;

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
  // Back/forward navigation (X is an SPA: popstate, no unload)
  // closes the popup and cancels any pending open — otherwise the
  // modal floats over the navigated-to page, forwarding clone
  // controls to a post from the previous route, and a pending
  // 250ms/show-more open can pop up after the navigation. Focus
  // is not restored: the route change owns focus now.
  if (!popupPopstateInstalled) {
    popupPopstateInstalled = true;
    window.addEventListener('popstate', closeTweetPopupOnNavigation);
  }
  document.addEventListener(
    'dblclick',
    () => {
      if (pendingTimer !== null) cancelPendingOpen();
    },
    true,
  );
  // Drag-select guard (timeline): press travel + live selection.
  // Dragging across quoted/reply/body text to select it must not
  // open the popup or follow X's quote-card navigation on mouseup.
  let timelinePointerDown: { x: number; y: number; article: Element | null } | null =
    null;
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      timelinePointerDown = {
        x: event.clientX,
        y: event.clientY,
        article:
          target instanceof Element
            ? target.closest(ARTICLE_SELECTOR)
            : null,
      };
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
      if (target.closest('.omx-tweet-popup, #omx-root, .omx-lightbox')) return;
      // A native X menu/dialog overlay is open: this click is
      // X's dismiss gesture (or a click inside the menu itself).
      // Let it pass untouched — capturing it into a popup open
      // stranded the menu over the popup. Any pending popup open
      // is dropped for the same reason.
      // Video player / poster / play button keeps native behaviour.
      if (isVideoTarget(target)) return;
      // Both DOM generations: old article[data-testid="tweet"] and
      // new div[role="article"] wrapping article[role="none"] (flex
      // and grid shells alike — post-level structure is the same).
      const article = target.closest(ARTICLE_SELECTOR);
      if (!article) return;
      if (nativeOverlayOpen()) {
        cancelPendingOpen();
        return;
      }
      // Already viewing this tweet's detail page: no need for a popup.
      const current = location.pathname.match(/\/status\/(\d+)/)?.[1];
      if (current && tweetIdOf(article) === current) return;
      // Drag-select: a travelled press or a live selection inside
      // this post (body, quoted card, reply text) is the user
      // selecting text. Swallow the trailing click so neither the
      // popup nor X's native quote/body navigation fires. Plain
      // clicks on links/buttons with a stale selection elsewhere
      // are untouched: the selection must intersect this article.
      {
        const travelled =
          timelinePointerDown !== null &&
          timelinePointerDown.article === article &&
          Math.hypot(
            event.clientX - timelinePointerDown.x,
            event.clientY - timelinePointerDown.y,
          ) > 8;
        timelinePointerDown = null;
        let selecting = false;
        try {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim()) {
            const anchorIn =
              sel.anchorNode !== null && article.contains(sel.anchorNode);
            const focusIn =
              sel.focusNode !== null && article.contains(sel.focusNode);
            selecting = anchorIn || focusIn;
            if (selecting && sel.rangeCount > 0) {
              try {
                selecting = sel.getRangeAt(0).intersectsNode(target);
              } catch {
                /* keep anchor/focus verdict */
              }
            }
          }
        } catch {
          /* travel distance still guards */
        }
        const inQuoteOrBody =
          !!target.closest('[role="link"]') ||
          !!target.closest(POST_TEXT_SELECTOR) ||
          !target.closest('a, button, [role="button"], [role="radio"]');
        if ((travelled || selecting) && inQuoteOrBody) {
          cancelPendingOpen();
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (selecting && target.closest('[role="link"]')) {
          cancelPendingOpen();
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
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
      // Native interactive regions keep X's behaviour: links,
      // buttons, every interactive role (slider/menuitem/tab/
      // switch/...), our own skip-capture controls, article-card
      // regions and bounded player/link-card regions whose exact
      // target carries no role (seek track, card title). The
      // engagement bar's gaps are post body for click purposes —
      // they used to fall through to X's same-tab navigation
      // while the rest of the body opened the popup.
      // Bound by the OUTERMOST post: a quoted post's role=link
      // card wraps the inner article, so bounding by the inner
      // article would exclude the very card that makes the click
      // native (comprehensive daily-links regression).
      let outerArticle: Element = article;
      for (
        let parent = outerArticle.parentElement?.closest(ARTICLE_SELECTOR);
        parent;
        parent = parent.parentElement?.closest(ARTICLE_SELECTOR)
      ) {
        outerArticle = parent;
      }
      if (isNativeInteractiveClick(target, outerArticle)) return;
      // The translate toggle is a plain div in some DOM
      // generations; never hijack it.
      if (translationStateOf(article).toggle?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      // Ctrl/Cmd+click on the body: detail page in a new tab,
      // like a link, instead of the popup (or X's same-tab nav).
      if (event.metaKey || event.ctrlKey) {
        cancelPendingOpen();
        const id = tweetIdOf(article);
        if (id) {
          window.open(canonicalStatusUrlOf(article), '_blank', 'noopener');
        }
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
        pendingIdentity = postIdentity(article);
        pendingTimer = window.setTimeout(() => {
          pendingTimer = null;
          const pending = pendingArticle;
          const identity = pendingIdentity;
          pendingArticle = null;
          pendingIdentity = null;
          // Re-check at fire time, not just click time: the node
          // may have been recycled, and a native menu/dialog may
          // have opened during the double-click window (opening
          // over it would strand it; show() re-checks again for
          // the show-more wait).
          if (
            pending &&
            identity &&
            stillSamePost(pending, identity) &&
            !nativeOverlayOpen()
          ) {
            openTweetPopup(pending);
          }
        }, 250);
        return;
      }
      cancelPendingOpen();
      openTweetPopup(article);
    },
    true,
  );
}
