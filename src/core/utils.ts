export function throttle<T extends (...args: never[]) => void>(fn: T, wait: number): T {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: unknown[] | null = null;
  const run = () => {
    last = Date.now();
    timer = null;
    if (lastArgs) {
      fn(...(lastArgs as never[]));
      lastArgs = null;
    }
  };
  return ((...args: never[]) => {
    lastArgs = args;
    const remaining = wait - (Date.now() - last);
    if (remaining <= 0) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      run();
    } else if (!timer) {
      timer = setTimeout(run, remaining);
    }
  }) as T;
}

export function debounce<T extends (...args: never[]) => void>(
  fn: T,
  wait: number,
  maxWait: number = wait * 4,
): T {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstCallAt = 0;
  let lastArgs: never[] | null = null;
  const fire = () => {
    timer = null;
    firstCallAt = 0;
    if (lastArgs) {
      const args = lastArgs;
      lastArgs = null;
      fn(...args);
    }
  };
  return ((...args: never[]) => {
    lastArgs = args;
    const now = Date.now();
    if (!firstCallAt) firstCallAt = now;
    if (timer) clearTimeout(timer);
    // Max-wait cap: under continuous churn (video progress, count
    // animations, virtual-list recycling) a plain debounce can be
    // starved indefinitely, so the flush never runs while the page
    // is busy — exactly when it is needed. Fire at most maxWait
    // after the first call in a burst.
    const delay = Math.max(0, Math.min(wait, firstCallAt + maxWait - now));
    timer = setTimeout(fire, delay);
  }) as T;
}

