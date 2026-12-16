import { getSettings, onSettingsChange } from '../core/config';
import {
  ARTICLE_SELECTOR,
  carouselArrowAt,
  isPostImage,
  isVideoPoster,
  isVideoTarget,
  postImagesOf,
  scrollCarousel,
} from '../core/dom';
import { withMediaName } from '../core/utils';

let overlay: HTMLElement | null = null;
let imgEl: HTMLImageElement | null = null;
let urls: string[] = [];
let index = 0;
let scale = 1;
let rot = 0;
let tx = 0;
let ty = 0;
let drag: { x: number; y: number; tx: number; ty: number } | null = null;
let prevBtn: HTMLButtonElement | null = null;
let nextBtn: HTMLButtonElement | null = null;
let counterEl: HTMLElement | null = null;
let lastWheelStep = 0;
let suppressClickUntil = 0;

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
}

function reset(): void {
  scale = 1;
  rot = 0;
  tx = 0;
  ty = 0;
  applyTransform();
}

function step(delta: number): void {
  if (urls.length < 2) return;
  index = (index + delta + urls.length) % urls.length;
  reset();
  show();
}

function ensure(): void {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.className = 'omx-lightbox';
  overlay.hidden = true;

  imgEl = document.createElement('img');
  imgEl.className = 'omx-lb-img';
  imgEl.draggable = false; // native image drag eats swipe pointermove
  overlay.appendChild(imgEl);

  const hint = document.createElement('div');
  hint.className = 'omx-lb-hint';
  hint.textContent = '滚轮缩放 · 横滚/←/→ 切换 · 拖拽平移 · R 旋转 · Esc 关闭';
  overlay.appendChild(hint);

  // Prev/next + counter: the lightbox replaces X's photo viewer,
  // whose arrows users expect — keyboard-only paging read as
  // "多图无法左右浏览" for mouse/touch (2026-12-16).
  const makeNav = (cls: string, label: string, glyph: string, delta: number) => {
    const btn = document.createElement('button');
    btn.className = `omx-lb-nav ${cls}`;
    btn.setAttribute('aria-label', label);
    btn.textContent = glyph;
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
  overlay.appendChild(counterEl);

  overlay.addEventListener('click', (event) => {
    if (Date.now() < suppressClickUntil) return;
    if (event.target === overlay) close();
  });
  overlay.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      // Horizontal / shift wheel pages through photos (same
      // gesture that scrolls X's carousel); vertical wheel zooms.
      const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      if (urls.length > 1 && dx !== 0 && (event.shiftKey || Math.abs(dx) > Math.abs(event.deltaY))) {
        const now = Date.now();
        if (now - lastWheelStep >= 250) {
          lastWheelStep = now;
          step(dx > 0 ? 1 : -1);
        }
        return;
      }
      scale = Math.min(6, Math.max(0.3, scale + (event.deltaY < 0 ? 0.15 : -0.15)));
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
    event.preventDefault();
    drag = { x: event.clientX, y: event.clientY, tx, ty };
    overlay?.setPointerCapture(event.pointerId);
  });
  overlay.addEventListener('pointermove', (event) => {
    if (!drag) return;
    tx = drag.tx + (event.clientX - drag.x);
    ty = drag.ty + (event.clientY - drag.y);
    applyTransform();
  });
  overlay.addEventListener('pointercancel', () => { drag = null; reset(); });
  overlay.addEventListener('pointerup', (event) => {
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
  document.addEventListener(
    'keydown',
    (event) => {
      if (!overlay || overlay.hidden) return;
      if (event.key === 'Escape') close();
      else if (event.key === 'r' || event.key === 'R') {
        rot = (rot + 90) % 360;
        applyTransform();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
      }
    },
    true,
  );

  document.body.appendChild(overlay);
}

function open(list: string[], start: number): void {
  ensure();
  if (!overlay) return;
  urls = list;
  index = Math.max(0, Math.min(start, list.length - 1));
  reset();
  show();
  overlay.hidden = false;
}

function close(): void {
  if (overlay) overlay.hidden = true;
}

function imagesOf(article: Element): string[] {
  // Dedupe AFTER orig-normalising: the same photo at two sizes
  // otherwise appears twice and paging looks stuck.
  return [
    ...new Set(
      postImagesOf(article)
        .map((img) => withMediaName(img.src, 'orig'))
        .filter(Boolean),
    ),
  ];
}

export function startLightbox(): void {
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
      // Video player / poster / play button: never claim the click.
      if (isVideoTarget(target)) return;
      // Carousel arrows are pointer-events:none at rest, so the
      // click lands on the photo under the arrow. Page the
      // carousel instead of opening the lightbox on that photo.
      const arrowArticle = target.closest(ARTICLE_SELECTOR);
      // Popup clone arrows page via the popup's own pointerup /
      // click handlers (with trailing-click suppression); claiming
      // them here too paged twice per press.
      if (arrowArticle && !target.closest('.omx-tweet-popup')) {
        const arrow = carouselArrowAt(arrowArticle, event.clientX, event.clientY);
        if (arrow && scrollCarousel(arrowArticle, arrow.dir)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
      }
      // The click may land on a media overlay/frame element rather
      // than the <img> itself (new DOM wraps photos in aspect
      // shells); resolve the photo inside the clicked frame.
      let img = target.closest?.('img') as HTMLImageElement | null;
      if (!img || !isPostImage(img)) {
        // Frame fallback only for clicks on the media area itself:
        // a frame tag can wrap the whole post (article-cover
        // climb), and claiming those clicks would swallow inline
        // buttons / body clicks inside it.
        if (target.closest('button, a, [role="button"], [role="link"], [role="group"], [data-omx-skip-capture]')) return;
        const frame = target.closest?.('.omx-media-frame, [data-testid="tweetPhoto"]');
        if (!frame || frame.querySelector('.x-engagement-button')) return;
        if (frame.querySelector('video')) return;
        img =
          (Array.from(frame.querySelectorAll('img')).find(
            (el) => isPostImage(el) && !isVideoPoster(el),
          ) as HTMLImageElement | undefined) ?? null;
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
      const list = imagesOf(article);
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
