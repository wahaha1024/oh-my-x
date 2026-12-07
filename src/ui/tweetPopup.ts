import { getSettings } from '../core/config';
import { t } from '../core/i18n';
import { handleOf, tweetIdOf } from '../features/filter';

// Minimal tweet popup (MVP): click a tweet's body to view the tweet
// in place, without navigating away. The main tweet is cloned from
// the timeline DOM (no API call); replies and write actions are a
// later stage, so the footer offers "Open in X". Cloned buttons are
// inert (React never wires them up outside its root), so the action
// bar is made non-interactive via CSS.
let tpOverlay: HTMLElement | null = null;
let tpModal: HTMLElement | null = null;
let tpBody: HTMLElement | null = null;
let tpTitle: HTMLElement | null = null;
let tpOpenBtn: HTMLAnchorElement | null = null;
let tpFrameObs: MutationObserver | null = null;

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
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const statusUrl = link?.href || (id ? `https://x.com/${handle}/status/${id}` : 'https://x.com/home');
  // Static title: the cloned tweet below already shows the author,
  // handle and time, so repeating them in the header showed the time
  // twice. The header is just the popup's title now.
  tpTitle.textContent = t('settings.popup.title');
  tpOpenBtn.href = statusUrl;
  // Glass tint: reuse X's own theme background colour at 0.6 alpha
  // (the CSS blur does the rest). Without backdrop-filter support,
  // fall back to the solid colour so text stays readable.
  try {
    const cs = getComputedStyle(document.body);
    const m = (cs.backgroundColor || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m && tpModal) {
      const glass =
        typeof CSS !== 'undefined' && CSS.supports && CSS.supports('backdrop-filter', 'blur(10px)');
      tpModal.style.backgroundColor = `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${glass ? 0.6 : 1})`;
      tpModal.style.color = cs.color || '';
    }
  } catch {
    /* ignore */
  }
  tpBody.replaceChildren();
  const clone = article.cloneNode(true) as Element;
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  tpBody.appendChild(clone);
  // Phase 2: comments. The status page is embedded in a same-origin
  // iframe; X renders the replies itself, so no GraphQL queryId or
  // transaction id is needed. X allows same-origin framing
  // (X-Frame-Options: SAMEORIGIN, frame-ancestors 'self' x.com).
  const comments = document.createElement('div');
  comments.className = 'omx-tp-comments';
  const commentsTitle = document.createElement('div');
  commentsTitle.className = 'omx-tp-comments-title';
  commentsTitle.textContent = t('settings.popup.comments');
  comments.appendChild(commentsTitle);
  const note = document.createElement('div');
  note.className = 'omx-tp-comments-note';
  note.textContent = t('settings.popup.commentsLoading');
  comments.appendChild(note);
  const frame = document.createElement('iframe');
  frame.className = 'omx-tp-comments-frame';
  frame.src = statusUrl;
  frame.setAttribute('title', t('settings.popup.comments'));
  frame.addEventListener('load', () => {
    note.remove();
    injectFrameChromeHider(frame);
  });
  frame.addEventListener('error', () => {
    note.textContent = t('settings.popup.commentsError');
  });
  comments.appendChild(frame);
  tpBody.appendChild(comments);
  tpOverlay.hidden = false;
}

// Hide X's own chrome (left nav, right sidebar, top bar) inside the
// embedded status page, so only the tweet + replies show. Same-origin
// (x.com) so the userscript can reach the frame document. Re-applied
// on mutation because X renders the page in stages.
const FRAME_HIDE_CSS = [
  'header[role="banner"] { display: none !important; }',
  '[data-testid="sidebarColumn"] { display: none !important; }',
  '[data-testid="TopNavBar"] { display: none !important; }',
].join('\n');

function injectFrameChromeHider(frame: HTMLIFrameElement): void {
  try {
    const doc = frame.contentDocument;
    if (!doc) return;
    const apply = (): void => {
      try {
        if (doc.getElementById('omx-frame-hide')) return;
        const style = doc.createElement('style');
        style.id = 'omx-frame-hide';
        style.textContent = FRAME_HIDE_CSS;
        (doc.head || doc.documentElement).appendChild(style);
      } catch {
        /* frame not ready yet */
      }
    };
    apply();
    if (tpFrameObs) tpFrameObs.disconnect();
    tpFrameObs = new MutationObserver(() => apply());
    tpFrameObs.observe(doc.documentElement, { childList: true, subtree: true });
  } catch {
    /* same-origin access denied; the frame still shows the page */
  }
}

function closeTweetPopup(): void {
  if (tpFrameObs) { tpFrameObs.disconnect(); tpFrameObs = null; }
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
      const article = target.closest('article[data-testid="tweet"]');
      if (!article) return;
      // Already viewing this tweet's detail page: no need for a popup.
      const current = location.pathname.match(/\/status\/(\d+)/)?.[1];
      if (current && tweetIdOf(article) === current) return;
      if (target.closest('[data-testid="tweetPhoto"]')) return;
      if (target.closest('[role="group"]')) return;
      if (target.closest('a')) return;
      if (target.closest('button')) return;
      event.preventDefault();
      event.stopPropagation();
      openTweetPopup(article);
    },
    true,
  );
}
