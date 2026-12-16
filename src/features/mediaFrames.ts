/**
 * Tag media frames so the layout CSS can size them.
 *
 * Old DOM: a media frame owns the padding-bottom ratio spacer
 * (`:is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])`).
 * New DOM (rewritten web app, no data-testid): post images are
 * <img src="https://pbs.twimg.com/media/..."> and videos are
 * <video>, both inside an h-full/w-full ancestor chain ending at
 * a relative overflow-hidden container, e.g.
 *   img.h-full.w-full.object-cover
 *     ← a.block.h-full.w-full ← div.h-full.w-full
 *     ← div.relative.h-full.w-full ← div.relative.overflow-hidden
 *     ← div.flex.flex-col
 *   video.h-full.w-full
 *     ← div.relative.isolate.flex.aspect-video.h-full
 *     ← div[role="group"] ← div.relative.overflow-hidden.w-full
 *     ← div.flex.flex-col
 * Capping only the img (or its photo link) does NOT shrink the
 * layout box: every h-full ancestor keeps the uncapped height.
 * So each media element and every ancestor up to and including
 * the overflow-hidden layer gets .omx-media-cap (max-height in
 * CSS), stopping before the post root / flex-col container.
 *
 * The first overflow-hidden layer is NOT always the outermost
 * box that reserves space (verified live 2026-12-12, Windows B,
 * 1315px media column, imageScale 0.5, max-height 50vh): a video
 * post's outer div.group.relative.w-full.overflow-hidden aspect
 * container stayed 1315x1644 around a capped 657x539 frame
 * (1105px of blank), a multi-photo carousel's absolute inset-0
 * layer stayed 1315x1115 around a 644x537 frame, and link-card /
 * article-cover containers likewise kept full-width height around
 * the capped cover. So the chain keeps climbing past the first
 * overflow-hidden layer while ancestors are still media-only
 * shells (aspect / absolute / overflow-hidden / group-relative
 * containers holding no post text, header or action bar); those
 * outer shells get .omx-media-shell and the outermost one is the
 * frame (.omx-media-frame), so the width-scale rule applies once
 * at the true outer box and never compounds. object-fit: contain
 * letterboxes inside the capped box; no crop.
 *
 * Frames holding more than one photo (or belonging to a post with
 * several photos, i.e. grid cells) get .omx-multi-photo: narrowing
 * a multi-photo frame breaks its fixed-size cells, so the CSS
 * width-narrowing rule leaves them full width; the shared
 * overflow-hidden container is still capped (once — tagging is
 * set-based, so photos sharing a container never stack caps),
 * and each photo inside gets object-fit: contain.
 */

import { POST_TEXT_SELECTOR, isOwnPostNode, isPotentialScrollX, isVideoPoster, postElements, postImagesOf } from '../core/dom';

const OLD_FRAME_SELECTOR =
  ':is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])';
const PHOTO_SELECTOR = '[data-testid="tweetPhoto"]';
const FRAME_CLASS = 'omx-media-frame';
const MULTI_CLASS = 'omx-multi-photo';
const CAP_CLASS = 'omx-media-cap';
const SHELL_CLASS = 'omx-media-shell';
const INLINE_CLASS = 'omx-inline-frame';
const SCROLL_X_CLASS = 'omx-scroll-x';

// Link-card thumbnails and article covers are not post photos
// (card_img, not /media/), so postImagesOf misses them; their
// containers reserve the same full-width aspect height and leave
// the same blank around the capped cover, so they are classified
// as media too. Cover labels mirror tweetPopup's article markers.
const CARD_IMAGE_SELECTOR = 'img[src*="pbs.twimg.com/card_img/"]';
const ARTICLE_COVER_SELECTOR = [
  '[data-testid="article-cover-image"]',
  '[aria-label="文章封面图片"]',
  '[aria-label="文章封面圖片"]',
  '[aria-label="Article cover image"]',
  '[aria-label="記事のカバー画像"]',
  '[aria-label="기사 표지 이미지"]',
  '[aria-label="Imagen de portada del artículo"]',
  '[aria-label="Imagem de capa do artigo"]',
  '[aria-label="Image de couverture de l’article"]',
  '[aria-label="Artikel-Titelbild"]',
  '[aria-label="Immagine di copertina dell’articolo"]',
  '[aria-label="Обложка статьи"]',
  '[aria-label="صورة غلاف المقال"]',
  '[aria-label="Makale kapak resmi"]',
  '[aria-label="लेख कवर छवि"]',
].join(', ');

