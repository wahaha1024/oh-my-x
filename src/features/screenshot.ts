import domtoimage from '../vendor/dom-to-image-more';
import { getSettings } from '../core/config';
import { handleOf, tweetIdOf } from '../core/dom';
import { safeFilename } from '../core/utils';

interface CaptureOptions {
  format: 'png' | 'jpeg';
  quality: number;
  scale: number;
}

function postMeta(article: Element): { author: string; postId: string } {
  return {
    author: handleOf(article) || 'x',
    postId: tweetIdOf(article) || String(Date.now()),
  };
}

function blobToSave(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 60s, not 4s: revoking before the browser has actually
  // started reading a multi-MB blob (slow disk / download
  // prompt) cancels the save silently.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// data: URL -> Blob without fetch(): X's CSP connect-src can
// refuse fetch(data:...) even though the bytes are already in
// hand, which failed every JPEG capture in that environment.
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const meta = comma >= 0 ? dataUrl.slice(0, comma) : '';
  const payload = comma >= 0 ? dataUrl.slice(comma + 1) : '';
  const mime = /^data:([^;,]+)/i.exec(meta)?.[1] || 'application/octet-stream';
  if (/;base64(?:;|$)/i.test(meta)) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(payload)], { type: mime });
}

// GM_xmlhttpRequest path for @connect media hosts.
//
// dom-to-image-more has no fetch/XHR hook option: corsImg only
// prefixes a proxy URL onto its own XMLHttpRequest, so a GM
// fallback cannot be injected through options, and onclone runs
// after images are already inlined (too late to swap srcs).
// What the lib does expose is impl.urlCache — getAndEncode()
// returns a pre-seeded entry's promise instead of issuing its
// XHR. Seeding that cache with GM fetches (not subject to page
// CSP/CORS) for the article's twimg images therefore routes
// exactly those resources through GM, while everything else
// (fonts, stylesheet backgrounds) keeps the vendor XHR path.
// A GM failure falls back to a plain fetch, then to the
// placeholder, so seeding can never make capture worse than
// the vendor-only path. Video posters and @font-face URLs are
// not collected (the vendor never inlines posters; font rules
// live in stylesheets), so those remain vendor-XHR only.
function isGmMediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url, location.href);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'twimg.com' || parsed.hostname.endsWith('.twimg.com'))
    );
  } catch {
    return false;
  }
}

function mimeOf(url: string, headers: unknown): string {
  const text =
    typeof headers === 'string'
      ? headers
      : headers && typeof headers === 'object'
        ? Object.entries(headers as Record<string, unknown>)
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join('\n')
        : '';
  const fromHeader = /content-type:\s*([^;\r\n]+)/i.exec(text)?.[1]?.trim();
  if (fromHeader) return fromHeader;
  const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase();
  const byExt: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    avif: 'image/avif',
  };
  return (ext && byExt[ext]) || 'application/octet-stream';
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function gmFetchDataUrl(
  url: string,
  timeoutMs: number,
  placeholder: string,
): Promise<string> {
  const viaFetch = async (): Promise<string> => {
    // Vendor-XHR equivalent fallback (CORS/CSP may still refuse;
    // then the placeholder degrades that one image).
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        // cache:'reload' mirrors cacheBust: a cached non-CORS
        // timeline response would fail this CORS fetch too.
        const bust = url + (/\?/.test(url) ? '&' : '?') + Date.now();
        const res = await fetch(bust, { signal: ctrl.signal, cache: 'reload' });
        if (!res.ok) return placeholder;
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.length === 0) return placeholder;
        return bytesToDataUrl(
          buf,
          res.headers.get('content-type')?.split(';')[0] || mimeOf(url, ''),
        );
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return placeholder;
    }
  };
  if (typeof GM_xmlhttpRequest !== 'function') return viaFetch();
  return new Promise((resolve) => {
    let settled = false;
    const settle = (v: string) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const fallback = () => {
      void viaFetch().then(settle);
    };
    let handle: { abort?: () => void } | undefined;
    const timer = setTimeout(() => {
      try {
        handle?.abort?.();
      } catch {
        /* ignore */
      }
      fallback();
    }, timeoutMs);
    try {
      handle = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        timeout: timeoutMs,
        onload: (res) => {
          clearTimeout(timer);
          try {
            if (res.status < 200 || res.status >= 300) return fallback();
            const raw = res.response as unknown;
            // Duck-type, not instanceof: GM implementations run in
            // the userscript sandbox realm, so Blob/ArrayBuffer
            // from GM fail page-realm instanceof checks and would
            // spuriously fall through to the fetch fallback.
            const blobLike = raw as { arrayBuffer?: unknown } | null;
            if (blobLike && typeof blobLike.arrayBuffer === 'function') {
              void (blobLike.arrayBuffer as () => Promise<ArrayBuffer>)()
                .then((buf) => {
                  const b = new Uint8Array(buf);
                  if (b.length === 0) fallback();
                  else settle(bytesToDataUrl(b, mimeOf(url, res.responseHeaders)));
                }, fallback);
              return;
            }
            const bytes = ArrayBuffer.isView(raw)
              ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
              : raw && typeof raw === 'object' &&
                  typeof (raw as ArrayBuffer).byteLength === 'number'
                ? new Uint8Array(raw as ArrayBuffer)
                : typeof raw === 'string'
                  ? new Uint8Array([...raw].map((c) => c.charCodeAt(0) & 0xff))
                  : new Uint8Array(0);
            if (bytes.length === 0) return fallback();
            settle(bytesToDataUrl(bytes, mimeOf(url, res.responseHeaders)));
          } catch {
            fallback();
          }
        },
        onerror: () => {
          clearTimeout(timer);
          fallback();
        },
        ontimeout: () => {
          clearTimeout(timer);
          fallback();
        },
      });
    } catch {
      clearTimeout(timer);
      fallback();
    }
  });
}

