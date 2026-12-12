import { getSettings } from '../core/config';
import { t } from '../core/i18n';
import { formatRelativeTime } from '../core/utils';
import { ARTICLE_SELECTOR, handleOf, isPostImage, statusLinkOf, tweetIdOf } from '../core/dom';
import {
  clearRepliesCache,
  fetchTweetReplies,
  type ReplyTweet,
} from '../features/tweetReplies';

// Minimal tweet popup (MVP): click a tweet's body to view the tweet
// in place, without navigating away. The main tweet is cloned from
// the timeline DOM (no API call); replies are fetched on demand via
// X's internal GraphQL TweetDetail API and rendered by the script
// (see src/features/tweetReplies.ts). Write actions are a later
// stage, so the footer offers "Open in X". Cloned buttons are
// inert (React never wires them up outside its root), so the action
// bar is made non-interactive via CSS. Long tweets are auto-expanded
// ("显示更多") before cloning so the popup shows the full text.
// (v0.9.9 tried showing replies in a same-origin iframe, but X
// refuses to be framed — the frame only renders Chrome's "refused
// to connect" page — so the iframe was removed in v0.9.10.)
let tpOverlay: HTMLElement | null = null;
let tpModal: HTMLElement | null = null;
let tpBody: HTMLElement | null = null;
let tpTitle: HTMLElement | null = null;
let tpOpenBtn: HTMLAnchorElement | null = null;

function ensureTweetPopup(): void {
  if (tpOverlay) return;
  tpOverlay = document.createElement('div');
  tpOverlay.className = 'omx-tweet-popup';
  tpOverlay.hidden = true;
  tpModal = document.createElement('div');
  tpModal.className = 'omx-tp-modal';
  const head = document.createElement('div');
  head.className = 'omx-tp-head';
  tpTitle = document.createElement('div');
  tpTitle.className = 'omx-tp-title';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'omx-tp-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', t('settings.popup.close'));
  closeBtn.addEventListener('click', () => closeTweetPopup());
  head.append(tpTitle, closeBtn);
  tpBody = document.createElement('div');
  tpBody.className = 'omx-tp-body';
  const foot = document.createElement('div');
  foot.className = 'omx-tp-foot';
  tpOpenBtn = document.createElement('a');
  tpOpenBtn.className = 'omx-tp-open';
  tpOpenBtn.textContent = t('settings.popup.openOriginal');
  tpOpenBtn.target = '_blank';
  tpOpenBtn.rel = 'noopener';
  const closeBtn2 = document.createElement('button');
  closeBtn2.type = 'button';
  closeBtn2.className = 'omx-tp-open';
  closeBtn2.dataset.variant = 'ghost';
  closeBtn2.textContent = t('settings.popup.close');
  closeBtn2.addEventListener('click', () => closeTweetPopup());
  foot.append(tpOpenBtn, closeBtn2);
  tpModal.append(head, tpBody, foot);
  tpOverlay.appendChild(tpModal);
  tpOverlay.addEventListener('click', (event) => {
    if (event.target === tpOverlay) closeTweetPopup();
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (!tpOverlay || tpOverlay.hidden) return;
      if (event.key !== 'Escape') return;
      // If the lightbox is open above the popup, Esc belongs to it.
      if (document.querySelector('.omx-lightbox:not([hidden])')) return;
      closeTweetPopup();
    },
    true,
  );
  document.body.appendChild(tpOverlay);
}