export function $(selector: string, root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

export function $$<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function onReady(fn: () => void): void {
  if (document.body) {
    fn();
    return;
  }
  const timer = setInterval(() => {
    if (document.body) {
      clearInterval(timer);
      fn();
    }
  }, 100);
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function safeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function renderFilename(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clamp(value: number, min: number, max: number): number {
  // Degenerate range (min > max, e.g. layout-editor bounds on a
  // narrow viewport where the px floors exceed the % ceilings):
  // the floor wins instead of returning max, which could be
  // negative and got persisted as a negative column percentage.
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/** Safely switch a pbs.twimg.com media URL to a given size variant.
 *  Naive string replacement breaks URLs that already carry a `format=` param
 *  (it would produce two question marks). */
export function withMediaName(src: string, name: 'orig' | 'small' | 'medium'): string {
  try {
    const url = new URL(src, location.href);
    url.searchParams.set('name', name);
    return url.href;
  } catch {
    return src;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Native-interaction guards (0.9.38 audit subset C).
//
// The script hijacks two native surfaces: whole-post clicks (tweet
// popup, src/ui/tweetPopup.ts) and the bare d/s browse hotkeys
// (src/ui/inline.ts). Both exclusion rules live here, in the shared
// utils module, so the two handlers apply exactly the same notion
// of "this interaction belongs to X, not to us" instead of each
// keeping a partial hand-rolled list (the popup handler only knew
// a/button/[role=link|button|radio]; the hotkey handler only knew
// isTypingTarget). Integration points are documented on each export.
// ---------------------------------------------------------------------------

/** Elements whose keystrokes are text entry / value entry, wherever
 *  the actual event target sits inside them. The old check looked
 *  only at the target's own tag, so a keydown landing on the inner
 *  Draft block of X's compose box (div[role=textbox]
 *  [data-testid=tweetTextarea_0], phaseZ compose_typing) or on a
 *  span inside a contenteditable read as "not typing". SELECT is
 *  included: d/s there are type-ahead jumps, not hotkeys. */
const TYPING_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
  '[role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]';

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return target.closest(TYPING_SELECTOR) !== null;
}

/** Every natively interactive element/role that can appear inside a
 *  post (or a card quoted into one). A click on any of these is X's:
 *  video seek/volume sliders (role=slider, phaseZ3/Z5), poll radios,
 *  switches, tabs, menu items, listbox options, inline inputs and
 *  other non-button controls must not be swallowed by the popup's
 *  capture click handler. */
export const NATIVE_INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="link"]',
  '[role="button"]',
  '[role="radio"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="textbox"]',
  '[role="combobox"]',
  '[role="searchbox"]',
  '[role="listbox"]',
  '[role="treeitem"]',
  '[data-omx-skip-capture]',
].join(', ');

/** Post body text (mirrors POST_TEXT_SELECTOR in core/dom.ts; kept
 *  local so utils stays dependency-free for the standalone test
 *  bundle). Used only to tell "card/player region" apart from the
 *  post's own content column. */
const BODY_TEXT_SELECTOR =
  '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal, ' +
  'div[dir="auto"][class~="whitespace-pre-wrap"].font-normal';

/** Region seeds: a click inside the bounded region around one of
 *  these is native even when the exact target carries no role.
 *  The seek/volume *track* is plain nested divs (phaseZ4
 *  track_0.75 stack: no role anywhere) whose container holds the
 *  role=slider thumb; a link card's title/domain text sits beside
 *  its card_img cover, outside the card anchor in some DOM
 *  generations. */
const NATIVE_REGION_SEED_SELECTOR =
  'video, [role="slider"], img[src*="pbs.twimg.com/card_img/"]';

/** X Article card markers (narrow set; tweetPopup.ts keeps the full
 *  localized list for clone wiring). A standalone Article card has
 *  no <a> and no role=link: native navigation is wired by React on
 *  an ancestor, so clicking its title/summary must pass through or
 *  the article can never be opened natively (audit #8). */
const ARTICLE_CARD_MARKER_SELECTOR = [
  '[data-testid="article-cover-image"]',
  'a[href*="/i/article/"]',
  '[role="img"][aria-label="文章"]',
  '[role="img"][aria-label="Article"]',
  '[role="img"][aria-label="記事"]',
  '[role="img"][aria-label="기사"]',
  '[aria-label="文章封面图片"]',
  '[aria-label="Article cover image"]',
].join(', ');

/**
 * Should a timeline click be left to X instead of opening the tweet
 * popup? `article` is the post element the click resolved to; pass
 * it so matches on ancestors *above* the post (a tab panel wrapping
 * the timeline, say) never count, and so card/player regions can be
 * bounded by the post.
 *
 * Integration (src/ui/tweetPopup.ts startTweetPopup capture click):
 * replace the `closest('a')` / `closest('button')` /
 * `closest('[role="link"], [role="button"], [role="radio"]')` /
 * `[data-omx-skip-capture]` exclusions with
 * `if (isNativeInteractiveClick(target, article)) return;`
 * (keep the media-frame / post-image / video / translation-toggle /
 * selection exclusions — those are popup-specific).
 */
export function isNativeInteractiveClick(
  target: Element,
  article?: Element | null,
): boolean {
  const withinPost = (el: Element | null): el is Element =>
    el !== null && el !== article && (!article || article.contains(el));

  // 1. The target is, or sits inside, a natively interactive
  //    element (slider thumb, menuitem, tab, switch, link card
  //    anchor, non-button control, ...).
  if (withinPost(target.closest(NATIVE_INTERACTIVE_SELECTOR))) return true;

  // 2. Article-card region: climb from each marker to the widest
  //    card container still below the post root that holds neither
  //    the action bar nor the header permalink; a click inside
  //    that region (cover, title, summary, badge) is native.
  if (article) {
    for (const marker of article.querySelectorAll(ARTICLE_CARD_MARKER_SELECTOR)) {
      // A marker inside a quoted role=link card is already covered
      // by (1); a marker that is the post root is not a card.
      if (marker === article) continue;
      let region: Element = marker;
      for (
        let parent = region.parentElement;
        parent && parent !== article;
        parent = parent.parentElement
      ) {
        if (
          parent.querySelector('.x-engagement-button') ||
          parent.querySelector('a[href*="/status/"] time')
        ) {
          break;
        }
        region = parent;
      }
      if (region.contains(target)) return true;
    }
    // Card containers tagged with an article-ish testid (grid DOM):
    // only when the container is card-sized, i.e. it does not also
    // hold the action bar (then it is a post-level wrapper and the
    // body must stay popup-clickable).
    const tagged = target.closest('[data-testid*="article" i]');
    if (
      withinPost(tagged) &&
      !tagged.querySelector('.x-engagement-button') &&
      !tagged.querySelector('a[href*="/status/"] time')
    ) {
      return true;
    }
  }

  // 3. Player / slider-track / link-card region: walk ancestors up
  //    to the post root; the first bounded region holding a seed
  //    (video, slider thumb, card cover) but neither body text
  //    (other than a card title the click is actually on) nor the
  //    action bar is native. Reaching an ancestor that holds the
  //    post's content column ends the walk — everything above it
  //    contains the whole post.
  const ownBodyText = target.closest(BODY_TEXT_SELECTOR);
  for (
    let el: Element | null = target;
    el && el !== article;
    el = el.parentElement
  ) {
    if (el.querySelector('.x-engagement-button')) break;
    const bodyTexts = el.querySelectorAll(BODY_TEXT_SELECTOR);
    const foreignBodyText = Array.from(bodyTexts).some(
      (text) => text !== ownBodyText && !text.contains(target),
    );
    if (foreignBodyText) break;
    // Clicking the post's own body text (not a card title inside a
    // card region) stays popup territory even in a video/card post:
    // the seed must be inside the same bounded region as the click,
    // and a body-text element never contains the seed itself.
    if (el !== ownBodyText && el.querySelector(NATIVE_REGION_SEED_SELECTOR)) {
      // But if the click is on body text and this region merely
      // wraps body + card/player as siblings, it is the content
      // column, not the card: only a region that does not contain
      // the body text element itself counts then.
      if (!ownBodyText || !el.contains(ownBodyText)) {
        return true;
      }
      if (ownBodyText && el.contains(ownBodyText)) {
        // Card title styled as body text: the region is a card if
        // it also holds a card cover / article marker and no
        // header permalink. But a wrapper grouping the post body
        // with its link card looks the same; the body's own text
        // is the post's FIRST body-text block, a card title never
        // is (standalone Article summaries are handled by the
        // marker region in (2) above). A plain video post's
        // body+player column also has the permalink, so body
        // clicks still pop up either way.
        const isCard =
          el.querySelector('img[src*="pbs.twimg.com/card_img/"]') ||
          el.querySelector(ARTICLE_CARD_MARKER_SELECTOR);
        const firstBodyText = article?.querySelector(BODY_TEXT_SELECTOR);
        if (
          isCard &&
          !el.querySelector('a[href*="/status/"] time') &&
          (!article || ownBodyText !== firstBodyText)
        ) {
          return true;
        }
        break;
      }
    }
  }
  return false;
}

/** Visible native overlay layers: X dialogs (compose modal, media
 *  viewer, confirm dialogs), menus (caret/share/video-settings),
 *  listboxes (search/mention dropdowns). Our own popup/lightbox/
 *  panel are checked separately; anything inside #omx-root is ours
 *  and never counts as a native layer here. */
const NATIVE_OVERLAY_SELECTOR =
  '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"]';

function isLayerVisible(el: Element): boolean {
  if ((el as HTMLElement).hidden) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  // X unmounts closed menus/dialogs; a mounted one that is merely
  // display:none (kept for animation) must not block hotkeys.
  const style = getComputedStyle(el as HTMLElement);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function hasVisibleNativeOverlay(): boolean {
  for (const el of document.querySelectorAll(NATIVE_OVERLAY_SELECTOR)) {
    if (el.closest('#omx-root, .omx-tweet-popup, .omx-lightbox')) continue;
    if (isLayerVisible(el)) return true;
  }
  return false;
}

/**
 * Is the keydown aimed at a compose surface? Covers the compose
 * modal (role=dialog, caught by the overlay check) and the inline
 * home composer, where focus can sit on a toolbar button (emoji /
 * GIF / poll) next to the textbox: climb a few ancestors looking
 * for the composer textbox, but never past a post, <main> or <body>
 * — the timeline column contains both composer and posts, and a
 * post's own buttons must not read as "compose".
 */
function isComposeContext(target: Element): boolean {
  if (target.closest('[data-testid^="tweetTextarea"]')) return true;
  if (target.closest('[role="article"], article[data-testid="tweet"]')) {
    return false;
  }
  let el: Element | null = target;
  for (let depth = 0; el && depth < 8; depth++, el = el.parentElement) {
    const tag = el.tagName;
    if (tag === 'MAIN' || tag === 'BODY' || tag === 'HTML') return false;
    if (
      el.querySelector('[data-testid^="tweetTextarea"]') &&
      !el.querySelector('[role="article"], article[data-testid="tweet"]')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Contexts where the bare d/s browse hotkeys must not fire at all:
 * typing, compose panels (incl. emoji/GIF pickers, which mount as
 * dialog/menu/listbox layers), any visible native modal/menu, and
 * our own popup/lightbox/settings panel. Focus need not be inside
 * the layer — after opening a caret menu focus sits on a plain div
 * (phaseZ caret_menu), so the layer check is document-wide.
 */
export function isHotkeyBlockedContext(target: EventTarget | null): boolean {
  if (isTypingTarget(target)) return true;
  if (target instanceof Element) {
    if (target.closest('#omx-root, .omx-tweet-popup, .omx-lightbox')) {
      return true;
    }
    if (isComposeContext(target)) return true;
  }
  if (document.querySelector('.omx-tweet-popup:not([hidden]), .omx-lightbox:not([hidden])')) {
    return true;
  }
  const panel = document.querySelector('.omx-panel');
  if (panel && isLayerVisible(panel)) return true;
  return hasVisibleNativeOverlay();
}

export interface BrowseHotkeyGuard {
  /**
   * Feed EVERY keydown (before the settings gate, so the g-prefix
   * is tracked even while the feature is toggled). Returns the
   * action to run, or null when the key is not ours: modified
   * (Alt/Ctrl/Meta/Shift — Shift+D/S and CapsLock D/S included),
   * repeated, IME-composing, in a blocked context, or the second
   * half of an X g-prefix sequence (g then s/d/... within 1s is
   * X's own shortcut, e.g. g+s settings; hijacking it both fired
   * a screenshot and swallowed the sequence).
   */
  actionFor(event: KeyboardEvent): 'download' | 'screenshot' | null;
}

/**
 * Integration (src/ui/inline.ts startHotkeys): create one guard,
 * replace the repeat/modifier/isTypingTarget/popup checks with
 * `const action = guard.actionFor(event);` as the first line of
 * the keydown handler, then gate on settings + `action` +
 * last-hovered post. The hover target itself (expiry on scroll /
 * mouseleave) stays inline.ts's concern.
 */
export function createBrowseHotkeyGuard(): BrowseHotkeyGuard {
  let gPrefixAt = 0;
  return {
    actionFor(event) {
      const now = Date.now();
      const modified =
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
      const key = event.key;
      // Track the g prefix only for a bare g outside blocked
      // contexts; any other bare key ends a pending sequence.
      if (!modified && !event.repeat && key.length === 1) {
        if (key === 'g' && !isHotkeyBlockedContext(event.target)) {
          gPrefixAt = now;
          return null;
        }
        const inGSequence = gPrefixAt !== 0 && now - gPrefixAt <= 1000;
        gPrefixAt = 0;
        if (inGSequence) return null;
      } else {
        gPrefixAt = 0;
      }
      if (modified || event.repeat || event.isComposing) return null;
      if (key !== 'd' && key !== 's') return null;
      if (isHotkeyBlockedContext(event.target)) return null;
      return key === 'd' ? 'download' : 'screenshot';
    },
  };
}

/** Normalise a wheel delta to pixels (deltaMode: 0=px, 1=line,
 *  2=page). Mouse notches report ~100-120px or 3 lines; trackpad
 *  events report small pixel deltas at high frequency. */
export function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * 32;
  if (deltaMode === 2) return delta * 400;
  return delta;
}

/**
 * One-page-per-gesture wheel pager (2026-12-20 report: trackpad
 * left swipe in the enlarged multi-image view advanced several
 * photos). A trackpad swipe emits a burst of wheel events plus a
 * long momentum tail (often >1s); a plain time cooldown (the old
 * lightbox 250ms) re-arms mid-tail and pages again and again.
 * Instead: accumulate horizontal delta until a threshold, page
 * once, then lock for the rest of the gesture — the lock only
 * releases after a >180ms gap with no wheel events (fingers
 * lifted and momentum decayed), or on a strong deliberate
 * reversal. A mouse notch (single large delta) pages instantly;
 * notches spaced by a normal human interval are new gestures.
 * Rapid intentional notches (60-150ms apart, inside the gap/lock
 * window) must each page too (Claude audit P2-3): a discrete
 * notch is told apart from trackpad momentum by deltaMode
 * (line/page = mouse, passed in as `discrete`) or, in pixel
 * mode, by a large single delta (>=80px, a notch's ~100-120)
 * arriving after a >=50ms event gap — momentum events arrive
 * every ~8-16ms with decaying deltas, so a large delta with a
 * real gap before it is a fresh notch, not tail. A free-spin
 * wheel firing notches <50ms apart still pages once per lock
 * window rather than flying through every slide.
 */
export class WheelGesturePager {
  private acc = 0;
  private reverseAcc = 0;
  private lockedDir = 0;
  private lastAt = 0;
  private pagedAt = 0;

  constructor(
    private threshold = 48,
    private gapMs = 180,
    private minLockMs = 240,
    private reverseThreshold = 30,
  ) {}

  reset(): void {
    this.acc = 0;
    this.reverseAcc = 0;
    this.lockedDir = 0;
    this.lastAt = 0;
    this.pagedAt = 0;
  }

  /** Any wheel event (even sub-threshold / off-axis tail noise)
   *  proves the gesture is still alive: refresh the gap clock
   *  without accumulating. */
  touch(now: number = Date.now()): void {
    // Cap keepalive: an endless diagonal/vertical scroll over
    // the carousel must not hold the lock forever and swallow
    // the next deliberate swipe. Momentum tails decay ~1s.
    if (this.lockedDir !== 0 && now - this.pagedAt <= 1500) this.lastAt = now;
  }

  /** Feed one horizontal delta (px); returns page direction or 0.
   *  `discrete` marks a deltaMode line/page event (mouse notch). */
  feed(deltaPx: number, now: number = Date.now(), discrete = false): -1 | 0 | 1 {
    if (!deltaPx) return 0;
    const gapSinceLast = now - this.lastAt;
    const isNotch =
      discrete ||
      (Math.abs(deltaPx) >= 80 && Math.abs(deltaPx) <= 200 && gapSinceLast >= 50);
    // Gesture end: a real gap in events AND enough time since
    // the page itself — decode jank can stall event delivery
    // mid-tail, and a bare gap check would false-unlock and let
    // the resumed tail page again. A pre-threshold pause likewise
    // clears stale accumulation.
    if (
      now - this.lastAt > this.gapMs &&
      (this.lockedDir === 0 || now - this.pagedAt > this.minLockMs)
    ) {
      this.acc = 0;
      this.reverseAcc = 0;
      this.lockedDir = 0;
    }
    this.lastAt = now;
    if (this.lockedDir !== 0) {
      // Momentum tail in the locked direction: swallow (but it
      // refreshed lastAt above, however tiny). A deliberate
      // opposite accumulation unlocks early and pages back.
      if (Math.sign(deltaPx) !== this.lockedDir) {
        this.reverseAcc += deltaPx;
        if (Math.abs(this.reverseAcc) >= this.reverseThreshold) {
          const dir = Math.sign(this.reverseAcc) as -1 | 1;
          this.lockedDir = dir;
          this.pagedAt = now;
          this.reverseAcc = 0;
          this.acc = 0;
          return dir;
        }
      } else {
        this.reverseAcc = 0;
        // Rapid intentional mouse notch inside the lock window:
        // page again instead of swallowing it as momentum.
        if (isNotch) {
          this.pagedAt = now;
          this.acc = 0;
          return this.lockedDir as -1 | 1;
        }
      }
      return 0;
    }
    // Sign change before threshold restarts accumulation.
    if (this.acc !== 0 && Math.sign(deltaPx) !== Math.sign(this.acc)) {
      this.acc = 0;
    }
    this.acc += deltaPx;
    if (Math.abs(this.acc) >= this.threshold) {
      const dir = Math.sign(this.acc) as -1 | 1;
      this.lockedDir = dir;
      this.pagedAt = now;
      this.acc = 0;
      this.reverseAcc = 0;
      return dir;
    }
    return 0;
  }
}

/** Cheap text signal for classification signatures: length +
 *  FNV-1a hash. Post text is at most a few KB, so hashing it
 *  whole is far cheaper than the subtree queries the signature
 *  already pays; sampling would miss in-place edits. */
export function textSignal(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

// Class tokens that can change a media frame's shape/verdict
// when X recycles a virtual-list shell by class alone (aspect,
// overflow, sizing, flex/grid, positioning, display). State
// churn (hover/focus/playing/colour) is deliberately absent,
// and so is r-*: React Native Web atomic classes (colour,
// hover, opacity…) all carry that prefix, so including it
// would pass nearly every class mutation on X through the
// gate (Gemini verify, 2026-12-21).
const SHAPE_CLASS_RE =
  /^(?:[a-z-]+:)?(?:aspect-.+|overflow.*|w-.+|h-.+|max-w-.+|max-h-.+|min-w-.+|min-h-.+|basis-.+|grow.*|shrink.*|flex.*|grid.*|col-.+|row-.+|order-.+|absolute|relative|fixed|sticky|static|inset-.+|top-.+|left-.+|right-.+|bottom-.+|block|inline.*|hidden|object-.+|snap-.+)$/;

/** Did a class attribute change alter any non-omx shape token?
 *  Our own tagging writes only omx-* tokens, so those changes
 *  never requeue classification (no self-trigger loop). */
export function shapeClassChanged(
  oldValue: string | null,
  newValue: string | null,
): boolean {
  const before = new Set((oldValue || '').split(/\s+/).filter(Boolean));
  const after = new Set((newValue || '').split(/\s+/).filter(Boolean));
  for (const token of before) {
    if (!after.has(token) && !token.startsWith('omx-') && SHAPE_CLASS_RE.test(token)) {
      return true;
    }
  }
  for (const token of after) {
    if (!before.has(token) && !token.startsWith('omx-') && SHAPE_CLASS_RE.test(token)) {
      return true;
    }
  }
  return false;
}