/** Pre-seed the vendor urlCache with GM fetches for the
 *  article's twimg <img> and inline-background URLs — the exact
 *  strings getAndEncode() will look up (resolved img.src, raw
 *  inline-style url()). No-op without GM_xmlhttpRequest. */
function seedGmUrlCache(
  article: Element,
  timeoutMs: number,
  placeholder: string,
): void {
  if (typeof GM_xmlhttpRequest !== 'function') return;
  const urls = new Set<string>();
  const imgs =
    article instanceof HTMLImageElement
      ? [article]
      : Array.from(article.querySelectorAll<HTMLImageElement>('img'));
  for (const img of imgs) {
    if (img.src && isGmMediaUrl(img.src)) urls.add(img.src);
  }
  for (const el of article.querySelectorAll<HTMLElement>('[style*="url("]')) {
    for (const m of (el.getAttribute('style') || '').matchAll(
      /url\(['"]?([^'")]+)['"]?\)/g,
    )) {
      if (isGmMediaUrl(m[1])) urls.add(m[1]);
    }
  }
  const cache = domtoimage.impl.urlCache as Array<{
    url: string;
    promise: Promise<string> | null;
  }>;
  for (const url of urls) {
    if (cache.some((entry) => entry.url === url)) continue;
    // Fetch a medium variant for large media: name=orig/large
    // downloads timed out through proxies, degrading to the
    // transparent placeholder (blank media in the screenshot).
    let fetchUrl = url;
    try {
      const u = new URL(url);
      if (u.pathname.includes('/media/') && u.searchParams.has('name')) {
        u.searchParams.set('name', 'medium');
        fetchUrl = u.toString();
      }
    } catch { /* keep original */ }
    cache.push({ url, promise: gmFetchDataUrl(fetchUrl, Math.max(timeoutMs, 20000), placeholder) });
  }
}

// Anti-reentry: repeated clicks used to stack concurrent vendor
// jobs, so one capture at a time while it is running. The slot is
// released as soon as the capture settles OR the overall timeout
// fires, whichever comes first — previously a timed-out capture
// held the slot until the (unabortable) vendor promise settled,
// up to overall+35s, so retrying after a timeout was refused with
// "截图正在生成中" for up to 35s (audit §10). The vendor job may
// keep fetching in the background after a timeout; its late
// result is discarded (the race below already settled) and it
// cannot release a newer capture's slot (token check).
let captureToken = 0;
let activeCapture = 0;

export async function captureArticle(article: Element): Promise<void> {
  const all = getSettings();
  const settings = all.screenshot;
  if (!all.enabled || !settings.enabled) return;
  if (activeCapture !== 0) throw new Error('截图正在生成中，请稍候');
  const token = ++captureToken;
  activeCapture = token;
  try {
    await captureArticleInner(article, settings);
  } finally {
    if (activeCapture === token) activeCapture = 0;
  }
}

