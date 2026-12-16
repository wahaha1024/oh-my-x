declare const GM_addValueChangeListener: ((key: string, fn: (key: string, oldValue: unknown, newValue: unknown, remote: boolean) => void) => number) | undefined;
declare const GM_addStyle: ((css: string) => HTMLStyleElement) | undefined;
declare const GM_deleteValue: ((key: string) => void) | undefined;
declare const GM_download:
  | ((details: {
      url: string;
      name: string;
      onload?: () => void;
      onerror?: (e: unknown) => void;
      ontimeout?: () => void;
      timeout?: number;
    }) => { abort?: () => void } | void)
  | undefined;
declare const GM_getValue: (<T>(key: string, fallback?: T) => T) | undefined;
declare const GM_info: { script?: { version?: string } } | undefined;
declare const GM_registerMenuCommand: ((name: string, fn: () => void) => void) | undefined;
declare const GM_setValue: ((key: string, value: unknown) => void) | undefined;
declare const GM_xmlhttpRequest:
  | ((details: {
      method: string;
      url: string;
      headers?: Record<string, string>;
      data?: string;
      responseType?: string;
      onload?: (res: {
        status: number;
        response: unknown;
        responseText?: string;
        responseHeaders?: string;
      }) => void;
      onprogress?: (e: { loaded: number; total: number }) => void;
      onerror?: (e: unknown) => void;
      ontimeout?: () => void;
      timeout?: number;
    }) => { abort(): void })
  | undefined;
declare const unsafeWindow: Window & typeof globalThis;
