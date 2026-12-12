import { getSettings, onSettingsChange } from '../core/config';
import { t } from '../core/i18n';
import { isTypingTarget, safeFilename, withMediaName } from '../core/utils';
import { deletePost, getPost, putPost } from '../core/store';
import { ARTICLE_SELECTOR, actionBarOf, articleTextOf, handleOf, isPostImage, isVideoPoster, isVideoTarget, statusLinkOf, tweetIdOf } from '../core/dom';
import { downloadArticleMedia, mediaFromArticle } from '../features/download';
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

/**
 * Download with a guaranteed terminal toast: progress first, then
 * exactly one of done / failed-with-reason / no-media. A hang or
 * throw in the pipeline must never leave the click unanswered
 * (verified live 2026-12-12: progress toast, then silence).
 */
async function downloadWithToast(article: HTMLElement): Promise<void> {
  const silent = getSettings().download.silent;
  if (!silent) toast(t('action.downloadingGeneric'));
  try {
    const result = await downloadArticleMedia(article);
    if (silent) return;
    if (result.total === 0) {
      toast(t('action.noMedia'));
    } else if (result.failed === 0) {
      toast(t('action.downloadDone', { n: result.succeeded }));
    } else {
      const reason = result.reason ? `: ${result.reason.slice(0, 80)}` : '';
      const opened = result.opened > 0 ? '（已打开原图）' : '';
      toast(`${t('action.downloadFailed', { n: result.failed })}${reason}${opened}`);
    }
  } catch (err) {
    console.error('[Oh My X] download failed', err);
    if (!silent) {
      const reason = err instanceof Error ? err.message : String(err);
      toast(`${t('action.downloadFailed', { n: 1 })}: ${reason.slice(0, 80)}`);
    }
  }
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

/**
 * Read-later is a toggle: clicking again removes it (the old
 * one-way save left mis-clicks undeletable — records had no
 * per-item delete either). An existing captured record keeps its
 * favorite/pinned/note; only the readLater flag flips. A record
 * created solely by read-later is deleted outright on removal.
 */
async function toggleReadLater(article: HTMLElement, btn: HTMLButtonElement): Promise<void> {
  const m = articleMeta(article);
  try {
    const existing = await getPost(m.id);
    if (existing?.readLater) {
      if (existing.source === 'saved' && !existing.favorite && !existing.pinned && !existing.note) {
        await deletePost(m.id);
      } else {
        await putPost({ ...existing, readLater: false });
      }
      btn.dataset.active = 'false';
      toast(t('action.removedReadLater'));
      return;
    }
    await putPost({
      ...(existing ?? {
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
      }),
      readLater: true,
    });
    btn.dataset.active = 'true';
    toast(t('action.savedReadLater'));
  } catch (err) {
    console.error('[Oh My X] read-later toggle failed', err);
    toast(t('action.failed'));
  }
}

function copyToClipboard(value: string, kind: 'text' | 'link'): void {
  navigator.clipboard?.writeText(value).then(
    () => toast(t(kind === 'link' ? 'action.copiedLink' : 'action.copiedText')),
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
    const saveBtn = makeButton('data-omx-save', '⏱', t('action.readLater'), () => void toggleReadLater(article, saveBtn));
    bar.appendChild(saveBtn);
    bar.appendChild(makeButton('data-omx-copytext', '⧉', t('action.copyText'), () => copyToClipboard(articleMeta(article).text, 'text')));
    bar.appendChild(makeButton('data-omx-copylink', '🔗', t('action.copyLink'), () => copyToClipboard(articleMeta(article).url, 'link')));
  }
  // Download only where there is media to download; text-only
  // posts keep the screenshot button but not a dead download one.
  // Re-checked on every scan, so late-loading media gains the
  // button and recycled nodes lose it.
  const existingDownload = bar.querySelector(`[${DOWNLOAD_ATTR}]`);
  const hasMedia = settings.download.enabled && mediaFromArticle(article).length > 0;
  if (hasMedia && !existingDownload) {
    bar.appendChild(
      makeButton(DOWNLOAD_ATTR, '⤓', t('action.download'), () => {
        void downloadWithToast(article);
      }),
    );
  } else if (!hasMedia && existingDownload) {
    existingDownload.remove();
  }
  const existingShot = bar.querySelector(`[${SHOT_ATTR}]`);
  if (!settings.screenshot.enabled && existingShot) existingShot.remove();
  if (settings.screenshot.enabled && !existingShot) {
    bar.appendChild(
      makeButton(SHOT_ATTR, '⎙', t('action.screenshot'), async () => {
        toast(t('action.capturing'));
        try {
          await captureArticle(article);
          toast(t('toast.saved'));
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
      if (event.repeat) return;
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      if (!last || !last.isConnected) return;
      if (document.querySelector('.omx-tweet-popup:not([hidden]), .omx-lightbox:not([hidden])')) return;
      if (event.key === 'd') {
        event.preventDefault();
        void downloadWithToast(last);
      } else if (event.key === 's') {
        event.preventDefault();
        toast(t('action.capturing'));
        captureArticle(last)
          .then(() => toast(t('toast.saved')))
          .catch((err) => {
            const reason = err instanceof Error ? err.message : String(err);
            toast(`${t('action.captureFailed')}: ${reason.slice(0, 120)}`);
          });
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
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      clear();
      const s = getSettings().download;
      if (!s.longPressSelect || s.lightbox) return;
      if (isVideoTarget(event.target as Element)) return;
      const img = (event.target as Element).closest?.('img') as HTMLImageElement | null;
      if (!img || !isPostImage(img) || isVideoPoster(img)) return;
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
  // Scrolling while holding must not trigger the download.
  document.addEventListener('pointermove', clear, true);
  document.addEventListener('wheel', clear, true);
}

export function startInlineButtons(): void {
  // React re-renders strip foreign children from the action bar, so
  // re-scan on mutations (coalesced to one scan per frame) and
  // re-inject whatever went missing. Dedupe is per-bar, so a bar
  // that kept its buttons is left alone.
  let queued = false;
  const scan = () => {
    queued = false;
    // All post elements, not just outermost: on a detail page the
    // focal post can nest inside a thread container that
    // postElements() dedupes away, leaving it buttonless while
    // replies got buttons. inject() dedupes per action bar, and
    // actionBarOf prefers the post's own bar, so nested scans
    // cannot double-inject.
    for (const article of document.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)) {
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
