// Fetch a tweet's replies via X's internal GraphQL TweetDetail API.
// The userscript runs on x.com with the user's own session, so the
// request carries the user's cookies (credentials: 'include').
//
// Why not an iframe: X refuses to be framed (the frame only renders
// Chrome's "x.com refused to connect" page), so replies are fetched
// as data and rendered by the userscript itself.
//
// How it works (verified live 2026-11-17, x-mcp):
// 1. The TweetDetail queryId + variable template are extracted at
//    runtime from the SSR HTML of https://x.com/i/web/status/<id>
//    (Format B: key:"<queryId>{<JSON>}",name:"TweetDetail"). The
//    queryId rotates with every X front-end build, so it is never
//    hardcoded as the primary source.
// 2. GET https://x.com/i/api/graphql/<queryId>/TweetDetail with the
//    Bearer token (public web-client token), the ct0 cookie as
//    x-csrf-token, and OAuth2Session headers. Since Nov 2026 the
//    x-client-transaction-id signer is NOT required.
// 3. Replies are read from
//    data.threaded_conversation_with_injections_v2.instructions,
//    preferring the new details.*/counts.* fields with legacy.*
//    as fallback.
//
// Fragility (expected): the queryId rotates with every X build
// (mitigated by runtime extraction + placeholder.json fallback +
// hardcoded last resort); the SSR record format, the variable
// template and the response field locations can all move.
//
// Failure vs empty (2026-12-12, Windows B): posts with replies
// showed "暂无评论" after a long load and the empty page was
// cached, so reopening was instantly empty. A stale queryId /
// renamed variable / moved response shape must therefore surface
// as a load FAILURE (error note + retry in the popup, never
// cached), not as zero replies: GraphQL error payloads, responses
// with no recognisable instructions, and first pages where the
// focal tweet itself is missing all throw, and fetchTweetReplies
// retries with the next discovery source before giving up. Only a
// recognised response that contains the focal tweet and no replies
// counts as genuinely empty.

export interface ReplyTweet {
  id: string;
  author: string;
  authorName: string;
  avatarUrl: string;
  text: string;
  /** X's own Grok translation (grok_translated_post_with_availability)
   *  when the payload carries one — native detail auto-shows it, so
   *  popup comments must too instead of always rendering the
   *  original-language full_text (phaseAM live check). */
  translatedText?: string;
  sourceLanguage?: string;
  createdAtMs: number | null;
  likes: number | undefined;
  retweets: number | undefined;
  replies: number | undefined;
  inReplyTo: string | null;
  /** 0 = direct reply to focal, >0 = nested under another reply. */
  depth: number;
}

/** One focal-post media item, in TweetDetail order. The popup maps
 *  each cloned <video> to its own item (poster/media-key identity),
 *  never "first video gets the only URL" — a quoted post's video or
 *  a second focal video must not receive the first video's mp4. */
export interface FocalMedia {
  /** media_key / id_str when the payload carries one. */
  id: string | null;
  type: 'photo' | 'video' | 'animated_gif';
  /** Direct mp4 for video/GIF, image URL for photos. */
  url: string | null;
  posterUrl: string | null;
  altText: string | null;
}

/** One focal-text entity (link/mention/hashtag/cashtag/media) so the
 *  popup can re-render long text with live links instead of a plain
 *  textContent swap that destroys them. Indices are as delivered by
 *  X (the renderer validates UTF-16 vs code-point offsets). */
export interface FocalEntity {
  type: 'url' | 'mention' | 'hashtag' | 'cashtag' | 'media';
  /** Visible text: display_url, @handle, #tag, $SYM (no sigil for
   *  hashtag/cashtag/mention in `text`, sigil included in indices). */
  text: string;
  expandedUrl: string | null;
  indices: [number, number] | null;
}

export interface RepliesPage {
  replies: ReplyTweet[];
  nextCursor: string | null;
  /**
   * Permalink of the focal post's quoted post, when TweetDetail
   * carries one. The popup uses it to repair quoted/article cards
   * whose target is absent from the timeline DOM anchors.
   */
  quotedPermalink: string | null;
  /** Focal post full text (note_tweet/full_text) for popup expansion. */
  focalText: string | null;
  /** Focal post mp4 variant URL so the popup clone can play video.
   *  First focal video/GIF only; per-media mapping uses focalMedia. */
  focalVideoUrl: string | null;
  /** All focal media items (photos, videos, GIFs) in payload order. */
  focalMedia?: FocalMedia[];
  /** Focal text entities for rich long-text rendering in the popup. */
  focalEntities?: FocalEntity[];
  /** Quoted post's media, mapped only onto quoted-scope videos. */
  quotedMedia?: FocalMedia[];
  /** Quoted post full text + entities for quote long-text expansion. */
  quotedText?: string | null;
  quotedEntities?: FocalEntity[];
  /** Grok translation of the focal / quoted post when the payload
   *  carries one. The timeline clone may show no translation entry
   *  at all (e.g. an English post with auto-translate off), so the
   *  popup renders its own toggle from these instead of leaving
   *  the post untranslatable in the popup. */
  focalTranslatedText?: string | null;
  focalSourceLanguage?: string | null;
  quotedTranslatedText?: string | null;
  quotedSourceLanguage?: string | null;
  focalReplyCount: number | null;
}

// Public X web-client bearer token, identical for all web clients.
// It identifies the application, not the user.
const BEARER =
  'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

// Last-resort queryId (2026-11-27, fa0311/twitter-openapi). The
// primary source is always the SSR document; this is only used when
// both the SSR extraction and the placeholder.json fetch fail.
const FALLBACK_QUERY_ID = 'dQDdKtt882nl-Km98FJGSQ';
const PLACEHOLDER_URL =
  'https://raw.githubusercontent.com/fa0311/twitter-openapi/main/src/config/placeholder.json';

// Full feature flags for TweetDetail (fa0311/twitter-openapi,
// refreshed 2026-11-27). The full set is the safest default.
const FEATURES: Record<string, boolean> = {
  rweb_video_screen_enabled: false,
  rweb_cashtags_enabled: true,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  responsive_web_profile_redirect_enabled: true,
  rweb_tipjar_consumption_enabled: false,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  premium_content_api_read_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  responsive_web_grok_analyze_button_fetch_trends_enabled: false,
  responsive_web_grok_analyze_post_followups_enabled: true,
  rweb_cashtags_composer_attachment_enabled: true,
  responsive_web_jetfuel_frame: true,
  rweb_sports_post_context_enabled: true,
  x_elections_post_context_enabled: true,
  responsive_web_grok_share_attachment_enabled: true,
  responsive_web_grok_annotations_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  rweb_conversational_replies_downvote_enabled: false,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  content_disclosure_indicator_enabled: true,
  content_disclosure_ai_generated_indicator_enabled: true,
  responsive_web_grok_show_grok_translated_post: true,
  responsive_web_grok_analysis_button_from_backend: true,
  post_ctas_fetch_enabled: true,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: false,
  responsive_web_nested_quote_preview_enabled: true,
  responsive_web_grok_image_annotation_enabled: true,
  responsive_web_grok_imagine_annotation_enabled: true,
  responsive_web_made_on_x_label_enabled: false,
  responsive_web_grok_community_note_auto_translation_is_enabled: true,
  responsive_web_enhance_cards_enabled: false,
};

