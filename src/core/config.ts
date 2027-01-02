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
    fontSize: 0, // 0 = follow X display font size
    lineHeight: 1.6,
    fontFamily: 'system',
    contentWidth: 655,
    contentFollowCenter: true,
    theme: 'follow',
    focusMode: false,
    fontFollowV2: true,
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

// NOTE: 'theme' is deliberately absent here. Two settings share
// that key name with disjoint value sets — top-level theme
// (auto/dark/light) and reading.theme (follow/paper/oled) — and
// the key-name walk below cannot tell them apart: the old union
// enum let theme:'paper' and reading.theme:'dark' through, and
// its 'auto' fallback was itself invalid for reading.theme.
// Both are validated path-explicitly in sanitize() instead.
const ENUMS: Record<string, string[]> = {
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
        obj[key] = ENUMS[key][0];
        if (key === 'language') obj[key] = 'zh-CN';
        if (key === 'adultSpamLevel') obj[key] = 'standard';
        if (key === 'fontFamily') obj[key] = 'system';
        if (key === 'density') obj[key] = 'comfortable';
        if (key === 'format') obj[key] = 'png';
      }
    }
  };
  walk(s as unknown as Record<string, unknown>);
  // Path-explicit theme enums (see ENUMS note): each falls back
  // to its own default, never to the other setting's vocabulary.
  if (!['auto', 'dark', 'light'].includes(s.theme)) s.theme = 'auto';
  if (!['follow', 'paper', 'oled'].includes(s.reading.theme)) s.reading.theme = 'follow';
  s.reading.fontSize = s.reading.fontSize <= 0 ? 0 : clamp(s.reading.fontSize, 10, 32, 0);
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

/**
 * Read the persisted settings object. When GM storage exists it
 * is the ONLY source: localStorage is page-writable, so falling
 * back to it whenever GM returns undefined (first install, or a
 * cleared value) let any page script plant
 * ohmyx.settings.v1 with customJs.enabled + code and have it
 * executed on load. The localStorage path remains only for
 * environments with no GM storage at all, where there is no
 * safer store to prefer.
 */
function readStoredSettings(): unknown {
  try {
    if (typeof GM_getValue === 'function') return GM_getValue(STORAGE_KEY, undefined);
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

/** Persist without notifying listeners. Mirror of the read rule:
 *  with GM storage present, never write the page-writable
 *  localStorage copy (it would never be read back, and planting
 *  settings-shaped data there only helps a page script). */
function persistSettings(next: Settings): void {
  if (typeof GM_setValue === 'function') {
    GM_setValue(STORAGE_KEY, next);
  } else {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }
}

/**
 * One-time migrations, applied to EVERY settings object entering
 * the cache — initial load, cross-tab adopt, and the re-read
 * before patching. Previously they ran only in getSettings'
 * first load, and only the defaultsMigrated marker was
 * persisted: the opt-in force-off and the px->pct conversion
 * lived in cache alone, so syncCacheFromStorage() re-reading the
 * unmigrated stored object silently reverted them (turning post
 * recording back on saved optInMigrated:false again and the
 * next load forced it off; an unrelated toggle saved the
 * default 16/68/16 over converted custom px widths).
 */
function migrateSettings(stored: unknown, s: Settings): Settings {
  // v0.9.16: column widths are viewport percentages summing to
  // 100, not px. Stored px widths convert by proportion; the old
  // px fields are dropped by merge (no longer in the defaults).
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
      s.layout = { ...s.layout, leftPct, centerPct, rightPct: 100 - leftPct - centerPct };
    }
  }
  // One-time migration for untouched installs: if every width is
  // still exactly the old default (now expressed as the
  // percentages those px values convert to), move to the new
  // default ratio. Customised widths are never touched. The text
  // width lives in reading (see applyReading), so it migrates too.
  const l = s.layout;
  if (
    !l.defaultsMigrated &&
    l.leftPct === OLD_LAYOUT_PCTS.leftPct &&
    l.centerPct === OLD_LAYOUT_PCTS.centerPct &&
    l.rightPct === OLD_LAYOUT_PCTS.rightPct &&
    s.reading.contentWidth === 600
  ) {
    s.layout = { ...l, ...DEFAULT_LAYOUT_PCTS };
    s.reading = { ...s.reading, contentWidth: 655 };
  }
  // v0.9.1 made photos a bit smaller (imageScale 1 -> 0.85);
  // v0.9.5 goes to 0.7, v0.9.7 halves it to 0.5. Untouched
  // installs still holding a Muse-set default (1, 0.85 or 0.7)
  // get the new one; anyone who moved the slider keeps theirs.
  if (
    !s.layout.defaultsMigrated &&
    (l.imageScale === 1 || l.imageScale === 0.85 || l.imageScale === 0.7)
  ) {
    s.layout = { ...s.layout, imageScale: 0.5 };
  }
  if (!s.layout.defaultsMigrated) {
    s.layout = { ...s.layout, defaultsMigrated: true };
  }
  // v0.8.6 briefly made fullWidth the default; v0.8.7 restores
  // three columns: if stored settings never recorded a fullWidth
  // choice, the "on" came from that default, so turn it off.
  if (!isObject(stored) || !isObject(stored.layout) || !('fullWidth' in stored.layout)) {
    s.layout = { ...s.layout, fullWidth: false };
  }
  // v0.9.15 makes post recording opt-in: the old default was on,
  // so a stored true came from that default rather than an
  // explicit choice, and recording stops — once. The
  // optInMigrated marker records that the force-off has
  // happened; after that the stored choice persists.
  if (!s.posts.optInMigrated) {
    s.posts = { ...s.posts, enabled: false, optInMigrated: true };
  }
  // Untouched pre-0.9.59 defaults (15/1.6/system) forced 15px over
  // X's own display font size (smallest = 14px). Migrate to follow-X
  // once; stored flag absence is the marker (merge fills defaults).
  if (!isObject(stored) || !isObject(stored.reading) || !('fontFollowV2' in stored.reading)) {
    if (s.reading.fontSize === 15 && s.reading.lineHeight === 1.6 && s.reading.fontFamily === 'system') {
      s.reading = { ...s.reading, fontSize: 0 };
    }
    s.reading = { ...s.reading, fontFollowV2: true };
  }
  // Clamp converted percentages / re-derive the centre residual.
  return sanitize(s);
}

