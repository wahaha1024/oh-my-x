import { getSettings, onSettingsChange } from '../core/config';
import {
  ARTICLE_SELECTOR,
  carouselArrowAt,
  carouselContainerOf,
  carouselDotAt,
  isPostImage,
  isVideoPoster,
  isVideoTarget,
  mediaScopeOf,
  postImagesOf,
  scrollCarousel,
  scrollCarouselTo,
} from '../core/dom';
import { WheelGesturePager, normalizeWheelDelta, withMediaName } from '../core/utils';
import { closeTweetPopupOnNavigation } from './tweetPopup';

let overlay: HTMLElement | null = null;
let imgEl: HTMLImageElement | null = null;
let urls: string[] = [];
let index = 0;
let scale = 1;
let rot = 0;
let tx = 0;
let ty = 0;
let drag: { x: number; y: number; tx: number; ty: number; pointerId: number | undefined } | null = null;
let restoreFocusTo: HTMLElement | null = null;
let closeBtn: HTMLButtonElement | null = null;
let prevBtn: HTMLButtonElement | null = null;
let nextBtn: HTMLButtonElement | null = null;
// Neighbour URLs already warmed by show()'s preload; without
// this every step() re-issued an Image load for both neighbours
// (cache hits, but pointless churn on each page turn).
const preloaded = new Set<string>();
let counterEl: HTMLElement | null = null;
let hintEl: HTMLElement | null = null;
let hintTimer: number | null = null;
const HINT_TEXT =
  '滚轮缩放 · 横滚/←/→ 循环切换 · 拖拽平移 · R 旋转 · 0 复位 · Esc 关闭';
const lightboxWheelPager = new WheelGesturePager();
let suppressClickUntil = 0;

/** Transient hint feedback (loop wrap / single photo): paging
 *  used to wrap silently from last to first, and ArrowRight on a
 *  single photo did nothing at all — both read as broken. */
function flashHint(text: string): void {
  if (!hintEl) return;
  hintEl.textContent = text;
  if (hintTimer !== null) window.clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    hintTimer = null;
    if (hintEl) hintEl.textContent = HINT_TEXT;
  }, 1400);
}

/** Keep the nav arrows beside the image instead of pinned to the
 *  screen edges (far from a portrait/narrow photo). Falls back to
 *  the stylesheet edge offsets before layout / image load. */
function placeNav(): void {
  if (!imgEl || !prevBtn || !nextBtn || !overlay || overlay.hidden) return;
  let rect: DOMRect;
  try {
    rect = imgEl.getBoundingClientRect();
  } catch {
    return;
  }
  if (!(rect.width > 0 && rect.height > 0)) return;
  const vw = window.innerWidth || rect.right;
  const btnW = 48;
  const gap = 12;
  const prevLeft = rect.left - btnW - gap;
  prevBtn.style.left = `${prevLeft >= 12 ? prevLeft : Math.max(12, rect.left + gap)}px`;
  prevBtn.style.right = 'auto';
  const nextLeft = rect.right + gap;
  nextBtn.style.left =
    nextLeft + btnW <= vw - 12
      ? `${nextLeft}px`
      : `${Math.max(12, rect.right - btnW - gap)}px`;
  nextBtn.style.right = 'auto';
}

