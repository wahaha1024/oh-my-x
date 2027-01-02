import type {
  AppearanceSettings,
  EyeCareMode,
  FontFamily,
  LayoutSettings,
  ReadingSettings,
  ThemeMode,
} from './types';
import { getSettings, onSettingsChange } from './config';

export const ROOT_ID = 'omx-root';
// Body-level layer above the tweet popup (…3003) and lightbox
// (…3004) for toasts and the inline overflow menu. They cannot
// live in #omx-root: root is position:fixed with z-index …3000,
// so it forms a stacking context and no child z-index can ever
// rise above the popup/lightbox (toasts fired from popup actions
// were hidden behind the modal). The panel/badge stay in root,
// below the popup, exactly as before.
export const TOP_ID = 'omx-top';
const STYLE_ID = 'omx-style';
const LAYOUT_STYLE_ID = 'omx-layout-style';

/**
 * Design tokens.
 *
 * Direction: a compact instrument panel, not a marketing card stack.
 * Hierarchy comes from hairline rules, weight, and one amber signal color —
 * no soft shadows, no gradient washes, no rounded-card kit.
 */
const BASE_CSS = `
#${ROOT_ID}, #${TOP_ID} {
  --omx-bg: #131417;
  --omx-surface: #1a1c21;
  --omx-surface-2: #21242b;
  --omx-line: #2b2e36;
  --omx-line-strong: #3a3e48;
  --omx-text: #e8e9ec;
  --omx-muted: #9aa0ab;
  --omx-faint: #7d838f;
  --omx-accent: #f0a04b;
  --omx-accent-ink: #1a1206;
  --omx-ok: #56b980;
  --omx-warn: #d8a03d;
  --omx-danger: #e5645c;
  --omx-radius: 4px;
  /* Liquid glass material (html-styles/liquid-glass.md): frosted
     pane = translucent tint + backdrop blur/saturate + 1px rim +
     top inner highlight + large radius + soft diffuse shadow.
     Tint is strong (~0.9) because panel text must stay readable
     over a busy timeline. */
  --omx-glass-bg: rgba(19, 20, 23, .9);
  --omx-glass-bg-soft: rgba(33, 36, 43, .72);
  --omx-glass-btn: rgba(255, 255, 255, .12);
  --omx-glass-border: rgba(255, 255, 255, .2);
  --omx-glass-highlight: inset 0 1px 0 rgba(255, 255, 255, .12);
  --omx-glass-blur: blur(10.25px) saturate(1.5);
  --omx-glass-shadow: 0 12px 40px rgba(0, 0, 0, .6);
  --omx-glass-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --omx-font: ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --omx-mono: ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace;
  font-family: var(--omx-font);
  font-size: 13px;
  line-height: 1.5;
  color: var(--omx-text);
  -webkit-font-smoothing: antialiased;
}

#${ROOT_ID} {
  position: fixed;
  z-index: 2147483000;
  right: calc(var(--omx-right-width, 0px) + 12px);
  /* Above X's messages/Grok floating buttons (bottom ~24/92,
     56px tall): 150px touched the Grok button. Overlay sets
     the default inline (bottom:150px), so the attribute rule
     below lifts only the un-dragged default; a dragged badge
     (inline left/top, no bottom) is untouched. */
  bottom: 208px;
}
#${ROOT_ID}[style*="bottom: 150px"] { bottom: 208px !important; }

/* Toast/menu layer: full-viewport but click-through; only its
   children (the menu) take pointer events. Sits above the popup
   (…3003) and lightbox (…3004). */
#${TOP_ID} {
  position: fixed;
  inset: 0;
  z-index: 2147483006;
  pointer-events: none;
}
#${TOP_ID} > * { pointer-events: auto; }

#${ROOT_ID}[data-theme="light"], #${TOP_ID}[data-theme="light"] {
  --omx-bg: #f5f5f5;
  --omx-surface: #ffffff;
  --omx-surface-2: #f0f0f0;
  --omx-line: #e3e3e3;
  --omx-line-strong: #cfcfcf;
  --omx-text: #1b1b19;
  --omx-muted: #66665f;
  --omx-faint: #6f6f68;
  --omx-accent: #b45309;
  --omx-accent-ink: #fff7ed;
  --omx-ok: #2f7d52;
  --omx-warn: #9a6b12;
  --omx-danger: #b3362f;
  /* .92 let ~8% of black timeline text ghost through the panel
     (live 2026-12-14); .99 + stronger blur keeps the glass hint
     without readable bleed-through. Dark theme keeps its tint. */
  --omx-glass-bg: rgba(255, 255, 255, .99);
  --omx-glass-bg-soft: rgba(255, 255, 255, .92);
  /* saturate(1.5) amplified green timeline content through the
     light glass (read as a green tint with eye-care off). */
  --omx-glass-blur: blur(16px) saturate(1.1);
  --omx-glass-btn: rgba(255, 255, 255, .25);
  --omx-glass-border: rgba(0, 0, 0, .15);
  --omx-glass-highlight: inset 0 1px 0 rgba(255, 255, 255, .65);
  --omx-glass-shadow: 0 8px 32px rgba(0, 0, 0, .16);
}

#${ROOT_ID} *, #${TOP_ID} * { box-sizing: border-box; }

.omx-badge {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  /* No backdrop-filter on the always-visible badge: it sits
     fixed over the scrolling timeline and forced a blur
     repaint of its backdrop every scroll frame. */
  background: var(--omx-glass-bg);
  color: var(--omx-accent);
  border: 1px solid var(--omx-glass-border);
  border-radius: 50%;
  font-family: var(--omx-mono);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.02em;
  cursor: grab;
  user-select: none;
  touch-action: none;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  opacity: .85;
  transition: opacity .22s var(--omx-glass-ease), border-color .22s var(--omx-glass-ease), transform .22s var(--omx-glass-ease);
}
.omx-badge:hover,
.omx-badge:focus-visible,
.omx-badge.omx-dragging {
  opacity: 1;
  border-color: var(--omx-accent);
  transform: scale(1.02);
}
.omx-badge.omx-dragging { cursor: grabbing; transform: none; }
.omx-badge:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 2px; }

.omx-panel {
  position: absolute;
  bottom: 56px;
  width: 392px;
  max-height: min(74vh, 720px);
  display: flex;
  flex-direction: column;
  background: var(--omx-glass-bg);
  -webkit-backdrop-filter: var(--omx-glass-blur);
  backdrop-filter: var(--omx-glass-blur);
  border: 1px solid var(--omx-glass-border);
  border-radius: 24px;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  overflow: hidden;
  animation: omx-glass-in .28s var(--omx-glass-ease);
}
.omx-panel[data-side="right"] { right: 0; left: auto; }
.omx-panel[data-side="left"] { left: 0; right: auto; }
.omx-panel[data-vert="up"] { bottom: 56px; top: auto; }
.omx-panel[data-vert="down"] { top: 56px; bottom: auto; }
.omx-panel[hidden] { display: none; }
@keyframes omx-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes omx-glass-in { from { opacity: 0; transform: scale(.92) translateY(8px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .omx-panel { animation: none; } }

.omx-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px 10px;
  border-bottom: 1px solid var(--omx-line);
  background: transparent;
}
.omx-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--omx-muted);
}
.omx-version { font-family: var(--omx-mono); font-size: 11px; color: var(--omx-faint); }
.omx-spacer { flex: 1; }

.omx-tabs { display: flex; gap: 4px; padding: 8px 12px 2px; background: transparent; }
.omx-tab {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--omx-muted);
  font: inherit;
  font-size: 12px;
  padding: 5px 12px;
  cursor: pointer;
  border-radius: 9999px;
  transition: background .22s var(--omx-glass-ease), color .22s var(--omx-glass-ease), transform .22s var(--omx-glass-ease);
}
.omx-tab[aria-selected="true"] {
  color: var(--omx-text);
  background: var(--omx-glass-btn);
  border-color: var(--omx-glass-border);
  box-shadow: var(--omx-glass-highlight);
}
.omx-tab:hover { color: var(--omx-text); transform: scale(1.02); }

.omx-body { overflow: auto; padding: 10px 12px 14px; }
.omx-body::-webkit-scrollbar { width: 8px; }
.omx-body::-webkit-scrollbar-thumb { background: var(--omx-line-strong); border-radius: 4px; }

.omx-toolbar { display: flex; gap: 6px; margin-bottom: 8px; }
.omx-input, .omx-select, .omx-textarea {
  width: 100%;
  background: var(--omx-glass-btn);
  color: var(--omx-text);
  border: 1px solid var(--omx-glass-border);
  border-radius: 12px;
  font: inherit;
  font-size: 12px;
  padding: 6px 8px;
}
.omx-input:focus, .omx-select:focus, .omx-textarea:focus {
  outline: none;
  border-color: var(--omx-accent);
}
.omx-textarea { min-height: 64px; resize: vertical; font-family: var(--omx-mono); font-size: 11px; }

.omx-btn {
  appearance: none;
  border: 1px solid var(--omx-glass-border);
  background: var(--omx-glass-btn);
  box-shadow: var(--omx-glass-highlight);
  color: var(--omx-text);
  font: inherit;
  font-size: 12px;
  padding: 5px 12px;
  border-radius: 9999px;
  cursor: pointer;
  white-space: nowrap;
  transition: transform .22s var(--omx-glass-ease), border-color .22s var(--omx-glass-ease), background .22s var(--omx-glass-ease);
}
.omx-btn:hover { border-color: var(--omx-accent); transform: scale(1.02); }
.omx-btn:active { transform: scale(.98); }
.omx-btn:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 1px; }
.omx-btn[data-variant="accent"] { background: var(--omx-accent); color: var(--omx-accent-ink); border-color: var(--omx-accent); }
.omx-btn[data-variant="danger"] { color: var(--omx-danger); border-color: var(--omx-line-strong); }
.omx-btn[data-variant="ghost"] { background: transparent; border-color: transparent; color: var(--omx-muted); }
.omx-btn[data-variant="ghost"]:hover { color: var(--omx-text); }

.omx-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.omx-chip {
  appearance: none;
  border: 1px solid var(--omx-glass-border);
  background: var(--omx-glass-btn);
  color: var(--omx-muted);
  font: inherit;
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 9999px;
  transition: transform .22s var(--omx-glass-ease), color .22s var(--omx-glass-ease);
  cursor: pointer;
}
.omx-chip[aria-pressed="true"] { color: var(--omx-accent-ink); background: var(--omx-accent); border-color: var(--omx-accent); }

.omx-list { display: flex; flex-direction: column; }
.omx-item {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  padding: 9px 0;
  border-bottom: 1px solid var(--omx-line);
}
.omx-item:last-child { border-bottom: 0; }
.omx-item-main { min-width: 0; }
.omx-item-head { display: flex; align-items: baseline; gap: 6px; }
.omx-author { font-weight: 600; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.omx-handle { color: var(--omx-faint); font-size: 11px; }
.omx-time { margin-left: auto; color: var(--omx-faint); font-size: 11px; font-family: var(--omx-mono); white-space: nowrap; }
.omx-text {
  margin: 3px 0 0;
  color: var(--omx-muted);
  font-size: 12px;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.omx-note { margin-top: 4px; color: var(--omx-accent); font-size: 11px; }
.omx-mark { background: rgba(240, 160, 75, .35); color: inherit; border-radius: 2px; padding: 0 1px; }

.omx-backtop {
  position: fixed;
  right: 12px;
  /* Sit in the same right-edge stack as X's Grok/messages buttons
     with a clear gap above them instead of overlapping: Grok
     occupies bottom 92-148, the badge starts at 208, so 156-196
     clears both (96-136 sat inside Grok, audit B4). */
  bottom: 156px;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--omx-glass-border);
  /* No backdrop-filter on the always-visible badge: it sits
     fixed over the scrolling timeline and forced a blur
     repaint of its backdrop every scroll frame. */
  background: var(--omx-glass-bg);
  color: var(--omx-accent);
  font-size: 18px;
  cursor: pointer;
  opacity: .85;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  z-index: 2147482999;
  transition: opacity .15s ease;
}
.omx-backtop:hover { opacity: 1; }

.omx-lightbox {
  position: fixed;
  inset: 0;
  z-index: 2147483004;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: rgba(0, 0, 0, .92);
  cursor: grab;
  /* Pointer gestures are ours (pan / swipe-page): without
     touch-action:none the browser claims touch drags as page
     scroll/zoom and fires pointercancel mid-gesture. */
  touch-action: none;
  overscroll-behavior: contain;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.omx-lightbox[hidden] { display: none; }
.omx-lightbox:focus { outline: none; }
.omx-lb-img {
  max-width: 92vw;
  max-height: 92vh;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: none;
  transition: transform .08s linear;
}
.omx-lb-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, .14);
  color: #fff;
  font-size: 28px;
  line-height: 1;
  cursor: pointer;
  z-index: 1;
}
.omx-lb-nav:hover { background: rgba(255, 255, 255, .28); }
.omx-lb-nav:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.omx-lb-nav[hidden] { display: none; }
.omx-lb-prev { left: 18px; }
.omx-lb-next { right: 18px; }
.omx-lb-close {
  position: absolute;
  top: 16px;
  right: 18px;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, .14);
  color: #fff;
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
  z-index: 1;
}
.omx-lb-close:hover { background: rgba(255, 255, 255, .28); }
.omx-lb-close:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.omx-lb-counter {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 13px;
  color: rgba(255, 255, 255, .85);
  font-family: var(--omx-font);
  pointer-events: none;
}
.omx-lb-counter[hidden] { display: none; }
.omx-lb-hint {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 12px;
  color: rgba(255, 255, 255, .7);
  font-family: var(--omx-font);
  pointer-events: none;
}

/* Tweet popup (click a tweet to view it in place, no navigation). The
   modal background is set from the page at open time so the cloned
   tweet keeps X's own theme colours. Stacking: panel (root …3000) < popup …3003 < lightbox
   …3004 < inline menu …3005 < toast …3006 (menu/toast in the
   body-level #omx-top layer), so photos inside the popup still
   open the lightbox above it and action toasts stay visible.
   Glass look (from the Liquid Glass UI library, CSS-only tier):
   tint 0.6 + blur 10.25px + saturate 1.5, 38px radius, backdrop
   dim 0.3, spring-like rise. No JS engine, no dependency. */
.omx-tweet-popup {
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  z-index: 2147483003;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, .3);
  padding: 24px;
}
.omx-tweet-popup[hidden] { display: none; }
.omx-tp-modal {
  /* border-box + clip: width/padding/border arithmetic and any
     over-wide clone descendant must never give the modal (or the
     body below) a horizontal scrollbar (P2). clip, not hidden,
     so no extra scroll container is created. */
  box-sizing: border-box;
  min-width: 0;
  width: 66.7vw;
  max-width: 92vw;
  /* Height follows content up to 75vh: a fixed 75vh left a huge
     dead blank under short posts / while comments load. */
  height: auto;
  max-height: 75vh;
  display: flex;
  flex-direction: column;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid rgba(128, 128, 128, .4);
  border-radius: 38px;
  overflow-y: hidden;
  overflow-x: clip;
  box-shadow: 0 16px 48px rgba(0, 0, 0, .45);
  font-family: var(--omx-font);
  backdrop-filter: blur(18px) saturate(1.2);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
}
@keyframes omx-tp-rise {
  from { transform: scale(.92); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.omx-tweet-popup:not([hidden]) .omx-tp-modal {
  animation: omx-tp-rise .45s cubic-bezier(.2, .9, .3, 1.15);
}
@media (prefers-reduced-motion: reduce) {
  .omx-tweet-popup:not([hidden]) .omx-tp-modal { animation: none; }
}
.omx-tp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(128, 128, 128, .35);
  flex: none;
}
.omx-tp-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.omx-tp-close {
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: .75;
  font-size: 22px;
  line-height: 1;
  min-width: 36px;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 9999px;
  cursor: pointer;
  flex: none;
}
.omx-tp-close:hover { opacity: 1; background: rgba(127, 127, 127, .16); }
.omx-tp-body {
  box-sizing: border-box;
  /* overflow-x:clip computes to hidden beside overflow-y:auto —
     either way the body scrolls vertically only; a wide clone
     descendant (100%+padding, long unbroken row) is clipped
     instead of growing a horizontal scrollbar (P2). Carousels
     keep their own inner overflow-x:auto scroller. */
  overflow-x: clip;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
  min-width: 0;
  max-width: 100%;
  padding-bottom: 8px;
}
/* The cloned post must size to its content: X's article carries
   height:100% of its virtual-list cell, and in the popup that
   resolves against the body height, stretching the thread
   connector and pushing the action bar + comments below the fold
   behind a blank slab (live 2026-12-13). */
.omx-tp-body > [role="article"],
.omx-tp-body > article,
.omx-tp-body > [role="article"] > article {
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  /* The clone itself clips horizontally (P2); inner carousel
     scrollers are descendants and keep paging. */
  overflow-x: clip;
  height: auto !important;
  min-height: 0 !important;
}
/* Clone controls are rewired in tweetPopup.ts (forwarded to the
   original post, or degraded with data-omx-dead). Wired controls
   keep a pointer cursor; degraded ones must not look clickable.
   Our own copy/download buttons are re-injected into the clone
   with live handlers, but the overflow button's menu would render
   under the popup overlay, so it is hidden in the clone. */
.omx-tp-body [role="group"] button,
.omx-tp-body [data-omx-wired] { cursor: pointer; }
.omx-tp-body [data-omx-dead] {
  cursor: default !important;
  opacity: .55;
}
.omx-tp-body [data-omx-dead] * { cursor: default !important; }
.omx-tp-body [data-omx-more] { display: none !important; }
.omx-tweet-popup :focus-visible {
  outline: 2px solid #1d9bf0;
  outline-offset: 2px;
}
/* Quote-box shrink (0.9.47): mediaFrames tags a wide-quote
   card whose media height-capped narrower than the box
   (double-vertical multi left-aligned, large blank inside the
   bordered box on the right) with the capped media width,
   floored for readable quoted text/author. The box shrinks to
   it, left-aligned like the media; min(100%, ...) keeps a
   narrower column/popup authoritative. In BASE (not layout)
   CSS so the popup clone — whose caps are base rules — shrinks
   even with layout off; timeline tags only land while the
   layout caps that create the blank are active. */
.omx-quote-box-capped {
  /* The var is the whole box (media + card padding/border);
     pin border-box so a content-box card does not add its
     chrome on top of the measured target. */
  box-sizing: border-box !important;
  width: min(100%, var(--omx-quote-box-w, 100%)) !important;
  max-width: min(100%, var(--omx-quote-box-w, 100%)) !important;
  min-width: 0 !important;
}
/* Quoted text wraps inside the shrunk box; a long URL/handle
   must not overflow the border. */
.omx-quote-box-capped div[dir="auto"],
.omx-quote-box-capped .text-body {
  overflow-wrap: anywhere !important;
  /* Narrow shrunk box + native line-clamp truncated quoted
     text with no show-more; wrap fully instead. Media fills
     the box width so no blank strip remains beside it. */
  max-height: none !important;
  -webkit-line-clamp: unset !important;
  line-clamp: unset !important;
}
.omx-quote-box-capped .omx-media-frame.omx-multi-photo,
.omx-quote-box-capped .omx-media-shell.omx-multi-photo {
  margin-inline: auto !important;
}
/* Popup media caps (live 2026-12-15): clone frames are sized for
   the widened timeline column; at 66.7vw they upscale past natural
   size and fill the first screen. Cap width at natural/680px and
   height at 52vh; nested frames fill the capped outer frame.
   Aspect-synced (v0.9.40): width is also capped at 52vh * ratio
   and height derives from aspect-ratio, so the clone is never the
   fixed 680x52vh box a portrait video letterboxed inside (fill
   0.354, phaseAB). Ratio unknown: the 999 fallback leaves the
   previous caps standing and no aspect-ratio applies. */
.omx-tweet-popup .omx-tp-body .omx-media-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell {
  /* Definite vw-based width (never %): tall frames sit in
     shrink-to-fit wrappers where % width collapses to 0. */
  width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-height: 52vh !important;
  margin-inline: auto !important;
}
.omx-tweet-popup .omx-tp-body .omx-ratio-frame {
  aspect-ratio: var(--omx-frame-ratio-num) / 1 !important;
  height: auto !important;
  /* New-DOM frame is its own spacer (h-0 + inline padding-bottom
     %): the % resolves against the containing column, not the
     capped frame width, and max-height caps only the content
     box — padding adds beyond it (294x1198 frame, 366px images,
     phaseAW). Neutralise it; aspect-ratio above is the height. */
  padding-bottom: 0 !important;
}
/* Quote-card media in the clone keeps its native thumbnail box:
   the popup cap above (680px/52vh) ballooned it when layout
   tuning was off, because the quote/thumb protection rules live
   in the layout stylesheet, which is not injected then (audit
   B3). Same rules as the layout ones, popup-scoped in BASE so
   they hold either way; specificity beats the cap/spacer rules. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame:not(.omx-multi-photo),
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-quote-frame:not(.omx-multi-photo):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: 100% !important;
  max-width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  aspect-ratio: auto !important;
  padding-bottom: 0 !important;
  margin-inline: 0 !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame:not(.omx-multi-photo)[style*="--omx-thumb-w"],
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame:not(.omx-multi-photo)[style*="--omx-thumb-w"]:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: var(--omx-thumb-w) !important;
  max-width: var(--omx-thumb-w) !important;
  height: auto !important;
  max-height: var(--omx-thumb-w) !important;
  aspect-ratio: 1 / 1 !important;
  flex: none !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame .omx-video-poster,
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame video {
  object-fit: cover !important;
}
/* Inner chain fills the synced frame (a native aspect shell
   shorter than the frame would leave the video/controls in a
   sub-box with blank below); nested frames/shells fill the outer
   frame instead of re-deriving their own box inside it. */
.omx-tweet-popup .omx-tp-body .omx-ratio-frame .omx-media-cap,
.omx-tweet-popup .omx-tp-body .omx-ratio-frame .omx-media-shell {
  height: 100% !important;
  max-height: 100% !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-media-frame,
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-shell,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-media-shell {
  width: 100% !important;
  max-width: 100% !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-ratio-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-ratio-frame {
  height: 100% !important;
  max-height: 100% !important;
  aspect-ratio: auto !important;
}
/* Multi-photo carousel frame: cap by viewport, not by one photo's
   natural width (the shared frame would shrink to the smallest /
   last photo and squeeze the snap track); the container ratio
   still caps width so height stays synced instead of letterboxing
   the track at 52vh. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo {
  width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
}
/* A multi shell/frame nested inside the capped outer frame fills
   it; the viewport cap above is for the outermost box only. */
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-frame.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-shell.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-media-frame.omx-multi-photo {
  width: 100% !important;
  max-width: 100% !important;
}
/* A potential scroll container is never overflow:hidden, in the
   popup clone either: whichever ancestor X made the snap
   scroller (frame, shell or inner track) keeps paging. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-scroll-x {
  overflow-x: auto !important;
  overflow-y: hidden !important;
  scrollbar-width: none;
}
/* Old-DOM spacer frame in the clone: the timeline spacer
   selector outranks the popup frame rule above, so restate the
   popup cap at higher specificity (multi variant included). */
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  margin-inline: auto !important;
}
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
}
/* Shrink-to-content carousel in the clone (round 3): classify
   measured the clone's own slide extent (--omx-frame-fit-w) at
   popup geometry, so the frame hugs the slides instead of the
   680px cap leaving white space (and dead arrows) beside them.
   A ratio fit frame keeps its measured height: deriving height
   from the narrower width would scale every slide down. Placed
   after the nested-fill and spacer rules it must outrank. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo.omx-fit-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo.omx-fit-frame,
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: min(var(--omx-frame-fit-w, 680px), 64vw, 680px) !important;
  max-width: min(var(--omx-frame-fit-w, 680px), 64vw, 680px) !important;
  margin-inline: auto !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo.omx-fit-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo.omx-fit-frame {
  aspect-ratio: auto !important;
  height: min(var(--omx-frame-fit-h, 52vh), 52vh) !important;
  /* Own-spacer padding would add past the pinned height. */
  padding-bottom: 0 !important;
}
/* Dead carousel arrows (round 3): classify tags prev/next
   .omx-arrow-hidden when every slide is already visible
   (nothing to page to) and restores them when the carousel can
   scroll. Global, not layout-gated: a dead arrow in white space
   is wrong with layout tuning off too, and the popup clone
   shares the tag. */
.omx-arrow-hidden { display: none !important; }
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/amplify_video_thumb/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/tweet_video_thumb/"],
.omx-tweet-popup .omx-tp-body video {
  max-width: 100% !important;
  max-height: 52vh !important;
  object-fit: contain !important;
}
/* Cloned X video overlays (poster, play badge, gradient) cover the
   video and its native controls; make them click-through. Only
   inside a real media frame: a frame mis-tagged onto the whole
   post (holds the action bar) must not disable text/links/buttons,
   and a sibling post photo sharing the frame stays clickable.
   prepareCloneMedia's inline pass covers the narrowed branch. */
.omx-tweet-popup .omx-tp-body .omx-media-frame:has(video):not(:has(.x-engagement-button)) :not(video):not(img[src*="pbs.twimg.com/media/"]):not(img[src*="pbs.twimg.com/card_img/"]),
.omx-tp-body .omx-media-shell:has(video):not(:has(.x-engagement-button)) :not(video):not(img[src*="pbs.twimg.com/media/"]):not(img[src*="pbs.twimg.com/card_img/"]) {
  pointer-events: none !important;
}
.omx-tp-body video { pointer-events: auto !important; }
/* Old-DOM photo paint is a background div (img opacity 0) with
   cover; contain so the capped frame shows the whole photo. */
.omx-tp-body [data-testid="tweetPhoto"] div[style*="background-image"] {
  background-size: contain !important;
  background-repeat: no-repeat !important;
  background-position: center !important;
}
/* Popup clone ancestor sync (phaseAC round 2): the portrait clone
   frame was 238x424 inside a 285x134 overflow-hidden player
   ancestor that never got tagged, so only a strip showed.
   prepareCloneMedia tags media-only ancestors above the frame as
   shells (width/aspect rules above then size them with the
   frame); these rules make every player layer inside the synced
   frame fill it, keep a non-multi shell above the frame from
   clipping it, and cover-fill multi/cover cells like native. */
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="videoComponent"],
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="videoPlayer"],
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="tweetPhoto"],
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="placementTracking"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="videoComponent"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="videoPlayer"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="tweetPhoto"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="placementTracking"] {
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-shell:has(> .omx-media-frame, > .omx-media-shell):not(.omx-multi-photo) {
  overflow: visible !important;
}
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body .omx-quote-frame img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body .omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo video,
.omx-tweet-popup .omx-tp-body .omx-cover-frame video,
.omx-tweet-popup .omx-tp-body .omx-multi-photo .omx-video-poster,
.omx-tweet-popup .omx-tp-body .omx-cover-frame .omx-video-poster,
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/amplify_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/tweet_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-cover-frame img[src*="pbs.twimg.com/amplify_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-cover-frame img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-cover-frame img[src*="pbs.twimg.com/tweet_video_thumb/"] {
  object-fit: cover !important;
}
.omx-tp-body .omx-multi-photo [data-testid="tweetPhoto"]:has(video) div[style*="background-image"],
.omx-tp-body .omx-cover-frame [data-testid="tweetPhoto"]:has(video) div[style*="background-image"] {
  background-size: cover !important;
}
.omx-tp-comment[data-depth] { border-left: 2px solid rgba(128, 128, 128, .35); }
.omx-tp-body [data-omx-quote-url],
.omx-tp-body [data-omx-article-url] { cursor: pointer; }
/* Comments (API, v0.9.11): replies fetched via TweetDetail and
   rendered by the script — no iframe, X refuses to be framed. */
.omx-tp-comments { border-top: 1px solid rgba(128, 128, 128, .35); flex: none; }
.omx-tp-comments-title {
  padding: 10px 14px 6px;
  font-size: 13px;
  font-weight: 700;
}
.omx-tp-comments-list { display: flex; flex-direction: column; }
.omx-tp-comments-note {
  padding: 10px 14px;
  font-size: 13px;
  opacity: .7;
}
.omx-tp-comment {
  display: flex;
  gap: 10px;
  padding: 10px 14px;
  border-top: 1px solid rgba(128, 128, 128, .18);
  color: inherit;
  text-decoration: none;
  cursor: pointer;
}
.omx-tp-comment:hover { background: rgba(128, 128, 128, .08); }
.omx-tp-comment-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  flex: none;
  object-fit: cover;
}
.omx-tp-comment-main { flex: 1; min-width: 0; }
.omx-tp-comment-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
}
.omx-tp-comment-name {
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.omx-tp-comment-handle,
.omx-tp-comment-time {
  opacity: .6;
  white-space: nowrap;
  flex: none;
}
.omx-tp-comment-text {
  margin-top: 2px;
  font-size: 14px;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.omx-tp-comment-translate {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin-top: 4px;
  font-size: 12px;
  opacity: .75;
}
.omx-tp-comment-translate-toggle {
  padding: 0;
  border: 0;
  background: none;
  color: #1d9bf0;
  font: inherit;
  cursor: pointer;
}
.omx-tp-comment-translate-toggle:hover { text-decoration: underline; }
.omx-tp-comment-meta {
  display: flex;
  gap: 14px;
  margin-top: 6px;
  font-size: 12px;
  opacity: .6;
}
.omx-tp-comments-more {
  /* border-box: width:100% + 14px padding overflowed the body
     by 28px under content-box and fed the horizontal scrollbar. */
  box-sizing: border-box;
  display: block;
  width: 100%;
  max-width: 100%;
  padding: 10px 14px;
  border: 0;
  border-top: 1px solid rgba(128, 128, 128, .18);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.omx-tp-comments-more:hover { background: rgba(128, 128, 128, .08); }
/* display:block above outranks the UA [hidden] rule, so the
   comments retry button (hidden when there is nothing to retry)
   stayed visible (P1). */
.omx-tp-comments-more[hidden] { display: none; }
.omx-tp-comments-more:disabled { opacity: .5; cursor: default; }
.omx-tp-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-end;
  padding: 10px 14px;
  border-top: 1px solid rgba(128, 128, 128, .35);
  flex: none;
  /* Solid bar (inherits the modal tint set inline at open via
     --omx-tp-bg): the translucent bar let image captions bleed
     through and read as covering the photo (live 2026-12-14). */
  background: var(--omx-tp-bg, var(--omx-surface));
}
.omx-tp-open {
  appearance: none;
  border: 0;
  border-radius: 999px;
  padding: 7px 16px;
  background: #1d9bf0;
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  font-family: var(--omx-font);
}
.omx-tp-open:hover { background: #1a8cd8; }
.omx-tp-open[data-variant="ghost"] {
  background: transparent;
  color: inherit;
  border: 1px solid rgba(128, 128, 128, .4);
}
.omx-tp-open[data-variant="ghost"]:hover { background: rgba(128, 128, 128, .12); }
.omx-item-actions { display: flex; flex-wrap: wrap; gap: 2px; align-content: flex-start; justify-content: flex-end; max-width: 76px; }
.omx-icon-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-faint);
  font-size: 13px;
  line-height: 1;
  padding: 3px;
  cursor: pointer;
}
.omx-icon-btn:hover { color: var(--omx-accent); }
.omx-icon-btn[data-active="true"] { color: var(--omx-accent); }

.omx-empty { color: var(--omx-faint); font-size: 12px; padding: 28px 8px; text-align: center; }
.omx-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 44px 24px 36px;
  text-align: center;
  color: var(--omx-faint);
}
.omx-empty-state svg { width: 36px; height: 36px; opacity: .55; margin-bottom: 4px; }
.omx-empty-title { font-size: 13px; font-weight: 600; color: var(--omx-muted); }
.omx-empty-desc { font-size: 12px; line-height: 1.6; max-width: 260px; }

.omx-section { margin-bottom: 14px; }
.omx-section-title {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .07em;
  text-transform: uppercase;
  color: var(--omx-faint);
  padding-bottom: 5px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--omx-line);
}
.omx-row { display: flex; align-items: center; gap: 8px; padding: 5px 0; }
.omx-row-label { flex: 1; font-size: 12px; color: var(--omx-text); }
.omx-row-hint { font-size: 11px; color: var(--omx-faint); }

.omx-switch { position: relative; width: 34px; height: 18px; flex: none; }
.omx-switch input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.omx-switch span {
  position: absolute; inset: 0;
  background: var(--omx-surface-2);
  border: 1px solid var(--omx-line-strong);
  border-radius: 999px;
  transition: background .14s ease, border-color .14s ease;
  pointer-events: none;
}
.omx-switch span::after {
  content: "";
  position: absolute; top: 2px; left: 2px;
  width: 12px; height: 12px;
  border-radius: 50%;
  background: var(--omx-muted);
  transition: transform .14s ease, background .14s ease;
}
.omx-switch input:checked + span { background: var(--omx-accent); border-color: var(--omx-accent); }
.omx-switch input:checked + span::after { transform: translateX(16px); background: var(--omx-accent-ink); }
.omx-switch input:focus-visible + span { outline: 2px solid var(--omx-accent); outline-offset: 2px; }

.omx-range { width: 120px; accent-color: var(--omx-accent); }
.omx-range-value { font-family: var(--omx-mono); font-size: 11px; color: var(--omx-muted); min-width: 42px; text-align: right; }
/* Disabled sliders were nearly invisible at .4 over the light
   glass (visual audit 2026-12-14); .55 keeps the track/thumb and
   value readable while still reading as disabled. */
.omx-range:disabled { opacity: .55; }
.omx-row:has(.omx-range:disabled) .omx-range-value { color: var(--omx-text); opacity: .65; }
/* Typeable number next to a range slider (image scale): narrow, mono,
   right-aligned so an exact percentage can be typed in. */
.omx-number { width: 58px; flex: none; background: var(--omx-surface); color: var(--omx-text); border: 1px solid var(--omx-line); border-radius: var(--omx-radius); font-family: var(--omx-mono); font-size: 11px; padding: 4px 6px; text-align: right; }
.omx-number:focus { outline: none; border-color: var(--omx-accent); }

.omx-layout-editor { margin: 6px 0 12px; }
.omx-layout-editor-hint { font-size: 11px; color: var(--omx-faint); margin-bottom: 6px; }
.omx-stage {
  display: flex;
  height: 104px;
  border: 1px solid var(--omx-glass-border);
  border-radius: 16px;
  overflow: hidden;
  background: var(--omx-glass-btn);
  box-shadow: var(--omx-glass-highlight);
  user-select: none;
  touch-action: none;
}
.omx-lane {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  overflow: hidden;
  background: var(--omx-surface-2);
  color: var(--omx-muted);
}
.omx-lane[data-lane="center"] { background: var(--omx-surface); }
.omx-lane-name { font-weight: 700; letter-spacing: .04em; color: var(--omx-text); font-size: 11px; }
.omx-lane-val { font-family: var(--omx-mono); font-size: 10px; color: var(--omx-faint); }
/* Manual width entry: click the number, type %, Enter/blur to apply. */
.omx-lane-numwrap { display: flex; align-items: baseline; gap: 1px; }
.omx-lane-pct { font-family: var(--omx-mono); font-size: 11px; color: var(--omx-faint); }
.omx-lane-num {
  width: 40px;
  padding: 1px 2px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--omx-text);
  font-family: var(--omx-mono);
  font-size: 11px;
  text-align: center;
}
.omx-lane-num:hover { border-color: var(--omx-line); }
.omx-lane-num:focus { outline: none; border-color: var(--omx-accent); background: var(--omx-surface); }
.omx-lane-num::-webkit-outer-spin-button, .omx-lane-num::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.omx-lane-num { -moz-appearance: textfield; appearance: textfield; }
.omx-layout-editor-foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.omx-layout-editor-foot .omx-btn { font-size: 11px; padding: 3px 8px; }
.omx-layout-editor-total { font-family: var(--omx-mono); font-size: 10px; color: var(--omx-faint); }
.omx-lane-hide {
  position: absolute; top: 4px; right: 4px;
  /* 26px hit area (was 18px, ~14px glyph): easy to tap, tooltip
     + aria-label carry the meaning. */
  width: 26px; height: 26px; padding: 0; line-height: 1;
  border: 1px solid var(--omx-line); background: var(--omx-surface); color: var(--omx-muted);
  border-radius: 6px; cursor: pointer; font-size: 14px;
}
.omx-lane-hide:hover { color: var(--omx-danger); border-color: var(--omx-danger); }
.omx-divider {
  /* 14px hit area (was 8px) so the divider is easy to grab; only the
     3px centre bar is visible. */
  width: 14px;
  flex: none;
  position: relative;
  cursor: col-resize;
  background: transparent;
  touch-action: none;
}
.omx-divider::before {
  content: "";
  position: absolute; top: 0; bottom: 0; left: 50%;
  width: 1px; transform: translateX(-50%);
  background: var(--omx-line);
}
.omx-divider::after {
  content: "";
  position: absolute; top: 50%; left: 50%;
  width: 3px; height: 30px; transform: translate(-50%, -50%);
  border-radius: 2px;
  background: var(--omx-line-strong);
  transition: background .12s ease;
}
.omx-divider:hover::after, .omx-divider.is-dragging::after, .omx-divider:focus-visible::after { background: var(--omx-accent); }
.omx-divider:hover::before, .omx-divider.is-dragging::before { background: var(--omx-accent); opacity: .45; }
.omx-divider:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: -2px; }
.omx-lane-gap {
  background: repeating-linear-gradient(45deg, transparent, transparent 5px, rgba(127,127,127,.14) 5px, rgba(127,127,127,.14) 10px);
  color: var(--omx-faint);
}
.omx-hidden-strip { flex: none; width: 6px; background: repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(127,127,127,.25) 3px, rgba(127,127,127,.25) 6px); }

.omx-toast {
  position: fixed;
  right: 18px;
  /* Above the badge (bottom:208px + 44px) and X's floating
     buttons, which the old bottom:74px overlapped. */
  bottom: 264px;
  max-width: min(420px, calc(100vw - 36px));
  background: var(--omx-glass-bg);
  -webkit-backdrop-filter: var(--omx-glass-blur);
  backdrop-filter: var(--omx-glass-blur);
  color: var(--omx-text);
  border: 1px solid var(--omx-glass-border);
  border-left: 3px solid var(--omx-accent);
  border-radius: 9999px;
  padding: 7px 14px;
  font-size: 12px;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  animation: omx-in .14s ease-out;
  /* In #omx-top (…3006): above popup …3003 and lightbox …3004.
     Toasts never take clicks. */
  z-index: 2147483006;
  pointer-events: none;
}

.omx-health {
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--omx-warn);
  background: rgba(216, 160, 61, .12);
  border-bottom: 1px solid var(--omx-line);
}

/* Filter placeholder bar: replaces a silently-hidden post. It
   lives INSIDE the virtual-list cell (v0.9.32 style fix): as a
   sibling it reserved no space in X's transformed cell layout,
   so the next post overlapped it. The cell keeps its place in
   the list, everything except the bar is hidden. */
/* NOT display:none: with the article display:none, X's virtual
   list unmounts it entirely (real X phaseAJ3: hidden cell held
   only the bar), so expanding could never show the post again.
   Collapse it out of flow but keep the node mounted/alive. */
.omx-cell-hidden > *:not(.omx-hidden-bar) {
  position: absolute !important;
  visibility: hidden !important;
  pointer-events: none !important;
  height: 0 !important;
  min-height: 0 !important;
  max-height: 0 !important;
  overflow: hidden !important;
}
.omx-cell-expanded { flex-direction: column !important; }
.omx-cell-expanded > [data-omx-clone] { width: 100% !important; flex: none !important; }
.omx-cell-expanded [data-omx-clone],
.omx-cell-expanded [data-omx-clone] > div,
.omx-cell-expanded [data-omx-clone] [data-testid="placementTracking"],
.omx-cell-expanded [data-omx-clone] article {
  height: auto !important;
  max-height: none !important;
}
.omx-hidden-bar {
  display: block;
  width: 100%;
  appearance: none;
  border: 0;
  border-bottom: 1px solid rgba(127, 127, 127, .2);
  background: rgba(127, 127, 127, .06);
  color: #71767b;
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  padding: 3px 16px;
  cursor: pointer;
}
.omx-hidden-bar:hover { color: var(--omx-accent, #1d9bf0); background: rgba(127, 127, 127, .12); }
/* Merged runs (v0.9.33): adjacent hidden cells share one group bar
   on the first cell; the other cells collapse to zero height so a
   stack of ads costs one bar, not five. */
.omx-hidden-bar.omx-bar-merged-away { display: none; }
.omx-cell-merged-away {
  height: 0 !important;
  min-height: 0 !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  border-top: 0 !important;
  border-bottom: 0 !important;
  overflow: hidden !important;
}
.omx-hidden-group-bar { font-weight: 600; }
.omx-hidden-group-bar[data-state="expanded"] {
  padding-top: 2px;
  padding-bottom: 2px;
  font-size: 11px;
  font-weight: 400;
  opacity: .75;
}

/* Health warning dot on the floating badge. */
.omx-badge { position: relative; }
.omx-badge.omx-badge-warn::after {
  content: '';
  position: absolute;
  top: 2px;
  right: 2px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--omx-warn, #d8a03d);
  border: 1.5px solid rgba(255, 255, 255, .85);
}

.omx-inline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  appearance: none;
  border: 0;
  background: transparent;
  /* Match X's native action-bar icon colour/size (18px glyph in a
     ~34px round hit area) instead of 12px text glyphs. */
  color: #71767b;
  font: inherit;
  font-size: 13px;
  width: 34px;
  height: 34px;
  padding: 0;
  margin: -4px 0;
  border-radius: 9999px;
  cursor: pointer;
  flex: none;
}
.omx-inline-btn svg { width: 18px; height: 18px; display: block; }
.omx-inline-btn[data-active="true"] { color: var(--omx-accent, #f0a04b); }
.omx-inline-btn { border-radius: 9999px; transition: transform .22s var(--omx-glass-ease), color .22s var(--omx-glass-ease), background .22s var(--omx-glass-ease); }
.omx-inline-btn:hover { color: var(--omx-accent, #f0a04b); background: rgba(240, 160, 75, .12); }

/* Overflow menu behind the action-bar "···" button (v0.9.33). */
.omx-inline-menu {
  position: fixed;
  /* In #omx-top: above popup …3003 and lightbox …3004,
     below toasts …3006. */
  z-index: 2147483005;
  width: 176px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--omx-glass-bg, rgba(255, 255, 255, .99));
  -webkit-backdrop-filter: var(--omx-glass-blur);
  backdrop-filter: var(--omx-glass-blur);
  border: 1px solid var(--omx-glass-border, rgba(127, 127, 127, .3));
  border-radius: 16px;
  box-shadow: var(--omx-glass-shadow, 0 8px 32px rgba(0, 0, 0, .18)), var(--omx-glass-highlight);
  animation: omx-in .14s ease-out;
  font-family: var(--omx-font);
}
.omx-inline-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-text, inherit);
  font: inherit;
  font-size: 13px;
  text-align: left;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
}
.omx-inline-menu-item svg { width: 18px; height: 18px; flex: none; color: #71767b; }
.omx-inline-menu-item:hover { background: rgba(240, 160, 75, .12); }
.omx-inline-menu-item[data-active="true"] { color: var(--omx-accent, #f0a04b); }
.omx-inline-menu-item[data-active="true"] svg { color: var(--omx-accent, #f0a04b); }

.omx-load-more { display: block; width: 100%; margin-top: 10px; }
@media (max-width: 700px) {
  .omx-panel { position: fixed; inset: 8px; width: auto; max-height: none; bottom: 8px; }
  .omx-lb-img { max-width: 100vw; max-height: 100vh; }
}
@media (max-width: 520px) {
  #${ROOT_ID} { left: 10px; bottom: 10px; }
  .omx-panel { width: calc(100vw - 20px); }
}
`;

