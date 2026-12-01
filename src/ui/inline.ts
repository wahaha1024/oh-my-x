import { getSettings, onSettingsChange } from '../core/config';
import { t } from '../core/i18n';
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

function inject(article: HTMLElement): void {
  const settings = getSettings();
  const bar = article.querySelector<HTMLElement>('[role="group"]');
  if (!bar) return;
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
          toast(t('action.captureFailed'));
        }
      }),
    );
  }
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
