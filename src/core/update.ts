export const UPDATE_URL =
  'https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js';

/**
 * Semver-ish compare. The old split('.')/parseInt version read
 * '0.9.44-beta' as equal to '0.9.44' (parseInt('44-beta') === 44
 * and the prerelease tail vanished), so a prerelease build was
 * told it was current against its own release — and a published
 * prerelease compared equal to the release before it.
 * Rules: build metadata (+…) ignored; numeric core compared
 * segment-wise (missing = 0); a release outranks its
 * prereleases; prerelease identifiers compare dot-wise, numeric
 * < alphanumeric, numeric numerically, shorter < longer when it
 * is a prefix of the other.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): { core: number[]; pre: string[] | null } => {
    const clean = String(v).trim().replace(/^v/i, '').split('+')[0];
    const dash = clean.indexOf('-');
    const corePart = dash === -1 ? clean : clean.slice(0, dash);
    const prePart = dash === -1 ? null : clean.slice(dash + 1);
    return {
      core: corePart.split('.').map((n) => parseInt(n, 10) || 0),
      pre: prePart ? prePart.split('.').filter(Boolean) : null,
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.core.length, pb.core.length); i++) {
    const d = (pa.core[i] || 0) - (pb.core[i] || 0);
    if (d !== 0) return d;
  }
  if (pa.pre === null && pb.pre === null) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i];
    const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) return nx - ny;
    if (nx !== null) return -1;
    if (ny !== null) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Check the published userscript for a newer @version. Newer (or a
 * failed check): open the update page so Tampermonkey offers the
 * update / the user can update by hand. Same version: just report.
 * Shared by the GM menu command and the About tab button.
 */
let checking = false;

export function checkForUpdate(notify: (message: string) => void): void {
  if (checking) return;
  checking = true;
  const done = () => {
    checking = false;
  };
  const current = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.1.0';
  if (typeof GM_xmlhttpRequest !== 'function') {
    done();
    window.open(UPDATE_URL, '_blank');
    return;
  }
  GM_xmlhttpRequest({
    method: 'GET',
    url: UPDATE_URL,
    timeout: 10000,
    onload: (res) => {
      done();
      // A 404/rate-limit body can still contain an old @version;
      // without the status check that read as 已是最新.
      if (res.status < 200 || res.status >= 300) {
        notify('检查更新失败，已打开更新页');
        window.open(UPDATE_URL, '_blank');
        return;
      }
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
      done();
      notify('检查更新失败，已打开更新页');
      window.open(UPDATE_URL, '_blank');
    },
    ontimeout: () => {
      done();
      notify('检查更新超时，已打开更新页');
      window.open(UPDATE_URL, '_blank');
    },
    // Abort (manager/user cancelled the request) previously had
    // no handler, so `checking` stayed true and every later
    // check silently no-oped for the rest of the session. Unlock
    // and report; don't open the update page for a cancellation.
    // (Cast: globals.d.ts does not declare onabort yet.)
    onabort: () => {
      done();
      notify('检查更新已取消');
    },
  } as Parameters<NonNullable<typeof GM_xmlhttpRequest>>[0]);
}
