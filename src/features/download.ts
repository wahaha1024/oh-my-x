import { zipSync } from 'fflate';
import { getSettings } from '../core/config';
import { recordDownload } from '../core/store';
import { safeFilename, renderFilename, withMediaName } from '../core/utils';
import { handleOf, postImagesOf, tweetIdOf } from '../core/dom';
import type { MediaItem } from '../core/types';

interface DownloadJob {
  url: string;
  name: string;
}

export interface DownloadResult {
  /** Jobs attempted (0 = no downloadable media). */
  total: number;
  /** Files handed to the browser / GM_download successfully. */
  succeeded: number;
  /** Files that failed or timed out (fallback tab may have opened). */
  failed: number;
  /** Originals opened in a new tab as the failure fallback. */
  opened: number;
  /** First failure reason, for the terminal toast. */
  reason?: string;
}

// Per-file budgets. Behind a proxy a pbs.twimg.com fetch can hang
// rather than fail (verified live 2026-12-12: toast, then nothing),
// so every path settles within its budget and reports a terminal
// state — never a silent hang.
const GM_DOWNLOAD_TIMEOUT_MS = 30000;
const FETCH_TIMEOUT_MS = 20000;
// Cap fallback tabs so a many-media post cannot spray windows.
const MAX_FALLBACK_TABS = 3;

function absolute(url: string): string {
  try {
    return new URL(url, location.href).href;
  } catch {
    return url;
  }
}

function extOf(url: string, fallback: string): string {
  try {
    const parsed = new URL(url, location.href);
    const format = parsed.searchParams.get('format');
    if (format && /^[a-z0-9]{2,5}$/i.test(format)) return format.toLowerCase();
    const match = parsed.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (match) return match[1].toLowerCase();
  } catch {
    /* keep fallback */
  }
  return fallback;
}

// Card / article-cover images live outside pbs.twimg.com/media/
// (card_img, article cover markers), so postImagesOf misses them
// and the download button on a link-card post found zero media.
// Collect them too, deduped against the post photos.
const CARD_IMAGE_SELECTOR = [
  'img[src*="pbs.twimg.com/card_img/"]',
  '[data-testid="article-cover-image"] img',
  '[aria-label="文章封面图片"] img',
  '[aria-label="Article cover image"] img',
].join(', ');

export function mediaFromArticle(article: Element): MediaItem[] {
  const out: MediaItem[] = [];
  const seen = new Set<string>();
  const pushImage = (src: string) => {
    if (!src) return;
    const url = absolute(withMediaName(src, 'orig'));
    const key = url.split('?')[0];
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind: 'image', url, thumb: src, ext: extOf(url, 'jpg') });
  };
  for (const img of postImagesOf(article)) pushImage(img.src);
  for (const img of article.querySelectorAll<HTMLImageElement>(CARD_IMAGE_SELECTOR)) {
    pushImage(img.src || img.getAttribute('src') || '');
  }
  // An article cover rendered as a bare <img> (no marker wrapper).
  for (const img of article.querySelectorAll<HTMLImageElement>(
    'img[alt*="文章封面"], img[alt*="Article cover" i]',
  )) {
    pushImage(img.src || img.getAttribute('src') || '');
  }
  const videos = article.querySelectorAll<HTMLVideoElement>('video');
  videos.forEach((video) => {
    const src = video.src || video.querySelector('source')?.src || '';
    // MSE playback exposes a blob: src — not downloadable; the
    // poster fallback below is the only artifact then. GIFs are
    // mp4s whose poster lives under tweet_video_thumb.
    const isGif = /tweet_video_thumb/.test(video.poster || '');
    if (src && !src.startsWith('blob:')) {
      out.push({
        kind: isGif ? 'gif' : 'video',
        url: absolute(src),
        ext: extOf(src, 'mp4'),
      });
    } else if (video.poster) {
      // Stream URL not exposed (blob/MSE): the poster is the only
      // downloadable artifact; better than reporting no media.
      pushImage(video.poster);
    }
  });
  return out;
}

function postIdOf(article: Element): string {
  return tweetIdOf(article) || String(Date.now());
}

function authorOf(article: Element): string {
  return handleOf(article) || 'unknown';
}

function buildJobs(article: Element, items: MediaItem[]): DownloadJob[] {
  const settings = getSettings().download;
  const postId = postIdOf(article);
  const author = authorOf(article);
  const allowed = items.filter((m) =>
    m.kind === 'image' ? settings.images : m.kind === 'video' ? settings.videos : settings.gifs,
  );
  const usedNames = new Set<string>();
  return allowed.map((item, index) => {
    const base = renderFilename(settings.filenameTemplate, {
      author,
      postId,
      index: index + 1,
      kind: item.kind,
      date: new Date().toISOString().slice(0, 10),
    });
    let name = safeFilename(`${base}.${item.ext}`);
    // Template without {index} (or truncation) would collide in
    // the zip map and silently drop files; disambiguate.
    if (usedNames.has(name)) {
      const dot = name.lastIndexOf('.');
      name = dot > 0 ? `${name.slice(0, dot)}_${index + 1}${name.slice(dot)}` : `${name}_${index + 1}`;
    }
    usedNames.add(name);
    return { url: item.url, name };
  });
}

function reasonOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  const e = err as { message?: unknown; error?: unknown } | null;
  if (typeof e?.message === 'string' && e.message) return e.message;
  if (typeof e?.error === 'string' && e.error) return e.error;
  return 'GM_download 出错';
}

interface SaveOutcome {
  ok: boolean;
  reason?: string;
}

function openOriginal(job: DownloadJob): boolean {
  try {
    return !!window.open(job.url, '_blank', 'noopener');
  } catch {
    return false;
  }
}

function saveUrl(job: DownloadJob): Promise<SaveOutcome> {
  return new Promise((resolve) => {
    if (typeof GM_download === 'function') {
      let settled = false;
      const settle = (outcome: SaveOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      };
      let handle: { abort?: () => void } | void;
      const timer = setTimeout(() => {
        // Abort the underlying download too, or it may land after
        // we already reported failure + opened a fallback tab.
        try {
          handle?.abort?.();
        } catch {
          /* ignore */
        }
        settle({ ok: false, reason: `下载超时（${GM_DOWNLOAD_TIMEOUT_MS / 1000} 秒）` });
      }, GM_DOWNLOAD_TIMEOUT_MS);
      try {
        handle = GM_download({
          url: job.url,
          name: job.name,
          timeout: GM_DOWNLOAD_TIMEOUT_MS,
          onload: () => settle({ ok: true }),
          onerror: (err) => settle({ ok: false, reason: reasonOf(err) }),
          ontimeout: () =>
            settle({ ok: false, reason: `下载超时（${GM_DOWNLOAD_TIMEOUT_MS / 1000} 秒）` }),
        });
      } catch (err) {
        settle({ ok: false, reason: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    // No GM_download: a plain anchor. Cross-origin the download
    // attribute is ignored and the original opens instead — that
    // is the fallback behaviour, reported as initiated.
    try {
      fallbackDownload(job);
      resolve({ ok: true });
    } catch (err) {
      resolve({ ok: false, reason: err instanceof Error ? err.message : String(err) });
    }
  });
}

function fetchArrayBuffer(url: string): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    if (typeof GM_xmlhttpRequest !== 'function') {
      resolve(null);
      return;
    }
    let settled = false;
    const settle = (data: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(data);
    };
    const timer = setTimeout(() => settle(null), FETCH_TIMEOUT_MS);
    try {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        timeout: FETCH_TIMEOUT_MS,
        onload: (res) => {
          try {
            if (res.status < 200 || res.status >= 300) {
              settle(null);
              return;
            }
            const data = new Uint8Array(res.response as ArrayBuffer);
            settle(data.length > 0 ? data : null);
          } catch {
            settle(null);
          }
        },
        onerror: () => settle(null),
        ontimeout: () => settle(null),
      });
    } catch {
      settle(null);
    }
  });
}

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function fallbackDownload(job: DownloadJob): void {
  const a = document.createElement('a');
  a.href = job.url;
  a.download = job.name;
  a.rel = 'noopener';
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function downloadArticleMedia(article: Element): Promise<DownloadResult> {
  const settings = getSettings();
  const empty: DownloadResult = { total: 0, succeeded: 0, failed: 0, opened: 0 };
  if (!settings.download.enabled) return empty;
  const items = mediaFromArticle(article);
  const jobs = buildJobs(article, items);
  const postId = postIdOf(article);
  const result: DownloadResult = { ...empty, total: jobs.length };
  if (jobs.length === 0) return result;

  const failJob = (job: DownloadJob, reason: string) => {
    result.failed++;
    result.reason ??= reason;
    if (result.opened < MAX_FALLBACK_TABS && openOriginal(job)) result.opened++;
  };

  if (settings.download.zip && jobs.length > 1) {
    const files: Record<string, Uint8Array> = {};
    const fetched: DownloadJob[] = [];
    const missed: DownloadJob[] = [];
    for (const job of jobs) {
      const data = await fetchArrayBuffer(job.url);
      if (data) {
        files[job.name] = data;
        fetched.push(job);
      } else {
        missed.push(job);
      }
    }
    if (fetched.length > 0) {
      const zipped = zipSync(files);
      saveBlob(
        new Blob([zipped as unknown as BlobPart], { type: 'application/zip' }),
        safeFilename(`${postId}.zip`),
      );
      result.succeeded += fetched.length;
      for (const job of fetched) void recordDownload(job.url, postId, job.name);
      for (const job of missed) failJob(job, '抓取媒体失败或超时');
      return result;
    }
    // Nothing could be fetched for the zip: fall through to the
    // per-file path (GM_download / anchor) instead of giving up.
  }

  for (const job of jobs) {
    const outcome = await saveUrl(job);
    if (outcome.ok) {
      result.succeeded++;
      void recordDownload(job.url, postId, job.name);
    } else {
      failJob(job, outcome.reason || '下载失败');
    }
  }
  return result;
}

// Inline download/screenshot buttons are injected from ui/inline.ts.