const FIELD_TOGGLES: Record<string, boolean> = {
  withPayments: false,
  withDmBlocks: false,
  withArticleRichContentState: true,
  withArticlePlainText: false,
  withArticleSummaryText: true,
  withArticleVoiceOver: true,
  withGrokAnalyze: false,
  withDisallowedReplyControls: false,
};

// Minimal variables used when no SSR template is available
// (fallback path only). The primary path always spreads the fresh
// SSR template, which carries the required __relay_internal__pv__*
// switches.
const FALLBACK_VARIABLES: Record<string, unknown> = {
  with_rux_injections: false,
  rankingMode: 'Relevance',
  includePromotedContent: false,
  withCommunity: true,
  withQuickPromoteEligibilityTweetFields: true,
  withBirdwatchNotes: true,
  withVoice: true,
};

interface OperationRecord {
  queryId: string;
  template: Record<string, unknown>;
  source: 'ssr' | 'placeholder' | 'fallback';
}

let cachedOp: OperationRecord | null = null;
// Per-source caches so a retry that excludes a failed queryId does
// not refetch the SSR document / placeholder.json just to learn the
// same record again.
let ssrOpCache: OperationRecord | null = null;
let placeholderOpCache: OperationRecord | null = null;
// In-memory cache so reopening the same tweet does not re-fetch.
// TTL + size cap: a permanent cache meant new replies never
// appeared until page reload and the Map grew without bound.
const REPLIES_CACHE_TTL_MS = 5 * 60 * 1000;
const REPLIES_CACHE_MAX = 50;
const repliesCache = new Map<string, { page: RepliesPage; at: number }>();
const inflight = new Map<string, Promise<RepliesPage>>();

/** fetch with a hard timeout: a hung SSR/GraphQL request used to
 *  leave the popup on 加载中 forever and stall the retry chain. */
async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  ms = 15000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (ctrl.signal.aborted) throw new TweetDetailError(`请求超时（${ms / 1000} 秒）`, true);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function getCt0(): string | null {
  const m = document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('ct0='));
  return m ? m.slice(4) : null;
}

// Parse the variable template embedded in the SSR document. The
// template is JSON, but how its quotes are escaped in the HTML can
// vary (raw JSON vs JS-string-escaped), so try the plausible shapes
// in order and take the first that parses to an object.
function parseTemplate(jsonEscaped: string): Record<string, unknown> | null {
  const attempts: Array<() => unknown> = [
    () => JSON.parse(jsonEscaped),
    () => JSON.parse(jsonEscaped.replace(/\\"/g, '"')),
    () => JSON.parse(JSON.parse('"' + jsonEscaped + '"')),
    () =>
      JSON.parse(
        JSON.parse(
          '"' + jsonEscaped.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"',
        ),
      ),
  ];
  for (const attempt of attempts) {
    try {
      const v = attempt();
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        return v as Record<string, unknown>;
      }
    } catch {
      /* try the next shape */
    }
  }
  return null;
}

// Extract the TweetDetail operation record (queryId + variable
// template) from a status page's SSR HTML. Format B:
// key:"<queryId>{<JSON>}",name:"TweetDetail". The name must be
// adjacent — result records share the key:"…{…}" shape but have no
// name after the string, so requiring ,name:"TweetDetail" is what
// tells them apart. Braces are matched by scanning (not regex)
// because the template contains URLs and quoted text.
function extractOperationFromHtml(html: string): OperationRecord | null {
  const re = /key:"([A-Za-z0-9_-]+)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const qid = m[1];
    const braceStart = m.index + m[0].length - 1; // position of '{'
    let depth = 0;
    let i = braceStart;
    let inStr = false;
    let esc = false;
    for (; i < html.length; i++) {
      const ch = html[i];
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === '"') {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) continue;
    const jsonEscaped = html.slice(braceStart, i + 1);
    const after = html.slice(i + 1, i + 24);
    const before = html.slice(Math.max(0, m.index - 96), m.index);
    const adjacent =
      after.startsWith('",name:"TweetDetail"') ||
      before.includes('name:"TweetDetail"');
    if (!adjacent) continue;
    const template = parseTemplate(jsonEscaped);
    if (template) return { queryId: qid, template, source: 'ssr' };
  }
  // Other record shapes seen across builds:
  //   {queryId:"<id>",operationName:"TweetDetail",...}
  //   {operationName:"TweetDetail",queryId:"<id>",...}
  //   id:"<id>",name:"TweetDetail"   (no variable template)
  const qidRe = /(?:queryId|id):"([A-Za-z0-9_-]{8,})"/g;
  while ((m = qidRe.exec(html)) !== null) {
    const window = html.slice(Math.max(0, m.index - 160), m.index + 240);
    if (!window.includes('"TweetDetail"')) continue;
    return {
      queryId: m[1],
      template: { ...FALLBACK_VARIABLES },
      source: 'ssr',
    };
  }
  return null;
}

// X's CSP blocks page fetch() to raw.githubusercontent.com (real-X
// 2026-12-13), so the placeholder registry must go through
// GM_xmlhttpRequest (grant + @connect already declared), which is
// not subject to page CSP. Plain fetch only as no-GM fallback.
async function fetchPlaceholderQueryId(): Promise<string | null> {
  if (typeof GM_xmlhttpRequest === 'function') {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (v: string | null) => { if (!settled) { settled = true; resolve(v); } };
      const timer = setTimeout(() => settle(null), 8000);
      try {
        GM_xmlhttpRequest({
          method: 'GET', url: PLACEHOLDER_URL, timeout: 8000,
          onload: (res) => {
            clearTimeout(timer);
            try {
              if (res.status < 200 || res.status >= 300) return settle(null);
              const json = JSON.parse(res.responseText || '') as { TweetDetail?: { queryId?: string } };
              const qid = json?.TweetDetail?.queryId || '';
              settle(/^[A-Za-z0-9_-]{8,}$/.test(qid) ? qid : null);
            } catch { settle(null); }
          },
          onerror: () => { clearTimeout(timer); settle(null); },
          ontimeout: () => { clearTimeout(timer); settle(null); },
        });
      } catch { clearTimeout(timer); settle(null); }
    });
  }
  // No GM: plain fetch would only re-hit X's CSP; skip to hardcoded.
  return null;
}

