import { zipSync } from 'fflate';
import { getSettings } from '../core/config';
import { recordDownload } from '../core/store';
import { safeFilename, renderFilename, withMediaName } from '../core/utils';
import { handleOf, isOwnPostNode, postImagesOf, tweetIdOf } from '../core/dom';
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
  /** A download for this post is already running (anti-reentry). */
  busy?: boolean;
}

// Per-file budgets. Behind a proxy a pbs.twimg.com fetch can hang
// rather than fail (verified live 2026-12-12: toast, then nothing),
// so every path settles within its budget and reports a terminal
// state — never a silent hang.
const GM_DOWNLOAD_TIMEOUT_MS = 30000;
const FETCH_TIMEOUT_MS = 20000;
// Cap fallback tabs so a many-media post cannot spray windows.
const MAX_FALLBACK_TABS = 3;
// ZIP is built fully in memory (all fetched bytes + the archive),
// so cap the total that may enter it. Files beyond the cap are
// saved individually instead of failing or ballooning memory.
const ZIP_TOTAL_CAP_BYTES = 256 * 1024 * 1024;

function zipCapBytes(): number {
  // Test hook, same pattern as screenshot's timeout overrides.
  const v = (globalThis as Record<string, unknown>).__OMX_ZIP_CAP_BYTES__;
  return typeof v === 'number' && v > 0 ? v : ZIP_TOTAL_CAP_BYTES;
}

function absolute(url: string): string {
  try {
    return new URL(url, location.href).href;
  } catch {
    return url;
  }
}

/** Only http(s) media may reach GM_download / GM_xmlhttpRequest
 *  / the fallback anchor+window.open. A DOM-supplied
 *  javascript:/data:text/html/blob: src must never be handed to
 *  those sinks (window.open of a javascript: URL executes in
 *  page context); blob:/data: media has no downloadable stream
 *  behind it anyway. */
