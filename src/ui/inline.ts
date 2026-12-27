import { getSettings, onSettingsChange } from '../core/config';
import { t } from '../core/i18n';
import { createBrowseHotkeyGuard, safeFilename, withMediaName } from '../core/utils';
import { deletePost, getPost, putPost } from '../core/store';
import { ARTICLE_SELECTOR, actionBarOf, articleTextOf, handleOf, isPostImage, isVideoPoster, isVideoTarget, statusLinkOf, tweetIdOf } from '../core/dom';
import { downloadArticleMedia, mediaFromArticle } from '../features/download';
import { captureArticle } from '../features/screenshot';
import { ensureTopLayer } from '../core/styles';
import { toast } from './overlay';

const DOWNLOAD_ATTR = 'data-omx-download';

// 18px stroke SVG icons matching X's native action-bar set
// (the old 12px text glyphs ⏱⧉🔗⤓⎙ read as a different, smaller
// UI kit next to native buttons — style audit 2026-12-14).
const ICONS: Record<string, string> = {
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  link: '<path d="M10.5 13.5a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.7 1.7"/><path d="M13.5 10.5a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.7-1.7"/>',
  download: '<path d="M12 4v11"/><path d="m6.5 10.5 5.5 5.5 5.5-5.5"/><path d="M4.5 20h15"/>',
  camera: '<path d="M4 8h2.5l2-2.5h7L17.5 8H20v11H4z"/><circle cx="12" cy="13.5" r="3.5"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
};

