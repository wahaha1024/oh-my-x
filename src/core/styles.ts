import type { LayoutSettings, ThemeMode } from './types';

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
  bottom: 18px;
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
  border-radius: var(--omx-radius);
  font-family: var(--omx-mono);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.02em;
  cursor: pointer;
  user-select: none;
  box-shadow: 0 8px 24px rgba(0,0,0,.28);
  transition: border-color .14s ease, transform .14s ease;
}
.omx-badge:hover { border-color: var(--omx-accent); transform: translateY(-1px); }
.omx-badge:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 2px; }

.omx-panel {
  position: absolute;
  right: 0;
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

@media (max-width: 520px) {
  #${ROOT_ID} { right: 10px; bottom: 10px; }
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
  if (!layout.enabled) {
    document.documentElement.style.removeProperty('--omx-left-width');
    document.documentElement.style.removeProperty('--omx-right-width');
    document.documentElement.style.removeProperty('--omx-center-width');
    document.documentElement.style.removeProperty('--omx-image-scale');
    return;
  }
  const css = `
    :root {
      --omx-left-width: ${layout.leftWidth}px;
      --omx-right-width: ${layout.rightWidth}px;
      --omx-center-width: ${layout.centerWidth}px;
      --omx-image-scale: ${layout.imageScale};
    }
    header[role="banner"] { width: var(--omx-left-width) !important; }
    header[role="banner"] > div { width: var(--omx-left-width) !important; }
    header[role="banner"] nav { width: var(--omx-left-width) !important; }
    [data-testid="primaryColumn"] {
      width: var(--omx-center-width) !important;
      max-width: var(--omx-center-width) !important;
      flex-basis: var(--omx-center-width) !important;
    }
    [data-testid="primaryColumn"] > div { max-width: var(--omx-center-width) !important; }
    [data-testid="sidebarColumn"] { width: var(--omx-right-width) !important; }
    [data-testid="sidebarColumn"] > div { width: var(--omx-right-width) !important; }
    ${layout.hideSidebar ? '[data-testid="sidebarColumn"] { display: none !important; }' : ''}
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