// @run-at document-start: some engines inject before <html> is
// parsed, so document.head and document.documentElement can both
// be null and a bare (head || documentElement).appendChild throws,
// killing the whole script before the network hook installs.
// Every style entry point therefore goes through these guards:
// append when a parent exists, otherwise defer the (idempotent,
// generation-checked) apply until the document has a root.
function styleParent(): HTMLElement | null {
  return document.head || document.documentElement || null;
}

const deferGenerations = new Map<string, number>();

/** Run fn now if the document has a root element; otherwise run
 *  it once DOMContentLoaded/readystatechange provides one. Only
 *  the latest deferred call per key runs, so a stale apply queued
 *  at document-start cannot overwrite a newer settings change. */
function whenDocumentRoot(key: string, fn: () => void): void {
  if (document.documentElement) {
    // Invalidate any still-pending deferred call for this key:
    // this immediate apply is newer than the queued one.
    deferGenerations.set(key, (deferGenerations.get(key) || 0) + 1);
    fn();
    return;
  }
  const generation = (deferGenerations.get(key) || 0) + 1;
  deferGenerations.set(key, generation);
  let done = false;
  const retry = (): void => {
    if (done || !document.documentElement) return;
    done = true;
    document.removeEventListener('DOMContentLoaded', retry);
    document.removeEventListener('readystatechange', retry);
    if (deferGenerations.get(key) === generation) fn();
  };
  document.addEventListener('DOMContentLoaded', retry);
  document.addEventListener('readystatechange', retry);
}