export function getSettings(): Settings {
  registerSettingsSync();
  if (cache) return cache;
  const stored = readStoredSettings();
  const merged = sanitize(merge(cloneDefaults(), stored));
  const before = JSON.stringify(merged);
  cache = migrateSettings(stored, merged);
  if (JSON.stringify(cache) !== before) {
    // Persist migrations immediately, not on the next save: the
    // markers (optIn/defaults) and converted percentages must
    // survive a reload — and a syncCacheFromStorage re-read —
    // even if the user never changes a setting this session.
    try {
      persistSettings(cache);
    } catch {
      /* in-memory migration still applies; next save persists */
    }
  }
  return cache;
}

let syncRegistered = false;
/** Cross-tab sync: another tab's save must not be resurrected-over
 * by this tab's stale cache (whole-object write). Listen for
 * external GM value changes and re-read before patching. */
function adoptExternalSettings(newValue: unknown): void {
  if (!isObject(newValue)) return;
  // Migrate on adopt too: an older tab (or an unmigrated stored
  // object) must not resurrect pre-migration state into cache.
  const next = migrateSettings(newValue, sanitize(merge(cloneDefaults(), newValue)));
  if (cache && JSON.stringify(cache) === JSON.stringify(next)) return;
  cache = next;
  for (const fn of listeners) { try { fn(next); } catch { /* listener */ } }
}
function registerSettingsSync(): void {
  if (syncRegistered) return;
  syncRegistered = true;
  let gmListener = false;
  try {
    if (typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(STORAGE_KEY, (_k, _old, newValue, remote) => {
        if (!remote) return;
        adoptExternalSettings(newValue);
      });
      gmListener = true;
    }
  } catch { /* manager without listener: re-read below still guards */ }
  // localStorage fallback path (no GM listener): the `storage`
  // event fires in other tabs of the same origin, giving the same
  // cross-tab sync the GM listener provides. Registered ONLY
  // without the GM listener: a `storage` event is forgeable by
  // page scripts dispatching a synthetic one, and adopting it
  // would put page-chosen settings (customJs code included) into
  // cache for the next legitimate save to persist. With GM
  // storage the GM listener is the authenticated channel.
  if (gmListener) return;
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
    const stored = readStoredSettings();
    if (!isObject(stored) || !cache) return;
    const next = migrateSettings(stored, sanitize(merge(cloneDefaults(), stored)));
    if (JSON.stringify(cache) !== JSON.stringify(next)) cache = next;
  } catch { /* keep cache */ }
}

export function saveSettings(next: Settings): void {
  // Last line of defence: every persist path (update / patch /
  // import / reset) stores sanitized values, so
  // a malformed patch can never poison storage and crash later
  // loads. Callers that already sanitized pay one cheap re-check.
  next = sanitize(next);
  cache = next;
  try {
    persistSettings(next);
  } catch (err) {
    // No localStorage fallback when GM storage exists (see
    // readStoredSettings): a copy there would never be read back
    // and only exposes settings to page scripts.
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
  syncCacheFromStorage();
  const next = sanitize(merge(getSettings(), patch));
  saveSettings(next);
  return next;
}

/** Mutate a nested section and persist. The patch goes through
 *  the same type-validating merge + sanitize as import/update:
 *  previously it was spread raw, so a wrong-typed or out-of-range
 *  value (negative layout %, NaN slider, enum typo) persisted
 *  unsanitized while rendering used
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
  const next = cloneDefaults();
  // A reset is a current-version choice, not a pre-migration
  // install: mark migrations done so re-enabling post recording
  // afterwards is not force-undone on the next load.
  next.posts.optInMigrated = true;
  next.layout.defaultsMigrated = true;
  saveSettings(next);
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
  // Old exports predate fontFollowV2: their untouched 15/1.6/system
  // default must migrate to follow-X like stored settings do, not
  // inherit the marker from current settings via the merge.
  const importedReading = (parsed.settings as { reading?: unknown }).reading;
  if (!isObject(importedReading) || !('fontFollowV2' in importedReading)) {
    if (next.reading.fontSize === 15 && next.reading.lineHeight === 1.6 && next.reading.fontFamily === 'system') {
      next.reading = { ...next.reading, fontSize: 0 };
    }
  }
  next.reading = { ...next.reading, fontFollowV2: true };
  // An imported file must never silently arm custom JS: a shared
  // or downloaded backup carrying customJs.enabled + a remote URL
  // would otherwise execute remote code on the next reload
  // (audit #3). URL/code are kept for review, but the toggle is
  // always off after import; re-enabling is a deliberate manual
  // action in the settings page.
  next.customJs = { ...next.customJs, enabled: false };
  // Importing is an explicit current-version action: an old
  // export carrying optInMigrated:false must not make the next
  // load force post recording off (or re-run default migrations
  // over imported widths/scales).
  next.posts = { ...next.posts, optInMigrated: true };
  next.layout = { ...next.layout, defaultsMigrated: true };
  saveSettings(next);
  return next;
}
