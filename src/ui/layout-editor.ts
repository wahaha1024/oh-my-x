import { getSettings, onSettingsChange, patchSection } from '../core/config';
import { t } from '../core/i18n';
import { clamp } from '../core/utils';
import type { LayoutSettings } from '../core/types';

type Lane = { el: HTMLElement; val: HTMLElement };

const MIN_LEFT = 160;
const MIN_CENTER = 400;
const MIN_RIGHT = 160;

/**
 * A miniature of X's three columns with two draggable dividers. Dragging a
 * divider redistributes width between its two neighbours while keeping their
 * combined width constant, so the other divider does not move.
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
  const d1 = document.createElement('div');
  d1.className = 'omx-divider';
  const d2 = document.createElement('div');
  d2.className = 'omx-divider';
  stage.append(left.el, d1, center.el, d2, right.el);

  let drag: { which: 1 | 2; startX: number; l: number; c: number; r: number; scale: number } | null = null;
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

  function render(override?: { l: number; c: number; r: number }): void {
    const s = getSettings().layout;
    const l = override?.l ?? s.leftWidth;
    const c = override?.c ?? s.centerWidth;
    const r = override?.r ?? s.rightWidth;
    const showLeft = !s.hideLeft;
    const showRight = !s.hideSidebar;

    left.el.style.display = showLeft ? '' : 'none';
    right.el.style.display = showRight ? '' : 'none';
    d1.style.display = showLeft ? '' : 'none';
    d2.style.display = showRight ? '' : 'none';

    const W = stage.clientWidth || 344;
    const lanes: Array<{ lane: Lane; px: number }> = [];
    if (showLeft) lanes.push({ lane: left, px: l });
    lanes.push({ lane: center, px: c });
    if (showRight) lanes.push({ lane: right, px: r });
    const sum = lanes.reduce((acc, item) => acc + item.px, 0) || 1;
    const scale = W / sum;
    for (const item of lanes) {
      item.lane.el.style.flex = `0 0 ${(item.px * scale).toFixed(2)}px`;
      item.lane.val.textContent = `${Math.round(item.px)}px`;
    }
    left.val.textContent = `${Math.round(l)}px`;
    center.val.textContent = `${Math.round(c)}px`;
    right.val.textContent = `${Math.round(r)}px`;
  }

  function scaleNow(): number {
    const s = getSettings().layout;
    let sum = s.centerWidth;
    if (!s.hideLeft) sum += s.leftWidth;
    if (!s.hideSidebar) sum += s.rightWidth;
    return (stage.clientWidth || 344) / (sum || 1);
  }

  function startDrag(which: 1 | 2) {
    return (event: PointerEvent) => {
      event.preventDefault();
      const s = getSettings().layout;
      drag = { which, startX: event.clientX, l: s.leftWidth, c: s.centerWidth, r: s.rightWidth, scale: scaleNow() };
      (which === 1 ? d1 : d2).classList.add('is-dragging');
      stage.setPointerCapture?.(event.pointerId);
    };
  }

  d1.addEventListener('pointerdown', startDrag(1));
  d2.addEventListener('pointerdown', startDrag(2));

  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = (event.clientX - drag.startX) / drag.scale;
    if (drag.which === 1) {
      const pair = drag.l + drag.c;
      const newLeft = clamp(drag.l + dx, MIN_LEFT, pair - MIN_CENTER);
      drag.l = Math.round(newLeft);
      drag.c = Math.round(pair - newLeft);
      scheduleSave({ leftWidth: drag.l, centerWidth: drag.c });
    } else {
      const pair = drag.c + drag.r;
      const newRight = clamp(drag.r - dx, MIN_RIGHT, pair - MIN_CENTER);
      drag.r = Math.round(newRight);
      drag.c = Math.round(pair - newRight);
      scheduleSave({ centerWidth: drag.c, rightWidth: drag.r });
    }
    render({ l: drag.l, c: drag.c, r: drag.r });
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

  // Reflect changes made elsewhere (e.g. the precise width sliders), but never
  // clobber the live values while a divider drag is in progress.
  onSettingsChange(() => {
    if (!drag) render();
  });

  requestAnimationFrame(() => render());
  return wrap;
}
