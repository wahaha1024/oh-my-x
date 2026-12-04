// ==UserScript==
// @name         Oh My X
// @name:zh-CN   Oh My X
// @namespace    https://github.com/wahaha1024
// @version      0.6.0
// @description  A personal X (Twitter) toolkit: local post history, ad/adult-spam filtering, media download, post screenshots, and layout tuning.
// @description:zh-CN 个人向 X 增强工具：本地帖子记录与搜索、广告与黄推过滤、媒体批量下载、帖子截图、栏宽与图片缩放调节。
// @author       YG
// @match        https://x.com/*
// @match        https://m.x.com/*
// @match        https://twitter.com/*
// @grant        GM_addStyle
// @grant        GM_deleteValue
// @grant        GM_download
// @grant        GM_getValue
// @grant        GM_info
// @grant        GM_registerMenuCommand
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      twimg.com
// @connect      video.twimg.com
// @connect      pbs.twimg.com
// @connect      x.com
// @run-at       document-start
// @noframes
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js
// @updateURL    https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js
// @supportURL   https://github.com/wahaha1024/oh-my-x/issues
// ==/UserScript==

"use strict";
(() => {
  // src/core/config.ts
  var STORAGE_KEY = "ohmyx.settings.v1";
  var DEFAULT_SETTINGS = {
    enabled: true,
    theme: "auto",
    language: "zh-CN",
    hotkeys: false,
    badge: { left: -1, top: -1 },
    reading: {
      fontSize: 15,
      lineHeight: 1.6,
      fontFamily: "system",
      contentWidth: 600,
      theme: "follow",
      focusMode: false
    },
    appearance: {
      customCss: "",
      radius: 16,
      density: "comfortable",
      borders: true,
      accent: "#1d9bf0",
      avatar: "circle"
    },
    filter: {
      ads: true,
      adultSpam: true,
      adultSpamLevel: "standard",
      whitelist: [],
      customBlockWords: [],
      excludeWords: [],
      hideForYouTimeline: false,
      hideGrokTweets: false,
      hideSuggestedContent: false,
      retweets: "show",
      quoteTweets: "show",
      highlightWords: []
    },
    download: {
      enabled: true,
      images: true,
      videos: true,
      gifs: true,
      zip: false,
      longPressSelect: true,
      filenameTemplate: "{author}_{postId}_{index}",
      silent: false
    },
    screenshot: {
      enabled: true,
      format: "png",
      quality: 0.92,
      scale: 2
    },
    posts: {
      enabled: true,
      maxRecords: 5e3,
      autoCleanDays: 30,
      recordDetailPage: false
    },
    layout: {
      enabled: false,
      leftWidth: 275,
      rightWidth: 350,
      centerWidth: 600,
      contentWidth: 600,
      imageScale: 1,
      hideSidebar: false,
      hideLeft: false,
      rightGap: 16,
      navDensity: "default",
      hideMetrics: false,
      align: "left",
      fullWidthMedia: false
    }
  };
  var cache = null;
  var listeners = /* @__PURE__ */ new Set();
  function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function merge(base, patch) {
    if (!isObject(base) || !isObject(patch)) return patch === void 0 ? base : patch;
    const out = { ...base };
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in out)) continue;
      out[key] = isObject(out[key]) ? merge(out[key], value) : value;
    }
    return out;
  }
  function getSettings() {
    if (cache) return cache;
    let stored;
    try {
      stored = typeof GM_getValue === "function" ? GM_getValue(STORAGE_KEY, void 0) : void 0;
    } catch {
      stored = void 0;
    }
    cache = merge(DEFAULT_SETTINGS, stored);
    return cache;
  }
  function saveSettings(next) {
    cache = next;
    try {
      if (typeof GM_setValue === "function") GM_setValue(STORAGE_KEY, next);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (err) {
      console.error("[Oh My X] failed to persist settings", err);
    }
    for (const fn of listeners) {
      try {
        fn(next);
      } catch (err) {
        console.error("[Oh My X] settings listener failed", err);
      }
    }
  }
  function updateSettings(patch) {
    const next = merge(getSettings(), patch);
    saveSettings(next);
    return next;
  }
  function patchSection(key, patch) {
    const current = getSettings();
    const next = {
      ...current,
      [key]: isObject(current[key]) ? { ...current[key], ...patch } : patch
    };
    saveSettings(next);
    return next;
  }
  function onSettingsChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  function resetSettings() {
    saveSettings(structuredClone(DEFAULT_SETTINGS));
    return getSettings();
  }
  function exportSettings() {
    return JSON.stringify({ version: 1, exportedAt: Date.now(), settings: getSettings() }, null, 2);
  }
  function importSettings(json) {
    const parsed = JSON.parse(json);
    const next = merge(DEFAULT_SETTINGS, parsed.settings);
    saveSettings(next);
    return next;
  }

  // src/core/network.ts
  var sinks = /* @__PURE__ */ new Set();
  function onTweet(fn) {
    sinks.add(fn);
    return () => sinks.delete(fn);
  }
  var ADULT_HINTS = [
    "onlyfans",
    "fansly",
    "fanvue",
    "nsfw",
    "porn",
    "xxx",
    "18+",
    "成人",
    "约炮",
    "裸聊",
    "福利姬",
    "门槛",
    "电报群",
    "telegram",
    "t\\.me/",
    "vx",
    "微信",
    "加我",
    "私信",
    "包养",
    "外围",
    "楼凤",
    "spa",
    "同城",
    "空降",
    "下海",
    "资源",
    "看片",
    "黄片",
    "线上下单",
    "扫码",
    "二维码",
    "主页看",
    "看我简介",
    "点我主页"
  ];
  var ADULT_HINT_RE = new RegExp(ADULT_HINTS.join("|"), "i");
  function textOf(result) {
    const obj = result;
    return obj?.note_tweet?.note_tweet_results?.result?.text || obj?.legacy?.full_text || "";
  }
  function handleOf(result) {
    const obj = result;
    const user = obj?.core?.user_results?.result;
    const legacy = user?.legacy;
    return {
      author: legacy?.name || user?.core?.name || "",
      handle: legacy?.screen_name || user?.core?.screen_name || ""
    };
  }
  function mediaOf(result) {
    const obj = result;
    const list = obj?.legacy?.extended_entities?.media || obj?.legacy?.entities?.media || [];
    const out = [];
    for (const m of list) {
      if (m.type === "photo" && m.media_url_https) {
        const url = m.media_url_https;
        out.push({ kind: "image", url: `${url}?format=jpg&name=orig`, thumb: `${url}?format=jpg&name=small`, ext: "jpg" });
        continue;
      }
      if (m.type === "video" || m.type === "animated_gif") {
        const variants = m.video_info?.variants || [];
        const mp4 = variants.filter((v) => v.content_type === "video/mp4" && v.url).sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
        if (mp4?.url) {
          out.push({
            kind: m.type === "animated_gif" ? "gif" : "video",
            url: mp4.url,
            thumb: m.media_url_https ? `${m.media_url_https}?format=jpg&name=small` : void 0,
            ext: "mp4",
            durationMs: m.video_info?.duration_millis
          });
        }
      }
    }
    return out;
  }
  function createdAtOf(result) {
    const legacy = result?.legacy;
    if (!legacy?.created_at) return Date.now();
    const parsed = Date.parse(legacy.created_at);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }
  function followersOf(result) {
    const legacy = result?.core?.user_results?.result?.legacy;
    return legacy?.followers_count ?? 0;
  }
  function userCreatedAtOf(result) {
    const legacy = result?.core?.user_results?.result?.legacy;
    if (!legacy?.created_at) return 0;
    const parsed = Date.parse(legacy.created_at);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  function isPromoted(result) {
    const obj = result;
    return Boolean(obj?.promoted_metadata || obj?.legacy?.promoted_metadata);
  }
  function adultSpamReason(result, text, handle) {
    const settings = getSettings().filter;
    if (!settings.adultSpam) return "";
    const whitelist = settings.whitelist.map((h) => h.replace(/^@/, "").toLowerCase());
    if (whitelist.includes(handle.toLowerCase())) return "";
    const hasAdultWord = ADULT_HINT_RE.test(text);
    const hasLink = /https?:\/\/|t\.co\/|t\.me\//i.test(text);
    const followers = followersOf(result);
    const userCreated = userCreatedAtOf(result);
    const accountAgeDays = userCreated ? (Date.now() - userCreated) / 864e5 : 9999;
    const level = settings.adultSpamLevel;
    if (!hasAdultWord && !hasLink) return "";
    let score = 0;
    if (hasAdultWord) score += 2;
    if (hasLink) score += 1;
    if (followers < 50) score += 2;
    else if (followers < 200) score += 1;
    if (accountAgeDays < 30) score += 2;
    else if (accountAgeDays < 180) score += 1;
    if (/\b(dm|私信|加我|门槛|电报|telegram|微信|vx)\b/i.test(text)) score += 2;
    const threshold = level === "conservative" ? 6 : level === "aggressive" ? 3 : 4;
    if (score >= threshold) {
      return `score=${score} followers=${followers} age=${Math.round(accountAgeDays)}d`;
    }
    return "";
  }
  function matchesCustomBlock(text, handle) {
    const { customBlockWords, excludeWords } = getSettings().filter;
    const hay = `${text}
${handle}`.toLowerCase();
    for (const word of [...customBlockWords, ...excludeWords]) {
      const w = word.trim().toLowerCase();
      if (w && hay.includes(w)) return true;
    }
    return false;
  }
  function walkTweets(node, out) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walkTweets(item, out);
      return;
    }
    const obj = node;
    if (obj.__typename === "Tweet" && obj.legacy) {
      out.push(obj);
      return;
    }
    for (const value of Object.values(obj)) walkTweets(value, out);
  }
  function harvestPayload(payload) {
    if (!getSettings().enabled) return;
    const results = [];
    walkTweets(payload, results);
    for (const result of results) {
      const id = String(
        result.rest_id || result.legacy?.id_str || ""
      );
      if (!id) continue;
      const text = textOf(result);
      const { author, handle } = handleOf(result);
      const media = mediaOf(result);
      const promoted = isPromoted(result);
      const spamReason = adultSpamReason(result, text, handle);
      const tweet = {
        id,
        author,
        handle,
        text,
        createdAt: createdAtOf(result),
        media,
        isPromoted: promoted,
        isAdultSpam: Boolean(spamReason),
        spamReason,
        raw: result
      };
      for (const sink of sinks) {
        try {
          sink(tweet);
        } catch (err) {
          console.error("[Oh My X] tweet sink failed", err);
        }
      }
    }
  }
  function tryParse(text) {
    if (!text || text[0] !== "{" && text[0] !== "[") return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  function shouldInspect(url) {
    return url.includes("/graphql/") || url.includes("/i/api/") || url.includes("/2/timeline");
  }
  function pageWindow() {
    return typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  }
  function installNetworkHooks() {
    const win = pageWindow();
    if (win.__omxHooked) return;
    win.__omxHooked = true;
    const originalFetch = win.fetch;
    win.fetch = function patchedFetch(...args) {
      const input = args[0];
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const promise = originalFetch.apply(this, args);
      if (shouldInspect(url)) {
        promise.then((res) => {
          res.clone().text().then((text) => {
            const data = tryParse(text);
            if (data) harvestPayload(data);
          }).catch(() => {
          });
        }).catch(() => {
        });
      }
      return promise;
    };
    const OrigXHR = win.XMLHttpRequest;
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;
    OrigXHR.prototype.open = function patchedOpen(method, url, ...rest) {
      this.__omxUrl = String(url);
      return origOpen.call(this, method, url, ...rest);
    };
    OrigXHR.prototype.send = function patchedSend(...args) {
      this.addEventListener("load", () => {
        const url = this.__omxUrl || "";
        if (!shouldInspect(url)) return;
        try {
          if (!this.responseType || this.responseType === "text") {
            const data = tryParse(this.responseText);
            if (data) harvestPayload(data);
          }
        } catch {
        }
      });
      return origSend.apply(this, args);
    };
  }

  // src/core/styles.ts
  var ROOT_ID = "omx-root";
  var STYLE_ID = "omx-style";
  var LAYOUT_STYLE_ID = "omx-layout-style";
  var BASE_CSS = `
#${ROOT_ID} {
  --omx-bg: #131417;
  --omx-surface: #1a1c21;
  --omx-surface-2: #21242b;
  --omx-line: #2b2e36;
  --omx-line-strong: #3a3e48;
  --omx-text: #e8e9ec;
  --omx-muted: #9aa0ab;
  --omx-faint: #6c727d;
  --omx-accent: #f0a04b;
  --omx-accent-ink: #1a1206;
  --omx-ok: #56b980;
  --omx-warn: #d8a03d;
  --omx-danger: #e5645c;
  --omx-radius: 4px;
  --omx-font: ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --omx-mono: ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace;
  position: fixed;
  z-index: 2147483000;
  right: 18px;
  top: 18px;
  font-family: var(--omx-font);
  font-size: 13px;
  line-height: 1.5;
  color: var(--omx-text);
  -webkit-font-smoothing: antialiased;
}

#${ROOT_ID}[data-theme="light"] {
  --omx-bg: #f7f7f4;
  --omx-surface: #ffffff;
  --omx-surface-2: #f0f0ec;
  --omx-line: #e2e1dc;
  --omx-line-strong: #cfcec8;
  --omx-text: #1b1b19;
  --omx-muted: #66665f;
  --omx-faint: #8a8a82;
  --omx-accent: #b45309;
  --omx-accent-ink: #fff7ed;
  --omx-ok: #2f7d52;
  --omx-warn: #9a6b12;
  --omx-danger: #b3362f;
}

#${ROOT_ID} * { box-sizing: border-box; }

.omx-badge {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  background: var(--omx-surface);
  color: var(--omx-accent);
  border: 1px solid var(--omx-line-strong);
  border-radius: 50%;
  font-family: var(--omx-mono);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.02em;
  cursor: grab;
  user-select: none;
  touch-action: none;
  box-shadow: 0 6px 20px rgba(0,0,0,.28);
  opacity: .42;
  transition: opacity .16s ease, border-color .14s ease, transform .14s ease;
}
.omx-badge:hover,
.omx-badge:focus-visible,
.omx-badge.omx-dragging {
  opacity: 1;
  border-color: var(--omx-accent);
  transform: translateY(-1px);
}
.omx-badge.omx-dragging { cursor: grabbing; transform: none; }
.omx-badge:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 2px; }

.omx-panel {
  position: absolute;
  bottom: 56px;
  width: 392px;
  max-height: min(74vh, 720px);
  display: flex;
  flex-direction: column;
  background: var(--omx-bg);
  border: 1px solid var(--omx-line-strong);
  border-radius: var(--omx-radius);
  box-shadow: 0 18px 48px rgba(0,0,0,.42);
  overflow: hidden;
  animation: omx-in .16s ease-out;
}
.omx-panel[data-side="right"] { right: 0; left: auto; }
.omx-panel[data-side="left"] { left: 0; right: auto; }
.omx-panel[data-vert="up"] { bottom: 56px; top: auto; }
.omx-panel[data-vert="down"] { top: 56px; bottom: auto; }
.omx-panel[hidden] { display: none; }
@keyframes omx-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .omx-panel { animation: none; } }

.omx-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--omx-line);
  background: var(--omx-surface);
}
.omx-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .08em;
  text-transform: uppercase;
  color: var(--omx-muted);
}
.omx-version { font-family: var(--omx-mono); font-size: 11px; color: var(--omx-faint); }
.omx-spacer { flex: 1; }

.omx-tabs { display: flex; gap: 2px; padding: 6px 8px 0; background: var(--omx-surface); }
.omx-tab {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-muted);
  font: inherit;
  font-size: 12px;
  padding: 7px 10px 8px;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.omx-tab[aria-selected="true"] { color: var(--omx-text); border-bottom-color: var(--omx-accent); }
.omx-tab:hover { color: var(--omx-text); }

.omx-body { overflow: auto; padding: 10px 12px 14px; }
.omx-body::-webkit-scrollbar { width: 8px; }
.omx-body::-webkit-scrollbar-thumb { background: var(--omx-line-strong); border-radius: 4px; }

.omx-toolbar { display: flex; gap: 6px; margin-bottom: 8px; }
.omx-input, .omx-select, .omx-textarea {
  width: 100%;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid var(--omx-line);
  border-radius: var(--omx-radius);
  font: inherit;
  font-size: 12px;
  padding: 6px 8px;
}
.omx-input:focus, .omx-select:focus, .omx-textarea:focus {
  outline: none;
  border-color: var(--omx-accent);
}
.omx-textarea { min-height: 64px; resize: vertical; font-family: var(--omx-mono); font-size: 11px; }

.omx-btn {
  appearance: none;
  border: 1px solid var(--omx-line-strong);
  background: var(--omx-surface);
  color: var(--omx-text);
  font: inherit;
  font-size: 12px;
  padding: 5px 10px;
  border-radius: var(--omx-radius);
  cursor: pointer;
  white-space: nowrap;
}
.omx-btn:hover { border-color: var(--omx-accent); }
.omx-btn:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 1px; }
.omx-btn[data-variant="accent"] { background: var(--omx-accent); color: var(--omx-accent-ink); border-color: var(--omx-accent); }
.omx-btn[data-variant="danger"] { color: var(--omx-danger); border-color: var(--omx-line-strong); }
.omx-btn[data-variant="ghost"] { background: transparent; border-color: transparent; color: var(--omx-muted); }
.omx-btn[data-variant="ghost"]:hover { color: var(--omx-text); }

.omx-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.omx-chip {
  appearance: none;
  border: 1px solid var(--omx-line);
  background: transparent;
  color: var(--omx-muted);
  font: inherit;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 999px;
  cursor: pointer;
}
.omx-chip[aria-pressed="true"] { color: var(--omx-accent-ink); background: var(--omx-accent); border-color: var(--omx-accent); }

.omx-list { display: flex; flex-direction: column; }
.omx-item {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  padding: 9px 0;
  border-bottom: 1px solid var(--omx-line);
}
.omx-item:last-child { border-bottom: 0; }
.omx-item-main { min-width: 0; }
.omx-item-head { display: flex; align-items: baseline; gap: 6px; }
.omx-author { font-weight: 600; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.omx-handle { color: var(--omx-faint); font-size: 11px; }
.omx-time { margin-left: auto; color: var(--omx-faint); font-size: 11px; font-family: var(--omx-mono); white-space: nowrap; }
.omx-text {
  margin: 3px 0 0;
  color: var(--omx-muted);
  font-size: 12px;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.omx-note { margin-top: 4px; color: var(--omx-accent); font-size: 11px; }
.omx-mark { background: rgba(240, 160, 75, .35); color: inherit; border-radius: 2px; padding: 0 1px; }

.omx-backtop {
  position: fixed;
  right: 18px;
  bottom: 150px;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--omx-line-strong);
  background: var(--omx-surface);
  color: var(--omx-accent);
  font-size: 18px;
  cursor: pointer;
  opacity: .55;
  box-shadow: 0 6px 20px rgba(0,0,0,.28);
  z-index: 2147482999;
  transition: opacity .15s ease;
}
.omx-backtop:hover { opacity: 1; }
.omx-item-actions { display: flex; flex-direction: column; gap: 3px; align-items: flex-end; }
.omx-icon-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-faint);
  font-size: 13px;
  line-height: 1;
  padding: 3px;
  cursor: pointer;
}
.omx-icon-btn:hover { color: var(--omx-accent); }
.omx-icon-btn[data-active="true"] { color: var(--omx-accent); }

.omx-empty { color: var(--omx-faint); font-size: 12px; padding: 28px 8px; text-align: center; }

.omx-section { margin-bottom: 14px; }
.omx-section-title {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .07em;
  text-transform: uppercase;
  color: var(--omx-faint);
  padding-bottom: 5px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--omx-line);
}
.omx-row { display: flex; align-items: center; gap: 8px; padding: 5px 0; }
.omx-row-label { flex: 1; font-size: 12px; color: var(--omx-text); }
.omx-row-hint { font-size: 11px; color: var(--omx-faint); }

.omx-switch { position: relative; width: 34px; height: 18px; flex: none; }
.omx-switch input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.omx-switch span {
  position: absolute; inset: 0;
  background: var(--omx-surface-2);
  border: 1px solid var(--omx-line-strong);
  border-radius: 999px;
  transition: background .14s ease, border-color .14s ease;
  pointer-events: none;
}
.omx-switch span::after {
  content: "";
  position: absolute; top: 2px; left: 2px;
  width: 12px; height: 12px;
  border-radius: 50%;
  background: var(--omx-muted);
  transition: transform .14s ease, background .14s ease;
}
.omx-switch input:checked + span { background: var(--omx-accent); border-color: var(--omx-accent); }
.omx-switch input:checked + span::after { transform: translateX(16px); background: var(--omx-accent-ink); }
.omx-switch input:focus-visible + span { outline: 2px solid var(--omx-accent); outline-offset: 2px; }

.omx-range { width: 120px; accent-color: var(--omx-accent); }
.omx-range-value { font-family: var(--omx-mono); font-size: 11px; color: var(--omx-muted); min-width: 42px; text-align: right; }

.omx-layout-editor { margin: 6px 0 12px; }
.omx-layout-editor-hint { font-size: 11px; color: var(--omx-faint); margin-bottom: 6px; }
.omx-stage {
  display: flex;
  height: 90px;
  border: 1px solid var(--omx-line-strong);
  border-radius: var(--omx-radius);
  overflow: hidden;
  background: var(--omx-surface);
  user-select: none;
  touch-action: none;
}
.omx-lane {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  overflow: hidden;
  background: var(--omx-surface-2);
  color: var(--omx-muted);
}
.omx-lane[data-lane="center"] { background: var(--omx-surface); }
.omx-lane-name { font-weight: 700; letter-spacing: .04em; color: var(--omx-text); font-size: 11px; }
.omx-lane-val { font-family: var(--omx-mono); font-size: 10px; color: var(--omx-faint); }
.omx-lane-hide {
  position: absolute; top: 4px; right: 4px;
  width: 18px; height: 18px; padding: 0; line-height: 1;
  border: 1px solid var(--omx-line); background: transparent; color: var(--omx-faint);
  border-radius: 3px; cursor: pointer; font-size: 11px;
}
.omx-lane-hide:hover { color: var(--omx-danger); border-color: var(--omx-danger); }
.omx-divider {
  width: 8px;
  flex: none;
  position: relative;
  cursor: col-resize;
  background: var(--omx-line);
}
.omx-divider::after {
  content: "";
  position: absolute; top: 50%; left: 50%;
  width: 3px; height: 30px; transform: translate(-50%, -50%);
  border-radius: 2px;
  background: var(--omx-line-strong);
  transition: background .12s ease;
}
.omx-divider:hover::after, .omx-divider.is-dragging::after { background: var(--omx-accent); }
.omx-lane-gap {
  background: repeating-linear-gradient(45deg, transparent, transparent 5px, rgba(127,127,127,.14) 5px, rgba(127,127,127,.14) 10px);
  color: var(--omx-faint);
}
.omx-hidden-strip { flex: none; width: 6px; background: repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(127,127,127,.25) 3px, rgba(127,127,127,.25) 6px); }

.omx-toast {
  position: fixed;
  right: 18px;
  bottom: 74px;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid var(--omx-line-strong);
  border-left: 3px solid var(--omx-accent);
  border-radius: var(--omx-radius);
  padding: 7px 11px;
  font-size: 12px;
  box-shadow: 0 10px 30px rgba(0,0,0,.35);
  animation: omx-in .14s ease-out;
  z-index: 2147483001;
}

.omx-health {
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--omx-warn);
  background: rgba(216, 160, 61, .12);
  border-bottom: 1px solid var(--omx-line);
}

.omx-hidden-placeholder {
  padding: 6px 16px;
  font-size: 12px;
  color: #71767b;
  background: rgba(127, 127, 127, .08);
  border-bottom: 1px solid rgba(127, 127, 127, .2);
  cursor: pointer;
}
.omx-hidden-placeholder:hover { color: #1d9bf0; }

.omx-inline-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-faint);
  font: inherit;
  font-size: 12px;
  padding: 3px 6px;
  border-radius: var(--omx-radius);
  cursor: pointer;
}
.omx-inline-btn:hover { color: var(--omx-accent); background: var(--omx-surface-2); }

@media (max-width: 520px) {
  #${ROOT_ID} { left: 10px; bottom: 10px; }
  .omx-panel { width: calc(100vw - 20px); }
}
`;
  function installStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const css = BASE_CSS;
    if (typeof GM_addStyle === "function") {
      GM_addStyle(css);
      return;
    }
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }
  function resolveTheme(mode) {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  function applyLayout(layout) {
    const old = document.getElementById(LAYOUT_STYLE_ID);
    if (old) old.remove();
    const root2 = document.documentElement;
    if (!layout.enabled) {
      root2.removeAttribute("data-omx-hide-sidebar");
      root2.removeAttribute("data-omx-hide-left");
      root2.removeAttribute("data-omx-align");
      root2.removeAttribute("data-omx-full-media");
      return;
    }
    root2.setAttribute("data-omx-hide-sidebar", layout.hideSidebar ? "1" : "0");
    root2.setAttribute("data-omx-hide-left", layout.hideLeft ? "1" : "0");
    root2.setAttribute("data-omx-align", layout.align);
    root2.setAttribute("data-omx-full-media", layout.fullWidthMedia ? "1" : "0");
    const css = `
    :root {
      --omx-left-width: ${layout.leftWidth}px;
      --omx-right-width: ${layout.rightWidth}px;
      --omx-center-width: ${layout.centerWidth}px;
      --omx-right-gap: ${layout.rightGap}px;
      --omx-image-scale: ${layout.imageScale};
    }

    /* The layout root is tagged by layout.ts: the smallest ancestor that holds
       both the left nav and the timeline. */
    [data-omx-layout-root] {
      justify-content: flex-start !important;
      align-items: flex-start !important;
      max-width: 100vw !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }
    /* Centre alignment. The sidebar is positioned independently by X, so
       justify:center only centres nav+timeline; pad the root instead so the
       full three-column block is centred. */
    html[data-omx-align="center"]:not([data-omx-hide-sidebar="1"]) [data-omx-layout-root] {
      justify-content: flex-start !important;
      padding-left: max(0px, calc((100vw - var(--omx-left-width) - var(--omx-center-width) - var(--omx-right-width)) / 2)) !important;
    }
    html[data-omx-align="center"][data-omx-hide-left="1"]:not([data-omx-hide-sidebar="1"]) [data-omx-layout-root] {
      padding-left: max(0px, calc((100vw - var(--omx-center-width) - var(--omx-right-width)) / 2)) !important;
    }

    /* Left navigation. */
    header[role="banner"] {
      flex: 0 0 var(--omx-left-width) !important;
      width: var(--omx-left-width) !important;
      min-width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    header[role="banner"] > div,
    header[role="banner"] nav {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }

    /* Center column. */
    main[role="main"] {
      flex: 0 0 auto !important;
      width: var(--omx-center-width) !important;
      max-width: var(--omx-center-width) !important;
    }
    [data-testid="primaryColumn"] {
      width: var(--omx-center-width) !important;
      min-width: 0 !important;
      max-width: var(--omx-center-width) !important;
    }
    /* Right sidebar. */
    [data-testid="sidebarColumn"] {
      flex: 0 0 var(--omx-right-width) !important;
      width: var(--omx-right-width) !important;
      max-width: var(--omx-right-width) !important;
    }

    /* Sidebar hidden: center grows, leaving a tunable gap on the right. */
    html[data-omx-hide-sidebar="1"] [data-testid="sidebarColumn"] { display: none !important; }
    html[data-omx-hide-sidebar="1"] main[role="main"] {
      flex: 1 1 auto !important;
      width: auto !important;
      max-width: calc(100% - var(--omx-left-width) - var(--omx-right-gap)) !important;
    }
    html[data-omx-hide-sidebar="1"] [data-testid="primaryColumn"] {
      width: 100% !important;
      max-width: none !important;
    }

    /* Left nav hidden: center starts at the left edge. */
    html[data-omx-hide-left="1"] header[role="banner"] { display: none !important; }
    html[data-omx-hide-left="1"][data-omx-hide-sidebar="1"] main[role="main"] {
      max-width: calc(100% - var(--omx-right-gap)) !important;
    }

    /* Full-width media: photos fill the (possibly wide) post column. */
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] { max-width: 100% !important; }
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] img { width: 100% !important; height: auto !important; }

    /* Media scaling. */
    [data-testid="tweetPhoto"] img,
    [data-testid="tweetPhoto"] video {
      transform: scale(var(--omx-image-scale));
      transform-origin: center top;
    }
  `;
    const style = document.createElement("style");
    style.id = LAYOUT_STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }
  var READING_STYLE_ID = "omx-reading-style";
  var FONT_STACKS = {
    system: '-apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    pingfang: '"PingFang SC", "Microsoft YaHei", sans-serif',
    yahei: '"Microsoft YaHei", "PingFang SC", sans-serif',
    noto: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    serif: 'Georgia, "Songti SC", "SimSun", serif'
  };
  function applyReading(reading) {
    const old = document.getElementById(READING_STYLE_ID);
    if (old) old.remove();
    const family = FONT_STACKS[reading.fontFamily] ?? FONT_STACKS.system;
    const css = `
    :root {
      --omx-reading-font-size: ${reading.fontSize}px;
      --omx-reading-line-height: ${reading.lineHeight};
      --omx-reading-font-family: ${family};
      --omx-reading-content-width: ${reading.contentWidth}px;
    }
    [data-testid="tweetText"] {
      font-size: var(--omx-reading-font-size) !important;
      line-height: var(--omx-reading-line-height) !important;
      font-family: var(--omx-reading-font-family) !important;
    }
    [data-testid="tweetText"] p { margin-bottom: 0.5em !important; }
    [data-testid="primaryColumn"] > div:first-child > div:last-child {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `;
    const style = document.createElement("style");
    style.id = READING_STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }
  var APPEARANCE_STYLE_ID = "omx-appearance-style";
  var CUSTOM_CSS_ID = "omx-custom-css";
  function applyAppearance(a) {
    const old = document.getElementById(APPEARANCE_STYLE_ID);
    if (old) old.remove();
    const css = `
    :root { --omx-ui-accent: ${a.accent}; }
    [data-testid="tweetPhoto"] img,
    [data-testid="tweetPhoto"] video { border-radius: ${a.radius}px !important; }
    ${a.density === "compact" ? '[data-testid="cellInnerDiv"] article { padding-top: 8px !important; padding-bottom: 8px !important; }' : ""}
    ${a.borders ? "" : '[data-testid="cellInnerDiv"] { border-bottom: 0 !important; }'}
    [data-testid="Tweet-User-Avatar"] img,
    [data-testid="UserAvatar-Container"] img { border-radius: ${a.avatar === "rounded" ? "12px" : "50%"} !important; }
    [data-testid="primaryColumn"] a[href]:not([role="link"]) { color: var(--omx-ui-accent); }
    [data-testid="primaryColumn"] [role="tab"][aria-selected="true"] { color: var(--omx-ui-accent) !important; }
  `;
    const style = document.createElement("style");
    style.id = APPEARANCE_STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
    const custom = document.getElementById(CUSTOM_CSS_ID);
    if (custom) custom.remove();
    if (a.customCss.trim()) {
      const s = document.createElement("style");
      s.id = CUSTOM_CSS_ID;
      s.textContent = a.customCss;
      (document.head || document.documentElement).appendChild(s);
    }
  }

  // src/core/utils.ts
  function throttle(fn, wait) {
    let last = 0;
    let timer = null;
    let lastArgs = null;
    const run = () => {
      last = Date.now();
      timer = null;
      if (lastArgs) {
        fn(...lastArgs);
        lastArgs = null;
      }
    };
    return ((...args) => {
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
    });
  }
  function debounce(fn, wait) {
    let timer = null;
    return ((...args) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, wait);
    });
  }
  function onReady(fn) {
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
  function formatRelativeTime(ts, now = Date.now()) {
    const diff = Math.max(0, now - ts);
    const min = 6e4;
    const hour = 60 * min;
    const day = 24 * hour;
    if (diff < min) return "刚刚";
    if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
    if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
    if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function safeFilename(name) {
    return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 180);
  }
  function renderFilename(template, vars) {
    return template.replace(
      /\{(\w+)\}/g,
      (_m, key) => key in vars ? String(vars[key]) : `{${key}}`
    );
  }
  function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }
  function isTypingTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
  }

  // src/features/filter.ts
  var HIDDEN_ATTR = "data-omx-hidden";
  var PROMOTED_LABELS = ["Promoted", "推广", "廣告", "广告", "Ad", "プロモーション", "프로모션"];
  var FILTERED_IDS = /* @__PURE__ */ new Set();
  var HIDDEN_NODES = /* @__PURE__ */ new WeakSet();
  var hiddenStats = {};
  var REASON_LABEL = {
    ad: "广告",
    "adult-spam": "黄推",
    "network-adult-spam": "黄推",
    "custom-word": "关键词",
    grok: "Grok",
    retweet: "转推",
    quote: "引用"
  };
  function getHiddenStats() {
    return { ...hiddenStats };
  }
  function isRetweet(article) {
    const ctx = article.querySelector('[data-testid="socialContext"]');
    return /retweeted|转推了|轉推了|转发|リポスト|리트윗/i.test(ctx?.textContent || "");
  }
  function hasQuote(article) {
    return article.querySelectorAll('[data-testid="tweetText"]').length > 1;
  }
  function cellOf(article) {
    return article.closest('[data-testid="cellInnerDiv"]') || article.closest("article");
  }
  function hideCell(cell, reason) {
    if (HIDDEN_NODES.has(cell)) return;
    HIDDEN_NODES.add(cell);
    cell.setAttribute(HIDDEN_ATTR, reason);
    cell.style.setProperty("display", "none", "important");
    hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;
    const parent = cell.parentElement;
    if (parent && !cell.previousElementSibling?.classList.contains("omx-hidden-placeholder")) {
      const ph = document.createElement("div");
      ph.className = "omx-hidden-placeholder";
      ph.textContent = `已隐藏（${REASON_LABEL[reason] || reason}），点击查看`;
      ph.addEventListener("click", () => {
        cell.style.removeProperty("display");
        cell.removeAttribute(HIDDEN_ATTR);
        HIDDEN_NODES.delete(cell);
        ph.remove();
      });
      parent.insertBefore(ph, cell);
    }
  }
  function tweetIdOf(article) {
    const link = article.querySelector('a[href*="/status/"]');
    const match = link?.href.match(/\/status\/(\d+)/);
    return match?.[1] ?? "";
  }
  function articleText(article) {
    const node = article.querySelector('[data-testid="tweetText"]');
    return node?.innerText ?? "";
  }
  function handleOf2(article) {
    const node = article.querySelector('[data-testid="User-Name"]');
    const match = node?.innerText.match(/@([A-Za-z0-9_]+)/);
    return match?.[1] ?? "";
  }
  function isPromotedCell(article) {
    if (article.querySelector('[data-testid="placementTracking"]')) return true;
    const candidates = article.querySelectorAll('[data-testid="socialContext"], span, div');
    for (const el of Array.from(candidates).slice(0, 40)) {
      const text = (el.innerText || "").trim();
      if (text.length > 0 && text.length < 24 && PROMOTED_LABELS.some((label) => text === label || text.includes(label))) {
        return true;
      }
    }
    return false;
  }
  var DOM_ADULT_RE = /(onlyfans|fansly|fanvue|nsfw|porn|18\+|成人|约炮|裸聊|福利姬|门槛|电报|telegram|加我|私信|包养|外围|楼凤|空降|看片|黄片|主页看|点我主页|看我简介)/i;
  var DOM_CONTACT_RE = /(t\.me\/|https?:\/\/|vx|微信|扫码|二维码|telegram)/i;
  function domAdultSpam(text, handle) {
    const settings = getSettings().filter;
    const whitelist = settings.whitelist.map((h) => h.replace(/^@/, "").toLowerCase());
    if (whitelist.includes(handle.toLowerCase())) return false;
    if (!DOM_ADULT_RE.test(text)) return false;
    if (settings.adultSpamLevel === "aggressive") return true;
    return DOM_CONTACT_RE.test(text);
  }
  function shouldHide(article) {
    const settings = getSettings();
    if (!settings.enabled) return "";
    const id = tweetIdOf(article);
    if (id && FILTERED_IDS.has(id)) return "network-adult-spam";
    const text = articleText(article);
    const handle = handleOf2(article);
    if (settings.filter.ads && isPromotedCell(article)) return "ad";
    if (settings.filter.hideGrokTweets && article.querySelector('a[href^="/i/grok/share/"]')) return "grok";
    if (settings.filter.retweets === "hide" && isRetweet(article)) return "retweet";
    if (settings.filter.quoteTweets === "hide" && hasQuote(article)) return "quote";
    if (matchesCustomBlock(text, handle)) return "custom-word";
    if (settings.filter.adultSpam && domAdultSpam(text, handle)) return "adult-spam";
    return "";
  }
  function scan(root2) {
    const articles = root2.querySelectorAll('article[data-testid="tweet"], article[role="article"]');
    for (const article of articles) {
      const reason = shouldHide(article);
      if (!reason) continue;
      const cell = cellOf(article);
      if (cell) hideCell(cell, reason);
    }
  }
  var observer = null;
  function startFiltering() {
    const run = debounce(() => scan(document), 120);
    run();
    if (observer) observer.disconnect();
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.addedNodes.length) {
          run();
          return;
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    onTweet((tweet) => {
      const settings = getSettings();
      if (!settings.enabled) return;
      if (tweet.isPromoted && settings.filter.ads) {
        FILTERED_IDS.add(tweet.id);
        hideById(tweet.id, "ad");
        return;
      }
      if (tweet.isAdultSpam && settings.filter.adultSpam) {
        FILTERED_IDS.add(tweet.id);
        hideById(tweet.id, "adult-spam");
        return;
      }
      if (matchesCustomBlock(tweet.text, tweet.handle)) {
        FILTERED_IDS.add(tweet.id);
        hideById(tweet.id, "custom-word");
      }
    });
    onSettingsChange(() => {
      run();
    });
  }
  function hideById(id, reason) {
    const links = document.querySelectorAll(`a[href*="/status/${id}"]`);
    for (const link of links) {
      const article = link.closest("article");
      if (!article) continue;
      const cell = cellOf(article);
      if (cell) hideCell(cell, reason);
    }
  }

  // src/features/layout.ts
  var ROOT_ATTR = "data-omx-layout-root";
  function markLayoutRoot() {
    const header = document.querySelector('header[role="banner"]');
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    if (!header || !primary) return;
    let node = primary;
    while (node && !node.contains(header)) node = node.parentElement;
    if (!node) return;
    const sidebar = document.querySelector('[data-testid="sidebarColumn"]');
    if (sidebar && !node.contains(sidebar)) {
      let outer = node;
      while (outer && outer.parentElement && outer.parentElement !== document.body && outer.parentElement.contains(sidebar)) {
        outer = outer.parentElement;
      }
      if (outer && outer !== document.body && outer !== document.documentElement && outer.contains(sidebar)) {
        node = outer;
      }
    }
    if (node === document.body || node === document.documentElement) return;
    for (const el of document.querySelectorAll(`[${ROOT_ATTR}]`)) {
      if (el !== node) el.removeAttribute(ROOT_ATTR);
    }
    if (!node.hasAttribute(ROOT_ATTR)) node.setAttribute(ROOT_ATTR, "1");
  }
  function startLayout() {
    applyLayout(getSettings().layout);
    markLayoutRoot();
    const refresh = throttle(() => {
      if (getSettings().layout.enabled) markLayoutRoot();
    }, 400);
    const observer2 = new MutationObserver(refresh);
    observer2.observe(document.documentElement, { childList: true, subtree: true });
    onSettingsChange((settings) => {
      applyLayout(settings.layout);
      if (settings.layout.enabled) markLayoutRoot();
    });
  }

  // src/features/appearance.ts
  function startAppearance() {
    applyAppearance(getSettings().appearance);
    onSettingsChange((settings) => applyAppearance(settings.appearance));
  }

  // src/core/store.ts
  var DB_NAME = "oh-my-x";
  var DB_VERSION = 2;
  var STORE_POSTS = "posts";
  var STORE_DOWNLOADS = "downloads";
  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_POSTS)) {
          const store = db.createObjectStore(STORE_POSTS, { keyPath: "id" });
          store.createIndex("capturedAt", "capturedAt");
          store.createIndex("author", "author");
        }
        if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
          db.createObjectStore(STORE_DOWNLOADS, { keyPath: "url" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  function tx(mode, fn) {
    return openDb().then(
      (db) => new Promise((resolve, reject) => {
        const t2 = db.transaction(STORE_POSTS, mode);
        const req = fn(t2.objectStore(STORE_POSTS));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
    );
  }
  async function putPost(record) {
    await tx("readwrite", (store) => store.put(record));
  }
  async function getPost(id) {
    return tx("readonly", (store) => store.get(id));
  }
  async function getAllPosts() {
    return tx("readonly", (store) => store.getAll());
  }
  async function deletePost(id) {
    await tx("readwrite", (store) => store.delete(id));
  }
  async function trimPosts(max) {
    const all = await getAllPosts();
    if (all.length <= max) return;
    const removable = all.filter((p) => !p.pinned && !p.favorite).sort((a, b) => a.capturedAt - b.capturedAt);
    const overflow = all.length - max;
    for (let i = 0; i < Math.min(overflow, removable.length); i += 1) {
      await deletePost(removable[i].id);
    }
  }
  async function autoClean(days) {
    if (days <= 0) return;
    const cutoff = Date.now() - days * 864e5;
    const all = await getAllPosts();
    for (const p of all) {
      if (!p.pinned && !p.favorite && p.capturedAt < cutoff) {
        await deletePost(p.id);
      }
    }
  }
  async function recordDownload(url, postId, name) {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const t2 = db.transaction(STORE_DOWNLOADS, "readwrite");
      t2.objectStore(STORE_DOWNLOADS).put({ url, postId, name, at: Date.now() });
      t2.oncomplete = () => resolve();
      t2.onerror = () => reject(t2.error);
    });
  }
  async function exportAll() {
    const all = await getAllPosts();
    return JSON.stringify({ version: 1, exportedAt: Date.now(), posts: all }, null, 2);
  }
  async function importAll(json) {
    const parsed = JSON.parse(json);
    const posts = Array.isArray(parsed.posts) ? parsed.posts : [];
    let n = 0;
    for (const p of posts) {
      if (p && typeof p.id === "string") {
        await putPost(p);
        n += 1;
      }
    }
    return n;
  }

  // src/features/posts.ts
  var seen = /* @__PURE__ */ new Map();
  var pending = /* @__PURE__ */ new Map();
  function sourceOfPath() {
    const path = location.pathname;
    if (path === "/" || path === "/home") return "home";
    if (path.startsWith("/explore")) return "explore";
    if (path.startsWith("/search")) return "search";
    if (path.startsWith("/i/bookmarks")) return "bookmarks";
    if (path.startsWith("/i/history/likes")) return "likes";
    if (path.startsWith("/notifications")) return "notifications";
    if (path.startsWith("/i/lists")) return "lists";
    if (/^\/[A-Za-z0-9_]+\/status\//.test(path)) return "detail";
    if (/^\/[A-Za-z0-9_]+$/.test(path)) return "profile";
    return "other";
  }
  function toRecord(tweet) {
    return {
      id: tweet.id,
      author: tweet.author,
      handle: tweet.handle,
      text: tweet.text,
      createdAt: tweet.createdAt,
      capturedAt: Date.now(),
      source: sourceOfPath(),
      url: `https://x.com/${tweet.handle || "i"}/status/${tweet.id}`,
      media: tweet.media,
      favorite: false,
      pinned: false,
      note: "",
      quickGone: false
    };
  }
  var flush = debounce(async () => {
    const settings = getSettings().posts;
    if (!settings.enabled) return;
    const records = Array.from(pending.values());
    pending.clear();
    for (const record of records) {
      try {
        await putPost(record);
      } catch (err) {
        console.error("[Oh My X] failed to store post", err);
      }
    }
    await trimPosts(settings.maxRecords);
  }, 800);
  function startPostCapture() {
    onTweet((tweet) => {
      const settings = getSettings();
      if (!settings.enabled || !settings.posts.enabled) return;
      if (settings.filter.ads && tweet.isPromoted) return;
      if (settings.filter.adultSpam && tweet.isAdultSpam) return;
      if (sourceOfPath() === "detail" && !settings.posts.recordDetailPage) return;
      const now = Date.now();
      const state = seen.get(tweet.id);
      if (state) {
        state.lastSeen = now;
        return;
      }
      seen.set(tweet.id, { firstSeen: now, lastSeen: now });
      if (!pending.has(tweet.id)) pending.set(tweet.id, toRecord(tweet));
      flush();
      if (sourceOfPath() === "home") {
        setTimeout(() => {
          if (document.querySelector(`a[href*="/status/${tweet.id}"]`)) return;
          void getPost(tweet.id).then((rec) => {
            if (rec) void putPost({ ...rec, quickGone: true });
          });
        }, 3200);
      }
    });
    const cleanupTimer = setInterval(() => {
      const settings = getSettings().posts;
      if (settings.autoCleanDays > 0) void autoClean(settings.autoCleanDays);
    }, 6 * 60 * 60 * 1e3);
    void cleanupTimer;
  }

  // src/features/reading.ts
  function startReading() {
    applyReading(getSettings().reading);
    onSettingsChange((settings) => applyReading(settings.reading));
  }

  // src/features/x-tweaks.ts
  var STYLE_ID2 = "omx-tweaks-style";
  var CSS = `
  html[data-omx-nav="comfortable"] header[role="banner"] nav > a,
  html[data-omx-nav="comfortable"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="compact"] header[role="banner"] nav > a,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"] {
    padding-top: 0 !important;
    padding-bottom: 0 !important;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav > a > div,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"] > div {
    padding-top: 6px !important;
    padding-bottom: 6px !important;
  }

  html[data-omx-hide-metrics="1"] [data-testid="tweet"] [role="group"] [data-testid="app-text-transition-container"] {
    display: none !important;
  }

  html[data-omx-hide-suggested="1"] [data-testid="primaryColumn"] aside[role="complementary"] {
    display: none !important;
  }

  [data-omx-foryou="1"] { display: none !important; }

  /* 专注模式：只留时间线 */
  html[data-omx-focus="1"] [data-testid="sidebarColumn"] { display: none !important; }
  html[data-omx-focus="1"] header[role="banner"] { width: 88px !important; }
  html[data-omx-focus="1"] header[role="banner"] nav a span,
  html[data-omx-focus="1"] header[role="banner"] nav [dir="ltr"] span { display: none !important; }
  html[data-omx-focus="1"] [data-testid="SideNav_NewTweet_Button"] { display: none !important; }

  /* 页面主题 */
  html[data-omx-page-theme="paper"] body,
  html[data-omx-page-theme="paper"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="paper"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="paper"] header[role="banner"] { background: #f5f0e6 !important; }
  html[data-omx-page-theme="paper"] [data-testid="tweetText"],
  html[data-omx-page-theme="paper"] [data-testid="User-Name"] { color: #3a3226 !important; }
  html[data-omx-page-theme="oled"] body,
  html[data-omx-page-theme="oled"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="oled"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="oled"] header[role="banner"] { background: #000 !important; }

  /* 引用推文弱化 */
  article [data-testid="tweet"] [data-testid="tweetText"] { opacity: .82; }
`;
  var FOR_YOU_RE = /^(For you|为你|為你|为你推荐|推薦|推荐|おすすめ|추천)/i;
  function installCss() {
    if (document.getElementById(STYLE_ID2)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID2;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }
  function switchToFollowing() {
    if (!getSettings().filter.hideForYouTimeline) return;
    if (location.pathname !== "/home" && location.pathname !== "/") return;
    for (const list of document.querySelectorAll('div[role="tablist"]')) {
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      const forYou = tabs.find((tab) => FOR_YOU_RE.test((tab.textContent || "").trim()));
      if (!forYou) continue;
      forYou.setAttribute("data-omx-foryou", "1");
      if (forYou.getAttribute("aria-selected") === "true") {
        const index = tabs.indexOf(forYou);
        const next = tabs[index + 1] ?? tabs[index - 1];
        if (next && next !== forYou) next.click();
      }
      break;
    }
  }
  function apply() {
    const s = getSettings();
    const root2 = document.documentElement;
    root2.setAttribute("data-omx-nav", s.layout.navDensity);
    root2.setAttribute("data-omx-hide-metrics", s.layout.hideMetrics ? "1" : "0");
    root2.setAttribute("data-omx-hide-suggested", s.filter.hideSuggestedContent ? "1" : "0");
    root2.setAttribute("data-omx-focus", s.reading.focusMode ? "1" : "0");
    root2.setAttribute("data-omx-page-theme", s.reading.theme);
    if (!s.filter.hideForYouTimeline) {
      for (const el of document.querySelectorAll("[data-omx-foryou]")) el.removeAttribute("data-omx-foryou");
    } else {
      switchToFollowing();
    }
  }
  function startXTweaks() {
    installCss();
    apply();
    onSettingsChange(apply);
    const tick = throttle(() => {
      if (getSettings().filter.hideForYouTimeline) switchToFollowing();
    }, 700);
    const observer2 = new MutationObserver(tick);
    observer2.observe(document.documentElement, { childList: true, subtree: true });
  }

  // src/core/i18n.ts
  var ZH = {
    "app.name": "Oh My X",
    "tab.posts": "记录",
    "tab.settings": "设置",
    "tab.about": "关于",
    "badge.open": "打开 Oh My X 面板",
    "badge.close": "关闭面板",
    "posts.empty": "还没有记录。浏览时间线后，帖子会自动出现在这里。",
    "posts.search": "搜索作者、正文或备注…",
    "posts.filter.all": "全部",
    "posts.filter.favorite": "收藏",
    "posts.filter.pinned": "置顶",
    "posts.filter.quick": "快速消失",
    "posts.filter.note": "有备注",
    "posts.filter.readLater": "稍后读",
    "posts.hiddenStats": "本次已隐藏 {n} 条内容",
    "posts.sort.captured": "最近抓取",
    "posts.sort.viewed": "最近浏览",
    "posts.sort.author": "按作者",
    "posts.count": "{n} 条记录",
    "posts.favorite": "收藏",
    "posts.unfavorite": "取消收藏",
    "posts.pin": "置顶",
    "posts.unpin": "取消置顶",
    "posts.note": "备注",
    "posts.note.placeholder": "写点备注…",
    "posts.open": "打开原帖",
    "posts.clear": "清空记录",
    "posts.export": "导出 JSON",
    "posts.import": "导入 JSON",
    "posts.cleared": "记录已清空",
    "settings.section.general": "常规",
    "settings.section.reading": "阅读排版",
    "settings.section.appearance": "外观",
    "settings.appearance.density": "密度",
    "settings.appearance.density.comfortable": "舒适",
    "settings.appearance.density.compact": "紧凑",
    "settings.appearance.borders": "显示分隔线",
    "settings.appearance.radius": "图片圆角",
    "settings.appearance.avatar": "头像形状",
    "settings.appearance.avatar.circle": "圆形",
    "settings.appearance.avatar.rounded": "圆角方形",
    "settings.appearance.accent": "强调色",
    "settings.appearance.customCss": "自定义 CSS",
    "settings.search": "搜索设置…",
    "settings.hotkeys": "浏览快捷键（d 下载 / s 截图）",
    "settings.reading.fontSize": "正文字号",
    "settings.reading.lineHeight": "行高",
    "settings.reading.fontFamily": "正文字体",
    "settings.reading.font.system": "系统默认",
    "settings.reading.font.serif": "衬线（宋体）",
    "settings.reading.contentWidth": "正文宽度",
    "settings.reading.theme": "页面主题",
    "settings.reading.theme.follow": "跟随 X",
    "settings.reading.theme.paper": "纸张（暖色）",
    "settings.reading.theme.oled": "OLED 纯黑",
    "settings.reading.focus": "专注模式",
    "settings.preset.reading": "阅读模式",
    "settings.preset.minimal": "极简模式",
    "settings.preset.default": "默认",
    "settings.io.export": "导出设置",
    "settings.io.import": "导入设置",
    "settings.io.failed": "设置文件无效",
    "health.warning": "X 界面可能已改版，部分布局或排版未生效。",
    "settings.section.filter": "过滤净化",
    "settings.section.download": "媒体下载",
    "settings.section.screenshot": "帖子截图",
    "settings.section.posts": "本地记录",
    "settings.section.layout": "布局调节",
    "settings.enabled": "启用脚本",
    "settings.theme": "主题",
    "settings.theme.auto": "跟随系统",
    "settings.theme.dark": "深色",
    "settings.theme.light": "亮色",
    "settings.language": "界面语言",
    "settings.filter.ads": "隐藏广告",
    "settings.filter.adultSpam": "过滤黄推",
    "settings.filter.level": "过滤强度",
    "settings.filter.level.conservative": "保守",
    "settings.filter.level.standard": "标准",
    "settings.filter.level.aggressive": "激进",
    "settings.filter.whitelist": "账号白名单（每行一个 @handle）",
    "settings.filter.blockWords": "屏蔽词（每行一个）",
    "settings.filter.excludeWords": "排除词（命中即隐藏）",
    "settings.filter.retweets": "转推",
    "settings.filter.quotes": "引用推文",
    "settings.filter.highlight": "高亮词（每行一个）",
    "settings.mode.show": "显示",
    "settings.mode.hide": "隐藏",
    "settings.filter.forYou": "隐藏「为你」时间线（默认「正在关注」+ 最新）",
    "settings.filter.grok": "隐藏 Grok 推文",
    "settings.filter.suggested": "隐藏推荐内容",
    "settings.download.enabled": "启用下载按钮",
    "settings.download.images": "图片",
    "settings.download.videos": "视频",
    "settings.download.gifs": "GIF",
    "settings.download.zip": "打包 ZIP",
    "settings.download.longPress": "长按选择媒体",
    "settings.download.template": "文件名模板",
    "settings.download.silent": "静默下载（不显示提示）",
    "settings.screenshot.enabled": "启用帖子截图",
    "settings.screenshot.format": "格式",
    "settings.screenshot.quality": "JPEG 质量",
    "settings.screenshot.scale": "导出倍率",
    "settings.posts.enabled": "记录浏览过的帖子",
    "settings.posts.max": "最大记录数",
    "settings.posts.cleanDays": "自动清理天数（0 关闭）",
    "settings.posts.detail": "记录详情页",
    "settings.layout.enabled": "启用布局调节",
    "settings.layout.left": "左栏宽度",
    "settings.layout.right": "右栏宽度",
    "settings.layout.center": "中栏宽度",
    "settings.layout.content": "正文最大宽度",
    "settings.layout.image": "图片缩放",
    "settings.layout.hideSidebar": "隐藏右侧栏",
    "settings.layout.hideLeft": "隐藏左侧栏",
    "settings.layout.editor": "拖动分割线调整占比",
    "settings.layout.gap": "正文右侧距离",
    "settings.layout.gap.hint": "隐藏右侧栏后，正文右边缘到窗口右边的距离",
    "settings.layout.navDensity": "导航密度",
    "settings.layout.navDensity.default": "默认",
    "settings.layout.navDensity.comfortable": "舒适",
    "settings.layout.navDensity.compact": "紧凑",
    "settings.layout.metrics": "隐藏互动数字",
    "settings.layout.align": "整体对齐",
    "settings.layout.align.left": "左对齐",
    "settings.layout.align.center": "居中",
    "settings.layout.fullMedia": "图片撑满主列",
    "settings.reset": "恢复默认设置",
    "settings.saved": "已保存",
    "action.download": "下载媒体",
    "action.screenshot": "保存帖子截图",
    "action.copy": "复制正文",
    "action.copied": "已复制",
    "action.copyFailed": "复制失败",
    "action.readLater": "稍后读",
    "action.savedReadLater": "已加入稍后读",
    "action.copyText": "复制文本",
    "action.copyLink": "复制链接",
    "action.backTop": "回到顶部",
    "action.translate": "翻译",
    "action.downloading": "正在下载 {n} 个媒体…",
    "action.done": "完成",
    "action.failed": "失败",
    "action.noMedia": "这条帖子没有可下载的媒体",
    "action.capturing": "正在生成截图…",
    "action.captureFailed": "截图失败",
    "about.version": "版本",
    "about.note": "数据保存在本地，不上传任何服务器。",
    "toast.filtered": "已过滤 {n} 条内容",
    "toast.saved": "已保存"
  };
  var EN = {
    "app.name": "Oh My X",
    "tab.posts": "Posts",
    "tab.settings": "Settings",
    "tab.about": "About",
    "badge.open": "Open Oh My X panel",
    "badge.close": "Close panel",
    "posts.empty": "Nothing captured yet. Posts you scroll past will show up here.",
    "posts.search": "Search author, text, or note…",
    "posts.filter.all": "All",
    "posts.filter.favorite": "Favorites",
    "posts.filter.pinned": "Pinned",
    "posts.filter.quick": "Quick-gone",
    "posts.filter.note": "With note",
    "posts.filter.readLater": "Read later",
    "posts.hiddenStats": "{n} items hidden this session",
    "posts.sort.captured": "Recently captured",
    "posts.sort.viewed": "Recently viewed",
    "posts.sort.author": "By author",
    "posts.count": "{n} records",
    "posts.favorite": "Favorite",
    "posts.unfavorite": "Unfavorite",
    "posts.pin": "Pin",
    "posts.unpin": "Unpin",
    "posts.note": "Note",
    "posts.note.placeholder": "Add a note…",
    "posts.open": "Open post",
    "posts.clear": "Clear records",
    "posts.export": "Export JSON",
    "posts.import": "Import JSON",
    "posts.cleared": "Records cleared",
    "settings.section.general": "General",
    "settings.section.reading": "Reading",
    "settings.section.appearance": "Appearance",
    "settings.appearance.density": "Density",
    "settings.appearance.density.comfortable": "Comfortable",
    "settings.appearance.density.compact": "Compact",
    "settings.appearance.borders": "Show dividers",
    "settings.appearance.radius": "Media radius",
    "settings.appearance.avatar": "Avatar shape",
    "settings.appearance.avatar.circle": "Circle",
    "settings.appearance.avatar.rounded": "Rounded",
    "settings.appearance.accent": "Accent color",
    "settings.appearance.customCss": "Custom CSS",
    "settings.search": "Search settings…",
    "settings.hotkeys": "Browsing hotkeys (d download / s screenshot)",
    "settings.reading.fontSize": "Text size",
    "settings.reading.lineHeight": "Line height",
    "settings.reading.fontFamily": "Text font",
    "settings.reading.font.system": "System",
    "settings.reading.font.serif": "Serif",
    "settings.reading.contentWidth": "Text width",
    "settings.reading.theme": "Page theme",
    "settings.reading.theme.follow": "Follow X",
    "settings.reading.theme.paper": "Paper (warm)",
    "settings.reading.theme.oled": "OLED black",
    "settings.reading.focus": "Focus mode",
    "settings.preset.reading": "Reading mode",
    "settings.preset.minimal": "Minimal mode",
    "settings.preset.default": "Default",
    "settings.io.export": "Export settings",
    "settings.io.import": "Import settings",
    "settings.io.failed": "Invalid settings file",
    "health.warning": "The X UI may have changed; some layout or typography is inactive.",
    "settings.section.filter": "Filtering",
    "settings.section.download": "Downloads",
    "settings.section.screenshot": "Screenshots",
    "settings.section.posts": "Local records",
    "settings.section.layout": "Layout",
    "settings.enabled": "Enable script",
    "settings.theme": "Theme",
    "settings.theme.auto": "System",
    "settings.theme.dark": "Dark",
    "settings.theme.light": "Light",
    "settings.language": "Language",
    "settings.filter.ads": "Hide ads",
    "settings.filter.adultSpam": "Filter adult spam",
    "settings.filter.level": "Filter strength",
    "settings.filter.level.conservative": "Conservative",
    "settings.filter.level.standard": "Standard",
    "settings.filter.level.aggressive": "Aggressive",
    "settings.filter.whitelist": "Whitelist (one @handle per line)",
    "settings.filter.blockWords": "Block words (one per line)",
    "settings.filter.excludeWords": "Exclude words (hide on match)",
    "settings.filter.retweets": "Retweets",
    "settings.filter.quotes": "Quote tweets",
    "settings.filter.highlight": "Highlight words (one per line)",
    "settings.mode.show": "Show",
    "settings.mode.hide": "Hide",
    "settings.filter.forYou": "Hide the For you timeline (default to Following)",
    "settings.filter.grok": "Hide Grok tweets",
    "settings.filter.suggested": "Hide suggested content",
    "settings.download.enabled": "Enable download button",
    "settings.download.images": "Images",
    "settings.download.videos": "Videos",
    "settings.download.gifs": "GIFs",
    "settings.download.zip": "Pack as ZIP",
    "settings.download.longPress": "Long-press to select media",
    "settings.download.template": "Filename template",
    "settings.download.silent": "Silent download",
    "settings.screenshot.enabled": "Enable post screenshot",
    "settings.screenshot.format": "Format",
    "settings.screenshot.quality": "JPEG quality",
    "settings.screenshot.scale": "Export scale",
    "settings.posts.enabled": "Record viewed posts",
    "settings.posts.max": "Max records",
    "settings.posts.cleanDays": "Auto-clean days (0 = off)",
    "settings.posts.detail": "Record detail pages",
    "settings.layout.enabled": "Enable layout tuning",
    "settings.layout.left": "Left column width",
    "settings.layout.right": "Right column width",
    "settings.layout.center": "Center column width",
    "settings.layout.content": "Content max width",
    "settings.layout.image": "Image scale",
    "settings.layout.hideSidebar": "Hide right sidebar",
    "settings.layout.hideLeft": "Hide left sidebar",
    "settings.layout.editor": "Drag the dividers to set column ratios",
    "settings.layout.gap": "Right margin",
    "settings.layout.gap.hint": "Gap from the post column to the right edge when the sidebar is hidden",
    "settings.layout.navDensity": "Nav density",
    "settings.layout.navDensity.default": "Default",
    "settings.layout.navDensity.comfortable": "Comfortable",
    "settings.layout.navDensity.compact": "Compact",
    "settings.layout.metrics": "Hide interaction counts",
    "settings.layout.align": "Alignment",
    "settings.layout.align.left": "Left",
    "settings.layout.align.center": "Center",
    "settings.layout.fullMedia": "Full-width media",
    "settings.reset": "Reset settings",
    "settings.saved": "Saved",
    "action.download": "Download media",
    "action.screenshot": "Save post screenshot",
    "action.copy": "Copy text",
    "action.copied": "Copied",
    "action.copyFailed": "Copy failed",
    "action.readLater": "Read later",
    "action.savedReadLater": "Saved to read later",
    "action.copyText": "Copy text",
    "action.copyLink": "Copy link",
    "action.backTop": "Back to top",
    "action.translate": "Translate",
    "action.downloading": "Downloading {n} media…",
    "action.done": "Done",
    "action.failed": "Failed",
    "action.noMedia": "No downloadable media in this post",
    "action.capturing": "Rendering screenshot…",
    "action.captureFailed": "Screenshot failed",
    "about.version": "Version",
    "about.note": "All data stays local. Nothing is uploaded.",
    "toast.filtered": "Filtered {n} items",
    "toast.saved": "Saved"
  };
  var DICTS = { "zh-CN": ZH, en: EN };
  function t(key, vars) {
    const lang = getSettings().language;
    const dict = DICTS[lang] ?? ZH;
    let out = dict[key] ?? ZH[key] ?? key;
    if (vars) {
      out = out.replace(/\{(\w+)\}/g, (_m, k) => k in vars ? String(vars[k]) : `{${k}}`);
    }
    return out;
  }

  // src/ui/posts-view.ts
  var filter = "all";
  var sort = "captured";
  var query = "";
  function matches(post) {
    if (filter === "favorite" && !post.favorite) return false;
    if (filter === "pinned" && !post.pinned) return false;
    if (filter === "quick" && !post.quickGone) return false;
    if (filter === "note" && !post.note) return false;
    if (filter === "readLater" && !post.readLater) return false;
    if (!query) return true;
    const q = query.toLowerCase();
    return post.text.toLowerCase().includes(q) || post.author.toLowerCase().includes(q) || post.handle.toLowerCase().includes(q) || post.note.toLowerCase().includes(q);
  }
  function sortPosts(posts) {
    return [...posts].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sort === "author") return a.author.localeCompare(b.author);
      return b.capturedAt - a.capturedAt;
    });
  }
  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function highlightText(text) {
    let html = escapeHtml(text);
    const words = getSettings().filter.highlightWords;
    for (const word of words) {
      const w = word.trim();
      if (!w) continue;
      const re = new RegExp(escapeRegExp(escapeHtml(w)), "gi");
      html = html.replace(re, (m) => `<mark class="omx-mark">${m}</mark>`);
    }
    return html;
  }
  function itemElement(post, refresh) {
    const item = document.createElement("div");
    item.className = "omx-item";
    item.innerHTML = `
    <div class="omx-item-main">
      <div class="omx-item-head">
        <span class="omx-author">${escapeHtml(post.author || post.handle || "unknown")}</span>
        <span class="omx-handle">@${escapeHtml(post.handle)}</span>
        <span class="omx-time">${formatRelativeTime(post.capturedAt)}</span>
      </div>
      <p class="omx-text">${highlightText(post.text)}</p>
      ${post.note ? `<div class="omx-note">${escapeHtml(post.note)}</div>` : ""}
    </div>
    <div class="omx-item-actions">
      <button class="omx-icon-btn" data-act="favorite" data-active="${post.favorite}" title="${t(post.favorite ? "posts.unfavorite" : "posts.favorite")}">${post.favorite ? "★" : "☆"}</button>
      <button class="omx-icon-btn" data-act="pin" data-active="${post.pinned}" title="${t(post.pinned ? "posts.unpin" : "posts.pin")}">${post.pinned ? "▲" : "△"}</button>
      <button class="omx-icon-btn" data-act="note" title="${t("posts.note")}">✎</button>
      <button class="omx-icon-btn" data-act="open" title="${t("posts.open")}">↗</button>
    </div>
  `;
    item.querySelectorAll(".omx-icon-btn").forEach((btn) => {
      btn.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const act = btn.dataset.act;
        if (act === "favorite") {
          await putPost({ ...post, favorite: !post.favorite });
          refresh();
        } else if (act === "pin") {
          await putPost({ ...post, pinned: !post.pinned });
          refresh();
        } else if (act === "note") {
          const note = window.prompt(t("posts.note.placeholder"), post.note);
          if (note !== null) {
            await putPost({ ...post, note });
            refresh();
          }
        } else if (act === "open") {
          window.open(post.url, "_blank", "noopener");
        }
      });
    });
    return item;
  }
  async function renderPostsView() {
    const wrap = document.createElement("div");
    const totalHidden = Object.values(getHiddenStats()).reduce((a, b) => a + b, 0);
    if (totalHidden > 0) {
      const stat = document.createElement("div");
      stat.className = "omx-row-hint";
      stat.style.marginBottom = "6px";
      stat.textContent = t("posts.hiddenStats", { n: totalHidden });
      wrap.appendChild(stat);
    }
    const list = document.createElement("div");
    const count = document.createElement("div");
    count.className = "omx-row-hint";
    count.style.marginBottom = "6px";
    const toolbar = document.createElement("div");
    toolbar.className = "omx-toolbar";
    const search = document.createElement("input");
    search.className = "omx-input";
    search.type = "search";
    search.placeholder = t("posts.search");
    search.value = query;
    toolbar.appendChild(search);
    const chips = document.createElement("div");
    chips.className = "omx-chips";
    const filterDefs = [
      ["all", t("posts.filter.all")],
      ["favorite", t("posts.filter.favorite")],
      ["pinned", t("posts.filter.pinned")],
      ["quick", t("posts.filter.quick")],
      ["note", t("posts.filter.note")],
      ["readLater", t("posts.filter.readLater")]
    ];
    for (const [key, label] of filterDefs) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "omx-chip";
      chip.textContent = label;
      chip.setAttribute("aria-pressed", String(filter === key));
      chip.addEventListener("click", () => {
        filter = key;
        chips.querySelectorAll(".omx-chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
        chip.setAttribute("aria-pressed", "true");
        void refresh();
      });
      chips.appendChild(chip);
    }
    const sortRow = document.createElement("div");
    sortRow.className = "omx-toolbar";
    const sortSelect = document.createElement("select");
    sortSelect.className = "omx-select";
    sortSelect.innerHTML = `
    <option value="captured">${t("posts.sort.captured")}</option>
    <option value="author">${t("posts.sort.author")}</option>
  `;
    sortSelect.value = sort;
    sortSelect.addEventListener("change", () => {
      sort = sortSelect.value;
      void refresh();
    });
    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "omx-btn";
    exportBtn.textContent = t("posts.export");
    exportBtn.addEventListener("click", async () => {
      const json = await exportAll();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `oh-my-x-backup-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3e3);
    });
    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "omx-btn";
    importBtn.textContent = t("posts.import");
    importBtn.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json";
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if (!file) return;
        const n = await importAll(await file.text());
        toast(`${t("toast.saved")} (${n})`);
        void refresh();
      });
      input.click();
    });
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "omx-btn";
    clearBtn.dataset.variant = "danger";
    clearBtn.textContent = t("posts.clear");
    clearBtn.addEventListener("click", async () => {
      if (!window.confirm(t("posts.clear"))) return;
      const all = await getAllPosts();
      for (const p of all) await deletePost(p.id);
      toast(t("posts.cleared"));
      void refresh();
    });
    sortRow.append(sortSelect, exportBtn, importBtn, clearBtn);
    async function refresh() {
      list.innerHTML = "";
      try {
        const all = await getAllPosts();
        const shown = sortPosts(all.filter(matches));
        count.textContent = t("posts.count", { n: shown.length });
        if (shown.length === 0) {
          const empty = document.createElement("div");
          empty.className = "omx-empty";
          empty.textContent = t("posts.empty");
          list.appendChild(empty);
          return;
        }
        for (const post of shown) {
          list.appendChild(itemElement(post, () => void refresh()));
        }
      } catch (err) {
        console.error("[Oh My X] failed to load posts", err);
        count.textContent = "";
        const empty = document.createElement("div");
        empty.className = "omx-empty";
        empty.textContent = "本地数据库不可用，记录功能已暂停。";
        list.appendChild(empty);
      }
    }
    search.addEventListener("input", () => {
      query = search.value.trim();
      void refresh();
    });
    wrap.append(toolbar, chips, sortRow, count, list);
    await refresh();
    return wrap;
  }

  // src/ui/layout-editor.ts
  var MIN_LEFT = 160;
  var MIN_CENTER = 400;
  var MIN_RIGHT = 160;
  var MAX_RIGHT_GAP = 400;
  function createLayoutEditor(onChange) {
    const wrap = document.createElement("div");
    wrap.className = "omx-layout-editor";
    const hint = document.createElement("div");
    hint.className = "omx-layout-editor-hint";
    hint.textContent = t("settings.layout.editor");
    const stage = document.createElement("div");
    stage.className = "omx-stage";
    wrap.append(hint, stage);
    const makeLane = (key, label, canHide) => {
      const el = document.createElement("div");
      el.className = "omx-lane";
      el.dataset.lane = key;
      const name = document.createElement("div");
      name.className = "omx-lane-name";
      name.textContent = label;
      const val = document.createElement("div");
      val.className = "omx-lane-val";
      el.append(name, val);
      if (canHide) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "omx-lane-hide";
        btn.textContent = "⊘";
        btn.title = key === "left" ? t("settings.layout.hideLeft") : t("settings.layout.hideSidebar");
        btn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (key === "left") patchSection("layout", { hideLeft: !getSettings().layout.hideLeft });
          else patchSection("layout", { hideSidebar: !getSettings().layout.hideSidebar });
          render();
          onChange?.(getSettings().layout);
        });
        el.append(btn);
      }
      return { el, val };
    };
    const left = makeLane("left", "左", true);
    const center = makeLane("center", "中", false);
    const right = makeLane("right", "右", true);
    const gap = { el: document.createElement("div"), val: document.createElement("div") };
    gap.el.className = "omx-lane omx-lane-gap";
    const gapName = document.createElement("div");
    gapName.className = "omx-lane-name";
    gapName.textContent = "边距";
    gap.val.className = "omx-lane-val";
    gap.el.append(gapName, gap.val);
    const d1 = document.createElement("div");
    d1.className = "omx-divider";
    const d2 = document.createElement("div");
    d2.className = "omx-divider";
    stage.append(left.el, d1, center.el, d2, right.el, gap.el);
    let drag = null;
    let pending2 = null;
    let saveTimer = null;
    function flashSave() {
      if (!pending2) return;
      const patch = pending2;
      pending2 = null;
      patchSection("layout", patch);
    }
    function scheduleSave(patch) {
      pending2 = { ...pending2 || {}, ...patch };
      if (saveTimer) return;
      saveTimer = setTimeout(() => {
        saveTimer = null;
        flashSave();
      }, 90);
    }
    function scaleFor(showLeft, showRight) {
      const s = getSettings().layout;
      const W = stage.clientWidth || 344;
      const total = (showLeft ? s.leftWidth : 0) + s.centerWidth + (showRight ? s.rightWidth : MAX_RIGHT_GAP);
      return W / (total || 1);
    }
    function render(override) {
      const s = getSettings().layout;
      const l = override?.left ?? s.leftWidth;
      const c = override?.center ?? s.centerWidth;
      const r = override?.right ?? s.rightWidth;
      const g = override?.gap ?? s.rightGap;
      const showLeft = !s.hideLeft;
      const showRight = !s.hideSidebar;
      left.el.style.display = showLeft ? "" : "none";
      d1.style.display = showLeft ? "" : "none";
      right.el.style.display = showRight ? "" : "none";
      gap.el.style.display = showRight ? "none" : "";
      d2.style.display = "";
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
        center.el.style.flex = "1 1 auto";
        left.val.textContent = `${Math.round(l)}px`;
        center.val.textContent = `${Math.round(c)}px`;
        gap.val.textContent = `${Math.round(g)}px`;
      }
    }
    function startDrag(which) {
      return (event) => {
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
          moved: false
        };
        (which === 1 ? d1 : d2).classList.add("is-dragging");
        stage.setPointerCapture?.(event.pointerId);
      };
    }
    d1.addEventListener("pointerdown", startDrag(1));
    d2.addEventListener("pointerdown", startDrag(2));
    stage.addEventListener("pointermove", (event) => {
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
      d1.classList.remove("is-dragging");
      d2.classList.remove("is-dragging");
      flashSave();
      render();
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    onSettingsChange(() => {
      if (!drag) render();
    });
    requestAnimationFrame(() => render());
    return wrap;
  }

  // src/ui/settings-view.ts
  function applyPreset(name) {
    if (name === "default") {
      resetSettings();
      location.reload();
      return;
    }
    const cur = getSettings();
    if (name === "reading") {
      saveSettings({
        ...cur,
        reading: { ...cur.reading, fontSize: 16, lineHeight: 1.75, fontFamily: "system", contentWidth: 620 },
        layout: { ...cur.layout, enabled: true, hideSidebar: true, hideMetrics: true }
      });
    } else {
      saveSettings({
        ...cur,
        reading: { ...cur.reading, fontSize: 15, lineHeight: 1.6, fontFamily: "system", contentWidth: 600 },
        layout: { ...cur.layout, enabled: true, hideSidebar: true, hideLeft: true, hideMetrics: true },
        filter: {
          ...cur.filter,
          ads: true,
          adultSpam: true,
          hideSuggestedContent: true,
          hideGrokTweets: true,
          hideForYouTimeline: true
        }
      });
    }
    location.reload();
  }
  function section(title) {
    const el = document.createElement("div");
    el.className = "omx-section";
    const h = document.createElement("div");
    h.className = "omx-section-title";
    h.textContent = title;
    el.appendChild(h);
    return el;
  }
  function switchRow(label, checked, onChange) {
    const row = document.createElement("div");
    row.className = "omx-row";
    const labelEl = document.createElement("span");
    labelEl.className = "omx-row-label";
    labelEl.textContent = label;
    const sw = document.createElement("label");
    sw.className = "omx-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.addEventListener("change", () => onChange(input.checked));
    const knob = document.createElement("span");
    sw.append(input, knob);
    row.append(labelEl, sw);
    return row;
  }
  function rangeRow(label, value, min, max, step, format, onChange) {
    const row = document.createElement("div");
    row.className = "omx-row";
    const labelEl = document.createElement("span");
    labelEl.className = "omx-row-label";
    labelEl.textContent = label;
    const input = document.createElement("input");
    input.type = "range";
    input.className = "omx-range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    const out = document.createElement("span");
    out.className = "omx-range-value";
    out.textContent = format(value);
    input.addEventListener("input", () => {
      out.textContent = format(Number(input.value));
    });
    input.addEventListener("change", () => onChange(Number(input.value)));
    row.append(labelEl, input, out);
    return row;
  }
  function selectRow(label, value, options, onChange) {
    const row = document.createElement("div");
    row.className = "omx-row";
    const labelEl = document.createElement("span");
    labelEl.className = "omx-row-label";
    labelEl.textContent = label;
    const select = document.createElement("select");
    select.className = "omx-select";
    select.style.width = "auto";
    for (const [key, text] of options) {
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = text;
      select.appendChild(opt);
    }
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    row.append(labelEl, select);
    return row;
  }
  function textAreaRow(label, value, onChange) {
    const wrap = document.createElement("div");
    const labelEl = document.createElement("div");
    labelEl.className = "omx-row-hint";
    labelEl.textContent = label;
    const area = document.createElement("textarea");
    area.className = "omx-textarea";
    area.value = value;
    area.addEventListener(
      "change",
      () => onChange(
        area.value.split("\n").map((v) => v.trim()).filter(Boolean)
      )
    );
    wrap.append(labelEl, area);
    return wrap;
  }
  function rawTextAreaRow(label, value, onChange) {
    const wrap = document.createElement("div");
    const labelEl = document.createElement("div");
    labelEl.className = "omx-row-hint";
    labelEl.textContent = label;
    const area = document.createElement("textarea");
    area.className = "omx-textarea";
    area.value = value;
    area.addEventListener("change", () => onChange(area.value));
    wrap.append(labelEl, area);
    return wrap;
  }
  function colorRow(label, value, onChange) {
    const row = document.createElement("div");
    row.className = "omx-row";
    const labelEl = document.createElement("span");
    labelEl.className = "omx-row-label";
    labelEl.textContent = label;
    const input = document.createElement("input");
    input.type = "color";
    input.value = value;
    input.style.width = "40px";
    input.style.height = "26px";
    input.style.padding = "0";
    input.style.border = "1px solid var(--omx-line)";
    input.style.background = "transparent";
    input.style.borderRadius = "4px";
    input.addEventListener("change", () => onChange(input.value));
    row.append(labelEl, input);
    return row;
  }
  function renderSettingsView() {
    const s = getSettings();
    const wrap = document.createElement("div");
    const btn = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "omx-btn";
      b.textContent = label;
      b.addEventListener("click", fn);
      return b;
    };
    const tools = document.createElement("div");
    tools.className = "omx-section omx-tools";
    const search = document.createElement("input");
    search.type = "search";
    search.className = "omx-input";
    search.placeholder = t("settings.search");
    search.style.marginBottom = "8px";
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      wrap.querySelectorAll(".omx-section").forEach((sec) => {
        if (sec === tools) return;
        let any = false;
        sec.querySelectorAll(".omx-row, .omx-textarea, .omx-layout-editor").forEach((row) => {
          const match = !q || (row.textContent || "").toLowerCase().includes(q);
          row.style.display = match ? "" : "none";
          if (match) any = true;
        });
        const title = sec.querySelector(".omx-section-title")?.textContent?.toLowerCase() || "";
        if (q && title.includes(q)) {
          sec.querySelectorAll(".omx-row, .omx-textarea, .omx-layout-editor").forEach((row) => {
            row.style.display = "";
          });
          any = true;
        }
        sec.style.display = any ? "" : "none";
      });
    });
    const presetRow = document.createElement("div");
    presetRow.className = "omx-toolbar";
    presetRow.append(
      btn(t("settings.preset.reading"), () => applyPreset("reading")),
      btn(t("settings.preset.minimal"), () => applyPreset("minimal")),
      btn(t("settings.preset.default"), () => applyPreset("default"))
    );
    const ioRow = document.createElement("div");
    ioRow.className = "omx-toolbar";
    ioRow.append(
      btn(t("settings.io.export"), () => {
        const blob = new Blob([exportSettings()], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `oh-my-x-settings-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 3e3);
      }),
      btn(t("settings.io.import"), () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "application/json";
        input.addEventListener("change", async () => {
          const file = input.files?.[0];
          if (!file) return;
          try {
            importSettings(await file.text());
            location.reload();
          } catch {
            window.alert(t("settings.io.failed"));
          }
        });
        input.click();
      })
    );
    tools.append(search, presetRow, ioRow);
    const reading = section(t("settings.section.reading"));
    reading.append(
      rangeRow(t("settings.reading.fontSize"), s.reading.fontSize, 13, 22, 1, (v) => `${v}px`, (v) => patchSection("reading", { fontSize: v })),
      rangeRow(t("settings.reading.lineHeight"), s.reading.lineHeight, 1.3, 2.2, 0.05, (v) => v.toFixed(2), (v) => patchSection("reading", { lineHeight: v })),
      selectRow(t("settings.reading.fontFamily"), s.reading.fontFamily, [
        ["system", t("settings.reading.font.system")],
        ["pingfang", "PingFang SC"],
        ["yahei", "Microsoft YaHei"],
        ["noto", "Noto Sans SC"],
        ["serif", t("settings.reading.font.serif")]
      ], (v) => patchSection("reading", { fontFamily: v })),
      rangeRow(t("settings.reading.contentWidth"), s.reading.contentWidth, 420, 900, 10, (v) => `${v}px`, (v) => patchSection("reading", { contentWidth: v })),
      selectRow(t("settings.reading.theme"), s.reading.theme, [
        ["follow", t("settings.reading.theme.follow")],
        ["paper", t("settings.reading.theme.paper")],
        ["oled", t("settings.reading.theme.oled")]
      ], (v) => patchSection("reading", { theme: v })),
      switchRow(t("settings.reading.focus"), s.reading.focusMode, (v) => patchSection("reading", { focusMode: v }))
    );
    const appearance = section(t("settings.section.appearance"));
    appearance.append(
      selectRow(t("settings.appearance.density"), s.appearance.density, [
        ["comfortable", t("settings.appearance.density.comfortable")],
        ["compact", t("settings.appearance.density.compact")]
      ], (v) => patchSection("appearance", { density: v })),
      switchRow(t("settings.appearance.borders"), s.appearance.borders, (v) => patchSection("appearance", { borders: v })),
      rangeRow(t("settings.appearance.radius"), s.appearance.radius, 0, 24, 1, (v) => `${v}px`, (v) => patchSection("appearance", { radius: v })),
      selectRow(t("settings.appearance.avatar"), s.appearance.avatar, [
        ["circle", t("settings.appearance.avatar.circle")],
        ["rounded", t("settings.appearance.avatar.rounded")]
      ], (v) => patchSection("appearance", { avatar: v })),
      colorRow(t("settings.appearance.accent"), s.appearance.accent, (v) => patchSection("appearance", { accent: v })),
      rawTextAreaRow(t("settings.appearance.customCss"), s.appearance.customCss, (v) => patchSection("appearance", { customCss: v }))
    );
    const general = section(t("settings.section.general"));
    general.append(
      switchRow(t("settings.enabled"), s.enabled, (v) => updateSettings({ enabled: v })),
      selectRow(t("settings.theme"), s.theme, [
        ["auto", t("settings.theme.auto")],
        ["dark", t("settings.theme.dark")],
        ["light", t("settings.theme.light")]
      ], (v) => updateSettings({ theme: v })),
      selectRow(t("settings.language"), s.language, [
        ["zh-CN", "简体中文"],
        ["en", "English"]
      ], (v) => {
        updateSettings({ language: v });
        location.reload();
      }),
      switchRow(t("settings.hotkeys"), s.hotkeys, (v) => updateSettings({ hotkeys: v }))
    );
    const filter2 = section(t("settings.section.filter"));
    filter2.append(
      switchRow(t("settings.filter.ads"), s.filter.ads, (v) => patchSection("filter", { ads: v })),
      switchRow(t("settings.filter.adultSpam"), s.filter.adultSpam, (v) => patchSection("filter", { adultSpam: v })),
      switchRow(t("settings.filter.forYou"), s.filter.hideForYouTimeline, (v) => patchSection("filter", { hideForYouTimeline: v })),
      switchRow(t("settings.filter.grok"), s.filter.hideGrokTweets, (v) => patchSection("filter", { hideGrokTweets: v })),
      switchRow(t("settings.filter.suggested"), s.filter.hideSuggestedContent, (v) => patchSection("filter", { hideSuggestedContent: v })),
      selectRow(t("settings.filter.level"), s.filter.adultSpamLevel, [
        ["conservative", t("settings.filter.level.conservative")],
        ["standard", t("settings.filter.level.standard")],
        ["aggressive", t("settings.filter.level.aggressive")]
      ], (v) => patchSection("filter", { adultSpamLevel: v })),
      textAreaRow(t("settings.filter.whitelist"), s.filter.whitelist.join("\n"), (v) => patchSection("filter", { whitelist: v })),
      textAreaRow(t("settings.filter.blockWords"), s.filter.customBlockWords.join("\n"), (v) => patchSection("filter", { customBlockWords: v })),
      textAreaRow(t("settings.filter.excludeWords"), s.filter.excludeWords.join("\n"), (v) => patchSection("filter", { excludeWords: v })),
      selectRow(t("settings.filter.retweets"), s.filter.retweets, [
        ["show", t("settings.mode.show")],
        ["hide", t("settings.mode.hide")]
      ], (v) => patchSection("filter", { retweets: v })),
      selectRow(t("settings.filter.quotes"), s.filter.quoteTweets, [
        ["show", t("settings.mode.show")],
        ["hide", t("settings.mode.hide")]
      ], (v) => patchSection("filter", { quoteTweets: v })),
      textAreaRow(t("settings.filter.highlight"), s.filter.highlightWords.join("\n"), (v) => patchSection("filter", { highlightWords: v }))
    );
    const download = section(t("settings.section.download"));
    download.append(
      switchRow(t("settings.download.enabled"), s.download.enabled, (v) => patchSection("download", { enabled: v })),
      switchRow(t("settings.download.images"), s.download.images, (v) => patchSection("download", { images: v })),
      switchRow(t("settings.download.videos"), s.download.videos, (v) => patchSection("download", { videos: v })),
      switchRow(t("settings.download.gifs"), s.download.gifs, (v) => patchSection("download", { gifs: v })),
      switchRow(t("settings.download.longPress"), s.download.longPressSelect, (v) => patchSection("download", { longPressSelect: v })),
      switchRow(t("settings.download.silent"), s.download.silent, (v) => patchSection("download", { silent: v }))
    );
    const screenshot = section(t("settings.section.screenshot"));
    screenshot.append(
      switchRow(t("settings.screenshot.enabled"), s.screenshot.enabled, (v) => patchSection("screenshot", { enabled: v })),
      selectRow(t("settings.screenshot.format"), s.screenshot.format, [
        ["png", "PNG"],
        ["jpeg", "JPEG"]
      ], (v) => patchSection("screenshot", { format: v })),
      rangeRow(t("settings.screenshot.scale"), s.screenshot.scale, 1, 3, 0.5, (v) => `${v}×`, (v) => patchSection("screenshot", { scale: v }))
    );
    const posts = section(t("settings.section.posts"));
    posts.append(
      switchRow(t("settings.posts.enabled"), s.posts.enabled, (v) => patchSection("posts", { enabled: v })),
      switchRow(t("settings.posts.detail"), s.posts.recordDetailPage, (v) => patchSection("posts", { recordDetailPage: v })),
      rangeRow(t("settings.posts.max"), s.posts.maxRecords, 500, 2e4, 500, (v) => String(v), (v) => patchSection("posts", { maxRecords: v })),
      rangeRow(t("settings.posts.cleanDays"), s.posts.autoCleanDays, 0, 90, 1, (v) => String(v), (v) => patchSection("posts", { autoCleanDays: v }))
    );
    const layout = section(t("settings.section.layout"));
    const gapRow = rangeRow(
      t("settings.layout.gap"),
      s.layout.rightGap,
      0,
      400,
      8,
      (v) => `${v}px`,
      (v) => patchSection("layout", { rightGap: v })
    );
    gapRow.style.display = s.layout.hideSidebar ? "" : "none";
    const editor = createLayoutEditor((l) => {
      gapRow.style.display = l.hideSidebar ? "" : "none";
    });
    layout.append(
      switchRow(t("settings.layout.enabled"), s.layout.enabled, (v) => patchSection("layout", { enabled: v })),
      editor,
      switchRow(t("settings.layout.hideLeft"), s.layout.hideLeft, (v) => patchSection("layout", { hideLeft: v })),
      switchRow(t("settings.layout.hideSidebar"), s.layout.hideSidebar, (v) => {
        patchSection("layout", { hideSidebar: v });
        gapRow.style.display = v ? "" : "none";
      }),
      selectRow(t("settings.layout.align"), s.layout.align, [
        ["left", t("settings.layout.align.left")],
        ["center", t("settings.layout.align.center")]
      ], (v) => patchSection("layout", { align: v })),
      rangeRow(t("settings.layout.left"), s.layout.leftWidth, 160, 500, 5, (v) => `${v}px`, (v) => patchSection("layout", { leftWidth: v })),
      rangeRow(t("settings.layout.center"), s.layout.centerWidth, 400, 1400, 10, (v) => `${v}px`, (v) => {
        const cur = getSettings();
        const linked = cur.reading.contentWidth === cur.layout.centerWidth;
        patchSection("layout", { centerWidth: v });
        if (linked) patchSection("reading", { contentWidth: v });
      }),
      rangeRow(t("settings.layout.right"), s.layout.rightWidth, 160, 700, 5, (v) => `${v}px`, (v) => patchSection("layout", { rightWidth: v })),
      rangeRow(t("settings.layout.image"), s.layout.imageScale, 0.5, 1.6, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => patchSection("layout", { imageScale: v })),
      switchRow(t("settings.layout.fullMedia"), s.layout.fullWidthMedia, (v) => patchSection("layout", { fullWidthMedia: v })),
      selectRow(t("settings.layout.navDensity"), s.layout.navDensity, [
        ["default", t("settings.layout.navDensity.default")],
        ["comfortable", t("settings.layout.navDensity.comfortable")],
        ["compact", t("settings.layout.navDensity.compact")]
      ], (v) => patchSection("layout", { navDensity: v })),
      switchRow(t("settings.layout.metrics"), s.layout.hideMetrics, (v) => patchSection("layout", { hideMetrics: v })),
      gapRow
    );
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "omx-btn";
    reset.dataset.variant = "danger";
    reset.textContent = t("settings.reset");
    reset.style.marginTop = "6px";
    reset.addEventListener("click", () => {
      if (!window.confirm(t("settings.reset"))) return;
      resetSettings();
      location.reload();
    });
    wrap.append(tools, general, reading, appearance, filter2, download, screenshot, posts, layout, reset);
    return wrap;
  }

  // src/ui/overlay.ts
  var root = null;
  var panel = null;
  var body = null;
  var tabsEl = null;
  var activeTab = "posts";
  var open = false;
  function setTheme() {
    if (!root) return;
    root.dataset.theme = resolveTheme(getSettings().theme);
  }
  function renderTabs() {
    if (!tabsEl) return;
    tabsEl.innerHTML = "";
    const items = [
      ["posts", t("tab.posts")],
      ["settings", t("tab.settings")],
      ["about", t("tab.about")]
    ];
    for (const [key, label] of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "omx-tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(key === activeTab));
      btn.textContent = label;
      btn.addEventListener("click", () => {
        activeTab = key;
        renderTabs();
        void renderBody();
      });
      tabsEl.appendChild(btn);
    }
  }
  var renderToken = 0;
  async function renderBody() {
    if (!body) return;
    const token = ++renderToken;
    const tab = activeTab;
    let content;
    if (tab === "posts") {
      content = await renderPostsView();
    } else if (tab === "settings") {
      content = renderSettingsView();
    } else {
      content = renderAboutView();
    }
    if (token !== renderToken || !body) return;
    body.innerHTML = "";
    body.appendChild(content);
  }
  function renderAboutView() {
    const wrap = document.createElement("div");
    wrap.className = "omx-section";
    const version = typeof GM_info !== "undefined" && GM_info?.script?.version || "0.1.0";
    wrap.innerHTML = `
    <div class="omx-section-title">${t("tab.about")}</div>
    <div class="omx-row"><span class="omx-row-label">${t("about.version")}</span><span class="omx-range-value">${version}</span></div>
    <div class="omx-row-hint">${t("about.note")}</div>
  `;
    return wrap;
  }
  function toast(message, ms = 2200) {
    const el = document.createElement("div");
    el.className = "omx-toast";
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }
  function applyBadgePos() {
    if (!root) return;
    const b = getSettings().badge;
    if (b.left < 0 || b.top < 0) {
      root.style.left = "";
      root.style.top = "";
      root.style.right = "18px";
      root.style.bottom = "";
    } else {
      root.style.left = `${b.left}px`;
      root.style.top = `${b.top}px`;
      root.style.right = "";
      root.style.bottom = "";
    }
  }
  function positionPanel() {
    if (!panel || !root) return;
    const r = root.getBoundingClientRect();
    panel.dataset.side = r.left + r.width / 2 < window.innerWidth / 2 ? "left" : "right";
    panel.dataset.vert = r.top + r.height / 2 < window.innerHeight / 2 ? "down" : "up";
  }
  function togglePanel(force) {
    if (!panel || !root) return;
    open = force ?? !open;
    panel.hidden = !open;
    if (open) {
      positionPanel();
      void renderBody();
    }
  }
  function installHealthCheck() {
    window.setTimeout(() => {
      if (!panel) return;
      const ok = !!document.querySelector('[data-testid="primaryColumn"]');
      if (!ok && !panel.querySelector(".omx-health")) {
        const warn = document.createElement("div");
        warn.className = "omx-health";
        warn.textContent = t("health.warning");
        panel.insertBefore(warn, panel.firstChild);
      }
    }, 1e4);
  }
  function mountOverlay() {
    if (document.getElementById(ROOT_ID)) {
      root = document.getElementById(ROOT_ID);
      return;
    }
    root = document.createElement("div");
    root.id = ROOT_ID;
    panel = document.createElement("div");
    panel.className = "omx-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", t("app.name"));
    const head = document.createElement("div");
    head.className = "omx-head";
    const title = document.createElement("span");
    title.className = "omx-title";
    title.textContent = t("app.name");
    const version = document.createElement("span");
    version.className = "omx-version";
    version.textContent = `v${typeof GM_info !== "undefined" && GM_info?.script?.version || "0.1.0"}`;
    const spacer = document.createElement("span");
    spacer.className = "omx-spacer";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "omx-btn";
    close.dataset.variant = "ghost";
    close.textContent = "×";
    close.setAttribute("aria-label", t("badge.close"));
    close.addEventListener("click", () => togglePanel(false));
    head.append(title, version, spacer, close);
    tabsEl = document.createElement("div");
    tabsEl.className = "omx-tabs";
    tabsEl.setAttribute("role", "tablist");
    body = document.createElement("div");
    body.className = "omx-body";
    panel.append(head, tabsEl, body);
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "omx-badge";
    badge.textContent = "X";
    badge.title = t("badge.open");
    badge.setAttribute("aria-label", t("badge.open"));
    let drag = null;
    let suppressClick = false;
    badge.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!root) return;
      const r = root.getBoundingClientRect();
      drag = { startX: event.clientX, startY: event.clientY, left: r.left, top: r.top, moved: false };
      try {
        badge.setPointerCapture(event.pointerId);
      } catch {
      }
      badge.classList.add("omx-dragging");
    });
    badge.addEventListener("pointermove", (event) => {
      if (!drag || !root) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      drag.moved = true;
      const left = clamp(drag.left + dx, 4, window.innerWidth - 48);
      const top = clamp(drag.top + dy, 4, window.innerHeight - 48);
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.right = "";
      root.style.bottom = "";
    });
    const endDrag = () => {
      if (!drag) return;
      badge.classList.remove("omx-dragging");
      if (drag.moved && root) {
        suppressClick = true;
        patchSection("badge", {
          left: Math.round(parseFloat(root.style.left)),
          top: Math.round(parseFloat(root.style.top))
        });
        positionPanel();
      }
      drag = null;
    };
    badge.addEventListener("pointerup", endDrag);
    badge.addEventListener("pointercancel", endDrag);
    badge.addEventListener("click", (event) => {
      if (suppressClick) {
        suppressClick = false;
        event.stopPropagation();
        return;
      }
      togglePanel();
    });
    root.append(panel, badge);
    const backTop = document.createElement("button");
    backTop.type = "button";
    backTop.className = "omx-backtop";
    backTop.textContent = "↑";
    backTop.title = t("action.backTop");
    backTop.setAttribute("aria-label", t("action.backTop"));
    backTop.hidden = true;
    backTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    window.addEventListener("scroll", () => {
      backTop.hidden = window.scrollY < 600;
    }, { passive: true });
    document.body.appendChild(root);
    document.body.appendChild(backTop);
    applyBadgePos();
    setTheme();
    renderTabs();
    onSettingsChange(() => setTheme());
    void renderBody();
    installHealthCheck();
  }

  // src/features/download.ts
  function absolute(url) {
    try {
      return new URL(url, location.href).href;
    } catch {
      return url;
    }
  }
  function mediaFromArticle(article) {
    const out = [];
    const photos = article.querySelectorAll('[data-testid="tweetPhoto"] img');
    photos.forEach((img, index) => {
      const src = img.src;
      if (!src) return;
      const high = src.replace(/[?&]name=[^&]+/, "?name=orig").replace(/&name=[^&]+/, "&name=orig");
      out.push({ kind: "image", url: absolute(high), thumb: src, ext: "jpg" });
      void index;
    });
    const videos = article.querySelectorAll("video");
    videos.forEach((video) => {
      const src = video.src || video.querySelector("source")?.src || "";
      if (src) out.push({ kind: "video", url: absolute(src), ext: "mp4" });
    });
    return out;
  }
  function postIdOf(article) {
    const link = article.querySelector('a[href*="/status/"]');
    return link?.href.match(/\/status\/(\d+)/)?.[1] ?? String(Date.now());
  }
  function authorOf(article) {
    const node = article.querySelector('[data-testid="User-Name"]');
    const match = node?.innerText.match(/@([A-Za-z0-9_]+)/);
    return match?.[1] ?? "unknown";
  }
  function buildJobs(article, items) {
    const settings = getSettings().download;
    const postId = postIdOf(article);
    const author = authorOf(article);
    const allowed = items.filter(
      (m) => m.kind === "image" ? settings.images : m.kind === "video" ? settings.videos : settings.gifs
    );
    return allowed.map((item, index) => {
      const base = renderFilename(settings.filenameTemplate, {
        author,
        postId,
        index: index + 1,
        kind: item.kind,
        date: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)
      });
      return { url: item.url, name: safeFilename(`${base}.${item.ext}`) };
    });
  }
  function saveUrl(job) {
    return new Promise((resolve) => {
      if (typeof GM_download === "function") {
        GM_download({
          url: job.url,
          name: job.name,
          onload: () => resolve(),
          onerror: () => {
            fallbackDownload(job);
            resolve();
          }
        });
        return;
      }
      fallbackDownload(job);
      resolve();
    });
  }
  function fallbackDownload(job) {
    const a = document.createElement("a");
    a.href = job.url;
    a.download = job.name;
    a.rel = "noopener";
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  async function downloadArticleMedia(article) {
    const settings = getSettings();
    if (!settings.download.enabled) return 0;
    const items = mediaFromArticle(article);
    const jobs = buildJobs(article, items);
    const postId = postIdOf(article);
    for (const job of jobs) {
      await saveUrl(job);
      void recordDownload(job.url, postId, job.name);
    }
    return jobs.length;
  }

  // src/vendor/dom-to-image-more.ts
  var domtoimage = (function(global) {
    "use strict";
    const util = newUtil();
    const inliner = newInliner();
    const fontFaces = newFontFaces();
    const images = newImages();
    const defaultOptions = {
      // Default is to copy default styles of elements
      copyDefaultStyles: true,
      // Default is to fail on error, no placeholder
      imagePlaceholder: void 0,
      // Default cache bust is false, it will use the cache
      cacheBust: false,
      // Use (existing) authentication credentials for external URIs (CORS requests)
      useCredentials: false,
      // Use (existing) authentication credentials for external URIs (CORS requests) on some filtered requests only
      useCredentialsFilters: [],
      // Default resolve timeout
      httpTimeout: 3e4,
      // Style computation cache tag rules (options are strict, relaxed)
      styleCaching: "strict",
      // Default cors config is to request the image address directly
      corsImg: void 0,
      // Callback for adjustClonedNode eventing (to allow adjusting clone's properties)
      adjustClonedNode: void 0
    };
    const domtoimage2 = {
      toSvg,
      toPng,
      toJpeg,
      toBlob,
      toPixelData,
      toCanvas,
      impl: {
        fontFaces,
        images,
        util,
        inliner,
        urlCache: [],
        options: {}
      }
    };
    return domtoimage2;
    const ELEMENT_NODE = (typeof Node !== "undefined" ? Node.ELEMENT_NODE : void 0) || 1;
    const getComputedStyle2 = (typeof global !== "undefined" ? global.getComputedStyle : void 0) || (typeof window !== "undefined" ? window.getComputedStyle : void 0) || globalThis.getComputedStyle;
    const atob = (typeof global !== "undefined" ? global.atob : void 0) || (typeof window !== "undefined" ? window.atob : void 0) || globalThis.atob;
    function toSvg(node, options) {
      const ownerWindow = domtoimage2.impl.util.getWindow(node);
      options = options || {};
      copyOptions(options);
      let restorations = [];
      return Promise.resolve(node).then(ensureElement).then(function(clonee) {
        return cloneNode(clonee, options, null, ownerWindow);
      }).then(embedFonts).then(inlineImages).then(applyOptions).then(makeSvgDataUri).then(restoreWrappers).then(clearCache);
      function ensureElement(node2) {
        if (node2.nodeType === ELEMENT_NODE) return node2;
        const originalChild = node2;
        const originalParent = node2.parentNode;
        const wrappingSpan = document.createElement("span");
        originalParent.replaceChild(wrappingSpan, originalChild);
        wrappingSpan.append(node2);
        restorations.push({
          parent: originalParent,
          child: originalChild,
          wrapper: wrappingSpan
        });
        return wrappingSpan;
      }
      function restoreWrappers(result) {
        while (restorations.length > 0) {
          const restoration = restorations.pop();
          restoration.parent.replaceChild(restoration.child, restoration.wrapper);
        }
        return result;
      }
      function clearCache(result) {
        domtoimage2.impl.urlCache = [];
        removeSandbox();
        return result;
      }
      function applyOptions(clone) {
        if (options.bgcolor) {
          clone.style.backgroundColor = options.bgcolor;
        }
        if (options.width) {
          clone.style.width = `${options.width}px`;
        }
        if (options.height) {
          clone.style.height = `${options.height}px`;
        }
        if (options.style) {
          Object.keys(options.style).forEach(function(property) {
            clone.style[property] = options.style[property];
          });
        }
        let onCloneResult = null;
        if (typeof options.onclone === "function") {
          onCloneResult = options.onclone(clone);
        }
        return Promise.resolve(onCloneResult).then(function() {
          return clone;
        });
      }
      function makeSvgDataUri(node2) {
        let width = options.width || util.width(node2);
        let height = options.height || util.height(node2);
        return Promise.resolve(node2).then(function(svg) {
          svg.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
          return new XMLSerializer().serializeToString(svg);
        }).then(util.escapeXhtml).then(function(xhtml) {
          const foreignObjectSizing = (util.isDimensionMissing(width) ? ' width="100%"' : ` width="${width}"`) + (util.isDimensionMissing(height) ? ' height="100%"' : ` height="${height}"`);
          const svgSizing = (util.isDimensionMissing(width) ? "" : ` width="${width}"`) + (util.isDimensionMissing(height) ? "" : ` height="${height}"`);
          return `<svg xmlns="http://www.w3.org/2000/svg"${svgSizing}><foreignObject${foreignObjectSizing}>${xhtml}</foreignObject></svg>`;
        }).then(function(svg) {
          return `data:image/svg+xml;charset=utf-8,${svg}`;
        });
      }
    }
    function toPixelData(node, options) {
      return draw(node, options).then(function(canvas) {
        return canvas.getContext("2d").getImageData(0, 0, util.width(node), util.height(node)).data;
      });
    }
    function toPng(node, options) {
      return draw(node, options).then(function(canvas) {
        return canvas.toDataURL();
      });
    }
    function toJpeg(node, options) {
      return draw(node, options).then(function(canvas) {
        return canvas.toDataURL(
          "image/jpeg",
          (options ? options.quality : void 0) || 1
        );
      });
    }
    function toBlob(node, options) {
      return draw(node, options).then(util.canvasToBlob);
    }
    function toCanvas(node, options) {
      return draw(node, options);
    }
    function copyOptions(options) {
      if (typeof options.copyDefaultStyles === "undefined") {
        domtoimage2.impl.options.copyDefaultStyles = defaultOptions.copyDefaultStyles;
      } else {
        domtoimage2.impl.options.copyDefaultStyles = options.copyDefaultStyles;
      }
      if (typeof options.imagePlaceholder === "undefined") {
        domtoimage2.impl.options.imagePlaceholder = defaultOptions.imagePlaceholder;
      } else {
        domtoimage2.impl.options.imagePlaceholder = options.imagePlaceholder;
      }
      if (typeof options.cacheBust === "undefined") {
        domtoimage2.impl.options.cacheBust = defaultOptions.cacheBust;
      } else {
        domtoimage2.impl.options.cacheBust = options.cacheBust;
      }
      if (typeof options.corsImg === "undefined") {
        domtoimage2.impl.options.corsImg = defaultOptions.corsImg;
      } else {
        domtoimage2.impl.options.corsImg = options.corsImg;
      }
      if (typeof options.useCredentials === "undefined") {
        domtoimage2.impl.options.useCredentials = defaultOptions.useCredentials;
      } else {
        domtoimage2.impl.options.useCredentials = options.useCredentials;
      }
      if (typeof options.useCredentialsFilters === "undefined") {
        domtoimage2.impl.options.useCredentialsFilters = defaultOptions.useCredentialsFilters;
      } else {
        domtoimage2.impl.options.useCredentialsFilters = options.useCredentialsFilters;
      }
      if (typeof options.httpTimeout === "undefined") {
        domtoimage2.impl.options.httpTimeout = defaultOptions.httpTimeout;
      } else {
        domtoimage2.impl.options.httpTimeout = options.httpTimeout;
      }
      if (typeof options.styleCaching === "undefined") {
        domtoimage2.impl.options.styleCaching = defaultOptions.styleCaching;
      } else {
        domtoimage2.impl.options.styleCaching = options.styleCaching;
      }
    }
    function draw(domNode, options) {
      options = options || {};
      return toSvg(domNode, options).then(util.makeImage).then(function(image) {
        const scale = typeof options.scale !== "number" ? 1 : options.scale;
        const canvas = newCanvas(domNode, scale);
        const ctx = canvas.getContext("2d");
        ctx.msImageSmoothingEnabled = false;
        ctx.imageSmoothingEnabled = false;
        if (image) {
          ctx.scale(scale, scale);
          ctx.drawImage(image, 0, 0);
        }
        return canvas;
      });
      function newCanvas(node, scale) {
        let width = options.width || util.width(node);
        let height = options.height || util.height(node);
        if (util.isDimensionMissing(width)) {
          width = util.isDimensionMissing(height) ? 300 : height * 2;
        }
        if (util.isDimensionMissing(height)) {
          height = width / 2;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width * scale;
        canvas.height = height * scale;
        if (options.bgcolor) {
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = options.bgcolor;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        return canvas;
      }
    }
    let sandbox = null;
    function cloneNode(node, options, parentComputedStyles, ownerWindow) {
      const filter2 = options.filter;
      if (node === sandbox || util.isHTMLScriptElement(node) || util.isHTMLStyleElement(node) || util.isHTMLLinkElement(node) || parentComputedStyles !== null && filter2 && !filter2(node)) {
        return Promise.resolve();
      }
      return Promise.resolve(node).then(makeNodeCopy).then(adjustCloneBefore).then(function(clone) {
        return cloneChildren(clone, getParentOfChildren(node));
      }).then(adjustCloneAfter).then(function(clone) {
        return processClone(clone, node);
      });
      function makeNodeCopy(original) {
        if (util.isHTMLCanvasElement(original)) {
          return util.makeImage(original.toDataURL());
        }
        return original.cloneNode(false);
      }
      function adjustCloneBefore(clone) {
        if (options.adjustClonedNode) {
          options.adjustClonedNode(node, clone, false);
        }
        return Promise.resolve(clone);
      }
      function adjustCloneAfter(clone) {
        if (options.adjustClonedNode) {
          options.adjustClonedNode(node, clone, true);
        }
        return Promise.resolve(clone);
      }
      function getParentOfChildren(original) {
        if (util.isElementHostForOpenShadowRoot(original)) {
          return original.shadowRoot;
        }
        return original;
      }
      function cloneChildren(clone, original) {
        const originalChildren = getRenderedChildren(original);
        let done = Promise.resolve();
        if (originalChildren.length !== 0) {
          const originalComputedStyles = getComputedStyle2(
            getRenderedParent(original)
          );
          util.asArray(originalChildren).forEach(function(originalChild) {
            done = done.then(function() {
              return cloneNode(
                originalChild,
                options,
                originalComputedStyles,
                ownerWindow
              ).then(function(clonedChild) {
                if (clonedChild) {
                  clone.appendChild(clonedChild);
                }
              });
            });
          });
        }
        return done.then(function() {
          return clone;
        });
        function getRenderedParent(original2) {
          if (util.isShadowRoot(original2)) {
            return original2.host;
          }
          return original2;
        }
        function getRenderedChildren(original2) {
          if (util.isShadowSlotElement(original2)) {
            return original2.assignedNodes();
          }
          return original2.childNodes;
        }
      }
      function processClone(clone, original) {
        if (!util.isElement(clone) || util.isShadowSlotElement(original)) {
          return Promise.resolve(clone);
        }
        return Promise.resolve().then(cloneStyle).then(clonePseudoElements).then(copyUserInput).then(fixSvg).then(function() {
          return clone;
        });
        function cloneStyle() {
          copyStyle(original, clone);
          function copyFont(source, target) {
            target.font = source.font;
            target.fontFamily = source.fontFamily;
            target.fontFeatureSettings = source.fontFeatureSettings;
            target.fontKerning = source.fontKerning;
            target.fontSize = source.fontSize;
            target.fontStretch = source.fontStretch;
            target.fontStyle = source.fontStyle;
            target.fontVariant = source.fontVariant;
            target.fontVariantCaps = source.fontVariantCaps;
            target.fontVariantEastAsian = source.fontVariantEastAsian;
            target.fontVariantLigatures = source.fontVariantLigatures;
            target.fontVariantNumeric = source.fontVariantNumeric;
            target.fontVariationSettings = source.fontVariationSettings;
            target.fontWeight = source.fontWeight;
          }
          function copyStyle(sourceElement, targetElement) {
            const sourceComputedStyles = getComputedStyle2(sourceElement);
            if (sourceComputedStyles.cssText) {
              targetElement.style.cssText = sourceComputedStyles.cssText;
              copyFont(sourceComputedStyles, targetElement.style);
            } else {
              copyUserComputedStyleFast(
                options,
                sourceElement,
                sourceComputedStyles,
                parentComputedStyles,
                targetElement
              );
              if (parentComputedStyles === null) {
                [
                  "inset-block",
                  "inset-block-start",
                  "inset-block-end"
                ].forEach((prop) => targetElement.style.removeProperty(prop));
                ["left", "right", "top", "bottom"].forEach((prop) => {
                  if (targetElement.style.getPropertyValue(prop)) {
                    targetElement.style.setProperty(prop, "0px");
                  }
                });
              }
            }
          }
        }
        function clonePseudoElements() {
          const cloneClassName = util.uid();
          [":before", ":after"].forEach(function(element) {
            clonePseudoElement(element);
          });
          function clonePseudoElement(element) {
            const style = getComputedStyle2(original, element);
            const content = style.getPropertyValue("content");
            if (content === "" || content === "none") {
              return;
            }
            const currentClass = clone.getAttribute("class") || "";
            clone.setAttribute("class", `${currentClass} ${cloneClassName}`);
            const styleElement = document.createElement("style");
            styleElement.appendChild(formatPseudoElementStyle());
            clone.appendChild(styleElement);
            function formatPseudoElementStyle() {
              const selector = `.${cloneClassName}:${element}`;
              const cssText = style.cssText ? formatCssText() : formatCssProperties();
              return document.createTextNode(`${selector}{${cssText}}`);
              function formatCssText() {
                return `${style.cssText} content: ${content};`;
              }
              function formatCssProperties() {
                const styleText = util.asArray(style).map(formatProperty).join("; ");
                return `${styleText};`;
                function formatProperty(name) {
                  const propertyValue = style.getPropertyValue(name);
                  const propertyPriority = style.getPropertyPriority(name) ? " !important" : "";
                  return `${name}: ${propertyValue}${propertyPriority}`;
                }
              }
            }
          }
        }
        function copyUserInput() {
          if (util.isHTMLTextAreaElement(original)) {
            clone.innerHTML = original.value;
          }
          if (util.isHTMLInputElement(original)) {
            clone.setAttribute("value", original.value);
          }
        }
        function fixSvg() {
          if (util.isSVGElement(clone)) {
            clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
            if (util.isSVGRectElement(clone)) {
              ["width", "height"].forEach(function(attribute) {
                const value = clone.getAttribute(attribute);
                if (value) {
                  clone.style.setProperty(attribute, value);
                }
              });
            }
          }
        }
      }
    }
    function embedFonts(node) {
      return fontFaces.resolveAll().then(function(cssText) {
        if (cssText !== "") {
          const styleNode = document.createElement("style");
          node.appendChild(styleNode);
          styleNode.appendChild(document.createTextNode(cssText));
        }
        return node;
      });
    }
    function inlineImages(node) {
      return images.inlineAll(node).then(function() {
        return node;
      });
    }
    function newUtil() {
      let uid_index = 0;
      return {
        escape: escapeRegEx,
        isDataUrl,
        canvasToBlob,
        resolveUrl,
        getAndEncode,
        uid,
        delay,
        asArray,
        escapeXhtml,
        makeImage,
        width,
        height,
        getWindow,
        isElement,
        isElementHostForOpenShadowRoot,
        isShadowRoot,
        isInShadowRoot,
        isHTMLElement,
        isHTMLCanvasElement,
        isHTMLInputElement,
        isHTMLImageElement,
        isHTMLLinkElement,
        isHTMLScriptElement,
        isHTMLStyleElement,
        isHTMLTextAreaElement,
        isShadowSlotElement,
        isSVGElement,
        isSVGRectElement,
        isDimensionMissing
      };
      function getWindow(node) {
        const ownerDocument = node ? node.ownerDocument : void 0;
        return (ownerDocument ? ownerDocument.defaultView : void 0) || global || window;
      }
      function isElementHostForOpenShadowRoot(value) {
        return isElement(value) && value.shadowRoot !== null;
      }
      function isShadowRoot(value) {
        return value instanceof getWindow(value).ShadowRoot;
      }
      function isInShadowRoot(value) {
        return value !== null && Object.prototype.hasOwnProperty.call(value, "getRootNode") && isShadowRoot(value.getRootNode());
      }
      function isElement(value) {
        return value instanceof getWindow(value).Element;
      }
      function isHTMLCanvasElement(value) {
        return value instanceof getWindow(value).HTMLCanvasElement;
      }
      function isHTMLElement(value) {
        return value instanceof getWindow(value).HTMLElement;
      }
      function isHTMLImageElement(value) {
        return value instanceof getWindow(value).HTMLImageElement;
      }
      function isHTMLInputElement(value) {
        return value instanceof getWindow(value).HTMLInputElement;
      }
      function isHTMLLinkElement(value) {
        return value instanceof getWindow(value).HTMLLinkElement;
      }
      function isHTMLScriptElement(value) {
        return value instanceof getWindow(value).HTMLScriptElement;
      }
      function isHTMLStyleElement(value) {
        return value instanceof getWindow(value).HTMLStyleElement;
      }
      function isHTMLTextAreaElement(value) {
        return value instanceof getWindow(value).HTMLTextAreaElement;
      }
      function isShadowSlotElement(value) {
        return isInShadowRoot(value) && value instanceof getWindow(value).HTMLSlotElement;
      }
      function isSVGElement(value) {
        return value instanceof getWindow(value).SVGElement;
      }
      function isSVGRectElement(value) {
        return value instanceof getWindow(value).SVGRectElement;
      }
      function isDataUrl(url) {
        return url.search(/^(data:)/) !== -1;
      }
      function isDimensionMissing(value) {
        return isNaN(value) || value <= 0;
      }
      function asBlob(canvas) {
        return new Promise(function(resolve) {
          const binaryString = atob(canvas.toDataURL().split(",")[1]);
          const length = binaryString.length;
          const binaryArray = new Uint8Array(length);
          for (let i = 0; i < length; i++) {
            binaryArray[i] = binaryString.charCodeAt(i);
          }
          resolve(
            new Blob([binaryArray], {
              type: "image/png"
            })
          );
        });
      }
      function canvasToBlob(canvas) {
        if (canvas.toBlob) {
          return new Promise(function(resolve) {
            canvas.toBlob(resolve);
          });
        }
        return asBlob(canvas);
      }
      function resolveUrl(url, baseUrl) {
        const doc = document.implementation.createHTMLDocument();
        const base = doc.createElement("base");
        doc.head.appendChild(base);
        const a = doc.createElement("a");
        doc.body.appendChild(a);
        base.href = baseUrl;
        a.href = url;
        return a.href;
      }
      function uid() {
        return `u${fourRandomChars()}${uid_index++}`;
        function fourRandomChars() {
          return `0000${(Math.random() * Math.pow(36, 4) << 0).toString(
            36
          )}`.slice(-4);
        }
      }
      function makeImage(uri) {
        if (uri === "data:,") {
          return Promise.resolve();
        }
        return new Promise(function(resolve, reject) {
          const image = new Image();
          if (domtoimage2.impl.options.useCredentials) {
            image.crossOrigin = "use-credentials";
          }
          image.onload = function() {
            if (window && window.requestAnimationFrame) {
              window.requestAnimationFrame(function() {
                resolve(image);
              });
            } else {
              resolve(image);
            }
          };
          image.onerror = reject;
          image.src = uri;
        });
      }
      function getAndEncode(url) {
        let cacheEntry = domtoimage2.impl.urlCache.find(function(el) {
          return el.url === url;
        });
        if (!cacheEntry) {
          cacheEntry = {
            url,
            promise: null
          };
          domtoimage2.impl.urlCache.push(cacheEntry);
        }
        if (cacheEntry.promise === null) {
          if (domtoimage2.impl.options.cacheBust) {
            url += (/\?/.test(url) ? "&" : "?") + (/* @__PURE__ */ new Date()).getTime();
          }
          cacheEntry.promise = new Promise(function(resolve) {
            const httpTimeout = domtoimage2.impl.options.httpTimeout;
            const request = new XMLHttpRequest();
            request.onreadystatechange = done;
            request.ontimeout = timeout;
            request.responseType = "blob";
            request.timeout = httpTimeout;
            if (domtoimage2.impl.options.useCredentialsFilters.length > 0) {
              domtoimage2.impl.options.useCredentials = domtoimage2.impl.options.useCredentialsFilters.filter(
                (credentialsFilter) => url.search(credentialsFilter) >= 0
              ).length > 0;
            }
            if (domtoimage2.impl.options.useCredentials) {
              request.withCredentials = true;
            }
            if (domtoimage2.impl.options.corsImg && url.indexOf("http") === 0 && url.indexOf(window.location.origin) === -1) {
              const method = (domtoimage2.impl.options.corsImg.method || "GET").toUpperCase() === "POST" ? "POST" : "GET";
              request.open(
                method,
                (domtoimage2.impl.options.corsImg.url || "").replace(
                  "#{cors}",
                  url
                ),
                true
              );
              let isJson = false;
              const headers = domtoimage2.impl.options.corsImg.headers || {};
              Object.keys(headers).forEach(function(key) {
                if (headers[key].indexOf("application/json") !== -1) {
                  isJson = true;
                }
                request.setRequestHeader(key, headers[key]);
              });
              const corsData = handleJson(
                domtoimage2.impl.options.corsImg.data || ""
              );
              Object.keys(corsData).forEach(function(key) {
                if (typeof corsData[key] === "string") {
                  corsData[key] = corsData[key].replace("#{cors}", url);
                }
              });
              request.send(isJson ? JSON.stringify(corsData) : corsData);
            } else {
              request.open("GET", url, true);
              request.send();
            }
            let placeholder;
            if (domtoimage2.impl.options.imagePlaceholder) {
              const split = domtoimage2.impl.options.imagePlaceholder.split(/,/);
              if (split && split[1]) {
                placeholder = split[1];
              }
            }
            function done() {
              if (request.readyState !== 4) {
                return;
              }
              if (request.status >= 300) {
                if (placeholder) {
                  resolve(placeholder);
                } else {
                  fail(
                    `cannot fetch resource: ${url}, status: ${request.status}`
                  );
                }
                return;
              }
              const encoder = new FileReader();
              encoder.onloadend = function() {
                resolve(encoder.result);
              };
              encoder.readAsDataURL(request.response);
            }
            function timeout() {
              if (placeholder) {
                resolve(placeholder);
              } else {
                fail(
                  `timeout of ${httpTimeout}ms occured while fetching resource: ${url}`
                );
              }
            }
            function handleJson(data) {
              try {
                return JSON.parse(JSON.stringify(data));
              } catch (e) {
                fail("corsImg.data is missing or invalid");
                return;
              }
            }
            function fail(message) {
              console.error(message);
              resolve("");
            }
          });
        }
        return cacheEntry.promise;
      }
      function escapeRegEx(string) {
        return string.replace(/([.*+?^${}()|[]\/\\])/g, "\\$1");
      }
      function delay(ms) {
        return function(arg) {
          return new Promise(function(resolve) {
            setTimeout(function() {
              resolve(arg);
            }, ms);
          });
        };
      }
      function asArray(arrayLike) {
        const array = [];
        const length = arrayLike.length;
        for (let i = 0; i < length; i++) {
          array.push(arrayLike[i]);
        }
        return array;
      }
      function escapeXhtml(string) {
        return string.replace(/%/g, "%25").replace(/#/g, "%23").replace(/\n/g, "%0A");
      }
      function width(node) {
        const width2 = px(node, "width");
        if (!isNaN(width2)) return width2;
        const leftBorder = px(node, "border-left-width");
        const rightBorder = px(node, "border-right-width");
        return node.scrollWidth + leftBorder + rightBorder;
      }
      function height(node) {
        const height2 = px(node, "height");
        if (!isNaN(height2)) return height2;
        const topBorder = px(node, "border-top-width");
        const bottomBorder = px(node, "border-bottom-width");
        return node.scrollHeight + topBorder + bottomBorder;
      }
      function px(node, styleProperty) {
        if (node.nodeType === ELEMENT_NODE) {
          let value = getComputedStyle2(node).getPropertyValue(styleProperty);
          if (value.slice(-2) === "px") {
            value = value.slice(0, -2);
            return parseFloat(value);
          }
        }
        return NaN;
      }
    }
    function newInliner() {
      const URL_REGEX = /url\(['"]?([^'"]+?)['"]?\)/g;
      return {
        inlineAll,
        shouldProcess,
        impl: {
          readUrls,
          inline
        }
      };
      function shouldProcess(string) {
        return string.search(URL_REGEX) !== -1;
      }
      function readUrls(string) {
        const result = [];
        let match;
        while ((match = URL_REGEX.exec(string)) !== null) {
          result.push(match[1]);
        }
        return result.filter(function(url) {
          return !util.isDataUrl(url);
        });
      }
      function inline(string, url, baseUrl, get) {
        return Promise.resolve(url).then(function(urlValue) {
          return baseUrl ? util.resolveUrl(urlValue, baseUrl) : urlValue;
        }).then(get || util.getAndEncode).then(function(dataUrl) {
          return string.replace(urlAsRegex(url), `$1${dataUrl}$3`);
        });
        function urlAsRegex(urlValue) {
          return new RegExp(
            `(url\\(['"]?)(${util.escape(urlValue)})(['"]?\\))`,
            "g"
          );
        }
      }
      function inlineAll(string, baseUrl, get) {
        if (nothingToInline()) {
          return Promise.resolve(string);
        }
        return Promise.resolve(string).then(readUrls).then(function(urls) {
          let done = Promise.resolve(string);
          urls.forEach(function(url) {
            done = done.then(function(prefix) {
              return inline(prefix, url, baseUrl, get);
            });
          });
          return done;
        });
        function nothingToInline() {
          return !shouldProcess(string);
        }
      }
    }
    function newFontFaces() {
      return {
        resolveAll,
        impl: {
          readAll
        }
      };
      function resolveAll() {
        return readAll().then(function(webFonts) {
          return Promise.all(
            webFonts.map(function(webFont) {
              return webFont.resolve();
            })
          );
        }).then(function(cssStrings) {
          return cssStrings.join("\n");
        });
      }
      function readAll() {
        return Promise.resolve(util.asArray(document.styleSheets)).then(getCssRules).then(selectWebFontRules).then(function(rules) {
          return rules.map(newWebFont);
        });
        function selectWebFontRules(cssRules) {
          return cssRules.filter(function(rule) {
            return rule.type === CSSRule.FONT_FACE_RULE;
          }).filter(function(rule) {
            return inliner.shouldProcess(rule.style.getPropertyValue("src"));
          });
        }
        function getCssRules(styleSheets) {
          const cssRules = [];
          styleSheets.forEach(function(sheet) {
            if (Object.prototype.hasOwnProperty.call(
              Object.getPrototypeOf(sheet),
              "cssRules"
            )) {
              try {
                util.asArray(sheet.cssRules || []).forEach(
                  cssRules.push.bind(cssRules)
                );
              } catch (e) {
                console.error(
                  `domtoimage: Error while reading CSS rules from ${sheet.href}`,
                  e.toString()
                );
              }
            }
          });
          return cssRules;
        }
        function newWebFont(webFontRule) {
          return {
            resolve: function resolve() {
              const baseUrl = (webFontRule.parentStyleSheet || {}).href;
              return inliner.inlineAll(webFontRule.cssText, baseUrl);
            },
            src: function() {
              return webFontRule.style.getPropertyValue("src");
            }
          };
        }
      }
    }
    function newImages() {
      return {
        inlineAll,
        impl: {
          newImage
        }
      };
      function newImage(element) {
        return {
          inline
        };
        function inline(get) {
          if (util.isDataUrl(element.src)) {
            return Promise.resolve();
          }
          return Promise.resolve(element.src).then(get || util.getAndEncode).then(function(dataUrl) {
            return new Promise(function(resolve) {
              element.onload = resolve;
              element.onerror = resolve;
              element.src = dataUrl;
            });
          });
        }
      }
      function inlineAll(node) {
        if (!util.isElement(node)) {
          return Promise.resolve(node);
        }
        return inlineCSSProperty(node).then(function() {
          if (util.isHTMLImageElement(node)) {
            return newImage(node).inline();
          } else {
            return Promise.all(
              util.asArray(node.childNodes).map(function(child) {
                return inlineAll(child);
              })
            );
          }
        });
        function inlineCSSProperty(node2) {
          const properties = ["background", "background-image"];
          const inliningTasks = properties.map(function(propertyName) {
            const value = node2.style.getPropertyValue(propertyName);
            const priority = node2.style.getPropertyPriority(propertyName);
            if (!value) {
              return Promise.resolve();
            }
            return inliner.inlineAll(value).then(function(inlinedValue) {
              node2.style.setProperty(propertyName, inlinedValue, priority);
            });
          });
          return Promise.all(inliningTasks).then(function() {
            return node2;
          });
        }
      }
    }
    function setStyleProperty(targetStyle, name, value, priority) {
      const needs_prefixing = ["background-clip"].indexOf(name) >= 0;
      if (priority) {
        targetStyle.setProperty(name, value, priority);
        if (needs_prefixing) {
          targetStyle.setProperty(`-webkit-${name}`, value, priority);
        }
      } else {
        targetStyle.setProperty(name, value);
        if (needs_prefixing) {
          targetStyle.setProperty(`-webkit-${name}`, value);
        }
      }
    }
    function copyUserComputedStyleFast(options, sourceElement, sourceComputedStyles, parentComputedStyles, targetElement) {
      const defaultStyle = domtoimage2.impl.options.copyDefaultStyles ? getDefaultStyle(options, sourceElement) : {};
      const targetStyle = targetElement.style;
      util.asArray(sourceComputedStyles).forEach(function(name) {
        const sourceValue = sourceComputedStyles.getPropertyValue(name);
        const defaultValue = defaultStyle[name];
        const parentValue = parentComputedStyles ? parentComputedStyles.getPropertyValue(name) : void 0;
        if (sourceValue !== defaultValue || parentComputedStyles && sourceValue !== parentValue) {
          const priority = sourceComputedStyles.getPropertyPriority(name);
          setStyleProperty(targetStyle, name, sourceValue, priority);
        }
      });
    }
    let removeDefaultStylesTimeoutId = null;
    let tagNameDefaultStyles = {};
    const ascentStoppers = [
      // these come from https://developer.mozilla.org/en-US/docs/Web/HTML/Block-level_elements
      "ADDRESS",
      "ARTICLE",
      "ASIDE",
      "BLOCKQUOTE",
      "DETAILS",
      "DIALOG",
      "DD",
      "DIV",
      "DL",
      "DT",
      "FIELDSET",
      "FIGCAPTION",
      "FIGURE",
      "FOOTER",
      "FORM",
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
      "HEADER",
      "HGROUP",
      "HR",
      "LI",
      "MAIN",
      "NAV",
      "OL",
      "P",
      "PRE",
      "SECTION",
      "SVG",
      "TABLE",
      "UL",
      // this is some non-standard ones
      "math",
      // intentionally lowercase, thanks Safari
      "svg",
      // in case we have an svg embedded element
      // these are ultimate stoppers in case something drastic changes in how the DOM works
      "BODY",
      "HEAD",
      "HTML"
    ];
    function getDefaultStyle(options, sourceElement) {
      const tagHierarchy = computeTagHierarchy(sourceElement);
      const tagKey = computeTagKey(tagHierarchy);
      if (tagNameDefaultStyles[tagKey]) {
        return tagNameDefaultStyles[tagKey];
      }
      const sandboxWindow = ensureSandboxWindow();
      const defaultElement = constructElementHierachy(
        sandboxWindow.document,
        tagHierarchy
      );
      const defaultStyle = computeStyleForDefaults(sandboxWindow, defaultElement);
      destroyElementHierarchy(defaultElement);
      tagNameDefaultStyles[tagKey] = defaultStyle;
      return defaultStyle;
      function computeTagHierarchy(sourceNode) {
        const tagNames = [];
        do {
          if (sourceNode.nodeType === ELEMENT_NODE) {
            const tagName = sourceNode.tagName;
            tagNames.push(tagName);
            if (ascentStoppers.includes(tagName)) {
              break;
            }
          }
          sourceNode = sourceNode.parentNode;
        } while (sourceNode);
        return tagNames;
      }
      function computeTagKey(tagHierarchy2) {
        if (options.styleCaching === "relaxed") {
          return tagHierarchy2.filter((_, i, a) => i === 0 || i === a.length - 1).join(">");
        }
        return tagHierarchy2.join(">");
      }
      function constructElementHierachy(sandboxDocument, tagHierarchy2) {
        let element = sandboxDocument.body;
        do {
          const childTagName = tagHierarchy2.pop();
          const childElement = sandboxDocument.createElement(childTagName);
          element.appendChild(childElement);
          element = childElement;
        } while (tagHierarchy2.length > 0);
        element.textContent = "​";
        return element;
      }
      function computeStyleForDefaults(sandboxWindow2, defaultElement2) {
        const defaultStyle2 = {};
        const defaultComputedStyle = sandboxWindow2.getComputedStyle(defaultElement2);
        util.asArray(defaultComputedStyle).forEach(function(name) {
          defaultStyle2[name] = name === "width" || name === "height" ? "auto" : defaultComputedStyle.getPropertyValue(name);
        });
        return defaultStyle2;
      }
      function destroyElementHierarchy(element) {
        do {
          const parentElement = element.parentElement;
          if (parentElement !== null) {
            parentElement.removeChild(element);
          }
          element = parentElement;
        } while (element && element.tagName !== "BODY");
      }
    }
    function ensureSandboxWindow() {
      if (sandbox) {
        return sandbox.contentWindow;
      }
      const charsetToUse = document.characterSet || "UTF-8";
      const docType = document.doctype;
      const docTypeDeclaration = docType ? `<!DOCTYPE ${escapeHTML(docType.name)} ${escapeHTML(
        docType.publicId
      )} ${escapeHTML(docType.systemId)}`.trim() + ">" : "";
      sandbox = document.createElement("iframe");
      sandbox.id = "domtoimage-sandbox-" + util.uid();
      sandbox.style.visibility = "hidden";
      sandbox.style.position = "fixed";
      document.body.appendChild(sandbox);
      return tryTechniques(
        sandbox,
        docTypeDeclaration,
        charsetToUse,
        "domtoimage-sandbox"
      );
      function escapeHTML(unsafeText) {
        if (unsafeText) {
          const div = document.createElement("div");
          div.innerText = unsafeText;
          return div.innerHTML;
        } else {
          return "";
        }
      }
      function tryTechniques(sandbox2, doctype, charset, title) {
        try {
          sandbox2.contentWindow.document.write(
            `${doctype}<html><head><meta charset='${charset}'><title>${title}</title></head><body></body></html>`
          );
          return sandbox2.contentWindow;
        } catch (_) {
        }
        const metaCharset = document.createElement("meta");
        metaCharset.setAttribute("charset", charset);
        try {
          const sandboxDocument = document.implementation.createHTMLDocument(title);
          sandboxDocument.head.appendChild(metaCharset);
          const sandboxHTML = doctype + sandboxDocument.documentElement.outerHTML;
          sandbox2.setAttribute("srcdoc", sandboxHTML);
          return sandbox2.contentWindow;
        } catch (_) {
        }
        sandbox2.contentDocument.head.appendChild(metaCharset);
        sandbox2.contentDocument.title = title;
        return sandbox2.contentWindow;
      }
    }
    function removeSandbox() {
      if (sandbox) {
        document.body.removeChild(sandbox);
        sandbox = null;
      }
      if (removeDefaultStylesTimeoutId) {
        clearTimeout(removeDefaultStylesTimeoutId);
      }
      removeDefaultStylesTimeoutId = setTimeout(() => {
        removeDefaultStylesTimeoutId = null;
        tagNameDefaultStyles = {};
      }, 20 * 1e3);
    }
  })(typeof window !== "undefined" ? window : globalThis);
  var dom_to_image_more_default = domtoimage;

  // src/features/screenshot.ts
  function postMeta(article) {
    const nameNode = article.querySelector('[data-testid="User-Name"]');
    const match = nameNode?.innerText.match(/@([A-Za-z0-9_]+)/);
    const link = article.querySelector('a[href*="/status/"]');
    return {
      author: match?.[1] ?? "x",
      postId: link?.href.match(/\/status\/(\d+)/)?.[1] ?? String(Date.now())
    };
  }
  function blobToSave(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4e3);
  }
  async function captureArticle(article) {
    const settings = getSettings().screenshot;
    if (!settings.enabled) return;
    const options = {
      format: settings.format,
      quality: settings.quality,
      scale: settings.scale
    };
    const { author, postId } = postMeta(article);
    const base = safeFilename(`x_${author}_${postId}`);
    const width = article.clientWidth || 600;
    const scale = Math.max(1, Math.min(4, options.scale));
    const baseOptions = {
      width: width * scale,
      height: article.offsetHeight * scale,
      bgcolor: getComputedStyle(document.body).backgroundColor || "#ffffff",
      style: {
        transform: `scale(${scale})`,
        transformOrigin: "top left",
        width: `${width}px`
      },
      filter: (node) => {
        if (!(node instanceof HTMLElement)) return true;
        return !node.hasAttribute("data-omx-skip-capture");
      }
    };
    const blob = options.format === "jpeg" ? await dom_to_image_more_default.toJpeg(article, { ...baseOptions, quality: options.quality }) : await dom_to_image_more_default.toBlob(article, baseOptions);
    const ext = options.format === "jpeg" ? "jpg" : "png";
    blobToSave(blob, `${base}.${ext}`);
  }

  // src/ui/inline.ts
  var DOWNLOAD_ATTR = "data-omx-download";
  var SHOT_ATTR = "data-omx-shot";
  function makeButton(attr, label, title, handler) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "omx-inline-btn";
    btn.setAttribute(attr, "1");
    btn.setAttribute("data-omx-skip-capture", "1");
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.textContent = label;
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      handler();
    });
    return btn;
  }
  function articleMeta(article) {
    const link = article.querySelector('a[href*="/status/"]');
    const id = link?.href.match(/\/status\/(\d+)/)?.[1] || String(Date.now());
    const nameNode = article.querySelector('[data-testid="User-Name"]');
    const handle = nameNode?.innerText.match(/@([A-Za-z0-9_]+)/)?.[1] || "";
    const text = article.querySelector('[data-testid="tweetText"]')?.innerText || "";
    return { id, handle, text, url: link?.href || "" };
  }
  async function saveReadLater(article) {
    const m = articleMeta(article);
    await putPost({
      id: m.id,
      author: m.handle,
      handle: m.handle,
      text: m.text,
      createdAt: Date.now(),
      capturedAt: Date.now(),
      source: "saved",
      url: m.url,
      media: [],
      favorite: false,
      pinned: false,
      note: "",
      readLater: true
    });
    toast(t("action.savedReadLater"));
  }
  function copyToClipboard(value) {
    navigator.clipboard?.writeText(value).then(
      () => toast(t("action.copied")),
      () => toast(t("action.copyFailed"))
    );
  }
  function inject(article) {
    const settings = getSettings();
    const bar = article.querySelector('[role="group"]');
    if (!bar) return;
    if (!article.querySelector("[data-omx-save]")) {
      bar.appendChild(makeButton("data-omx-save", "⏱", t("action.readLater"), () => void saveReadLater(article)));
      bar.appendChild(makeButton("data-omx-copytext", "⧉", t("action.copyText"), () => copyToClipboard(articleMeta(article).text)));
      bar.appendChild(makeButton("data-omx-copylink", "🔗", t("action.copyLink"), () => copyToClipboard(articleMeta(article).url)));
      bar.appendChild(
        makeButton("data-omx-translate", "译", t("action.translate"), () => {
          const text = articleMeta(article).text;
          window.open(
            `https://translate.google.com/?sl=auto&tl=zh-CN&text=${encodeURIComponent(text)}&op=translate`,
            "_blank",
            "noopener"
          );
        })
      );
    }
    if (settings.download.enabled && !article.querySelector(`[${DOWNLOAD_ATTR}]`)) {
      bar.appendChild(
        makeButton(DOWNLOAD_ATTR, "⤓", t("action.download"), async () => {
          const n = await downloadArticleMedia(article);
          if (!settings.download.silent) {
            toast(n > 0 ? t("action.downloading", { n }) : t("action.noMedia"));
          }
        })
      );
    }
    if (settings.screenshot.enabled && !article.querySelector(`[${SHOT_ATTR}]`)) {
      bar.appendChild(
        makeButton(SHOT_ATTR, "⎙", t("action.screenshot"), async () => {
          toast(t("action.capturing"));
          try {
            await captureArticle(article);
          } catch (err) {
            console.error("[Oh My X] screenshot failed", err);
            toast(t("action.captureFailed"));
          }
        })
      );
    }
  }
  function startHotkeys() {
    let last = null;
    document.addEventListener(
      "mouseover",
      (event) => {
        const article = event.target.closest?.('article[data-testid="tweet"]');
        if (article) last = article;
      },
      true
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (!getSettings().hotkeys) return;
        if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
        if (!last) return;
        if (event.key === "d") {
          event.preventDefault();
          void downloadArticleMedia(last);
        } else if (event.key === "s") {
          event.preventDefault();
          void captureArticle(last);
        }
      },
      true
    );
  }
  function startInlineButtons() {
    const scan2 = () => {
      const articles = document.querySelectorAll('article[data-testid="tweet"], article[role="article"]');
      for (const article of articles) inject(article);
    };
    scan2();
    const observer2 = new MutationObserver(() => scan2());
    observer2.observe(document.documentElement, { childList: true, subtree: true });
    onSettingsChange(() => scan2());
  }

  // src/main.ts
  function registerMenus() {
    if (typeof GM_registerMenuCommand !== "function") return;
    GM_registerMenuCommand("打开 / 关闭面板 (Alt+X)", () => togglePanel());
    GM_registerMenuCommand("切换主题", () => {
      const current = getSettings().theme;
      const next = current === "auto" ? "dark" : current === "dark" ? "light" : "auto";
      updateSettings({ theme: next });
      toast(`主题：${next}`);
    });
    GM_registerMenuCommand("恢复默认设置", () => {
      if (window.confirm("确定恢复默认设置？")) {
        resetSettings();
        location.reload();
      }
    });
  }
  function bindHotkey() {
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "x") {
          if (isTypingTarget(event.target)) return;
          event.preventDefault();
          togglePanel();
        }
      },
      true
    );
  }
  installStyles();
  installNetworkHooks();
  function start() {
    mountOverlay();
    startFiltering();
    startPostCapture();
    startLayout();
    startReading();
    startAppearance();
    startXTweaks();
    startInlineButtons();
    startHotkeys();
    registerMenus();
    bindHotkey();
  }
  onReady(start);
})();
