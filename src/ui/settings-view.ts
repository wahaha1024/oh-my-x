import {
  exportSettings,
  getSettings,
  importSettings,
  onSettingsChange,
  patchSection,
  resetSettings,
  saveSettings,
  updateSettings,
} from '../core/config';
import { t } from '../core/i18n';
import type { EyeCareMode, LayoutSettings } from '../core/types';
import { runCustomJs, type CustomJsResult } from '../features/customJs';
import { getNetworkHookStatus, onNetworkHookStatus } from '../core/network';
import { createLayoutEditor } from './layout-editor';

function applyPreset(name: 'reading' | 'minimal' | 'default'): void {
  if (name === 'default') {
    resetSettings();
    location.reload();
    return;
  }
  const cur = getSettings();
  if (name === 'reading') {
    saveSettings({
      ...cur,
      reading: { ...cur.reading, fontSize: 16, lineHeight: 1.75, fontFamily: 'system', contentWidth: 620, contentFollowCenter: false },
      layout: { ...cur.layout, enabled: true, hideSidebar: true, hideMetrics: true },
    });
  } else {
    saveSettings({
      ...cur,
      reading: { ...cur.reading, fontSize: 0, lineHeight: 1.6, fontFamily: 'system', contentWidth: 600, contentFollowCenter: false },
      layout: { ...cur.layout, enabled: true, hideSidebar: true, hideLeft: true, hideMetrics: true },
      filter: {
        ...cur.filter,
        ads: true,
        adultSpam: true,
        hideSuggestedContent: true,
        hideGrokTweets: true,
        hideForYouTimeline: true,
      },
    });
  }
  location.reload();
}

function section(title: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'omx-section';
  const h = document.createElement('div');
  h.className = 'omx-section-title';
  h.textContent = title;
  el.appendChild(h);
  return el;
}

function switchRow(
  label: string,
  checked: boolean,
  onChange: (value: boolean) => void,
  keywords?: string,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'omx-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'omx-row-label';
  labelEl.textContent = label;
  const sw = document.createElement('label');
  sw.className = 'omx-switch';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.setAttribute('aria-label', label);
  if (keywords) row.dataset.keywords = keywords;
  input.addEventListener('change', () => onChange(input.checked));
  const knob = document.createElement('span');
  sw.append(input, knob);
  row.append(labelEl, sw);
  return row;
}

export type RangeRow = HTMLElement & { syncValue: (v: number) => void };

function rangeRow(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  format: (v: number) => string,
  onChange: (value: number) => void,
): RangeRow {
  const row = document.createElement('div');
  row.className = 'omx-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'omx-row-label';
  labelEl.textContent = label;
  // Snap to the step grid: a stored value off-grid (contentWidth
  // 405 with min 420/step 10, lineHeight 1.69 with step 0.05) made
  // the slider position and its label disagree (420 vs 405px).
  const snap = (v: number): number => {
    const snapped = min + Math.round((v - min) / step) * step;
    const clamped = Math.min(max, Math.max(min, snapped));
    return Math.round(clamped * 1000) / 1000;
  };
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'omx-range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(snap(value));
  input.setAttribute('aria-label', label);
  const out = document.createElement('span');
  out.className = 'omx-range-value';
  out.textContent = format(snap(value));
  input.addEventListener('input', () => {
    out.textContent = format(Number(input.value));
  });
  input.addEventListener('change', () => onChange(Number(input.value)));
  // Lets the settings view refresh this slider when the same value
  // changes elsewhere (e.g. dragging the layout editor dividers):
  // without this the slider keeps showing its initial value.
  const rangeRowEl = row as unknown as RangeRow;
  rangeRowEl.syncValue = (v: number) => {
    if (document.activeElement !== input) input.value = String(snap(v));
    out.textContent = format(snap(v));
  };
  row.append(labelEl, input, out);
  return rangeRowEl;
}

function selectRow<T extends string>(
  label: string,
  value: T,
  options: Array<[T, string]>,
  onChange: (value: T) => void,
  keywords?: string,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'omx-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'omx-row-label';
  labelEl.textContent = label;
  const select = document.createElement('select');
  select.className = 'omx-select';
  select.style.width = 'auto';
  select.setAttribute('aria-label', label);
  if (keywords) row.dataset.keywords = keywords;
  for (const [key, text] of options) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = text;
    select.appendChild(opt);
  }
  select.value = value;
  select.addEventListener('change', () => onChange(select.value as T));
  row.append(labelEl, select);
  return row;
}

