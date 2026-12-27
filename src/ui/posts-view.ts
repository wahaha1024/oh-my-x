import { getSettings } from '../core/config';
import { t } from '../core/i18n';
import { getHiddenStats } from '../features/filter';
import { clearPosts, deletePost, exportAll, getAllPosts, getPost, importAll, putPost } from '../core/store';
import { escapeHtml, formatRelativeTime } from '../core/utils';
import type { PostRecord } from '../core/types';
import { toast } from './overlay';

type Filter = 'all' | 'favorite' | 'pinned' | 'quick' | 'note' | 'readLater';
type Sort = 'captured' | 'author';

let filter: Filter = 'all';
let sort: Sort = 'captured';
let query = '';

/** Records rendered per page. Rendering all records (2730 live,
 *  cap 5000) built 10000+ DOM nodes and kept them in the hidden
 *  panel after close; now only one page is in the DOM and the
 *  panel unmounts the list on close/tab switch (overlay.ts). */
export const POSTS_PAGE_SIZE = 50;

function matches(post: PostRecord): boolean {
  if (filter === 'favorite' && !post.favorite) return false;
  if (filter === 'pinned' && !post.pinned) return false;
  if (filter === 'quick' && !post.quickGone) return false;
  if (filter === 'note' && !post.note) return false;
  if (filter === 'readLater' && !post.readLater) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  const has = (v: unknown) => typeof v === 'string' && v.toLowerCase().includes(q);
  return has(post.text) || has(post.author) || has(post.handle) || has(post.note);
}

