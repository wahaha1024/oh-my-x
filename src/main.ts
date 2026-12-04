import { getSettings, resetSettings, updateSettings } from './core/config';
import { installNetworkHooks } from './core/network';
import { installStyles } from './core/styles';
import { isTypingTarget, onReady } from './core/utils';
import { startFiltering } from './features/filter';
import { startLayout } from './features/layout';
import { startAppearance } from './features/appearance';
import { startPostCapture } from './features/posts';
import { startReading } from './features/reading';
import { startXTweaks } from './features/x-tweaks';
import { mountOverlay, togglePanel, toast } from './ui/overlay';
import { startHotkeys, startInlineButtons, startLongPress } from './ui/inline';
import { startLightbox } from './ui/lightbox';

function registerMenus(): void {
  if (typeof GM_registerMenuCommand !== 'function') return;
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
  startXTweaks();
  startInlineButtons();
  startHotkeys();
  startLongPress();
  startLightbox();
  registerMenus();
  bindHotkey();
}

onReady(start);
