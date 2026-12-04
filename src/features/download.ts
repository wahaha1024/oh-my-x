import { getSettings } from '../core/config';
import { recordDownload } from '../core/store';
import { safeFilename, renderFilename } from '../core/utils';
import type { MediaItem } from '../core/types';

interface DownloadJob {
  url: string;
  name: string;
}

function absolute(url: string): string {
  try {
    return new URL(url, location.href).href;
  } catch {
    return url;
  }
}

export function mediaFromArticle(article: Element): MediaItem[] {
  const out: MediaItem[] = [];
  const photos = article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img');
  photos.forEach((img, index) => {
    const src = img.src;
    if (!src) return;
    const high = src.replace(/[?&]name=[^&]+/, '?name=orig').replace(/&name=[^&]+/, '&name=orig');
    out.push({ kind: 'image', url: absolute(high), thumb: src, ext: 'jpg' });
    void index;
  });
  const videos = article.querySelectorAll<HTMLVideoElement>('video');
  videos.forEach((video) => {
    const src = video.src || video.querySelector('source')?.src || '';
    if (src) out.push({ kind: 'video', url: absolute(src), ext: 'mp4' });
  });
  return out;
}

function postIdOf(article: Element): string {
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  return link?.href.match(/\/status\/(\d+)/)?.[1] ?? String(Date.now());
}

function authorOf(article: Element): string {
  const node = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const match = node?.innerText.match(/@([A-Za-z0-9_]+)/);
  return match?.[1] ?? 'unknown';
}

function buildJobs(article: Element, items: MediaItem[]): DownloadJob[] {
  const settings = getSettings().download;
  const postId = postIdOf(article);
  const author = authorOf(article);
  const allowed = items.filter((m) =>
    m.kind === 'image' ? settings.images : m.kind === 'video' ? settings.videos : settings.gifs,
  );
  return allowed.map((item, index) => {
    const base = renderFilename(settings.filenameTemplate, {
      author,
      postId,
      index: index + 1,
      kind: item.kind,
      date: new Date().toISOString().slice(0, 10),
    });
    return { url: item.url, name: safeFilename(`${base}.${item.ext}`) };
  });
}

function saveUrl(job: DownloadJob): Promise<void> {
  return new Promise((resolve) => {
    if (typeof GM_download === 'function') {
      GM_download({
        url: job.url,
        name: job.name,
        onload: () => resolve(),
        onerror: () => {
          fallbackDownload(job);
          resolve();
        },
      });
      return;
    }
    fallbackDownload(job);
    resolve();
  });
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

export async function downloadArticleMedia(article: Element): Promise<number> {
  const settings = getSettings();
  if (!settings.download.enabled) return 0;
  const items = mediaFromArticle(article);
  const jobs = buildJobs(article, items);
  const postId = postIdOf(article);
  for (const job of jobs) {
    await saveUrl(job);
    void recordDownload(job.url, postId, job.name);
  }
  return jobs.length;
}

// Inline download/screenshot buttons are injected from ui/inline.ts.
