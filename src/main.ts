import { getSettings, resetSettings, updateSettings } from './core/config';
import { checkForUpdate } from './core/update';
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

function registerMenus(): void {
  if (typeof GM_registerMenuCommand !== 'function') return;
  const version = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0';
  GM_registerMenuCommand(`版本 v${version} · 检查更新`, () => checkForUpdate(toast));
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
  // Lightbox first: its capture handler stopImmediatePropagation()s
  // media clicks so the popup handler never sees them.
  startLightbox();
  startTweetPopup();
  registerMenus();
  bindHotkey();
}

onReady(start);
