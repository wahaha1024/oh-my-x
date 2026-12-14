import { applyLayout } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';
import { ARTICLE_SELECTOR } from '../core/dom';
import { throttle } from '../core/utils';
import { classifyMediaFrames } from './mediaFrames';

const ROOT_ATTR = 'data-omx-layout-root';
const INNER_ATTR = 'data-omx-layout-inner';
const PAGE_ATTR = 'data-omx-layout-page';

/** Tag one element with an attribute, clearing the same attribute elsewhere. */
function tagOnly(el: HTMLElement, attr: string): void {
  for (const other of document.querySelectorAll<HTMLElement>(`[${attr}]`)) {
    if (other !== el) other.removeAttribute(attr);
  }
  if (!el.hasAttribute(attr)) el.setAttribute(attr, '1');
}

/**
 * Tag the layout containers.
 *
 * Current X (xweb, 2026-12) is two nested grids, not the old flexbox
 * shell, and the old data-testid anchors are gone:
 *   page container (defines --x-main-column-width, max-width 1280px)
 *     └─ outer grid  [data-omx-layout-root]   (left rail + inner grid)
 *          ├─ left rail wrapper
 *          └─ inner grid  [data-omx-layout-inner]  (main + aside)
 *               ├─ <main>  (timeline, width = --x-main-column-width)
 *               └─ <aside> (right sidebar)
 * Tag all three so the layout CSS can drive the grid columns and the
 * --x-main-column-width variable. Falls back to the old flexbox
 * anchors (header[role=banner] + primaryColumn) when they exist.
 */
function markLayoutRoot(): void {
  const main = document.querySelector<HTMLElement>('main');
  if (main) {
    const inner = main.parentElement;
    const outer = inner?.parentElement;
    const page = outer?.parentElement;
    if (
      inner && outer && page &&
      inner !== document.body && outer !== document.body && page !== document.body &&
      inner !== document.documentElement && outer !== document.documentElement && page !== document.documentElement
    ) {
      tagOnly(outer, ROOT_ATTR);
      tagOnly(inner, INNER_ATTR);
      tagOnly(page, PAGE_ATTR);
      return;
    }
  }

  // Old X shell (flexbox): smallest ancestor holding both the left
  // nav and the timeline. Kept as a fallback.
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
  tagOnly(node, ROOT_ATTR);
}

export function startLayout(): void {
  applyLayout(getSettings().layout);
  markLayoutRoot();
  // Tag multi-photo frames once up front; the observer below re-tags
  // frames that arrive later (infinite scroll). Runs even when the
  // layout toggle is off, because the photo rules are not gated by it.
  classifyMediaFrames();

  // X re-renders the shell on navigation; keep the marker on the
  // current root. Incremental (v0.9.32): classify only posts that
  // changed, and only re-mark the layout root when layout/focus
  // rules actually key off it — previously every mutation batch
  // paid a full-document media classification.
  const dirty = new Set<HTMLElement>();
  let shellDirty = true;
  const refresh = throttle(() => {
    if (
      shellDirty &&
      (getSettings().layout.enabled || getSettings().reading.focusMode)
    ) {
      markLayoutRoot();
    }
    shellDirty = false;
    if (dirty.size > 0) {
      const batch = new Set(dirty);
      dirty.clear();
      classifyMediaFrames(batch);
    }
  }, 400);
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      const target = m.target as Element;
      if (target instanceof Element) {
        const article = target.closest?.<HTMLElement>(ARTICLE_SELECTOR);
        if (article) dirty.add(article);
        else if (m.type === 'childList') shellDirty = true;
      }
      if (m.type === 'childList') {
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.classList?.contains('omx-hidden-bar')) continue;
          if (node.matches?.(ARTICLE_SELECTOR)) dirty.add(node as HTMLElement);
          for (const inner of node.querySelectorAll?.<HTMLElement>(ARTICLE_SELECTOR) ?? []) {
            dirty.add(inner);
          }
        }
      }
    }
    if (dirty.size > 0 || shellDirty) refresh();
  });
  // Virtual-list recycling often reuses a cell changing only
  // style/src attributes (no childList mutation): without these,
  // a recycled frame keeps stale tags/inline vars and can render
  // zero-size after scroll (real-X 2026-12-13). class excluded:
  // our own tagging would retrigger the observer forever.
  observer.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['style', 'src'],
  });

  onSettingsChange((settings) => {
    applyLayout(settings.layout);
    if (settings.layout.enabled || settings.reading.focusMode) markLayoutRoot();
  });
}
