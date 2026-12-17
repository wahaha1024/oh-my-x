import { DEFAULT_LAYOUT_PCTS, DEFAULT_SETTINGS, getSettings, onSettingsChange, patchSection } from '../core/config';
import { t } from '../core/i18n';
import { clamp } from '../core/utils';
import type { LayoutSettings } from '../core/types';

type Lane = { el: HTMLElement; val?: HTMLElement; num?: HTMLInputElement };

// Column widths are viewport percentages (three sum to 100). The px
// bounds below are usability floors/ceilings converted to % against
// the current viewport width at drag time.
const MIN_LEFT = 160;
const MIN_CENTER = 400;
const MIN_RIGHT = 160;
const MAX_RIGHT_GAP = 400;
const MAX_LEFT = 500;
const MAX_CENTER = 1400;
const MAX_RIGHT = 700;
// Drag snapping: percentages are integers, so a drag snaps to 1%.
// (Was 5px coarse / 1px fine when widths were px.)
const DRAG_STEP = 0.5;
const DRAG_FINE_STEP = 0.1;
const DRAG_KEY_STEP = 1;

/** px bounds as viewport percentages, against the current window. */
const pctOf = (px: number): number => (px / window.innerWidth) * 100;
const minLeftPct = (): number => Math.ceil(pctOf(MIN_LEFT));
const minCenterPct = (): number => Math.ceil(pctOf(MIN_CENTER));
const minRightPct = (): number => Math.ceil(pctOf(MIN_RIGHT));
const maxLeftPct = (): number => Math.floor(pctOf(MAX_LEFT));
const maxCenterPct = (): number => Math.floor(pctOf(MAX_CENTER));
const maxRightPct = (): number => Math.floor(pctOf(MAX_RIGHT));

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

  // Manual entry for one lane: typing a number sets that lane's share
  // and scales the other two proportionally so the three still sum to
  // 100 (if the other two sum to 0, the remainder splits evenly).
  // Dragging a divider keeps the dragged pair's sum constant instead.
  // The text width follows the centre automatically (see applyReading),
  // so a centre change no longer syncs reading.contentWidth.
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
  // Center fill: with both side columns shown, the middle column's
  // width is whatever the viewport leaves between them. The stored
  // centerPct is kept as the fixed width to return to when fill is
  // switched off (e.g. by typing a center number or dragging the
  // center slider below).
  function isCenterFill(): boolean {
    const s = getSettings().layout;
    return s.centerFill !== false && !s.fullWidth && !s.hideSidebar;
  }
  function derivedCenter(): number {
    const s = getSettings().layout;
    // Residual column: always within [0, 100] so the three lanes
    // sum to 100. Flooring at minCenterPct() broke that on narrow
    // viewports (400px floor = 103% at 390px wide -> total > 100).
    return Math.min(100, Math.max(0, 100 - s.leftPct - s.rightPct));
  }
  function currentWidth(key: 'left' | 'center' | 'right'): number {
    const s = getSettings().layout;
    return key === 'left' ? s.leftPct : key === 'right' ? s.rightPct : isCenterFill() ? derivedCenter() : s.centerPct;
  }
  function commitWidth(key: 'left' | 'center' | 'right', raw: string): void {
    const v = Math.round(Number(raw));
    if (!Number.isFinite(v)) {
      render();
      return;
    }
    // Bounds intersected with [0, 100]: on a narrow viewport the
    // px floors convert to >100% and the px ceilings to >100% too;
    // typing a lane must still land inside the percentage range
    // (setPct then rescales the others to keep the sum at 100).
    const bound = (lo: number, hi: number): number =>
      clamp(v, Math.min(lo, 100), Math.min(Math.max(hi, lo), 100));
    if (key === 'left') setPct('leftPct', bound(minLeftPct(), maxLeftPct()));
    else if (key === 'right') setPct('rightPct', bound(minRightPct(), maxRightPct()));
    else if (key === 'center') {
      const c = bound(minCenterPct(), maxCenterPct());
      // Typing an explicit center width turns center fill off, or the
      // number would have no visible effect.
      setPct('centerPct', c, { centerFill: false });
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
    // One number only: the input IS the percentage (suffix shown
    // beside it). The old read-only "16%" under the editable "16"
    // duplicated the same value (visual audit 2026-12-14).
    const numWrap = document.createElement('div');
    numWrap.className = 'omx-lane-numwrap';
    const pct = document.createElement('span');
    pct.className = 'omx-lane-pct';
    pct.textContent = '%';
    numWrap.append(num, pct);
    el.append(name, numWrap);
    if (canHide) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'omx-lane-hide';
      btn.textContent = '⊘';
      btn.title = key === 'left' ? t('settings.layout.hideLeft') : t('settings.layout.hideSidebar');
      btn.setAttribute('aria-label', btn.title);
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (key === 'left') patchSection('layout', { hideLeft: !getSettings().layout.hideLeft });
        else patchSection('layout', { hideSidebar: !getSettings().layout.hideSidebar });
        render();
        onChange?.(getSettings().layout);
      });
      el.append(btn);
    }
    return { el, num };
  };

  const left = makeLane('left', '左', true);
  const center = makeLane('center', '中', false);
  const right = makeLane('right', '右', true);
  const gapVal = document.createElement('div');
  gapVal.className = 'omx-lane-val';
  const gap: Lane = { el: document.createElement('div'), val: gapVal };
  gap.el.className = 'omx-lane omx-lane-gap';
  const gapName = document.createElement('div');
  gapName.className = 'omx-lane-name';
  gapName.textContent = '边距';
  gap.el.append(gapName, gapVal);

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

  // Snapshot at editor creation (panel open): drags apply live,
  // so without an undo a mis-drag could only be fixed by resetting
  // to defaults, losing the user's custom ratios.
  const snapshot = {
    layout: { ...getSettings().layout },
    reading: {
      contentWidth: getSettings().reading.contentWidth,
      contentFollowCenter: getSettings().reading.contentFollowCenter,
    },
  };
  const foot = document.createElement('div');
  foot.className = 'omx-layout-editor-foot';
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'omx-btn';
  undoBtn.textContent = t('settings.layout.undo');
  undoBtn.addEventListener('click', () => {
    patchSection('layout', { ...snapshot.layout });
    patchSection('reading', { ...snapshot.reading });
    render();
    onChange?.(getSettings().layout);
  });
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'omx-btn';
  resetBtn.textContent = t('settings.layout.resetLayout');
  resetBtn.addEventListener('click', () => {
    patchSection('layout', { ...DEFAULT_LAYOUT_PCTS });
    patchSection('reading', { contentWidth: DEFAULT_SETTINGS.reading.contentWidth, contentFollowCenter: true });
    render();
  });
  const totalEl = document.createElement('span');
  totalEl.className = 'omx-layout-editor-total';
  foot.append(undoBtn, resetBtn, totalEl);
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
        origLeft: number;
        origCenter: number;
        origRight: number;
        origGap: number;
      }
    | null = null;
  let pending: Partial<LayoutSettings> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function flashSave(): void {
    if (pending) {
      const patch = pending;
      pending = null;
      patchSection('layout', patch);
    }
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
    // The stage shows the three percentages across its width (100 when
    // all are shown); with the sidebar hidden it shows left + centre +
    // the right gap (converted to %). The scale converts a screen drag
    // in px to a percentage change.
    const total = (showLeft ? s.leftPct : 0) + s.centerPct + (showRight ? s.rightPct : pctOf(s.rightGap));
    return W / (total || 1);
  }

  function render(override?: { left: number; center: number; right: number; gap: number }): void {
    const s = getSettings().layout;
    // Full-width mode makes the three lane widths irrelevant; dim the
    // editor and block dragging until it is switched off again.
    wrap.style.opacity = s.fullWidth ? '.45' : '';
    stage.style.pointerEvents = s.fullWidth ? 'none' : '';
    const l = override?.left ?? s.leftPct;
    const c = override?.center ?? (isCenterFill() ? derivedCenter() : s.centerPct);
    const r = override?.right ?? s.rightPct;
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
    // Lanes show their viewport percentage, e.g. "53%".
    // Don't overwrite a number box the user is typing in.
    const setLane = (lane: Lane, v: number): void => {
      if (lane.num && document.activeElement !== lane.num) lane.num.value = String(Math.round(v));
    };
    if (showRight) {
      const sum = (showLeft ? l : 0) + c + r || 1;
      // Two 14px dividers also occupy the stage; lane bases must
      // leave room or the right lane (and its hide button) is
      // cropped by overflow:hidden.
      const scale = Math.max(0, W - (showLeft ? 28 : 14)) / sum;
      if (showLeft) left.el.style.flex = `0 0 ${(l * scale).toFixed(2)}px`;
      center.el.style.flex = `0 0 ${(c * scale).toFixed(2)}px`;
      right.el.style.flex = `0 0 ${(r * scale).toFixed(2)}px`;
      setLane(left, l);
      setLane(center, c);
      setLane(right, r);
    } else {
      const gapPct = pctOf(g);
      const sum = (showLeft ? l : 0) + c + gapPct || 1;
      const scale = W / sum;
      if (showLeft) left.el.style.flex = `0 0 ${(l * scale).toFixed(2)}px`;
      gap.el.style.flex = `0 0 ${(gapPct * scale).toFixed(2)}px`;
      center.el.style.flex = '1 1 auto';
      setLane(left, l);
      setLane(center, c);
      if (gap.val) gap.val.textContent = `${Math.round(g)}px`;
    }
    totalEl.textContent = `合计 ${Math.round(l + c + r)}%`;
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
        left: s.leftPct,
        center: s.centerPct,
        right: s.rightPct,
        gap: s.rightGap,
        scale: scaleFor(!s.hideLeft, !s.hideSidebar),
        moved: false,
        origLeft: s.leftPct,
        origCenter: s.centerPct,
        origRight: s.rightPct,
        origGap: s.rightGap,
      };
      (which === 1 ? d1 : d2).classList.add('is-dragging');
      stage.setPointerCapture?.(event.pointerId);
    };
  }

  d1.addEventListener('pointerdown', startDrag(1));
  d2.addEventListener('pointerdown', startDrag(2));

  // Snap helper: column drags snap to 1% (percentages are integers);
  // the right gap is still px, so it snaps to 5px coarse / 1px fine.
  const snap = (v: number, step: number): number => Math.round(v / step) * step;
  const GAP_DRAG_STEP = 5;
  const GAP_DRAG_FINE_STEP = 1;
  const applyDragDelta = (which: 1 | 2, dx: number, fine: boolean): void => {
    // dx is the total offset from drag start, so every lane is
    // computed from the orig* snapshot taken in startDrag /
    // keyAdjust — never from drag.left/center/right/gap, which
    // the previous move already mutated (that re-applied the
    // whole offset per move: cumulative runaway).
    const s = getSettings().layout;
    const showRight = !s.hideSidebar;
    const step = fine ? DRAG_FINE_STEP : DRAG_STEP;
    // Drag bounds degrade on narrow viewports: the px floors can
    // convert to percentages that leave no room for the centre
    // (390px wide: minLeft 42%, minCenter 103%), and the old
    // clamp(v, 42, -19) persisted a negative leftPct. Bounds are
    // intersected with what keeps every lane >= 0 (centre >= 10)
    // and the three summing to 100; config sanitize is the
    // backstop, this keeps the drag itself sane.
    const centerFloor = Math.min(Math.max(minCenterPct(), 30), 60);
    const sideValue = (raw: number, loPx: number, absMax: number, hiWanted: number): number => {
      const lo = Math.min(loPx, absMax);
      const hi = Math.min(absMax, Math.max(lo, hiWanted));
      return clamp(raw, lo, hi);
    };
    if (which === 1) {
      if (isCenterFill()) {
        // Center fill: dragging the left divider only resizes the left
        // column; the center adapts to the remaining viewport width.
        const newLeft = sideValue(
          snap(drag!.origLeft + dx, step),
          minLeftPct(),
          Math.max(0, 100 - drag!.origRight - 10),
          Math.min(40, 100 - centerFloor - drag!.origRight),
        );
        drag!.left = Math.round(newLeft * 10) / 10;
        scheduleSave({ leftPct: drag!.left });
        render({
          left: drag!.left,
          center: Math.max(0, 100 - drag!.left - drag!.right),
          right: drag!.right,
          gap: drag!.gap,
        });
        return;
      }
      const pair = drag!.origLeft + drag!.origCenter;
      const newLeft = sideValue(
        snap(drag!.origLeft + dx, step),
        minLeftPct(),
        Math.max(0, pair - 10),
        Math.min(40, pair - centerFloor),
      );
      drag!.left = Math.round(newLeft * 10) / 10;
      drag!.center = Math.round((pair - drag!.left) * 10) / 10;
      scheduleSave({ leftPct: drag!.left, centerPct: drag!.center });
      render({ left: drag!.left, center: drag!.center, right: drag!.right, gap: drag!.gap });
    } else if (showRight) {
      if (isCenterFill()) {
        // Center fill: dragging the right divider only resizes the
        // right column; the center adapts.
        const newRight = sideValue(
          snap(drag!.origRight - dx, step),
          minRightPct(),
          Math.max(0, 100 - drag!.origLeft - 10),
          Math.min(40, 100 - centerFloor - drag!.origLeft),
        );
        drag!.right = Math.round(newRight * 10) / 10;
        scheduleSave({ rightPct: drag!.right });
        render({
          left: drag!.left,
          center: Math.max(0, 100 - drag!.left - drag!.right),
          right: drag!.right,
          gap: drag!.gap,
        });
        return;
      }
      const pair = drag!.origCenter + drag!.origRight;
      const newRight = sideValue(
        snap(drag!.origRight - dx, step),
        minRightPct(),
        Math.max(0, pair - 10),
        Math.min(40, pair - centerFloor),
      );
      drag!.right = Math.round(newRight * 10) / 10;
      drag!.center = Math.round((pair - drag!.right) * 10) / 10;
      scheduleSave({ centerPct: drag!.center, rightPct: drag!.right });
      render({ left: drag!.left, center: drag!.center, right: drag!.right, gap: drag!.gap });
    } else {
      // Sidebar hidden: d2 drags the right gap (px). dx arrives in
      // percent, so convert it to px against the viewport first.
      // Moving right by dx shrinks the gap by dx.
      const dxPx = (dx / 100) * window.innerWidth;
      const gapStep = fine ? GAP_DRAG_FINE_STEP : GAP_DRAG_STEP;
      drag!.gap = Math.round(clamp(snap(drag!.origGap - dxPx, gapStep), 0, MAX_RIGHT_GAP));
      scheduleSave({ rightGap: drag!.gap });
      render({ left: drag!.left, center: drag!.center, right: drag!.right, gap: drag!.gap });
    }
  };

  let moveRaf = 0;
  let lastMove: PointerEvent | null = null;
  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    lastMove = event;
    if (moveRaf) return;
    moveRaf = requestAnimationFrame(() => {
      moveRaf = 0;
      if (!drag || !lastMove) return;
      const dx = (lastMove.clientX - drag.startX) / drag.scale;
      if (Math.abs(lastMove.clientX - drag.startX) > 2) drag.moved = true;
      applyDragDelta(drag.which, dx, lastMove.shiftKey);
    });
  });
  // Escape during a drag cancels the drag ONLY — it must not
  // also close the panel. The old stage-level bubble handler
  // neither stopped propagation (the panel's document handler
  // closed the panel too) nor fired at all when focus was
  // outside the stage (mouse drag with focus on a panel button).
  // Capture on document runs before both, and stopPropagation
  // keeps the key from every later handler. When not dragging,
  // Escape passes through untouched (panel close, field revert).
  const onEscapeCapture = (event: KeyboardEvent): void => {
    if (!wrap.isConnected && !drag) {
      // Editor unmounted without dispose (body wiped by other
      // code): drop the listener instead of leaking it.
      document.removeEventListener('keydown', onEscapeCapture, true);
      return;
    }
    if (event.key !== 'Escape' || !drag || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    // Cancel: restore the ratios from drag start.
    const start = drag;
    drag = null;
    lastMove = null;
    if (moveRaf) {
      cancelAnimationFrame(moveRaf);
      moveRaf = 0;
    }
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    d1.classList.remove('is-dragging');
    d2.classList.remove('is-dragging');
    pending = null;
    patchSection('layout', {
      leftPct: start.origLeft,
      centerPct: start.origCenter,
      rightPct: start.origRight,
      rightGap: start.origGap,
    });
    render();
  };
  document.addEventListener('keydown', onEscapeCapture, true);

  // Keyboard: focus a divider, ArrowLeft/Right moves it ±1%.
  // Double-click resets all three columns to default.
  const keyAdjust = (which: 1 | 2, event: KeyboardEvent): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const s = getSettings().layout;
    drag = {
      which,
      startX: 0,
      left: s.leftPct,
      center: s.centerPct,
      right: s.rightPct,
      gap: s.rightGap,
      scale: scaleFor(!s.hideLeft, !s.hideSidebar),
      moved: true,
      origLeft: s.leftPct,
      origCenter: s.centerPct,
      origRight: s.rightPct,
      origGap: s.rightGap,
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
    patchSection('layout', { ...DEFAULT_LAYOUT_PCTS });
    patchSection('reading', { contentWidth: DEFAULT_SETTINGS.reading.contentWidth, contentFollowCenter: true });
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

  const offEditor = onSettingsChange(() => {
    if (!wrap.isConnected) {
      offEditor();
      return;
    }
    if (!drag) render();
  });

  // The overlay calls omxDispose when the panel body is unmounted
  // (close / tab switch), so the settings listener and the
  // document Escape capture do not outlive the editor and retain
  // its detached DOM. The isConnected self-checks above remain
  // as backstops for removals that bypass the overlay.
  let disposed = false;
  (wrap as HTMLElement & { omxDispose?: () => void }).omxDispose = () => {
    if (disposed) return;
    disposed = true;
    offEditor();
    document.removeEventListener('keydown', onEscapeCapture, true);
    drag = null;
    lastMove = null;
    if (moveRaf) cancelAnimationFrame(moveRaf);
    if (saveTimer) clearTimeout(saveTimer);
    pending = null;
  };

  requestAnimationFrame(() => render());
  return wrap;
}
