import type { PostRecord } from './types';

const DB_NAME = 'oh-my-x';
const DB_VERSION = 2;
const STORE_POSTS = 'posts';
const STORE_DOWNLOADS = 'downloads';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_POSTS)) {
        const store = db.createObjectStore(STORE_POSTS, { keyPath: 'id' });
        store.createIndex('capturedAt', 'capturedAt');
        store.createIndex('author', 'author');
      }
      if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
        db.createObjectStore(STORE_DOWNLOADS, { keyPath: 'url' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      // Don't cache a failed open forever; next call retries.
      dbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open blocked by another tab'));
    };
  });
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

/** Enforce max records: drop oldest non-pinned, non-favorite first. */
export async function trimPosts(max: number): Promise<void> {
  const all = await getAllPosts();
  if (all.length <= max) return;
  const removable = all
    .filter((p) => !p.pinned && !p.favorite && !p.readLater && !p.note)
    .sort((a, b) => a.capturedAt - b.capturedAt);
  const overflow = all.length - max;
  for (let i = 0; i < Math.min(overflow, removable.length); i += 1) {
    await deletePost(removable[i].id);
  }
}

export async function autoClean(days: number): Promise<void> {
  if (days <= 0) return;
  const cutoff = Date.now() - days * 86_400_000;
  const all = await getAllPosts();
  for (const p of all) {
    if (!p.pinned && !p.favorite && !p.readLater && !p.note && p.capturedAt < cutoff) {
      await deletePost(p.id);
    }
  }
}

export async function recordDownload(url: string, postId: string, name: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE_DOWNLOADS, 'readwrite');
    t.objectStore(STORE_DOWNLOADS).put({ url, postId, name, at: Date.now() });
    t.oncomplete = () => resolve();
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
