import { getSettings, onSettingsChange } from '../core/config';
import { t } from '../core/i18n';
import { isTypingTarget, safeFilename, withMediaName } from '../core/utils';
import { putPost } from '../core/store';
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
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const id = link?.href.match(/\/status\/(\d+)/)?.[1] || String(Date.now());
  const nameNode = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const handle = nameNode?.innerText.match(/@([A-Za-z0-9_]+)/)?.[1] || '';
  const text = article.querySelector<HTMLElement>('[data-testid="tweetText"]')?.innerText || '';
  return { id, handle, text, url: link?.href || '' };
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
  const bar = article.querySelector<HTMLElement>('[role="group"]');
  if (!bar) return;
  if (!article.querySelector('[data-omx-save]')) {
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
  if (settings.download.enabled && !article.querySelector(`[${DOWNLOAD_ATTR}]`)) {
    bar.appendChild(
      makeButton(DOWNLOAD_ATTR, '⤓', t('action.download'), async () => {
        const n = await downloadArticleMedia(article);
        if (!settings.download.silent) {
          toast(n > 0 ? t('action.downloading', { n }) : t('action.noMedia'));
        }
      }),
    );
  }
  if (settings.screenshot.enabled && !article.querySelector(`[${SHOT_ATTR}]`)) {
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
      const article = (event.target as Element).closest?.(
        'article[data-testid="tweet"], article[role="article"]',
      );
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
      const img = (event.target as Element).closest?.('[data-testid="tweetPhoto"] img') as HTMLImageElement | null;
      if (!img) return;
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
  const scan = () => {
    const articles = document.querySelectorAll<HTMLElement>('article[data-testid="tweet"], article[role="article"]');
    for (const article of articles) inject(article);
  };
  scan();
  const observer = new MutationObserver(() => scan());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  onSettingsChange(() => scan());
}
