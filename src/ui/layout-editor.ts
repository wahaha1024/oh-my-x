import { DEFAULT_LAYOUT_WIDTHS, getSettings, onSettingsChange, patchSection } from '../core/config';
import { t } from '../core/i18n';
import { clamp } from '../core/utils';
import type { LayoutSettings, ReadingSettings } from '../core/types';

type Lane = { el: HTMLElement; val: HTMLElement; num?: HTMLInputElement };

const MIN_LEFT = 160;
const MIN_CENTER = 400;
const MIN_RIGHT = 160;
const MAX_RIGHT_GAP = 400;
const MAX_LEFT = 500;
const MAX_CENTER = 1400;
const MAX_RIGHT = 700;
// Drag snapping: coarse drag snaps to 5px so a small mouse move no
// longer overshoots by a few px; Shift held = 1px fine adjustment.
const DRAG_STEP = 5;
const DRAG_FINE_STEP = 1;
const DRAG_KEY_STEP = 10;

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

  // Manual entry for one lane: typing a number changes only that lane
  // (the others stay put); dragging a divider keeps the dragged pair's
  // sum constant instead. The text width lives in reading (see
  // applyReading), so a center change also syncs reading.contentWidth
  // when "content follows center" is on and the sidebar is shown.
  function centerPatch(centerWidth: number): Partial<LayoutSettings> {
    const follow = getSettings().reading.contentFollowCenter !== false;
    return follow ? { centerWidth, contentWidth: centerWidth } : { centerWidth };
  }
  function centerReadingPatch(centerWidth: number): Partial<ReadingSettings> | null {
    const s = getSettings();
    const follow = s.reading.contentFollowCenter !== false;
    return follow && !s.layout.hideSidebar ? { contentWidth: centerWidth } : null;
  }
  // Center fill: with both side columns shown, the middle column's
  // width is whatever the viewport leaves between them. The stored
  // centerWidth is kept as the fixed width to return to when fill is
  // switched off (e.g. by typing a center number or dragging the
  // center slider below).
  function isCenterFill(): boolean {
    const s = getSettings().layout;
    return s.centerFill !== false && !s.fullWidth && !s.hideSidebar;
  }
  function derivedCenter(): number {
    const s = getSettings().layout;
    return Math.max(MIN_CENTER, window.innerWidth - s.leftWidth - s.rightWidth - 32);
  }
  function currentWidth(key: 'left' | 'center' | 'right'): number {
    const s = getSettings().layout;
    return key === 'left' ? s.leftWidth : key === 'right' ? s.rightWidth : isCenterFill() ? derivedCenter() : s.centerWidth;
  }
  function commitWidth(key: 'left' | 'center' | 'right', raw: string): void {
    const v = Math.round(Number(raw));
    if (!Number.isFinite(v)) {
      render();
      return;
    }
    if (key === 'left') patchSection('layout', { leftWidth: clamp(v, MIN_LEFT, MAX_LEFT) });
    else if (key === 'right') patchSection('layout', { rightWidth: clamp(v, MIN_RIGHT, MAX_RIGHT) });
    else if (key === 'center') {
      const c = clamp(v, MIN_CENTER, MAX_CENTER);
      // Typing an explicit center width turns center fill off, or the
      // number would have no visible effect.
      patchSection('layout', { ...centerPatch(c), centerFill: false });
      const rp = centerReadingPatch(c);
      if (rp) patchSection('reading', rp);
    }
    render();
  }

  const makeLane = (key: 'left' | 'center' | 'right', label: string, canHide: boolean): Lane => {
    const el = document.createElement('div');
    el.className = 'omx-lane';
    el.dataset.lane = key;
    const name = document.createElement('div');
    name.className = 'omx-lane-name';
    name.textContent = label;
    const num = document.createElement('input');
    num.type = 'number';
    num.className = 'omx-lane-num';
    num.setAttribute('aria-label', label);
    num.addEventListener('pointerdown', (event) => event.stopPropagation());
    num.addEventListener('click', (event) => event.stopPropagation());
    num.addEventListener('change', () => commitWidth(key, num.value));
    num.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitWidth(key, num.value);
        num.blur();
      }
      if (event.key === 'Escape') {
        num.value = String(currentWidth(key));
        num.blur();
      }
      event.stopPropagation();
    });
    const val = document.createElement('div');
    val.className = 'omx-lane-val';
    el.append(name, num, val);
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
    return { el, val, num };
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
  d1.tabIndex = 0;
  d1.setAttribute('role', 'separator');
  d1.setAttribute('aria-orientation', 'vertical');
  d1.title = t('settings.layout.divider.reset');
  const d2 = document.createElement('div');
  d2.className = 'omx-divider';
  d2.tabIndex = 0;
  d2.setAttribute('role', 'separator');
  d2.setAttribute('aria-orientation', 'vertical');
  d2.title = t('settings.layout.divider.reset');

  // 顺序：左 | 线1 | 中 | 线2 | 右 | 边距（右栏与边距二选一显示）
  stage.append(left.el, d1, center.el, d2, right.el, gap.el);

  const foot = document.createElement('div');
  foot.className = 'omx-layout-editor-foot';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'omx-btn';
  resetBtn.textContent = t('settings.layout.resetLayout');
  resetBtn.addEventListener('click', () => {
    patchSection('layout', { ...DEFAULT_LAYOUT_WIDTHS });
    patchSection('reading', { contentWidth: DEFAULT_LAYOUT_WIDTHS.contentWidth, contentFollowCenter: true });
    render();
  });
  const totalEl = document.createElement('span');
  totalEl.className = 'omx-layout-editor-total';
  foot.append(resetBtn, totalEl);
  wrap.append(foot);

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
  let pendingReading: Partial<ReadingSettings> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function flashSave(): void {
    if (pending) {
      const patch = pending;
      pending = null;
      patchSection('layout', patch);
    }
    if (pendingReading) {
      const rp = pendingReading;
      pendingReading = null;
      patchSection('reading', rp);
    }
  }

  function scheduleSave(patch: Partial<LayoutSettings>, readingPatch?: Partial<ReadingSettings> | null): void {
    pending = { ...(pending || {}), ...patch };
    if (readingPatch) pendingReading = { ...(pendingReading || {}), ...readingPatch };
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flashSave();
    }, 90);
  }

  function scaleFor(showLeft: boolean, showRight: boolean): number {
    const s = getSettings().layout;
    const W = stage.clientWidth || 344;
    if (isCenterFill()) return W / (window.innerWidth || 1);
    const total = (showLeft ? s.leftWidth : 0) + s.centerWidth + (showRight ? s.rightWidth : MAX_RIGHT_GAP);
    return W / (total || 1);
  }

  function render(override?: { left: number; center: number; right: number; gap: number }): void {
    const s = getSettings().layout;
    // Full-width mode makes the three lane widths irrelevant; dim the
    // editor and block dragging until it is switched off again.
    wrap.style.opacity = s.fullWidth ? '.45' : '';
    stage.style.pointerEvents = s.fullWidth ? 'none' : '';
    const l = override?.left ?? s.leftWidth;
    const c = override?.center ?? (isCenterFill() ? derivedCenter() : s.centerWidth);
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
    // Show px + share of the three columns, e.g. "655px · 53.5%".
    // Don't overwrite a number box the user is typing in.
    const total = (showLeft ? l : 0) + c + (showRight ? r : 0) || 1;
    const pct = (v: number): string => `${((v / total) * 100).toFixed(1)}%`;
    const setLane = (lane: Lane, v: number): void => {
      if (lane.num && document.activeElement !== lane.num) lane.num.value = String(Math.round(v));
      lane.val.textContent = `${Math.round(v)}px · ${pct(v)}`;
    };
    if (showRight) {
      const sum = total;
      const scale = W / sum;
      if (showLeft) left.el.style.flex = `0 0 ${(l * scale).toFixed(2)}px`;
      center.el.style.flex = `0 0 ${(c * scale).toFixed(2)}px`;
      right.el.style.flex = `0 0 ${(r * scale).toFixed(2)}px`;
      setLane(left, l);
      setLane(center, c);
      setLane(right, r);
    } else {
      const sum = (showLeft ? l : 0) + c + MAX_RIGHT_GAP || 1;
      const scale = W / sum;
      if (showLeft) left.el.style.flex = `0 0 ${(l * scale).toFixed(2)}px`;
      gap.el.style.flex = `0 0 ${(g * scale).toFixed(2)}px`;
      center.el.style.flex = '1 1 auto';
      setLane(left, l);
      setLane(center, c);
      gap.val.textContent = `${Math.round(g)}px`;
    }
    totalEl.textContent = `合计 ${Math.round(total)}px`;
    d1.setAttribute('aria-valuenow', String(Math.round(l)));
    d2.setAttribute('aria-valuenow', String(Math.round(c)));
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

  // Snap helper: coarse drag snaps to DRAG_STEP so a 1px mouse move
  // (about 3.5px at the editor's scale) no longer overshoots; Shift
  // held while dragging gives 1px fine adjustment.
  const snap = (v: number, step: number): number => Math.round(v / step) * step;
  const applyDragDelta = (which: 1 | 2, dx: number, fine: boolean): void => {
    const s = getSettings().layout;
    const showRight = !s.hideSidebar;
    const step = fine ? DRAG_FINE_STEP : DRAG_STEP;
    if (which === 1) {
      if (isCenterFill()) {
        // Center fill: dragging the left divider only resizes the left
        // column; the center adapts to the remaining viewport width.
        const newLeft = clamp(
          snap(drag!.left + dx, step),
          MIN_LEFT,
          window.innerWidth - MIN_CENTER - drag!.right - 32,
        );
        drag!.left = Math.round(newLeft);
        scheduleSave({ leftWidth: drag!.left });
        render({
          left: drag!.left,
          center: Math.max(MIN_CENTER, window.innerWidth - drag!.left - drag!.right - 32),
          right: drag!.right,
          gap: drag!.gap,
        });
        return;
      }
      const pair = drag!.left + drag!.center;
      const newLeft = clamp(snap(drag!.left + dx, step), MIN_LEFT, pair - MIN_CENTER);
      drag!.left = Math.round(newLeft);
      drag!.center = Math.round(pair - newLeft);
      scheduleSave({ leftWidth: drag!.left, ...centerPatch(drag!.center) }, centerReadingPatch(drag!.center));
      render({ left: drag!.left, center: drag!.center, right: drag!.right, gap: drag!.gap });
    } else if (showRight) {
      if (isCenterFill()) {
        // Center fill: dragging the right divider only resizes the
        // right column; the center adapts.
        const newRight = clamp(
          snap(drag!.right - dx, step),
          MIN_RIGHT,
          window.innerWidth - MIN_CENTER - drag!.left - 32,
        );
        drag!.right = Math.round(newRight);
        scheduleSave({ rightWidth: drag!.right });
        render({
          left: drag!.left,
          center: Math.max(MIN_CENTER, window.innerWidth - drag!.left - drag!.right - 32),
          right: drag!.right,
          gap: drag!.gap,
        });
        return;
      }
      const pair = drag!.center + drag!.right;
      const newRight = clamp(snap(drag!.right - dx, step), MIN_RIGHT, pair - MIN_CENTER);
      drag!.right = Math.round(newRight);
      drag!.center = Math.round(pair - newRight);
      scheduleSave({ ...centerPatch(drag!.center), rightWidth: drag!.right }, centerReadingPatch(drag!.center));
      render({ left: drag!.left, center: drag!.center, right: drag!.right, gap: drag!.gap });
    } else {
      // Sidebar hidden: d2 drags the right gap. Moving right by dx
      // shrinks the gap by dx.
      drag!.gap = Math.round(clamp(snap(drag!.gap - dx, step), 0, MAX_RIGHT_GAP));
      scheduleSave({ rightGap: drag!.gap });
      render({ left: drag!.left, center: drag!.center, right: drag!.right, gap: drag!.gap });
    }
  };

  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = (event.clientX - drag.startX) / drag.scale;
    if (Math.abs(event.clientX - drag.startX) > 4) drag.moved = true;
    applyDragDelta(drag.which, dx, event.shiftKey);
  });

  // Keyboard: focus a divider, ArrowLeft/Right moves it ±10px
  // (Shift: ±1px). Double-click resets all three columns to default.
  const keyAdjust = (which: 1 | 2, event: KeyboardEvent): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const s = getSettings().layout;
    drag = {
      which,
      startX: 0,
      left: s.leftWidth,
      center: s.centerWidth,
      right: s.rightWidth,
      gap: s.rightGap,
      scale: scaleFor(!s.hideLeft, !s.hideSidebar),
      moved: true,
    };
    const delta = (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? DRAG_FINE_STEP : DRAG_KEY_STEP);
    applyDragDelta(which, delta, event.shiftKey);
    flashSave();
    drag = null;
    render();
  };
  d1.addEventListener('keydown', (event) => keyAdjust(1, event));
  d2.addEventListener('keydown', (event) => keyAdjust(2, event));
  const resetLayout = (): void => {
    patchSection('layout', { ...DEFAULT_LAYOUT_WIDTHS });
    patchSection('reading', { contentWidth: DEFAULT_LAYOUT_WIDTHS.contentWidth, contentFollowCenter: true });
    render();
  };
  d1.addEventListener('dblclick', resetLayout);
  d2.addEventListener('dblclick', resetLayout);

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
