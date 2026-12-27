import { getSettings, onSettingsChange } from '../core/config';
import { articleTextOf, handleOf, postElements, postImagesOf, statusLinkOf, tweetIdOf } from '../core/dom';
import { onTweet } from '../core/network';
import { autoClean, getPost, putPost, trimPosts } from '../core/store';
import { debounce } from '../core/utils';
import type { HarvestedTweet, PostRecord } from '../core/types';

const seen = new Map<string, { firstSeen: number; lastSeen: number }>();
const pending = new Map<string, PostRecord>();
const SEEN_CAP = 10000;

/** Bounded seen-set (audit #2): evicting an id only means a
 *  re-seen post is re-captured, and capture merges user marks. */
function markSeen(id: string): void {
  const now = Date.now();
  const state = seen.get(id);
  if (state) {
    state.lastSeen = now;
    return;
  }
  seen.set(id, { firstSeen: now, lastSeen: now });
  while (seen.size > SEEN_CAP) {
    const oldest = seen.keys().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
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
              capturedAt: existing.capturedAt,
              source: existing.source,
              favorite: existing.favorite,
              pinned: existing.pinned,
              note: existing.note,
              readLater: existing.readLater,
              quickGone: existing.quickGone,
              author: existing.author || record.author,
              text: existing.text || record.text,
              media: existing.media?.length ? existing.media : record.media,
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
      if (!id || seen.has(id) || pending.has(id)) continue;
      const time = article.querySelector<HTMLTimeElement>('time[datetime]');
      // Promoted posts have no timestamp; don't record ads.
      if (!time) continue;
      const createdAt = time?.dateTime ? Date.parse(time.dateTime) : NaN;
      const handle = handleOf(article);
      const domText = articleTextOf(article);
      const domMedia = postImagesOf(article);
      if (!domText.trim() && domMedia.length === 0) continue;
      markSeen(id);
      pending.set(id, {
        id,
        author: handle,
        handle,
        text: domText,
        createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
        capturedAt: Date.now(),
        source: sourceOfPath(),
        url: statusLinkOf(article)?.href || `https://x.com/${handle || 'i'}/status/${id}`,
        media: domMedia.map((img) => ({
          kind: 'image' as const,
          url: img.src,
          thumb: img.src,
          ext: 'jpg',
        })),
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
    if (seen.has(tweet.id)) {
      markSeen(tweet.id);
      return;
    }
    markSeen(tweet.id);
    if (!pending.has(tweet.id)) pending.set(tweet.id, toRecord(tweet));
    flush();

    // Quick-gone detection: if the post leaves the timeline shortly after capture,
    // mark it so it can be found under the "quick-gone" filter later.
    if (sourceOfPath() === 'home') {
      setTimeout(() => {
        // Exact id match: substring would match a longer id with
        // this id as prefix. Virtual-scroll removal also lands
        // here; only mark when the post is gone AND the user has
        // not scrolled far (heuristic: still near top).
        const stillThere = Array.from(
          document.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'),
        ).some((a) => a.href.match(/\/status\/(\d+)/)?.[1] === tweet.id);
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
