import type { PostRecord } from './types';

const DB_NAME = 'oh-my-x';
const DB_VERSION = 2;
const STORE_POSTS = 'posts';
const STORE_DOWNLOADS = 'downloads';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const posts = db.objectStoreNames.contains(STORE_POSTS)
        ? req.transaction!.objectStore(STORE_POSTS)
        : db.createObjectStore(STORE_POSTS, { keyPath: 'id' });
      // Create missing indexes on a pre-existing store too: the
      // trim/autoClean cursors rely on capturedAt, and an install
      // whose posts store predates the index would otherwise
      // throw NotFoundError on every cleanup.
      if (!posts.indexNames.contains('capturedAt')) posts.createIndex('capturedAt', 'capturedAt');
      if (!posts.indexNames.contains('author')) posts.createIndex('author', 'author');
      if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
        db.createObjectStore(STORE_DOWNLOADS, { keyPath: 'url' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (settled) {
        // Blocked-then-succeeded: the caller already got the
        // blocked rejection and a retry may have opened its own
        // connection; don't leak this one untracked.
        db.close();
        return;
      }
      settled = true;
      db.onversionchange = () => {
        db.close();
        if (dbPromise === promise) dbPromise = null;
      };
      // Browser-forced close (storage pressure, site-data clear):
      // without this the cached promise keeps handing out a
      // closed connection and every transaction throws
      // InvalidStateError for the rest of the session.
      db.onclose = () => {
        if (dbPromise === promise) dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      // Don't cache a failed open forever; next call retries.
      settled = true;
      if (dbPromise === promise) dbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      settled = true;
      if (dbPromise === promise) dbPromise = null;
      reject(new Error('IndexedDB open blocked by another tab'));
    };
  });
  dbPromise = promise;
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE_POSTS, mode);
        const req = fn(t.objectStore(STORE_POSTS));
        // Resolve on transaction complete, not request success:
        // a commit-phase abort (quota) otherwise reports success
        // for a write that never landed.
        let result: T;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(req.error);
        t.oncomplete = () => resolve(result);
        t.onabort = () => reject(t.error || new Error('IndexedDB transaction aborted'));
        t.onerror = () => reject(t.error);
      }),
  );
}

export async function putPost(record: PostRecord): Promise<void> {
  await tx('readwrite', (store) => store.put(record) as IDBRequest<IDBValidKey>);
}

export async function getPost(id: string): Promise<PostRecord | undefined> {
  return tx('readonly', (store) => store.get(id) as IDBRequest<PostRecord | undefined>);
}

export async function getAllPosts(): Promise<PostRecord[]> {
  return tx('readonly', (store) => store.getAll() as IDBRequest<PostRecord[]>);
}

export async function deletePost(id: string): Promise<void> {
  await tx('readwrite', (store) => store.delete(id) as IDBRequest<undefined>);
}

export async function clearPosts(): Promise<void> {
  await tx('readwrite', (store) => store.clear() as IDBRequest<undefined>);
}

export async function countPosts(): Promise<number> {
  return tx('readonly', (store) => store.count() as IDBRequest<number>);
}

const isRemovable = (p: PostRecord): boolean =>
  !p.pinned && !p.favorite && !p.readLater && !p.note;

/**
 * Delete oldest removable posts in ONE readwrite transaction,
 * walking the capturedAt index cursor instead of getAll()-ing
 * every record (text + media included) and opening a fresh
 * transaction per delete — at the 5000-record cap with a large
 * overflow that was thousands of transactions on the main
 * thread. `limit` caps deletions (trim overflow); `before`
 * restricts to capturedAt < before (autoClean cutoff). Falls
 * back to a getAll scan inside the same transaction when the
 * index is absent (DB already at v2 without it: no upgrade will
 * run to create it). Resolves on transaction complete; abort /
 * error reject instead of hanging or reporting false success.
 */
async function deleteOldestPosts(limit: number, before: number): Promise<void> {
  if (limit <= 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE_POSTS, 'readwrite');
    const store = t.objectStore(STORE_POSTS);
    let deleted = 0;
    t.oncomplete = () => resolve();
    t.onabort = () => reject(t.error || new Error('IndexedDB transaction aborted'));
    t.onerror = () => reject(t.error);
    if (store.indexNames.contains('capturedAt')) {
      const range = Number.isFinite(before) ? IDBKeyRange.upperBound(before, true) : undefined;
      const req = store.index('capturedAt').openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || deleted >= limit) return;
        if (isRemovable(cursor.value as PostRecord)) {
          cursor.delete();
          deleted += 1;
        }
        if (deleted < limit) cursor.continue();
      };
      req.onerror = () => reject(req.error);
    } else {
      const req = store.getAll() as IDBRequest<PostRecord[]>;
      req.onsuccess = () => {
        const removable = req.result
          .filter((p) => isRemovable(p) && p.capturedAt < before)
          .sort((a, b) => a.capturedAt - b.capturedAt);
        for (const p of removable.slice(0, limit)) store.delete(p.id);
      };
      req.onerror = () => reject(req.error);
    }
  });
}