function openTweetPopup(article: Element): void {
  ensureTweetPopup();
  if (!tpOverlay || !tpBody || !tpTitle || !tpOpenBtn) return;
  const id = tweetIdOf(article);
  const handle = handleOf(article);
  const link = statusLinkOf(article);
  const statusUrl = link?.href || (id ? `https://x.com/${handle}/status/${id}` : 'https://x.com/home');
  // Static title: the cloned tweet below already shows the author,
  // handle and time, so repeating them in the header showed the time
  // twice. The header is just the popup's title now.
  tpTitle.textContent = t('settings.popup.title');
  tpOpenBtn.href = statusUrl;
  // Glass tint: reuse X's own theme background colour at 0.92 alpha
  // (the CSS blur does the rest). 0.6 was too see-through to read
  // against; 0.92 keeps a hint of glass while the text stays
  // readable. Without backdrop-filter support, fall back to the
  // solid colour so text stays readable.
  try {
    const cs = getComputedStyle(document.body);
    const m = (cs.backgroundColor || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m && tpModal) {
      const glass =
        typeof CSS !== 'undefined' && CSS.supports && CSS.supports('backdrop-filter', 'blur(10px)');
      tpModal.style.backgroundColor = `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${glass ? 0.92 : 1})`;
      tpModal.style.color = cs.color || '';
    }
  } catch {
    /* ignore */
  }
  tpBody.replaceChildren();
  // Auto-expand "Show more": a long tweet's full text only exists
  // after React re-renders the original article, so click the
  // "显示更多" button in the timeline copy first, then clone once
  // the expanded text is in the DOM. If there is no such button,
  // clone immediately.
  const show = (): void => {
    if (!tpBody || !tpOverlay) return;
    cloneArticleIntoPopup(article, tpBody);
    attachComments(article, tpBody);
    tpOverlay.hidden = false;
  };
  if (expandShowMore(article)) {
    window.setTimeout(show, 120);
  } else {
    show();
  }
}

// Comments (API): fetch the tweet's replies via TweetDetail and
// render them below the cloned tweet. Fetched only when the popup
// opens; page 1 is cached per tweet id. Any failure degrades to the
// footer "Open in X" link (the note says so); nothing is retried
// aggressively.
function attachComments(article: Element, body: HTMLElement): void {
  const id = tweetIdOf(article);
  const comments = document.createElement('div');
  comments.className = 'omx-tp-comments';
  const title = document.createElement('div');
  title.className = 'omx-tp-comments-title';
  title.textContent = t('settings.popup.comments');
  comments.appendChild(title);
  const list = document.createElement('div');
  list.className = 'omx-tp-comments-list';
  comments.appendChild(list);
  const note = document.createElement('div');
  note.className = 'omx-tp-comments-note';
  note.textContent = t('settings.popup.commentsLoading');
  comments.appendChild(note);
  body.appendChild(comments);
  if (!id) {
    note.textContent = t('settings.popup.commentsError');
    return;
  }
  let cursor: string | null = null;
  let loading = false;
  const loadMoreBtn = document.createElement('button');
  loadMoreBtn.type = 'button';
  loadMoreBtn.className = 'omx-tp-comments-more';
  loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
  loadMoreBtn.addEventListener('click', () => {
    if (loading || !cursor) return;
    loading = true;
    loadMoreBtn.disabled = true;
    loadMoreBtn.textContent = t('settings.popup.commentsLoading');
    fetchTweetReplies(id, cursor)
      .then((page) => {
        loading = false;
        cursor = page.nextCursor;
        for (const reply of page.replies) list.appendChild(renderReply(reply));
        if (cursor) {
          loadMoreBtn.disabled = false;
          loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
        } else {
          loadMoreBtn.remove();
        }
      })
      .catch(() => {
        loading = false;
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = t('settings.popup.commentsLoadMore');
        note.textContent = t('settings.popup.commentsError');
      });
  });
  fetchTweetReplies(id)
    .then((page) => {
      note.remove();
      cursor = page.nextCursor;
      if (page.replies.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'omx-tp-comments-note';
        empty.textContent = t('settings.popup.commentsEmpty');
        comments.appendChild(empty);
        return;
      }
      for (const reply of page.replies) list.appendChild(renderReply(reply));
      if (cursor) comments.appendChild(loadMoreBtn);
    })
    .catch(() => {
      clearRepliesCache(id);
      note.textContent = t('settings.popup.commentsError');
    });
}