/** Append a style/overlay element, or return false when there is
 *  nowhere to append yet (document-start with no <html>). */
function appendToDocument(el: HTMLElement): boolean {
  const parent = styleParent() || document.body;
  if (!parent) return false;
  parent.appendChild(el);
  return true;
}

/**
 * The body-level toast/menu layer (#omx-top, above popup and
 * lightbox). Created on first use, theme-synced from #omx-root
 * on every call so it tracks panel theme flips. Returns null
 * only when the document has no element to append to yet.
 */
export function ensureTopLayer(): HTMLElement | null {
  let top = document.getElementById(TOP_ID);
  if (!top) {
    top = document.createElement('div');
    top.id = TOP_ID;
  }
  // Must live in <body>: appendToDocument prefers <head> (right
  // for <style>), and a layer inside <head> never renders — its
  // toasts/menus had a 0x0 rect on real X (phaseAQ) despite the
  // correct z-index. Reparent if an earlier build left it there.
  // No body yet (document-start): return null, callers fall back.
  if (top.parentElement !== document.body) {
    if (!document.body) return null;
    document.body.appendChild(top);
  }
  const rootTheme = document.getElementById(ROOT_ID)?.dataset.theme;
  top.dataset.theme = rootTheme || resolveTheme(getSettings().theme);
  return top;
}

