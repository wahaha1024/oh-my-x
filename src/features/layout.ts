import { applyLayout } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';
import { ARTICLE_SELECTOR, postElements } from '../core/dom';
import { classifyMediaFrames, clearMediaFrames, registerClassifyEnqueue } from './mediaFrames';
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

const RESERVED_SEGMENTS = new Set([
  'home', 'explore', 'notifications', 'messages', 'search', 'settings',
  'i', 'compose', 'login', 'logout', 'signup', 'tos', 'privacy', 'about',
  'premium', 'verified', 'jobs', 'communities', 'grok', 'bookmarks',
]);

export function publishRoute(): void {
  try {
    const path = location.pathname || '';
    const seg = path.split('/').filter(Boolean);
    // Route tag drives route-guarded CSS fixes (x-tweaks/styles):
    // each value must stay narrow so a fix for one surface (lists
    // cover, notifications thumbs, article cover…) cannot leak
    // into the timeline. Profile = single non-reserved segment,
    // optionally followed by a profile tab (media/likes/…).
    const route = path.startsWith('/search') ? 'search'
      : /\/status\/\d+/.test(path) ? 'detail'
      : path.startsWith('/i/history') || path.startsWith('/i/bookmarks') ? 'history'
      : path.startsWith('/explore') ? 'explore'
      : path.startsWith('/notifications') ? 'notifications'
      : path.startsWith('/i/lists') || seg[1] === 'lists' ? 'lists'
      : path.startsWith('/i/article') || seg[1] === 'article' || seg[1] === 'articles' ? 'article'
      : seg.length >= 1 && seg.length <= 2 && !RESERVED_SEGMENTS.has(seg[0].toLowerCase())
        && !['photo', 'header_photo', 'followers', 'following', 'verified_followers', 'creator-subscriptions', 'affiliates'].includes((seg[1] || '').toLowerCase()) ? 'profile'
      : 'other';
    if (document.documentElement.dataset.omxRoute !== route) {
      document.documentElement.dataset.omxRoute = route;
    }
    const f = new URLSearchParams(location.search).get('f');
    document.documentElement.dataset.omxSearchMedia =
      route === 'search' && (f === 'media' || f === 'image') ? '1' : '0';
  } catch { /* route tag is best-effort */ }
}

