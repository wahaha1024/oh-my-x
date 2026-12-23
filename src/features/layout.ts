import { applyLayout } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';
import { ARTICLE_SELECTOR } from '../core/dom';
import { classifyMediaFrames, clearMediaFrames } from './mediaFrames';
import { shapeClassChanged } from '../core/utils';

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
  if (getSettings().enabled) {
    markLayoutRoot();
    // Tag multi-photo frames once up front; the observer below
    // re-tags frames that arrive later (infinite scroll). Runs
    // even when the layout toggle is off, because the photo rules
    // are not gated by it — but never when the master switch is.
    classifyMediaFrames(undefined, { force: true });
  }

  // X re-renders the shell on navigation; keep the marker on the
  // current root. Incremental (v0.9.32): classify only posts that
  // changed, and only re-mark the layout root when layout/focus
  // rules actually key off it — previously every mutation batch
  // paid a full-document media classification.
  const dirty = new Set<HTMLElement>();
  let shellDirty = true;
  // Classify in a microtask, not after a 400ms throttle and not
  // deferred to rAF: MutationObserver callbacks already run as
  // microtasks before paint, so flushing in the same checkpoint
  // tags a post entering the viewport at its scaled size in the
  // first painted frame and removes the rAF-vs-scroll race where
  // native full-size media painted first and shrank a frame later
  // (phaseAG2: 872x491 -> 435x203 after 494ms; user: 视频一闪
  // 一闪; scroll drift). Batches queued in one task coalesce into
  // one flush; unchanged articles are signature-skipped inside
  // classifyMediaFrames, so a flush per mutation task stays cheap
  // during scroll churn.
  let refreshQueued = false;
  let sliceQueued = false;
  // Search results (and any mutation flood) can queue dozens of
  // media-heavy articles before first paint; classifying them all
  // in the observer microtask starved rendering (user Mac Chrome:
  // search page froze before posts appeared; Camoucat p95 332ms
  // vs 99ms script-off). Slice large batches: a few articles per
  // animation frame, nearest-to-viewport first, so the page
  // paints and stays responsive while the rest catch up. Small
  // batches keep the synchronous microtask path (no flash).
  const safePathname = (): string => {
    try { return location.pathname || ''; } catch { return ''; }
  };
  const raf = (cb: () => void): void => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(cb);
    else setTimeout(cb, 16);
  };
  const SLICE_BUDGET_MS = 8;
  const SLICE_MAX_ARTICLES = 4;
  const flushDirty = (budgeted: boolean): void => {
    if (!getSettings().enabled) { dirty.clear(); shellDirty = false; return; }
    if (
      shellDirty &&
      (getSettings().layout.enabled || getSettings().reading.focusMode)
    ) {
      markLayoutRoot();
    }
    shellDirty = false;
    if (dirty.size === 0) return;
    const onSearch = safePathname().startsWith('/search');
    if (!budgeted && !onSearch && dirty.size <= SLICE_MAX_ARTICLES) {
      const batch = new Set(dirty);
      dirty.clear();
      classifyMediaFrames(batch);
      return;
    }
    // Nearest first; far-offscreen articles go last (they are
    // classified in later slices, before the user scrolls to them
    // in all but a fast fling, where the spacer CSS guard covers
    // the interim height).
    const vh = window.innerHeight || 800;
    // SPA navigation can strand queued articles from the old
    // route; never measure/classify detached nodes.
    const ordered = [...dirty].filter((a) => a.isConnected).sort((a, b) => {
      const da = Math.abs(a.getBoundingClientRect().top - vh / 2);
      const db = Math.abs(b.getBoundingClientRect().top - vh / 2);
      return da - db;
    });
    dirty.clear();
    const batch = new Set<HTMLElement>();
    const start = performance.now();
    for (const article of ordered) {
      batch.add(article);
      if (
        batch.size >= SLICE_MAX_ARTICLES ||
        performance.now() - start > SLICE_BUDGET_MS
      ) break;
    }
    for (const article of ordered.slice(batch.size)) dirty.add(article);
    classifyMediaFrames(batch);
    if (dirty.size > 0 && !sliceQueued) {
      sliceQueued = true;
      raf(() => {
        sliceQueued = false;
        flushDirty(true);
      });
    }
  };
  const refresh = (): void => {
    if (refreshQueued) return;
    refreshQueued = true;
    // On search, yield to paint first: results must render before
    // we spend frames tagging media.
    if (safePathname().startsWith('/search')) {
      raf(() => {
        refreshQueued = false;
        flushDirty(true);
      });
    } else {
      queueMicrotask(() => {
        refreshQueued = false;
        flushDirty(false);
      });
    }
  };
  const observer = new MutationObserver((mutations) => {
    if (!getSettings().enabled) return;
    for (const m of mutations) {
      const target = m.target as Element;
      if (m.type === 'attributes') {
        // Only media-relevant attribute churn can change frame
        // classification. Video progress bars, count animations
        // and other player chrome mutate style several times a
        // second inside the article; queueing a whole-article
        // classify (getComputedStyle ancestor walks) for each was
        // pure scroll/playback jank. Relevant: src on media
        // elements, style on media elements / tagged frames /
        // containers that actually hold media (recycled shells).
        if (!(target instanceof Element)) continue;
        if (m.attributeName === 'class') {
          // Class-only recycling (Claude audit P2-6): X can
          // reshape a reused shell by swapping Tailwind shape
          // classes (aspect-*/overflow-*/w-*/flex…) with no
          // style/src/childList mutation. Narrow gate, cheapest
          // first: a non-omx shape token must actually have
          // changed (our own omx-* tagging never qualifies, so
          // no self-trigger loop; hover/focus/colour churn is
          // filtered by the token regex before any DOM query),
          // and the target must be/hold media inside an article.
          if (!shapeClassChanged(m.oldValue, target.getAttribute('class'))) continue;
          const tag = target.tagName;
          if (
            tag !== 'IMG' && tag !== 'VIDEO' &&
            !target.querySelector('img, video')
          ) continue;
          const article = target.closest?.<HTMLElement>(ARTICLE_SELECTOR);
          if (article) dirty.add(article);
          continue;
        }
        // Our own classify writes only --omx-* vars on frames;
        // queueing the article again for those kept a permanent
        // reclassify loop alive. Ignore style mutations whose
        // non-omx declarations are unchanged.
        if (m.attributeName === 'style' && m.oldValue !== null) {
          // Only classification-relevant declaration changes queue
          // work. Virtual-list cells move via transform on every
          // scroll frame, player chrome animates opacity/
          // background, and our own writes touch only --omx-*
          // vars: none of those change frame classification, but
          // queueing the article paid a classify per frame (scroll
          // jank / sections drifting in steps). Relevant: sizing,
          // spacing, aspect, overflow, positioning, display/flex.
          // (Not childList-only: a recycled shell changing only
          // its spacer padding-bottom / inline px size / aspect
          // must still reclassify — no childList/src mutation
          // accompanies it.)
          const declarations = (v: string): Map<string, string> => {
            const map = new Map<string, string>();
            for (const part of v.split(';')) {
              const colon = part.indexOf(':');
              if (colon <= 0) continue;
              const prop = part.slice(0, colon).trim().toLowerCase();
              if (prop.startsWith('--omx-')) continue;
              map.set(prop, part.slice(colon + 1).trim());
            }
            return map;
          };
          const before = declarations(m.oldValue);
          const after = declarations(target.getAttribute('style') || '');
          const relevant =
            /^(?:width|height|min-width|max-width|min-height|max-height|padding|padding-.+|margin|margin-.+|aspect-ratio|overflow|overflow-.+|position|display|flex|flex-.+|top|left|right|bottom|inset|inset-.+|align-self|justify-self|order)$/;
          let changed = false;
          for (const prop of new Set([...before.keys(), ...after.keys()])) {
            if (relevant.test(prop) && before.get(prop) !== after.get(prop)) {
              changed = true;
              break;
            }
          }
          if (!changed) continue;
        }
        const tag = target.tagName;
        const isMediaEl = tag === 'IMG' || tag === 'VIDEO' || tag === 'SOURCE';
        if (m.attributeName === 'src' && !isMediaEl) continue;
        if (
          m.attributeName === 'style' &&
          !isMediaEl &&
          !target.classList.contains('omx-media-frame') &&
          !target.classList.contains('omx-media-shell') &&
          !target.classList.contains('omx-media-cap') &&
          !target.querySelector('img, video')
        ) {
          continue;
        }
        const article = target.closest?.<HTMLElement>(ARTICLE_SELECTOR);
        if (article) dirty.add(article);
        continue;
      }
      // childList: text-only churn (progress time, animated
      // counts) never changes media frames; only element
      // additions/removals can.
      const hasElementChange = [...m.addedNodes, ...m.removedNodes].some(
        (node) =>
          node instanceof Element &&
          !node.classList.contains('omx-inline-btn') &&
          !node.classList.contains('omx-hidden-bar') &&
          node.id !== 'omx-root',
      );
      if (!hasElementChange) continue;
      if (target instanceof Element) {
        const article = target.closest?.<HTMLElement>(ARTICLE_SELECTOR);
        if (article) dirty.add(article);
        else shellDirty = true;
      }
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.classList?.contains('omx-hidden-bar')) continue;
        if (node.classList?.contains('omx-inline-btn')) continue;
        if (node.id === 'omx-root') continue;
        if (node.matches?.(ARTICLE_SELECTOR)) dirty.add(node as HTMLElement);
        for (const inner of node.querySelectorAll?.<HTMLElement>(ARTICLE_SELECTOR) ?? []) {
          dirty.add(inner);
        }
      }
    }
    if (dirty.size > 0 || shellDirty) refresh();
  });
  // Virtual-list recycling often reuses a cell changing only
  // style/src attributes (no childList mutation): without these,
  // a recycled frame keeps stale tags/inline vars and can render
  // zero-size after scroll (real-X 2026-12-13). class is watched
  // too but gated in the callback to non-omx shape-token changes
  // on media-holding nodes, so our own tagging cannot retrigger
  // the observer and state-class churn stays free.
  let observing = false;
  const syncObserver = (): void => {
    const enabled = getSettings().enabled;
    if (enabled && !observing) {
      observer.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['style', 'src', 'class'], attributeOldValue: true,
      });
      observing = true;
    } else if (!enabled && observing) {
      observer.disconnect();
      observing = false;
      dirty.clear();
    }
  };
  syncObserver();

  // Measured fit widths (shrink-to-content carousels) go stale
  // when the column or slide size changes without a DOM
  // mutation: window resize, and image scale / max-height /
  // full-media settings. Reclassify debounced — a resize drag or
  // slider drag must not pay a full classification per step, and
  // the trailing pass measures the settled geometry.
  let fitRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleFitRefresh = (): void => {
    if (fitRefreshTimer) clearTimeout(fitRefreshTimer);
    fitRefreshTimer = setTimeout(() => {
      fitRefreshTimer = null;
      if (getSettings().enabled) classifyMediaFrames(undefined, { force: true });
    }, 300);
  };
  window.addEventListener('resize', scheduleFitRefresh);

  let wasEnabled = getSettings().enabled;
  let prevMediaSize = '';
  const mediaSizeKey = (): string => {
    const l = getSettings().layout;
    // Every field that can move the media column width: centerFill
    // and rightGap change it without touching the percentages, and
    // the signature skip would otherwise keep stale fit widths
    // until the next resize (integrated audit 2026-12-20).
    const r = getSettings().reading;
    return `${l.enabled}|${l.imageScale}|${l.imageMaxHeight}|${l.fullWidthMedia}|${l.centerPct}|${l.leftPct}|${l.rightPct}|${l.fullWidth}|${l.hideLeft}|${l.hideSidebar}|${l.centerFill}|${l.rightGap}|${r.contentWidth}|${r.contentFollowCenter}|${r.focusMode}`;
  };
  prevMediaSize = mediaSizeKey();
  onSettingsChange((settings) => {
    applyLayout(settings.layout);
    syncObserver();
    if (!settings.enabled) {
      if (wasEnabled) clearMediaFrames();
      wasEnabled = false;
      prevMediaSize = mediaSizeKey();
      return;
    }
    if (settings.layout.enabled || settings.reading.focusMode) markLayoutRoot();
    // Re-tag only on the off->on transition; ordinary settings
    // edits (slider drags patch every ~90ms) must not pay a
    // full-document classification each time. Media-size edits
    // still need one trailing pass or measured fit widths stay
    // at the old slide size.
    if (!wasEnabled) classifyMediaFrames(undefined, { force: true });
    else if (mediaSizeKey() !== prevMediaSize) scheduleFitRefresh();
    prevMediaSize = mediaSizeKey();
    wasEnabled = true;
  });
}
