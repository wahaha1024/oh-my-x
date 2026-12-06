import { getSettings } from '../core/config';
import { onTweet } from '../core/network';
import { autoClean, getPost, putPost, trimPosts } from '../core/store';
import { debounce } from '../core/utils';
import type { HarvestedTweet, PostRecord } from '../core/types';

const seen = new Map<string, { firstSeen: number; lastSeen: number }>();
const pending = new Map<string, PostRecord>();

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
      await putPost(record);
    } catch (err) {
      console.error('[Oh My X] failed to store post', err);
    }
  }
  await trimPosts(settings.maxRecords);
}, 800);

export function startPostCapture(): void {
  onTweet((tweet) => {
    const settings = getSettings();
    if (!settings.enabled || !settings.posts.enabled) return;
    if (settings.filter.ads && tweet.isPromoted) return;
    if (settings.filter.adultSpam && tweet.isAdultSpam) return;
    if (sourceOfPath() === 'detail' && !settings.posts.recordDetailPage) return;
    const now = Date.now();
    const state = seen.get(tweet.id);
    if (state) {
      state.lastSeen = now;
      return;
    }
    seen.set(tweet.id, { firstSeen: now, lastSeen: now });
    if (!pending.has(tweet.id)) pending.set(tweet.id, toRecord(tweet));
    flush();

    // Quick-gone detection: if the post leaves the timeline shortly after capture,
    // mark it so it can be found under the "quick-gone" filter later.
    if (sourceOfPath() === 'home') {
      setTimeout(() => {
        if (document.querySelector(`a[href*="/status/${tweet.id}"]`)) return;
        void getPost(tweet.id).then((rec) => {
          if (rec) void putPost({ ...rec, quickGone: true });
        });
      }, 3200);
    }
  });

  const cleanupTimer = setInterval(() => {
    const settings = getSettings().posts;
    if (settings.autoCleanDays > 0) void autoClean(settings.autoCleanDays);
  }, 6 * 60 * 60 * 1000);
  void cleanupTimer;
}