async function captureArticleInner(
  article: Element,
  settings: ReturnType<typeof getSettings>['screenshot'],
): Promise<void> {
  const options: CaptureOptions = {
    format: settings.format,
    quality: settings.quality,
    scale: settings.scale,
  };
  const { author, postId } = postMeta(article);
  const base = safeFilename(`x_${author}_${postId}`);
  const width = article.clientWidth || 600;
  const scale = Math.max(1, Math.min(4, options.scale));

  // 1px transparent PNG: a single image/font fetch failure degrades to
  // a blank placeholder instead of failing the whole capture (the
  // vendor resolves imagePlaceholder on HTTP >= 300 and on timeout;
  // without it a failed fetch inlines an empty data URL, which can
  // make the final image undecodable and reject the capture).
  const imagePlaceholder =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

  const httpTimeout = timeoutOverride('__OMX_HTTP_TIMEOUT_MS__', 8000);
  const baseOptions = {
    width: width * scale,
    height: (article as HTMLElement).offsetHeight * scale,
    bgcolor: opaqueBackground(),
    imagePlaceholder,
    // Cache-bust vendor XHRs: the timeline <img> load is
    // non-CORS, and reusing that cached response for the
    // vendor's CORS XHR fails the CORS check, degrading the
    // image to the placeholder. A fresh request gets the
    // Access-Control-Allow-Origin response instead. (GM-seeded
    // twimg images bypass the vendor XHR entirely; this covers
    // fonts and any non-seeded resource.)
    cacheBust: true,
    // Default-style sandbox diffing corrupts clone styles in
    // Firefox/Camoucat (black bars over every row, 2027-01-01);
    // copying all computed styles renders correctly.
    copyDefaultStyles: false,
    // Per-resource fetch budget (vendor default is 30s, and font
    // rules inline their URLs sequentially, so a few hanging
    // resources behind a proxy could block capture for minutes).
    // 8s per resource degrades to the placeholder instead.
    httpTimeout,
    style: {
      transform: `scale(${scale})`,
      transformOrigin: 'top left',
      width: `${width}px`,
    },
    filter: (node: Node) => {
      if (!(node instanceof HTMLElement)) return true;
      return !node.hasAttribute('data-omx-skip-capture');
    },
    // Strip rasterisation-hostile properties from the clone:
    // filter/backdrop/contain/will-change can corrupt the SVG
    // foreignObject paint in Gecko (vertical stripe captures),
    // and carousel imgs can carry opacity/transition states
    // that leave media blank in the clone.
    onclone: (clone: HTMLElement) => {
      for (const el of [clone, ...clone.querySelectorAll<HTMLElement>('*')]) {
        el.style.removeProperty('filter');
        el.style.removeProperty('backdrop-filter');
        el.style.removeProperty('contain');
        el.style.removeProperty('will-change');
        el.style.removeProperty('animation');
        el.style.removeProperty('transition');
        if (el.tagName === 'IMG') {
          el.style.opacity = '1';
          el.style.visibility = 'visible';
        }
      }
    },
  };
  // Overall budget: whatever stage stalls (resource fetch, font
  // embedding, SVG decode, canvas encode), capture must fail with
  // a reason instead of leaving the "正在生成截图…" toast hanging
  // forever (observed live: 2 minutes, no outcome). The vendor
  // promise may keep running in the background; its result is
  // discarded once we time out.
  const overallMs = timeoutOverride('__OMX_SCREENSHOT_TIMEOUT_MS__', 25000);
  // Route twimg images through GM_xmlhttpRequest (see
  // seedGmUrlCache); the cache is cleared in the finally below
  // on EVERY outcome — the vendor only clears it on its success
  // path, so a failed/timed-out capture used to retain every
  // inlined data URL (multi-MB) in impl.urlCache indefinitely
  // and serve stale entries to the next capture.
  seedGmUrlCache(article, httpTimeout, imagePlaceholder);
  let out: Blob;
  try {
    const capture =
      options.format === 'jpeg'
        ? domtoimage.toJpeg(article, { ...baseOptions, quality: options.quality })
        : domtoimage.toBlob(article, baseOptions);
    // Normalize inside the timed race so the JPEG data-URL -> Blob
    // conversion is also covered by the overall budget (and by the
    // prompt slot release on timeout). toJpeg resolves a data URL
    // string, toBlob a Blob (vendor dom-to-image-more);
    // createObjectURL(string) throws, which made every JPEG capture
    // fail before this normalization existed. atob, not
    // fetch(data:): page CSP connect-src can refuse the latter.
    const normalized = (async (): Promise<Blob> => {
      const result = (await capture) as Blob | string;
      if (!result) throw new Error('截图生成失败（空结果）');
      return typeof result === 'string' ? dataUrlToBlob(result) : result;
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    out = await Promise.race([
      normalized,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `截图超时（${Math.round(overallMs / 1000)} 秒未完成，可能是图片/字体抓取被网络拖住）`,
              ),
            ),
          overallMs,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  } finally {
    // On timeout the vendor job may still be running in the
    // background; clearing under it only makes its remaining
    // getAndEncode calls re-fetch via XHR (result discarded),
    // while a retry capture starts from a clean cache.
    (domtoimage.impl.urlCache as unknown[]).length = 0;
  }
  // Reaching here means we beat the timeout; a late vendor result
  // after a timeout never gets here (race already rejected), so
  // nothing is saved for a capture the user was told failed.
  const ext = options.format === 'jpeg' ? 'jpg' : 'png';
  blobToSave(out, `${base}.${ext}`);
}

function opaqueBackground(): string {
  const bg = getComputedStyle(document.body).backgroundColor;
  // rgba(0, 0, 0, 0) is a truthy string; JPEG has no alpha and
  // would render black, PNG transparent. Fall back to the html
  // background, then white.
  if (bg && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(bg) && bg !== 'transparent') {
    return bg;
  }
  const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
  if (htmlBg && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(htmlBg) && htmlBg !== 'transparent') {
    return htmlBg;
  }
  return '#ffffff';
}

// Test hooks: let the jsdom suite shrink the budgets instead of
// waiting out the real ones. Unset in production.
function timeoutOverride(key: string, fallback: number): number {
  const v = (globalThis as Record<string, unknown>)[key];
  return typeof v === 'number' && v > 0 ? v : fallback;
}