// Render one reply as a link to its status page (opens in a new
// tab). All user text goes through textContent, never innerHTML.
function renderReply(reply: ReplyTweet): HTMLElement {
  const link = document.createElement('a');
  link.className = 'omx-tp-comment';
  link.href = `https://x.com/${reply.author}/status/${reply.id}`;
  link.target = '_blank';
  link.rel = 'noopener';
  if (reply.avatarUrl) {
    const avatar = document.createElement('img');
    avatar.className = 'omx-tp-comment-avatar';
    avatar.src = reply.avatarUrl;
    avatar.alt = '';
    avatar.loading = 'lazy';
    link.appendChild(avatar);
  }
  const main = document.createElement('div');
  main.className = 'omx-tp-comment-main';
  const head = document.createElement('div');
  head.className = 'omx-tp-comment-head';
  const name = document.createElement('span');
  name.className = 'omx-tp-comment-name';
  name.textContent = reply.authorName || reply.author;
  head.appendChild(name);
  const handle = document.createElement('span');
  handle.className = 'omx-tp-comment-handle';
  handle.textContent = reply.author ? `@${reply.author}` : '';
  head.appendChild(handle);
  if (reply.createdAtMs) {
    const time = document.createElement('span');
    time.className = 'omx-tp-comment-time';
    time.textContent = formatRelativeTime(reply.createdAtMs);
    head.appendChild(time);
  }
  main.appendChild(head);
  const text = document.createElement('div');
  text.className = 'omx-tp-comment-text';
  text.textContent = reply.text;
  main.appendChild(text);
  const counts: Array<[string, number | undefined]> = [
    [t('settings.popup.commentsCountReplies'), reply.replies],
    [t('settings.popup.commentsCountRetweets'), reply.retweets],
    [t('settings.popup.commentsCountLikes'), reply.likes],
  ];
  const meta = document.createElement('div');
  meta.className = 'omx-tp-comment-meta';
  for (const [label, value] of counts) {
    if (typeof value !== 'number') continue;
    const span = document.createElement('span');
    span.textContent = `${label} ${formatCount(value)}`;
    meta.appendChild(span);
  }
  if (meta.childElementCount > 0) main.appendChild(meta);
  link.appendChild(main);
  return link;
}

function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// Clone the article into the popup body. Cloned buttons are inert
// (React never wires them up outside its root), so the action bar is
// made non-interactive via CSS.
function cloneArticleIntoPopup(article: Element, body: HTMLElement): void {
  const clone = article.cloneNode(true) as Element;
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  // Our own inline buttons are dead weight in the clone.
  clone.querySelectorAll('[data-omx-skip-capture]').forEach((el) => el.remove());
  body.replaceChildren(clone);
}

// Find X's "显示更多" / "Show more" control inside the article and
// click it. The full text is not in the DOM until React re-renders
// after the click, so callers must wait a tick before cloning.
// Returns true when a control was clicked.
const SHOW_MORE_LABELS = ['显示更多', '顯示更多', 'Show more', 'もっと見る', '더 보기'];

function expandShowMore(article: Element): boolean {
  const all = article.querySelectorAll('*');
  for (const el of all) {
    // Leaf element whose whole text is exactly the label: the
    // innermost span, not a parent that merely contains it. In the
    // new DOM the label sits inside a <button>; click the button
    // (React listens there), falling back to the leaf itself.
    if (el.children.length !== 0) continue;
    const text = (el.textContent || '').trim();
    if (SHOW_MORE_LABELS.includes(text)) {
      try {
        const btn = el.closest<HTMLElement>('button, [role="button"]');
        (btn || (el as HTMLElement)).click();
        return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}

function closeTweetPopup(): void {
  if (tpOverlay) tpOverlay.hidden = true;
  if (tpBody) tpBody.replaceChildren();
}

export function startTweetPopup(): void {
  document.addEventListener(
    'click',
    (event) => {
      const settings = getSettings();
      if (!settings.popup?.enabled) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.omx-tweet-popup')) return;
      // Both DOM generations: old article[data-testid="tweet"] and
      // new div[role="article"] wrapping article[role="none"] (flex
      // and grid shells alike — post-level structure is the same).
      const article = target.closest(ARTICLE_SELECTOR);
      if (!article) return;
      // Already viewing this tweet's detail page: no need for a popup.
      const current = location.pathname.match(/\/status\/(\d+)/)?.[1];
      if (current && tweetIdOf(article) === current) return;
      // Exclusions: media (lightbox / native player), the action
      // bar, links (author, time, mentions, cards) and buttons
      // keep their native behaviour; only the post body opens the
      // popup.
      if (target.closest('[data-testid="tweetPhoto"]')) return;
      const img = target.closest('img');
      if (img && isPostImage(img)) return;
      if (target.closest('video')) return;
      if (target.closest('[role="group"]')) return;
      if (target.closest('a')) return;
      if (target.closest('button')) return;
      if (target.closest('[data-omx-skip-capture]')) return;
      event.preventDefault();
      event.stopPropagation();
      openTweetPopup(article);
    },
    true,
  );
}
