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
function hookSource(channel: string): string {
  return `;(function(){
  var CHANNEL = ${JSON.stringify(channel)};
  if (window.__omxHooked) {
    window.postMessage({ __omxBridge: CHANNEL, kind: 'ready' }, location.origin);
    return;
  }
  window.__omxHooked = true;
  function inspect(url) {
    return url.indexOf('/graphql/') !== -1 || url.indexOf('/i/api/') !== -1 || url.indexOf('/2/timeline') !== -1;
  }
  function send(url, text) {
    try {
      if (!text || (text[0] !== '{' && text[0] !== '[')) return;
      window.postMessage({ __omxBridge: CHANNEL, kind: 'payload', url: url, text: text }, location.origin);
    } catch (e) { /* bridge closed */ }
  }
  var originalFetch = window.fetch;
  window.fetch = function() {
    var input = arguments[0];
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var promise = originalFetch.apply(this, arguments);
    if (inspect(url)) {
      promise.then(function(res) {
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
    this.addEventListener('load', function() {
      var url = self.__omxUrl || '';
      if (!inspect(url)) return;
      try {
        if (!self.responseType || self.responseType === 'text') send(url, self.responseText);
      } catch (e) { /* ignore */ }
    });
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
      const parsed = tryParse(data.text);
      if (parsed) harvestPayload(parsed);
    }
  });

  const inject = (): void => {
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
      script.textContent = hookSource(channel);
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch {
      /* status stays pending; retry/fallback decides */
    }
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
function installDirectHooks(channel: string): boolean {
  try {
    const win = pageWindow() as Window & typeof globalThis & { __omxHooked?: boolean };
    if (win.__omxHooked) return true;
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
                hookPayloads += 1;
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
            hookPayloads += 1;
            const data = tryParse(this.responseText);
            if (data) harvestPayload(data);
          }
        } catch {
          /* ignore */
        }
      });
      return (origSend as (...a: unknown[]) => void).apply(this, args);
    } as typeof OrigXHR.prototype.send;
    win.__omxHooked = true;
    void channel;
    return win.fetch !== originalFetch;
  } catch {
    return false;
  }
}
