import { getSettings, onSettingsChange } from '../core/config';
import { ARTICLE_SELECTOR, isPostImage, isVideoPoster, isVideoTarget, postImagesOf } from '../core/dom';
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

function applyTransform(): void {
  if (!imgEl) return;
  imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale}) rotate(${rot}deg)`;
}

function show(): void {
  if (!imgEl || urls.length === 0) return;
  imgEl.src = urls[index];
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
  overlay.appendChild(imgEl);

  const hint = document.createElement('div');
  hint.className = 'omx-lb-hint';
  hint.textContent = '滚轮缩放 · 拖拽平移 · R 旋转 · ←/→ 切换 · Esc 关闭';
  overlay.appendChild(hint);

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      scale = Math.min(6, Math.max(0.3, scale + (event.deltaY < 0 ? 0.15 : -0.15)));
      applyTransform();
    },
    { passive: false },
  );
  overlay.addEventListener('pointerdown', (event) => {
    if (!imgEl) return;
    drag = { x: event.clientX, y: event.clientY, tx, ty };
    overlay?.setPointerCapture(event.pointerId);
  });
  overlay.addEventListener('pointermove', (event) => {
    if (!drag) return;
    tx = drag.tx + (event.clientX - drag.x);
    ty = drag.ty + (event.clientY - drag.y);
    applyTransform();
  });
  overlay.addEventListener('pointerup', () => {
    drag = null;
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
  return postImagesOf(article)
    .map((img) => withMediaName(img.src, 'orig'))
    .filter(Boolean);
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
      // The click may land on a media overlay/frame element rather
      // than the <img> itself (new DOM wraps photos in aspect
      // shells); resolve the photo inside the clicked frame.
      let img = target.closest?.('img') as HTMLImageElement | null;
      if (!img || !isPostImage(img)) {
        // Frame fallback only for clicks on the media area itself:
        // a frame tag can wrap the whole post (article-cover
        // climb), and claiming those clicks would swallow inline
        // buttons / body clicks inside it.
        if (target.closest('button, a, [role="group"], [data-omx-skip-capture]')) return;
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
