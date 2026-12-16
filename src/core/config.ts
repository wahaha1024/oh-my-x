import type { Settings } from './types';

const STORAGE_KEY = 'ohmyx.settings.v1';

// Default three-column ratio (v0.9.21, user-set): left 16% /
// center 68% / right 16% of the viewport. Only the built-in
// default and the reset target use this; saved percentages are
// never overwritten.
export const DEFAULT_LAYOUT_PCTS = { leftPct: 16, centerPct: 68, rightPct: 16 };
// Previous px defaults (v0.8.3 and earlier: 275/600/350), expressed as
// the percentages they convert to, for the migration below.
const OLD_LAYOUT_PCTS = { leftPct: 22, centerPct: 49, rightPct: 29 };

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
    // Default off (v0.9.32): long-press auto-download collides
    // with drag-select / native long-press save gestures.
    // Stored settings keep their saved value either way.
    longPressSelect: false,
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
    optInMigrated: false,
    maxRecords: 5000,
    autoCleanDays: 30,
    recordDetailPage: false,
  },
  layout: {
    enabled: false,
    fullWidth: false,
    centerFill: true,
    leftPct: 16,
    centerPct: 68,
    rightPct: 16,
    imageScale: 0.5,
    imageMaxHeight: 50,
    hideSidebar: false,
    hideLeft: false,
    rightGap: 16,
    navDensity: 'default',
    hideMetrics: false,
    align: 'left',
    fullWidthMedia: false,
    defaultsMigrated: false,
  },
  popup: {
    enabled: true,
    autoExpandShowMore: true,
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
  // Type-validating merge: stored/imported settings are untrusted.
  // A wrong-typed value (settings:"x", filter:"x", whitelist:"x",
  // filenameTemplate:123) used to flow straight into cache and
  // crash every load / settings page / download. Mismatches fall
  // back to the default for that key.
  if (Array.isArray(base)) {
    if (!Array.isArray(patch)) return base;
    // All array settings are string lists (whitelist, block words…).
    return patch.filter((v) => typeof v === 'string') as T;
  }
  if (!isObject(base)) {
    if (patch === undefined) return base;
    if (typeof base === 'number') {
      return (typeof patch === 'number' && Number.isFinite(patch) ? patch : base) as T;
    }
    if (typeof patch !== typeof base) return base;
    return patch as T;
  }
  if (!isObject(patch)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in out)) continue;
    out[key] = merge(out[key], value);
  }
  return out as T;
}

function cloneDefaults(): Settings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
}

const ENUMS: Record<string, string[]> = {
  theme: ['auto', 'dark', 'light', 'follow', 'paper', 'oled'],
  language: ['zh-CN', 'en'],
  adultSpamLevel: ['conservative', 'standard', 'aggressive'],
  retweets: ['show', 'hide'],
  quoteTweets: ['show', 'dim', 'hide'],
  navDensity: ['default', 'comfortable', 'compact'],
  align: ['left', 'center'],
  fontFamily: ['system', 'pingfang', 'yahei', 'noto', 'serif'],
  density: ['comfortable', 'compact'],
  avatar: ['circle', 'rounded'],
  format: ['png', 'jpeg'],
  mode: ['green', 'yellow', 'dark'],
};