function textAreaRow(
  label: string,
  value: string,
  onChange: (value: string[]) => void,
  keywords?: string,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'omx-textarea-row';
  if (keywords) wrap.dataset.keywords = keywords;
  const labelEl = document.createElement('div');
  labelEl.className = 'omx-row-hint';
  labelEl.textContent = label;
  const area = document.createElement('textarea');
  area.className = 'omx-textarea';
  area.value = value;
  area.setAttribute('aria-label', label);
  area.addEventListener('change', () =>
    onChange(
      area.value
        .split('\n')
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  );
  wrap.append(labelEl, area);
  return wrap;
}

function rawTextAreaRow(
  label: string,
  value: string,
  onChange: (value: string) => void,
  keywords?: string,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'omx-textarea-row';
  if (keywords) wrap.dataset.keywords = keywords;
  const labelEl = document.createElement('div');
  labelEl.className = 'omx-row-hint';
  labelEl.textContent = label;
  const area = document.createElement('textarea');
  area.className = 'omx-textarea';
  area.value = value;
  area.setAttribute('aria-label', label);
  area.addEventListener('change', () => onChange(area.value));
  wrap.append(labelEl, area);
  return wrap;
}

function colorRow(label: string, value: string, onChange: (value: string) => void): HTMLElement {
  const row = document.createElement('div');
  row.className = 'omx-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'omx-row-label';
  labelEl.textContent = label;
  const input = document.createElement('input');
  input.type = 'color';
  input.value = value;
  input.setAttribute('aria-label', label);
  input.style.width = '40px';
  input.style.height = '26px';
  input.style.padding = '0';
  input.style.border = '1px solid var(--omx-line)';
  input.style.background = 'transparent';
  input.style.borderRadius = '4px';
  input.addEventListener('change', () => onChange(input.value));
  row.append(labelEl, input);
  return row;
}

// The Custom JS editor, shared by the settings section and the
// dedicated "Custom JS" tab. Both edit the same stored settings, so
// either one can drive debugging directly in the panel: type code (or
// a remote URL), hit Run, and the page updates without a script
// reinstall. onRun, when given, fires after a manual run (the tab
// uses it to show a run status line).
function buildCustomJsSection(onRun?: (res: CustomJsResult) => void): HTMLElement {
  const s = getSettings();
  const customJs = section(t('settings.section.customJs'));
  const customJsUrl = document.createElement('input');
  customJsUrl.type = 'url';
  customJsUrl.className = 'omx-input';
  customJsUrl.placeholder = 'https://raw.githubusercontent.com/…/custom.js';
  customJsUrl.setAttribute('aria-label', t('settings.customJs.url'));
  customJsUrl.value = s.customJs.url || '';
  customJsUrl.style.flex = '1';
  customJsUrl.style.minWidth = '0';
  customJsUrl.style.width = 'auto';
  customJsUrl.addEventListener('change', () => patchSection('customJs', { url: customJsUrl.value.trim() }));
  const customJsUrlRow = document.createElement('div');
  customJsUrlRow.className = 'omx-row';
  const customJsUrlLabel = document.createElement('span');
  customJsUrlLabel.className = 'omx-row-label';
  customJsUrlLabel.textContent = t('settings.customJs.url');
  customJsUrlRow.append(customJsUrlLabel, customJsUrl);
  const customJsCode = rawTextAreaRow(
    t('settings.customJs.code'),
    s.customJs.code || '',
    (v) => patchSection('customJs', { code: v }),
    '自定义 JS 代码 custom js code 脚本',
  );
  const customJsRun = document.createElement('button');
  customJsRun.type = 'button';
  customJsRun.className = 'omx-btn';
  customJsRun.textContent = t('settings.customJs.run');
  customJsRun.addEventListener('click', () => {
    // The code box only persists on blur ("change"), so read the live
    // values here before running.
    patchSection('customJs', {
      url: customJsUrl.value.trim(),
      code: customJsCode.querySelector('textarea')?.value || '',
    });
    void runCustomJs(true).then((res) => {
      if (onRun) onRun(res || { ok: false, error: '' });
    });
  });
  customJsRun.style.marginTop = '6px';
  const customJsHint = document.createElement('div');
  customJsHint.className = 'omx-row-hint';
  customJsHint.textContent = t('settings.customJs.hint');
  customJs.append(
    switchRow(t('settings.customJs.enabled'), s.customJs.enabled === true, (v) =>
      patchSection('customJs', { enabled: v }),
    ),
    customJsUrlRow,
    customJsCode,
    customJsRun,
    customJsHint,
  );
  return customJs;
}

export function renderCustomJsView(): HTMLElement {
  const wrap = document.createElement('div');
  const status = document.createElement('div');
  status.className = 'omx-row-hint';
  status.textContent = '';
  const sec = buildCustomJsSection((res) => {
    status.textContent = res.ok
      ? `${t('settings.customJs.ran')} ${new Date().toLocaleTimeString()}`
      : `${t('settings.customJs.failed')}: ${res.error || ''}`;
  });
  const area = sec.querySelector('textarea');
  if (area) area.style.minHeight = '220px';
  wrap.append(sec, status);
  return wrap;
}

export function renderSettingsView(): HTMLElement {
  const s = getSettings();
  const wrap = document.createElement('div');
  // Every long-lived subscription this view registers (settings
  // listeners, the hook-status interval, the layout editor's
  // document capture) is collected here and released by
  // omxDispose, which the overlay calls when the panel body is
  // unmounted (close / tab switch). Without it each panel open
  // left listeners retaining the whole detached settings DOM
  // until some later settings change happened to self-unbind.
  const cleanups: Array<() => void> = [];

  const btn = (label: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'omx-btn';
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  };

  // —— 顶部工具条：搜索 + 预设 + 导入导出 ——
  const tools = document.createElement('div');
  tools.className = 'omx-section omx-tools';

  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'omx-input';
  search.placeholder = t('settings.search');
  search.setAttribute('aria-label', t('settings.search'));
  search.style.marginBottom = '8px';
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    wrap.querySelectorAll<HTMLElement>('.omx-section').forEach((sec) => {
      if (sec === tools) return;
      let any = false;
      sec.querySelectorAll<HTMLElement>('.omx-row, .omx-textarea-row, .omx-layout-editor').forEach((row) => {
        const aria = [...row.querySelectorAll('[aria-label]')]
          .map((el) => el.getAttribute('aria-label') || '')
          .join(' ');
        const haystack = `${row.textContent || ''} ${row.dataset.keywords || ''} ${aria}`.toLowerCase();
        const match = !q || haystack.includes(q);
        row.style.display = match ? '' : 'none';
        if (match) any = true;
      });
      const title = sec.querySelector('.omx-section-title')?.textContent?.toLowerCase() || '';
      if (q && title.includes(q)) {
        sec.querySelectorAll<HTMLElement>('.omx-row, .omx-textarea-row, .omx-layout-editor').forEach((row) => {
          row.style.display = '';
        });
        any = true;
      }
      sec.style.display = any ? '' : 'none';
    });
  });

  const presetRow = document.createElement('div');
  presetRow.className = 'omx-toolbar';
  presetRow.append(
    btn(t('settings.preset.reading'), () => applyPreset('reading')),
    btn(t('settings.preset.minimal'), () => applyPreset('minimal')),
    btn(t('settings.preset.default'), () => applyPreset('default')),
  );

  const ioRow = document.createElement('div');
  ioRow.className = 'omx-toolbar';
  ioRow.append(
    btn(t('settings.io.export'), () => {
      const blob = new Blob([exportSettings()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `oh-my-x-settings-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    }),
    btn(t('settings.io.import'), () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json';
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          importSettings(await file.text());
          location.reload();
        } catch {
          window.alert(t('settings.io.failed'));
        }
      });
      input.click();
    }),
  );

  tools.append(search, presetRow, ioRow);

  // Reading text-width row: disabled while "follow center" is on,
  // because its effective value is the center width (see applyReading).
  // While following the centre column the effective text width is
  // the centre column's px width, not the stored independent px
  // value; show the effective number so label and page agree.
  const effectiveContentWidth = (): number => {
    const cur = getSettings();
    if (cur.reading.contentFollowCenter !== false && cur.layout.enabled) {
      const centerPct = Math.max(0, 100 - cur.layout.leftPct - cur.layout.rightPct);
      return Math.round((window.innerWidth * centerPct) / 100);
    }
    return cur.reading.contentWidth;
  };
  const readingContentRow = rangeRow(t('settings.reading.contentWidth'), effectiveContentWidth(), 420, 1600, 10, (v) => `${Math.round(v)}px`, (v) => patchSection('reading', { contentWidth: v }));
  const readingContentSlider = readingContentRow.querySelector<HTMLInputElement>("input[type='range']");
  if (readingContentSlider) readingContentSlider.disabled = s.reading.contentFollowCenter !== false;
  const reading = section(t('settings.section.reading'));
  reading.append(
    rangeRow(t('settings.reading.fontSize'), s.reading.fontSize, 0, 22, 1, (v) => v === 0 ? '跟随 X' : `${Math.max(10, v)}px`, (v) => patchSection('reading', { fontSize: v === 0 ? 0 : Math.max(10, v) })),
    rangeRow(t('settings.reading.lineHeight'), s.reading.lineHeight, 1.3, 2.2, 0.05, (v) => v.toFixed(2), (v) => patchSection('reading', { lineHeight: v })),
    selectRow<'system' | 'pingfang' | 'yahei' | 'noto' | 'serif'>(t('settings.reading.fontFamily'), s.reading.fontFamily, [
      ['system', t('settings.reading.font.system')],
      ['pingfang', 'PingFang SC'],
      ['yahei', 'Microsoft YaHei'],
      ['noto', 'Noto Sans SC'],
      ['serif', t('settings.reading.font.serif')],
    ], (v) => patchSection('reading', { fontFamily: v })),
    readingContentRow,
    switchRow(t('settings.reading.contentFollow'), s.reading.contentFollowCenter !== false, (v) => {
      // Turning follow on needs no reading.contentWidth sync: when
      // follow is on, applyReading takes the text width from the
      // layout's centre percentage (var(--omx-center-width)), and
      // reading.contentWidth is only the independent px width used
      // when follow is off.
      patchSection('reading', v ? { contentFollowCenter: true } : { contentFollowCenter: false });
      if (readingContentSlider) readingContentSlider.disabled = v;
    }),
    selectRow<'follow' | 'paper' | 'oled'>(t('settings.reading.theme'), s.reading.theme, [
      ['follow', t('settings.reading.theme.follow')],
      ['paper', t('settings.reading.theme.paper')],
      ['oled', t('settings.reading.theme.oled')],
    ], (v) => patchSection('reading', { theme: v })),
    switchRow(t('settings.reading.focus'), s.reading.focusMode, (v) => patchSection('reading', { focusMode: v })),
  );

  const eyeCare = section(t('settings.section.eyeCare'));
  const eyeOpacityRow = rangeRow(
    t('settings.eyeCare.opacity'),
    s.eyeCare.opacities?.[s.eyeCare.mode] ?? 0.3,
    0,
    0.8,
    0.05,
    (v) => `${Math.round(v * 100)}%`,
    (v) => {
      const cur = getSettings().eyeCare;
      patchSection('eyeCare', { opacities: { ...cur.opacities, [cur.mode]: v } });
    },
  );
  const offEye = onSettingsChange((settings) => {
    if (!eyeOpacityRow.isConnected) {
      offEye();
      return;
    }
    eyeOpacityRow.syncValue(settings.eyeCare.opacities?.[settings.eyeCare.mode] ?? 0.3);
  });
  cleanups.push(offEye);
  const eyeHint = document.createElement('div');
  eyeHint.className = 'omx-row-hint';
  eyeHint.textContent = t('settings.eyeCare.hint');
  eyeCare.append(
    switchRow(t('settings.eyeCare.enabled'), s.eyeCare.enabled === true, (v) => patchSection('eyeCare', { enabled: v })),
    selectRow<EyeCareMode>(t('settings.eyeCare.mode'), s.eyeCare.mode, [
      ['green', t('settings.eyeCare.mode.green')],
      ['yellow', t('settings.eyeCare.mode.yellow')],
      ['dark', t('settings.eyeCare.mode.dark')],
    ], (v) => patchSection('eyeCare', { mode: v })),
    eyeOpacityRow,
    eyeHint,
  );

  const appearance = section(t('settings.section.appearance'));
  appearance.append(
    selectRow<'comfortable' | 'compact'>(t('settings.appearance.density'), s.appearance.density, [
      ['comfortable', t('settings.appearance.density.comfortable')],
      ['compact', t('settings.appearance.density.compact')],
    ], (v) => patchSection('appearance', { density: v })),
    switchRow(t('settings.appearance.borders'), s.appearance.borders, (v) => patchSection('appearance', { borders: v })),
    rangeRow(t('settings.appearance.radius'), s.appearance.radius, 0, 24, 1, (v) => `${v}px`, (v) => patchSection('appearance', { radius: v })),
    selectRow<'circle' | 'rounded'>(t('settings.appearance.avatar'), s.appearance.avatar, [
      ['circle', t('settings.appearance.avatar.circle')],
      ['rounded', t('settings.appearance.avatar.rounded')],
    ], (v) => patchSection('appearance', { avatar: v })),
    colorRow(t('settings.appearance.accent'), s.appearance.accent, (v) => patchSection('appearance', { accent: v })),
    rawTextAreaRow(
      t('settings.appearance.customCss'),
      s.appearance.customCss,
      (v) => patchSection('appearance', { customCss: v }),
      '自定义 CSS custom css 样式 style',
    ),
  );

  const general = section(t('settings.section.general'));
  general.append(
    switchRow(t('settings.enabled'), s.enabled, (v) => updateSettings({ enabled: v })),
    selectRow<'auto' | 'dark' | 'light'>(t('settings.theme'), s.theme, [
      ['auto', t('settings.theme.auto')],
      ['dark', t('settings.theme.dark')],
      ['light', t('settings.theme.light')],
    ], (v) => updateSettings({ theme: v })),
    selectRow<'zh-CN' | 'en'>(t('settings.language'), s.language, [
      ['zh-CN', '简体中文'],
      ['en', 'English'],
    ], (v) => {
      updateSettings({ language: v });
      location.reload();
    }),
    switchRow(t('settings.hotkeys'), s.hotkeys, (v) => updateSettings({ hotkeys: v })),
  );

  const filter = section(t('settings.section.filter'));
  filter.append(
    switchRow(t('settings.filter.ads'), s.filter.ads, (v) => patchSection('filter', { ads: v }), '隐藏 广告 推广 hide ads promoted'),
    switchRow(t('settings.filter.adultSpam'), s.filter.adultSpam, (v) => patchSection('filter', { adultSpam: v }), '隐藏 成人 黄推 过滤 hide adult spam'),
    switchRow(t('settings.filter.forYou'), s.filter.hideForYouTimeline, (v) => patchSection('filter', { hideForYouTimeline: v })),
    switchRow(t('settings.filter.grok'), s.filter.hideGrokTweets, (v) => patchSection('filter', { hideGrokTweets: v })),
    switchRow(t('settings.filter.suggested'), s.filter.hideSuggestedContent, (v) => patchSection('filter', { hideSuggestedContent: v }), '隐藏 推荐 hide suggested'),
    selectRow<'conservative' | 'standard' | 'aggressive'>(t('settings.filter.level'), s.filter.adultSpamLevel, [
      ['conservative', t('settings.filter.level.conservative')],
      ['standard', t('settings.filter.level.standard')],
      ['aggressive', t('settings.filter.level.aggressive')],
    ], (v) => patchSection('filter', { adultSpamLevel: v })),
    textAreaRow(t('settings.filter.whitelist'), s.filter.whitelist.join('\n'), (v) => patchSection('filter', { whitelist: v }), '白名单 whitelist 账号'),
    textAreaRow(
      t('settings.filter.blockWords'),
      s.filter.customBlockWords.join('\n'),
      (v) => patchSection('filter', { customBlockWords: v }),
      '屏蔽词 关键词 黑名单 block words blocked keywords',
    ),
    textAreaRow(t('settings.filter.excludeWords'), s.filter.excludeWords.join('\n'), (v) => patchSection('filter', { excludeWords: v }), '排除词 exclude words'),
    selectRow<'show' | 'hide'>(
      t('settings.filter.retweets'),
      s.filter.retweets,
      [
        ['show', t('settings.mode.show')],
        ['hide', t('settings.mode.hide')],
      ],
      (v) => patchSection('filter', { retweets: v }),
      '隐藏 转推 转帖 hide retweets',
    ),
    selectRow<'show' | 'dim' | 'hide'>(
      t('settings.filter.quotes'),
      s.filter.quoteTweets,
      [
        ['show', t('settings.mode.show')],
        ['dim', t('settings.mode.dim')],
        ['hide', t('settings.mode.hide')],
      ],
      (v) => patchSection('filter', { quoteTweets: v }),
      '隐藏 弱化 引用 hide dim quote',
    ),
    textAreaRow(t('settings.filter.highlight'), s.filter.highlightWords.join('\n'), (v) => patchSection('filter', { highlightWords: v }), '高亮词 highlight words'),
    selectRow<'0' | '5' | '20' | '100'>(t('settings.filter.minEngagement'), String(s.filter.minEngagement) as '0' | '5' | '20' | '100', [
      ['0', t('settings.mode.off')],
      ['5', '5+'],
      ['20', '20+'],
      ['100', '100+'],
    ], (v) => patchSection('filter', { minEngagement: Number(v) })),
  );

  // Network hook status (v0.9.32): success/failure is explicit,
  // never a silent dead GraphQL path.
  const hookRow = document.createElement('div');
  hookRow.className = 'omx-row';
  const hookLabel = document.createElement('span');
  hookLabel.className = 'omx-row-label';
  hookLabel.textContent = t('settings.hook.label');
  const hookValue = document.createElement('span');
  hookValue.className = 'omx-hook-status';
  const renderHookStatus = (): void => {
    const { status, payloads } = getNetworkHookStatus();
    hookValue.textContent =
      status === 'ok'
        ? t('settings.hook.ok', { n: payloads })
        : status === 'failed'
          ? t('settings.hook.failed')
          : t('settings.hook.pending');
    hookValue.dataset.state = status;
  };
  renderHookStatus();
  const offHook = onNetworkHookStatus(renderHookStatus);
  // Settings view is rebuilt on open; drop the listener when the
  // row leaves the document so listeners don't accumulate.
  const hookCleanup = window.setInterval(() => {
    if (!hookRow.isConnected) {
      offHook();
      window.clearInterval(hookCleanup);
    }
  }, 5000);
  cleanups.push(() => {
    offHook();
    window.clearInterval(hookCleanup);
  });
  hookRow.append(hookLabel, hookValue);
  filter.append(hookRow);

  const download = section(t('settings.section.download'));
  download.append(
    switchRow(t('settings.download.enabled'), s.download.enabled, (v) => patchSection('download', { enabled: v })),
    switchRow(t('settings.download.images'), s.download.images, (v) => patchSection('download', { images: v })),
    switchRow(t('settings.download.videos'), s.download.videos, (v) => patchSection('download', { videos: v })),
    switchRow(t('settings.download.gifs'), s.download.gifs, (v) => patchSection('download', { gifs: v })),
    switchRow(t('settings.download.longPress'), s.download.longPressSelect, (v) => patchSection('download', { longPressSelect: v })),
    switchRow(t('settings.download.lightbox'), s.download.lightbox, (v) => patchSection('download', { lightbox: v })),
    switchRow(t('settings.download.silent'), s.download.silent, (v) => patchSection('download', { silent: v })),
  );

  const popup = section(t('settings.section.popup'));
  popup.append(
    switchRow(t('settings.popup.enabled'), s.popup?.enabled !== false, (v) => patchSection('popup', { enabled: v })),
    switchRow(t('settings.popup.autoExpand'), s.popup?.autoExpandShowMore === true, (v) => patchSection('popup', { autoExpandShowMore: v })),
  );

  const screenshot = section(t('settings.section.screenshot'));
  screenshot.append(
    switchRow(t('settings.screenshot.enabled'), s.screenshot.enabled, (v) => patchSection('screenshot', { enabled: v })),
    selectRow<'png' | 'jpeg'>(t('settings.screenshot.format'), s.screenshot.format, [
      ['png', 'PNG'],
      ['jpeg', 'JPEG'],
    ], (v) => patchSection('screenshot', { format: v })),
    rangeRow(t('settings.screenshot.scale'), s.screenshot.scale, 1, 3, 0.5, (v) => `${v}×`, (v) => patchSection('screenshot', { scale: v })),
  );

  const posts = section(t('settings.section.posts'));
  posts.append(
    switchRow(t('settings.posts.enabled'), s.posts.enabled, (v) => patchSection('posts', { enabled: v })),
    switchRow(t('settings.posts.detail'), s.posts.recordDetailPage, (v) => patchSection('posts', { recordDetailPage: v })),
    rangeRow(t('settings.posts.max'), s.posts.maxRecords, 500, 20000, 500, (v) => String(v), (v) => patchSection('posts', { maxRecords: v })),
    rangeRow(t('settings.posts.cleanDays'), s.posts.autoCleanDays, 0, 90, 1, (v) => String(v), (v) => patchSection('posts', { autoCleanDays: v })),
  );

  const layout = section(t('settings.section.layout'));
  const gapRow = rangeRow(t('settings.layout.gap'), s.layout.rightGap, 0, 400, 8, (v) => `${v}px`, (v) =>
    patchSection('layout', { rightGap: v }),
  );
  gapRow.style.display = s.layout.hideSidebar ? '' : 'none';
  const editor = createLayoutEditor((l) => {
    gapRow.style.display = l.hideSidebar ? '' : 'none';
  });
  cleanups.push(
    () => (editor as HTMLElement & { omxDispose?: () => void }).omxDispose?.(),
  );
  // Keep the three width sliders in sync when the same values change
  // elsewhere (layout editor drag / typed numbers / reset): the rows
  // are built once, so without this they keep showing their initial
  // values until the panel is reopened.
  // Column widths are viewport percentages that always sum to 100.
  // Changing one slider scales the other two proportionally so the
  // total stays 100; if the other two sum to 0, the remainder splits
  // evenly between them.
  function setPct(key: 'leftPct' | 'centerPct' | 'rightPct', v: number, extra?: Partial<LayoutSettings>): void {
    const s = getSettings().layout;
    const clamped = Math.min(100, Math.max(0, Math.round(v)));
    const keys = ['leftPct', 'centerPct', 'rightPct'] as const;
    const others = keys.filter((k) => k !== key);
    const otherSum = s[others[0]] + s[others[1]];
    const rest = 100 - clamped;
    let a: number;
    let b: number;
    if (otherSum <= 0) {
      a = Math.round(rest / 2);
      b = rest - a;
    } else {
      a = Math.round((s[others[0]] / otherSum) * rest);
      b = rest - a;
    }
    const patch: Partial<LayoutSettings> = {};
    patch[key] = clamped;
    patch[others[0]] = a;
    patch[others[1]] = b;
    patchSection('layout', { ...patch, ...extra });
  }
  const leftRow = rangeRow(t('settings.layout.left'), s.layout.leftPct, 0, 100, 1, (v) => `${v}%`, (v) => setPct('leftPct', v));
  const centerFillInitial = s.layout.centerFill !== false && !s.layout.fullWidth && !s.layout.hideSidebar;
  const centerRow = rangeRow(
    t('settings.layout.center'),
    centerFillInitial ? Math.max(0, 100 - s.layout.leftPct - s.layout.rightPct) : s.layout.centerPct,
    0,
    100,
    1,
    (v) => `${v}%`,
    (v) => {
      // Choosing an explicit center width turns center fill off, or the
      // slider would move without any visible effect.
      setPct('centerPct', v, { centerFill: false });
    },
  );
  const rightRow = rangeRow(t('settings.layout.right'), s.layout.rightPct, 0, 100, 1, (v) => `${v}%`, (v) => setPct('rightPct', v));
  // Image scale: a slider plus a typeable percentage, so an exact
  // ratio (e.g. 45%) can be entered instead of only dragging the
  // slider. Both controls share the 10%-160% range.
  const imageRow = rangeRow(t('settings.layout.image'), s.layout.imageScale, 0.1, 1.6, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => patchSection('layout', { imageScale: v }));
  const imageNum = document.createElement('input');
  imageNum.type = 'number';
  imageNum.className = 'omx-number';
  imageNum.min = '10';
  imageNum.max = '160';
  imageNum.step = '5';
  imageNum.value = String(Math.round(s.layout.imageScale * 100));
  imageNum.setAttribute('aria-label', t('settings.layout.image'));
  imageNum.addEventListener('change', () => {
    let pct = Math.round(Number(imageNum.value));
    if (!Number.isFinite(pct)) pct = Math.round(getSettings().layout.imageScale * 100);
    pct = Math.min(160, Math.max(10, pct));
    imageNum.value = String(pct);
    patchSection('layout', { imageScale: pct / 100 });
    imageRow.syncValue(pct / 100);
  });
  const imageSlider = imageRow.querySelector<HTMLInputElement>('input[type="range"]');
  imageSlider?.addEventListener('input', () => {
    imageNum.value = String(Math.round(Number(imageSlider.value) * 100));
  });
  // Keep the number box in sync when the value changes elsewhere.
  const imageRowSync = imageRow.syncValue;
  imageRow.syncValue = (v: number) => {
    imageRowSync(v);
    if (document.activeElement !== imageNum) imageNum.value = String(Math.round(v * 100));
  };
  imageRow.append(imageNum);
  // Max image height: a slider plus a typeable number (vh), so a tall
  // photo is capped at a share of the viewport instead of stretching
  // the page. Short photos are untouched (max-height only binds when
  // taller). Both controls share the 30-100vh range.
  const maxHeightRow = rangeRow(t('settings.layout.imageMaxHeight'), s.layout.imageMaxHeight, 30, 100, 5, (v) => `${v}vh`, (v) => patchSection('layout', { imageMaxHeight: v }));
  const maxHeightNum = document.createElement('input');
  maxHeightNum.type = 'number';
  maxHeightNum.className = 'omx-number';
  maxHeightNum.min = '30';
  maxHeightNum.max = '100';
  maxHeightNum.step = '5';
  maxHeightNum.value = String(s.layout.imageMaxHeight);
  maxHeightNum.setAttribute('aria-label', t('settings.layout.imageMaxHeight'));
  maxHeightNum.addEventListener('change', () => {
    let vh = Math.round(Number(maxHeightNum.value));
    if (!Number.isFinite(vh)) vh = getSettings().layout.imageMaxHeight;
    vh = Math.min(100, Math.max(30, vh));
    maxHeightNum.value = String(vh);
    patchSection('layout', { imageMaxHeight: vh });
    maxHeightRow.syncValue(vh);
  });
  const maxHeightSlider = maxHeightRow.querySelector<HTMLInputElement>('input[type="range"]');
  maxHeightSlider?.addEventListener('input', () => {
    maxHeightNum.value = String(Math.round(Number(maxHeightSlider.value)));
  });
  // Keep the number box in sync when the value changes elsewhere.
  const maxHeightRowSync = maxHeightRow.syncValue;
  maxHeightRow.syncValue = (v: number) => {
    maxHeightRowSync(v);
    if (document.activeElement !== maxHeightNum) maxHeightNum.value = String(Math.round(v));
  };
  maxHeightRow.append(maxHeightNum);
  const offLayout = onSettingsChange((settings) => {
    if (!leftRow.isConnected) {
      offLayout();
      return;
    }
    leftRow.syncValue(settings.layout.leftPct);
    // While center fill is on, the slider shows the width the middle
    // column actually takes (100% minus both side columns).
    const fillOn = settings.layout.centerFill !== false && !settings.layout.fullWidth && !settings.layout.hideSidebar;
    centerRow.syncValue(fillOn ? Math.max(0, 100 - settings.layout.leftPct - settings.layout.rightPct) : settings.layout.centerPct);
    rightRow.syncValue(settings.layout.rightPct);
    imageRow.syncValue(settings.layout.imageScale);
    maxHeightRow.syncValue(settings.layout.imageMaxHeight);
    readingContentRow.syncValue(effectiveContentWidth());
  });
  cleanups.push(offLayout);
  layout.append(
    switchRow(t('settings.layout.enabled'), s.layout.enabled, (v) => patchSection('layout', { enabled: v })),
    editor,
    switchRow(t('settings.layout.fullWidth'), s.layout.fullWidth === true, (v) => patchSection('layout', { fullWidth: v })),
    switchRow(t('settings.layout.centerFill'), s.layout.centerFill !== false, (v) => patchSection('layout', { centerFill: v })),
    switchRow(t('settings.layout.hideLeft'), s.layout.hideLeft, (v) => patchSection('layout', { hideLeft: v }), '隐藏 左侧栏 导航 hide left'),
    switchRow(
      t('settings.layout.hideSidebar'),
      s.layout.hideSidebar,
      (v) => {
        patchSection('layout', { hideSidebar: v });
        gapRow.style.display = v ? '' : 'none';
      },
      '隐藏 右侧栏 hide right sidebar',
    ),
    selectRow<'left' | 'center'>(t('settings.layout.align'), s.layout.align, [
      ['left', t('settings.layout.align.left')],
      ['center', t('settings.layout.align.center')],
    ], (v) => patchSection('layout', { align: v })),
    leftRow,
    centerRow,
    rightRow,
    imageRow,
    maxHeightRow,
    switchRow(t('settings.layout.fullMedia'), s.layout.fullWidthMedia, (v) => patchSection('layout', { fullWidthMedia: v })),
    selectRow<'default' | 'comfortable' | 'compact'>(t('settings.layout.navDensity'), s.layout.navDensity, [
      ['default', t('settings.layout.navDensity.default')],
      ['comfortable', t('settings.layout.navDensity.comfortable')],
      ['compact', t('settings.layout.navDensity.compact')],
    ], (v) => patchSection('layout', { navDensity: v })),
    switchRow(t('settings.layout.metrics'), s.layout.hideMetrics, (v) => patchSection('layout', { hideMetrics: v }), '隐藏 数字 互动 hide metrics counts'),
    gapRow,
  );

  const customJs = buildCustomJsSection();
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'omx-btn';
  reset.dataset.variant = 'danger';
  reset.textContent = t('settings.reset');
  reset.style.marginTop = '6px';
  reset.addEventListener('click', () => {
    if (!window.confirm(t('settings.reset'))) return;
    resetSettings();
    location.reload();
  });

  wrap.append(tools, general, reading, eyeCare, appearance, filter, download, popup, screenshot, posts, layout, customJs, reset);
  let disposed = false;
  (wrap as HTMLElement & { omxDispose?: () => void }).omxDispose = () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        /* one bad cleanup must not block the rest */
      }
    }
  };
  return wrap;
}
