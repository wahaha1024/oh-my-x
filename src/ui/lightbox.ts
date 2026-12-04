import { getSettings } from '../core/config';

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
      } else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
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
  const imgs = article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img');
  return Array.from(imgs)
    .map((img) => img.src.replace(/[?&]name=[^&]+/, '?name=orig').replace(/&name=[^&]+/, '&name=orig'))
    .filter(Boolean);
}

export function startLightbox(): void {
  document.addEventListener(
    'click',
    (event) => {
      if (!getSettings().download.lightbox) return;
      const img = (event.target as Element).closest?.('[data-testid="tweetPhoto"] img') as HTMLImageElement | null;
      if (!img) return;
      const article = img.closest('article');
      if (!article) return;
      const list = imagesOf(article);
      if (list.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const start = Math.max(0, list.indexOf(img.src.replace(/[?&]name=[^&]+/, '?name=orig').replace(/&name=[^&]+/, '&name=orig')));
      open(list, start);
    },
    true,
  );
}
