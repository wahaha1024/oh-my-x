import { ROOT_ID, TOP_ID, detectXTheme, ensureTopLayer, resolveTheme } from '../core/styles';
import { checkForUpdate } from '../core/update';
import { getSettings, onSettingsChange, patchSection } from '../core/config';
import { t } from '../core/i18n';
import { clamp } from '../core/utils';
import { articleTextOf, postElements, tweetIdOf } from '../core/dom';
import { getNetworkHookStatus, onNetworkHookStatus } from '../core/network';
import { renderPostsView } from './posts-view';
import { renderCustomJsView, renderSettingsView } from './settings-view';

type Tab = 'posts' | 'settings' | 'customjs' | 'about';

let root: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let body: HTMLElement | null = null;
let tabsEl: HTMLElement | null = null;
let activeTab: Tab = 'posts';
let open = false;

// Persist the last panel tab across reloads (GM storage when
// available, localStorage otherwise).
const TAB_KEY = 'ohmyx.panelTab';
function loadTab(): Tab {
  try {
    const v =
      typeof GM_getValue === 'function'
        ? GM_getValue<string>(TAB_KEY, 'posts')
        : localStorage.getItem(TAB_KEY) || 'posts';
    return v === 'settings' || v === 'customjs' || v === 'about' ? v : 'posts';
  } catch {
    return 'posts';
  }
}
function saveTab(tab: Tab): void {
  try {
    if (typeof GM_setValue === 'function') GM_setValue(TAB_KEY, tab);
    else localStorage.setItem(TAB_KEY, tab);
  } catch {
    /* storage unavailable; tab memory is best-effort */
  }
}

function setTheme(): void {
  if (!root) return;
  root.dataset.theme = resolveTheme(getSettings().theme);
  // Toast/menu layer mirrors the panel theme.
  const top = document.getElementById(TOP_ID);
  if (top) top.dataset.theme = root.dataset.theme;
  // Publish X's own theme/background so page-level CSS (sticky tab
  // bar) can paint a solid bar in X's colour instead of letting
  // post text show through a transparent one.
  const x = detectXTheme();
  if (x) {
    document.documentElement.dataset.omxXTheme = x.theme;
    document.documentElement.style.setProperty('--omx-x-bg', x.cssBackground);
  }
}

function renderTabs(): void {
  if (!tabsEl) return;
  tabsEl.innerHTML = '';
  const items: Array<[Tab, string]> = [
    ['posts', t('tab.posts')],
    ['settings', t('tab.settings')],
    ['customjs', t('tab.customJs')],
    ['about', t('tab.about')],
  ];
  for (const [key, label] of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'omx-tab';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(key === activeTab));
    btn.textContent = label;
    btn.addEventListener('click', () => {
      activeTab = key;
      saveTab(key);
      renderTabs();
      void renderBody();
    });
    tabsEl.appendChild(btn);
  }
}

let renderToken = 0;

/** Unmount the panel body, releasing view subscriptions first
 *  (settings listeners, intervals, document captures) so a
 *  closed/switched-away view does not retain its detached DOM
 *  through listener closures. Views opt in via omxDispose. */
function disposeBody(): void {
  if (!body) return;
  for (const child of [...body.children]) {
    const dispose = (child as HTMLElement & { omxDispose?: () => void }).omxDispose;
    try {
      dispose?.();
    } catch {
      /* disposal must never block closing the panel */
    }
  }
  body.innerHTML = '';
}

async function renderBody(): Promise<void> {
  if (!body) return;
  // Guard against overlapping renders: switching tabs while the async posts
  // view is still loading must not append stale content under the new tab.
  const token = ++renderToken;
  const tab = activeTab;
  let content: HTMLElement;
  if (tab === 'posts') {
    content = await renderPostsView();
  } else if (tab === 'settings') {
    content = renderSettingsView();
  } else if (tab === 'customjs') {
    content = renderCustomJsView();
  } else {
    content = renderAboutView();
  }
  if (token !== renderToken || !body) return;
  disposeBody();
  body.appendChild(content);
}

