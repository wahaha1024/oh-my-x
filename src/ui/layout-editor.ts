import { getSettings, onSettingsChange, patchSection } from '../core/config';
import { t } from '../core/i18n';
import { clamp } from '../core/utils';
import type { LayoutSettings } from '../core/types';

type Lane = { el: HTMLElement; val: HTMLElement };

const MIN_LEFT = 160;
const MIN_CENTER = 400;
const MIN_RIGHT = 160;
const MAX_RIGHT_GAP = 400;

/**
 * X 三栏布局的迷你预览：
 * - 两根分割线可拖动，调整相邻两栏宽度。
 * - 左右栏可隐藏（编辑器右上角的 ⊘，或设置里的开关）。
 * - 隐藏右栏时保留右侧分割线，拖动它调整正文右侧到页面右边的距离（rightGap）。
 */
export function createLayoutEditor(onChange?: (layout: LayoutSettings) => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'omx-layout-editor';

  const hint = document.createElement('div');
  hint.className = 'omx-layout-editor-hint';
  hint.textContent = t('settings.layout.editor');

  const stage = document.createElement('div');
  stage.className = 'omx-stage';
  wrap.append(hint, stage);

  const makeLane = (key: string, label: string, canHide: boolean): Lane => {
    const el = document.createElement('div');
    el.className = 'omx-lane';
    el.dataset.lane = key;
    const name = document.createElement('div');
    name.className = 'omx-lane-name';
    name.textContent = label;
    const val = document.createElement('div');
    val.className = 'omx-lane-val';
    el.append(name, val);
    if (canHide) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'omx-lane-hide';
      btn.textContent = '⊘';
      btn.title = key === 'left' ? t('settings.layout.hideLeft') : t('settings.layout.hideSidebar');
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (key === 'left') patchSection('layout', { hideLeft: !getSettings().layout.hideLeft });
        else patchSection('layout', { hideSidebar: !getSettings().layout.hideSidebar });
        render();
        onChange?.(getSettings().layout);
      });
      el.append(btn);
    }
    return { el, val };
  };

  const left = makeLane('left', '左', true);
  const center = makeLane('center', '中', false);
  const right = makeLane('right', '右', true);
  const gap: Lane = { el: document.createElement('div'), val: document.createElement('div') };
  gap.el.className = 'omx-lane omx-lane-gap';
  const gapName = document.createElement('div');
  gapName.className = 'omx-lane-name';
  gapName.textContent = '边距';
  gap.val.className = 'omx-lane-val';
  gap.el.append(gapName, gap.val);

  const d1 = document.createElement('div');
  d1.className = 'omx-divider';
  const d2 = document.createElement('div');
  d2.className = 'omx-divider';

  // 顺序：左 | 线1 | 中 | 线2 | 右 | 边距（右栏与边距二选一显示）
  stage.append(left.el, d1, center.el, d2, right.el, gap.el);

  let drag:
    | {
        which: 1 | 2;
        startX: number;
        left: number;
        center: number;
        right: number;
        gap: number;
        scale: number;
        moved: boolean;
      }
    | null = null;
  let pending: Partial<LayoutSettings> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function flashSave(): void {
    if (!pending) return;
    const patch = pending;
    pending = null;
    patchSection('layout', patch);
  }

  function scheduleSave(patch: Partial<LayoutSettings>): void {
    pending = { ...(pending || {}), ...patch };
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flashSave();
    }, 90);
  }

  function scaleFor(showLeft: boolean, showRight: boolean): number {
    const s = getSettings().layout;
    const W = stage.clientWidth || 344;
    const total = (showLeft ? s.leftWidth : 0) + s.centerWidth + (showRight ? s.rightWidth : MAX_RIGHT_GAP);
    return W / (total || 1);
  }

  function render(override?: { left: number; center: number; right: number; gap: number }): void {
    const s = getSettings().layout;
    const l = override?.left ?? s.leftWidth;
    const c = override?.center ?? s.centerWidth;
    const r = override?.right ?? s.rightWidth;
    const g = override?.gap ?? s.rightGap;
    const showLeft = !s.hideLeft;
    const showRight = !s.hideSidebar;

    left.el.style.display = showLeft ? '' : 'none';
    d1.style.display = showLeft ? '' : 'none';
    right.el.style.display = showRight ? '' : 'none';
    gap.el.style.display = showRight ? 'none' : '';
    // 线2 始终保留：显示右栏时调中/右，隐藏右栏时调右边距。
    d2.style.display = '';

    const W = stage.clientWidth || 344;
    if (showRight) {
      const sum = (showLeft ? l : 0) + c + r || 1;
      const scale = W / sum;
      if (showLeft) left.el.style.flex = `0 0 ${(l * scale).toFixed(2)}px`;
      center.el.style.flex = `0 0 ${(c * scale).toFixed(2)}px`;
      right.el.style.flex = `0 0 ${(r * scale).toFixed(2)}px`;
      left.val.textContent = `${Math.round(l)}px`;
      center.val.textContent = `${Math.round(c)}px`;
      right.val.textContent = `${Math.round(r)}px`;
    } else {
      const sum = (showLeft ? l : 0) + c + MAX_RIGHT_GAP || 1;
      const scale = W / sum;
      if (showLeft) left.el.style.flex = `0 0 ${(l * scale).toFixed(2)}px`;
      gap.el.style.flex = `0 0 ${(g * scale).toFixed(2)}px`;
      center.el.style.flex = '1 1 auto';
      left.val.textContent = `${Math.round(l)}px`;
      center.val.textContent = `${Math.round(c)}px`;
      gap.val.textContent = `${Math.round(g)}px`;
    }
  }

  function startDrag(which: 1 | 2) {
    return (event: PointerEvent) => {
      event.preventDefault();
      const s = getSettings().layout;
      drag = {
        which,
        startX: event.clientX,
        left: s.leftWidth,
        center: s.centerWidth,
        right: s.rightWidth,
        gap: s.rightGap,
        scale: scaleFor(!s.hideLeft, !s.hideSidebar),
        moved: false,
      };
      (which === 1 ? d1 : d2).classList.add('is-dragging');
      stage.setPointerCapture?.(event.pointerId);
    };
  }

  d1.addEventListener('pointerdown', startDrag(1));
  d2.addEventListener('pointerdown', startDrag(2));

  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const s = getSettings().layout;
    const showRight = !s.hideSidebar;
    const dx = (event.clientX - drag.startX) / drag.scale;
    if (Math.abs(event.clientX - drag.startX) > 4) drag.moved = true;

    if (drag.which === 1) {
      const pair = drag.left + drag.center;
      const newLeft = clamp(drag.left + dx, MIN_LEFT, pair - MIN_CENTER);
      drag.left = Math.round(newLeft);
      drag.center = Math.round(pair - newLeft);
      scheduleSave({ leftWidth: drag.left, centerWidth: drag.center });
      render({ left: drag.left, center: drag.center, right: drag.right, gap: drag.gap });
    } else if (showRight) {
      const pair = drag.center + drag.right;
      const newRight = clamp(drag.right - dx, MIN_RIGHT, pair - MIN_CENTER);
      drag.right = Math.round(newRight);
      drag.center = Math.round(pair - newRight);
      scheduleSave({ centerWidth: drag.center, rightWidth: drag.right });
      render({ left: drag.left, center: drag.center, right: drag.right, gap: drag.gap });
    } else {
      // 隐藏右栏：拖动线2 调整正文右侧距离（rightGap）。
      const rect = stage.getBoundingClientRect();
      const gapEditorPx = rect.right - event.clientX;
      const gapPx = gapEditorPx / drag.scale;
      drag.gap = Math.round(clamp(gapPx, 0, MAX_RIGHT_GAP));
      scheduleSave({ rightGap: drag.gap });
      render({ left: drag.left, center: drag.center, right: drag.right, gap: drag.gap });
    }
  });

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    d1.classList.remove('is-dragging');
    d2.classList.remove('is-dragging');
    flashSave();
    render();
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  onSettingsChange(() => {
    if (!drag) render();
  });

  requestAnimationFrame(() => render());
  return wrap;
}
