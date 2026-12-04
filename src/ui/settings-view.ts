import {
  exportSettings,
  getSettings,
  importSettings,
  patchSection,
  resetSettings,
  saveSettings,
  updateSettings,
} from '../core/config';
import { t } from '../core/i18n';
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
      reading: { ...cur.reading, fontSize: 16, lineHeight: 1.75, fontFamily: 'system', contentWidth: 620 },
      layout: { ...cur.layout, enabled: true, hideSidebar: true, hideMetrics: true },
    });
  } else {
    saveSettings({
      ...cur,
      reading: { ...cur.reading, fontSize: 15, lineHeight: 1.6, fontFamily: 'system', contentWidth: 600 },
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

function switchRow(label: string, checked: boolean, onChange: (value: boolean) => void): HTMLElement {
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
  input.addEventListener('change', () => onChange(input.checked));
  const knob = document.createElement('span');
  sw.append(input, knob);
  row.append(labelEl, sw);
  return row;
}

function rangeRow(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  format: (v: number) => string,
  onChange: (value: number) => void,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'omx-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'omx-row-label';
  labelEl.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'omx-range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const out = document.createElement('span');
  out.className = 'omx-range-value';
  out.textContent = format(value);
  input.addEventListener('input', () => {
    out.textContent = format(Number(input.value));
  });
  input.addEventListener('change', () => onChange(Number(input.value)));
  row.append(labelEl, input, out);
  return row;
}

function selectRow<T extends string>(
  label: string,
  value: T,
  options: Array<[T, string]>,
  onChange: (value: T) => void,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'omx-row';
  const labelEl = document.createElement('span');
  labelEl.className = 'omx-row-label';
  labelEl.textContent = label;
  const select = document.createElement('select');
  select.className = 'omx-select';
  select.style.width = 'auto';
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

function textAreaRow(label: string, value: string, onChange: (value: string[]) => void): HTMLElement {
  const wrap = document.createElement('div');
  const labelEl = document.createElement('div');
  labelEl.className = 'omx-row-hint';
  labelEl.textContent = label;
  const area = document.createElement('textarea');
  area.className = 'omx-textarea';
  area.value = value;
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

function rawTextAreaRow(label: string, value: string, onChange: (value: string) => void): HTMLElement {
  const wrap = document.createElement('div');
  const labelEl = document.createElement('div');
  labelEl.className = 'omx-row-hint';
  labelEl.textContent = label;
  const area = document.createElement('textarea');
  area.className = 'omx-textarea';
  area.value = value;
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

export function renderSettingsView(): HTMLElement {
  const s = getSettings();
  const wrap = document.createElement('div');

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
  search.style.marginBottom = '8px';
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    wrap.querySelectorAll<HTMLElement>('.omx-section').forEach((sec) => {
      if (sec === tools) return;
      let any = false;
      sec.querySelectorAll<HTMLElement>('.omx-row, .omx-textarea, .omx-layout-editor').forEach((row) => {
        const match = !q || (row.textContent || '').toLowerCase().includes(q);
        row.style.display = match ? '' : 'none';
        if (match) any = true;
      });
      const title = sec.querySelector('.omx-section-title')?.textContent?.toLowerCase() || '';
      if (q && title.includes(q)) {
        sec.querySelectorAll<HTMLElement>('.omx-row, .omx-textarea, .omx-layout-editor').forEach((row) => {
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

  const reading = section(t('settings.section.reading'));
  reading.append(
    rangeRow(t('settings.reading.fontSize'), s.reading.fontSize, 13, 22, 1, (v) => `${v}px`, (v) => patchSection('reading', { fontSize: v })),
    rangeRow(t('settings.reading.lineHeight'), s.reading.lineHeight, 1.3, 2.2, 0.05, (v) => v.toFixed(2), (v) => patchSection('reading', { lineHeight: v })),
    selectRow<'system' | 'pingfang' | 'yahei' | 'noto' | 'serif'>(t('settings.reading.fontFamily'), s.reading.fontFamily, [
      ['system', t('settings.reading.font.system')],
      ['pingfang', 'PingFang SC'],
      ['yahei', 'Microsoft YaHei'],
      ['noto', 'Noto Sans SC'],
      ['serif', t('settings.reading.font.serif')],
    ], (v) => patchSection('reading', { fontFamily: v })),
    rangeRow(t('settings.reading.contentWidth'), s.reading.contentWidth, 420, 900, 10, (v) => `${v}px`, (v) => patchSection('reading', { contentWidth: v })),
    selectRow<'follow' | 'paper' | 'oled'>(t('settings.reading.theme'), s.reading.theme, [
      ['follow', t('settings.reading.theme.follow')],
      ['paper', t('settings.reading.theme.paper')],
      ['oled', t('settings.reading.theme.oled')],
    ], (v) => patchSection('reading', { theme: v })),
    switchRow(t('settings.reading.focus'), s.reading.focusMode, (v) => patchSection('reading', { focusMode: v })),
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
    rawTextAreaRow(t('settings.appearance.customCss'), s.appearance.customCss, (v) => patchSection('appearance', { customCss: v })),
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
    switchRow(t('settings.filter.ads'), s.filter.ads, (v) => patchSection('filter', { ads: v })),
    switchRow(t('settings.filter.adultSpam'), s.filter.adultSpam, (v) => patchSection('filter', { adultSpam: v })),
    switchRow(t('settings.filter.forYou'), s.filter.hideForYouTimeline, (v) => patchSection('filter', { hideForYouTimeline: v })),
    switchRow(t('settings.filter.grok'), s.filter.hideGrokTweets, (v) => patchSection('filter', { hideGrokTweets: v })),
    switchRow(t('settings.filter.suggested'), s.filter.hideSuggestedContent, (v) => patchSection('filter', { hideSuggestedContent: v })),
    selectRow<'conservative' | 'standard' | 'aggressive'>(t('settings.filter.level'), s.filter.adultSpamLevel, [
      ['conservative', t('settings.filter.level.conservative')],
      ['standard', t('settings.filter.level.standard')],
      ['aggressive', t('settings.filter.level.aggressive')],
    ], (v) => patchSection('filter', { adultSpamLevel: v })),
    textAreaRow(t('settings.filter.whitelist'), s.filter.whitelist.join('\n'), (v) => patchSection('filter', { whitelist: v })),
    textAreaRow(t('settings.filter.blockWords'), s.filter.customBlockWords.join('\n'), (v) => patchSection('filter', { customBlockWords: v })),
    textAreaRow(t('settings.filter.excludeWords'), s.filter.excludeWords.join('\n'), (v) => patchSection('filter', { excludeWords: v })),
    selectRow<'show' | 'hide'>(t('settings.filter.retweets'), s.filter.retweets, [
      ['show', t('settings.mode.show')],
      ['hide', t('settings.mode.hide')],
    ], (v) => patchSection('filter', { retweets: v })),
    selectRow<'show' | 'hide'>(t('settings.filter.quotes'), s.filter.quoteTweets, [
      ['show', t('settings.mode.show')],
      ['hide', t('settings.mode.hide')],
    ], (v) => patchSection('filter', { quoteTweets: v })),
    textAreaRow(t('settings.filter.highlight'), s.filter.highlightWords.join('\n'), (v) => patchSection('filter', { highlightWords: v })),
    selectRow<'0' | '5' | '20' | '100'>(t('settings.filter.minEngagement'), String(s.filter.minEngagement) as '0' | '5' | '20' | '100', [
      ['0', t('settings.mode.off')],
      ['5', '5+'],
      ['20', '20+'],
      ['100', '100+'],
    ], (v) => patchSection('filter', { minEngagement: Number(v) })),
  );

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
  layout.append(
    switchRow(t('settings.layout.enabled'), s.layout.enabled, (v) => patchSection('layout', { enabled: v })),
    editor,
    switchRow(t('settings.layout.hideLeft'), s.layout.hideLeft, (v) => patchSection('layout', { hideLeft: v })),
    switchRow(t('settings.layout.hideSidebar'), s.layout.hideSidebar, (v) => {
      patchSection('layout', { hideSidebar: v });
      gapRow.style.display = v ? '' : 'none';
    }),
    selectRow<'left' | 'center'>(t('settings.layout.align'), s.layout.align, [
      ['left', t('settings.layout.align.left')],
      ['center', t('settings.layout.align.center')],
    ], (v) => patchSection('layout', { align: v })),
    rangeRow(t('settings.layout.left'), s.layout.leftWidth, 160, 500, 5, (v) => `${v}px`, (v) => patchSection('layout', { leftWidth: v })),
    rangeRow(t('settings.layout.center'), s.layout.centerWidth, 400, 1400, 10, (v) => `${v}px`, (v) => {
      // Keep the text column in lockstep with the centre column until the user
      // deliberately gives the text a different width in the reading group.
      const cur = getSettings();
      const linked = cur.reading.contentWidth === cur.layout.centerWidth;
      patchSection('layout', { centerWidth: v });
      if (linked) patchSection('reading', { contentWidth: v });
    }),
    rangeRow(t('settings.layout.right'), s.layout.rightWidth, 160, 700, 5, (v) => `${v}px`, (v) => patchSection('layout', { rightWidth: v })),
    rangeRow(t('settings.layout.image'), s.layout.imageScale, 0.5, 1.6, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => patchSection('layout', { imageScale: v })),
    switchRow(t('settings.layout.fullMedia'), s.layout.fullWidthMedia, (v) => patchSection('layout', { fullWidthMedia: v })),
    selectRow<'default' | 'comfortable' | 'compact'>(t('settings.layout.navDensity'), s.layout.navDensity, [
      ['default', t('settings.layout.navDensity.default')],
      ['comfortable', t('settings.layout.navDensity.comfortable')],
      ['compact', t('settings.layout.navDensity.compact')],
    ], (v) => patchSection('layout', { navDensity: v })),
    switchRow(t('settings.layout.metrics'), s.layout.hideMetrics, (v) => patchSection('layout', { hideMetrics: v })),
    gapRow,
  );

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

  wrap.append(tools, general, reading, appearance, filter, download, screenshot, posts, layout, reset);
  return wrap;
}