function makeButton(attr: string, icon: string, title: string, handler: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'omx-inline-btn';
  btn.setAttribute(attr, '1');
  btn.setAttribute('data-omx-skip-capture', '1');
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.innerHTML =
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon] || ''}</svg>`;
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    handler();
  });
  return btn;
}

/**
 * Download with a guaranteed terminal toast: progress first, then
 * exactly one of done / failed-with-reason / no-media. A hang or
 * throw in the pipeline must never leave the click unanswered
 * (verified live 2026-12-12: progress toast, then silence).
 */
async function downloadWithToast(article: HTMLElement): Promise<void> {
  const silent = getSettings().download.silent;
  if (!silent) toast(t('action.downloadingGeneric'));
  try {
    const result = await downloadArticleMedia(article);
    if (silent) return;
    if (result.busy) {
      toast('该帖子正在下载中');
    } else if (result.total === 0) {
      toast(t('action.noMedia'));
    } else if (result.failed === 0) {
      toast(t('action.downloadDone', { n: result.succeeded }));
    } else {
      const reason = result.reason ? `: ${result.reason.slice(0, 80)}` : '';
      const opened = result.opened > 0 ? '（已打开原图）' : '';
      toast(`${t('action.downloadFailed', { n: result.failed })}${reason}${opened}`);
    }
  } catch (err) {
    console.error('[Oh My X] download failed', err);
    if (!silent) {
      const reason = err instanceof Error ? err.message : String(err);
      toast(`${t('action.downloadFailed', { n: 1 })}: ${reason.slice(0, 80)}`);
    }
  }
}

function articleMeta(article: HTMLElement): { id: string; handle: string; text: string; url: string } {
  const link = statusLinkOf(article);
  return {
    id: tweetIdOf(article) || String(Date.now()),
    handle: handleOf(article),
    text: articleTextOf(article),
    url: link?.href || '',
  };
}

/**
 * Read-later is a toggle: clicking again removes it (the old
 * one-way save left mis-clicks undeletable — records had no
 * per-item delete either). An existing captured record keeps its
 * favorite/pinned/note; only the readLater flag flips. A record
 * created solely by read-later is deleted outright on removal.
 */
async function toggleReadLater(article: HTMLElement, btn: HTMLButtonElement): Promise<void> {
  const m = articleMeta(article);
  try {
    const existing = await getPost(m.id);
    if (existing?.readLater) {
      if (existing.source === 'saved' && !existing.favorite && !existing.pinned && !existing.note) {
        await deletePost(m.id);
      } else {
        await putPost({ ...existing, readLater: false });
      }
      btn.dataset.active = 'false';
      toast(t('action.removedReadLater'));
      return;
    }
    await putPost({
      ...(existing ?? {
        id: m.id,
        author: m.handle,
        handle: m.handle,
        text: m.text,
        createdAt: Date.now(),
        capturedAt: Date.now(),
        source: 'saved',
        url: m.url,
        media: [],
        favorite: false,
        pinned: false,
        note: '',
      }),
      readLater: true,
    });
    btn.dataset.active = 'true';
    toast(t('action.savedReadLater'));
  } catch (err) {
    console.error('[Oh My X] read-later toggle failed', err);
    toast(t('action.failed'));
  }
}

function copyToClipboard(value: string, kind: 'text' | 'link'): void {
  navigator.clipboard?.writeText(value).then(
    () => toast(t(kind === 'link' ? 'action.copiedLink' : 'action.copiedText')),
    () => toast(t('action.copyFailed')),
  );
}


// Overflow menu (v0.9.33): native 6 + script 5 icons crowded the
// action bar and squeezed the views count, worse at narrow widths.
// Resident script buttons are now copy-text and (with media)
// download; read-later / copy-link / screenshot live behind one
// "···" button. One shared menu element, fixed-positioned from the
// button rect, closed on outside click / scroll / Escape.
let overflowMenu: HTMLElement | null = null;
let overflowAnchor: HTMLElement | null = null;

function closeOverflowMenu(): void {
  overflowMenu?.remove();
  overflowMenu = null;
  overflowAnchor?.setAttribute('aria-expanded', 'false');
  overflowAnchor = null;
}

function openOverflowMenu(article: HTMLElement, anchor: HTMLButtonElement): void {
  if (overflowAnchor === anchor && overflowMenu?.isConnected) {
    closeOverflowMenu();
    return;
  }
  closeOverflowMenu();
  const settings = getSettings();
  if (!settings.enabled) return;
  const menu = document.createElement('div');
  menu.className = 'omx-inline-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('data-omx-skip-capture', '1');

  const addItem = (icon: string, label: string, handler: () => void): HTMLButtonElement => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'omx-inline-menu-item';
    item.setAttribute('role', 'menuitem');
    item.innerHTML =
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ` +
      `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon] || ''}</svg>` +
      `<span></span>`;
    item.querySelector('span')!.textContent = label;
    item.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeOverflowMenu();
      handler();
    });
    menu.appendChild(item);
    return item;
  };

  const saveItem = addItem('clock', t('action.readLater'), () => {
    // toggleReadLater flips data-active on a button; the menu item
    // is gone by then, so pass a detached stand-in.
    void toggleReadLater(article, document.createElement('button'));
  });
  // Reflect current read-later state once known.
  void getPost(articleMeta(article).id)
    .then((post) => {
      if (post?.readLater) saveItem.dataset.active = 'true';
    })
    .catch(() => undefined);
  addItem('link', t('action.copyLink'), () => copyToClipboard(articleMeta(article).url, 'link'));
  if (settings.screenshot.enabled) {
    addItem('camera', t('action.screenshot'), () => {
      toast(t('action.capturing'));
      captureArticle(article)
        .then(() => toast(t('toast.saved')))
        .catch((err) => {
          console.error('[Oh My X] screenshot failed', err);
          const reason = err instanceof Error ? err.message : String(err);
          toast(`${t('action.captureFailed')}: ${reason.slice(0, 120)}`);
        });
    });
  }

  // Body-level #omx-top layer (z …3005, above popup …3003 /
  // lightbox …3004), not #omx-root: root's stacking context
  // (…3000) trapped the menu under the popup when the ···
  // button was used on a popup clone. #omx-top carries the same
  // theme variables; fixed positioning anchors to the button.
  const host = ensureTopLayer() || document.getElementById('omx-root') || document.body;
  if (!host) return;
  host.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const menuWidth = 176;
  menu.style.left = `${Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))}px`;
  // Open upward when the bar is near the viewport bottom.
  if (rect.bottom + 160 > window.innerHeight) {
    menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
  } else {
    menu.style.top = `${rect.bottom + 6}px`;
  }
  overflowMenu = menu;
  overflowAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
}

let overflowListenersInstalled = false;
function installOverflowListeners(): void {
  if (overflowListenersInstalled) return;
  overflowListenersInstalled = true;
  document.addEventListener('pointerdown', (event) => {
    if (!overflowMenu) return;
    const target = event.target as Element;
    if (overflowMenu.contains(target) || overflowAnchor?.contains(target)) return;
    closeOverflowMenu();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeOverflowMenu();
  }, true);
  window.addEventListener('scroll', () => closeOverflowMenu(), { capture: true, passive: true });
  window.addEventListener('resize', () => closeOverflowMenu());
}

