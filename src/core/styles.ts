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
#${ROOT_ID} {
  --omx-bg: #131417;
  --omx-surface: #1a1c21;
  --omx-surface-2: #21242b;
  --omx-line: #2b2e36;
  --omx-line-strong: #3a3e48;
  --omx-text: #e8e9ec;
  --omx-muted: #9aa0ab;
  --omx-faint: #6c727d;
  --omx-accent: #f0a04b;
  --omx-accent-ink: #1a1206;
  --omx-ok: #56b980;
  --omx-warn: #d8a03d;
  --omx-danger: #e5645c;
  --omx-radius: 4px;
  --omx-font: ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --omx-mono: ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace;
  position: fixed;
  z-index: 2147483000;
  right: 18px;
  top: 18px;
  font-family: var(--omx-font);
  font-size: 13px;
  line-height: 1.5;
  color: var(--omx-text);
  -webkit-font-smoothing: antialiased;
}

#${ROOT_ID}[data-theme="light"] {
  --omx-bg: #f7f7f4;
  --omx-surface: #ffffff;
  --omx-surface-2: #f0f0ec;
  --omx-line: #e2e1dc;
  --omx-line-strong: #cfcec8;
  --omx-text: #1b1b19;
  --omx-muted: #66665f;
  --omx-faint: #8a8a82;
  --omx-accent: #b45309;
  --omx-accent-ink: #fff7ed;
  --omx-ok: #2f7d52;
  --omx-warn: #9a6b12;
  --omx-danger: #b3362f;
}

#${ROOT_ID} * { box-sizing: border-box; }

.omx-badge {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  background: var(--omx-surface);
  color: var(--omx-accent);
  border: 1px solid var(--omx-line-strong);
  border-radius: 50%;
  font-family: var(--omx-mono);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.02em;
  cursor: grab;
  user-select: none;
  touch-action: none;
  box-shadow: 0 6px 20px rgba(0,0,0,.28);
  opacity: .42;
  transition: opacity .16s ease, border-color .14s ease, transform .14s ease;
}
.omx-badge:hover,
.omx-badge:focus-visible,
.omx-badge.omx-dragging {
  opacity: 1;
  border-color: var(--omx-accent);
  transform: translateY(-1px);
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
  background: var(--omx-bg);
  border: 1px solid var(--omx-line-strong);
  border-radius: var(--omx-radius);
  box-shadow: 0 18px 48px rgba(0,0,0,.42);
  overflow: hidden;
  animation: omx-in .16s ease-out;
}
.omx-panel[data-side="right"] { right: 0; left: auto; }
.omx-panel[data-side="left"] { left: 0; right: auto; }
.omx-panel[data-vert="up"] { bottom: 56px; top: auto; }
.omx-panel[data-vert="down"] { top: 56px; bottom: auto; }
.omx-panel[hidden] { display: none; }
@keyframes omx-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .omx-panel { animation: none; } }

.omx-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--omx-line);
  background: var(--omx-surface);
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

.omx-tabs { display: flex; gap: 2px; padding: 6px 8px 0; background: var(--omx-surface); }
.omx-tab {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-muted);
  font: inherit;
  font-size: 12px;
  padding: 7px 10px 8px;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.omx-tab[aria-selected="true"] { color: var(--omx-text); border-bottom-color: var(--omx-accent); }
.omx-tab:hover { color: var(--omx-text); }

.omx-body { overflow: auto; padding: 10px 12px 14px; }
.omx-body::-webkit-scrollbar { width: 8px; }
.omx-body::-webkit-scrollbar-thumb { background: var(--omx-line-strong); border-radius: 4px; }

.omx-toolbar { display: flex; gap: 6px; margin-bottom: 8px; }
.omx-input, .omx-select, .omx-textarea {
  width: 100%;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid var(--omx-line);
  border-radius: var(--omx-radius);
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
  border: 1px solid var(--omx-line-strong);
  background: var(--omx-surface);
  color: var(--omx-text);
  font: inherit;
  font-size: 12px;
  padding: 5px 10px;
  border-radius: var(--omx-radius);
  cursor: pointer;
  white-space: nowrap;
}
.omx-btn:hover { border-color: var(--omx-accent); }
.omx-btn:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 1px; }
.omx-btn[data-variant="accent"] { background: var(--omx-accent); color: var(--omx-accent-ink); border-color: var(--omx-accent); }
.omx-btn[data-variant="danger"] { color: var(--omx-danger); border-color: var(--omx-line-strong); }
.omx-btn[data-variant="ghost"] { background: transparent; border-color: transparent; color: var(--omx-muted); }
.omx-btn[data-variant="ghost"]:hover { color: var(--omx-text); }

