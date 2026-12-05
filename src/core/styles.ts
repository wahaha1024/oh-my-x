import type { AppearanceSettings, FontFamily, LayoutSettings, ReadingSettings, ThemeMode } from './types';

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
  z-index: 2147483002;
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

.omx-layout-editor { margin: 6px 0 12px; }
.omx-layout-editor-hint { font-size: 11px; color: var(--omx-faint); margin-bottom: 6px; }
.omx-stage {
  display: flex;
  height: 90px;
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
.omx-lane-hide {
  position: absolute; top: 4px; right: 4px;
  width: 18px; height: 18px; padding: 0; line-height: 1;
  border: 1px solid var(--omx-line); background: transparent; color: var(--omx-faint);
  border-radius: 3px; cursor: pointer; font-size: 11px;
}
.omx-lane-hide:hover { color: var(--omx-danger); border-color: var(--omx-danger); }
.omx-divider {
  width: 8px;
  flex: none;
  position: relative;
  cursor: col-resize;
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
.omx-divider:hover::after, .omx-divider.is-dragging::after { background: var(--omx-accent); }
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
    root.removeAttribute('data-omx-align');
    root.removeAttribute('data-omx-full-media');
    return;
  }
  root.setAttribute('data-omx-hide-sidebar', layout.hideSidebar ? '1' : '0');
  root.setAttribute('data-omx-hide-left', layout.hideLeft ? '1' : '0');
  root.setAttribute('data-omx-align', layout.align);
  root.setAttribute('data-omx-full-media', layout.fullWidthMedia ? '1' : '0');
  const css = `
    :root {
      --omx-left-width: ${layout.leftWidth}px;
      --omx-right-width: ${layout.rightWidth}px;
      --omx-center-width: ${layout.centerWidth}px;
      --omx-right-gap: ${layout.rightGap}px;
      --omx-image-scale: ${layout.imageScale};
    }

    /* The layout root is tagged by layout.ts: the smallest ancestor that holds
       both the left nav and the timeline. */
    [data-omx-layout-root] {
      justify-content: flex-start !important;
      align-items: flex-start !important;
      max-width: 100vw !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }
    /* Centre alignment. The sidebar is positioned independently by X, so
       justify:center only centres nav+timeline; pad the root instead so the
       full three-column block is centred. */
    html[data-omx-align="center"]:not([data-omx-hide-sidebar="1"]) [data-omx-layout-root] {
      justify-content: flex-start !important;
      padding-left: max(0px, calc((100vw - var(--omx-left-width) - var(--omx-center-width) - var(--omx-right-width)) / 2)) !important;
    }
    html[data-omx-align="center"][data-omx-hide-left="1"]:not([data-omx-hide-sidebar="1"]) [data-omx-layout-root] {
      padding-left: max(0px, calc((100vw - var(--omx-center-width) - var(--omx-right-width)) / 2)) !important;
    }

    /* Left navigation. */
    header[role="banner"] {
      flex: 0 0 var(--omx-left-width) !important;
      width: var(--omx-left-width) !important;
      min-width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    header[role="banner"] > div,
    header[role="banner"] nav {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }

    /* Center column. */
    main[role="main"] {
      flex: 0 0 auto !important;
      width: var(--omx-center-width) !important;
      max-width: var(--omx-center-width) !important;
    }
    [data-testid="primaryColumn"] {
      width: var(--omx-center-width) !important;
      min-width: 0 !important;
      max-width: var(--omx-center-width) !important;
    }
    /* Right sidebar. */
    [data-testid="sidebarColumn"] {
      flex: 0 0 var(--omx-right-width) !important;
      width: var(--omx-right-width) !important;
      max-width: var(--omx-right-width) !important;
    }

    /* Sidebar hidden: center grows, leaving a tunable gap on the right. */
    html[data-omx-hide-sidebar="1"] [data-testid="sidebarColumn"] { display: none !important; }
    html[data-omx-hide-sidebar="1"] main[role="main"] {
      flex: 1 1 auto !important;
      width: auto !important;
      max-width: calc(100% - var(--omx-left-width) - var(--omx-right-gap)) !important;
    }
    html[data-omx-hide-sidebar="1"] [data-testid="primaryColumn"] {
      width: 100% !important;
      max-width: none !important;
    }
    /* 隐藏右栏时正文铺满主列，右侧只留 rightGap。
       X 的 main 是列向 flex 且 align-items:flex-start，子元素只按内容自然宽度
       排布，右侧会空出一段；强制拉伸到 main 全宽。 */
    html[data-omx-hide-sidebar="1"] main[role="main"] > div {
      align-self: stretch !important;
      width: 100% !important;
    }
    html[data-omx-hide-sidebar="1"] [data-testid="primaryColumn"] > div:first-child > div:last-child {
      max-width: none !important;
    }

    /* Left nav hidden: center starts at the left edge. */
    html[data-omx-hide-left="1"] header[role="banner"] { display: none !important; }
    html[data-omx-hide-left="1"][data-omx-hide-sidebar="1"] main[role="main"] {
      max-width: calc(100% - var(--omx-right-gap)) !important;
    }

    /* Full-width media: photos fill the (possibly wide) post column. */
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] { max-width: 100% !important; }
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] img { width: 100% !important; height: auto !important; }

    /* Media scaling. */
    [data-testid="tweetPhoto"] img,
    [data-testid="tweetPhoto"] video {
      transform: scale(var(--omx-image-scale));
      transform-origin: center top;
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
export function applyReading(reading: ReadingSettings): void {
  const old = document.getElementById(READING_STYLE_ID);
  if (old) old.remove();
  const family = FONT_STACKS[reading.fontFamily] ?? FONT_STACKS.system;
  const css = `
    :root {
      --omx-reading-font-size: ${reading.fontSize}px;
      --omx-reading-line-height: ${reading.lineHeight};
      --omx-reading-font-family: ${family};
      --omx-reading-content-width: ${reading.contentWidth}px;
    }
    [data-testid="tweetText"] {
      font-size: var(--omx-reading-font-size) !important;
      line-height: var(--omx-reading-line-height) !important;
      font-family: var(--omx-reading-font-family) !important;
    }
    [data-testid="tweetText"] p { margin-bottom: 0.5em !important; }
    [data-testid="primaryColumn"] > div:first-child > div:last-child {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `;
  const style = document.createElement('style');
  style.id = READING_STYLE_ID;
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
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