function inject(article: HTMLElement): void {
  const settings = getSettings();
  if (!settings.enabled) {
    // Master off: strip any buttons injected earlier instead of
    // leaving live script controls in the action bar.
    for (const btn of article.querySelectorAll('.omx-inline-btn')) btn.remove();
    closeOverflowMenu();
    return;
  }
  // Action bar via .x-engagement-button (new DOM); a video post's
  // player group must not receive the buttons.
  const bar = actionBarOf(article);
  if (!bar) return;
  installOverflowListeners();
  if (!bar.querySelector('[data-omx-copytext]')) {
    bar.appendChild(makeButton('data-omx-copytext', 'copy', t('action.copyText'), () => copyToClipboard(articleMeta(article).text, 'text')));
  }
  // Download only where there is media to download; text-only
  // posts keep copy + overflow but not a dead download button.
  // Re-checked on every scan, so late-loading media gains the
  // button and recycled nodes lose it.
  const existingDownload = bar.querySelector(`[${DOWNLOAD_ATTR}]`);
  // Kind-aware: a blob-video-only post with video download off
  // (or images-only-off) must not show a button that can only
  // report no-media. Undownloadable items still count when their
  // kind is on, so the click can explain the failure.
  const dl = settings.download;
  const hasMedia =
    dl.enabled &&
    mediaFromArticle(article).some((m) =>
      m.kind === 'image' ? dl.images : m.kind === 'video' ? dl.videos : dl.gifs,
    );
  if (hasMedia && !existingDownload) {
    const more = bar.querySelector('[data-omx-more]');
    const btn = makeButton(DOWNLOAD_ATTR, 'download', t('action.download'), () => {
      void downloadWithToast(article);
    });
    if (more) bar.insertBefore(btn, more);
    else bar.appendChild(btn);
  } else if (!hasMedia && existingDownload) {
    existingDownload.remove();
  }
  if (!bar.querySelector('[data-omx-more]')) {
    const moreBtn = makeButton('data-omx-more', 'more', t('action.more'), () => openOverflowMenu(article, moreBtn));
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', 'false');
    bar.appendChild(moreBtn);
  }
  // Canonical order copy -> download -> more, at the end of the
  // bar (after the native views/bookmark/share cluster, never
  // interleaved with it). React re-renders strip individual
  // buttons; re-adding a stripped copy button used to append it
  // after download/more, so the same post showed a different
  // button order on timeline vs detail vs nested replies
  // depending on which button had been stripped. Only touch the
  // DOM when the order is actually wrong, so the mutation
  // observer does not loop on our own moves.
  const desired = [
    bar.querySelector('[data-omx-copytext]'),
    bar.querySelector(`[${DOWNLOAD_ATTR}]`),
    bar.querySelector('[data-omx-more]'),
  ].filter((el): el is Element => !!el);
  const current = Array.from(bar.querySelectorAll('.omx-inline-btn'));
  const inOrder =
    current.length === desired.length &&
    current.every((el, i) => el === desired[i]);
  if (!inOrder) {
    for (const el of desired) bar.appendChild(el);
  }
}

/** 浏览快捷键：d 下载、s 截图，作用于最后悬停的推文。默认关闭。 */
export function startHotkeys(): void {
  let last: HTMLElement | null = null;
  let pointerX = -1;
  let pointerY = -1;
  const guard = createBrowseHotkeyGuard();
  document.addEventListener(
    'mouseover',
    (event) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      const article = (event.target as Element).closest?.(ARTICLE_SELECTOR);
      // Hovering off every post expires the target: d/s must not
      // act on a post the pointer left long ago (sidebar, header).
      last = article ? (article as HTMLElement) : null;
    },
    true,
  );
  // Scrolling moves posts under a stationary pointer without a
  // mouseover. Expire only when the hovered post actually moved
  // out from under the pointer: a scrollIntoView that brings the
  // hovered post TO the pointer (or a small scroll that keeps it
  // there) must not cancel the hover (comprehensive daily-keys).
  window.addEventListener(
    'scroll',
    () => {
      if (!last || pointerX < 0) return;
      try {
        const rect = last.getBoundingClientRect();
        if (
          pointerX < rect.left || pointerX > rect.right ||
          pointerY < rect.top || pointerY > rect.bottom
        ) {
          last = null;
        }
      } catch {
        last = null;
      }
    },
    { capture: true, passive: true },
  );
  // Pointer leaving the window entirely (mouseleave on the root
  // element; per-element mouseleave would fire on every child).
  document.documentElement?.addEventListener('mouseleave', () => {
    last = null;
  });
  document.addEventListener(
    'keydown',
    (event) => {
      // Guard first, before the settings gate: it tracks X's
      // g-prefix sequence even while hotkeys are toggled, and
      // rejects modified/repeat/IME keys and blocked contexts
      // (typing, compose, native modal/menu, our popup/lightbox/
      // panel) so d/s never fire into those surfaces.
      const action = guard.actionFor(event);
      if (!action) return;
      const settings = getSettings();
      if (!settings.enabled || !settings.hotkeys) return;
      if (!last || !last.isConnected) return;
      event.preventDefault();
      if (action === 'download') {
        void downloadWithToast(last);
      } else {
        toast(t('action.capturing'));
        captureArticle(last)
          .then(() => toast(t('toast.saved')))
          .catch((err) => {
            const reason = err instanceof Error ? err.message : String(err);
            toast(`${t('action.captureFailed')}: ${reason.slice(0, 120)}`);
          });
      }
    },
    true,
  );
}

