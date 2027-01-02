export type ThemeMode = 'auto' | 'dark' | 'light';
export type Language = 'zh-CN' | 'en';
export type FilterLevel = 'conservative' | 'standard' | 'aggressive';
export type NavDensity = 'default' | 'comfortable' | 'compact';
export type LayoutAlign = 'left' | 'center';
export type FontFamily = 'system' | 'pingfang' | 'yahei' | 'noto' | 'serif';

export interface ReadingSettings {
  fontSize: number; // 0 = follow X
  fontFollowV2?: boolean;
  lineHeight: number;
  fontFamily: FontFamily;
  contentWidth: number;
  /** When true, the text width follows the center column width. */
  contentFollowCenter: boolean;
  theme: ReadingTheme;
  focusMode: boolean;
}

export type EyeCareMode = 'green' | 'yellow' | 'dark';

export interface EyeCareSettings {
  enabled: boolean;
  mode: EyeCareMode;
  opacities: Record<EyeCareMode, number>;
}

export interface PopupSettings {
  enabled: boolean;
  /** Click X's "Show more" in the timeline copy before cloning
   *  into the popup. Default off: opening the popup must not
   *  operate X on the user's behalf unasked. */
  autoExpandShowMore: boolean;
}

export interface CustomJsSettings {
  enabled: boolean;
  url: string;
  code: string;
}

export interface AppearanceSettings {
  customCss: string;
  radius: number;
  density: 'comfortable' | 'compact';
  borders: boolean;
  accent: string;
  avatar: 'circle' | 'rounded';
}

export type RetweetMode = 'show' | 'hide';
export type QuoteMode = 'show' | 'dim' | 'hide';
export type ReadingTheme = 'follow' | 'paper' | 'oled';

export interface FilterSettings {
  ads: boolean;
  adultSpam: boolean;
  adultSpamLevel: FilterLevel;
  whitelist: string[];
  customBlockWords: string[];
  excludeWords: string[];
  hideForYouTimeline: boolean;
  hideGrokTweets: boolean;
  hideSuggestedContent: boolean;
  retweets: RetweetMode;
  quoteTweets: QuoteMode;
  highlightWords: string[];
  minEngagement: number;
}

export interface DownloadSettings {
  enabled: boolean;
  images: boolean;
  videos: boolean;
  gifs: boolean;
  zip: boolean;
  longPressSelect: boolean;
  lightbox: boolean;
  filenameTemplate: string;
  silent: boolean;
}

export interface ScreenshotSettings {
  enabled: boolean;
  format: 'png' | 'jpeg';
  quality: number;
  scale: number;
}

export interface PostSettings {
  enabled: boolean;
  /** One-time opt-in migration marker (see config.ts): once true,
   *  the stored enabled choice is the user's and persists. */
  optInMigrated: boolean;
  maxRecords: number;
  autoCleanDays: number;
  recordDetailPage: boolean;
}

export interface LayoutSettings {
  enabled: boolean;
  /** Hide both side columns and let the post column use the viewport. */
  fullWidth: boolean;
  /** With both side columns shown, the center takes the remaining width. */
  centerFill: boolean;
  /** Column widths as percentages of the viewport width; the three
   *  always sum to 100. (v0.9.16: was px leftWidth/centerWidth/
   *  rightWidth; layout.contentWidth only mirrored centerWidth and
   *  was never read, so it is gone. reading.contentWidth stays px.) */
  leftPct: number;
  centerPct: number;
  rightPct: number;
  imageScale: number;
  /** Max photo height in viewport-height units (vh). Taller photos are
   *  capped; shorter ones are untouched (max-height only binds when taller). */
  imageMaxHeight: number;
  hideSidebar: boolean;
  hideLeft: boolean;
  /** Distance from the center column's right edge to the viewport edge, used when the sidebar is hidden. */
  rightGap: number;
  navDensity: NavDensity;
  hideMetrics: boolean;
  align: LayoutAlign;
  fullWidthMedia: boolean;
  /** One-time default-migration marker (imageScale / column ratio):
   *  once true, user-chosen values that happen to equal an old
   *  default (0.7, 22/49/29) are respected instead of re-migrated
   *  on every load. */
  defaultsMigrated?: boolean;
}

export interface Settings {
  enabled: boolean;
  theme: ThemeMode;
  language: Language;
  hotkeys: boolean;
  badge: { left: number; top: number };
  reading: ReadingSettings;
  eyeCare: EyeCareSettings;
  appearance: AppearanceSettings;
  filter: FilterSettings;
  download: DownloadSettings;
  screenshot: ScreenshotSettings;
  posts: PostSettings;
  layout: LayoutSettings;
  popup: PopupSettings;
  customJs: CustomJsSettings;
}

export interface MediaItem {
  kind: 'image' | 'video' | 'gif';
  url: string;
  /** Set when the media exists but cannot be downloaded directly
   *  (blob:/MSE video with no exposed stream URL). Such items must
   *  surface as an explicit failure, never as a poster-JPG success. */
  undownloadable?: string;
  thumb?: string;
  ext: string;
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface PostRecord {
  id: string;
  author: string;
  handle: string;
  text: string;
  createdAt: number;
  capturedAt: number;
  source: string;
  url: string;
  media: MediaItem[];
  favorite: boolean;
  pinned: boolean;
  note: string;
  quickGone?: boolean;
  readLater?: boolean;
}

export interface HarvestedTweet {
  id: string;
  author: string;
  handle: string;
  text: string;
  createdAt: number;
  media: MediaItem[];
  isPromoted: boolean;
  isAdultSpam: boolean;
  spamReason: string;
  raw?: unknown;
}
