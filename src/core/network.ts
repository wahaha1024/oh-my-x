import type { HarvestedTweet, MediaItem, Settings } from './types';
import { getSettings, onSettingsChange } from './config';

type TweetSink = (tweet: HarvestedTweet) => void;

const sinks = new Set<TweetSink>();

export function onTweet(fn: TweetSink): () => void {
  sinks.add(fn);
  return () => sinks.delete(fn);
}

/**
 * Adult-spam signals, shared by the network path (here) and the
 * DOM fallback (features/filter.ts) so both judge identically.
 *
 * A STRONG adult signal is a necessary condition: contact words,
 * links, low followers and young accounts are only bonuses and can
 * never hide a post on their own. The old flat hint list hid
 * 15.8% of a real timeline sample (phaseQ, 2026-12-16) — ordinary
 * tech posts mentioning 微信公众号 / 资源 / 扫码, or English words
 * containing "spa" (space/Spanish), crossed the threshold with a
 * link + low/unknown follower count. Ambiguous words therefore
 * only count in adult context （外围女， not 外围设备； 门槛私信，
 * not 技术门槛； 成人视频， not 成人教育）, short Latin words need
 * word boundaries, and 资源/同城/微信/扫码/spa/vx are weak/contact
 * signals at most.
 */
type Signal = readonly [label: string, re: RegExp];

const STRONG_SIGNALS: Signal[] = [
  ['onlyfans', /(?<![a-z0-9])(?:onlyfans|fansly|fanvue)(?![a-z0-9])/i],
  ['nsfw', /\bnsfw\b/i],
  ['porn', /\b(?:porn|porno|pornhub)\b/i],
  ['xxx', /\bxxx\b/i],
  ['18+', /(?:18\s*\+\s*(?:only|禁|成人|内容|视频|资源)|未满\s*18|18\s*岁以下勿|限\s*18\s*岁)/i],
  ['约炮', /约炮|约p\b/i],
  ['裸聊', /裸聊/],
  ['福利姬', /福利姬/],
  ['福利图/视频', /福利(?:图|照片|视频|私信|门槛|资源)/],
  ['楼凤', /楼凤/],
  ['黄片', /黄片|黄网|色情|卖淫|援交|一夜情|陪睡/],
  ['包养', /包养/],
  ['外围女', /外围[女妹]/],
  ['空降妹', /空降[妹女]|同城空降/],
  ['同城约', /同城(?:约|上门)/],
  ['成人内容', /成人(?:视频|影片|网站|内容|直播|动漫)/],
  ['看片', /(?:免费|在线|高清)看片|看片(?:神器|网站|资源|app)/i],
  // 门槛 alone is everyday tech vocabulary （使用门槛）; only the
  // paywall-solicitation pairing counts.
  ['门槛私信', /门槛[^。！？\n]{0,8}(?:私信|福利|进群|解锁|领取)|(?:私信|福利)[^。！？\n]{0,8}门槛/],
  ['主页有福利', /(?:主页|简介)(?:里|中)?有(?:福利|资源|视频|链接)/],
];

