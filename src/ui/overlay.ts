import { ROOT_ID, resolveTheme } from '../core/styles';
import { getSettings, onSettingsChange, patchSection } from '../core/config';
import { t } from '../core/i18n';
import { clamp } from '../core/utils';
import { renderPostsView } from './posts-view';
import { renderSettingsView } from './settings-view';

type Tab = 'posts' | 'settings' | 'about';

let root: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let body: HTMLElement | null = null;
let tabsEl: HTMLElement | null = null;
let activeTab: Tab = 'posts';
let open = false;

function setTheme(): void {
  if (!root) return;
  root.dataset.theme = resolveTheme(getSettings().theme);
}

function renderTabs(): void {
  if (!tabsEl) return;
  tabsEl.innerHTML = '';
  const items: Array<[Tab, string]> = [
    ['posts', t('tab.posts')],
    ['settings', t('tab.settings')],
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
      renderTabs();
      void renderBody();
    });
    tabsEl.appendChild(btn);
  }
}

async function renderBody(): Promise<void> {
  if (!body) return;
  body.innerHTML = '';
  if (activeTab === 'posts') {
    body.appendChild(await renderPostsView());
  } else if (activeTab === 'settings') {
    body.appendChild(renderSettingsView());
  } else {
    body.appendChild(renderAboutView());
  }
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
  return wrap;
}

export function toast(message: string, ms = 2200): void {
  const el = document.createElement('div');
  el.className = 'omx-toast';
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

function applyBadgePos(): void {
  if (!root) return;
  const b = getSettings().badge;
  root.style.left = `${b.left}px`;
  root.style.bottom = `${b.bottom}px`;
}

/** Open the panel on the side with more room, based on where the badge sits. */
function positionPanel(): void {
  if (!panel) return;
  const b = getSettings().badge;
  const badgeCenterX = b.left + 22;
  panel.dataset.side = badgeCenterX < window.innerWidth / 2 ? 'left' : 'right';
}

export function togglePanel(force?: boolean): void {
  if (!panel || !root) return;
  open = force ?? !open;
  panel.hidden = !open;
  if (open) {
    positionPanel();
    void renderBody();
  }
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

  // Drag to reposition; a plain click toggles the panel.
  let drag: { startX: number; startY: number; left: number; bottom: number; moved: boolean } | null = null;
  let suppressClick = false;
  badge.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const b = getSettings().badge;
    drag = { startX: event.clientX, startY: event.clientY, left: b.left, bottom: b.bottom, moved: false };
    try {
      badge.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    badge.classList.add('omx-dragging');
  });
  badge.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    drag.moved = true;
    const left = clamp(drag.left + dx, 4, window.innerWidth - 48);
    const bottom = clamp(drag.bottom - dy, 4, window.innerHeight - 48);
    if (root) {
      root.style.left = `${left}px`;
      root.style.bottom = `${bottom}px`;
    }
  });
  const endDrag = () => {
    if (!drag) return;
    badge.classList.remove('omx-dragging');
    if (drag.moved && root) {
      suppressClick = true;
      patchSection('badge', {
        left: Math.round(parseFloat(root.style.left)),
        bottom: Math.round(parseFloat(root.style.bottom)),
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
  document.body.appendChild(root);

  applyBadgePos();
  setTheme();
  renderTabs();
  // Settings forms update in place; only the theme needs re-applying here.
  // Language switches reload the page from the settings view itself.
  onSettingsChange(() => setTheme());
  void renderBody();
}