/** 长按图片 500ms 下载原图；灯箱开启时让位给灯箱点击。 */
export function startLongPress(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  // The armed press: which image, which pointer, where it
  // started. Only that pointer can cancel/fire it; a second
  // finger, a right-click or a scroll-drag must not.
  let armed: {
    img: HTMLImageElement;
    pointerId: number | undefined;
    x: number;
    y: number;
  } | null = null;
  // After a long-press download fires, the release still produces
  // a click on the image, which used to also open the lightbox /
  // popup / X photo view on top of the download. Swallow exactly
  // that next click (same image, short window). Registered before
  // the lightbox/popup handlers in main.ts, and
  // stopImmediatePropagation keeps same-node capture listeners
  // from seeing it.
  let suppressClickFor: Element | null = null;
  let suppressClickUntil = 0;
  document.addEventListener(
    'click',
    (event) => {
      if (!suppressClickFor || Date.now() > suppressClickUntil) return;
      const target = event.target as Element;
      if (target !== suppressClickFor && !suppressClickFor.contains(target)) return;
      suppressClickFor = null;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  const clear = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    armed = null;
  };
  const isArmedPointer = (event: PointerEvent): boolean =>
    !!armed &&
    (armed.pointerId === undefined ||
      event.pointerId === undefined ||
      event.pointerId === armed.pointerId);
  // Touch long-press also fires contextmenu (native image menu /
  // X's copy-photo-link menu): while our press is armed, or just
  // after it fired, that menu must not appear on top of the
  // download. A mouse right-click never arms a press (button 2
  // is rejected below), so its context menu passes untouched.
  document.addEventListener(
    'contextmenu',
    (event) => {
      const target = event.target as Element;
      const img = armed?.img ?? (Date.now() <= suppressClickUntil ? suppressClickFor : null);
      if (!img) return;
      if (target !== img && !img.contains(target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      // Primary pointer + primary button only. A second finger
      // cancels an armed press instead of re-arming on whatever
      // it touched; right/middle mouse never arms (context menu
      // stays native). isPrimary is undefined on synthetic
      // MouseEvents in tests; only explicit false is secondary.
      if (event.isPrimary === false) {
        clear();
        return;
      }
      if (event.button !== 0) return;
      clear();
      const settings = getSettings();
      const s = settings.download;
      if (!settings.enabled || !s.longPressSelect || s.lightbox) return;
      if (isVideoTarget(event.target as Element)) return;
      const img = (event.target as Element).closest?.('img') as HTMLImageElement | null;
      if (!img || !isPostImage(img) || isVideoPoster(img)) return;
      const url = withMediaName(img.src, 'orig');
      armed = { img, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        timer = null;
        armed = null;
        suppressClickFor = img;
        suppressClickUntil = Date.now() + 1000;
        const a = document.createElement('a');
        a.href = url;
        a.download = safeFilename(`x_${Date.now()}.jpg`);
        a.click();
      }, 500);
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (event) => {
      if (isArmedPointer(event)) clear();
    },
    true,
  );
  document.addEventListener(
    'pointercancel',
    (event) => {
      if (isArmedPointer(event)) clear();
    },
    true,
  );
  // Scrolling while holding must not trigger the download, but
  // ordinary finger jitter must not cancel it either: only a
  // real drag (>10px from the press point) disarms.
  document.addEventListener(
    'pointermove',
    (event) => {
      if (!armed || !isArmedPointer(event)) return;
      if (Math.hypot(event.clientX - armed.x, event.clientY - armed.y) > 10) clear();
    },
    true,
  );
  document.addEventListener('wheel', clear, true);
}

export function startInlineButtons(): void {
  // React re-renders strip foreign children from the action bar, so
  // re-inject on mutations — but only into posts that changed
  // (v0.9.32 incremental; previously every mutation batch scanned
  // every article on the page). Dedupe is per-bar, so a bar that
  // kept its buttons is left alone.
  const dirty = new Set<HTMLElement>();
  let queued = false;
  const flush = () => {
    queued = false;
    const batch = Array.from(dirty);
    dirty.clear();
    for (const article of batch) {
      if (!article.isConnected) continue;
      try {
        inject(article);
      } catch {
        /* one bad article must not stop the rest */
      }
    }
  };
  const queue = (article: HTMLElement | null | undefined) => {
    if (!article) return;
    dirty.add(article);
    if (!queued) {
      queued = true;
      requestAnimationFrame(flush);
    }
  };
  const scanAll = () => {
    // All post elements, not just outermost: on a detail page the
    // focal post can nest inside a thread container that
    // postElements() dedupes away, leaving it buttonless while
    // replies got buttons. inject() dedupes per action bar, and
    // actionBarOf prefers the post's own bar, so nested scans
    // cannot double-inject.
    for (const article of document.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)) {
      queue(article);
    }
  };
  scanAll();
  const observer = new MutationObserver((mutations) => {
    // Master off: no injection work at all (buttons were stripped
    // on the settings change that disabled it).
    if (!getSettings().enabled) return;
    for (const m of mutations) {
      // Text-only churn (video progress time, animated counts)
      // cannot strip buttons or add media; skip it instead of
      // re-injecting the whole article several times a second.
      // (A removed omx-inline-btn DOES count: React stripping our
      // buttons is exactly what re-injection must repair. An added
      // one does not: that was us.)
      const hasElementChange =
        [...m.addedNodes].some(
          (node) =>
            node instanceof Element &&
            !node.classList.contains('omx-inline-btn') &&
            !node.classList.contains('omx-hidden-bar'),
        ) || [...m.removedNodes].some((node) => node instanceof Element);
      if (!hasElementChange) continue;
      // Buttons stripped by a React re-render show up as removals
      // inside the post; new posts/content as additions.
      const target = m.target as Element;
      if (target instanceof Element) {
        // Queue every ancestor article: a reply/quote mutation
        // can strip the outer post's bar too, and queueing only
        // the innermost left outer/reply bars buttonless
        // inconsistently after virtual-list recycling.
        for (let el: Element | null = target; el; el = el.parentElement) {
          if (el.matches?.(ARTICLE_SELECTOR)) queue(el as HTMLElement);
        }
      }
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.classList?.contains('omx-inline-btn')) continue;
        if (node.classList?.contains('omx-hidden-bar')) continue;
        if (node.matches?.(ARTICLE_SELECTOR)) queue(node as HTMLElement);
        for (const inner of node.querySelectorAll?.<HTMLElement>(ARTICLE_SELECTOR) ?? []) {
          queue(inner);
        }
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  // Virtual-list recycling can swap a post's content with only
  // attribute/text churn and strip our buttons; rescan visible
  // articles on scroll (throttled) to keep injection consistent
  // without a resident timer.
  let lastRescan = 0;
  window.addEventListener('scroll', () => {
    const now = Date.now();
    if (now - lastRescan < 1000 || !getSettings().enabled) return;
    lastRescan = now;
    for (const article of document.querySelectorAll<HTMLElement>(ARTICLE_SELECTOR)) {
      if (article.querySelector('[data-omx-copytext]')) continue;
      const r = article.getBoundingClientRect();
      if (r.bottom > -200 && r.top < window.innerHeight + 200) queue(article);
    }
  }, { passive: true, capture: true });
  onSettingsChange((settings) => {
    if (!settings.enabled) {
      for (const btn of document.querySelectorAll('.omx-inline-btn')) btn.remove();
      closeOverflowMenu();
      dirty.clear();
      return;
    }
    scanAll();
  });
}