// Solicitation / off-platform contact: bonus only, never enough
// alone. Chinese alternatives must not sit inside \b…\b — CJK
// characters are non-\w in JS, so \b私信\b never matched between
// Chinese characters (the old contact regex was dead for Chinese).
const CONTACT_SIGNALS: Signal[] = [
  ['私信我', /私信(?:我|领取|获取|发你|看)/],
  ['加我', /加我|加微信|微信号\s*[:：]?\s*[a-z0-9_-]{4,}/i],
  ['vx', /(?<![a-z0-9])vx\s*[:：]?\s*[a-z0-9_-]{4,}/i],
  ['telegram', /\btelegram\b|t\.me\//i],
  ['电报群', /电报(?:群|频道)|加电报/],
  ['dm', /\bdm\s*(?:me)?\b/i],
  ['看我主页', /看我主页|点我主页|主页看|看我简介|简介里有|主页链接/],
  ['扫码进群', /扫码(?:进群|添加|加|领取|看)/],
];

// Weak context: at most one bonus point in total.
const WEAK_SIGNALS: Signal[] = [
  ['同城', /同城/],
  ['资源', /(?:免费|福利)资源|资源(?:包|领取|合集)/],
  ['spa', /\bspa\b/i],
  ['上门按摩', /上门(?:按摩|服务)|按摩上门/],
  ['二维码', /二维码/],
];

export interface AdultSpamSignals {
  strong: string[];
  contact: string[];
  weak: string[];
}

export function adultSpamSignals(text: string): AdultSpamSignals {
  const pick = (signals: Signal[]): string[] =>
    signals.filter(([, re]) => re.test(text)).map(([label]) => label);
  return { strong: pick(STRONG_SIGNALS), contact: pick(CONTACT_SIGNALS), weak: pick(WEAK_SIGNALS) };
}

export interface AdultSpamContext {
  level: 'conservative' | 'standard' | 'aggressive';
  /** null/undefined = unknown (DOM path, or field absent): no bonus. */
  followers?: number | null;
  accountAgeDays?: number | null;
}

/**
 * Judge post text. Returns a human-readable hit reason (shown on
 * the placeholder bar) or '' when the post stays visible. Link,
 * follower count and account age only add bonus points on top of
 * a strong signal; unknown counts add nothing (treating a missing
 * followers_count as 0 was a false-positive amplifier).
 */
export function classifyAdultSpam(text: string, ctx: AdultSpamContext): string {
  const { strong, contact, weak } = adultSpamSignals(text);
  if (strong.length === 0) return '';
  const hasLink = /https?:\/\/|t\.co\/|t\.me\//i.test(text);
  const lowFollowers = ctx.followers != null && ctx.followers < 50;
  const youngAccount = ctx.accountAgeDays != null && ctx.accountAgeDays < 180;
  const score =
    strong.length * 2 +
    Math.min(contact.length, 2) * 2 +
    (weak.length > 0 ? 1 : 0) +
    (hasLink ? 1 : 0) +
    (lowFollowers ? 1 : 0) +
    (youngAccount ? 1 : 0);
  const threshold = ctx.level === 'conservative' ? 6 : ctx.level === 'aggressive' ? 3 : 4;
  if (score < threshold) return '';
  const bonuses = [
    ...contact.slice(0, 2),
    ...(hasLink ? ['链接'] : []),
    ...(lowFollowers ? ['低粉'] : []),
    ...(youngAccount ? ['新号'] : []),
  ];
  return `命中「${strong.slice(0, 3).join('、')}」${bonuses.length ? `+${bonuses.join('+')}` : ''}`;
}

function textOf(result: unknown): string {
  const obj = result as {
    legacy?: { full_text?: string };
    note_tweet?: { note_tweet_results?: { result?: { text?: string } } };
    article?: { article_results?: { result?: { title?: string; preview_text?: string } } };
  };
  const article = obj?.article?.article_results?.result;
  const articleText = [article?.title, article?.preview_text]
    .filter(Boolean)
    .join('\n');
  return (
    obj?.note_tweet?.note_tweet_results?.result?.text ||
    obj?.legacy?.full_text ||
    articleText ||
    ''
  );
}

function handleOf(result: unknown): { author: string; handle: string } {
  const obj = result as {
    core?: {
      user_results?: {
        result?: {
          legacy?: { screen_name?: string; name?: string };
          core?: { screen_name?: string; name?: string };
        };
      };
    };
  };
  const user = obj?.core?.user_results?.result;
  const legacy = user?.legacy;
  return {
    author: legacy?.name || user?.core?.name || '',
    handle: legacy?.screen_name || user?.core?.screen_name || '',
  };
}

interface RawMedia {
  type?: string;
  media_url_https?: string;
  video_info?: {
    variants?: { bitrate?: number; content_type?: string; url?: string }[];
    duration_millis?: number;
  };
}

function mediaOf(result: unknown): MediaItem[] {
  const obj = result as {
    legacy?: {
      extended_entities?: { media?: RawMedia[] };
      entities?: { media?: RawMedia[] };
    };
  };
  const list = obj?.legacy?.extended_entities?.media || obj?.legacy?.entities?.media || [];
  const out: MediaItem[] = [];
  for (const m of list) {
    if (m.type === 'photo' && m.media_url_https) {
      const url = m.media_url_https;
      out.push({ kind: 'image', url: `${url}?format=jpg&name=orig`, thumb: `${url}?format=jpg&name=small`, ext: 'jpg' });
      continue;
    }
    if (m.type === 'video' || m.type === 'animated_gif') {
      const variants = m.video_info?.variants || [];
      const mp4 = variants
        .filter((v) => v.content_type === 'video/mp4' && v.url)
        .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
      if (mp4?.url) {
        out.push({
          kind: m.type === 'animated_gif' ? 'gif' : 'video',
          url: mp4.url,
          thumb: m.media_url_https ? `${m.media_url_https}?format=jpg&name=small` : undefined,
          ext: 'mp4',
          durationMs: m.video_info?.duration_millis,
        });
      }
    }
  }
  return out;
}

function createdAtOf(result: unknown): number {
  const legacy = (result as { legacy?: { created_at?: string } })?.legacy;
  if (!legacy?.created_at) return Date.now();
  const parsed = Date.parse(legacy.created_at);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

/** null when the field is absent — unknown is not zero. */
function followersOf(result: unknown): number | null {
  const user = (result as {
    core?: { user_results?: { result?: { legacy?: { followers_count?: number }; core?: { followers_count?: number } } } };
  })?.core?.user_results?.result;
  const n = user?.legacy?.followers_count ?? user?.core?.followers_count;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function userCreatedAtOf(result: unknown): number | null {
  const user = (result as {
    core?: { user_results?: { result?: { legacy?: { created_at?: string }; core?: { created_at?: string } } } };
  })?.core?.user_results?.result;
  const raw = user?.legacy?.created_at || user?.core?.created_at;
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : parsed;
}

function isPromoted(result: unknown): boolean {
  const obj = result as {
    promoted_metadata?: unknown; promotedMetadata?: unknown;
    legacy?: { promoted_metadata?: unknown; promotedMetadata?: unknown };
  };
  return Boolean(
    obj?.promoted_metadata || obj?.promotedMetadata ||
    obj?.legacy?.promoted_metadata || obj?.legacy?.promotedMetadata,
  );
}

/** Score an adult-spam candidate. Returns a reason string when it should be hidden. */
export function adultSpamReason(result: unknown, text: string, handle: string): string {
  const settings = getSettings().filter;
  if (!settings.adultSpam) return '';
  const whitelist = settings.whitelist.map((h) => h.replace(/^@/, '').toLowerCase());
  if (whitelist.includes(handle.toLowerCase())) return '';

  const userCreated = userCreatedAtOf(result);
  return classifyAdultSpam(text, {
    level: settings.adultSpamLevel,
    followers: followersOf(result),
    accountAgeDays: userCreated ? (Date.now() - userCreated) / 86_400_000 : null,
  });
}

export function matchesCustomBlock(text: string, handle: string): boolean {
  const { customBlockWords, excludeWords } = getSettings().filter;
  const hay = `${text}\n${handle}`.toLowerCase();
  for (const word of [...customBlockWords, ...excludeWords]) {
    const w = word.trim().toLowerCase();
    if (w && hay.includes(w)) return true;
  }
  return false;
}

/**
 * Recursively walk an X GraphQL payload and collect tweet result
 * objects. Collection used to stop at the outer Tweet, so the
 * original inside a retweet (legacy.retweeted_status_result) and
 * the quoted post (quoted_status_result) were never harvested:
 * their text/media escaped adult-spam/custom-word network
 * filtering and post recording, and only the outer "RT @…"
 * truncation was judged. Both inners are now collected too.
 * Promoted context: a promoted retweet's original IS the ad
 * content, so it inherits ctx; a quoted post inside a promoted
 * (or any) outer post is not itself an ad, so it is walked with
 * promotedCtx=false and only its own promoted markers count.
 * `seen` (object identity) bounds the walk: the same result
 * object referenced from several entries is collected once, and
 * a cyclic/self-quoting object graph cannot loop forever.
 */
export function walkTweets(
  node: unknown,
  out: unknown[],
  promotedCtx = false,
  seen: Set<object> = new Set(),
): void {
  if (!node || typeof node !== 'object') return;
  if (seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) walkTweets(item, out, promotedCtx, seen);
    return;
  }
  const obj = node as Record<string, unknown>;
  // Entry/wrapper-level promoted markers (entryId promoted-…,
  // promotedMetadata) apply to the tweet inside.
  const ctx =
    promotedCtx ||
    (typeof obj.entryId === 'string' && /^promoted/i.test(obj.entryId)) ||
    Boolean(obj.promotedMetadata || obj.promoted_metadata);
  if (obj.__typename === 'Tweet' && (obj.legacy || obj.rest_id)) {
    out.push(ctx && !isPromoted(obj) ? { ...obj, promotedMetadata: true } : obj);
    const legacy = (obj.legacy ?? {}) as Record<string, unknown>;
    const resultOf = (v: unknown): unknown =>
      v && typeof v === 'object' ? (v as { result?: unknown }).result : undefined;
    // Retweet original inherits the promoted context (see above);
    // quoted post never does. Either may be a
    // TweetWithVisibilityResults wrapper — walkTweets unwraps it
    // by recursing through its values.
    walkTweets(resultOf(legacy.retweeted_status_result), out, ctx, seen);
    walkTweets(resultOf(obj.quoted_status_result), out, false, seen);
    walkTweets(resultOf(legacy.quoted_status_result), out, false, seen);
    return;
  }
  for (const value of Object.values(obj)) walkTweets(value, out, ctx, seen);
}

export function harvestPayload(payload: unknown): void {
  if (!getSettings().enabled) return;
  const results: unknown[] = [];
  walkTweets(payload, results);
  // The same tweet id can arrive several times in one payload
  // (timeline entry + quoted/retweeted inner + conversation
  // module). Emit it once per payload, with promoted/spam flags
  // OR-merged so a promoted occurrence is never masked by an
  // earlier organic one (or vice versa for recording).
  const byId = new Map<string, HarvestedTweet>();
  for (const result of results) {
    const id = String(
      (result as { rest_id?: string; legacy?: { id_str?: string } }).rest_id ||
        (result as { legacy?: { id_str?: string } }).legacy?.id_str ||
        '',
    );
    if (!id) continue;
    const text = textOf(result);
    const { author, handle } = handleOf(result);
    const media = mediaOf(result);
    const promoted = isPromoted(result);
    const spamReason = adultSpamReason(result, text, handle);
    const tweet: HarvestedTweet = {
      id,
      author,
      handle,
      text,
      createdAt: createdAtOf(result),
      media,
      isPromoted: promoted,
      isAdultSpam: Boolean(spamReason),
      spamReason,
      raw: result,
    };
    const prior = byId.get(id);
    if (prior) {
      // Same id via a richer occurrence (inner retweet/quote
      // with full text vs outer shell with empty text): keep
      // the richer fields or records show author-only rows.
      if (!prior.text && tweet.text) prior.text = tweet.text;
      if (!prior.author && tweet.author) prior.author = tweet.author;
      if (!prior.handle && tweet.handle) prior.handle = tweet.handle;
      if (!prior.media.length && tweet.media.length) prior.media = tweet.media;
      prior.isPromoted = prior.isPromoted || tweet.isPromoted;
      if (!prior.isAdultSpam && tweet.isAdultSpam) {
        prior.isAdultSpam = true;
        prior.spamReason = tweet.spamReason;
      }
      continue;
    }
    byId.set(id, tweet);
  }
  for (const tweet of byId.values()) {
    for (const sink of sinks) {
      try {
        sink(tweet);
      } catch (err) {
        console.error('[Oh My X] tweet sink failed', err);
      }
    }
  }
}

const MAX_PAYLOAD_CHARS = 16 * 1024 * 1024;

function tryParse(text: string): unknown {
  if (!text || text.length > MAX_PAYLOAD_CHARS) return null;
  if (text[0] !== '{' && text[0] !== '[') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Settings-side harvest gate: master switch on AND at least one
 *  network consumer (post recording / network-relevant filters)
 *  on. This is the value synced into the page world
 *  (window.__omxHarvestEnabled) so the hook there can skip
 *  clone/postMessage entirely while disabled, instead of cloning
 *  every timeline response only for the sandbox to drop it. It
 *  deliberately ignores sinks.size: sinks register after the hook
 *  is installed (main.ts start()), so a sinks-aware initial value
 *  would gate the hook off until the next settings change. */
export function settingsHarvestNeeded(s: Settings = getSettings()): boolean {
  if (!s.enabled) return false;
  return Boolean(
    s.posts.enabled ||
      s.filter.ads ||
      s.filter.adultSpam ||
      s.filter.customBlockWords.length > 0 ||
      s.filter.excludeWords.length > 0,
  );
}

/** Is any sink actually going to use harvested tweets? When the
 *  master switch / network-relevant filters / post recording are
 *  all off, skip JSON.parse + tree walk entirely instead of
 *  paying it for every GraphQL response on the main thread. This
 *  sandbox-side check stays authoritative even if the page flips
 *  its __omxHarvestEnabled flag back on: worst case the page makes
 *  its own hook clone/postMessage its own responses, which are
 *  then dropped here unparsed. */
function harvestNeeded(): boolean {
  return sinks.size > 0 && settingsHarvestNeeded();
}

// GraphQL operations that never carry timeline tweets worth
// harvesting (DM, settings, uploads, badges, recommendations…).
// Denylist, not allowlist: a new timeline operation must keep
// working for filtering/recording without a script update, while
// the known heavy/noisy non-tweet traffic (DM inbox polling,
// settings, media upload) is skipped before clone/postMessage.
const SKIP_OPERATION_RE =
  /directmessage|inbox|conversation|settings|upload|badge|whotofollow|trends|payment|subscription|onboarding|premium|groksubscription/i;

/**
 * Only inspect responses that can contain tweets. Previously every
 * /i/api/ response (DM, settings, upload, live_pipeline badge
 * polls…) was cloned, postMessaged, JSON.parsed and tree-walked.
 * Keep in sync with the page-world inspect() in hookSource below.
 */
export function shouldInspectUrl(url: string): boolean {
  let path = url;
  try {
    path = new URL(url, 'https://x.com').pathname;
  } catch {
    /* keep raw string */
  }
  const lower = path.toLowerCase();
  if (
    lower.includes('/dm/') ||
    lower.includes('direct_messages') ||
    lower.includes('/inbox') ||
    lower.includes('/settings') ||
    lower.includes('/account/') ||
    lower.includes('upload') ||
    lower.includes('live_pipeline') ||
    lower.includes('badge_count') ||
    lower.includes('/onboarding')
  ) {
    return false;
  }
  if (lower.includes('/graphql/')) {
    const operation = path.split('/').filter(Boolean).pop() || '';
    if (/^dm/i.test(operation) || SKIP_OPERATION_RE.test(operation)) return false;
    return true;
  }
  // Non-GraphQL API: only the tweet-bearing endpoints.
  return (
    lower.includes('/2/timeline') ||
    lower.includes('/2/notifications') ||
    lower.includes('/search/adaptive') ||
    lower.includes('/2/search')
  );
}

function shouldInspect(url: string): boolean {
  return shouldInspectUrl(url);
}

function pageWindow(): Window & typeof globalThis {
  return (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window) as Window & typeof globalThis;
}

/**
 * Hook status, surfaced in the panel so a dead hook is never
 * silent again (v0.9.31 audit: under Firefox + Violentmonkey the
 * unsafeWindow assignments never landed on the page, so the whole
 * GraphQL path — ad/adult/custom-word network filtering and post
 * harvesting — was dead with no hint anywhere).
 */
export type NetworkHookStatus = 'pending' | 'ok' | 'failed';
let hookStatus: NetworkHookStatus = 'pending';
let hookPayloads = 0;
const hookListeners = new Set<(s: NetworkHookStatus) => void>();

export function getNetworkHookStatus(): { status: NetworkHookStatus; payloads: number } {
  return { status: hookStatus, payloads: hookPayloads };
}

export function onNetworkHookStatus(fn: (s: NetworkHookStatus) => void): () => void {
  hookListeners.add(fn);
  return () => hookListeners.delete(fn);
}

function setHookStatus(next: NetworkHookStatus): void {
  if (hookStatus === next) return;
  hookStatus = next;
  for (const fn of hookListeners) {
    try {
      fn(next);
    } catch {
      /* listener */
    }
  }
}

/**
 * Page-world hook source. It is injected as a <script> element so
 * it runs in the page's own world in every manager/browser combo
 * (assigning through unsafeWindow only works where unsafeWindow
 * really is the page window — Chrome + Tampermonkey yes, Firefox
 * + Violentmonkey no). Payloads cross back over postMessage with
 * a per-load random channel id; the sandbox validates source,
 * origin and channel before harvesting. The injected code only
 * reads response copies; it never alters requests or responses.
 */
export function hookSource(channel: string, harvestEnabled: boolean): string {
  return `;(function(){
  var CHANNEL = ${JSON.stringify(channel)};
  // Master/consumer gate, synced from the sandbox (initial value
  // here, updates via syncHarvestGate). While false the hook must
  // not clone, read or postMessage any response — master off used
  // to keep cloning every timeline response for the sandbox to
  // drop unparsed. The flag is page-visible/flippable by design
  // (perf gate, not a security boundary): the sandbox re-checks
  // harvestNeeded() before JSON.parse/harvest regardless.
  window.__omxHarvestEnabled = ${harvestEnabled ? 'true' : 'false'};
  if (window.__omxHooked) {
    window.postMessage({ __omxBridge: CHANNEL, kind: 'ready' }, location.origin);
    return;
  }
  window.__omxHooked = true;
  function gate() { return window.__omxHarvestEnabled === true; }
  // Keep in sync with shouldInspectUrl in the sandbox: only
  // tweet-bearing responses are cloned/postMessaged; DM, settings,
  // upload and other non-tweet API traffic is skipped here, before
  // the expensive copy, not after it.
  function inspect(url) {
    var path = String(url).split('?')[0];
    var lower = path.toLowerCase();
    if (lower.indexOf('/dm/') !== -1 || lower.indexOf('direct_messages') !== -1 ||
        lower.indexOf('/inbox') !== -1 || lower.indexOf('/settings') !== -1 ||
        lower.indexOf('/account/') !== -1 || lower.indexOf('upload') !== -1 ||
        lower.indexOf('live_pipeline') !== -1 || lower.indexOf('badge_count') !== -1 ||
        lower.indexOf('/onboarding') !== -1) return false;
    if (lower.indexOf('/graphql/') !== -1) {
      var parts = path.split('/').filter(Boolean);
      var operation = parts[parts.length - 1] || '';
      if (/^dm/i.test(operation)) return false;
      return !/directmessage|inbox|conversation|settings|upload|badge|whotofollow|trends|payment|subscription|onboarding|premium|groksubscription/i.test(operation);
    }
    return lower.indexOf('/2/timeline') !== -1 || lower.indexOf('/2/notifications') !== -1 ||
      lower.indexOf('/search/adaptive') !== -1 || lower.indexOf('/2/search') !== -1;
  }
  function send(url, text) {
    try {
      if (!gate()) return;
      if (!text || text.length > ${MAX_PAYLOAD_CHARS} || (text[0] !== '{' && text[0] !== '[')) return;
      window.postMessage({ __omxBridge: CHANNEL, kind: 'payload', url: url, text: text }, location.origin);
    } catch (e) { /* bridge closed */ }
  }
  var originalFetch = window.fetch;
  window.fetch = function() {
    var input = arguments[0];
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var promise = originalFetch.apply(this, arguments);
    if (inspect(url)) {
      // Gate checked when the response lands, before clone():
      // turning the master off mid-flight stops the copy, turning
      // it back on before the response arrives still harvests.
      promise.then(function(res) {
        if (!gate()) return;
        res.clone().text().then(function(text) { send(url, text); }).catch(function() {});
      }).catch(function() {});
    }
    return promise;
  };
  var OrigXHR = window.XMLHttpRequest;
  var origOpen = OrigXHR.prototype.open;
  var origSend = OrigXHR.prototype.send;
  // Plain assignment to prototype.open silently no-ops in
  // Firefox (verified live: open stayed native while send
  // patched), so defineProperty with assignment fallback.
  function patch(obj, key, fn) {
    try {
      Object.defineProperty(obj, key, { value: fn, writable: true, configurable: true });
    } catch (e) { /* fall through */ }
    if (obj[key] !== fn) {
      try { obj[key] = fn; } catch (e) { /* give up on this one */ }
    }
  }
  patch(OrigXHR.prototype, 'open', function(method, url) {
    this.__omxUrl = String(url);
    return origOpen.apply(this, arguments);
  });
  patch(OrigXHR.prototype, 'send', function() {
    var self = this;
    // Bind once per XHR instance: X reuses instances, and adding a
    // load listener on every send() stacked them, so one response
    // was cloned/postMessaged once per previous request.
    if (!this.__omxLoadBound) {
      this.__omxLoadBound = true;
      this.addEventListener('load', function() {
        var url = self.__omxUrl || '';
        if (!inspect(url) || !gate()) return;
        try {
          if (!self.responseType || self.responseType === 'text') send(url, self.responseText);
        } catch (e) { /* ignore */ }
      });
    }
    return origSend.apply(this, arguments);
  });
  window.postMessage({ __omxBridge: CHANNEL, kind: 'ready' }, location.origin);
})();`;
}

let hooksInstalled = false;

export function installNetworkHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;

  const channel =
    'omx-' +
    Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');

  window.addEventListener('message', (event: MessageEvent) => {
    // No event.source === window check: in a userscript sandbox
    // the page window is a different (Xray-wrapped) object, so
    // that check silently dropped every bridge message under
    // Firefox + Violentmonkey (verified live 2026-12-14: payloads
    // were posted, counter stayed 0). Origin + the per-load
    // random channel id are the authentication.
    if (event.origin !== location.origin) return;
    const data = event.data as { __omxBridge?: unknown; kind?: unknown; text?: unknown } | null;
    if (!data || data.__omxBridge !== channel) return;
    if (data.kind === 'ready') {
      setHookStatus('ok');
      return;
    }
    if (data.kind === 'payload' && typeof data.text === 'string') {
      hookPayloads += 1;
      // Gate before JSON.parse: master/filter/record all off must
      // not pay parse + tree walk for every timeline response.
      if (!harvestNeeded()) return;
      const parsed = tryParse(data.text);
      if (parsed) harvestPayload(parsed);
    }
  });

  const injectScript = (source: string): void => {
    try {
      const script = document.createElement('script');
      // X's CSP carries a nonce, which disables 'unsafe-inline';
      // copy the nonce from one of X's own scripts (same trick as
      // custom JS). At document-start there may be none yet — the
      // retry below covers that.
      const nonceEl = document.querySelector('script[nonce]') as HTMLScriptElement | null;
      const nonce = nonceEl ? nonceEl.getAttribute('nonce') || nonceEl.nonce || '' : '';
      if (nonce) {
        script.nonce = nonce;
        script.setAttribute('nonce', nonce);
      }
      script.textContent = source;
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch {
      /* status stays pending; retry/fallback decides */
    }
  };

  // Keep the page-world gate in step with settings. Only actual
  // gate flips cross over (badge drags etc. save settings often);
  // the hook itself is installed even while the master is off so
  // re-enabling works without a reload, but gated off it neither
  // clones nor postMessages. Delivery is belt-and-braces: direct
  // unsafeWindow assignment (Chrome + Tampermonkey) plus an
  // injected setter script (the proven sandbox->page path, and
  // the only one that lands under Firefox + Violentmonkey). If
  // both were blocked the sandbox harvestNeeded() check still
  // drops payloads unparsed; only the clone cost would remain.
  let lastGate = settingsHarvestNeeded();
  const syncHarvestGate = (gate: boolean): void => {
    try {
      (pageWindow() as Window & { __omxHarvestEnabled?: boolean }).__omxHarvestEnabled = gate;
    } catch {
      /* injected setter below is the real path */
    }
    injectScript(`window.__omxHarvestEnabled = ${gate ? 'true' : 'false'};`);
  };
  onSettingsChange((settings) => {
    const gate = settingsHarvestNeeded(settings);
    if (gate === lastGate) return;
    lastGate = gate;
    syncHarvestGate(gate);
  });

  const inject = (): void => {
    // Carry the CURRENT gate: a retry landing after the user
    // flipped the master must not resurrect the install-time one.
    lastGate = settingsHarvestNeeded();
    injectScript(hookSource(channel, lastGate));
  };

  inject();
  // If the first injection was CSP-blocked (no nonce available at
  // document-start), retry on a short ladder — the timeline's
  // first GraphQL response can land within a second, and missing
  // it means the first screenful is DOM-filtered only. The
  // injected code is idempotent (__omxHooked guard). After the
  // ladder, fall back to direct unsafeWindow patching (works in
  // Chrome + Tampermonkey), then report failure instead of dying
  // silently.
  for (const delay of [300, 800, 1500]) {
    window.setTimeout(() => {
      if (hookStatus !== 'ok') inject();
    }, delay);
  }
  window.setTimeout(() => {
    if (hookStatus === 'ok') return;
    if (installDirectHooks(channel)) {
      setHookStatus('ok');
    } else {
      setHookStatus('failed');
      console.warn('[Oh My X] network hook failed; DOM-only filtering remains');
    }
  }, 3000);
}

/**
 * Fallback: patch through unsafeWindow directly. Only succeeds
 * where unsafeWindow is the real page window; verified by reading
 * the marker back through a fresh page-world probe is impossible
 * from the sandbox, so success means "assignments stuck on the
 * object we were given" — the panel payload counter shows whether
 * data actually flows.
 */
export function installDirectHooks(channel: string): boolean {
  try {
    const win = pageWindow() as Window & typeof globalThis & { __omxHooked?: boolean };
    if (win.__omxHooked) return true;
    const originalFetch = win.fetch;
    win.fetch = function patchedFetch(this: unknown, ...args: Parameters<typeof fetch>) {
      const input = args[0];
      // Duck-type, never `instanceof Request`: the Request object
      // was constructed in the page world, so it is not an
      // instance of the sandbox's Request and the old check fell
      // through to String(input) === '[object Request]', which
      // shouldInspect always rejected — every fetch(Request)
      // GraphQL call escaped harvesting on this fallback path.
      // URL inputs stringify correctly and have no .url.
      const url =
        typeof input === 'string'
          ? input
          : input && typeof (input as { url?: unknown }).url === 'string'
            ? (input as { url: string }).url
            : String(input);
      const promise = originalFetch.apply(this, args);
      if (shouldInspect(url)) {
        promise
          .then((res) => {
            // Gate BEFORE clone(): master/consumers off must not
            // copy the response body at all (checked at response
            // time, so mid-flight master flips take effect).
            if (!harvestNeeded()) return;
            res
              .clone()
              .text()
              .then((text) => {
                hookPayloads += 1;
                if (!harvestNeeded()) return;
                const data = tryParse(text);
                if (data) harvestPayload(data);
              })
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };
    const OrigXHR = win.XMLHttpRequest;
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;
    OrigXHR.prototype.open = function patchedOpen(
      this: XMLHttpRequest & { __omxUrl?: string },
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      this.__omxUrl = String(url);
      return (origOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof OrigXHR.prototype.open;
    OrigXHR.prototype.send = function patchedSend(
      this: XMLHttpRequest & { __omxUrl?: string; __omxLoadBound?: boolean },
      ...args: unknown[]
    ) {
      // Once per instance (see hookSource): reused XHRs must not
      // stack a load listener per send().
      if (!this.__omxLoadBound) {
        this.__omxLoadBound = true;
        this.addEventListener('load', () => {
          const url = this.__omxUrl || '';
          // Gate before touching responseText (see fetch above).
          if (!shouldInspect(url) || !harvestNeeded()) return;
          try {
            if (!this.responseType || this.responseType === 'text') {
              hookPayloads += 1;
              const data = tryParse(this.responseText);
              if (data) harvestPayload(data);
            }
          } catch {
            /* ignore */
          }
        });
      }
      return (origSend as (...a: unknown[]) => void).apply(this, args);
    } as typeof OrigXHR.prototype.send;
    win.__omxHooked = true;
    void channel;
    return win.fetch !== originalFetch;
  } catch {
    return false;
  }
}