export function installStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const css = BASE_CSS;
  if (typeof GM_addStyle === 'function') {
    GM_addStyle(css);
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = css;
  if (!appendToDocument(style)) {
    whenDocumentRoot('installStyles', installStyles);
  }
}

/**
 * X's own theme, from its page background. X dark/dim paint the
 * body near-black, light paints it white — independent of the OS
 * colour scheme, which is what the panel used to follow (auto
 * panel stayed light over a dark X when the OS was light).
 * Returns the theme plus a solid-ish CSS background in X's colour
 * for the sticky tab bar.
 */
export function detectXTheme(): { theme: 'dark' | 'light'; cssBackground: string } | null {
  try {
    for (const el of [document.querySelector('main'), document.querySelector('aside'), document.body, document.documentElement]) {
      if (!el) continue;
      const bg = getComputedStyle(el).backgroundColor || '';
      const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/);
      if (!m) continue;
      const alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (alpha < 0.5) continue;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      return {
        theme: luminance < 0.4 ? 'dark' : 'light',
        /* Opaque: .88 let scrolled-under counts ghost through
         the sticky bar (detail/article topbar). */
        cssBackground: `rgb(${r}, ${g}, ${b})`,
      };
    }
  } catch {
    /* computed style unavailable; caller falls back */
  }
  return null;
}

export function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  // Auto follows X itself first, OS scheme only as fallback.
  return (
    detectXTheme()?.theme ??
    (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
  );
}