function isOverflowHidden(el: HTMLElement): boolean {
  if (el.classList.contains('overflow-hidden')) return true;
  if (el.style.overflow === 'hidden' || el.style.overflowY === 'hidden') return true;
  // Our own multi-photo CSS forces overflow-y:hidden (and used to
  // force overflow:hidden): reading computed overflow back on an
  // element we already tagged would make classification depend
  // on its own previous verdict and self-lock (audit #1). Only
  // native class/inline signals count for tagged elements.
  if (el.classList.contains(MULTI_CLASS) || el.classList.contains(SCROLL_X_CLASS)) return false;
  try {
    const cs = getComputedStyle(el);
    return cs.overflow === 'hidden' || cs.overflowY === 'hidden';
  } catch {
    return false;
  }
}

/**
 * Is this tagged element a (potential) horizontal scroller that
 * must never be clipped? Native signals via isPotentialScrollX
 * (snap type / overflow classes / inline style — none of which
 * our stylesheet overrides), plus geometry: content wider than
 * the box with at least two media-bearing slide children, or a
 * live scrollLeft. Geometry alone on a one-child clipper (the
 * absolute layer around a carousel track) does NOT qualify:
 * that layer is a clipper, the track/scroller inside it pages.
 * Deliberately no computed-overflowX read on multi-tagged
 * elements, so re-classification is idempotent: a carousel
 * first seen before its slides laid out (scrollWidth still
 * fitting) gains the tag once geometry appears, and never loses
 * it to our own overflow override in between.
 */
