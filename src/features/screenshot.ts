import domtoimage from '../vendor/dom-to-image-more';
import { getSettings } from '../core/config';
import { safeFilename } from '../core/utils';

interface CaptureOptions {
  format: 'png' | 'jpeg';
  quality: number;
  scale: number;
}

function postMeta(article: Element): { author: string; postId: string } {
  const nameNode = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const match = nameNode?.innerText.match(/@([A-Za-z0-9_]+)/);
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  return {
    author: match?.[1] ?? 'x',
    postId: link?.href.match(/\/status\/(\d+)/)?.[1] ?? String(Date.now()),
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

  const baseOptions = {
    width: width * scale,
    height: (article as HTMLElement).offsetHeight * scale,
    bgcolor: getComputedStyle(document.body).backgroundColor || '#ffffff',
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
  const blob = (
    options.format === 'jpeg'
      ? await domtoimage.toJpeg(article, { ...baseOptions, quality: options.quality })
      : await domtoimage.toBlob(article, baseOptions)
  ) as Blob;
  const ext = options.format === 'jpeg' ? 'jpg' : 'png';
  blobToSave(blob, `${base}.${ext}`);
}
