/**
 * Tag media frames that hold more than one photo so the width-narrowing
 * rule can leave them alone.
 *
 * A media frame is the element that owns the padding-bottom ratio spacer
 * (`:is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])`).
 * Narrowing a single-photo frame to --omx-image-scale is safe, but
 * narrowing a multi-photo frame breaks its grid/carousel: the cells are
 * fixed-size, so photo 2 gets cut at the frame edge and the right-slot
 * photo is always clipped. Multi-photo frames therefore keep full width;
 * each photo inside still gets background-size: contain and the height
 * cap, so it is fully visible in its cell.
 *
 * A CSS-only exclusion does not work here: the tweetPhotos are not
 * direct siblings (each sits inside its own cell wrapper), so a
 * `:has([data-testid="tweetPhoto"] ~ [data-testid="tweetPhoto"])`
 * check never matches. Count descendants in JS instead.
 */

const FRAME_SELECTOR =
  ':is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])';
const PHOTO_SELECTOR = '[data-testid="tweetPhoto"]';
const MULTI_CLASS = 'omx-multi-photo';

/**
 * Tag every media frame on the page: frames with more than one photo get
 * .omx-multi-photo, single-photo frames have it removed. Idempotent —
 * frames already tagged correctly are skipped, so re-running is cheap
 * and never re-triggers layout. Never throws.
 */
export function classifyMediaFrames(): void {
  try {
    // Walk up from each photo to its nearest frame, so nested matches
    // (a frame inside another frame-shaped ancestor) tag exactly the
    // frame that owns the photo, never a higher ancestor.
    const frames = new Set<HTMLElement>();
    for (const photo of document.querySelectorAll<HTMLElement>(PHOTO_SELECTOR)) {
      try {
        const frame = photo.closest<HTMLElement>(FRAME_SELECTOR);
        if (frame) frames.add(frame);
      } catch {
        // One bad photo must not stop the rest.
      }
    }
    for (const frame of frames) {
      try {
        const isMulti = frame.querySelectorAll(PHOTO_SELECTOR).length > 1;
        if (isMulti && !frame.classList.contains(MULTI_CLASS)) {
          frame.classList.add(MULTI_CLASS);
        } else if (!isMulti && frame.classList.contains(MULTI_CLASS)) {
          frame.classList.remove(MULTI_CLASS);
        }
      } catch {
        // One bad frame must not stop the rest.
      }
    }
  } catch {
    // Classification is best-effort; it must never break the page.
  }
}