.omx-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.omx-chip {
  appearance: none;
  border: 1px solid var(--omx-line);
  background: transparent;
  color: var(--omx-muted);
  font: inherit;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 999px;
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
  right: 18px;
  bottom: 150px;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--omx-line-strong);
  background: var(--omx-surface);
  color: var(--omx-accent);
  font-size: 18px;
  cursor: pointer;
  opacity: .55;
  box-shadow: 0 6px 20px rgba(0,0,0,.28);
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
}
.omx-lightbox[hidden] { display: none; }
.omx-lb-img {
  max-width: 92vw;
  max-height: 92vh;
  user-select: none;
  transition: transform .08s linear;
}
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
   tweet keeps X's own theme colours. Stacking: panel <=3002 < popup
   3003 < lightbox 3004, so photos inside the popup still open the
   lightbox above it.
   Glass look (from the Liquid Glass UI library, CSS-only tier):
   tint 0.6 + blur 10.25px + saturate 1.5, 38px radius, backdrop
   dim 0.3, spring-like rise. No JS engine, no dependency. */
.omx-tweet-popup {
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
  width: 50vw;
  max-width: 92vw;
  height: 75vh;
  max-height: 75vh;
  display: flex;
  flex-direction: column;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid rgba(128, 128, 128, .4);
  border-radius: 38px;
  overflow: hidden;
  box-shadow: 0 16px 48px rgba(0, 0, 0, .45);
  font-family: var(--omx-font);
  backdrop-filter: blur(10.25px) saturate(1.5);
  -webkit-backdrop-filter: blur(10.25px) saturate(1.5);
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
  opacity: .65;
  font-size: 18px;
  line-height: 1;
  padding: 4px 8px;
  cursor: pointer;
  flex: none;
}
.omx-tp-close:hover { opacity: 1; }
.omx-tp-body { overflow-y: auto; flex: 1; min-height: 0; }
/* The cloned action bar is a copy of X's own buttons; React never
   wires them up inside the popup, so make them inert rather than
   letting users click dead buttons. */
.omx-tp-body [role="group"] { pointer-events: none; }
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
.omx-tp-comment-meta {
  display: flex;
  gap: 14px;
  margin-top: 6px;
  font-size: 12px;
  opacity: .6;
}
.omx-tp-comments-more {
  display: block;
  width: 100%;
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
.omx-tp-comments-more:disabled { opacity: .5; cursor: default; }
.omx-tp-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-end;
  padding: 10px 14px;
  border-top: 1px solid rgba(128, 128, 128, .35);
  flex: none;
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
.omx-item-actions { display: flex; flex-direction: column; gap: 3px; align-items: flex-end; }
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
.omx-range:disabled { opacity: .4; }
/* Typeable number next to a range slider (image scale): narrow, mono,
   right-aligned so an exact percentage can be typed in. */
.omx-number { width: 58px; flex: none; background: var(--omx-surface); color: var(--omx-text); border: 1px solid var(--omx-line); border-radius: var(--omx-radius); font-family: var(--omx-mono); font-size: 11px; padding: 4px 6px; text-align: right; }
.omx-number:focus { outline: none; border-color: var(--omx-accent); }

.omx-layout-editor { margin: 6px 0 12px; }
.omx-layout-editor-hint { font-size: 11px; color: var(--omx-faint); margin-bottom: 6px; }
.omx-stage {
  display: flex;
  height: 104px;
  border: 1px solid var(--omx-line-strong);
  border-radius: var(--omx-radius);
  overflow: hidden;
  background: var(--omx-surface);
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
/* Manual width entry: click the number, type px, Enter/blur to apply. */
.omx-lane-num {
  width: 58px;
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
  width: 18px; height: 18px; padding: 0; line-height: 1;
  border: 1px solid var(--omx-line); background: transparent; color: var(--omx-faint);
  border-radius: 3px; cursor: pointer; font-size: 11px;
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
  bottom: 74px;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid var(--omx-line-strong);
  border-left: 3px solid var(--omx-accent);
  border-radius: var(--omx-radius);
  padding: 7px 11px;
  font-size: 12px;
  box-shadow: 0 10px 30px rgba(0,0,0,.35);
  animation: omx-in .14s ease-out;
  z-index: 2147483001;
}

.omx-health {
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--omx-warn);
  background: rgba(216, 160, 61, .12);
  border-bottom: 1px solid var(--omx-line);
}

.omx-hidden-placeholder {
  padding: 6px 16px;
  font-size: 12px;
  color: #71767b;
  background: rgba(127, 127, 127, .08);
  border-bottom: 1px solid rgba(127, 127, 127, .2);
  cursor: pointer;
}
.omx-hidden-placeholder:hover { color: #1d9bf0; }

.omx-inline-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-faint);
  font: inherit;
  font-size: 12px;
  padding: 3px 6px;
  border-radius: var(--omx-radius);
  cursor: pointer;
}
.omx-inline-btn:hover { color: var(--omx-accent); background: var(--omx-surface-2); }

