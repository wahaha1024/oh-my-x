export function throttle<T extends (...args: never[]) => void>(fn: T, wait: number): T {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: unknown[] | null = null;
  const run = () => {
    last = Date.now();
    timer = null;
    if (lastArgs) {
      fn(...(lastArgs as never[]));
      lastArgs = null;
    }
  };
  return ((...args: never[]) => {
    lastArgs = args;
    const remaining = wait - (Date.now() - last);
    if (remaining <= 0) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      run();
    } else if (!timer) {
      timer = setTimeout(run, remaining);
    }
  }) as T;
}

export function debounce<T extends (...args: never[]) => void>(
  fn: T,
  wait: number,
  maxWait: number = wait * 4,
): T {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstCallAt = 0;
  let lastArgs: never[] | null = null;
  const fire = () => {
    timer = null;
    firstCallAt = 0;
    if (lastArgs) {
      const args = lastArgs;
      lastArgs = null;
      fn(...args);
    }
  };
  return ((...args: never[]) => {
    lastArgs = args;
    const now = Date.now();
    if (!firstCallAt) firstCallAt = now;
    if (timer) clearTimeout(timer);
    // Max-wait cap: under continuous churn (video progress, count
    // animations, virtual-list recycling) a plain debounce can be
    // starved indefinitely, so the flush never runs while the page
    // is busy — exactly when it is needed. Fire at most maxWait
    // after the first call in a burst.
    const delay = Math.max(0, Math.min(wait, firstCallAt + maxWait - now));
    timer = setTimeout(fire, delay);
  }) as T;
}

export function $(selector: string, root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

export function $$<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function onReady(fn: () => void): void {
  if (document.body) {
    fn();
    return;
  }
  const timer = setInterval(() => {
    if (document.body) {
      clearInterval(timer);
      fn();
    }
  }, 100);
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function safeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function renderFilename(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, key: string) =>
    key in vars ? String(vars[key]) : `{${key}}`,
  );
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clamp(value: number, min: number, max: number): number {
  // Degenerate range (min > max, e.g. layout-editor bounds on a
  // narrow viewport where the px floors exceed the % ceilings):
  // the floor wins instead of returning max, which could be
  // negative and got persisted as a negative column percentage.
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/** Safely switch a pbs.twimg.com media URL to a given size variant.
 *  Naive string replacement breaks URLs that already carry a `format=` param
 *  (it would produce two question marks). */
export function withMediaName(src: string, name: 'orig' | 'small' | 'medium'): string {
  try {
    const url = new URL(src, location.href);
    url.searchParams.set('name', name);
    return url.href;
  } catch {
    return src;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}