export function applyLayout(layout: LayoutSettings): void {
  if (!document.documentElement) {
    whenDocumentRoot('applyLayout', () => applyLayout(layout));
    return;
  }
  const old = document.getElementById(LAYOUT_STYLE_ID);
  if (old) old.remove();
  const root = document.documentElement;
  // Master switch gates every page-facing style layer, not just
  // the feature's own toggle: enabled=false must leave X untouched
  // (the panel/badge stay so the user can turn it back on).
  if (!layout.enabled || !getSettings().enabled) {
    root.removeAttribute('data-omx-hide-sidebar');
    root.removeAttribute('data-omx-hide-left');
    root.removeAttribute('data-omx-full-width');
    root.removeAttribute('data-omx-center-fill');
    root.removeAttribute('data-omx-align');
    root.removeAttribute('data-omx-full-media');
    return;
  }
  // Full-width reading hides both side columns (without overwriting
  // the stored hideLeft/hideSidebar switches, so turning it off
  // restores the three-column layout as it was).
  const fullWidth = layout.fullWidth === true;
  const hideSidebar = layout.hideSidebar || fullWidth;
  const hideLeft = layout.hideLeft || fullWidth;
  // Center fill is the flex model's natural behaviour: the timeline
  // column flexes into whatever main leaves after the fixed right
  // column. Turning it off caps that column at centerPct instead
  // (see the center-fill="0" rules below). It is reported off while
  // the sidebar is hidden because hide-sidebar has its own fill rule
  // (timeline fills main, leaving only rightGap).
  const centerFill = layout.centerFill !== false && !fullWidth && !layout.hideSidebar;
  root.setAttribute('data-omx-hide-sidebar', hideSidebar ? '1' : '0');
  root.setAttribute('data-omx-hide-left', hideLeft ? '1' : '0');
  root.setAttribute('data-omx-full-width', fullWidth ? '1' : '0');
  root.setAttribute('data-omx-center-fill', centerFill ? '1' : '0');
  root.setAttribute('data-omx-align', layout.align);
  root.setAttribute('data-omx-full-media', layout.fullWidthMedia ? '1' : '0');
  // X serves two different DOM layouts (viewport/experiment
  // dependent; both verified live 2026-12-11/12):
  //  - FLEX: inner row children [header (left rail), main (timeline
  //    + sidebar nested inside)] — detected by inner:has(> header).
  //  - GRID: page (flex, max-width 1280, centred) > root (grid
  //    "256px 1024px") > [left div (nav), inner (grid
  //    "600px 424px") > [main, aside]] — detected by
  //    inner:has(> aside). In the flex layout aside is nested in
  //    main so inner > aside is false there, and in the grid layout
  //    header is the sticky tab bar inside main so inner > header
  //    is false there; the two detections are mutually exclusive.
  // Every layout rule below is scoped to one structure so neither
  // can leak into the other. Grid track sizes are computed here
  // (percentages of the container, so columns sum to 100 with no
  // side blanks) because they depend on the hide/fill flags:
  const pct = (n: number): string => `${Number(n.toFixed(4))}%`;
  // A malformed stored scale (NaN, string, percent) would make
  // calc(var(--omx-image-scale) * 100%) invalid at computed time:
  // max-width silently becomes none while margin-inline:auto still
  // applies, and a frame whose content is all absolutely-positioned
  // layers collapses to width 0 (live 2026-12-12, all media 0x0).
  // Sanitize to a plain number so the calc is always valid.
  const imageScale =
    Number.isFinite(layout.imageScale) && layout.imageScale > 0
      ? Math.min(1.6, Math.max(0.1, layout.imageScale))
      : 0.5;
  const imageMaxHeight =
    Number.isFinite(layout.imageMaxHeight) && layout.imageMaxHeight > 0
      ? layout.imageMaxHeight
      : 50;
  // Sanitize column percentages like imageScale: malformed stored
  // values (negative, NaN, string) produced invalid grid tracks
  // and a half-native shell. Stale centerPct from centerFill
  // dragging can also sum >100; shares below normalize that.
  const sanePct = (v: number, fallback: number) =>
    Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;
  layout = {
    ...layout,
    leftPct: sanePct(layout.leftPct, 16),
    centerPct: sanePct(layout.centerPct, 68),
    rightPct: sanePct(layout.rightPct, 16),
    rightGap: Number.isFinite(layout.rightGap)
      ? Math.min(200, Math.max(0, layout.rightGap))
      : 16,
  };
  const centerRight = layout.centerPct + layout.rightPct;
  const innerRightShare = centerRight > 0 ? (layout.rightPct / centerRight) * 100 : 0;
  const gridRootColumns = hideLeft
    ? 'minmax(0, 1fr)'
    : `${pct(layout.leftPct)} ${pct(100 - layout.leftPct)}`;
  let gridInnerColumns: string;
  let gridInnerJustify = '';
  if (hideSidebar) {
    // Includes fullWidth (both columns hidden): main takes the
    // whole inner width; padding below leaves rightGap / 16px.
    gridInnerColumns = 'minmax(0, 1fr)';
  } else if (hideLeft && centerFill) {
    // Mirror flex: sidebar keeps rightPct of the (now full-width)
    // inner container, timeline absorbs the rest.
    gridInnerColumns = `minmax(0, 1fr) minmax(min(320px, 42vw), ${pct(layout.rightPct)})`;
  } else if (hideLeft) {
    // Center fill off + left hidden is the only grid case with
    // slack (tracks sum to center+right < 100). Mirror flex:
    // align=left pins main left / aside right with slack between
    // (space-between), align=center centres the pair.
    // Centre capped so centre + the right track's 320px floor
    // never exceeds the container: rightPct in px below the
    // floor otherwise pushed the aside out (audit B5).
    gridInnerColumns = `minmax(0, min(${pct(layout.centerPct)}, max(0px, calc(100% - max(min(320px, 42vw), ${pct(layout.rightPct)}))))) minmax(min(320px, 42vw), ${pct(layout.rightPct)})`;
    gridInnerJustify =
      layout.align === 'center'
        ? 'justify-content: center !important;'
        : 'justify-content: space-between !important;';
  } else if (centerFill) {
    // Both side columns shown, centre fill on: centre/right split
    // the inner container by share, so the centre absorbs any
    // slack if the stored percentages do not sum to 100.
    gridInnerColumns = `minmax(0, 1fr) minmax(min(320px, 42vw), ${pct(innerRightShare)})`;
  } else {
    // Centre fill off: centre and right keep their exact viewport
    // percentages (converted to inner-container percentages). When
    // the three percentages sum to 100 there is no slack and this
    // matches the fill-on geometry; when they sum to less, the
    // slack is placed by align instead of stretching the centre.
    const innerWidth = 100 - layout.leftPct;
    // Normalize when stale centerPct makes tracks sum past the
    // inner width (fill-mode drags don't update centerPct):
    // 85%+20% tracks pushed the aside out of the viewport.
    const denom = Math.max(innerWidth, layout.centerPct + layout.rightPct);
    const rightShare = denom > 0 ? (layout.rightPct / denom) * 100 : 0;
    const centerShare = denom > 0 ? (layout.centerPct / denom) * 100 : 100;
    // Same 320px-floor cap as the hideLeft branch (audit B5).
    gridInnerColumns = `minmax(0, min(${pct(centerShare)}, max(0px, calc(100% - max(min(320px, 42vw), ${pct(rightShare)}))))) minmax(min(320px, 42vw), ${pct(rightShare)})`;
    if (layout.centerPct + layout.rightPct < innerWidth - 0.001) {
      gridInnerJustify =
        layout.align === 'center'
          ? 'justify-content: center !important;'
          : 'justify-content: space-between !important;';
    }
  }
  const css = `
    :root {
      /* Column widths are viewport percentages (three sum to 100),
         so the layout scales with the window instead of fixed px. */
      --omx-left-width: ${layout.leftPct}vw;
      --omx-right-width: max(${layout.rightPct}vw, min(320px, 42vw));
      --omx-center-width: ${layout.centerPct}vw;
      --omx-right-gap: ${layout.rightGap}px;
      --omx-image-scale: ${imageScale};
      --omx-image-max-height: ${imageMaxHeight}vh;
    }

    /* FLEX layout (inner:has(> header); verified live 2026-12-11):
         inner row [data-omx-layout-inner] > [header, main]
           header = left rail (native flex-grow:1, so it must be
             pinned to the left width or it eats the leftover space
             and right-aligns the nav, leaving a blank on the left)
           main (flex-grow:1) > div > div > div (row) >
             [timeline column, sidebar column]
       The centre width is implicit: header takes leftPct, the
       sidebar column takes rightPct, and the timeline column
       flexes into the rest, i.e. 100 - left - right = centerPct
       in the percentage model. All flex rules are scoped under
       inner:has(> header) so they cannot hit the grid layout,
       where header is the tab bar inside main. */

    /* Left rail: pin header and its wrapper chain to the left width.
       Scoped to the tagged inner row so no other <header> is touched.
       The 8px horizontal padding on one wrapper is cleared, or the
       nav sits 8px in from the left edge. */
    [data-omx-layout-inner]:has(> header) > header {
      flex: 0 0 var(--omx-left-width) !important;
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    [data-omx-layout-inner]:has(> header) > header > div,
    [data-omx-layout-inner]:has(> header) > header > div > div,
    [data-omx-layout-inner]:has(> header) > header > div > div > div,
    [data-omx-layout-inner]:has(> header) > header > div > div > div > div {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    [data-omx-layout-inner]:has(> header) > header > div > div > div {
      padding-left: 0 !important;
      padding-right: 0 !important;
    }
    [data-omx-layout-inner]:has(> header) nav[aria-label="主要"] {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }

    /* Centre + right: main flexes into the space after the header.
       min-width:0 lets it shrink below its content's automatic
       minimum instead of overflowing the row. */
    [data-omx-layout-inner]:has(> header) > main {
      flex: 1 1 0 !important;
      min-width: 0 !important;
    }
    /* Clear max-width caps on main's structural ancestors of the
       timeline/sidebar row. The verified test used a blanket
       a blanket main-div max-width:none rule to clear X's nested hardcoded
       600px timeline caps; this narrows it to the row ancestors and
       the two columns (below), so unrelated capped components
       elsewhere in main keep their caps. Image sizing is unaffected:
       the photo-frame max-width rule further down has higher
       specificity than these column-descendant rules. */
    [data-omx-layout-inner]:has(> header) > main > div,
    [data-omx-layout-inner]:has(> header) > main > div > div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div {
      /* width:100% clears X's native fixed container width (1050px
         on some flex rollouts, verified macOS 2026-12-12: without it
         the row stays 1050px left-aligned and the slack piles up as
         a right-side blank inside main). */
      width: 100% !important;
      max-width: none !important;
    }
    /* The timeline/sidebar row: native justify-content:space-between
       would park the sidebar at the right edge and leave the slack
       as a gap; flex-start packs the columns, and the timeline's
       flex (below) absorbs the slack instead. Guarded on the last
       column actually holding an aside, so pages whose main row is
       not timeline+sidebar are left alone. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) {
      justify-content: flex-start !important;
    }
    /* Timeline column: flex:1 1 0 + min-width:0 is load-bearing.
       Native flex is 1/0/auto (shrink:0, basis:auto), so without
       this it refuses to shrink and pushes the sidebar off-screen. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child),
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child {
      flex: 1 1 0 !important;
      min-width: 0 !important;
      /* The column itself carries a hardcoded max-width:600px cap;
         flex-grow alone cannot exceed it, so clear it here too
         (the descendant rule below only reaches inner wrappers). */
      max-width: none !important;
    }
    /* Sidebar column: fixed at the right width. Native margin-right
       is 70px and must be cleared or the right edge leaves a blank. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
      flex: 0 0 var(--omx-right-width) !important;
      width: var(--omx-right-width) !important;
      min-width: 0 !important;
      margin-right: 0 !important;
    }
    /* Clear the nested 600px caps inside the timeline column, and
       any fixed caps inside the sidebar column, so both columns'
       content fills the column width. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child) div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) div {
      max-width: none !important;
    }
    /* Sidebar inner chain is fixed at 350px three layers deep;
       stretch it (and the aside itself) to the column width. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) > div > div:last-child,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) > div > div:last-child > div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) > div > div:last-child > div > div {
      width: 100% !important;
    }
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) aside {
      width: 100% !important;
      max-width: none !important;
    }

    /* Center fill off: cap the timeline column at centerPct instead
       of letting it flex. With both side columns shown there is no
       slack (left + center + right = 100), so this only bites when
       the left rail is hidden: then the slack sits between the
       timeline and the sidebar (sidebar pinned right via auto
       margin), or the whole block is centred when align=center. */
    html[data-omx-center-fill="0"][data-omx-hide-sidebar="0"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child) {
      flex: 0 1 var(--omx-center-width) !important;
      width: var(--omx-center-width) !important;
      max-width: var(--omx-center-width) !important;
    }
    html[data-omx-center-fill="0"][data-omx-hide-sidebar="0"][data-omx-hide-left="1"][data-omx-align="left"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
      margin-left: auto !important;
    }
    html[data-omx-center-fill="0"][data-omx-hide-sidebar="0"][data-omx-align="center"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) {
      justify-content: center !important;
    }

    /* Sidebar hidden: hide the sidebar column, timeline fills main
       leaving only the tunable rightGap on the right. The timeline
       rules here are unguarded (no aside required) because the user
       explicitly asked for the fill; the aside is display:none but
       still in the DOM, so the guarded base rules keep applying. */
    html[data-omx-hide-sidebar="1"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside),
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) aside {
      display: none !important;
    }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main {
      box-sizing: border-box !important;
      padding-right: var(--omx-right-gap) !important;
    }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child),
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child {
      flex: 1 1 0 !important;
      min-width: 0 !important;
    }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child) div,
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child div {
      max-width: none !important;
    }

    /* Left nav hidden: header leaves the row, main (flex:1 1 0)
       takes the full width, and the timeline/sidebar split inside
       main is unchanged. */
    html[data-omx-hide-left="1"] [data-omx-layout-inner]:has(> header) > header {
      display: none !important;
    }

    /* Full-width reading: both side columns hidden (via the
       effective hide flags above), timeline fills the viewport
       leaving a 16px margin on each side. Placed last so its
       padding wins over the hide-sidebar rightGap padding. */
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main {
      box-sizing: border-box !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
    }
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child),
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child {
      flex: 1 1 0 !important;
      min-width: 0 !important;
    }
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child) div,
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child div {
      max-width: none !important;
    }

    /* GRID layout (inner:has(> aside); verified live 2026-12-12 at
       left 11 / centre 59 / right 30: nav 11%, main 59%, aside
       30%, side blanks 0). Native shell is a 1280px page centred
       in the viewport with fixed tracks (root 256+1024, inner
       600+424) and a 600px cap on main, hence the large side
       blanks. Fix: uncap page/root to full width and drive both
       grids with percentage tracks (computed in JS above, variant
       aware). Every selector carries the grid detection, so none
       of this can apply in the flex layout. align has no effect
       while tracks sum to 100; it only places the slack in the
       hideLeft + centerFill-off case (see gridInnerJustify). */
    [data-omx-layout-page]:has(> [data-omx-layout-root] > [data-omx-layout-inner] > aside) {
      max-width: none !important;
      width: 100% !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }
    [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) {
      display: grid !important;
      max-width: none !important;
      width: 100% !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      grid-template-columns: ${gridRootColumns} !important;
      /* Any implicit track (e.g. from a native explicit placement
         we failed to reset) must share space, never size to
         content and push the timeline right. */
      grid-auto-columns: minmax(0, 1fr) !important;
      justify-content: stretch !important;
    }
    [data-omx-layout-inner]:has(> aside) {
      display: grid !important;
      grid-template-columns: ${gridInnerColumns} !important;
      grid-auto-columns: minmax(0, 1fr) !important;
      /* Explicit placement is load-bearing for the variants
         (verified live 2026-12-12, Windows B): X's shell items
         carry native grid-column placement (inner = column 2,
         main/aside = columns 1/2). With the left rail hidden the
         root has a single track, so a column-2 inner creates an
         implicit content-sized track and leaves the 1fr track as
         a huge left blank (centre at x=853 of 2071, aside/search
         squeezed); fullWidth stuck the centre at the right edge
         the same way. Pin every item to its track. */
      grid-column: ${hideLeft ? '1' : '2'} !important;
      grid-row: 1 !important;
      width: 100% !important;
      max-width: none !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      justify-self: stretch !important;
      ${gridInnerJustify}
    }
    /* Left rail wrapper: stretch into its track (native fixed
       256px). No nav width rule here — the nav fills the wrapper
       on its own (verified); the flex nav cap is flex-scoped. */
    [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) > div:first-child:not([data-omx-layout-inner]) {
      grid-column: 1 !important;
      grid-row: 1 !important;
      min-width: 0 !important;
      ${hideLeft ? 'display: none !important;' : 'width: auto !important; max-width: none !important; justify-self: stretch !important;'}
    }
    [data-omx-layout-inner]:has(> aside) > main {
      grid-column: 1 !important;
      grid-row: 1 !important;
      box-sizing: border-box !important;
      max-width: none !important;
      width: 100% !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      justify-self: stretch !important;
      ${
        fullWidth
          ? 'box-sizing: border-box !important; padding-left: 16px !important; padding-right: 16px !important;'
          : hideSidebar
            ? 'box-sizing: border-box !important; padding-right: var(--omx-right-gap) !important;'
            : ''
      }
    }
    /* Clear the hardcoded 600px cap on the article-ancestor chain
       inside main so posts fill the centre track. Blanket within
       grid main (as verified); image frames keep their own
       higher-specificity max-width rules below. */
    [data-omx-layout-inner]:has(> aside) > main div {
      max-width: none !important;
    }
    [data-omx-layout-inner]:has(> aside) > aside {
      grid-column: 2 !important;
      grid-row: 1 !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      ${
        hideSidebar
          ? 'display: none !important;'
          : 'max-width: none !important; width: auto !important; justify-self: stretch !important;'
      }
    }
    /* Aside descendants keep native fixed widths (search box etc.);
       stretch the top chain so the sidebar fills its track instead
       of squeezing to content when tracks change. */
    [data-omx-layout-inner]:has(> aside) > aside > div {
      width: 100% !important;
      max-width: none !important;
      min-width: 0 !important;
    }

    /* Virtual-list cells keep the height X measured for them —
       at the native 600px column, before our widening rewrapped
       the text shorter and the media cap shrank the photo. The
       article is height:100% flex with the action bar pinned to
       the bottom (margin-top:auto) and the thread connector
       stretching, so the stale cell height shows as a huge blank
       between text and action bar (live 2026-12-13, Mac flex,
       long text post). Let cells and posts size to content; in
       flow layout the cell collapses with the post, and in the
       absolute virtual list X remeasures the shrunken cell. */
    main li:has(> [role="article"]),
    [data-testid="cellInnerDiv"] {
      height: auto !important;
      min-height: 0 !important;
    }
    [role="article"],
    [role="article"] > article,
    article[data-testid="tweet"] {
      height: auto !important;
      min-height: 0 !important;
    }

    /* Full-width media: photos fill the (possibly wide) post column.
       No-letterbox wins over full width (v0.9.40): the frame/shell
       width is still capped at max-height * ratio, or a wide column
       + short viewport distorts the frame to column x 50vh and the
       media letterboxes inside it. Ratio unknown: 999 fallback
       leaves full width standing. */
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] { max-width: 100% !important; }
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] img { width: 100% !important; height: auto !important; }
    html[data-omx-full-media="1"] :where(main, .omx-tweet-popup, [role="dialog"]) div:has(> [data-testid="tweetPhoto"]) { width: 100% !important; }
    /* :not(.omx-multi-photo): this spacer selector (0,3,3)
       outranks the full-media multi left-align rule below
       (0,3,1), so an old-DOM spacer multi frame re-centred and
       the left blank returned (Claude audit P1, 2026-12-21).
       Multi frames get the same width formula from the
       .omx-media-frame/.omx-multi-photo rules; single frames
       keep margin-inline:auto — a height-capped single photo
       centring with symmetric blank is the design in both
       modes (default mode centres scaled singles too); only
       multi/carousel frames left-align like native media. */
    html[data-omx-full-media="1"] :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]):not(.omx-multi-photo) {
      width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      margin-inline: auto !important;
    }
    /* New DOM frames are tagged .omx-media-frame by mediaFrames.ts;
       outer aspect shells above the first overflow-hidden layer are
       .omx-media-shell (the outermost shell is the frame). */
    html[data-omx-full-media="1"] .omx-media-frame,
    html[data-omx-full-media="1"] .omx-media-shell {
      width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      margin-inline: auto !important;
    }
    /* Multi-photo frames stay left-aligned in full-media mode too:
       the rule above outranks .omx-multi-photo's margin-inline:
       0 auto (html[attr] adds specificity), so a height-capped
       multi frame re-centred and the left blank returned for
       fullWidthMedia users (2026-12-20 /i/history report; the
       0.9.45 fix only covered the default mode). Popup rules
       carry more classes and still centre inside the popup. */
    html[data-omx-full-media="1"] .omx-media-frame.omx-multi-photo,
    html[data-omx-full-media="1"] .omx-media-shell.omx-multi-photo {
      margin-inline: 0 auto !important;
    }
    /* …but the popup clone still centres in full-media mode:
       the left-align rule above (0,3,1) outranks the popup
       frame margin (0,3,0) for plain multi frames. */
    html[data-omx-full-media="1"] .omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo,
    html[data-omx-full-media="1"] .omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo {
      margin-inline: auto !important;
    }

    /* Media size: the photo block takes a share of the post column
       (--omx-image-scale, default 0.5) instead of the full width, so
       photos stay readable instead of filling the whole (now much wider)
       middle column. This sizes the block itself, not a transform: the
       photos genuinely get narrower and shorter, saving vertical space
       instead of leaving blank gaps around a shrunken image. Above 1 the
       block is capped at the full column width.
       The width is set on the frame that owns the padding-bottom ratio
       spacer (the element above the tweetPhoto wrapper), not on the
       wrapper itself: X sizes the photo box height from that spacer, so
       narrowing only the wrapper leaves the height at its full-width
       value and the cover image crops the sides. Narrowing the
       spacer-owning frame shrinks width and height together.
       Multi-photo frames are excluded (JS tags them .omx-multi-photo):
       narrowing a grid/carousel frame breaks its fixed-size cells.
       The frame needs an explicit width, not only a max-width
       (2026-12-12 regression, all media 0x0): frame content is
       absolutely-positioned layers with no intrinsic width, so with
       width:auto the auto inline margins absorb all free space in a
       flex/grid parent and shrink the frame to 0 (height via the
       padding-bottom spacer collapses with it). An explicit
       percentage width gives the frame its scaled box and the auto
       margins only centre it. The v0.9.13 shrink-to-fit <a> concern
       (percentage width against an indefinite containing block) is
       covered by the min(...,100%) cap plus the max-width below:
       against an indefinite width the percentage resolves as auto
       and X's natural sizing stands.
       Aspect-synced (v0.9.40): width is also capped at
       max-height * ratio. Scaling width alone while height pinned
       at the 50vh cap distorted the frame (16:9 at 455x427) and
       the contain-fit video letterboxed; now width and the
       aspect-ratio height below shrink together. */
    :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]):not(.omx-multi-photo),
    .omx-media-frame:not(.omx-multi-photo) {
      width: min(calc(var(--omx-image-scale, 0.5) * 100%), 100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(calc(var(--omx-image-scale, 0.5) * 100%), 100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      margin-inline: auto !important;
    }
    /* Multi-photo frames stay full column width (narrowing breaks
       fixed cells) but must not exceed it: an explicit width +
       max-width + overflow clip keeps carousel tracks / grid cells
       inside the centre column instead of spilling under the right
       column (live: second photo overflowed, shell 941x800). */
    /* Inline-px frames (narrow/portrait, shrink-to-fit wrapper):
       scale the definite inline width, never a column percentage
       (indefinite containing block -> 0 width blank), still capped
       at max-height * ratio so height stays synced. Height from
       the ratio rule below. */
    /* Quote-card media: X already sizes it as a thumbnail
       column beside the quoted text, so imageScale must not
       shrink it again (85px frame centred in a 169px thumb box,
       blank either side — user screenshot 2026-12-16). Fill the
       thumb box; the ratio cap still bounds height. */
    .omx-media-frame.omx-quote-frame:not(.omx-multi-photo),
    :is(div, a).omx-media-frame.omx-quote-frame:not(.omx-multi-photo):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: 100% !important;
      max-width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
      aspect-ratio: auto !important;
      /* Own-spacer padding would overflow the thumb box. */
      padding-bottom: 0 !important;
      margin-inline: 0 !important;
    }
    /* Condensed thumb frame IS the native fixed box (w-24
       shrink-0 aspect-square, phaseBB): filling 100% of the row
       ballooned it to a 425px square. Pin it back to the native
       width classify measured (--omx-thumb-w); square height
       follows from aspect-ratio. */
    .omx-media-frame:not(.omx-multi-photo)[style*="--omx-thumb-w"] {
      width: var(--omx-thumb-w) !important;
      max-width: var(--omx-thumb-w) !important;
      height: auto !important;
      max-height: var(--omx-thumb-w) !important;
      aspect-ratio: 1 / 1 !important;
      flex: none !important;
    }
    /* Native condensed quote media cover-crops into the thumb
       box; contain + ratio-synced height left blank either side
       (85x85 in a 171x87 box). Compound frame+quote selectors:
       the article img contain rule (0,2,2) outranked the bare
       .omx-quote-frame img form (0,2,1), so the thumb still
       letterboxed with ~93px blank below (phaseBB). */
    .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/media/"],
    .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-quote-frame .omx-video-poster,
    .omx-media-frame.omx-quote-frame video {
      object-fit: cover !important;
    }
    .omx-quote-frame [data-testid="tweetPhoto"] div[style*="background-image"] {
      background-size: cover !important;
    }
    .omx-media-frame.omx-inline-frame:not(.omx-multi-photo) {
      width: min(calc(var(--omx-image-scale, 0.5) * var(--omx-frame-w)), var(--omx-frame-w), calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: none !important;
      height: auto !important;
    }
    .omx-media-frame.omx-multi-photo,
    .omx-media-shell.omx-multi-photo {
      /* Full column, but capped at max-height * container ratio
         and centred: shrinking the container preserves its native
         aspect (and the snap track scrolls inside it) instead of
         pinning height at the cap and letterboxing every slide
         (16:9 carousel at 910x427). */
      width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      /* Left-aligned like native media: centring a height-capped
         multi frame in a wide column left a huge blank on the
         left of the posters (2026-12-20 report). */
      margin-inline: 0 auto !important;
      /* Never overflow:hidden on a potential scroll container.
         The old clip self-locked: classification read back the
         overflowX our own rule had forced to hidden, so a
         carousel first seen before its slides laid out lost
         omx-scroll-x forever and wheel/swipe paging died
         (audit 2026-12-16 #1). overflow-x:auto is visually a
         no-op when content fits (photo grids) and keeps the
         snap scroller paging whichever ancestor it is; the
         width/max-width above still stop spill into the next
         column, and overflow-y:hidden keeps the height cap. */
      overflow-x: auto !important;
      overflow-y: hidden !important;
      scrollbar-width: none;
    }
    .omx-media-frame.omx-multi-photo::-webkit-scrollbar,
    .omx-media-shell.omx-multi-photo::-webkit-scrollbar,
    .omx-scroll-x::-webkit-scrollbar { display: none; }
    /* The scroller may be an inner shell/cap (track inside the
       absolute layer), not the frame: any chain member tagged
       omx-scroll-x keeps horizontal scrolling. */
    .omx-media-frame.omx-scroll-x,
    .omx-media-shell.omx-scroll-x,
    .omx-media-cap.omx-scroll-x {
      overflow-x: auto !important;
      overflow-y: hidden !important;
      scrollbar-width: none;
    }
    /* The width scale applies once, at the outermost frame. A frame
       nested inside a shell or another frame (carousel slide, grid
       cell, popup clone of an already-tagged post) must fill its
       container instead of
       compounding the percentage a second time. Shells themselves
       only get the height cap below: capping every shell's width
       would compound the same way. With imageScale >= 1 the frame
       rule above is max-width:100%, i.e. uncapped media is left at
       its natural full-column size. */
    .omx-media-shell .omx-media-frame,
    .omx-media-frame .omx-media-frame {
      width: 100% !important;
      max-width: 100% !important;
    }
    /* Aspect-synced frame height (v0.9.40): only when classify
       found a ratio (.omx-ratio-frame), so spacer frames without
       a verdict keep their native spacer height. Height derives
       from the synced width; the max-height cap below remains as
       a safety bound. The inner chain fills the frame: a native
       aspect shell shorter than the frame (quote container, slide
       cell) must stretch to it or the video/controls sit in a
       sub-box with blank below. Nested frames fill the outer
       frame for the same reason instead of re-deriving a
       mismatched box inside it. */
    .omx-media-frame.omx-ratio-frame,
    .omx-media-shell.omx-ratio-frame {
      aspect-ratio: var(--omx-frame-ratio-num) / 1 !important;
      height: auto !important;
      /* Neutralise the native spacer (phaseAW below-image blank):
         the new-DOM frame is relative h-0 with inline
         padding-bottom %, and that % resolves against the
         containing column width, not the capped frame width —
         width synced to cap*ratio (294px) while height stayed
         124% of the 962px column (1198px), images capped at
         366px, ~830px blank below. max-height cannot bound it:
         it caps the h-0 content box, padding adds beyond.
         One-way geometry: width min(100%, cap*ratio) +
         aspect-ratio height, ratio from the inline spacer —
         no rendered-height read, so no fit oscillation. The
         old-DOM child spacer is untagged and untouched: its %
         is of the frame width and already scales with it. */
      padding-bottom: 0 !important;
    }
    .omx-ratio-frame .omx-media-cap,
    .omx-ratio-frame .omx-media-shell {
      height: 100% !important;
      max-height: 100% !important;
      /* A tagged inner layer carrying its own spacer padding
         would overflow the synced frame the same way. */
      padding-bottom: 0 !important;
    }
    /* Player layers fill the synced frame in both dimensions
       (phaseAC round 2): videoComponent/videoPlayer/tweetPhoto/
       placementTracking are the ancestors that reserved the
       868x408 outer box and anchor the native controls; sized
       to the frame, the controls' bottom/right land inside it
       instead of at the outer box's corner. Width is only
       forced on these single-medium layers, never on caps in
       general (a carousel track cap must keep its >100% width). */
    .omx-ratio-frame [data-testid="videoComponent"],
    .omx-ratio-frame [data-testid="videoPlayer"],
    .omx-ratio-frame [data-testid="tweetPhoto"],
    .omx-ratio-frame [data-testid="placementTracking"] {
      width: 100% !important;
      height: 100% !important;
      max-width: 100% !important;
      max-height: 100% !important;
    }
    .omx-media-shell .omx-ratio-frame,
    .omx-media-frame .omx-ratio-frame {
      height: 100% !important;
      max-height: 100% !important;
      aspect-ratio: auto !important;
    }
    /* A spacer frame nested inside an outer frame/shell fills it:
       the spacer selector above outranks the nested width rule
       and would scale the frame a second time inside the already
       synced outer box. */
    .omx-media-shell :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    .omx-media-frame :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: 100% !important;
      max-width: 100% !important;
      margin-inline: 0 !important;
    }
    /* Shrink-to-content carousel (round 3, detail mixed media):
       fixed-size slides (225 + 301px) in a full-column frame left
       ~385px of white space with the native arrows dead at the
       frame edges. Classify measures the slide extent into
       --omx-frame-fit-w and tags the outermost multi frame
       .omx-fit-frame; the frame hugs the slides, capped at the
       column (a narrower column/resize makes it scrollable again
       and classify restores the arrows), centred by the auto
       margins. Only carousel-evidence frames with fixed-size
       slides narrower than the column get the tag: photo grids
       (cells % width, extent fills the frame) and scrollable
       carousels (extent overflows) stay full width above. A
       ratio fit frame keeps its measured height instead of
       deriving a shorter aspect height from the narrower width,
       which would scale every slide down with the white space. */
    .omx-media-frame.omx-multi-photo.omx-fit-frame,
    .omx-media-shell.omx-multi-photo.omx-fit-frame {
      width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      max-width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      margin-inline: 0 auto !important;
    }
    /* Pin the measured height on every fit frame, not just ratio
       ones (phaseAF): the real frame's height is the max-height
       cap over a width-derived spacer (padding-bottom %), so
       narrowing the width dropped the height below the cap and
       the aspect-sized slides shrank with it, re-triggering a
       narrower fit every pass (515 -> 500px drift live). */
    .omx-media-frame.omx-multi-photo.omx-fit-frame,
    .omx-media-shell.omx-multi-photo.omx-fit-frame {
      aspect-ratio: auto !important;
      height: min(var(--omx-frame-fit-h, var(--omx-image-max-height, 50vh)), var(--omx-image-max-height, 50vh)) !important;
      /* Own-spacer padding adds past the pinned height (live
         fit frame 519x671 around 360px images, phaseAW). */
      padding-bottom: 0 !important;
      /* New-DOM spacer frame (relative h-0 + padding-bottom
         child) kept its 1026px reserved height under 460px
         slides despite the height pin (flex stretch / spacer
         min-content); the cap must bound it directly. */
      max-height: var(--omx-image-max-height, 50vh) !important;
    }
    /* A fit spacer frame nested in a shell/frame: the nested
       spacer fill rule above outranks the plain fit rule. */
    .omx-media-shell :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    .omx-media-frame :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      max-width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      /* Left-aligned like the plain fit rule above; auto here
         centred nested fit carousels in default mode, leaving
         the left blank (audit B6). Popup re-centres below. */
      margin-inline: 0 auto !important;
    }
    /* Top-level fit spacer frame in full-media mode: the
       full-media spacer/frame width rules outrank the plain
       fit width, so restate it at spacer specificity — but
       left-aligned like other multi frames. This selector
       was previously folded into the centring rule above, so
       a top-level fit carousel stayed centred in full-media
       (Claude audit P1, 2026-12-21); the left-align patch
       only covered nested fit frames. Popup fit centring
       carries more classes and still wins inside the popup. */
    html[data-omx-full-media="1"] :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      max-width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      margin-inline: 0 auto !important;
    }
    /* …and in full-media mode the nested timeline fit frame
       left-aligns like other multi frames (this selector
       outranks the popup centring rule, so it is scoped to
       full-media only; the popup gif geometry regression
       caught the unscoped form). The popup guard below
       re-centres a nested fit frame inside the clone, which
       the nested selector would otherwise also match. */
    html[data-omx-full-media="1"] .omx-media-shell :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    html[data-omx-full-media="1"] .omx-media-frame :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      margin-inline: 0 auto !important;
    }
    /* Popup clone fit frames centre in every mode (the html-
       prefixed twin outranks the full-media nested rule above). */
    .omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    html[data-omx-full-media="1"] .omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      margin-inline: auto !important;
    }
    /* The direct parent of the photo no longer sets the width (it used
       to, and that is what cropped the sides); it just fills the frame.
       Keep the absolute-centering pins so a single photo stays centred
       inside the narrowed frame. */
    :where(main, .omx-tweet-popup, [role="dialog"]) div:has(> [data-testid="tweetPhoto"]) {
      width: 100% !important;
      max-width: 100% !important;
      /* The wrapper is position:absolute, so margin:auto alone cannot
         center it (verified live: left-aligned with a right gap).
         Pinning left/right to 0 lets the auto margins center it. */
      left: 0 !important;
      right: 0 !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    /* X paints the visible photo as a background-image div (the <img>
       is opacity: 0), with background-size: cover. Cover crops the
       sides once the frame is narrower than the photo's aspect ratio,
       so show the whole photo instead. */
    [data-testid="tweetPhoto"] div[style*="background-image"] {
      background-size: contain !important;
      background-repeat: no-repeat !important;
      background-position: center !important;
    }
    /* New DOM: the photo is a real <img> (absolute inset-0, h-full,
       object-cover) in an aspect-ratio wrapper. Contain so the
       whole photo shows inside the capped frame instead of the
       sides/top being cropped. Avatars (/profile_images/) and
       card images (/card_img/) are not matched. */
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/card_img/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/amplify_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/tweet_video_thumb/"] {
      object-fit: contain !important;
    }
    /* The photo container must not paint its own background: with
       contain the photo no longer fills its cell, so any background
       colour X puts on the frame / photo / wrapper shows through as a
       pale blue block around the image (and reads as a blue area on
       hover). Transparent lets the page background show instead, so
       the gap around a portrait photo is invisible rather than a
       coloured slab. (v0.9.14) */
    :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    [data-testid="tweetPhoto"],
    :where(main, .omx-tweet-popup, [role="dialog"]) div:has(> [data-testid="tweetPhoto"]),
    .omx-media-frame,
    .omx-media-shell,
    .omx-media-cap {
      background-color: transparent !important;
    }
    /* Max photo height: a photo taller than this share of the viewport
       is capped (short photos are untouched — max-height only binds
       when taller). The value comes from the "图片最大高度" setting
       (--omx-image-max-height, default 50vh). In the new DOM the cap
       must land on the img/video AND every h-full ancestor up to the
       overflow-hidden container or the layout box keeps its uncapped
       height; mediaFrames.ts tags that whole chain .omx-media-cap
       (verified live). The frame is the outermost capped ancestor. */
    :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    [data-testid="tweetPhoto"],
    .omx-media-frame,
    .omx-media-shell,
    .omx-media-cap {
      max-height: var(--omx-image-max-height, 50vh) !important;
    }
    /* Layout/style containment on the frame (scroll jank): media
       internals (player chrome, carousel track, lazy placeholders)
       relayout constantly during scroll/playback; containment
       keeps that work from invalidating layout outside the frame.
       Not size/paint containment: the frame still sizes from its
       spacer/aspect rules and overflow (arrows, badges) still
       paints. Deliberately no content-visibility: off-screen
       frames must keep their measured height or the virtual list
       drifts. */
    .omx-media-frame {
      contain: layout style;
    }
    /* Outer aspect shells (video container, carousel absolute
       layer and its positioned parent, link-card / article-cover
       box) reserve height from their full-column width via
       aspect-ratio or inset-0 stretching; the max-height cap above
       is what makes that reserved box follow the capped frame
       instead of leaving a blank slab under the media. An absolute
       shell with top/bottom pinned is over-constrained once
       max-height binds, so it caps at the top of its parent. */
    /* Cap the media element itself too: in the new DOM the img fills
       its h-full wrapper chain, so capping the chain +
       object-fit:contain letterboxes the full photo inside the
       capped box instead of cropping it; a static img is capped
       directly. Video posters/players get the same height cap. */
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/card_img/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/amplify_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/tweet_video_thumb/"],
    .omx-media-frame video,
    .omx-media-shell video {
      max-height: var(--omx-image-max-height, 50vh) !important;
      object-fit: contain !important;
    }
    /* Cover-fill where the cell/box aspect is imposed and differs
       from the medium's intrinsic aspect (phaseAC round 2): multi
       grid/carousel cells (portrait video in a near-square cell
       filled 0.59-0.89 with contain bars; native X uses cover
       there) and .omx-cover-frame (quote-card-imposed aspect).
       Crop like native, never distort, no bars. Contain stays
       for single aspect-synced frames, whose box already matches
       the medium. Photos in multi cells were contain until
       phaseBB (2026-12-21 user report): a landscape slide in a
       1.176-aspect carousel cell letterboxed with 61-93px of
       blank below the painted image — invisible to frame-box
       measurements, which is why earlier scans read 3px. Link/
       article card covers likewise cover: their container ratio
       (1.91) differs from the image's (2.0). */
    /* Frame+multi/cover compound selectors: the article img
       contain rule above outranks a bare .omx-multi-photo img. */
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/media/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/media/"],
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/card_img/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-ratio-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-multi-photo video,
    .omx-media-shell.omx-multi-photo video,
    .omx-media-frame.omx-cover-frame video,
    .omx-media-frame.omx-multi-photo .omx-video-poster,
    .omx-media-shell.omx-multi-photo .omx-video-poster,
    .omx-media-frame.omx-cover-frame .omx-video-poster,
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/amplify_video_thumb/"],
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/tweet_video_thumb/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/amplify_video_thumb/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/tweet_video_thumb/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/amplify_video_thumb/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/tweet_video_thumb/"] {
      object-fit: cover !important;
    }
    .omx-multi-photo [data-testid="tweetPhoto"]:has(video) div[style*="background-image"],
    .omx-cover-frame [data-testid="tweetPhoto"]:has(video) div[style*="background-image"] {
      background-size: cover !important;
    }
    /* Untagged multi spacer guard (phaseBD): if classification
       has not tagged the frame yet (or capChain stopped below
       the spacer), the native padding-bottom spacer still
       reserves full-column height while the slides are capped
       by the img max-height rule — hundreds of px of blank
       below the media inside the post. Cap the spacer box
       itself (border-box so max-height includes the padding).
       Any media spacer: the max-height setting is meant to bound
       media height everywhere; an untagged spacer must not
       reserve more than the cap. */
    :is([role="article"], article[data-testid="tweet"])
      div[style*="padding-bottom"]:not(.omx-media-frame):not(.omx-media-shell):has(
        img[src*="pbs.twimg.com/media/"],
        img[src*="pbs.twimg.com/card_img/"],
        video
      ) {
      max-height: var(--omx-image-max-height, 50vh) !important;
      box-sizing: border-box !important;
    }
    /* Carousel snap: slides are snap-center with a start bleed;
       when the height cap narrows the frame the last slide's
       centre is past max scrollLeft, so arrows/swipe land with
       the previous slide still showing. End padding makes every
       centre reachable; scroll-padding keeps the start bleed. */
    .omx-media-frame.omx-multi-photo div[class*="overflow-x-auto"],
    .omx-media-shell.omx-multi-photo div[class*="overflow-x-auto"] {
      padding-inline-end: 50% !important;
      scroll-padding-inline: 64px !important;
      cursor: grab;
    }
    /* Carousel slides: in the widened column a %-width slide
       grew past the height cap, so cover cropped top/bottom
       heavily; and snap-center landed slides off-centre with
       blank both sides. Cap slide width (aspect then keeps
       height under the cap) and snap to start like native
       paging; end padding above keeps the last slide
       reachable. Dots/count/arrows visibility is in x-tweaks. */
    .omx-media-frame.omx-multi-photo div[class*="overflow-x-auto"] > *,
    .omx-media-shell.omx-multi-photo div[class*="overflow-x-auto"] > * {
      max-width: min(88%, 640px) !important;
      scroll-snap-align: start !important;
    }
    .omx-media-frame.omx-multi-photo img, .omx-media-shell.omx-multi-photo img {
      -webkit-user-drag: none;
      user-select: none;
    }
    /* Article/link cover in a quote card: the wide centre column
       stretched it to the 50vh cap with title pushed below the
       fold. Covers are banners, not photos: cap at 320px and
       cover-fill so no letterbox blank shows inside. */
    .omx-media-frame:has([data-testid="article-cover-image"]),
    .omx-media-frame:has(img[src*="pbs.twimg.com/card_img/"]) {
      max-height: min(var(--omx-image-max-height, 50vh), 320px) !important;
    }
    .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/media/"] {
      object-fit: cover !important;
    }
    /* Search highlight spans must keep their surrounding spaces
       (Windows grid DOM rendered ClaudeOpus): force inline flow
       and pre-wrap on post text in search/detail routes. */
    html[data-omx-route="search"] main .text-body,
    html[data-omx-route="search"] main [data-testid="tweetText"],
    html[data-omx-route="detail"] main .text-body,
    html[data-omx-route="detail"] main [data-testid="tweetText"] {
      white-space: pre-wrap !important;
      word-spacing: normal !important;
      letter-spacing: normal !important;
    }
    html[data-omx-route="search"] main .text-body span,
    html[data-omx-route="search"] main [data-testid="tweetText"] span {
      white-space: pre-wrap !important;
    }
    /* Detail focal long post: never clamp its text (Windows
       detail showed truncation with no show-more). Focal only:
       unclamping every reply made long replies expand with no
       collapse. First list item / first article is the focal
       post in both shells. */
    html[data-omx-route="detail"] main section li:first-child .text-body,
    html[data-omx-route="detail"] main section li:first-child [data-testid="tweetText"],
    html[data-omx-route="detail"] main [role="article"]:first-of-type .text-body,
    html[data-omx-route="detail"] main [role="article"]:first-of-type [data-testid="tweetText"] {
      max-height: none !important;
      overflow: visible !important;
      -webkit-line-clamp: unset !important;
      line-clamp: unset !important;
    }
    /* Viewport jump: browser scroll-anchoring fought X's
       virtual list when media frames resized on classify,
       shifting the viewport; stable gutter stops width jumps
       when the scrollbar appears. */
    html { scrollbar-gutter: stable; }
    main li:has(> [role="article"]),
    [data-testid="cellInnerDiv"] {
      overflow-anchor: none !important;
    }
  `;
  const style = document.createElement('style');
  style.id = LAYOUT_STYLE_ID;
  style.textContent = css;
  appendToDocument(style);
}

