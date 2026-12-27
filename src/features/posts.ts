import { getSettings, onSettingsChange } from '../core/config';
import { articleTextOf, authorNameOf, handleOf, isOwnPostNode, isVideoPoster, postElements, postImagesOf, statusLinkOf, tweetIdOf } from '../core/dom';
import { onTweet } from '../core/network';
import { autoClean, getPost, putPost, trimPosts } from '../core/store';
import { debounce } from '../core/utils';
import type { HarvestedTweet, MediaItem, PostRecord } from '../core/types';

const seen = new Map<
  string,
  {
    firstSeen: number;
    lastSeen: number;
    textLen: number;
    mediaCount: number;
    mediaScore: number;
  }
>();
const pending = new Map<string, PostRecord>();
const SEEN_CAP = 10000;

/** Bounded seen-set (audit #2): evicting an id only means a
 *  re-seen post is re-captured, and capture merges user marks.
 *  Richness is tracked alongside: a post first captured empty or
 *  truncated (quote/poll network payload with no text, timeline
 *  "show more" not yet expanded, media not yet loaded) used to
 *  stay [无正文]/truncated for the whole session because the
 *  seen guard blocked the later, richer capture. */
function markSeen(id: string, textLen = 0, mediaCount = 0, mediaScore = 0): void {
  const now = Date.now();
  const state = seen.get(id);
  if (state) {
    state.lastSeen = now;
    state.textLen = Math.max(state.textLen, textLen);
    state.mediaCount = Math.max(state.mediaCount, mediaCount);
    state.mediaScore = Math.max(state.mediaScore, mediaScore);
    return;
  }
  seen.set(id, { firstSeen: now, lastSeen: now, textLen, mediaCount, mediaScore });
  while (seen.size > SEEN_CAP) {
    const oldest = seen.keys().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
}

/** True when this capture carries materially more than what was
 *  already captured for the id this session (first real text, a
 *  longer expanded body, or first media), so it may re-queue
 *  despite the seen guard. Equal/poorer re-sightings stay blocked,
 *  so DOM scans do not rewrite the store on every mutation. */
function isRicherCapture(
  id: string,
  textLen: number,
  mediaCount: number,
  mediaScore = 0,
): boolean {
  const state = seen.get(id);
  if (!state) return true;
  if (state.textLen === 0 && textLen > 0) return true;
  if (textLen > state.textLen + 20) return true;
  if (state.mediaCount === 0 && mediaCount > 0) return true;
  // A downloadable file beats a poster-only placeholder at equal
  // count: DOM capture stored the poster, then the network mp4
  // was discarded as not-richer forever (audit A6).
  if (mediaScore > state.mediaScore) return true;
  return false;
}

/** Downloadable-media count: poster-only entries score 0. */
function mediaScoreOf(media: MediaItem[] | undefined): number {
  return (media || []).filter((m) => !m.undownloadable).length;
}

/** The richer of two media lists: downloadable count first, then
 *  length, so a real mp4 replaces a poster-only entry (and a
 *  later poster never replaces the mp4). */
function richerMedia(
  a: MediaItem[] | undefined,
  b: MediaItem[] | undefined,
): MediaItem[] | undefined {
  const scoreA = mediaScoreOf(a);
  const scoreB = mediaScoreOf(b);
  if (scoreA !== scoreB) return scoreA > scoreB ? a : b;
  return (a?.length || 0) >= (b?.length || 0) ? a : b;
}

/** Queue a capture, keeping the richer media list if a poorer
 *  pending record (e.g. poster-only DOM capture) is replaced by
 *  a text-richer but media-poorer one, or vice versa. */
function queueRecord(record: PostRecord): void {
  const prev = pending.get(record.id);
  if (prev) record.media = richerMedia(record.media, prev.media) || record.media;
  pending.set(record.id, record);
}

function sourceOfPath(): string {
  const path = location.pathname;
  if (path === '/' || path === '/home') return 'home';
  if (path.startsWith('/explore')) return 'explore';
  if (path.startsWith('/search')) return 'search';
  if (path.startsWith('/i/bookmarks')) return 'bookmarks';
  if (path.startsWith('/i/history/likes')) return 'likes';
  if (path.startsWith('/i/history')) return 'history';
  if (path.startsWith('/notifications')) return 'notifications';
  if (path.startsWith('/i/lists')) return 'lists';
  if (/^\/[A-Za-z0-9_]+\/status\//.test(path)) return 'detail';
  if (/^\/[A-Za-z0-9_]+$/.test(path)) return 'profile';
  return 'other';
}

function toRecord(tweet: HarvestedTweet): PostRecord {
  return {
    id: tweet.id,
    author: tweet.author,
    handle: tweet.handle,
    text: tweet.text,
    createdAt: tweet.createdAt,
    capturedAt: Date.now(),
    source: sourceOfPath(),
    url: `https://x.com/${tweet.handle || 'i'}/status/${tweet.id}`,
    media: tweet.media,
    favorite: false,
    pinned: false,
    note: '',
    quickGone: false,
  };
}

const flush = debounce(async () => {
  const settings = getSettings().posts;
  if (!settings.enabled) return;
  const records = Array.from(pending.values());
  pending.clear();
  for (const record of records) {
    try {
      // Re-capture must never wipe user marks: a favorited/pinned/
      // noted/read-later record re-seen after reload kept only the
      // in-memory `seen` guard, so the fresh record overwrote
      // favorite/pinned/note/readLater with defaults. Merge.
      const existing = await getPost(record.id).catch(() => undefined);
      await putPost(
        existing
          ? {
              ...record,
              // capturedAt is "last viewed": preserving the first
              // capture time left re-browsed records showing
              // 15-16 天前 at the top of a list sorted by it, as if
              // capture had stopped. User marks still merge.
              capturedAt: Math.max(existing.capturedAt, record.capturedAt),
              source: record.source || existing.source,
              favorite: existing.favorite,
              pinned: existing.pinned,
              note: existing.note,
              readLater: existing.readLater,
              quickGone: existing.quickGone,
              author:
                existing.author && existing.author !== existing.handle
                  ? existing.author
                  : record.author || existing.author,
              handle: record.handle || existing.handle,
              // Longer text wins: an expanded/full capture must
              // replace a truncated or empty one, and a later
              // truncated sighting must not shrink a full record.
              text:
                record.text.trim().length > existing.text.trim().length
                  ? record.text
                  : existing.text,
              media: richerMedia(record.media, existing.media) || record.media,
              // Earliest plausible post time wins (read-later
              // records were created with createdAt = save time).
              createdAt:
                existing.createdAt > 0 && record.createdAt > 0
                  ? Math.min(existing.createdAt, record.createdAt)
                  : existing.createdAt || record.createdAt,
            }
          : record,
      );
    } catch (err) {
      console.error('[Oh My X] failed to store post', err);
    }
  }
  await trimPosts(settings.maxRecords);
}, 800);

/**
 * DOM fallback capture. The primary path is network harvesting
 * (onTweet); the rewritten web app may not emit the same GraphQL
 * payloads, so also record posts straight from the timeline DOM:
 * div[role="article"] + status link + <time>. Shares the seen/
 * pending maps with the network path, so a post captured either
 * way is stored once. Only runs while recording is enabled
 * (default off; manual opt-in persists — see config migration).
 */
function captureFromDom(): void {
  const settings = getSettings();
  if (!settings.enabled || !settings.posts.enabled) return;
  if (sourceOfPath() === 'detail' && !settings.posts.recordDetailPage) return;
  for (const article of postElements()) {
    try {
      const id = tweetIdOf(article);
      if (!id) continue;
      const time = article.querySelector<HTMLTimeElement>('time[datetime]');
      // Promoted posts have no timestamp; don't record ads.
      if (!time) continue;
      const createdAt = time?.dateTime ? Date.parse(time.dateTime) : NaN;
      const handle = handleOf(article);
      const domText = articleTextOf(article);
      const domMedia = postImagesOf(article);
      // Video-only posts have no /media/ image; keep the poster
      // as a thumbnail-only media entry so the record is not a
      // bare [无正文] row with no visual. undownloadable marks it
      // as poster-only, never a downloadable video file.
      const poster =
        domMedia.length === 0
          ? Array.from(article.querySelectorAll<HTMLImageElement>('img')).find(
              (img) => isVideoPoster(img) && isOwnPostNode(article, img),
            )
          : undefined;
      const mediaCount = domMedia.length + (poster ? 1 : 0);
      if (!domText.trim() && mediaCount === 0) continue;
      // Seen guard, with enrichment: an expanded reply/long post
      // or late-loaded media re-queues once it is richer than the
      // first (possibly truncated/empty) capture. The poster is
      // undownloadable, so only real images score.
      if (!isRicherCapture(id, domText.trim().length, mediaCount, domMedia.length)) continue;
      markSeen(id, domText.trim().length, mediaCount, domMedia.length);
      queueRecord({
        id,
        author: authorNameOf(article) || handle,
        handle,
        text: domText,
        createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
        capturedAt: Date.now(),
        source: sourceOfPath(),
        url: statusLinkOf(article)?.href || `https://x.com/${handle || 'i'}/status/${id}`,
        media: [
          ...domMedia.map((img) => ({
            kind: 'image' as const,
            url: img.src,
            thumb: img.src,
            ext: 'jpg',
          })),
          ...(poster
            ? [
                {
                  kind: 'video' as const,
                  url: poster.src,
                  thumb: poster.src,
                  ext: 'jpg',
                  undownloadable: 'poster-only',
                },
              ]
            : []),
        ],
        favorite: false,
        pinned: false,
        note: '',
        quickGone: false,
      });
    } catch {
      /* one bad article must not stop the rest */
    }
  }
  if (pending.size > 0) flush();
}

export function startPostCapture(): void {
  const domScan = debounce(captureFromDom, 600);
  // Observer only while recording is on (v0.9.32): previously it
  // watched the whole document and debounced a scan even with
  // recording disabled (the default).
  const observer = new MutationObserver(domScan);
  let observing = false;
  const syncObserver = (): void => {
    const s = getSettings();
    const active = s.enabled && s.posts.enabled;
    if (active && !observing) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      observing = true;
      domScan();
    } else if (!active && observing) {
      observer.disconnect();
      observing = false;
    }
  };
  syncObserver();
  onSettingsChange(syncObserver);
  onTweet((tweet) => {
    const settings = getSettings();
    if (!settings.enabled || !settings.posts.enabled) return;
    if (settings.filter.ads && tweet.isPromoted) return;
    if (settings.filter.adultSpam && tweet.isAdultSpam) return;
    if (sourceOfPath() === 'detail' && !settings.posts.recordDetailPage) return;
    if (!tweet.text.trim() && tweet.media.length === 0) {
      // Keep pure quote/poll/link-card posts: empty text but real
      // content in raw payload (Gemini 0.9.54 review).
      const raw = JSON.stringify(tweet.raw ?? '');
      if (!/quoted_status|card"|poll|expanded_url|article/.test(raw)) return;
    }
    if (
      !isRicherCapture(
        tweet.id,
        tweet.text.trim().length,
        tweet.media.length,
        mediaScoreOf(tweet.media),
      )
    ) {
      markSeen(tweet.id);
      return;
    }
    markSeen(
      tweet.id,
      tweet.text.trim().length,
      tweet.media.length,
      mediaScoreOf(tweet.media),
    );
    // A richer re-capture replaces a poorer pending record; an
    // equal one was already blocked by the richness check above.
    queueRecord(toRecord(tweet));
    flush();

    // Quick-gone detection: if the post leaves the timeline shortly after capture,
    // mark it so it can be found under the "quick-gone" filter later.
    if (sourceOfPath() === 'home') {
      setTimeout(() => {
        // Route may have changed inside the window: leaving home
        // is not the post vanishing (audit A5).
        if (sourceOfPath() !== 'home') return;
        // Own-post match only: a whole-document status-link scan
        // counted quoted/sidebar links to this id as still-there.
        // Virtual-scroll removal also lands here; only mark when
        // the post is gone AND the user has not scrolled far
        // (heuristic: still near top).
        const stillThere = postElements().some(
          (article) => tweetIdOf(article) === tweet.id,
        );
        if (stillThere || window.scrollY > 2000) return;
        void getPost(tweet.id).then((rec) => {
          if (rec) void putPost({ ...rec, quickGone: true });
        });
      }, 3200);
    }
  });

  // Run once at start too: with only the 6h timer, short sessions
  // never cleaned at all.
  // Auto-clean only while recording is on: running it with the
  // switch off ate imported archives (old capturedAt) on load.
  const runAutoClean = () => {
    const s = getSettings();
    if (s.enabled && s.posts.enabled && s.posts.autoCleanDays > 0) {
      void autoClean(s.posts.autoCleanDays);
    }
  };
  runAutoClean();
  const cleanupTimer = setInterval(runAutoClean, 6 * 60 * 60 * 1000);
  void cleanupTimer;
}