/** API base = the origin the script is actually running on.
 *  @match includes m.x.com and twitter.com; hardcoding
 *  https://x.com there made the SSR/GraphQL fetches cross-origin
 *  (credentials included, no CORS grant) and replies always
 *  failed on those hosts. Permalinks stay canonical x.com —
 *  only the credentialed API calls need same-origin. */
function apiOrigin(): string {
  const origin = location.origin;
  return origin && origin !== 'null' ? origin : 'https://x.com';
}

async function discoverTweetDetail(
  tweetId: string,
  excludeQueryIds: ReadonlySet<string> = new Set(),
): Promise<OperationRecord | null> {
  if (cachedOp && !excludeQueryIds.has(cachedOp.queryId)) return cachedOp;
  // Primary: SSR document of the status page.
  // If the cached SSR op is the excluded (failed) one, refetch the
  // document: queryIds rotate in long sessions and a permanent
  // per-source cache could never self-heal without a page reload.
  if (ssrOpCache && excludeQueryIds.has(ssrOpCache.queryId)) ssrOpCache = null;
  if (placeholderOpCache && excludeQueryIds.has(placeholderOpCache.queryId)) {
    placeholderOpCache = null;
  }
  if (!ssrOpCache) {
    try {
      const res = await fetchWithTimeout(`${apiOrigin()}/i/web/status/${tweetId}`, {
        credentials: 'include',
      });
      if (res.ok) {
        const html = await res.text();
        ssrOpCache = extractOperationFromHtml(html);
      }
    } catch {
      /* fall through to placeholder */
    }
  }
  if (ssrOpCache && !excludeQueryIds.has(ssrOpCache.queryId)) {
    cachedOp = ssrOpCache;
    return ssrOpCache;
  }
  // Secondary: community queryId registry (public GitHub raw file).
  if (!placeholderOpCache) {
    try {
      const qid = await fetchPlaceholderQueryId();
      if (qid) {
        placeholderOpCache = {
          queryId: qid,
          template: { ...FALLBACK_VARIABLES },
          source: 'placeholder',
        };
      }
    } catch {
      /* fall through to hardcoded */
    }
  }
  if (placeholderOpCache && !excludeQueryIds.has(placeholderOpCache.queryId)) {
    cachedOp = placeholderOpCache;
    return placeholderOpCache;
  }
  // Last resort.
  if (!excludeQueryIds.has(FALLBACK_QUERY_ID)) {
    const rec: OperationRecord = {
      queryId: FALLBACK_QUERY_ID,
      template: { ...FALLBACK_VARIABLES },
      source: 'fallback',
    };
    cachedOp = rec;
    return rec;
  }
  return null;
}

// Resolve a reply author's avatar URL. The Nov 2026 user object
// moved the avatar to a top-level `avatar` field, but whether it is
// a plain URL string or an object (e.g. { image_url }) was not
// pinned down — and a non-string coerced into img.src renders as a
// broken "[object Object]" image. So accept every plausible shape
// and return '' when none yields a real URL (the renderer then
// omits the <img> instead of showing a broken one).
function userAvatarUrl(
  userResult: Record<string, unknown> | undefined,
): string {
  if (!userResult) return '';
  const pick = (v: unknown): string | null => {
    if (typeof v === 'string' && v.startsWith('http')) return v;
    return null;
  };
  const avatar = userResult.avatar;
  if (typeof avatar === 'string') {
    const u = pick(avatar);
    if (u) return u;
  } else if (avatar && typeof avatar === 'object') {
    const a = avatar as Record<string, unknown>;
    for (const key of [
      'image_url',
      'profile_image_url_https',
      'profile_image_url',
      'url',
    ]) {
      const u = pick(a[key]);
      if (u) return u;
    }
  }
  const legacy = (userResult.legacy as Record<string, unknown> | undefined) || {};
  const fromLegacy = pick(legacy.profile_image_url_https);
  if (fromLegacy) return fromLegacy;
  const direct = pick(userResult.profile_image_url_https);
  if (direct) return direct;
  return '';
}

/** X's API HTML-escapes full_text / names (& -> &amp;, < -> &lt;);
 *  rendering those strings via textContent showed the literal
 *  "&amp;" in popup comments. Decode once, single-pass, so a
 *  literally-typed "&amp;" (sent as &amp;amp;) stays "&amp;". */
export function decodeHtmlEntities(value: string): string {
  if (!value.includes('&')) return value;
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  };
  return value.replace(
    /&(#\d+|#[xX][0-9a-fA-F]+|amp|lt|gt|quot|apos);/g,
    (whole, body: string) => {
      if (body[0] === '#') {
        const code =
          body[1] === 'x' || body[1] === 'X'
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return named[body] ?? whole;
    },
  );
}

// Parse one tweet result object into a plain ReplyTweet. Prefers the
// new (Nov 2026) details.*/counts.* locations, falls back to legacy.*.
function parseTweetResult(result: unknown): ReplyTweet | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  // Unwrap TweetWithVisibilityResults; skip deleted/unavailable.
  const tw = (r.tweet as Record<string, unknown> | undefined) || r;
  if (tw.__typename === 'TweetTombstone') return null;
  const restId = tw.rest_id as string | undefined;
  if (!restId) return null;
  const legacy = (tw.legacy as Record<string, unknown> | undefined) || {};
  const details = (tw.details as Record<string, unknown> | undefined) || {};
  const counts = (tw.counts as Record<string, unknown> | undefined) || {};
  const userResult = (
    tw.core as { user_results?: { result?: Record<string, unknown> } } | undefined
  )?.user_results?.result;
  const userCore = (userResult?.core as Record<string, unknown> | undefined) || {};
  const userLegacy = (userResult?.legacy as Record<string, unknown> | undefined) || {};
  const noteText = (
    tw.note_tweet as
      | { note_tweet_results?: { result?: { text?: string } } }
      | undefined
  )?.note_tweet_results?.result?.text;
  const replyTo = tw.reply_to_results as { rest_id?: string } | undefined;
  const avatar = userAvatarUrl(userResult);
  const grok = asRec(tw.grok_translated_post_with_availability);
  const grokData = grok && grok.is_available !== false ? asRec(grok.data) : null;
  const rawTranslation = grokData ? asStr(grokData.translation) : null;
  const translatedText = rawTranslation
    ? decodeHtmlEntities(rawTranslation)
    : null;
  const sourceLanguage = grokData
    ? asStr(grokData.source_language)?.trim() || null
    : null;
  const destinationLanguage = grokData
    ? asStr(grokData.destination_language)?.trim() || null
    : null;
  const text = decodeHtmlEntities(
    noteText ||
      (details.full_text as string | undefined) ||
      (legacy.full_text as string | undefined) ||
      '',
  );
  // A missing/blank/non-string source_language must not discard
  // a real translation (audit P2-4): keep translatedText whenever
  // it differs from the original, and only apply the
  // source === destination filter when both languages are known.
  // sourceLanguage is carried only when present (the renderer
  // falls back to a generic "translated" label without it).
  const hasTranslation =
    !!translatedText &&
    translatedText !== text &&
    !(
      sourceLanguage &&
      destinationLanguage &&
      sourceLanguage.toLowerCase() === destinationLanguage.toLowerCase()
    );
  return {
    id: restId,
    author:
      (userCore.screen_name as string | undefined) ||
      (userLegacy.screen_name as string | undefined) ||
      '',
    authorName: decodeHtmlEntities(
      (userCore.name as string | undefined) ||
        (userLegacy.name as string | undefined) ||
        '',
    ),
    avatarUrl: avatar,
    text,
    ...(hasTranslation
      ? {
          translatedText: translatedText as string,
          ...(sourceLanguage ? { sourceLanguage } : {}),
        }
      : {}),
    createdAtMs:
      (details.created_at_ms as number | undefined) ??
      (typeof legacy.created_at === 'string'
        ? Date.parse(legacy.created_at)
        : null),
    likes:
      (counts.favorite_count as number | undefined) ??
      (legacy.favorite_count as number | undefined),
    retweets:
      (counts.retweet_count as number | undefined) ??
      (legacy.retweet_count as number | undefined),
    replies:
      (counts.reply_count as number | undefined) ??
      (legacy.reply_count as number | undefined),
    inReplyTo:
      replyTo?.rest_id ||
      (legacy.in_reply_to_status_id_str as string | undefined) ||
      null,
    depth: 0,
  };
}

