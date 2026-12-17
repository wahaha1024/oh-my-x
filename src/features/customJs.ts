import { getSettings, onSettingsChange } from '../core/config';
import type { Settings } from '../core/types';
import { t } from '../core/i18n';
import { applyLayout, applyReading } from '../core/styles';
import { toast } from '../ui/overlay';

/**
 * Page-visible handle: READ-ONLY by design. It used to carry
 * updateSettings/patchSection/importSettings, and because the
 * handle lives on unsafeWindow, ANY page script (X itself, an
 * injected ad/extension script) could call
 * __omx.updateSettings({customJs:{enabled:true,code:'…'}})
 * while custom JS was enabled and persist arbitrary code for
 * the next load. A capability handed to page-world snippet code
 * cannot be kept from the page — the snippet runs in the page's
 * own world, where script text, event names and dispatched
 * events are all observable — so write methods are gone
 * entirely rather than gated. Snippets that need a settings
 * change must ask the user to flip it in the settings UI.
 * getSettings returns a deep copy with the custom-JS code/URL
 * redacted (the page has no business reading the user's
 * snippet source); applyLayout/applyReading only re-apply the
 * CURRENT settings, so they cannot persist or alter anything.
 */
export interface OmxDebugHandle {
  version: string;
  getSettings: () => Settings;
  applyLayout: () => void;
  applyReading: () => void;
}

type OmxWindow = Window & typeof globalThis & { __omx?: OmxDebugHandle };

function pageWindow(): OmxWindow {
  return (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window) as OmxWindow;
}

// Custom JS: user-supplied code (inline, and/or a remote file) that
// runs after the script's own setup, for debugging and personal
// tweaks. It runs in the page world with access to the page DOM
// and a small read-only handle window.__omx (version, redacted
// settings copy, and the layout/reading appliers — see
// OmxDebugHandle for why there are no write methods). Errors are
// caught and shown as a
// toast so a bad snippet can't break the rest of the script. Only run
// code from sources you trust: it executes with the script's full
// page access. The remote URL is fetched with GM_xmlhttpRequest, so
// it must be on a host the script is allowed to connect to
// (raw.githubusercontent.com); other hosts fail the fetch.
// The master switch gates custom JS exactly like every other
// feature: master off => no execution (not even a manual "Run
// now") and no window.__omx exposure, whatever customJs.enabled
// says. Turning the master off retracts the handle (see
// startCustomJs) and stops a run between its remote/inline stages.
function masterEnabled(): boolean {
  return getSettings().enabled === true;
}

// window.__omx hardening (audit §8): a non-configurable,
// non-writable data property could never be retracted — delete and
// defineProperty both fail on configurable:false — so the handle
// would outlive the master/custom-JS switch. Instead the property
// is a non-configurable ACCESSOR whose getter returns the handle
// only while we keep it exposed (exposedHandle below, reachable
// only from this module's closure). Page scripts therefore cannot
// assign over it (no setter), delete it, or redefine it
// (configurable:false), while our own unexpose just flips the
// closure flag and window.__omx reads as undefined again.
// Residual: once installed, `'__omx' in window` stays true and the
// (non-enumerable) descriptor remains visible to the page even
// while unexposed; the value/methods do not. If the page planted
// its own non-configurable __omx before we ran, defineProperty
// throws, we log once and never replace it — custom code then sees
// that planted value as `omx`, so snippets must not trust it
// blindly in that (already page-controlled) case.
let debugHandle: OmxDebugHandle | null = null;
let exposedHandle: OmxDebugHandle | null = null;
let handleInstalled = false;
let handleInstallBlocked = false;

