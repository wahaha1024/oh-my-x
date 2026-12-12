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
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function captureArticle(article: Element): Promise<void> {
  const settings = getSettings().screenshot;
  if (!settings.enabled) return;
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

  const baseOptions = {
    width: width * scale,
    height: (article as HTMLElement).offsetHeight * scale,
    bgcolor: opaqueBackground(),
    imagePlaceholder,
    // Per-resource fetch budget (vendor default is 30s, and font
    // rules inline their URLs sequentially, so a few hanging
    // resources behind a proxy could block capture for minutes).
    // 8s per resource degrades to the placeholder instead.
    httpTimeout: timeoutOverride('__OMX_HTTP_TIMEOUT_MS__', 8000),
    style: {
      transform: `scale(${scale})`,
      transformOrigin: 'top left',
      width: `${width}px`,
    },
    filter: (node: Node) => {
      if (!(node instanceof HTMLElement)) return true;
      return !node.hasAttribute('data-omx-skip-capture');
    },
  };
  // Overall budget: whatever stage stalls (resource fetch, font
  // embedding, SVG decode, canvas encode), capture must fail with
  // a reason instead of leaving the "正在生成截图…" toast hanging
  // forever (observed live: 2 minutes, no outcome). The vendor
  // promise may keep running in the background; its result is
  // discarded once we time out.
  const overallMs = timeoutOverride('__OMX_SCREENSHOT_TIMEOUT_MS__', 25000);
  const capture =
    options.format === 'jpeg'
      ? domtoimage.toJpeg(article, { ...baseOptions, quality: options.quality })
      : domtoimage.toBlob(article, baseOptions);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const blob = (await Promise.race([
    capture,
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
  ]).finally(() => clearTimeout(timer))) as Blob;
  if (!blob) throw new Error('截图生成失败（空结果）');
  const ext = options.format === 'jpeg' ? 'jpg' : 'png';
  // toJpeg resolves a data URL string, toBlob a Blob (vendor
  // dom-to-image-more); createObjectURL(string) throws, which made
  // every JPEG capture fail. Normalize both to a Blob.
  const out =
    typeof blob === 'string' ? await (await fetch(blob)).blob() : (blob as Blob);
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
