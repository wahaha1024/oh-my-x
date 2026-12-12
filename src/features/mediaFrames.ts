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
 * CSS), stopping before the post root / flex-col container. The
 * overflow-hidden layer itself is the frame (.omx-media-frame):
 * the width-scale rule applies there only, so nested ancestors
 * never compound the percentage. Verified live: with the whole
 * chain capped the frame height becomes the cap and the outer
 * box shrinks; object-fit: contain letterboxes, no crop.
 *
 * Frames holding more than one photo (or belonging to a post with
 * several photos, i.e. grid cells) get .omx-multi-photo: narrowing
 * a multi-photo frame breaks its fixed-size cells, so the CSS
 * width-narrowing rule leaves them full width; the shared
 * overflow-hidden container is still capped (once — tagging is
 * set-based, so photos sharing a container never stack caps),
 * and each photo inside gets object-fit: contain.
 */

import { postElements, postImagesOf } from '../core/dom';

const OLD_FRAME_SELECTOR =
  ':is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])';
const PHOTO_SELECTOR = '[data-testid="tweetPhoto"]';
const FRAME_CLASS = 'omx-media-frame';
const MULTI_CLASS = 'omx-multi-photo';
const CAP_CLASS = 'omx-media-cap';

function isOverflowHidden(el: HTMLElement): boolean {
  if (el.classList.contains('overflow-hidden')) return true;
  try {
    const cs = getComputedStyle(el);
    return cs.overflow === 'hidden' || cs.overflowY === 'hidden';
  } catch {
    return false;
  }
}

/** The flex-col media column above the overflow-hidden layer: never cap it. */
function isFlexCol(el: HTMLElement): boolean {
  return el.classList.contains('flex') && el.classList.contains('flex-col');
}

/**
 * Walk from a media element up its ancestor chain, collecting the
 * elements that need the height cap. Stops after (and including)
 * the first overflow-hidden ancestor, the old-DOM spacer frame,
 * or before the post root / flex-col container, whichever comes
 * first. Returns the chain (media first) and the frame element
 * (outermost capped ancestor) for width scaling.
 */
function capChainOf(
  media: Element,
  postRoot: Element,
): { chain: HTMLElement[]; frame: HTMLElement | null } {
  const chain: HTMLElement[] = [];
  if (media instanceof HTMLElement) chain.push(media);
  let frame: HTMLElement | null = null;
  let el = media.parentElement;
  while (el && el !== postRoot && el !== document.body) {
    if (isFlexCol(el)) break;
    chain.push(el);
    frame = el;
    if (el.matches(OLD_FRAME_SELECTOR) || isOverflowHidden(el)) break;
    el = el.parentElement;
  }
  if (!frame) {
    // Media sits directly under the post root (or has no usable
    // ancestor): fall back to the photo link / parent as before.
    const link = media.closest<HTMLElement>('a[href*="/photo/"]');
    const parent = media.parentElement;
    frame = link || (parent && parent !== postRoot ? parent : null);
    if (frame && !chain.includes(frame)) chain.push(frame);
  }
  return { chain, frame };
}

/**
 * Tag every media frame on the page. Idempotent — elements already
 * tagged correctly are skipped, so re-running is cheap and never
 * re-triggers layout. Never throws.
 */
export function classifyMediaFrames(): void {
  try {
    const frames = new Map<HTMLElement, boolean>();
    const caps = new Set<HTMLElement>();
    const mark = (frame: HTMLElement | null, multi: boolean): void => {
      if (!frame) return;
      frames.set(frame, (frames.get(frame) ?? false) || multi);
    };
    const markChain = (media: Element, postRoot: Element, multi: boolean): void => {
      const { chain, frame } = capChainOf(media, postRoot);
      for (const el of chain) caps.add(el);
      mark(frame, multi);
    };

    // Old DOM frames (multi = more than one tweetPhoto inside).
    for (const photo of document.querySelectorAll<HTMLElement>(PHOTO_SELECTOR)) {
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
    for (const article of postElements()) {
      try {
        const images = postImagesOf(article);
        const multi = images.length > 1;
        for (const img of images) markChain(img, article, multi);
        for (const video of article.querySelectorAll<HTMLVideoElement>('video')) {
          markChain(video, article, false);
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
    for (const [frame, isMulti] of frames) {
      try {
        if (!frame.classList.contains(FRAME_CLASS)) frame.classList.add(FRAME_CLASS);
        if (isMulti && !frame.classList.contains(MULTI_CLASS)) {
          frame.classList.add(MULTI_CLASS);
        } else if (!isMulti && frame.classList.contains(MULTI_CLASS)) {
          frame.classList.remove(MULTI_CLASS);
        }
      } catch {
        /* best effort per frame */
      }
    }
  } catch {
    // Classification is best-effort; it must never break the page.
  }
}
