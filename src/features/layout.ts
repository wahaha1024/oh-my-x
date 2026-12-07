import { applyLayout } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';
import { throttle } from '../core/utils';
import { classifyMediaFrames } from './mediaFrames';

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
  if (!node) return;

  // The sidebar can live in an outer flex container than the nav + timeline.
  // Grow the root outward so that centre-alignment covers all three columns.
  const sidebar = document.querySelector<HTMLElement>('[data-testid="sidebarColumn"]');
  if (sidebar && !node.contains(sidebar)) {
    let outer: HTMLElement | null = node;
    while (
      outer &&
      outer.parentElement &&
      outer.parentElement !== document.body &&
      outer.parentElement.contains(sidebar)
    ) {
      outer = outer.parentElement;
    }
    if (outer && outer !== document.body && outer !== document.documentElement && outer.contains(sidebar)) {
      node = outer;
    }
  }

  if (node === document.body || node === document.documentElement) return;
  for (const el of document.querySelectorAll<HTMLElement>(`[${ROOT_ATTR}]`)) {
    if (el !== node) el.removeAttribute(ROOT_ATTR);
  }
  if (!node.hasAttribute(ROOT_ATTR)) node.setAttribute(ROOT_ATTR, '1');
}

export function startLayout(): void {
  applyLayout(getSettings().layout);
  markLayoutRoot();
  // Tag multi-photo frames once up front; the observer below re-tags
  // frames that arrive later (infinite scroll). Runs even when the
  // layout toggle is off, because the photo rules are not gated by it.
  classifyMediaFrames();

  // X re-renders the shell on navigation; keep the marker on the current root.
  const refresh = throttle(() => {
    if (getSettings().layout.enabled) markLayoutRoot();
    classifyMediaFrames();
  }, 400);
  const observer = new MutationObserver(refresh);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  onSettingsChange((settings) => {
    applyLayout(settings.layout);
    if (settings.layout.enabled) markLayoutRoot();
  });
}