function normalizeStatusPermalink(value: unknown, focalTweetId: string): string | null {
  if (typeof value !== 'string') return null;
  const match = value.match(
    /(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]+)\/status\/(\d+)(?:[/?#]|$)/,
  );
  if (!match || match[2] === focalTweetId) return null;
  return `https://x.com/${match[1]}/status/${match[2]}`;
}

function permalinkFromTweetResult(result: unknown, focalTweetId: string): string | null {
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  const tw = (record.tweet as Record<string, unknown> | undefined) || record;
  const restId = tw.rest_id;
  if (typeof restId !== 'string' || !/^\d+$/.test(restId) || restId === focalTweetId) {
    return null;
  }
  const userResult = (
    tw.core as { user_results?: { result?: Record<string, unknown> } } | undefined
  )?.user_results?.result;
  const userCore = (userResult?.core as Record<string, unknown> | undefined) || {};
  const userLegacy = (userResult?.legacy as Record<string, unknown> | undefined) || {};
  const author = userCore.screen_name || userLegacy.screen_name;
  if (typeof author === 'string' && /^[A-Za-z0-9_]+$/.test(author)) {
    return `https://x.com/${author}/status/${restId}`;
  }
  // /i/status/<id> is X's canonical id-only permalink and redirects
  // to the author permalink (rendering the article reader for an
  // article post), so it is a safe fallback without a screen name.
  return `https://x.com/i/status/${restId}`;
}

function quotedPermalinkFromFocal(
  focal: Record<string, unknown>,
  focalTweetId: string,
): string | null {
  const legacy = (focal.legacy as Record<string, unknown> | undefined) || {};
  const legacyPermalink = legacy.quoted_status_permalink as
    | Record<string, unknown>
    | undefined;
  for (const value of [legacyPermalink?.expanded, legacyPermalink?.url]) {
    const url = normalizeStatusPermalink(value, focalTweetId);
    if (url) return url;
  }

  const quotedResult =
    (focal.quoted_status_result as { result?: unknown } | undefined)?.result ??
    (focal.quoted_status as { result?: unknown } | undefined)?.result ??
    focal.quoted_status;
  const fromResult = permalinkFromTweetResult(quotedResult, focalTweetId);
  if (fromResult) return fromResult;

  const quotedId = legacy.quoted_status_id_str;
  if (typeof quotedId === 'string' && /^\d+$/.test(quotedId) && quotedId !== focalTweetId) {
    return `https://x.com/i/status/${quotedId}`;
  }
  return null;
}

/**
 * Extract the focal post's quoted permalink from a TweetDetail
 * response. Timeline DOM for a quoted X Article contains no anchor
 * to the quoted post, but the response already fetched for comments
 * carries quoted_status_result and/or legacy.quoted_status_permalink.
 * Search is bounded and keyed to the focal rest_id so a reply that
 * itself quotes another post cannot supply the wrong target.
 */
export function extractQuotedPermalink(data: unknown, focalTweetId: string): string | null {
  const stack: unknown[] = [data];
  const seen = new WeakSet<object>();
  let visited = 0;
  while (stack.length > 0 && visited < 20000) {
    const value = stack.pop();
    if (!value || typeof value !== 'object') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    visited++;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) stack.push(value[i]);
      continue;
    }
    const record = value as Record<string, unknown>;
    const focal =
      (record.tweet as Record<string, unknown> | undefined) || record;
    const restId = focal.rest_id;
    const legacy = (focal.legacy as Record<string, unknown> | undefined) || {};
    if (restId === focalTweetId || legacy.id_str === focalTweetId) {
      const url = quotedPermalinkFromFocal(focal, focalTweetId);
      if (url) return url;
    }
    const values = Object.values(record);
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
  }
  return null;
}

export interface ExtractedReplies extends RepliesPage {
  /** Instructions array found in a recognised location/shape. */
  recognized: boolean;
  /** The focal tweet itself was present in the entries. */
  sawFocal: boolean;
  instructionCount: number;
}

// Locate the instructions array across response-shape variants:
// the current threaded_conversation_with_injections_v2, the older
// _with_injections, tweetResult timeline wrappers, and finally any
// nested `instructions` array whose entries carry tweet_results
// (bounded search; quoted_status_result inside a tweet is never
// mistaken for an entry because it has no instructions array).
function findInstructions(
  data: unknown,
): Array<Record<string, unknown>> | null {
  const root = (data as Record<string, unknown> | undefined) || {};
  const asArray = (v: unknown): Array<Record<string, unknown>> | null =>
    Array.isArray(v) ? (v as Array<Record<string, unknown>>) : null;
  const conv = root.threaded_conversation_with_injections_v2 as
    | Record<string, unknown>
    | undefined;
  const convOld = root.threaded_conversation_with_injections as
    | Record<string, unknown>
    | undefined;
  const tweetResult = root.tweetResult as
    | { result?: Record<string, unknown> }
    | undefined;
  const candidates: unknown[] = [
    conv?.instructions,
    convOld?.instructions,
    (tweetResult?.result?.timeline as Record<string, unknown> | undefined)
      ?.instructions,
    (tweetResult?.result?.timeline_response as
      | Record<string, unknown>
      | undefined)?.instructions,
    (root.timeline as Record<string, unknown> | undefined)?.instructions,
    (root.timeline_response as Record<string, unknown> | undefined)
      ?.instructions,
  ];
  for (const c of candidates) {
    const arr = asArray(c);
    if (arr) return arr;
  }
  // Bounded deep search for an instructions array.
  const stack: unknown[] = [data];
  const seen = new WeakSet<object>();
  let visited = 0;
  while (stack.length > 0 && visited < 5000) {
    const value = stack.pop();
    if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    visited++;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) stack.push(value[i]);
      continue;
    }
    const record = value as Record<string, unknown>;
    const arr = asArray(record.instructions);
    if (
      arr &&
      arr.some(
        (inst) =>
          inst &&
          typeof inst === 'object' &&
          ('entries' in inst || 'entry' in inst || 'items' in inst),
      )
    ) {
      return arr;
    }
    const values = Object.values(record);
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
  }
  return null;
}

