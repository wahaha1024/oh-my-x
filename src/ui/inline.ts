import { getSettings, onSettingsChange } from '../core/config';
import { t } from '../core/i18n';
import { isTypingTarget, safeFilename, withMediaName } from '../core/utils';
import { putPost } from '../core/store';
import { ARTICLE_SELECTOR, actionBarOf, articleTextOf, handleOf, isPostImage, postElements, statusLinkOf, tweetIdOf } from '../core/dom';
import { downloadArticleMedia } from '../features/download';
import { captureArticle } from '../features/screenshot';
import { toast } from './overlay';

const DOWNLOAD_ATTR = 'data-omx-download';
const SHOT_ATTR = 'data-omx-shot';

function makeButton(attr: string, label: string, title: string, handler: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'omx-inline-btn';
  btn.setAttribute(attr, '1');
  btn.setAttribute('data-omx-skip-capture', '1');
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.textContent = label;
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    handler();
  });
  return btn;
}

function articleMeta(article: HTMLElement): { id: string; handle: string; text: string; url: string } {
  const link = statusLinkOf(article);
  return {
    id: tweetIdOf(article) || String(Date.now()),
    handle: handleOf(article),
    text: articleTextOf(article),
    url: link?.href || '',
  };
}

async function saveReadLater(article: HTMLElement): Promise<void> {
  const m = articleMeta(article);
  await putPost({
    id: m.id,
    author: m.handle,
    handle: m.handle,
    text: m.text,
    createdAt: Date.now(),
    capturedAt: Date.now(),
    source: 'saved',
    url: m.url,
    media: [],
    favorite: false,
    pinned: false,
    note: '',
    readLater: true,
  });
  toast(t('action.savedReadLater'));
}

function copyToClipboard(value: string): void {
  navigator.clipboard?.writeText(value).then(
    () => toast(t('action.copied')),
    () => toast(t('action.copyFailed')),
  );
}

function inject(article: HTMLElement): void {
  const settings = getSettings();
  // Action bar via .x-engagement-button (new DOM); a video post's
  // player group must not receive the buttons.
  const bar = actionBarOf(article);
  if (!bar) return;
  if (!bar.querySelector('[data-omx-save]')) {
    bar.appendChild(makeButton('data-omx-save', '⏱', t('action.readLater'), () => void saveReadLater(article)));
    bar.appendChild(makeButton('data-omx-copytext', '⧉', t('action.copyText'), () => copyToClipboard(articleMeta(article).text)));
    bar.appendChild(makeButton('data-omx-copylink', '🔗', t('action.copyLink'), () => copyToClipboard(articleMeta(article).url)));
    bar.appendChild(
      makeButton('data-omx-translate', '译', t('action.translate'), () => {
        const text = articleMeta(article).text;
        window.open(
          `https://translate.google.com/?sl=auto&tl=zh-CN&text=${encodeURIComponent(text)}&op=translate`,
          '_blank',
          'noopener',
        );
      }),
    );
  }
  if (settings.download.enabled && !bar.querySelector(`[${DOWNLOAD_ATTR}]`)) {
    bar.appendChild(
      makeButton(DOWNLOAD_ATTR, '⤓', t('action.download'), async () => {
        const n = await downloadArticleMedia(article);
        if (!settings.download.silent) {
          toast(n > 0 ? t('action.downloading', { n }) : t('action.noMedia'));
        }
      }),
    );
  }
  if (settings.screenshot.enabled && !bar.querySelector(`[${SHOT_ATTR}]`)) {
    bar.appendChild(
      makeButton(SHOT_ATTR, '⎙', t('action.screenshot'), async () => {
        toast(t('action.capturing'));
        try {
          await captureArticle(article);
        } catch (err) {
          console.error('[Oh My X] screenshot failed', err);
          const reason = err instanceof Error ? err.message : String(err);
          toast(`${t('action.captureFailed')}: ${reason.slice(0, 120)}`);
        }
      }),
    );
  }
}

/** 浏览快捷键：d 下载、s 截图，作用于最后悬停的推文。默认关闭。 */
export function startHotkeys(): void {
  let last: HTMLElement | null = null;
  document.addEventListener(
    'mouseover',
    (event) => {
      const article = (event.target as Element).closest?.(ARTICLE_SELECTOR);
      if (article) last = article as HTMLElement;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!getSettings().hotkeys) return;
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      if (!last) return;
      if (event.key === 'd') {
        event.preventDefault();
        void downloadArticleMedia(last);
      } else if (event.key === 's') {
        event.preventDefault();
        void captureArticle(last);
      }
    },
    true,
  );
}

/** 长按图片 500ms 下载原图；灯箱开启时让位给灯箱点击。 */
export function startLongPress(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  document.addEventListener(
    'pointerdown',
    (event) => {
      const s = getSettings().download;
      if (!s.longPressSelect || s.lightbox) return;
      const img = (event.target as Element).closest?.('img') as HTMLImageElement | null;
      if (!img || !isPostImage(img)) return;
      const url = withMediaName(img.src, 'orig');
      timer = setTimeout(() => {
        timer = null;
        const a = document.createElement('a');
        a.href = url;
        a.download = safeFilename(`x_${Date.now()}.jpg`);
        a.click();
      }, 500);
    },
    true,
  );
  document.addEventListener('pointerup', clear, true);
  document.addEventListener('pointercancel', clear, true);
}

export function startInlineButtons(): void {
  // React re-renders strip foreign children from the action bar, so
  // re-scan on mutations (coalesced to one scan per frame) and
  // re-inject whatever went missing. Dedupe is per-bar, so a bar
  // that kept its buttons is left alone.
  let queued = false;
  const scan = () => {
    queued = false;
    for (const article of postElements()) {
      try {
        inject(article);
      } catch {
        /* one bad article must not stop the rest */
      }
    }
  };
  const queueScan = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(scan);
  };
  scan();
  const observer = new MutationObserver(queueScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  onSettingsChange(queueScan);
}
