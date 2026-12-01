import { applyLayout } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';
import { throttle } from '../core/utils';

const ROOT_ATTR = 'data-omx-layout-root';

/**
 * Tag the smallest ancestor that contains both the left nav and the timeline.
 * That element is X's three-column flex container; pinning it to the left edge
 * is what makes the left nav hug the viewport and the center column follow it.
 */
function markLayoutRoot(): void {
  const header = document.querySelector<HTMLElement>('header[role="banner"]');
  const primary = document.querySelector<HTMLElement>('[data-testid="primaryColumn"]');
  if (!header || !primary) return;
  let node: HTMLElement | null = primary;
  while (node && !node.contains(header)) node = node.parentElement;
  if (!node || node === document.body || node === document.documentElement) return;
  for (const el of document.querySelectorAll<HTMLElement>(`[${ROOT_ATTR}]`)) {
    if (el !== node) el.removeAttribute(ROOT_ATTR);
  }
  if (!node.hasAttribute(ROOT_ATTR)) node.setAttribute(ROOT_ATTR, '1');
}

export function startLayout(): void {
  applyLayout(getSettings().layout);
  markLayoutRoot();

  // X re-renders the shell on navigation; keep the marker on the current root.
  const refresh = throttle(() => {
    if (getSettings().layout.enabled) markLayoutRoot();
  }, 400);
  const observer = new MutationObserver(refresh);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  onSettingsChange((settings) => {
    applyLayout(settings.layout);
    if (settings.layout.enabled) markLayoutRoot();
  });
}