// Walk the TweetDetail response and collect reply tweets plus the
// next-page cursor. Entries are normally ordered ancestors ->
// focal -> replies, but the focal tweet is excluded BY ID ONLY:
// an earlier version dropped every tweet seen before the focal
// entry, so a response whose focal entry took a shape the walker
// missed (or a cursor page, which has no focal entry) silently
// produced zero replies for posts that have them. Instruction
// type is not gated either (TimelineAddEntries / TimelinePinEntry
// / TimelineAddToModule / TimelineReplaceEntry all carry entries);
// only promoted entries are skipped. Structural recursion follows
// entries/entry/items/item/content/moduleItems only, and stops at
// itemContent.tweet_results, so a quoted post nested inside a
// tweet result is never collected as a reply.

type Rec = Record<string, unknown>;
const asRec = (v: unknown): Rec | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null;
const asStr = (v: unknown): string | null =>
  typeof v === 'string' && v ? v : null;

/** Unwrap TweetWithVisibilityResults to the tweet record itself. */
function tweetRecordOf(result: unknown): Rec | null {
  const r = asRec(result);
  if (!r) return null;
  return asRec(r.tweet) || r;
}

function bestMp4Url(media: Rec): string | null {
  const info = asRec(media.video_info) || asRec(media.videoInfo);
  const variants = info?.variants;
  if (!Array.isArray(variants)) return null;
  let best: { url: string; bitrate: number } | null = null;
  for (const v of variants) {
    const vr = asRec(v);
    if (!vr || vr.content_type !== 'video/mp4') continue;
    const url = asStr(vr.url);
    if (!url) continue;
    const bitrate = typeof vr.bitrate === 'number' ? vr.bitrate : 0;
    if (!best || bitrate > best.bitrate) best = { url, bitrate };
  }
  return best?.url ?? null;
}

function focalMediaItem(raw: unknown): FocalMedia | null {
  const m = asRec(raw);
  if (!m) return null;
  const mp4 = bestMp4Url(m);
  const poster =
    asStr(m.media_url_https) || asStr(m.media_url) || asStr(m.poster_url);
  const rawType = (asStr(m.type) || '').toLowerCase();
  let type: FocalMedia['type'] | null = null;
  if (rawType === 'animated_gif' || rawType === 'gif') type = 'animated_gif';
  else if (rawType === 'video' || mp4) type = 'video';
  else if (rawType === 'photo' || poster) type = 'photo';
  if (!type) return null;
  // A GIF's media_url is its poster; a photo's is the image itself.
  const url = type === 'photo' ? poster : mp4;
  if (!url && !poster) return null;
  return {
    id: asStr(m.media_key) || asStr(m.id_str) || asStr(m.id),
    type,
    url,
    posterUrl: poster,
    altText:
      asStr(m.ext_alt_text) || asStr(m.alt_text) || asStr(m.altText),
  };
}

/**
 * All focal media in payload order. Known locations first
 * (extended_entities carries every item; entities.media only the
 * first), then a bounded deep walk as fallback. Quoted-post media
 * is never collected: descending into quoted_status* is refused, so
 * a quote's video can never be handed to a focal clone (or the
 * reverse). Items are deduped by media key/id/poster so the same
 * item listed in both extended_entities and entities appears once.
 */