function renderAboutView(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'omx-section';
  const version = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0';
  wrap.innerHTML = `
    <div class="omx-section-title">${t('tab.about')}</div>
    <div class="omx-row"><span class="omx-row-label">${t('about.version')}</span><span class="omx-range-value">${version}</span></div>
    <div class="omx-row-hint">${t('about.note')}</div>
  `;
  const checkBtn = document.createElement('button');
  checkBtn.type = 'button';
  checkBtn.className = 'omx-btn';
  checkBtn.textContent = t('about.checkUpdate');
  checkBtn.style.marginTop = '8px';
  checkBtn.addEventListener('click', () => checkForUpdate(toast));
  wrap.appendChild(checkBtn);
  return wrap;
}

export function toast(message: string, ms = 2200): void {
  const el = document.createElement('div');
  el.className = 'omx-toast';
  // Toasts are read-only: #omx-top children take pointer events
  // (the overflow menu needs them), so without this a toast
  // sitting over a native control swallowed its clicks.
  el.style.pointerEvents = 'none';
  el.textContent = message;
  // Body-level #omx-top layer (z …3006), NOT #omx-root: root's
  // stacking context (…3000) kept toasts under the tweet popup
  // (…3003) and lightbox (…3004), so e.g. a download toast fired
  // from inside the popup was invisible. #omx-top carries the
  // same theme variables, so the glass look is unchanged.
  const host = ensureTopLayer() || root || document.body;
  if (!host) return;
  // Stack above existing toasts instead of covering them, and
  // re-stack on removal so a dismissed lower toast does not
  // leave the rest floating with a gap (or overlapping the next
  // toast placed by count alone).
  const restack = (): void => {
    host.querySelectorAll<HTMLElement>('.omx-toast').forEach((toastEl, i) => {
      // 264px is the stylesheet's toast bottom; the old 214 base
      // put the second toast at 266px, on top of the first.
      toastEl.style.bottom = `${264 + i * 52}px`;
    });
  };
  host.appendChild(el);
  restack();
  setTimeout(() => {
    el.remove();
    restack();
  }, ms);
}

function applyBadgePos(): void {
  if (!root) return;
  const b = getSettings().badge;
  if (b.left < 0 || b.top < 0) {
    // Default: right-edge stack above back-to-top (bottom:168) and
    // X's Grok/messages buttons. Top-right sat on the search box /
    // Premium card; mid-edge halved the panel height (avail cap).
    root.style.left = 'auto';
    // Explicit auto: clearing inline top let the stylesheet's
    // top win over bottom, stretching root and parking the
    // badge over the search box / follow buttons (2026-12-27).
    root.style.top = 'auto';
    // Park left of the right rail: --omx-right-width is
    // published by applyLayout, so this is correct even on
    // the first frame before aside paints.
    root.style.right = 'calc(var(--omx-right-width, 0px) + 12px)';
    root.style.bottom = '150px';
  } else {
    // Clamp into the viewport: a badge dragged on a large screen
    // must not be lost off-screen on a smaller window.
    const left = Math.min(Math.max(0, b.left), Math.max(0, window.innerWidth - 56));
    const top = Math.min(Math.max(0, b.top), Math.max(0, window.innerHeight - 56));
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    root.style.right = '';
    root.style.bottom = '';
  }
}

