import type { Settings } from './types';

const STORAGE_KEY = 'ohmyx.settings.v1';

// Default three-column ratio, from the user's screenshot (total 1225px):
// left 264px (21.6%) / center 655px (53.5%) / right 306px (25.0%).
export const DEFAULT_LAYOUT_WIDTHS = { leftWidth: 264, centerWidth: 655, rightWidth: 306, contentWidth: 655 };
// Previous defaults (v0.8.3 and earlier): untouched installs that still
// hold exactly these values are migrated to DEFAULT_LAYOUT_WIDTHS on
// load; a user who customised any width is left alone.
const OLD_LAYOUT_WIDTHS = { leftWidth: 275, centerWidth: 600, rightWidth: 350, contentWidth: 600 };

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  theme: 'auto',
  language: 'zh-CN',
  hotkeys: false,
  badge: { left: -1, top: -1 },
  reading: {
    fontSize: 15,
    lineHeight: 1.6,
    fontFamily: 'system',
    contentWidth: 655,
    contentFollowCenter: true,
    theme: 'follow',
    focusMode: false,
  },
  eyeCare: {
    enabled: false,
    mode: 'green',
    opacities: { green: 0.3, yellow: 0.3, dark: 0.3 },
  },
  appearance: {
    customCss: '',
    radius: 16,
    density: 'comfortable',
    borders: true,
    accent: '#1d9bf0',
    avatar: 'circle',
  },
  filter: {
    ads: true,
    adultSpam: true,
    adultSpamLevel: 'standard',
    whitelist: [],
    customBlockWords: [],
    excludeWords: [],
    hideForYouTimeline: false,
    hideGrokTweets: false,
    hideSuggestedContent: false,
    retweets: 'show',
    quoteTweets: 'show',
    highlightWords: [],
    minEngagement: 0,
  },
  download: {
    enabled: true,
    images: true,
    videos: true,
    gifs: true,
    zip: false,
    longPressSelect: true,
    lightbox: true,
    filenameTemplate: '{author}_{postId}_{index}',
    silent: false,
  },
  screenshot: {
    enabled: true,
    format: 'png',
    quality: 0.92,
    scale: 2,
  },
  posts: {
    enabled: false,
    maxRecords: 5000,
    autoCleanDays: 30,
    recordDetailPage: false,
  },
  layout: {
    enabled: false,
    fullWidth: false,
    centerFill: true,
    leftWidth: 264,
    rightWidth: 306,
    centerWidth: 655,
    contentWidth: 655,
    imageScale: 0.5,
    imageMaxHeight: 50,
    hideSidebar: false,
    hideLeft: false,
    rightGap: 16,
    navDensity: 'default',
    hideMetrics: false,
    align: 'left',
    fullWidthMedia: false,
  },
  popup: {
    enabled: true,
  },
  customJs: {
    enabled: false,
    url: '',
    code: '',
  },
};

type Listener = (settings: Settings) => void;

let cache: Settings | null = null;
const listeners = new Set<Listener>();

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep-merge stored values onto defaults so new keys always have a value. */
function merge<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) return (patch === undefined ? base : (patch as T));
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in out)) continue;
    out[key] = isObject(out[key]) ? merge(out[key], value) : value;
  }
  return out as T;
}

export function getSettings(): Settings {
  if (cache) return cache;
  let stored: unknown;
  try {
    stored = typeof GM_getValue === 'function' ? GM_getValue(STORAGE_KEY, undefined) : undefined;
  } catch {
    stored = undefined;
  }
  cache = merge(DEFAULT_SETTINGS, stored);
  // One-time migration for untouched installs: if every width is still
  // exactly the old default, move to the new 264/655/306 default. This
  // only runs in memory (cache); the next save persists it. Customised
  // widths are never touched. The text width lives in reading (see
  // applyReading), so it migrates too.
  const l = cache.layout;
  if (
    l.leftWidth === OLD_LAYOUT_WIDTHS.leftWidth &&
    l.centerWidth === OLD_LAYOUT_WIDTHS.centerWidth &&
    l.rightWidth === OLD_LAYOUT_WIDTHS.rightWidth &&
    l.contentWidth === OLD_LAYOUT_WIDTHS.contentWidth &&
    cache.reading.contentWidth === OLD_LAYOUT_WIDTHS.contentWidth
  ) {
    cache.layout = { ...l, ...DEFAULT_LAYOUT_WIDTHS };
    cache.reading = { ...cache.reading, contentWidth: DEFAULT_LAYOUT_WIDTHS.contentWidth };
  }
  // v0.9.1 made photos a bit smaller (imageScale 1 -> 0.85, so
  // multi-photo grids read better); v0.9.5 goes further to 0.7 after
  // a live preview confirmed 70% is exact on multi- and single-photo
  // posts; v0.9.7 halves it to 0.5 because 70% still felt too big.
  // Untouched installs that still hold a Muse-set default (1, 0.85
  // or 0.7) get the new one. Anyone who moved the "图片缩放" slider
  // keeps their value.
  if (l.imageScale === 1 || l.imageScale === 0.85 || l.imageScale === 0.7) {
    cache.layout = { ...cache.layout, imageScale: 0.5 };
  }
  // v0.8.6 briefly made fullWidth (both side columns hidden) the
  // default. v0.8.7 restores the three-column view by default: if the
  // stored settings never recorded a fullWidth choice, the "on" came
  // from that default, so turn it off. Anyone who toggled the switch
  // themselves keeps their choice (their stored value wins).
  if (!isObject(stored) || !isObject(stored.layout) || !('fullWidth' in stored.layout)) {
    cache.layout = { ...cache.layout, fullWidth: false };
  }
  // v0.9.15 makes "记录浏览过的帖子" opt-in: the old default was
  // on, so a stored true came from that default rather than an
  // explicit choice, and recording stops. Anyone who wants it can
  // turn the switch back on in Settings.
  if (cache.posts.enabled) {
    cache.posts = { ...cache.posts, enabled: false };
  }
  return cache;
}

export function saveSettings(next: Settings): void {
  cache = next;
  try {
    if (typeof GM_setValue === 'function') GM_setValue(STORAGE_KEY, next);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (err) {
    console.error('[Oh My X] failed to persist settings', err);
  }
  for (const fn of listeners) {
    try {
      fn(next);
    } catch (err) {
      console.error('[Oh My X] settings listener failed', err);
    }
  }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = merge(getSettings(), patch);
  saveSettings(next);
  return next;
}

/** Mutate a nested section and persist. */
export function patchSection<K extends keyof Settings>(key: K, patch: Partial<Settings[K]>): Settings {
  const current = getSettings();
  const next = {
    ...current,
    [key]: isObject(current[key]) ? { ...(current[key] as object), ...(patch as object) } : patch,
  } as Settings;
  saveSettings(next);
  return next;
}

export function onSettingsChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function resetSettings(): Settings {
  saveSettings(structuredClone(DEFAULT_SETTINGS));
  return getSettings();
}

export function exportSettings(): string {
  return JSON.stringify({ version: 1, exportedAt: Date.now(), settings: getSettings() }, null, 2);
}

export function importSettings(json: string): Settings {
  const parsed = JSON.parse(json) as { settings?: unknown };
  const next = merge(DEFAULT_SETTINGS, parsed.settings);
  saveSettings(next);
  return next;
}