/** Clamp ranges + validate enums after merge (import safety). */
function sanitize(s: Settings): Settings {
  const clamp = (v: number, lo: number, hi: number, fallback: number) =>
    Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
  const walk = (obj: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(obj)) {
      if (isObject(value)) walk(value);
      else if (typeof value === 'string' && ENUMS[key] && !ENUMS[key].includes(value)) {
        obj[key] = ENUMS[key][0] === 'auto' || key === 'theme' ? 'auto' : ENUMS[key][0];
        if (key === 'language') obj[key] = 'zh-CN';
        if (key === 'adultSpamLevel') obj[key] = 'standard';
        if (key === 'fontFamily') obj[key] = 'system';
        if (key === 'density') obj[key] = 'comfortable';
        if (key === 'format') obj[key] = 'png';
      }
    }
  };
  walk(s as unknown as Record<string, unknown>);
  s.reading.fontSize = clamp(s.reading.fontSize, 10, 32, 15);
  s.reading.lineHeight = clamp(s.reading.lineHeight, 1, 2.5, 1.6);
  s.reading.contentWidth = clamp(s.reading.contentWidth, 320, 2000, 655);
  s.layout.leftPct = clamp(s.layout.leftPct, 0, 80, 16);
  s.layout.centerPct = clamp(s.layout.centerPct, 0, 100, 68);
  s.layout.rightPct = clamp(s.layout.rightPct, 0, 80, 16);
  // Column percentages: with centerFill on, the centre is the
  // residual column (three sum to 100, types.ts) and absorbs any
  // drift (center-fill drags only patch a side column; imports /
  // narrow-viewport editor bounds could persist negatives or sums
  // != 100). With centerFill OFF the centre width is explicit and
  // the three deliberately sum to less than 100 — the slack is
  // placed by align (styles.ts) — so centerPct must be preserved,
  // only capped so the tracks cannot overflow the viewport.
  // (Unconditionally recomputing the residual here silently undid
  // every centerFill-off width: premortem 40% centre rendered 68%.)
  // Side columns are scaled down together if they alone exceed
  // 90, so the centre keeps at least 10.
  {
    let { leftPct, rightPct } = s.layout;
    const sideSum = leftPct + rightPct;
    if (sideSum > 90) {
      const scale = 90 / sideSum;
      leftPct = Math.round(leftPct * scale * 10) / 10;
      rightPct = Math.round((90 - leftPct) * 10) / 10;
    }
    s.layout.leftPct = leftPct;
    s.layout.rightPct = rightPct;
    const residual = Math.round((100 - leftPct - rightPct) * 10) / 10;
    s.layout.centerPct =
      s.layout.centerFill === false
        ? Math.min(s.layout.centerPct, residual)
        : residual;
  }
  s.layout.imageScale = clamp(s.layout.imageScale, 0.1, 1.6, 0.5);
  s.layout.imageMaxHeight = clamp(s.layout.imageMaxHeight, 10, 100, 50);
  s.layout.rightGap = clamp(s.layout.rightGap, 0, 200, 16);
  s.screenshot.quality = clamp(s.screenshot.quality, 0.1, 1, 0.92);
  s.screenshot.scale = clamp(s.screenshot.scale, 1, 4, 2);
  s.posts.maxRecords = Math.round(clamp(s.posts.maxRecords, 100, 50000, 5000));
  s.posts.autoCleanDays = clamp(s.posts.autoCleanDays, 0, 3650, 30);
  s.filter.minEngagement = Math.max(0, s.filter.minEngagement || 0);
  s.appearance.radius = clamp(s.appearance.radius, 0, 40, 16);
  if (!/^#[0-9a-fA-F]{3,8}$/.test(s.appearance.accent)) s.appearance.accent = '#1d9bf0';
  for (const mode of ['green', 'yellow', 'dark'] as const) {
    s.eyeCare.opacities[mode] = clamp(s.eyeCare.opacities[mode], 0, 1, 0.3);
  }
  return s;
}