/** Enforce max records: drop oldest non-pinned, non-favorite first. */
export async function trimPosts(max: number): Promise<void> {
  const total = await countPosts();
  if (total <= max) return;
  await deleteOldestPosts(total - max, Number.POSITIVE_INFINITY);
}

export async function autoClean(days: number): Promise<void> {
  if (days <= 0) return;
  const cutoff = Date.now() - days * 86_400_000;
  await deleteOldestPosts(Number.POSITIVE_INFINITY, cutoff);
}

// The downloads ledger only answers "already downloaded?" — it
// must not grow without bound (one row per media file, forever).
// Cap it, trimming in batches so the full scan that finds the
// oldest rows runs once per batch, not on every download.
export const DOWNLOADS_CAP = 5000;
const DOWNLOADS_TRIM_TO = 4500;

export async function recordDownload(url: string, postId: string, name: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE_DOWNLOADS, 'readwrite');
    const store = t.objectStore(STORE_DOWNLOADS);
    store.put({ url, postId, name, at: Date.now() });
    const countReq = store.count();
    countReq.onsuccess = () => {
      if (countReq.result <= DOWNLOADS_CAP) return;
      const allReq = store.getAll() as IDBRequest<{ url: string; at?: number }[]>;
      allReq.onsuccess = () => {
        const rows = allReq.result.sort((a, b) => (a.at || 0) - (b.at || 0));
        for (const row of rows.slice(0, rows.length - DOWNLOADS_TRIM_TO)) {
          store.delete(row.url);
        }
      };
      allReq.onerror = () => reject(allReq.error);
    };
    countReq.onerror = () => reject(countReq.error);
    t.oncomplete = () => resolve();
    // Without onabort an aborted transaction (quota, forced
    // close) left this promise pending forever.
    t.onabort = () => reject(t.error || new Error('IndexedDB transaction aborted'));
    t.onerror = () => reject(t.error);
  });
}

export async function isDownloaded(url: string): Promise<boolean> {
  const db = await openDb();
  return new Promise<boolean>((resolve) => {
    const t = db.transaction(STORE_DOWNLOADS, 'readonly');
    const req = t.objectStore(STORE_DOWNLOADS).get(url);
    req.onsuccess = () => resolve(!!req.result);
    req.onerror = () => resolve(false);
    t.onabort = () => resolve(false);
    t.onerror = () => resolve(false);
  });
}

export async function exportAll(): Promise<string> {
  const all = await getAllPosts();
  return JSON.stringify({ version: 1, exportedAt: Date.now(), posts: all }, null, 2);
}

function sanitizeRecord(p: unknown): PostRecord | null {
  if (!p || typeof p !== 'object') return null;
  const r = p as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const url = str(r.url);
  return {
    id: r.id,
    author: str(r.author),
    handle: str(r.handle),
    text: str(r.text),
    createdAt: num(r.createdAt, Date.now()),
    capturedAt: num(r.capturedAt, Date.now()),
    source: str(r.source, 'import'),
    // Only http(s) URLs are ever opened from the records list.
    url: /^https?:\/\//.test(url) ? url : `https://x.com/i/status/${r.id}`,
    media: Array.isArray(r.media)
      ? (r.media.filter(
          (m) => m && typeof m === 'object' && typeof (m as { url?: unknown }).url === 'string',
        ) as PostRecord['media'])
      : [],
    favorite: r.favorite === true,
    pinned: r.pinned === true,
    note: str(r.note),
    quickGone: r.quickGone === true,
    readLater: r.readLater === true,
  };
}

export async function importAll(json: string): Promise<number> {
  const parsed = JSON.parse(json) as { posts?: unknown };
  const posts = Array.isArray(parsed.posts) ? parsed.posts : [];
  let n = 0;
  const seenIds = new Set<string>();
  for (const raw of posts) {
    const p = sanitizeRecord(raw);
    if (!p || seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    // Import must not clobber existing user marks either.
    const existing = await getPost(p.id).catch(() => undefined);
    await putPost(
      existing
        ? {
            ...p,
            favorite: existing.favorite || p.favorite,
            pinned: existing.pinned || p.pinned,
            note: existing.note || p.note,
            readLater: existing.readLater || p.readLater,
          }
        : { ...p, capturedAt: Date.now() },
    );
    n += 1;
  }
  return n;
}