const READING_STYLE_ID = 'omx-reading-style';

const FONT_STACKS: Record<FontFamily, string> = {
  system: '-apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  pingfang: '"PingFang SC", "Microsoft YaHei", sans-serif',
  yahei: '"Microsoft YaHei", "PingFang SC", sans-serif',
  noto: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: 'Georgia, "Songti SC", "SimSun", serif',
};

/** Reading typography: font size / line height / family on post text, plus the
 *  text column max width. Independent of the layout toggle. */
export function applyReading(reading: ReadingSettings, layout: LayoutSettings): void {
  if (!document.documentElement) {
    whenDocumentRoot('applyReading', () => applyReading(reading, layout));
    return;
  }
  const old = document.getElementById(READING_STYLE_ID);
  if (old) old.remove();
  if (!getSettings().enabled) return;
  const family = FONT_STACKS[reading.fontFamily] ?? FONT_STACKS.system;
  // The text column width has two modes:
  //  - Follow-centre (default) with layout tuning on: the timeline
  //    already fills the centre column via the flex layout rules
  //    (timeline column flex:1 1 0, nested caps cleared), so the
  //    reading layer only re-asserts width:100% / no cap / no auto
  //    margins on the tweet-list wrapper and must not re-cap it to
  //    a centred narrower box.
  //  - Independent reading width (follow off, or layout off): cap
  //    the tweet-list wrapper at the px reading width and centre it
  //    with auto margins. This applies even under center-fill /
  //    full-width: an explicit narrower reading width is the user's
  //    choice and wins over the fill variants.
  // The wrapper is located by the section it holds (the div whose
  // direct child is the tweet-list section). The guarded selectors
  // mirror each layout structure's cap-clearing path with an extra
  // html attribute so their specificity beats the layout layer's
  // max-width:none (flex column-descendant rule / grid main-div
  // rule) when layout is on; the plain selector covers layout-off
  // and non-sidebar pages. In the grid layout the fill branch's
  // width:100% / no-cap / no-auto-margin simply agrees with the
  // grid rules, so follow-centre cannot reintroduce blanks there.
  const follow = reading.contentFollowCenter !== false;
  const fillTimeline = Boolean(layout?.enabled && follow);
  const contentWidthValue =
    fillTimeline && !layout.hideSidebar
      ? `var(--omx-center-width, ${reading.contentWidth}px)`
      : `${reading.contentWidth}px`;
  const textWrapper = 'main div:has(> section:has([role="article"], article[data-testid="tweet"]))';
  const guardedTextWrapper =
    'html[data-omx-align] main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child) div:has(> section:has([role="article"], article[data-testid="tweet"]))';
  const gridGuardedTextWrapper =
    'html[data-omx-align] [data-omx-layout-inner]:has(> aside) > main div:has(> section:has([role="article"], article[data-testid="tweet"]))';
  // fontSize 0 = follow X: no size override. Line-height/family
  // still apply when explicitly non-default, but the untouched
  // defaults (1.6/system) must not override X's own metrics
  // (smallest档 is 14px/18px, not 14px/1.6).
  const typoDecls = [
    reading.fontSize > 0 ? 'font-size: var(--omx-reading-font-size) !important;' : '',
    reading.fontSize > 0 || reading.lineHeight !== 1.6
      ? 'line-height: var(--omx-reading-line-height) !important;'
      : '',
    reading.fontSize > 0 || reading.fontFamily !== 'system'
      ? 'font-family: var(--omx-reading-font-family) !important;'
      : '',
  ].filter(Boolean).join('\n      ');
  const css = `
    :root {
      ${reading.fontSize > 0 ? `--omx-reading-font-size: ${reading.fontSize}px;` : ''}
      --omx-reading-line-height: ${reading.lineHeight};
      --omx-reading-font-family: ${family};
      --omx-reading-content-width: ${contentWidthValue};
    }
    ${typoDecls ? `[data-testid="tweetText"],
    div[dir="auto"].text-body.font-normal,
    div[dir="auto"][class~="whitespace-pre-wrap"].font-normal {
      ${typoDecls}
    }` : '/* follow X typography */'}
    [data-testid="tweetText"] p { margin-bottom: 0.5em !important; }
    ${
      fillTimeline
        ? `${textWrapper},
    ${guardedTextWrapper},
    ${gridGuardedTextWrapper} {
      width: 100% !important;
      max-width: none !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }`
        : `${textWrapper},
    ${guardedTextWrapper},
    ${gridGuardedTextWrapper} {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }`
    }
  `;
  const style = document.createElement('style');
  style.id = READING_STYLE_ID;
  style.textContent = css;
  appendToDocument(style);
}