@media (max-width: 700px) {
  .omx-panel { position: fixed; inset: 8px; width: auto; max-height: none; bottom: 8px; }
  .omx-lb-img { max-width: 100vw; max-height: 100vh; }
}
@media (max-width: 520px) {
  #${ROOT_ID} { left: 10px; bottom: 10px; }
  .omx-panel { width: calc(100vw - 20px); }
}
`;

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
  (document.head || document.documentElement).appendChild(style);
}

export function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function applyLayout(layout: LayoutSettings): void {
  const old = document.getElementById(LAYOUT_STYLE_ID);
  if (old) old.remove();
  const root = document.documentElement;
  if (!layout.enabled) {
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
  // Center fill: with both side columns shown, the middle column takes
  // whatever width is left between them instead of its fixed width, so
  // the text uses the whole middle region and no blank is left outside
  // the three-column block.
  const centerFill = layout.centerFill !== false && !fullWidth && !layout.hideSidebar;
  // The inner grid only spans the centre+right share of the page, so its
  // two tracks are those percentages re-based to the inner container.
  // Using container percentages (instead of vw) keeps the three columns
  // summing to exactly the available width even with a scrollbar.
  const centerRightTotal = layout.centerPct + layout.rightPct;
  const innerCenterPct =
    centerRightTotal > 0 ? ((layout.centerPct / centerRightTotal) * 100).toFixed(4) : '100';
  const innerRightPct =
    centerRightTotal > 0 ? ((layout.rightPct / centerRightTotal) * 100).toFixed(4) : '0';
  root.setAttribute('data-omx-hide-sidebar', hideSidebar ? '1' : '0');
  root.setAttribute('data-omx-hide-left', hideLeft ? '1' : '0');
  root.setAttribute('data-omx-full-width', fullWidth ? '1' : '0');
  root.setAttribute('data-omx-center-fill', centerFill ? '1' : '0');
  root.setAttribute('data-omx-align', layout.align);
  root.setAttribute('data-omx-full-media', layout.fullWidthMedia ? '1' : '0');
  const css = `
    :root {
      /* Column widths are viewport percentages (three sum to 100),
         so the layout scales with the window instead of fixed px. */
      --omx-left-width: ${layout.leftPct}vw;
      --omx-right-width: ${layout.rightPct}vw;
      --omx-center-width: ${layout.centerPct}vw;
      --omx-right-gap: ${layout.rightGap}px;
      --omx-image-scale: ${layout.imageScale};
      --omx-image-max-height: ${layout.imageMaxHeight}vh;
    }

    /* The layout containers are tagged by layout.ts. Current X is two
       nested grids, not the old flexbox shell:
         page container  [data-omx-layout-page]  (defines
           --x-main-column-width, overall max-width)
           └─ outer grid  [data-omx-layout-root]  (left rail + inner grid)
                └─ inner grid  [data-omx-layout-inner]  (main + aside)
       Column widths are set with grid-template-columns, and the centre
       width is also pushed into X's own --x-main-column-width variable
       (main's max-width comes from it). */
    [data-omx-layout-page] {
      --x-main-column-width: var(--omx-center-width) !important;
      max-width: 100vw !important;
      margin-left: 0 !important;
      margin-right: auto !important;
    }
    /* Centre alignment: the page container is mx-auto by X, so letting
       both margins stay auto centres the whole three-column block. */
    html[data-omx-align="center"] [data-omx-layout-page] {
      margin-left: auto !important;
      margin-right: auto !important;
    }
    /* Outer grid: left rail + inner grid. Container percentages make
       the two tracks sum to the available width (no scrollbar drift). */
    [data-omx-layout-root] {
      grid-template-columns: ${layout.leftPct}% ${100 - layout.leftPct}% !important;
      max-width: 100vw !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }
    /* Inner grid: centre + right, as shares of the inner container. */
    [data-omx-layout-inner] {
      grid-template-columns: ${innerCenterPct}% ${innerRightPct}% !important;
      min-width: 0 !important;
    }

    /* Left rail: the outer grid's first child wraps the sticky nav.
       Cap the wrapper chain so a narrow left width is not overflowed
       by X's own 256px rail width. */
    [data-omx-layout-root] > div:first-child,
    [data-omx-layout-root] > div:first-child > div {
      width: var(--omx-left-width) !important;
      min-width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    nav[aria-label="主要"] {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }

    /* Center column: <main> is a grid item, so let it stretch to its
       track instead of giving it an explicit width/max-width. The old
       explicit pair let the timeline wrapper below collapse to a
       0-width, auto-margined box (posts invisible) even though main
       itself measured correctly. --x-timeline-max-width:none removes
       X's 600px timeline cap so posts fill the centre column. */
    main {
      flex-grow: 1 !important;
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
      justify-self: stretch !important;
      --x-timeline-max-width: none !important;
    }
    /* Inner containers must stretch with main; X sizes some of them
       shrink-to-fit / capped, which is what left the timeline at 0. */
    main > div,
    main > div > div {
      align-self: stretch !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: none !important;
    }
    /* The timeline wrapper must not be centred as a capped box. An
       independent narrower reading width (applyReading, follow off)
       re-adds the cap + auto margins with a more specific selector. */
    main > div > div:last-child {
      margin-left: 0 !important;
      margin-right: 0 !important;
    }
    /* Right sidebar: <aside> is main's sibling and the inner grid's
       second item. Stretch it to its track the same way; min-width:0
       stops its content's automatic minimum size from widening it. */
    [data-omx-layout-inner] > aside {
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
      justify-self: stretch !important;
    }
    /* Sidebar inner wrapper/cards: fill the column, never overflow it.
       A percentage cap (not the old vw width) tracks the actual cell. */
    [data-omx-layout-inner] > aside > div {
      width: auto !important;
      min-width: 0 !important;
      max-width: 100% !important;
    }
    [data-omx-layout-inner] > aside div {
      max-width: 100% !important;
    }

    /* Sidebar hidden: centre grows, leaving only the tunable rightGap.
       The gap is a grid track size, not a max-width on main, so main
       still stretches (and its timeline fills it) in the stretch model. */
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner] > aside { display: none !important; }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner] {
      grid-template-columns: minmax(0, calc(100% - var(--omx-right-gap))) !important;
    }
    html[data-omx-hide-sidebar="1"] main {
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
      justify-self: stretch !important;
      --x-timeline-max-width: none !important;
    }
    /* 隐藏右栏时正文铺满主列，右侧只留 rightGap。
       X 的 main 是列向 flex，子元素只按内容自然宽度排布，右侧会空出
       一段；强制拉伸到 main 全宽。 */
    html[data-omx-hide-sidebar="1"] main > div {
      align-self: stretch !important;
      width: 100% !important;
      min-width: 0 !important;
    }
    html[data-omx-hide-sidebar="1"] main > div:first-child > div:last-child {
      max-width: none !important;
    }
    /* Same, located by content instead of position: on pages whose
       centre has extra wrappers (History's title/tabs rows),
       :last-child can point at the wrong div. The list container is
       the div holding the post cells. */
    html[data-omx-hide-sidebar="1"] main > div:first-child > div:has(article) {
      max-width: none !important;
    }
    /* Same, located by the section it holds: on History the 600px cap
       lives on the div directly above the tweet-list section, which
       neither selector above reaches (diagnosed live: the capped div
       is the one whose direct child is the section). */
    html[data-omx-hide-sidebar="1"] main div:has(> section:has(article)) {
      max-width: none !important;
    }

    /* Center fill: with both side columns shown, the middle column takes
       the remaining width between them instead of its fixed share.
       The aside keeps its re-based share of the inner grid; main
       stretches in the flexible track (no explicit width/max-width). */
    html[data-omx-center-fill="1"] [data-omx-layout-inner] {
      grid-template-columns: minmax(0, 1fr) ${innerRightPct}% !important;
    }
    /* With the left rail also hidden the inner grid spans the whole
       page, so the aside share is simply rightPct of the container. */
    html[data-omx-center-fill="1"][data-omx-hide-left="1"] [data-omx-layout-inner] {
      grid-template-columns: minmax(0, 1fr) ${layout.rightPct}% !important;
    }
    html[data-omx-center-fill="1"] main {
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
      justify-self: stretch !important;
      --x-timeline-max-width: none !important;
    }
    html[data-omx-center-fill="1"] main > div {
      align-self: stretch !important;
      width: 100% !important;
      min-width: 0 !important;
    }
    html[data-omx-center-fill="1"] main > div:first-child > div:last-child {
      max-width: none !important;
    }
    /* Located by content, see the hide-sidebar note above. */
    html[data-omx-center-fill="1"] main > div:first-child > div:has(article) {
      max-width: none !important;
    }
    /* Same, located by the section it holds: on History the 600px cap
       lives on the div directly above the tweet-list section, which
       neither selector above reaches (diagnosed live: the capped div
       is the one whose direct child is the section). */
    html[data-omx-center-fill="1"] main div:has(> section:has(article)) {
      max-width: none !important;
    }

    /* Left nav hidden: centre starts at the left edge. The outer grid
       becomes a single column holding only the inner grid, whose
       centre/right shares then expand to fill the whole container
       (center-fill + hide-left re-bases the aside share above, and
       hide-sidebar keeps only the rightGap track). */
    html[data-omx-hide-left="1"] [data-omx-layout-root] > div:first-child { display: none !important; }
    html[data-omx-hide-left="1"] [data-omx-layout-root] {
      grid-template-columns: minmax(0, 1fr) !important;
    }

    /* Full-width reading: both side columns are hidden (see the
       effective hide flags above) and the post column uses the whole
       viewport, leaving only a 16px margin on each side (padding on
       the grid, not a max-width on main). Placed after the rules
       above so it wins at equal specificity. */
    html[data-omx-full-width="1"] [data-omx-layout-root] {
      box-sizing: border-box !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
      grid-template-columns: minmax(0, 1fr) !important;
    }
    html[data-omx-full-width="1"] [data-omx-layout-inner] {
      grid-template-columns: minmax(0, 1fr) !important;
    }
    html[data-omx-full-width="1"] main {
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
      justify-self: stretch !important;
      --x-timeline-max-width: none !important;
    }
    html[data-omx-full-width="1"] main > div {
      align-self: stretch !important;
      width: 100% !important;
      min-width: 0 !important;
    }
    html[data-omx-full-width="1"] main > div:first-child > div:last-child {
      max-width: none !important;
    }
    /* Located by content, see the hide-sidebar note above. */
    html[data-omx-full-width="1"] main > div:first-child > div:has(article) {
      max-width: none !important;
    }
    /* Same, located by the section it holds: on History the 600px cap
       lives on the div directly above the tweet-list section, which
       neither selector above reaches (diagnosed live: the capped div
       is the one whose direct child is the section). */
    html[data-omx-full-width="1"] main div:has(> section:has(article)) {
      max-width: none !important;
    }

    /* Full-width media: photos fill the (possibly wide) post column. */
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] { max-width: 100% !important; }
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] img { width: 100% !important; height: auto !important; }
    html[data-omx-full-media="1"] div:has(> [data-testid="tweetPhoto"]) { width: 100% !important; }
    html[data-omx-full-media="1"] :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) { width: 100% !important; }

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
       The cap is a max-width, not a width (v0.9.13): a percentage width
       on this frame resolves against its containing block, which for a
       portrait photo on a status page is a shrink-to-fit <a> whose own
       width is decided by this frame — a circular dependency whose only
       fixed point is 0, so the photo collapsed to width 0 and left a
       blank 458px-tall gap (2026-12-09, Karl_13jh tweet). A max-width
       only shrinks frames wider than the cap and leaves X's natural
       width alone when it is already smaller, so it cannot collapse. */
    :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]):not(.omx-multi-photo) {
      max-width: min(calc(var(--omx-image-scale) * 100%), 100%) !important;
      margin-inline: auto !important;
    }
    /* The direct parent of the photo no longer sets the width (it used
       to, and that is what cropped the sides); it just fills the frame.
       Keep the absolute-centering pins so a single photo stays centred
       inside the narrowed frame. */
    div:has(> [data-testid="tweetPhoto"]) {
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
    /* The photo container must not paint its own background: with
       contain the photo no longer fills its cell, so any background
       colour X puts on the frame / photo / wrapper shows through as a
       pale blue block around the image (and reads as a blue area on
       hover). Transparent lets the page background show instead, so
       the gap around a portrait photo is invisible rather than a
       coloured slab. (v0.9.14) */
    :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    [data-testid="tweetPhoto"],
    div:has(> [data-testid="tweetPhoto"]) {
      background-color: transparent !important;
    }
    /* Max photo height: a photo taller than this share of the viewport
       is capped (short photos are untouched — max-height only binds
       when taller). The value comes from the "图片最大高度" setting
       (--omx-image-max-height, default 50vh). */
    :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    [data-testid="tweetPhoto"] {
      max-height: var(--omx-image-max-height, 50vh) !important;
    }
  `;
  const style = document.createElement('style');
  style.id = LAYOUT_STYLE_ID;
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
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
  const old = document.getElementById(READING_STYLE_ID);
  if (old) old.remove();
  const family = FONT_STACKS[reading.fontFamily] ?? FONT_STACKS.system;
  // The text column width has two modes:
  //  - Follow-centre (default) with layout tuning on: the timeline
  //    fills the centre column (width:100%, no cap, no auto margins).
  //    Capping it to the centre width with margin:auto was part of the
  //    v0.9.17 collapse — the wrapper shrank to a 0-width centred box
  //    and posts vanished even though main measured correctly.
  //  - Independent reading width (follow off): keep the px cap +
  //    centering, so the user can read in a narrower column.
  // Full-width / centre-fill already fill via the layout rules, and
  // with layout tuning off the follow value falls back to the px
  // reading width (the layout variable is absent then).
  const follow = reading.contentFollowCenter !== false;
  const followCenter = follow && layout && !layout.hideSidebar;
  const contentWidthValue = followCenter
    ? `var(--omx-center-width, ${reading.contentWidth}px)`
    : `${reading.contentWidth}px`;
  const fillTimeline = Boolean(layout?.enabled && follow);
  const variantFills =
    layout?.fullWidth || (layout && layout.centerFill !== false && !layout.hideSidebar);
  const css = `
    :root {
      --omx-reading-font-size: ${reading.fontSize}px;
      --omx-reading-line-height: ${reading.lineHeight};
      --omx-reading-font-family: ${family};
      --omx-reading-content-width: ${contentWidthValue};
    }
    [data-testid="tweetText"] {
      font-size: var(--omx-reading-font-size) !important;
      line-height: var(--omx-reading-line-height) !important;
      font-family: var(--omx-reading-font-family) !important;
    }
    [data-testid="tweetText"] p { margin-bottom: 0.5em !important; }
    ${
      fillTimeline
        ? `main > div:first-child > div:last-child,
    main > div:first-child > div:has(article),
    main div:has(> section:has(article)) {
      width: 100% !important;
      max-width: none !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }`
        : variantFills
          ? ''
          : `main > div:first-child > div:last-child {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    main > div:first-child > div:has(article) {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    main div:has(> section:has(article)) {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }`
    }
  `;
  const style = document.createElement('style');
  style.id = READING_STYLE_ID;
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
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
  const s = getSettings().eyeCare;
  let el = document.getElementById(EYE_CARE_OVERLAY_ID);
  if (!s || !s.enabled) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = EYE_CARE_OVERLAY_ID;
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;pointer-events:none;z-index:2147482900;';
    (document.documentElement || document.body).appendChild(el);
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
  const old = document.getElementById(APPEARANCE_STYLE_ID);
  if (old) old.remove();
  const css = `
    :root { --omx-ui-accent: ${a.accent}; }
    [data-testid="tweetPhoto"] img,
    [data-testid="tweetPhoto"] video { border-radius: ${a.radius}px !important; }
    ${a.density === 'compact' ? '[data-testid="cellInnerDiv"] article { padding-top: 8px !important; padding-bottom: 8px !important; }' : ''}
    ${a.borders ? '' : '[data-testid="cellInnerDiv"] { border-bottom: 0 !important; }'}
    [data-testid="Tweet-User-Avatar"] img,
    [data-testid="UserAvatar-Container"] img { border-radius: ${a.avatar === 'rounded' ? '12px' : '50%'} !important; }
    [data-testid="primaryColumn"] a[href]:not([role="link"]) { color: var(--omx-ui-accent); }
    [data-testid="primaryColumn"] [role="tab"][aria-selected="true"] { color: var(--omx-ui-accent) !important; }
  `;
  const style = document.createElement('style');
  style.id = APPEARANCE_STYLE_ID;
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);

  const custom = document.getElementById(CUSTOM_CSS_ID);
  if (custom) custom.remove();
  if (a.customCss.trim()) {
    const s = document.createElement('style');
    s.id = CUSTOM_CSS_ID;
    s.textContent = a.customCss;
    (document.head || document.documentElement).appendChild(s);
  }
}