function isScrollXElement(el: HTMLElement): boolean {
  if (isPotentialScrollX(el)) return true;
  try {
    if (el.scrollWidth <= el.clientWidth + 4) return false;
    if (el.scrollLeft > 0) return true;
    let slideChildren = 0;
    for (const child of Array.from(el.children)) {
      if (child.querySelector('img, video')) slideChildren++;
      if (slideChildren >= 2) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** The flex-col media column above the overflow-hidden layer: never cap it. */
function isFlexCol(el: HTMLElement): boolean {
  return el.classList.contains('flex') && el.classList.contains('flex-col');
}

/**
 * Is this ancestor still just a media shell — an aspect-ratio /
 * absolute / overflow-hidden container that reserves space for the
 * media and holds nothing else of the post? Such shells above the
 * first overflow-hidden layer must be capped too, or they keep
 * their full-width aspect height around the capped frame (the
 * 1105px blank under a capped video). Anything holding post text,
 * the author header (time link), the action bar, a quote container
 * or a card's title/excerpt text is not a shell: capping it would
 * shrink or clip real content.
 */
function isMediaShell(el: HTMLElement): boolean {
  // Quote containers navigate as a whole and hold author + text.
  if (el.getAttribute('role') === 'link') return false;
  if (el.querySelector('.x-engagement-button')) return false;
  if (el.querySelector(POST_TEXT_SELECTOR)) return false;
  if (el.querySelector('a[href*="/status/"] time')) return false;
  // Card titles/excerpts and quoted text live outside the cover
  // shell; a shell's own text is at most a duration/badge label.
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (text.length > 60) return false;
  const cls = el.classList;
  const hasAspectClass = [...cls].some((c) => c.startsWith('aspect-'));
  let computedAspect = false;
  let computedPosition = '';
  try {
    const cs = getComputedStyle(el);
    computedAspect = !!cs.aspectRatio && cs.aspectRatio !== 'auto';
    computedPosition = cs.position || '';
  } catch {
    /* class signals only */
  }
  return (
    isOverflowHidden(el) ||
    hasAspectClass ||
    computedAspect ||
    cls.contains('absolute') ||
    computedPosition === 'absolute' ||
    (cls.contains('group') && cls.contains('relative')) ||
    (cls.contains('relative') && cls.contains('w-full')) ||
    (computedPosition === 'relative' && cls.contains('w-full')) ||
    // Carousel track / slide row stretched to the shell box.
    (cls.contains('flex') && (cls.contains('h-full') || cls.contains('w-full')))
  );
}

/**
 * Walk from a media element up its ancestor chain, collecting the
 * elements that need the height cap. The chain always reaches the
 * first overflow-hidden ancestor (or the old-DOM spacer frame);
 * for new-DOM media it then keeps climbing while ancestors are
 * media-only shells (see isMediaShell), because that outer aspect
 * container is the box that actually reserves the blank height.
 * Stops before the post root / flex-col media column. Returns the
 * chain (media first), the frame element (outermost capped
 * ancestor, where width scaling applies) and the shell elements
 * above the first overflow-hidden layer. Old-DOM tweetPhoto media
 * never extends: its frame geometry is verified as-is on the flex
 * layout and the spacer frame already owns the height.
 */
function capChainOf(
  media: Element,
  postRoot: Element,
  extend: boolean,
): { chain: HTMLElement[]; frame: HTMLElement | null; shells: HTMLElement[] } {
  const chain: HTMLElement[] = [];
  const shells: HTMLElement[] = [];
  if (media instanceof HTMLElement) chain.push(media);
  let frame: HTMLElement | null = null;
  // An article-cover marker IS the overflow-hidden cover box, so the
  // boundary is already reached: ancestors above it (the card
  // container, itself overflow-hidden for its rounded corners) must
  // pass the media-shell test like any outer shell. Without this the
  // card was tagged as a second frame around the cover frame the
  // card_img chain had already found, and the width scale compounded
  // (cover rendered at scale^2 of the column, title squeezed into
  // the narrowed card — premortem fixture 2026-12-13).
  let reachedBoundary =
    media instanceof HTMLElement && isOverflowHidden(media);
  let el = media.parentElement;
  while (el && el !== postRoot && el !== document.body) {
    if (isFlexCol(el)) break;
    // Never cap an ancestor holding post chrome (body text, author
    // time link, action bar): if the player structure has no
    // overflow-hidden layer below the content column, the blind
    // climb would tag the whole post content as the frame and
    // max-width/max-height would shrink/clip the entire post.
    if (
      el.querySelector('.x-engagement-button') ||
      el.querySelector(POST_TEXT_SELECTOR) ||
      el.querySelector('a[href*="/status/"] time')
    ) {
      break;
    }
    if (reachedBoundary && !isMediaShell(el)) break;
    chain.push(el);
    frame = el;
    if (reachedBoundary) shells.push(el);
    if (el.matches(OLD_FRAME_SELECTOR) || isOverflowHidden(el)) {
      if (!extend) break;
      reachedBoundary = true;
    }
    el = el.parentElement;
  }
  if (!frame) {
    // Media sits directly under the post root (or has no usable
    // ancestor): fall back to the photo link / parent as before.
    const link = media.closest<HTMLElement>('a[href*="/photo/"]');
    const parent = media.parentElement;
    // Never fall back to the flex-col media column / card container:
    // capping that would shrink the whole card (title included).
    // The media element itself (e.g. an article cover div sitting
    // directly in the card column) is the safe frame then — and when
    // the media element is itself the overflow-hidden cover box it
    // is the frame outright, never its card parent.
    frame =
      (media instanceof HTMLElement && isOverflowHidden(media) ? media : null) ||
      link ||
      (parent && parent !== postRoot && !isFlexCol(parent)
        ? parent
        : media instanceof HTMLElement
          ? media
          : null);
    if (frame && !chain.includes(frame)) chain.push(frame);
  }
  return { chain, frame, shells };
}

/**
 * Tag media frames. With no argument, every frame on the page;
 * with a set of articles, only those posts (incremental path,
 * v0.9.32 — the full pass with getComputedStyle per shell was a
 * standing tax on every mutation batch). Idempotent; never throws.
 */
export function classifyMediaFrames(onlyArticles?: ReadonlySet<HTMLElement>): void {
  try {
    const frames = new Map<HTMLElement, boolean>();
    const caps = new Set<HTMLElement>();
    const shells = new Set<HTMLElement>();
    const mark = (frame: HTMLElement | null, multi: boolean): void => {
      if (!frame) return;
      frames.set(frame, (frames.get(frame) ?? false) || multi);
    };
    const markChain = (
      media: Element,
      postRoot: Element,
      multi: boolean,
      extend = true,
    ): void => {
      const { chain, frame, shells: chainShells } = capChainOf(media, postRoot, extend);
      for (const el of chain) caps.add(el);
      for (const el of chainShells) shells.add(el);
      // A shell that ends up holding several media (carousel track,
      // photo grid) is multi even when reached from one photo, so
      // the width rule never narrows the shared container.
      // A lazy poster + its <video> are one medium, not multi:
      // counting both left the shell full-column (light frame,
      // side blanks, badge at shell corner) instead of scaled.
      const frameMediaCount = frame
        ? frame.querySelectorAll('video').length +
          Array.from(
            frame.querySelectorAll<HTMLImageElement>('img[src*="pbs.twimg.com/media/"]'),
          ).filter((img) => !isVideoPoster(img)).length
        : 0;
      const frameMulti = multi || frameMediaCount > 1;
      mark(frame, frameMulti);
    };

    // Old DOM frames (multi = more than one tweetPhoto inside).
    const photoRoots: ParentNode[] = onlyArticles ? Array.from(onlyArticles) : [document];
    for (const photo of photoRoots.flatMap((r) =>
      Array.from(r.querySelectorAll<HTMLElement>(PHOTO_SELECTOR)),
    )) {
      try {
        const frame = photo.closest<HTMLElement>(OLD_FRAME_SELECTOR);
        if (!frame) continue;
        const multi = frame.querySelectorAll(PHOTO_SELECTOR).length > 1;
        mark(frame, multi);
        caps.add(frame);
        caps.add(photo);
        for (const img of photo.querySelectorAll<HTMLImageElement>('img')) caps.add(img);
      } catch {
        /* one bad photo must not stop the rest */
      }
    }

    // New DOM: group post images by post so grid cells (one frame
    // per photo, several photos per post) count as multi. Photos
    // sharing one overflow-hidden container mark that container
    // once (frames/caps are a Map/Set).
    for (const article of onlyArticles ?? postElements()) {
      try {
        const images = postImagesOf(article);
        // Mixed media counts as multi: a video+photo carousel
        // narrowed like a single photo breaks its slide cells
        // exactly like a photo grid. Own-post media only (a
        // quoted post's video must not widen the outer frame);
        // poster+video are one medium, hence max(videos, posters).
        const ownVideos = Array.from(
          article.querySelectorAll<HTMLVideoElement>('video'),
        ).filter((v) => isOwnPostNode(article, v));
        const ownPosters = Array.from(
          article.querySelectorAll<HTMLImageElement>('img'),
        ).filter((img) => isVideoPoster(img) && isOwnPostNode(article, img));
        const mediaCount =
          images.length + Math.max(ownVideos.length, ownPosters.length);
        const multi = mediaCount > 1;
        for (const img of images) {
          // Old-DOM tweetPhoto geometry is verified as-is; only
          // new-DOM media extends to the outer aspect shell.
          markChain(img, article, multi, !img.closest(PHOTO_SELECTOR));
        }
        for (const video of article.querySelectorAll<HTMLVideoElement>('video')) {
          markChain(video, article, multi && isOwnPostNode(article, video));
        }
        // Lazy posters: no <video> exists until play, so classify
        // the poster shell up front or it renders as a full-column
        // light frame and only rescales after the click.
        for (const img of article.querySelectorAll<HTMLImageElement>('img')) {
          if (isVideoPoster(img)) {
            markChain(img, article, multi && isOwnPostNode(article, img));
          }
        }
        // Link-card thumbnails and article covers: single-media
        // cards whose cover shell reserves the blank height. The
        // shell climb stops at the card's title/excerpt text, so
        // only the cover box is capped, never the whole card.
        for (const img of article.querySelectorAll<HTMLImageElement>(CARD_IMAGE_SELECTOR)) {
          markChain(img, article, false);
        }
        for (const cover of article.querySelectorAll<HTMLElement>(ARTICLE_COVER_SELECTOR)) {
          markChain(cover, article, false);
        }
      } catch {
        /* best effort per post */
      }
    }

    for (const el of caps) {
      try {
        if (!el.classList.contains(CAP_CLASS)) el.classList.add(CAP_CLASS);
      } catch {
        /* best effort per element */
      }
    }
    for (const el of shells) {
      try {
        if (!el.classList.contains(SHELL_CLASS)) el.classList.add(SHELL_CLASS);
      } catch {
        /* best effort per element */
      }
    }
    // React reuses DOM nodes across posts: a container tagged for a
    // previous post's media must not keep its cap when reused for a
    // text post (that would clip text at the image max-height).
    // Drop stale tags outside the popup clone (whose copied tags
    // are intentional and not part of this classification pass).
    const taggedSelector =
      `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}`;
    const tagged = onlyArticles
      ? Array.from(onlyArticles).flatMap((a) =>
          Array.from(a.querySelectorAll<HTMLElement>(taggedSelector)),
        )
      : Array.from(document.querySelectorAll<HTMLElement>(taggedSelector));
    for (const el of tagged) {
      try {
        if (el.closest('.omx-tweet-popup')) continue;
        if (!frames.has(el)) {
          el.classList.remove(FRAME_CLASS);
          el.classList.remove(MULTI_CLASS);
        }
        if (!caps.has(el)) el.classList.remove(CAP_CLASS);
        if (!shells.has(el)) el.classList.remove(SHELL_CLASS);
        if (!frames.has(el)) {
          el.classList.remove(INLINE_CLASS);
          el.style.removeProperty('--omx-frame-w');
          el.style.removeProperty('--omx-frame-ratio');
        }
        // Scroll-x lives on whichever ancestor actually scrolls
        // (frame, shell or inner cap/track), so it is only stale
        // when the element left the whole tagged chain; the
        // re-tagging pass below toggles it for every chain member.
        if (!frames.has(el) && !caps.has(el) && !shells.has(el)) {
          el.classList.remove(SCROLL_X_CLASS);
        }
      } catch {
        /* best effort per element */
      }
    }
    for (const [frame, isMulti] of frames) {
      try {
        if (!frame.classList.contains(FRAME_CLASS)) frame.classList.add(FRAME_CLASS);
        // X sometimes sizes a narrow/portrait frame with inline px
        // width/height inside a shrink-to-fit wrapper (align-self:
        // flow-start + inline max-width, live Mac 2026-12-13). A
        // percentage width against that indefinite containing block
        // resolves to 0 -> 0x456 blank. Tag it and let CSS scale
        // the definite px width instead of the column percentage.
        const iw = parseFloat(frame.style.width);
        const ih = parseFloat(frame.style.height);
        if (!isMulti && frame.style.width.endsWith('px') && iw > 0) {
          frame.classList.add(INLINE_CLASS);
          if (frame.style.getPropertyValue('--omx-frame-w') !== `${iw}px`) frame.style.setProperty('--omx-frame-w', `${iw}px`);
          if (frame.style.height.endsWith('px') && ih > 0) {
            if (frame.style.getPropertyValue('--omx-frame-ratio') !== `${iw} / ${ih}`) frame.style.setProperty('--omx-frame-ratio', `${iw} / ${ih}`);
          } else {
            frame.style.removeProperty('--omx-frame-ratio');
          }
        } else {
          frame.classList.remove(INLINE_CLASS);
          frame.style.removeProperty('--omx-frame-w');
          frame.style.removeProperty('--omx-frame-ratio');
        }
        // Frame is itself the horizontal snap scroller: tag it so
        // the multi-photo rules keep it scrollable. Detection
        // must not read computed overflowX here: once MULTI_CLASS
        // lands our own CSS owns that property, and the old read
        // self-locked scroll-x off forever (audit #1). Native
        // signals + geometry only, and no scrollWidth gate on
        // the signal path, so a not-yet-laid-out carousel keeps
        // its identity across re-classification (idempotent).
        frame.classList.toggle(SCROLL_X_CLASS, isMulti && isScrollXElement(frame));
        if (isMulti && !frame.classList.contains(MULTI_CLASS)) {
          frame.classList.add(MULTI_CLASS);
        } else if (!isMulti && frame.classList.contains(MULTI_CLASS)) {
          frame.classList.remove(MULTI_CLASS);
        }
      } catch {
        /* best effort per frame */
      }
    }
    // Ancestor chain: the scroller is often not the frame but a
    // shell/cap inside it (track inside the absolute layer, or
    // the absolute layer itself). Tag every chain member that is
    // a potential scroller so the CSS never clips it, whichever
    // level X put the scroll container at. Single-media chains
    // are excluded via the frame multi verdict: a lone video's
    // wrapper must not gain overflow-x:auto.
    const multiFrames = new Set(
      Array.from(frames).filter(([, m]) => m).map(([f]) => f),
    );
    for (const el of new Set([...caps, ...shells])) {
      try {
        if (frames.has(el)) continue; // handled with its verdict above
        const inMulti = Array.from(multiFrames).some(
          (f) => f.contains(el) || el.contains(f),
        );
        el.classList.toggle(SCROLL_X_CLASS, inMulti && isScrollXElement(el));
      } catch {
        /* best effort per element */
      }
    }
  } catch {
    // Classification is best-effort; it must never break the page.
  }
}

/** Remove every media-frame tag (master switch turned off): the
 *  layout CSS is already gone, but stale classes would still steer
 *  lightbox/popup frame detection and leave inline vars behind. */
export function clearMediaFrames(): void {
  const taggedSelector =
    `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}`;
  for (const el of document.querySelectorAll<HTMLElement>(taggedSelector)) {
    el.classList.remove(FRAME_CLASS, CAP_CLASS, SHELL_CLASS, MULTI_CLASS, INLINE_CLASS, SCROLL_X_CLASS);
    el.style.removeProperty('--omx-frame-w');
    el.style.removeProperty('--omx-frame-ratio');
  }
}