export function getSettings(): Settings {
  registerSettingsSync();
  if (cache) return cache;
  let stored: unknown;
  try {
    stored = typeof GM_getValue === 'function' ? GM_getValue(STORAGE_KEY, undefined) : undefined;
    if (stored === undefined) {
      // saveSettings falls back to localStorage without GM; read
      // it back too or settings never persist in that environment.
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    }
  } catch {
    stored = undefined;
  }
  cache = sanitize(merge(cloneDefaults(), stored));
  // v0.9.16: column widths are viewport percentages summing to 100,
  // not px. Stored px widths convert by proportion; the old px fields
  // are dropped by merge (they are no longer in the defaults). This
  // only runs in memory (cache); the next save persists it.
  const storedLayout = isObject(stored) && isObject(stored.layout) ? stored.layout : null;
  if (
    storedLayout &&
    typeof storedLayout.leftWidth === 'number' &&
    typeof storedLayout.centerWidth === 'number' &&
    typeof storedLayout.rightWidth === 'number' &&
    !('leftPct' in storedLayout) &&
    !('centerPct' in storedLayout) &&
    !('rightPct' in storedLayout)
  ) {
    const total =
      (storedLayout.leftWidth as number) + (storedLayout.centerWidth as number) + (storedLayout.rightWidth as number);
    if (total > 0) {
      const leftPct = Math.round(((storedLayout.leftWidth as number) / total) * 100);
      const centerPct = Math.round(((storedLayout.centerWidth as number) / total) * 100);
      cache.layout = { ...cache.layout, leftPct, centerPct, rightPct: 100 - leftPct - centerPct };
    }
  }
  // One-time migration for untouched installs: if every width is still
  // exactly the old default (now expressed as the percentages those px
  // values convert to), move to the new default ratio. Customised
  // widths are never touched. The text width lives in reading (see
  // applyReading), so it migrates too.
  const l = cache.layout;
  if (
    !l.defaultsMigrated &&
    l.leftPct === OLD_LAYOUT_PCTS.leftPct &&
    l.centerPct === OLD_LAYOUT_PCTS.centerPct &&
    l.rightPct === OLD_LAYOUT_PCTS.rightPct &&
    cache.reading.contentWidth === 600
  ) {
    cache.layout = { ...l, ...DEFAULT_LAYOUT_PCTS };
    cache.reading = { ...cache.reading, contentWidth: 655 };
  }
  // v0.9.1 made photos a bit smaller (imageScale 1 -> 0.85, so
  // multi-photo grids read better); v0.9.5 goes further to 0.7 after
  // a live preview confirmed 70% is exact on multi- and single-photo
  // posts; v0.9.7 halves it to 0.5 because 70% still felt too big.
  // Untouched installs that still hold a Muse-set default (1, 0.85
  // or 0.7) get the new one. Anyone who moved the "图片缩放" slider
  // keeps their value.
  if (
    !cache.layout.defaultsMigrated &&
    (l.imageScale === 1 || l.imageScale === 0.85 || l.imageScale === 0.7)
  ) {
    cache.layout = { ...cache.layout, imageScale: 0.5 };
  }
  if (!cache.layout.defaultsMigrated) {
    cache.layout = { ...cache.layout, defaultsMigrated: true };
    // Persist the marker now, or a user who later sets imageScale
    // back to 0.7 (or the old ratio) gets re-migrated every load.
    try {
      if (typeof GM_setValue === 'function') GM_setValue(STORAGE_KEY, cache);
    } catch {
      /* marker persists on next save instead */
    }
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
  // explicit choice, and recording stops. That force-off must run
  // only once, though: the previous code re-applied it on every
  // load, so manually turning the switch back on never survived a
  // reload. The optInMigrated marker records that the one-time
  // force-off has happened; after that the stored choice (on or
  // off) is respected and persists. Default stays off.
  if (!cache.posts.optInMigrated) {
    cache.posts = { ...cache.posts, enabled: false, optInMigrated: true };
  }
  return cache;
}

let syncRegistered = false;
/** Cross-tab sync: another tab's save must not be resurrected-over
 * by this tab's stale cache (whole-object write). Listen for
 * external GM value changes and re-read before patching. */
function adoptExternalSettings(newValue: unknown): void {
  if (!isObject(newValue)) return;
  const next = sanitize(merge(cloneDefaults(), newValue));
  if (cache && JSON.stringify(cache) === JSON.stringify(next)) return;
  cache = next;
  for (const fn of listeners) { try { fn(next); } catch { /* listener */ } }
}
function registerSettingsSync(): void {
  if (syncRegistered) return;
  syncRegistered = true;
  try {
    if (typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(STORAGE_KEY, (_k, _old, newValue, remote) => {
        if (!remote) return;
        adoptExternalSettings(newValue);
      });
    }
  } catch { /* manager without listener: re-read below still guards */ }
  // localStorage fallback path (no GM storage): the `storage`
  // event fires in other tabs of the same origin, giving the same
  // cross-tab sync the GM listener provides. It never fires in the
  // tab that wrote, so no self-echo.
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (event) => {
        if (event.key !== STORAGE_KEY || !event.newValue) return;
        try {
          adoptExternalSettings(JSON.parse(event.newValue));
        } catch { /* malformed external value: keep cache */ }
      });
    }
  } catch { /* no window (tests): GM path / re-read still guards */ }
}
function syncCacheFromStorage(): void {
  registerSettingsSync();
  try {
    let stored: unknown =
      typeof GM_getValue === 'function' ? GM_getValue(STORAGE_KEY, undefined) : undefined;
    if (stored === undefined) {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    }
    if (!isObject(stored) || !cache) return;
    const next = sanitize(merge(cloneDefaults(), stored));
    if (JSON.stringify(cache) !== JSON.stringify(next)) cache = next;
  } catch { /* keep cache */ }
}

