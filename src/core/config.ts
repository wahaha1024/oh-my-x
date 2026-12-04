import type { Settings } from './types';

const STORAGE_KEY = 'ohmyx.settings.v1';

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
    contentWidth: 600,
    theme: 'follow',
    focusMode: false,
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
    enabled: true,
    maxRecords: 5000,
    autoCleanDays: 30,
    recordDetailPage: false,
  },
  layout: {
    enabled: false,
    leftWidth: 275,
    rightWidth: 350,
    centerWidth: 600,
    contentWidth: 600,
    imageScale: 1,
    hideSidebar: false,
    hideLeft: false,
    rightGap: 16,
    navDensity: 'default',
    hideMetrics: false,
    align: 'left',
    fullWidthMedia: false,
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