function makeDebugHandle(): OmxDebugHandle {
  if (!debugHandle) {
    // Frozen handle; getSettings hands out a redacted copy, not
    // the live cache object and not the snippet source/URL.
    debugHandle = Object.freeze({
      version: (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0',
      getSettings: () => {
        const copy = JSON.parse(JSON.stringify(getSettings())) as Settings;
        copy.customJs = { ...copy.customJs, url: '', code: '' };
        return copy;
      },
      applyLayout: () => applyLayout(getSettings().layout),
      applyReading: () => applyReading(getSettings().reading, getSettings().layout),
    });
  }
  return debugHandle;
}

function exposeDebugHandle(): void {
  if (!masterEnabled()) {
    unexposeDebugHandle();
    return;
  }
  try {
    const w = pageWindow();
    const handle = makeDebugHandle();
    if (!handleInstalled && !handleInstallBlocked) {
      try {
        Object.defineProperty(w, '__omx', {
          get: () => exposedHandle ?? undefined,
          // No setter: assignment throws in strict mode and is a
          // no-op in sloppy mode; delete/defineProperty throw or
          // fail because configurable is false.
          configurable: false,
          enumerable: false,
        });
        handleInstalled = true;
      } catch (err) {
        // A pre-existing non-configurable __omx (planted by the
        // page, or another copy of the script) cannot be replaced
        // by anyone, us included. Don't retry/log on every
        // settings change.
        handleInstallBlocked = true;
        console.error('[Oh My X] failed to expose debug handle', err);
      }
    }
    if (handleInstalled) exposedHandle = handle;
  } catch (err) {
    console.error('[Oh My X] failed to expose debug handle', err);
  }
}

function unexposeDebugHandle(): void {
  // Our accessor stays installed (it is non-configurable by
  // design); flipping the closure flag is the retraction.
  exposedHandle = null;
  if (handleInstalled) return;
  try {
    const w = pageWindow();
    // Never installed (or install blocked): clear a configurable
    // leftover so master/custom-JS off still means no __omx value.
    if (w.__omx) delete w.__omx;
  } catch {
    /* page window not writable from here; nothing was exposed */
  }
}

export interface CustomJsResult {
  ok: boolean;
  skipped?: boolean;
  ran?: boolean;
  error?: string;
}

// Custom JS runs by injecting a <script> element, NOT new Function:
// X's CSP has no 'unsafe-eval', so evaluating a string is blocked
// (that is why the first version silently failed on x.com). Inline
// scripts are allowed, but the policy also carries a nonce, which
// disables 'unsafe-inline' — so the nonce is copied from one of X's
// own scripts before injecting. The code runs in the page context
// with window.__omx as `omx` (no GM_* APIs inside the snippet) and
// reports back through a CustomEvent; if nothing reports back within
// 5s (e.g. the script was blocked) it resolves as a failure instead
// of claiming success.
function runCustomJsCode(code: string, source: string): Promise<CustomJsResult> {
  return new Promise((resolve) => {
    const w = pageWindow();
    const targets = w === window ? [window] : [window, w];
    // Per-run random result-event name: the old fixed
    // 'omx-customjs-result' let any page script forge a success
    // (or an error) result, or observe run outcomes, with a
    // one-line dispatchEvent. A page script that pre-installs a
    // MutationObserver can still read the injected script text
    // and learn the name — unavoidable for page-world code, and
    // why the handle above carries no write capability — but
    // trivial forgery/observation is closed.
    const eventName =
      'omx-customjs-result-' +
      Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
    const onResult = (e: Event): void => {
      clearTimeout(timer);
      targets.forEach((t) => t.removeEventListener(eventName, onResult));
      const detail = (e as CustomEvent).detail as CustomJsResult | undefined;
      resolve(
        detail && typeof detail.ok === 'boolean'
          ? detail
          : { ok: false, error: '未知错误' },
      );
    };
    const timer = setTimeout(() => {
      targets.forEach((t) => t.removeEventListener(eventName, onResult));
      resolve({ ok: false, error: '未收到执行结果（可能被页面 CSP 拦截）' });
    }, 5000);
    targets.forEach((t) => t.addEventListener(eventName, onResult));
    try {
      const script = document.createElement('script');
      const nonceEl = document.querySelector('script[nonce]') as HTMLScriptElement | null;
      const nonce = nonceEl ? nonceEl.getAttribute('nonce') || nonceEl.nonce || '' : '';
      if (nonce) {
        script.nonce = nonce;
        script.setAttribute('nonce', nonce);
      }
      const safe = String(code).replace(/<\/script/gi, '<\\/script');
      script.textContent =
        ';(function(omx,document,window){try{\n' +
        safe +
        '\n}catch(e){window.dispatchEvent(new CustomEvent(' +
        JSON.stringify(eventName) +
        ",{detail:{ok:false,error:String((e&&e.message)||e)}}));return;}window.dispatchEvent(new CustomEvent(" +
        JSON.stringify(eventName) +
        ',{detail:{ok:true}}));})(window.__omx,document,window);';
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch (err) {
      clearTimeout(timer);
      targets.forEach((t) => t.removeEventListener(eventName, onResult));
      console.error('[Oh My X] custom JS failed (' + source + ')', err);
      resolve({ ok: false, error: String((err as Error)?.message || err) });
    }
  });
}

export async function runCustomJs(force = false): Promise<CustomJsResult> {
  const settings = getSettings();
  const s = settings.customJs;
  // Master switch first: master off means no custom JS at all —
  // the automatic run and a manual "Run now" alike — and no
  // __omx exposure. A manual click may bypass the customJs toggle,
  // never the master switch.
  if (!settings.enabled) {
    unexposeDebugHandle();
    return force
      ? { ok: false, skipped: true, error: '主开关已关闭，自定义 JS 未运行' }
      : { ok: false, skipped: true };
  }
  // A manual "Run now" click runs even while the toggle is off; the
  // automatic run on page load respects the toggle.
  if (!s || (!s.enabled && !force)) return { ok: false, skipped: true };
  // Re-checked between stages: flipping the master (or, for the
  // automatic run, the customJs toggle) off while the remote file
  // is fetching / the remote code is running must stop the next
  // stage from executing.
  const stillAllowed = (): boolean => {
    const now = getSettings();
    return now.enabled === true && (force || now.customJs.enabled === true);
  };
  exposeDebugHandle();
  try {
  const fetchRemote = (): Promise<string | null> =>
    new Promise((resolve) => {
      const url = (s.url || '').trim();
      if (!url) return resolve(null);
      if (typeof GM_xmlhttpRequest !== 'function') {
        toast(t('settings.customJs.urlFailed'));
        return resolve(null);
      }
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: 10000,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) resolve(String(res.responseText || ''));
          else {
            toast(t('settings.customJs.urlFailed') + ': HTTP ' + res.status);
            resolve(null);
          }
        },
        onerror: () => {
          toast(t('settings.customJs.urlFailed'));
          resolve(null);
        },
        ontimeout: () => {
          toast(t('settings.customJs.urlFailed'));
          resolve(null);
        },
      });
    });
  const runInline = async (): Promise<{ ok: boolean; ran: boolean; error?: string }> => {
    const code = (getSettings().customJs.code || '').trim();
    if (!code) return { ok: true, ran: false };
    const r = await runCustomJsCode(code, 'inline');
    return { ok: r.ok, ran: !!r.ok, error: r.error };
  };
  let ran = false;
  let error = '';
  const remote = await fetchRemote();
  if (remote && remote.trim() && stillAllowed()) {
    const r = await runCustomJsCode(remote, 'remote');
    if (r.ok) ran = true;
    else error = r.error || '';
  }
  const inline = stillAllowed()
    ? await runInline()
    : { ok: true, ran: false, error: undefined };
  if (inline.ok && inline.ran) ran = true;
  else if (!inline.ok) error = inline.error || error;
  if (ran) {
    toast(t('settings.customJs.ran'));
    return { ok: true, ran: true };
  }
  if (error) {
    toast(t('settings.customJs.failed') + ': ' + error);
    return { ok: false, error };
  }
  return { ok: true, ran: false };
  } finally {
    // A manual "Run now" while the toggle is off must not leave
    // the settings handle on the page afterwards (audit #3), and
    // neither may a run that the master switch cut short.
    const now = getSettings();
    if (!now.enabled || !now.customJs.enabled) unexposeDebugHandle();
  }
}

export function startCustomJs(): void {
  // window.__omx is read-only (see OmxDebugHandle), but it is
  // still exposed only while custom JS is enabled (runCustomJs
  // also exposes for a manual "Run now"): the settings copy,
  // even redacted, is not X's business while the feature is off.
  // The
  // master switch gates both exposure and execution: master off
  // retracts the handle and runCustomJs() below skips.
  if (masterEnabled() && getSettings().customJs.enabled) exposeDebugHandle();
  else unexposeDebugHandle();
  onSettingsChange((settings) => {
    if (settings.enabled && settings.customJs.enabled) exposeDebugHandle();
    else unexposeDebugHandle();
  });
  void runCustomJs();
}
