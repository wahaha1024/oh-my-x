export const UPDATE_URL =
  'https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js';

export function compareVersions(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Check the published userscript for a newer @version. Newer (or a
 * failed check): open the update page so Tampermonkey offers the
 * update / the user can update by hand. Same version: just report.
 * Shared by the GM menu command and the About tab button.
 */
export function checkForUpdate(notify: (message: string) => void): void {
  const current = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0';
  if (typeof GM_xmlhttpRequest !== 'function') {
    window.open(UPDATE_URL, '_blank');
    return;
  }
  GM_xmlhttpRequest({
    method: 'GET',
    url: UPDATE_URL,
    timeout: 10000,
    onload: (res) => {
      const m = String(res.responseText || '').match(/@version\s+([0-9][0-9A-Za-z.+-]*)/);
      if (!m) {
        notify('检查更新失败，已打开更新页');
        window.open(UPDATE_URL, '_blank');
        return;
      }
      const latest = m[1];
      if (compareVersions(latest, current) > 0) {
        notify(`发现新版本 v${latest}，正在打开更新页…`);
        window.open(UPDATE_URL, '_blank');
      } else {
        notify(`已是最新版本 v${current}`);
      }
    },
    onerror: () => {
      notify('检查更新失败，已打开更新页');
      window.open(UPDATE_URL, '_blank');
    },
    ontimeout: () => {
      notify('检查更新超时，已打开更新页');
      window.open(UPDATE_URL, '_blank');
    },
  });
}