function focalMediaFromResult(result: unknown): FocalMedia[] {
  const tw = tweetRecordOf(result);
  if (!tw) return [];
  const legacy = asRec(tw.legacy) || {};
  const details = asRec(tw.details) || {};
  const note = asRec(asRec(tw.note_tweet)?.note_tweet_results)?.result;
  const noteRec = asRec(note) || {};
  const arrays: unknown[] = [
    asRec(legacy.extended_entities)?.media,
    asRec(details.extended_entities)?.media,
    asRec(tw.extended_entities)?.media,
    asRec(legacy.entities)?.media,
    asRec(details.entities)?.media,
    asRec(noteRec.entity_set)?.media,
  ];
  const out: FocalMedia[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown): void => {
    const item = focalMediaItem(raw);
    if (!item) return;
    const key =
      item.id || item.posterUrl || `${item.type}:${item.url || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  for (const arr of arrays) {
    if (Array.isArray(arr)) for (const raw of arr) push(raw);
  }
  if (out.length > 0) return out;
  // Fallback shape: find media-shaped objects anywhere in the focal
  // record (still never inside the quoted post).
  const stack: unknown[] = [tw];
  const visited = new WeakSet<object>();
  let budget = 4000;
  while (stack.length > 0 && budget-- > 0) {
    const value = stack.pop();
    if (!value || typeof value !== 'object' || visited.has(value)) continue;
    visited.add(value);
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) stack.push(value[i]);
      continue;
    }
    const record = value as Rec;
    if (record.video_info || (record.media_url_https && record.type)) {
      push(record);
      continue;
    }
    for (const [key, v] of Object.entries(record)) {
      if (key === 'quoted_status_result' || key === 'quoted_status') continue;
      stack.push(v);
    }
  }
  return out;
}

function entityIndices(raw: Rec): [number, number] | null {
  const idx = raw.indices;
  if (
    Array.isArray(idx) &&
    idx.length === 2 &&
    typeof idx[0] === 'number' &&
    typeof idx[1] === 'number' &&
    idx[1] > idx[0]
  ) {
    return [idx[0], idx[1]];
  }
  return null;
}

/**
 * Focal text entities from every location X has used: legacy /
 * details entities and the note_tweet entity_set (long posts).
 * Deduped by type+indices+text; media entities are kept (type
 * 'media') so the renderer can drop the trailing t.co media link
 * X itself hides.
 */
function focalEntitiesFromResult(result: unknown): FocalEntity[] {
  const tw = tweetRecordOf(result);
  if (!tw) return [];
  const legacy = asRec(tw.legacy) || {};
  const details = asRec(tw.details) || {};
  const note = asRec(asRec(tw.note_tweet)?.note_tweet_results)?.result;
  const noteRec = asRec(note) || {};
  const containers: Rec[] = [];
  for (const c of [
    asRec(noteRec.entity_set),
    asRec(legacy.entities),
    asRec(details.entities),
    asRec(tw.entities),
    asRec(asRec(noteRec.rich_text)?.entity_set),
  ]) {
    if (c) containers.push(c);
  }
  const out: FocalEntity[] = [];
  const seen = new Set<string>();
  const push = (e: FocalEntity): void => {
    if (!e.text && !e.expandedUrl) return;
    const key = `${e.type}:${e.indices?.join('-') || ''}:${e.text}:${e.expandedUrl || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(e);
  };
  for (const c of containers) {
    const urls = Array.isArray(c.urls) ? c.urls : [];
    for (const raw of urls) {
      const u = asRec(raw);
      if (!u) continue;
      push({
        type: 'url',
        text: asStr(u.display_url) || asStr(u.url) || '',
        expandedUrl: asStr(u.expanded_url) || asStr(u.url),
        indices: entityIndices(u),
      });
    }
    const mentions = Array.isArray(c.user_mentions) ? c.user_mentions : [];
    for (const raw of mentions) {
      const m = asRec(raw);
      const name = m && asStr(m.screen_name);
      if (!m || !name) continue;
      push({
        type: 'mention',
        text: name,
        expandedUrl: `https://x.com/${name}`,
        indices: entityIndices(m),
      });
    }
    const hashtags = Array.isArray(c.hashtags) ? c.hashtags : [];
    for (const raw of hashtags) {
      const h = asRec(raw);
      const text = h && asStr(h.text);
      if (!h || !text) continue;
      push({
        type: 'hashtag',
        text,
        expandedUrl: `https://x.com/hashtag/${encodeURIComponent(text)}`,
        indices: entityIndices(h),
      });
    }
    const symbols = Array.isArray(c.symbols) ? c.symbols : [];
    for (const raw of symbols) {
      const sym = asRec(raw);
      const text = sym && asStr(sym.text);
      if (!sym || !text) continue;
      push({
        type: 'cashtag',
        text,
        expandedUrl: `https://x.com/search?q=${encodeURIComponent('$' + text)}&src=cashtag_click`,
        indices: entityIndices(sym),
      });
    }
    const media = Array.isArray(c.media) ? c.media : [];
    for (const raw of media) {
      const m = asRec(raw);
      if (!m) continue;
      push({
        type: 'media',
        text: asStr(m.display_url) || asStr(m.url) || '',
        expandedUrl: asStr(m.expanded_url) || asStr(m.url),
        indices: entityIndices(m),
      });
    }
  }
  return out;
}

function quotedResultOf(result: unknown): unknown {
  const tw = tweetRecordOf(result);
  if (!tw) return null;
  const legacy = asRec(tw.legacy) || {};
  return (
    asRec(tw.quoted_status_result)?.result ??
    asRec(tw.quoted_status)?.result ??
    asRec(legacy.quoted_status_result)?.result ??
    asRec(legacy.quoted_status)?.result ??
    tw.quoted_status ??
    null
  );
}

function quotedTextOf(result: unknown): string | null {
  const quoted = quotedResultOf(result);
  const tw = tweetRecordOf(quoted);
  if (!tw) return null;
  const legacy = asRec(tw.legacy) || {};
  const details = asRec(tw.details) || {};
  const note = asRec(asRec(tw.note_tweet)?.note_tweet_results)?.result;
  const raw =
    asStr(asRec(note)?.text) ||
    asStr(details.full_text) ||
    asStr(legacy.full_text);
  return raw ? decodeHtmlEntities(raw) : null;
}

export function extractReplies(data: unknown, focalTweetId: string): ExtractedReplies {
  const instructions = findInstructions(data);
  const collected: Array<{ tweet: ReplyTweet; entryId: string; raw: unknown }> = [];
  const seenIds = new Set<string>();
  // Bottom (next conversation page) outranks ShowMore (expand
  // one thread module) regardless of entry order: the popup's
  // load-more is page pagination, and taking a later-seen
  // ShowMore cursor made it re-fetch a module expansion instead
  // of the next page (or loop on the same replies). ShowMore is
  // only the fallback when the page carries no Bottom cursor.
  let bottomCursor: string | null = null;
  let showMoreCursor: string | null = null;

  const collect = (result: unknown, entryId: string): void => {
    const tw = parseTweetResult(result);
    if (!tw || seenIds.has(tw.id)) return;
    seenIds.add(tw.id);
    collected.push({ tweet: tw, entryId, raw: result });
  };

  const walk = (node: unknown, entryId: string, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 12) return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, entryId, depth + 1);
      return;
    }
    const record = node as Record<string, unknown>;
    const ownEntryId =
      typeof record.entryId === 'string' ? record.entryId : entryId;
    const ic0 = record.itemContent as Record<string, unknown> | undefined;
    const ct0 = record.content as Record<string, unknown> | undefined;
    if (
      // Related/discover/recommended injections TweetDetail mixes
      // into the conversation (entryIds like
      // tweetdetailrelatedtweets-… / relatedtweet-…): never
      // comments on the focal post, whatever their parent fields.
      /promoted|related|discover|recommend|suggest/i.test(ownEntryId) ||
      record.promotedMetadata ||
      record.promoted_metadata ||
      ic0?.promotedMetadata ||
      ic0?.promoted_metadata ||
      ct0?.promotedMetadata ||
      ct0?.promoted_metadata
    ) {
      return;
    }
    // Pagination cursor: entry-level, content-level, or nested
    // in itemContent (module items carry
    // item.itemContent{cursorType,value} — the walk recurses
    // 'item' but previously never looked inside itemContent for
    // a cursor, so ShowMore/Bottom cursors in that shape were
    // missed and load-more silently ended).
    const content = record.content as Record<string, unknown> | undefined;
    const cursorType =
      (record.cursorType as string | undefined) ||
      (content?.cursorType as string | undefined) ||
      (ic0?.cursorType as string | undefined);
    const isBottom =
      cursorType === 'Bottom' || ownEntryId.startsWith('cursor-bottom-');
    const isShowMore =
      cursorType === 'ShowMore' || ownEntryId.startsWith('cursor-showMore-');
    if (isBottom || isShowMore) {
      const v =
        (record.value as string | undefined) ||
        (content?.value as string | undefined) ||
        (ic0?.value as string | undefined);
      if (v) {
        // Last of each kind wins (replace-entry updates);
        // priority between kinds is decided at return.
        if (isBottom) bottomCursor = v;
        else showMoreCursor = v;
      }
      return;
    }
    const itemContent = record.itemContent as
      | Record<string, unknown>
      | undefined;
    if (itemContent?.tweet_results) {
      collect(
        (itemContent.tweet_results as { result?: unknown }).result,
        ownEntryId,
      );
      return;
    }
    if (record.tweet_results && record.entryType) {
      collect(
        (record.tweet_results as { result?: unknown }).result,
        ownEntryId,
      );
      return;
    }
    for (const key of [
      'instructions',
      'entries',
      'entry',
      'items',
      'item',
      'content',
      'moduleItems',
      // Cursor (and only cursor) shapes nest here; a
      // tweet_results itemContent returned above, and the key
      // list never descends into tweet_results/result, so a
      // quoted post inside a result still cannot be collected.
      'itemContent',
    ]) {
      if (key in record) walk(record[key], ownEntryId, depth + 1);
    }
  };

  if (instructions) {
    for (const inst of instructions) walk(inst, '', 0);
  }

  const focalIndex = collected.findIndex((c) => c.tweet.id === focalTweetId);
  const sawFocal = focalIndex >= 0;
  let replyEntries: Array<{ tweet: ReplyTweet; entryId: string; raw: unknown }>;
  if (sawFocal) {
    // Ancestors precede the focal tweet; replies follow it.
    replyEntries = collected
      .slice(focalIndex + 1)
      .filter((c) => c.tweet.id !== focalTweetId);
  } else {
    // No focal entry (cursor page, or a shape where the focal
    // tweet is not an entry): keep everything except the focal id,
    // but drop a leading ancestor run when reply markers show
    // where the replies start — a direct reply to the focal post
    // or a conversationthread module entry.
    const firstReply = collected.findIndex(
      (c) =>
        c.tweet.inReplyTo === focalTweetId ||
        c.entryId.startsWith('conversationthread-'),
    );
    replyEntries = (firstReply > 0 ? collected.slice(firstReply) : collected).filter(
      (c) => c.tweet.id !== focalTweetId,
    );
  }

  // Drop unrelated injections: on a focal page, a reply belongs
  // only when its inReplyTo chain reaches the focal post through
  // other KEPT replies. The old check accepted any collected id
  // as parent, so an unrelated thread's root was dropped but its
  // children (parent = that root, or an ancestor above the focal
  // post) leaked into the comments. Null inReplyTo (new shapes
  // omit it) is kept for conversationthread module entries, and
  // for plain tweet- entries only when the page carries no
  // conversationthread entries at all — when real thread modules
  // exist, a parentless plain entry is a related injection.
  if (sawFocal) {
    const hasThreadEntries = replyEntries.some((c) =>
      c.entryId.startsWith('conversationthread-'),
    );
    const keptIds = new Set<string>([focalTweetId]);
    const kept = new Set<(typeof replyEntries)[number]>();
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const c of replyEntries) {
        if (kept.has(c)) continue;
        const parent = c.tweet.inReplyTo;
        const parentlessOk =
          !parent &&
          (c.entryId.startsWith('conversationthread-') || !hasThreadEntries);
        if (parentlessOk || (parent && keptIds.has(parent))) {
          kept.add(c);
          keptIds.add(c.tweet.id);
          progressed = true;
        }
      }
    }
    replyEntries = replyEntries.filter((c) => kept.has(c));
  }
  // Depth from the inReplyTo chain (parents precede children in
  // thread modules); unknown parent on cursor pages counts nested.
  const depthById = new Map<string, number>();
  for (const c of replyEntries) {
    const parent = c.tweet.inReplyTo;
    let depth = 0;
    if (parent && parent !== focalTweetId) {
      depth = depthById.has(parent) ? (depthById.get(parent) as number) + 1 : 1;
    }
    c.tweet.depth = Math.min(depth, 4);
    depthById.set(c.tweet.id, c.tweet.depth);
  }
  const focal = sawFocal ? collected[focalIndex] : null;
  const focalMedia = focal ? focalMediaFromResult(focal.raw) : [];
  return {
    replies: replyEntries.map((c) => c.tweet),
    nextCursor: bottomCursor ?? showMoreCursor,
    quotedPermalink: extractQuotedPermalink(data, focalTweetId),
    focalText: focal?.tweet.text || null,
    focalVideoUrl:
      focalMedia.find((m) => m.type !== 'photo' && m.url)?.url ?? null,
    focalMedia,
    focalEntities: focal ? focalEntitiesFromResult(focal.raw) : [],
    quotedMedia: focal
      ? focalMediaFromResult(quotedResultOf(focal.raw))
      : [],
    quotedText: focal ? quotedTextOf(focal.raw) : null,
    quotedEntities: focal
      ? focalEntitiesFromResult(quotedResultOf(focal.raw))
      : [],
    focalTranslatedText: focal?.tweet.translatedText ?? null,
    focalSourceLanguage: focal?.tweet.sourceLanguage ?? null,
    quotedTranslatedText: focal
      ? parseTweetResult(quotedResultOf(focal.raw))?.translatedText ?? null
      : null,
    quotedSourceLanguage: focal
      ? parseTweetResult(quotedResultOf(focal.raw))?.sourceLanguage ?? null
      : null,
    focalReplyCount:
      typeof focal?.tweet.replies === 'number' ? focal.tweet.replies : null,
    recognized: instructions !== null,
    sawFocal,
    instructionCount: instructions?.length ?? 0,
  };
}