let initialForce = false;
export function startLayout(): void {
  publishRoute();
  window.addEventListener('popstate', publishRoute);
  applyLayout(getSettings().layout);
  if (getSettings().enabled) {
    markLayoutRoot();
    // Tag multi-photo frames once up front; the observer below
    // re-tags frames that arrive later (infinite scroll). Runs
    // even when the layout toggle is off, because the photo rules
    // are not gated by it — but never when the master switch is.
    // Force pass is sliced through the scheduler below
    // (Claude P2-2), not one synchronous full-document pass.
    initialForce = true;
  }

  // X re-renders the shell on navigation; keep the marker on the
  // current root. Incremental (v0.9.32): classify only posts that
  // changed, and only re-mark the layout root when layout/focus
  // rules actually key off it — previously every mutation batch
  // paid a full-document media classification.
  const dirty = new Set<HTMLElement>();
  const dirtyForce = new Set<HTMLElement>();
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
  // Single scheduler (Claude P2-1): refresh and slice
  // continuation share one queued flag, so a mutation arriving
  // while a slice continuation is pending cannot register a
  // second rAF and run two slices in one frame.
  let flushQueued = false;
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
  const SLICE_MAX_ARTICLES = 16; // cap; starts at 4, grows only when slices are fast
  // Adaptive: a slice that overran a frame shrinks the next
  // slice (the old in-loop budget check ran before classify,
  // so it never measured the work it meant to bound).
  let sliceSize = 4;
  let forceSliceSize = 8;
  // Detail pages flood replies the same way search floods
  // results (user Mac Chrome froze entering detail on 0.9.50,
  // which only yielded on /search). Both routes yield to paint
  // and slice; any route with a large queue or back-to-back
  // flushes (mutation flood) does too, so chained small sync
  // batches cannot starve rendering either.
  const heavyRoute = (): boolean => {
    const p = safePathname();
    return p.startsWith('/search') || /\/status\/\d+/.test(p);
  };
  let lastClassifyAt = 0;
  let lastUrgentAt = 0;
  const flushDirty = (budgeted: boolean): void => {
    publishRoute();
    if (!getSettings().enabled) { dirty.clear(); dirtyForce.clear(); shellDirty = false; return; }
    if (
      shellDirty &&
      (getSettings().layout.enabled || getSettings().reading.focusMode)
    ) {
      // Skip the full-document tag scan when the marked root
      // still wraps <main> (scroll cell churn sets shellDirty
      // constantly; SPA shell replacement unmarks it).
      const main = document.querySelector('main');
      const root = document.querySelector(`[${ROOT_ATTR}]`);
      if (!main || !root || !root.contains(main)) markLayoutRoot();
    }
    shellDirty = false;
    if (dirty.size === 0) return;
    const onSearch = heavyRoute();
    if (!budgeted && !onSearch && dirty.size <= 4) {
      const batch = new Set([...dirty].filter((a) => a.isConnected));
      const force = [...batch].some((a) => dirtyForce.has(a));
      dirty.clear();
      dirtyForce.clear();
      if (batch.size === 0) return;
      lastClassifyAt = performance.now();
      classifyMediaFrames(batch, force ? { force: true } : undefined);
      return;
    }
    // Nearest first; far-offscreen articles go last (they are
    // classified in later slices, before the user scrolls to them
    // in all but a fast fling, where the spacer CSS guard covers
    // the interim height).
    const vh = window.innerHeight || 800;
    // SPA navigation can strand queued articles from the old
    // route; never measure/classify detached nodes.
    // Precompute distances once: rect reads inside the sort
    // comparator paid O(n log n) forced layouts per slice.
    const ordered = [...dirty]
      .filter((a) => a.isConnected)
      .map((a) => ({ a, d: Math.abs(a.getBoundingClientRect().top - vh / 2) }))
      .sort((x, y) => x.d - y.d)
      .map((x) => x.a);
    dirty.clear();
    for (const a of [...dirtyForce]) if (!a.isConnected) dirtyForce.delete(a);
    if (ordered.length === 0) return;
    // Time-budgeted: cheap articles continue in the same task
    // until ~8ms is spent, so slicing a force pass does not
    // leave later posts untagged for many frames; expensive
    // batches stop after one slice and yield via refresh().
    const flushStart = performance.now();
    let idx = 0;
    while (idx < ordered.length) {
      // Homogeneous batches: mixing force+normal made every
      // article pay force reclassify (cross-review consensus).
      const headForce = dirtyForce.has(ordered[idx]);
      const cap = headForce ? forceSliceSize : sliceSize;
      let end = idx;
      while (end < ordered.length && end - idx < cap && dirtyForce.has(ordered[end]) === headForce) end++;
      const batch = new Set(ordered.slice(idx, end));
      idx += batch.size;
      const force = [...batch].some((a) => dirtyForce.has(a));
      for (const a of batch) dirtyForce.delete(a);
      const start = performance.now();
      classifyMediaFrames(batch, force ? { force: true } : undefined);
      const took = performance.now() - start;
      sliceSize =
        took > 10 ? Math.max(1, sliceSize - 1)
        : took < 6 ? Math.min(SLICE_MAX_ARTICLES, sliceSize * 2)
        : sliceSize;
      if (force) {
        forceSliceSize =
          took > 10 ? Math.max(1, Math.floor(forceSliceSize / 2))
          : took < 6 ? Math.min(SLICE_MAX_ARTICLES, forceSliceSize * 2)
          : forceSliceSize;
      }
      if (performance.now() - flushStart >= 8) break;
    }
    for (const article of ordered.slice(idx)) dirty.add(article);
    lastClassifyAt = performance.now();
    if (dirty.size > 0) refresh(false, true);
  };
  const refresh = (urgent = false, continuation = false): void => {
    if (flushQueued) return;
    flushQueued = true;
    // On heavy routes / floods, yield to paint first: results
    // and detail replies must render before we spend frames
    // tagging media. A flush that just ran also yields, so a
    // mutation flood cannot chain sync microtask batches.
    if (
      heavyRoute() ||
      dirty.size > 4 ||
      (!urgent && performance.now() - lastClassifyAt < 32)
    ) {
      // First yield on heavy routes is rAF (paint results
      // first); slice continuations use a macrotask, which
      // still yields to paint/input but does not wait a full
      // frame per slice (virtual-time tests, background tabs).
      const schedule = continuation
        ? (cb: () => void) => setTimeout(cb, 0)
        : raf;
      schedule(() => {
        flushQueued = false;
        flushDirty(true);
      });
    } else {
      queueMicrotask(() => {
        flushQueued = false;
        flushDirty(false);
      });
    }
  };
  const enqueueForceAll = (): void => {
    sliceSize = 4;
    forceSliceSize = 8;
    for (const a of postElements()) {
      dirty.add(a);
      dirtyForce.add(a);
    }
    if (dirty.size > 0) refresh(false, true);
  };
  registerClassifyEnqueue((article) => {
    dirty.add(article);
    // Media just loaded: re-tag before next paint (microtask)
    // for a small queue, as the old ratio queue did; a load
    // burst (>slice) still yields and slices via refresh().
    // Rate-limited: a trickle of loads cannot bypass the
    // 32ms gate repeatedly (Gemini review).
    const now = performance.now();
    const urgent = now - lastUrgentAt >= 32;
    if (urgent) lastUrgentAt = now;
    refresh(urgent);
  });
  if (initialForce) {
    initialForce = false;
    enqueueForceAll();
  }
  const observer = new MutationObserver((mutations) => {
    if (!getSettings().enabled) return;
    for (const m of mutations) {
      const target = m.target as Element;
      if (target instanceof Element && target.closest('.omx-lightbox, #omx-root')) continue;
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
          // Extract only relevant declarations (scroll style
          // churn is mostly transform/opacity: one regex scan,
          // no split/Map allocation per mutation). Duplicate
          // props compare as a list, so a duplicate removal
          // queues one extra classify — safe direction.
          const relevantDecls = (v: string): string =>
            (v.match(
              /(?:^|;)\s*(?:width|height|min-width|max-width|min-height|max-height|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|aspect-ratio|overflow(?:-[a-z-]+)?|position|display|flex(?:-[a-z-]+)?|top|left|right|bottom|inset(?:-[a-z-]+)?|align-self|justify-self|order|grid-[a-z-]+|gap|row-gap|column-gap|border(?:-[a-z-]+)?|box-sizing)\s*:[^;]*/gi,
            ) || [])
              .map((d) => {
                const t = d.replace(/^;\s*/, '').trim();
                const colon = t.indexOf(':');
                return colon > 0
                  ? t.slice(0, colon).trim().toLowerCase() + ':' + t.slice(colon + 1).trim()
                  : t;
              })
              .join(';');
          if (
            relevantDecls(m.oldValue) ===
            relevantDecls(target.getAttribute('style') || '')
          ) {
            continue;
          }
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
      dirtyForce.clear();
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
      if (getSettings().enabled) enqueueForceAll();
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
    if (!wasEnabled) enqueueForceAll();
    else if (mediaSizeKey() !== prevMediaSize) scheduleFitRefresh();
    prevMediaSize = mediaSizeKey();
    wasEnabled = true;
  });
}