// Eye-care filter, colors from the "绿黄黑护眼模式" userscript
// (green #C7EDCC / yellow #CFB988 / dark #000000, each at its own
// opacity, default 0.3). A fixed full-screen tint overlay: green and
// yellow use multiply so dark content and video keep their depth,
// dark is a plain translucent black. pointer-events:none so it never
// blocks clicks; z-index sits below the Oh My X panel (2147482999+)
// so the panel itself stays untinted.
const EYE_CARE_OVERLAY_ID = 'omx-eye-care-overlay';
const EYE_CARE_COLORS: Record<EyeCareMode, string> = {
  green: '#C7EDCC',
  yellow: '#CFB988',
  dark: '#000000',
};

export function applyEyeCare(): void {
  const settings = getSettings();
  const s = settings.eyeCare;
  let el = document.getElementById(EYE_CARE_OVERLAY_ID);
  if (!settings.enabled || !s || !s.enabled) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = EYE_CARE_OVERLAY_ID;
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;pointer-events:none;z-index:2147482900;';
  }
  // Same <head> trap as #omx-top: a fixed overlay inside <head>
  // never renders. Keep it in <body>, deferring until body
  // exists (whenDocumentRoot alone fires on <html>, pre-body).
  if (el.parentElement !== document.body) {
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', () => applyEyeCare(), { once: true });
      return;
    }
    document.body.appendChild(el);
  }
  const mode: EyeCareMode = EYE_CARE_COLORS[s.mode] ? s.mode : 'green';
  el.style.backgroundColor = EYE_CARE_COLORS[mode];
  el.style.mixBlendMode = mode === 'dark' ? 'normal' : 'multiply';
  el.style.transition = 'background-color 0.2s, opacity 0.2s';
  el.style.opacity = String(
    s.opacities && typeof s.opacities[mode] === 'number' ? s.opacities[mode] : 0.3,
  );
}