function applyTransform(): void {
  if (!imgEl) return;
  imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale}) rotate(${rot}deg)`;
}

function show(): void {
  if (!imgEl || urls.length === 0) return;
  imgEl.src = urls[index];
  const multi = urls.length > 1;
  if (prevBtn) prevBtn.hidden = !multi;
  if (nextBtn) nextBtn.hidden = !multi;
  if (counterEl) {
    counterEl.hidden = !multi;
    counterEl.textContent = `${index + 1} / ${urls.length}`;
  }
  placeNav();
  // Warm both neighbours (wrap-around, same indices step()
  // lands on): orig-size photos otherwise download from zero
  // on every page turn and paging flashes blank. With 2 photos
  // next === prev; the Set dedupes that and repeat visits.
  if (multi) {
    const n = urls.length;
    for (const neighbour of [urls[(index + 1) % n], urls[(index - 1 + n) % n]]) {
      if (neighbour === urls[index] || preloaded.has(neighbour)) continue;
      preloaded.add(neighbour);
      const warm = new Image();
      warm.src = neighbour;
    }
  }
}

function reset(): void {
  scale = 1;
  rot = 0;
  tx = 0;
  ty = 0;
  applyTransform();
}

function step(delta: number): void {
  if (urls.length < 2) {
    flashHint('仅一张图片 · R 旋转 · 0 复位 · Esc 关闭');
    return;
  }
  const next = index + delta;
  index = (next + urls.length) % urls.length;
  reset();
  show();
  if (next >= urls.length) flashHint(`已循环到第一张（1 / ${urls.length}）`);
  else if (next < 0) flashHint(`已循环到最后一张（${urls.length} / ${urls.length}）`);
}

function ensure(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'omx-lightbox';
  overlay.hidden = true;
  // Modal dialog semantics + focusable so open() can move focus
  // in and Tab can be trapped here instead of wandering the
  // timeline behind the overlay (audit #6).
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '图片查看器');
  overlay.tabIndex = -1;

  imgEl = document.createElement('img');
  imgEl.className = 'omx-lb-img';
  imgEl.draggable = false; // native image drag eats swipe pointermove
  imgEl.addEventListener('load', placeNav);
  overlay.appendChild(imgEl);

  const hint = document.createElement('div');
  hint.className = 'omx-lb-hint';
  hint.textContent = HINT_TEXT;
  // Inline (styles.ts is outside this fix's scope): the 12px
  // bare text was hard to read over bright photos; pill backing
  // + 14px, and it now names the loop + 0-reset behaviour.
  hint.style.cssText =
    'font-size:14px;line-height:1.5;color:rgba(255,255,255,.92);' +
    'background:rgba(0,0,0,.55);padding:6px 14px;border-radius:999px;' +
    'white-space:nowrap;max-width:94vw;overflow:hidden;text-overflow:ellipsis;';
  hintEl = hint;
  overlay.appendChild(hint);

  // Visible close button, always shown (single photo too):
  // Esc / backdrop-click alone left mouse/touch users hunting
  // for the exit X's own viewer puts top-right.
  closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'omx-lb-close';
  closeBtn.setAttribute('aria-label', '关闭');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  // Same as nav: keep the overlay's drag/swipe pointerdown
  // (and its preventDefault) off the button.
  closeBtn.addEventListener('pointerdown', (event) => event.stopPropagation());
  overlay.appendChild(closeBtn);

  // Prev/next + counter: the lightbox replaces X's photo viewer,
  // whose arrows users expect — keyboard-only paging read as
  // "多图无法左右浏览" for mouse/touch (2026-12-16).
  const makeNav = (cls: string, label: string, glyph: string, delta: number) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `omx-lb-nav ${cls}`;
    btn.setAttribute('aria-label', label);
    btn.textContent = glyph;
    btn.style.width = '48px';
    btn.style.height = '48px';
    btn.style.fontSize = '30px';
    btn.style.background = 'rgba(255, 255, 255, .22)';
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      step(delta);
    });
    btn.addEventListener('pointerdown', (event) => event.stopPropagation());
    overlay?.appendChild(btn);
    return btn;
  };
  prevBtn = makeNav('omx-lb-prev', '上一张', '‹', -1);
  nextBtn = makeNav('omx-lb-next', '下一张', '›', 1);
  counterEl = document.createElement('div');
  counterEl.className = 'omx-lb-counter';
  // Top-left pill instead of top-centre bare text: centred, it
  // overlapped the photo's top edge / close button on narrow
  // viewports and was unreadable over bright images.
  counterEl.style.cssText =
    'top:16px;left:16px;transform:none;font-size:13px;' +
    'color:rgba(255,255,255,.92);background:rgba(0,0,0,.55);' +
    'padding:5px 12px;border-radius:999px;';
  overlay.appendChild(counterEl);
  window.addEventListener('resize', placeNav);

  overlay.addEventListener('click', (event) => {
    if (Date.now() < suppressClickUntil) return;
    if (event.target === overlay) close();
  });
  overlay.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || event.metaKey) return; // pinch-zoom
      event.preventDefault();
      // Horizontal / shift wheel pages through photos (same
      // gesture that scrolls X's carousel); vertical wheel zooms.
      const rawDx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dx = normalizeWheelDelta(rawDx, event.deltaMode);
      const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);
      // Diagonal momentum tail: events failing the axis ratio
      // still prove the gesture is alive — refresh the pager
      // clock or a >180ms diagonal stretch false-unlocks and
      // the resumed horizontal tail pages a second photo.
      if (urls.length > 1 && dx !== 0 && !event.shiftKey && Math.abs(dx) <= Math.abs(dy) * 1.25) {
        lightboxWheelPager.touch();
      }
      if (urls.length > 1 && dx !== 0 && (event.shiftKey || Math.abs(dx) > Math.abs(dy) * 1.25)) {
        // One page per gesture: the pager accumulates trackpad
        // deltas to a threshold, then locks out the momentum
        // tail (the old 250ms cooldown re-armed mid-tail and a
        // single swipe paged several photos).
        const dir = lightboxWheelPager.feed(dx, Date.now(), event.deltaMode !== 0);
        if (dir !== 0) step(dir);
        return;
      }
      // Proportional zoom: a trackpad burst of small deltas must
      // not each add a full mouse-notch step. 100px = one notch.
      const zoomStep = Math.max(-0.3, Math.min(0.3, -dy * 0.0015));
      scale = Math.min(6, Math.max(0.3, scale + zoomStep));
      // 1 + 0.15 - 0.15 = 0.9999999999999999 in floating point:
      // without snapping, scale===1 swipe paging silently died
      // after zooming in and back out (phaseX2).
      scale = Math.round(scale * 100) / 100;
      if (Math.abs(scale - 1) < 0.01) scale = 1;
      applyTransform();
    },
    { passive: false },
  );
  overlay.addEventListener('pointerdown', (event) => {
    if (!imgEl) return;
    // Primary pointer, primary button only: a right-drag must
    // not pan (and must keep its context menu), a second finger
    // must not steal/overwrite the first finger's drag state.
    // isPrimary is undefined on synthetic MouseEvents in tests;
    // only an explicit false is a secondary pointer.
    if (event.isPrimary === false || event.button !== 0) return;
    if (drag) return;
    event.preventDefault();
    drag = { x: event.clientX, y: event.clientY, tx, ty, pointerId: event.pointerId };
    try {
      overlay?.setPointerCapture(event.pointerId);
    } catch {
      /* capture is best-effort (synthetic events, jsdom) */
    }
  });
  const isDragPointer = (event: PointerEvent): boolean =>
    !!drag &&
    (drag.pointerId === undefined ||
      event.pointerId === undefined ||
      event.pointerId === drag.pointerId);
  overlay.addEventListener('pointermove', (event) => {
    if (!drag || !isDragPointer(event)) return;
    tx = drag.tx + (event.clientX - drag.x);
    ty = drag.ty + (event.clientY - drag.y);
    applyTransform();
  });
  overlay.addEventListener('pointercancel', (event) => {
    if (!isDragPointer(event)) return;
    drag = null;
    if (scale <= 1.01) reset();
  });
  overlay.addEventListener('pointerup', (event) => {
    if (drag && !isDragPointer(event)) return;
    // Any real drag suppresses the release click (it lands on
    // the overlay and would close the lightbox).
    if (drag && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 10) {
      suppressClickUntil = Date.now() + 400;
    }
    // Horizontal swipe at ~1x pages; zoomed drag still pans.
    if (drag && scale <= 1.01 && urls.length > 1) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        drag = null;
        // The release click lands on the overlay (image moved
        // away) and would close the lightbox right after paging.
        suppressClickUntil = Date.now() + 400;
        step(dx < 0 ? 1 : -1);
        return;
      }
    }
    drag = null;
    if (scale <= 1.01) reset();
  });
  // Focus inside #omx-root (settings panel) or #omx-top
  // (overflow menu) owns its keys: the panel can be open and
  // focused while the lightbox is up, and Escape/Tab/arrows/R
  // typed there belong to the panel (close panel, move between
  // fields, edit text), not to the lightbox behind it. Passing
  // means no preventDefault and no stopImmediatePropagation.
  const focusInScriptUi = (event: KeyboardEvent): boolean => {
    const inUi = (node: EventTarget | null): boolean => {
      if (!(node instanceof Element)) return false;
      if (node.closest('#omx-top')) return true;
      const rootEl = node.closest('#omx-root');
      if (!rootEl) return false;
      // Only while the panel is actually open: after it closes,
      // focus often remains on the badge/tab inside #omx-root,
      // and Escape must go back to closing the lightbox.
      const panelEl = rootEl.querySelector<HTMLElement>('.omx-panel');
      return !!panelEl && !panelEl.hidden;
    };
    return inUi(event.target) || inUi(document.activeElement);
  };
  document.addEventListener(
    'keydown',
    (event) => {
      if (!overlay || overlay.hidden) return;
      if (focusInScriptUi(event)) return;
      // Browser/OS combos pass through untouched: Ctrl/Cmd+R
      // reloads (it used to also rotate), Ctrl+W/T/zoom, Alt+Tab
      // etc. are not ours to claim. Function keys likewise.
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^F\d{1,2}$/.test(event.key)) return;
      const intercept = (): void => {
        event.preventDefault();
        // stopImmediatePropagation, not just preventDefault:
        // X's own capture handlers (and the popup's) must not
        // also act on the key behind the modal.
        event.stopImmediatePropagation();
      };
      if (event.key === 'Escape') {
        intercept();
        close();
      } else if (event.key === 'Tab') {
        // Focus trap: cycle overlay -> close -> prev -> next
        // -> overlay (close first, matching DOM order).
        intercept();
        const focusables = [closeBtn, prevBtn, nextBtn].filter(
          (b): b is HTMLButtonElement => !!b && !b.hidden,
        );
        const order: HTMLElement[] = [overlay, ...focusables];
        const current = order.indexOf(document.activeElement as HTMLElement);
        const nextIndex = event.shiftKey
          ? (current <= 0 ? order.length - 1 : current - 1)
          : (current < 0 || current >= order.length - 1 ? 0 : current + 1);
        order[nextIndex].focus();
      } else if (event.key === 'r' || event.key === 'R') {
        intercept();
        rot = (rot + 90) % 360;
        applyTransform();
      } else if (event.key === '0') {
        // Reset zoom/pan/rotation (named in the hint; R alone
        // only rotates, with no way back but paging).
        intercept();
        reset();
      } else if (event.key === 'ArrowLeft') {
        intercept();
        step(-1);
      } else if (event.key === 'ArrowRight') {
        intercept();
        step(1);
      } else if (
        (event.key === 'Enter' || event.key === ' ') &&
        event.target instanceof Element &&
        overlay.contains(event.target) &&
        event.target.closest('button')
      ) {
        // Native activation of the focused nav button.
        return;
      } else {
        // Everything else is intercepted so X timeline shortcuts
        // (l/r/n///j/k, Enter/Space on a background control)
        // cannot act on the post behind the lightbox.
        intercept();
      }
    },
    true,
  );
  // A Space/Enter keyup outside the overlay would still activate
  // a background button if focus somehow escaped; claim those.
  document.addEventListener(
    'keyup',
    (event) => {
      if (!overlay || overlay.hidden) return;
      if (focusInScriptUi(event)) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.target instanceof Element && overlay.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  // Back/Forward is an X SPA route change: without this the
  // modal (and its key-eating focus trap) stayed floating over
  // the page navigated to, with restoreFocusTo pointing at a
  // detached timeline node. Deliberately no pushState entry of
  // our own — Back keeps its normal meaning (leave the page,
  // lightbox closes with it) instead of fighting X's router
  // over a same-URL history entry. close() no-ops when hidden,
  // so ordinary timeline Back/Forward is untouched.
  window.addEventListener('popstate', () => close());

  document.body.appendChild(overlay);
}

function open(list: string[], start: number): void {
  ensure();
  if (!overlay) return;
  urls = list;
  index = Math.max(0, Math.min(start, list.length - 1));
  reset();
  show();
  if (overlay.hidden) {
    const active = document.activeElement;
    restoreFocusTo =
      active instanceof HTMLElement && active !== document.body ? active : null;
  }
  overlay.hidden = false;
  drag = null;
  lightboxWheelPager.reset();
  if (hintEl) hintEl.textContent = HINT_TEXT;
  placeNav();
  overlay.focus({ preventScroll: true });
}

function close(): void {
  if (!overlay || overlay.hidden) return;
  overlay.hidden = true;
  drag = null;
  const target = restoreFocusTo;
  restoreFocusTo = null;
  if (target && target.isConnected) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* focus restore is best-effort */
    }
  }
}

function imagesOf(article: Element): string[] {
  // Images only: postImagesOf's old-DOM branch counts a video
  // poster inside [data-testid="tweetPhoto"] as a post image, so
  // a mixed photo+video post paged through the poster as if it
  // were a photo. Dedupe AFTER orig-normalising: the same photo
  // at two sizes otherwise appears twice and paging looks stuck.
  return [
    ...new Set(
      postImagesOf(article)
        .filter((img) => !isVideoPoster(img))
        .map((img) => withMediaName(img.src, 'orig'))
        .filter(Boolean),
    ),
  ];
}

/**
 * Is a frame-fallback click (target is a media overlay/shell,
 * not the <img> itself) excluded from the lightbox? Buttons,
 * anchors and control groups always are. A role="link" ancestor
 * excludes only when it is a quoted-post scope
 * (mediaScopeOf(article, link) !== article, i.e. isQuoteCard
 * claimed it): the post's OWN media wrapped in a role="link"
 * clickable shell must still open the lightbox — the old broad
 * [role="link"] exclusion made such photos unopenable
 * (finding 9). Exported for regression tests.
 */
export function isLightboxFrameClickExcluded(target: Element): boolean {
  if (
    target.closest(
      'button, a, [role="button"], [role="group"], [data-omx-skip-capture]',
    )
  ) {
    return true;
  }
  const link = target.closest('[role="link"]');
  if (!link) return false;
  const article = target.closest(ARTICLE_SELECTOR);
  return !article || mediaScopeOf(article, link) !== article;
}

/**
 * SPA navigation closes the lightbox and the tweet popup.
 * popstate (Back/Forward) already did; X's router navigates
 * forward with history.pushState, which fires no event — a
 * popup/lightbox left open floated over the navigated-to page,
 * forwarding clone controls to a post from the previous route.
 *
 * The wrapper is deliberately transparent: it calls the
 * original with the same this/arguments, propagates its return
 * value and its exceptions (a rejected cross-origin pushState
 * must not close anything), and only afterwards — if the route
 * actually changed — closes our modals. Same-URL pushes and
 * hash-only changes are not navigations and close nothing;
 * replaceState only counts when the pathname changes (X also
 * replaceStates query/scroll state in place). Closing never
 * throws back into the router. Idempotent: a marked wrapper is
 * never wrapped again, and no restore is needed (the wrapper
 * is behaviour-identical when no modal is open).
 *
 * The popup is closed through tweetPopup's exported
 * closeTweetPopupOnNavigation hook (the same teardown its
 * popstate handler runs), so its internal state — scroll lock,
 * pending-open timer/article, clone body — is torn down even
 * for a first click still in the 250ms pending-open window
 * before the popup DOM was ever created (no close button
 * exists to click in that state).
 */
let historyNavInstalled = false;
function installHistoryNavClose(): void {
  if (historyNavInstalled) return;
  historyNavInstalled = true;
  const closeModals = (): void => {
    try {
      close();
      // Direct hook, not a close-button click: a pending first
      // open has no popup DOM/button yet, and the hook cancels
      // its timer (and bumps the generation) so it cannot pop
      // up after the navigation. No-op when nothing is open.
      closeTweetPopupOnNavigation();
      // A floating overflow menu anchored to the previous route
      // is stale too; inline.ts re-checks isConnected on toggle.
      document.querySelector('.omx-inline-menu')?.remove();
    } catch {
      /* never break X's router from a history wrapper */
    }
  };
  type HistoryFn = (state: unknown, title: string, url?: string | URL | null) => void;
  const wrap = (name: 'pushState' | 'replaceState'): void => {
    const original = history[name] as HistoryFn & { __omxNavClose?: boolean };
    if (typeof original !== 'function' || original.__omxNavClose) return;
    const wrapped = function (
      this: History,
      state: unknown,
      title: string,
      url?: string | URL | null,
    ): void {
      const before = location.pathname + location.search;
      const beforePath = location.pathname;
      const result = original.call(this, state, title, url);
      const routeChanged =
        name === 'pushState'
          ? location.pathname + location.search !== before
          : location.pathname !== beforePath;
      if (routeChanged) closeModals();
      return result;
    } as HistoryFn & { __omxNavClose?: boolean };
    wrapped.__omxNavClose = true;
    try {
      history[name] = wrapped as typeof history.pushState;
    } catch {
      /* frozen history object: popstate handling still applies */
    }
  };
  wrap('pushState');
  wrap('replaceState');
}

export function startLightbox(): void {
  installHistoryNavClose();
  // Mouse drag-to-page on timeline carousels: desktop drag does
  // not scroll natively (image drag ghost instead), so left-drag
  // appeared dead (2026-12-27 Windows Chrome). Drag scrolls the
  // snap container; release snaps to the nearest slide and the
  // trailing click is swallowed so lightbox/popup do not open.
  let drag: { container: HTMLElement; scope: Element; startX: number; startScroll: number; moved: boolean } | null = null;
  let suppressCarouselClickUntil = 0;
  document.addEventListener('dragstart', (event) => {
    const target = event.target as Element;
    if (target.closest?.('.omx-media-frame.omx-multi-photo, .omx-media-shell.omx-multi-photo')) {
      event.preventDefault();
    }
  }, true);
  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    if (!getSettings().enabled) return;
    const target = event.target as Element;
    if (!(target instanceof Element)) return;
    if (target.closest('button, [role="button"], .omx-inline-btn, video')) return;
    const article = target.closest(ARTICLE_SELECTOR);
    if (!article || target.closest('.omx-tweet-popup, .omx-lightbox')) return;
    const scope = mediaScopeOf(article, target);
    const container = carouselContainerOf(scope);
    if (!container || !container.contains(target)) return;
    if (container.scrollWidth - container.clientWidth <= 4) return;
    drag = { container, scope, startX: event.clientX, startScroll: container.scrollLeft, moved: false };
    container.style.scrollSnapType = 'none';
  }, true);
  document.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 8) return;
    drag.moved = true;
    drag.container.scrollLeft = drag.startScroll - dx;
    event.preventDefault();
  }, true);
  const endDrag = () => {
    if (!drag) return;
    const { container, scope, moved } = drag;
    drag = null;
    container.style.scrollSnapType = '';
    if (!moved) return;
    suppressCarouselClickUntil = Date.now() + 400;
    // Snap to nearest slide target via one page step toward the
    // drag direction from the nearest resting position.
    const max = container.scrollWidth - container.clientWidth;
    container.scrollLeft = Math.max(0, Math.min(max, container.scrollLeft));
    void scope;
  };
  document.addEventListener('pointerup', endDrag, true);
  document.addEventListener('pointercancel', endDrag, true);
  document.addEventListener('click', (event) => {
    if (Date.now() > suppressCarouselClickUntil) return;
    suppressCarouselClickUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  // Timeline / popup carousel wheel: X's native scroll-snap
  // container takes the full trackpad momentum, so one swipe
  // sails past several slides. Claim horizontal wheel over a
  // real carousel container and page exactly one slide per
  // gesture (same pager as the lightbox). Vertical wheel is
  // untouched (page scroll), touch swipe stays native, and
  // arrows/dots keep their click paths. At the ends we still
  // claim the gesture (no wrap, no scroll chaining into the
  // page) — wrapping is the arrows' behaviour, not a swipe's.
  const carouselPagers = new WeakMap<Element, WheelGesturePager>();
  // Native viewer pager is a singleton, not per-element: React
  // replaces the slide list node when the photo changes, and a
  // per-element pager re-armed mid-momentum (photo/1 -> /3 in
  // the 2026-12-20 browsing simulation).
  const nativeViewerPager = new WheelGesturePager();
  const pagerFor = (el: Element): WheelGesturePager => {
    let pager = carouselPagers.get(el);
    if (!pager) {
      pager = new WheelGesturePager();
      carouselPagers.set(el, pager);
    }
    return pager;
  };
  // Last carousel page time: a non-horizontal (diagonal tail)
  // event only needs the expensive scope/container lookup to
  // touch the locked pager when a page happened recently —
  // otherwise touch() is a no-op and the lookup is pure cost
  // on every vertical scroll event (Claude audit P2-4).
  let lastCarouselPageAt = 0;
  let lastCarouselContainer: Element | null = null;
  document.addEventListener(
    'wheel',
    (event) => {
      if (!getSettings().enabled) return;
      if (event.ctrlKey || event.metaKey) return; // pinch-zoom
      const rawDx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dx = normalizeWheelDelta(rawDx, event.deltaMode);
      const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);
      if (!dx) return;
      const horizontal = event.shiftKey || Math.abs(dx) > Math.abs(dy) * 1.25;
      if (!horizontal) {
        // Vertical/diagonal scroll (the overwhelming majority,
        // trackpads emit tiny deltaX throughout): no DOM query,
        // no mediaScopeOf, no scrollWidth layout read. The
        // native pager touch is a cheap state check; the
        // carousel touch needs its container, so only pay the
        // lookup inside the post-page momentum window.
        nativeViewerPager.touch();
        if (Date.now() - lastCarouselPageAt > 2000) return;
        const tailTarget = event.target;
        if (!(tailTarget instanceof Element)) return;
        // Diagonal tail is over the same container that paged:
        // touch its pager directly, no scope lookup at all.
        if (lastCarouselContainer?.contains(tailTarget)) {
          pagerFor(lastCarouselContainer).touch();
        }
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.omx-lightbox')) return; // own handler
      // Native photo viewer (script lightbox off / direct
      // /photo/N): X's own pager eats the whole trackpad
      // momentum — one swipe jumped photo/1 -> photo/4 on
      // /i/history (2026-12-20). The viewer is a dialog whose
      // slides are role=list > role=listitem (verified real X);
      // claim horizontal wheel there, page once per gesture via
      // the viewer's own Arrow keys.
      const nativeList = target.closest('[role="dialog"] [role="list"]');
      if (
        nativeList &&
        /\/(photo|video)\/\d+/.test(location.pathname) &&
        nativeList.querySelectorAll(':scope > [role="listitem"]').length >= 2 &&
        nativeList.querySelector('img[src*="pbs.twimg.com/media/"], video')
      ) {
        event.preventDefault();
        event.stopPropagation();
        const dir = nativeViewerPager.feed(dx, Date.now(), event.deltaMode !== 0);
        if (dir !== 0) {
          // Dispatch from inside the dialog (focused element if
          // it is in there, else the dialog/list) with bubbles,
          // so the synthetic Arrow reaches listeners on the
          // slide, dialog, document and window alike — a
          // document-targeted event never propagates down to a
          // dialog-bound handler (Claude audit P2-5). keyCode/
          // which are set for handlers that read those instead
          // of key (KeyboardEvent init cannot set them).
          const dialog = nativeList.closest('[role="dialog"]');
          const active = document.activeElement;
          // Not an editable field inside the dialog (reply box):
          // X's keyboard guard would swallow the Arrow there.
          const activeUsable =
            active instanceof Element &&
            dialog?.contains(active) &&
            !active.closest('input, textarea, [contenteditable="true"]');
          const dispatchTarget = activeUsable ? active : (dialog ?? nativeList);
          const keyEvent = new KeyboardEvent('keydown', {
            key: dir > 0 ? 'ArrowRight' : 'ArrowLeft',
            code: dir > 0 ? 'ArrowRight' : 'ArrowLeft',
            bubbles: true,
            cancelable: true,
          });
          const keyCode = dir > 0 ? 39 : 37;
          Object.defineProperty(keyEvent, 'keyCode', { value: keyCode });
          Object.defineProperty(keyEvent, 'which', { value: keyCode });
          dispatchTarget.dispatchEvent(keyEvent);
        }
        return;
      }
      const article = target.closest(ARTICLE_SELECTOR);
      if (!article) return;
      const scope = mediaScopeOf(article, target);
      const container = carouselContainerOf(scope);
      if (!container || !container.contains(target)) return;
      const max = container.scrollWidth - container.clientWidth;
      if (max <= 4) return;
      event.preventDefault();
      event.stopPropagation();
      const pager = pagerFor(container);
      const dir = pager.feed(dx, Date.now(), event.deltaMode !== 0);
      if (dir === 0) return;
      lastCarouselPageAt = Date.now();
      lastCarouselContainer = container;
      if (dir > 0 && container.scrollLeft >= max - 4) return;
      if (dir < 0 && container.scrollLeft <= 4) return;
      scrollCarousel(scope, dir);
    },
    { capture: true, passive: false },
  );
  // Master switch off while the lightbox is open: close it instead
  // of leaving script UI floating over a disabled script.
  onSettingsChange((settings) => {
    if (!settings.enabled || !settings.download.lightbox) close();
  });
  document.addEventListener(
    'click',
    (event) => {
      const settings = getSettings();
      if (!settings.enabled || !settings.download.lightbox) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as Element;
      // Carousel arrows/dots are pointer-events:none at rest, so
      // the click lands on the slide under them. Page the
      // carousel instead of opening the lightbox on that photo —
      // or, on a mixed-media carousel, instead of toggling the
      // video slide under the arrow: this check must run BEFORE
      // the video-target exclusion, or arrows over a video slide
      // are dead. Slide identity is by slide element (photo,
      // video or poster), via carouselSlidesOf in dom.ts.
      const arrowArticle = target.closest(ARTICLE_SELECTOR);
      // Popup clone arrows/dots page via the popup's own
      // pointerup / click handlers (with trailing-click
      // suppression); claiming them here too paged twice.
      if (arrowArticle && !target.closest('.omx-tweet-popup')) {
        {
          const dot = carouselDotAt(arrowArticle, event.clientX, event.clientY);
          const arrow = dot
            ? null
            : carouselArrowAt(arrowArticle, event.clientX, event.clientY);
          if (dot || arrow) {
            // Page the control's own media scope (own vs quoted
            // carousel), not the outer post.
            const scope = mediaScopeOf(arrowArticle, (dot ?? arrow)!.el);
            const paged = dot
              ? scrollCarouselTo(scope, dot.index)
              : scrollCarousel(scope, arrow!.dir);
            // Claim the click when we paged, and also when the
            // click fell through a pointer-events:none arrow/dot
            // onto media (native control never saw it; opening
            // the lightbox / toggling the video is the bug).
            // Only when the click actually landed on the native
            // control and we could not page do we let X's own
            // handler have it.
            const control = (dot ?? arrow)!.el;
            if (paged || !(target === control || control.contains(target))) {
              event.preventDefault();
              event.stopImmediatePropagation();
              return;
            }
          }
        }
      }
      // Video player / poster / play button: never claim the click.
      if (isVideoTarget(target)) return;
      // The click may land on a media overlay/frame element rather
      // than the <img> itself (new DOM wraps photos in aspect
      // shells); resolve the photo inside the clicked frame.
      let img = target.closest?.('img') as HTMLImageElement | null;
      if (!img || !isPostImage(img)) {
        // Frame fallback only for clicks on the media area itself:
        // a frame tag can wrap the whole post (article-cover
        // climb), and claiming those clicks would swallow inline
        // buttons / body clicks inside it. A role="link" ancestor
        // excludes only quote scope; own media in a role="link"
        // shell still opens (isLightboxFrameClickExcluded).
        if (isLightboxFrameClickExcluded(target)) return;
        // Own role="link" media shell with no classified frame
        // yet: the shell itself is the frame to resolve the
        // photo from, provided it is media-only (no body text /
        // engagement bar — those clicks are the post's, and the
        // engagement check below covers the bar).
        const ownLinkShell = target.closest('[role="link"]');
        const frame =
          target.closest?.('.omx-media-frame, [data-testid="tweetPhoto"]') ??
          (ownLinkShell &&
          !ownLinkShell.querySelector(
            '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal',
          )
            ? ownLinkShell
            : null);
        if (!frame || frame.querySelector('.x-engagement-button')) return;
        if (frame.querySelector('video')) return;
        // Geometry hit-test: clicking slide 3's overlay/aspect
        // shell used to open the lightbox at slide 1 (first img
        // in the frame). Pick the photo under the click point,
        // else the nearest photo centre.
        const candidates = Array.from(frame.querySelectorAll('img')).filter(
          (el) => isPostImage(el) && !isVideoPoster(el),
        ) as HTMLImageElement[];
        img =
          candidates.find((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.width > 0 && r.height > 0 &&
              event.clientX >= r.left && event.clientX <= r.right &&
              event.clientY >= r.top && event.clientY <= r.bottom
            );
          }) ??
          candidates
            .map((el) => {
              const r = el.getBoundingClientRect();
              const dx = r.left + r.width / 2 - event.clientX;
              const dy = r.top + r.height / 2 - event.clientY;
              return { el, dist: dx * dx + dy * dy };
            })
            .sort((a, b) => a.dist - b.dist)[0]?.el ??
          null;
      }
      if (!img || !isPostImage(img) || isVideoPoster(img)) return;
      // A photo inside a link (link card / article card anchor)
      // belongs to the link, not the lightbox — claiming it made
      // card clicks open the image instead of the article/site.
      // X photo anchors point at /photo/ or the status page.
      const anchor = img.closest('a[href]');
      if (anchor) {
        const href = anchor.getAttribute('href') || '';
        if (!/\/photo\/|\/status\//.test(href)) return;
      }
      const article = img.closest(ARTICLE_SELECTOR);
      if (!article) return;
      // Scope by the clicked photo: quoted photos page within the
      // quote, own photos within the post — never mixed.
      const list = imagesOf(mediaScopeOf(article, img));
      if (list.length === 0) return;
      event.preventDefault();
      // stopImmediatePropagation, not just stopPropagation: the
      // popup handler is another capture listener on document, and
      // stopPropagation does not stop same-node listeners — that
      // is how one image click opened lightbox AND popup
      // (verified live 2026-12-12). Registered before the popup
      // handler in main.ts as well.
      event.stopImmediatePropagation();
      const start = Math.max(0, list.indexOf(withMediaName(img.src, 'orig')));
      open(list, start);
    },
    true,
  );
}