class TweetDetailError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = true) {
    super(message);
    this.name = 'TweetDetailError';
    this.retryable = retryable;
  }
}

// Validate a GraphQL payload and extract the page. Throws
// TweetDetailError when the payload is an error / unrecognised
// shape rather than a genuine (possibly empty) replies page, so
// callers retry with another queryId and never cache the failure
// as "no replies".
function parseTweetDetailPayload(
  payload: unknown,
  focalTweetId: string,
  isFirstPage: boolean,
): RepliesPage {
  const root = (payload as Record<string, unknown> | undefined) || {};
  const errors = Array.isArray(root.errors)
    ? (root.errors as Array<Record<string, unknown>>)
    : [];
  const errorText = errors
    .map((e) => (typeof e?.message === 'string' ? e.message : ''))
    .filter(Boolean)
    .join('; ');
  const data = (root.data as unknown) ?? payload;
  const page = extractReplies(data, focalTweetId);
  if (!page.recognized) {
    throw new TweetDetailError(
      'TweetDetail response not recognised' +
        (errorText ? `: ${errorText}` : ''),
    );
  }
  if (page.replies.length === 0 && errors.length > 0) {
    throw new TweetDetailError(
      `TweetDetail GraphQL error${errorText ? `: ${errorText}` : ''}`,
    );
  }
  if (isFirstPage && !page.sawFocal && page.replies.length === 0) {
    // A genuine first page always contains the focal tweet entry;
    // its absence means the query/variables are stale, not that
    // the post has no replies.
    throw new TweetDetailError(
      'TweetDetail first page missing focal tweet' +
        (errorText ? `: ${errorText}` : ''),
    );
  }
  return {
    replies: page.replies,
    nextCursor: page.nextCursor,
    quotedPermalink: page.quotedPermalink,
    focalText: page.focalText,
    focalVideoUrl: page.focalVideoUrl,
    focalMedia: page.focalMedia,
    focalEntities: page.focalEntities,
    quotedMedia: page.quotedMedia,
    quotedText: page.quotedText,
    quotedEntities: page.quotedEntities,
    focalTranslatedText: page.focalTranslatedText,
    focalSourceLanguage: page.focalSourceLanguage,
    quotedTranslatedText: page.quotedTranslatedText,
    quotedSourceLanguage: page.quotedSourceLanguage,
    focalReplyCount: page.focalReplyCount,
  };
}

