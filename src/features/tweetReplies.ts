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
// template and the response field locations can all move. On any
// failure the popup degrades to the "Open in X" footer link.

export interface ReplyTweet {
  id: string;
  author: string;
  authorName: string;
  avatarUrl: string;
  text: string;
  createdAtMs: number | null;
  likes: number | undefined;
  retweets: number | undefined;
  replies: number | undefined;
  inReplyTo: string | null;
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
}

let cachedOp: OperationRecord | null = null;
// In-memory cache so reopening the same tweet does not re-fetch.
const repliesCache = new Map<string, RepliesPage>();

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
    if (!after.startsWith('",name:"TweetDetail"')) continue;
    const template = parseTemplate(jsonEscaped);
    if (template) return { queryId: qid, template };
  }
  return null;
}

async function discoverTweetDetail(tweetId: string): Promise<OperationRecord> {
  if (cachedOp) return cachedOp;
  // Primary: SSR document of the status page.
  try {
    const res = await fetch(`https://x.com/i/web/status/${tweetId}`, {
      credentials: 'include',
    });
    if (res.ok) {
      const html = await res.text();
      const rec = extractOperationFromHtml(html);
      if (rec) {
        cachedOp = rec;
        return rec;
      }
    }
  } catch {
    /* fall through to placeholder */
  }
  // Secondary: community queryId registry (public GitHub raw file).
  try {
    const res = await fetch(PLACEHOLDER_URL);
    const json = (await res.json()) as {
      TweetDetail?: { queryId?: string };
    };
    const qid = json?.TweetDetail?.queryId;
    if (qid) {
      const rec: OperationRecord = {
        queryId: qid,
        template: { ...FALLBACK_VARIABLES },
      };
      cachedOp = rec;
      return rec;
    }
  } catch {
    /* fall through to hardcoded */
  }
  // Last resort.
  const rec: OperationRecord = {
    queryId: FALLBACK_QUERY_ID,
    template: { ...FALLBACK_VARIABLES },
  };
  cachedOp = rec;
  return rec;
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
  return {
    id: restId,
    author:
      (userCore.screen_name as string | undefined) ||
      (userLegacy.screen_name as string | undefined) ||
      '',
    authorName:
      (userCore.name as string | undefined) ||
      (userLegacy.name as string | undefined) ||
      '',
    avatarUrl: avatar,
    text:
      noteText ||
      (details.full_text as string | undefined) ||
      (legacy.full_text as string | undefined) ||
      '',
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

// Walk the TweetDetail response and collect reply tweets plus the
// next-page cursor. Entries are ordered ancestors -> focal -> replies,
// so only entries at or after the focal tweet count, and the focal
// tweet itself is excluded.
function extractReplies(data: unknown, focalTweetId: string): RepliesPage {
  const replies: ReplyTweet[] = [];
  let nextCursor: string | null = null;
  const root = (data as Record<string, unknown> | undefined) || {};
  const conv = root.threaded_conversation_with_injections_v2 as
    | { instructions?: Array<Record<string, unknown>> }
    | undefined;
  const instructions =
    conv?.instructions ||
    (
      (root.tweetResult as { result?: { timeline?: { instructions?: Array<Record<string, unknown>> } } } | undefined)
        ?.result?.timeline?.instructions
    ) ||
    [];
  let seenFocal = false;
  const seen = new Set<string>();
  const collect = (result: unknown): void => {
    const tw = parseTweetResult(result);
    if (!tw || seen.has(tw.id)) return;
    seen.add(tw.id);
    if (tw.id === focalTweetId) {
      seenFocal = true;
      return;
    }
    if (!seenFocal) return; // ancestor: before the focal tweet
    replies.push(tw);
  };
  for (const inst of instructions) {
    if (inst.type === 'TimelinePinEntry') {
      const entry = inst.entry as Record<string, unknown> | undefined;
      const content = entry?.content as Record<string, unknown> | undefined;
      const itemContent = content?.itemContent as Record<string, unknown> | undefined;
      if (itemContent?.tweet_results) {
        collect((itemContent.tweet_results as { result?: unknown }).result);
      }
      continue;
    }
    if (inst.type !== 'TimelineAddEntries') continue;
    const entries = (inst.entries as Array<Record<string, unknown>> | undefined) || [];
    for (const entry of entries) {
      const entryId = (entry.entryId as string | undefined) || '';
      const content = (entry.content as Record<string, unknown> | undefined) || {};
      // Pagination cursor.
      if (
        entryId.startsWith('cursor-bottom-') ||
        entryId.startsWith('cursor-showMore-') ||
        content.entryType === 'TimelineTimelineCursor'
      ) {
        const cursorType = content.cursorType as string | undefined;
        if (cursorType === 'Bottom' || cursorType === 'ShowMore' || entryId.startsWith('cursor-')) {
          const v = content.value as string | undefined;
          if (v) nextCursor = v;
        }
        continue;
      }
      const itemContent = content.itemContent as Record<string, unknown> | undefined;
      if (itemContent?.tweet_results) {
        collect((itemContent.tweet_results as { result?: unknown }).result);
        continue;
      }
      // Module entry (e.g. conversationthread-<id>): replies inside items.
      const items = content.items as Array<Record<string, unknown>> | undefined;
      if (items) {
        for (const item of items) {
          const itemContent2 = (
            item.item as { itemContent?: Record<string, unknown> } | undefined
          )?.itemContent;
          if (itemContent2?.tweet_results) {
            collect((itemContent2.tweet_results as { result?: unknown }).result);
          }
        }
      }
    }
  }
  return {
    replies,
    nextCursor,
    quotedPermalink: extractQuotedPermalink(data, focalTweetId),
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
  if (cursor) variables.cursor = cursor;
  const url =
    'https://x.com/i/api/graphql/' +
    op.queryId +
    '/TweetDetail' +
    '?variables=' +
    encodeURIComponent(JSON.stringify(variables)) +
    '&features=' +
    encodeURIComponent(JSON.stringify(FEATURES)) +
    '&fieldToggles=' +
    encodeURIComponent(JSON.stringify(FIELD_TOGGLES));
  const res = await fetch(url, {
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
    const post = await fetch(
      'https://x.com/i/api/graphql/' + op.queryId + '/TweetDetail',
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
    if (!post.ok) throw new Error('HTTP ' + post.status);
    return (await post.json()) as unknown;
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return (await res.json()) as unknown;
}

// Fetch one page of replies for a tweet. Page 1 is cached per tweet
// id; later pages are fetched on demand (cursor). On a 404/422 the
// operation is rediscovered once and the call retried once.
export async function fetchTweetReplies(
  tweetId: string,
  cursor?: string,
): Promise<RepliesPage> {
  if (!cursor) {
    const cached = repliesCache.get(tweetId);
    if (cached) return cached;
  }
  const op = await discoverTweetDetail(tweetId);
  let data: unknown;
  try {
    data = await callTweetDetail(op, tweetId, cursor);
  } catch (err) {
    // Stale queryId / renamed variable: rediscover once and retry once.
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('404') || msg.includes('422')) {
      cachedOp = null;
      const fresh = await discoverTweetDetail(tweetId);
      data = await callTweetDetail(fresh, tweetId, cursor);
    } else {
      throw err;
    }
  }
  const page = extractReplies(
    (data as { data?: unknown } | undefined)?.data ?? data,
    tweetId,
  );
  if (!cursor) {
    // Cache page 1 (replies + cursor) so reopening is free.
    repliesCache.set(tweetId, page);
  } else if (repliesCache.has(tweetId)) {
    const prev = repliesCache.get(tweetId) as RepliesPage;
    const merged: RepliesPage = {
      replies: [...prev.replies, ...page.replies],
      nextCursor: page.nextCursor,
      quotedPermalink: prev.quotedPermalink ?? page.quotedPermalink,
    };
    repliesCache.set(tweetId, merged);
  }
  return page;
}

// Drop the per-tweet cache entry (e.g. after a failed load, so the
// next open retries instead of serving a stale empty page).
export function clearRepliesCache(tweetId: string): void {
  repliesCache.delete(tweetId);
}
