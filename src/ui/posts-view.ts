import { getSettings } from '../core/config';
import { t } from '../core/i18n';
import { getHiddenStats } from '../features/filter';
import { deletePost, exportAll, getAllPosts, importAll, putPost } from '../core/store';
import { escapeHtml, formatRelativeTime } from '../core/utils';
import type { PostRecord } from '../core/types';
import { toast } from './overlay';

type Filter = 'all' | 'favorite' | 'pinned' | 'quick' | 'note' | 'readLater';
type Sort = 'captured' | 'author';

let filter: Filter = 'all';
let sort: Sort = 'captured';
let query = '';

function matches(post: PostRecord): boolean {
  if (filter === 'favorite' && !post.favorite) return false;
  if (filter === 'pinned' && !post.pinned) return false;
  if (filter === 'quick' && !post.quickGone) return false;
  if (filter === 'note' && !post.note) return false;
  if (filter === 'readLater' && !post.readLater) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    post.text.toLowerCase().includes(q) ||
    post.author.toLowerCase().includes(q) ||
    post.handle.toLowerCase().includes(q) ||
    post.note.toLowerCase().includes(q)
  );
}

function sortPosts(posts: PostRecord[]): PostRecord[] {
  return [...posts].sort((a, b) => {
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
  let html = escapeHtml(text);
  const words = getSettings().filter.highlightWords;
  for (const word of words) {
    const w = word.trim();
    if (!w) continue;
    const re = new RegExp(escapeRegExp(escapeHtml(w)), 'gi');
    html = html.replace(re, (m) => `<mark class="omx-mark">${m}</mark>`);
  }
  return html;
}

function itemElement(post: PostRecord, refresh: () => void): HTMLElement {
  const item = document.createElement('div');
  item.className = 'omx-item';
  item.innerHTML = `
    <div class="omx-item-main">
      <div class="omx-item-head">
        <span class="omx-author">${escapeHtml(post.author || post.handle || 'unknown')}</span>
        <span class="omx-handle">@${escapeHtml(post.handle)}</span>
        <span class="omx-time">${formatRelativeTime(post.capturedAt)}</span>
      </div>
      <p class="omx-text">${highlightText(post.text)}</p>
      ${post.note ? `<div class="omx-note">${escapeHtml(post.note)}</div>` : ''}
    </div>
    <div class="omx-item-actions">
      <button class="omx-icon-btn" data-act="favorite" data-active="${post.favorite}" title="${t(post.favorite ? 'posts.unfavorite' : 'posts.favorite')}">${post.favorite ? '★' : '☆'}</button>
      <button class="omx-icon-btn" data-act="pin" data-active="${post.pinned}" title="${t(post.pinned ? 'posts.unpin' : 'posts.pin')}">${post.pinned ? '▲' : '△'}</button>
      <button class="omx-icon-btn" data-act="note" title="${t('posts.note')}">✎</button>
      <button class="omx-icon-btn" data-act="open" title="${t('posts.open')}">↗</button>
    </div>
  `;
  item.querySelectorAll<HTMLButtonElement>('.omx-icon-btn').forEach((btn) => {
    btn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const act = btn.dataset.act;
      if (act === 'favorite') {
        await putPost({ ...post, favorite: !post.favorite });
        refresh();
      } else if (act === 'pin') {
        await putPost({ ...post, pinned: !post.pinned });
        refresh();
      } else if (act === 'note') {
        const note = window.prompt(t('posts.note.placeholder'), post.note);
        if (note !== null) {
          await putPost({ ...post, note });
          refresh();
        }
      } else if (act === 'open') {
        window.open(post.url, '_blank', 'noopener');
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
      void refresh();
    });
    chips.appendChild(chip);
  }

  const sortRow = document.createElement('div');
  sortRow.className = 'omx-toolbar';
  const sortSelect = document.createElement('select');
  sortSelect.className = 'omx-select';
  sortSelect.innerHTML = `
    <option value="captured">${t('posts.sort.captured')}</option>
    <option value="author">${t('posts.sort.author')}</option>
  `;
  sortSelect.value = sort;
  sortSelect.addEventListener('change', () => {
    sort = sortSelect.value as Sort;
    void refresh();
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
      const n = await importAll(await file.text());
      toast(`${t('toast.saved')} (${n})`);
      void refresh();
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
    const all = await getAllPosts();
    for (const p of all) await deletePost(p.id);
    toast(t('posts.cleared'));
    void refresh();
  });

  sortRow.append(sortSelect, exportBtn, importBtn, clearBtn);

  async function refresh(): Promise<void> {
    list.innerHTML = '';
    try {
      const all = await getAllPosts();
      const shown = sortPosts(all.filter(matches));
      count.textContent = t('posts.count', { n: shown.length });
      if (shown.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'omx-empty';
        empty.textContent = t('posts.empty');
        list.appendChild(empty);
        return;
      }
      for (const post of shown) {
        list.appendChild(itemElement(post, () => void refresh()));
      }
    } catch (err) {
      console.error('[Oh My X] failed to load posts', err);
      count.textContent = '';
      const empty = document.createElement('div');
      empty.className = 'omx-empty';
      empty.textContent = '本地数据库不可用，记录功能已暂停。';
      list.appendChild(empty);
    }
  }

  search.addEventListener('input', () => {
    query = search.value.trim();
    void refresh();
  });

  wrap.append(toolbar, chips, sortRow, count, list);
  await refresh();
  return wrap;
}