/** Open the panel on the side/vertical direction with more room. */
function positionPanel(): void {
  if (!panel || !root) return;
  // Measure the badge, not root: root's rect can include the open
  // panel, which shrank avail to the 240px floor and clipped the
  // settings list to a sliver (live 2026-12-14).
  const badge = root.querySelector('.omx-badge');
  const r = (badge || root).getBoundingClientRect();
  panel.dataset.side = r.left + r.width / 2 < window.innerWidth / 2 ? 'left' : 'right';
  const availDown = window.innerHeight - r.bottom - 72;
  const availUp = r.top - 72;
  panel.dataset.vert = availDown >= availUp ? 'down' : 'up';
  const avail = Math.max(availDown, availUp);
  let maxHeight = Math.min(window.innerHeight * 0.8, 760, avail);
  if (panel.dataset.vert === 'up' && panel.dataset.side === 'right') {
    // Opening upward on the right, a full-height panel covered
    // X's search box in the right rail. Cap the height so the
    // panel's top edge stays below the search area (~76px):
    // panel bottom sits 56px above the root's bottom edge.
    maxHeight = Math.min(maxHeight, r.bottom - 56 - 76);
  }
  panel.style.maxHeight = `${Math.max(280, maxHeight)}px`;
}

export function togglePanel(force?: boolean): void {
  if (!panel || !root) return;
  open = force ?? !open;
  panel.hidden = !open;
  root
    .querySelector('.omx-badge')
    ?.setAttribute('aria-expanded', String(open));
  // The back-to-top button floats over the panel's corner when
  // the badge has been dragged; hide it while the panel is open
  // and restore it by scroll position on close.
  const backTop = root.querySelector<HTMLElement>('.omx-backtop');
  if (backTop) backTop.hidden = open || window.scrollY < 600;
  if (open) {
    positionPanel();
    void renderBody();
  } else if (body) {
    // Unmount the body on close: the records list alone can hold
    // thousands of nodes, and keeping them in the hidden panel
    // made every page carry that DOM until SPA navigation.
    renderToken += 1;
    disposeBody();
  }
}

/**
 * After load, if the core X anchors are missing, surface a hint in
 * the panel. Criteria follow the rewritten web app: posts are
 * div[role="article"] and the shell is main + nav; the old
 * primaryColumn testid is gone and must not trigger the warning
 * on a healthy page. Re-checked a few times because the timeline
 * can render late; the warning is removed again if anchors appear.
 */
function installHealthCheck(): void {
  const check = (): void => {
    if (!panel) return;
    const anchorsOk =
      !!document.querySelector('[role="article"], article[data-testid="tweet"]') ||
      (!!document.querySelector('main') && !!document.querySelector('nav a'));
    // Half-failure probe (v0.9.32, audit #4): anchors can exist
    // while body-text extraction is dead after an X class rename,
    // which silently kills filtering/popup/copy. Sample real
    // posts (status link + timestamp) and actually extract.
    let textOk = true;
    const samples = postElements()
      .filter((a) => tweetIdOf(a) && a.querySelector('time'))
      .slice(0, 8);
    if (samples.length >= 3) {
      textOk = samples.some((a) => articleTextOf(a).trim().length > 0);
    }
    const hookFailed = getNetworkHookStatus().status === 'failed';
    const problems: string[] = [];
    if (!anchorsOk) problems.push(t('health.warning'));
    if (!textOk) problems.push(t('health.warningText'));
    if (hookFailed) problems.push(t('health.warningHook'));
    const existing = panel.querySelector('.omx-health');
    if (problems.length === 0) {
      existing?.remove();
    } else {
      const text = problems.join(' ');
      if (existing) {
        if (existing.textContent !== text) existing.textContent = text;
      } else {
        const warn = document.createElement('div');
        warn.className = 'omx-health';
        warn.textContent = text;
        panel.insertBefore(warn, panel.firstChild);
      }
    }
    // Prominent signal without opening the panel.
    root
      ?.querySelector('.omx-badge')
      ?.classList.toggle('omx-badge-warn', problems.length > 0);
  };
  window.setTimeout(check, 3000);
  window.setTimeout(check, 10000);
  window.setTimeout(check, 30000);
  onNetworkHookStatus(() => check());
}