export function saveSettings(next: Settings): void {
  // Last line of defence: every persist path (update / patch /
  // import / reset / custom-JS handle) stores sanitized values, so
  // a malformed patch can never poison storage and crash later
  // loads. Callers that already sanitized pay one cheap re-check.
  next = sanitize(next);
  cache = next;
  try {
    if (typeof GM_setValue === 'function') GM_setValue(STORAGE_KEY, next);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (err) {
    // GM storage can throw (quota / manager quirks); fall back to
    // localStorage so the change at least persists on this origin
    // (getSettings/syncCacheFromStorage read it back).
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      console.error('[Oh My X] failed to persist settings', err);
    }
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
  syncCacheFromStorage();
  const next = sanitize(merge(getSettings(), patch));
  saveSettings(next);
  return next;
}

/** Mutate a nested section and persist. The patch goes through
 *  the same type-validating merge + sanitize as import/update:
 *  previously it was spread raw, so a wrong-typed or out-of-range
 *  value (negative layout %, NaN slider, enum typo from the
 *  custom-JS handle) persisted unsanitized while rendering used
 *  clamped values — stored state and UI disagreed. */
export function patchSection<K extends keyof Settings>(key: K, patch: Partial<Settings[K]>): Settings {
  syncCacheFromStorage();
  const next = sanitize(merge(getSettings(), { [key]: patch }));
  saveSettings(next);
  return next;
}

export function onSettingsChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function resetSettings(): Settings {
  saveSettings(cloneDefaults());
  return getSettings();
}

export function exportSettings(): string {
  return JSON.stringify({ version: 1, exportedAt: Date.now(), settings: getSettings() }, null, 2);
}

export function importSettings(json: string): Settings {
  const parsed = JSON.parse(json) as { version?: unknown; settings?: unknown };
  // Wrong-file guard: importing the posts backup (or any JSON
  // without .settings) used to merge defaults and wipe every
  // setting. Reject instead; merge onto CURRENT settings so a
  // partial/older export keeps absent keys.
  if (!isObject(parsed) || !isObject(parsed.settings)) {
    throw new Error('not an Oh My X settings file');
  }
  if (typeof parsed.version === 'number' && parsed.version > 1) {
    throw new Error('settings file from a newer version');
  }
  const next = sanitize(merge(getSettings(), parsed.settings));
  // An imported file must never silently arm custom JS: a shared
  // or downloaded backup carrying customJs.enabled + a remote URL
  // would otherwise execute remote code on the next reload
  // (audit #3). URL/code are kept for review, but the toggle is
  // always off after import; re-enabling is a deliberate manual
  // action in the settings page.
  next.customJs = { ...next.customJs, enabled: false };
  saveSettings(next);
  return next;
}