export function startEyeCare(): void {
  applyEyeCare();
  onSettingsChange(() => applyEyeCare());
}

const APPEARANCE_STYLE_ID = 'omx-appearance-style';
const CUSTOM_CSS_ID = 'omx-custom-css';

/** 观感：圆角、密度、边框、强调色、头像形状，以及自定义 CSS。 */
export function applyAppearance(a: AppearanceSettings): void {
  if (!document.documentElement) {
    whenDocumentRoot('applyAppearance', () => applyAppearance(a));
    return;
  }
  const old = document.getElementById(APPEARANCE_STYLE_ID);
  if (old) old.remove();
  if (!getSettings().enabled) {
    // Custom CSS is page-facing too; drop it with the master off.
    document.getElementById(CUSTOM_CSS_ID)?.remove();
    return;
  }
  const css = `
    :root { --omx-ui-accent: ${a.accent}; }
    [data-testid="tweetPhoto"] img,
    [data-testid="tweetPhoto"] video,
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"],
    .omx-media-frame video { border-radius: ${a.radius}px !important; }
    ${a.density === 'compact' ? '[data-testid="cellInnerDiv"] article, [role="article"] > article { padding-top: 8px !important; padding-bottom: 8px !important; }' : ''}
    ${a.borders ? '' : '[data-testid="cellInnerDiv"], [role="article"], [role="article"] > article { border-bottom: 0 !important; }'}
    [data-testid="Tweet-User-Avatar"] img,
    [data-testid="UserAvatar-Container"] img,
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/profile_images/"] { border-radius: ${a.avatar === 'rounded' ? '12px' : '50%'} !important; }
    /* Accent links only: tabs (unselected went accent-blue),
       profile join/count links (following/followers went blue)
       and header/nav links keep native colour. */
    [data-testid="primaryColumn"] a[href]:not([role="link"]):not([role="tab"]):not(:has(time)):not([href$="/following"]):not([href$="/followers"]):not([href$="/verified_followers"]),
    main a[href]:not([role="link"]):not([role="tab"]):not(:has(time)):not([href$="/following"]):not([href$="/followers"]):not([href$="/verified_followers"]) { color: var(--omx-ui-accent); }
    main header a[href], main nav a[href] { color: inherit !important; }
    [data-testid="primaryColumn"] [role="tab"][aria-selected="true"],
    main [role="tab"][aria-selected="true"] { color: var(--omx-ui-accent) !important; }
  `;
  const style = document.createElement('style');
  style.id = APPEARANCE_STYLE_ID;
  style.textContent = css;
  appendToDocument(style);

  const custom = document.getElementById(CUSTOM_CSS_ID);
  if (custom) custom.remove();
  if (a.customCss.trim()) {
    const s = document.createElement('style');
    s.id = CUSTOM_CSS_ID;
    s.textContent = a.customCss;
    appendToDocument(s);
  }
}
