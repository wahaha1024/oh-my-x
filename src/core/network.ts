import type { HarvestedTweet, MediaItem } from './types';
import { getSettings } from './config';

type TweetSink = (tweet: HarvestedTweet) => void;

const sinks = new Set<TweetSink>();

export function onTweet(fn: TweetSink): () => void {
  sinks.add(fn);
  return () => sinks.delete(fn);
}

const ADULT_HINTS = [
  'onlyfans', 'fansly', 'fanvue', 'nsfw', 'porn', 'xxx', '18+', '成人', '约炮', '裸聊',
  '福利姬', '门槛', '电报群', 'telegram', 't\\.me/', 'vx', '微信', '加我', '私信',
  '包养', '外围', '楼凤', 'spa', '同城', '空降', '下海', '资源', '看片', '黄片',
  '线上下单', '扫码', '二维码', '主页看', '看我简介', '点我主页',
];

const ADULT_HINT_RE = new RegExp(ADULT_HINTS.join('|'), 'i');

function textOf(result: unknown): string {
  const obj = result as {
    legacy?: { full_text?: string };
    note_tweet?: { note_tweet_results?: { result?: { text?: string } } };
  };
  return obj?.note_tweet?.note_tweet_results?.result?.text || obj?.legacy?.full_text || '';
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

function followersOf(result: unknown): number {
  const legacy = (result as { core?: { user_results?: { result?: { legacy?: { followers_count?: number } } } } })
    ?.core?.user_results?.result?.legacy;
  return legacy?.followers_count ?? 0;
}

function userCreatedAtOf(result: unknown): number {
  const legacy = (result as { core?: { user_results?: { result?: { legacy?: { created_at?: string } } } } })
    ?.core?.user_results?.result?.legacy;
  if (!legacy?.created_at) return 0;
  const parsed = Date.parse(legacy.created_at);
  return Number.isNaN(parsed) ? 0 : parsed;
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

  const hasAdultWord = ADULT_HINT_RE.test(text);
  const hasLink = /https?:\/\/|t\.co\/|t\.me\//i.test(text);
  const followers = followersOf(result);
  const userCreated = userCreatedAtOf(result);
  const accountAgeDays = userCreated ? (Date.now() - userCreated) / 86_400_000 : 9999;
  const level = settings.adultSpamLevel;

  if (!hasAdultWord && !hasLink) return '';

  let score = 0;
  if (hasAdultWord) score += 2;
  if (hasLink) score += 1;
  if (followers < 50) score += 2;
  else if (followers < 200) score += 1;
  if (accountAgeDays < 30) score += 2;
  else if (accountAgeDays < 180) score += 1;
  if (/\b(dm|私信|加我|门槛|电报|telegram|微信|vx)\b/i.test(text)) score += 2;

  const threshold = level === 'conservative' ? 6 : level === 'aggressive' ? 3 : 4;
  if (score >= threshold) {
    return `score=${score} followers=${followers} age=${Math.round(accountAgeDays)}d`;
  }
  return '';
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

/** Recursively walk an X GraphQL payload and collect tweet result objects. */
function walkTweets(node: unknown, out: unknown[], promotedCtx = false): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkTweets(item, out, promotedCtx);
    return;
  }
  const obj = node as Record<string, unknown>;
  // Entry/wrapper-level promoted markers (entryId promoted-…,
  // promotedMetadata) apply to the tweet inside; quoted inners
  // don't inherit because collection stops at the outer tweet.
  const ctx =
    promotedCtx ||
    (typeof obj.entryId === 'string' && /^promoted/i.test(obj.entryId)) ||
    Boolean(obj.promotedMetadata || obj.promoted_metadata);
  if (obj.__typename === 'Tweet' && (obj.legacy || obj.rest_id)) {
    out.push(ctx && !isPromoted(obj) ? { ...obj, promotedMetadata: true } : obj);
    return;
  }
  for (const value of Object.values(obj)) walkTweets(value, out, ctx);
}

function harvestPayload(payload: unknown): void {
  if (!getSettings().enabled) return;
  const results: unknown[] = [];
  walkTweets(payload, results);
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
    for (const sink of sinks) {
      try {
        sink(tweet);
      } catch (err) {
        console.error('[Oh My X] tweet sink failed', err);
      }
    }
  }
}

function tryParse(text: string): unknown {
  if (!text || (text[0] !== '{' && text[0] !== '[')) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function shouldInspect(url: string): boolean {
  return url.includes('/graphql/') || url.includes('/i/api/') || url.includes('/2/timeline');
}

function pageWindow(): Window & typeof globalThis {
  return (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window) as Window & typeof globalThis;
}

export function installNetworkHooks(): void {
  const win = pageWindow() as Window & typeof globalThis & { __omxHooked?: boolean };
  if (win.__omxHooked) return;
  win.__omxHooked = true;

  const originalFetch = win.fetch;
  win.fetch = function patchedFetch(this: unknown, ...args: Parameters<typeof fetch>) {
    const input = args[0];
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    const promise = originalFetch.apply(this, args);
    if (shouldInspect(url)) {
      promise
        .then((res) => {
          res
            .clone()
            .text()
            .then((text) => {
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
    this: XMLHttpRequest & { __omxUrl?: string },
    ...args: unknown[]
  ) {
    this.addEventListener('load', () => {
      const url = this.__omxUrl || '';
      if (!shouldInspect(url)) return;
      try {
        if (!this.responseType || this.responseType === 'text') {
          const data = tryParse(this.responseText);
          if (data) harvestPayload(data);
        }
      } catch {
        /* ignore */
      }
    });
    return (origSend as (...a: unknown[]) => void).apply(this, args);
  } as typeof OrigXHR.prototype.send;
}