function sortPosts(posts: PostRecord[]): PostRecord[] {
  // Display dedupe: same id (import/merge artefacts) and
  // author-only empty rows repeated by quote/retweet capture.
  const seenKeys = new Set<string>();
  const deduped = posts.filter((post) => {
    const key = post.text.trim()
      ? `id:${post.id}`
      : `empty:${post.handle}:${post.media?.[0]?.url || post.createdAt}`;
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    return true;
  });
  return deduped.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sort === 'author') return a.author.localeCompare(b.author);
    return b.capturedAt - a.capturedAt;
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 在记录视图里高亮关键词（不改 X 页面 DOM）。 */
function highlightText(text: string): string {
  // Single pass over the RAW text, escaping each segment: replacing
  // word-by-word on escaped HTML matched inside &amp; and inside
  // previously inserted <mark> tags, corrupting the markup.
  const words = getSettings()
    .filter.highlightWords.map((w) => w.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (words.length === 0) return escapeHtml(text);
  const re = new RegExp(words.map(escapeRegExp).join('|'), 'gi');
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += escapeHtml(text.slice(last, m.index));
    out += `<mark class="omx-mark">${escapeHtml(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  out += escapeHtml(text.slice(last));
  return out;
}

function itemElement(post: PostRecord, refresh: () => void): HTMLElement {
  const item = document.createElement('div');
  item.className = 'omx-item';
  // Identity for focus restoration across the list rerender that
  // follows favorite/pin/delete (see refresh()).
  item.dataset.postId = post.id;
  item.innerHTML = `
    <div class="omx-item-main">
      <div class="omx-item-head">
        <span class="omx-author">${escapeHtml(post.author || post.handle || 'unknown')}</span>
        <span class="omx-handle">@${escapeHtml(post.handle)}</span>
        <span class="omx-time">${formatRelativeTime(post.capturedAt)}</span>
      </div>
      <p class="omx-text">${highlightText(post.text.trim() || (post.media?.length ? `[${post.media[0].kind === 'image' ? '图片' : post.media[0].kind === 'video' ? '视频' : '媒体'}]` : '[无正文]'))}</p>
      ${post.note ? `<div class="omx-note">${escapeHtml(post.note)}</div>` : ''}
    </div>
    <div class="omx-item-actions">
      <button class="omx-icon-btn" data-act="favorite" data-active="${post.favorite}" title="${t(post.favorite ? 'posts.unfavorite' : 'posts.favorite')}">${post.favorite ? '★' : '☆'}</button>
      <button class="omx-icon-btn" data-act="pin" data-active="${post.pinned}" title="${t(post.pinned ? 'posts.unpin' : 'posts.pin')}">${post.pinned ? '▲' : '△'}</button>
      <button class="omx-icon-btn" data-act="readLater" data-active="${!!post.readLater}" title="${t('posts.filter.readLater')}">⏱</button>
      <button class="omx-icon-btn" data-act="note" title="${t('posts.note')}">✎</button>
      <button class="omx-icon-btn" data-act="open" title="${t('posts.open')}">↗</button>
      <button class="omx-icon-btn" data-act="delete" title="${t('posts.delete')}" aria-label="${t('posts.delete')}">🗑</button>
    </div>
  `;
  item.querySelectorAll<HTMLButtonElement>('.omx-icon-btn').forEach((btn) => {
    if (!btn.getAttribute('aria-label') && btn.title) btn.setAttribute('aria-label', btn.title);
    btn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const act = btn.dataset.act;
      try {
        // Read fresh: the closure's copy goes stale after the
        // first toggle, and a second click would overwrite it.
        const fresh = (await getPost(post.id).catch(() => undefined)) || post;
        if (act === 'favorite') {
          await putPost({ ...fresh, favorite: !fresh.favorite });
          refresh();
        } else if (act === 'pin') {
          await putPost({ ...fresh, pinned: !fresh.pinned });
          refresh();
        } else if (act === 'readLater') {
          await putPost({ ...fresh, readLater: !fresh.readLater });
          refresh();
        } else if (act === 'note') {
          const note = window.prompt(t('posts.note.placeholder'), fresh.note);
          if (note !== null) {
            await putPost({ ...fresh, note });
            refresh();
          }
        } else if (act === 'open') {
          if (/^https?:\/\//.test(fresh.url)) window.open(fresh.url, '_blank', 'noopener');
        } else if (act === 'delete') {
          await deletePost(post.id);
          toast(t('posts.deleted'));
          refresh();
        }
      } catch (err) {
        console.error('[Oh My X] record action failed', err);
        toast(t('toast.failed'));
      }
    });
  });
  return item;
}

export async function renderPostsView(): Promise<HTMLElement> {
  const wrap = document.createElement('div');
  const totalHidden = Object.values(getHiddenStats()).reduce((a, b) => a + b, 0);
  if (totalHidden > 0) {
    const stat = document.createElement('div');
    stat.className = 'omx-row-hint';
    stat.style.marginBottom = '6px';
    stat.textContent = t('posts.hiddenStats', { n: totalHidden });
    wrap.appendChild(stat);
  }
  const list = document.createElement('div');
  const count = document.createElement('div');
  count.className = 'omx-row-hint';
  count.style.marginBottom = '6px';

  const toolbar = document.createElement('div');
  toolbar.className = 'omx-toolbar';
  const search = document.createElement('input');
  search.className = 'omx-input';
  search.type = 'search';
  search.placeholder = t('posts.search');
  search.setAttribute('aria-label', t('posts.search'));
  search.value = query;
  toolbar.appendChild(search);

  const chips = document.createElement('div');
  chips.className = 'omx-chips';
  const filterDefs: Array<[Filter, string]> = [
    ['all', t('posts.filter.all')],
    ['favorite', t('posts.filter.favorite')],
    ['pinned', t('posts.filter.pinned')],
    ['quick', t('posts.filter.quick')],
    ['note', t('posts.filter.note')],
    ['readLater', t('posts.filter.readLater')],
  ];
  for (const [key, label] of filterDefs) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'omx-chip';
    chip.textContent = label;
    chip.setAttribute('aria-pressed', String(filter === key));
    chip.addEventListener('click', () => {
      filter = key;
      chips.querySelectorAll('.omx-chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
      chip.setAttribute('aria-pressed', 'true');
      void refresh(true);
    });
    chips.appendChild(chip);
  }

  const sortRow = document.createElement('div');
  sortRow.className = 'omx-toolbar';
  const sortSelect = document.createElement('select');
  sortSelect.className = 'omx-select';
  sortSelect.setAttribute('aria-label', t('posts.sort.captured'));
  sortSelect.innerHTML = `
    <option value="captured">${t('posts.sort.captured')}</option>
    <option value="author">${t('posts.sort.author')}</option>
  `;
  sortSelect.value = sort;
  sortSelect.addEventListener('change', () => {
    sort = sortSelect.value as Sort;
    void refresh(true);
  });

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'omx-btn';
  exportBtn.textContent = t('posts.export');
  exportBtn.addEventListener('click', async () => {
    const json = await exportAll();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oh-my-x-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  });

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'omx-btn';
  importBtn.textContent = t('posts.import');
  importBtn.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const n = await importAll(await file.text());
        toast(`${t('toast.saved')} (${n})`);
        cachedAll = null;
        void refresh(true);
      } catch (err) {
        console.error('[Oh My X] import failed', err);
        toast(t('toast.failed'));
      }
    });
    input.click();
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'omx-btn';
  clearBtn.dataset.variant = 'danger';
  clearBtn.textContent = t('posts.clear');
  clearBtn.addEventListener('click', async () => {
    if (!window.confirm(t('posts.clear'))) return;
    await clearPosts();
    toast(t('posts.cleared'));
    cachedAll = null;
    void refresh(true);
  });

  sortRow.append(sortSelect, exportBtn, importBtn, clearBtn);

  // Full data cached in memory; search/filter/sort run over the
  // cache, only the visible page is rendered to DOM.
  let cachedAll: PostRecord[] | null = null;
  let visibleCount = POSTS_PAGE_SIZE;
  let refreshSeq = 0;

  /**
   * Scroll + focus preservation across a list rerender.
   * Favorite/pin/read-later/delete (and load-more) rebuild the
   * whole list; clearing it collapsed the panel body's height,
   * so the scroll position snapped to the top and focus fell
   * back to <body> — deleting a few records deep in the list
   * meant scrolling back down and re-finding your place after
   * every click. Capture just before the swap (so scrolling or
   * tabbing during the async reload is respected) and restore
   * after: same scroll offsets, and focus on the same action
   * button of the same post — or, when that post left the list
   * (deleted, or unfavorited under the favorites filter), the
   * same action on the item that took its place (previous item
   * at the end, load-more/search/list as last resorts).
   * Search/filter/sort (resetPage) deliberately start at the top.
   */
  interface PreservedView {
    scroller: HTMLElement | null;
    scrollTop: number;
    scrollLeft: number;
    /** Focused list control, if focus was inside the list. */
    postId: string | null;
    act: string | null;
    itemIndex: number;
    itemCount: number;
    loadMore: boolean;
  }

  function scrollContainer(): HTMLElement | null {
    // The panel body (.omx-body, overflow:auto) scrolls, not the
    // list; walk up so this survives wrapper changes. On the
    // first render the view is not attached yet and this is null.
    for (let el = wrap.parentElement; el; el = el.parentElement) {
      if (el.classList.contains('omx-body')) return el;
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') return el;
    }
    return null;
  }

  function captureView(): PreservedView {
    const scroller = scrollContainer();
    const active = document.activeElement;
    const inList = active instanceof HTMLElement && list.contains(active);
    const item = inList ? active.closest<HTMLElement>('.omx-item') : null;
    const items = Array.from(list.querySelectorAll<HTMLElement>('.omx-item'));
    return {
      scroller,
      scrollTop: scroller?.scrollTop ?? 0,
      scrollLeft: scroller?.scrollLeft ?? 0,
      postId: item?.dataset.postId ?? null,
      act: inList ? (active as HTMLElement).dataset.act ?? null : null,
      itemIndex: item ? items.indexOf(item) : -1,
      itemCount: items.length,
      loadMore: inList && active.classList.contains('omx-load-more'),
    };
  }

  function restoreView(view: PreservedView | null): void {
    if (!view) {
      // Reset (search/filter/sort/import/clear): back to the top.
      const scroller = scrollContainer();
      if (scroller) scroller.scrollTop = 0;
      return;
    }
    const items = Array.from(list.querySelectorAll<HTMLElement>('.omx-item'));
    const actionButton = (item: HTMLElement | undefined): HTMLElement | null =>
      item?.querySelector<HTMLElement>(
        view.act ? `[data-act="${view.act}"]` : '.omx-icon-btn',
      ) ?? null;
    let target: HTMLElement | null = null;
    if (view.postId) {
      target = actionButton(
        items.find((item) => item.dataset.postId === view.postId),
      );
    }
    if (!target && view.itemIndex >= 0 && items.length > 0) {
      // Post left the list: focus the item that took its place.
      target = actionButton(
        items[Math.min(view.itemIndex, items.length - 1)],
      );
    }
    if (!target && view.loadMore) {
      target =
        list.querySelector<HTMLElement>('.omx-load-more') ??
        // No more pages: land on the first newly revealed item.
        actionButton(items[view.itemCount]);
    }
    if (!target && (view.postId || view.loadMore)) {
      target =
        list.querySelector<HTMLElement>('.omx-load-more') ??
        (toolbar.style.display !== 'none' ? search : null) ??
        list;
      if (target === list) list.tabIndex = -1;
    }
    // preventScroll + re-applying the offsets after focus: the
    // preserved scroll position wins even when the focused post
    // moved (pin reorders it to the top).
    if (target && document.activeElement !== target) {
      target.focus({ preventScroll: true });
    }
    if (view.scroller) {
      view.scroller.scrollTop = view.scrollTop;
      view.scroller.scrollLeft = view.scrollLeft;
    }
  }

  async function refresh(resetPage = false): Promise<void> {
    if (resetPage) visibleCount = POSTS_PAGE_SIZE;
    const seq = ++refreshSeq;
    let preserved: PreservedView | null = null;
    let captured = false;
    try {
      if (!cachedAll) cachedAll = await getAllPosts();
      // A newer refresh started while we awaited: it owns the list.
      if (seq !== refreshSeq) return;
      // Keep the old list in place until the new data is ready:
      // clearing it up front collapsed the scroll height (and
      // dropped focus) before the replacement existed.
      preserved = resetPage ? null : captureView();
      captured = true;
      list.innerHTML = '';
      const shown = sortPosts(cachedAll.filter(matches));
      const page = shown.slice(0, visibleCount);
      count.textContent =
        shown.length > page.length
          ? t('posts.showing', { n: shown.length, m: page.length })
          : t('posts.count', { n: shown.length });
      // No records at all: collapse the search/filter chrome (it
      // filters nothing) and centre an explained empty state
      // instead of chips + one line over a blank panel half
      // (visual audit 2026-12-14). Import stays reachable in the
      // sort row. A filter with no matches keeps the chrome.
      const noRecords = cachedAll.length === 0;
      toolbar.style.display = noRecords ? 'none' : '';
      chips.style.display = noRecords ? 'none' : '';
      if (shown.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'omx-empty-state';
        empty.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" ' +
          'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4z"/><path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/>' +
          '<path d="M10 12h4"/></svg>' +
          '<div class="omx-empty-title"></div><div class="omx-empty-desc"></div>';
        empty.querySelector('.omx-empty-title')!.textContent = t('posts.emptyTitle');
        empty.querySelector('.omx-empty-desc')!.textContent = t('posts.empty');
        list.appendChild(empty);
        restoreView(preserved);
        return;
      }
      for (const post of page) {
        list.appendChild(
          itemElement(post, () => {
            cachedAll = null;
            void refresh();
          }),
        );
      }
      if (shown.length > page.length) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'omx-btn omx-load-more';
        more.textContent = t('posts.loadMore', { n: shown.length - page.length });
        more.addEventListener('click', () => {
          visibleCount += POSTS_PAGE_SIZE;
          void refresh();
        });
        list.appendChild(more);
      }
      restoreView(preserved);
    } catch (err) {
      console.error('[Oh My X] failed to load posts', err);
      count.textContent = '';
      const empty = document.createElement('div');
      empty.className = 'omx-empty';
      empty.textContent = '本地数据库不可用，记录功能已暂停。';
      list.appendChild(empty);
      if (captured) restoreView(preserved);
    }
  }

  search.addEventListener('input', () => {
    query = search.value.trim();
    void refresh(true);
  });

  wrap.append(toolbar, chips, sortRow, count, list);
  await refresh();
  return wrap;
}