export function mountOverlay(): void {
  if (document.getElementById(ROOT_ID)) {
    root = document.getElementById(ROOT_ID);
    return;
  }
  root = document.createElement('div');
  root.id = ROOT_ID;

  panel = document.createElement('div');
  panel.className = 'omx-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', t('app.name'));

  const head = document.createElement('div');
  head.className = 'omx-head';
  const title = document.createElement('span');
  title.className = 'omx-title';
  title.textContent = t('app.name');
  const version = document.createElement('span');
  version.className = 'omx-version';
  version.textContent = `v${(typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0'}`;
  const spacer = document.createElement('span');
  spacer.className = 'omx-spacer';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'omx-btn';
  close.dataset.variant = 'ghost';
  close.textContent = '×';
  close.setAttribute('aria-label', t('badge.close'));
  close.addEventListener('click', () => togglePanel(false));
  head.append(title, version, spacer, close);

  tabsEl = document.createElement('div');
  tabsEl.className = 'omx-tabs';
  tabsEl.setAttribute('role', 'tablist');

  body = document.createElement('div');
  body.className = 'omx-body';

  panel.append(head, tabsEl, body);

  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'omx-badge';
  badge.textContent = 'X';
  badge.title = t('badge.open');
  badge.setAttribute('aria-label', t('badge.open'));
  badge.setAttribute('aria-expanded', 'false');

  // Drag to reposition; a plain click toggles the panel.
  let drag: { startX: number; startY: number; left: number; top: number; moved: boolean } | null = null;
  let suppressClick = false;
  badge.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!root) return;
    const r = root.getBoundingClientRect();
    drag = { startX: event.clientX, startY: event.clientY, left: r.left, top: r.top, moved: false };
    try {
      badge.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    badge.classList.add('omx-dragging');
  });
  badge.addEventListener('pointermove', (event) => {
    if (!drag || !root) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    drag.moved = true;
    const left = clamp(drag.left + dx, 4, window.innerWidth - 48);
    const top = clamp(drag.top + dy, 4, window.innerHeight - 48);
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    root.style.right = '';
    root.style.bottom = '';
  });
  const endDrag = () => {
    if (!drag) return;
    badge.classList.remove('omx-dragging');
    if (drag.moved && root) {
      suppressClick = true;
      patchSection('badge', {
        left: Math.round(parseFloat(root.style.left)),
        top: Math.round(parseFloat(root.style.top)),
      });
      positionPanel();
    }
    drag = null;
  };
  badge.addEventListener('pointerup', endDrag);
  badge.addEventListener('pointercancel', endDrag);
  badge.addEventListener('click', (event) => {
    if (suppressClick) {
      suppressClick = false;
      event.stopPropagation();
      return;
    }
    togglePanel();
  });

  root.append(panel, badge);

  const backTop = document.createElement('button');
  backTop.type = 'button';
  backTop.className = 'omx-backtop';
  backTop.textContent = '↑';
  backTop.title = t('action.backTop');
  backTop.setAttribute('aria-label', t('action.backTop'));
  backTop.hidden = true;
  backTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  window.addEventListener('scroll', () => { backTop.hidden = open || window.scrollY < 600; }, { passive: true });

  document.body.appendChild(root);
  // Inside root for the glass/theme variables (fixed positioning
  // is unaffected; root has no transform/filter).
  root.appendChild(backTop);

  // Click outside closes the panel. Panel and badge both live in
  // root, so any pointerdown whose target is outside root closes;
  // clicks inside (sliders, selects, textareas, badge drag) never
  // do. Registered once here — mountOverlay returns early on
  // re-entry, so the listener cannot stack.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!open || !root) return;
      const target = event.target;
      if (target instanceof Node && root.contains(target)) return;
      // Toast/menu layer is script UI too, just body-level for
      // stacking; interacting with the overflow menu must not
      // count as an outside click that closes the panel.
      const top = document.getElementById(TOP_ID);
      if (target instanceof Node && top?.contains(target)) return;
      togglePanel(false);
    },
    true,
  );
  // Esc inside a text field (settings textareas/inputs, custom-JS
  // code/URL, records search) must not close the panel and
  // discard the edit session: it reverts the field to the value
  // it had on focus and blurs, so the field's change-on-blur
  // commit writes back the reverted value, not the discarded
  // edit. A second Esc (focus now outside the field) closes the
  // panel as before. Focus values are tracked here, generically,
  // so every current/future text field in the panel is covered
  // without wiring each settings row.
  const TEXT_INPUT_TYPES = new Set([
    'text', 'search', 'url', 'email', 'password', 'number', 'tel', '',
  ]);
  const textFieldOf = (node: EventTarget | null): HTMLElement | null => {
    if (!(node instanceof HTMLElement) || !root?.contains(node)) return null;
    if (node instanceof HTMLTextAreaElement) return node;
    if (node instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(node.type)) {
      return node;
    }
    if (node.isContentEditable) return node;
    return null;
  };
  const fieldFocusValues = new WeakMap<HTMLElement, string>();
  document.addEventListener('focusin', (event) => {
    const field = textFieldOf(event.target);
    if (!field) return;
    fieldFocusValues.set(
      field,
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
        ? field.value
        : field.textContent || '',
    );
  });
  document.addEventListener('keydown', (event) => {
    if (!open || event.key !== 'Escape') return;
    // Esc during IME composition cancels the composition; it is
    // not a panel/field command.
    if (event.isComposing) return;
    const field =
      textFieldOf(event.target) ?? textFieldOf(document.activeElement);
    if (field) {
      event.preventDefault();
      event.stopPropagation();
      const focusValue = fieldFocusValues.get(field);
      if (focusValue !== undefined) {
        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
          if (field.value !== focusValue) {
            field.value = focusValue;
            // Let input-driven views (settings/records search
            // filtering) re-sync to the reverted text; fields
            // that commit on change get the reverted value on
            // the blur below.
            field.dispatchEvent(new Event('input', { bubbles: true }));
          }
        } else if ((field.textContent || '') !== focusValue) {
          field.textContent = focusValue;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      field.blur();
      return;
    }
    // Esc belongs to the tweet popup / lightbox when either is
    // open — unless focus is inside the panel itself, which sits
    // above the popup and closes first.
    const inPanel = event.target instanceof Node && root?.contains(event.target);
    if (!inPanel && document.querySelector('.omx-tweet-popup:not([hidden]), .omx-lightbox:not([hidden])')) return;
    togglePanel(false);
  });

  activeTab = loadTab();
  applyBadgePos();
  window.addEventListener('resize', () => applyBadgePos());
  setTheme();
  renderTabs();
  // Settings forms update in place; only the theme needs re-applying here.
  // Language switches reload the page from the settings view itself.
  onSettingsChange(() => { setTheme(); applyBadgePos(); });
  // X theme can flip without a settings change (its own display
  // settings / OS scheme): watch body/html attributes and the
  // colour-scheme media query so an auto panel tracks X live.
  let themeTimer: ReturnType<typeof setTimeout> | null = null;
  const queueTheme = () => {
    if (themeTimer) return;
    themeTimer = setTimeout(() => {
      themeTimer = null;
      setTheme();
    }, 120);
  };
  const themeObserver = new MutationObserver(queueTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  if (document.body) {
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  // X dark/light flips may only repaint main/aside backgrounds
  // (body stays transparent/white), leaving badge/panel in the
  // wrong theme. Watch the shell too; queueTheme throttles.
  for (const el of document.querySelectorAll('main, aside, header')) {
    themeObserver.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  try {
    window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', queueTheme);
  } catch {
    /* older engines: attribute watching still covers X flips */
  }
  // No initial renderBody(): the panel starts closed, and rendering
  // the records list up front built thousands of hidden nodes.
  installHealthCheck();
}
