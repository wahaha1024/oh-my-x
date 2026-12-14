import { exportSettings, getSettings, importSettings, onSettingsChange, patchSection, updateSettings } from '../core/config';
import { t } from '../core/i18n';
import { applyLayout, applyReading } from '../core/styles';
import { toast } from '../ui/overlay';

export interface OmxDebugHandle {
  version: string;
  getSettings: typeof getSettings;
  updateSettings: typeof updateSettings;
  patchSection: typeof patchSection;
  importSettings: typeof importSettings;
  exportSettings: typeof exportSettings;
  applyLayout: () => void;
  applyReading: () => void;
  toast: typeof toast;
}

type OmxWindow = Window & typeof globalThis & { __omx?: OmxDebugHandle };

function pageWindow(): OmxWindow {
  return (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window) as OmxWindow;
}

// Custom JS: user-supplied code (inline, and/or a remote file) that
// runs after the script's own setup, for debugging and personal
// tweaks. It runs in the userscript sandbox with access to the page
// DOM and a small debug handle window.__omx (version, settings, and
// the layout/reading appliers). Errors are caught and shown as a
// toast so a bad snippet can't break the rest of the script. Only run
// code from sources you trust: it executes with the script's full
// page access. The remote URL is fetched with GM_xmlhttpRequest, so
// it must be on a host the script is allowed to connect to
// (raw.githubusercontent.com); other hosts fail the fetch.
function exposeDebugHandle(): void {
  try {
    const w = pageWindow();
    w.__omx = {
      version: (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0',
      getSettings,
      updateSettings,
      patchSection,
      importSettings,
      exportSettings,
      applyLayout: () => applyLayout(getSettings().layout),
      applyReading: () => applyReading(getSettings().reading, getSettings().layout),
      toast,
    };
  } catch (err) {
    console.error('[Oh My X] failed to expose debug handle', err);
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
    const onResult = (e: Event): void => {
      clearTimeout(timer);
      targets.forEach((t) => t.removeEventListener('omx-customjs-result', onResult));
      resolve((e as CustomEvent).detail || { ok: false, error: '未知错误' });
    };
    const timer = setTimeout(() => {
      targets.forEach((t) => t.removeEventListener('omx-customjs-result', onResult));
      resolve({ ok: false, error: '未收到执行结果（可能被页面 CSP 拦截）' });
    }, 5000);
    targets.forEach((t) => t.addEventListener('omx-customjs-result', onResult));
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
        ";(function(omx,document,window){try{\n" +
        safe +
        "\n}catch(e){window.dispatchEvent(new CustomEvent('omx-customjs-result',{detail:{ok:false,error:String((e&&e.message)||e)}}));return;}window.dispatchEvent(new CustomEvent('omx-customjs-result',{detail:{ok:true}}));})(window.__omx,document,window);";
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch (err) {
      clearTimeout(timer);
      targets.forEach((t) => t.removeEventListener('omx-customjs-result', onResult));
      console.error('[Oh My X] custom JS failed (' + source + ')', err);
      resolve({ ok: false, error: String((err as Error)?.message || err) });
    }
  });
}

export async function runCustomJs(force = false): Promise<CustomJsResult> {
  const s = getSettings().customJs;
  // A manual "Run now" click runs even while the toggle is off; the
  // automatic run on page load respects the toggle.
  if (!s || (!s.enabled && !force)) return { ok: false, skipped: true };
  exposeDebugHandle();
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
  if (remote && remote.trim()) {
    const r = await runCustomJsCode(remote, 'remote');
    if (r.ok) ran = true;
    else error = r.error || '';
  }
  const inline = await runInline();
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
}

function unexposeDebugHandle(): void {
  try {
    const w = pageWindow();
    if (w.__omx) delete w.__omx;
  } catch {
    /* page window not writable from here; nothing was exposed */
  }
}

export function startCustomJs(): void {
  // v0.9.32: window.__omx carries full settings read/write, so it
  // is exposed only while custom JS is enabled (runCustomJs also
  // exposes for a manual "Run now"). Previously it was hung on the
  // page unconditionally, readable/callable by X itself.
  if (getSettings().customJs.enabled) exposeDebugHandle();
  onSettingsChange((settings) => {
    if (settings.customJs.enabled) exposeDebugHandle();
    else unexposeDebugHandle();
  });
  void runCustomJs();
}
