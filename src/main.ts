import { getSettings, resetSettings, updateSettings } from './core/config';
import { installNetworkHooks } from './core/network';
import { installStyles, startEyeCare } from './core/styles';
import { isTypingTarget, onReady } from './core/utils';
import { startCustomJs } from './features/customJs';
import { startFiltering } from './features/filter';
import { startLayout } from './features/layout';
import { startAppearance } from './features/appearance';
import { startPostCapture } from './features/posts';
import { startReading } from './features/reading';
import { startXTweaks } from './features/x-tweaks';
import { mountOverlay, togglePanel, toast } from './ui/overlay';
import { startHotkeys, startInlineButtons, startLongPress } from './ui/inline';
import { startLightbox } from './ui/lightbox';
import { startTweetPopup } from './ui/tweetPopup';

const UPDATE_URL = 'https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js';

function compareVersions(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

// Menu item shows the running version; clicking it checks the update
// URL for a newer @version. Newer: open the update page so
// Tampermonkey offers the update. Same or check failed: toast, and on
// failure still open the update page so the user can update by hand.
function checkForUpdate(): void {
  const current = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0';
  if (typeof GM_xmlhttpRequest !== 'function') {
    window.open(UPDATE_URL, '_blank');
    return;
  }
  GM_xmlhttpRequest({
    method: 'GET',
    url: UPDATE_URL,
    timeout: 10000,
    onload: (res) => {
      const m = String(res.responseText || '').match(/@version\s+([0-9][0-9A-Za-z.+-]*)/);
      if (!m) {
        toast('检查更新失败，已打开更新页');
        window.open(UPDATE_URL, '_blank');
        return;
      }
      const latest = m[1];
      if (compareVersions(latest, current) > 0) {
        toast(`发现新版本 v${latest}，正在打开更新页…`);
        window.open(UPDATE_URL, '_blank');
      } else {
        toast(`已是最新版本 v${current}`);
      }
    },
    onerror: () => {
      toast('检查更新失败，已打开更新页');
      window.open(UPDATE_URL, '_blank');
    },
    ontimeout: () => {
      toast('检查更新超时，已打开更新页');
      window.open(UPDATE_URL, '_blank');
    },
  });
}

function registerMenus(): void {
  if (typeof GM_registerMenuCommand !== 'function') return;
  const version = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0';
  GM_registerMenuCommand(`版本 v${version} · 检查更新`, () => checkForUpdate());
  GM_registerMenuCommand('打开 / 关闭面板 (Alt+X)', () => togglePanel());
  GM_registerMenuCommand('切换主题', () => {
    const current = getSettings().theme;
    const next = current === 'auto' ? 'dark' : current === 'dark' ? 'light' : 'auto';
    updateSettings({ theme: next });
    toast(`主题：${next}`);
  });
  GM_registerMenuCommand('恢复默认设置', () => {
    if (window.confirm('确定恢复默认设置？')) {
      resetSettings();
      location.reload();
    }
  });
}

function bindHotkey(): void {
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'x') {
        if (isTypingTarget(event.target)) return;
        event.preventDefault();
        togglePanel();
      }
    },
    true,
  );
}

// Hook network and inject styles as early as possible so early GraphQL
// responses are not missed; the rest waits for <body>.
installStyles();
installNetworkHooks();

function start(): void {
  mountOverlay();
  startFiltering();
  startPostCapture();
  startLayout();
  startReading();
  startAppearance();
  startEyeCare();
  startCustomJs();
  startXTweaks();
  startInlineButtons();
  startHotkeys();
  startLongPress();
  startTweetPopup();
  startLightbox();
  registerMenus();
  bindHotkey();
}

onReady(start);