function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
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
  // Own post only: card/cover/video queries used to run over the
  // whole article, so a quoted post's video or cover was
  // downloaded as if it belonged to the main post.
  for (const img of article.querySelectorAll<HTMLImageElement>(CARD_IMAGE_SELECTOR)) {
    if (!isOwnPostNode(article, img)) continue;
    pushImage(img.src || img.getAttribute('src') || '');
  }
  // An article cover rendered as a bare <img> (no marker wrapper).
  for (const img of article.querySelectorAll<HTMLImageElement>(
    'img[alt*="文章封面"], img[alt*="Article cover" i]',
  )) {
    if (!isOwnPostNode(article, img)) continue;
    pushImage(img.src || img.getAttribute('src') || '');
  }
  const videos = article.querySelectorAll<HTMLVideoElement>('video');
  videos.forEach((video) => {
    if (!isOwnPostNode(article, video)) return;
    const src = video.src || video.querySelector('source')?.src || '';
    // GIFs are mp4s whose poster lives under tweet_video_thumb.
    const isGif = /tweet_video_thumb/.test(video.poster || '');
    if (src && !src.startsWith('blob:')) {
      out.push({
        kind: isGif ? 'gif' : 'video',
        url: absolute(src),
        ext: extOf(src, 'mp4'),
      });
    } else {
      // MSE playback exposes only a blob: src (or no src yet):
      // there is no downloadable stream URL in the DOM. Record an
      // explicit undownloadable video instead of silently saving
      // the poster JPG and reporting success — the user asked for
      // the video. Kind stays video/gif so the per-kind download
      // toggles still govern it (videos off = not attempted, and
      // the poster must not sneak in as an "image" either).
      out.push({
        kind: isGif ? 'gif' : 'video',
        url: '',
        ext: 'mp4',
        undownloadable: '视频为流媒体播放（blob/MSE），页面未暴露直链，无法直接下载',
      });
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

function buildJobs(
  article: Element,
  items: MediaItem[],
): { jobs: DownloadJob[]; undownloadable: MediaItem[] } {
  const settings = getSettings().download;
  const postId = postIdOf(article);
  const author = authorOf(article);
  const allowed = items.filter((m) =>
    m.kind === 'image' ? settings.images : m.kind === 'video' ? settings.videos : settings.gifs,
  );
  const undownloadable = allowed
    .filter((m) => m.undownloadable || !m.url || !isHttpUrl(m.url))
    .map((m) =>
      m.undownloadable || !m.url
        ? m
        : { ...m, undownloadable: '媒体链接不是 http(s)，已跳过下载' },
    );
  const downloadable = allowed.filter(
    (m) => !m.undownloadable && m.url && isHttpUrl(m.url),
  );
  const usedNames = new Set<string>();
  const jobs = downloadable.map((item, index) => {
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
  return { jobs, undownloadable };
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
  if (!isHttpUrl(job.url)) return false;
  try {
    return !!window.open(job.url, '_blank', 'noopener');
  } catch {
    return false;
  }
}

function saveUrl(job: DownloadJob): Promise<SaveOutcome> {
  if (!isHttpUrl(job.url)) {
    return Promise.resolve({ ok: false, reason: '媒体链接不是 http(s)，已跳过下载' });
  }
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

type FetchOutcome =
  | { data: Uint8Array }
  | { data: null; tooLarge?: boolean };

/** GM_xmlhttpRequest responseHeaders is a raw header block string
 *  in Tampermonkey/Violentmonkey, but some managers hand back an
 *  object map (or an array of lines). Assuming a string made
 *  .match throw, which the catch below swallowed into a generic
 *  fetch failure. Normalize every shape to "name: value" lines. */
function responseHeadersText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return raw.map((line) => String(line)).join('\n');
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>)
      .map(([name, value]) => `${name}: ${String(value)}`)
      .join('\n');
  }
  return '';
}

/** Fetch one file for the zip, bounded by maxBytes. The request is
 *  aborted on timeout (previously it kept downloading in the
 *  background after we had already reported failure), and a
 *  Content-Length beyond the budget aborts before the body is
 *  buffered whole. */
function fetchArrayBuffer(url: string, maxBytes: number): Promise<FetchOutcome> {
  if (!isHttpUrl(url)) return Promise.resolve({ data: null });
  return new Promise((resolve) => {
    if (typeof GM_xmlhttpRequest !== 'function') {
      resolve({ data: null });
      return;
    }
    let settled = false;
    let handle: { abort?: () => void } | undefined;
    const settle = (outcome: FetchOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const timer = setTimeout(() => {
      try {
        handle?.abort?.();
      } catch {
        /* ignore */
      }
      settle({ data: null });
    }, FETCH_TIMEOUT_MS);
    try {
      handle = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        timeout: FETCH_TIMEOUT_MS,
        onload: (res) => {
          try {
            if (res.status < 200 || res.status >= 300) {
              settle({ data: null });
              return;
            }
            const headers = responseHeadersText(
              (res as { responseHeaders?: unknown }).responseHeaders,
            );
            const lengthMatch = headers.match(/content-length:\s*(\d+)/i);
            if (lengthMatch && Number(lengthMatch[1]) > maxBytes) {
              settle({ data: null, tooLarge: true });
              return;
            }
            const data = new Uint8Array(res.response as ArrayBuffer);
            if (data.length === 0) settle({ data: null });
            else if (data.length > maxBytes) settle({ data: null, tooLarge: true });
            else settle({ data });
          } catch {
            settle({ data: null });
          }
        },
        onprogress: (e) => {
          // Abort mid-stream once the zip budget is blown instead
          // of buffering the whole oversized file first.
          if (e.loaded > maxBytes) {
            try {
              handle?.abort?.();
            } catch {
              /* ignore */
            }
            settle({ data: null, tooLarge: true });
          }
        },
        onerror: () => settle({ data: null }),
        ontimeout: () => settle({ data: null }),
      });
    } catch {
      settle({ data: null });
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
  // 60s: a large zip blob revoked after 4s can cancel the save
  // before the browser starts reading it (download prompt /
  // slow disk).
  setTimeout(() => URL.revokeObjectURL(url), 60000);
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

// Anti-reentry: repeated clicks on the same post while a download
// is running used to start parallel pipelines (duplicate files,
// stacked zip memory). One in-flight download per post element.
const inFlight = new WeakSet<Element>();

export async function downloadArticleMedia(article: Element): Promise<DownloadResult> {
  const settings = getSettings();
  const empty: DownloadResult = { total: 0, succeeded: 0, failed: 0, opened: 0 };
  if (!settings.enabled || !settings.download.enabled) return empty;
  if (inFlight.has(article)) return { ...empty, busy: true, reason: '该帖子正在下载中' };
  inFlight.add(article);
  try {
    return await downloadArticleMediaInner(article);
  } finally {
    inFlight.delete(article);
  }
}

async function downloadArticleMediaInner(article: Element): Promise<DownloadResult> {
  const settings = getSettings();
  const empty: DownloadResult = { total: 0, succeeded: 0, failed: 0, opened: 0 };
  const items = mediaFromArticle(article);
  const { jobs, undownloadable } = buildJobs(article, items);
  const postId = postIdOf(article);
  const result: DownloadResult = { ...empty, total: jobs.length + undownloadable.length };
  // Undownloadable (blob/MSE) media is an explicit failure with a
  // reason — never a poster saved as success, never a fallback tab
  // (there is no URL to open).
  for (const item of undownloadable) {
    result.failed++;
    result.reason ??= item.undownloadable || '媒体无法直接下载';
  }
  if (jobs.length === 0) return result;

  const failJob = (job: DownloadJob, reason: string) => {
    result.failed++;
    result.reason ??= reason;
    if (result.opened < MAX_FALLBACK_TABS && openOriginal(job)) result.opened++;
  };
  const saveOne = async (job: DownloadJob): Promise<void> => {
    const outcome = await saveUrl(job);
    if (outcome.ok) {
      result.succeeded++;
      void recordDownload(job.url, postId, job.name);
    } else {
      failJob(job, outcome.reason || '下载失败');
    }
  };

  if (settings.download.zip && jobs.length > 1) {
    const cap = zipCapBytes();
    const files: Record<string, Uint8Array> = {};
    const fetched: DownloadJob[] = [];
    const missed: DownloadJob[] = [];
    const overflow: DownloadJob[] = [];
    let totalBytes = 0;
    for (const job of jobs) {
      const remaining = cap - totalBytes;
      if (remaining <= 0) {
        overflow.push(job);
        continue;
      }
      const outcome = await fetchArrayBuffer(job.url, remaining);
      if (outcome.data) {
        files[job.name] = outcome.data;
        totalBytes += outcome.data.length;
        fetched.push(job);
      } else if (outcome.tooLarge) {
        // Beyond the in-memory zip budget: save it individually
        // (GM_download streams to disk) instead of failing it.
        overflow.push(job);
      } else {
        missed.push(job);
      }
    }
    if (fetched.length > 0) {
      // level 0 (store): media files are already compressed;
      // deflating them again burns CPU/time for ~no size win
      // and delays the save on many-media posts.
      const zipped = zipSync(files, { level: 0 });
      saveBlob(
        new Blob([zipped as unknown as BlobPart], { type: 'application/zip' }),
        safeFilename(`${postId}.zip`),
      );
      result.succeeded += fetched.length;
      for (const job of fetched) void recordDownload(job.url, postId, job.name);
      for (const job of missed) failJob(job, '抓取媒体失败或超时');
      for (const job of overflow) await saveOne(job);
      return result;
    }
    // Nothing could be fetched for the zip: fall through to the
    // per-file path (GM_download / anchor) instead of giving up.
  }

  for (const job of jobs) {
    await saveOne(job);
  }
  return result;
}

// Inline download/screenshot buttons are injected from ui/inline.ts.