async function callTweetDetail(
  op: OperationRecord,
  tweetId: string,
  cursor?: string,
): Promise<unknown> {
  const ct0 = getCt0();
  if (!ct0) throw new Error('Not logged into x.com (no ct0 cookie)');
  const variables: Record<string, unknown> = {
    ...op.template,
    focalTweetId: tweetId,
  };
  // The SSR template is captured from a status page and can carry
  // a stale cursor / focal id of its own; a leftover cursor turns
  // page 1 into a cursor page with no focal entry. Only the
  // caller's cursor may be present.
  if (cursor) variables.cursor = cursor;
  else delete variables.cursor;
  if ('tweetId' in variables) variables.tweetId = tweetId;
  const url =
    apiOrigin() +
    '/i/api/graphql/' +
    op.queryId +
    '/TweetDetail' +
    '?variables=' +
    encodeURIComponent(JSON.stringify(variables)) +
    '&features=' +
    encodeURIComponent(JSON.stringify(FEATURES)) +
    '&fieldToggles=' +
    encodeURIComponent(JSON.stringify(FIELD_TOGGLES));
  const res = await fetchWithTimeout(url, {
    headers: {
      Authorization: 'Bearer ' + BEARER,
      'X-Csrf-Token': ct0,
      'X-Twitter-Auth-Type': 'OAuth2Session',
      'X-Twitter-Active-User': 'yes',
    },
    credentials: 'include',
  });
  // GET -> POST fallback (gobird): on 404, retry once with the
  // parameters in a JSON body.
  if (res.status === 404) {
    const post = await fetchWithTimeout(
      apiOrigin() + '/i/api/graphql/' + op.queryId + '/TweetDetail',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + BEARER,
          'X-Csrf-Token': ct0,
          'X-Twitter-Auth-Type': 'OAuth2Session',
          'X-Twitter-Active-User': 'yes',
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          queryId: op.queryId,
          variables,
          features: FEATURES,
          fieldToggles: FIELD_TOGGLES,
        }),
      },
    );
    if (!post.ok) {
      throw new TweetDetailError(
        'HTTP ' + post.status,
        post.status === 400 || post.status === 404 || post.status === 422,
      );
    }
    try {
      return (await post.json()) as unknown;
    } catch {
      throw new TweetDetailError('TweetDetail POST returned non-JSON');
    }
  }
  if (!res.ok) {
    throw new TweetDetailError(
      'HTTP ' + res.status,
      res.status === 400 || res.status === 404 || res.status === 422,
    );
  }
  try {
    return (await res.json()) as unknown;
  } catch {
    throw new TweetDetailError('TweetDetail returned non-JSON');
  }
}

// Fetch one page of replies for a tweet. Page 1 is cached per tweet
// id; later pages are fetched on demand (cursor). Only validated
// pages are cached — a failure (stale queryId, GraphQL error,
// unrecognised shape) throws after retrying with each remaining
// discovery source (SSR -> placeholder.json -> hardcoded), so the
// popup shows its error/retry state and the next open tries again
// instead of serving a cached empty page.
export async function fetchTweetReplies(
  tweetId: string,
  cursor?: string,
): Promise<RepliesPage> {
  if (!cursor) {
    const cached = repliesCache.get(tweetId);
    if (cached && Date.now() - cached.at < REPLIES_CACHE_TTL_MS) return cached.page;
    if (cached) repliesCache.delete(tweetId);
    const pending = inflight.get(tweetId);
    if (pending) return pending;
    const promise = fetchTweetRepliesUncached(tweetId).finally(() => {
      inflight.delete(tweetId);
    });
    inflight.set(tweetId, promise);
    return promise;
  }
  return fetchTweetRepliesUncached(tweetId, cursor);
}

async function fetchTweetRepliesUncached(
  tweetId: string,
  cursor?: string,
): Promise<RepliesPage> {
  const triedQueryIds = new Set<string>();
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const op = await discoverTweetDetail(tweetId, triedQueryIds);
    if (!op) break;
    triedQueryIds.add(op.queryId);
    try {
      const payload = await callTweetDetail(op, tweetId, cursor);
      const page = parseTweetDetailPayload(payload, tweetId, !cursor);
      cachedOp = op;
      if (!cursor) {
        repliesCache.set(tweetId, { page, at: Date.now() });
        while (repliesCache.size > REPLIES_CACHE_MAX) {
          const oldest = repliesCache.keys().next().value;
          if (oldest === undefined) break;
          repliesCache.delete(oldest);
        }
      } else if (repliesCache.has(tweetId)) {
        const prev = (repliesCache.get(tweetId) as { page: RepliesPage }).page;
        const seenIds = new Set(prev.replies.map((r) => r.id));
        const merged: RepliesPage = {
          replies: [
            ...prev.replies,
            ...page.replies.filter((r) => !seenIds.has(r.id)),
          ],
          nextCursor: page.nextCursor,
          quotedPermalink: prev.quotedPermalink ?? page.quotedPermalink,
          focalText: prev.focalText ?? page.focalText,
          focalVideoUrl: prev.focalVideoUrl ?? page.focalVideoUrl,
          focalMedia: prev.focalMedia ?? page.focalMedia,
          focalEntities: prev.focalEntities ?? page.focalEntities,
          quotedMedia: prev.quotedMedia ?? page.quotedMedia,
          quotedText: prev.quotedText ?? page.quotedText,
          quotedEntities: prev.quotedEntities ?? page.quotedEntities,
          focalReplyCount: prev.focalReplyCount ?? page.focalReplyCount,
          focalTranslatedText: prev.focalTranslatedText ?? page.focalTranslatedText,
          focalSourceLanguage: prev.focalSourceLanguage ?? page.focalSourceLanguage,
          quotedTranslatedText: prev.quotedTranslatedText ?? page.quotedTranslatedText,
          quotedSourceLanguage: prev.quotedSourceLanguage ?? page.quotedSourceLanguage,
        };
        repliesCache.set(tweetId, { page: merged, at: Date.now() });
      }
      return page;
    } catch (err) {
      lastError = err;
      if (cachedOp?.queryId === op.queryId) cachedOp = null;
      const retryable =
        err instanceof TweetDetailError ? err.retryable : true;
      if (!retryable) break;
      // else: rediscover excluding this queryId and try the next
      // source; a network-level failure also lands here and gets
      // a fresh attempt rather than an instant empty page.
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new TweetDetailError('TweetDetail request failed');
}

// Drop the per-tweet cache entry (e.g. after a failed load, so the
// next open retries instead of serving a stale empty page).
export function clearRepliesCache(tweetId: string): void {
  repliesCache.delete(tweetId);
}
