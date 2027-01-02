// ==UserScript==
// @name         Oh My X
// @name:zh-CN   Oh My X
// @namespace    https://github.com/wahaha1024
// @version      0.9.59
// @description  A personal X (Twitter) toolkit: local post history, ad/adult-spam filtering, media download, post screenshots, and layout tuning.
// @description:zh-CN 个人向 X 增强工具：本地帖子记录与搜索、广告与黄推过滤、媒体批量下载、帖子截图、栏宽与图片缩放调节。
// @author       wahaha
// @match        https://x.com/*
// @match        https://m.x.com/*
// @match        https://twitter.com/*
// @grant        GM_addStyle
// @grant        GM_addValueChangeListener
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
// @connect      twitter.com
// @connect      ton.twitter.com
// @connect      raw.githubusercontent.com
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
  var DEFAULT_LAYOUT_PCTS = { leftPct: 16, centerPct: 68, rightPct: 16 };
  var OLD_LAYOUT_PCTS = { leftPct: 22, centerPct: 49, rightPct: 29 };
  var DEFAULT_SETTINGS = {
    enabled: true,
    theme: "auto",
    language: "zh-CN",
    hotkeys: false,
    badge: { left: -1, top: -1 },
    reading: {
      fontSize: 0,
      // 0 = follow X display font size
      lineHeight: 1.6,
      fontFamily: "system",
      contentWidth: 655,
      contentFollowCenter: true,
      theme: "follow",
      focusMode: false,
      fontFollowV2: true
    },
    eyeCare: {
      enabled: false,
      mode: "green",
      opacities: { green: 0.3, yellow: 0.3, dark: 0.3 }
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
      highlightWords: [],
      minEngagement: 0
    },
    download: {
      enabled: true,
      images: true,
      videos: true,
      gifs: true,
      zip: false,
      // Default off (v0.9.32): long-press auto-download collides
      // with drag-select / native long-press save gestures.
      // Stored settings keep their saved value either way.
      longPressSelect: false,
      lightbox: true,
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
      enabled: false,
      optInMigrated: false,
      maxRecords: 5e3,
      autoCleanDays: 30,
      recordDetailPage: false
    },
    layout: {
      enabled: false,
      fullWidth: false,
      centerFill: true,
      leftPct: 16,
      centerPct: 68,
      rightPct: 16,
      imageScale: 0.5,
      imageMaxHeight: 50,
      hideSidebar: false,
      hideLeft: false,
      rightGap: 16,
      navDensity: "default",
      hideMetrics: false,
      align: "left",
      fullWidthMedia: false,
      defaultsMigrated: false
    },
    popup: {
      enabled: true,
      autoExpandShowMore: true
    },
    customJs: {
      enabled: false,
      url: "",
      code: ""
    }
  };
  var cache = null;
  var listeners = /* @__PURE__ */ new Set();
  function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function merge(base, patch) {
    if (Array.isArray(base)) {
      if (!Array.isArray(patch)) return base;
      return patch.filter((v) => typeof v === "string");
    }
    if (!isObject(base)) {
      if (patch === void 0) return base;
      if (typeof base === "number") {
        return typeof patch === "number" && Number.isFinite(patch) ? patch : base;
      }
      if (typeof patch !== typeof base) return base;
      return patch;
    }
    if (!isObject(patch)) return base;
    const out = { ...base };
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in out)) continue;
      out[key] = merge(out[key], value);
    }
    return out;
  }
  function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }
  var ENUMS = {
    language: ["zh-CN", "en"],
    adultSpamLevel: ["conservative", "standard", "aggressive"],
    retweets: ["show", "hide"],
    quoteTweets: ["show", "dim", "hide"],
    navDensity: ["default", "comfortable", "compact"],
    align: ["left", "center"],
    fontFamily: ["system", "pingfang", "yahei", "noto", "serif"],
    density: ["comfortable", "compact"],
    avatar: ["circle", "rounded"],
    format: ["png", "jpeg"],
    mode: ["green", "yellow", "dark"]
  };
  function sanitize(s) {
    const clamp2 = (v, lo, hi, fallback) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
    const walk = (obj) => {
      for (const [key, value] of Object.entries(obj)) {
        if (isObject(value)) walk(value);
        else if (typeof value === "string" && ENUMS[key] && !ENUMS[key].includes(value)) {
          obj[key] = ENUMS[key][0];
          if (key === "language") obj[key] = "zh-CN";
          if (key === "adultSpamLevel") obj[key] = "standard";
          if (key === "fontFamily") obj[key] = "system";
          if (key === "density") obj[key] = "comfortable";
          if (key === "format") obj[key] = "png";
        }
      }
    };
    walk(s);
    if (!["auto", "dark", "light"].includes(s.theme)) s.theme = "auto";
    if (!["follow", "paper", "oled"].includes(s.reading.theme)) s.reading.theme = "follow";
    s.reading.fontSize = s.reading.fontSize <= 0 ? 0 : clamp2(s.reading.fontSize, 10, 32, 0);
    s.reading.lineHeight = clamp2(s.reading.lineHeight, 1, 2.5, 1.6);
    s.reading.contentWidth = clamp2(s.reading.contentWidth, 320, 2e3, 655);
    s.layout.leftPct = clamp2(s.layout.leftPct, 0, 80, 16);
    s.layout.centerPct = clamp2(s.layout.centerPct, 0, 100, 68);
    s.layout.rightPct = clamp2(s.layout.rightPct, 0, 80, 16);
    {
      let { leftPct, rightPct } = s.layout;
      const sideSum = leftPct + rightPct;
      if (sideSum > 90) {
        const scale2 = 90 / sideSum;
        leftPct = Math.round(leftPct * scale2 * 10) / 10;
        rightPct = Math.round((90 - leftPct) * 10) / 10;
      }
      s.layout.leftPct = leftPct;
      s.layout.rightPct = rightPct;
      const residual = Math.round((100 - leftPct - rightPct) * 10) / 10;
      s.layout.centerPct = s.layout.centerFill === false ? Math.min(s.layout.centerPct, residual) : residual;
    }
    s.layout.imageScale = clamp2(s.layout.imageScale, 0.1, 1.6, 0.5);
    s.layout.imageMaxHeight = clamp2(s.layout.imageMaxHeight, 10, 100, 50);
    s.layout.rightGap = clamp2(s.layout.rightGap, 0, 200, 16);
    s.screenshot.quality = clamp2(s.screenshot.quality, 0.1, 1, 0.92);
    s.screenshot.scale = clamp2(s.screenshot.scale, 1, 4, 2);
    s.posts.maxRecords = Math.round(clamp2(s.posts.maxRecords, 100, 5e4, 5e3));
    s.posts.autoCleanDays = clamp2(s.posts.autoCleanDays, 0, 3650, 30);
    s.filter.minEngagement = Math.max(0, s.filter.minEngagement || 0);
    s.appearance.radius = clamp2(s.appearance.radius, 0, 40, 16);
    if (!/^#[0-9a-fA-F]{3,8}$/.test(s.appearance.accent)) s.appearance.accent = "#1d9bf0";
    for (const mode of ["green", "yellow", "dark"]) {
      s.eyeCare.opacities[mode] = clamp2(s.eyeCare.opacities[mode], 0, 1, 0.3);
    }
    return s;
  }
  function readStoredSettings() {
    try {
      if (typeof GM_getValue === "function") return GM_getValue(STORAGE_KEY, void 0);
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : void 0;
    } catch {
      return void 0;
    }
  }
  function persistSettings(next) {
    if (typeof GM_setValue === "function") {
      GM_setValue(STORAGE_KEY, next);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  }
  function migrateSettings(stored, s) {
    const storedLayout = isObject(stored) && isObject(stored.layout) ? stored.layout : null;
    if (storedLayout && typeof storedLayout.leftWidth === "number" && typeof storedLayout.centerWidth === "number" && typeof storedLayout.rightWidth === "number" && !("leftPct" in storedLayout) && !("centerPct" in storedLayout) && !("rightPct" in storedLayout)) {
      const total = storedLayout.leftWidth + storedLayout.centerWidth + storedLayout.rightWidth;
      if (total > 0) {
        const leftPct = Math.round(storedLayout.leftWidth / total * 100);
        const centerPct = Math.round(storedLayout.centerWidth / total * 100);
        s.layout = { ...s.layout, leftPct, centerPct, rightPct: 100 - leftPct - centerPct };
      }
    }
    const l = s.layout;
    if (!l.defaultsMigrated && l.leftPct === OLD_LAYOUT_PCTS.leftPct && l.centerPct === OLD_LAYOUT_PCTS.centerPct && l.rightPct === OLD_LAYOUT_PCTS.rightPct && s.reading.contentWidth === 600) {
      s.layout = { ...l, ...DEFAULT_LAYOUT_PCTS };
      s.reading = { ...s.reading, contentWidth: 655 };
    }
    if (!s.layout.defaultsMigrated && (l.imageScale === 1 || l.imageScale === 0.85 || l.imageScale === 0.7)) {
      s.layout = { ...s.layout, imageScale: 0.5 };
    }
    if (!s.layout.defaultsMigrated) {
      s.layout = { ...s.layout, defaultsMigrated: true };
    }
    if (!isObject(stored) || !isObject(stored.layout) || !("fullWidth" in stored.layout)) {
      s.layout = { ...s.layout, fullWidth: false };
    }
    if (!s.posts.optInMigrated) {
      s.posts = { ...s.posts, enabled: false, optInMigrated: true };
    }
    if (!isObject(stored) || !isObject(stored.reading) || !("fontFollowV2" in stored.reading)) {
      if (s.reading.fontSize === 15 && s.reading.lineHeight === 1.6 && s.reading.fontFamily === "system") {
        s.reading = { ...s.reading, fontSize: 0 };
      }
      s.reading = { ...s.reading, fontFollowV2: true };
    }
    return sanitize(s);
  }
  function getSettings() {
    registerSettingsSync();
    if (cache) return cache;
    const stored = readStoredSettings();
    const merged = sanitize(merge(cloneDefaults(), stored));
    const before = JSON.stringify(merged);
    cache = migrateSettings(stored, merged);
    if (JSON.stringify(cache) !== before) {
      try {
        persistSettings(cache);
      } catch {
      }
    }
    return cache;
  }
  var syncRegistered = false;
  function adoptExternalSettings(newValue) {
    if (!isObject(newValue)) return;
    const next = migrateSettings(newValue, sanitize(merge(cloneDefaults(), newValue)));
    if (cache && JSON.stringify(cache) === JSON.stringify(next)) return;
    cache = next;
    for (const fn of listeners) {
      try {
        fn(next);
      } catch {
      }
    }
  }
  function registerSettingsSync() {
    if (syncRegistered) return;
    syncRegistered = true;
    let gmListener = false;
    try {
      if (typeof GM_addValueChangeListener === "function") {
        GM_addValueChangeListener(STORAGE_KEY, (_k, _old, newValue, remote) => {
          if (!remote) return;
          adoptExternalSettings(newValue);
        });
        gmListener = true;
      }
    } catch {
    }
    if (gmListener) return;
    try {
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("storage", (event) => {
          if (event.key !== STORAGE_KEY || !event.newValue) return;
          try {
            adoptExternalSettings(JSON.parse(event.newValue));
          } catch {
          }
        });
      }
    } catch {
    }
  }
  function syncCacheFromStorage() {
    registerSettingsSync();
    try {
      const stored = readStoredSettings();
      if (!isObject(stored) || !cache) return;
      const next = migrateSettings(stored, sanitize(merge(cloneDefaults(), stored)));
      if (JSON.stringify(cache) !== JSON.stringify(next)) cache = next;
    } catch {
    }
  }
  function saveSettings(next) {
    next = sanitize(next);
    cache = next;
    try {
      persistSettings(next);
    } catch (err2) {
      console.error("[Oh My X] failed to persist settings", err2);
    }
    for (const fn of listeners) {
      try {
        fn(next);
      } catch (err2) {
        console.error("[Oh My X] settings listener failed", err2);
      }
    }
  }
  function updateSettings(patch) {
    syncCacheFromStorage();
    const next = sanitize(merge(getSettings(), patch));
    saveSettings(next);
    return next;
  }
  function patchSection(key, patch) {
    syncCacheFromStorage();
    const next = sanitize(merge(getSettings(), { [key]: patch }));
    saveSettings(next);
    return next;
  }
  function onSettingsChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  function resetSettings() {
    const next = cloneDefaults();
    next.posts.optInMigrated = true;
    next.layout.defaultsMigrated = true;
    saveSettings(next);
    return getSettings();
  }
  function exportSettings() {
    return JSON.stringify({ version: 1, exportedAt: Date.now(), settings: getSettings() }, null, 2);
  }
  function importSettings(json) {
    const parsed = JSON.parse(json);
    if (!isObject(parsed) || !isObject(parsed.settings)) {
      throw new Error("not an Oh My X settings file");
    }
    if (typeof parsed.version === "number" && parsed.version > 1) {
      throw new Error("settings file from a newer version");
    }
    const next = sanitize(merge(getSettings(), parsed.settings));
    const importedReading = parsed.settings.reading;
    if (!isObject(importedReading) || !("fontFollowV2" in importedReading)) {
      if (next.reading.fontSize === 15 && next.reading.lineHeight === 1.6 && next.reading.fontFamily === "system") {
        next.reading = { ...next.reading, fontSize: 0 };
      }
    }
    next.reading = { ...next.reading, fontFollowV2: true };
    next.customJs = { ...next.customJs, enabled: false };
    next.posts = { ...next.posts, optInMigrated: true };
    next.layout = { ...next.layout, defaultsMigrated: true };
    saveSettings(next);
    return next;
  }

  // src/core/update.ts
  var UPDATE_URL = "https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js";
  function compareVersions(a, b) {
    const parse = (v) => {
      const clean = String(v).trim().replace(/^v/i, "").split("+")[0];
      const dash = clean.indexOf("-");
      const corePart = dash === -1 ? clean : clean.slice(0, dash);
      const prePart = dash === -1 ? null : clean.slice(dash + 1);
      return {
        core: corePart.split(".").map((n) => parseInt(n, 10) || 0),
        pre: prePart ? prePart.split(".").filter(Boolean) : null
      };
    };
    const pa = parse(a);
    const pb = parse(b);
    for (let i2 = 0; i2 < Math.max(pa.core.length, pb.core.length); i2++) {
      const d = (pa.core[i2] || 0) - (pb.core[i2] || 0);
      if (d !== 0) return d;
    }
    if (pa.pre === null && pb.pre === null) return 0;
    if (pa.pre === null) return 1;
    if (pb.pre === null) return -1;
    for (let i2 = 0; i2 < Math.max(pa.pre.length, pb.pre.length); i2++) {
      const x2 = pa.pre[i2];
      const y = pb.pre[i2];
      if (x2 === void 0) return -1;
      if (y === void 0) return 1;
      if (x2 === y) continue;
      const nx = /^\d+$/.test(x2) ? Number(x2) : null;
      const ny = /^\d+$/.test(y) ? Number(y) : null;
      if (nx !== null && ny !== null) return nx - ny;
      if (nx !== null) return -1;
      if (ny !== null) return 1;
      return x2 < y ? -1 : 1;
    }
    return 0;
  }
  var checking = false;
  function checkForUpdate(notify) {
    if (checking) return;
    checking = true;
    const done = () => {
      checking = false;
    };
    const current = typeof GM_info !== "undefined" && GM_info?.script?.version || "0.1.0";
    if (typeof GM_xmlhttpRequest !== "function") {
      done();
      window.open(UPDATE_URL, "_blank");
      return;
    }
    GM_xmlhttpRequest({
      method: "GET",
      url: UPDATE_URL,
      timeout: 1e4,
      onload: (res) => {
        done();
        if (res.status < 200 || res.status >= 300) {
          notify("检查更新失败，已打开更新页");
          window.open(UPDATE_URL, "_blank");
          return;
        }
        const m = String(res.responseText || "").match(/@version\s+([0-9][0-9A-Za-z.+-]*)/);
        if (!m) {
          notify("检查更新失败，已打开更新页");
          window.open(UPDATE_URL, "_blank");
          return;
        }
        const latest = m[1];
        if (compareVersions(latest, current) > 0) {
          notify(`发现新版本 v${latest}，正在打开更新页…`);
          window.open(UPDATE_URL, "_blank");
        } else {
          notify(`已是最新版本 v${current}`);
        }
      },
      onerror: () => {
        done();
        notify("检查更新失败，已打开更新页");
        window.open(UPDATE_URL, "_blank");
      },
      ontimeout: () => {
        done();
        notify("检查更新超时，已打开更新页");
        window.open(UPDATE_URL, "_blank");
      },
      // Abort (manager/user cancelled the request) previously had
      // no handler, so `checking` stayed true and every later
      // check silently no-oped for the rest of the session. Unlock
      // and report; don't open the update page for a cancellation.
      // (Cast: globals.d.ts does not declare onabort yet.)
      onabort: () => {
        done();
        notify("检查更新已取消");
      }
    });
  }

  // src/core/network.ts
  var sinks = /* @__PURE__ */ new Set();
  function onTweet(fn) {
    sinks.add(fn);
    return () => sinks.delete(fn);
  }
  var STRONG_SIGNALS = [
    ["onlyfans", new RegExp("(?<![a-z0-9])(?:onlyfans|fansly|fanvue)(?![a-z0-9])", "i")],
    ["nsfw", /\bnsfw\b/i],
    ["porn", /\b(?:porn|porno|pornhub)\b/i],
    ["xxx", /\bxxx\b/i],
    ["18+", /(?:18\s*\+\s*(?:only|禁|成人|内容|视频|资源)|未满\s*18|18\s*岁以下勿|限\s*18\s*岁)/i],
    ["约炮", /约炮|约p\b/i],
    ["裸聊", /裸聊/],
    ["福利姬", /福利姬/],
    ["福利图/视频", /福利(?:图|照片|视频|私信|门槛|资源)/],
    ["楼凤", /楼凤/],
    ["黄片", /黄片|黄网|色情|卖淫|援交|一夜情|陪睡/],
    ["包养", /包养/],
    ["外围女", /外围[女妹]/],
    ["空降妹", /空降[妹女]|同城空降/],
    ["同城约", /同城(?:约|上门)/],
    ["成人内容", /成人(?:视频|影片|网站|内容|直播|动漫)/],
    ["看片", /(?:免费|在线|高清)看片|看片(?:神器|网站|资源|app)/i],
    // 门槛 alone is everyday tech vocabulary （使用门槛）; only the
    // paywall-solicitation pairing counts.
    ["门槛私信", /门槛[^。！？\n]{0,8}(?:私信|福利|进群|解锁|领取)|(?:私信|福利)[^。！？\n]{0,8}门槛/],
    ["主页有福利", /(?:主页|简介)(?:里|中)?有(?:福利|资源|视频|链接)/]
  ];
  var CONTACT_SIGNALS = [
    ["私信我", /私信(?:我|领取|获取|发你|看)/],
    ["加我", /加我|加微信|微信号\s*[:：]?\s*[a-z0-9_-]{4,}/i],
    ["vx", new RegExp("(?<![a-z0-9])vx\\s*[:：]?\\s*[a-z0-9_-]{4,}", "i")],
    ["telegram", /\btelegram\b|t\.me\//i],
    ["电报群", /电报(?:群|频道)|加电报/],
    ["dm", /\bdm\s*(?:me)?\b/i],
    ["看我主页", /看我主页|点我主页|主页看|看我简介|简介里有|主页链接/],
    ["扫码进群", /扫码(?:进群|添加|加|领取|看)/]
  ];
  var WEAK_SIGNALS = [
    ["同城", /同城/],
    ["资源", /(?:免费|福利)资源|资源(?:包|领取|合集)/],
    ["spa", /\bspa\b/i],
    ["上门按摩", /上门(?:按摩|服务)|按摩上门/],
    ["二维码", /二维码/]
  ];
  function adultSpamSignals(text) {
    const pick = (signals) => signals.filter(([, re]) => re.test(text)).map(([label]) => label);
    return { strong: pick(STRONG_SIGNALS), contact: pick(CONTACT_SIGNALS), weak: pick(WEAK_SIGNALS) };
  }
  function classifyAdultSpam(text, ctx) {
    const { strong, contact, weak } = adultSpamSignals(text);
    if (strong.length === 0) return "";
    const hasLink = /https?:\/\/|t\.co\/|t\.me\//i.test(text);
    const lowFollowers = ctx.followers != null && ctx.followers < 50;
    const youngAccount = ctx.accountAgeDays != null && ctx.accountAgeDays < 180;
    const score = strong.length * 2 + Math.min(contact.length, 2) * 2 + (weak.length > 0 ? 1 : 0) + (hasLink ? 1 : 0) + (lowFollowers ? 1 : 0) + (youngAccount ? 1 : 0);
    const threshold = ctx.level === "conservative" ? 6 : ctx.level === "aggressive" ? 3 : 4;
    if (score < threshold) return "";
    const bonuses = [
      ...contact.slice(0, 2),
      ...hasLink ? ["链接"] : [],
      ...lowFollowers ? ["低粉"] : [],
      ...youngAccount ? ["新号"] : []
    ];
    return `命中「${strong.slice(0, 3).join("、")}」${bonuses.length ? `+${bonuses.join("+")}` : ""}`;
  }
  function textOf(result) {
    const obj = result;
    const article = obj?.article?.article_results?.result;
    const articleText2 = [article?.title, article?.preview_text].filter(Boolean).join("\n");
    return obj?.note_tweet?.note_tweet_results?.result?.text || obj?.legacy?.full_text || articleText2 || "";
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
    const user = result?.core?.user_results?.result;
    const n = user?.legacy?.followers_count ?? user?.core?.followers_count;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  }
  function userCreatedAtOf(result) {
    const user = result?.core?.user_results?.result;
    const raw = user?.legacy?.created_at || user?.core?.created_at;
    if (!raw) return null;
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : parsed;
  }
  function isPromoted(result) {
    const obj = result;
    return Boolean(
      obj?.promoted_metadata || obj?.promotedMetadata || obj?.legacy?.promoted_metadata || obj?.legacy?.promotedMetadata
    );
  }
  function adultSpamReason(result, text, handle) {
    const settings = getSettings().filter;
    if (!settings.adultSpam) return "";
    const whitelist = settings.whitelist.map((h) => h.replace(/^@/, "").toLowerCase());
    if (whitelist.includes(handle.toLowerCase())) return "";
    const userCreated = userCreatedAtOf(result);
    return classifyAdultSpam(text, {
      level: settings.adultSpamLevel,
      followers: followersOf(result),
      accountAgeDays: userCreated ? (Date.now() - userCreated) / 864e5 : null
    });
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
  function walkTweets(node, out, promotedCtx = false, seen2 = /* @__PURE__ */ new Set()) {
    if (!node || typeof node !== "object") return;
    if (seen2.has(node)) return;
    seen2.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walkTweets(item, out, promotedCtx, seen2);
      return;
    }
    const obj = node;
    const ctx = promotedCtx || typeof obj.entryId === "string" && /^promoted/i.test(obj.entryId) || Boolean(obj.promotedMetadata || obj.promoted_metadata);
    if (obj.__typename === "Tweet" && (obj.legacy || obj.rest_id)) {
      out.push(ctx && !isPromoted(obj) ? { ...obj, promotedMetadata: true } : obj);
      const legacy = obj.legacy ?? {};
      const resultOf = (v) => v && typeof v === "object" ? v.result : void 0;
      walkTweets(resultOf(legacy.retweeted_status_result), out, ctx, seen2);
      walkTweets(resultOf(obj.quoted_status_result), out, false, seen2);
      walkTweets(resultOf(legacy.quoted_status_result), out, false, seen2);
      return;
    }
    for (const value of Object.values(obj)) walkTweets(value, out, ctx, seen2);
  }
  function harvestPayload(payload) {
    if (!getSettings().enabled) return;
    const results = [];
    walkTweets(payload, results);
    const byId = /* @__PURE__ */ new Map();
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
      const prior = byId.get(id);
      if (prior) {
        if (!prior.text && tweet.text) prior.text = tweet.text;
        if (!prior.author && tweet.author) prior.author = tweet.author;
        if (!prior.handle && tweet.handle) prior.handle = tweet.handle;
        if (!prior.media.length && tweet.media.length) prior.media = tweet.media;
        prior.isPromoted = prior.isPromoted || tweet.isPromoted;
        if (!prior.isAdultSpam && tweet.isAdultSpam) {
          prior.isAdultSpam = true;
          prior.spamReason = tweet.spamReason;
        }
        continue;
      }
      byId.set(id, tweet);
    }
    for (const tweet of byId.values()) {
      for (const sink of sinks) {
        try {
          sink(tweet);
        } catch (err2) {
          console.error("[Oh My X] tweet sink failed", err2);
        }
      }
    }
  }
  var MAX_PAYLOAD_CHARS = 16 * 1024 * 1024;
  function tryParse(text) {
    if (!text || text.length > MAX_PAYLOAD_CHARS) return null;
    if (text[0] !== "{" && text[0] !== "[") return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  function settingsHarvestNeeded(s = getSettings()) {
    if (!s.enabled) return false;
    return Boolean(
      s.posts.enabled || s.filter.ads || s.filter.adultSpam || s.filter.customBlockWords.length > 0 || s.filter.excludeWords.length > 0
    );
  }
  function harvestNeeded() {
    return sinks.size > 0 && settingsHarvestNeeded();
  }
  var SKIP_OPERATION_RE = /directmessage|inbox|conversation|settings|upload|badge|whotofollow|trends|payment|subscription|onboarding|premium|groksubscription/i;
  function shouldInspectUrl(url) {
    let path = url;
    try {
      path = new URL(url, "https://x.com").pathname;
    } catch {
    }
    const lower = path.toLowerCase();
    if (lower.includes("/dm/") || lower.includes("direct_messages") || lower.includes("/inbox") || lower.includes("/settings") || lower.includes("/account/") || lower.includes("upload") || lower.includes("live_pipeline") || lower.includes("badge_count") || lower.includes("/onboarding")) {
      return false;
    }
    if (lower.includes("/graphql/")) {
      const operation = path.split("/").filter(Boolean).pop() || "";
      if (/^dm/i.test(operation) || SKIP_OPERATION_RE.test(operation)) return false;
      return true;
    }
    return lower.includes("/2/timeline") || lower.includes("/2/notifications") || lower.includes("/search/adaptive") || lower.includes("/2/search");
  }
  function shouldInspect(url) {
    return shouldInspectUrl(url);
  }
  function pageWindow() {
    return typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  }
  var hookStatus = "pending";
  var hookPayloads = 0;
  var hookListeners = /* @__PURE__ */ new Set();
  function getNetworkHookStatus() {
    return { status: hookStatus, payloads: hookPayloads };
  }
  function onNetworkHookStatus(fn) {
    hookListeners.add(fn);
    return () => hookListeners.delete(fn);
  }
  function setHookStatus(next) {
    if (hookStatus === next) return;
    hookStatus = next;
    for (const fn of hookListeners) {
      try {
        fn(next);
      } catch {
      }
    }
  }
  function hookSource(channel, harvestEnabled) {
    return `;(function(){
  var CHANNEL = ${JSON.stringify(channel)};
  // Master/consumer gate, synced from the sandbox (initial value
  // here, updates via syncHarvestGate). While false the hook must
  // not clone, read or postMessage any response — master off used
  // to keep cloning every timeline response for the sandbox to
  // drop unparsed. The flag is page-visible/flippable by design
  // (perf gate, not a security boundary): the sandbox re-checks
  // harvestNeeded() before JSON.parse/harvest regardless.
  window.__omxHarvestEnabled = ${harvestEnabled ? "true" : "false"};
  if (window.__omxHooked) {
    window.postMessage({ __omxBridge: CHANNEL, kind: 'ready' }, location.origin);
    return;
  }
  window.__omxHooked = true;
  function gate() { return window.__omxHarvestEnabled === true; }
  // Keep in sync with shouldInspectUrl in the sandbox: only
  // tweet-bearing responses are cloned/postMessaged; DM, settings,
  // upload and other non-tweet API traffic is skipped here, before
  // the expensive copy, not after it.
  function inspect(url) {
    var path = String(url).split('?')[0];
    var lower = path.toLowerCase();
    if (lower.indexOf('/dm/') !== -1 || lower.indexOf('direct_messages') !== -1 ||
        lower.indexOf('/inbox') !== -1 || lower.indexOf('/settings') !== -1 ||
        lower.indexOf('/account/') !== -1 || lower.indexOf('upload') !== -1 ||
        lower.indexOf('live_pipeline') !== -1 || lower.indexOf('badge_count') !== -1 ||
        lower.indexOf('/onboarding') !== -1) return false;
    if (lower.indexOf('/graphql/') !== -1) {
      var parts = path.split('/').filter(Boolean);
      var operation = parts[parts.length - 1] || '';
      if (/^dm/i.test(operation)) return false;
      return !/directmessage|inbox|conversation|settings|upload|badge|whotofollow|trends|payment|subscription|onboarding|premium|groksubscription/i.test(operation);
    }
    return lower.indexOf('/2/timeline') !== -1 || lower.indexOf('/2/notifications') !== -1 ||
      lower.indexOf('/search/adaptive') !== -1 || lower.indexOf('/2/search') !== -1;
  }
  function send(url, text) {
    try {
      if (!gate()) return;
      if (!text || text.length > ${MAX_PAYLOAD_CHARS} || (text[0] !== '{' && text[0] !== '[')) return;
      window.postMessage({ __omxBridge: CHANNEL, kind: 'payload', url: url, text: text }, location.origin);
    } catch (e) { /* bridge closed */ }
  }
  var originalFetch = window.fetch;
  window.fetch = function() {
    var input = arguments[0];
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var promise = originalFetch.apply(this, arguments);
    if (inspect(url)) {
      // Gate checked when the response lands, before clone():
      // turning the master off mid-flight stops the copy, turning
      // it back on before the response arrives still harvests.
      promise.then(function(res) {
        if (!gate()) return;
        res.clone().text().then(function(text) { send(url, text); }).catch(function() {});
      }).catch(function() {});
    }
    return promise;
  };
  var OrigXHR = window.XMLHttpRequest;
  var origOpen = OrigXHR.prototype.open;
  var origSend = OrigXHR.prototype.send;
  // Plain assignment to prototype.open silently no-ops in
  // Firefox (verified live: open stayed native while send
  // patched), so defineProperty with assignment fallback.
  function patch(obj, key, fn) {
    try {
      Object.defineProperty(obj, key, { value: fn, writable: true, configurable: true });
    } catch (e) { /* fall through */ }
    if (obj[key] !== fn) {
      try { obj[key] = fn; } catch (e) { /* give up on this one */ }
    }
  }
  patch(OrigXHR.prototype, 'open', function(method, url) {
    this.__omxUrl = String(url);
    return origOpen.apply(this, arguments);
  });
  patch(OrigXHR.prototype, 'send', function() {
    var self = this;
    // Bind once per XHR instance: X reuses instances, and adding a
    // load listener on every send() stacked them, so one response
    // was cloned/postMessaged once per previous request.
    if (!this.__omxLoadBound) {
      this.__omxLoadBound = true;
      this.addEventListener('load', function() {
        var url = self.__omxUrl || '';
        if (!inspect(url) || !gate()) return;
        try {
          if (!self.responseType || self.responseType === 'text') send(url, self.responseText);
        } catch (e) { /* ignore */ }
      });
    }
    return origSend.apply(this, arguments);
  });
  window.postMessage({ __omxBridge: CHANNEL, kind: 'ready' }, location.origin);
})();`;
  }
  var hooksInstalled = false;
  function installNetworkHooks() {
    if (hooksInstalled) return;
    hooksInstalled = true;
    const channel = "omx-" + Array.from(
      crypto.getRandomValues(new Uint8Array(12)),
      (b) => b.toString(16).padStart(2, "0")
    ).join("");
    window.addEventListener("message", (event) => {
      if (event.origin !== location.origin) return;
      const data = event.data;
      if (!data || data.__omxBridge !== channel) return;
      if (data.kind === "ready") {
        setHookStatus("ok");
        return;
      }
      if (data.kind === "payload" && typeof data.text === "string") {
        hookPayloads += 1;
        if (!harvestNeeded()) return;
        const parsed = tryParse(data.text);
        if (parsed) harvestPayload(parsed);
      }
    });
    const injectScript = (source) => {
      try {
        const script = document.createElement("script");
        const nonceEl = document.querySelector("script[nonce]");
        const nonce = nonceEl ? nonceEl.getAttribute("nonce") || nonceEl.nonce || "" : "";
        if (nonce) {
          script.nonce = nonce;
          script.setAttribute("nonce", nonce);
        }
        script.textContent = source;
        (document.head || document.documentElement).appendChild(script);
        script.remove();
      } catch {
      }
    };
    let lastGate = settingsHarvestNeeded();
    const syncHarvestGate = (gate) => {
      try {
        pageWindow().__omxHarvestEnabled = gate;
      } catch {
      }
      injectScript(`window.__omxHarvestEnabled = ${gate ? "true" : "false"};`);
    };
    onSettingsChange((settings) => {
      const gate = settingsHarvestNeeded(settings);
      if (gate === lastGate) return;
      lastGate = gate;
      syncHarvestGate(gate);
    });
    const inject2 = () => {
      lastGate = settingsHarvestNeeded();
      injectScript(hookSource(channel, lastGate));
    };
    inject2();
    for (const delay of [300, 800, 1500]) {
      window.setTimeout(() => {
        if (hookStatus !== "ok") inject2();
      }, delay);
    }
    window.setTimeout(() => {
      if (hookStatus === "ok") return;
      if (installDirectHooks(channel)) {
        setHookStatus("ok");
      } else {
        setHookStatus("failed");
        console.warn("[Oh My X] network hook failed; DOM-only filtering remains");
      }
    }, 3e3);
  }
  function installDirectHooks(channel) {
    try {
      const win = pageWindow();
      if (win.__omxHooked) return true;
      const originalFetch = win.fetch;
      win.fetch = function patchedFetch(...args) {
        const input = args[0];
        const url = typeof input === "string" ? input : input && typeof input.url === "string" ? input.url : String(input);
        const promise = originalFetch.apply(this, args);
        if (shouldInspect(url)) {
          promise.then((res) => {
            if (!harvestNeeded()) return;
            res.clone().text().then((text) => {
              hookPayloads += 1;
              if (!harvestNeeded()) return;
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
        if (!this.__omxLoadBound) {
          this.__omxLoadBound = true;
          this.addEventListener("load", () => {
            const url = this.__omxUrl || "";
            if (!shouldInspect(url) || !harvestNeeded()) return;
            try {
              if (!this.responseType || this.responseType === "text") {
                hookPayloads += 1;
                const data = tryParse(this.responseText);
                if (data) harvestPayload(data);
              }
            } catch {
            }
          });
        }
        return origSend.apply(this, args);
      };
      win.__omxHooked = true;
      void channel;
      return win.fetch !== originalFetch;
    } catch {
      return false;
    }
  }

  // src/core/styles.ts
  var ROOT_ID = "omx-root";
  var TOP_ID = "omx-top";
  var STYLE_ID = "omx-style";
  var LAYOUT_STYLE_ID = "omx-layout-style";
  var BASE_CSS = `
#${ROOT_ID}, #${TOP_ID} {
  --omx-bg: #131417;
  --omx-surface: #1a1c21;
  --omx-surface-2: #21242b;
  --omx-line: #2b2e36;
  --omx-line-strong: #3a3e48;
  --omx-text: #e8e9ec;
  --omx-muted: #9aa0ab;
  --omx-faint: #7d838f;
  --omx-accent: #f0a04b;
  --omx-accent-ink: #1a1206;
  --omx-ok: #56b980;
  --omx-warn: #d8a03d;
  --omx-danger: #e5645c;
  --omx-radius: 4px;
  /* Liquid glass material (html-styles/liquid-glass.md): frosted
     pane = translucent tint + backdrop blur/saturate + 1px rim +
     top inner highlight + large radius + soft diffuse shadow.
     Tint is strong (~0.9) because panel text must stay readable
     over a busy timeline. */
  --omx-glass-bg: rgba(19, 20, 23, .9);
  --omx-glass-bg-soft: rgba(33, 36, 43, .72);
  --omx-glass-btn: rgba(255, 255, 255, .12);
  --omx-glass-border: rgba(255, 255, 255, .2);
  --omx-glass-highlight: inset 0 1px 0 rgba(255, 255, 255, .12);
  --omx-glass-blur: blur(10.25px) saturate(1.5);
  --omx-glass-shadow: 0 12px 40px rgba(0, 0, 0, .6);
  --omx-glass-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --omx-font: ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --omx-mono: ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace;
  font-family: var(--omx-font);
  font-size: 13px;
  line-height: 1.5;
  color: var(--omx-text);
  -webkit-font-smoothing: antialiased;
}

#${ROOT_ID} {
  position: fixed;
  z-index: 2147483000;
  right: calc(var(--omx-right-width, 0px) + 12px);
  /* Above X's messages/Grok floating buttons (bottom ~24/92,
     56px tall): 150px touched the Grok button. Overlay sets
     the default inline (bottom:150px), so the attribute rule
     below lifts only the un-dragged default; a dragged badge
     (inline left/top, no bottom) is untouched. */
  bottom: 208px;
}
#${ROOT_ID}[style*="bottom: 150px"] { bottom: 208px !important; }

/* Toast/menu layer: full-viewport but click-through; only its
   children (the menu) take pointer events. Sits above the popup
   (…3003) and lightbox (…3004). */
#${TOP_ID} {
  position: fixed;
  inset: 0;
  z-index: 2147483006;
  pointer-events: none;
}
#${TOP_ID} > * { pointer-events: auto; }

#${ROOT_ID}[data-theme="light"], #${TOP_ID}[data-theme="light"] {
  --omx-bg: #f5f5f5;
  --omx-surface: #ffffff;
  --omx-surface-2: #f0f0f0;
  --omx-line: #e3e3e3;
  --omx-line-strong: #cfcfcf;
  --omx-text: #1b1b19;
  --omx-muted: #66665f;
  --omx-faint: #6f6f68;
  --omx-accent: #b45309;
  --omx-accent-ink: #fff7ed;
  --omx-ok: #2f7d52;
  --omx-warn: #9a6b12;
  --omx-danger: #b3362f;
  /* .92 let ~8% of black timeline text ghost through the panel
     (live 2026-12-14); .99 + stronger blur keeps the glass hint
     without readable bleed-through. Dark theme keeps its tint. */
  --omx-glass-bg: rgba(255, 255, 255, .99);
  --omx-glass-bg-soft: rgba(255, 255, 255, .92);
  /* saturate(1.5) amplified green timeline content through the
     light glass (read as a green tint with eye-care off). */
  --omx-glass-blur: blur(16px) saturate(1.1);
  --omx-glass-btn: rgba(255, 255, 255, .25);
  --omx-glass-border: rgba(0, 0, 0, .15);
  --omx-glass-highlight: inset 0 1px 0 rgba(255, 255, 255, .65);
  --omx-glass-shadow: 0 8px 32px rgba(0, 0, 0, .16);
}

#${ROOT_ID} *, #${TOP_ID} * { box-sizing: border-box; }

.omx-badge {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  /* No backdrop-filter on the always-visible badge: it sits
     fixed over the scrolling timeline and forced a blur
     repaint of its backdrop every scroll frame. */
  background: var(--omx-glass-bg);
  color: var(--omx-accent);
  border: 1px solid var(--omx-glass-border);
  border-radius: 50%;
  font-family: var(--omx-mono);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.02em;
  cursor: grab;
  user-select: none;
  touch-action: none;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  opacity: .85;
  transition: opacity .22s var(--omx-glass-ease), border-color .22s var(--omx-glass-ease), transform .22s var(--omx-glass-ease);
}
.omx-badge:hover,
.omx-badge:focus-visible,
.omx-badge.omx-dragging {
  opacity: 1;
  border-color: var(--omx-accent);
  transform: scale(1.02);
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
  background: var(--omx-glass-bg);
  -webkit-backdrop-filter: var(--omx-glass-blur);
  backdrop-filter: var(--omx-glass-blur);
  border: 1px solid var(--omx-glass-border);
  border-radius: 24px;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  overflow: hidden;
  animation: omx-glass-in .28s var(--omx-glass-ease);
}
.omx-panel[data-side="right"] { right: 0; left: auto; }
.omx-panel[data-side="left"] { left: 0; right: auto; }
.omx-panel[data-vert="up"] { bottom: 56px; top: auto; }
.omx-panel[data-vert="down"] { top: 56px; bottom: auto; }
.omx-panel[hidden] { display: none; }
@keyframes omx-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes omx-glass-in { from { opacity: 0; transform: scale(.92) translateY(8px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .omx-panel { animation: none; } }

.omx-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px 10px;
  border-bottom: 1px solid var(--omx-line);
  background: transparent;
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

.omx-tabs { display: flex; gap: 4px; padding: 8px 12px 2px; background: transparent; }
.omx-tab {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--omx-muted);
  font: inherit;
  font-size: 12px;
  padding: 5px 12px;
  cursor: pointer;
  border-radius: 9999px;
  transition: background .22s var(--omx-glass-ease), color .22s var(--omx-glass-ease), transform .22s var(--omx-glass-ease);
}
.omx-tab[aria-selected="true"] {
  color: var(--omx-text);
  background: var(--omx-glass-btn);
  border-color: var(--omx-glass-border);
  box-shadow: var(--omx-glass-highlight);
}
.omx-tab:hover { color: var(--omx-text); transform: scale(1.02); }

.omx-body { overflow: auto; padding: 10px 12px 14px; }
.omx-body::-webkit-scrollbar { width: 8px; }
.omx-body::-webkit-scrollbar-thumb { background: var(--omx-line-strong); border-radius: 4px; }

.omx-toolbar { display: flex; gap: 6px; margin-bottom: 8px; }
.omx-input, .omx-select, .omx-textarea {
  width: 100%;
  background: var(--omx-glass-btn);
  color: var(--omx-text);
  border: 1px solid var(--omx-glass-border);
  border-radius: 12px;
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
  border: 1px solid var(--omx-glass-border);
  background: var(--omx-glass-btn);
  box-shadow: var(--omx-glass-highlight);
  color: var(--omx-text);
  font: inherit;
  font-size: 12px;
  padding: 5px 12px;
  border-radius: 9999px;
  cursor: pointer;
  white-space: nowrap;
  transition: transform .22s var(--omx-glass-ease), border-color .22s var(--omx-glass-ease), background .22s var(--omx-glass-ease);
}
.omx-btn:hover { border-color: var(--omx-accent); transform: scale(1.02); }
.omx-btn:active { transform: scale(.98); }
.omx-btn:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: 1px; }
.omx-btn[data-variant="accent"] { background: var(--omx-accent); color: var(--omx-accent-ink); border-color: var(--omx-accent); }
.omx-btn[data-variant="danger"] { color: var(--omx-danger); border-color: var(--omx-line-strong); }
.omx-btn[data-variant="ghost"] { background: transparent; border-color: transparent; color: var(--omx-muted); }
.omx-btn[data-variant="ghost"]:hover { color: var(--omx-text); }

.omx-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 10px; }
.omx-chip {
  appearance: none;
  border: 1px solid var(--omx-glass-border);
  background: var(--omx-glass-btn);
  color: var(--omx-muted);
  font: inherit;
  font-size: 11px;
  padding: 3px 10px;
  border-radius: 9999px;
  transition: transform .22s var(--omx-glass-ease), color .22s var(--omx-glass-ease);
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
  right: 12px;
  /* Sit in the same right-edge stack as X's Grok/messages buttons
     with a clear gap above them instead of overlapping: Grok
     occupies bottom 92-148, the badge starts at 208, so 156-196
     clears both (96-136 sat inside Grok, audit B4). */
  bottom: 156px;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--omx-glass-border);
  /* No backdrop-filter on the always-visible badge: it sits
     fixed over the scrolling timeline and forced a blur
     repaint of its backdrop every scroll frame. */
  background: var(--omx-glass-bg);
  color: var(--omx-accent);
  font-size: 18px;
  cursor: pointer;
  opacity: .85;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  z-index: 2147482999;
  transition: opacity .15s ease;
}
.omx-backtop:hover { opacity: 1; }

.omx-lightbox {
  position: fixed;
  inset: 0;
  z-index: 2147483004;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: rgba(0, 0, 0, .92);
  cursor: grab;
  /* Pointer gestures are ours (pan / swipe-page): without
     touch-action:none the browser claims touch drags as page
     scroll/zoom and fires pointercancel mid-gesture. */
  touch-action: none;
  overscroll-behavior: contain;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.omx-lightbox[hidden] { display: none; }
.omx-lightbox:focus { outline: none; }
.omx-lb-img {
  max-width: 92vw;
  max-height: 92vh;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: none;
  transition: transform .08s linear;
}
.omx-lb-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, .14);
  color: #fff;
  font-size: 28px;
  line-height: 1;
  cursor: pointer;
  z-index: 1;
}
.omx-lb-nav:hover { background: rgba(255, 255, 255, .28); }
.omx-lb-nav:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.omx-lb-nav[hidden] { display: none; }
.omx-lb-prev { left: 18px; }
.omx-lb-next { right: 18px; }
.omx-lb-close {
  position: absolute;
  top: 16px;
  right: 18px;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, .14);
  color: #fff;
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
  z-index: 1;
}
.omx-lb-close:hover { background: rgba(255, 255, 255, .28); }
.omx-lb-close:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.omx-lb-counter {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 13px;
  color: rgba(255, 255, 255, .85);
  font-family: var(--omx-font);
  pointer-events: none;
}
.omx-lb-counter[hidden] { display: none; }
.omx-lb-hint {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 12px;
  color: rgba(255, 255, 255, .7);
  font-family: var(--omx-font);
  pointer-events: none;
}

/* Tweet popup (click a tweet to view it in place, no navigation). The
   modal background is set from the page at open time so the cloned
   tweet keeps X's own theme colours. Stacking: panel (root …3000) < popup …3003 < lightbox
   …3004 < inline menu …3005 < toast …3006 (menu/toast in the
   body-level #omx-top layer), so photos inside the popup still
   open the lightbox above it and action toasts stay visible.
   Glass look (from the Liquid Glass UI library, CSS-only tier):
   tint 0.6 + blur 10.25px + saturate 1.5, 38px radius, backdrop
   dim 0.3, spring-like rise. No JS engine, no dependency. */
.omx-tweet-popup {
  box-sizing: border-box;
  position: fixed;
  inset: 0;
  z-index: 2147483003;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, .3);
  padding: 24px;
}
.omx-tweet-popup[hidden] { display: none; }
.omx-tp-modal {
  /* border-box + clip: width/padding/border arithmetic and any
     over-wide clone descendant must never give the modal (or the
     body below) a horizontal scrollbar (P2). clip, not hidden,
     so no extra scroll container is created. */
  box-sizing: border-box;
  min-width: 0;
  width: 66.7vw;
  max-width: 92vw;
  /* Height follows content up to 75vh: a fixed 75vh left a huge
     dead blank under short posts / while comments load. */
  height: auto;
  max-height: 75vh;
  display: flex;
  flex-direction: column;
  background: var(--omx-surface);
  color: var(--omx-text);
  border: 1px solid rgba(128, 128, 128, .4);
  border-radius: 38px;
  overflow-y: hidden;
  overflow-x: clip;
  box-shadow: 0 16px 48px rgba(0, 0, 0, .45);
  font-family: var(--omx-font);
  backdrop-filter: blur(18px) saturate(1.2);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
}
@keyframes omx-tp-rise {
  from { transform: scale(.92); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.omx-tweet-popup:not([hidden]) .omx-tp-modal {
  animation: omx-tp-rise .45s cubic-bezier(.2, .9, .3, 1.15);
}
@media (prefers-reduced-motion: reduce) {
  .omx-tweet-popup:not([hidden]) .omx-tp-modal { animation: none; }
}
.omx-tp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(128, 128, 128, .35);
  flex: none;
}
.omx-tp-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.omx-tp-close {
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: .75;
  font-size: 22px;
  line-height: 1;
  min-width: 36px;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 9999px;
  cursor: pointer;
  flex: none;
}
.omx-tp-close:hover { opacity: 1; background: rgba(127, 127, 127, .16); }
.omx-tp-body {
  box-sizing: border-box;
  /* overflow-x:clip computes to hidden beside overflow-y:auto —
     either way the body scrolls vertically only; a wide clone
     descendant (100%+padding, long unbroken row) is clipped
     instead of growing a horizontal scrollbar (P2). Carousels
     keep their own inner overflow-x:auto scroller. */
  overflow-x: clip;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
  min-width: 0;
  max-width: 100%;
  padding-bottom: 8px;
}
/* The cloned post must size to its content: X's article carries
   height:100% of its virtual-list cell, and in the popup that
   resolves against the body height, stretching the thread
   connector and pushing the action bar + comments below the fold
   behind a blank slab (live 2026-12-13). */
.omx-tp-body > [role="article"],
.omx-tp-body > article,
.omx-tp-body > [role="article"] > article {
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  /* The clone itself clips horizontally (P2); inner carousel
     scrollers are descendants and keep paging. */
  overflow-x: clip;
  height: auto !important;
  min-height: 0 !important;
}
/* Clone controls are rewired in tweetPopup.ts (forwarded to the
   original post, or degraded with data-omx-dead). Wired controls
   keep a pointer cursor; degraded ones must not look clickable.
   Our own copy/download buttons are re-injected into the clone
   with live handlers, but the overflow button's menu would render
   under the popup overlay, so it is hidden in the clone. */
.omx-tp-body [role="group"] button,
.omx-tp-body [data-omx-wired] { cursor: pointer; }
.omx-tp-body [data-omx-dead] {
  cursor: default !important;
  opacity: .55;
}
.omx-tp-body [data-omx-dead] * { cursor: default !important; }
.omx-tp-body [data-omx-more] { display: none !important; }
.omx-tweet-popup :focus-visible {
  outline: 2px solid #1d9bf0;
  outline-offset: 2px;
}
/* Quote-box shrink (0.9.47): mediaFrames tags a wide-quote
   card whose media height-capped narrower than the box
   (double-vertical multi left-aligned, large blank inside the
   bordered box on the right) with the capped media width,
   floored for readable quoted text/author. The box shrinks to
   it, left-aligned like the media; min(100%, ...) keeps a
   narrower column/popup authoritative. In BASE (not layout)
   CSS so the popup clone — whose caps are base rules — shrinks
   even with layout off; timeline tags only land while the
   layout caps that create the blank are active. */
.omx-quote-box-capped {
  /* The var is the whole box (media + card padding/border);
     pin border-box so a content-box card does not add its
     chrome on top of the measured target. */
  box-sizing: border-box !important;
  width: min(100%, var(--omx-quote-box-w, 100%)) !important;
  max-width: min(100%, var(--omx-quote-box-w, 100%)) !important;
  min-width: 0 !important;
}
/* Quoted text wraps inside the shrunk box; a long URL/handle
   must not overflow the border. */
.omx-quote-box-capped div[dir="auto"],
.omx-quote-box-capped .text-body {
  overflow-wrap: anywhere !important;
  /* Narrow shrunk box + native line-clamp truncated quoted
     text with no show-more; wrap fully instead. Media fills
     the box width so no blank strip remains beside it. */
  max-height: none !important;
  -webkit-line-clamp: unset !important;
  line-clamp: unset !important;
}
.omx-quote-box-capped .omx-media-frame.omx-multi-photo,
.omx-quote-box-capped .omx-media-shell.omx-multi-photo {
  margin-inline: auto !important;
}
/* Popup media caps (live 2026-12-15): clone frames are sized for
   the widened timeline column; at 66.7vw they upscale past natural
   size and fill the first screen. Cap width at natural/680px and
   height at 52vh; nested frames fill the capped outer frame.
   Aspect-synced (v0.9.40): width is also capped at 52vh * ratio
   and height derives from aspect-ratio, so the clone is never the
   fixed 680x52vh box a portrait video letterboxed inside (fill
   0.354, phaseAB). Ratio unknown: the 999 fallback leaves the
   previous caps standing and no aspect-ratio applies. */
.omx-tweet-popup .omx-tp-body .omx-media-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell {
  /* Definite vw-based width (never %): tall frames sit in
     shrink-to-fit wrappers where % width collapses to 0. */
  width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-height: 52vh !important;
  margin-inline: auto !important;
}
.omx-tweet-popup .omx-tp-body .omx-ratio-frame {
  aspect-ratio: var(--omx-frame-ratio-num) / 1 !important;
  height: auto !important;
  /* New-DOM frame is its own spacer (h-0 + inline padding-bottom
     %): the % resolves against the containing column, not the
     capped frame width, and max-height caps only the content
     box — padding adds beyond it (294x1198 frame, 366px images,
     phaseAW). Neutralise it; aspect-ratio above is the height. */
  padding-bottom: 0 !important;
}
/* Quote-card media in the clone keeps its native thumbnail box:
   the popup cap above (680px/52vh) ballooned it when layout
   tuning was off, because the quote/thumb protection rules live
   in the layout stylesheet, which is not injected then (audit
   B3). Same rules as the layout ones, popup-scoped in BASE so
   they hold either way; specificity beats the cap/spacer rules. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame:not(.omx-multi-photo),
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-quote-frame:not(.omx-multi-photo):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: 100% !important;
  max-width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  aspect-ratio: auto !important;
  padding-bottom: 0 !important;
  margin-inline: 0 !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame:not(.omx-multi-photo)[style*="--omx-thumb-w"],
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame:not(.omx-multi-photo)[style*="--omx-thumb-w"]:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: var(--omx-thumb-w) !important;
  max-width: var(--omx-thumb-w) !important;
  height: auto !important;
  max-height: var(--omx-thumb-w) !important;
  aspect-ratio: 1 / 1 !important;
  flex: none !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame .omx-video-poster,
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-quote-frame video {
  object-fit: cover !important;
}
/* Inner chain fills the synced frame (a native aspect shell
   shorter than the frame would leave the video/controls in a
   sub-box with blank below); nested frames/shells fill the outer
   frame instead of re-deriving their own box inside it. */
.omx-tweet-popup .omx-tp-body .omx-ratio-frame .omx-media-cap,
.omx-tweet-popup .omx-tp-body .omx-ratio-frame .omx-media-shell {
  height: 100% !important;
  max-height: 100% !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-media-frame,
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-shell,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-media-shell {
  width: 100% !important;
  max-width: 100% !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-ratio-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-ratio-frame {
  height: 100% !important;
  max-height: 100% !important;
  aspect-ratio: auto !important;
}
/* Multi-photo carousel frame: cap by viewport, not by one photo's
   natural width (the shared frame would shrink to the smallest /
   last photo and squeeze the snap track); the container ratio
   still caps width so height stays synced instead of letterboxing
   the track at 52vh. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo {
  width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
}
/* A multi shell/frame nested inside the capped outer frame fills
   it; the viewport cap above is for the outermost box only. */
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-frame.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-frame .omx-media-shell.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-shell .omx-media-frame.omx-multi-photo {
  width: 100% !important;
  max-width: 100% !important;
}
/* A potential scroll container is never overflow:hidden, in the
   popup clone either: whichever ancestor X made the snap
   scroller (frame, shell or inner track) keeps paging. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo,
.omx-tweet-popup .omx-tp-body .omx-scroll-x {
  overflow-x: auto !important;
  overflow-y: hidden !important;
  scrollbar-width: none;
}
/* Old-DOM spacer frame in the clone: the timeline spacer
   selector outranks the popup frame rule above, so restate the
   popup cap at higher specificity (multi variant included). */
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, var(--omx-natural-w, 680px), 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  margin-inline: auto !important;
}
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
  max-width: min(64vw, 680px, calc(52vh * var(--omx-frame-ratio-num, 999))) !important;
}
/* Shrink-to-content carousel in the clone (round 3): classify
   measured the clone's own slide extent (--omx-frame-fit-w) at
   popup geometry, so the frame hugs the slides instead of the
   680px cap leaving white space (and dead arrows) beside them.
   A ratio fit frame keeps its measured height: deriving height
   from the narrower width would scale every slide down. Placed
   after the nested-fill and spacer rules it must outrank. */
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo.omx-fit-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo.omx-fit-frame,
.omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
  width: min(var(--omx-frame-fit-w, 680px), 64vw, 680px) !important;
  max-width: min(var(--omx-frame-fit-w, 680px), 64vw, 680px) !important;
  margin-inline: auto !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo.omx-fit-frame,
.omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo.omx-fit-frame {
  aspect-ratio: auto !important;
  height: min(var(--omx-frame-fit-h, 52vh), 52vh) !important;
  /* Own-spacer padding would add past the pinned height. */
  padding-bottom: 0 !important;
}
/* Dead carousel arrows (round 3): classify tags prev/next
   .omx-arrow-hidden when every slide is already visible
   (nothing to page to) and restores them when the carousel can
   scroll. Global, not layout-gated: a dead arrow in white space
   is wrong with layout tuning off too, and the popup clone
   shares the tag. */
.omx-arrow-hidden { display: none !important; }
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/amplify_video_thumb/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
.omx-tweet-popup .omx-tp-body img[src*="pbs.twimg.com/tweet_video_thumb/"],
.omx-tweet-popup .omx-tp-body video {
  max-width: 100% !important;
  max-height: 52vh !important;
  object-fit: contain !important;
}
/* Cloned X video overlays (poster, play badge, gradient) cover the
   video and its native controls; make them click-through. Only
   inside a real media frame: a frame mis-tagged onto the whole
   post (holds the action bar) must not disable text/links/buttons,
   and a sibling post photo sharing the frame stays clickable.
   prepareCloneMedia's inline pass covers the narrowed branch. */
.omx-tweet-popup .omx-tp-body .omx-media-frame:has(video):not(:has(.x-engagement-button)) :not(video):not(img[src*="pbs.twimg.com/media/"]):not(img[src*="pbs.twimg.com/card_img/"]),
.omx-tp-body .omx-media-shell:has(video):not(:has(.x-engagement-button)) :not(video):not(img[src*="pbs.twimg.com/media/"]):not(img[src*="pbs.twimg.com/card_img/"]) {
  pointer-events: none !important;
}
.omx-tp-body video { pointer-events: auto !important; }
/* Old-DOM photo paint is a background div (img opacity 0) with
   cover; contain so the capped frame shows the whole photo. */
.omx-tp-body [data-testid="tweetPhoto"] div[style*="background-image"] {
  background-size: contain !important;
  background-repeat: no-repeat !important;
  background-position: center !important;
}
/* Popup clone ancestor sync (phaseAC round 2): the portrait clone
   frame was 238x424 inside a 285x134 overflow-hidden player
   ancestor that never got tagged, so only a strip showed.
   prepareCloneMedia tags media-only ancestors above the frame as
   shells (width/aspect rules above then size them with the
   frame); these rules make every player layer inside the synced
   frame fill it, keep a non-multi shell above the frame from
   clipping it, and cover-fill multi/cover cells like native. */
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="videoComponent"],
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="videoPlayer"],
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="tweetPhoto"],
.omx-tweet-popup .omx-tp-body .omx-media-frame [data-testid="placementTracking"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="videoComponent"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="videoPlayer"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="tweetPhoto"],
.omx-tweet-popup .omx-tp-body .omx-media-shell [data-testid="placementTracking"] {
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
}
.omx-tweet-popup .omx-tp-body .omx-media-shell:has(> .omx-media-frame, > .omx-media-shell):not(.omx-multi-photo) {
  overflow: visible !important;
}
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body .omx-quote-frame img[src*="pbs.twimg.com/media/"],
.omx-tweet-popup .omx-tp-body .omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo video,
.omx-tweet-popup .omx-tp-body .omx-cover-frame video,
.omx-tweet-popup .omx-tp-body .omx-multi-photo .omx-video-poster,
.omx-tweet-popup .omx-tp-body .omx-cover-frame .omx-video-poster,
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/amplify_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-multi-photo img[src*="pbs.twimg.com/tweet_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-cover-frame img[src*="pbs.twimg.com/amplify_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-cover-frame img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
.omx-tweet-popup .omx-tp-body .omx-cover-frame img[src*="pbs.twimg.com/tweet_video_thumb/"] {
  object-fit: cover !important;
}
.omx-tp-body .omx-multi-photo [data-testid="tweetPhoto"]:has(video) div[style*="background-image"],
.omx-tp-body .omx-cover-frame [data-testid="tweetPhoto"]:has(video) div[style*="background-image"] {
  background-size: cover !important;
}
.omx-tp-comment[data-depth] { border-left: 2px solid rgba(128, 128, 128, .35); }
.omx-tp-body [data-omx-quote-url],
.omx-tp-body [data-omx-article-url] { cursor: pointer; }
/* Comments (API, v0.9.11): replies fetched via TweetDetail and
   rendered by the script — no iframe, X refuses to be framed. */
.omx-tp-comments { border-top: 1px solid rgba(128, 128, 128, .35); flex: none; }
.omx-tp-comments-title {
  padding: 10px 14px 6px;
  font-size: 13px;
  font-weight: 700;
}
.omx-tp-comments-list { display: flex; flex-direction: column; }
.omx-tp-comments-note {
  padding: 10px 14px;
  font-size: 13px;
  opacity: .7;
}
.omx-tp-comment {
  display: flex;
  gap: 10px;
  padding: 10px 14px;
  border-top: 1px solid rgba(128, 128, 128, .18);
  color: inherit;
  text-decoration: none;
  cursor: pointer;
}
.omx-tp-comment:hover { background: rgba(128, 128, 128, .08); }
.omx-tp-comment-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  flex: none;
  object-fit: cover;
}
.omx-tp-comment-main { flex: 1; min-width: 0; }
.omx-tp-comment-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
}
.omx-tp-comment-name {
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.omx-tp-comment-handle,
.omx-tp-comment-time {
  opacity: .6;
  white-space: nowrap;
  flex: none;
}
.omx-tp-comment-text {
  margin-top: 2px;
  font-size: 14px;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.omx-tp-comment-translate {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin-top: 4px;
  font-size: 12px;
  opacity: .75;
}
.omx-tp-comment-translate-toggle {
  padding: 0;
  border: 0;
  background: none;
  color: #1d9bf0;
  font: inherit;
  cursor: pointer;
}
.omx-tp-comment-translate-toggle:hover { text-decoration: underline; }
.omx-tp-comment-meta {
  display: flex;
  gap: 14px;
  margin-top: 6px;
  font-size: 12px;
  opacity: .6;
}
.omx-tp-comments-more {
  /* border-box: width:100% + 14px padding overflowed the body
     by 28px under content-box and fed the horizontal scrollbar. */
  box-sizing: border-box;
  display: block;
  width: 100%;
  max-width: 100%;
  padding: 10px 14px;
  border: 0;
  border-top: 1px solid rgba(128, 128, 128, .18);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.omx-tp-comments-more:hover { background: rgba(128, 128, 128, .08); }
/* display:block above outranks the UA [hidden] rule, so the
   comments retry button (hidden when there is nothing to retry)
   stayed visible (P1). */
.omx-tp-comments-more[hidden] { display: none; }
.omx-tp-comments-more:disabled { opacity: .5; cursor: default; }
.omx-tp-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-end;
  padding: 10px 14px;
  border-top: 1px solid rgba(128, 128, 128, .35);
  flex: none;
  /* Solid bar (inherits the modal tint set inline at open via
     --omx-tp-bg): the translucent bar let image captions bleed
     through and read as covering the photo (live 2026-12-14). */
  background: var(--omx-tp-bg, var(--omx-surface));
}
.omx-tp-open {
  appearance: none;
  border: 0;
  border-radius: 999px;
  padding: 7px 16px;
  background: #1d9bf0;
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
  font-family: var(--omx-font);
}
.omx-tp-open:hover { background: #1a8cd8; }
.omx-tp-open[data-variant="ghost"] {
  background: transparent;
  color: inherit;
  border: 1px solid rgba(128, 128, 128, .4);
}
.omx-tp-open[data-variant="ghost"]:hover { background: rgba(128, 128, 128, .12); }
.omx-item-actions { display: flex; flex-wrap: wrap; gap: 2px; align-content: flex-start; justify-content: flex-end; max-width: 76px; }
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
.omx-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 44px 24px 36px;
  text-align: center;
  color: var(--omx-faint);
}
.omx-empty-state svg { width: 36px; height: 36px; opacity: .55; margin-bottom: 4px; }
.omx-empty-title { font-size: 13px; font-weight: 600; color: var(--omx-muted); }
.omx-empty-desc { font-size: 12px; line-height: 1.6; max-width: 260px; }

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
/* Disabled sliders were nearly invisible at .4 over the light
   glass (visual audit 2026-12-14); .55 keeps the track/thumb and
   value readable while still reading as disabled. */
.omx-range:disabled { opacity: .55; }
.omx-row:has(.omx-range:disabled) .omx-range-value { color: var(--omx-text); opacity: .65; }
/* Typeable number next to a range slider (image scale): narrow, mono,
   right-aligned so an exact percentage can be typed in. */
.omx-number { width: 58px; flex: none; background: var(--omx-surface); color: var(--omx-text); border: 1px solid var(--omx-line); border-radius: var(--omx-radius); font-family: var(--omx-mono); font-size: 11px; padding: 4px 6px; text-align: right; }
.omx-number:focus { outline: none; border-color: var(--omx-accent); }

.omx-layout-editor { margin: 6px 0 12px; }
.omx-layout-editor-hint { font-size: 11px; color: var(--omx-faint); margin-bottom: 6px; }
.omx-stage {
  display: flex;
  height: 104px;
  border: 1px solid var(--omx-glass-border);
  border-radius: 16px;
  overflow: hidden;
  background: var(--omx-glass-btn);
  box-shadow: var(--omx-glass-highlight);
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
/* Manual width entry: click the number, type %, Enter/blur to apply. */
.omx-lane-numwrap { display: flex; align-items: baseline; gap: 1px; }
.omx-lane-pct { font-family: var(--omx-mono); font-size: 11px; color: var(--omx-faint); }
.omx-lane-num {
  width: 40px;
  padding: 1px 2px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--omx-text);
  font-family: var(--omx-mono);
  font-size: 11px;
  text-align: center;
}
.omx-lane-num:hover { border-color: var(--omx-line); }
.omx-lane-num:focus { outline: none; border-color: var(--omx-accent); background: var(--omx-surface); }
.omx-lane-num::-webkit-outer-spin-button, .omx-lane-num::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.omx-lane-num { -moz-appearance: textfield; appearance: textfield; }
.omx-layout-editor-foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.omx-layout-editor-foot .omx-btn { font-size: 11px; padding: 3px 8px; }
.omx-layout-editor-total { font-family: var(--omx-mono); font-size: 10px; color: var(--omx-faint); }
.omx-lane-hide {
  position: absolute; top: 4px; right: 4px;
  /* 26px hit area (was 18px, ~14px glyph): easy to tap, tooltip
     + aria-label carry the meaning. */
  width: 26px; height: 26px; padding: 0; line-height: 1;
  border: 1px solid var(--omx-line); background: var(--omx-surface); color: var(--omx-muted);
  border-radius: 6px; cursor: pointer; font-size: 14px;
}
.omx-lane-hide:hover { color: var(--omx-danger); border-color: var(--omx-danger); }
.omx-divider {
  /* 14px hit area (was 8px) so the divider is easy to grab; only the
     3px centre bar is visible. */
  width: 14px;
  flex: none;
  position: relative;
  cursor: col-resize;
  background: transparent;
  touch-action: none;
}
.omx-divider::before {
  content: "";
  position: absolute; top: 0; bottom: 0; left: 50%;
  width: 1px; transform: translateX(-50%);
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
.omx-divider:hover::after, .omx-divider.is-dragging::after, .omx-divider:focus-visible::after { background: var(--omx-accent); }
.omx-divider:hover::before, .omx-divider.is-dragging::before { background: var(--omx-accent); opacity: .45; }
.omx-divider:focus-visible { outline: 2px solid var(--omx-accent); outline-offset: -2px; }
.omx-lane-gap {
  background: repeating-linear-gradient(45deg, transparent, transparent 5px, rgba(127,127,127,.14) 5px, rgba(127,127,127,.14) 10px);
  color: var(--omx-faint);
}
.omx-hidden-strip { flex: none; width: 6px; background: repeating-linear-gradient(45deg, transparent, transparent 3px, rgba(127,127,127,.25) 3px, rgba(127,127,127,.25) 6px); }

.omx-toast {
  position: fixed;
  right: 18px;
  /* Above the badge (bottom:208px + 44px) and X's floating
     buttons, which the old bottom:74px overlapped. */
  bottom: 264px;
  max-width: min(420px, calc(100vw - 36px));
  background: var(--omx-glass-bg);
  -webkit-backdrop-filter: var(--omx-glass-blur);
  backdrop-filter: var(--omx-glass-blur);
  color: var(--omx-text);
  border: 1px solid var(--omx-glass-border);
  border-left: 3px solid var(--omx-accent);
  border-radius: 9999px;
  padding: 7px 14px;
  font-size: 12px;
  box-shadow: var(--omx-glass-shadow), var(--omx-glass-highlight);
  animation: omx-in .14s ease-out;
  /* In #omx-top (…3006): above popup …3003 and lightbox …3004.
     Toasts never take clicks. */
  z-index: 2147483006;
  pointer-events: none;
}

.omx-health {
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--omx-warn);
  background: rgba(216, 160, 61, .12);
  border-bottom: 1px solid var(--omx-line);
}

/* Filter placeholder bar: replaces a silently-hidden post. It
   lives INSIDE the virtual-list cell (v0.9.32 style fix): as a
   sibling it reserved no space in X's transformed cell layout,
   so the next post overlapped it. The cell keeps its place in
   the list, everything except the bar is hidden. */
/* NOT display:none: with the article display:none, X's virtual
   list unmounts it entirely (real X phaseAJ3: hidden cell held
   only the bar), so expanding could never show the post again.
   Collapse it out of flow but keep the node mounted/alive. */
.omx-cell-hidden > *:not(.omx-hidden-bar) {
  position: absolute !important;
  visibility: hidden !important;
  pointer-events: none !important;
  height: 0 !important;
  min-height: 0 !important;
  max-height: 0 !important;
  overflow: hidden !important;
}
.omx-cell-expanded { flex-direction: column !important; }
.omx-cell-expanded > [data-omx-clone] { width: 100% !important; flex: none !important; }
.omx-cell-expanded [data-omx-clone],
.omx-cell-expanded [data-omx-clone] > div,
.omx-cell-expanded [data-omx-clone] [data-testid="placementTracking"],
.omx-cell-expanded [data-omx-clone] article {
  height: auto !important;
  max-height: none !important;
}
.omx-hidden-bar {
  display: block;
  width: 100%;
  appearance: none;
  border: 0;
  border-bottom: 1px solid rgba(127, 127, 127, .2);
  background: rgba(127, 127, 127, .06);
  color: #71767b;
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  padding: 3px 16px;
  cursor: pointer;
}
.omx-hidden-bar:hover { color: var(--omx-accent, #1d9bf0); background: rgba(127, 127, 127, .12); }
/* Merged runs (v0.9.33): adjacent hidden cells share one group bar
   on the first cell; the other cells collapse to zero height so a
   stack of ads costs one bar, not five. */
.omx-hidden-bar.omx-bar-merged-away { display: none; }
.omx-cell-merged-away {
  height: 0 !important;
  min-height: 0 !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  border-top: 0 !important;
  border-bottom: 0 !important;
  overflow: hidden !important;
}
.omx-hidden-group-bar { font-weight: 600; }
.omx-hidden-group-bar[data-state="expanded"] {
  padding-top: 2px;
  padding-bottom: 2px;
  font-size: 11px;
  font-weight: 400;
  opacity: .75;
}

/* Health warning dot on the floating badge. */
.omx-badge { position: relative; }
.omx-badge.omx-badge-warn::after {
  content: '';
  position: absolute;
  top: 2px;
  right: 2px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--omx-warn, #d8a03d);
  border: 1.5px solid rgba(255, 255, 255, .85);
}

.omx-inline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  appearance: none;
  border: 0;
  background: transparent;
  /* Match X's native action-bar icon colour/size (18px glyph in a
     ~34px round hit area) instead of 12px text glyphs. */
  color: #71767b;
  font: inherit;
  font-size: 13px;
  width: 34px;
  height: 34px;
  padding: 0;
  margin: -4px 0;
  border-radius: 9999px;
  cursor: pointer;
  flex: none;
}
.omx-inline-btn svg { width: 18px; height: 18px; display: block; }
.omx-inline-btn[data-active="true"] { color: var(--omx-accent, #f0a04b); }
.omx-inline-btn { border-radius: 9999px; transition: transform .22s var(--omx-glass-ease), color .22s var(--omx-glass-ease), background .22s var(--omx-glass-ease); }
.omx-inline-btn:hover { color: var(--omx-accent, #f0a04b); background: rgba(240, 160, 75, .12); }

/* Overflow menu behind the action-bar "···" button (v0.9.33). */
.omx-inline-menu {
  position: fixed;
  /* In #omx-top: above popup …3003 and lightbox …3004,
     below toasts …3006. */
  z-index: 2147483005;
  width: 176px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--omx-glass-bg, rgba(255, 255, 255, .99));
  -webkit-backdrop-filter: var(--omx-glass-blur);
  backdrop-filter: var(--omx-glass-blur);
  border: 1px solid var(--omx-glass-border, rgba(127, 127, 127, .3));
  border-radius: 16px;
  box-shadow: var(--omx-glass-shadow, 0 8px 32px rgba(0, 0, 0, .18)), var(--omx-glass-highlight);
  animation: omx-in .14s ease-out;
  font-family: var(--omx-font);
}
.omx-inline-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--omx-text, inherit);
  font: inherit;
  font-size: 13px;
  text-align: left;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
}
.omx-inline-menu-item svg { width: 18px; height: 18px; flex: none; color: #71767b; }
.omx-inline-menu-item:hover { background: rgba(240, 160, 75, .12); }
.omx-inline-menu-item[data-active="true"] { color: var(--omx-accent, #f0a04b); }
.omx-inline-menu-item[data-active="true"] svg { color: var(--omx-accent, #f0a04b); }

.omx-load-more { display: block; width: 100%; margin-top: 10px; }
@media (max-width: 700px) {
  .omx-panel { position: fixed; inset: 8px; width: auto; max-height: none; bottom: 8px; }
  .omx-lb-img { max-width: 100vw; max-height: 100vh; }
}
@media (max-width: 520px) {
  #${ROOT_ID} { left: 10px; bottom: 10px; }
  .omx-panel { width: calc(100vw - 20px); }
}
`;
  function styleParent() {
    return document.head || document.documentElement || null;
  }
  var deferGenerations = /* @__PURE__ */ new Map();
  function whenDocumentRoot(key, fn) {
    if (document.documentElement) {
      deferGenerations.set(key, (deferGenerations.get(key) || 0) + 1);
      fn();
      return;
    }
    const generation = (deferGenerations.get(key) || 0) + 1;
    deferGenerations.set(key, generation);
    let done = false;
    const retry = () => {
      if (done || !document.documentElement) return;
      done = true;
      document.removeEventListener("DOMContentLoaded", retry);
      document.removeEventListener("readystatechange", retry);
      if (deferGenerations.get(key) === generation) fn();
    };
    document.addEventListener("DOMContentLoaded", retry);
    document.addEventListener("readystatechange", retry);
  }
  function appendToDocument(el) {
    const parent = styleParent() || document.body;
    if (!parent) return false;
    parent.appendChild(el);
    return true;
  }
  function ensureTopLayer() {
    let top = document.getElementById(TOP_ID);
    if (!top) {
      top = document.createElement("div");
      top.id = TOP_ID;
    }
    if (top.parentElement !== document.body) {
      if (!document.body) return null;
      document.body.appendChild(top);
    }
    const rootTheme = document.getElementById(ROOT_ID)?.dataset.theme;
    top.dataset.theme = rootTheme || resolveTheme(getSettings().theme);
    return top;
  }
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
    if (!appendToDocument(style)) {
      whenDocumentRoot("installStyles", installStyles);
    }
  }
  function detectXTheme() {
    try {
      for (const el of [document.querySelector("main"), document.querySelector("aside"), document.body, document.documentElement]) {
        if (!el) continue;
        const bg = getComputedStyle(el).backgroundColor || "";
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/);
        if (!m) continue;
        const alpha = m[4] === void 0 ? 1 : parseFloat(m[4]);
        if (alpha < 0.5) continue;
        const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
        const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        return {
          theme: luminance < 0.4 ? "dark" : "light",
          /* Opaque: .88 let scrolled-under counts ghost through
           the sticky bar (detail/article topbar). */
          cssBackground: `rgb(${r}, ${g}, ${b})`
        };
      }
    } catch {
    }
    return null;
  }
  function resolveTheme(mode) {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return detectXTheme()?.theme ?? (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark");
  }
  function applyLayout(layout) {
    if (!document.documentElement) {
      whenDocumentRoot("applyLayout", () => applyLayout(layout));
      return;
    }
    const old = document.getElementById(LAYOUT_STYLE_ID);
    if (old) old.remove();
    const root2 = document.documentElement;
    if (!layout.enabled || !getSettings().enabled) {
      root2.removeAttribute("data-omx-hide-sidebar");
      root2.removeAttribute("data-omx-hide-left");
      root2.removeAttribute("data-omx-full-width");
      root2.removeAttribute("data-omx-center-fill");
      root2.removeAttribute("data-omx-align");
      root2.removeAttribute("data-omx-full-media");
      return;
    }
    const fullWidth = layout.fullWidth === true;
    const hideSidebar = layout.hideSidebar || fullWidth;
    const hideLeft = layout.hideLeft || fullWidth;
    const centerFill = layout.centerFill !== false && !fullWidth && !layout.hideSidebar;
    root2.setAttribute("data-omx-hide-sidebar", hideSidebar ? "1" : "0");
    root2.setAttribute("data-omx-hide-left", hideLeft ? "1" : "0");
    root2.setAttribute("data-omx-full-width", fullWidth ? "1" : "0");
    root2.setAttribute("data-omx-center-fill", centerFill ? "1" : "0");
    root2.setAttribute("data-omx-align", layout.align);
    root2.setAttribute("data-omx-full-media", layout.fullWidthMedia ? "1" : "0");
    const pct = (n) => `${Number(n.toFixed(4))}%`;
    const imageScale = Number.isFinite(layout.imageScale) && layout.imageScale > 0 ? Math.min(1.6, Math.max(0.1, layout.imageScale)) : 0.5;
    const imageMaxHeight = Number.isFinite(layout.imageMaxHeight) && layout.imageMaxHeight > 0 ? layout.imageMaxHeight : 50;
    const sanePct = (v, fallback) => Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;
    layout = {
      ...layout,
      leftPct: sanePct(layout.leftPct, 16),
      centerPct: sanePct(layout.centerPct, 68),
      rightPct: sanePct(layout.rightPct, 16),
      rightGap: Number.isFinite(layout.rightGap) ? Math.min(200, Math.max(0, layout.rightGap)) : 16
    };
    const centerRight = layout.centerPct + layout.rightPct;
    const innerRightShare = centerRight > 0 ? layout.rightPct / centerRight * 100 : 0;
    const gridRootColumns = hideLeft ? "minmax(0, 1fr)" : `${pct(layout.leftPct)} ${pct(100 - layout.leftPct)}`;
    let gridInnerColumns;
    let gridInnerJustify = "";
    if (hideSidebar) {
      gridInnerColumns = "minmax(0, 1fr)";
    } else if (hideLeft && centerFill) {
      gridInnerColumns = `minmax(0, 1fr) minmax(min(320px, 42vw), ${pct(layout.rightPct)})`;
    } else if (hideLeft) {
      gridInnerColumns = `minmax(0, min(${pct(layout.centerPct)}, max(0px, calc(100% - max(min(320px, 42vw), ${pct(layout.rightPct)}))))) minmax(min(320px, 42vw), ${pct(layout.rightPct)})`;
      gridInnerJustify = layout.align === "center" ? "justify-content: center !important;" : "justify-content: space-between !important;";
    } else if (centerFill) {
      gridInnerColumns = `minmax(0, 1fr) minmax(min(320px, 42vw), ${pct(innerRightShare)})`;
    } else {
      const innerWidth2 = 100 - layout.leftPct;
      const denom = Math.max(innerWidth2, layout.centerPct + layout.rightPct);
      const rightShare = denom > 0 ? layout.rightPct / denom * 100 : 0;
      const centerShare = denom > 0 ? layout.centerPct / denom * 100 : 100;
      gridInnerColumns = `minmax(0, min(${pct(centerShare)}, max(0px, calc(100% - max(min(320px, 42vw), ${pct(rightShare)}))))) minmax(min(320px, 42vw), ${pct(rightShare)})`;
      if (layout.centerPct + layout.rightPct < innerWidth2 - 1e-3) {
        gridInnerJustify = layout.align === "center" ? "justify-content: center !important;" : "justify-content: space-between !important;";
      }
    }
    const css = `
    :root {
      /* Column widths are viewport percentages (three sum to 100),
         so the layout scales with the window instead of fixed px. */
      --omx-left-width: ${layout.leftPct}vw;
      --omx-right-width: max(${layout.rightPct}vw, min(320px, 42vw));
      --omx-center-width: ${layout.centerPct}vw;
      --omx-right-gap: ${layout.rightGap}px;
      --omx-image-scale: ${imageScale};
      --omx-image-max-height: ${imageMaxHeight}vh;
    }

    /* FLEX layout (inner:has(> header); verified live 2026-12-11):
         inner row [data-omx-layout-inner] > [header, main]
           header = left rail (native flex-grow:1, so it must be
             pinned to the left width or it eats the leftover space
             and right-aligns the nav, leaving a blank on the left)
           main (flex-grow:1) > div > div > div (row) >
             [timeline column, sidebar column]
       The centre width is implicit: header takes leftPct, the
       sidebar column takes rightPct, and the timeline column
       flexes into the rest, i.e. 100 - left - right = centerPct
       in the percentage model. All flex rules are scoped under
       inner:has(> header) so they cannot hit the grid layout,
       where header is the tab bar inside main. */

    /* Left rail: pin header and its wrapper chain to the left width.
       Scoped to the tagged inner row so no other <header> is touched.
       The 8px horizontal padding on one wrapper is cleared, or the
       nav sits 8px in from the left edge. */
    [data-omx-layout-inner]:has(> header) > header {
      flex: 0 0 var(--omx-left-width) !important;
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    [data-omx-layout-inner]:has(> header) > header > div,
    [data-omx-layout-inner]:has(> header) > header > div > div,
    [data-omx-layout-inner]:has(> header) > header > div > div > div,
    [data-omx-layout-inner]:has(> header) > header > div > div > div > div {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }
    [data-omx-layout-inner]:has(> header) > header > div > div > div {
      padding-left: 0 !important;
      padding-right: 0 !important;
    }
    [data-omx-layout-inner]:has(> header) nav[aria-label="主要"] {
      width: var(--omx-left-width) !important;
      max-width: var(--omx-left-width) !important;
    }

    /* Centre + right: main flexes into the space after the header.
       min-width:0 lets it shrink below its content's automatic
       minimum instead of overflowing the row. */
    [data-omx-layout-inner]:has(> header) > main {
      flex: 1 1 0 !important;
      min-width: 0 !important;
    }
    /* Clear max-width caps on main's structural ancestors of the
       timeline/sidebar row. The verified test used a blanket
       a blanket main-div max-width:none rule to clear X's nested hardcoded
       600px timeline caps; this narrows it to the row ancestors and
       the two columns (below), so unrelated capped components
       elsewhere in main keep their caps. Image sizing is unaffected:
       the photo-frame max-width rule further down has higher
       specificity than these column-descendant rules. */
    [data-omx-layout-inner]:has(> header) > main > div,
    [data-omx-layout-inner]:has(> header) > main > div > div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div {
      /* width:100% clears X's native fixed container width (1050px
         on some flex rollouts, verified macOS 2026-12-12: without it
         the row stays 1050px left-aligned and the slack piles up as
         a right-side blank inside main). */
      width: 100% !important;
      max-width: none !important;
    }
    /* The timeline/sidebar row: native justify-content:space-between
       would park the sidebar at the right edge and leave the slack
       as a gap; flex-start packs the columns, and the timeline's
       flex (below) absorbs the slack instead. Guarded on the last
       column actually holding an aside, so pages whose main row is
       not timeline+sidebar are left alone. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) {
      justify-content: flex-start !important;
    }
    /* Timeline column: flex:1 1 0 + min-width:0 is load-bearing.
       Native flex is 1/0/auto (shrink:0, basis:auto), so without
       this it refuses to shrink and pushes the sidebar off-screen. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child),
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child {
      flex: 1 1 0 !important;
      min-width: 0 !important;
      /* The column itself carries a hardcoded max-width:600px cap;
         flex-grow alone cannot exceed it, so clear it here too
         (the descendant rule below only reaches inner wrappers). */
      max-width: none !important;
    }
    /* Sidebar column: fixed at the right width. Native margin-right
       is 70px and must be cleared or the right edge leaves a blank. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
      flex: 0 0 var(--omx-right-width) !important;
      width: var(--omx-right-width) !important;
      min-width: 0 !important;
      margin-right: 0 !important;
    }
    /* Clear the nested 600px caps inside the timeline column, and
       any fixed caps inside the sidebar column, so both columns'
       content fills the column width. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child) div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) div {
      max-width: none !important;
    }
    /* Sidebar inner chain is fixed at 350px three layers deep;
       stretch it (and the aside itself) to the column width. */
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) > div > div:last-child,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) > div > div:last-child > div,
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) > div > div:last-child > div > div {
      width: 100% !important;
    }
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) aside {
      width: 100% !important;
      max-width: none !important;
    }

    /* Center fill off: cap the timeline column at centerPct instead
       of letting it flex. With both side columns shown there is no
       slack (left + center + right = 100), so this only bites when
       the left rail is hidden: then the slack sits between the
       timeline and the sidebar (sidebar pinned right via auto
       margin), or the whole block is centred when align=center. */
    html[data-omx-center-fill="0"][data-omx-hide-sidebar="0"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child) {
      flex: 0 1 var(--omx-center-width) !important;
      width: var(--omx-center-width) !important;
      max-width: var(--omx-center-width) !important;
    }
    html[data-omx-center-fill="0"][data-omx-hide-sidebar="0"][data-omx-hide-left="1"][data-omx-align="left"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
      margin-left: auto !important;
    }
    html[data-omx-center-fill="0"][data-omx-hide-sidebar="0"][data-omx-align="center"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div:has(> div:last-child aside) {
      justify-content: center !important;
    }

    /* Sidebar hidden: hide the sidebar column, timeline fills main
       leaving only the tunable rightGap on the right. The timeline
       rules here are unguarded (no aside required) because the user
       explicitly asked for the fill; the aside is display:none but
       still in the DOM, so the guarded base rules keep applying. */
    html[data-omx-hide-sidebar="1"]
      [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside),
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) aside {
      display: none !important;
    }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main {
      box-sizing: border-box !important;
      padding-right: var(--omx-right-gap) !important;
    }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child),
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child {
      flex: 1 1 0 !important;
      min-width: 0 !important;
    }
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child) div,
    html[data-omx-hide-sidebar="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child div {
      max-width: none !important;
    }

    /* Left nav hidden: header leaves the row, main (flex:1 1 0)
       takes the full width, and the timeline/sidebar split inside
       main is unchanged. */
    html[data-omx-hide-left="1"] [data-omx-layout-inner]:has(> header) > header {
      display: none !important;
    }

    /* Full-width reading: both side columns hidden (via the
       effective hide flags above), timeline fills the viewport
       leaving a 16px margin on each side. Placed last so its
       padding wins over the hide-sidebar rightGap padding. */
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main {
      box-sizing: border-box !important;
      padding-left: 16px !important;
      padding-right: 16px !important;
    }
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child),
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child {
      flex: 1 1 0 !important;
      min-width: 0 !important;
    }
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:first-child:not(:last-child) div,
    html[data-omx-full-width="1"] [data-omx-layout-inner]:has(> header) > main > div > div > div > div:only-child div {
      max-width: none !important;
    }

    /* GRID layout (inner:has(> aside); verified live 2026-12-12 at
       left 11 / centre 59 / right 30: nav 11%, main 59%, aside
       30%, side blanks 0). Native shell is a 1280px page centred
       in the viewport with fixed tracks (root 256+1024, inner
       600+424) and a 600px cap on main, hence the large side
       blanks. Fix: uncap page/root to full width and drive both
       grids with percentage tracks (computed in JS above, variant
       aware). Every selector carries the grid detection, so none
       of this can apply in the flex layout. align has no effect
       while tracks sum to 100; it only places the slack in the
       hideLeft + centerFill-off case (see gridInnerJustify). */
    [data-omx-layout-page]:has(> [data-omx-layout-root] > [data-omx-layout-inner] > aside) {
      max-width: none !important;
      width: 100% !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }
    [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) {
      display: grid !important;
      max-width: none !important;
      width: 100% !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      grid-template-columns: ${gridRootColumns} !important;
      /* Any implicit track (e.g. from a native explicit placement
         we failed to reset) must share space, never size to
         content and push the timeline right. */
      grid-auto-columns: minmax(0, 1fr) !important;
      justify-content: stretch !important;
    }
    [data-omx-layout-inner]:has(> aside) {
      display: grid !important;
      grid-template-columns: ${gridInnerColumns} !important;
      grid-auto-columns: minmax(0, 1fr) !important;
      /* Explicit placement is load-bearing for the variants
         (verified live 2026-12-12, Windows B): X's shell items
         carry native grid-column placement (inner = column 2,
         main/aside = columns 1/2). With the left rail hidden the
         root has a single track, so a column-2 inner creates an
         implicit content-sized track and leaves the 1fr track as
         a huge left blank (centre at x=853 of 2071, aside/search
         squeezed); fullWidth stuck the centre at the right edge
         the same way. Pin every item to its track. */
      grid-column: ${hideLeft ? "1" : "2"} !important;
      grid-row: 1 !important;
      width: 100% !important;
      max-width: none !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      justify-self: stretch !important;
      ${gridInnerJustify}
    }
    /* Left rail wrapper: stretch into its track (native fixed
       256px). No nav width rule here — the nav fills the wrapper
       on its own (verified); the flex nav cap is flex-scoped. */
    [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) > div:first-child:not([data-omx-layout-inner]) {
      grid-column: 1 !important;
      grid-row: 1 !important;
      min-width: 0 !important;
      ${hideLeft ? "display: none !important;" : "width: auto !important; max-width: none !important; justify-self: stretch !important;"}
    }
    [data-omx-layout-inner]:has(> aside) > main {
      grid-column: 1 !important;
      grid-row: 1 !important;
      box-sizing: border-box !important;
      max-width: none !important;
      width: 100% !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      justify-self: stretch !important;
      ${fullWidth ? "box-sizing: border-box !important; padding-left: 16px !important; padding-right: 16px !important;" : hideSidebar ? "box-sizing: border-box !important; padding-right: var(--omx-right-gap) !important;" : ""}
    }
    /* Clear the hardcoded 600px cap on the article-ancestor chain
       inside main so posts fill the centre track. Blanket within
       grid main (as verified); image frames keep their own
       higher-specificity max-width rules below. */
    [data-omx-layout-inner]:has(> aside) > main div {
      max-width: none !important;
    }
    [data-omx-layout-inner]:has(> aside) > aside {
      grid-column: 2 !important;
      grid-row: 1 !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      ${hideSidebar ? "display: none !important;" : "max-width: none !important; width: auto !important; justify-self: stretch !important;"}
    }
    /* Aside descendants keep native fixed widths (search box etc.);
       stretch the top chain so the sidebar fills its track instead
       of squeezing to content when tracks change. */
    [data-omx-layout-inner]:has(> aside) > aside > div {
      width: 100% !important;
      max-width: none !important;
      min-width: 0 !important;
    }

    /* Virtual-list cells keep the height X measured for them —
       at the native 600px column, before our widening rewrapped
       the text shorter and the media cap shrank the photo. The
       article is height:100% flex with the action bar pinned to
       the bottom (margin-top:auto) and the thread connector
       stretching, so the stale cell height shows as a huge blank
       between text and action bar (live 2026-12-13, Mac flex,
       long text post). Let cells and posts size to content; in
       flow layout the cell collapses with the post, and in the
       absolute virtual list X remeasures the shrunken cell. */
    main li:has(> [role="article"]),
    [data-testid="cellInnerDiv"] {
      height: auto !important;
      min-height: 0 !important;
    }
    [role="article"],
    [role="article"] > article,
    article[data-testid="tweet"] {
      height: auto !important;
      min-height: 0 !important;
    }

    /* Full-width media: photos fill the (possibly wide) post column.
       No-letterbox wins over full width (v0.9.40): the frame/shell
       width is still capped at max-height * ratio, or a wide column
       + short viewport distorts the frame to column x 50vh and the
       media letterboxes inside it. Ratio unknown: 999 fallback
       leaves full width standing. */
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] { max-width: 100% !important; }
    html[data-omx-full-media="1"] [data-testid="tweetPhoto"] img { width: 100% !important; height: auto !important; }
    html[data-omx-full-media="1"] :where(main, .omx-tweet-popup, [role="dialog"]) div:has(> [data-testid="tweetPhoto"]) { width: 100% !important; }
    /* :not(.omx-multi-photo): this spacer selector (0,3,3)
       outranks the full-media multi left-align rule below
       (0,3,1), so an old-DOM spacer multi frame re-centred and
       the left blank returned (Claude audit P1, 2026-12-21).
       Multi frames get the same width formula from the
       .omx-media-frame/.omx-multi-photo rules; single frames
       keep margin-inline:auto — a height-capped single photo
       centring with symmetric blank is the design in both
       modes (default mode centres scaled singles too); only
       multi/carousel frames left-align like native media. */
    html[data-omx-full-media="1"] :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]):not(.omx-multi-photo) {
      width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      margin-inline: auto !important;
    }
    /* New DOM frames are tagged .omx-media-frame by mediaFrames.ts;
       outer aspect shells above the first overflow-hidden layer are
       .omx-media-shell (the outermost shell is the frame). */
    html[data-omx-full-media="1"] .omx-media-frame,
    html[data-omx-full-media="1"] .omx-media-shell {
      width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      margin-inline: auto !important;
    }
    /* Multi-photo frames stay left-aligned in full-media mode too:
       the rule above outranks .omx-multi-photo's margin-inline:
       0 auto (html[attr] adds specificity), so a height-capped
       multi frame re-centred and the left blank returned for
       fullWidthMedia users (2026-12-20 /i/history report; the
       0.9.45 fix only covered the default mode). Popup rules
       carry more classes and still centre inside the popup. */
    html[data-omx-full-media="1"] .omx-media-frame.omx-multi-photo,
    html[data-omx-full-media="1"] .omx-media-shell.omx-multi-photo {
      margin-inline: 0 auto !important;
    }
    /* …but the popup clone still centres in full-media mode:
       the left-align rule above (0,3,1) outranks the popup
       frame margin (0,3,0) for plain multi frames. */
    html[data-omx-full-media="1"] .omx-tweet-popup .omx-tp-body .omx-media-frame.omx-multi-photo,
    html[data-omx-full-media="1"] .omx-tweet-popup .omx-tp-body .omx-media-shell.omx-multi-photo {
      margin-inline: auto !important;
    }

    /* Media size: the photo block takes a share of the post column
       (--omx-image-scale, default 0.5) instead of the full width, so
       photos stay readable instead of filling the whole (now much wider)
       middle column. This sizes the block itself, not a transform: the
       photos genuinely get narrower and shorter, saving vertical space
       instead of leaving blank gaps around a shrunken image. Above 1 the
       block is capped at the full column width.
       The width is set on the frame that owns the padding-bottom ratio
       spacer (the element above the tweetPhoto wrapper), not on the
       wrapper itself: X sizes the photo box height from that spacer, so
       narrowing only the wrapper leaves the height at its full-width
       value and the cover image crops the sides. Narrowing the
       spacer-owning frame shrinks width and height together.
       Multi-photo frames are excluded (JS tags them .omx-multi-photo):
       narrowing a grid/carousel frame breaks its fixed-size cells.
       The frame needs an explicit width, not only a max-width
       (2026-12-12 regression, all media 0x0): frame content is
       absolutely-positioned layers with no intrinsic width, so with
       width:auto the auto inline margins absorb all free space in a
       flex/grid parent and shrink the frame to 0 (height via the
       padding-bottom spacer collapses with it). An explicit
       percentage width gives the frame its scaled box and the auto
       margins only centre it. The v0.9.13 shrink-to-fit <a> concern
       (percentage width against an indefinite containing block) is
       covered by the min(...,100%) cap plus the max-width below:
       against an indefinite width the percentage resolves as auto
       and X's natural sizing stands.
       Aspect-synced (v0.9.40): width is also capped at
       max-height * ratio. Scaling width alone while height pinned
       at the 50vh cap distorted the frame (16:9 at 455x427) and
       the contain-fit video letterboxed; now width and the
       aspect-ratio height below shrink together. */
    :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]):not(.omx-multi-photo),
    .omx-media-frame:not(.omx-multi-photo) {
      width: min(calc(var(--omx-image-scale, 0.5) * 100%), 100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(calc(var(--omx-image-scale, 0.5) * 100%), 100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      margin-inline: auto !important;
    }
    /* Multi-photo frames stay full column width (narrowing breaks
       fixed cells) but must not exceed it: an explicit width +
       max-width + overflow clip keeps carousel tracks / grid cells
       inside the centre column instead of spilling under the right
       column (live: second photo overflowed, shell 941x800). */
    /* Inline-px frames (narrow/portrait, shrink-to-fit wrapper):
       scale the definite inline width, never a column percentage
       (indefinite containing block -> 0 width blank), still capped
       at max-height * ratio so height stays synced. Height from
       the ratio rule below. */
    /* Quote-card media: X already sizes it as a thumbnail
       column beside the quoted text, so imageScale must not
       shrink it again (85px frame centred in a 169px thumb box,
       blank either side — user screenshot 2026-12-16). Fill the
       thumb box; the ratio cap still bounds height. */
    .omx-media-frame.omx-quote-frame:not(.omx-multi-photo),
    :is(div, a).omx-media-frame.omx-quote-frame:not(.omx-multi-photo):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: 100% !important;
      max-width: 100% !important;
      height: 100% !important;
      max-height: 100% !important;
      aspect-ratio: auto !important;
      /* Own-spacer padding would overflow the thumb box. */
      padding-bottom: 0 !important;
      margin-inline: 0 !important;
    }
    /* Condensed thumb frame IS the native fixed box (w-24
       shrink-0 aspect-square, phaseBB): filling 100% of the row
       ballooned it to a 425px square. Pin it back to the native
       width classify measured (--omx-thumb-w); square height
       follows from aspect-ratio. */
    .omx-media-frame:not(.omx-multi-photo)[style*="--omx-thumb-w"] {
      width: var(--omx-thumb-w) !important;
      max-width: var(--omx-thumb-w) !important;
      height: auto !important;
      max-height: var(--omx-thumb-w) !important;
      aspect-ratio: 1 / 1 !important;
      flex: none !important;
    }
    /* Native condensed quote media cover-crops into the thumb
       box; contain + ratio-synced height left blank either side
       (85x85 in a 171x87 box). Compound frame+quote selectors:
       the article img contain rule (0,2,2) outranked the bare
       .omx-quote-frame img form (0,2,1), so the thumb still
       letterboxed with ~93px blank below (phaseBB). */
    .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/media/"],
    .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-quote-frame .omx-video-poster,
    .omx-media-frame.omx-quote-frame video {
      object-fit: cover !important;
    }
    .omx-quote-frame [data-testid="tweetPhoto"] div[style*="background-image"] {
      background-size: cover !important;
    }
    .omx-media-frame.omx-inline-frame:not(.omx-multi-photo) {
      width: min(calc(var(--omx-image-scale, 0.5) * var(--omx-frame-w)), var(--omx-frame-w), calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: none !important;
      height: auto !important;
    }
    .omx-media-frame.omx-multi-photo,
    .omx-media-shell.omx-multi-photo {
      /* Full column, but capped at max-height * container ratio
         and centred: shrinking the container preserves its native
         aspect (and the snap track scrolls inside it) instead of
         pinning height at the cap and letterboxing every slide
         (16:9 carousel at 910x427). */
      width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      max-width: min(100%, calc(var(--omx-image-max-height, 50vh) * var(--omx-frame-ratio-num, 999))) !important;
      /* Left-aligned like native media: centring a height-capped
         multi frame in a wide column left a huge blank on the
         left of the posters (2026-12-20 report). */
      margin-inline: 0 auto !important;
      /* Never overflow:hidden on a potential scroll container.
         The old clip self-locked: classification read back the
         overflowX our own rule had forced to hidden, so a
         carousel first seen before its slides laid out lost
         omx-scroll-x forever and wheel/swipe paging died
         (audit 2026-12-16 #1). overflow-x:auto is visually a
         no-op when content fits (photo grids) and keeps the
         snap scroller paging whichever ancestor it is; the
         width/max-width above still stop spill into the next
         column, and overflow-y:hidden keeps the height cap. */
      overflow-x: auto !important;
      overflow-y: hidden !important;
      scrollbar-width: none;
    }
    .omx-media-frame.omx-multi-photo::-webkit-scrollbar,
    .omx-media-shell.omx-multi-photo::-webkit-scrollbar,
    .omx-scroll-x::-webkit-scrollbar { display: none; }
    /* The scroller may be an inner shell/cap (track inside the
       absolute layer), not the frame: any chain member tagged
       omx-scroll-x keeps horizontal scrolling. */
    .omx-media-frame.omx-scroll-x,
    .omx-media-shell.omx-scroll-x,
    .omx-media-cap.omx-scroll-x {
      overflow-x: auto !important;
      overflow-y: hidden !important;
      scrollbar-width: none;
    }
    /* The width scale applies once, at the outermost frame. A frame
       nested inside a shell or another frame (carousel slide, grid
       cell, popup clone of an already-tagged post) must fill its
       container instead of
       compounding the percentage a second time. Shells themselves
       only get the height cap below: capping every shell's width
       would compound the same way. With imageScale >= 1 the frame
       rule above is max-width:100%, i.e. uncapped media is left at
       its natural full-column size. */
    .omx-media-shell .omx-media-frame,
    .omx-media-frame .omx-media-frame {
      width: 100% !important;
      max-width: 100% !important;
    }
    /* Aspect-synced frame height (v0.9.40): only when classify
       found a ratio (.omx-ratio-frame), so spacer frames without
       a verdict keep their native spacer height. Height derives
       from the synced width; the max-height cap below remains as
       a safety bound. The inner chain fills the frame: a native
       aspect shell shorter than the frame (quote container, slide
       cell) must stretch to it or the video/controls sit in a
       sub-box with blank below. Nested frames fill the outer
       frame for the same reason instead of re-deriving a
       mismatched box inside it. */
    .omx-media-frame.omx-ratio-frame,
    .omx-media-shell.omx-ratio-frame {
      aspect-ratio: var(--omx-frame-ratio-num) / 1 !important;
      height: auto !important;
      /* Neutralise the native spacer (phaseAW below-image blank):
         the new-DOM frame is relative h-0 with inline
         padding-bottom %, and that % resolves against the
         containing column width, not the capped frame width —
         width synced to cap*ratio (294px) while height stayed
         124% of the 962px column (1198px), images capped at
         366px, ~830px blank below. max-height cannot bound it:
         it caps the h-0 content box, padding adds beyond.
         One-way geometry: width min(100%, cap*ratio) +
         aspect-ratio height, ratio from the inline spacer —
         no rendered-height read, so no fit oscillation. The
         old-DOM child spacer is untagged and untouched: its %
         is of the frame width and already scales with it. */
      padding-bottom: 0 !important;
    }
    .omx-ratio-frame .omx-media-cap,
    .omx-ratio-frame .omx-media-shell {
      height: 100% !important;
      max-height: 100% !important;
      /* A tagged inner layer carrying its own spacer padding
         would overflow the synced frame the same way. */
      padding-bottom: 0 !important;
    }
    /* Player layers fill the synced frame in both dimensions
       (phaseAC round 2): videoComponent/videoPlayer/tweetPhoto/
       placementTracking are the ancestors that reserved the
       868x408 outer box and anchor the native controls; sized
       to the frame, the controls' bottom/right land inside it
       instead of at the outer box's corner. Width is only
       forced on these single-medium layers, never on caps in
       general (a carousel track cap must keep its >100% width). */
    .omx-ratio-frame [data-testid="videoComponent"],
    .omx-ratio-frame [data-testid="videoPlayer"],
    .omx-ratio-frame [data-testid="tweetPhoto"],
    .omx-ratio-frame [data-testid="placementTracking"] {
      width: 100% !important;
      height: 100% !important;
      max-width: 100% !important;
      max-height: 100% !important;
    }
    .omx-media-shell .omx-ratio-frame,
    .omx-media-frame .omx-ratio-frame {
      height: 100% !important;
      max-height: 100% !important;
      aspect-ratio: auto !important;
    }
    /* A spacer frame nested inside an outer frame/shell fills it:
       the spacer selector above outranks the nested width rule
       and would scale the frame a second time inside the already
       synced outer box. */
    .omx-media-shell :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    .omx-media-frame :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: 100% !important;
      max-width: 100% !important;
      margin-inline: 0 !important;
    }
    /* Shrink-to-content carousel (round 3, detail mixed media):
       fixed-size slides (225 + 301px) in a full-column frame left
       ~385px of white space with the native arrows dead at the
       frame edges. Classify measures the slide extent into
       --omx-frame-fit-w and tags the outermost multi frame
       .omx-fit-frame; the frame hugs the slides, capped at the
       column (a narrower column/resize makes it scrollable again
       and classify restores the arrows), centred by the auto
       margins. Only carousel-evidence frames with fixed-size
       slides narrower than the column get the tag: photo grids
       (cells % width, extent fills the frame) and scrollable
       carousels (extent overflows) stay full width above. A
       ratio fit frame keeps its measured height instead of
       deriving a shorter aspect height from the narrower width,
       which would scale every slide down with the white space. */
    .omx-media-frame.omx-multi-photo.omx-fit-frame,
    .omx-media-shell.omx-multi-photo.omx-fit-frame {
      width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      max-width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      margin-inline: 0 auto !important;
    }
    /* Pin the measured height on every fit frame, not just ratio
       ones (phaseAF): the real frame's height is the max-height
       cap over a width-derived spacer (padding-bottom %), so
       narrowing the width dropped the height below the cap and
       the aspect-sized slides shrank with it, re-triggering a
       narrower fit every pass (515 -> 500px drift live). */
    .omx-media-frame.omx-multi-photo.omx-fit-frame,
    .omx-media-shell.omx-multi-photo.omx-fit-frame {
      aspect-ratio: auto !important;
      height: min(var(--omx-frame-fit-h, var(--omx-image-max-height, 50vh)), var(--omx-image-max-height, 50vh)) !important;
      /* Own-spacer padding adds past the pinned height (live
         fit frame 519x671 around 360px images, phaseAW). */
      padding-bottom: 0 !important;
      /* New-DOM spacer frame (relative h-0 + padding-bottom
         child) kept its 1026px reserved height under 460px
         slides despite the height pin (flex stretch / spacer
         min-content); the cap must bound it directly. */
      max-height: var(--omx-image-max-height, 50vh) !important;
    }
    /* A fit spacer frame nested in a shell/frame: the nested
       spacer fill rule above outranks the plain fit rule. */
    .omx-media-shell :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    .omx-media-frame :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      max-width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      /* Left-aligned like the plain fit rule above; auto here
         centred nested fit carousels in default mode, leaving
         the left blank (audit B6). Popup re-centres below. */
      margin-inline: 0 auto !important;
    }
    /* Top-level fit spacer frame in full-media mode: the
       full-media spacer/frame width rules outrank the plain
       fit width, so restate it at spacer specificity — but
       left-aligned like other multi frames. This selector
       was previously folded into the centring rule above, so
       a top-level fit carousel stayed centred in full-media
       (Claude audit P1, 2026-12-21); the left-align patch
       only covered nested fit frames. Popup fit centring
       carries more classes and still wins inside the popup. */
    html[data-omx-full-media="1"] :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      max-width: min(var(--omx-frame-fit-w, 100%), 100%) !important;
      margin-inline: 0 auto !important;
    }
    /* …and in full-media mode the nested timeline fit frame
       left-aligns like other multi frames (this selector
       outranks the popup centring rule, so it is scoped to
       full-media only; the popup gif geometry regression
       caught the unscoped form). The popup guard below
       re-centres a nested fit frame inside the clone, which
       the nested selector would otherwise also match. */
    html[data-omx-full-media="1"] .omx-media-shell :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    html[data-omx-full-media="1"] .omx-media-frame :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      margin-inline: 0 auto !important;
    }
    /* Popup clone fit frames centre in every mode (the html-
       prefixed twin outranks the full-media nested rule above). */
    .omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    html[data-omx-full-media="1"] .omx-tweet-popup .omx-tp-body :is(div, a).omx-media-frame.omx-multi-photo.omx-fit-frame:has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]) {
      margin-inline: auto !important;
    }
    /* The direct parent of the photo no longer sets the width (it used
       to, and that is what cropped the sides); it just fills the frame.
       Keep the absolute-centering pins so a single photo stays centred
       inside the narrowed frame. */
    :where(main, .omx-tweet-popup, [role="dialog"]) div:has(> [data-testid="tweetPhoto"]) {
      width: 100% !important;
      max-width: 100% !important;
      /* The wrapper is position:absolute, so margin:auto alone cannot
         center it (verified live: left-aligned with a right gap).
         Pinning left/right to 0 lets the auto margins center it. */
      left: 0 !important;
      right: 0 !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
    /* X paints the visible photo as a background-image div (the <img>
       is opacity: 0), with background-size: cover. Cover crops the
       sides once the frame is narrower than the photo's aspect ratio,
       so show the whole photo instead. */
    [data-testid="tweetPhoto"] div[style*="background-image"] {
      background-size: contain !important;
      background-repeat: no-repeat !important;
      background-position: center !important;
    }
    /* New DOM: the photo is a real <img> (absolute inset-0, h-full,
       object-cover) in an aspect-ratio wrapper. Contain so the
       whole photo shows inside the capped frame instead of the
       sides/top being cropped. Avatars (/profile_images/) and
       card images (/card_img/) are not matched. */
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/card_img/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/amplify_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/tweet_video_thumb/"] {
      object-fit: contain !important;
    }
    /* The photo container must not paint its own background: with
       contain the photo no longer fills its cell, so any background
       colour X puts on the frame / photo / wrapper shows through as a
       pale blue block around the image (and reads as a blue area on
       hover). Transparent lets the page background show instead, so
       the gap around a portrait photo is invisible rather than a
       coloured slab. (v0.9.14) */
    :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    [data-testid="tweetPhoto"],
    :where(main, .omx-tweet-popup, [role="dialog"]) div:has(> [data-testid="tweetPhoto"]),
    .omx-media-frame,
    .omx-media-shell,
    .omx-media-cap {
      background-color: transparent !important;
    }
    /* Max photo height: a photo taller than this share of the viewport
       is capped (short photos are untouched — max-height only binds
       when taller). The value comes from the "图片最大高度" setting
       (--omx-image-max-height, default 50vh). In the new DOM the cap
       must land on the img/video AND every h-full ancestor up to the
       overflow-hidden container or the layout box keeps its uncapped
       height; mediaFrames.ts tags that whole chain .omx-media-cap
       (verified live). The frame is the outermost capped ancestor. */
    :where(main, .omx-tweet-popup, [role="dialog"]) :is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"]),
    [data-testid="tweetPhoto"],
    .omx-media-frame,
    .omx-media-shell,
    .omx-media-cap {
      max-height: var(--omx-image-max-height, 50vh) !important;
    }
    /* Layout/style containment on the frame (scroll jank): media
       internals (player chrome, carousel track, lazy placeholders)
       relayout constantly during scroll/playback; containment
       keeps that work from invalidating layout outside the frame.
       Not size/paint containment: the frame still sizes from its
       spacer/aspect rules and overflow (arrows, badges) still
       paints. Deliberately no content-visibility: off-screen
       frames must keep their measured height or the virtual list
       drifts. */
    .omx-media-frame {
      contain: layout style;
    }
    /* Outer aspect shells (video container, carousel absolute
       layer and its positioned parent, link-card / article-cover
       box) reserve height from their full-column width via
       aspect-ratio or inset-0 stretching; the max-height cap above
       is what makes that reserved box follow the capped frame
       instead of leaving a blank slab under the media. An absolute
       shell with top/bottom pinned is over-constrained once
       max-height binds, so it caps at the top of its parent. */
    /* Cap the media element itself too: in the new DOM the img fills
       its h-full wrapper chain, so capping the chain +
       object-fit:contain letterboxes the full photo inside the
       capped box instead of cropping it; a static img is capped
       directly. Video posters/players get the same height cap. */
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/card_img/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/amplify_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/tweet_video_thumb/"],
    .omx-media-frame video,
    .omx-media-shell video {
      max-height: var(--omx-image-max-height, 50vh) !important;
      object-fit: contain !important;
    }
    /* Cover-fill where the cell/box aspect is imposed and differs
       from the medium's intrinsic aspect (phaseAC round 2): multi
       grid/carousel cells (portrait video in a near-square cell
       filled 0.59-0.89 with contain bars; native X uses cover
       there) and .omx-cover-frame (quote-card-imposed aspect).
       Crop like native, never distort, no bars. Contain stays
       for single aspect-synced frames, whose box already matches
       the medium. Photos in multi cells were contain until
       phaseBB (2026-12-21 user report): a landscape slide in a
       1.176-aspect carousel cell letterboxed with 61-93px of
       blank below the painted image — invisible to frame-box
       measurements, which is why earlier scans read 3px. Link/
       article card covers likewise cover: their container ratio
       (1.91) differs from the image's (2.0). */
    /* Frame+multi/cover compound selectors: the article img
       contain rule above outranks a bare .omx-multi-photo img. */
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/media/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/media/"],
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/card_img/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-ratio-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-multi-photo video,
    .omx-media-shell.omx-multi-photo video,
    .omx-media-frame.omx-cover-frame video,
    .omx-media-frame.omx-multi-photo .omx-video-poster,
    .omx-media-shell.omx-multi-photo .omx-video-poster,
    .omx-media-frame.omx-cover-frame .omx-video-poster,
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/amplify_video_thumb/"],
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    .omx-media-frame.omx-multi-photo img[src*="pbs.twimg.com/tweet_video_thumb/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/amplify_video_thumb/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    .omx-media-shell.omx-multi-photo img[src*="pbs.twimg.com/tweet_video_thumb/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/amplify_video_thumb/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/ext_tw_video_thumb/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/tweet_video_thumb/"] {
      object-fit: cover !important;
    }
    .omx-multi-photo [data-testid="tweetPhoto"]:has(video) div[style*="background-image"],
    .omx-cover-frame [data-testid="tweetPhoto"]:has(video) div[style*="background-image"] {
      background-size: cover !important;
    }
    /* Untagged multi spacer guard (phaseBD): if classification
       has not tagged the frame yet (or capChain stopped below
       the spacer), the native padding-bottom spacer still
       reserves full-column height while the slides are capped
       by the img max-height rule — hundreds of px of blank
       below the media inside the post. Cap the spacer box
       itself (border-box so max-height includes the padding).
       Any media spacer: the max-height setting is meant to bound
       media height everywhere; an untagged spacer must not
       reserve more than the cap. */
    :is([role="article"], article[data-testid="tweet"])
      div[style*="padding-bottom"]:not(.omx-media-frame):not(.omx-media-shell):has(
        img[src*="pbs.twimg.com/media/"],
        img[src*="pbs.twimg.com/card_img/"],
        video
      ) {
      max-height: var(--omx-image-max-height, 50vh) !important;
      box-sizing: border-box !important;
    }
    /* Carousel snap: slides are snap-center with a start bleed;
       when the height cap narrows the frame the last slide's
       centre is past max scrollLeft, so arrows/swipe land with
       the previous slide still showing. End padding makes every
       centre reachable; scroll-padding keeps the start bleed. */
    .omx-media-frame.omx-multi-photo div[class*="overflow-x-auto"],
    .omx-media-shell.omx-multi-photo div[class*="overflow-x-auto"] {
      padding-inline-end: 50% !important;
      scroll-padding-inline: 64px !important;
      cursor: grab;
    }
    /* Carousel slides: in the widened column a %-width slide
       grew past the height cap, so cover cropped top/bottom
       heavily; and snap-center landed slides off-centre with
       blank both sides. Cap slide width (aspect then keeps
       height under the cap) and snap to start like native
       paging; end padding above keeps the last slide
       reachable. Dots/count/arrows visibility is in x-tweaks. */
    .omx-media-frame.omx-multi-photo div[class*="overflow-x-auto"] > *,
    .omx-media-shell.omx-multi-photo div[class*="overflow-x-auto"] > * {
      max-width: min(88%, 640px) !important;
      scroll-snap-align: start !important;
    }
    .omx-media-frame.omx-multi-photo img, .omx-media-shell.omx-multi-photo img {
      -webkit-user-drag: none;
      user-select: none;
    }
    /* Article/link cover in a quote card: the wide centre column
       stretched it to the 50vh cap with title pushed below the
       fold. Covers are banners, not photos: cap at 320px and
       cover-fill so no letterbox blank shows inside. */
    .omx-media-frame:has([data-testid="article-cover-image"]),
    .omx-media-frame:has(img[src*="pbs.twimg.com/card_img/"]) {
      max-height: min(var(--omx-image-max-height, 50vh), 320px) !important;
    }
    .omx-media-frame.omx-quote-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/card_img/"],
    .omx-media-frame.omx-cover-frame img[src*="pbs.twimg.com/media/"] {
      object-fit: cover !important;
    }
    /* Search highlight spans must keep their surrounding spaces
       (Windows grid DOM rendered ClaudeOpus): force inline flow
       and pre-wrap on post text in search/detail routes. */
    html[data-omx-route="search"] main .text-body,
    html[data-omx-route="search"] main [data-testid="tweetText"],
    html[data-omx-route="detail"] main .text-body,
    html[data-omx-route="detail"] main [data-testid="tweetText"] {
      white-space: pre-wrap !important;
      word-spacing: normal !important;
      letter-spacing: normal !important;
    }
    html[data-omx-route="search"] main .text-body span,
    html[data-omx-route="search"] main [data-testid="tweetText"] span {
      white-space: pre-wrap !important;
    }
    /* Detail focal long post: never clamp its text (Windows
       detail showed truncation with no show-more). Focal only:
       unclamping every reply made long replies expand with no
       collapse. First list item / first article is the focal
       post in both shells. */
    html[data-omx-route="detail"] main section li:first-child .text-body,
    html[data-omx-route="detail"] main section li:first-child [data-testid="tweetText"],
    html[data-omx-route="detail"] main [role="article"]:first-of-type .text-body,
    html[data-omx-route="detail"] main [role="article"]:first-of-type [data-testid="tweetText"] {
      max-height: none !important;
      overflow: visible !important;
      -webkit-line-clamp: unset !important;
      line-clamp: unset !important;
    }
    /* Viewport jump: browser scroll-anchoring fought X's
       virtual list when media frames resized on classify,
       shifting the viewport; stable gutter stops width jumps
       when the scrollbar appears. */
    html { scrollbar-gutter: stable; }
    main li:has(> [role="article"]),
    [data-testid="cellInnerDiv"] {
      overflow-anchor: none !important;
    }
  `;
    const style = document.createElement("style");
    style.id = LAYOUT_STYLE_ID;
    style.textContent = css;
    appendToDocument(style);
  }
  var READING_STYLE_ID = "omx-reading-style";
  var FONT_STACKS = {
    system: '-apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    pingfang: '"PingFang SC", "Microsoft YaHei", sans-serif',
    yahei: '"Microsoft YaHei", "PingFang SC", sans-serif',
    noto: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
    serif: 'Georgia, "Songti SC", "SimSun", serif'
  };
  function applyReading(reading, layout) {
    if (!document.documentElement) {
      whenDocumentRoot("applyReading", () => applyReading(reading, layout));
      return;
    }
    const old = document.getElementById(READING_STYLE_ID);
    if (old) old.remove();
    if (!getSettings().enabled) return;
    const family = FONT_STACKS[reading.fontFamily] ?? FONT_STACKS.system;
    const follow = reading.contentFollowCenter !== false;
    const fillTimeline = Boolean(layout?.enabled && follow);
    const contentWidthValue = fillTimeline && !layout.hideSidebar ? `var(--omx-center-width, ${reading.contentWidth}px)` : `${reading.contentWidth}px`;
    const textWrapper = 'main div:has(> section:has([role="article"], article[data-testid="tweet"]))';
    const guardedTextWrapper = 'html[data-omx-align] main > div > div > div:has(> div:last-child aside) > div:first-child:not(:last-child) div:has(> section:has([role="article"], article[data-testid="tweet"]))';
    const gridGuardedTextWrapper = 'html[data-omx-align] [data-omx-layout-inner]:has(> aside) > main div:has(> section:has([role="article"], article[data-testid="tweet"]))';
    const typoDecls = [
      reading.fontSize > 0 ? "font-size: var(--omx-reading-font-size) !important;" : "",
      reading.fontSize > 0 || reading.lineHeight !== 1.6 ? "line-height: var(--omx-reading-line-height) !important;" : "",
      reading.fontSize > 0 || reading.fontFamily !== "system" ? "font-family: var(--omx-reading-font-family) !important;" : ""
    ].filter(Boolean).join("\n      ");
    const css = `
    :root {
      ${reading.fontSize > 0 ? `--omx-reading-font-size: ${reading.fontSize}px;` : ""}
      --omx-reading-line-height: ${reading.lineHeight};
      --omx-reading-font-family: ${family};
      --omx-reading-content-width: ${contentWidthValue};
    }
    ${typoDecls ? `[data-testid="tweetText"],
    div[dir="auto"].text-body.font-normal,
    div[dir="auto"][class~="whitespace-pre-wrap"].font-normal {
      ${typoDecls}
    }` : "/* follow X typography */"}
    [data-testid="tweetText"] p { margin-bottom: 0.5em !important; }
    ${fillTimeline ? `${textWrapper},
    ${guardedTextWrapper},
    ${gridGuardedTextWrapper} {
      width: 100% !important;
      max-width: none !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
    }` : `${textWrapper},
    ${guardedTextWrapper},
    ${gridGuardedTextWrapper} {
      max-width: var(--omx-reading-content-width) !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }`}
  `;
    const style = document.createElement("style");
    style.id = READING_STYLE_ID;
    style.textContent = css;
    appendToDocument(style);
  }
  var EYE_CARE_OVERLAY_ID = "omx-eye-care-overlay";
  var EYE_CARE_COLORS = {
    green: "#C7EDCC",
    yellow: "#CFB988",
    dark: "#000000"
  };
  function applyEyeCare() {
    const settings = getSettings();
    const s = settings.eyeCare;
    let el = document.getElementById(EYE_CARE_OVERLAY_ID);
    if (!settings.enabled || !s || !s.enabled) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = EYE_CARE_OVERLAY_ID;
      el.style.cssText = "position:fixed;top:0;left:0;right:0;bottom:0;pointer-events:none;z-index:2147482900;";
    }
    if (el.parentElement !== document.body) {
      if (!document.body) {
        document.addEventListener("DOMContentLoaded", () => applyEyeCare(), { once: true });
        return;
      }
      document.body.appendChild(el);
    }
    const mode = EYE_CARE_COLORS[s.mode] ? s.mode : "green";
    el.style.backgroundColor = EYE_CARE_COLORS[mode];
    el.style.mixBlendMode = mode === "dark" ? "normal" : "multiply";
    el.style.transition = "background-color 0.2s, opacity 0.2s";
    el.style.opacity = String(
      s.opacities && typeof s.opacities[mode] === "number" ? s.opacities[mode] : 0.3
    );
  }
  function startEyeCare() {
    applyEyeCare();
    onSettingsChange(() => applyEyeCare());
  }
  var APPEARANCE_STYLE_ID = "omx-appearance-style";
  var CUSTOM_CSS_ID = "omx-custom-css";
  function applyAppearance(a) {
    if (!document.documentElement) {
      whenDocumentRoot("applyAppearance", () => applyAppearance(a));
      return;
    }
    const old = document.getElementById(APPEARANCE_STYLE_ID);
    if (old) old.remove();
    if (!getSettings().enabled) {
      document.getElementById(CUSTOM_CSS_ID)?.remove();
      return;
    }
    const css = `
    :root { --omx-ui-accent: ${a.accent}; }
    [data-testid="tweetPhoto"] img,
    [data-testid="tweetPhoto"] video,
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/media/"],
    .omx-media-frame video { border-radius: ${a.radius}px !important; }
    ${a.density === "compact" ? '[data-testid="cellInnerDiv"] article, [role="article"] > article { padding-top: 8px !important; padding-bottom: 8px !important; }' : ""}
    ${a.borders ? "" : '[data-testid="cellInnerDiv"], [role="article"], [role="article"] > article { border-bottom: 0 !important; }'}
    [data-testid="Tweet-User-Avatar"] img,
    [data-testid="UserAvatar-Container"] img,
    :is([role="article"], article[data-testid="tweet"]) img[src*="pbs.twimg.com/profile_images/"] { border-radius: ${a.avatar === "rounded" ? "12px" : "50%"} !important; }
    /* Accent links only: tabs (unselected went accent-blue),
       profile join/count links (following/followers went blue)
       and header/nav links keep native colour. */
    [data-testid="primaryColumn"] a[href]:not([role="link"]):not([role="tab"]):not(:has(time)):not([href$="/following"]):not([href$="/followers"]):not([href$="/verified_followers"]),
    main a[href]:not([role="link"]):not([role="tab"]):not(:has(time)):not([href$="/following"]):not([href$="/followers"]):not([href$="/verified_followers"]) { color: var(--omx-ui-accent); }
    main header a[href], main nav a[href] { color: inherit !important; }
    [data-testid="primaryColumn"] [role="tab"][aria-selected="true"],
    main [role="tab"][aria-selected="true"] { color: var(--omx-ui-accent) !important; }
  `;
    const style = document.createElement("style");
    style.id = APPEARANCE_STYLE_ID;
    style.textContent = css;
    appendToDocument(style);
    const custom = document.getElementById(CUSTOM_CSS_ID);
    if (custom) custom.remove();
    if (a.customCss.trim()) {
      const s = document.createElement("style");
      s.id = CUSTOM_CSS_ID;
      s.textContent = a.customCss;
      appendToDocument(s);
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
  function debounce(fn, wait, maxWait = wait * 4) {
    let timer = null;
    let firstCallAt = 0;
    let lastArgs = null;
    const fire = () => {
      timer = null;
      firstCallAt = 0;
      if (lastArgs) {
        const args = lastArgs;
        lastArgs = null;
        fn(...args);
      }
    };
    return ((...args) => {
      lastArgs = args;
      const now = Date.now();
      if (!firstCallAt) firstCallAt = now;
      if (timer) clearTimeout(timer);
      const delay = Math.max(0, Math.min(wait, firstCallAt + maxWait - now));
      timer = setTimeout(fire, delay);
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
  function formatDateTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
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
    if (max < min) return min;
    return Math.min(max, Math.max(min, value));
  }
  function withMediaName(src, name) {
    try {
      const url = new URL(src, location.href);
      url.searchParams.set("name", name);
      return url.href;
    } catch {
      return src;
    }
  }
  var TYPING_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]';
  function isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target instanceof HTMLElement && target.isContentEditable) return true;
    return target.closest(TYPING_SELECTOR) !== null;
  }
  var NATIVE_INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input",
    "textarea",
    "select",
    "label",
    "summary",
    '[contenteditable]:not([contenteditable="false"])',
    '[role="link"]',
    '[role="button"]',
    '[role="radio"]',
    '[role="checkbox"]',
    '[role="switch"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]',
    '[role="option"]',
    '[role="slider"]',
    '[role="spinbutton"]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="searchbox"]',
    '[role="listbox"]',
    '[role="treeitem"]',
    "[data-omx-skip-capture]"
  ].join(", ");
  var BODY_TEXT_SELECTOR = '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal, div[dir="auto"][class~="whitespace-pre-wrap"].font-normal';
  var NATIVE_REGION_SEED_SELECTOR = 'video, [role="slider"], img[src*="pbs.twimg.com/card_img/"]';
  var ARTICLE_CARD_MARKER_SELECTOR = [
    '[data-testid="article-cover-image"]',
    'a[href*="/i/article/"]',
    '[role="img"][aria-label="文章"]',
    '[role="img"][aria-label="Article"]',
    '[role="img"][aria-label="記事"]',
    '[role="img"][aria-label="기사"]',
    '[aria-label="文章封面图片"]',
    '[aria-label="Article cover image"]'
  ].join(", ");
  function isNativeInteractiveClick(target, article) {
    const withinPost = (el) => el !== null && el !== article && (!article || article.contains(el));
    if (withinPost(target.closest(NATIVE_INTERACTIVE_SELECTOR))) return true;
    if (article) {
      for (const marker of article.querySelectorAll(ARTICLE_CARD_MARKER_SELECTOR)) {
        if (marker === article) continue;
        let region = marker;
        for (let parent = region.parentElement; parent && parent !== article; parent = parent.parentElement) {
          if (parent.querySelector(".x-engagement-button") || parent.querySelector('a[href*="/status/"] time')) {
            break;
          }
          region = parent;
        }
        if (region.contains(target)) return true;
      }
      const tagged = target.closest('[data-testid*="article" i]');
      if (withinPost(tagged) && !tagged.querySelector(".x-engagement-button") && !tagged.querySelector('a[href*="/status/"] time')) {
        return true;
      }
    }
    const ownBodyText = target.closest(BODY_TEXT_SELECTOR);
    for (let el = target; el && el !== article; el = el.parentElement) {
      if (el.querySelector(".x-engagement-button")) break;
      const bodyTexts = el.querySelectorAll(BODY_TEXT_SELECTOR);
      const foreignBodyText = Array.from(bodyTexts).some(
        (text) => text !== ownBodyText && !text.contains(target)
      );
      if (foreignBodyText) break;
      if (el !== ownBodyText && el.querySelector(NATIVE_REGION_SEED_SELECTOR)) {
        if (!ownBodyText || !el.contains(ownBodyText)) {
          return true;
        }
        if (ownBodyText && el.contains(ownBodyText)) {
          const isCard = el.querySelector('img[src*="pbs.twimg.com/card_img/"]') || el.querySelector(ARTICLE_CARD_MARKER_SELECTOR);
          const firstBodyText = article?.querySelector(BODY_TEXT_SELECTOR);
          if (isCard && !el.querySelector('a[href*="/status/"] time') && (!article || ownBodyText !== firstBodyText)) {
            return true;
          }
          break;
        }
      }
    }
    return false;
  }
  var NATIVE_OVERLAY_SELECTOR = '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"]';
  function isLayerVisible(el) {
    if (el.hidden) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  }
  function hasVisibleNativeOverlay() {
    for (const el of document.querySelectorAll(NATIVE_OVERLAY_SELECTOR)) {
      if (el.closest("#omx-root, .omx-tweet-popup, .omx-lightbox")) continue;
      if (isLayerVisible(el)) return true;
    }
    return false;
  }
  function isComposeContext(target) {
    if (target.closest('[data-testid^="tweetTextarea"]')) return true;
    if (target.closest('[role="article"], article[data-testid="tweet"]')) {
      return false;
    }
    let el = target;
    for (let depth = 0; el && depth < 8; depth++, el = el.parentElement) {
      const tag = el.tagName;
      if (tag === "MAIN" || tag === "BODY" || tag === "HTML") return false;
      if (el.querySelector('[data-testid^="tweetTextarea"]') && !el.querySelector('[role="article"], article[data-testid="tweet"]')) {
        return true;
      }
    }
    return false;
  }
  function isHotkeyBlockedContext(target) {
    if (isTypingTarget(target)) return true;
    if (target instanceof Element) {
      if (target.closest("#omx-root, .omx-tweet-popup, .omx-lightbox")) {
        return true;
      }
      if (isComposeContext(target)) return true;
    }
    if (document.querySelector(".omx-tweet-popup:not([hidden]), .omx-lightbox:not([hidden])")) {
      return true;
    }
    const panel2 = document.querySelector(".omx-panel");
    if (panel2 && isLayerVisible(panel2)) return true;
    return hasVisibleNativeOverlay();
  }
  function createBrowseHotkeyGuard() {
    let gPrefixAt = 0;
    return {
      actionFor(event) {
        const now = Date.now();
        const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
        const key = event.key;
        if (!modified && !event.repeat && key.length === 1) {
          if (key === "g" && !isHotkeyBlockedContext(event.target)) {
            gPrefixAt = now;
            return null;
          }
          const inGSequence = gPrefixAt !== 0 && now - gPrefixAt <= 1e3;
          gPrefixAt = 0;
          if (inGSequence) return null;
        } else {
          gPrefixAt = 0;
        }
        if (modified || event.repeat || event.isComposing) return null;
        if (key !== "d" && key !== "s") return null;
        if (isHotkeyBlockedContext(event.target)) return null;
        return key === "d" ? "download" : "screenshot";
      }
    };
  }
  function normalizeWheelDelta(delta, deltaMode) {
    if (deltaMode === 1) return delta * 32;
    if (deltaMode === 2) return delta * 400;
    return delta;
  }
  var WheelGesturePager = class {
    constructor(threshold = 48, gapMs = 180, minLockMs = 240, reverseThreshold = 30) {
      this.threshold = threshold;
      this.gapMs = gapMs;
      this.minLockMs = minLockMs;
      this.reverseThreshold = reverseThreshold;
      this.acc = 0;
      this.reverseAcc = 0;
      this.lockedDir = 0;
      this.lastAt = 0;
      this.pagedAt = 0;
    }
    reset() {
      this.acc = 0;
      this.reverseAcc = 0;
      this.lockedDir = 0;
      this.lastAt = 0;
      this.pagedAt = 0;
    }
    /** Any wheel event (even sub-threshold / off-axis tail noise)
     *  proves the gesture is still alive: refresh the gap clock
     *  without accumulating. */
    touch(now = Date.now()) {
      if (this.lockedDir !== 0 && now - this.pagedAt <= 1500) this.lastAt = now;
    }
    /** Feed one horizontal delta (px); returns page direction or 0.
     *  `discrete` marks a deltaMode line/page event (mouse notch). */
    feed(deltaPx, now = Date.now(), discrete = false) {
      if (!deltaPx) return 0;
      const gapSinceLast = now - this.lastAt;
      const isNotch = discrete || Math.abs(deltaPx) >= 80 && Math.abs(deltaPx) <= 200 && gapSinceLast >= 50;
      if (now - this.lastAt > this.gapMs && (this.lockedDir === 0 || now - this.pagedAt > this.minLockMs)) {
        this.acc = 0;
        this.reverseAcc = 0;
        this.lockedDir = 0;
      }
      this.lastAt = now;
      if (this.lockedDir !== 0) {
        if (Math.sign(deltaPx) !== this.lockedDir) {
          this.reverseAcc += deltaPx;
          if (Math.abs(this.reverseAcc) >= this.reverseThreshold) {
            const dir = Math.sign(this.reverseAcc);
            this.lockedDir = dir;
            this.pagedAt = now;
            this.reverseAcc = 0;
            this.acc = 0;
            return dir;
          }
        } else {
          this.reverseAcc = 0;
          if (isNotch) {
            this.pagedAt = now;
            this.acc = 0;
            return this.lockedDir;
          }
        }
        return 0;
      }
      if (this.acc !== 0 && Math.sign(deltaPx) !== Math.sign(this.acc)) {
        this.acc = 0;
      }
      this.acc += deltaPx;
      if (Math.abs(this.acc) >= this.threshold) {
        const dir = Math.sign(this.acc);
        this.lockedDir = dir;
        this.pagedAt = now;
        this.acc = 0;
        this.reverseAcc = 0;
        return dir;
      }
      return 0;
    }
  };
  function textSignal(text) {
    let hash = 2166136261;
    for (let i2 = 0; i2 < text.length; i2++) {
      hash ^= text.charCodeAt(i2);
      hash = Math.imul(hash, 16777619);
    }
    return `${text.length}:${(hash >>> 0).toString(36)}`;
  }
  var SHAPE_CLASS_RE = /^(?:[a-z-]+:)?(?:aspect-.+|overflow.*|w-.+|h-.+|max-w-.+|max-h-.+|min-w-.+|min-h-.+|basis-.+|grow.*|shrink.*|flex.*|grid.*|col-.+|row-.+|order-.+|absolute|relative|fixed|sticky|static|inset-.+|top-.+|left-.+|right-.+|bottom-.+|block|inline.*|hidden|object-.+|snap-.+)$/;
  function shapeClassChanged(oldValue, newValue) {
    const before = new Set((oldValue || "").split(/\s+/).filter(Boolean));
    const after = new Set((newValue || "").split(/\s+/).filter(Boolean));
    for (const token of before) {
      if (!after.has(token) && !token.startsWith("omx-") && SHAPE_CLASS_RE.test(token)) {
        return true;
      }
    }
    for (const token of after) {
      if (!before.has(token) && !token.startsWith("omx-") && SHAPE_CLASS_RE.test(token)) {
        return true;
      }
    }
    return false;
  }

  // src/core/i18n.ts
  var ZH = {
    "app.name": "Oh My X",
    "tab.posts": "记录",
    "tab.settings": "设置",
    "tab.customJs": "自定义 JS",
    "tab.about": "关于",
    "badge.open": "打开 Oh My X 面板",
    "badge.close": "关闭面板",
    "posts.empty": "还没有记录。浏览时间线后，帖子会自动出现在这里。",
    "posts.emptyTitle": "暂无记录",
    "action.more": "更多操作",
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
    "posts.delete": "删除这条记录",
    "posts.deleted": "已删除",
    "posts.loadMore": "加载更多（还有 {n} 条）",
    "posts.showing": "共 {n} 条 · 已显示 {m} 条",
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
    "health.warningText": "帖子正文提取失效：过滤、弹窗、复制可能不工作（X 可能改版）。",
    "health.warningHook": "网络钩子未生效：仅 DOM 过滤在工作，网络层过滤与帖子抓取不可用。",
    "filter.hiddenBar": "已隐藏 · {label}，点击查看",
    "filter.hiddenBarCollapse": "已展开 · {label}，点击收起",
    "filter.hiddenBarMerged": "已隐藏 {n} 条 · {label}，点击查看",
    "filter.hiddenBarMergeBack": "收起合并（{n} 条）",
    "filter.reason.mixed": "广告/黄推过滤",
    "filter.reason.ad": "广告过滤",
    "filter.reason.adultSpam": "黄推过滤",
    "filter.reason.customWord": "屏蔽词",
    "filter.reason.retweet": "转推过滤",
    "filter.reason.quote": "引用过滤",
    "filter.reason.grok": "Grok 过滤",
    "filter.reason.lowEngagement": "低互动过滤",
    "filter.reason.other": "过滤",
    "settings.popup.autoExpand": "弹窗前自动展开「显示更多」",
    "settings.hook.label": "网络钩子",
    "settings.hook.ok": "已生效（已抓取 {n} 个响应）",
    "settings.hook.pending": "检测中…",
    "settings.hook.failed": "未生效（仅 DOM 过滤）",
    "settings.section.filter": "过滤净化",
    "settings.section.download": "媒体下载",
    "settings.section.popup": "帖子弹窗",
    "settings.popup.enabled": "点击帖子弹窗显示详情",
    "settings.popup.title": "推文详情",
    "settings.popup.openOriginal": "在 X 打开详情",
    "settings.popup.close": "关闭",
    "settings.popup.comments": "评论",
    "settings.popup.commentsLoading": "正在加载评论…",
    "settings.popup.commentsError": "评论加载失败，请在 X 打开查看",
    "settings.popup.commentsEmpty": "暂无评论",
    "settings.popup.commentsLoadMore": "加载更多评论",
    "settings.popup.commentsRetry": "重试",
    "settings.popup.commentsCountReplies": "回复",
    "settings.popup.commentsCountRetweets": "转推",
    "settings.popup.commentsCountLikes": "喜欢",
    "settings.popup.translatedFrom": "翻译自 {lang}",
    "settings.popup.showOriginal": "显示原文",
    "settings.popup.showTranslation": "显示翻译",
    "settings.section.screenshot": "帖子截图",
    "settings.section.posts": "本地记录",
    "settings.section.layout": "布局调节",
    "settings.section.customJs": "自定义 JS",
    "settings.customJs.enabled": "启用自定义 JS",
    "settings.customJs.url": "远程 JS 地址（每次加载时拉取执行）",
    "settings.customJs.code": "自定义 JS 代码（每次加载时执行）",
    "settings.customJs.run": "立即运行",
    "settings.customJs.hint": "在脚本自身初始化后执行，可操作页面 DOM；window.__omx 为只读句柄：version、getSettings()（副本，自定义 JS 代码/地址已脱敏）、applyLayout()、applyReading()，没有写入设置的方法。代码在页面环境里运行（可用 omx、document、window，没有 GM_* 接口）。远程地址只支持已授权的 raw.githubusercontent.com，不要运行不信任的代码。",
    "settings.customJs.failed": "自定义 JS 执行失败",
    "settings.customJs.urlFailed": "自定义 JS 地址拉取失败",
    "settings.customJs.ran": "自定义 JS 已运行",
    "settings.section.eyeCare": "护眼滤镜",
    "settings.eyeCare.enabled": "启用护眼滤镜",
    "settings.eyeCare.mode": "滤镜颜色",
    "settings.eyeCare.mode.green": "绿色",
    "settings.eyeCare.mode.yellow": "暖黄",
    "settings.eyeCare.mode.dark": "暗黑",
    "settings.eyeCare.opacity": "滤镜浓度",
    "settings.eyeCare.hint": "全屏叠加一层淡色，缓解长时间阅读的疲劳；绿色和暖黄用正片叠底，暗色内容和视频不受影响。配色来自“绿黄黑护眼模式”。",
    "settings.enabled": "启用脚本",
    "settings.theme": "主题",
    "settings.theme.auto": "跟随 X",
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
    "settings.filter.minEngagement": "隐藏低互动推文",
    "settings.mode.show": "显示",
    "settings.mode.hide": "隐藏",
    "settings.mode.dim": "弱化",
    "settings.mode.off": "关闭",
    "settings.filter.forYou": "隐藏「为你」时间线（默认「正在关注」+ 最新）",
    "settings.filter.grok": "隐藏 Grok 推文",
    "settings.filter.suggested": "隐藏推荐内容",
    "settings.download.enabled": "启用下载按钮",
    "settings.download.images": "图片",
    "settings.download.videos": "视频",
    "settings.download.gifs": "GIF",
    "settings.download.zip": "打包 ZIP",
    "settings.download.longPress": "长按选择媒体",
    "settings.download.lightbox": "图片灯箱（缩放/拖拽/旋转）",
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
    "settings.layout.imageMaxHeight": "图片最大高度",
    "settings.layout.hideSidebar": "隐藏右侧栏",
    "settings.layout.hideLeft": "隐藏左侧栏",
    "settings.layout.fullWidth": "正文铺满全宽",
    "settings.layout.centerFill": "中间栏自适应宽度",
    "settings.layout.editor": "拖动分割线调整占比（吸附 1%，方向键 ±1%，双击恢复默认），或直接点数字输入",
    "settings.reading.contentFollow": "正文宽度跟随中栏",
    "settings.layout.resetLayout": "恢复默认比例 16% / 68% / 16%",
    "settings.layout.divider.reset": "双击恢复默认比例",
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
    "action.removedReadLater": "已移除稍后读",
    "action.copiedText": "已复制文本",
    "action.copiedLink": "已复制链接",
    "action.close": "关闭",
    "action.copyText": "复制文本",
    "action.copyLink": "复制链接",
    "action.backTop": "回到顶部",
    "action.downloading": "正在下载 {n} 个媒体…",
    "action.downloadDone": "已下载 {n} 个媒体",
    "action.downloadingGeneric": "正在下载媒体…",
    "action.downloadFailed": "下载失败 {n} 个",
    "action.done": "完成",
    "action.failed": "失败",
    "action.noMedia": "这条帖子没有可下载的媒体",
    "action.capturing": "正在生成截图…",
    "action.captureFailed": "截图失败",
    "about.version": "版本",
    "about.note": "数据保存在本地，不上传任何服务器。",
    "about.checkUpdate": "检查更新",
    "settings.layout.undo": "撤销修改",
    "toast.filtered": "已过滤 {n} 条内容",
    "toast.saved": "已保存",
    "toast.failed": "操作失败"
  };
  var EN = {
    "app.name": "Oh My X",
    "tab.posts": "Posts",
    "tab.settings": "Settings",
    "tab.customJs": "Custom JS",
    "tab.about": "About",
    "badge.open": "Open Oh My X panel",
    "badge.close": "Close panel",
    "posts.empty": "Nothing captured yet. Posts you scroll past will show up here.",
    "posts.emptyTitle": "No records yet",
    "action.more": "More actions",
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
    "posts.delete": "Delete this record",
    "posts.deleted": "Deleted",
    "posts.loadMore": "Load more ({n} remaining)",
    "posts.showing": "{n} records · showing {m}",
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
    "health.warningText": "Post text extraction is broken: filtering, popup and copy may not work (X may have changed).",
    "health.warningHook": "Network hook inactive: DOM-only filtering; network filtering and harvesting unavailable.",
    "filter.hiddenBar": "Hidden · {label}, click to view",
    "filter.hiddenBarCollapse": "Expanded · {label}, click to hide",
    "filter.hiddenBarMerged": "{n} hidden · {label}, click to view",
    "filter.hiddenBarMergeBack": "Merge back ({n})",
    "filter.reason.mixed": "ad/adult-spam filter",
    "filter.reason.ad": "ad filter",
    "filter.reason.adultSpam": "adult-spam filter",
    "filter.reason.customWord": "blocked word",
    "filter.reason.retweet": "retweet filter",
    "filter.reason.quote": "quote filter",
    "filter.reason.grok": "Grok filter",
    "filter.reason.lowEngagement": "low-engagement filter",
    "filter.reason.other": "filter",
    "settings.popup.autoExpand": 'Auto-expand "Show more" before popup',
    "settings.hook.label": "Network hook",
    "settings.hook.ok": "Active ({n} responses captured)",
    "settings.hook.pending": "Checking…",
    "settings.hook.failed": "Inactive (DOM filtering only)",
    "settings.section.filter": "Filtering",
    "settings.section.download": "Downloads",
    "settings.section.popup": "Tweet popup",
    "settings.popup.enabled": "Open tweets in a popup on click",
    "settings.popup.title": "Tweet",
    "settings.popup.openOriginal": "Open in X",
    "settings.popup.close": "Close",
    "settings.popup.comments": "Replies",
    "settings.popup.commentsLoading": "Loading replies…",
    "settings.popup.commentsError": "Replies failed to load — open in X",
    "settings.popup.commentsEmpty": "No replies yet",
    "settings.popup.commentsLoadMore": "Load more replies",
    "settings.popup.commentsRetry": "Retry",
    "settings.popup.commentsCountReplies": "Replies",
    "settings.popup.commentsCountRetweets": "Reposts",
    "settings.popup.commentsCountLikes": "Likes",
    "settings.popup.translatedFrom": "Translated from {lang}",
    "settings.popup.showOriginal": "Show original",
    "settings.popup.showTranslation": "Show translation",
    "settings.section.screenshot": "Screenshots",
    "settings.section.posts": "Local records",
    "settings.section.layout": "Layout",
    "settings.section.customJs": "Custom JS",
    "settings.customJs.enabled": "Enable custom JS",
    "settings.customJs.url": "Remote JS URL (fetched and run on every load)",
    "settings.customJs.code": "Custom JS code (runs on every load)",
    "settings.customJs.run": "Run now",
    "settings.customJs.hint": "Runs after the script's own setup and can touch the page DOM; window.__omx is a read-only handle: version, getSettings() (a copy with the custom-JS code/URL redacted), applyLayout() and applyReading() — no methods that write settings. Code runs in the page context (omx, document, window; no GM_* APIs). Remote URLs must be on raw.githubusercontent.com (already allowed); never run code you don't trust.",
    "settings.customJs.failed": "Custom JS failed",
    "settings.customJs.urlFailed": "Failed to fetch custom JS URL",
    "settings.customJs.ran": "Custom JS ran",
    "settings.section.eyeCare": "Eye-care filter",
    "settings.eyeCare.enabled": "Enable eye-care filter",
    "settings.eyeCare.mode": "Filter color",
    "settings.eyeCare.mode.green": "Green",
    "settings.eyeCare.mode.yellow": "Warm yellow",
    "settings.eyeCare.mode.dark": "Dark",
    "settings.eyeCare.opacity": "Filter strength",
    "settings.eyeCare.hint": "Tints the whole page with a soft overlay for long reading sessions; green and warm yellow use multiply so dark content and video keep their depth. Colors from the “Green Yellow Black eye protection” script.",
    "settings.enabled": "Enable script",
    "settings.theme": "Theme",
    "settings.theme.auto": "Follow X",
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
    "settings.filter.minEngagement": "Hide low-engagement posts",
    "settings.mode.show": "Show",
    "settings.mode.hide": "Hide",
    "settings.mode.dim": "Dim",
    "settings.mode.off": "Off",
    "settings.filter.forYou": "Hide the For you timeline (default to Following)",
    "settings.filter.grok": "Hide Grok tweets",
    "settings.filter.suggested": "Hide suggested content",
    "settings.download.enabled": "Enable download button",
    "settings.download.images": "Images",
    "settings.download.videos": "Videos",
    "settings.download.gifs": "GIFs",
    "settings.download.zip": "Pack as ZIP",
    "settings.download.longPress": "Long-press to select media",
    "settings.download.lightbox": "Image lightbox (zoom/drag/rotate)",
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
    "settings.layout.imageMaxHeight": "Max image height",
    "settings.layout.hideSidebar": "Hide right sidebar",
    "settings.layout.hideLeft": "Hide left sidebar",
    "settings.layout.fullWidth": "Full-width text",
    "settings.layout.centerFill": "Center column fills available width",
    "settings.layout.editor": "Drag the dividers to set column ratios (snaps to 1%, arrow keys ±1%, double-click to reset), or click a number to type it",
    "settings.reading.contentFollow": "Content width follows center column",
    "settings.layout.resetLayout": "Reset to default 16% / 68% / 16%",
    "settings.layout.divider.reset": "Double-click to reset to the default ratio",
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
    "action.removedReadLater": "Removed from read later",
    "action.copiedText": "Text copied",
    "action.copiedLink": "Link copied",
    "action.close": "Close",
    "action.copyText": "Copy text",
    "action.copyLink": "Copy link",
    "action.backTop": "Back to top",
    "action.downloading": "Downloading {n} media…",
    "action.downloadDone": "Downloaded {n} media",
    "action.downloadingGeneric": "Downloading media…",
    "action.downloadFailed": "Failed to download {n} media",
    "action.done": "Done",
    "action.failed": "Failed",
    "action.noMedia": "No downloadable media in this post",
    "action.capturing": "Rendering screenshot…",
    "action.captureFailed": "Screenshot failed",
    "about.version": "Version",
    "about.note": "All data stays local. Nothing is uploaded.",
    "about.checkUpdate": "Check for updates",
    "settings.layout.undo": "Undo changes",
    "toast.filtered": "Filtered {n} items",
    "toast.saved": "Saved",
    "toast.failed": "Operation failed"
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

  // src/core/dom.ts
  var ARTICLE_SELECTOR = 'article[data-testid="tweet"], [role="article"]';
  var POST_TEXT_SELECTOR = '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal, div[dir="auto"][class~="whitespace-pre-wrap"].font-normal';
  var TRANSLATION_CHROME_RE = /^(显示原文|顯示原文|Show original|显示翻译|顯示翻譯|Show translation|翻译自|翻譯自|Translated from)/;
  var COMMUNITY_NOTE_RE = /community notes?|社群附注|社区笔记|社區筆記|コミュニティノート|커뮤니티 노트|readers added context|读者添加|讀者添加/i;
  var PLAYER_TESTID_SELECTOR = '[data-testid="videoComponent"], [data-testid="videoPlayer"], [data-testid="tweetPhoto"], [data-testid="placementTracking"]';
  var PLAYER_CHROME_TEXT_RE = /^(?:\d{1,2}:\d{2}(?::\d{2})?(?:\s*\/\s*\d{1,2}:\d{2}(?::\d{2})?)?|\d+\s*\/\s*\d+|\d+(?:\.\d+)?\s*(?:x|×|p|fps|%)|auto|hd|sd|cc|alt|gif|live|直播|字幕|画质|畫質|倍速|速度|设置|設定|settings|quality|speed|captions?|subtitles?|mute|unmute|静音|取消静音|全屏|全螢幕|fullscreen|画中画|畫中畫|picture.in.picture|播放|暂停|暫停|play|pause|watch|观看|觀看|敏感内容|敏感內容|sensitive content|显示|顯示|show)$/i;
  function hasContentTextOutsidePlayer(root2) {
    const doc = root2.ownerDocument || document;
    const showText = doc.defaultView?.NodeFilter?.SHOW_TEXT ?? 4;
    const walker = doc.createTreeWalker(root2, showText);
    let node;
    while (node = walker.nextNode()) {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || !/[\p{L}\p{N}]/u.test(text)) continue;
      if (PLAYER_CHROME_TEXT_RE.test(text)) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      if (parent.closest(POST_TEXT_SELECTOR)) return true;
      if (parent.closest(PLAYER_TESTID_SELECTOR)) continue;
      let inMediaBranch = false;
      for (let el = parent; el && root2.contains(el); el = el.parentElement) {
        if (el.querySelector("video") && !el.querySelector(POST_TEXT_SELECTOR) && !el.querySelector(".x-engagement-button") && !el.querySelector('a[href*="/status/"] time')) {
          const cls = el.classList;
          let shellShape = cls.contains("overflow-hidden") || [...cls].some((c) => c.startsWith("aspect-")) || cls.contains("relative") && cls.contains("w-full");
          if (!shellShape) {
            try {
              const cs = getComputedStyle(el);
              shellShape = cs.overflow === "hidden" || cs.overflowX === "hidden" || !!cs.aspectRatio && cs.aspectRatio !== "auto";
            } catch {
            }
          }
          if (shellShape) {
            inMediaBranch = true;
            break;
          }
        }
        if (el === root2) break;
      }
      if (inMediaBranch) continue;
      if (parent.closest(
        'button, [role="button"], [role="slider"], [role="menu"], [role="menuitem"], [role="tab"], [role="switch"], [role="radio"], [role="option"], select, input, textarea'
      )) {
        continue;
      }
      let excluded = false;
      for (let el = parent; el && root2.contains(el); el = el.parentElement) {
        if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || el.classList.contains("sr-only") || el.classList.contains("visually-hidden")) {
          excluded = true;
          break;
        }
        if (el !== root2) {
          const cls = el.classList;
          if (cls.contains("absolute") || cls.contains("fixed")) {
            excluded = true;
            break;
          }
          try {
            const cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || cs.position === "absolute" || cs.position === "fixed") {
              excluded = true;
              break;
            }
          } catch {
          }
        }
        if (el === root2) break;
      }
      if (!excluded) return true;
    }
    return false;
  }
  function postElements(root2 = document) {
    const all = Array.from(root2.querySelectorAll(ARTICLE_SELECTOR));
    if (all.length < 2) return all;
    const set = new Set(all);
    return all.filter((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (set.has(p)) return false;
      }
      return true;
    });
  }
  function isQuoteCard(article, card) {
    if (card === article || !article.contains(card)) return false;
    if (card.querySelector(".x-engagement-button")) return false;
    const head = contentRootOf(article).firstElementChild;
    if (head && head !== card && card.contains(head)) return false;
    const outerText = Array.from(
      article.querySelectorAll(POST_TEXT_SELECTOR)
    ).find((el) => {
      if (card.contains(el)) return false;
      const owner = el.closest(ARTICLE_SELECTOR);
      if (owner && owner !== article && article.contains(owner)) return false;
      const link = el.closest('[role="link"]');
      if (link && article.contains(link)) return false;
      return true;
    });
    const statusIdIn = (href) => href.match(/\/status\/(\d+)(?:\/|$|[?#])/)?.[1] ?? "";
    const cardStatusIds = [
      ...card.matches('a[href*="/status/"]') ? [card] : [],
      ...Array.from(
        card.querySelectorAll('a[href*="/status/"]')
      )
    ].map((a) => statusIdIn(a.getAttribute("href") || a.href)).filter(Boolean);
    let ownId = "";
    let ownScore = 2;
    for (const a of article.querySelectorAll(
      'a[href*="/status/"]'
    )) {
      if (card.contains(a)) continue;
      const href = a.getAttribute("href") || a.href;
      const id = statusIdIn(href);
      if (!id || /\/analytics(?:\/|$|[?#])/.test(href)) continue;
      let score = 0;
      if (head && head.contains(a)) score += 2;
      if (a.querySelector("time")) score += 2;
      if (/\/status\/\d+\/?(?:[?#]|$)/.test(href)) score += 1;
      if (/\/status\/\d+\/(?:photo|video)(?:\/|$)/.test(href)) score -= 3;
      if (a.closest('[role="link"]')) score -= 2;
      if (score > ownScore) {
        ownScore = score;
        ownId = id;
      }
    }
    if (ownId && cardStatusIds.length > 0 && cardStatusIds.every((id) => id === ownId)) {
      return false;
    }
    const cardAnchors = [
      ...card.matches("a[href]") ? [card] : [],
      ...Array.from(card.querySelectorAll("a[href]"))
    ];
    const hrefPathOf = (a) => (a.getAttribute("href") || "").replace(
      /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)(?=\/|$)/i,
      ""
    );
    const RESERVED_PATHS = /* @__PURE__ */ new Set([
      "i",
      "home",
      "explore",
      "search",
      "notifications",
      "messages",
      "settings",
      "compose",
      "bookmarks",
      "lists",
      "communities",
      "jobs",
      "premium",
      "verified",
      "login",
      "signup",
      "intent",
      "share",
      "hashtag",
      "following",
      "followers"
    ]);
    const profileHandleOf = (a) => {
      const handle = hrefPathOf(a).match(/^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/)?.[1] ?? "";
      return RESERVED_PATHS.has(handle.toLowerCase()) ? "" : handle;
    };
    let ownHandle = "";
    if (head) {
      for (const a of head.querySelectorAll("a[href]")) {
        if (card.contains(a)) continue;
        ownHandle = profileHandleOf(a) || hrefPathOf(a).match(/^\/([A-Za-z0-9_]{1,15})\/status\//)?.[1] || "";
        if (ownHandle) break;
      }
    }
    const hasProfileChrome = cardAnchors.some((a) => {
      const handle = profileHandleOf(a);
      if (!handle) return false;
      if (ownHandle && handle.toLowerCase() === ownHandle.toLowerCase()) {
        return false;
      }
      const text = a.closest(POST_TEXT_SELECTOR);
      return !(text && card.contains(text));
    });
    const hasNestedArticle = !!card.querySelector(ARTICLE_SELECTOR);
    const hasUserName = !!card.querySelector('[data-testid="User-Name"]');
    const hasAvatar = !!card.querySelector('img[src*="profile_images/"]');
    const hasTime = !!card.querySelector("time");
    const hasDifferentStatusId = !!ownId && cardStatusIds.some((id) => id !== ownId);
    const hasQuoteChrome = hasNestedArticle || hasUserName || hasAvatar || hasTime || hasDifferentStatusId || hasProfileChrome;
    const hasDefinitiveQuoteChrome = hasNestedArticle || hasUserName || hasDifferentStatusId || hasProfileChrome && hasTime && cardStatusIds.length > 0;
    const isCardLinkAnchor = (a) => {
      const href = a.getAttribute("href") || "";
      if (/^\/i\/article\//.test(hrefPathOf(a))) return true;
      return /^https?:\/\//i.test(href) && !/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)(?:\/|$)/i.test(href);
    };
    const hasCardCover = !!card.querySelector(
      'img[src*="card_img/"], [data-testid="article-cover-image"]'
    );
    const hasMedia = !!card.querySelector("img, video");
    const hasCardLevelLink = cardAnchors.some((a) => {
      if (!isCardLinkAnchor(a)) return false;
      const text = a.closest(POST_TEXT_SELECTOR);
      return !(text && card.contains(text));
    });
    if (!hasDefinitiveQuoteChrome && hasCardLevelLink && (hasCardCover || hasMedia || card.querySelector(POST_TEXT_SELECTOR))) {
      return false;
    }
    if (!hasQuoteChrome && (hasCardCover || cardAnchors.some(isCardLinkAnchor))) {
      return false;
    }
    if (card.querySelector(POST_TEXT_SELECTOR)) {
      if (outerText) return true;
      return hasQuoteChrome;
    }
    if (card.querySelector('a[href*="/status/"] time')) {
      let residual = card.textContent || "";
      for (const time of card.querySelectorAll("time")) {
        residual = residual.replace(time.textContent || "", " ");
      }
      residual = residual.replace(/[\s\u00b7\u2022|/\\\-\u2013\u2014]+/g, "");
      const hasAuthorChrome = hasUserName || hasAvatar || hasProfileChrome;
      if (residual || hasMedia || hasAuthorChrome) return true;
      return false;
    }
    return hasMedia && hasQuoteChrome;
  }
  function legacyQuotedRegionOf(article) {
    const texts = article.querySelectorAll(POST_TEXT_SELECTOR);
    if (texts.length < 2) return null;
    const mainText = texts[0];
    const quotedText = texts[1];
    for (const el of article.querySelectorAll("span, div, button, a")) {
      if (el.children.length !== 0) continue;
      if (TRANSLATION_CHROME_RE.test((el.textContent || "").trim())) {
        return null;
      }
    }
    const containsActionBar2 = (node) => !!node.querySelector(
      '.x-engagement-button, [data-testid="reply"], [data-testid="like"], [data-testid="retweet"]'
    );
    let card = null;
    const roleLink = quotedText.closest('[role="link"]');
    if (roleLink && roleLink !== article && article.contains(roleLink) && !roleLink.contains(mainText) && !containsActionBar2(roleLink)) {
      card = roleLink;
    } else {
      let node = quotedText.parentElement;
      while (node && node !== article) {
        if (node.contains(mainText)) break;
        if (containsActionBar2(node)) break;
        card = node;
        node = node.parentElement;
      }
    }
    if (!card || card === article) return null;
    for (let node = quotedText; node && article.contains(node); node = node.parentElement) {
      const marker = `${node.getAttribute("data-testid") || ""} ${node.className || ""}`;
      if (/birdwatch|community.?note/i.test(marker)) return null;
      if (node === card) break;
    }
    for (const el of card.querySelectorAll("span, div, button, a")) {
      if (el.children.length !== 0) continue;
      if (COMMUNITY_NOTE_RE.test((el.textContent || "").trim())) return null;
    }
    const hasQuoteChrome = !!card.querySelector(
      '[data-testid="User-Name"]'
    );
    if (!hasQuoteChrome) {
      const hasCardCover = !!card.querySelector(
        'img[src*="card_img/"], [data-testid="article-cover-image"]'
      );
      const hasCardLink = Array.from(
        card.querySelectorAll("a[href]")
      ).some((a) => {
        const href = a.getAttribute("href") || "";
        const inText = a.closest(POST_TEXT_SELECTOR);
        if (inText && card.contains(inText)) return false;
        return /^\/i\/article\//.test(href) || /^https?:\/\//i.test(href) && !/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)(?:\/|$)/i.test(href);
      });
      if (hasCardCover || hasCardLink) return null;
    }
    return card;
  }
  function quotedRegionsOf(article) {
    const regions = [];
    for (const el of article.querySelectorAll(ARTICLE_SELECTOR)) {
      if (el !== article) regions.push(el);
    }
    for (const card of article.querySelectorAll('[role="link"]')) {
      if (isQuoteCard(article, card)) regions.push(card);
    }
    const deduped = regions.filter(
      (region, i2) => !regions.some((other, j) => j !== i2 && other.contains(region))
    );
    if (deduped.length > 0) return deduped;
    const legacy = legacyQuotedRegionOf(article);
    return legacy ? [legacy] : [];
  }
  function mediaScopeOf(article, node) {
    const owner = node.closest(ARTICLE_SELECTOR);
    if (owner && owner !== article && article.contains(owner)) return owner;
    let scope = null;
    for (let card = node.closest('[role="link"]'); card && article.contains(card); card = card.parentElement?.closest('[role="link"]') ?? null) {
      if (isQuoteCard(article, card)) scope = card;
    }
    if (scope) return scope;
    const legacy = legacyQuotedRegionOf(article);
    if (legacy && (legacy === node || legacy.contains(node))) return legacy;
    return article;
  }
  function isOwnPostNode(article, node) {
    return mediaScopeOf(article, node) === article;
  }
  function statusLinkOf(article) {
    const links = article.querySelectorAll('a[href*="/status/"]');
    const head = contentRootOf(article).firstElementChild;
    let best = null;
    let bestScore = -Infinity;
    for (const link of links) {
      let path = "";
      try {
        path = new URL(link.href, location.href).pathname;
      } catch {
        path = link.getAttribute("href") || "";
      }
      const statusMatch = path.match(/\/status\/\d+(\/.*)?$/);
      if (!statusMatch) continue;
      if (/\/analytics\/?$/.test(path)) continue;
      if (!isOwnPostNode(article, link)) continue;
      let score = 0;
      if (head && head.contains(link)) score += 2;
      if (link.querySelector("time")) score += 1;
      if (link.closest('[role="link"]')) score -= 2;
      if (!link.querySelector("time") && link.closest(POST_TEXT_SELECTOR)) {
        score -= 10;
      }
      const suffix = statusMatch[1] || "";
      if (!suffix || suffix === "/") score += 3;
      else if (/^\/(?:photo|video)(?:\/|$)/.test(suffix)) score -= 6;
      else score -= 3;
      if (score > bestScore) {
        bestScore = score;
        best = link;
      }
    }
    return best;
  }
  function tweetIdOf(article) {
    const link = statusLinkOf(article);
    const match = link?.href.match(/\/status\/(\d+)/);
    return match?.[1] ?? "";
  }
  function contentRootOf(article) {
    return article.querySelector(":scope > article") || article;
  }
  function handleOf2(article) {
    const link = statusLinkOf(article);
    if (link) {
      try {
        const match = new URL(link.href, location.href).pathname.match(/^\/([A-Za-z0-9_]+)\/status\//);
        if (match && match[1] !== "i") return match[1];
      } catch {
      }
    }
    const nameNode = article.querySelector('[data-testid="User-Name"]');
    const fromName = (nameNode?.innerText || nameNode?.textContent || "").match(/@([A-Za-z0-9_]+)/)?.[1];
    if (fromName) return fromName;
    const head = contentRootOf(article).firstElementChild;
    return (head?.innerText || head?.textContent || "").match(/@([A-Za-z0-9_]+)/)?.[1] ?? "";
  }
  function articleTextNodeOf(article) {
    for (const selector of [
      '[data-testid="tweetText"]',
      'div[dir="auto"].text-body.font-normal',
      'div[dir="auto"][class~="whitespace-pre-wrap"].font-normal',
      'div[dir="auto"].text-body:not(.font-semibold)'
    ]) {
      for (const el of article.querySelectorAll(selector)) {
        if (mediaScopeOf(article, el) === article) return el;
      }
    }
    const root2 = contentRootOf(article);
    const head = root2.firstElementChild;
    const bar = actionBarOf(article);
    let best = null;
    let bestLen = 0;
    for (const el of article.querySelectorAll('div[dir="auto"]')) {
      if (mediaScopeOf(article, el) !== article) continue;
      if (head && head.contains(el)) continue;
      if (bar && bar.contains(el)) continue;
      if (el.classList.contains("font-semibold") || el.classList.contains("truncate")) continue;
      if (el.closest('a[href^="/"]:not([href*="/status/"])')) continue;
      const len = (el.innerText || el.textContent || "").trim().length;
      if (len > bestLen) {
        best = el;
        bestLen = len;
      }
    }
    return best;
  }
  function articleTextOf(article) {
    const node = articleTextNodeOf(article);
    return node?.innerText ?? node?.textContent ?? "";
  }
  function actionBarOf(article) {
    const all = Array.from(article.querySelectorAll('[role="group"]'));
    if (all.length === 0) return null;
    let ownId = null;
    const own = all.filter((g) => {
      const owner = g.closest(ARTICLE_SELECTOR);
      if (owner === article) return true;
      if (!owner || !article.contains(owner)) return false;
      if (ownId === null) ownId = tweetIdOf(article);
      return !!ownId && tweetIdOf(owner) === ownId;
    });
    const groups = own.length > 0 ? own : [];
    const isPlayerGroup = (g) => !!g.closest(PLAYER_TESTID_SELECTOR) || !!g.querySelector("video") || Array.from(g.querySelectorAll('button, [role="button"]')).some(
      (b) => PLAYER_CHROME_TEXT_RE.test(
        (b.getAttribute("aria-label") || "").trim()
      )
    );
    const engagementScore = (g) => {
      let score = 0;
      if (g.querySelector(".x-engagement-button")) score += 4;
      if (g.querySelector(
        '[data-testid="reply"], [data-testid="retweet"], [data-testid="unretweet"], [data-testid="like"], [data-testid="unlike"], [data-testid="bookmark"], [data-testid="removeBookmark"], [data-testid="share"]'
      )) {
        score += 4;
      }
      if (g.querySelector('a[href*="/analytics"]')) score += 2;
      if (engagementFromLabel(g.getAttribute("aria-label") || "").labelled) {
        score += 2;
      }
      return score;
    };
    let best = null;
    let bestScore = 0;
    for (const g of groups) {
      const score = engagementScore(g);
      if (score > bestScore) {
        bestScore = score;
        best = g;
      }
    }
    if (best && bestScore >= 4) return best;
    return groups.find(
      (g) => !isPlayerGroup(g) && g.querySelectorAll('button, [role="button"]').length >= 3
    ) || best || // Video posts carry player + engagement groups; when the
    // compact bar has no engagement evidence and <3 controls,
    // the last non-player, non-radio group is the bar.
    [...groups].reverse().find(
      (g) => !isPlayerGroup(g) && !g.querySelector('[role="radio"]') && g.querySelector('button, [role="button"]') && !g.querySelector("img")
    ) || // A lone own group is the bar even before X paints its buttons
    // (empty group in compact/new-DOM posts); guessing only matters
    // when several groups compete.
    (groups.length === 1 && !isPlayerGroup(groups[0]) ? groups[0] : null);
  }
  function authorNameOf(article) {
    const nameNode = article.querySelector(
      '[data-testid="User-Name"]'
    );
    if (nameNode) {
      const first = (nameNode.innerText || nameNode.textContent || "").split("\n").map((s) => s.trim()).find((s) => s && !s.startsWith("@"));
      if (first) return first;
    }
    const head = contentRootOf(article).firstElementChild;
    const nick = head?.querySelector(
      'div[dir="auto"].text-body.font-semibold, div[dir="auto"][class~="whitespace-pre-wrap"].font-semibold'
    );
    const text = (nick?.innerText || nick?.textContent || "").trim();
    return text && !text.startsWith("@") ? text.split("\n")[0].trim() : "";
  }
  function allPostImagesOf(article) {
    const seen2 = /* @__PURE__ */ new Set();
    const out = [];
    for (const img of article.querySelectorAll(
      '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]'
    )) {
      const src = img.src || img.getAttribute("src") || "";
      if (!src || seen2.has(src)) continue;
      seen2.add(src);
      out.push(img);
    }
    return out;
  }
  function postImagesOf(article) {
    return allPostImagesOf(article).filter((img) => isOwnPostNode(article, img));
  }
  var CAROUSEL_PREV_RE = /^(上一个|上一個|上一张|上一張|上一张幻灯片|previous|prev|前へ|이전|anterior|précédent|zurück|precedente|назад|السابق|önceki)/i;
  var CAROUSEL_NEXT_RE = /^(下一个|下一個|下一步|下一张|下一張|下一张幻灯片|next|次へ|다음|siguiente|próximo|suivant|weiter|successivo|далее|التالي|sonraki)/i;
  var CAROUSEL_PREV_EXACT_RE = /^(?:上一个|上一個|上一张|上一張|上一张幻灯片|上一張幻燈片|previous|prev|前へ|이전|anterior|précédent|zurück|precedente|назад|السابق|önceki)(?:\s*(?:slide|photo|image|item|幻灯片|幻燈片|照片|图片|圖片))?$/i;
  var CAROUSEL_NEXT_EXACT_RE = /^(?:下一个|下一個|下一步|下一张|下一張|下一张幻灯片|下一張幻燈片|next|次へ|다음|siguiente|próximo|suivant|weiter|successivo|далее|التالي|sonraki)(?:\s*(?:slide|photo|image|item|幻灯片|幻燈片|照片|图片|圖片))?$/i;
  function isPlayerOrEngagementControl(el, slides) {
    if (el.classList.contains("x-engagement-button")) return true;
    if (el.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]')) {
      return true;
    }
    const group = el.closest('[role="group"]');
    if (!group) return false;
    if (group.querySelector(".x-engagement-button")) return true;
    if (!group.querySelector("video")) return false;
    if (slides) return slides.filter((s) => group.contains(s)).length < 2;
    if (group.querySelector('img[src*="pbs.twimg.com/media/"]')) return false;
    return group.querySelectorAll("video").length < 2;
  }
  function carouselArrowsOf(root2) {
    const out = [];
    const containerByScope = /* @__PURE__ */ new Map();
    const hasRealCarousel = (el) => {
      const scope = mediaScopeOf(root2, el);
      let verdict = containerByScope.get(scope);
      if (verdict === void 0) {
        verdict = carouselContainerOf(scope) !== null;
        containerByScope.set(scope, verdict);
      }
      return verdict;
    };
    for (const el of root2.querySelectorAll('button, [role="button"]')) {
      const aria = (el.getAttribute("aria-label") || "").trim();
      if (!aria) continue;
      const dir = CAROUSEL_PREV_RE.test(aria) ? -1 : CAROUSEL_NEXT_RE.test(aria) ? 1 : 0;
      if (dir === 0) continue;
      if (isPlayerOrEngagementControl(el)) continue;
      const exact = dir < 0 ? CAROUSEL_PREV_EXACT_RE.test(aria) : CAROUSEL_NEXT_EXACT_RE.test(aria);
      if (!exact && !hasRealCarousel(el)) continue;
      out.push({ el, dir });
    }
    return out;
  }
  function carouselArrowAt(root2, clientX, clientY) {
    for (const arrow of carouselArrowsOf(root2)) {
      const r = arrow.el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 4 && clientY <= r.bottom + 4) {
        return arrow;
      }
    }
    return null;
  }
  function carouselSlidesOf(root2) {
    const photos = postImagesOf(root2).filter((img) => !isLikelyVideoPoster(img));
    const videos = Array.from(root2.querySelectorAll("video")).filter(
      (v) => isOwnPostNode(root2, v)
    );
    const posters = Array.from(root2.querySelectorAll("img")).filter(
      (img) => isLikelyVideoPoster(img) && isOwnPostNode(root2, img)
    );
    const media = [...photos, ...videos];
    for (const poster of posters) {
      const represented = videos.some((video) => {
        for (let el = poster.parentElement; el && el !== root2; el = el.parentElement) {
          if (el.contains(video)) {
            const others = [...photos, ...videos].filter((m) => m !== video && el.contains(m));
            return others.length === 0;
          }
        }
        return false;
      });
      if (!represented) media.push(poster);
    }
    media.sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return media;
  }
  var scrollXCache = /* @__PURE__ */ new WeakMap();
  function isPotentialScrollX(el) {
    if (el.classList.contains("omx-scroll-x")) return true;
    const cls = el.classList;
    if (cls.contains("overflow-x-auto") || cls.contains("overflow-x-scroll") || cls.contains("overflow-auto") || cls.contains("overflow-scroll") || cls.contains("snap-x")) {
      return true;
    }
    const inlineOx = el.style.overflowX || el.style.overflow;
    if (inlineOx === "auto" || inlineOx === "scroll") return true;
    const root2 = document.documentElement;
    const sig = [
      Array.from(cls).filter((c) => !c.startsWith("omx-")).join(" "),
      (el.getAttribute("style") || "").split(";").filter((part) => /^(?:overflow|overflow-.+|scroll-snap-.+|display|position)\s*:/.test(part.trim())).join(";"),
      Math.round((globalThis.innerWidth || 0) / 100),
      root2.className,
      cls.contains("omx-multi-photo") ? "m" : ""
    ].join("|");
    const cached = scrollXCache.get(el);
    if (cached && cached.sig === sig) return cached.verdict;
    let verdict = false;
    try {
      const cs = getComputedStyle(el);
      const snap = cs.scrollSnapType || "";
      if (snap && snap !== "none" && /(^|\s)x(\s|$)/.test(snap)) verdict = true;
      else if (!cls.contains("omx-multi-photo")) {
        if (cs.overflowX === "auto" || cs.overflowX === "scroll") verdict = true;
      }
    } catch {
    }
    scrollXCache.set(el, { sig, verdict });
    return verdict;
  }
  function carouselContainerOf(root2) {
    const slides = carouselSlidesOf(root2);
    if (slides.length < 2) return null;
    let geometric = null;
    const seen2 = /* @__PURE__ */ new Set();
    for (const slide of slides) {
      for (let el = slide.parentElement; el && el !== root2; el = el.parentElement) {
        if (seen2.has(el)) break;
        seen2.add(el);
        const held = slides.filter((s) => el.contains(s)).length;
        if (held < 2) continue;
        if (isPotentialScrollX(el)) return el;
        if (!geometric && el.scrollWidth > el.clientWidth + 4) geometric = el;
      }
    }
    return geometric;
  }
  function carouselTargets(root2, container) {
    const max = Math.max(0, container.scrollWidth - container.clientWidth);
    const containerLeft = container.getBoundingClientRect().left;
    const slides = carouselSlidesOf(root2).map((media) => {
      let slide = media;
      if (media.getBoundingClientRect().width === 0) {
        slide = media.closest("a") || media.parentElement || media;
      }
      let rect = slide.getBoundingClientRect();
      let snapAlign = "";
      for (let el = slide; el && el !== container; el = el.parentElement) {
        try {
          const value = (getComputedStyle(el).scrollSnapAlign || "").trim();
          const inline = value.split(/\s+/).pop() || "";
          if (inline && inline !== "none") {
            const wrapperRect = el.getBoundingClientRect();
            if (wrapperRect.width > 0 && wrapperRect.width <= container.clientWidth * 1.5) {
              rect = wrapperRect;
            }
            snapAlign = inline;
            break;
          }
        } catch {
          break;
        }
      }
      return {
        left: container.scrollLeft + rect.left - containerLeft,
        width: rect.width,
        snapAlign
      };
    });
    if (slides.length === 0) return [];
    const base = Math.min(...slides.map((s) => s.left));
    return slides.map((s) => {
      let target;
      if (/\bcenter\b/.test(s.snapAlign)) {
        target = s.left - (container.clientWidth - s.width) / 2;
      } else if (/\bend\b/.test(s.snapAlign)) {
        target = s.left - container.clientWidth + s.width + base;
      } else {
        target = s.left - base;
      }
      return Math.max(0, Math.min(max, target));
    });
  }
  function applyCarouselScroll(container, next) {
    container.dataset.omxCarouselTarget = String(Math.round(next));
    container.scrollLeft = next;
  }
  function scrollCarousel(root2, dir) {
    const container = carouselContainerOf(root2);
    if (!container) return false;
    const max = container.scrollWidth - container.clientWidth;
    if (max <= 4) return false;
    const targets = [...carouselTargets(root2, container)].sort((a, b) => a - b);
    const cur = container.scrollLeft;
    let next;
    if (dir > 0) {
      next = targets.find((x2) => x2 > cur + 80) ?? (cur >= max - 4 ? 0 : max);
    } else {
      next = [...targets].reverse().find((x2) => x2 < cur - 80) ?? (cur <= 4 ? max : 0);
    }
    applyCarouselScroll(container, next);
    return true;
  }
  function scrollCarouselTo(root2, index2) {
    const container = carouselContainerOf(root2);
    if (!container) return false;
    const targets = carouselTargets(root2, container);
    if (index2 < 0 || index2 >= targets.length) return false;
    applyCarouselScroll(container, targets[index2]);
    return true;
  }
  var CAROUSEL_DOT_LABEL_RE = /(?:转到第|轉到第|go to slide|slide|幻灯片|幻燈片|第)\s*(\d+)|(\d+)\s*\/\s*\d+\s*[-–—]?\s*(?:轮播|輪播|carousel|幻灯片|幻燈片|slide)/i;
  var NON_DOT_CONTROL_LABEL_RE = /播放|暂停|暫停|静音|靜音|音量|全屏|全螢幕|设置|設定|字幕|画质|畫質|倍速|画中画|畫中畫|play|pause|mute|unmute|volume|fullscreen|full screen|settings|captions|subtitles|quality|playback speed|picture.in.picture|seek|rewind|forward|like|reply|repost|share|bookmark|点赞|點讚|回复|回覆|转帖|轉帖|分享|书签|書籤/i;
  function carouselDotsOf(root2) {
    const slides = carouselSlidesOf(root2);
    if (slides.length < 2) return [];
    const arrows = new Set(carouselArrowsOf(root2).map((a) => a.el));
    const candidates = Array.from(
      root2.querySelectorAll('button, [role="button"], [role="tab"], [role="radio"]')
    ).filter((el) => {
      if (arrows.has(el)) return false;
      if (isPlayerOrEngagementControl(el, slides)) return false;
      if (el.closest(".omx-media-frame, .omx-media-shell")) return true;
      for (let p = el.parentElement; p && p !== root2; p = p.parentElement) {
        if (slides.some((s) => p.contains(s))) return true;
      }
      return false;
    });
    const labelled = [];
    for (const el of candidates) {
      const posinset = parseInt(el.getAttribute("aria-posinset") || "", 10);
      const m = (el.getAttribute("aria-label") || "").match(CAROUSEL_DOT_LABEL_RE);
      const n = Number.isFinite(posinset) && posinset > 0 ? posinset : m ? parseInt(m[1] || m[2], 10) : NaN;
      if (Number.isFinite(n) && n >= 1 && n <= slides.length) {
        labelled.push({ el, index: n - 1 });
      }
    }
    if (labelled.length >= 2) {
      const byIndex = /* @__PURE__ */ new Map();
      for (const dot of labelled) if (!byIndex.has(dot.index)) byIndex.set(dot.index, dot);
      return [...byIndex.values()].sort((a, b) => a.index - b.index);
    }
    const container = carouselContainerOf(root2);
    const inDotArea = (el) => {
      if (el.closest(".omx-media-frame, .omx-media-shell")) return true;
      if (!container) return false;
      if (container.contains(el)) return true;
      const shell = container.parentElement;
      if (!shell || shell === root2 || !shell.contains(el)) return false;
      const row = el.parentElement;
      return !!row && !slides.some((s) => row.contains(s));
    };
    const groups = /* @__PURE__ */ new Map();
    for (const el of candidates) {
      if (!inDotArea(el)) continue;
      if ((el.textContent || "").trim()) continue;
      const label = el.getAttribute("aria-label") || "";
      if (PLAY_LABEL_RE.test(label)) continue;
      if (NON_DOT_CONTROL_LABEL_RE.test(label)) continue;
      const parent = el.parentElement;
      if (!parent) continue;
      const group = groups.get(parent) ?? [];
      group.push(el);
      groups.set(parent, group);
    }
    for (const group of groups.values()) {
      if (group.length === slides.length) {
        return group.map((el, index2) => ({ el, index: index2 }));
      }
    }
    return [];
  }
  function carouselDotAt(root2, clientX, clientY) {
    const scopes = [root2, ...quotedRegionsOf(root2)];
    for (const dot of scopes.flatMap((scope) => carouselDotsOf(scope))) {
      const r = dot.el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 4 && clientY <= r.bottom + 4) {
        return dot;
      }
    }
    return null;
  }
  var VIDEO_POSTER_ALT_RE = /嵌入式视频|嵌入式影片|embedded video|埋め込み動画|삽입된 동영상|video insertado|vídeo incorporado|vidéo intégrée|eingebettetes video|video incorporato|встроенное видео|فيديو مضمّن|gömülü video/i;
  var PLAY_LABEL_RE = /播放此视频|播放视频|播放影片|play video|動画を再生|동영상 재생|reproducir video|reproduzir vídeo|lire la vidéo|video abspielen|riproduci video|воспроизвести видео|تشغيل الفيديو|videoyu oynat|^\s*(播放|play)\s*$/i;
  var DURATION_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;
  function isVideoPoster(img) {
    const src = img.src || img.getAttribute("src") || "";
    if (/pbs\.twimg\.com\/(amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(src)) {
      return true;
    }
    return VIDEO_POSTER_ALT_RE.test(img.getAttribute("alt") || "");
  }
  function isLikelyVideoPoster(img) {
    if (isVideoPoster(img)) return true;
    const article = img.closest(ARTICLE_SELECTOR);
    for (let el = img.parentElement; el && el !== article; el = el.parentElement) {
      if (el.querySelector(POST_TEXT_SELECTOR) || el.querySelector(".x-engagement-button")) break;
      const imgs = Array.from(el.querySelectorAll("img")).filter(isPostImage);
      if (imgs.length > 1) break;
      if (el.querySelector("video")) return true;
      for (const n of el.querySelectorAll("[aria-label]")) {
        if (PLAY_LABEL_RE.test(n.getAttribute("aria-label") || "")) return true;
      }
      for (const n of el.querySelectorAll("span, div")) {
        if (n.children.length === 0 && DURATION_RE.test((n.textContent || "").trim())) return true;
      }
    }
    return false;
  }
  function isVideoTarget(target) {
    if (target.closest(POST_TEXT_SELECTOR)) return false;
    if (target.closest("video")) return true;
    const labelled = target.closest("[aria-label]");
    if (labelled && PLAY_LABEL_RE.test(labelled.getAttribute("aria-label") || "")) return true;
    const img = target.closest("img");
    if (img && isLikelyVideoPoster(img)) return true;
    const frame = target.closest(".omx-media-frame, .omx-media-shell");
    if (frame && !frame.classList.contains("omx-multi-photo")) {
      if (frame.querySelector("video")) return true;
      for (const el of frame.querySelectorAll("[aria-label]")) {
        if (PLAY_LABEL_RE.test(el.getAttribute("aria-label") || "")) return true;
      }
      for (const el of frame.querySelectorAll("img")) {
        if (isVideoPoster(el)) return true;
      }
    }
    if (img && isPostImage(img)) return false;
    if (frame && frame.querySelector("video")) return true;
    return false;
  }
  function isPostImage(img) {
    if (img.closest('[data-testid="tweetPhoto"]')) return true;
    const src = img.src || img.getAttribute("src") || "";
    return src.includes("pbs.twimg.com/media/");
  }
  var METRIC_LABELS = {
    replies: [
      "回复",
      "回覆",
      "replies",
      "reply",
      "返信",
      "답글",
      "respuestas",
      "respostas",
      "réponses",
      "antworten",
      "risposte",
      "ответы",
      "ردود",
      "yanıtlar"
    ],
    reposts: [
      "转帖",
      "轉帖",
      "转推",
      "轉推",
      "reposts",
      "repost",
      "リポスト",
      "리포스트",
      "리트윗",
      "republicaciones",
      "repostagens",
      "republications",
      "retweets",
      "retweet",
      "репосты",
      "إعادة نشر",
      "yeniden gönderiler"
    ],
    likes: [
      "点赞",
      "點讚",
      "喜欢",
      "喜歡",
      "likes",
      "like",
      "いいね",
      "좋아요",
      "마음에 들어요",
      "me gusta",
      "curtidas",
      "j’aime",
      "j'aime",
      "gefällt mir",
      "mi piace",
      "лайки",
      "إعجاب",
      "beğeniler"
    ],
    bookmarks: [
      "书签",
      "書籤",
      "bookmarks",
      "bookmark",
      "ブックマーク",
      "북마크",
      "marcadores",
      "signets",
      "lesezeichen",
      "segnalibri",
      "закладки",
      "علامات مرجعية",
      "yer işaretleri"
    ],
    views: [
      "次观看",
      "观看",
      "觀看",
      "views",
      "view",
      "表示",
      "조회",
      "visualizaciones",
      "visualizações",
      "vues",
      "aufrufe",
      "visualizzazioni",
      "просмотры",
      "مشاهدات",
      "görüntülemeler"
    ]
  };
  var COUNT_PATTERN = String.raw`([\d][\d,.]*\s*[KkMm万億亿]?)`;
  function parseCountValue(text) {
    const m = text.trim().replace(/,/g, "").match(/^([\d.]+)\s*([KkMm万億亿]?)/);
    if (!m) return 0;
    let n = parseFloat(m[1].replace(/,/g, ""));
    const unit = m[2].toLowerCase();
    if (unit === "k") n *= 1e3;
    else if (unit === "m") n *= 1e6;
    else if (unit === "万") n *= 1e4;
    else if (unit === "亿" || unit === "億") n *= 1e8;
    return Math.round(n);
  }
  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function engagementFromLabel(label) {
    const counts = {
      replies: 0,
      reposts: 0,
      likes: 0,
      bookmarks: 0,
      views: 0,
      total: 0,
      labelled: false
    };
    if (!label) return counts;
    const lower = label.toLowerCase();
    const used = [];
    const overlaps = (start2, end) => used.some(([s, e]) => start2 < e && end > s);
    for (const metric of Object.keys(METRIC_LABELS)) {
      const labels = [...METRIC_LABELS[metric]].sort((a, b) => b.length - a.length);
      for (const name of labels) {
        const escaped = escapeRegExp(name.toLowerCase());
        const before = new RegExp(`${COUNT_PATTERN}\\s*(?:次|回|個|개)?\\s*${escaped}`, "i");
        const after = new RegExp(`${escaped}\\s*[:：]?\\s*${COUNT_PATTERN}`, "i");
        const match = before.exec(lower) || after.exec(lower);
        if (!match || match.index === void 0) continue;
        const start2 = match.index;
        const end = start2 + match[0].length;
        if (overlaps(start2, end)) continue;
        used.push([start2, end]);
        counts[metric] = parseCountValue(match[1]);
        counts.labelled = true;
        break;
      }
    }
    counts.total = counts.replies + counts.reposts + counts.likes + counts.bookmarks + counts.views;
    return counts;
  }

  // src/features/filter.ts
  var HIDDEN_ATTR = "data-omx-hidden";
  var PROMOTED_LABELS = [
    // (No bare 'Ad': too easily an author nickname leaf.)
    "Promoted",
    "Sponsored",
    "推广",
    "廣告",
    "广告",
    "プロモーション",
    "프로모션",
    "推广内容",
    "推廣內容",
    "广告帖子",
    "贊助",
    "赞助",
    "Promoted post",
    "Sponsored post",
    "Anzeige",
    "Publicité",
    "Patrocinado",
    "Sponsorizzato",
    "Реклама",
    "إعلان",
    "Sponsorlu"
  ];
  var PROMOTED_ATTRIBUTION_RE = /^(promoted|sponsored)\s+by\s+\S|由\s*.{1,40}?\s*(推广|推廣|赞助|贊助)$/i;
  var normLabel = (s) => s.replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/^[·•|]\s*|\s*[·•|]$/g, "").trim();
  var PROMOTED_LABELS_LOWER = PROMOTED_LABELS.map((l) => l.toLowerCase());
  function mightContainPromoted(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    if (PROMOTED_LABELS_LOWER.some((label) => lower.includes(label))) return true;
    return /(promoted|sponsored)\s+by\s+\S|由\s*.{1,40}?\s*(推广|推廣|赞助|贊助)/i.test(text);
  }
  var FILTERED_IDS = /* @__PURE__ */ new Map();
  var FILTERED_IDS_CAP = 2e3;
  function setFilteredId(id, reason, detail = "") {
    if (FILTERED_IDS.has(id)) FILTERED_IDS.delete(id);
    FILTERED_IDS.set(id, detail ? `${reason}	${detail}` : reason);
    while (FILTERED_IDS.size > FILTERED_IDS_CAP) {
      const oldest = FILTERED_IDS.keys().next().value;
      if (oldest === void 0) break;
      FILTERED_IDS.delete(oldest);
    }
  }
  function filteredEntry(id) {
    const raw = FILTERED_IDS.get(id);
    if (raw === void 0) return void 0;
    const tab = raw.indexOf("	");
    return tab < 0 ? { reason: raw, detail: "" } : { reason: raw.slice(0, tab), detail: raw.slice(tab + 1) };
  }
  function splitVerdict(verdict) {
    const tab = verdict.indexOf("	");
    return tab < 0 ? { reason: verdict, detail: "" } : { reason: verdict.slice(0, tab), detail: verdict.slice(tab + 1) };
  }
  var NETWORK_META = /* @__PURE__ */ new Map();
  var NETWORK_META_CAP = 2e3;
  function networkMetaOf(tweet) {
    const user = tweet.raw?.core?.user_results?.result;
    const followersRaw = user?.legacy?.followers_count ?? user?.core?.followers_count;
    let followers = typeof followersRaw === "number" && Number.isFinite(followersRaw) ? followersRaw : null;
    const createdRaw = user?.legacy?.created_at || user?.core?.created_at;
    const createdParsed = createdRaw ? Date.parse(createdRaw) : NaN;
    let userCreatedAt = Number.isNaN(createdParsed) ? null : createdParsed;
    if (followers === null && tweet.spamReason.includes("低粉")) followers = 0;
    if (userCreatedAt === null && tweet.spamReason.includes("新号")) userCreatedAt = Date.now();
    return {
      text: tweet.text,
      handle: tweet.handle,
      isPromoted: tweet.isPromoted,
      spamReason: tweet.spamReason,
      followers,
      userCreatedAt
    };
  }
  function rememberNetworkMeta(tweet) {
    if (!tweet.id) return;
    if (!tweet.isPromoted && !tweet.isAdultSpam && adultSpamSignals(tweet.text).strong.length === 0 && !matchesCustomBlock(tweet.text, tweet.handle)) {
      return;
    }
    if (NETWORK_META.has(tweet.id)) NETWORK_META.delete(tweet.id);
    NETWORK_META.set(tweet.id, networkMetaOf(tweet));
    while (NETWORK_META.size > NETWORK_META_CAP) {
      const oldest = NETWORK_META.keys().next().value;
      if (oldest === void 0) break;
      NETWORK_META.delete(oldest);
    }
  }
  function networkVerdict(id, handleHint = "") {
    const meta = NETWORK_META.get(id);
    if (!meta) return "";
    const settings = getSettings();
    const f = settings.filter;
    const key = JSON.stringify([
      settings.enabled,
      f.ads,
      f.adultSpam,
      f.adultSpamLevel,
      f.whitelist,
      f.customBlockWords,
      f.excludeWords,
      meta.handle ? "" : handleHint,
      Math.floor(Date.now() / 864e5)
    ]);
    if (meta.verdictKey === key && meta.verdict !== void 0) return meta.verdict;
    let verdict = "";
    if (settings.enabled) {
      const handle = meta.handle || handleHint;
      if (meta.isPromoted && f.ads) {
        verdict = "ad";
      } else if (f.adultSpam && !isWhitelisted(handle)) {
        const detail = classifyAdultSpam(meta.text, {
          level: f.adultSpamLevel,
          followers: meta.followers,
          accountAgeDays: meta.userCreatedAt !== null ? (Date.now() - meta.userCreatedAt) / 864e5 : null
        });
        if (detail) verdict = `adult-spam	${detail}`;
      }
      if (!verdict && matchesCustomBlock(meta.text, handle)) {
        const word = matchedBlockWord(meta.text, handle);
        verdict = word ? `custom-word	命中「${word}」` : "custom-word";
      }
    }
    meta.verdictKey = key;
    meta.verdict = verdict;
    return verdict;
  }
  function syncFilteredId(id, handleHint = "") {
    const verdict = networkVerdict(id, handleHint);
    if (verdict) {
      const { reason, detail } = splitVerdict(verdict);
      const cached = filteredEntry(id);
      if (!cached || cached.reason !== reason || cached.detail !== detail) {
        setFilteredId(id, reason, detail);
      }
    } else if (NETWORK_META.has(id)) {
      FILTERED_IDS.delete(id);
    }
    return verdict;
  }
  var HIDDEN_CELLS = /* @__PURE__ */ new Map();
  var hiddenStats = {};
  function getHiddenStats() {
    return { ...hiddenStats };
  }
  function isRetweet(article) {
    const ctx = article.querySelector('[data-testid="socialContext"]');
    if (/reposted|retweeted|已转帖|转帖了|已轉帖|轉帖了|已转推|转推了|已轉推|轉推了|转发|轉發|リポスト|리트윗|리포스트/i.test(ctx?.textContent || "")) return true;
    const inner = article.querySelector(":scope > article") || article;
    const head = inner.firstElementChild;
    if (!head) return false;
    for (const el of head.querySelectorAll("*")) {
      if (el.children.length !== 0) continue;
      const text = (el.textContent || "").trim();
      if (text.length > 0 && text.length < 40 && (/^(?:reposted|retweeted) by\b/i.test(text) || /(?:已转帖|转帖了|已轉帖|轉帖了|已转推|转推了|已轉推|轉推了|reposted|retweeted|リポスト(?:しました)?|(?:리트윗|리포스트)(?:했습니다)?)$/i.test(text))) {
        return true;
      }
    }
    return false;
  }
  function hasQuote(article) {
    if (quotedRegionsOf(article).length > 0) return true;
    const texts = Array.from(article.querySelectorAll(POST_TEXT_SELECTOR));
    if (texts.length < 2) return false;
    for (const el of article.querySelectorAll("span, div, button, a")) {
      if (el.children.length !== 0) continue;
      if (TRANSLATION_CHROME_RE.test((el.textContent || "").trim())) return false;
    }
    return texts.slice(1).some((text) => {
      for (let node = text; node && node !== article; node = node.parentElement) {
        const marker = `${node.getAttribute("data-testid") || ""} ${node.className || ""}`;
        if (/birdwatch|community.?note/i.test(marker)) return false;
        if (node !== text && COMMUNITY_NOTE_RE.test(node.textContent || "")) return false;
      }
      return true;
    });
  }
  function parseCount(text) {
    const m = text.trim().replace(/,/g, "").match(/^([\d.]+)\s*([KkMm万億亿]?)/);
    if (!m) return 0;
    let n = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === "k") n *= 1e3;
    else if (unit === "m") n *= 1e6;
    else if (unit === "万") n *= 1e4;
    else if (unit === "亿" || unit === "億") n *= 1e8;
    return Math.round(n);
  }
  function engagementOf(article) {
    let total = 0;
    let found = false;
    for (const node of article.querySelectorAll('[role="group"] [data-testid="app-text-transition-container"]')) {
      total += parseCount(node.textContent || "");
      found = true;
    }
    if (found) return total;
    const bar = actionBarOf(article);
    const label = bar?.getAttribute("aria-label") || "";
    const parsed = engagementFromLabel(label);
    if (parsed.labelled) return parsed.total - parsed.views;
    let labelled = false;
    if (bar) {
      for (const btn of bar.querySelectorAll(".x-engagement-button, button")) {
        const p = engagementFromLabel(btn.getAttribute("aria-label") || "");
        if (p.labelled) labelled = true;
        total += p.total - p.views;
      }
    }
    return labelled ? total : -1;
  }
  function cellOf(article) {
    const cell = article.closest('[data-testid="cellInnerDiv"]');
    if (cell) return cell;
    const post = article.closest(ARTICLE_SELECTOR) || article;
    const li = post.parentElement;
    if (li && li.tagName === "LI") {
      const outermost = Array.from(li.querySelectorAll(ARTICLE_SELECTOR)).filter((el) => {
        for (let p = el.parentElement; p && p !== li; p = p.parentElement) {
          if (p.matches(ARTICLE_SELECTOR)) return false;
        }
        return true;
      });
      if (outermost.length === 1) return li;
    }
    return post;
  }
  function ancestorArticles(article) {
    const out = [];
    for (let p = article.parentElement; p; p = p.parentElement) {
      if (p.matches(ARTICLE_SELECTOR)) out.push(p);
    }
    return out;
  }
  function isThreadNested(article, idOf = tweetIdOf2) {
    const ancestors = ancestorArticles(article);
    return ancestors.length > 0 && ancestors.every((a) => idOf(a) === "");
  }
  function cellForArticle(article) {
    if (isThreadNested(article)) return article;
    return cellOf(article);
  }
  function isFilterExcludedContext(article) {
    if (article.closest(
      '.omx-tweet-popup, .omx-lightbox, #omx-root, [role="dialog"], [aria-modal="true"], [data-testid="DMConversation"]'
    )) {
      return true;
    }
    const path = location.pathname;
    if (/^\/(i\/chat|messages)(\/|$)/.test(path)) return true;
    if (/^\/i\/bookmarks(\/|$)/.test(path) || /^\/i\/history\/?$/.test(path)) {
      return true;
    }
    const focalId = path.match(/\/status\/(\d+)/)?.[1];
    if (focalId && tweetIdOf2(article) === focalId) return true;
    return false;
  }
  function filterableArticles() {
    const all = Array.from(document.querySelectorAll(ARTICLE_SELECTOR));
    const idCache = /* @__PURE__ */ new Map();
    const idOf = (el) => {
      let id = idCache.get(el);
      if (id === void 0) {
        id = tweetIdOf2(el);
        idCache.set(el, id);
      }
      return id;
    };
    return all.filter(
      (article) => !isFilterExcludedContext(article) && ancestorArticles(article).every((a) => idOf(a) === "")
    );
  }
  var HIDDEN_BARS = /* @__PURE__ */ new Map();
  var EXPANDED_CELLS = /* @__PURE__ */ new Map();
  function expandedKey(cell, id, reason, detail = "") {
    if (id) return id;
    const stashed = STASHED_CONTENT.get(cell)?.nodes.flatMap((n) => n instanceof Element ? [n, ...Array.from(n.querySelectorAll(ARTICLE_SELECTOR))] : []).find((el) => el.matches(ARTICLE_SELECTOR));
    const article = cell.querySelector(ARTICLE_SELECTOR) || stashed || cell;
    const text = (articleTextOf(article) || "").slice(0, 80);
    return `noid|${reason}|${detail}|${handleOf2(article)}|${text}`;
  }
  var GROUP_BARS = /* @__PURE__ */ new Map();
  var EXPANDED_GROUPS = /* @__PURE__ */ new Set();
  var EXPANDED_MARKER_CLASS = "omx-cell-expanded";
  var CLEARED_HIDING = /* @__PURE__ */ new Map();
  function hidingScopeElements(cell) {
    const scope = /* @__PURE__ */ new Set([cell]);
    if (cell.tagName !== "LI") {
      for (let p = cell.parentElement; p; p = p.parentElement) {
        if (p.tagName === "HTML" || p.tagName === "BODY") break;
        const holdsOtherPost = Array.from(p.querySelectorAll(ARTICLE_SELECTOR)).some(
          (a) => a !== cell && !cell.contains(a)
        );
        if (holdsOtherPost) break;
        scope.add(p);
        if (p.tagName === "LI") break;
      }
    }
    const articles = cell.matches(ARTICLE_SELECTOR) ? [cell] : Array.from(
      cell.querySelectorAll(`${ARTICLE_SELECTOR}, article`)
    );
    for (const article of articles) {
      for (let el = article; el; el = el.parentElement) {
        scope.add(el);
        if (el === cell) break;
      }
    }
    for (const child of Array.from(cell.children)) {
      if (child instanceof HTMLElement) scope.add(child);
    }
    cell.querySelectorAll(
      ".omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden]"
    ).forEach((el) => scope.add(el));
    const bar = HIDDEN_BARS.get(cell);
    if (bar) scope.add(bar);
    const groupBar = GROUP_BARS.get(cell);
    if (groupBar) scope.add(groupBar);
    return Array.from(scope);
  }
  function isCollapsedInlineHeight(value) {
    if (!value.endsWith("px")) return false;
    const px = parseFloat(value);
    return Number.isFinite(px) && px <= 64;
  }
  function hasStaleHidingOn(cell, el) {
    return el.classList.contains("omx-cell-hidden") || el.classList.contains("omx-cell-merged-away") || el.classList.contains("omx-bar-merged-away") || el.hasAttribute("hidden") || el !== cell && el.hasAttribute(HIDDEN_ATTR) || el.style.display === "none" || el.style.visibility === "hidden" || el.style.visibility === "collapse" || isCollapsedInlineHeight(el.style.height) || isCollapsedInlineHeight(el.style.maxHeight);
  }
  function hasStaleHiding(cell) {
    return hidingScopeElements(cell).some((el) => hasStaleHidingOn(cell, el));
  }
  function inlineProp(el, prop) {
    return {
      value: el.style.getPropertyValue(prop),
      priority: el.style.getPropertyPriority(prop)
    };
  }
  function clearStaleHiding(cell, record = true) {
    let records = CLEARED_HIDING.get(cell);
    if (record && !records) {
      records = [];
      CLEARED_HIDING.set(cell, records);
    }
    for (const el of hidingScopeElements(cell)) {
      if (!hasStaleHidingOn(cell, el)) continue;
      if (record && records && !records.some((r) => r.el === el)) {
        records.push({
          el,
          cellHidden: el.classList.contains("omx-cell-hidden"),
          mergedAway: el.classList.contains("omx-cell-merged-away"),
          barMergedAway: el.classList.contains("omx-bar-merged-away"),
          hiddenAttr: el.hasAttribute("hidden"),
          reasonAttr: el !== cell ? el.getAttribute(HIDDEN_ATTR) : null,
          display: el.style.display === "none" ? inlineProp(el, "display") : null,
          visibility: el.style.visibility === "hidden" || el.style.visibility === "collapse" ? inlineProp(el, "visibility") : null,
          height: isCollapsedInlineHeight(el.style.height) ? inlineProp(el, "height") : null,
          maxHeight: isCollapsedInlineHeight(el.style.maxHeight) ? inlineProp(el, "max-height") : null
        });
      }
      el.classList.remove(
        "omx-cell-hidden",
        "omx-cell-merged-away",
        "omx-bar-merged-away"
      );
      if (el !== cell) el.removeAttribute(HIDDEN_ATTR);
      el.removeAttribute("hidden");
      if (el.style.display === "none") el.style.removeProperty("display");
      if (el.style.visibility === "hidden" || el.style.visibility === "collapse") {
        el.style.removeProperty("visibility");
      }
      if (isCollapsedInlineHeight(el.style.height)) el.style.removeProperty("height");
      if (isCollapsedInlineHeight(el.style.maxHeight)) {
        el.style.removeProperty("max-height");
      }
    }
  }
  function restoreClearedHiding(cell) {
    const records = CLEARED_HIDING.get(cell);
    CLEARED_HIDING.delete(cell);
    if (!records) return;
    const restoreProp = (el, prop, saved) => {
      if (saved) el.style.setProperty(prop, saved.value, saved.priority);
    };
    for (const r of records) {
      r.el.classList.toggle("omx-cell-hidden", r.cellHidden);
      r.el.classList.toggle("omx-cell-merged-away", r.mergedAway);
      r.el.classList.toggle("omx-bar-merged-away", r.barMergedAway);
      if (r.hiddenAttr) r.el.setAttribute("hidden", "");
      if (r.reasonAttr !== null && r.el !== cell) {
        r.el.setAttribute(HIDDEN_ATTR, r.reasonAttr);
      }
      restoreProp(r.el, "display", r.display);
      restoreProp(r.el, "visibility", r.visibility);
      restoreProp(r.el, "height", r.height);
      restoreProp(r.el, "max-height", r.maxHeight);
    }
  }
  function markExpanded(cell) {
    for (const el of hidingScopeElements(cell)) {
      if (el === cell || el.contains(cell)) {
        el.classList.add(EXPANDED_MARKER_CLASS);
        el.setAttribute("data-omx-expanded", "true");
      }
    }
  }
  function removeExpandedMarker(cell) {
    const marked = new Set(hidingScopeElements(cell));
    cell.querySelectorAll(`.${EXPANDED_MARKER_CLASS}`).forEach((el) => marked.add(el));
    const doc = cell.ownerDocument;
    if (doc?.body) marked.add(doc.body);
    if (doc?.documentElement) marked.add(doc.documentElement);
    for (const el of marked) {
      el.classList.remove(EXPANDED_MARKER_CLASS);
      el.removeAttribute("data-omx-expanded");
    }
  }
  function isManuallyExpanded(cell, id, reason, detail = "") {
    const key = expandedKey(cell, id, reason, detail);
    for (const [el, expanded] of EXPANDED_CELLS) {
      if (expanded === key && (el === cell || el.contains(cell) || cell.contains(el))) {
        return true;
      }
    }
    return false;
  }
  function deleteExpandedEntries(cell) {
    for (const el of Array.from(EXPANDED_CELLS.keys())) {
      if (el === cell || el.contains(cell) || cell.contains(el)) {
        EXPANDED_CELLS.delete(el);
      }
    }
  }
  var REASON_LABEL_KEYS = {
    ad: "filter.reason.ad",
    "adult-spam": "filter.reason.adultSpam",
    "custom-word": "filter.reason.customWord",
    retweet: "filter.reason.retweet",
    quote: "filter.reason.quote",
    grok: "filter.reason.grok",
    "low-engagement": "filter.reason.lowEngagement"
  };
  var HIDDEN_DETAIL = /* @__PURE__ */ new Map();
  var HIDDEN_REASON = /* @__PURE__ */ new Map();
  var STASHED_CONTENT = /* @__PURE__ */ new Map();
  var STASHED_CONTENT_CAP = 400;
  function identityOfArticle(article) {
    if (!article) return { id: "", handle: "", text: "" };
    return {
      id: tweetIdOf2(article),
      handle: handleOf2(article).toLowerCase(),
      text: (articleTextOf(article) || "").trim().slice(0, 80)
    };
  }
  function articleInNodes(nodes) {
    for (const n of nodes) {
      if (!(n instanceof Element)) continue;
      if (n.matches(ARTICLE_SELECTOR)) return n;
      const inner = n.querySelector(ARTICLE_SELECTOR);
      if (inner) return inner;
    }
    return null;
  }
  function identitiesMismatch(a, b) {
    if (a.id && b.id) return a.id !== b.id;
    if (a.handle && b.handle && a.handle !== b.handle) return true;
    if (a.text && b.text && a.text !== b.text) return true;
    return false;
  }
  function cloneChildrenOf(cell) {
    return Array.from(cell.children).filter(
      (el) => el instanceof HTMLElement && el.dataset.omxClone !== void 0
    );
  }
  function removeCloneChildren(cell) {
    for (const clone of cloneChildrenOf(cell)) clone.remove();
  }
  function realArticleIn(cell) {
    if (cell.matches(ARTICLE_SELECTOR)) return null;
    for (const article of cell.querySelectorAll(ARTICLE_SELECTOR)) {
      if (!article.closest("[data-omx-clone]")) return article;
    }
    return null;
  }
  function hasIdentifiablePostContent(el) {
    if (!el.querySelector("[data-omx-clone]")) {
      if (handleOf2(el)) return true;
      if ((articleTextOf(el) || "").trim()) return true;
    }
    const nodes = [el, ...Array.from(el.querySelectorAll("*"))];
    for (const node of nodes) {
      if (node !== el && node.closest("[data-omx-clone], .omx-hidden-bar")) {
        continue;
      }
      if (node.matches('a[href*="/status/"]')) {
        const href = node.getAttribute("href") || "";
        if (/\/status\/\d+(?:\/|$|[?#])/.test(href)) return true;
      }
      if (node.matches('[data-testid="User-Name"]') && (node.textContent || "").trim()) {
        return true;
      }
      if (node.matches(POST_TEXT_SELECTOR) && (node.textContent || "").trim()) {
        return true;
      }
      if (node.matches('div[dir="auto"]') && /[\p{L}\p{N}]/u.test(node.textContent || "")) {
        return true;
      }
      if (node.matches(
        '.x-engagement-button, [data-testid="tweetPhoto"], img[src*="profile_images/"], img[src*="pbs.twimg.com/media/"]'
      )) {
        return true;
      }
    }
    return /^@[A-Za-z0-9_]+$/.test((el.textContent || "").trim());
  }
  function hasRealContent(cell) {
    if (realArticleIn(cell)) return true;
    if (!cell.matches(ARTICLE_SELECTOR)) return false;
    return Array.from(cell.children).some(
      (el) => el instanceof HTMLElement && el.dataset.omxClone === void 0 && !el.classList.contains("omx-hidden-bar") && hasIdentifiablePostContent(el)
    );
  }
  function dedupedNodes(nodes) {
    const lastAt = /* @__PURE__ */ new Map();
    nodes.forEach((node, i2) => {
      const article = articleInNodes([node]);
      const id = article ? tweetIdOf2(article) : "";
      if (id) lastAt.set(id, i2);
    });
    return nodes.filter((node, i2) => {
      const article = articleInNodes([node]);
      const id = article ? tweetIdOf2(article) : "";
      return !id || lastAt.get(id) === i2;
    });
  }
  function enforceStashCap(keepCell) {
    while (STASHED_CONTENT.size > STASHED_CONTENT_CAP) {
      let victim = null;
      for (const cell of STASHED_CONTENT.keys()) {
        if (cell === keepCell) continue;
        if (!cell.isConnected || !EXPANDED_CELLS.has(cell)) {
          victim = cell;
          break;
        }
        victim ??= cell;
      }
      if (!victim) break;
      releaseCellState(victim);
      scheduleRegroup();
    }
  }
  function stashCellContent(cell, key, article) {
    let existing = STASHED_CONTENT.get(cell);
    const children = Array.from(cell.childNodes);
    const clones = children.filter(
      (n) => n instanceof HTMLElement && n.dataset.omxClone !== void 0
    );
    const real = children.filter(
      (n) => !(n instanceof HTMLElement && n.classList.contains("omx-hidden-bar")) && !(n instanceof HTMLElement && n.dataset.omxClone !== void 0)
    );
    const realArticle = article && cell.contains(article) && !article.closest("[data-omx-clone]") ? article : realArticleIn(cell);
    const incoming = realArticle ? identityOfArticle(realArticle) : article && !cell.contains(article) ? identityOfArticle(article) : identityOfArticle(articleInNodes(clones));
    if (existing && identitiesMismatch(existing, incoming)) {
      STASHED_CONTENT.delete(cell);
      existing = void 0;
      removeCloneChildren(cell);
    }
    const identity = {
      id: incoming.id || existing?.id || (/^\d+$/.test(key) ? key : ""),
      handle: incoming.handle || existing?.handle || "",
      text: incoming.text || existing?.text || ""
    };
    if (hasRealContent(cell) && real.length > 0) {
      for (const n of real) n.remove();
      removeCloneChildren(cell);
      STASHED_CONTENT.set(cell, { key, nodes: dedupedNodes(real), ...identity });
    } else if (existing) {
      for (const n of real) n.remove();
      removeCloneChildren(cell);
      existing.key = key;
      if (!existing.id) existing.id = identity.id;
      if (!existing.handle) existing.handle = identity.handle;
      if (!existing.text) existing.text = identity.text;
    } else if (real.length > 0 && clones.length === 0) {
      for (const n of real) n.remove();
      STASHED_CONTENT.set(cell, { key, nodes: dedupedNodes(real), ...identity });
    } else if (clones.length > 0) {
      for (const n of real) n.remove();
      for (const n of clones) {
        n.remove();
        if (n instanceof HTMLElement) delete n.dataset.omxClone;
      }
      STASHED_CONTENT.set(cell, { key, nodes: dedupedNodes(clones), ...identity });
    } else {
      return;
    }
    enforceStashCap(cell);
  }
  function stripCloneMarks(root2, removeDeadUi = true) {
    if (removeDeadUi) root2.querySelectorAll(
      ".omx-hidden-bar, .omx-inline-btn, .omx-inline-menu, [data-omx-copytext], [data-omx-more], [data-omx-download]"
    ).forEach((el) => el.remove());
    const els = [root2, ...Array.from(root2.querySelectorAll("*"))];
    for (const el of els) {
      el.classList.remove(
        "omx-cell-hidden",
        "omx-cell-merged-away",
        "omx-bar-merged-away",
        EXPANDED_MARKER_CLASS
      );
      el.removeAttribute(HIDDEN_ATTR);
      el.removeAttribute("data-omx-expanded");
      if (el !== root2) el.removeAttribute("data-omx-clone");
      if (el.matches('[data-testid="placementTracking"]')) {
        el.removeAttribute("data-testid");
      }
      if (el.getAttribute("aria-hidden") === "true") continue;
      el.removeAttribute("hidden");
      if (el.style.display === "none") el.style.removeProperty("display");
      if (el.style.visibility === "hidden" || el.style.visibility === "collapse") {
        el.style.removeProperty("visibility");
      }
      if (isCollapsedInlineHeight(el.style.height)) el.style.removeProperty("height");
      if (isCollapsedInlineHeight(el.style.maxHeight)) {
        el.style.removeProperty("max-height");
      }
    }
  }
  function statusUrlFor(id) {
    if (!id) return "";
    const origin = location.origin && location.origin !== "null" ? location.origin : "https://x.com";
    return `${origin}/i/status/${id}`;
  }
  function prepareClone(root2, id, fresh = true) {
    stripCloneMarks(root2, fresh);
    const statusUrl = statusUrlFor(id);
    const videos = [
      ...root2 instanceof HTMLVideoElement ? [root2] : [],
      ...Array.from(root2.querySelectorAll("video"))
    ];
    for (const video of videos) {
      const sources = Array.from(video.querySelectorAll("source"));
      const blob = (video.getAttribute("src") || "").startsWith("blob:") || sources.some((s) => (s.getAttribute("src") || "").startsWith("blob:"));
      if (blob) {
        const poster = video.getAttribute("poster") || "";
        const fallback = document.createElement(statusUrl ? "a" : "div");
        fallback.dataset.omxCloneVideoFallback = "1";
        fallback.title = t("posts.open");
        if (fallback instanceof HTMLAnchorElement) {
          fallback.href = statusUrl;
          fallback.target = "_blank";
          fallback.rel = "noopener noreferrer";
        } else {
          fallback.setAttribute("aria-disabled", "true");
        }
        if (poster) {
          const img = document.createElement("img");
          img.src = poster;
          img.alt = t("posts.open");
          img.style.maxWidth = "100%";
          img.style.display = "block";
          fallback.appendChild(img);
        } else {
          fallback.textContent = `▶ ${t("posts.open")}`;
          fallback.style.display = "block";
          fallback.style.padding = "24px";
          fallback.style.textAlign = "center";
        }
        if (video.parentNode) video.replaceWith(fallback);
        else {
          video.removeAttribute("src");
          video.controls = false;
          video.dataset.omxCloneVideoFallback = "1";
          video.title = t("posts.open");
        }
      } else if (video.getAttribute("src") || sources.length > 0) {
        video.removeAttribute("autoplay");
        video.controls = true;
        if (!video.getAttribute("preload")) video.preload = "metadata";
      }
    }
    for (const control of root2.querySelectorAll(
      'button, [role="button"], [role="link"]'
    )) {
      control.dataset.omxCloneControl = "1";
      if (!control.title) control.title = t("posts.open");
      if (statusUrl) {
        control.style.cursor = "pointer";
      } else {
        control.setAttribute("aria-disabled", "true");
        control.style.opacity = "0.55";
        control.style.cursor = "default";
      }
    }
    if (root2.dataset.omxClonePrepared) return;
    root2.dataset.omxClonePrepared = "1";
    const activate = (event) => {
      const target = event.target;
      if (!target?.closest) return;
      if (target.closest("a[href]")) return;
      const control = target.closest(
        'button, [role="button"], [role="link"], video'
      );
      if (!control || !root2.contains(control)) return;
      if (control instanceof HTMLVideoElement && control.controls) return;
      event.preventDefault();
      event.stopPropagation();
      const innerStatus = control.querySelector('a[href*="/status/"]') || control.closest('[role="link"]')?.querySelector('a[href*="/status/"]');
      const url = innerStatus?.href || statusUrl;
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    };
    root2.addEventListener("click", activate);
    root2.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target;
      if (!target?.closest?.('[role="button"], [role="link"]')) return;
      if (target.closest("button, a[href]")) return;
      activate(event);
    });
  }
  var CLONE_WATCH = /* @__PURE__ */ new Map();
  var CLONE_WATCH_CAP = 100;
  var CLONE_WATCH_MAX_REINSERTS = 200;
  function stopCloneWatch(cell) {
    const watch = CLONE_WATCH.get(cell);
    if (!watch) return;
    if (watch.timer) clearTimeout(watch.timer);
    watch.observer?.disconnect();
    watch.observer = null;
    CLONE_WATCH.delete(cell);
  }
  function startCloneWatch(cell, entry, mode) {
    const existing = CLONE_WATCH.get(cell);
    if (existing && existing.entry === entry) {
      existing.mode = mode;
      if (!existing.observer) {
        existing.observer = new MutationObserver(() => checkCloneWatch(cell));
        existing.observer.observe(cell, { childList: true, subtree: true });
      }
      return;
    }
    if (existing) stopCloneWatch(cell);
    const watch = {
      entry,
      mode,
      reinserts: 0,
      timer: null,
      observer: new MutationObserver(() => checkCloneWatch(cell))
    };
    CLONE_WATCH.set(cell, watch);
    watch.observer?.observe(cell, { childList: true, subtree: true });
    while (CLONE_WATCH.size > CLONE_WATCH_CAP) {
      const oldest = CLONE_WATCH.keys().next().value;
      if (oldest === void 0 || oldest === cell) break;
      stopCloneWatch(oldest);
    }
  }
  function checkCloneWatch(cell) {
    const watch = CLONE_WATCH.get(cell);
    if (!watch) return;
    if (!cell.isConnected) return;
    if (watch.mode === "expanded" && cell.classList.contains("omx-cell-hidden") || watch.mode === "unhidden" && HIDDEN_CELLS.has(cell)) {
      stopCloneWatch(cell);
      return;
    }
    const real = realArticleIn(cell);
    if (real || hasRealContent(cell)) {
      const mismatch = real ? identitiesMismatch(watch.entry, identityOfArticle(real)) : false;
      removeCloneChildren(cell);
      stopCloneWatch(cell);
      if (mismatch) {
        STASHED_CONTENT.delete(cell);
        deleteExpandedEntries(cell);
        removeExpandedMarker(cell);
      }
      return;
    }
    const clones = cloneChildrenOf(cell);
    if (clones.length > 0) {
      for (const extra of clones.slice(1)) extra.remove();
      if (hasHidingMark(clones[0]) || clones[0].querySelector(
        ".omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden]"
      )) {
        stripCloneMarks(clones[0], false);
      }
      return;
    }
    if (watch.timer || watch.reinserts >= CLONE_WATCH_MAX_REINSERTS) return;
    watch.timer = setTimeout(() => {
      watch.timer = null;
      if (CLONE_WATCH.get(cell) !== watch || !cell.isConnected) return;
      if (realArticleIn(cell) || hasRealContent(cell)) {
        checkCloneWatch(cell);
        return;
      }
      if (cloneChildrenOf(cell).length > 0) return;
      watch.reinserts += 1;
      restoreFromEntry(cell, watch.entry, watch.mode);
    }, 60);
  }
  function purgeRecycledIdentity(cell, identity) {
    let purged = false;
    const stash = STASHED_CONTENT.get(cell);
    if (stash && identitiesMismatch(stash, identity)) {
      STASHED_CONTENT.delete(cell);
      purged = true;
    }
    const watch = CLONE_WATCH.get(cell);
    if (watch && identitiesMismatch(watch.entry, identity)) {
      stopCloneWatch(cell);
      purged = true;
    }
    const cloneArticle = articleInNodes(cloneChildrenOf(cell));
    if (cloneArticle && identitiesMismatch(identityOfArticle(cloneArticle), identity)) {
      purged = true;
    }
    if (purged) {
      removeCloneChildren(cell);
      deleteExpandedEntries(cell);
      for (const el of Array.from(CLEARED_HIDING.keys())) {
        if (el === cell || el.contains(cell) || cell.contains(el)) {
          CLEARED_HIDING.delete(el);
        }
      }
      removeExpandedMarker(cell);
    }
    return purged;
  }
  function restoreFromEntry(cell, entry, mode) {
    const real = realArticleIn(cell);
    if (real && identitiesMismatch(entry, identityOfArticle(real))) {
      if (STASHED_CONTENT.get(cell) === entry) STASHED_CONTENT.delete(cell);
      removeCloneChildren(cell);
      stopCloneWatch(cell);
      return;
    }
    if (real || hasRealContent(cell)) {
      removeCloneChildren(cell);
      stopCloneWatch(cell);
      return;
    }
    const watchMode = mode ?? (HIDDEN_CELLS.has(cell) ? "expanded" : "unhidden");
    const existingClones = cloneChildrenOf(cell);
    if (existingClones.length > 0) {
      for (const extra of existingClones.slice(1)) extra.remove();
      prepareClone(existingClones[0], entry.id, false);
      startCloneWatch(cell, entry, watchMode);
      return;
    }
    const bar = HIDDEN_BARS.get(cell);
    const anchor = bar && bar.parentNode === cell ? bar.nextSibling : null;
    let inserted = 0;
    for (const n of dedupedNodes(entry.nodes)) {
      if (n instanceof HTMLElement && n.classList.contains("omx-hidden-bar")) {
        continue;
      }
      const clone = n.cloneNode(true);
      if (clone instanceof HTMLElement) {
        clone.dataset.omxClone = "1";
        prepareClone(clone, entry.id);
      }
      cell.insertBefore(clone, anchor);
      inserted += 1;
    }
    if (inserted > 0) startCloneWatch(cell, entry, watchMode);
  }
  function restoreCellContent(cell) {
    const stash = STASHED_CONTENT.get(cell);
    if (!stash) return;
    if (hasStaleHiding(cell)) clearStaleHiding(cell);
    restoreFromEntry(cell, stash);
  }
  function releaseCellState(cell) {
    stopCloneWatch(cell);
    STASHED_CONTENT.delete(cell);
    HIDDEN_CELLS.delete(cell);
    removeBar(cell);
    removeCloneChildren(cell);
    const marked = [
      cell,
      ...Array.from(
        cell.querySelectorAll(
          `.omx-cell-hidden, .omx-cell-merged-away, .omx-bar-merged-away, [${HIDDEN_ATTR}], [data-omx-expanded], .${EXPANDED_MARKER_CLASS}`
        )
      )
    ];
    for (const el of marked) {
      el.classList.remove(
        "omx-cell-hidden",
        "omx-cell-merged-away",
        "omx-bar-merged-away",
        EXPANDED_MARKER_CLASS
      );
      el.removeAttribute(HIDDEN_ATTR);
      el.removeAttribute("data-omx-expanded");
      el.removeAttribute("hidden");
      if (el.style.display === "none") el.style.removeProperty("display");
      if (el.style.visibility === "hidden" || el.style.visibility === "collapse") {
        el.style.removeProperty("visibility");
      }
      if (isCollapsedInlineHeight(el.style.height)) el.style.removeProperty("height");
      if (isCollapsedInlineHeight(el.style.maxHeight)) {
        el.style.removeProperty("max-height");
      }
    }
  }
  function pruneDisconnectedCells() {
    const cells = /* @__PURE__ */ new Set([
      ...HIDDEN_CELLS.keys(),
      ...STASHED_CONTENT.keys(),
      ...HIDDEN_BARS.keys(),
      ...GROUP_BARS.keys(),
      ...EXPANDED_CELLS.keys(),
      ...CLEARED_HIDING.keys(),
      ...EXPANDED_GROUPS,
      ...CLONE_WATCH.keys()
    ]);
    let pruned = 0;
    for (const cell of cells) {
      if (!cell.isConnected) {
        releaseCellState(cell);
        pruned += 1;
      }
    }
    return pruned;
  }
  function barLabel(reason, expanded, detail = "") {
    const base = t(REASON_LABEL_KEYS[reason] || "filter.reason.other");
    const label = detail ? `${base}（${detail}）` : base;
    return expanded ? t("filter.hiddenBarCollapse", { label }) : t("filter.hiddenBar", { label });
  }
  function ensureBar(cell, reason, id, detail = "") {
    let bar = HIDDEN_BARS.get(cell);
    if (!bar) {
      bar = document.createElement("button");
      bar.type = "button";
      bar.className = "omx-hidden-bar";
      bar.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const cellId = HIDDEN_CELLS.get(cell) ?? id;
        const cellReason = HIDDEN_REASON.get(cell) || cell.getAttribute(HIDDEN_ATTR) || reason;
        const detail2 = HIDDEN_DETAIL.get(cell) || "";
        const key = expandedKey(cell, cellId, cellReason, detail2);
        if (isManuallyExpanded(cell, cellId, cellReason, detail2) && !cell.classList.contains("omx-cell-hidden")) {
          deleteExpandedEntries(cell);
          removeExpandedMarker(cell);
          restoreClearedHiding(cell);
          cell.classList.add("omx-cell-hidden");
          stopCloneWatch(cell);
          stashCellContent(cell, key);
          bar.textContent = barLabel(cellReason, false, detail2);
        } else if (!STASHED_CONTENT.has(cell) && !hasRealContent(cell) && cloneChildrenOf(cell).length === 0) {
          releaseCellState(cell);
        } else {
          deleteExpandedEntries(cell);
          EXPANDED_CELLS.set(cell, key);
          clearStaleHiding(cell);
          markExpanded(cell);
          restoreCellContent(cell);
          bar.textContent = barLabel(cellReason, true, detail2);
        }
        scheduleRegroup();
      });
      HIDDEN_BARS.set(cell, bar);
    }
    if (detail) HIDDEN_DETAIL.set(cell, detail);
    else HIDDEN_DETAIL.delete(cell);
    const expanded = isManuallyExpanded(cell, id, reason, detail);
    const label = barLabel(reason, expanded, detail);
    if (bar.textContent !== label) bar.textContent = label;
    if (bar.parentNode !== cell) {
      cell.insertBefore(bar, cell.firstChild);
    }
  }
  function removeBar(cell) {
    const bar = HIDDEN_BARS.get(cell);
    if (bar) {
      bar.remove();
      HIDDEN_BARS.delete(cell);
    }
    const groupBar = GROUP_BARS.get(cell);
    if (groupBar) {
      groupBar.remove();
      GROUP_BARS.delete(cell);
    }
    cell.classList.remove("omx-cell-merged-away");
    deleteExpandedEntries(cell);
    for (const el of Array.from(CLEARED_HIDING.keys())) {
      if (el === cell || el.contains(cell) || cell.contains(el)) {
        CLEARED_HIDING.delete(el);
      }
    }
    for (const el of Array.from(EXPANDED_GROUPS)) {
      if (el === cell || el.contains(cell) || cell.contains(el)) {
        EXPANDED_GROUPS.delete(el);
      }
    }
    removeExpandedMarker(cell);
    HIDDEN_DETAIL.delete(cell);
    HIDDEN_REASON.delete(cell);
  }
  function isExpandedCell(cell, ignoreStaleClass = false) {
    const id = HIDDEN_CELLS.get(cell);
    if (id === void 0) return false;
    const expanded = isManuallyExpanded(
      cell,
      id,
      HIDDEN_REASON.get(cell) || "",
      HIDDEN_DETAIL.get(cell) || ""
    );
    return expanded && (ignoreStaleClass || !cell.classList.contains("omx-cell-hidden"));
  }
  function areAdjacent(a, b) {
    if (a.parentElement !== b.parentElement || !a.parentElement) return false;
    let node = a.nextElementSibling;
    while (node && node !== b) {
      if (node.querySelector(ARTICLE_SELECTOR)) return false;
      if (node.offsetHeight > 0) return false;
      node = node.nextElementSibling;
    }
    return node === b;
  }
  function hiddenGroups() {
    const cells = Array.from(HIDDEN_CELLS.keys()).filter((cell) => cell.isConnected && !isExpandedCell(cell, true)).sort((a, b) => {
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    const groups = [];
    let run = [];
    for (const cell of cells) {
      if (run.length > 0 && areAdjacent(run[run.length - 1], cell)) {
        run.push(cell);
      } else {
        if (run.length >= 2) groups.push(run);
        run = [cell];
      }
    }
    if (run.length >= 2) groups.push(run);
    return groups;
  }
  function mergedReasonLabel(group) {
    const reasons = new Set(
      group.map((cell) => HIDDEN_REASON.get(cell) || cell.getAttribute(HIDDEN_ATTR) || "")
    );
    if (reasons.size === 1) {
      const [only] = reasons;
      return t(REASON_LABEL_KEYS[only] || "filter.reason.other");
    }
    if ([...reasons].every((r) => r === "ad" || r === "adult-spam")) {
      return t("filter.reason.mixed");
    }
    return t("filter.reason.other");
  }
  function ensureGroupBar(cell) {
    let bar = GROUP_BARS.get(cell);
    if (!bar) {
      bar = document.createElement("button");
      bar.type = "button";
      bar.className = "omx-hidden-bar omx-hidden-group-bar";
      bar.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const group = hiddenGroups().find((g) => g[0] === cell) || [cell];
        if (group.some((c) => EXPANDED_GROUPS.has(c))) {
          for (const c of group) EXPANDED_GROUPS.delete(c);
        } else {
          for (const c of group) EXPANDED_GROUPS.add(c);
        }
        regroupBars();
      });
      GROUP_BARS.set(cell, bar);
    }
    if (bar.parentNode !== cell) cell.insertBefore(bar, cell.firstChild);
    return bar;
  }
  function setBarText(bar, text) {
    if (bar.textContent !== text) bar.textContent = text;
  }
  function regroupBars() {
    const groups = hiddenGroups();
    const grouped = /* @__PURE__ */ new Set();
    for (const group of groups) {
      const expanded = group.some((cell) => EXPANDED_GROUPS.has(cell));
      if (expanded) for (const cell of group) EXPANDED_GROUPS.add(cell);
      const first = group[0];
      const groupBar = ensureGroupBar(first);
      groupBar.dataset.state = expanded ? "expanded" : "merged";
      setBarText(
        groupBar,
        expanded ? t("filter.hiddenBarMergeBack", { n: group.length }) : t("filter.hiddenBarMerged", { n: group.length, label: mergedReasonLabel(group) })
      );
      for (const cell of group) {
        grouped.add(cell);
        const bar = HIDDEN_BARS.get(cell);
        if (expanded) {
          bar?.classList.remove("omx-bar-merged-away");
          cell.classList.remove("omx-cell-merged-away");
        } else {
          bar?.classList.add("omx-bar-merged-away");
          if (cell !== first) cell.classList.add("omx-cell-merged-away");
          else cell.classList.remove("omx-cell-merged-away");
        }
      }
    }
    for (const cell of Array.from(HIDDEN_CELLS.keys())) {
      if (grouped.has(cell)) continue;
      const groupBar = GROUP_BARS.get(cell);
      if (groupBar) {
        groupBar.remove();
        GROUP_BARS.delete(cell);
      }
      HIDDEN_BARS.get(cell)?.classList.remove("omx-bar-merged-away");
      cell.classList.remove("omx-cell-merged-away");
      if (!cell.isConnected) EXPANDED_GROUPS.delete(cell);
    }
  }
  var regroupTimer = null;
  function scheduleRegroup() {
    if (regroupTimer) return;
    regroupTimer = setTimeout(() => {
      regroupTimer = null;
      regroupBars();
    }, 60);
  }
  function hideCell(cell, reason, id = "", detail = "", article) {
    if (article && !article.closest("[data-omx-clone]")) {
      purgeRecycledIdentity(cell, identityOfArticle(article));
    } else if (id) {
      purgeRecycledIdentity(cell, { id, handle: "", text: "" });
    }
    const prev = HIDDEN_CELLS.get(cell);
    const prevReason = HIDDEN_REASON.get(cell);
    const expanded = isManuallyExpanded(cell, id, reason, detail);
    if (prev !== void 0 && prev === id && prevReason === reason && (HIDDEN_DETAIL.get(cell) || "") === detail && cell.getAttribute(HIDDEN_ATTR) === reason && (expanded ? !hasStaleHiding(cell) && cell.classList.contains(EXPANDED_MARKER_CLASS) && (hasRealContent(cell) || cloneChildrenOf(cell).length > 0 || !STASHED_CONTENT.has(cell)) : cell.classList.contains("omx-cell-hidden")) && HIDDEN_BARS.get(cell)?.parentNode === cell) return;
    HIDDEN_CELLS.set(cell, id);
    HIDDEN_REASON.set(cell, reason);
    cell.setAttribute(HIDDEN_ATTR, reason);
    if (expanded) {
      EXPANDED_CELLS.set(cell, expandedKey(cell, id, reason, detail));
      clearStaleHiding(cell);
      markExpanded(cell);
    } else {
      removeExpandedMarker(cell);
      cell.style.removeProperty("display");
      cell.classList.add("omx-cell-hidden");
      const watch = CLONE_WATCH.get(cell);
      if (watch) {
        if (!STASHED_CONTENT.has(cell)) {
          STASHED_CONTENT.set(cell, watch.entry);
        }
        stopCloneWatch(cell);
      }
    }
    ensureBar(cell, reason, id, detail);
    if (expanded) restoreCellContent(cell);
    else stashCellContent(cell, expandedKey(cell, id, reason, detail), article);
    if (prev === void 0 || prev !== id) {
      hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;
    } else if (prevReason && prevReason !== reason) {
      if ((hiddenStats[prevReason] || 0) > 0) hiddenStats[prevReason] -= 1;
      hiddenStats[reason] = (hiddenStats[reason] || 0) + 1;
    }
    scheduleRegroup();
  }
  function hasHidingMark(el) {
    return el.classList.contains("omx-cell-hidden") || el.classList.contains("omx-cell-merged-away") || el.classList.contains("omx-bar-merged-away") || el.classList.contains(EXPANDED_MARKER_CLASS) || el.hasAttribute(HIDDEN_ATTR) || el.hasAttribute("data-omx-expanded") || el.hasAttribute("hidden") || el.style.display === "none" || el.style.visibility === "hidden" || el.style.visibility === "collapse" || isCollapsedInlineHeight(el.style.height) || isCollapsedInlineHeight(el.style.maxHeight);
  }
  function unhideCell(cell, article) {
    const current = article && !article.closest("[data-omx-clone]") ? article : realArticleIn(cell);
    if (current) purgeRecycledIdentity(cell, identityOfArticle(current));
    let ancestorMarked = false;
    if (cell.tagName !== "LI") {
      let depth = 0;
      for (let p = cell.parentElement; p && depth < 6; p = p.parentElement) {
        depth += 1;
        if (hasHidingMark(p) || HIDDEN_CELLS.has(p) || STASHED_CONTENT.has(p) || HIDDEN_BARS.has(p) || GROUP_BARS.has(p) || EXPANDED_CELLS.has(p)) {
          ancestorMarked = true;
        }
        if (p.tagName === "LI") break;
      }
    }
    if (!HIDDEN_CELLS.has(cell) && !STASHED_CONTENT.has(cell) && !HIDDEN_BARS.has(cell) && !GROUP_BARS.has(cell) && !EXPANDED_CELLS.has(cell) && !ancestorMarked && !hasHidingMark(cell) && !cell.querySelector(
      `.omx-cell-hidden, .omx-cell-merged-away, [data-omx-hidden], .${EXPANDED_MARKER_CLASS}, .omx-hidden-bar`
    )) {
      return;
    }
    const related = Array.from(HIDDEN_CELLS.keys()).filter(
      (el) => el === cell || el.contains(cell) || cell.contains(el)
    );
    const scope = hidingScopeElements(cell);
    const hasMarker = scope.some((el) => el.classList.contains(EXPANDED_MARKER_CLASS));
    const hasStash = STASHED_CONTENT.has(cell) || related.some((el) => STASHED_CONTENT.has(el)) || scope.some((el) => STASHED_CONTENT.has(el));
    if (related.length === 0 && !hasMarker && !hasStash && !HIDDEN_BARS.has(cell) && !GROUP_BARS.has(cell) && !hasStaleHiding(cell) && !hasHidingMark(cell)) {
      return;
    }
    if (current) {
      for (const el of related) {
        if (el !== cell) purgeRecycledIdentity(el, identityOfArticle(current));
      }
    }
    for (const el of related) {
      HIDDEN_CELLS.delete(el);
      el.removeAttribute(HIDDEN_ATTR);
    }
    cell.removeAttribute(HIDDEN_ATTR);
    clearStaleHiding(cell, false);
    for (const el of related) {
      if (el !== cell) clearStaleHiding(el, false);
    }
    restoreCellContent(cell);
    STASHED_CONTENT.delete(cell);
    for (const el of related) {
      if (el === cell) continue;
      restoreCellContent(el);
      STASHED_CONTENT.delete(el);
    }
    removeExpandedMarker(cell);
    for (const el of related) removeExpandedMarker(el);
    for (const el of related) removeBar(el);
    if (!related.includes(cell)) removeBar(cell);
    for (const el of scope) {
      if (el !== cell && (HIDDEN_BARS.has(el) || GROUP_BARS.has(el))) {
        removeBar(el);
      }
    }
    scheduleRegroup();
  }
  function tweetIdOf2(article) {
    return tweetIdOf(article);
  }
  function articleText(article) {
    return articleTextOf(article);
  }
  function handleOf3(article) {
    return handleOf2(article);
  }
  function videoRegionAncestors(article) {
    const region = /* @__PURE__ */ new Set();
    const seeds = article.querySelectorAll(
      'video, [aria-label="播放此视频"], [aria-label="Play video"], img[alt="嵌入式视频"], img[src*="amplify_video_thumb/"], img[src*="ext_tw_video_thumb/"]'
    );
    for (const seed of seeds) {
      for (let el = seed; el && el !== article; el = el.parentElement) {
        if (el !== seed && (el.querySelector(".x-engagement-button") || el.querySelector(POST_TEXT_SELECTOR) || el.querySelector('a[href*="/status/"] time'))) {
          break;
        }
        region.add(el);
        if (el.classList.contains("omx-media-frame")) break;
      }
    }
    return region;
  }
  function isPromotedCell(article) {
    const social = article.querySelector('[data-testid="socialContext"]');
    if (social) {
      const socialRaw = social.textContent || "";
      if (mightContainPromoted(socialRaw)) {
        const socialText = (social.innerText || socialRaw).trim();
        if (PROMOTED_LABELS.includes(normLabel(socialText)) || PROMOTED_ATTRIBUTION_RE.test(socialText)) {
          return true;
        }
      }
    }
    const videoRegion = videoRegionAncestors(article);
    const inVideoRegion = (el) => {
      for (let node = el; node && node !== article; node = node.parentElement) {
        if (videoRegion.has(node)) return true;
      }
      return false;
    };
    for (const el of article.querySelectorAll("[aria-label]")) {
      if (inVideoRegion(el)) continue;
      const label = (el.getAttribute("aria-label") || "").trim();
      if (PROMOTED_LABELS.includes(normLabel(label))) return true;
      if (el === article && PROMOTED_ATTRIBUTION_RE.test(label)) return true;
    }
    const bodyTexts = Array.from(article.querySelectorAll(POST_TEXT_SELECTOR));
    const mainBody = bodyTexts[0] ?? null;
    const quotedRegions = quotedRegionsOf(article);
    const inQuoted = (el) => quotedRegions.some((region) => region.contains(el));
    const actionBar = actionBarOf(article);
    const candidates = article.querySelectorAll("span, div, a");
    for (const el of candidates) {
      if (el.children.length !== 0 && ![...el.children].every((c) => c.tagName === "svg" || c.tagName === "SVG")) continue;
      if (inVideoRegion(el)) continue;
      if (mainBody && mainBody.contains(el)) continue;
      if (el.closest('[data-testid="User-Name"]')) continue;
      const head = article.querySelector(":scope > article")?.firstElementChild;
      if (head && head.contains(el) && el.closest('a[href^="/"]:not([href*="/status/"])')) continue;
      if (inQuoted(el)) continue;
      if (actionBar && actionBar.contains(el)) continue;
      const anchor = el.closest("a[href]");
      if (anchor) {
        const href = anchor.getAttribute("href") || "";
        if (/^https?:\/\//.test(href) && !/^https?:\/\/(www\.)?(x|twitter)\.com\//.test(href)) {
          continue;
        }
        if (href.includes("/i/article/")) continue;
      }
      const text = (el.textContent || "").trim();
      if (!text || text.length > 40) continue;
      if (PROMOTED_LABELS.includes(normLabel(text))) return true;
      if (PROMOTED_ATTRIBUTION_RE.test(text)) return true;
    }
    return false;
  }
  function isWhitelisted(handle) {
    return getSettings().filter.whitelist.some(
      (h) => h.replace(/^@/, "").toLowerCase() === handle.toLowerCase()
    );
  }
  function domAdultSpamDetail(text, handle) {
    if (isWhitelisted(handle)) return "";
    return classifyAdultSpam(text, { level: getSettings().filter.adultSpamLevel });
  }
  function matchedBlockWord(text, handle) {
    const { customBlockWords, excludeWords } = getSettings().filter;
    const hay = `${text}
${handle}`.toLowerCase();
    for (const word of [...customBlockWords, ...excludeWords]) {
      const w = word.trim();
      if (w && hay.includes(w.toLowerCase())) return w;
    }
    return "";
  }
  function shouldHide(article) {
    const settings = getSettings();
    if (!settings.enabled) return "";
    if (isFilterExcludedContext(article)) return "";
    const id = tweetIdOf2(article);
    const text = articleText(article);
    const handle = handleOf3(article);
    if (id && NETWORK_META.has(id)) {
      const verdict = syncFilteredId(id, handle);
      if (verdict) return verdict;
    } else {
      const cached = id ? filteredEntry(id) : void 0;
      if (cached?.reason === "ad" && settings.filter.ads) return "ad";
      if (cached?.reason === "adult-spam" && settings.filter.adultSpam && !isWhitelisted(handle)) {
        return cached.detail ? `adult-spam	${cached.detail}` : "adult-spam";
      }
      if (cached?.reason === "custom-word") {
        const word = matchedBlockWord(text, handle);
        if (word) return `custom-word	命中「${word}」`;
        FILTERED_IDS.delete(id);
      }
    }
    if (settings.filter.ads && isPromotedCell(article)) return "ad";
    if (settings.filter.hideGrokTweets && article.querySelector('a[href^="/i/grok/share/"]')) return "grok";
    if (settings.filter.retweets === "hide" && isRetweet(article)) return "retweet";
    if (settings.filter.quoteTweets === "hide" && hasQuote(article)) return "quote";
    if (settings.filter.minEngagement > 0) {
      const engagement = engagementOf(article);
      if (engagement >= 0 && engagement < settings.filter.minEngagement) return "low-engagement";
    }
    if (matchesCustomBlock(text, handle)) {
      const word = matchedBlockWord(text, handle);
      return word ? `custom-word	命中「${word}」` : "custom-word";
    }
    if (settings.filter.adultSpam) {
      const detail = domAdultSpamDetail(text, handle);
      if (detail) return `adult-spam	${detail}`;
    }
    return "";
  }
  function scanArticles(articles, opts) {
    for (const article of articles) {
      if (!article.isConnected) continue;
      if (article.querySelector(ARTICLE_SELECTOR) && tweetIdOf2(article) === "" && Array.from(article.querySelectorAll(ARTICLE_SELECTOR)).some(
        // No tweetId requirement on the inner post: a hidden
        // nested focal post has its content stashed out, so its
        // id reads '' — requiring it made the container itself
        // get judged (and unhide the nested cell) right after
        // the network verdict hid the focal post.
        (inner) => isThreadNested(inner)
      )) continue;
      if (ancestorArticles(article).some((a) => tweetIdOf2(a) !== "")) continue;
      const cell = cellForArticle(article);
      if (!cell) continue;
      if (isFilterExcludedContext(article)) {
        unhideCell(cell, article);
        continue;
      }
      if (HIDDEN_CELLS.has(cell) && STASHED_CONTENT.has(cell) && !isExpandedCell(cell) && !hasRealContent(cell)) continue;
      const verdict = shouldHide(article);
      if (verdict) {
        const { reason, detail } = splitVerdict(verdict);
        hideCell(cell, reason, tweetIdOf2(article), detail, article);
      } else {
        unhideCell(cell, article);
      }
    }
    if (opts?.prune !== false) pruneDisconnectedCells();
    scheduleRegroup();
  }
  function scanAll() {
    scanArticles(filterableArticles());
    for (const [cell, stash] of Array.from(STASHED_CONTENT)) {
      if (!cell.isConnected || !HIDDEN_CELLS.has(cell)) continue;
      const article = stash.nodes.flatMap((n) => n instanceof Element ? [n, ...Array.from(n.querySelectorAll(ARTICLE_SELECTOR))] : []).find((el) => el.matches(ARTICLE_SELECTOR));
      if (article) {
        const verdict2 = shouldHide(article);
        if (!verdict2) unhideCell(cell, article);
        else {
          const { reason, detail } = splitVerdict(verdict2);
          hideCell(cell, reason, tweetIdOf2(article), detail, article);
        }
        continue;
      }
      const settings = getSettings();
      let verdict = "";
      if (settings.enabled) {
        if (stash.id && NETWORK_META.has(stash.id)) {
          verdict = syncFilteredId(stash.id, stash.handle);
        }
        if (!verdict) {
          const word = matchedBlockWord(stash.text, stash.handle);
          if (word) verdict = `custom-word	命中「${word}」`;
        }
        if (!verdict && settings.filter.adultSpam) {
          const detail = domAdultSpamDetail(stash.text, stash.handle);
          if (detail) verdict = `adult-spam	${detail}`;
        }
        if (!verdict) {
          const prevReason = HIDDEN_REASON.get(cell) || "";
          const f = settings.filter;
          const structuralOn = prevReason === "ad" && f.ads || prevReason === "grok" && f.hideGrokTweets || prevReason === "retweet" && f.retweets === "hide" || prevReason === "quote" && f.quoteTweets === "hide" || prevReason === "low-engagement" && f.minEngagement > 0;
          if (structuralOn) {
            const detail = HIDDEN_DETAIL.get(cell) || "";
            verdict = detail ? `${prevReason}	${detail}` : prevReason;
          }
        }
      }
      if (!verdict) unhideCell(cell, cell);
      else {
        const { reason, detail } = splitVerdict(verdict);
        hideCell(cell, reason, stash.id, detail);
      }
    }
    for (const id of NETWORK_META.keys()) {
      const verdict = syncFilteredId(id);
      if (verdict) {
        const { reason, detail } = splitVerdict(verdict);
        hideById(id, reason, detail);
      }
    }
  }
  function filterActive() {
    const s = getSettings();
    if (!s.enabled) return false;
    const f = s.filter;
    return Boolean(
      f.ads || f.adultSpam || f.hideGrokTweets || f.retweets === "hide" || f.quoteTweets === "hide" || f.minEngagement > 0 || f.customBlockWords.length > 0 || f.excludeWords.length > 0
    );
  }
  var observer = null;
  var observing = false;
  function startFiltering() {
    const dirty = /* @__PURE__ */ new Set();
    let scanQueued = false;
    const flushScan = () => {
      if (scanQueued) return;
      scanQueued = true;
      queueMicrotask(() => {
        scanQueued = false;
        if (dirty.size === 0) return;
        const batch = Array.from(dirty);
        dirty.clear();
        const CHUNK = 12;
        scanArticles(batch.slice(0, CHUNK), { prune: false });
        let idx = CHUNK;
        const step2 = () => {
          if (idx >= batch.length) return;
          const start2 = performance.now();
          while (idx < batch.length && performance.now() - start2 < 8) {
            scanArticles(batch.slice(idx, idx + CHUNK), { prune: false });
            idx += CHUNK;
          }
          if (idx < batch.length) setTimeout(step2, 0);
        };
        if (idx < batch.length) setTimeout(step2, 0);
      });
    };
    const flushMaintenance = debounce(() => {
      if (observing) maintenance();
      flushScan();
    }, 120);
    const flush2 = () => {
      flushScan();
      flushMaintenance();
    };
    const queueArticle = (el) => {
      const article = el?.closest?.(ARTICLE_SELECTOR);
      if (article) {
        dirty.add(article);
        flush2();
      }
    };
    const isOwnNode = (node) => node instanceof Element && (node.classList.contains("omx-hidden-bar") || node.classList.contains("omx-inline-btn") || node.id === "omx-root" || // Popup clone churn (open, comment load, media wiring) is
    // an excluded context; never queue scans for it.
    node.closest(".omx-tweet-popup, .omx-lightbox, #omx-root") !== null);
    function maintenance() {
      if (pruneDisconnectedCells() > 0) scheduleRegroup();
      for (const cell of HIDDEN_CELLS.keys()) {
        if (!cell.isConnected) continue;
        const article = cell.matches(ARTICLE_SELECTOR) ? cell : cell.querySelector(ARTICLE_SELECTOR);
        if (cell.classList.contains(EXPANDED_MARKER_CLASS) && !article && STASHED_CONTENT.has(cell)) {
          restoreCellContent(cell);
          continue;
        }
        if (isExpandedCell(cell, true)) {
          if (!article && STASHED_CONTENT.has(cell)) {
            restoreCellContent(cell);
          } else if (hasStaleHiding(cell)) {
            const real = article && !article.closest("[data-omx-clone]") ? article : null;
            const realId = real ? tweetIdOf2(real) : "";
            const hiddenId = HIDDEN_CELLS.get(cell) || "";
            if (real && realId && hiddenId && realId !== hiddenId) {
              dirty.add(real);
            } else {
              hideCell(
                cell,
                HIDDEN_REASON.get(cell) || "ad",
                hiddenId,
                HIDDEN_DETAIL.get(cell) || "",
                article
              );
            }
          }
          continue;
        }
        if (article && isFilterExcludedContext(article)) {
          dirty.add(article);
          continue;
        }
        if (cell.classList.contains("omx-cell-hidden") && cell.getAttribute(HIDDEN_ATTR) === HIDDEN_REASON.get(cell) && HIDDEN_BARS.get(cell)?.parentNode === cell) continue;
        if (!article && STASHED_CONTENT.has(cell)) {
          hideCell(
            cell,
            HIDDEN_REASON.get(cell) || "ad",
            HIDDEN_CELLS.get(cell) || "",
            HIDDEN_DETAIL.get(cell) || ""
          );
          continue;
        }
        if (article) dirty.add(article);
      }
    }
    if (observer) observer.disconnect();
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList" && m.target instanceof Element) {
          const changed = m.target.closest(ARTICLE_SELECTOR);
          if (changed) {
            const changedCell = cellForArticle(changed);
            if (changedCell && HIDDEN_CELLS.has(changedCell)) {
              dirty.add(changed);
              flush2();
            }
          }
        }
        if (m.type === "attributes") {
          queueArticle(m.target);
          continue;
        }
        for (const node of m.addedNodes) {
          if (!(node instanceof Element) || isOwnNode(node)) continue;
          if (node.matches(ARTICLE_SELECTOR)) dirty.add(node);
          for (const inner of node.querySelectorAll(ARTICLE_SELECTOR)) {
            dirty.add(inner);
          }
          queueArticle(node);
        }
      }
      flush2();
    });
    let lastFilterKey = "";
    const invalidateStaleVerdicts = () => {
      const settings = getSettings();
      const f = settings.filter;
      const key = JSON.stringify([
        settings.enabled,
        f.customBlockWords,
        f.excludeWords,
        f.whitelist,
        f.adultSpam,
        f.adultSpamLevel,
        f.ads,
        f.hideGrokTweets,
        f.retweets,
        f.quoteTweets,
        f.minEngagement
      ]);
      if (lastFilterKey && key !== lastFilterKey) {
        const prev = JSON.parse(lastFilterKey);
        const next = JSON.parse(key);
        const staleReasons = /* @__PURE__ */ new Set();
        if (JSON.stringify(prev[1]) !== JSON.stringify(next[1]) || JSON.stringify(prev[2]) !== JSON.stringify(next[2])) {
          staleReasons.add("custom-word");
        }
        if (JSON.stringify(prev[3]) !== JSON.stringify(next[3]) || prev[4] !== next[4] || prev[5] !== next[5]) {
          staleReasons.add("adult-spam");
        }
        if (prev[6] !== next[6]) staleReasons.add("ad");
        if (prev[0] !== next[0]) {
          staleReasons.add("custom-word");
          staleReasons.add("adult-spam");
          staleReasons.add("ad");
        }
        for (const id of NETWORK_META.keys()) syncFilteredId(id);
        for (const [id, raw] of FILTERED_IDS) {
          if (NETWORK_META.has(id)) continue;
          if (staleReasons.has(splitVerdict(raw).reason)) FILTERED_IDS.delete(id);
        }
      }
      lastFilterKey = key;
    };
    let scannedOnce = false;
    const syncObserver = () => {
      const prevKey = lastFilterKey;
      invalidateStaleVerdicts();
      if (!scannedOnce || lastFilterKey !== prevKey) {
        scannedOnce = true;
        scanAll();
      }
      if (filterActive() && !observing) {
        observer?.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["href"]
        });
        observing = true;
      } else if (!filterActive() && observing) {
        observer?.disconnect();
        observing = false;
      }
    };
    syncObserver();
    onSettingsChange(syncObserver);
    onTweet((tweet) => {
      const settings = getSettings();
      if (!settings.enabled) return;
      rememberNetworkMeta(tweet);
      const verdict = NETWORK_META.has(tweet.id) ? syncFilteredId(tweet.id, tweet.handle) : "";
      if (!verdict) return;
      const { reason, detail } = splitVerdict(verdict);
      hideById(tweet.id, reason, detail, tweet.handle);
    });
  }
  var pendingHideById = /* @__PURE__ */ new Map();
  var hideByIdTimer = null;
  function pendingStillAllowed(reason, detail, handle) {
    const settings = getSettings();
    if (!settings.enabled) return false;
    if (reason === "ad") return settings.filter.ads;
    if (reason === "adult-spam") {
      return settings.filter.adultSpam && !isWhitelisted(handle);
    }
    if (reason === "custom-word") {
      const words = [...settings.filter.customBlockWords, ...settings.filter.excludeWords];
      const hit = detail.match(/命中「(.+)」/)?.[1];
      if (!hit) return words.length > 0;
      return words.some((w) => w.trim().toLowerCase() === hit.toLowerCase());
    }
    return false;
  }
  function flushHideById() {
    hideByIdTimer = null;
    if (pendingHideById.size === 0) return;
    const pending2 = new Map(pendingHideById);
    pendingHideById.clear();
    if (!getSettings().enabled) return;
    const approved = /* @__PURE__ */ new Map();
    for (const [id, queued] of pending2) {
      if (NETWORK_META.has(id)) {
        const verdict = syncFilteredId(id, queued.handle);
        if (verdict) approved.set(id, splitVerdict(verdict));
      } else if (pendingStillAllowed(queued.reason, queued.detail, queued.handle)) {
        approved.set(id, { reason: queued.reason, detail: queued.detail });
      }
    }
    if (approved.size === 0) return;
    const byId = /* @__PURE__ */ new Map();
    for (const article of filterableArticles()) {
      const id = tweetIdOf2(article);
      if (!id || !approved.has(id)) continue;
      const list = byId.get(id);
      if (list) list.push(article);
      else byId.set(id, [article]);
    }
    for (const [id, { reason, detail }] of approved) {
      for (const article of byId.get(id) ?? []) {
        const cell = cellForArticle(article);
        if (cell) hideCell(cell, reason, id, detail, article);
      }
    }
  }
  function hideById(id, reason, detail = "", handle = "") {
    pendingHideById.set(id, { reason, detail, handle });
    if (hideByIdTimer === null) {
      hideByIdTimer = setTimeout(flushHideById, 0);
    }
  }

  // src/core/store.ts
  var DB_NAME = "oh-my-x";
  var DB_VERSION = 2;
  var STORE_POSTS = "posts";
  var STORE_DOWNLOADS = "downloads";
  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    const promise = new Promise((resolve, reject) => {
      let settled = false;
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const posts = db.objectStoreNames.contains(STORE_POSTS) ? req.transaction.objectStore(STORE_POSTS) : db.createObjectStore(STORE_POSTS, { keyPath: "id" });
        if (!posts.indexNames.contains("capturedAt")) posts.createIndex("capturedAt", "capturedAt");
        if (!posts.indexNames.contains("author")) posts.createIndex("author", "author");
        if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
          db.createObjectStore(STORE_DOWNLOADS, { keyPath: "url" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        db.onversionchange = () => {
          db.close();
          if (dbPromise === promise) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === promise) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        settled = true;
        if (dbPromise === promise) dbPromise = null;
        reject(req.error);
      };
      req.onblocked = () => {
        settled = true;
        if (dbPromise === promise) dbPromise = null;
        reject(new Error("IndexedDB open blocked by another tab"));
      };
    });
    dbPromise = promise;
    return dbPromise;
  }
  function tx(mode, fn) {
    return openDb().then(
      (db) => new Promise((resolve, reject) => {
        const t2 = db.transaction(STORE_POSTS, mode);
        const req = fn(t2.objectStore(STORE_POSTS));
        let result;
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(req.error);
        t2.oncomplete = () => resolve(result);
        t2.onabort = () => reject(t2.error || new Error("IndexedDB transaction aborted"));
        t2.onerror = () => reject(t2.error);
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
  async function clearPosts() {
    await tx("readwrite", (store) => store.clear());
  }
  async function countPosts() {
    return tx("readonly", (store) => store.count());
  }
  var isRemovable = (p) => !p.pinned && !p.favorite && !p.readLater && !p.note;
  async function deleteOldestPosts(limit, before) {
    if (limit <= 0) return;
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const t2 = db.transaction(STORE_POSTS, "readwrite");
      const store = t2.objectStore(STORE_POSTS);
      let deleted = 0;
      t2.oncomplete = () => resolve();
      t2.onabort = () => reject(t2.error || new Error("IndexedDB transaction aborted"));
      t2.onerror = () => reject(t2.error);
      if (store.indexNames.contains("capturedAt")) {
        const range = Number.isFinite(before) ? IDBKeyRange.upperBound(before, true) : void 0;
        const req = store.index("capturedAt").openCursor(range);
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor || deleted >= limit) return;
          if (isRemovable(cursor.value)) {
            cursor.delete();
            deleted += 1;
          }
          if (deleted < limit) cursor.continue();
        };
        req.onerror = () => reject(req.error);
      } else {
        const req = store.getAll();
        req.onsuccess = () => {
          const removable = req.result.filter((p) => isRemovable(p) && p.capturedAt < before).sort((a, b) => a.capturedAt - b.capturedAt);
          for (const p of removable.slice(0, limit)) store.delete(p.id);
        };
        req.onerror = () => reject(req.error);
      }
    });
  }
  async function trimPosts(max) {
    const total = await countPosts();
    if (total <= max) return;
    await deleteOldestPosts(total - max, Number.POSITIVE_INFINITY);
  }
  async function autoClean(days) {
    if (days <= 0) return;
    const cutoff = Date.now() - days * 864e5;
    await deleteOldestPosts(Number.POSITIVE_INFINITY, cutoff);
  }
  var DOWNLOADS_CAP = 5e3;
  var DOWNLOADS_TRIM_TO = 4500;
  async function recordDownload(url, postId, name) {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const t2 = db.transaction(STORE_DOWNLOADS, "readwrite");
      const store = t2.objectStore(STORE_DOWNLOADS);
      store.put({ url, postId, name, at: Date.now() });
      const countReq = store.count();
      countReq.onsuccess = () => {
        if (countReq.result <= DOWNLOADS_CAP) return;
        const allReq = store.getAll();
        allReq.onsuccess = () => {
          const rows = allReq.result.sort((a, b) => (a.at || 0) - (b.at || 0));
          for (const row of rows.slice(0, rows.length - DOWNLOADS_TRIM_TO)) {
            store.delete(row.url);
          }
        };
        allReq.onerror = () => reject(allReq.error);
      };
      countReq.onerror = () => reject(countReq.error);
      t2.oncomplete = () => resolve();
      t2.onabort = () => reject(t2.error || new Error("IndexedDB transaction aborted"));
      t2.onerror = () => reject(t2.error);
    });
  }
  async function exportAll() {
    const all = await getAllPosts();
    return JSON.stringify({ version: 1, exportedAt: Date.now(), posts: all }, null, 2);
  }
  function sanitizeRecord(p) {
    if (!p || typeof p !== "object") return null;
    const r = p;
    if (typeof r.id !== "string" || !r.id) return null;
    const str = (v, fallback = "") => typeof v === "string" ? v : fallback;
    const num = (v, fallback) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
    const url = str(r.url);
    return {
      id: r.id,
      author: str(r.author),
      handle: str(r.handle),
      text: str(r.text),
      createdAt: num(r.createdAt, Date.now()),
      capturedAt: num(r.capturedAt, Date.now()),
      source: str(r.source, "import"),
      // Only http(s) URLs are ever opened from the records list.
      url: /^https?:\/\//.test(url) ? url : `https://x.com/i/status/${r.id}`,
      media: Array.isArray(r.media) ? r.media.filter(
        (m) => m && typeof m === "object" && typeof m.url === "string"
      ) : [],
      favorite: r.favorite === true,
      pinned: r.pinned === true,
      note: str(r.note),
      quickGone: r.quickGone === true,
      readLater: r.readLater === true
    };
  }
  async function importAll(json) {
    const parsed = JSON.parse(json);
    const posts = Array.isArray(parsed.posts) ? parsed.posts : [];
    let n = 0;
    const seenIds = /* @__PURE__ */ new Set();
    for (const raw of posts) {
      const p = sanitizeRecord(raw);
      if (!p || seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      const existing = await getPost(p.id).catch(() => void 0);
      await putPost(
        existing ? {
          ...p,
          favorite: existing.favorite || p.favorite,
          pinned: existing.pinned || p.pinned,
          note: existing.note || p.note,
          readLater: existing.readLater || p.readLater
        } : { ...p, capturedAt: Date.now() }
      );
      n += 1;
    }
    return n;
  }

  // src/ui/posts-view.ts
  var filter = "all";
  var sort = "captured";
  var query = "";
  var POSTS_PAGE_SIZE = 50;
  function matches(post) {
    if (filter === "favorite" && !post.favorite) return false;
    if (filter === "pinned" && !post.pinned) return false;
    if (filter === "quick" && !post.quickGone) return false;
    if (filter === "note" && !post.note) return false;
    if (filter === "readLater" && !post.readLater) return false;
    if (!query) return true;
    const q = query.toLowerCase();
    const has = (v) => typeof v === "string" && v.toLowerCase().includes(q);
    return has(post.text) || has(post.author) || has(post.handle) || has(post.note);
  }
  function sortPosts(posts) {
    const seenKeys = /* @__PURE__ */ new Set();
    const deduped = posts.filter((post) => {
      const key = post.text.trim() ? `id:${post.id}` : `empty:${post.handle}:${post.media?.[0]?.url || post.createdAt}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });
    return deduped.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sort === "author") return a.author.localeCompare(b.author);
      return b.capturedAt - a.capturedAt;
    });
  }
  function escapeRegExp2(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function highlightText(text) {
    const words = getSettings().filter.highlightWords.map((w) => w.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
    if (words.length === 0) return escapeHtml(text);
    const re = new RegExp(words.map(escapeRegExp2).join("|"), "gi");
    let out = "";
    let last = 0;
    for (const m of text.matchAll(re)) {
      out += escapeHtml(text.slice(last, m.index));
      out += `<mark class="omx-mark">${escapeHtml(m[0])}</mark>`;
      last = m.index + m[0].length;
    }
    out += escapeHtml(text.slice(last));
    return out;
  }
  function itemElement(post, refresh) {
    const item = document.createElement("div");
    item.className = "omx-item";
    item.dataset.postId = post.id;
    const displayName = post.author || post.handle || "unknown";
    const initial = escapeHtml(
      Array.from(displayName.replace(/^@/, ""))[0]?.toUpperCase() || "?"
    );
    const thumb = post.media?.find((m) => m.thumb || m.url);
    const thumbUrl = thumb?.thumb || thumb?.url || "";
    const safeThumb = /^https:\/\//.test(thumbUrl) ? thumbUrl : "";
    const icon = (paths, filled = false) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block">${paths}</svg>`;
    const icons = {
      favorite: icon(
        '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
        post.favorite
      ),
      pin: icon(
        '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
        post.pinned
      ),
      readLater: icon(
        '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
        !!post.readLater
      ),
      note: icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
      open: icon('<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 13.5V20H4V5h6.5"/>'),
      delete: icon(
        '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>'
      )
    };
    const actBtn = (act, label, svg, active) => `<button class="omx-icon-btn" data-act="${act}"${active === void 0 ? "" : ` data-active="${active}"`} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${svg}</button>`;
    const timeTitle = post.createdAt > 0 ? `发帖 ${formatDateTime(post.createdAt)} · 最近浏览 ${formatDateTime(post.capturedAt)}` : `最近浏览 ${formatDateTime(post.capturedAt)}`;
    item.innerHTML = `
    <div class="omx-item-main">
      <div class="omx-item-head">
        <span aria-hidden="true" style="flex:none;width:22px;height:22px;border-radius:50%;display:inline-grid;place-items:center;background:var(--omx-surface-2);color:var(--omx-muted);font-size:11px;font-weight:700">${initial}</span>
        <span class="omx-author">${escapeHtml(displayName)}</span>
        ${post.handle && post.handle !== displayName ? `<span class="omx-handle">@${escapeHtml(post.handle)}</span>` : ""}
        <span class="omx-time" title="${escapeHtml(timeTitle)}">${formatRelativeTime(post.capturedAt)}</span>
      </div>
      <p class="omx-text">${highlightText(post.text.trim() || (post.media?.length ? `[${post.media[0].kind === "image" ? "图片" : post.media[0].kind === "video" ? "视频" : "媒体"}]` : "（引用 / 投票 / 链接帖，无正文，点击打开原帖查看）"))}</p>
      ${safeThumb ? `<img src="${escapeHtml(safeThumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="display:block;max-width:180px;max-height:120px;border-radius:10px;margin-top:6px;object-fit:cover">` : ""}
      ${post.note ? `<div class="omx-note">${escapeHtml(post.note)}</div>` : ""}
    </div>
    <div class="omx-item-actions">
      ${actBtn("favorite", t(post.favorite ? "posts.unfavorite" : "posts.favorite"), icons.favorite, post.favorite)}
      ${actBtn("pin", t(post.pinned ? "posts.unpin" : "posts.pin"), icons.pin, post.pinned)}
      ${actBtn("readLater", t("posts.filter.readLater"), icons.readLater, !!post.readLater)}
      ${actBtn("note", t("posts.note"), icons.note)}
      ${actBtn("open", t("posts.open"), icons.open)}
      ${actBtn("delete", t("posts.delete"), icons.delete)}
    </div>
  `;
    item.querySelector("img")?.addEventListener("error", (event) => {
      event.target.remove();
    });
    item.querySelectorAll(".omx-icon-btn").forEach((btn) => {
      if (!btn.getAttribute("aria-label") && btn.title) btn.setAttribute("aria-label", btn.title);
      btn.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const act = btn.dataset.act;
        try {
          const fresh = await getPost(post.id).catch(() => void 0) || post;
          if (act === "favorite") {
            await putPost({ ...fresh, favorite: !fresh.favorite });
            refresh();
          } else if (act === "pin") {
            await putPost({ ...fresh, pinned: !fresh.pinned });
            refresh();
          } else if (act === "readLater") {
            await putPost({ ...fresh, readLater: !fresh.readLater });
            refresh();
          } else if (act === "note") {
            const note = window.prompt(t("posts.note.placeholder"), fresh.note);
            if (note !== null) {
              await putPost({ ...fresh, note });
              refresh();
            }
          } else if (act === "open") {
            if (/^https?:\/\//.test(fresh.url)) window.open(fresh.url, "_blank", "noopener");
          } else if (act === "delete") {
            await deletePost(post.id);
            toast(t("posts.deleted"));
            refresh();
          }
        } catch (err2) {
          console.error("[Oh My X] record action failed", err2);
          toast(t("toast.failed"));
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
    search.setAttribute("aria-label", t("posts.search"));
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
        void refresh(true);
      });
      chips.appendChild(chip);
    }
    const sortRow = document.createElement("div");
    sortRow.className = "omx-toolbar";
    const sortSelect = document.createElement("select");
    sortSelect.className = "omx-select";
    sortSelect.setAttribute("aria-label", t("posts.sort.viewed"));
    sortSelect.innerHTML = `
    <option value="captured">${t("posts.sort.viewed")}</option>
    <option value="author">${t("posts.sort.author")}</option>
  `;
    sortSelect.value = sort;
    sortSelect.addEventListener("change", () => {
      sort = sortSelect.value;
      void refresh(true);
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
        try {
          const n = await importAll(await file.text());
          toast(`${t("toast.saved")} (${n})`);
          cachedAll = null;
          void refresh(true);
        } catch (err2) {
          console.error("[Oh My X] import failed", err2);
          toast(t("toast.failed"));
        }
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
      await clearPosts();
      toast(t("posts.cleared"));
      cachedAll = null;
      void refresh(true);
    });
    sortRow.append(sortSelect, exportBtn, importBtn, clearBtn);
    let cachedAll = null;
    let visibleCount = POSTS_PAGE_SIZE;
    let refreshSeq = 0;
    function scrollContainer() {
      for (let el = wrap.parentElement; el; el = el.parentElement) {
        if (el.classList.contains("omx-body")) return el;
        const overflowY = getComputedStyle(el).overflowY;
        if (overflowY === "auto" || overflowY === "scroll") return el;
      }
      return null;
    }
    function captureView() {
      const scroller = scrollContainer();
      const active = document.activeElement;
      const inList = active instanceof HTMLElement && list.contains(active);
      const item = inList ? active.closest(".omx-item") : null;
      const items = Array.from(list.querySelectorAll(".omx-item"));
      return {
        scroller,
        scrollTop: scroller?.scrollTop ?? 0,
        scrollLeft: scroller?.scrollLeft ?? 0,
        postId: item?.dataset.postId ?? null,
        act: inList ? active.dataset.act ?? null : null,
        itemIndex: item ? items.indexOf(item) : -1,
        itemCount: items.length,
        loadMore: inList && active.classList.contains("omx-load-more")
      };
    }
    function restoreView(view) {
      if (!view) {
        const scroller = scrollContainer();
        if (scroller) scroller.scrollTop = 0;
        return;
      }
      const items = Array.from(list.querySelectorAll(".omx-item"));
      const actionButton = (item) => item?.querySelector(
        view.act ? `[data-act="${view.act}"]` : ".omx-icon-btn"
      ) ?? null;
      let target = null;
      if (view.postId) {
        target = actionButton(
          items.find((item) => item.dataset.postId === view.postId)
        );
      }
      if (!target && view.itemIndex >= 0 && items.length > 0) {
        target = actionButton(
          items[Math.min(view.itemIndex, items.length - 1)]
        );
      }
      if (!target && view.loadMore) {
        target = list.querySelector(".omx-load-more") ?? // No more pages: land on the first newly revealed item.
        actionButton(items[view.itemCount]);
      }
      if (!target && (view.postId || view.loadMore)) {
        target = list.querySelector(".omx-load-more") ?? (toolbar.style.display !== "none" ? search : null) ?? list;
        if (target === list) list.tabIndex = -1;
      }
      if (target && document.activeElement !== target) {
        target.focus({ preventScroll: true });
      }
      if (view.scroller) {
        view.scroller.scrollTop = view.scrollTop;
        view.scroller.scrollLeft = view.scrollLeft;
      }
    }
    async function refresh(resetPage = false) {
      if (resetPage) visibleCount = POSTS_PAGE_SIZE;
      const seq = ++refreshSeq;
      let preserved = null;
      let captured = false;
      try {
        if (!cachedAll) cachedAll = await getAllPosts();
        if (seq !== refreshSeq) return;
        preserved = resetPage ? null : captureView();
        captured = true;
        list.innerHTML = "";
        const shown = sortPosts(cachedAll.filter(matches));
        const page = shown.slice(0, visibleCount);
        count.textContent = shown.length > page.length ? t("posts.showing", { n: shown.length, m: page.length }) : t("posts.count", { n: shown.length });
        const noRecords = cachedAll.length === 0;
        toolbar.style.display = noRecords ? "none" : "";
        chips.style.display = noRecords ? "none" : "";
        if (shown.length === 0) {
          const empty = document.createElement("div");
          empty.className = "omx-empty-state";
          empty.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4z"/><path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg><div class="omx-empty-title"></div><div class="omx-empty-desc"></div>';
          empty.querySelector(".omx-empty-title").textContent = t("posts.emptyTitle");
          empty.querySelector(".omx-empty-desc").textContent = t("posts.empty");
          list.appendChild(empty);
          restoreView(preserved);
          return;
        }
        for (const post of page) {
          list.appendChild(
            itemElement(post, () => {
              cachedAll = null;
              void refresh();
            })
          );
        }
        if (shown.length > page.length) {
          const more = document.createElement("button");
          more.type = "button";
          more.className = "omx-btn omx-load-more";
          more.textContent = t("posts.loadMore", { n: shown.length - page.length });
          more.addEventListener("click", () => {
            visibleCount += POSTS_PAGE_SIZE;
            void refresh();
          });
          list.appendChild(more);
        }
        restoreView(preserved);
      } catch (err2) {
        console.error("[Oh My X] failed to load posts", err2);
        count.textContent = "";
        const empty = document.createElement("div");
        empty.className = "omx-empty";
        empty.textContent = "本地数据库不可用，记录功能已暂停。";
        list.appendChild(empty);
        if (captured) restoreView(preserved);
      }
    }
    search.addEventListener("input", () => {
      query = search.value.trim();
      void refresh(true);
    });
    const stickyHead = document.createElement("div");
    stickyHead.style.cssText = "position:sticky;top:-10px;z-index:2;background:var(--omx-glass-bg);padding-top:10px;margin-top:-10px";
    stickyHead.append(toolbar, chips);
    wrap.append(stickyHead, sortRow, count, list);
    await refresh();
    return wrap;
  }

  // src/ui/layout-editor.ts
  var MIN_LEFT = 160;
  var MIN_CENTER = 400;
  var MIN_RIGHT = 160;
  var MAX_RIGHT_GAP = 400;
  var MAX_LEFT = 500;
  var MAX_CENTER = 1400;
  var MAX_RIGHT = 700;
  var DRAG_STEP = 0.5;
  var DRAG_FINE_STEP = 0.1;
  var DRAG_KEY_STEP = 1;
  var pctOf = (px) => px / window.innerWidth * 100;
  var minLeftPct = () => Math.ceil(pctOf(MIN_LEFT));
  var minCenterPct = () => Math.ceil(pctOf(MIN_CENTER));
  var minRightPct = () => Math.ceil(pctOf(MIN_RIGHT));
  var maxLeftPct = () => Math.floor(pctOf(MAX_LEFT));
  var maxCenterPct = () => Math.floor(pctOf(MAX_CENTER));
  var maxRightPct = () => Math.floor(pctOf(MAX_RIGHT));
  function createLayoutEditor(onChange) {
    const wrap = document.createElement("div");
    wrap.className = "omx-layout-editor";
    const hint = document.createElement("div");
    hint.className = "omx-layout-editor-hint";
    hint.textContent = t("settings.layout.editor");
    const stage = document.createElement("div");
    stage.className = "omx-stage";
    wrap.append(hint, stage);
    function setPct(key, v, extra) {
      const s = getSettings().layout;
      const clamped = Math.min(100, Math.max(0, Math.round(v)));
      const keys = ["leftPct", "centerPct", "rightPct"];
      const others = keys.filter((k) => k !== key);
      const otherSum = s[others[0]] + s[others[1]];
      const rest = 100 - clamped;
      let a;
      let b;
      if (otherSum <= 0) {
        a = Math.round(rest / 2);
        b = rest - a;
      } else {
        a = Math.round(s[others[0]] / otherSum * rest);
        b = rest - a;
      }
      const patch = {};
      patch[key] = clamped;
      patch[others[0]] = a;
      patch[others[1]] = b;
      patchSection("layout", { ...patch, ...extra });
    }
    function isCenterFill() {
      const s = getSettings().layout;
      return s.centerFill !== false && !s.fullWidth && !s.hideSidebar;
    }
    function derivedCenter() {
      const s = getSettings().layout;
      return Math.min(100, Math.max(0, 100 - s.leftPct - s.rightPct));
    }
    function currentWidth(key) {
      const s = getSettings().layout;
      return key === "left" ? s.leftPct : key === "right" ? s.rightPct : isCenterFill() ? derivedCenter() : s.centerPct;
    }
    function commitWidth(key, raw) {
      const v = Math.round(Number(raw));
      if (!Number.isFinite(v)) {
        render();
        return;
      }
      const bound = (lo, hi) => clamp(v, Math.min(lo, 100), Math.min(Math.max(hi, lo), 100));
      if (key === "left") setPct("leftPct", bound(minLeftPct(), maxLeftPct()));
      else if (key === "right") setPct("rightPct", bound(minRightPct(), maxRightPct()));
      else if (key === "center") {
        const c = bound(minCenterPct(), maxCenterPct());
        setPct("centerPct", c, { centerFill: false });
      }
      render();
    }
    const makeLane = (key, label, canHide) => {
      const el = document.createElement("div");
      el.className = "omx-lane";
      el.dataset.lane = key;
      const name = document.createElement("div");
      name.className = "omx-lane-name";
      name.textContent = label;
      const num = document.createElement("input");
      num.type = "number";
      num.className = "omx-lane-num";
      num.setAttribute("aria-label", label);
      num.addEventListener("pointerdown", (event) => event.stopPropagation());
      num.addEventListener("click", (event) => event.stopPropagation());
      num.addEventListener("change", () => commitWidth(key, num.value));
      num.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commitWidth(key, num.value);
          num.blur();
        }
        if (event.key === "Escape") {
          num.value = String(currentWidth(key));
          num.blur();
        }
        event.stopPropagation();
      });
      const numWrap = document.createElement("div");
      numWrap.className = "omx-lane-numwrap";
      const pct = document.createElement("span");
      pct.className = "omx-lane-pct";
      pct.textContent = "%";
      numWrap.append(num, pct);
      el.append(name, numWrap);
      if (canHide) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "omx-lane-hide";
        btn.textContent = "⊘";
        btn.title = key === "left" ? t("settings.layout.hideLeft") : t("settings.layout.hideSidebar");
        btn.setAttribute("aria-label", btn.title);
        btn.addEventListener("click", (event) => {
          event.stopPropagation();
          if (key === "left") patchSection("layout", { hideLeft: !getSettings().layout.hideLeft });
          else patchSection("layout", { hideSidebar: !getSettings().layout.hideSidebar });
          render();
          onChange?.(getSettings().layout);
        });
        el.append(btn);
      }
      return { el, num };
    };
    const left = makeLane("left", "左", true);
    const center = makeLane("center", "中", false);
    const right = makeLane("right", "右", true);
    const gapVal = document.createElement("div");
    gapVal.className = "omx-lane-val";
    const gap = { el: document.createElement("div"), val: gapVal };
    gap.el.className = "omx-lane omx-lane-gap";
    const gapName = document.createElement("div");
    gapName.className = "omx-lane-name";
    gapName.textContent = "边距";
    gap.el.append(gapName, gapVal);
    const d1 = document.createElement("div");
    d1.className = "omx-divider";
    d1.tabIndex = 0;
    d1.setAttribute("role", "separator");
    d1.setAttribute("aria-orientation", "vertical");
    d1.title = t("settings.layout.divider.reset");
    const d2 = document.createElement("div");
    d2.className = "omx-divider";
    d2.tabIndex = 0;
    d2.setAttribute("role", "separator");
    d2.setAttribute("aria-orientation", "vertical");
    d2.title = t("settings.layout.divider.reset");
    stage.append(left.el, d1, center.el, d2, right.el, gap.el);
    const snapshot = {
      layout: { ...getSettings().layout },
      reading: {
        contentWidth: getSettings().reading.contentWidth,
        contentFollowCenter: getSettings().reading.contentFollowCenter
      }
    };
    const foot = document.createElement("div");
    foot.className = "omx-layout-editor-foot";
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "omx-btn";
    undoBtn.textContent = t("settings.layout.undo");
    undoBtn.addEventListener("click", () => {
      patchSection("layout", { ...snapshot.layout });
      patchSection("reading", { ...snapshot.reading });
      render();
      onChange?.(getSettings().layout);
    });
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "omx-btn";
    resetBtn.textContent = t("settings.layout.resetLayout");
    resetBtn.addEventListener("click", () => {
      patchSection("layout", { ...DEFAULT_LAYOUT_PCTS });
      patchSection("reading", { contentWidth: DEFAULT_SETTINGS.reading.contentWidth, contentFollowCenter: true });
      render();
    });
    const totalEl = document.createElement("span");
    totalEl.className = "omx-layout-editor-total";
    foot.append(undoBtn, resetBtn, totalEl);
    wrap.append(foot);
    let drag2 = null;
    let pending2 = null;
    let saveTimer = null;
    function flashSave() {
      if (pending2) {
        const patch = pending2;
        pending2 = null;
        patchSection("layout", patch);
      }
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
      const total = (showLeft ? s.leftPct : 0) + s.centerPct + (showRight ? s.rightPct : pctOf(s.rightGap));
      return W / (total || 1);
    }
    function render(override) {
      const s = getSettings().layout;
      wrap.style.opacity = s.fullWidth ? ".45" : "";
      stage.style.pointerEvents = s.fullWidth ? "none" : "";
      const l = override?.left ?? s.leftPct;
      const c = override?.center ?? (isCenterFill() ? derivedCenter() : s.centerPct);
      const r = override?.right ?? s.rightPct;
      const g = override?.gap ?? s.rightGap;
      const showLeft = !s.hideLeft;
      const showRight = !s.hideSidebar;
      left.el.style.display = showLeft ? "" : "none";
      d1.style.display = showLeft ? "" : "none";
      right.el.style.display = showRight ? "" : "none";
      gap.el.style.display = showRight ? "none" : "";
      d2.style.display = "";
      const W = stage.clientWidth || 344;
      const setLane = (lane, v) => {
        if (lane.num && document.activeElement !== lane.num) lane.num.value = String(Math.round(v));
      };
      if (showRight) {
        const sum = (showLeft ? l : 0) + c + r || 1;
        const scale2 = Math.max(0, W - (showLeft ? 28 : 14)) / sum;
        if (showLeft) left.el.style.flex = `0 0 ${(l * scale2).toFixed(2)}px`;
        center.el.style.flex = `0 0 ${(c * scale2).toFixed(2)}px`;
        right.el.style.flex = `0 0 ${(r * scale2).toFixed(2)}px`;
        setLane(left, l);
        setLane(center, c);
        setLane(right, r);
      } else {
        const gapPct = pctOf(g);
        const sum = (showLeft ? l : 0) + c + gapPct || 1;
        const scale2 = W / sum;
        if (showLeft) left.el.style.flex = `0 0 ${(l * scale2).toFixed(2)}px`;
        gap.el.style.flex = `0 0 ${(gapPct * scale2).toFixed(2)}px`;
        center.el.style.flex = "1 1 auto";
        setLane(left, l);
        setLane(center, c);
        if (gap.val) gap.val.textContent = `${Math.round(g)}px`;
      }
      totalEl.textContent = `合计 ${Math.round(l + c + r)}%`;
      d1.setAttribute("aria-valuenow", String(Math.round(l)));
      d2.setAttribute("aria-valuenow", String(Math.round(c)));
    }
    function startDrag(which) {
      return (event) => {
        event.preventDefault();
        const s = getSettings().layout;
        drag2 = {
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
          origGap: s.rightGap
        };
        (which === 1 ? d1 : d2).classList.add("is-dragging");
        stage.setPointerCapture?.(event.pointerId);
      };
    }
    d1.addEventListener("pointerdown", startDrag(1));
    d2.addEventListener("pointerdown", startDrag(2));
    const snap = (v, step2) => Math.round(v / step2) * step2;
    const GAP_DRAG_STEP = 5;
    const GAP_DRAG_FINE_STEP = 1;
    const applyDragDelta = (which, dx, fine) => {
      const s = getSettings().layout;
      const showRight = !s.hideSidebar;
      const step2 = fine ? DRAG_FINE_STEP : DRAG_STEP;
      const centerFloor = Math.min(Math.max(minCenterPct(), 30), 60);
      const sideValue = (raw, loPx, absMax, hiWanted) => {
        const lo = Math.min(loPx, absMax);
        const hi = Math.min(absMax, Math.max(lo, hiWanted));
        return clamp(raw, lo, hi);
      };
      if (which === 1) {
        if (isCenterFill()) {
          const newLeft2 = sideValue(
            snap(drag2.origLeft + dx, step2),
            minLeftPct(),
            Math.max(0, 100 - drag2.origRight - 10),
            Math.min(40, 100 - centerFloor - drag2.origRight)
          );
          drag2.left = Math.round(newLeft2 * 10) / 10;
          scheduleSave({ leftPct: drag2.left });
          render({
            left: drag2.left,
            center: Math.max(0, 100 - drag2.left - drag2.right),
            right: drag2.right,
            gap: drag2.gap
          });
          return;
        }
        const pair = drag2.origLeft + drag2.origCenter;
        const newLeft = sideValue(
          snap(drag2.origLeft + dx, step2),
          minLeftPct(),
          Math.max(0, pair - 10),
          Math.min(40, pair - centerFloor)
        );
        drag2.left = Math.round(newLeft * 10) / 10;
        drag2.center = Math.round((pair - drag2.left) * 10) / 10;
        scheduleSave({ leftPct: drag2.left, centerPct: drag2.center });
        render({ left: drag2.left, center: drag2.center, right: drag2.right, gap: drag2.gap });
      } else if (showRight) {
        if (isCenterFill()) {
          const newRight2 = sideValue(
            snap(drag2.origRight - dx, step2),
            minRightPct(),
            Math.max(0, 100 - drag2.origLeft - 10),
            Math.min(40, 100 - centerFloor - drag2.origLeft)
          );
          drag2.right = Math.round(newRight2 * 10) / 10;
          scheduleSave({ rightPct: drag2.right });
          render({
            left: drag2.left,
            center: Math.max(0, 100 - drag2.left - drag2.right),
            right: drag2.right,
            gap: drag2.gap
          });
          return;
        }
        const pair = drag2.origCenter + drag2.origRight;
        const newRight = sideValue(
          snap(drag2.origRight - dx, step2),
          minRightPct(),
          Math.max(0, pair - 10),
          Math.min(40, pair - centerFloor)
        );
        drag2.right = Math.round(newRight * 10) / 10;
        drag2.center = Math.round((pair - drag2.right) * 10) / 10;
        scheduleSave({ centerPct: drag2.center, rightPct: drag2.right });
        render({ left: drag2.left, center: drag2.center, right: drag2.right, gap: drag2.gap });
      } else {
        const dxPx = dx / 100 * window.innerWidth;
        const gapStep = fine ? GAP_DRAG_FINE_STEP : GAP_DRAG_STEP;
        drag2.gap = Math.round(clamp(snap(drag2.origGap - dxPx, gapStep), 0, MAX_RIGHT_GAP));
        scheduleSave({ rightGap: drag2.gap });
        render({ left: drag2.left, center: drag2.center, right: drag2.right, gap: drag2.gap });
      }
    };
    let moveRaf = 0;
    let lastMove = null;
    stage.addEventListener("pointermove", (event) => {
      if (!drag2) return;
      lastMove = event;
      if (moveRaf) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        if (!drag2 || !lastMove) return;
        const dx = (lastMove.clientX - drag2.startX) / drag2.scale;
        if (Math.abs(lastMove.clientX - drag2.startX) > 2) drag2.moved = true;
        applyDragDelta(drag2.which, dx, lastMove.shiftKey);
      });
    });
    const onEscapeCapture = (event) => {
      if (!wrap.isConnected && !drag2) {
        document.removeEventListener("keydown", onEscapeCapture, true);
        return;
      }
      if (event.key !== "Escape" || !drag2 || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      const start2 = drag2;
      drag2 = null;
      lastMove = null;
      if (moveRaf) {
        cancelAnimationFrame(moveRaf);
        moveRaf = 0;
      }
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      d1.classList.remove("is-dragging");
      d2.classList.remove("is-dragging");
      pending2 = null;
      patchSection("layout", {
        leftPct: start2.origLeft,
        centerPct: start2.origCenter,
        rightPct: start2.origRight,
        rightGap: start2.origGap
      });
      render();
    };
    document.addEventListener("keydown", onEscapeCapture, true);
    const keyAdjust = (which, event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const s = getSettings().layout;
      drag2 = {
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
        origGap: s.rightGap
      };
      const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? DRAG_FINE_STEP : DRAG_KEY_STEP);
      applyDragDelta(which, delta, event.shiftKey);
      flashSave();
      drag2 = null;
      render();
    };
    d1.addEventListener("keydown", (event) => keyAdjust(1, event));
    d2.addEventListener("keydown", (event) => keyAdjust(2, event));
    const resetLayout = () => {
      patchSection("layout", { ...DEFAULT_LAYOUT_PCTS });
      patchSection("reading", { contentWidth: DEFAULT_SETTINGS.reading.contentWidth, contentFollowCenter: true });
      render();
    };
    d1.addEventListener("dblclick", resetLayout);
    d2.addEventListener("dblclick", resetLayout);
    const endDrag = () => {
      if (!drag2) return;
      drag2 = null;
      d1.classList.remove("is-dragging");
      d2.classList.remove("is-dragging");
      flashSave();
      render();
    };
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    const offEditor = onSettingsChange(() => {
      if (!wrap.isConnected) {
        offEditor();
        return;
      }
      if (!drag2) render();
    });
    let disposed = false;
    wrap.omxDispose = () => {
      if (disposed) return;
      disposed = true;
      offEditor();
      document.removeEventListener("keydown", onEscapeCapture, true);
      drag2 = null;
      lastMove = null;
      if (moveRaf) cancelAnimationFrame(moveRaf);
      if (saveTimer) clearTimeout(saveTimer);
      pending2 = null;
    };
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
        reading: { ...cur.reading, fontSize: 16, lineHeight: 1.75, fontFamily: "system", contentWidth: 620, contentFollowCenter: false },
        layout: { ...cur.layout, enabled: true, hideSidebar: true, hideMetrics: true }
      });
    } else {
      saveSettings({
        ...cur,
        reading: { ...cur.reading, fontSize: 0, lineHeight: 1.6, fontFamily: "system", contentWidth: 600, contentFollowCenter: false },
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
  function switchRow(label, checked, onChange, keywords) {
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
    input.setAttribute("aria-label", label);
    if (keywords) row.dataset.keywords = keywords;
    input.addEventListener("change", () => onChange(input.checked));
    const knob = document.createElement("span");
    sw.append(input, knob);
    row.append(labelEl, sw);
    return row;
  }
  function rangeRow(label, value, min, max, step2, format, onChange) {
    const row = document.createElement("div");
    row.className = "omx-row";
    const labelEl = document.createElement("span");
    labelEl.className = "omx-row-label";
    labelEl.textContent = label;
    const snap = (v) => {
      const snapped = min + Math.round((v - min) / step2) * step2;
      const clamped = Math.min(max, Math.max(min, snapped));
      return Math.round(clamped * 1e3) / 1e3;
    };
    const input = document.createElement("input");
    input.type = "range";
    input.className = "omx-range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step2);
    input.value = String(snap(value));
    input.setAttribute("aria-label", label);
    const out = document.createElement("span");
    out.className = "omx-range-value";
    out.textContent = format(snap(value));
    input.addEventListener("input", () => {
      out.textContent = format(Number(input.value));
    });
    input.addEventListener("change", () => onChange(Number(input.value)));
    const rangeRowEl = row;
    rangeRowEl.syncValue = (v) => {
      if (document.activeElement !== input) input.value = String(snap(v));
      out.textContent = format(snap(v));
    };
    row.append(labelEl, input, out);
    return rangeRowEl;
  }
  function selectRow(label, value, options, onChange, keywords) {
    const row = document.createElement("div");
    row.className = "omx-row";
    const labelEl = document.createElement("span");
    labelEl.className = "omx-row-label";
    labelEl.textContent = label;
    const select = document.createElement("select");
    select.className = "omx-select";
    select.style.width = "auto";
    select.setAttribute("aria-label", label);
    if (keywords) row.dataset.keywords = keywords;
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
  function textAreaRow(label, value, onChange, keywords) {
    const wrap = document.createElement("div");
    wrap.className = "omx-textarea-row";
    if (keywords) wrap.dataset.keywords = keywords;
    const labelEl = document.createElement("div");
    labelEl.className = "omx-row-hint";
    labelEl.textContent = label;
    const area = document.createElement("textarea");
    area.className = "omx-textarea";
    area.value = value;
    area.setAttribute("aria-label", label);
    area.addEventListener(
      "change",
      () => onChange(
        area.value.split("\n").map((v) => v.trim()).filter(Boolean)
      )
    );
    wrap.append(labelEl, area);
    return wrap;
  }
  function rawTextAreaRow(label, value, onChange, keywords) {
    const wrap = document.createElement("div");
    wrap.className = "omx-textarea-row";
    if (keywords) wrap.dataset.keywords = keywords;
    const labelEl = document.createElement("div");
    labelEl.className = "omx-row-hint";
    labelEl.textContent = label;
    const area = document.createElement("textarea");
    area.className = "omx-textarea";
    area.value = value;
    area.setAttribute("aria-label", label);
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
    input.setAttribute("aria-label", label);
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
  function buildCustomJsSection(onRun) {
    const s = getSettings();
    const customJs = section(t("settings.section.customJs"));
    const customJsUrl = document.createElement("input");
    customJsUrl.type = "url";
    customJsUrl.className = "omx-input";
    customJsUrl.placeholder = "https://raw.githubusercontent.com/…/custom.js";
    customJsUrl.setAttribute("aria-label", t("settings.customJs.url"));
    customJsUrl.value = s.customJs.url || "";
    customJsUrl.style.flex = "1";
    customJsUrl.style.minWidth = "0";
    customJsUrl.style.width = "auto";
    customJsUrl.addEventListener("change", () => patchSection("customJs", { url: customJsUrl.value.trim() }));
    const customJsUrlRow = document.createElement("div");
    customJsUrlRow.className = "omx-row";
    const customJsUrlLabel = document.createElement("span");
    customJsUrlLabel.className = "omx-row-label";
    customJsUrlLabel.textContent = t("settings.customJs.url");
    customJsUrlRow.append(customJsUrlLabel, customJsUrl);
    const customJsCode = rawTextAreaRow(
      t("settings.customJs.code"),
      s.customJs.code || "",
      (v) => patchSection("customJs", { code: v }),
      "自定义 JS 代码 custom js code 脚本"
    );
    const customJsRun = document.createElement("button");
    customJsRun.type = "button";
    customJsRun.className = "omx-btn";
    customJsRun.textContent = t("settings.customJs.run");
    customJsRun.addEventListener("click", () => {
      patchSection("customJs", {
        url: customJsUrl.value.trim(),
        code: customJsCode.querySelector("textarea")?.value || ""
      });
      void runCustomJs(true).then((res) => {
        if (onRun) onRun(res || { ok: false, error: "" });
      });
    });
    customJsRun.style.marginTop = "6px";
    const customJsHint = document.createElement("div");
    customJsHint.className = "omx-row-hint";
    customJsHint.textContent = t("settings.customJs.hint");
    customJs.append(
      switchRow(
        t("settings.customJs.enabled"),
        s.customJs.enabled === true,
        (v) => patchSection("customJs", { enabled: v })
      ),
      customJsUrlRow,
      customJsCode,
      customJsRun,
      customJsHint
    );
    return customJs;
  }
  function renderCustomJsView() {
    const wrap = document.createElement("div");
    const status = document.createElement("div");
    status.className = "omx-row-hint";
    status.textContent = "";
    const sec = buildCustomJsSection((res) => {
      status.textContent = res.ok ? `${t("settings.customJs.ran")} ${(/* @__PURE__ */ new Date()).toLocaleTimeString()}` : `${t("settings.customJs.failed")}: ${res.error || ""}`;
    });
    const area = sec.querySelector("textarea");
    if (area) area.style.minHeight = "220px";
    wrap.append(sec, status);
    return wrap;
  }
  function renderSettingsView() {
    const s = getSettings();
    const wrap = document.createElement("div");
    const cleanups = [];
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
    search.setAttribute("aria-label", t("settings.search"));
    search.style.marginBottom = "8px";
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      wrap.querySelectorAll(".omx-section").forEach((sec) => {
        if (sec === tools) return;
        let any = false;
        sec.querySelectorAll(".omx-row, .omx-textarea-row, .omx-layout-editor").forEach((row) => {
          const aria = [...row.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label") || "").join(" ");
          const haystack = `${row.textContent || ""} ${row.dataset.keywords || ""} ${aria}`.toLowerCase();
          const match = !q || haystack.includes(q);
          row.style.display = match ? "" : "none";
          if (match) any = true;
        });
        const title = sec.querySelector(".omx-section-title")?.textContent?.toLowerCase() || "";
        if (q && title.includes(q)) {
          sec.querySelectorAll(".omx-row, .omx-textarea-row, .omx-layout-editor").forEach((row) => {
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
    const effectiveContentWidth = () => {
      const cur = getSettings();
      if (cur.reading.contentFollowCenter !== false && cur.layout.enabled) {
        const centerPct = Math.max(0, 100 - cur.layout.leftPct - cur.layout.rightPct);
        return Math.round(window.innerWidth * centerPct / 100);
      }
      return cur.reading.contentWidth;
    };
    const readingContentRow = rangeRow(t("settings.reading.contentWidth"), effectiveContentWidth(), 420, 1600, 10, (v) => `${Math.round(v)}px`, (v) => patchSection("reading", { contentWidth: v }));
    const readingContentSlider = readingContentRow.querySelector("input[type='range']");
    if (readingContentSlider) readingContentSlider.disabled = s.reading.contentFollowCenter !== false;
    const reading = section(t("settings.section.reading"));
    reading.append(
      rangeRow(t("settings.reading.fontSize"), s.reading.fontSize, 0, 22, 1, (v) => v === 0 ? "跟随 X" : `${Math.max(10, v)}px`, (v) => patchSection("reading", { fontSize: v === 0 ? 0 : Math.max(10, v) })),
      rangeRow(t("settings.reading.lineHeight"), s.reading.lineHeight, 1.3, 2.2, 0.05, (v) => v.toFixed(2), (v) => patchSection("reading", { lineHeight: v })),
      selectRow(t("settings.reading.fontFamily"), s.reading.fontFamily, [
        ["system", t("settings.reading.font.system")],
        ["pingfang", "PingFang SC"],
        ["yahei", "Microsoft YaHei"],
        ["noto", "Noto Sans SC"],
        ["serif", t("settings.reading.font.serif")]
      ], (v) => patchSection("reading", { fontFamily: v })),
      readingContentRow,
      switchRow(t("settings.reading.contentFollow"), s.reading.contentFollowCenter !== false, (v) => {
        patchSection("reading", v ? { contentFollowCenter: true } : { contentFollowCenter: false });
        if (readingContentSlider) readingContentSlider.disabled = v;
      }),
      selectRow(t("settings.reading.theme"), s.reading.theme, [
        ["follow", t("settings.reading.theme.follow")],
        ["paper", t("settings.reading.theme.paper")],
        ["oled", t("settings.reading.theme.oled")]
      ], (v) => patchSection("reading", { theme: v })),
      switchRow(t("settings.reading.focus"), s.reading.focusMode, (v) => patchSection("reading", { focusMode: v }))
    );
    const eyeCare = section(t("settings.section.eyeCare"));
    const eyeOpacityRow = rangeRow(
      t("settings.eyeCare.opacity"),
      s.eyeCare.opacities?.[s.eyeCare.mode] ?? 0.3,
      0,
      0.8,
      0.05,
      (v) => `${Math.round(v * 100)}%`,
      (v) => {
        const cur = getSettings().eyeCare;
        patchSection("eyeCare", { opacities: { ...cur.opacities, [cur.mode]: v } });
      }
    );
    const offEye = onSettingsChange((settings) => {
      if (!eyeOpacityRow.isConnected) {
        offEye();
        return;
      }
      eyeOpacityRow.syncValue(settings.eyeCare.opacities?.[settings.eyeCare.mode] ?? 0.3);
    });
    cleanups.push(offEye);
    const eyeHint = document.createElement("div");
    eyeHint.className = "omx-row-hint";
    eyeHint.textContent = t("settings.eyeCare.hint");
    eyeCare.append(
      switchRow(t("settings.eyeCare.enabled"), s.eyeCare.enabled === true, (v) => patchSection("eyeCare", { enabled: v })),
      selectRow(t("settings.eyeCare.mode"), s.eyeCare.mode, [
        ["green", t("settings.eyeCare.mode.green")],
        ["yellow", t("settings.eyeCare.mode.yellow")],
        ["dark", t("settings.eyeCare.mode.dark")]
      ], (v) => patchSection("eyeCare", { mode: v })),
      eyeOpacityRow,
      eyeHint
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
      rawTextAreaRow(
        t("settings.appearance.customCss"),
        s.appearance.customCss,
        (v) => patchSection("appearance", { customCss: v }),
        "自定义 CSS custom css 样式 style"
      )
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
      switchRow(t("settings.filter.ads"), s.filter.ads, (v) => patchSection("filter", { ads: v }), "隐藏 广告 推广 hide ads promoted"),
      switchRow(t("settings.filter.adultSpam"), s.filter.adultSpam, (v) => patchSection("filter", { adultSpam: v }), "隐藏 成人 黄推 过滤 hide adult spam"),
      switchRow(t("settings.filter.forYou"), s.filter.hideForYouTimeline, (v) => patchSection("filter", { hideForYouTimeline: v })),
      switchRow(t("settings.filter.grok"), s.filter.hideGrokTweets, (v) => patchSection("filter", { hideGrokTweets: v })),
      switchRow(t("settings.filter.suggested"), s.filter.hideSuggestedContent, (v) => patchSection("filter", { hideSuggestedContent: v }), "隐藏 推荐 hide suggested"),
      selectRow(t("settings.filter.level"), s.filter.adultSpamLevel, [
        ["conservative", t("settings.filter.level.conservative")],
        ["standard", t("settings.filter.level.standard")],
        ["aggressive", t("settings.filter.level.aggressive")]
      ], (v) => patchSection("filter", { adultSpamLevel: v })),
      textAreaRow(t("settings.filter.whitelist"), s.filter.whitelist.join("\n"), (v) => patchSection("filter", { whitelist: v }), "白名单 whitelist 账号"),
      textAreaRow(
        t("settings.filter.blockWords"),
        s.filter.customBlockWords.join("\n"),
        (v) => patchSection("filter", { customBlockWords: v }),
        "屏蔽词 关键词 黑名单 block words blocked keywords"
      ),
      textAreaRow(t("settings.filter.excludeWords"), s.filter.excludeWords.join("\n"), (v) => patchSection("filter", { excludeWords: v }), "排除词 exclude words"),
      selectRow(
        t("settings.filter.retweets"),
        s.filter.retweets,
        [
          ["show", t("settings.mode.show")],
          ["hide", t("settings.mode.hide")]
        ],
        (v) => patchSection("filter", { retweets: v }),
        "隐藏 转推 转帖 hide retweets"
      ),
      selectRow(
        t("settings.filter.quotes"),
        s.filter.quoteTweets,
        [
          ["show", t("settings.mode.show")],
          ["dim", t("settings.mode.dim")],
          ["hide", t("settings.mode.hide")]
        ],
        (v) => patchSection("filter", { quoteTweets: v }),
        "隐藏 弱化 引用 hide dim quote"
      ),
      textAreaRow(t("settings.filter.highlight"), s.filter.highlightWords.join("\n"), (v) => patchSection("filter", { highlightWords: v }), "高亮词 highlight words"),
      selectRow(t("settings.filter.minEngagement"), String(s.filter.minEngagement), [
        ["0", t("settings.mode.off")],
        ["5", "5+"],
        ["20", "20+"],
        ["100", "100+"]
      ], (v) => patchSection("filter", { minEngagement: Number(v) }))
    );
    const hookRow = document.createElement("div");
    hookRow.className = "omx-row";
    const hookLabel = document.createElement("span");
    hookLabel.className = "omx-row-label";
    hookLabel.textContent = t("settings.hook.label");
    const hookValue = document.createElement("span");
    hookValue.className = "omx-hook-status";
    const renderHookStatus = () => {
      const { status, payloads } = getNetworkHookStatus();
      hookValue.textContent = status === "ok" ? t("settings.hook.ok", { n: payloads }) : status === "failed" ? t("settings.hook.failed") : t("settings.hook.pending");
      hookValue.dataset.state = status;
    };
    renderHookStatus();
    const offHook = onNetworkHookStatus(renderHookStatus);
    const hookCleanup = window.setInterval(() => {
      if (!hookRow.isConnected) {
        offHook();
        window.clearInterval(hookCleanup);
      }
    }, 5e3);
    cleanups.push(() => {
      offHook();
      window.clearInterval(hookCleanup);
    });
    hookRow.append(hookLabel, hookValue);
    filter2.append(hookRow);
    const download = section(t("settings.section.download"));
    download.append(
      switchRow(t("settings.download.enabled"), s.download.enabled, (v) => patchSection("download", { enabled: v })),
      switchRow(t("settings.download.images"), s.download.images, (v) => patchSection("download", { images: v })),
      switchRow(t("settings.download.videos"), s.download.videos, (v) => patchSection("download", { videos: v })),
      switchRow(t("settings.download.gifs"), s.download.gifs, (v) => patchSection("download", { gifs: v })),
      switchRow(t("settings.download.longPress"), s.download.longPressSelect, (v) => patchSection("download", { longPressSelect: v })),
      switchRow(t("settings.download.lightbox"), s.download.lightbox, (v) => patchSection("download", { lightbox: v })),
      switchRow(t("settings.download.silent"), s.download.silent, (v) => patchSection("download", { silent: v }))
    );
    const popup = section(t("settings.section.popup"));
    popup.append(
      switchRow(t("settings.popup.enabled"), s.popup?.enabled !== false, (v) => patchSection("popup", { enabled: v })),
      switchRow(t("settings.popup.autoExpand"), s.popup?.autoExpandShowMore === true, (v) => patchSection("popup", { autoExpandShowMore: v }))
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
    cleanups.push(
      () => editor.omxDispose?.()
    );
    function setPct(key, v, extra) {
      const s2 = getSettings().layout;
      const clamped = Math.min(100, Math.max(0, Math.round(v)));
      const keys = ["leftPct", "centerPct", "rightPct"];
      const others = keys.filter((k) => k !== key);
      const otherSum = s2[others[0]] + s2[others[1]];
      const rest = 100 - clamped;
      let a;
      let b;
      if (otherSum <= 0) {
        a = Math.round(rest / 2);
        b = rest - a;
      } else {
        a = Math.round(s2[others[0]] / otherSum * rest);
        b = rest - a;
      }
      const patch = {};
      patch[key] = clamped;
      patch[others[0]] = a;
      patch[others[1]] = b;
      patchSection("layout", { ...patch, ...extra });
    }
    const leftRow = rangeRow(t("settings.layout.left"), s.layout.leftPct, 0, 100, 1, (v) => `${v}%`, (v) => setPct("leftPct", v));
    const centerFillInitial = s.layout.centerFill !== false && !s.layout.fullWidth && !s.layout.hideSidebar;
    const centerRow = rangeRow(
      t("settings.layout.center"),
      centerFillInitial ? Math.max(0, 100 - s.layout.leftPct - s.layout.rightPct) : s.layout.centerPct,
      0,
      100,
      1,
      (v) => `${v}%`,
      (v) => {
        setPct("centerPct", v, { centerFill: false });
      }
    );
    const rightRow = rangeRow(t("settings.layout.right"), s.layout.rightPct, 0, 100, 1, (v) => `${v}%`, (v) => setPct("rightPct", v));
    const imageRow = rangeRow(t("settings.layout.image"), s.layout.imageScale, 0.1, 1.6, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => patchSection("layout", { imageScale: v }));
    const imageNum = document.createElement("input");
    imageNum.type = "number";
    imageNum.className = "omx-number";
    imageNum.min = "10";
    imageNum.max = "160";
    imageNum.step = "5";
    imageNum.value = String(Math.round(s.layout.imageScale * 100));
    imageNum.setAttribute("aria-label", t("settings.layout.image"));
    imageNum.addEventListener("change", () => {
      let pct = Math.round(Number(imageNum.value));
      if (!Number.isFinite(pct)) pct = Math.round(getSettings().layout.imageScale * 100);
      pct = Math.min(160, Math.max(10, pct));
      imageNum.value = String(pct);
      patchSection("layout", { imageScale: pct / 100 });
      imageRow.syncValue(pct / 100);
    });
    const imageSlider = imageRow.querySelector('input[type="range"]');
    imageSlider?.addEventListener("input", () => {
      imageNum.value = String(Math.round(Number(imageSlider.value) * 100));
    });
    const imageRowSync = imageRow.syncValue;
    imageRow.syncValue = (v) => {
      imageRowSync(v);
      if (document.activeElement !== imageNum) imageNum.value = String(Math.round(v * 100));
    };
    imageRow.append(imageNum);
    const maxHeightRow = rangeRow(t("settings.layout.imageMaxHeight"), s.layout.imageMaxHeight, 30, 100, 5, (v) => `${v}vh`, (v) => patchSection("layout", { imageMaxHeight: v }));
    const maxHeightNum = document.createElement("input");
    maxHeightNum.type = "number";
    maxHeightNum.className = "omx-number";
    maxHeightNum.min = "30";
    maxHeightNum.max = "100";
    maxHeightNum.step = "5";
    maxHeightNum.value = String(s.layout.imageMaxHeight);
    maxHeightNum.setAttribute("aria-label", t("settings.layout.imageMaxHeight"));
    maxHeightNum.addEventListener("change", () => {
      let vh = Math.round(Number(maxHeightNum.value));
      if (!Number.isFinite(vh)) vh = getSettings().layout.imageMaxHeight;
      vh = Math.min(100, Math.max(30, vh));
      maxHeightNum.value = String(vh);
      patchSection("layout", { imageMaxHeight: vh });
      maxHeightRow.syncValue(vh);
    });
    const maxHeightSlider = maxHeightRow.querySelector('input[type="range"]');
    maxHeightSlider?.addEventListener("input", () => {
      maxHeightNum.value = String(Math.round(Number(maxHeightSlider.value)));
    });
    const maxHeightRowSync = maxHeightRow.syncValue;
    maxHeightRow.syncValue = (v) => {
      maxHeightRowSync(v);
      if (document.activeElement !== maxHeightNum) maxHeightNum.value = String(Math.round(v));
    };
    maxHeightRow.append(maxHeightNum);
    const offLayout = onSettingsChange((settings) => {
      if (!leftRow.isConnected) {
        offLayout();
        return;
      }
      leftRow.syncValue(settings.layout.leftPct);
      const fillOn = settings.layout.centerFill !== false && !settings.layout.fullWidth && !settings.layout.hideSidebar;
      centerRow.syncValue(fillOn ? Math.max(0, 100 - settings.layout.leftPct - settings.layout.rightPct) : settings.layout.centerPct);
      rightRow.syncValue(settings.layout.rightPct);
      imageRow.syncValue(settings.layout.imageScale);
      maxHeightRow.syncValue(settings.layout.imageMaxHeight);
      readingContentRow.syncValue(effectiveContentWidth());
    });
    cleanups.push(offLayout);
    layout.append(
      switchRow(t("settings.layout.enabled"), s.layout.enabled, (v) => patchSection("layout", { enabled: v })),
      editor,
      switchRow(t("settings.layout.fullWidth"), s.layout.fullWidth === true, (v) => patchSection("layout", { fullWidth: v })),
      switchRow(t("settings.layout.centerFill"), s.layout.centerFill !== false, (v) => patchSection("layout", { centerFill: v })),
      switchRow(t("settings.layout.hideLeft"), s.layout.hideLeft, (v) => patchSection("layout", { hideLeft: v }), "隐藏 左侧栏 导航 hide left"),
      switchRow(
        t("settings.layout.hideSidebar"),
        s.layout.hideSidebar,
        (v) => {
          patchSection("layout", { hideSidebar: v });
          gapRow.style.display = v ? "" : "none";
        },
        "隐藏 右侧栏 hide right sidebar"
      ),
      selectRow(t("settings.layout.align"), s.layout.align, [
        ["left", t("settings.layout.align.left")],
        ["center", t("settings.layout.align.center")]
      ], (v) => patchSection("layout", { align: v })),
      leftRow,
      centerRow,
      rightRow,
      imageRow,
      maxHeightRow,
      switchRow(t("settings.layout.fullMedia"), s.layout.fullWidthMedia, (v) => patchSection("layout", { fullWidthMedia: v })),
      selectRow(t("settings.layout.navDensity"), s.layout.navDensity, [
        ["default", t("settings.layout.navDensity.default")],
        ["comfortable", t("settings.layout.navDensity.comfortable")],
        ["compact", t("settings.layout.navDensity.compact")]
      ], (v) => patchSection("layout", { navDensity: v })),
      switchRow(t("settings.layout.metrics"), s.layout.hideMetrics, (v) => patchSection("layout", { hideMetrics: v }), "隐藏 数字 互动 hide metrics counts"),
      gapRow
    );
    const customJs = buildCustomJsSection();
    const reset2 = document.createElement("button");
    reset2.type = "button";
    reset2.className = "omx-btn";
    reset2.dataset.variant = "danger";
    reset2.textContent = t("settings.reset");
    reset2.style.marginTop = "6px";
    reset2.addEventListener("click", () => {
      if (!window.confirm(t("settings.reset"))) return;
      resetSettings();
      location.reload();
    });
    wrap.append(tools, general, reading, eyeCare, appearance, filter2, download, popup, screenshot, posts, layout, customJs, reset2);
    let disposed = false;
    wrap.omxDispose = () => {
      if (disposed) return;
      disposed = true;
      for (const cleanup of cleanups.splice(0)) {
        try {
          cleanup();
        } catch {
        }
      }
    };
    return wrap;
  }

  // src/ui/overlay.ts
  var root = null;
  var panel = null;
  var body = null;
  var tabsEl = null;
  var activeTab = "posts";
  var open = false;
  var TAB_KEY = "ohmyx.panelTab";
  function loadTab() {
    try {
      const v = typeof GM_getValue === "function" ? GM_getValue(TAB_KEY, "posts") : localStorage.getItem(TAB_KEY) || "posts";
      return v === "settings" || v === "customjs" || v === "about" ? v : "posts";
    } catch {
      return "posts";
    }
  }
  function saveTab(tab) {
    try {
      if (typeof GM_setValue === "function") GM_setValue(TAB_KEY, tab);
      else localStorage.setItem(TAB_KEY, tab);
    } catch {
    }
  }
  function setTheme() {
    if (!root) return;
    root.dataset.theme = resolveTheme(getSettings().theme);
    const top = document.getElementById(TOP_ID);
    if (top) top.dataset.theme = root.dataset.theme;
    const x2 = detectXTheme();
    if (x2) {
      document.documentElement.dataset.omxXTheme = x2.theme;
      document.documentElement.style.setProperty("--omx-x-bg", x2.cssBackground);
    }
  }
  function renderTabs() {
    if (!tabsEl) return;
    tabsEl.innerHTML = "";
    const items = [
      ["posts", t("tab.posts")],
      ["settings", t("tab.settings")],
      ["customjs", t("tab.customJs")],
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
        saveTab(key);
        renderTabs();
        void renderBody();
      });
      tabsEl.appendChild(btn);
    }
  }
  var renderToken = 0;
  function disposeBody() {
    if (!body) return;
    for (const child of [...body.children]) {
      const dispose = child.omxDispose;
      try {
        dispose?.();
      } catch {
      }
    }
    body.innerHTML = "";
  }
  async function renderBody() {
    if (!body) return;
    const token = ++renderToken;
    const tab = activeTab;
    let content;
    if (tab === "posts") {
      content = await renderPostsView();
    } else if (tab === "settings") {
      content = renderSettingsView();
    } else if (tab === "customjs") {
      content = renderCustomJsView();
    } else {
      content = renderAboutView();
    }
    if (token !== renderToken || !body) return;
    disposeBody();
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
    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = "omx-btn";
    checkBtn.textContent = t("about.checkUpdate");
    checkBtn.style.marginTop = "8px";
    checkBtn.addEventListener("click", () => checkForUpdate(toast));
    wrap.appendChild(checkBtn);
    return wrap;
  }
  function toast(message, ms = 2200) {
    const el = document.createElement("div");
    el.className = "omx-toast";
    el.style.pointerEvents = "none";
    el.textContent = message;
    const host = ensureTopLayer() || root || document.body;
    if (!host) return;
    const restack = () => {
      host.querySelectorAll(".omx-toast").forEach((toastEl, i2) => {
        toastEl.style.bottom = `${264 + i2 * 52}px`;
      });
    };
    host.appendChild(el);
    restack();
    setTimeout(() => {
      el.remove();
      restack();
    }, ms);
  }
  function applyBadgePos() {
    if (!root) return;
    const b = getSettings().badge;
    if (b.left < 0 || b.top < 0) {
      root.style.left = "auto";
      root.style.top = "auto";
      root.style.right = "calc(var(--omx-right-width, 0px) + 12px)";
      root.style.bottom = "150px";
    } else {
      const left = Math.min(Math.max(0, b.left), Math.max(0, window.innerWidth - 56));
      const top = Math.min(Math.max(0, b.top), Math.max(0, window.innerHeight - 56));
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.right = "";
      root.style.bottom = "";
    }
  }
  function positionPanel() {
    if (!panel || !root) return;
    const badge = root.querySelector(".omx-badge");
    const r = (badge || root).getBoundingClientRect();
    panel.dataset.side = r.left + r.width / 2 < window.innerWidth / 2 ? "left" : "right";
    const availDown = window.innerHeight - r.bottom - 72;
    const availUp = r.top - 72;
    panel.dataset.vert = availDown >= availUp ? "down" : "up";
    const avail = Math.max(availDown, availUp);
    let maxHeight = Math.min(window.innerHeight * 0.8, 760, avail);
    if (panel.dataset.vert === "up" && panel.dataset.side === "right") {
      maxHeight = Math.min(maxHeight, r.bottom - 56 - 76);
    }
    panel.style.maxHeight = `${Math.max(280, maxHeight)}px`;
  }
  function togglePanel(force) {
    if (!panel || !root) return;
    open = force ?? !open;
    panel.hidden = !open;
    root.querySelector(".omx-badge")?.setAttribute("aria-expanded", String(open));
    const backTop = root.querySelector(".omx-backtop");
    if (backTop) backTop.hidden = open || window.scrollY < 600;
    if (open) {
      positionPanel();
      void renderBody();
    } else if (body) {
      renderToken += 1;
      disposeBody();
    }
  }
  function installHealthCheck() {
    const check = () => {
      if (!panel) return;
      const anchorsOk = !!document.querySelector('[role="article"], article[data-testid="tweet"]') || !!document.querySelector("main") && !!document.querySelector("nav a");
      let textOk = true;
      const samples = postElements().filter((a) => tweetIdOf(a) && a.querySelector("time")).slice(0, 8);
      if (samples.length >= 3) {
        textOk = samples.some((a) => articleTextOf(a).trim().length > 0);
      }
      const hookFailed = getNetworkHookStatus().status === "failed";
      const problems = [];
      if (!anchorsOk) problems.push(t("health.warning"));
      if (!textOk) problems.push(t("health.warningText"));
      if (hookFailed) problems.push(t("health.warningHook"));
      const existing = panel.querySelector(".omx-health");
      if (problems.length === 0) {
        existing?.remove();
      } else {
        const text = problems.join(" ");
        if (existing) {
          if (existing.textContent !== text) existing.textContent = text;
        } else {
          const warn = document.createElement("div");
          warn.className = "omx-health";
          warn.textContent = text;
          panel.insertBefore(warn, panel.firstChild);
        }
      }
      root?.querySelector(".omx-badge")?.classList.toggle("omx-badge-warn", problems.length > 0);
    };
    window.setTimeout(check, 3e3);
    window.setTimeout(check, 1e4);
    window.setTimeout(check, 3e4);
    onNetworkHookStatus(() => check());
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
    const close2 = document.createElement("button");
    close2.type = "button";
    close2.className = "omx-btn";
    close2.dataset.variant = "ghost";
    close2.textContent = "×";
    close2.setAttribute("aria-label", t("badge.close"));
    close2.addEventListener("click", () => togglePanel(false));
    head.append(title, version, spacer, close2);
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
    badge.setAttribute("aria-expanded", "false");
    let drag2 = null;
    let suppressClick = false;
    badge.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!root) return;
      const r = root.getBoundingClientRect();
      drag2 = { startX: event.clientX, startY: event.clientY, left: r.left, top: r.top, moved: false };
      try {
        badge.setPointerCapture(event.pointerId);
      } catch {
      }
      badge.classList.add("omx-dragging");
    });
    badge.addEventListener("pointermove", (event) => {
      if (!drag2 || !root) return;
      const dx = event.clientX - drag2.startX;
      const dy = event.clientY - drag2.startY;
      if (!drag2.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      drag2.moved = true;
      const left = clamp(drag2.left + dx, 4, window.innerWidth - 48);
      const top = clamp(drag2.top + dy, 4, window.innerHeight - 48);
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.right = "";
      root.style.bottom = "";
    });
    const endDrag = () => {
      if (!drag2) return;
      badge.classList.remove("omx-dragging");
      if (drag2.moved && root) {
        suppressClick = true;
        patchSection("badge", {
          left: Math.round(parseFloat(root.style.left)),
          top: Math.round(parseFloat(root.style.top))
        });
        positionPanel();
      }
      drag2 = null;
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
      backTop.hidden = open || window.scrollY < 600;
    }, { passive: true });
    document.body.appendChild(root);
    root.appendChild(backTop);
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!open || !root) return;
        const target = event.target;
        if (target instanceof Node && root.contains(target)) return;
        const top = document.getElementById(TOP_ID);
        if (target instanceof Node && top?.contains(target)) return;
        togglePanel(false);
      },
      true
    );
    const TEXT_INPUT_TYPES = /* @__PURE__ */ new Set([
      "text",
      "search",
      "url",
      "email",
      "password",
      "number",
      "tel",
      ""
    ]);
    const textFieldOf = (node) => {
      if (!(node instanceof HTMLElement) || !root?.contains(node)) return null;
      if (node instanceof HTMLTextAreaElement) return node;
      if (node instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(node.type)) {
        return node;
      }
      if (node.isContentEditable) return node;
      return null;
    };
    const fieldFocusValues = /* @__PURE__ */ new WeakMap();
    document.addEventListener("focusin", (event) => {
      const field = textFieldOf(event.target);
      if (!field) return;
      fieldFocusValues.set(
        field,
        field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent || ""
      );
    });
    document.addEventListener("keydown", (event) => {
      if (!open || event.key !== "Escape") return;
      if (event.isComposing) return;
      const field = textFieldOf(event.target) ?? textFieldOf(document.activeElement);
      if (field) {
        event.preventDefault();
        event.stopPropagation();
        const focusValue = fieldFocusValues.get(field);
        if (focusValue !== void 0) {
          if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
            if (field.value !== focusValue) {
              field.value = focusValue;
              field.dispatchEvent(new Event("input", { bubbles: true }));
            }
          } else if ((field.textContent || "") !== focusValue) {
            field.textContent = focusValue;
            field.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
        field.blur();
        return;
      }
      const inPanel = event.target instanceof Node && root?.contains(event.target);
      if (!inPanel && document.querySelector(".omx-tweet-popup:not([hidden]), .omx-lightbox:not([hidden])")) return;
      togglePanel(false);
    });
    activeTab = loadTab();
    applyBadgePos();
    window.addEventListener("resize", () => applyBadgePos());
    setTheme();
    renderTabs();
    onSettingsChange(() => {
      setTheme();
      applyBadgePos();
    });
    let themeTimer = null;
    const queueTheme = () => {
      if (themeTimer) return;
      themeTimer = setTimeout(() => {
        themeTimer = null;
        setTheme();
      }, 120);
    };
    const themeObserver = new MutationObserver(queueTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
    if (document.body) {
      themeObserver.observe(document.body, { attributes: true, attributeFilter: ["style", "class"] });
    }
    for (const el of document.querySelectorAll("main, aside, header")) {
      themeObserver.observe(el, { attributes: true, attributeFilter: ["style", "class"] });
    }
    try {
      window.matchMedia?.("(prefers-color-scheme: light)").addEventListener?.("change", queueTheme);
    } catch {
    }
    installHealthCheck();
  }

  // src/features/customJs.ts
  function pageWindow2() {
    return typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  }
  function masterEnabled() {
    return getSettings().enabled === true;
  }
  var debugHandle = null;
  var exposedHandle = null;
  var handleInstalled = false;
  var handleInstallBlocked = false;
  function makeDebugHandle() {
    if (!debugHandle) {
      debugHandle = Object.freeze({
        version: typeof GM_info !== "undefined" && GM_info?.script?.version || "0.1.0",
        getSettings: () => {
          const copy = JSON.parse(JSON.stringify(getSettings()));
          copy.customJs = { ...copy.customJs, url: "", code: "" };
          return copy;
        },
        applyLayout: () => applyLayout(getSettings().layout),
        applyReading: () => applyReading(getSettings().reading, getSettings().layout)
      });
    }
    return debugHandle;
  }
  function exposeDebugHandle() {
    if (!masterEnabled()) {
      unexposeDebugHandle();
      return;
    }
    try {
      const w = pageWindow2();
      const handle = makeDebugHandle();
      if (!handleInstalled && !handleInstallBlocked) {
        try {
          Object.defineProperty(w, "__omx", {
            get: () => exposedHandle ?? void 0,
            // No setter: assignment throws in strict mode and is a
            // no-op in sloppy mode; delete/defineProperty throw or
            // fail because configurable is false.
            configurable: false,
            enumerable: false
          });
          handleInstalled = true;
        } catch (err2) {
          handleInstallBlocked = true;
          console.error("[Oh My X] failed to expose debug handle", err2);
        }
      }
      if (handleInstalled) exposedHandle = handle;
    } catch (err2) {
      console.error("[Oh My X] failed to expose debug handle", err2);
    }
  }
  function unexposeDebugHandle() {
    exposedHandle = null;
    if (handleInstalled) return;
    try {
      const w = pageWindow2();
      if (w.__omx) delete w.__omx;
    } catch {
    }
  }
  function runCustomJsCode(code, source) {
    return new Promise((resolve) => {
      const w = pageWindow2();
      const targets = w === window ? [window] : [window, w];
      const eventName = "omx-customjs-result-" + Array.from(
        crypto.getRandomValues(new Uint8Array(12)),
        (b) => b.toString(16).padStart(2, "0")
      ).join("");
      const onResult = (e) => {
        clearTimeout(timer);
        targets.forEach((t2) => t2.removeEventListener(eventName, onResult));
        const detail = e.detail;
        resolve(
          detail && typeof detail.ok === "boolean" ? detail : { ok: false, error: "未知错误" }
        );
      };
      const timer = setTimeout(() => {
        targets.forEach((t2) => t2.removeEventListener(eventName, onResult));
        resolve({ ok: false, error: "未收到执行结果（可能被页面 CSP 拦截）" });
      }, 5e3);
      targets.forEach((t2) => t2.addEventListener(eventName, onResult));
      try {
        const script = document.createElement("script");
        const nonceEl = document.querySelector("script[nonce]");
        const nonce = nonceEl ? nonceEl.getAttribute("nonce") || nonceEl.nonce || "" : "";
        if (nonce) {
          script.nonce = nonce;
          script.setAttribute("nonce", nonce);
        }
        const safe = String(code).replace(/<\/script/gi, "<\\/script");
        script.textContent = ";(function(omx,document,window){try{\n" + safe + "\n}catch(e){window.dispatchEvent(new CustomEvent(" + JSON.stringify(eventName) + ",{detail:{ok:false,error:String((e&&e.message)||e)}}));return;}window.dispatchEvent(new CustomEvent(" + JSON.stringify(eventName) + ",{detail:{ok:true}}));})(window.__omx,document,window);";
        (document.head || document.documentElement).appendChild(script);
        script.remove();
      } catch (err2) {
        clearTimeout(timer);
        targets.forEach((t2) => t2.removeEventListener(eventName, onResult));
        console.error("[Oh My X] custom JS failed (" + source + ")", err2);
        resolve({ ok: false, error: String(err2?.message || err2) });
      }
    });
  }
  async function runCustomJs(force = false) {
    const settings = getSettings();
    const s = settings.customJs;
    if (!settings.enabled) {
      unexposeDebugHandle();
      return force ? { ok: false, skipped: true, error: "主开关已关闭，自定义 JS 未运行" } : { ok: false, skipped: true };
    }
    if (!s || !s.enabled && !force) return { ok: false, skipped: true };
    const stillAllowed = () => {
      const now = getSettings();
      return now.enabled === true && (force || now.customJs.enabled === true);
    };
    exposeDebugHandle();
    try {
      const fetchRemote = () => new Promise((resolve) => {
        const url = (s.url || "").trim();
        if (!url) return resolve(null);
        if (typeof GM_xmlhttpRequest !== "function") {
          toast(t("settings.customJs.urlFailed"));
          return resolve(null);
        }
        GM_xmlhttpRequest({
          method: "GET",
          url,
          timeout: 1e4,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) resolve(String(res.responseText || ""));
            else {
              toast(t("settings.customJs.urlFailed") + ": HTTP " + res.status);
              resolve(null);
            }
          },
          onerror: () => {
            toast(t("settings.customJs.urlFailed"));
            resolve(null);
          },
          ontimeout: () => {
            toast(t("settings.customJs.urlFailed"));
            resolve(null);
          }
        });
      });
      const runInline = async () => {
        const code = (getSettings().customJs.code || "").trim();
        if (!code) return { ok: true, ran: false };
        const r = await runCustomJsCode(code, "inline");
        return { ok: r.ok, ran: !!r.ok, error: r.error };
      };
      let ran = false;
      let error = "";
      const remote = await fetchRemote();
      if (remote && remote.trim() && stillAllowed()) {
        const r = await runCustomJsCode(remote, "remote");
        if (r.ok) ran = true;
        else error = r.error || "";
      }
      const inline = stillAllowed() ? await runInline() : { ok: true, ran: false, error: void 0 };
      if (inline.ok && inline.ran) ran = true;
      else if (!inline.ok) error = inline.error || error;
      if (ran) {
        toast(t("settings.customJs.ran"));
        return { ok: true, ran: true };
      }
      if (error) {
        toast(t("settings.customJs.failed") + ": " + error);
        return { ok: false, error };
      }
      return { ok: true, ran: false };
    } finally {
      const now = getSettings();
      if (!now.enabled || !now.customJs.enabled) unexposeDebugHandle();
    }
  }
  function startCustomJs() {
    if (masterEnabled() && getSettings().customJs.enabled) exposeDebugHandle();
    else unexposeDebugHandle();
    onSettingsChange((settings) => {
      if (settings.enabled && settings.customJs.enabled) exposeDebugHandle();
      else unexposeDebugHandle();
    });
    void runCustomJs();
  }

  // src/features/mediaFrames.ts
  var OLD_FRAME_SELECTOR = ':is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])';
  var PHOTO_SELECTOR = '[data-testid="tweetPhoto"]';
  var FRAME_CLASS = "omx-media-frame";
  var MULTI_CLASS = "omx-multi-photo";
  var CAP_CLASS = "omx-media-cap";
  var SHELL_CLASS = "omx-media-shell";
  var INLINE_CLASS = "omx-inline-frame";
  var SCROLL_X_CLASS = "omx-scroll-x";
  var RATIO_CLASS = "omx-ratio-frame";
  var COVER_CLASS = "omx-cover-frame";
  var POSTER_CLASS = "omx-video-poster";
  var FIT_CLASS = "omx-fit-frame";
  var ARROW_HIDDEN_CLASS = "omx-arrow-hidden";
  var QUOTE_CLASS = "omx-quote-frame";
  var QUOTE_BOX_CLASS = "omx-quote-box-capped";
  var QUOTE_BOX_W_VAR = "--omx-quote-box-w";
  var THUMB_W_VAR = "--omx-thumb-w";
  var FIT_W_VAR = "--omx-frame-fit-w";
  var FIT_H_VAR = "--omx-frame-fit-h";
  var PLAYER_SELECTOR = '[data-testid="videoComponent"], [data-testid="videoPlayer"], [data-testid="tweetPhoto"], [data-testid="placementTracking"]';
  var RATIO_VAR = "--omx-frame-ratio-num";
  var LEGACY_RATIO_VAR = "--omx-frame-ratio";
  function addClass(el, cls) {
    if (!el.classList.contains(cls)) el.classList.add(cls);
  }
  function removeClass(el, cls) {
    if (el.classList.contains(cls)) el.classList.remove(cls);
  }
  function toggleClass(el, cls, on) {
    if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
  }
  function setVar(el, name, value) {
    if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
  }
  function removeVar(el, name) {
    if (el.style.getPropertyValue(name)) el.style.removeProperty(name);
  }
  var nativeStyleCache = /* @__PURE__ */ new WeakMap();
  var NATIVE_STYLE_PROPS = /^(?:aspect-ratio|overflow|overflow-.+|position|display|flex|flex-.+|scroll-snap-.+)$/;
  function relevantStyle(style, props) {
    const kept = [];
    for (const part of style.split(";")) {
      const colon = part.indexOf(":");
      if (colon <= 0) continue;
      const prop = part.slice(0, colon).trim().toLowerCase();
      if (props.test(prop)) kept.push(`${prop}:${part.slice(colon + 1).trim()}`);
    }
    return kept.join(";");
  }
  var RELEVANT_CLASS = /^(?:[a-z-]+:)?(?:aspect-.+|overflow.*|absolute|relative|fixed|sticky|static|flex.*|grid.*|block|inline.*|hidden|basis-.+|grow.*|shrink.*|snap-.+|w-full|h-full|group|inset-.+|r-.+)$/;
  function relevantClasses(el) {
    return Array.from(el.classList).filter((c) => !c.startsWith("omx-") && RELEVANT_CLASS.test(c)).join(" ");
  }
  function nativeSig(el) {
    const cls = relevantClasses(el);
    const style = relevantStyle(el.getAttribute("style") || "", NATIVE_STYLE_PROPS);
    const root2 = document.documentElement;
    const vp = `${globalThis.innerWidth || 0}x${globalThis.innerHeight || 0}`;
    return `${cls}|${style}|${vp}|${root2.className}`;
  }
  function nativeCacheEntry(el) {
    const sig = nativeSig(el);
    let entry = nativeStyleCache.get(el);
    if (!entry || entry.sig !== sig) {
      entry = { sig };
      nativeStyleCache.set(el, entry);
    }
    return entry;
  }
  var classifyPass = 0;
  var inClassifyPass = false;
  var passMemoCache = /* @__PURE__ */ new WeakMap();
  function passMemo(el) {
    if (!inClassifyPass) return null;
    let memo = passMemoCache.get(el);
    if (!memo || memo.pass !== classifyPass) {
      memo = { pass: classifyPass };
      passMemoCache.set(el, memo);
    }
    return memo;
  }
  function contentTextMemo(el) {
    const memo = passMemo(el);
    if (memo && memo.contentText !== void 0) return memo.contentText;
    const verdict = hasContentTextOutsidePlayer(el);
    if (memo) memo.contentText = verdict;
    return verdict;
  }
  var MEDIA_RATIO_CACHE_CAP = 512;
  var mediaRatioCache = /* @__PURE__ */ new Map();
  function cachedMediaRatio(key) {
    if (!key) return null;
    const ratio = mediaRatioCache.get(key);
    if (ratio === void 0) return null;
    mediaRatioCache.delete(key);
    mediaRatioCache.set(key, ratio);
    return ratio;
  }
  function rememberMediaRatio(key, ratio) {
    if (!key || !ratio) return;
    mediaRatioCache.delete(key);
    mediaRatioCache.set(key, ratio);
    while (mediaRatioCache.size > MEDIA_RATIO_CACHE_CAP) {
      const oldest = mediaRatioCache.keys().next().value;
      if (oldest === void 0) break;
      mediaRatioCache.delete(oldest);
    }
  }
  var classifyPerf = {
    passes: 0,
    articles: 0,
    skipped: 0,
    frames: 0,
    fitVerdicts: 0,
    quoteVerdicts: 0,
    ratioVerdicts: 0
  };
  function publishClassifyPerf() {
    try {
      if (localStorage.getItem("omx-perf-debug") !== "1") return;
      document.documentElement.dataset.omxClassifyPerf = JSON.stringify(classifyPerf);
    } catch {
    }
  }
  var CARD_IMAGE_SELECTOR = 'img[src*="pbs.twimg.com/card_img/"]';
  var ARTICLE_COVER_SELECTOR = [
    '[data-testid="article-cover-image"]',
    '[aria-label="文章封面图片"]',
    '[aria-label="文章封面圖片"]',
    '[aria-label="Article cover image"]',
    '[aria-label="記事のカバー画像"]',
    '[aria-label="기사 표지 이미지"]',
    '[aria-label="Imagen de portada del artículo"]',
    '[aria-label="Imagem de capa do artigo"]',
    '[aria-label="Image de couverture de l’article"]',
    '[aria-label="Artikel-Titelbild"]',
    '[aria-label="Immagine di copertina dell’articolo"]',
    '[aria-label="Обложка статьи"]',
    '[aria-label="صورة غلاف المقال"]',
    '[aria-label="Makale kapak resmi"]',
    '[aria-label="लेख कवर छवि"]'
  ].join(", ");
  function isPosterImage(img) {
    const memo = passMemo(img);
    if (memo && memo.poster !== void 0) return memo.poster;
    const verdict = isVideoPoster(img) || !img.closest('a[href*="/photo/"]') && isLikelyVideoPoster(img);
    if (memo) memo.poster = verdict;
    return verdict;
  }
  function mediaIdentityKey(url) {
    if (!url) return null;
    const m = url.match(
      /(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb|media|card_img)\/([^/?#]+)/
    );
    return m ? m[1].replace(/\.[a-z0-9]+$/i, "") : null;
  }
  function distinctVideoCount(videos, posters) {
    const videoKeys = new Set(
      videos.map((v) => mediaIdentityKey(v.getAttribute("poster") || v.poster)).filter((k) => !!k)
    );
    const posterKeys = /* @__PURE__ */ new Set();
    let unknownPosters = 0;
    for (const img of posters) {
      const key = mediaIdentityKey(img.src || img.getAttribute("src"));
      if (key) posterKeys.add(key);
      else unknownPosters++;
    }
    let count = videos.length;
    let keylessVideos = videos.filter(
      (v) => !mediaIdentityKey(v.getAttribute("poster") || v.poster)
    ).length;
    for (const key of posterKeys) {
      if (videoKeys.has(key)) continue;
      if (keylessVideos > 0) keylessVideos--;
      else count++;
    }
    if (videos.length === 0) count += unknownPosters;
    return count;
  }
  function saneRatio(ratio) {
    return Number.isFinite(ratio) && ratio >= 0.1 && ratio <= 10 ? ratio : null;
  }
  function parseAspectRatioValue(value) {
    const v = (value || "").trim();
    if (!v || v === "auto") return null;
    const parts = v.split("/").map((p) => parseFloat(p));
    if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
      return saneRatio(parts[0] / parts[1]);
    }
    return parts.length === 1 ? saneRatio(parts[0]) : null;
  }
  function spacerRatioOf(el) {
    const m = (el.style?.paddingBottom || "").match(/([\d.]+)%/);
    if (!m) return null;
    const pct = parseFloat(m[1]);
    return pct > 0 ? saneRatio(100 / pct) : null;
  }
  var OWN_ASPECT_CLASSES = [RATIO_CLASS, FIT_CLASS, QUOTE_CLASS];
  function withOwnAspectTagsStripped(el, read) {
    const stripped = OWN_ASPECT_CLASSES.filter((c) => el.classList.contains(c));
    for (const c of stripped) el.classList.remove(c);
    const thumbW = el.style.getPropertyValue(THUMB_W_VAR);
    if (thumbW) el.style.removeProperty(THUMB_W_VAR);
    try {
      return read();
    } finally {
      for (const c of stripped) el.classList.add(c);
      if (thumbW) el.style.setProperty(THUMB_W_VAR, thumbW);
    }
  }
  function computedAspectOf(el) {
    const entry = nativeCacheEntry(el);
    if (entry.aspect !== void 0) return entry.aspect;
    try {
      entry.aspect = withOwnAspectTagsStripped(
        el,
        () => parseAspectRatioValue(getComputedStyle(el).aspectRatio || "")
      );
    } catch {
      entry.aspect = null;
    }
    return entry.aspect;
  }
  var FRAME_MEDIA_SELECTOR = 'video, img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"], img[src*="pbs.twimg.com/amplify_video_thumb/"], img[src*="pbs.twimg.com/ext_tw_video_thumb/"], img[src*="pbs.twimg.com/tweet_video_thumb/"]';
  function containerRatioOf(frame, isMulti) {
    const iw = parseFloat(frame.style.width);
    const ih = parseFloat(frame.style.height);
    if (frame.style.width.endsWith("px") && frame.style.height.endsWith("px") && iw > 0 && ih > 0) {
      const ratio = saneRatio(iw / ih);
      if (ratio) return ratio;
    }
    for (const el of [frame, ...Array.from(frame.children)]) {
      const ratio = spacerRatioOf(el);
      if (ratio) return ratio;
    }
    const own = computedAspectOf(frame);
    if (own) return own;
    const media = Array.from(frame.querySelectorAll(FRAME_MEDIA_SELECTOR));
    for (const shell of frame.querySelectorAll(
      '.omx-media-shell, .omx-media-cap, [data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"], div[style*="aspect-ratio"]'
    )) {
      if (isMulti && media.length > 0 && !media.every((m) => shell.contains(m))) continue;
      const ratio = computedAspectOf(shell);
      if (ratio) return ratio;
      for (const child of Array.from(shell.children)) {
        const spacer = spacerRatioOf(child);
        if (spacer) return spacer;
      }
    }
    let anc = frame.parentElement;
    while (anc && !anc.matches(ARTICLE_SELECTOR)) {
      const ratio = spacerRatioOf(anc);
      if (ratio) {
        const ancMedia = anc.querySelectorAll(FRAME_MEDIA_SELECTOR).length;
        if (ancMedia === media.length && !hasContentTextOutsidePlayer(anc)) {
          return ratio;
        }
      }
      anc = anc.parentElement;
    }
    return null;
  }
  function intrinsicRatioOf(frame, useCache = true) {
    for (const video of frame.querySelectorAll("video")) {
      const key = mediaIdentityKey(video.getAttribute("poster") || video.poster);
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const ratio = saneRatio(video.videoWidth / video.videoHeight);
        if (ratio) {
          rememberMediaRatio(key, ratio);
          return ratio;
        }
      }
      const cached = useCache ? cachedMediaRatio(key) : null;
      if (cached) return cached;
    }
    const imgs = Array.from(frame.querySelectorAll(FRAME_MEDIA_SELECTOR)).filter((el) => el.tagName === "IMG");
    imgs.sort((a, b) => Number(isPosterImage(b)) - Number(isPosterImage(a)));
    for (const img of imgs) {
      const key = mediaIdentityKey(img.src || img.getAttribute("src"));
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const ratio = saneRatio(img.naturalWidth / img.naturalHeight);
        if (ratio) {
          rememberMediaRatio(key, ratio);
          return ratio;
        }
      }
      const cached = useCache ? cachedMediaRatio(key) : null;
      if (cached) return cached;
    }
    return null;
  }
  function frameHasVideo(frame) {
    if (frame.querySelector("video")) return true;
    return Array.from(frame.querySelectorAll("img")).some(
      (img) => isPosterImage(img)
    );
  }
  function imposedRatioAbove(frame) {
    let el = frame.parentElement;
    while (el && el !== document.body && !el.matches(ARTICLE_SELECTOR)) {
      const iw = parseFloat(el.style.width);
      const ih = parseFloat(el.style.height);
      if (el.style.width.endsWith("px") && el.style.height.endsWith("px") && iw > 0 && ih > 0) {
        const ratio2 = saneRatio(iw / ih);
        if (ratio2) return ratio2;
      }
      for (const child of Array.from(el.children)) {
        const ratio2 = spacerRatioOf(child);
        if (ratio2) return ratio2;
      }
      const ratio = computedAspectOf(el);
      if (ratio) return ratio;
      el = el.parentElement;
    }
    return null;
  }
  var passCapPx;
  var passRootVars = null;
  function rootVars() {
    return inClassifyPass ? passRootVars : null;
  }
  function maxHeightCapPx() {
    if (inClassifyPass && passCapPx !== void 0) return passCapPx ?? NaN;
    let capPx = NaN;
    try {
      const raw = (inClassifyPass && passRootVars ? passRootVars.maxHeight : getComputedStyle(document.documentElement).getPropertyValue("--omx-image-max-height")).trim();
      capPx = raw.endsWith("vh") ? parseFloat(raw) / 100 * (globalThis.innerHeight || 0) : parseFloat(raw);
    } catch {
    }
    if (inClassifyPass) passCapPx = Number.isFinite(capPx) ? capPx : null;
    return capPx;
  }
  function multiExtentRatioOf(frame, useCache = true) {
    try {
      const frameRect = frame.getBoundingClientRect();
      if (frameRect.width <= 0 || frameRect.height <= 0) return null;
      const mediaEls = Array.from(
        frame.querySelectorAll(FRAME_MEDIA_SELECTOR)
      );
      if (mediaEls.length < 2) return null;
      const cells = /* @__PURE__ */ new Set();
      for (const media of mediaEls) {
        let cell = media;
        let el = media.parentElement;
        while (el && el !== frame) {
          const inside = mediaEls.filter((m) => el.contains(m));
          if (inside.length !== 1) break;
          cell = el;
          el = el.parentElement;
        }
        cells.add(cell);
      }
      if (cells.size < 2) return null;
      const rects = [...cells].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
      if (rects.length < 2) return null;
      const extentW = Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left));
      const extentH = Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top));
      if (extentW <= 0 || extentH <= 0) return null;
      if (extentW > frameRect.width + 8) return null;
      const article = frame.closest(ARTICLE_SELECTOR);
      if (article) {
        const dots = carouselDotsOf(article).filter(
          (d) => frame.contains(d.el) || frame.parentElement?.contains(d.el)
        );
        if (dots.length > cells.size) return null;
      }
      const tops = rects.map((r) => r.top);
      if (Math.max(...tops) - Math.min(...tops) > 8) return null;
      let slideRatioSum = 0;
      for (const cell of cells) {
        let slideRatio = computedAspectOf(cell);
        if (!slideRatio) {
          for (const shell of cell.querySelectorAll(
            '.omx-media-shell, .omx-media-cap, div[style*="aspect-ratio"]'
          )) {
            slideRatio = computedAspectOf(shell);
            if (slideRatio) break;
            for (const child of Array.from(shell.children)) {
              slideRatio = spacerRatioOf(child);
              if (slideRatio) break;
            }
            if (slideRatio) break;
          }
        }
        if (!slideRatio) slideRatio = intrinsicRatioOf(cell, useCache);
        if (!slideRatio) return null;
        slideRatioSum += slideRatio;
      }
      const gapW = Math.max(
        0,
        extentW - rects.reduce((sum, r) => sum + r.width, 0)
      );
      const ratio = saneRatio(
        slideRatioSum + gapW * slideRatioSum / extentW
      );
      if (!ratio) return null;
      const alreadyRatio = frame.classList.contains(RATIO_CLASS);
      if (!alreadyRatio && extentW < frameRect.width - 24) return null;
      const capPx = maxHeightCapPx();
      if (!alreadyRatio && capPx > 0 && capPx * ratio >= extentW - 8) return null;
      return ratio;
    } catch {
      return null;
    }
  }
  function frameRatioOf(frame, isMulti, useRatioCache = true) {
    const container = containerRatioOf(frame, isMulti);
    if (isMulti) {
      return {
        ratio: container ?? multiExtentRatioOf(frame, useRatioCache),
        cover: false,
        intrinsicKnown: true
      };
    }
    const intrinsic = intrinsicRatioOf(frame, useRatioCache);
    if (!frameHasVideo(frame)) {
      return { ratio: container ?? intrinsic, cover: false, intrinsicKnown: !!intrinsic };
    }
    if (!intrinsic) {
      return { ratio: container, cover: false, intrinsicKnown: false };
    }
    const imposed = imposedRatioAbove(frame);
    if (imposed && Math.abs(imposed - intrinsic) / intrinsic > 0.02) {
      return { ratio: imposed, cover: true, intrinsicKnown: true };
    }
    return { ratio: intrinsic, cover: false, intrinsicKnown: true };
  }
  var ratioEnqueue = null;
  function registerClassifyEnqueue(fn) {
    ratioEnqueue = fn;
  }
  function queueRatioReclassify(article) {
    if (ratioEnqueue) ratioEnqueue(article);
    else classifyMediaFrames(/* @__PURE__ */ new Set([article]));
  }
  function watchMediaRatio(frame) {
    for (const media of frame.querySelectorAll(
      "video, img"
    )) {
      const pending2 = media.tagName === "VIDEO" ? !media.videoWidth : !media.naturalWidth && !media.complete;
      if (!pending2 || media.dataset.omxRatioWatch) continue;
      media.dataset.omxRatioWatch = "1";
      const event = media.tagName === "VIDEO" ? "loadedmetadata" : "load";
      media.addEventListener(
        "error",
        () => {
          delete media.dataset.omxRatioWatch;
        },
        { once: true }
      );
      media.addEventListener(
        event,
        () => {
          delete media.dataset.omxRatioWatch;
          const article = media.closest(ARTICLE_SELECTOR);
          if (article && article.isConnected) queueRatioReclassify(article);
        },
        { once: true }
      );
    }
  }
  function isOverflowHidden(el) {
    if (el.classList.contains("overflow-hidden")) return true;
    if (el.style.overflow === "hidden" || el.style.overflowY === "hidden") return true;
    const entry = nativeCacheEntry(el);
    if (entry.overflowHidden !== void 0) return entry.overflowHidden;
    const hadMulti = el.classList.contains(MULTI_CLASS);
    const hadScrollX = el.classList.contains(SCROLL_X_CLASS);
    if (hadMulti) el.classList.remove(MULTI_CLASS);
    if (hadScrollX) el.classList.remove(SCROLL_X_CLASS);
    try {
      const cs = getComputedStyle(el);
      entry.overflowHidden = cs.overflow === "hidden" || cs.overflowY === "hidden";
    } catch {
      entry.overflowHidden = false;
    } finally {
      if (hadMulti) el.classList.add(MULTI_CLASS);
      if (hadScrollX) el.classList.add(SCROLL_X_CLASS);
    }
    return entry.overflowHidden;
  }
  function isScrollXElement(el) {
    if (isPotentialScrollX(el)) return true;
    try {
      if (el.scrollWidth <= el.clientWidth + 4) return false;
      if (el.scrollLeft > 0) return true;
      let slideChildren = 0;
      for (const child of Array.from(el.children)) {
        if (child.querySelector("img, video")) slideChildren++;
        if (slideChildren >= 2) return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  function isFlexCol(el) {
    return el.classList.contains("flex") && el.classList.contains("flex-col");
  }
  function isMediaShell(el, multiMediaPost = false) {
    const memo = passMemo(el);
    const memoised = memo?.shell?.get(multiMediaPost);
    if (memoised !== void 0) return memoised;
    const verdict = isMediaShellUncached(el, multiMediaPost);
    if (memo) {
      memo.shell ??= /* @__PURE__ */ new Map();
      memo.shell.set(multiMediaPost, verdict);
    }
    return verdict;
  }
  function isMediaShellUncached(el, multiMediaPost = false) {
    if (el.getAttribute("role") === "link") return false;
    if (el.querySelector(".x-engagement-button")) return false;
    if (el.querySelector(POST_TEXT_SELECTOR)) return false;
    if (el.querySelector('a[href*="/status/"] time')) return false;
    if (contentTextMemo(el)) return false;
    if (el.matches(PLAYER_SELECTOR) || el.querySelector(PLAYER_SELECTOR)) {
      return true;
    }
    if (multiMediaPost && el.querySelector("img, video")) return true;
    for (const child of Array.from(el.children)) {
      if (spacerRatioOf(child) && el.querySelector("video, img")) {
        return true;
      }
    }
    const cls = el.classList;
    const hasAspectClass = [...cls].some((c) => c.startsWith("aspect-"));
    const entry = nativeCacheEntry(el);
    if (entry.shellSig !== entry.sig) {
      entry.shellSig = entry.sig;
      entry.shellAspect = false;
      entry.position = "";
      try {
        const native = withOwnAspectTagsStripped(el, () => {
          const cs = getComputedStyle(el);
          return { aspect: cs.aspectRatio || "", position: cs.position || "" };
        });
        entry.shellAspect = !!native.aspect && native.aspect !== "auto";
        entry.position = native.position;
      } catch {
      }
    }
    const computedAspect = !!entry.shellAspect;
    const computedPosition = entry.position || "";
    const inlineFull = el.style.width === "100%" || el.style.height === "100%";
    return isOverflowHidden(el) || hasAspectClass || computedAspect || cls.contains("absolute") || computedPosition === "absolute" || cls.contains("group") && cls.contains("relative") || cls.contains("relative") && cls.contains("w-full") || computedPosition === "relative" && cls.contains("w-full") || // Inline 100% sizing + positioning: player/slide layers in
    // both DOM generations (videoComponent is caught above, its
    // new-DOM cousins have no testid).
    inlineFull && (computedPosition === "relative" || computedPosition === "absolute") || // Carousel track / slide row stretched to the shell box.
    cls.contains("flex") && (cls.contains("h-full") || cls.contains("w-full"));
  }
  function capChainOf(media, postRoot, multiMediaPost = false) {
    const chain = [];
    const shells = [];
    if (media instanceof HTMLElement) chain.push(media);
    let frame = null;
    let reachedBoundary = media instanceof HTMLElement && isOverflowHidden(media);
    let el = media.parentElement;
    while (el && el !== postRoot && el !== document.body) {
      if (isFlexCol(el)) break;
      if (el.querySelector(".x-engagement-button") || el.querySelector(POST_TEXT_SELECTOR) || el.querySelector('a[href*="/status/"] time')) {
        break;
      }
      if (contentTextMemo(el)) break;
      if (reachedBoundary && !isMediaShell(el, multiMediaPost)) {
        break;
      }
      chain.push(el);
      frame = el;
      if (reachedBoundary) shells.push(el);
      if (el.matches(OLD_FRAME_SELECTOR) || el.matches(ARTICLE_COVER_SELECTOR) || isOverflowHidden(el)) {
        reachedBoundary = true;
      }
      if (reachedBoundary && el.style.width.endsWith("px") && parseFloat(el.style.width) > 0) {
        break;
      }
      el = el.parentElement;
    }
    if (!frame) {
      const link = media.closest('a[href*="/photo/"]');
      const parent = media.parentElement;
      frame = (media instanceof HTMLElement && (isOverflowHidden(media) || media.matches(ARTICLE_COVER_SELECTOR)) ? media : null) || link || (parent && parent !== postRoot && !isFlexCol(parent) && !contentTextMemo(parent) ? parent : media instanceof HTMLElement ? media : null);
      if (frame && !chain.includes(frame)) chain.push(frame);
    }
    return { chain, frame, shells };
  }
  function slideIsRelativeSized(media, frame, mediaW, mediaH) {
    let cell = null;
    let el = media.parentElement;
    while (el && el !== frame) {
      const r = el.getBoundingClientRect();
      if (Math.abs(r.width - mediaW) > 8 || Math.abs(r.height - mediaH) > 8) break;
      cell = el;
      el = el.parentElement;
    }
    if (!cell) return false;
    const inline = [cell.style.width, cell.style.flexBasis, cell.style.maxWidth, cell.style.flex];
    if (inline.some((v) => v && v.includes("%"))) return true;
    for (const token of cell.classList) {
      if (/^(?:[a-z-]+:)?(?:w|basis|max-w)-(?:\d+\/\d+|\[.*%\])$/.test(token)) return true;
    }
    const entry = nativeCacheEntry(cell);
    if (entry.flexBasisPct === void 0 || entry.flexGrow === void 0) {
      entry.flexBasisPct = false;
      entry.flexGrow = false;
      try {
        const cs = getComputedStyle(cell);
        entry.flexBasisPct = (cs.flexBasis || "").trim().endsWith("%");
        entry.flexGrow = parseFloat(cs.flexGrow || "0") > 0;
      } catch {
      }
    }
    if (entry.flexBasisPct || entry.flexGrow) return true;
    return false;
  }
  function availableWidthOf(frame, frameW) {
    let el = frame.parentElement;
    while (el && !el.matches(ARTICLE_SELECTOR)) {
      const w = el.getBoundingClientRect().width;
      if (w > frameW + 24) return w;
      el = el.parentElement;
    }
    return frameW;
  }
  function fitVerdictOf(frame, isMulti, nestedInMultiFrame) {
    const none = { fitW: null, fitH: null, arrows: [], hideArrows: false };
    try {
      const frameRect = frame.getBoundingClientRect();
      const scaleX = frame.offsetWidth > 0 ? frameRect.width / frame.offsetWidth : 1;
      const scaleY = frame.offsetHeight > 0 ? frameRect.height / frame.offsetHeight : 1;
      const frameW = frameRect.width / (scaleX || 1);
      const frameH = frameRect.height / (scaleY || 1);
      const article = frame.closest(ARTICLE_SELECTOR);
      if (!isMulti && !article?.querySelector(`.${ARROW_HIDDEN_CLASS}`)) return none;
      const arrows = carouselArrowsOf(article ?? frame).map((a) => a.el).filter((el) => {
        if (frame.contains(el)) return true;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        return cx >= frameRect.left - 8 && cx <= frameRect.right + 8 && cy >= frameRect.top - 8 && cy <= frameRect.bottom + 8;
      });
      none.arrows = arrows;
      if (!isMulti) return none;
      if (nestedInMultiFrame ?? frame.parentElement?.closest(`.${FRAME_CLASS}.${MULTI_CLASS}`)) {
        return { ...none, arrows: [] };
      }
      if (frameW <= 0 || frameH <= 0) return none;
      const boxes = /* @__PURE__ */ new Map();
      let relativeSized = false;
      const mediaEls = Array.from(frame.querySelectorAll(FRAME_MEDIA_SELECTOR));
      for (const media of mediaEls) {
        const r = media.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const key = `${Math.round(r.left * 2)}:${Math.round(r.top * 2)}:${Math.round(r.width * 2)}`;
        if (boxes.has(key)) continue;
        boxes.set(key, r);
        if (!relativeSized && slideIsRelativeSized(media, frame, r.width, r.height)) {
          relativeSized = true;
        }
      }
      if (boxes.size < 2) return none;
      const rects = [...boxes.values()];
      if (rects.some((r) => r.width / (scaleX || 1) < 40 || r.height / (scaleY || 1) < 40)) return none;
      const extent = (Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left))) / (scaleX || 1);
      if (extent <= 0) return none;
      const chain = [
        frame,
        ...Array.from(
          frame.querySelectorAll(
            `.${CAP_CLASS}, .${SHELL_CLASS}, .${SCROLL_X_CLASS}`
          )
        )
      ];
      const hasScrollEvidence = chain.some((el) => isPotentialScrollX(el));
      if (arrows.length === 0 && !hasScrollEvidence) return none;
      const available = availableWidthOf(frame, frameRect.width) / (scaleX || 1);
      let scrollerOverflow = 0;
      let scrollLeft = 0;
      for (const el of chain) {
        if (el.clientWidth <= 0) continue;
        const holdsAll = mediaEls.every((m) => el === frame || el.contains(m));
        if (!holdsAll) continue;
        scrollerOverflow = Math.max(
          scrollerOverflow,
          el.scrollWidth - Math.max(available, el.clientWidth)
        );
        scrollLeft = Math.max(scrollLeft, el.scrollLeft || 0);
      }
      let dotsExceedSlides = false;
      if (article && extent <= Math.max(frameW, available)) {
        const dots = carouselDotsOf(article).filter(
          (d) => frame.contains(d.el) || frame.parentElement?.contains(d.el)
        );
        dotsExceedSlides = dots.length > boxes.size;
      }
      const pageable = dotsExceedSlides || scrollLeft > 4 || scrollerOverflow > 24;
      const alreadyFit = frame.classList.contains(FIT_CLASS);
      const existingW = alreadyFit ? parseFloat(frame.style.getPropertyValue(FIT_W_VAR)) : NaN;
      const existingH = alreadyFit ? parseFloat(frame.style.getPropertyValue(FIT_H_VAR)) : NaN;
      if (!relativeSized && existingW > available) {
        return {
          fitW: Math.round(existingW),
          fitH: existingH > 0 ? Math.round(existingH) : Math.round(frameH),
          arrows,
          hideArrows: !pageable && extent <= frameW + 8
        };
      }
      const canFit = !relativeSized && !pageable && extent < available - 24;
      const shouldFit = canFit && (extent < frameW - 24 || alreadyFit);
      const hideArrows = !pageable && (extent <= frameW + 8 || shouldFit);
      if (!shouldFit) return { ...none, hideArrows };
      const topGap = (Math.min(...rects.map((r) => r.top)) - frameRect.top) / (scaleY || 1);
      const bottomGap = (frameRect.bottom - Math.max(...rects.map((r) => r.bottom))) / (scaleY || 1);
      const contentH = (Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top))) / (scaleY || 1);
      const clampGap = (g) => Math.min(16, Math.max(0, g));
      const fitH = Math.ceil(clampGap(topGap) + contentH + clampGap(bottomGap));
      if (alreadyFit) {
        if (existingW > 0 && extent <= existingW + 8) {
          return {
            fitW: Math.round(existingW),
            fitH: existingH > 0 ? Math.round(existingH) : fitH,
            arrows,
            hideArrows
          };
        }
      }
      return { fitW: Math.ceil(extent), fitH, arrows, hideArrows };
    } catch {
      return none;
    }
  }
  function isQuoteFrame(frame) {
    const article = frame.closest(ARTICLE_SELECTOR);
    if (!article) return false;
    let root2 = article;
    let scope = mediaScopeOf(article, frame);
    if (scope === article) {
      const outer = article.parentElement?.closest(ARTICLE_SELECTOR);
      if (!outer) return false;
      if (!tweetIdOf(outer)) return false;
      const inQuotedRegion = quotedRegionsOf(outer).some(
        (region) => region === frame || region.contains(frame)
      );
      if (!inQuotedRegion) return false;
      root2 = outer;
      scope = mediaScopeOf(outer, frame);
      if (scope === outer) return false;
    }
    for (let card = frame.closest('[role="link"]'); card && root2.contains(card); card = card.parentElement?.closest('[role="link"]') ?? null) {
      if (card === scope) break;
      if (card.contains(scope) && isQuoteCard(root2, card)) {
        scope = card;
        break;
      }
    }
    const cardW = scope.getBoundingClientRect().width;
    const parentW = frame.parentElement?.getBoundingClientRect().width ?? 0;
    if (cardW <= 0 || parentW <= 0) return true;
    if (parentW < cardW * 0.45) return true;
    if (condensedThumbWidth(frame)) {
      const parent = frame.parentElement;
      if (parent) {
        const pcs = getComputedStyle(parent);
        const rowFlex = (pcs.display === "flex" || pcs.display === "inline-flex") && !pcs.flexDirection.startsWith("column");
        if (rowFlex) {
          const fr = frame.getBoundingClientRect();
          for (const t2 of scope.querySelectorAll(POST_TEXT_SELECTOR)) {
            if (frame.contains(t2)) continue;
            const tr = t2.getBoundingClientRect();
            if (tr.width > 40 && fr.top < tr.bottom - 8 && tr.top < fr.bottom - 8 && (tr.right <= fr.left + 8 || tr.left >= fr.right - 8)) {
              return true;
            }
          }
          return true;
        }
      }
    }
    return false;
  }
  function condensedThumbWidth(frame) {
    const cls = frame.className.toString();
    if (!/(?:^|\s)(?:shrink-0|flex-none)(?:\s|$)/.test(cls)) return null;
    if (!/(?:^|\s)aspect-square(?:\s|$)/.test(cls)) return null;
    const m = cls.match(/(?:^|\s)w-(\d+(?:\.\d+)?)(?:\s|$)/);
    if (m) {
      const px = parseFloat(m[1]) * 4;
      if (px >= 40 && px <= 240) return px;
    }
    const iw = parseFloat(frame.style.width);
    if (frame.style.width.endsWith("px") && iw >= 40 && iw <= 240) return iw;
    return null;
  }
  function quoteCardOf(frame) {
    const article = frame.closest(ARTICLE_SELECTOR);
    if (!article) return null;
    let root2 = article;
    let scope = mediaScopeOf(article, frame);
    if (scope === article) {
      const outer = article.parentElement?.closest(ARTICLE_SELECTOR);
      if (!outer || !tweetIdOf(outer)) return null;
      const inQuotedRegion = quotedRegionsOf(outer).some(
        (region) => region === frame || region.contains(frame)
      );
      if (!inQuotedRegion) return null;
      root2 = outer;
      scope = mediaScopeOf(outer, frame);
      if (scope === outer) return null;
    }
    for (let card = frame.closest('[role="link"]'); card && root2.contains(card); card = card.parentElement?.closest('[role="link"]') ?? null) {
      if (card === scope) break;
      if (card.contains(scope) && isQuoteCard(root2, card)) {
        scope = card;
        break;
      }
    }
    if (scope === root2 || scope === frame) return null;
    return scope;
  }
  function quoteBoxFloor(card) {
    let textLen = 0;
    for (const el of card.querySelectorAll(POST_TEXT_SELECTOR)) {
      textLen += (el.textContent || "").trim().length;
    }
    const byText = textLen <= 40 ? 340 : textLen <= 140 ? 440 : textLen <= 280 ? 520 : 600;
    const hasAuthor = !!card.querySelector(
      '[data-testid="User-Name"], img[src*="profile_images/"]'
    );
    return Math.max(byText, hasAuthor ? 380 : 340);
  }
  var articleRecords = /* @__PURE__ */ new WeakMap();
  var elementIds = /* @__PURE__ */ new WeakMap();
  var nextElementId = 1;
  function elementId(el) {
    let id = elementIds.get(el);
    if (id === void 0) {
      id = nextElementId++;
      elementIds.set(el, id);
    }
    return id;
  }
  var SIGNATURE_STYLE_PROPS = /^(?:width|height|min-width|max-width|min-height|max-height|padding|padding-.+|margin|margin-.+|aspect-ratio|overflow|overflow-.+|position|display|flex|flex-.+|top|left|right|bottom|inset|inset-.+|align-self|justify-self|order|grid-.+|gap|row-gap|column-gap|border|border-.+|box-sizing)$/;
  function stripSignatureStyle(style) {
    return relevantStyle(style, SIGNATURE_STYLE_PROPS);
  }
  var TAGGED_SELECTOR = `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}, .${RATIO_CLASS}, .${COVER_CLASS}, .${POSTER_CLASS}, .${FIT_CLASS}, .${QUOTE_CLASS}, .${QUOTE_BOX_CLASS}, .${ARROW_HIDDEN_CLASS}`;
  function omxTokensOf(el) {
    return Array.from(el.classList).filter((c) => c.startsWith("omx-")).sort().join(" ");
  }
  function omxVarsOf(el) {
    return [RATIO_VAR, FIT_W_VAR, FIT_H_VAR, "--omx-frame-w", QUOTE_BOX_W_VAR, THUMB_W_VAR].map((name) => el.style.getPropertyValue(name)).join("|");
  }
  function structureCount(article) {
    let count = 0;
    const walker = document.createTreeWalker(article, 1, {
      acceptNode: (node) => node.matches(PLAYER_SELECTOR) ? 2 : 1
    });
    while (walker.nextNode()) count++;
    return count;
  }
  function articleSignature(article, env) {
    const parts = [env];
    try {
      const postTexts = article.querySelectorAll(POST_TEXT_SELECTOR);
      parts.push(
        // Structure count, not raw text length: live counts / video
        // time text churn length without changing any verdict,
        // while a late card title / overlay arriving changes the
        // element count. No geometry reads here: clientWidth/
        // scrollWidth in the signature forced synchronous layout
        // in the observer microtask for every queued article;
        // column changes arrive via resize/settings (forced full
        // pass) or the environment part of the signature.
        `n${structureCount(article)}`,
        `pt${postTexts.length}`,
        `tm${article.querySelectorAll('a[href*="/status/"] time').length}`,
        `eg${article.querySelectorAll(".x-engagement-button").length}`,
        `tp${article.querySelectorAll(PHOTO_SELECTOR).length}`
      );
      for (const text of postTexts) {
        parts.push(`tx${textSignal(text.textContent || "")}`);
      }
      if (postTexts.length >= 2) {
        let hasTranslation = false;
        let hasCommunityNote = false;
        for (const el of article.querySelectorAll("span, div, button, a")) {
          if (el.children.length !== 0) continue;
          const leaf = (el.textContent || "").trim();
          if (!leaf) continue;
          if (!hasTranslation && TRANSLATION_CHROME_RE.test(leaf)) hasTranslation = true;
          if (!hasCommunityNote && COMMUNITY_NOTE_RE.test(leaf)) hasCommunityNote = true;
          if (hasTranslation && hasCommunityNote) break;
        }
        parts.push(`ch${hasTranslation ? "t" : ""}${hasCommunityNote ? "c" : ""}`);
      }
      for (const link of article.querySelectorAll(
        'a[href*="/status/"]'
      )) {
        parts.push(`s${link.getAttribute("href") || ""}`);
      }
      for (const card of article.querySelectorAll('[role="link"]')) {
        let residual = "";
        if (!card.querySelector(POST_TEXT_SELECTOR)) {
          let text = card.textContent || "";
          for (const time of card.querySelectorAll("time")) {
            text = text.replace(time.textContent || "", " ");
          }
          residual = /[^\s·•|/\\\-–—\d:]/u.test(text) ? "r" : "";
        }
        parts.push(`q${elementId(card)}:${relevantClasses(card)}:${residual}`);
      }
      for (const btn of article.querySelectorAll(
        'button, [role="button"], [role="tab"], [role="radio"]'
      )) {
        if (btn.classList.contains("x-engagement-button")) continue;
        if (btn.closest(PLAYER_SELECTOR)) continue;
        parts.push(`b${btn.getAttribute("aria-label") || ""}`);
      }
      const descriptor = /* @__PURE__ */ new Map();
      const describe = (el) => {
        let text = descriptor.get(el);
        if (text === void 0) {
          const htmlEl = el;
          text = [
            elementId(el),
            el.tagName,
            relevantClasses(el),
            stripSignatureStyle(htmlEl.getAttribute?.("style") || ""),
            el.getAttribute("role") || "",
            el.getAttribute("data-testid") || "",
            el.tagName === "A" ? el.getAttribute("href") || "" : ""
          ].join(":");
          descriptor.set(el, text);
        }
        return text;
      };
      const media = article.querySelectorAll(
        "img, video, " + ARTICLE_COVER_SELECTOR
      );
      for (const el of media) {
        let identity = "";
        if (el.tagName === "IMG") {
          const img = el;
          const ratio = img.naturalWidth > 0 && img.naturalHeight > 0 ? (img.naturalWidth / img.naturalHeight).toFixed(3) : "0";
          identity = `${mediaIdentityKey(img.src || img.getAttribute("src")) || img.getAttribute("src") || ""}|${img.getAttribute("alt") || ""}|${ratio}`;
        } else if (el.tagName === "VIDEO") {
          const video = el;
          const ratio = video.videoWidth > 0 && video.videoHeight > 0 ? (video.videoWidth / video.videoHeight).toFixed(3) : "0";
          identity = `${mediaIdentityKey(video.getAttribute("poster") || video.poster) || ""}|${ratio}`;
        }
        const chain = [];
        for (let node = el; node && node !== article; node = node.parentElement) {
          chain.push(describe(node));
        }
        parts.push(`m${identity}#${chain.join(">")}`);
      }
      for (const frame of article.querySelectorAll(
        `.${SCROLL_X_CLASS}`
      )) {
        parts.push(`g${elementId(frame)}:${frame.scrollLeft > 4 ? 1 : 0}`);
      }
    } catch {
      return `uncomputable:${Math.random()}`;
    }
    return parts.join(";");
  }
  function recordArticle(article, env, knownSig) {
    try {
      const tagged = [];
      for (const el of article.querySelectorAll(TAGGED_SELECTOR)) {
        tagged.push([el, omxTokensOf(el), omxVarsOf(el)]);
      }
      articleRecords.set(article, {
        // Reuse the signature computed for the unchanged check:
        // tagging only adds omx-* classes/vars, which the signature
        // deliberately excludes, so recomputing it (full subtree +
        // ancestor-chain scan) after every pass was pure waste —
        // on media-heavy search results it doubled classify cost.
        sig: knownSig ?? articleSignature(article, env),
        tagged
      });
    } catch {
    }
  }
  function articleUnchanged(article, env, sigOut) {
    const record = articleRecords.get(article);
    const sig = articleSignature(article, env);
    sigOut?.set(article, sig);
    if (!record || record.sig !== sig) return false;
    for (const [el, tokens, vars] of record.tagged) {
      if (!el.isConnected || !article.contains(el)) return false;
      const now = new Set(omxTokensOf(el).split(" ").filter(Boolean));
      for (const token of tokens.split(" ").filter(Boolean)) {
        if (!now.has(token)) return false;
      }
      if (omxVarsOf(el) !== vars) return false;
    }
    return true;
  }
  function classifyEnv() {
    const root2 = document.documentElement;
    let vars = "";
    passRootVars = null;
    try {
      const cs = getComputedStyle(root2);
      passRootVars = {
        maxHeight: cs.getPropertyValue("--omx-image-max-height"),
        scale: cs.getPropertyValue("--omx-image-scale")
      };
      vars = `${passRootVars.maxHeight}|${passRootVars.scale}`;
    } catch {
    }
    return [
      Math.round((globalThis.innerWidth || 0) / 50),
      Math.round((globalThis.innerHeight || 0) / 50),
      root2.className,
      root2.getAttribute("data-omx-full-media") || "",
      vars
    ].join("|");
  }
  function classifyMediaFrames(onlyArticles, opts) {
    classifyPass++;
    inClassifyPass = true;
    passCapPx = void 0;
    passRootVars = null;
    classifyPerf.passes++;
    try {
      const env = classifyEnv();
      const allArticles = onlyArticles ? Array.from(onlyArticles) : postElements();
      const knownSigs = /* @__PURE__ */ new Map();
      const activeArticles = onlyArticles && !opts?.force ? allArticles.filter((article) => {
        if (articleUnchanged(article, env, knownSigs)) {
          classifyPerf.skipped++;
          return false;
        }
        return true;
      }) : allArticles;
      classifyPerf.articles += activeArticles.length;
      if (onlyArticles && activeArticles.length === 0) return;
      const frames = /* @__PURE__ */ new Map();
      const caps = /* @__PURE__ */ new Set();
      const shells = /* @__PURE__ */ new Set();
      const posterImgs = /* @__PURE__ */ new Set();
      const mark = (frame, multi) => {
        if (!frame) return;
        frames.set(frame, (frames.get(frame) ?? false) || multi);
      };
      const frameMediaCounts = /* @__PURE__ */ new Map();
      const markChain = (media, postRoot, multi) => {
        const { chain, frame, shells: chainShells } = capChainOf(media, postRoot, multi);
        for (const el of chain) caps.add(el);
        for (const el of chainShells) shells.add(el);
        let frameMediaCount = frame ? frameMediaCounts.get(frame) : 0;
        if (frame && frameMediaCount === void 0) {
          frameMediaCount = distinctVideoCount(
            Array.from(frame.querySelectorAll("video")),
            Array.from(frame.querySelectorAll("img")).filter(
              (img) => isPosterImage(img)
            )
          ) + Array.from(
            frame.querySelectorAll('img[src*="pbs.twimg.com/media/"]')
          ).filter((img) => !isPosterImage(img)).length;
          frameMediaCounts.set(frame, frameMediaCount);
        }
        frameMediaCount ??= 0;
        const frameMulti = multi || frameMediaCount > 1;
        mark(frame, frameMulti);
      };
      const photoRoots = onlyArticles ? activeArticles : [document];
      for (const photo of photoRoots.flatMap(
        (r) => Array.from(r.querySelectorAll(PHOTO_SELECTOR))
      )) {
        try {
          const frame = photo.closest(OLD_FRAME_SELECTOR);
          if (!frame) continue;
          const multi = frame.querySelectorAll(PHOTO_SELECTOR).length > 1;
          mark(frame, multi);
          caps.add(frame);
          caps.add(photo);
          for (const img of photo.querySelectorAll("img")) {
            caps.add(img);
            if (isPosterImage(img)) posterImgs.add(img);
          }
        } catch {
        }
      }
      for (const article of activeArticles) {
        try {
          const allImages = allPostImagesOf(article);
          const images = allImages.filter((img) => !isPosterImage(img));
          const posters = Array.from(
            article.querySelectorAll("img")
          ).filter((img) => isPosterImage(img));
          const videos = Array.from(article.querySelectorAll("video"));
          const scopeMulti = /* @__PURE__ */ new Map();
          const scopeOf = /* @__PURE__ */ new Map();
          const scopeFor = (node) => {
            let scope = scopeOf.get(node);
            if (!scope) {
              scope = mediaScopeOf(article, node);
              scopeOf.set(node, scope);
            }
            return scope;
          };
          const multiFor = (node) => {
            const scope = scopeFor(node);
            let verdict = scopeMulti.get(scope);
            if (verdict === void 0) {
              const inScope = (el) => scopeFor(el) === scope;
              const count = images.filter(inScope).length + distinctVideoCount(videos.filter(inScope), posters.filter(inScope));
              verdict = count > 1;
              scopeMulti.set(scope, verdict);
            }
            return verdict;
          };
          for (const img of posters) posterImgs.add(img);
          for (const img of images) {
            markChain(img, article, multiFor(img));
          }
          for (const video of videos) {
            markChain(video, article, multiFor(video));
          }
          for (const img of posters) {
            markChain(img, article, multiFor(img));
          }
          for (const img of article.querySelectorAll(CARD_IMAGE_SELECTOR)) {
            markChain(img, article, false);
          }
          for (const cover of article.querySelectorAll(ARTICLE_COVER_SELECTOR)) {
            markChain(cover, article, false);
          }
        } catch {
        }
      }
      for (const el of caps) {
        try {
          addClass(el, CAP_CLASS);
        } catch {
        }
      }
      for (const el of shells) {
        try {
          addClass(el, SHELL_CLASS);
        } catch {
        }
      }
      for (const el of posterImgs) {
        try {
          addClass(el, POSTER_CLASS);
        } catch {
        }
      }
      const taggedSelector = `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}, .${RATIO_CLASS}, .${COVER_CLASS}, .${POSTER_CLASS}, .${FIT_CLASS}, .${QUOTE_CLASS}`;
      const tagged = onlyArticles ? activeArticles.flatMap(
        (a) => Array.from(a.querySelectorAll(taggedSelector))
      ) : Array.from(document.querySelectorAll(taggedSelector));
      for (const el of tagged) {
        try {
          if (el.closest(".omx-tweet-popup")) continue;
          if (!frames.has(el)) {
            removeClass(el, FRAME_CLASS);
            removeClass(el, MULTI_CLASS);
            removeClass(el, QUOTE_CLASS);
          }
          if (!caps.has(el)) removeClass(el, CAP_CLASS);
          if (!shells.has(el)) removeClass(el, SHELL_CLASS);
          if (!posterImgs.has(el)) removeClass(el, POSTER_CLASS);
          if (!frames.has(el)) {
            removeClass(el, INLINE_CLASS);
            removeClass(el, RATIO_CLASS);
            removeClass(el, COVER_CLASS);
            removeClass(el, FIT_CLASS);
            removeVar(el, "--omx-frame-w");
            removeVar(el, RATIO_VAR);
            removeVar(el, LEGACY_RATIO_VAR);
            removeVar(el, FIT_W_VAR);
            removeVar(el, FIT_H_VAR);
            removeVar(el, THUMB_W_VAR);
          }
          if (!frames.has(el) && !caps.has(el) && !shells.has(el)) {
            removeClass(el, SCROLL_X_CLASS);
          }
        } catch {
        }
      }
      const verdicts = [];
      classifyPerf.frames += frames.size;
      for (const [frame, isMulti] of frames) {
        try {
          const iw = parseFloat(frame.style.width);
          const inlineW = !isMulti && frame.style.width.endsWith("px") && iw > 0 ? iw : null;
          const inPopup = !!frame.closest(".omx-tweet-popup");
          classifyPerf.ratioVerdicts++;
          const verdict = frameRatioOf(frame, isMulti, !inPopup);
          let ratio = verdict.ratio;
          if (inPopup && !verdict.intrinsicKnown) {
            try {
              const existing = saneRatio(
                parseFloat(getComputedStyle(frame).getPropertyValue(RATIO_VAR))
              );
              if (existing) ratio = existing;
            } catch {
            }
          }
          const scrollX = isMulti && isScrollXElement(frame);
          classifyPerf.quoteVerdicts++;
          const quote = isQuoteFrame(frame);
          verdicts.push({
            // Fixed thumb in a row beside text (condensed quote or
            // summary link card): pin native width whoever owns it,
            // or the single-frame width rule balloons it (phaseBB).
            thumbW: (() => {
              const tw = condensedThumbWidth(frame);
              if (!tw) return null;
              if (quote) return tw;
              const parent = frame.parentElement;
              if (!parent) return null;
              const pcs = getComputedStyle(parent);
              return (pcs.display === "flex" || pcs.display === "inline-flex") && !pcs.flexDirection.startsWith("column") ? tw : null;
            })(),
            frame,
            isMulti,
            inlineW,
            ratio,
            cover: verdict.cover || inPopup && !verdict.intrinsicKnown && frame.classList.contains(COVER_CLASS),
            scrollX,
            quote,
            // Container ratio stands until the intrinsic size
            // arrives, then the frame re-syncs to the video (or
            // cover verdict).
            watchRatio: !inPopup && !verdict.intrinsicKnown
          });
        } catch {
        }
      }
      for (const v of verdicts) {
        try {
          const { frame } = v;
          addClass(frame, FRAME_CLASS);
          if (v.inlineW) {
            addClass(frame, INLINE_CLASS);
            setVar(frame, "--omx-frame-w", `${v.inlineW}px`);
          } else {
            removeClass(frame, INLINE_CLASS);
            removeVar(frame, "--omx-frame-w");
          }
          removeVar(frame, LEGACY_RATIO_VAR);
          if (v.ratio) {
            const existing = parseFloat(frame.style.getPropertyValue(RATIO_VAR));
            if (!(existing > 0 && Math.abs(existing - v.ratio) / v.ratio < 0.015)) {
              setVar(frame, RATIO_VAR, String(Math.round(v.ratio * 1e6) / 1e6));
            }
            addClass(frame, RATIO_CLASS);
          } else {
            removeClass(frame, RATIO_CLASS);
            removeVar(frame, RATIO_VAR);
          }
          if (v.watchRatio) watchMediaRatio(frame);
          toggleClass(frame, COVER_CLASS, v.cover);
          toggleClass(frame, SCROLL_X_CLASS, v.scrollX);
          toggleClass(frame, MULTI_CLASS, v.isMulti);
          toggleClass(frame, QUOTE_CLASS, v.quote);
          if (v.thumbW) setVar(frame, THUMB_W_VAR, `${v.thumbW}px`);
          else removeVar(frame, THUMB_W_VAR);
        } catch {
        }
      }
      const multiFrames = new Set(
        Array.from(frames).filter(([, m]) => m).map(([f]) => f)
      );
      const multiAncestors = /* @__PURE__ */ new Set();
      for (const f of multiFrames) {
        for (let n = f.parentElement; n; n = n.parentElement) {
          if (multiAncestors.has(n)) break;
          multiAncestors.add(n);
        }
      }
      const hasMultiAncestor = (el) => {
        for (let n = el.parentElement; n; n = n.parentElement) {
          if (multiFrames.has(n)) return true;
        }
        return false;
      };
      const fitVerdicts = [];
      for (const v of verdicts) {
        try {
          classifyPerf.fitVerdicts++;
          const nestedInMultiFrame = hasMultiAncestor(v.frame);
          fitVerdicts.push({
            frame: v.frame,
            fit: fitVerdictOf(v.frame, v.isMulti, nestedInMultiFrame)
          });
        } catch {
        }
      }
      const chainScrollX = [];
      for (const el of /* @__PURE__ */ new Set([...caps, ...shells])) {
        try {
          if (frames.has(el)) continue;
          const inMulti = multiAncestors.has(el) || hasMultiAncestor(el);
          chainScrollX.push([el, inMulti && isScrollXElement(el)]);
        } catch {
        }
      }
      const hiddenArrows = onlyArticles ? activeArticles.flatMap(
        (a) => Array.from(a.querySelectorAll(`.${ARROW_HIDDEN_CLASS}`))
      ) : Array.from(document.querySelectorAll(`.${ARROW_HIDDEN_CLASS}`));
      const arrowsSeen = /* @__PURE__ */ new Set();
      for (const { frame, fit } of fitVerdicts) {
        try {
          if (fit.fitW) {
            setVar(frame, FIT_W_VAR, `${fit.fitW}px`);
            setVar(frame, FIT_H_VAR, `${fit.fitH}px`);
            addClass(frame, FIT_CLASS);
          } else {
            removeClass(frame, FIT_CLASS);
            removeVar(frame, FIT_W_VAR);
            removeVar(frame, FIT_H_VAR);
          }
          for (const arrow of fit.arrows) {
            if (arrowsSeen.has(arrow)) continue;
            arrowsSeen.add(arrow);
            toggleClass(arrow, ARROW_HIDDEN_CLASS, fit.hideArrows);
          }
        } catch {
        }
      }
      for (const [el, on] of chainScrollX) {
        try {
          toggleClass(el, SCROLL_X_CLASS, on);
        } catch {
        }
      }
      for (const el of hiddenArrows) {
        try {
          if (!arrowsSeen.has(el)) removeClass(el, ARROW_HIDDEN_CLASS);
        } catch {
        }
      }
      try {
        const layoutOn = !!document.getElementById("omx-layout-style");
        const rootEl = document.documentElement;
        const fullMedia = rootEl.getAttribute("data-omx-full-media") === "1";
        let imageScale = 0.5;
        try {
          const parsed = parseFloat(
            rootVars()?.scale ?? getComputedStyle(rootEl).getPropertyValue("--omx-image-scale")
          );
          if (parsed > 0) imageScale = parsed;
        } catch {
        }
        let capPx = (globalThis.innerHeight || 0) / 2;
        try {
          const raw = (rootVars()?.maxHeight ?? getComputedStyle(rootEl).getPropertyValue("--omx-image-max-height")).trim();
          const parsed = parseFloat(raw);
          if (parsed > 0) {
            capPx = raw.endsWith("vh") ? parsed / 100 * (globalThis.innerHeight || 0) : parsed;
          }
        } catch {
        }
        const groups = /* @__PURE__ */ new Map();
        for (const v of verdicts) {
          try {
            if (v.quote || v.cover) continue;
            if (verdicts.some((o) => o !== v && o.frame.contains(v.frame))) {
              continue;
            }
            const inPopup = !!v.frame.closest(".omx-tweet-popup");
            if (!inPopup && !layoutOn) continue;
            if (!v.isMulti && !inPopup && !v.inlineW && !fullMedia && imageScale < 0.999) {
              continue;
            }
            const card = quoteCardOf(v.frame);
            if (!card) continue;
            if (card.querySelector(
              '[role="radio"], [data-testid="card.wrapper"]'
            )) {
              continue;
            }
            if (card.classList.contains(FRAME_CLASS) || card.classList.contains(SHELL_CLASS)) {
              continue;
            }
            const fr = v.frame.getBoundingClientRect();
            const cr = card.getBoundingClientRect();
            if (fr.width < 120 || cr.width < 320) continue;
            let besideText = false;
            for (const t2 of card.querySelectorAll(POST_TEXT_SELECTOR)) {
              const tr = t2.getBoundingClientRect();
              if (tr.width > 40 && fr.top < tr.bottom - 8 && fr.left > tr.left + 40 && tr.right <= fr.left + 8) {
                besideText = true;
                break;
              }
            }
            if (besideText) continue;
            let formulaW = 0;
            if (inPopup) {
              formulaW = Math.min(
                (globalThis.innerWidth || 0) * 0.64,
                680,
                (globalThis.innerHeight || 0) * 0.52 * (v.ratio || 999)
              );
              if (!v.isMulti) {
                const natural = parseFloat(
                  v.frame.style.getPropertyValue("--omx-natural-w")
                );
                if (natural > 0) formulaW = Math.min(formulaW, natural);
              }
            }
            const formulaCapW = !inPopup && v.ratio && !v.inlineW && !v.frame.classList.contains(FIT_CLASS) ? capPx * v.ratio : 0;
            const group = groups.get(card);
            if (group) {
              group.frameW = Math.max(group.frameW, fr.width, formulaW);
              group.formulaCapW = Math.max(group.formulaCapW, formulaCapW);
              group.frameRight = Math.max(group.frameRight, fr.right);
              group.frameTop = Math.min(group.frameTop, fr.top);
              group.frameLeft = Math.min(group.frameLeft, fr.left);
            } else {
              groups.set(card, {
                frameW: Math.max(fr.width, formulaW),
                formulaCapW,
                frameRight: fr.right,
                frameTop: fr.top,
                frameLeft: fr.left
              });
            }
          } catch {
          }
        }
        const desired = /* @__PURE__ */ new Set();
        const quoteWrites = [];
        for (const [card, group] of groups) {
          try {
            const parent = card.parentElement;
            if (!parent) continue;
            const pcs = getComputedStyle(parent);
            if ((pcs.display === "flex" || pcs.display === "inline-flex") && !pcs.flexDirection.startsWith("column")) {
              continue;
            }
            const pr = parent.getBoundingClientRect();
            const available = pr.width - (parseFloat(pcs.paddingLeft) || 0) - (parseFloat(pcs.paddingRight) || 0);
            const cs = getComputedStyle(card);
            const chromeX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0);
            const cr = card.getBoundingClientRect();
            const contentRight = cr.right - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderRightWidth) || 0);
            const effectiveFrameW = Math.max(
              group.frameW,
              Math.min(group.formulaCapW, Math.max(0, available - chromeX))
            );
            const target = Math.ceil(
              Math.max(effectiveFrameW, quoteBoxFloor(card)) + chromeX
            );
            const blankRight = contentRight - group.frameRight;
            const tagged2 = card.classList.contains(QUOTE_BOX_CLASS);
            const fitsAvailable = target < available - 24 || tagged2 && available <= cr.width + 24;
            if (fitsAvailable && (blankRight > 56 || tagged2)) {
              quoteWrites.push([card, target]);
              desired.add(card);
            }
          } catch {
          }
        }
        for (const [card, target] of quoteWrites) {
          setVar(card, QUOTE_BOX_W_VAR, `${target}px`);
          addClass(card, QUOTE_BOX_CLASS);
        }
        const cleanup = /* @__PURE__ */ new Set();
        if (onlyArticles) {
          for (const article of activeArticles) {
            for (const el of article.querySelectorAll(
              `.${QUOTE_BOX_CLASS}`
            )) {
              cleanup.add(el);
            }
            for (let el = article.parentElement; el && !el.classList.contains("omx-tp-body"); el = el.parentElement) {
              if (el.classList.contains(QUOTE_BOX_CLASS)) cleanup.add(el);
            }
          }
        } else {
          for (const el of document.querySelectorAll(
            `.${QUOTE_BOX_CLASS}`
          )) {
            cleanup.add(el);
          }
        }
        for (const card of cleanup) {
          try {
            if (desired.has(card)) continue;
            const frameOutsideBatch = Array.from(
              card.querySelectorAll(`.${FRAME_CLASS}`)
            ).some(
              (f) => !verdicts.some((v) => v.frame === f) && !activeArticles.some((a) => a.contains(f))
            );
            if (frameOutsideBatch && onlyArticles) continue;
            removeClass(card, QUOTE_BOX_CLASS);
            removeVar(card, QUOTE_BOX_W_VAR);
          } catch {
          }
        }
      } catch {
      }
      for (const article of activeArticles) {
        if (article.isConnected) {
          recordArticle(article, env, knownSigs.get(article));
        }
      }
    } catch {
    } finally {
      inClassifyPass = false;
      publishClassifyPerf();
    }
  }
  function clearMediaFrames() {
    const taggedSelector = `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}, .${RATIO_CLASS}, .${COVER_CLASS}, .${POSTER_CLASS}, .${FIT_CLASS}, .${ARROW_HIDDEN_CLASS}, .${QUOTE_CLASS}, .${QUOTE_BOX_CLASS}`;
    for (const el of document.querySelectorAll(taggedSelector)) {
      el.classList.remove(FRAME_CLASS, CAP_CLASS, SHELL_CLASS, MULTI_CLASS, INLINE_CLASS, SCROLL_X_CLASS, RATIO_CLASS, COVER_CLASS, POSTER_CLASS, FIT_CLASS, ARROW_HIDDEN_CLASS, QUOTE_CLASS, QUOTE_BOX_CLASS);
      el.style.removeProperty("--omx-frame-w");
      el.style.removeProperty(RATIO_VAR);
      el.style.removeProperty(LEGACY_RATIO_VAR);
      el.style.removeProperty(FIT_W_VAR);
      el.style.removeProperty(FIT_H_VAR);
      el.style.removeProperty(QUOTE_BOX_W_VAR);
      el.style.removeProperty(THUMB_W_VAR);
    }
    for (const el of document.querySelectorAll("[data-omx-ratio-watch]")) {
      delete el.dataset.omxRatioWatch;
    }
  }

  // src/features/layout.ts
  var ROOT_ATTR = "data-omx-layout-root";
  var INNER_ATTR = "data-omx-layout-inner";
  var PAGE_ATTR = "data-omx-layout-page";
  function tagOnly(el, attr) {
    for (const other of document.querySelectorAll(`[${attr}]`)) {
      if (other !== el) other.removeAttribute(attr);
    }
    if (!el.hasAttribute(attr)) el.setAttribute(attr, "1");
  }
  function markLayoutRoot() {
    const main = document.querySelector("main");
    if (main) {
      const inner = main.parentElement;
      const outer = inner?.parentElement;
      const page = outer?.parentElement;
      if (inner && outer && page && inner !== document.body && outer !== document.body && page !== document.body && inner !== document.documentElement && outer !== document.documentElement && page !== document.documentElement) {
        tagOnly(outer, ROOT_ATTR);
        tagOnly(inner, INNER_ATTR);
        tagOnly(page, PAGE_ATTR);
        return;
      }
    }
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
    tagOnly(node, ROOT_ATTR);
  }
  var RESERVED_SEGMENTS = /* @__PURE__ */ new Set([
    "home",
    "explore",
    "notifications",
    "messages",
    "search",
    "settings",
    "i",
    "compose",
    "login",
    "logout",
    "signup",
    "tos",
    "privacy",
    "about",
    "premium",
    "verified",
    "jobs",
    "communities",
    "grok",
    "bookmarks"
  ]);
  function publishRoute() {
    try {
      const path = location.pathname || "";
      const seg = path.split("/").filter(Boolean);
      const route = path.startsWith("/search") ? "search" : /\/status\/\d+/.test(path) ? "detail" : path.startsWith("/i/history") || path.startsWith("/i/bookmarks") ? "history" : path.startsWith("/explore") ? "explore" : path.startsWith("/notifications") ? "notifications" : path.startsWith("/i/lists") || seg[1] === "lists" ? "lists" : path.startsWith("/i/article") || seg[1] === "article" || seg[1] === "articles" ? "article" : seg.length >= 1 && seg.length <= 2 && !RESERVED_SEGMENTS.has(seg[0].toLowerCase()) && !["photo", "header_photo", "followers", "following", "verified_followers", "creator-subscriptions", "affiliates"].includes((seg[1] || "").toLowerCase()) ? "profile" : "other";
      if (document.documentElement.dataset.omxRoute !== route) {
        document.documentElement.dataset.omxRoute = route;
      }
      const f = new URLSearchParams(location.search).get("f");
      document.documentElement.dataset.omxSearchMedia = route === "search" && (f === "media" || f === "image") ? "1" : "0";
    } catch {
    }
  }
  var initialForce = false;
  function startLayout() {
    publishRoute();
    window.addEventListener("popstate", publishRoute);
    applyLayout(getSettings().layout);
    if (getSettings().enabled) {
      markLayoutRoot();
      initialForce = true;
    }
    const dirty = /* @__PURE__ */ new Set();
    const dirtyForce = /* @__PURE__ */ new Set();
    let shellDirty = true;
    let flushQueued = false;
    const safePathname = () => {
      try {
        return location.pathname || "";
      } catch {
        return "";
      }
    };
    const raf = (cb) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(cb);
      else setTimeout(cb, 16);
    };
    const SLICE_MAX_ARTICLES = 16;
    let sliceSize = 4;
    let forceSliceSize = 8;
    const heavyRoute = () => {
      const p = safePathname();
      return p.startsWith("/search") || /\/status\/\d+/.test(p);
    };
    let lastClassifyAt = 0;
    let lastUrgentAt = 0;
    const flushDirty = (budgeted) => {
      publishRoute();
      if (!getSettings().enabled) {
        dirty.clear();
        dirtyForce.clear();
        shellDirty = false;
        return;
      }
      if (shellDirty && (getSettings().layout.enabled || getSettings().reading.focusMode)) {
        const main = document.querySelector("main");
        const root2 = document.querySelector(`[${ROOT_ATTR}]`);
        if (!main || !root2 || !root2.contains(main)) markLayoutRoot();
      }
      shellDirty = false;
      if (dirty.size === 0) return;
      const onSearch = heavyRoute();
      if (!budgeted && !onSearch && dirty.size <= 4) {
        const batch = new Set([...dirty].filter((a) => a.isConnected));
        const force = [...batch].some((a) => dirtyForce.has(a));
        dirty.clear();
        dirtyForce.clear();
        if (batch.size === 0) return;
        lastClassifyAt = performance.now();
        classifyMediaFrames(batch, force ? { force: true } : void 0);
        return;
      }
      const vh = window.innerHeight || 800;
      const ordered = [...dirty].filter((a) => a.isConnected).map((a) => ({ a, d: Math.abs(a.getBoundingClientRect().top - vh / 2) })).sort((x2, y) => x2.d - y.d).map((x2) => x2.a);
      dirty.clear();
      for (const a of [...dirtyForce]) if (!a.isConnected) dirtyForce.delete(a);
      if (ordered.length === 0) return;
      const flushStart = performance.now();
      let idx = 0;
      while (idx < ordered.length) {
        const headForce = dirtyForce.has(ordered[idx]);
        const cap = headForce ? forceSliceSize : sliceSize;
        let end = idx;
        while (end < ordered.length && end - idx < cap && dirtyForce.has(ordered[end]) === headForce) end++;
        const batch = new Set(ordered.slice(idx, end));
        idx += batch.size;
        const force = [...batch].some((a) => dirtyForce.has(a));
        for (const a of batch) dirtyForce.delete(a);
        const start2 = performance.now();
        classifyMediaFrames(batch, force ? { force: true } : void 0);
        const took = performance.now() - start2;
        sliceSize = took > 10 ? Math.max(1, sliceSize - 1) : took < 6 ? Math.min(SLICE_MAX_ARTICLES, sliceSize * 2) : sliceSize;
        if (force) {
          forceSliceSize = took > 10 ? Math.max(1, Math.floor(forceSliceSize / 2)) : took < 6 ? Math.min(SLICE_MAX_ARTICLES, forceSliceSize * 2) : forceSliceSize;
        }
        if (performance.now() - flushStart >= 8) break;
      }
      for (const article of ordered.slice(idx)) dirty.add(article);
      lastClassifyAt = performance.now();
      if (dirty.size > 0) refresh(false, true);
    };
    const refresh = (urgent = false, continuation = false) => {
      if (flushQueued) return;
      flushQueued = true;
      if (heavyRoute() || dirty.size > 4 || !urgent && performance.now() - lastClassifyAt < 32) {
        const schedule = continuation ? (cb) => setTimeout(cb, 0) : raf;
        schedule(() => {
          flushQueued = false;
          flushDirty(true);
        });
      } else {
        queueMicrotask(() => {
          flushQueued = false;
          flushDirty(false);
        });
      }
    };
    const enqueueForceAll = () => {
      sliceSize = 4;
      forceSliceSize = 8;
      for (const a of postElements()) {
        dirty.add(a);
        dirtyForce.add(a);
      }
      if (dirty.size > 0) refresh(false, true);
    };
    registerClassifyEnqueue((article) => {
      dirty.add(article);
      const now = performance.now();
      const urgent = now - lastUrgentAt >= 32;
      if (urgent) lastUrgentAt = now;
      refresh(urgent);
    });
    if (initialForce) {
      initialForce = false;
      enqueueForceAll();
    }
    const observer2 = new MutationObserver((mutations) => {
      if (!getSettings().enabled) return;
      for (const m of mutations) {
        const target = m.target;
        if (target instanceof Element && target.closest(".omx-lightbox, #omx-root")) continue;
        if (m.type === "attributes") {
          if (!(target instanceof Element)) continue;
          if (m.attributeName === "class") {
            if (!shapeClassChanged(m.oldValue, target.getAttribute("class"))) continue;
            const tag2 = target.tagName;
            if (tag2 !== "IMG" && tag2 !== "VIDEO" && !target.querySelector("img, video")) continue;
            const article2 = target.closest?.(ARTICLE_SELECTOR);
            if (article2) dirty.add(article2);
            continue;
          }
          if (m.attributeName === "style" && m.oldValue !== null) {
            const relevantDecls = (v) => (v.match(
              /(?:^|;)\s*(?:width|height|min-width|max-width|min-height|max-height|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|aspect-ratio|overflow(?:-[a-z-]+)?|position|display|flex(?:-[a-z-]+)?|top|left|right|bottom|inset(?:-[a-z-]+)?|align-self|justify-self|order|grid-[a-z-]+|gap|row-gap|column-gap|border(?:-[a-z-]+)?|box-sizing)\s*:[^;]*/gi
            ) || []).map((d) => {
              const t2 = d.replace(/^;\s*/, "").trim();
              const colon = t2.indexOf(":");
              return colon > 0 ? t2.slice(0, colon).trim().toLowerCase() + ":" + t2.slice(colon + 1).trim() : t2;
            }).join(";");
            if (relevantDecls(m.oldValue) === relevantDecls(target.getAttribute("style") || "")) {
              continue;
            }
          }
          const tag = target.tagName;
          const isMediaEl = tag === "IMG" || tag === "VIDEO" || tag === "SOURCE";
          if (m.attributeName === "src" && !isMediaEl) continue;
          if (m.attributeName === "style" && !isMediaEl && !target.classList.contains("omx-media-frame") && !target.classList.contains("omx-media-shell") && !target.classList.contains("omx-media-cap") && !target.querySelector("img, video")) {
            continue;
          }
          const article = target.closest?.(ARTICLE_SELECTOR);
          if (article) dirty.add(article);
          continue;
        }
        const hasElementChange = [...m.addedNodes, ...m.removedNodes].some(
          (node) => node instanceof Element && !node.classList.contains("omx-inline-btn") && !node.classList.contains("omx-hidden-bar") && node.id !== "omx-root"
        );
        if (!hasElementChange) continue;
        if (target instanceof Element) {
          const article = target.closest?.(ARTICLE_SELECTOR);
          if (article) dirty.add(article);
          else shellDirty = true;
        }
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.classList?.contains("omx-hidden-bar")) continue;
          if (node.classList?.contains("omx-inline-btn")) continue;
          if (node.id === "omx-root") continue;
          if (node.matches?.(ARTICLE_SELECTOR)) dirty.add(node);
          for (const inner of node.querySelectorAll?.(ARTICLE_SELECTOR) ?? []) {
            dirty.add(inner);
          }
        }
      }
      if (dirty.size > 0 || shellDirty) refresh();
    });
    let observing2 = false;
    const syncObserver = () => {
      const enabled = getSettings().enabled;
      if (enabled && !observing2) {
        observer2.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["style", "src", "class"],
          attributeOldValue: true
        });
        observing2 = true;
      } else if (!enabled && observing2) {
        observer2.disconnect();
        observing2 = false;
        dirty.clear();
        dirtyForce.clear();
      }
    };
    syncObserver();
    let fitRefreshTimer = null;
    const scheduleFitRefresh = () => {
      if (fitRefreshTimer) clearTimeout(fitRefreshTimer);
      fitRefreshTimer = setTimeout(() => {
        fitRefreshTimer = null;
        if (getSettings().enabled) enqueueForceAll();
      }, 300);
    };
    window.addEventListener("resize", scheduleFitRefresh);
    let wasEnabled = getSettings().enabled;
    let prevMediaSize = "";
    const mediaSizeKey = () => {
      const l = getSettings().layout;
      const r = getSettings().reading;
      return `${l.enabled}|${l.imageScale}|${l.imageMaxHeight}|${l.fullWidthMedia}|${l.centerPct}|${l.leftPct}|${l.rightPct}|${l.fullWidth}|${l.hideLeft}|${l.hideSidebar}|${l.centerFill}|${l.rightGap}|${r.contentWidth}|${r.contentFollowCenter}|${r.focusMode}`;
    };
    prevMediaSize = mediaSizeKey();
    onSettingsChange((settings) => {
      applyLayout(settings.layout);
      syncObserver();
      if (!settings.enabled) {
        if (wasEnabled) clearMediaFrames();
        wasEnabled = false;
        prevMediaSize = mediaSizeKey();
        return;
      }
      if (settings.layout.enabled || settings.reading.focusMode) markLayoutRoot();
      if (!wasEnabled) enqueueForceAll();
      else if (mediaSizeKey() !== prevMediaSize) scheduleFitRefresh();
      prevMediaSize = mediaSizeKey();
      wasEnabled = true;
    });
  }

  // src/features/appearance.ts
  function startAppearance() {
    applyAppearance(getSettings().appearance);
    onSettingsChange((settings) => applyAppearance(settings.appearance));
  }

  // src/features/posts.ts
  var seen = /* @__PURE__ */ new Map();
  var pending = /* @__PURE__ */ new Map();
  var SEEN_CAP = 1e4;
  function markSeen(id, textLen = 0, mediaCount = 0, mediaScore = 0) {
    const now = Date.now();
    const state = seen.get(id);
    if (state) {
      state.lastSeen = now;
      state.textLen = Math.max(state.textLen, textLen);
      state.mediaCount = Math.max(state.mediaCount, mediaCount);
      state.mediaScore = Math.max(state.mediaScore, mediaScore);
      return;
    }
    seen.set(id, { firstSeen: now, lastSeen: now, textLen, mediaCount, mediaScore });
    while (seen.size > SEEN_CAP) {
      const oldest = seen.keys().next().value;
      if (oldest === void 0) break;
      seen.delete(oldest);
    }
  }
  function isRicherCapture(id, textLen, mediaCount, mediaScore = 0) {
    const state = seen.get(id);
    if (!state) return true;
    if (state.textLen === 0 && textLen > 0) return true;
    if (textLen > state.textLen + 20) return true;
    if (state.mediaCount === 0 && mediaCount > 0) return true;
    if (mediaScore > state.mediaScore) return true;
    return false;
  }
  function mediaScoreOf(media) {
    return (media || []).filter((m) => !m.undownloadable).length;
  }
  function richerMedia(a, b) {
    const scoreA = mediaScoreOf(a);
    const scoreB = mediaScoreOf(b);
    if (scoreA !== scoreB) return scoreA > scoreB ? a : b;
    return (a?.length || 0) >= (b?.length || 0) ? a : b;
  }
  function queueRecord(record) {
    const prev = pending.get(record.id);
    if (prev) record.media = richerMedia(record.media, prev.media) || record.media;
    pending.set(record.id, record);
  }
  function sourceOfPath() {
    const path = location.pathname;
    if (path === "/" || path === "/home") return "home";
    if (path.startsWith("/explore")) return "explore";
    if (path.startsWith("/search")) return "search";
    if (path.startsWith("/i/bookmarks")) return "bookmarks";
    if (path.startsWith("/i/history/likes")) return "likes";
    if (path.startsWith("/i/history")) return "history";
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
        const existing = await getPost(record.id).catch(() => void 0);
        await putPost(
          existing ? {
            ...record,
            // capturedAt is "last viewed": preserving the first
            // capture time left re-browsed records showing
            // 15-16 天前 at the top of a list sorted by it, as if
            // capture had stopped. User marks still merge.
            capturedAt: Math.max(existing.capturedAt, record.capturedAt),
            source: record.source || existing.source,
            favorite: existing.favorite,
            pinned: existing.pinned,
            note: existing.note,
            readLater: existing.readLater,
            quickGone: existing.quickGone,
            author: existing.author && existing.author !== existing.handle ? existing.author : record.author || existing.author,
            handle: record.handle || existing.handle,
            // Longer text wins: an expanded/full capture must
            // replace a truncated or empty one, and a later
            // truncated sighting must not shrink a full record.
            text: record.text.trim().length > existing.text.trim().length ? record.text : existing.text,
            media: richerMedia(record.media, existing.media) || record.media,
            // Earliest plausible post time wins (read-later
            // records were created with createdAt = save time).
            createdAt: existing.createdAt > 0 && record.createdAt > 0 ? Math.min(existing.createdAt, record.createdAt) : existing.createdAt || record.createdAt
          } : record
        );
      } catch (err2) {
        console.error("[Oh My X] failed to store post", err2);
      }
    }
    await trimPosts(settings.maxRecords);
  }, 800);
  function captureFromDom() {
    const settings = getSettings();
    if (!settings.enabled || !settings.posts.enabled) return;
    if (sourceOfPath() === "detail" && !settings.posts.recordDetailPage) return;
    for (const article of postElements()) {
      try {
        const id = tweetIdOf(article);
        if (!id) continue;
        const time = article.querySelector("time[datetime]");
        if (!time) continue;
        const createdAt = time?.dateTime ? Date.parse(time.dateTime) : NaN;
        const handle = handleOf2(article);
        const domText = articleTextOf(article);
        const domMedia = postImagesOf(article);
        const poster = domMedia.length === 0 ? Array.from(article.querySelectorAll("img")).find(
          (img) => isVideoPoster(img) && isOwnPostNode(article, img)
        ) : void 0;
        const mediaCount = domMedia.length + (poster ? 1 : 0);
        if (!domText.trim() && mediaCount === 0) continue;
        if (!isRicherCapture(id, domText.trim().length, mediaCount, domMedia.length)) continue;
        markSeen(id, domText.trim().length, mediaCount, domMedia.length);
        queueRecord({
          id,
          author: authorNameOf(article) || handle,
          handle,
          text: domText,
          createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
          capturedAt: Date.now(),
          source: sourceOfPath(),
          url: statusLinkOf(article)?.href || `https://x.com/${handle || "i"}/status/${id}`,
          media: [
            ...domMedia.map((img) => ({
              kind: "image",
              url: img.src,
              thumb: img.src,
              ext: "jpg"
            })),
            ...poster ? [
              {
                kind: "video",
                url: poster.src,
                thumb: poster.src,
                ext: "jpg",
                undownloadable: "poster-only"
              }
            ] : []
          ],
          favorite: false,
          pinned: false,
          note: "",
          quickGone: false
        });
      } catch {
      }
    }
    if (pending.size > 0) flush();
  }
  function startPostCapture() {
    const domScan = debounce(captureFromDom, 600);
    const observer2 = new MutationObserver(domScan);
    let observing2 = false;
    const syncObserver = () => {
      const s = getSettings();
      const active = s.enabled && s.posts.enabled;
      if (active && !observing2) {
        observer2.observe(document.documentElement, { childList: true, subtree: true });
        observing2 = true;
        domScan();
      } else if (!active && observing2) {
        observer2.disconnect();
        observing2 = false;
      }
    };
    syncObserver();
    onSettingsChange(syncObserver);
    onTweet((tweet) => {
      const settings = getSettings();
      if (!settings.enabled || !settings.posts.enabled) return;
      if (settings.filter.ads && tweet.isPromoted) return;
      if (settings.filter.adultSpam && tweet.isAdultSpam) return;
      if (sourceOfPath() === "detail" && !settings.posts.recordDetailPage) return;
      if (!tweet.text.trim() && tweet.media.length === 0) {
        const raw = JSON.stringify(tweet.raw ?? "");
        if (!/quoted_status|card"|poll|expanded_url|article/.test(raw)) return;
      }
      if (!isRicherCapture(
        tweet.id,
        tweet.text.trim().length,
        tweet.media.length,
        mediaScoreOf(tweet.media)
      )) {
        markSeen(tweet.id);
        return;
      }
      markSeen(
        tweet.id,
        tweet.text.trim().length,
        tweet.media.length,
        mediaScoreOf(tweet.media)
      );
      queueRecord(toRecord(tweet));
      flush();
      if (sourceOfPath() === "home") {
        setTimeout(() => {
          if (sourceOfPath() !== "home") return;
          const stillThere = postElements().some(
            (article) => tweetIdOf(article) === tweet.id
          );
          if (stillThere || window.scrollY > 2e3) return;
          void getPost(tweet.id).then((rec) => {
            if (rec) void putPost({ ...rec, quickGone: true });
          });
        }, 3200);
      }
    });
    const runAutoClean = () => {
      const s = getSettings();
      if (s.enabled && s.posts.enabled && s.posts.autoCleanDays > 0) {
        void autoClean(s.posts.autoCleanDays);
      }
    };
    runAutoClean();
    const cleanupTimer = setInterval(runAutoClean, 6 * 60 * 60 * 1e3);
    void cleanupTimer;
  }

  // src/features/reading.ts
  function startReading() {
    applyReading(getSettings().reading, getSettings().layout);
    onSettingsChange((settings) => applyReading(settings.reading, settings.layout));
  }

  // src/features/x-tweaks.ts
  var STYLE_ID2 = "omx-tweaks-style";
  var CSS2 = `
  /* Nav density. Old shell: header[role=banner] nav. New shell:
     nav[aria-label] is the main nav (label is localised; cover the
     common ones, the structural fallback is the tagged
     .omx-main-nav). The old rules only zeroed link padding and
     set inner padding for compact, which changed nothing in the
     grid DOM (verified live 2026-12-12: link height 48, label
     56px wide in every density — links are not direct nav
     children there and height comes from min-height/inner rows).
     Now: descendant link selectors, explicit min-height +
     padding on the link and its inner row, and label font-size,
     so compact < default (48px) < comfortable visibly. */
  html[data-omx-nav="compact"] {
    --omx-nav-link-min-height: 36px;
    --omx-nav-link-padding-y: 2px;
    --omx-nav-inner-padding-y: 4px;
    --omx-nav-label-size: 15px;
    --omx-nav-label-line-height: 20px;
  }
  html[data-omx-nav="comfortable"] {
    --omx-nav-link-min-height: 56px;
    --omx-nav-link-padding-y: 8px;
    --omx-nav-inner-padding-y: 10px;
    --omx-nav-label-size: 19px;
    --omx-nav-label-line-height: 26px;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav a,
  html[data-omx-nav="comfortable"] header[role="banner"] nav a,
  html[data-omx-nav="compact"] nav[aria-label="主要"] a,
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] a,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] a,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] a,
  html[data-omx-nav="compact"] nav.omx-main-nav a,
  html[data-omx-nav="comfortable"] nav.omx-main-nav a,
  html[data-omx-nav="compact"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="comfortable"] header[role="banner"] nav > div[data-testid="AppTabBar_More_Menu"],
  html[data-omx-nav="compact"] nav.omx-main-nav > div[role="button"],
  html[data-omx-nav="comfortable"] nav.omx-main-nav > div[role="button"] {
    min-height: var(--omx-nav-link-min-height) !important;
    padding-top: var(--omx-nav-link-padding-y) !important;
    padding-bottom: var(--omx-nav-link-padding-y) !important;
    font-size: var(--omx-nav-label-size) !important;
    line-height: var(--omx-nav-label-line-height) !important;
    box-sizing: border-box !important;
  }
  html[data-omx-nav="compact"] header[role="banner"] nav a > div,
  html[data-omx-nav="comfortable"] header[role="banner"] nav a > div,
  html[data-omx-nav="compact"] nav[aria-label="主要"] a > div,
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] a > div,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] a > div,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] a > div,
  html[data-omx-nav="compact"] nav.omx-main-nav a > div,
  html[data-omx-nav="comfortable"] nav.omx-main-nav a > div {
    padding-top: var(--omx-nav-inner-padding-y) !important;
    padding-bottom: var(--omx-nav-inner-padding-y) !important;
    min-height: 0 !important;
  }
  html[data-omx-nav="compact"] nav.omx-main-nav a span,
  html[data-omx-nav="comfortable"] nav.omx-main-nav a span,
  html[data-omx-nav="compact"] nav[aria-label="主要"] a span,
  html[data-omx-nav="comfortable"] nav[aria-label="主要"] a span,
  html[data-omx-nav="compact"] nav[aria-label="Primary"] a span,
  html[data-omx-nav="comfortable"] nav[aria-label="Primary"] a span,
  html[data-omx-nav="compact"] header[role="banner"] nav a span,
  html[data-omx-nav="comfortable"] header[role="banner"] nav a span {
    font-size: var(--omx-nav-label-size) !important;
    line-height: var(--omx-nav-label-line-height) !important;
  }

  /* Hide interaction counts. Old DOM: app-text-transition-container
     holds the number. New DOM: the number is a
     span.x-animated-count-visual leaf inside .x-engagement-button
     (and the views link); the icon svg sits outside the leaf, so
     hiding the leaf hides only the number (verified live; the
     transient digit-wheel clones during count animation share the
     class and hide too). JS additionally tags generic numeric
     leaves .omx-metric-count (see tagMetricCounts) as a fallback
     for other DOM variants. aria-labels keep the counts. */
  html[data-omx-hide-metrics="1"] [data-testid="tweet"] [role="group"] [data-testid="app-text-transition-container"],
  html[data-omx-hide-metrics="1"] .x-animated-count-visual,
  html[data-omx-hide-metrics="1"] .omx-metric-count {
    display: none !important;
  }

  html[data-omx-hide-suggested="1"] [data-testid="primaryColumn"] aside[role="complementary"],
  html[data-omx-hide-suggested="1"] main aside[role="complementary"],
  html[data-omx-hide-suggested="1"] [data-omx-layout-inner]:has(> aside) > aside {
    display: none !important;
  }
  /* Flex shell: collapse the sidebar column too, or hiding the
     aside leaves a blank rightPct-wide column. */
  html[data-omx-hide-suggested="1"]
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
    display: none !important;
  }

  [data-omx-foryou="1"] { display: none !important; }

  /* 专注模式：只留时间线，居中阅读列。旧规则只藏右栏、把左栏
     压到 88px 并藏导航文字，结果两侧整列空白、导航不可见、中栏
     既不居中也不扩宽（2026-12-12 实测）。现在左右栏干净隐藏，
     中栏居中并限宽到阅读宽度，grid/flex 两套结构都覆盖。 */
  html[data-omx-focus="1"] [data-testid="sidebarColumn"],
  html[data-omx-focus="1"] aside { display: none !important; }
  /* Flex shell: left rail is header[role=banner]. */
  html[data-omx-focus="1"] header[role="banner"] { display: none !important; }
  /* Flex shell: collapse the sidebar column wrapper too, or hiding
     the aside leaves a blank rightPct-wide column inside the
     centred reading column (comprehensive fixture, 2026-12-13). */
  html[data-omx-focus="1"]
    [data-omx-layout-inner]:has(> header) > main > div > div > div > div:last-child:not(:first-child):has(aside) {
    display: none !important;
  }
  /* Grid shell: left rail is the root grid's first child. */
  html[data-omx-focus="1"] [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) {
    grid-template-columns: minmax(0, 1fr) !important;
  }
  html[data-omx-focus="1"] [data-omx-layout-root]:has(> [data-omx-layout-inner] > aside) > div:first-child:not([data-omx-layout-inner]) {
    display: none !important;
  }
  html[data-omx-focus="1"] [data-omx-layout-inner]:has(> aside) {
    grid-template-columns: minmax(0, 1fr) !important;
    grid-column: 1 !important;
  }
  /* Centre column: centred reading width in both shells. */
  html[data-omx-focus="1"] body main,
  html[data-omx-focus="1"] [data-omx-layout-inner]:has(> aside) > main {
    max-width: min(900px, 100%) !important;
    margin-left: auto !important;
    margin-right: auto !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html[data-omx-focus="1"] [data-omx-layout-inner]:has(> aside) > main {
    grid-column: 1 !important;
    justify-self: center !important;
  }
  /* Compose must not slide under the sticky tab bar. */
  html[data-omx-focus="1"] main [data-testid="tweetTextarea_0"],
  html[data-omx-focus="1"] main div:has(> [data-testid="tweetTextarea_0"]) {
    position: relative !important;
    z-index: 1 !important;
  }

  /* Reply dialog: expanding the original post must not push the
     composer out of view — pin the textarea row to the dialog bottom. */
  html[data-omx-enabled="1"] [role="dialog"] div:has(> [data-testid^="tweetTextarea"]) {
    position: sticky !important;
    bottom: 0 !important;
    z-index: 5 !important;
    background: var(--omx-x-bg, Canvas) !important;
  }

  /* Sticky timeline tab bar: X paints it near-transparent, so post
     text showed through and overlapped the tabs while scrolling
     (both themes, verified live). Solid X-coloured background +
     blur; --omx-x-bg is published by overlay setTheme from X's
     own body background. Gated on the master switch like every
     other page-facing rule: these two blocks used to apply
     unconditionally, even with the script disabled. */
  html[data-omx-enabled="1"] main [role="tablist"],
  html[data-omx-enabled="1"] main div:has(> [role="tablist"]),
  html[data-omx-enabled="1"] main header:has([role="tablist"], h1, h2) {
    /* Opaque (detectXTheme publishes alpha 1): the old .88 let
       scrolled-under counts/text ghost through the bar, and a
       stale dark value after a dark->light flip read as a
       residual black strip. refreshXBg() republishes on theme
       attribute flips. main header covers the flex shell too,
       where the detail/profile topbar is inside main (the old
       grid-only selector left it native translucent). */
    background: var(--omx-x-bg, rgb(128, 128, 128)) !important;
  }
  html[data-omx-enabled="1"] main div:has(> [role="tablist"]) {
    position: sticky !important;
    top: 0 !important;
    z-index: 20 !important;
  }
  /* Sticky only where header is the topbar; on lists/article/
     profile the header element can wrap cover+info, which
     must not stick as a block (opaque bg above still applies,
     native sticky topbar there keeps working). */
  html[data-omx-enabled="1"]:not([data-omx-route="lists"]):not([data-omx-route="article"]):not([data-omx-route="profile"]) main header:has([role="tablist"], h1, h2) {
    position: sticky !important;
    top: 0 !important;
    z-index: 30 !important;
  }

  /* Profile banner: at a 68% centre column the 3:1 banner grows
     excessively tall. Cap its height, crop with cover. */
  html[data-omx-enabled="1"] main img[src*="pbs.twimg.com/profile_banners/"],
  html[data-omx-enabled="1"] main a[href*="/header_photo"] img {
    max-height: 220px !important;
    width: 100% !important;
    object-fit: cover !important;
  }
  /* No-banner profile: the placeholder is an aspect-[5/2]
     bg-tertiary box with no img, so the img cap never applied
     and it grew to ~520px at a 68% column (2026-12-27). */
  html[data-omx-enabled="1"][data-omx-route="profile"] main div.bg-tertiary.overflow-hidden[class*="aspect-"]:not(:has(img, video, a, button)) {
    /* aspect-[5/2] + max-height alone back-solved width to
       220*5/2=550px (half the wide column); pin full width and
       the same 200px height as a real banner. NOTE: never add
       div:has(> a[href$="/header_photo"]) here — that div is
       the whole profile header (banner + avatar + info), and
       pinning it to 200px collapsed the header so info/avatar
       overflowed over the timeline (2027-01-01 yetone). */
    width: 100% !important;
    height: 200px !important;
    max-height: 200px !important;
    aspect-ratio: auto !important;
  }
  /* Profile header geometry at a wide centre column: the
     banner link's spacer reserves 40% of column width
     (516px at 1291px) while the img is capped at 200px, and
     the avatar is sized as a % of the column (319px). Cap
     the banner link itself (not its header parent) and the
     avatar, and pull the avatar's -15%-of-column overlap
     margin back to half the capped avatar. No-banner
     placeholder is the header's first child with no a/img. */
  /* Banner/avatar caps must not rely on ancestor-chain depth:
     Mac new-DOM nesting differs from Camoucat old DOM, so the
     0.9.57 div>div>div>div chain missed the avatar's negative
     margin wrapper (info/avatar pulled over the timeline,
     2027-01-01 linbai489068) and could pin a wrong container.
     tagProfileHeader() tags wrappers by measured geometry +
     empty-text guards; CSS only caps the tagged boxes and the
     link/img themselves (href* so absolute/query hrefs match). */
  html[data-omx-enabled="1"][data-omx-route="profile"] main a[href*="/header_photo"] {
    height: min(200px, 33vw) !important;
    max-height: 200px !important;
    overflow: hidden !important;
  }
  html[data-omx-enabled="1"][data-omx-route="profile"] main .omx-profile-banner-wrap {
    height: min(200px, 33vw) !important;
    max-height: 200px !important;
    overflow: hidden !important;
  }
  html[data-omx-enabled="1"][data-omx-route="profile"] main a[href$="/photo"],
  html[data-omx-enabled="1"][data-omx-route="profile"] main a[href*="/photo?"],
  html[data-omx-enabled="1"][data-omx-route="profile"] main .omx-profile-avatar-wrap {
    width: min(140px, 25vw) !important;
    height: min(140px, 25vw) !important;
    max-width: 140px !important;
    max-height: 140px !important;
  }
  html[data-omx-enabled="1"][data-omx-route="profile"] main a[href$="/photo"] img,
  html[data-omx-enabled="1"][data-omx-route="profile"] main a[href*="/photo?"] img,
  html[data-omx-enabled="1"][data-omx-route="profile"] main .omx-profile-avatar-img {
    width: min(140px, 25vw) !important;
    height: min(140px, 25vw) !important;
    max-width: 140px !important;
    max-height: 140px !important;
    object-fit: cover !important;
  }
  html[data-omx-enabled="1"][data-omx-route="profile"] main .omx-profile-avatar-pull {
    margin-top: calc(-1 * min(70px, 12.5vw)) !important;
  }

  /* ---- 0.9.54 layout audit fixes (route-guarded where noted) ---- */

  /* Tabs: label + selected underline share one centred box.
     In the widened column tabs flex-grow, but the label span
     stayed left while the underline div centred (or vice
     versa), so the underline sat off the text. Centre both;
     unselected colour is native (appearance link rule no
     longer paints tabs accent-blue). */
  html[data-omx-enabled="1"] main [role="tablist"] [role="tab"] {
    justify-content: center !important;
    text-align: center !important;
  }
  html[data-omx-enabled="1"] main [role="tablist"] [role="tab"] > div {
    margin-inline: auto !important;
    align-items: center !important;
  }
  html[data-omx-enabled="1"] main [role="tablist"] [role="tab"][aria-selected="false"] {
    color: inherit;
  }

  /* Loading skeletons: pulse placeholders sized for the native
     600px column stretched across the widened centre (media
     skeleton became a huge grey slab). Cap height; media-shaped
     skeletons also cap width like scaled media. */
  html[data-omx-enabled="1"] main div[class*="animate-pulse"] {
    max-height: 180px !important;
    overflow: hidden !important;
  }
  html[data-omx-enabled="1"] main div[class*="animate-pulse"][class*="aspect-"] {
    max-width: min(100%, 640px) !important;
    max-height: 320px !important;
  }

  /* Banners/covers outside profile (list cover, community /
     explore banner): same 220px cap as profile, cover-crop. */
  html[data-omx-enabled="1"] main img[src*="pbs.twimg.com/profile_banners/"],
  html[data-omx-enabled="1"][data-omx-route="lists"] main header img:not([src*="profile_images/"]),
  html[data-omx-enabled="1"][data-omx-route="explore"] main header img:not([src*="profile_images/"]) {
    max-height: 220px !important;
    width: 100% !important;
    object-fit: cover !important;
    object-position: center !important;
  }
  /* Explore promoted/ad card media must not fill the wide
     column at full height. */
  html[data-omx-enabled="1"][data-omx-route="explore"] main :is(article, [role="article"]) img[src*="pbs.twimg.com/card_img/"],
  html[data-omx-enabled="1"][data-omx-route="explore"] main :is(article, [role="article"]) img[src*="pbs.twimg.com/media/"],
  html[data-omx-enabled="1"][data-omx-route="explore"] main img[src*="pbs.twimg.com/card_img/"] {
    width: min(100%, 640px) !important;
    max-width: min(100%, 640px) !important;
    max-height: 320px !important;
    object-fit: cover !important;
  }

  /* Carousel chrome: X reveals arrows/dots/count only on
     hover (opacity-0 group-hover); keep them visible so the
     paging affordance and position are always readable.
     Arrows are matched by their localised aria-labels inside
     a multi frame; dead arrows stay hidden via
     .omx-arrow-hidden (display:none wins over opacity). */
  html[data-omx-enabled="1"] .omx-multi-photo button[aria-label*="Next" i],
  html[data-omx-enabled="1"] .omx-multi-photo button[aria-label*="Previous" i],
  html[data-omx-enabled="1"] .omx-multi-photo button[aria-label*="下一"],
  html[data-omx-enabled="1"] .omx-multi-photo button[aria-label*="上一"],
  html[data-omx-enabled="1"] .omx-multi-photo button[aria-label*="次へ"],
  html[data-omx-enabled="1"] .omx-multi-photo button[aria-label*="前へ"],
  html[data-omx-enabled="1"] .omx-multi-photo [role="tab"],
  html[data-omx-enabled="1"] .omx-multi-photo [role="radio"] {
    opacity: 1 !important;
    visibility: visible !important;
  }

  /* Video: controls must paint inside the frame (not clipped
     by the height cap / radius) and fullscreen must escape
     every timeline cap. */
  html[data-omx-enabled="1"] .omx-media-frame:has(video):not(.omx-multi-photo) {
    overflow: visible !important;
  }
  html[data-omx-enabled="1"] [data-testid="videoPlayer"] button,
  html[data-omx-enabled="1"] [data-testid="videoComponent"] button {
    opacity: 1 !important;
    visibility: visible !important;
    pointer-events: auto !important;
  }
  html[data-omx-enabled="1"] :fullscreen,
  html[data-omx-enabled="1"] :fullscreen .omx-media-frame,
  html[data-omx-enabled="1"] :fullscreen .omx-media-shell,
  html[data-omx-enabled="1"] :fullscreen [data-testid="videoPlayer"],
  html[data-omx-enabled="1"] :fullscreen [data-testid="videoComponent"] {
    width: 100% !important;
    height: 100% !important;
    max-width: none !important;
    max-height: none !important;
    aspect-ratio: auto !important;
    border-radius: 0 !important;
  }
  html[data-omx-enabled="1"] video:fullscreen,
  html[data-omx-enabled="1"] :fullscreen video {
    width: 100% !important;
    height: 100% !important;
    max-width: none !important;
    max-height: none !important;
    object-fit: contain !important;
    border-radius: 0 !important;
  }

  /* Sticky search vs tab bar / show-posts pill: the search
     box keeps its own stacking layer above the tab bar, the
     search-route tabs sit below the sticky search header
     instead of under it, and sticky pills (show N posts)
     offset below the tab bar instead of sliding under it. */
  html[data-omx-enabled="1"] aside form[role="search"],
  html[data-omx-enabled="1"] aside div:has(> form[role="search"]) {
    position: relative !important;
    z-index: 30 !important;
    background: var(--omx-x-bg, transparent) !important;
  }
  html[data-omx-enabled="1"][data-omx-route="search"] main div:has(> [role="tablist"]) {
    top: 53px !important;
  }
  html[data-omx-enabled="1"] main div[class~="sticky"]:not(:has(> [role="tablist"])):not(:has(input)):not(:has(form[role="search"])) {
    top: 60px !important;
    z-index: 25 !important;
  }

  /* History/bookmarks article cover: black slab + tall
     vertical cover. Cover-fill a bounded banner box on the
     page background instead of contain-letterboxing on a
     black frame. */
  html[data-omx-enabled="1"][data-omx-route="history"] main .omx-media-frame:has([data-testid="article-cover-image"]),
  html[data-omx-enabled="1"][data-omx-route="history"] main .omx-media-frame:has(img[src*="pbs.twimg.com/card_img/"]) {
    width: min(100%, 560px) !important;
    max-height: 280px !important;
    aspect-ratio: 16 / 9 !important;
    background: var(--omx-x-bg, transparent) !important;
  }
  html[data-omx-enabled="1"][data-omx-route="history"] main img[src*="pbs.twimg.com/card_img/"],
  html[data-omx-enabled="1"][data-omx-route="history"] main [data-testid="article-cover-image"] img {
    width: 100% !important;
    height: 100% !important;
    max-height: 280px !important;
    object-fit: cover !important;
  }

  /* Profile: banner height pinned (not just capped) so the
     avatar overlap geometry stays native; join-date / counts
     keep native colour (link rule exclusion in styles.ts). */
  html[data-omx-enabled="1"][data-omx-route="profile"] main img[src*="pbs.twimg.com/profile_banners/"],
  html[data-omx-enabled="1"][data-omx-route="profile"] main a[href*="/header_photo"] img {
    height: min(200px, 33vw) !important;
    max-height: 200px !important;
  }

  /* Articles: long-form body was half the widened column
     (native max-w cap) while its cover filled the column.
     Body gets a readable measure centred; cover is a banner. */
  html[data-omx-enabled="1"][data-omx-route="article"] main div[class*="max-w-"]:has(> p, > h1, > h2) {
    max-width: min(860px, 100%) !important;
    margin-inline: auto !important;
  }
  html[data-omx-enabled="1"][data-omx-route="article"] main img[src*="pbs.twimg.com/card_img/"],
  html[data-omx-enabled="1"][data-omx-route="article"] main [data-testid="article-cover-image"] img {
    width: 100% !important;
    max-height: 360px !important;
    object-fit: cover !important;
  }

  /* Lists: header/cover flush with the column (no extra
     indent from the widened wrappers); current nav item
     keeps its native highlight weight. */
  html[data-omx-enabled="1"][data-omx-route="lists"] main header,
  html[data-omx-enabled="1"][data-omx-route="lists"] main section {
    margin-inline: 0 !important;
  }
  html[data-omx-enabled="1"] nav.omx-main-nav a[aria-current="page"] span {
    font-weight: 700 !important;
  }

  /* Notifications: media thumb pinned to a fixed square at
     the row end (wide column left a huge gap before it);
     avatars never collapse to a blank flex item. */
  html[data-omx-enabled="1"][data-omx-route="notifications"] main div[role="button"] img[src*="pbs.twimg.com/media/"],
  html[data-omx-enabled="1"][data-omx-route="notifications"] main div[role="button"] img[src*="pbs.twimg.com/card_img/"] {
    width: 72px !important;
    height: 72px !important;
    max-width: 72px !important;
    max-height: 72px !important;
    object-fit: cover !important;
    flex: none !important;
  }
  html[data-omx-enabled="1"][data-omx-route="notifications"] main img[src*="pbs.twimg.com/profile_images/"] {
    flex: none !important;
    min-width: 20px !important;
    min-height: 20px !important;
    opacity: 1 !important;
    visibility: visible !important;
    object-fit: cover !important;
  }

  /* Articles list (/compose/articles) has no aside, so the
     grid widening never applies and main sat at x=576 w=1024
     with a dead left gap; centre it, drafts fill the column. */
  html[data-omx-enabled="1"][data-omx-route="article"] main {
    margin-inline: auto !important;
  }
  html[data-omx-enabled="1"][data-omx-route="article"] main div[class*="max-w-"] {
    max-width: min(860px, 100%) !important;
    margin-inline: auto !important;
    width: 100% !important;
  }
  /* Search media grid: 3 cols across the 1293px column made
     each tile ~430px and cover-cropped text images. Cap tile
     height and contain so text stays readable. */
  html[data-omx-enabled="1"][data-omx-route="search"][data-omx-search-media="1"] main [class*="grid-cols-3"] {
    grid-template-columns: repeat(auto-fill, minmax(min(200px, 33.333%), 1fr)) !important;
  }
  html[data-omx-enabled="1"][data-omx-route="search"] main a[href*="/photo/"] img[src*="pbs.twimg.com/media/"] {
    max-height: 320px !important;
    object-fit: contain !important;
    background: var(--omx-x-bg, transparent) !important;
  }
  /* Notifications aside skeleton stretched full rail height;
     cap it (empty mentions/media states are native). */
  html[data-omx-enabled="1"][data-omx-route="notifications"] aside div[class*="animate-pulse"] {
    max-height: 180px !important;
    overflow: hidden !important;
  }
  /* Lists cover: native circular crop read as avatar; soften. */
  html[data-omx-enabled="1"][data-omx-route="lists"] main img[src*="pbs.twimg.com/media/"] {
    border-radius: 12px !important;
    object-fit: cover !important;
  }
  /* Show-more collapse (injected by startXTweaks). */
  .omx-text-collapsed {
    display: -webkit-box !important;
    -webkit-line-clamp: 6 !important;
    -webkit-box-orient: vertical !important;
    overflow: hidden !important;
  }
  .omx-collapse-btn {
    display: inline-block; margin-top: 4px; padding: 2px 0;
    background: none; border: 0; cursor: pointer;
    color: rgb(29, 155, 240); font: inherit; font-size: 15px;
  }

  /* 页面主题 */
  html[data-omx-page-theme="paper"] body,
  html[data-omx-page-theme="paper"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="paper"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="paper"] header[role="banner"],
  html[data-omx-page-theme="paper"] main,
  html[data-omx-page-theme="paper"] aside { background: #f5f0e6 !important; }
  html[data-omx-page-theme="paper"] [data-testid="tweetText"],
  html[data-omx-page-theme="paper"] [data-testid="User-Name"],
  html[data-omx-page-theme="paper"] div[dir="auto"].text-body { color: #3a3226 !important; }
  html[data-omx-page-theme="oled"] body,
  html[data-omx-page-theme="oled"] [data-testid="primaryColumn"],
  html[data-omx-page-theme="oled"] [data-testid="sidebarColumn"],
  html[data-omx-page-theme="oled"] header[role="banner"],
  html[data-omx-page-theme="oled"] main,
  html[data-omx-page-theme="oled"] aside { background: #000 !important; }

  /* 引用推文弱化：嵌套帖子（引用块）的正文。旧 DOM 是嵌套
     data-testid="tweet"，新 DOM 是嵌套 [role="article"]；正文用
     .font-normal 锁定，避免弱化昵称（.font-semibold）。 */
  html[data-omx-quote="dim"] article [data-testid="tweet"],
  html[data-omx-quote="dim"] [role="article"] [role="article"] {
    opacity: .55 !important;
    transition: opacity .15s ease;
  }
  html[data-omx-quote="dim"] article [data-testid="tweet"]:hover,
  html[data-omx-quote="dim"] [role="article"] [role="article"]:hover { opacity: 1 !important; }
`;
  var FOR_YOU_RE = /^(For you|为你|為你|为你推荐|推薦|推荐|おすすめ|추천)/i;
  function installCss() {
    if (document.getElementById(STYLE_ID2)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID2;
    style.textContent = CSS2;
    (document.head || document.documentElement).appendChild(style);
  }
  function switchToFollowing() {
    const s = getSettings();
    if (!s.enabled || !s.filter.hideForYouTimeline) return;
    if (location.pathname !== "/home" && location.pathname !== "/") return;
    for (const list of document.querySelectorAll('div[role="tablist"]')) {
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      const forYou = tabs.find((tab) => FOR_YOU_RE.test((tab.textContent || "").trim()));
      if (!forYou) continue;
      forYou.setAttribute("data-omx-foryou", "1");
      if (forYou.getAttribute("aria-selected") === "true") {
        const index2 = tabs.indexOf(forYou);
        const next = tabs[index2 + 1] ?? tabs[index2 - 1];
        if (next && next !== forYou) next.click();
      }
      break;
    }
  }
  var COUNT_TEXT_RE = /^[\d][\d,.]*\s*[KkMm万億亿]?$/;
  function tagMetricCounts() {
    const s = getSettings();
    if (!s.enabled || !s.layout.hideMetrics) return;
    const bars = new Set(
      document.querySelectorAll(
        ':is([role="article"], article[data-testid="tweet"]) [role="group"]'
      )
    );
    for (const bar of bars) {
      if (!bar.querySelector(".x-engagement-button")) continue;
      for (const el of bar.querySelectorAll('button *, a[href*="/analytics"] *')) {
        if (el.children.length !== 0) continue;
        if (el.classList.contains("omx-metric-count")) continue;
        if (el.classList.contains("x-animated-count-visual")) continue;
        if (COUNT_TEXT_RE.test((el.textContent || "").trim())) {
          el.classList.add("omx-metric-count");
        }
      }
    }
  }
  function tagMainNav() {
    let best = null;
    let bestCount = 0;
    for (const nav of document.querySelectorAll("nav")) {
      const count = nav.querySelectorAll("a").length;
      if (count > bestCount) {
        best = nav;
        bestCount = count;
      }
    }
    for (const nav of document.querySelectorAll("nav.omx-main-nav")) {
      if (nav !== best) nav.classList.remove("omx-main-nav");
    }
    if (best && bestCount >= 5) best.classList.add("omx-main-nav");
  }
  function tagProfileHeader() {
    try {
      if (document.documentElement.dataset.omxRoute !== "profile") return;
      const main = document.querySelector("main");
      if (!main) return;
      const bare = (el) => !el.querySelector('[role="tablist"], h1, h2, button, [role="button"], nav, form, input') && !(el.textContent || "").trim();
      for (const el of main.querySelectorAll(
        ".omx-profile-banner-wrap, .omx-profile-avatar-wrap, .omx-profile-avatar-pull"
      )) {
        if (!bare(el)) {
          el.classList.remove(
            "omx-profile-banner-wrap",
            "omx-profile-avatar-wrap",
            "omx-profile-avatar-pull"
          );
        }
      }
      const banner = main.querySelector('a[href*="/header_photo"], img[src*="profile_banners/"]');
      let n = banner;
      for (let i2 = 0; n && n !== main && i2 < 6; i2++, n = n.parentElement) {
        if (n.tagName === "DIV" && bare(n) && n.getBoundingClientRect().height > 210) {
          n.classList.add("omx-profile-banner-wrap");
        }
      }
      if (!banner) {
        for (const el of main.querySelectorAll("div")) {
          const r = el.getBoundingClientRect();
          if (bare(el) && r.width > 500 && r.height > 210 && r.top + scrollY < 200 && !el.querySelector("img, video, a")) {
            el.classList.add("omx-profile-banner-wrap");
            break;
          }
        }
      }
      const photo = [...main.querySelectorAll("a[href]")].find((a) => /\/photo\/?(\?.*)?$/.test(a.getAttribute("href") || "") && !(a.getAttribute("href") || "").includes("/status/"));
      const avatarImg = photo?.querySelector("img") || [...main.querySelectorAll('img[src*="profile_images/"]')].find((img) => !img.closest('[role="article"], article'));
      avatarImg?.classList.add("omx-profile-avatar-img");
      let m = photo || avatarImg || null;
      for (let i2 = 0; m && m !== main && i2 < 8; i2++, m = m.parentElement) {
        const cs = getComputedStyle(m);
        if (parseFloat(cs.marginTop) < -80 && bare(m)) m.classList.add("omx-profile-avatar-pull");
        if (m.tagName === "DIV" && bare(m)) {
          const r = m.getBoundingClientRect();
          if (r.width > 150 && r.height > 150 && r.width < innerWidth * 0.6) {
            m.classList.add("omx-profile-avatar-wrap");
          }
        }
      }
    } catch {
    }
  }
  function apply() {
    const s = getSettings();
    const root2 = document.documentElement;
    root2.setAttribute("data-omx-enabled", s.enabled ? "1" : "0");
    if (!s.enabled) {
      root2.setAttribute("data-omx-nav", "default");
      root2.setAttribute("data-omx-hide-metrics", "0");
      root2.setAttribute("data-omx-hide-suggested", "0");
      root2.setAttribute("data-omx-focus", "0");
      root2.setAttribute("data-omx-quote", "show");
      root2.setAttribute("data-omx-page-theme", "follow");
      for (const el of document.querySelectorAll("[data-omx-foryou]")) el.removeAttribute("data-omx-foryou");
      for (const el of document.querySelectorAll(".omx-metric-count")) el.classList.remove("omx-metric-count");
      for (const nav of document.querySelectorAll("nav.omx-main-nav")) nav.classList.remove("omx-main-nav");
      return;
    }
    tagMainNav();
    root2.setAttribute("data-omx-nav", s.layout.navDensity);
    root2.setAttribute("data-omx-hide-metrics", s.layout.hideMetrics ? "1" : "0");
    root2.setAttribute("data-omx-hide-suggested", s.filter.hideSuggestedContent ? "1" : "0");
    root2.setAttribute("data-omx-focus", s.reading.focusMode ? "1" : "0");
    root2.setAttribute("data-omx-quote", s.filter.quoteTweets);
    root2.setAttribute("data-omx-page-theme", s.reading.theme);
    tagMetricCounts();
    tagProfileHeader();
    if (!s.filter.hideForYouTimeline) {
      for (const el of document.querySelectorAll("[data-omx-foryou]")) el.removeAttribute("data-omx-foryou");
    } else {
      switchToFollowing();
    }
  }
  function tweaksNeedObserver() {
    const s = getSettings();
    if (!s.enabled) return false;
    return true;
  }
  function refreshXBg() {
    try {
      const x2 = detectXTheme();
      if (!x2) return;
      const root2 = document.documentElement;
      if (root2.dataset.omxXTheme !== x2.theme) root2.dataset.omxXTheme = x2.theme;
      if (root2.style.getPropertyValue("--omx-x-bg").trim() !== x2.cssBackground) {
        root2.style.setProperty("--omx-x-bg", x2.cssBackground);
      }
      if (getSettings().theme === "auto") {
        for (const id of ["omx-root", "omx-top"]) {
          const el = document.getElementById(id);
          if (el && el.dataset.theme !== x2.theme) el.dataset.theme = x2.theme;
        }
      }
    } catch {
    }
  }
  var SHOW_MORE_LABELS = ["显示更多", "顯示更多", "Show more", "もっと見る", "더 보기"];
  function installShowMoreCollapse() {
    document.addEventListener("click", (event) => {
      try {
        const target = event.target;
        const label = (target.getAttribute?.("aria-label") || target.textContent || "").trim();
        if (!SHOW_MORE_LABELS.includes(label)) return;
        const article = target.closest('article, [role="article"]');
        if (!article || article.closest("#omx-root, .omx-tweet-popup")) return;
        setTimeout(() => {
          const text = article.querySelector(
            '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal, div[dir="auto"].text-body'
          );
          if (!text || text.parentElement?.querySelector(":scope > .omx-collapse-btn")) return;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "omx-collapse-btn";
          btn.textContent = "收起";
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const collapsed = text.classList.toggle("omx-text-collapsed");
            btn.textContent = collapsed ? "展开" : "收起";
          });
          text.after(btn);
        }, 400);
      } catch {
      }
    }, true);
  }
  function startXTweaks() {
    installCss();
    installShowMoreCollapse();
    apply();
    refreshXBg();
    const queueXBg = throttle(refreshXBg, 150);
    const themeObserver = new MutationObserver(queueXBg);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class"]
    });
    if (document.body) {
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ["style", "class"]
      });
    }
    window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", queueXBg);
    const tick = throttle(() => {
      const s = getSettings();
      if (!s.enabled) return;
      if (s.layout.navDensity !== "default" || s.reading.focusMode) tagMainNav();
      if (s.layout.hideMetrics) tagMetricCounts();
      if (s.filter.hideForYouTimeline) switchToFollowing();
      tagProfileHeader();
    }, 700);
    const observer2 = new MutationObserver(tick);
    let observing2 = false;
    const syncObserver = () => {
      apply();
      if (tweaksNeedObserver() && !observing2) {
        observer2.observe(document.documentElement, { childList: true, subtree: true });
        observing2 = true;
      } else if (!tweaksNeedObserver() && observing2) {
        observer2.disconnect();
        observing2 = false;
      }
    };
    syncObserver();
    onSettingsChange(syncObserver);
  }

  // node_modules/fflate/esm/browser.js
  var u8 = Uint8Array;
  var u16 = Uint16Array;
  var i32 = Int32Array;
  var fleb = new u8([
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    1,
    1,
    1,
    1,
    2,
    2,
    2,
    2,
    3,
    3,
    3,
    3,
    4,
    4,
    4,
    4,
    5,
    5,
    5,
    5,
    0,
    /* unused */
    0,
    0,
    /* impossible */
    0
  ]);
  var fdeb = new u8([
    0,
    0,
    0,
    0,
    1,
    1,
    2,
    2,
    3,
    3,
    4,
    4,
    5,
    5,
    6,
    6,
    7,
    7,
    8,
    8,
    9,
    9,
    10,
    10,
    11,
    11,
    12,
    12,
    13,
    13,
    /* unused */
    0,
    0
  ]);
  var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
  var freb = function(eb, start2) {
    var b = new u16(31);
    for (var i2 = 0; i2 < 31; ++i2) {
      b[i2] = start2 += 1 << eb[i2 - 1];
    }
    var r = new i32(b[30]);
    for (var i2 = 1; i2 < 30; ++i2) {
      for (var j = b[i2]; j < b[i2 + 1]; ++j) {
        r[j] = j - b[i2] << 5 | i2;
      }
    }
    return { b, r };
  };
  var _a = freb(fleb, 2);
  var fl = _a.b;
  var revfl = _a.r;
  fl[28] = 258, revfl[258] = 28;
  var _b = freb(fdeb, 0);
  var fd = _b.b;
  var revfd = _b.r;
  var rev = new u16(32768);
  for (i = 0; i < 32768; ++i) {
    x = (i & 43690) >> 1 | (i & 21845) << 1;
    x = (x & 52428) >> 2 | (x & 13107) << 2;
    x = (x & 61680) >> 4 | (x & 3855) << 4;
    rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
  }
  var x;
  var i;
  var hMap = (function(cd, mb, r) {
    var s = cd.length;
    var i2 = 0;
    var l = new u16(mb);
    for (; i2 < s; ++i2) {
      if (cd[i2])
        ++l[cd[i2] - 1];
    }
    var le = new u16(mb);
    for (i2 = 1; i2 < mb; ++i2) {
      le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
    }
    var co;
    if (r) {
      co = new u16(1 << mb);
      var rvb = 15 - mb;
      for (i2 = 0; i2 < s; ++i2) {
        if (cd[i2]) {
          var sv = i2 << 4 | cd[i2];
          var r_1 = mb - cd[i2];
          var v = le[cd[i2] - 1]++ << r_1;
          for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
            co[rev[v] >> rvb] = sv;
          }
        }
      }
    } else {
      co = new u16(s);
      for (i2 = 0; i2 < s; ++i2) {
        if (cd[i2]) {
          co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2];
        }
      }
    }
    return co;
  });
  var flt = new u8(288);
  for (i = 0; i < 144; ++i)
    flt[i] = 8;
  var i;
  for (i = 144; i < 256; ++i)
    flt[i] = 9;
  var i;
  for (i = 256; i < 280; ++i)
    flt[i] = 7;
  var i;
  for (i = 280; i < 288; ++i)
    flt[i] = 8;
  var i;
  var fdt = new u8(32);
  for (i = 0; i < 32; ++i)
    fdt[i] = 5;
  var i;
  var flm = /* @__PURE__ */ hMap(flt, 9, 0);
  var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
  var shft = function(p) {
    return (p + 7) / 8 | 0;
  };
  var slc = function(v, s, e) {
    if (s == null || s < 0)
      s = 0;
    if (e == null || e > v.length)
      e = v.length;
    return new u8(v.subarray(s, e));
  };
  var ec = [
    "unexpected EOF",
    "invalid block type",
    "invalid length/literal",
    "invalid distance",
    "stream finished",
    "no stream handler",
    ,
    // determined by compression function
    "no callback",
    "invalid UTF-8 data",
    "extra field too long",
    "date not in range 1980-2099",
    "filename too long",
    "stream finishing",
    "invalid zip data"
    // determined by unknown compression method
  ];
  var err = function(ind, msg, nt) {
    var e = new Error(msg || ec[ind]);
    e.code = ind;
    if (Error.captureStackTrace)
      Error.captureStackTrace(e, err);
    if (!nt)
      throw e;
    return e;
  };
  var wbits = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
  };
  var wbits16 = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
    d[o + 2] |= v >> 16;
  };
  var hTree = function(d, mb) {
    var t2 = [];
    for (var i2 = 0; i2 < d.length; ++i2) {
      if (d[i2])
        t2.push({ s: i2, f: d[i2] });
    }
    var s = t2.length;
    var t22 = t2.slice();
    if (!s)
      return { t: et, l: 0 };
    if (s == 1) {
      var v = new u8(t2[0].s + 1);
      v[t2[0].s] = 1;
      return { t: v, l: 1 };
    }
    t2.sort(function(a, b) {
      return a.f - b.f;
    });
    t2.push({ s: -1, f: 25001 });
    var l = t2[0], r = t2[1], i0 = 0, i1 = 1, i22 = 2;
    t2[0] = { s: -1, f: l.f + r.f, l, r };
    while (i1 != s - 1) {
      l = t2[t2[i0].f < t2[i22].f ? i0++ : i22++];
      r = t2[i0 != i1 && t2[i0].f < t2[i22].f ? i0++ : i22++];
      t2[i1++] = { s: -1, f: l.f + r.f, l, r };
    }
    var maxSym = t22[0].s;
    for (var i2 = 1; i2 < s; ++i2) {
      if (t22[i2].s > maxSym)
        maxSym = t22[i2].s;
    }
    var tr = new u16(maxSym + 1);
    var mbt = ln(t2[i1 - 1], tr, 0);
    if (mbt > mb) {
      var i2 = 0, dt = 0;
      var lft = mbt - mb, cst = 1 << lft;
      t22.sort(function(a, b) {
        return tr[b.s] - tr[a.s] || a.f - b.f;
      });
      for (; i2 < s; ++i2) {
        var i2_1 = t22[i2].s;
        if (tr[i2_1] > mb) {
          dt += cst - (1 << mbt - tr[i2_1]);
          tr[i2_1] = mb;
        } else
          break;
      }
      dt >>= lft;
      while (dt > 0) {
        var i2_2 = t22[i2].s;
        if (tr[i2_2] < mb)
          dt -= 1 << mb - tr[i2_2]++ - 1;
        else
          ++i2;
      }
      for (; i2 >= 0 && dt; --i2) {
        var i2_3 = t22[i2].s;
        if (tr[i2_3] == mb) {
          --tr[i2_3];
          ++dt;
        }
      }
      mbt = mb;
    }
    return { t: new u8(tr), l: mbt };
  };
  var ln = function(n, l, d) {
    return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
  };
  var lc = function(c) {
    var s = c.length;
    while (s && !c[--s])
      ;
    var cl = new u16(++s);
    var cli = 0, cln = c[0], cls = 1;
    var w = function(v) {
      cl[cli++] = v;
    };
    for (var i2 = 1; i2 <= s; ++i2) {
      if (c[i2] == cln && i2 != s)
        ++cls;
      else {
        if (!cln && cls > 2) {
          for (; cls > 138; cls -= 138)
            w(32754);
          if (cls > 2) {
            w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
            cls = 0;
          }
        } else if (cls > 3) {
          w(cln), --cls;
          for (; cls > 6; cls -= 6)
            w(8304);
          if (cls > 2)
            w(cls - 3 << 5 | 8208), cls = 0;
        }
        while (cls--)
          w(cln);
        cls = 1;
        cln = c[i2];
      }
    }
    return { c: cl.subarray(0, cli), n: s };
  };
  var clen = function(cf, cl) {
    var l = 0;
    for (var i2 = 0; i2 < cl.length; ++i2)
      l += cf[i2] * cl[i2];
    return l;
  };
  var wfblk = function(out, pos, dat) {
    var s = dat.length;
    var o = shft(pos + 2);
    out[o] = s & 255;
    out[o + 1] = s >> 8;
    out[o + 2] = out[o] ^ 255;
    out[o + 3] = out[o + 1] ^ 255;
    for (var i2 = 0; i2 < s; ++i2)
      out[o + i2 + 4] = dat[i2];
    return (o + 4 + s) * 8;
  };
  var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
    wbits(out, p++, final);
    ++lf[256];
    var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
    var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
    var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
    var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
    var lcfreq = new u16(19);
    for (var i2 = 0; i2 < lclt.length; ++i2)
      ++lcfreq[lclt[i2] & 31];
    for (var i2 = 0; i2 < lcdt.length; ++i2)
      ++lcfreq[lcdt[i2] & 31];
    var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
    var nlcc = 19;
    for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
      ;
    var flen = bl + 5 << 3;
    var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
    var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
    if (bs >= 0 && flen <= ftlen && flen <= dtlen)
      return wfblk(out, p, dat.subarray(bs, bs + bl));
    var lm, ll, dm, dl;
    wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
    if (dtlen < ftlen) {
      lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
      var llm = hMap(lct, mlcb, 0);
      wbits(out, p, nlc - 257);
      wbits(out, p + 5, ndc - 1);
      wbits(out, p + 10, nlcc - 4);
      p += 14;
      for (var i2 = 0; i2 < nlcc; ++i2)
        wbits(out, p + 3 * i2, lct[clim[i2]]);
      p += 3 * nlcc;
      var lcts = [lclt, lcdt];
      for (var it = 0; it < 2; ++it) {
        var clct = lcts[it];
        for (var i2 = 0; i2 < clct.length; ++i2) {
          var len = clct[i2] & 31;
          wbits(out, p, llm[len]), p += lct[len];
          if (len > 15)
            wbits(out, p, clct[i2] >> 5 & 127), p += clct[i2] >> 12;
        }
      }
    } else {
      lm = flm, ll = flt, dm = fdm, dl = fdt;
    }
    for (var i2 = 0; i2 < li; ++i2) {
      var sym = syms[i2];
      if (sym > 255) {
        var len = sym >> 18 & 31;
        wbits16(out, p, lm[len + 257]), p += ll[len + 257];
        if (len > 7)
          wbits(out, p, sym >> 23 & 31), p += fleb[len];
        var dst = sym & 31;
        wbits16(out, p, dm[dst]), p += dl[dst];
        if (dst > 3)
          wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
      } else {
        wbits16(out, p, lm[sym]), p += ll[sym];
      }
    }
    wbits16(out, p, lm[256]);
    return p + ll[256];
  };
  var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
  var et = /* @__PURE__ */ new u8(0);
  var dflt = function(dat, lvl, plvl, pre, post, st) {
    var s = st.z || dat.length;
    var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
    var w = o.subarray(pre, o.length - post);
    var lst = st.l;
    var pos = (st.r || 0) & 7;
    if (lvl) {
      if (pos)
        w[0] = st.r >> 3;
      var opt = deo[lvl - 1];
      var n = opt >> 13, c = opt & 8191;
      var msk_1 = (1 << plvl) - 1;
      var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
      var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
      var hsh = function(i3) {
        return (dat[i3] ^ dat[i3 + 1] << bs1_1 ^ dat[i3 + 2] << bs2_1) & msk_1;
      };
      var syms = new i32(25e3);
      var lf = new u16(288), df = new u16(32);
      var lc_1 = 0, eb = 0, i2 = st.i || 0, li = 0, wi = st.w || 0, bs = 0;
      for (; i2 + 2 < s; ++i2) {
        var hv = hsh(i2);
        var imod = i2 & 32767, pimod = head[hv];
        prev[imod] = pimod;
        head[hv] = imod;
        if (wi <= i2) {
          var rem = s - i2;
          if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
            pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i2 - bs, pos);
            li = lc_1 = eb = 0, bs = i2;
            for (var j = 0; j < 286; ++j)
              lf[j] = 0;
            for (var j = 0; j < 30; ++j)
              df[j] = 0;
          }
          var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
          if (rem > 2 && hv == hsh(i2 - dif)) {
            var maxn = Math.min(n, rem) - 1;
            var maxd = Math.min(32767, i2);
            var ml = Math.min(258, rem);
            while (dif <= maxd && --ch_1 && imod != pimod) {
              if (dat[i2 + l] == dat[i2 + l - dif]) {
                var nl = 0;
                for (; nl < ml && dat[i2 + nl] == dat[i2 + nl - dif]; ++nl)
                  ;
                if (nl > l) {
                  l = nl, d = dif;
                  if (nl > maxn)
                    break;
                  var mmd = Math.min(dif, nl - 2);
                  var md = 0;
                  for (var j = 0; j < mmd; ++j) {
                    var ti = i2 - dif + j & 32767;
                    var pti = prev[ti];
                    var cd = ti - pti & 32767;
                    if (cd > md)
                      md = cd, pimod = ti;
                  }
                }
              }
              imod = pimod, pimod = prev[imod];
              dif += imod - pimod & 32767;
            }
          }
          if (d) {
            syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
            var lin = revfl[l] & 31, din = revfd[d] & 31;
            eb += fleb[lin] + fdeb[din];
            ++lf[257 + lin];
            ++df[din];
            wi = i2 + l;
            ++lc_1;
          } else {
            syms[li++] = dat[i2];
            ++lf[dat[i2]];
          }
        }
      }
      for (i2 = Math.max(i2, wi); i2 < s; ++i2) {
        syms[li++] = dat[i2];
        ++lf[dat[i2]];
      }
      pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i2 - bs, pos);
      if (!lst) {
        st.r = pos & 7 | w[pos / 8 | 0] << 3;
        pos -= 7;
        st.h = head, st.p = prev, st.i = i2, st.w = wi;
      }
    } else {
      for (var i2 = st.w || 0; i2 < s + lst; i2 += 65535) {
        var e = i2 + 65535;
        if (e >= s) {
          w[pos / 8 | 0] = lst;
          e = s;
        }
        pos = wfblk(w, pos + 1, dat.subarray(i2, e));
      }
      st.i = s;
    }
    return slc(o, 0, pre + shft(pos) + post);
  };
  var crct = /* @__PURE__ */ (function() {
    var t2 = new Int32Array(256);
    for (var i2 = 0; i2 < 256; ++i2) {
      var c = i2, k = 9;
      while (--k)
        c = (c & 1 && -306674912) ^ c >>> 1;
      t2[i2] = c;
    }
    return t2;
  })();
  var crc = function() {
    var c = -1;
    return {
      p: function(d) {
        var cr = c;
        for (var i2 = 0; i2 < d.length; ++i2)
          cr = crct[cr & 255 ^ d[i2]] ^ cr >>> 8;
        c = cr;
      },
      d: function() {
        return ~c;
      }
    };
  };
  var dopt = function(dat, opt, pre, post, st) {
    if (!st) {
      st = { l: 1 };
      if (opt.dictionary) {
        var dict = opt.dictionary.subarray(-32768);
        var newDat = new u8(dict.length + dat.length);
        newDat.set(dict);
        newDat.set(dat, dict.length);
        dat = newDat;
        st.w = dict.length;
      }
    }
    return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
  };
  var mrg = function(a, b) {
    var o = {};
    for (var k in a)
      o[k] = a[k];
    for (var k in b)
      o[k] = b[k];
    return o;
  };
  var wbytes = function(d, b, v) {
    for (; v; ++b)
      d[b] = v, v >>>= 8;
  };
  function deflateSync(data, opts) {
    return dopt(data, opts || {}, 0, 0);
  }
  var fltn = function(d, p, t2, o) {
    for (var k in d) {
      var val = d[k], n = p + k, op = o;
      if (Array.isArray(val))
        op = mrg(o, val[1]), val = val[0];
      if (ArrayBuffer.isView(val))
        t2[n] = [val, op];
      else {
        t2[n += "/"] = [new u8(0), op];
        fltn(val, n, t2, o);
      }
    }
  };
  var te = typeof TextEncoder != "undefined" && /* @__PURE__ */ new TextEncoder();
  var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
  var tds = 0;
  try {
    td.decode(et, { stream: true });
    tds = 1;
  } catch (e) {
  }
  function strToU8(str, latin1) {
    if (latin1) {
      var ar_1 = new u8(str.length);
      for (var i2 = 0; i2 < str.length; ++i2)
        ar_1[i2] = str.charCodeAt(i2);
      return ar_1;
    }
    if (te)
      return te.encode(str);
    var l = str.length;
    var ar = new u8(str.length + (str.length >> 1));
    var ai = 0;
    var w = function(v) {
      ar[ai++] = v;
    };
    for (var i2 = 0; i2 < l; ++i2) {
      if (ai + 5 > ar.length) {
        var n = new u8(ai + 8 + (l - i2 << 1));
        n.set(ar);
        ar = n;
      }
      var c = str.charCodeAt(i2);
      if (c < 128 || latin1)
        w(c);
      else if (c < 2048)
        w(192 | c >> 6), w(128 | c & 63);
      else if (c > 55295 && c < 57344)
        c = 65536 + (c & 1023 << 10) | str.charCodeAt(++i2) & 1023, w(240 | c >> 18), w(128 | c >> 12 & 63), w(128 | c >> 6 & 63), w(128 | c & 63);
      else
        w(224 | c >> 12), w(128 | c >> 6 & 63), w(128 | c & 63);
    }
    return slc(ar, 0, ai);
  }
  var exfl = function(ex) {
    var le = 0;
    if (ex) {
      for (var k in ex) {
        var l = ex[k].length;
        if (l > 65535)
          err(9);
        le += l + 4;
      }
    }
    return le;
  };
  var wzh = function(d, b, f, fn, u, c, ce, co) {
    var fl2 = fn.length, ex = f.extra, col = co && co.length;
    var exl = exfl(ex);
    wbytes(d, b, ce != null ? 33639248 : 67324752), b += 4;
    if (ce != null)
      d[b++] = 20, d[b++] = f.os;
    d[b] = 20, b += 2;
    d[b++] = f.flag << 1 | (c < 0 && 8), d[b++] = u && 8;
    d[b++] = f.compression & 255, d[b++] = f.compression >> 8;
    var dt = new Date(f.mtime == null ? Date.now() : f.mtime), y = dt.getFullYear() - 1980;
    if (y < 0 || y > 119)
      err(10);
    wbytes(d, b, y << 25 | dt.getMonth() + 1 << 21 | dt.getDate() << 16 | dt.getHours() << 11 | dt.getMinutes() << 5 | dt.getSeconds() >> 1), b += 4;
    if (c != -1) {
      wbytes(d, b, f.crc);
      wbytes(d, b + 4, c < 0 ? -c - 2 : c);
      wbytes(d, b + 8, f.size);
    }
    wbytes(d, b + 12, fl2);
    wbytes(d, b + 14, exl), b += 16;
    if (ce != null) {
      wbytes(d, b, col);
      wbytes(d, b + 6, f.attrs);
      wbytes(d, b + 10, ce), b += 14;
    }
    d.set(fn, b);
    b += fl2;
    if (exl) {
      for (var k in ex) {
        var exf = ex[k], l = exf.length;
        wbytes(d, b, +k);
        wbytes(d, b + 2, l);
        d.set(exf, b + 4), b += 4 + l;
      }
    }
    if (col)
      d.set(co, b), b += col;
    return b;
  };
  var wzf = function(o, b, c, d, e) {
    wbytes(o, b, 101010256);
    wbytes(o, b + 8, c);
    wbytes(o, b + 10, c);
    wbytes(o, b + 12, d);
    wbytes(o, b + 16, e);
  };
  function zipSync(data, opts) {
    if (!opts)
      opts = {};
    var r = {};
    var files = [];
    fltn(data, "", r, opts);
    var o = 0;
    var tot = 0;
    for (var fn in r) {
      var _a2 = r[fn], file = _a2[0], p = _a2[1];
      var compression = p.level == 0 ? 0 : 8;
      var f = strToU8(fn), s = f.length;
      var com = p.comment, m = com && strToU8(com), ms = m && m.length;
      var exl = exfl(p.extra);
      if (s > 65535)
        err(11);
      var d = compression ? deflateSync(file, p) : file, l = d.length;
      var c = crc();
      c.p(file);
      files.push(mrg(p, {
        size: file.length,
        crc: c.d(),
        c: d,
        f,
        m,
        u: s != fn.length || m && com.length != ms,
        o,
        compression
      }));
      o += 30 + s + exl + l;
      tot += 76 + 2 * (s + exl) + (ms || 0) + l;
    }
    var out = new u8(tot + 22), oe = o, cdl = tot - o;
    for (var i2 = 0; i2 < files.length; ++i2) {
      var f = files[i2];
      wzh(out, f.o, f, f.f, f.u, f.c.length);
      var badd = 30 + f.f.length + exfl(f.extra);
      out.set(f.c, f.o + badd);
      wzh(out, o, f, f.f, f.u, f.c.length, f.o, f.m), o += 16 + badd + (f.m ? f.m.length : 0);
    }
    wzf(out, o, files.length, cdl, oe);
    return out;
  }

  // src/features/download.ts
  var GM_DOWNLOAD_TIMEOUT_MS = 3e4;
  var FETCH_TIMEOUT_MS = 2e4;
  var MAX_FALLBACK_TABS = 3;
  var ZIP_TOTAL_CAP_BYTES = 256 * 1024 * 1024;
  function zipCapBytes() {
    const v = globalThis.__OMX_ZIP_CAP_BYTES__;
    return typeof v === "number" && v > 0 ? v : ZIP_TOTAL_CAP_BYTES;
  }
  function absolute(url) {
    try {
      return new URL(url, location.href).href;
    } catch {
      return url;
    }
  }
  function isHttpUrl(url) {
    return /^https?:\/\//i.test(url.trim());
  }
  function extOf(url, fallback) {
    try {
      const parsed = new URL(url, location.href);
      const format = parsed.searchParams.get("format");
      if (format && /^[a-z0-9]{2,5}$/i.test(format)) return format.toLowerCase();
      const match = parsed.pathname.match(/\.([a-z0-9]{2,5})$/i);
      if (match) return match[1].toLowerCase();
    } catch {
    }
    return fallback;
  }
  var CARD_IMAGE_SELECTOR2 = [
    'img[src*="pbs.twimg.com/card_img/"]',
    '[data-testid="article-cover-image"] img',
    '[aria-label="文章封面图片"] img',
    '[aria-label="Article cover image"] img'
  ].join(", ");
  function mediaFromArticle(article) {
    const out = [];
    const seen2 = /* @__PURE__ */ new Set();
    const pushImage = (src) => {
      if (!src) return;
      const url = absolute(withMediaName(src, "orig"));
      const key = url.split("?")[0];
      if (seen2.has(key)) return;
      seen2.add(key);
      out.push({ kind: "image", url, thumb: src, ext: extOf(url, "jpg") });
    };
    for (const img of postImagesOf(article)) pushImage(img.src);
    for (const img of article.querySelectorAll(CARD_IMAGE_SELECTOR2)) {
      if (!isOwnPostNode(article, img)) continue;
      pushImage(img.src || img.getAttribute("src") || "");
    }
    for (const img of article.querySelectorAll(
      'img[alt*="文章封面"], img[alt*="Article cover" i]'
    )) {
      if (!isOwnPostNode(article, img)) continue;
      pushImage(img.src || img.getAttribute("src") || "");
    }
    const videos = article.querySelectorAll("video");
    videos.forEach((video) => {
      if (!isOwnPostNode(article, video)) return;
      const src = video.src || video.querySelector("source")?.src || "";
      const isGif = /tweet_video_thumb/.test(video.poster || "");
      if (src && !src.startsWith("blob:")) {
        out.push({
          kind: isGif ? "gif" : "video",
          url: absolute(src),
          ext: extOf(src, "mp4")
        });
      } else {
        out.push({
          kind: isGif ? "gif" : "video",
          url: "",
          ext: "mp4",
          undownloadable: "视频为流媒体播放（blob/MSE），页面未暴露直链，无法直接下载"
        });
      }
    });
    return out;
  }
  function postIdOf(article) {
    return tweetIdOf(article) || String(Date.now());
  }
  function authorOf(article) {
    return handleOf2(article) || "unknown";
  }
  function buildJobs(article, items) {
    const settings = getSettings().download;
    const postId = postIdOf(article);
    const author = authorOf(article);
    const allowed = items.filter(
      (m) => m.kind === "image" ? settings.images : m.kind === "video" ? settings.videos : settings.gifs
    );
    const undownloadable = allowed.filter((m) => m.undownloadable || !m.url || !isHttpUrl(m.url)).map(
      (m) => m.undownloadable || !m.url ? m : { ...m, undownloadable: "媒体链接不是 http(s)，已跳过下载" }
    );
    const downloadable = allowed.filter(
      (m) => !m.undownloadable && m.url && isHttpUrl(m.url)
    );
    const usedNames = /* @__PURE__ */ new Set();
    const jobs = downloadable.map((item, index2) => {
      const base = renderFilename(settings.filenameTemplate, {
        author,
        postId,
        index: index2 + 1,
        kind: item.kind,
        date: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)
      });
      let name = safeFilename(`${base}.${item.ext}`);
      if (usedNames.has(name)) {
        const dot = name.lastIndexOf(".");
        name = dot > 0 ? `${name.slice(0, dot)}_${index2 + 1}${name.slice(dot)}` : `${name}_${index2 + 1}`;
      }
      usedNames.add(name);
      return { url: item.url, name };
    });
    return { jobs, undownloadable };
  }
  function reasonOf(err2) {
    if (err2 instanceof Error) return err2.message;
    const e = err2;
    if (typeof e?.message === "string" && e.message) return e.message;
    if (typeof e?.error === "string" && e.error) return e.error;
    return "GM_download 出错";
  }
  function openOriginal(job) {
    if (!isHttpUrl(job.url)) return false;
    try {
      return !!window.open(job.url, "_blank", "noopener");
    } catch {
      return false;
    }
  }
  function saveUrl(job) {
    if (!isHttpUrl(job.url)) {
      return Promise.resolve({ ok: false, reason: "媒体链接不是 http(s)，已跳过下载" });
    }
    return new Promise((resolve) => {
      if (typeof GM_download === "function") {
        let settled = false;
        const settle = (outcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(outcome);
        };
        let handle;
        const timer = setTimeout(() => {
          try {
            handle?.abort?.();
          } catch {
          }
          settle({ ok: false, reason: `下载超时（${GM_DOWNLOAD_TIMEOUT_MS / 1e3} 秒）` });
        }, GM_DOWNLOAD_TIMEOUT_MS);
        try {
          handle = GM_download({
            url: job.url,
            name: job.name,
            timeout: GM_DOWNLOAD_TIMEOUT_MS,
            onload: () => settle({ ok: true }),
            onerror: (err2) => settle({ ok: false, reason: reasonOf(err2) }),
            ontimeout: () => settle({ ok: false, reason: `下载超时（${GM_DOWNLOAD_TIMEOUT_MS / 1e3} 秒）` })
          });
        } catch (err2) {
          settle({ ok: false, reason: err2 instanceof Error ? err2.message : String(err2) });
        }
        return;
      }
      try {
        fallbackDownload(job);
        resolve({ ok: true });
      } catch (err2) {
        resolve({ ok: false, reason: err2 instanceof Error ? err2.message : String(err2) });
      }
    });
  }
  function responseHeadersText(raw) {
    if (typeof raw === "string") return raw;
    if (Array.isArray(raw)) return raw.map((line) => String(line)).join("\n");
    if (raw && typeof raw === "object") {
      return Object.entries(raw).map(([name, value]) => `${name}: ${String(value)}`).join("\n");
    }
    return "";
  }
  function fetchArrayBuffer(url, maxBytes) {
    if (!isHttpUrl(url)) return Promise.resolve({ data: null });
    return new Promise((resolve) => {
      if (typeof GM_xmlhttpRequest !== "function") {
        resolve({ data: null });
        return;
      }
      let settled = false;
      let handle;
      const settle = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      };
      const timer = setTimeout(() => {
        try {
          handle?.abort?.();
        } catch {
        }
        settle({ data: null });
      }, FETCH_TIMEOUT_MS);
      try {
        handle = GM_xmlhttpRequest({
          method: "GET",
          url,
          responseType: "arraybuffer",
          timeout: FETCH_TIMEOUT_MS,
          onload: (res) => {
            try {
              if (res.status < 200 || res.status >= 300) {
                settle({ data: null });
                return;
              }
              const headers = responseHeadersText(
                res.responseHeaders
              );
              const lengthMatch = headers.match(/content-length:\s*(\d+)/i);
              if (lengthMatch && Number(lengthMatch[1]) > maxBytes) {
                settle({ data: null, tooLarge: true });
                return;
              }
              const data = new Uint8Array(res.response);
              if (data.length === 0) settle({ data: null });
              else if (data.length > maxBytes) settle({ data: null, tooLarge: true });
              else settle({ data });
            } catch {
              settle({ data: null });
            }
          },
          onprogress: (e) => {
            if (e.loaded > maxBytes) {
              try {
                handle?.abort?.();
              } catch {
              }
              settle({ data: null, tooLarge: true });
            }
          },
          onerror: () => settle({ data: null }),
          ontimeout: () => settle({ data: null })
        });
      } catch {
        settle({ data: null });
      }
    });
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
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
  var inFlight = /* @__PURE__ */ new WeakSet();
  async function downloadArticleMedia(article) {
    const settings = getSettings();
    const empty = { total: 0, succeeded: 0, failed: 0, opened: 0 };
    if (!settings.enabled || !settings.download.enabled) return empty;
    if (inFlight.has(article)) return { ...empty, busy: true, reason: "该帖子正在下载中" };
    inFlight.add(article);
    try {
      return await downloadArticleMediaInner(article);
    } finally {
      inFlight.delete(article);
    }
  }
  async function downloadArticleMediaInner(article) {
    const settings = getSettings();
    const empty = { total: 0, succeeded: 0, failed: 0, opened: 0 };
    const items = mediaFromArticle(article);
    const { jobs, undownloadable } = buildJobs(article, items);
    const postId = postIdOf(article);
    const result = { ...empty, total: jobs.length + undownloadable.length };
    for (const item of undownloadable) {
      result.failed++;
      result.reason ??= item.undownloadable || "媒体无法直接下载";
    }
    if (jobs.length === 0) return result;
    const failJob = (job, reason) => {
      result.failed++;
      result.reason ??= reason;
      if (result.opened < MAX_FALLBACK_TABS && openOriginal(job)) result.opened++;
    };
    const saveOne = async (job) => {
      const outcome = await saveUrl(job);
      if (outcome.ok) {
        result.succeeded++;
        void recordDownload(job.url, postId, job.name);
      } else {
        failJob(job, outcome.reason || "下载失败");
      }
    };
    if (settings.download.zip && jobs.length > 1) {
      const cap = zipCapBytes();
      const files = {};
      const fetched = [];
      const missed = [];
      const overflow = [];
      let totalBytes = 0;
      for (const job of jobs) {
        const remaining = cap - totalBytes;
        if (remaining <= 0) {
          overflow.push(job);
          continue;
        }
        const outcome = await fetchArrayBuffer(job.url, remaining);
        if (outcome.data) {
          files[job.name] = outcome.data;
          totalBytes += outcome.data.length;
          fetched.push(job);
        } else if (outcome.tooLarge) {
          overflow.push(job);
        } else {
          missed.push(job);
        }
      }
      if (fetched.length > 0) {
        const zipped = zipSync(files, { level: 0 });
        saveBlob(
          new Blob([zipped], { type: "application/zip" }),
          safeFilename(`${postId}.zip`)
        );
        result.succeeded += fetched.length;
        for (const job of fetched) void recordDownload(job.url, postId, job.name);
        for (const job of missed) failJob(job, "抓取媒体失败或超时");
        for (const job of overflow) await saveOne(job);
        return result;
      }
    }
    for (const job of jobs) {
      await saveOne(job);
    }
    return result;
  }

  // src/vendor/dom-to-image-more.ts
  var domtoimage = (function(global) {
    "use strict";
    const ELEMENT_NODE = (typeof Node !== "undefined" ? Node.ELEMENT_NODE : void 0) || 1;
    const getComputedStyle2 = (typeof global !== "undefined" ? global.getComputedStyle : void 0) || (typeof window !== "undefined" ? window.getComputedStyle : void 0) || globalThis.getComputedStyle;
    const atob2 = (typeof global !== "undefined" ? global.atob : void 0) || (typeof window !== "undefined" ? window.atob : void 0) || globalThis.atob;
    let sandbox = null;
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
        const scale2 = typeof options.scale !== "number" ? 1 : options.scale;
        const canvas = newCanvas(domNode, scale2);
        const ctx = canvas.getContext("2d");
        ctx.msImageSmoothingEnabled = false;
        ctx.imageSmoothingEnabled = false;
        if (image) {
          ctx.scale(scale2, scale2);
          ctx.drawImage(image, 0, 0);
        }
        return canvas;
      });
      function newCanvas(node, scale2) {
        let width = options.width || util.width(node);
        let height = options.height || util.height(node);
        if (util.isDimensionMissing(width)) {
          width = util.isDimensionMissing(height) ? 300 : height * 2;
        }
        if (util.isDimensionMissing(height)) {
          height = width / 2;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width * scale2;
        canvas.height = height * scale2;
        if (options.bgcolor) {
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = options.bgcolor;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        return canvas;
      }
    }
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
        if (util.isHTMLVideoElement(original)) {
          const img = document.createElement("img");
          const poster = original.poster || original.getAttribute("poster") || options.imagePlaceholder || "data:,";
          img.src = poster;
          img.alt = "";
          if (original.className) img.className = original.className;
          return img;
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
        if (util.isHTMLVideoElement(original)) {
          return Promise.resolve(clone);
        }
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
      const budget = Math.min(
        6e3,
        domtoimage2.impl.options.httpTimeout || 6e3
      );
      const fonts = fontFaces.resolveAll().catch(function() {
        return "";
      });
      const timedOut = new Promise(function(resolve) {
        setTimeout(function() {
          resolve("");
        }, budget);
      });
      return Promise.race([fonts, timedOut]).then(function(cssText) {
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
        isHTMLVideoElement,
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
      function isHTMLVideoElement(value) {
        const Video = getWindow(value).HTMLVideoElement;
        return !!Video && value instanceof Video;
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
          const binaryString = atob2(canvas.toDataURL().split(",")[1]);
          const length = binaryString.length;
          const binaryArray = new Uint8Array(length);
          for (let i2 = 0; i2 < length; i2++) {
            binaryArray[i2] = binaryString.charCodeAt(i2);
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
          return new Promise(function(resolve, reject) {
            const timer = setTimeout(function() {
              reject(new Error("canvas encode timed out"));
            }, 1e4);
            canvas.toBlob(function(blob) {
              clearTimeout(timer);
              if (blob) {
                resolve(blob);
              } else {
                reject(new Error("canvas encode returned no blob"));
              }
            });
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
          let settled = false;
          const timer = setTimeout(function() {
            if (!settled) {
              settled = true;
              reject(new Error("screenshot image decode timed out"));
            }
          }, 1e4);
          function done() {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(image);
            }
          }
          image.onload = function() {
            if (window && window.requestAnimationFrame) {
              window.requestAnimationFrame(done);
              setTimeout(done, 400);
            } else {
              done();
            }
          };
          image.onerror = function(err2) {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(err2 instanceof Error ? err2 : new Error("screenshot image decode failed"));
            }
          };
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
            let settled = false;
            function settle(value) {
              if (!settled) {
                settled = true;
                resolve(value);
              }
            }
            const placeholder = domtoimage2.impl.options.imagePlaceholder || "";
            request.onreadystatechange = done;
            request.ontimeout = timeout;
            request.onerror = function() {
              if (placeholder) {
                settle(placeholder);
              } else {
                fail(`cannot fetch resource: ${url}, network error`);
              }
            };
            request.onabort = request.onerror;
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
            function done() {
              if (request.readyState !== 4) {
                return;
              }
              if (request.status === 0 || request.status >= 300 || !request.response) {
                if (placeholder) {
                  settle(placeholder);
                } else {
                  fail(
                    `cannot fetch resource: ${url}, status: ${request.status}`
                  );
                }
                return;
              }
              const encoder = new FileReader();
              encoder.onloadend = function() {
                settle(encoder.result || placeholder);
              };
              encoder.onerror = function() {
                settle(placeholder);
              };
              encoder.onabort = encoder.onerror;
              try {
                encoder.readAsDataURL(request.response);
              } catch (e) {
                settle(placeholder);
              }
            }
            function timeout() {
              if (placeholder) {
                settle(placeholder);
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
              settle("");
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
        for (let i2 = 0; i2 < length; i2++) {
          array.push(arrayLike[i2]);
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
        }).then(get || util.getAndEncode).catch(function() {
          return domtoimage2.impl.options.imagePlaceholder || "";
        }).then(function(dataUrl) {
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
        return Promise.resolve(string).then(readUrls).then(function(urls2) {
          let done = Promise.resolve(string);
          urls2.forEach(function(url) {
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
          element.removeAttribute("srcset");
          element.removeAttribute("sizes");
          if (!element.src || util.isDataUrl(element.src)) {
            return Promise.resolve();
          }
          return Promise.resolve(element.src).then(get || util.getAndEncode).catch(function() {
            return domtoimage2.impl.options.imagePlaceholder || "";
          }).then(function(dataUrl) {
            return new Promise(function(resolve) {
              if (!dataUrl) {
                element.src = domtoimage2.impl.options.imagePlaceholder || "data:,";
                resolve();
                return;
              }
              let settled = false;
              const timer = setTimeout(done, 1e4);
              function done() {
                if (!settled) {
                  settled = true;
                  clearTimeout(timer);
                  resolve();
                }
              }
              element.onload = done;
              element.onerror = done;
              element.src = dataUrl;
              if (util.isDataUrl(dataUrl)) {
                done();
              }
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
          return tagHierarchy2.filter((_, i2, a) => i2 === 0 || i2 === a.length - 1).join(">");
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
    return {
      author: handleOf2(article) || "x",
      postId: tweetIdOf(article) || String(Date.now())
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
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
  }
  function dataUrlToBlob(dataUrl) {
    const comma = dataUrl.indexOf(",");
    const meta = comma >= 0 ? dataUrl.slice(0, comma) : "";
    const payload = comma >= 0 ? dataUrl.slice(comma + 1) : "";
    const mime = /^data:([^;,]+)/i.exec(meta)?.[1] || "application/octet-stream";
    if (/;base64(?:;|$)/i.test(meta)) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i2 = 0; i2 < binary.length; i2++) bytes[i2] = binary.charCodeAt(i2);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(payload)], { type: mime });
  }
  function isGmMediaUrl(url) {
    try {
      const parsed = new URL(url, location.href);
      return parsed.protocol === "https:" && (parsed.hostname === "twimg.com" || parsed.hostname.endsWith(".twimg.com"));
    } catch {
      return false;
    }
  }
  function mimeOf(url, headers) {
    const text = typeof headers === "string" ? headers : headers && typeof headers === "object" ? Object.entries(headers).map(([k, v]) => `${k}: ${String(v)}`).join("\n") : "";
    const fromHeader = /content-type:\s*([^;\r\n]+)/i.exec(text)?.[1]?.trim();
    if (fromHeader) return fromHeader;
    const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase();
    const byExt = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      avif: "image/avif"
    };
    return ext && byExt[ext] || "application/octet-stream";
  }
  function bytesToDataUrl(bytes, mime) {
    let binary = "";
    const CHUNK = 32768;
    for (let i2 = 0; i2 < bytes.length; i2 += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i2, i2 + CHUNK));
    }
    return `data:${mime};base64,${btoa(binary)}`;
  }
  function gmFetchDataUrl(url, timeoutMs, placeholder) {
    const viaFetch = async () => {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const bust = url + (/\?/.test(url) ? "&" : "?") + Date.now();
          const res = await fetch(bust, { signal: ctrl.signal, cache: "reload" });
          if (!res.ok) return placeholder;
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length === 0) return placeholder;
          return bytesToDataUrl(
            buf,
            res.headers.get("content-type")?.split(";")[0] || mimeOf(url, "")
          );
        } finally {
          clearTimeout(timer);
        }
      } catch {
        return placeholder;
      }
    };
    if (typeof GM_xmlhttpRequest !== "function") return viaFetch();
    return new Promise((resolve) => {
      let settled = false;
      const settle = (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      };
      const fallback = () => {
        void viaFetch().then(settle);
      };
      let handle;
      const timer = setTimeout(() => {
        try {
          handle?.abort?.();
        } catch {
        }
        fallback();
      }, timeoutMs);
      try {
        handle = GM_xmlhttpRequest({
          method: "GET",
          url,
          responseType: "arraybuffer",
          timeout: timeoutMs,
          onload: (res) => {
            clearTimeout(timer);
            try {
              if (res.status < 200 || res.status >= 300) return fallback();
              const raw = res.response;
              const blobLike = raw;
              if (blobLike && typeof blobLike.arrayBuffer === "function") {
                void blobLike.arrayBuffer().then((buf) => {
                  const b = new Uint8Array(buf);
                  if (b.length === 0) fallback();
                  else settle(bytesToDataUrl(b, mimeOf(url, res.responseHeaders)));
                }, fallback);
                return;
              }
              const bytes = ArrayBuffer.isView(raw) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) : raw && typeof raw === "object" && typeof raw.byteLength === "number" ? new Uint8Array(raw) : typeof raw === "string" ? new Uint8Array([...raw].map((c) => c.charCodeAt(0) & 255)) : new Uint8Array(0);
              if (bytes.length === 0) return fallback();
              settle(bytesToDataUrl(bytes, mimeOf(url, res.responseHeaders)));
            } catch {
              fallback();
            }
          },
          onerror: () => {
            clearTimeout(timer);
            fallback();
          },
          ontimeout: () => {
            clearTimeout(timer);
            fallback();
          }
        });
      } catch {
        clearTimeout(timer);
        fallback();
      }
    });
  }
  function seedGmUrlCache(article, timeoutMs, placeholder) {
    if (typeof GM_xmlhttpRequest !== "function") return;
    const urls2 = /* @__PURE__ */ new Set();
    const imgs = article instanceof HTMLImageElement ? [article] : Array.from(article.querySelectorAll("img"));
    for (const img of imgs) {
      if (img.src && isGmMediaUrl(img.src)) urls2.add(img.src);
    }
    for (const el of article.querySelectorAll('[style*="url("]')) {
      for (const m of (el.getAttribute("style") || "").matchAll(
        /url\(['"]?([^'")]+)['"]?\)/g
      )) {
        if (isGmMediaUrl(m[1])) urls2.add(m[1]);
      }
    }
    const cache2 = dom_to_image_more_default.impl.urlCache;
    for (const url of urls2) {
      if (cache2.some((entry) => entry.url === url)) continue;
      let fetchUrl = url;
      try {
        const u = new URL(url);
        if (u.pathname.includes("/media/") && u.searchParams.has("name")) {
          u.searchParams.set("name", "medium");
          fetchUrl = u.toString();
        }
      } catch {
      }
      cache2.push({ url, promise: gmFetchDataUrl(fetchUrl, Math.max(timeoutMs, 2e4), placeholder) });
    }
  }
  var captureToken = 0;
  var activeCapture = 0;
  async function captureArticle(article) {
    const all = getSettings();
    const settings = all.screenshot;
    if (!all.enabled || !settings.enabled) return;
    if (activeCapture !== 0) throw new Error("截图正在生成中，请稍候");
    const token = ++captureToken;
    activeCapture = token;
    try {
      await captureArticleInner(article, settings);
    } finally {
      if (activeCapture === token) activeCapture = 0;
    }
  }
  async function captureArticleInner(article, settings) {
    const options = {
      format: settings.format,
      quality: settings.quality,
      scale: settings.scale
    };
    const { author, postId } = postMeta(article);
    const base = safeFilename(`x_${author}_${postId}`);
    const width = article.clientWidth || 600;
    const scale2 = Math.max(1, Math.min(4, options.scale));
    const imagePlaceholder = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    const httpTimeout = timeoutOverride("__OMX_HTTP_TIMEOUT_MS__", 8e3);
    const baseOptions = {
      width: width * scale2,
      height: article.offsetHeight * scale2,
      bgcolor: opaqueBackground(),
      imagePlaceholder,
      // Cache-bust vendor XHRs: the timeline <img> load is
      // non-CORS, and reusing that cached response for the
      // vendor's CORS XHR fails the CORS check, degrading the
      // image to the placeholder. A fresh request gets the
      // Access-Control-Allow-Origin response instead. (GM-seeded
      // twimg images bypass the vendor XHR entirely; this covers
      // fonts and any non-seeded resource.)
      cacheBust: true,
      // Default-style sandbox diffing corrupts clone styles in
      // Firefox/Camoucat (black bars over every row, 2027-01-01);
      // copying all computed styles renders correctly.
      copyDefaultStyles: false,
      // Per-resource fetch budget (vendor default is 30s, and font
      // rules inline their URLs sequentially, so a few hanging
      // resources behind a proxy could block capture for minutes).
      // 8s per resource degrades to the placeholder instead.
      httpTimeout,
      style: {
        transform: `scale(${scale2})`,
        transformOrigin: "top left",
        width: `${width}px`
      },
      filter: (node) => {
        if (!(node instanceof HTMLElement)) return true;
        return !node.hasAttribute("data-omx-skip-capture");
      },
      // Strip rasterisation-hostile properties from the clone:
      // filter/backdrop/contain/will-change can corrupt the SVG
      // foreignObject paint in Gecko (vertical stripe captures),
      // and carousel imgs can carry opacity/transition states
      // that leave media blank in the clone.
      onclone: (clone) => {
        for (const el of [clone, ...clone.querySelectorAll("*")]) {
          el.style.removeProperty("filter");
          el.style.removeProperty("backdrop-filter");
          el.style.removeProperty("contain");
          el.style.removeProperty("will-change");
          el.style.removeProperty("animation");
          el.style.removeProperty("transition");
          if (el.tagName === "IMG") {
            el.style.opacity = "1";
            el.style.visibility = "visible";
          }
        }
      }
    };
    const overallMs = timeoutOverride("__OMX_SCREENSHOT_TIMEOUT_MS__", 25e3);
    seedGmUrlCache(article, httpTimeout, imagePlaceholder);
    let out;
    try {
      const capture = options.format === "jpeg" ? dom_to_image_more_default.toJpeg(article, { ...baseOptions, quality: options.quality }) : dom_to_image_more_default.toBlob(article, baseOptions);
      const normalized = (async () => {
        const result = await capture;
        if (!result) throw new Error("截图生成失败（空结果）");
        return typeof result === "string" ? dataUrlToBlob(result) : result;
      })();
      let timer;
      out = await Promise.race([
        normalized,
        new Promise((_resolve, reject) => {
          timer = setTimeout(
            () => reject(
              new Error(
                `截图超时（${Math.round(overallMs / 1e3)} 秒未完成，可能是图片/字体抓取被网络拖住）`
              )
            ),
            overallMs
          );
        })
      ]).finally(() => clearTimeout(timer));
    } finally {
      dom_to_image_more_default.impl.urlCache.length = 0;
    }
    const ext = options.format === "jpeg" ? "jpg" : "png";
    blobToSave(out, `${base}.${ext}`);
  }
  function opaqueBackground() {
    const bg = getComputedStyle(document.body).backgroundColor;
    if (bg && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(bg) && bg !== "transparent") {
      return bg;
    }
    const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
    if (htmlBg && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(htmlBg) && htmlBg !== "transparent") {
      return htmlBg;
    }
    return "#ffffff";
  }
  function timeoutOverride(key, fallback) {
    const v = globalThis[key];
    return typeof v === "number" && v > 0 ? v : fallback;
  }

  // src/ui/inline.ts
  var DOWNLOAD_ATTR = "data-omx-download";
  var ICONS = {
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    link: '<path d="M10.5 13.5a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.7 1.7"/><path d="M13.5 10.5a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.7-1.7"/>',
    download: '<path d="M12 4v11"/><path d="m6.5 10.5 5.5 5.5 5.5-5.5"/><path d="M4.5 20h15"/>',
    camera: '<path d="M4 8h2.5l2-2.5h7L17.5 8H20v11H4z"/><circle cx="12" cy="13.5" r="3.5"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>'
  };
  function makeButton(attr, icon, title, handler) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "omx-inline-btn";
    btn.setAttribute(attr, "1");
    btn.setAttribute("data-omx-skip-capture", "1");
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon] || ""}</svg>`;
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      handler();
    });
    return btn;
  }
  async function downloadWithToast(article) {
    const silent = getSettings().download.silent;
    if (!silent) toast(t("action.downloadingGeneric"));
    try {
      const result = await downloadArticleMedia(article);
      if (silent) return;
      if (result.busy) {
        toast("该帖子正在下载中");
      } else if (result.total === 0) {
        toast(t("action.noMedia"));
      } else if (result.failed === 0) {
        toast(t("action.downloadDone", { n: result.succeeded }));
      } else {
        const reason = result.reason ? `: ${result.reason.slice(0, 80)}` : "";
        const opened = result.opened > 0 ? "（已打开原图）" : "";
        toast(`${t("action.downloadFailed", { n: result.failed })}${reason}${opened}`);
      }
    } catch (err2) {
      console.error("[Oh My X] download failed", err2);
      if (!silent) {
        const reason = err2 instanceof Error ? err2.message : String(err2);
        toast(`${t("action.downloadFailed", { n: 1 })}: ${reason.slice(0, 80)}`);
      }
    }
  }
  function articleMeta(article) {
    const link = statusLinkOf(article);
    return {
      id: tweetIdOf(article) || String(Date.now()),
      handle: handleOf2(article),
      text: articleTextOf(article),
      url: link?.href || ""
    };
  }
  async function toggleReadLater(article, btn) {
    const m = articleMeta(article);
    try {
      const existing = await getPost(m.id);
      if (existing?.readLater) {
        if (existing.source === "saved" && !existing.favorite && !existing.pinned && !existing.note) {
          await deletePost(m.id);
        } else {
          await putPost({ ...existing, readLater: false });
        }
        btn.dataset.active = "false";
        toast(t("action.removedReadLater"));
        return;
      }
      await putPost({
        ...existing ?? {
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
          note: ""
        },
        readLater: true
      });
      btn.dataset.active = "true";
      toast(t("action.savedReadLater"));
    } catch (err2) {
      console.error("[Oh My X] read-later toggle failed", err2);
      toast(t("action.failed"));
    }
  }
  function copyToClipboard(value, kind) {
    navigator.clipboard?.writeText(value).then(
      () => toast(t(kind === "link" ? "action.copiedLink" : "action.copiedText")),
      () => toast(t("action.copyFailed"))
    );
  }
  var overflowMenu = null;
  var overflowAnchor = null;
  function closeOverflowMenu() {
    overflowMenu?.remove();
    overflowMenu = null;
    overflowAnchor?.setAttribute("aria-expanded", "false");
    overflowAnchor = null;
  }
  function openOverflowMenu(article, anchor) {
    if (overflowAnchor === anchor && overflowMenu?.isConnected) {
      closeOverflowMenu();
      return;
    }
    closeOverflowMenu();
    const settings = getSettings();
    if (!settings.enabled) return;
    const menu = document.createElement("div");
    menu.className = "omx-inline-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("data-omx-skip-capture", "1");
    const addItem = (icon, label, handler) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "omx-inline-menu-item";
      item.setAttribute("role", "menuitem");
      item.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon] || ""}</svg><span></span>`;
      item.querySelector("span").textContent = label;
      item.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeOverflowMenu();
        handler();
      });
      menu.appendChild(item);
      return item;
    };
    const saveItem = addItem("clock", t("action.readLater"), () => {
      void toggleReadLater(article, document.createElement("button"));
    });
    void getPost(articleMeta(article).id).then((post) => {
      if (post?.readLater) saveItem.dataset.active = "true";
    }).catch(() => void 0);
    addItem("link", t("action.copyLink"), () => copyToClipboard(articleMeta(article).url, "link"));
    if (settings.screenshot.enabled) {
      addItem("camera", t("action.screenshot"), () => {
        toast(t("action.capturing"));
        captureArticle(article).then(() => toast(t("toast.saved"))).catch((err2) => {
          console.error("[Oh My X] screenshot failed", err2);
          const reason = err2 instanceof Error ? err2.message : String(err2);
          toast(`${t("action.captureFailed")}: ${reason.slice(0, 120)}`);
        });
      });
    }
    const host = ensureTopLayer() || document.getElementById("omx-root") || document.body;
    if (!host) return;
    host.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    const menuWidth = 176;
    menu.style.left = `${Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))}px`;
    if (rect.bottom + 160 > window.innerHeight) {
      menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    } else {
      menu.style.top = `${rect.bottom + 6}px`;
    }
    overflowMenu = menu;
    overflowAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
  }
  var overflowListenersInstalled = false;
  function installOverflowListeners() {
    if (overflowListenersInstalled) return;
    overflowListenersInstalled = true;
    document.addEventListener("pointerdown", (event) => {
      if (!overflowMenu) return;
      const target = event.target;
      if (overflowMenu.contains(target) || overflowAnchor?.contains(target)) return;
      closeOverflowMenu();
    }, true);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeOverflowMenu();
    }, true);
    window.addEventListener("scroll", () => closeOverflowMenu(), { capture: true, passive: true });
    window.addEventListener("resize", () => closeOverflowMenu());
  }
  function inject(article) {
    const settings = getSettings();
    if (!settings.enabled) {
      for (const btn of article.querySelectorAll(".omx-inline-btn")) btn.remove();
      closeOverflowMenu();
      return;
    }
    const bar = actionBarOf(article);
    if (!bar) return;
    installOverflowListeners();
    if (!bar.querySelector("[data-omx-copytext]")) {
      bar.appendChild(makeButton("data-omx-copytext", "copy", t("action.copyText"), () => copyToClipboard(articleMeta(article).text, "text")));
    }
    const existingDownload = bar.querySelector(`[${DOWNLOAD_ATTR}]`);
    const dl = settings.download;
    const hasMedia = dl.enabled && mediaFromArticle(article).some(
      (m) => m.kind === "image" ? dl.images : m.kind === "video" ? dl.videos : dl.gifs
    );
    if (hasMedia && !existingDownload) {
      const more = bar.querySelector("[data-omx-more]");
      const btn = makeButton(DOWNLOAD_ATTR, "download", t("action.download"), () => {
        void downloadWithToast(article);
      });
      if (more) bar.insertBefore(btn, more);
      else bar.appendChild(btn);
    } else if (!hasMedia && existingDownload) {
      existingDownload.remove();
    }
    if (!bar.querySelector("[data-omx-more]")) {
      const moreBtn = makeButton("data-omx-more", "more", t("action.more"), () => openOverflowMenu(article, moreBtn));
      moreBtn.setAttribute("aria-haspopup", "menu");
      moreBtn.setAttribute("aria-expanded", "false");
      bar.appendChild(moreBtn);
    }
    const desired = [
      bar.querySelector("[data-omx-copytext]"),
      bar.querySelector(`[${DOWNLOAD_ATTR}]`),
      bar.querySelector("[data-omx-more]")
    ].filter((el) => !!el);
    const current = Array.from(bar.querySelectorAll(".omx-inline-btn"));
    const inOrder = current.length === desired.length && current.every((el, i2) => el === desired[i2]);
    if (!inOrder) {
      for (const el of desired) bar.appendChild(el);
    }
  }
  function startHotkeys() {
    let last = null;
    let pointerX = -1;
    let pointerY = -1;
    const guard = createBrowseHotkeyGuard();
    document.addEventListener(
      "mouseover",
      (event) => {
        pointerX = event.clientX;
        pointerY = event.clientY;
        const article = event.target.closest?.(ARTICLE_SELECTOR);
        last = article ? article : null;
      },
      true
    );
    window.addEventListener(
      "scroll",
      () => {
        if (!last || pointerX < 0) return;
        try {
          const rect = last.getBoundingClientRect();
          if (pointerX < rect.left || pointerX > rect.right || pointerY < rect.top || pointerY > rect.bottom) {
            last = null;
          }
        } catch {
          last = null;
        }
      },
      { capture: true, passive: true }
    );
    document.documentElement?.addEventListener("mouseleave", () => {
      last = null;
    });
    document.addEventListener(
      "keydown",
      (event) => {
        const action = guard.actionFor(event);
        if (!action) return;
        const settings = getSettings();
        if (!settings.enabled || !settings.hotkeys) return;
        if (!last || !last.isConnected) return;
        event.preventDefault();
        if (action === "download") {
          void downloadWithToast(last);
        } else {
          toast(t("action.capturing"));
          captureArticle(last).then(() => toast(t("toast.saved"))).catch((err2) => {
            const reason = err2 instanceof Error ? err2.message : String(err2);
            toast(`${t("action.captureFailed")}: ${reason.slice(0, 120)}`);
          });
        }
      },
      true
    );
  }
  function startLongPress() {
    let timer = null;
    let armed = null;
    let suppressClickFor = null;
    let suppressClickUntil2 = 0;
    document.addEventListener(
      "click",
      (event) => {
        if (!suppressClickFor || Date.now() > suppressClickUntil2) return;
        const target = event.target;
        if (target !== suppressClickFor && !suppressClickFor.contains(target)) return;
        suppressClickFor = null;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true
    );
    const clear = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      armed = null;
    };
    const isArmedPointer = (event) => !!armed && (armed.pointerId === void 0 || event.pointerId === void 0 || event.pointerId === armed.pointerId);
    document.addEventListener(
      "contextmenu",
      (event) => {
        const target = event.target;
        const img = armed?.img ?? (Date.now() <= suppressClickUntil2 ? suppressClickFor : null);
        if (!img) return;
        if (target !== img && !img.contains(target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true
    );
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (event.isPrimary === false) {
          clear();
          return;
        }
        if (event.button !== 0) return;
        clear();
        const settings = getSettings();
        const s = settings.download;
        if (!settings.enabled || !s.longPressSelect || s.lightbox) return;
        if (isVideoTarget(event.target)) return;
        const img = event.target.closest?.("img");
        if (!img || !isPostImage(img) || isVideoPoster(img)) return;
        const url = withMediaName(img.src, "orig");
        armed = { img, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        timer = setTimeout(() => {
          timer = null;
          armed = null;
          suppressClickFor = img;
          suppressClickUntil2 = Date.now() + 1e3;
          const a = document.createElement("a");
          a.href = url;
          a.download = safeFilename(`x_${Date.now()}.jpg`);
          a.click();
        }, 500);
      },
      true
    );
    document.addEventListener(
      "pointerup",
      (event) => {
        if (isArmedPointer(event)) clear();
      },
      true
    );
    document.addEventListener(
      "pointercancel",
      (event) => {
        if (isArmedPointer(event)) clear();
      },
      true
    );
    document.addEventListener(
      "pointermove",
      (event) => {
        if (!armed || !isArmedPointer(event)) return;
        if (Math.hypot(event.clientX - armed.x, event.clientY - armed.y) > 10) clear();
      },
      true
    );
    document.addEventListener("wheel", clear, true);
  }
  function startInlineButtons() {
    const dirty = /* @__PURE__ */ new Set();
    let queued = false;
    const flush2 = () => {
      queued = false;
      const batch = Array.from(dirty);
      dirty.clear();
      for (const article of batch) {
        if (!article.isConnected) continue;
        try {
          inject(article);
        } catch {
        }
      }
    };
    const queue = (article) => {
      if (!article) return;
      dirty.add(article);
      if (!queued) {
        queued = true;
        requestAnimationFrame(flush2);
      }
    };
    const scanAll2 = () => {
      for (const article of document.querySelectorAll(ARTICLE_SELECTOR)) {
        queue(article);
      }
    };
    scanAll2();
    const observer2 = new MutationObserver((mutations) => {
      if (!getSettings().enabled) return;
      for (const m of mutations) {
        const hasElementChange = [...m.addedNodes].some(
          (node) => node instanceof Element && !node.classList.contains("omx-inline-btn") && !node.classList.contains("omx-hidden-bar")
        ) || [...m.removedNodes].some((node) => node instanceof Element);
        if (!hasElementChange) continue;
        const target = m.target;
        if (target instanceof Element) {
          for (let el = target; el; el = el.parentElement) {
            if (el.matches?.(ARTICLE_SELECTOR)) queue(el);
          }
        }
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.classList?.contains("omx-inline-btn")) continue;
          if (node.classList?.contains("omx-hidden-bar")) continue;
          if (node.matches?.(ARTICLE_SELECTOR)) queue(node);
          for (const inner of node.querySelectorAll?.(ARTICLE_SELECTOR) ?? []) {
            queue(inner);
          }
        }
      }
    });
    observer2.observe(document.documentElement, { childList: true, subtree: true });
    let lastRescan = 0;
    window.addEventListener("scroll", () => {
      const now = Date.now();
      if (now - lastRescan < 1e3 || !getSettings().enabled) return;
      lastRescan = now;
      for (const article of document.querySelectorAll(ARTICLE_SELECTOR)) {
        if (article.querySelector("[data-omx-copytext]")) continue;
        const r = article.getBoundingClientRect();
        if (r.bottom > -200 && r.top < window.innerHeight + 200) queue(article);
      }
    }, { passive: true, capture: true });
    onSettingsChange((settings) => {
      if (!settings.enabled) {
        for (const btn of document.querySelectorAll(".omx-inline-btn")) btn.remove();
        closeOverflowMenu();
        dirty.clear();
        return;
      }
      scanAll2();
    });
  }

  // src/features/tweetReplies.ts
  var BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
  var FALLBACK_QUERY_ID = "dQDdKtt882nl-Km98FJGSQ";
  var PLACEHOLDER_URL = "https://raw.githubusercontent.com/fa0311/twitter-openapi/main/src/config/placeholder.json";
  var FEATURES = {
    rweb_video_screen_enabled: false,
    rweb_cashtags_enabled: true,
    profile_label_improvements_pcf_label_in_post_enabled: true,
    responsive_web_profile_redirect_enabled: true,
    rweb_tipjar_consumption_enabled: false,
    verified_phone_label_enabled: false,
    creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_graphql_timeline_navigation_enabled: true,
    premium_content_api_read_enabled: false,
    communities_web_enable_tweet_community_results_fetch: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: true,
    rweb_cashtags_composer_attachment_enabled: true,
    responsive_web_jetfuel_frame: true,
    rweb_sports_post_context_enabled: true,
    x_elections_post_context_enabled: true,
    responsive_web_grok_share_attachment_enabled: true,
    responsive_web_grok_annotations_enabled: true,
    articles_preview_enabled: true,
    responsive_web_edit_tweet_api_enabled: true,
    rweb_conversational_replies_downvote_enabled: false,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true,
    longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    content_disclosure_indicator_enabled: true,
    content_disclosure_ai_generated_indicator_enabled: true,
    responsive_web_grok_show_grok_translated_post: true,
    responsive_web_grok_analysis_button_from_backend: true,
    post_ctas_fetch_enabled: true,
    freedom_of_speech_not_reach_fetch_enabled: true,
    standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: false,
    responsive_web_nested_quote_preview_enabled: true,
    responsive_web_grok_image_annotation_enabled: true,
    responsive_web_grok_imagine_annotation_enabled: true,
    responsive_web_made_on_x_label_enabled: false,
    responsive_web_grok_community_note_auto_translation_is_enabled: true,
    responsive_web_enhance_cards_enabled: false
  };
  var FIELD_TOGGLES = {
    withPayments: false,
    withDmBlocks: false,
    withArticleRichContentState: true,
    withArticlePlainText: false,
    withArticleSummaryText: true,
    withArticleVoiceOver: true,
    withGrokAnalyze: false,
    withDisallowedReplyControls: false
  };
  var FALLBACK_VARIABLES = {
    with_rux_injections: false,
    rankingMode: "Relevance",
    includePromotedContent: false,
    withCommunity: true,
    withQuickPromoteEligibilityTweetFields: true,
    withBirdwatchNotes: true,
    withVoice: true
  };
  var cachedOp = null;
  var ssrOpCache = null;
  var placeholderOpCache = null;
  var REPLIES_CACHE_TTL_MS = 5 * 60 * 1e3;
  var REPLIES_CACHE_MAX = 50;
  var repliesCache = /* @__PURE__ */ new Map();
  var inflight = /* @__PURE__ */ new Map();
  async function fetchWithTimeout(url, init = {}, ms = 15e3) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal });
    } catch (err2) {
      if (ctrl.signal.aborted) throw new TweetDetailError(`请求超时（${ms / 1e3} 秒）`, true);
      throw err2;
    } finally {
      clearTimeout(timer);
    }
  }
  function getCt0() {
    const m = document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("ct0="));
    return m ? m.slice(4) : null;
  }
  function parseTemplate(jsonEscaped) {
    const attempts = [
      () => JSON.parse(jsonEscaped),
      () => JSON.parse(jsonEscaped.replace(/\\"/g, '"')),
      () => JSON.parse(JSON.parse('"' + jsonEscaped + '"')),
      () => JSON.parse(
        JSON.parse(
          '"' + jsonEscaped.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"'
        )
      )
    ];
    for (const attempt of attempts) {
      try {
        const v = attempt();
        if (v && typeof v === "object" && !Array.isArray(v)) {
          return v;
        }
      } catch {
      }
    }
    return null;
  }
  function extractOperationFromHtml(html) {
    const re = /key:"([A-Za-z0-9_-]+)\{/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const qid = m[1];
      const braceStart = m.index + m[0].length - 1;
      let depth = 0;
      let i2 = braceStart;
      let inStr = false;
      let esc = false;
      for (; i2 < html.length; i2++) {
        const ch = html[i2];
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === "\\") {
          esc = true;
          continue;
        }
        if (ch === '"') {
          inStr = !inStr;
          continue;
        }
        if (inStr) continue;
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) break;
        }
      }
      if (depth !== 0) continue;
      const jsonEscaped = html.slice(braceStart, i2 + 1);
      const after = html.slice(i2 + 1, i2 + 24);
      const before = html.slice(Math.max(0, m.index - 96), m.index);
      const adjacent = after.startsWith('",name:"TweetDetail"') || before.includes('name:"TweetDetail"');
      if (!adjacent) continue;
      const template = parseTemplate(jsonEscaped);
      if (template) return { queryId: qid, template, source: "ssr" };
    }
    const qidRe = /(?:queryId|id):"([A-Za-z0-9_-]{8,})"/g;
    while ((m = qidRe.exec(html)) !== null) {
      const window2 = html.slice(Math.max(0, m.index - 160), m.index + 240);
      if (!window2.includes('"TweetDetail"')) continue;
      return {
        queryId: m[1],
        template: { ...FALLBACK_VARIABLES },
        source: "ssr"
      };
    }
    return null;
  }
  async function fetchPlaceholderQueryId() {
    if (typeof GM_xmlhttpRequest === "function") {
      return new Promise((resolve) => {
        let settled = false;
        const settle = (v) => {
          if (!settled) {
            settled = true;
            resolve(v);
          }
        };
        const timer = setTimeout(() => settle(null), 8e3);
        try {
          GM_xmlhttpRequest({
            method: "GET",
            url: PLACEHOLDER_URL,
            timeout: 8e3,
            onload: (res) => {
              clearTimeout(timer);
              try {
                if (res.status < 200 || res.status >= 300) return settle(null);
                const json = JSON.parse(res.responseText || "");
                const qid = json?.TweetDetail?.queryId || "";
                settle(/^[A-Za-z0-9_-]{8,}$/.test(qid) ? qid : null);
              } catch {
                settle(null);
              }
            },
            onerror: () => {
              clearTimeout(timer);
              settle(null);
            },
            ontimeout: () => {
              clearTimeout(timer);
              settle(null);
            }
          });
        } catch {
          clearTimeout(timer);
          settle(null);
        }
      });
    }
    return null;
  }
  function apiOrigin() {
    const origin = location.origin;
    return origin && origin !== "null" ? origin : "https://x.com";
  }
  async function discoverTweetDetail(tweetId, excludeQueryIds = /* @__PURE__ */ new Set()) {
    if (cachedOp && !excludeQueryIds.has(cachedOp.queryId)) return cachedOp;
    if (ssrOpCache && excludeQueryIds.has(ssrOpCache.queryId)) ssrOpCache = null;
    if (placeholderOpCache && excludeQueryIds.has(placeholderOpCache.queryId)) {
      placeholderOpCache = null;
    }
    if (!ssrOpCache) {
      try {
        const res = await fetchWithTimeout(`${apiOrigin()}/i/web/status/${tweetId}`, {
          credentials: "include"
        });
        if (res.ok) {
          const html = await res.text();
          ssrOpCache = extractOperationFromHtml(html);
        }
      } catch {
      }
    }
    if (ssrOpCache && !excludeQueryIds.has(ssrOpCache.queryId)) {
      cachedOp = ssrOpCache;
      return ssrOpCache;
    }
    if (!placeholderOpCache) {
      try {
        const qid = await fetchPlaceholderQueryId();
        if (qid) {
          placeholderOpCache = {
            queryId: qid,
            template: { ...FALLBACK_VARIABLES },
            source: "placeholder"
          };
        }
      } catch {
      }
    }
    if (placeholderOpCache && !excludeQueryIds.has(placeholderOpCache.queryId)) {
      cachedOp = placeholderOpCache;
      return placeholderOpCache;
    }
    if (!excludeQueryIds.has(FALLBACK_QUERY_ID)) {
      const rec = {
        queryId: FALLBACK_QUERY_ID,
        template: { ...FALLBACK_VARIABLES },
        source: "fallback"
      };
      cachedOp = rec;
      return rec;
    }
    return null;
  }
  function userAvatarUrl(userResult) {
    if (!userResult) return "";
    const pick = (v) => {
      if (typeof v === "string" && v.startsWith("http")) return v;
      return null;
    };
    const avatar = userResult.avatar;
    if (typeof avatar === "string") {
      const u = pick(avatar);
      if (u) return u;
    } else if (avatar && typeof avatar === "object") {
      const a = avatar;
      for (const key of [
        "image_url",
        "profile_image_url_https",
        "profile_image_url",
        "url"
      ]) {
        const u = pick(a[key]);
        if (u) return u;
      }
    }
    const legacy = userResult.legacy || {};
    const fromLegacy = pick(legacy.profile_image_url_https);
    if (fromLegacy) return fromLegacy;
    const direct = pick(userResult.profile_image_url_https);
    if (direct) return direct;
    return "";
  }
  function decodeHtmlEntities(value) {
    if (!value.includes("&")) return value;
    const named = {
      amp: "&",
      lt: "<",
      gt: ">",
      quot: '"',
      apos: "'"
    };
    return value.replace(
      /&(#\d+|#[xX][0-9a-fA-F]+|amp|lt|gt|quot|apos);/g,
      (whole, body2) => {
        if (body2[0] === "#") {
          const code = body2[1] === "x" || body2[1] === "X" ? parseInt(body2.slice(2), 16) : parseInt(body2.slice(1), 10);
          return Number.isFinite(code) && code > 0 && code <= 1114111 ? String.fromCodePoint(code) : whole;
        }
        return named[body2] ?? whole;
      }
    );
  }
  function parseTweetResult(result) {
    if (!result || typeof result !== "object") return null;
    const r = result;
    const tw = r.tweet || r;
    if (tw.__typename === "TweetTombstone") return null;
    const restId = tw.rest_id;
    if (!restId) return null;
    const legacy = tw.legacy || {};
    const details = tw.details || {};
    const counts = tw.counts || {};
    const userResult = tw.core?.user_results?.result;
    const userCore = userResult?.core || {};
    const userLegacy = userResult?.legacy || {};
    const noteText = tw.note_tweet?.note_tweet_results?.result?.text;
    const replyTo = tw.reply_to_results;
    const avatar = userAvatarUrl(userResult);
    const grok = asRec(tw.grok_translated_post_with_availability);
    const grokData = grok && grok.is_available !== false ? asRec(grok.data) : null;
    const rawTranslation = grokData ? asStr(grokData.translation) : null;
    const translatedText = rawTranslation ? decodeHtmlEntities(rawTranslation) : null;
    const sourceLanguage = grokData ? asStr(grokData.source_language)?.trim() || null : null;
    const destinationLanguage = grokData ? asStr(grokData.destination_language)?.trim() || null : null;
    const text = decodeHtmlEntities(
      noteText || details.full_text || legacy.full_text || ""
    );
    const hasTranslation = !!translatedText && translatedText !== text && !(sourceLanguage && destinationLanguage && sourceLanguage.toLowerCase() === destinationLanguage.toLowerCase());
    return {
      id: restId,
      author: userCore.screen_name || userLegacy.screen_name || "",
      authorName: decodeHtmlEntities(
        userCore.name || userLegacy.name || ""
      ),
      avatarUrl: avatar,
      text,
      ...hasTranslation ? {
        translatedText,
        ...sourceLanguage ? { sourceLanguage } : {}
      } : {},
      createdAtMs: details.created_at_ms ?? (typeof legacy.created_at === "string" ? Date.parse(legacy.created_at) : null),
      likes: counts.favorite_count ?? legacy.favorite_count,
      retweets: counts.retweet_count ?? legacy.retweet_count,
      replies: counts.reply_count ?? legacy.reply_count,
      inReplyTo: replyTo?.rest_id || legacy.in_reply_to_status_id_str || null,
      depth: 0
    };
  }
  function normalizeStatusPermalink(value, focalTweetId) {
    if (typeof value !== "string") return null;
    const match = value.match(
      /(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]+)\/status\/(\d+)(?:[/?#]|$)/
    );
    if (!match || match[2] === focalTweetId) return null;
    return `https://x.com/${match[1]}/status/${match[2]}`;
  }
  function permalinkFromTweetResult(result, focalTweetId) {
    if (!result || typeof result !== "object") return null;
    const record = result;
    const tw = record.tweet || record;
    const restId = tw.rest_id;
    if (typeof restId !== "string" || !/^\d+$/.test(restId) || restId === focalTweetId) {
      return null;
    }
    const userResult = tw.core?.user_results?.result;
    const userCore = userResult?.core || {};
    const userLegacy = userResult?.legacy || {};
    const author = userCore.screen_name || userLegacy.screen_name;
    if (typeof author === "string" && /^[A-Za-z0-9_]+$/.test(author)) {
      return `https://x.com/${author}/status/${restId}`;
    }
    return `https://x.com/i/status/${restId}`;
  }
  function quotedPermalinkFromFocal(focal, focalTweetId) {
    const legacy = focal.legacy || {};
    const legacyPermalink = legacy.quoted_status_permalink;
    for (const value of [legacyPermalink?.expanded, legacyPermalink?.url]) {
      const url = normalizeStatusPermalink(value, focalTweetId);
      if (url) return url;
    }
    const quotedResult = focal.quoted_status_result?.result ?? focal.quoted_status?.result ?? focal.quoted_status;
    const fromResult = permalinkFromTweetResult(quotedResult, focalTweetId);
    if (fromResult) return fromResult;
    const quotedId = legacy.quoted_status_id_str;
    if (typeof quotedId === "string" && /^\d+$/.test(quotedId) && quotedId !== focalTweetId) {
      return `https://x.com/i/status/${quotedId}`;
    }
    return null;
  }
  function extractQuotedPermalink(data, focalTweetId) {
    const stack = [data];
    const seen2 = /* @__PURE__ */ new WeakSet();
    let visited = 0;
    while (stack.length > 0 && visited < 2e4) {
      const value = stack.pop();
      if (!value || typeof value !== "object") continue;
      if (seen2.has(value)) continue;
      seen2.add(value);
      visited++;
      if (Array.isArray(value)) {
        for (let i2 = value.length - 1; i2 >= 0; i2--) stack.push(value[i2]);
        continue;
      }
      const record = value;
      const focal = record.tweet || record;
      const restId = focal.rest_id;
      const legacy = focal.legacy || {};
      if (restId === focalTweetId || legacy.id_str === focalTweetId) {
        const url = quotedPermalinkFromFocal(focal, focalTweetId);
        if (url) return url;
      }
      const values = Object.values(record);
      for (let i2 = values.length - 1; i2 >= 0; i2--) stack.push(values[i2]);
    }
    return null;
  }
  function findInstructions(data) {
    const root2 = data || {};
    const asArray = (v) => Array.isArray(v) ? v : null;
    const conv = root2.threaded_conversation_with_injections_v2;
    const convOld = root2.threaded_conversation_with_injections;
    const tweetResult = root2.tweetResult;
    const candidates = [
      conv?.instructions,
      convOld?.instructions,
      tweetResult?.result?.timeline?.instructions,
      tweetResult?.result?.timeline_response?.instructions,
      root2.timeline?.instructions,
      root2.timeline_response?.instructions
    ];
    for (const c of candidates) {
      const arr = asArray(c);
      if (arr) return arr;
    }
    const stack = [data];
    const seen2 = /* @__PURE__ */ new WeakSet();
    let visited = 0;
    while (stack.length > 0 && visited < 5e3) {
      const value = stack.pop();
      if (!value || typeof value !== "object" || seen2.has(value)) continue;
      seen2.add(value);
      visited++;
      if (Array.isArray(value)) {
        for (let i2 = value.length - 1; i2 >= 0; i2--) stack.push(value[i2]);
        continue;
      }
      const record = value;
      const arr = asArray(record.instructions);
      if (arr && arr.some(
        (inst) => inst && typeof inst === "object" && ("entries" in inst || "entry" in inst || "items" in inst)
      )) {
        return arr;
      }
      const values = Object.values(record);
      for (let i2 = values.length - 1; i2 >= 0; i2--) stack.push(values[i2]);
    }
    return null;
  }
  var asRec = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : null;
  var asStr = (v) => typeof v === "string" && v ? v : null;
  function tweetRecordOf(result) {
    const r = asRec(result);
    if (!r) return null;
    return asRec(r.tweet) || r;
  }
  function bestMp4Url(media) {
    const info = asRec(media.video_info) || asRec(media.videoInfo);
    const variants = info?.variants;
    if (!Array.isArray(variants)) return null;
    let best = null;
    for (const v of variants) {
      const vr = asRec(v);
      if (!vr || vr.content_type !== "video/mp4") continue;
      const url = asStr(vr.url);
      if (!url) continue;
      const bitrate = typeof vr.bitrate === "number" ? vr.bitrate : 0;
      if (!best || bitrate > best.bitrate) best = { url, bitrate };
    }
    return best?.url ?? null;
  }
  function focalMediaItem(raw) {
    const m = asRec(raw);
    if (!m) return null;
    const mp4 = bestMp4Url(m);
    const poster = asStr(m.media_url_https) || asStr(m.media_url) || asStr(m.poster_url);
    const rawType = (asStr(m.type) || "").toLowerCase();
    let type = null;
    if (rawType === "animated_gif" || rawType === "gif") type = "animated_gif";
    else if (rawType === "video" || mp4) type = "video";
    else if (rawType === "photo" || poster) type = "photo";
    if (!type) return null;
    const url = type === "photo" ? poster : mp4;
    if (!url && !poster) return null;
    return {
      id: asStr(m.media_key) || asStr(m.id_str) || asStr(m.id),
      type,
      url,
      posterUrl: poster,
      altText: asStr(m.ext_alt_text) || asStr(m.alt_text) || asStr(m.altText)
    };
  }
  function focalMediaFromResult(result) {
    const tw = tweetRecordOf(result);
    if (!tw) return [];
    const legacy = asRec(tw.legacy) || {};
    const details = asRec(tw.details) || {};
    const note = asRec(asRec(tw.note_tweet)?.note_tweet_results)?.result;
    const noteRec = asRec(note) || {};
    const arrays = [
      asRec(legacy.extended_entities)?.media,
      asRec(details.extended_entities)?.media,
      asRec(tw.extended_entities)?.media,
      asRec(legacy.entities)?.media,
      asRec(details.entities)?.media,
      asRec(noteRec.entity_set)?.media
    ];
    const out = [];
    const seen2 = /* @__PURE__ */ new Set();
    const push = (raw) => {
      const item = focalMediaItem(raw);
      if (!item) return;
      const key = item.id || item.posterUrl || `${item.type}:${item.url || ""}`;
      if (seen2.has(key)) return;
      seen2.add(key);
      out.push(item);
    };
    for (const arr of arrays) {
      if (Array.isArray(arr)) for (const raw of arr) push(raw);
    }
    if (out.length > 0) return out;
    const stack = [tw];
    const visited = /* @__PURE__ */ new WeakSet();
    let budget = 4e3;
    while (stack.length > 0 && budget-- > 0) {
      const value = stack.pop();
      if (!value || typeof value !== "object" || visited.has(value)) continue;
      visited.add(value);
      if (Array.isArray(value)) {
        for (let i2 = value.length - 1; i2 >= 0; i2--) stack.push(value[i2]);
        continue;
      }
      const record = value;
      if (record.video_info || record.media_url_https && record.type) {
        push(record);
        continue;
      }
      for (const [key, v] of Object.entries(record)) {
        if (key === "quoted_status_result" || key === "quoted_status") continue;
        stack.push(v);
      }
    }
    return out;
  }
  function entityIndices(raw) {
    const idx = raw.indices;
    if (Array.isArray(idx) && idx.length === 2 && typeof idx[0] === "number" && typeof idx[1] === "number" && idx[1] > idx[0]) {
      return [idx[0], idx[1]];
    }
    return null;
  }
  function focalEntitiesFromResult(result) {
    const tw = tweetRecordOf(result);
    if (!tw) return [];
    const legacy = asRec(tw.legacy) || {};
    const details = asRec(tw.details) || {};
    const note = asRec(asRec(tw.note_tweet)?.note_tweet_results)?.result;
    const noteRec = asRec(note) || {};
    const containers = [];
    for (const c of [
      asRec(noteRec.entity_set),
      asRec(legacy.entities),
      asRec(details.entities),
      asRec(tw.entities),
      asRec(asRec(noteRec.rich_text)?.entity_set)
    ]) {
      if (c) containers.push(c);
    }
    const out = [];
    const seen2 = /* @__PURE__ */ new Set();
    const push = (e) => {
      if (!e.text && !e.expandedUrl) return;
      const key = `${e.type}:${e.indices?.join("-") || ""}:${e.text}:${e.expandedUrl || ""}`;
      if (seen2.has(key)) return;
      seen2.add(key);
      out.push(e);
    };
    for (const c of containers) {
      const urls2 = Array.isArray(c.urls) ? c.urls : [];
      for (const raw of urls2) {
        const u = asRec(raw);
        if (!u) continue;
        push({
          type: "url",
          text: asStr(u.display_url) || asStr(u.url) || "",
          expandedUrl: asStr(u.expanded_url) || asStr(u.url),
          indices: entityIndices(u)
        });
      }
      const mentions = Array.isArray(c.user_mentions) ? c.user_mentions : [];
      for (const raw of mentions) {
        const m = asRec(raw);
        const name = m && asStr(m.screen_name);
        if (!m || !name) continue;
        push({
          type: "mention",
          text: name,
          expandedUrl: `https://x.com/${name}`,
          indices: entityIndices(m)
        });
      }
      const hashtags = Array.isArray(c.hashtags) ? c.hashtags : [];
      for (const raw of hashtags) {
        const h = asRec(raw);
        const text = h && asStr(h.text);
        if (!h || !text) continue;
        push({
          type: "hashtag",
          text,
          expandedUrl: `https://x.com/hashtag/${encodeURIComponent(text)}`,
          indices: entityIndices(h)
        });
      }
      const symbols = Array.isArray(c.symbols) ? c.symbols : [];
      for (const raw of symbols) {
        const sym = asRec(raw);
        const text = sym && asStr(sym.text);
        if (!sym || !text) continue;
        push({
          type: "cashtag",
          text,
          expandedUrl: `https://x.com/search?q=${encodeURIComponent("$" + text)}&src=cashtag_click`,
          indices: entityIndices(sym)
        });
      }
      const media = Array.isArray(c.media) ? c.media : [];
      for (const raw of media) {
        const m = asRec(raw);
        if (!m) continue;
        push({
          type: "media",
          text: asStr(m.display_url) || asStr(m.url) || "",
          expandedUrl: asStr(m.expanded_url) || asStr(m.url),
          indices: entityIndices(m)
        });
      }
    }
    return out;
  }
  function quotedResultOf(result) {
    const tw = tweetRecordOf(result);
    if (!tw) return null;
    const legacy = asRec(tw.legacy) || {};
    return asRec(tw.quoted_status_result)?.result ?? asRec(tw.quoted_status)?.result ?? asRec(legacy.quoted_status_result)?.result ?? asRec(legacy.quoted_status)?.result ?? tw.quoted_status ?? null;
  }
  function quotedTextOf(result) {
    const quoted = quotedResultOf(result);
    const tw = tweetRecordOf(quoted);
    if (!tw) return null;
    const legacy = asRec(tw.legacy) || {};
    const details = asRec(tw.details) || {};
    const note = asRec(asRec(tw.note_tweet)?.note_tweet_results)?.result;
    const raw = asStr(asRec(note)?.text) || asStr(details.full_text) || asStr(legacy.full_text);
    return raw ? decodeHtmlEntities(raw) : null;
  }
  function extractReplies(data, focalTweetId) {
    const instructions = findInstructions(data);
    const collected = [];
    const seenIds = /* @__PURE__ */ new Set();
    let bottomCursor = null;
    let showMoreCursor = null;
    const collect = (result, entryId) => {
      const tw = parseTweetResult(result);
      if (!tw || seenIds.has(tw.id)) return;
      seenIds.add(tw.id);
      collected.push({ tweet: tw, entryId, raw: result });
    };
    const walk = (node, entryId, depth) => {
      if (!node || typeof node !== "object" || depth > 12) return;
      if (Array.isArray(node)) {
        for (const child of node) walk(child, entryId, depth + 1);
        return;
      }
      const record = node;
      const ownEntryId = typeof record.entryId === "string" ? record.entryId : entryId;
      const ic0 = record.itemContent;
      const ct0 = record.content;
      if (
        // Related/discover/recommended injections TweetDetail mixes
        // into the conversation (entryIds like
        // tweetdetailrelatedtweets-… / relatedtweet-…): never
        // comments on the focal post, whatever their parent fields.
        /promoted|related|discover|recommend|suggest/i.test(ownEntryId) || record.promotedMetadata || record.promoted_metadata || ic0?.promotedMetadata || ic0?.promoted_metadata || ct0?.promotedMetadata || ct0?.promoted_metadata
      ) {
        return;
      }
      const content = record.content;
      const cursorType = record.cursorType || content?.cursorType || ic0?.cursorType;
      const isBottom = cursorType === "Bottom" || ownEntryId.startsWith("cursor-bottom-");
      const isShowMore = cursorType === "ShowMore" || ownEntryId.startsWith("cursor-showMore-");
      if (isBottom || isShowMore) {
        const v = record.value || content?.value || ic0?.value;
        if (v) {
          if (isBottom) bottomCursor = v;
          else showMoreCursor = v;
        }
        return;
      }
      const itemContent = record.itemContent;
      if (itemContent?.tweet_results) {
        collect(
          itemContent.tweet_results.result,
          ownEntryId
        );
        return;
      }
      if (record.tweet_results && record.entryType) {
        collect(
          record.tweet_results.result,
          ownEntryId
        );
        return;
      }
      for (const key of [
        "instructions",
        "entries",
        "entry",
        "items",
        "item",
        "content",
        "moduleItems",
        // Cursor (and only cursor) shapes nest here; a
        // tweet_results itemContent returned above, and the key
        // list never descends into tweet_results/result, so a
        // quoted post inside a result still cannot be collected.
        "itemContent"
      ]) {
        if (key in record) walk(record[key], ownEntryId, depth + 1);
      }
    };
    if (instructions) {
      for (const inst of instructions) walk(inst, "", 0);
    }
    const focalIndex = collected.findIndex((c) => c.tweet.id === focalTweetId);
    const sawFocal = focalIndex >= 0;
    let replyEntries;
    if (sawFocal) {
      replyEntries = collected.slice(focalIndex + 1).filter((c) => c.tweet.id !== focalTweetId);
    } else {
      const firstReply = collected.findIndex(
        (c) => c.tweet.inReplyTo === focalTweetId || c.entryId.startsWith("conversationthread-")
      );
      replyEntries = (firstReply > 0 ? collected.slice(firstReply) : collected).filter(
        (c) => c.tweet.id !== focalTweetId
      );
    }
    if (sawFocal) {
      const hasThreadEntries = replyEntries.some(
        (c) => c.entryId.startsWith("conversationthread-")
      );
      const keptIds = /* @__PURE__ */ new Set([focalTweetId]);
      const kept = /* @__PURE__ */ new Set();
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const c of replyEntries) {
          if (kept.has(c)) continue;
          const parent = c.tweet.inReplyTo;
          const parentlessOk = !parent && (c.entryId.startsWith("conversationthread-") || !hasThreadEntries);
          if (parentlessOk || parent && keptIds.has(parent)) {
            kept.add(c);
            keptIds.add(c.tweet.id);
            progressed = true;
          }
        }
      }
      replyEntries = replyEntries.filter((c) => kept.has(c));
    }
    const depthById = /* @__PURE__ */ new Map();
    for (const c of replyEntries) {
      const parent = c.tweet.inReplyTo;
      let depth = 0;
      if (parent && parent !== focalTweetId) {
        depth = depthById.has(parent) ? depthById.get(parent) + 1 : 1;
      }
      c.tweet.depth = Math.min(depth, 4);
      depthById.set(c.tweet.id, c.tweet.depth);
    }
    const focal = sawFocal ? collected[focalIndex] : null;
    const focalMedia = focal ? focalMediaFromResult(focal.raw) : [];
    return {
      replies: replyEntries.map((c) => c.tweet),
      nextCursor: bottomCursor ?? showMoreCursor,
      quotedPermalink: extractQuotedPermalink(data, focalTweetId),
      focalText: focal?.tweet.text || null,
      focalVideoUrl: focalMedia.find((m) => m.type !== "photo" && m.url)?.url ?? null,
      focalMedia,
      focalEntities: focal ? focalEntitiesFromResult(focal.raw) : [],
      quotedMedia: focal ? focalMediaFromResult(quotedResultOf(focal.raw)) : [],
      quotedText: focal ? quotedTextOf(focal.raw) : null,
      quotedEntities: focal ? focalEntitiesFromResult(quotedResultOf(focal.raw)) : [],
      focalTranslatedText: focal?.tweet.translatedText ?? null,
      focalSourceLanguage: focal?.tweet.sourceLanguage ?? null,
      quotedTranslatedText: focal ? parseTweetResult(quotedResultOf(focal.raw))?.translatedText ?? null : null,
      quotedSourceLanguage: focal ? parseTweetResult(quotedResultOf(focal.raw))?.sourceLanguage ?? null : null,
      focalReplyCount: typeof focal?.tweet.replies === "number" ? focal.tweet.replies : null,
      recognized: instructions !== null,
      sawFocal,
      instructionCount: instructions?.length ?? 0
    };
  }
  var TweetDetailError = class extends Error {
    constructor(message, retryable = true) {
      super(message);
      this.name = "TweetDetailError";
      this.retryable = retryable;
    }
  };
  function parseTweetDetailPayload(payload, focalTweetId, isFirstPage) {
    const root2 = payload || {};
    const errors = Array.isArray(root2.errors) ? root2.errors : [];
    const errorText = errors.map((e) => typeof e?.message === "string" ? e.message : "").filter(Boolean).join("; ");
    const data = root2.data ?? payload;
    const page = extractReplies(data, focalTweetId);
    if (!page.recognized) {
      throw new TweetDetailError(
        "TweetDetail response not recognised" + (errorText ? `: ${errorText}` : "")
      );
    }
    if (page.replies.length === 0 && errors.length > 0) {
      throw new TweetDetailError(
        `TweetDetail GraphQL error${errorText ? `: ${errorText}` : ""}`
      );
    }
    if (isFirstPage && !page.sawFocal && page.replies.length === 0) {
      throw new TweetDetailError(
        "TweetDetail first page missing focal tweet" + (errorText ? `: ${errorText}` : "")
      );
    }
    return {
      replies: page.replies,
      nextCursor: page.nextCursor,
      quotedPermalink: page.quotedPermalink,
      focalText: page.focalText,
      focalVideoUrl: page.focalVideoUrl,
      focalMedia: page.focalMedia,
      focalEntities: page.focalEntities,
      quotedMedia: page.quotedMedia,
      quotedText: page.quotedText,
      quotedEntities: page.quotedEntities,
      focalTranslatedText: page.focalTranslatedText,
      focalSourceLanguage: page.focalSourceLanguage,
      quotedTranslatedText: page.quotedTranslatedText,
      quotedSourceLanguage: page.quotedSourceLanguage,
      focalReplyCount: page.focalReplyCount
    };
  }
  async function callTweetDetail(op, tweetId, cursor) {
    const ct0 = getCt0();
    if (!ct0) throw new Error("Not logged into x.com (no ct0 cookie)");
    const variables = {
      ...op.template,
      focalTweetId: tweetId
    };
    if (cursor) variables.cursor = cursor;
    else delete variables.cursor;
    if ("tweetId" in variables) variables.tweetId = tweetId;
    const url = apiOrigin() + "/i/api/graphql/" + op.queryId + "/TweetDetail?variables=" + encodeURIComponent(JSON.stringify(variables)) + "&features=" + encodeURIComponent(JSON.stringify(FEATURES)) + "&fieldToggles=" + encodeURIComponent(JSON.stringify(FIELD_TOGGLES));
    const res = await fetchWithTimeout(url, {
      headers: {
        Authorization: "Bearer " + BEARER,
        "X-Csrf-Token": ct0,
        "X-Twitter-Auth-Type": "OAuth2Session",
        "X-Twitter-Active-User": "yes"
      },
      credentials: "include"
    });
    if (res.status === 404) {
      const post = await fetchWithTimeout(
        apiOrigin() + "/i/api/graphql/" + op.queryId + "/TweetDetail",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + BEARER,
            "X-Csrf-Token": ct0,
            "X-Twitter-Auth-Type": "OAuth2Session",
            "X-Twitter-Active-User": "yes",
            "Content-Type": "application/json"
          },
          credentials: "include",
          body: JSON.stringify({
            queryId: op.queryId,
            variables,
            features: FEATURES,
            fieldToggles: FIELD_TOGGLES
          })
        }
      );
      if (!post.ok) {
        throw new TweetDetailError(
          "HTTP " + post.status,
          post.status === 400 || post.status === 404 || post.status === 422
        );
      }
      try {
        return await post.json();
      } catch {
        throw new TweetDetailError("TweetDetail POST returned non-JSON");
      }
    }
    if (!res.ok) {
      throw new TweetDetailError(
        "HTTP " + res.status,
        res.status === 400 || res.status === 404 || res.status === 422
      );
    }
    try {
      return await res.json();
    } catch {
      throw new TweetDetailError("TweetDetail returned non-JSON");
    }
  }
  async function fetchTweetReplies(tweetId, cursor) {
    if (!cursor) {
      const cached = repliesCache.get(tweetId);
      if (cached && Date.now() - cached.at < REPLIES_CACHE_TTL_MS) return cached.page;
      if (cached) repliesCache.delete(tweetId);
      const pending2 = inflight.get(tweetId);
      if (pending2) return pending2;
      const promise = fetchTweetRepliesUncached(tweetId).finally(() => {
        inflight.delete(tweetId);
      });
      inflight.set(tweetId, promise);
      return promise;
    }
    return fetchTweetRepliesUncached(tweetId, cursor);
  }
  async function fetchTweetRepliesUncached(tweetId, cursor) {
    const triedQueryIds = /* @__PURE__ */ new Set();
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const op = await discoverTweetDetail(tweetId, triedQueryIds);
      if (!op) break;
      triedQueryIds.add(op.queryId);
      try {
        const payload = await callTweetDetail(op, tweetId, cursor);
        const page = parseTweetDetailPayload(payload, tweetId, !cursor);
        cachedOp = op;
        if (!cursor) {
          repliesCache.set(tweetId, { page, at: Date.now() });
          while (repliesCache.size > REPLIES_CACHE_MAX) {
            const oldest = repliesCache.keys().next().value;
            if (oldest === void 0) break;
            repliesCache.delete(oldest);
          }
        } else if (repliesCache.has(tweetId)) {
          const prev = repliesCache.get(tweetId).page;
          const seenIds = new Set(prev.replies.map((r) => r.id));
          const merged = {
            replies: [
              ...prev.replies,
              ...page.replies.filter((r) => !seenIds.has(r.id))
            ],
            nextCursor: page.nextCursor,
            quotedPermalink: prev.quotedPermalink ?? page.quotedPermalink,
            focalText: prev.focalText ?? page.focalText,
            focalVideoUrl: prev.focalVideoUrl ?? page.focalVideoUrl,
            focalMedia: prev.focalMedia ?? page.focalMedia,
            focalEntities: prev.focalEntities ?? page.focalEntities,
            quotedMedia: prev.quotedMedia ?? page.quotedMedia,
            quotedText: prev.quotedText ?? page.quotedText,
            quotedEntities: prev.quotedEntities ?? page.quotedEntities,
            focalReplyCount: prev.focalReplyCount ?? page.focalReplyCount,
            focalTranslatedText: prev.focalTranslatedText ?? page.focalTranslatedText,
            focalSourceLanguage: prev.focalSourceLanguage ?? page.focalSourceLanguage,
            quotedTranslatedText: prev.quotedTranslatedText ?? page.quotedTranslatedText,
            quotedSourceLanguage: prev.quotedSourceLanguage ?? page.quotedSourceLanguage
          };
          repliesCache.set(tweetId, { page: merged, at: Date.now() });
        }
        return page;
      } catch (err2) {
        lastError = err2;
        if (cachedOp?.queryId === op.queryId) cachedOp = null;
        const retryable = err2 instanceof TweetDetailError ? err2.retryable : true;
        if (!retryable) break;
      }
    }
    throw lastError instanceof Error ? lastError : new TweetDetailError("TweetDetail request failed");
  }
  function clearRepliesCache(tweetId) {
    repliesCache.delete(tweetId);
  }

  // src/ui/tweetPopup.ts
  var tpOverlay = null;
  var tpModal = null;
  var tpBody = null;
  var tpTitle = null;
  var tpOpenBtn = null;
  var openGen = 0;
  var currentCtx = null;
  var pendingTimer = null;
  var forwardingClick = false;
  function isCurrent(ctx) {
    return ctx.gen === openGen && currentCtx === ctx;
  }
  function postIdentity(article) {
    const isLocal = scopeChecker(article);
    const local = (selector) => Array.from(article.querySelectorAll(selector)).find(
      (el) => isLocal(el)
    ) ?? null;
    const authorLink = Array.from(
      article.querySelectorAll('a[href^="/"]')
    ).find((a) => {
      if (!isLocal(a)) return false;
      const path = a.getAttribute("href") || "";
      return /^\/[A-Za-z0-9_]+\/?$/.test(path) && path !== "/home";
    });
    const handle = authorLink?.getAttribute("href")?.replace(/\//g, "") || handleOf2(article);
    const timeEl = local("time");
    const datetime = timeEl?.getAttribute("datetime") || "";
    const text = (local(POST_TEXT_SELECTOR)?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const media = Array.from(
      article.querySelectorAll(
        'img[src*="pbs.twimg.com/media/"], video'
      )
    ).filter((el) => isLocal(el)).slice(0, 2).map(
      (el) => el.tagName === "VIDEO" ? el.getAttribute("poster") || "" : el.src || ""
    ).filter(Boolean).join("|");
    return {
      id: tweetIdOf(article),
      handle: handle.replace(/^@/, ""),
      time: datetime || (timeEl?.textContent || "").trim(),
      timePrecise: !!datetime,
      text,
      media
    };
  }
  function identityMatches(captured, article) {
    if (!article.isConnected) return false;
    const now = postIdentity(article);
    if (captured.id) return now.id === captured.id;
    if (captured.handle && now.handle && captured.handle !== now.handle) {
      return false;
    }
    if (captured.time && now.time && captured.time !== now.time) return false;
    const prefix = (s) => s.slice(0, 40);
    const textMatch = !!(captured.text && now.text && (now.text.startsWith(prefix(captured.text)) || captured.text.startsWith(prefix(now.text))));
    const mediaMatch = !!(captured.media && now.media && captured.media === now.media);
    const handleTimeMatch = !!(captured.handle && captured.timePrecise && captured.handle === now.handle && captured.time === now.time);
    if (!textMatch && !mediaMatch && !handleTimeMatch) return false;
    const sameHandle = !!(captured.handle && captured.handle === now.handle);
    if (captured.text && now.text && !textMatch && !handleTimeMatch && !(mediaMatch && sameHandle)) {
      return false;
    }
    if (captured.media && now.media && !mediaMatch && !textMatch && !handleTimeMatch) {
      return false;
    }
    return true;
  }
  function stillSamePost(article, identity) {
    return identityMatches(identity, article);
  }
  function clearPendingTimer() {
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  }
  var pendingArticle = null;
  var pendingIdentity = null;
  function cancelPendingOpen() {
    clearPendingTimer();
    pendingArticle = null;
    pendingIdentity = null;
  }
  function safeHttpUrl(url) {
    if (!url) return null;
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
  }
  function canonicalStatusUrl(id, handle) {
    if (!id) return "https://x.com/home";
    const clean = (handle || "").replace(/^@/, "");
    return /^[A-Za-z0-9_]+$/.test(clean) && clean !== "i" ? `https://x.com/${clean}/status/${id}` : `https://x.com/i/status/${id}`;
  }
  function statusIdentityOf(article) {
    const id = tweetIdOf(article);
    if (id) return { id, url: canonicalStatusUrl(id, handleOf2(article)) };
    const quoted = quotedRegionsOf(article);
    const head = article.querySelector(":scope > article")?.firstElementChild || article.firstElementChild;
    const ownHandle = (head?.querySelector('a[href^="/"]')?.getAttribute("href")?.match(/^\/([A-Za-z0-9_]{1,15})\/?(?:[?#].*)?$/)?.[1] || handleOf2(article) || "").toLowerCase();
    let best = null;
    for (const link of article.querySelectorAll(
      'a[href*="/status/"]'
    )) {
      const inQuoted = quoted.some((region) => region.contains(link));
      const href = link.getAttribute("href") || link.href;
      const match = href.match(
        /\/([A-Za-z0-9_]+)\/status\/(\d+)(\/(?:photo|video)\/\d+)?(?:[/?#]|$)/
      );
      if (!match || /\/analytics(?:\/|$|[?#])/.test(href)) continue;
      if (inQuoted && match[1].toLowerCase() !== ownHandle) continue;
      let score = inQuoted ? -1 : 0;
      if (link.querySelector("time")) score += 2;
      if (!match[3]) score += 1;
      else score -= 3;
      if (!link.querySelector("time") && link.closest(POST_TEXT_SELECTOR)) {
        score -= 10;
      }
      if (!best || score > best.score) {
        best = { id: match[2], handle: match[1], score };
      }
    }
    if (best) {
      return { id: best.id, url: canonicalStatusUrl(best.id, best.handle) };
    }
    return { id: "", url: canonicalStatusUrl("", handleOf2(article)) };
  }
  function canonicalStatusUrlOf(article) {
    return statusIdentityOf(article).url;
  }
  var savedScrollLock = null;
  function lockBackgroundScroll() {
    if (savedScrollLock || !document.body) return;
    const html = document.documentElement;
    const body2 = document.body;
    savedScrollLock = {
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverscroll: body2.style.overscrollBehavior
    };
    html.style.overscrollBehavior = "contain";
    body2.style.overscrollBehavior = "contain";
  }
  function unlockBackgroundScroll() {
    if (!savedScrollLock || !document.body) {
      savedScrollLock = null;
      return;
    }
    const html = document.documentElement;
    const body2 = document.body;
    html.style.overscrollBehavior = savedScrollLock.htmlOverscroll;
    body2.style.overscrollBehavior = savedScrollLock.bodyOverscroll;
    savedScrollLock = null;
  }
  function isTypingInPopup(target) {
    if (!(target instanceof Element)) return false;
    const surface = target.closest('.omx-tp-modal, #omx-root, [role="dialog"]');
    if (!surface) return false;
    const el = target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="searchbox"]'
    );
    return !!el && surface.contains(el);
  }
  function isAbovePopupSurface(target) {
    if (!(target instanceof Element)) return false;
    if (tpModal?.contains(target)) return false;
    return !!target.closest('#omx-root, [role="dialog"]');
  }
  function nativeOverlayVisible(el) {
    if (el.hidden) return false;
    let ownPointerEventsNone = false;
    try {
      for (let node = el; node; node = node.parentElement) {
        const cs = getComputedStyle(node);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        const opacity = parseFloat(cs.opacity);
        if (Number.isFinite(opacity) && opacity <= 0.01) return false;
        if (node === el && cs.pointerEvents === "none") {
          ownPointerEventsNone = true;
        }
        if (node === document.body) break;
      }
    } catch {
    }
    const rectOf = (node) => {
      try {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 ? rect : null;
      } catch {
        return null;
      }
    };
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const intersectsViewport = (rect) => !(vw > 0 && vh > 0) || !(rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh);
    const ownRect = rectOf(el);
    if (!ownPointerEventsNone && ownRect && intersectsViewport(ownRect)) {
      return true;
    }
    const descendants = el.querySelectorAll("*");
    for (let i2 = 0; i2 < Math.min(descendants.length, 200); i2++) {
      const desc = descendants[i2];
      if (desc.hidden) continue;
      const rect = rectOf(desc);
      if (!rect || !intersectsViewport(rect)) continue;
      try {
        if (getComputedStyle(desc).pointerEvents === "none") continue;
        let hiddenByAncestor = false;
        for (let node = desc; node && node !== el; node = node.parentElement) {
          if (node.hidden) {
            hiddenByAncestor = true;
            break;
          }
          const cs = getComputedStyle(node);
          if (cs.display === "none" || cs.visibility === "hidden") {
            hiddenByAncestor = true;
            break;
          }
          const opacity = parseFloat(cs.opacity);
          if (Number.isFinite(opacity) && opacity <= 0.01) {
            hiddenByAncestor = true;
            break;
          }
        }
        if (!hiddenByAncestor) return true;
      } catch {
        return true;
      }
    }
    return false;
  }
  function nativeOverlayOpen() {
    const candidates = document.querySelectorAll(
      '[role="menu"], [role="dialog"], [role="listbox"], [data-testid="Dropdown"], [data-testid="mask"]'
    );
    for (const el of candidates) {
      if (el.closest(
        ".omx-tweet-popup, #omx-root, .omx-lightbox, .omx-inline-menu"
      )) {
        continue;
      }
      if (el.closest(ARTICLE_SELECTOR)) continue;
      if (nativeOverlayVisible(el)) return true;
    }
    return false;
  }
  function isNativeKeyTarget(target) {
    if (!(target instanceof Element)) return false;
    if (!tpModal?.contains(target) && !isAbovePopupSurface(target)) return false;
    return !!target.closest(
      'button, a[href], video, input, textarea, select, [contenteditable="true"], [role="button"], [role="link"], [role="radio"], [role="slider"], [role="spinbutton"], [role="tab"], [role="menuitem"], [role="option"]'
    );
  }
  var POPUP_SCROLL_KEYS = /* @__PURE__ */ new Set([
    "ArrowDown",
    "ArrowUp",
    "ArrowLeft",
    "ArrowRight",
    "PageDown",
    "PageUp",
    "Home",
    "End",
    " "
  ]);
  function controllablePopupVideos() {
    if (!tpBody) return [];
    const clone = currentCtx?.clone && tpBody.contains(currentCtx.clone) ? currentCtx.clone : tpBody.querySelector(ARTICLE_SELECTOR);
    if (!clone) return [];
    const isFocal = scopeChecker(clone);
    const rectOf = (node) => {
      try {
        return node.getBoundingClientRect();
      } catch {
        return null;
      }
    };
    const bodyRect = rectOf(tpBody);
    const bodySized = !!bodyRect && bodyRect.width > 0 && bodyRect.height > 0;
    const definite = [];
    const unknown = [];
    for (const video of clone.querySelectorAll("video")) {
      if (!isFocal(video)) continue;
      const source = video.currentSrc || video.src || video.querySelector("source[src]")?.getAttribute("src") || "";
      if (!source.trim() || source.startsWith("blob:")) continue;
      let styleHidden = false;
      for (let node = video; node; node = node.parentElement) {
        if (node.hidden) {
          styleHidden = true;
          break;
        }
        try {
          const cs = getComputedStyle(node);
          if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") {
            styleHidden = true;
            break;
          }
          const opacity = parseFloat(cs.opacity);
          if (Number.isFinite(opacity) && opacity <= 0.01) {
            styleHidden = true;
            break;
          }
        } catch {
        }
        if (node === tpBody) break;
      }
      if (styleHidden) continue;
      const rect = rectOf(video);
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        if (!bodySized) unknown.push(video);
        continue;
      }
      let clip = bodySized ? {
        left: bodyRect.left,
        top: bodyRect.top,
        right: bodyRect.right,
        bottom: bodyRect.bottom
      } : {
        left: 0,
        top: 0,
        right: window.innerWidth || rect.right,
        bottom: window.innerHeight || rect.bottom
      };
      for (let node = video.parentElement; node && node !== tpBody; node = node.parentElement) {
        try {
          const cs = getComputedStyle(node);
          if (!/(hidden|clip|auto|scroll)/.test(cs.overflowX + cs.overflowY)) {
            continue;
          }
        } catch {
          continue;
        }
        const ancestorRect = rectOf(node);
        if (!ancestorRect || ancestorRect.width <= 0 || ancestorRect.height <= 0) {
          continue;
        }
        clip = {
          left: Math.max(clip.left, ancestorRect.left),
          top: Math.max(clip.top, ancestorRect.top),
          right: Math.min(clip.right, ancestorRect.right),
          bottom: Math.min(clip.bottom, ancestorRect.bottom)
        };
      }
      const area = Math.max(0, Math.min(rect.right, clip.right) - Math.max(rect.left, clip.left)) * Math.max(0, Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top));
      if (area > 0) definite.push({ video, area });
    }
    if (definite.length > 0) {
      definite.sort((a, b) => b.area - a.area);
      return definite.map((d) => d.video);
    }
    return unknown;
  }
  var popupKeydownInstalled = false;
  function installPopupKeydown() {
    if (popupKeydownInstalled) return;
    popupKeydownInstalled = true;
    const handler = (event) => {
      const popupOpen = !!tpOverlay && !tpOverlay.hidden;
      if (event.key === "Escape") {
        if (!popupOpen && pendingTimer === null) return;
        if (document.querySelector(".omx-lightbox:not([hidden])")) return;
        if (document.querySelector(".omx-inline-menu")) return;
        if (popupOpen && isAbovePopupSurface(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        closeTweetPopup();
        return;
      }
      if (!popupOpen || !tpModal) return;
      if (document.querySelector(".omx-lightbox:not([hidden])")) return;
      if (document.querySelector(".omx-inline-menu")) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^F\d{1,2}$/.test(event.key)) return;
      if (event.type !== "keydown") {
        if (isTypingInPopup(event.target)) {
          event.stopPropagation();
          event.stopImmediatePropagation();
          return;
        }
        if (event.key.length === 1 || POPUP_SCROLL_KEYS.has(event.key)) {
          const targetVideo = event.key === " " && event.target instanceof Element ? event.target.closest("video") : null;
          const videoSpace = !!targetVideo && !!tpBody?.contains(targetVideo) && controllablePopupVideos().includes(targetVideo);
          const nativeActivation = !videoSpace && (event.key === " " || event.key === "Enter") && isNativeKeyTarget(event.target);
          if (videoSpace || !nativeActivation && event.type === "keypress") {
            event.preventDefault();
          }
          event.stopPropagation();
          event.stopImmediatePropagation();
        }
        return;
      }
      if (event.key === "Tab" && isAbovePopupSurface(event.target)) {
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      if (event.key === "Tab") {
        const focusables = Array.from(
          tpModal.querySelectorAll(
            // Same typing surfaces isTypingInPopup recognises:
            // omitting input/contenteditable/textbox left them
            // unreachable by Tab and broke the trap boundary
            // when focus sat in one (audit 0.9.43 P3-1).
            'a[href], button:not([disabled]), video[controls], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="searchbox"], [tabindex]'
          )
        ).filter((el) => {
          const explicitTab = el.getAttribute("tabindex");
          if (explicitTab !== null && parseInt(explicitTab, 10) < 0) return false;
          if (el.tabIndex < 0 && !el.matches(
            '[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="searchbox"]'
          )) {
            return false;
          }
          if (el.hidden || el.closest("[hidden]")) return false;
          if (el instanceof HTMLInputElement && el.type === "hidden") {
            return false;
          }
          try {
            const cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility === "hidden") return false;
          } catch {
          }
          return true;
        });
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        const inside = active instanceof Element && tpModal.contains(active);
        if (event.shiftKey && (!inside || active === first || active === tpModal)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!event.shiftKey && (!inside || active === last)) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
        return;
      }
      if (isTypingInPopup(event.target)) {
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      const spaceOnControl = event.key === " " && event.target instanceof Element && !event.target.closest("video") && !!event.target.closest(
        'button, a[href], input, textarea, select, [contenteditable="true"], [role="button"], [role="link"], [role="radio"], [role="slider"], [role="tab"], [role="menuitem"], [role="option"]'
      );
      if ((event.key === "f" || event.key === "F" || event.key === "m" || event.key === "M" || event.key === "k" || event.key === "K" || event.key === " " && !event.shiftKey && !spaceOnControl) && !isAbovePopupSurface(event.target) && tpBody) {
        const videos = controllablePopupVideos();
        const targetVideo = event.target instanceof Element ? event.target.closest("video") : null;
        const video = targetVideo && tpBody.contains(targetVideo) ? videos.includes(targetVideo) ? targetVideo : null : videos.find((v) => !v.paused && !v.ended) || videos[0];
        if (video) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          if (event.key === "m" || event.key === "M") {
            video.muted = !video.muted;
            if (!video.muted && video.volume === 0) video.volume = 1;
          } else if (event.key === "k" || event.key === "K" || event.key === " ") {
            if (video.paused || video.ended) playCloneVideo(video);
            else video.pause();
          } else if (document.fullscreenElement) {
            try {
              const exited = document.exitFullscreen();
              exited?.catch?.(() => {
              });
            } catch {
            }
          } else {
            try {
              const entered = video.requestFullscreen?.();
              if (entered && typeof entered.catch === "function") {
                entered.catch(() => {
                });
              } else if (!video.requestFullscreen) {
                const webkit = video.webkitEnterFullscreen;
                webkit?.call(video);
              }
            } catch {
            }
          }
          return;
        }
      }
      if (isNativeKeyTarget(event.target) && (POPUP_SCROLL_KEYS.has(event.key) || event.key === "Enter")) {
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      if (POPUP_SCROLL_KEYS.has(event.key) && tpBody) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const page = Math.max(120, tpBody.clientHeight * 0.9);
        if (event.key === "ArrowDown") tpBody.scrollTop += 48;
        else if (event.key === "ArrowUp") tpBody.scrollTop -= 48;
        else if (event.key === "PageDown" || event.key === " " && !event.shiftKey) {
          tpBody.scrollTop += page;
        } else if (event.key === "PageUp" || event.key === " " && event.shiftKey) {
          tpBody.scrollTop -= page;
        } else if (event.key === "Home") tpBody.scrollTop = 0;
        else if (event.key === "End") tpBody.scrollTop = tpBody.scrollHeight;
        else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          const dir = event.key === "ArrowRight" ? 1 : -1;
          let node = event.target instanceof Element ? event.target : null;
          let scrolled = false;
          while (node && node !== tpBody) {
            const el = node;
            if (el.scrollWidth > el.clientWidth + 4) {
              el.scrollLeft += dir * Math.max(120, el.clientWidth * 0.8);
              scrolled = true;
              break;
            }
            node = node.parentElement;
          }
          if (!scrolled) tpBody.scrollLeft += dir * 120;
        }
        return;
      }
      if (event.key.length === 1) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      if (!isNativeKeyTarget(event.target)) {
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };
    document.addEventListener("keydown", handler, true);
    document.addEventListener("keyup", handler, true);
    document.addEventListener("keypress", handler, true);
  }
  function ensureTweetPopup() {
    if (tpOverlay) return;
    tpOverlay = document.createElement("div");
    tpOverlay.className = "omx-tweet-popup";
    tpOverlay.hidden = true;
    tpOverlay.style.overscrollBehavior = "contain";
    tpModal = document.createElement("div");
    tpModal.className = "omx-tp-modal";
    tpModal.setAttribute("role", "dialog");
    tpModal.setAttribute("aria-modal", "true");
    tpModal.setAttribute("aria-labelledby", "omx-tp-title");
    tpModal.tabIndex = -1;
    const head = document.createElement("div");
    head.className = "omx-tp-head";
    tpTitle = document.createElement("div");
    tpTitle.className = "omx-tp-title";
    tpTitle.id = "omx-tp-title";
    const closeBtn2 = document.createElement("button");
    closeBtn2.type = "button";
    closeBtn2.className = "omx-tp-close";
    closeBtn2.textContent = "×";
    closeBtn2.setAttribute("aria-label", t("settings.popup.close"));
    closeBtn2.addEventListener("click", () => closeTweetPopup());
    head.append(tpTitle, closeBtn2);
    tpBody = document.createElement("div");
    tpBody.className = "omx-tp-body";
    tpBody.style.overscrollBehavior = "contain";
    const foot = document.createElement("div");
    foot.className = "omx-tp-foot";
    tpOpenBtn = document.createElement("a");
    tpOpenBtn.className = "omx-tp-open";
    tpOpenBtn.textContent = t("settings.popup.openOriginal");
    tpOpenBtn.target = "_blank";
    tpOpenBtn.rel = "noopener";
    const closeBtn22 = document.createElement("button");
    closeBtn22.type = "button";
    closeBtn22.className = "omx-tp-open";
    closeBtn22.dataset.variant = "ghost";
    closeBtn22.textContent = t("settings.popup.close");
    closeBtn22.addEventListener("click", () => closeTweetPopup());
    foot.append(tpOpenBtn, closeBtn22);
    tpModal.append(head, tpBody, foot);
    tpOverlay.appendChild(tpModal);
    tpOverlay.addEventListener("click", (event) => {
      if (event.target === tpOverlay) closeTweetPopup();
    });
    const canScrollBody = (deltaY) => {
      if (!tpBody) return false;
      if (deltaY < 0) return tpBody.scrollTop > 0;
      if (deltaY > 0) {
        return tpBody.scrollTop + tpBody.clientHeight < tpBody.scrollHeight - 1;
      }
      return false;
    };
    tpOverlay.addEventListener(
      "wheel",
      (event) => {
        event.stopPropagation();
        const target = event.target;
        const inBody = target instanceof Element && !!tpBody?.contains(target);
        if (!inBody) {
          event.preventDefault();
          return;
        }
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && event.deltaX !== 0) {
          let node = target;
          while (node && node !== tpBody) {
            const el = node;
            if (el.scrollWidth > el.clientWidth + 4) {
              const canMove = event.deltaX < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
              if (canMove) return;
              break;
            }
            node = node.parentElement;
          }
          event.preventDefault();
          return;
        }
        if (!canScrollBody(event.deltaY)) event.preventDefault();
      },
      { capture: true, passive: false }
    );
    let touchStartY = null;
    tpOverlay.addEventListener(
      "touchstart",
      (event) => {
        touchStartY = event.touches[0]?.clientY ?? null;
      },
      { capture: true, passive: true }
    );
    tpOverlay.addEventListener(
      "touchmove",
      (event) => {
        event.stopPropagation();
        const target = event.target;
        const inBody = target instanceof Element && !!tpBody?.contains(target);
        if (!inBody || touchStartY === null) {
          event.preventDefault();
          return;
        }
        const y = event.touches[0]?.clientY;
        if (typeof y !== "number") return;
        if (!canScrollBody(touchStartY - y)) event.preventDefault();
      },
      { capture: true, passive: false }
    );
    let overlayPointerDown = null;
    tpOverlay.addEventListener(
      "pointerdown",
      (event) => {
        overlayPointerDown = { x: event.clientX, y: event.clientY };
      },
      true
    );
    let carouselPointerBtn = null;
    let carouselPointerUntil = 0;
    tpOverlay.addEventListener(
      "pointerup",
      (event) => {
        if (event.button !== 0) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        const arrowBtn = target.closest('button, [role="button"]');
        const root2 = arrowBtn?.closest(ARTICLE_SELECTOR) ?? target.closest(ARTICLE_SELECTOR);
        const arrow = root2 && arrowBtn ? carouselArrowsOf(root2).find((a) => a.el === arrowBtn) : void 0;
        if (root2 && arrow && arrowBtn) {
          if (scrollCarousel(mediaScopeOf(root2, arrowBtn), arrow.dir)) {
            event.preventDefault();
            event.stopPropagation();
            carouselPointerBtn = arrowBtn;
            carouselPointerUntil = Date.now() + 700;
            return;
          }
        }
        if (!root2) return;
        const travelled = overlayPointerDown !== null && Math.hypot(
          event.clientX - overlayPointerDown.x,
          event.clientY - overlayPointerDown.y
        ) > 8;
        if (travelled) return;
        const dot = carouselDotAt(root2, event.clientX, event.clientY);
        if (!dot) return;
        if (scrollCarouselTo(mediaScopeOf(root2, dot.el), dot.index)) {
          event.preventDefault();
          event.stopPropagation();
          carouselPointerBtn = dot.el;
          carouselPointerUntil = Date.now() + 700;
        }
      },
      true
    );
    tpOverlay.addEventListener(
      "click",
      (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".omx-tp-comment-translate-toggle")) return;
        if (target.closest(
          '[data-omx-more], .omx-inline-btn, [data-testid="caret"], .omx-tp-own-translate'
        )) {
          return;
        }
        const inNavigableCard = !!target.closest(
          "[data-omx-quote-url], [data-omx-article-url], .omx-tp-comment"
        );
        if (inNavigableCard) {
          const travelled = overlayPointerDown !== null && Math.hypot(
            event.clientX - overlayPointerDown.x,
            event.clientY - overlayPointerDown.y
          ) > 8;
          let selecting = false;
          try {
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().trim()) {
              selecting = !!(sel.anchorNode !== null && tpOverlay?.contains(sel.anchorNode) || sel.focusNode !== null && tpOverlay?.contains(sel.focusNode));
              if (selecting && sel.rangeCount > 0) {
                try {
                  selecting = sel.getRangeAt(0).intersectsNode(target);
                } catch {
                }
              }
            }
          } catch {
          }
          if (travelled || selecting) {
            overlayPointerDown = null;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        overlayPointerDown = null;
        if (carouselPointerBtn && Date.now() < carouselPointerUntil && (target === carouselPointerBtn || carouselPointerBtn.contains(target))) {
          carouselPointerBtn = null;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (target.closest("[data-omx-dead]")) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const arrowBtn = target.closest('button, [role="button"]');
        if (arrowBtn) {
          const root2 = arrowBtn.closest(ARTICLE_SELECTOR);
          const arrow = root2 ? carouselArrowsOf(root2).find((a) => a.el === arrowBtn) : void 0;
          if (root2 && arrow && scrollCarousel(mediaScopeOf(root2, arrowBtn), arrow.dir)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        {
          const root2 = target.closest(ARTICLE_SELECTOR);
          const dot = root2 ? carouselDotAt(root2, event.clientX, event.clientY) : null;
          if (root2 && dot) {
            if (carouselPointerBtn === dot.el && Date.now() < carouselPointerUntil) {
              carouselPointerBtn = null;
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            if (scrollCarouselTo(mediaScopeOf(root2, dot.el), dot.index)) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
          }
        }
        const anchor = target.closest("a[href]");
        if (anchor) {
          if (!safeHttpUrl(anchor.href)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          event.stopPropagation();
          try {
            const host = new URL(anchor.href, location.href).hostname;
            if (/(^|\.)(x|twitter)\.com$/.test(host) && anchor.target !== "_blank") {
              anchor.target = "_blank";
              anchor.rel = "noopener";
            }
          } catch {
          }
          return;
        }
        const articleCard = target.closest("[data-omx-article-url]");
        const card = articleCard || target.closest("[data-omx-quote-url]");
        if (!card) return;
        if (target.closest('button, video, img, [role="group"], [data-omx-wired]')) return;
        const pending2 = card.hasAttribute("data-omx-quote-pending") || card.hasAttribute("data-omx-article-pending");
        const url = pending2 && currentCtx?.quotedPermalink ? currentCtx.quotedPermalink : articleCard ? card.dataset.omxArticleUrl : card.dataset.omxQuoteUrl;
        const safeUrl = safeHttpUrl(url);
        if (!safeUrl) return;
        event.preventDefault();
        event.stopPropagation();
        const link = document.createElement("a");
        link.href = safeUrl;
        link.target = "_blank";
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();
      },
      true
    );
    document.body.appendChild(tpOverlay);
  }
  function openTweetPopup(article) {
    const settings = getSettings();
    if (!settings.enabled || !settings.popup?.enabled) return;
    ensureTweetPopup();
    if (!tpOverlay || !tpBody || !tpTitle || !tpOpenBtn) return;
    clearPendingTimer();
    const { id, url: statusUrl } = statusIdentityOf(article);
    const ctx = {
      gen: ++openGen,
      article,
      id,
      identity: postIdentity(article),
      statusUrl,
      clone: null,
      focalText: null,
      focalVideoUrl: null,
      focalMedia: [],
      focalEntities: [],
      quotedMedia: [],
      quotedText: null,
      quotedEntities: [],
      quotedPermalink: null,
      focalTranslatedText: null,
      focalSourceLanguage: null,
      quotedTranslatedText: null,
      quotedSourceLanguage: null,
      focalShowingTranslated: false,
      quotedShowingTranslated: false,
      restoreFocus: document.activeElement instanceof Element ? document.activeElement : null,
      recloneWatch: 0
    };
    currentCtx = ctx;
    tpTitle.textContent = t("settings.popup.title");
    tpOpenBtn.href = statusUrl;
    try {
      const cs = getComputedStyle(document.body);
      const m = (detectXTheme()?.cssBackground || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m && tpModal) {
        const glass = typeof CSS !== "undefined" && CSS.supports && CSS.supports("backdrop-filter", "blur(10px)");
        const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
        const alpha = glass ? lum > 0.4 ? 0.99 : 0.97 : 1;
        tpModal.style.backgroundColor = `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})`;
        tpModal.style.setProperty("--omx-tp-bg", `rgb(${m[1]}, ${m[2]}, ${m[3]})`);
        tpModal.style.color = cs.color || "";
      }
    } catch {
    }
    tpBody.replaceChildren();
    const show2 = () => {
      pendingTimer = null;
      if (!tpBody || !tpOverlay || !isCurrent(ctx)) return;
      if (!stillSamePost(article, ctx.identity)) return;
      if (nativeOverlayOpen()) return;
      const clone = cloneArticleIntoPopup(ctx, tpBody);
      ctx.clone = clone;
      attachComments(ctx, tpBody);
      tpOverlay.hidden = false;
      lockBackgroundScroll();
      tpBody.scrollTop = 0;
      tpModal?.focus({ preventScroll: true });
    };
    if (getSettings().popup.autoExpandShowMore && expandShowMore(article)) {
      pendingTimer = window.setTimeout(show2, 120);
    } else {
      show2();
    }
  }
  function attachComments(ctx, body2) {
    const id = ctx.id;
    const statusUrl = ctx.statusUrl;
    const comments = document.createElement("div");
    comments.className = "omx-tp-comments";
    const title = document.createElement("div");
    title.className = "omx-tp-comments-title";
    title.textContent = t("settings.popup.comments");
    comments.appendChild(title);
    const list = document.createElement("div");
    list.className = "omx-tp-comments-list";
    comments.appendChild(list);
    const note = document.createElement("div");
    note.className = "omx-tp-comments-note";
    comments.appendChild(note);
    body2.appendChild(comments);
    const showError = (retry) => {
      note.textContent = t("settings.popup.commentsError");
      if (!note.isConnected) comments.appendChild(note);
      comments.querySelector(".omx-tp-comments-retry")?.remove();
      comments.querySelector(".omx-tp-comments-open")?.remove();
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "omx-tp-comments-more omx-tp-comments-retry";
      retryBtn.textContent = t("settings.popup.commentsRetry");
      retryBtn.hidden = !retry;
      retryBtn.addEventListener("click", () => {
        retryBtn.remove();
        comments.querySelector(".omx-tp-comments-open")?.remove();
        retry?.();
      });
      const openLink = document.createElement("a");
      openLink.className = "omx-tp-comments-more omx-tp-comments-open";
      openLink.href = statusUrl;
      openLink.target = "_blank";
      openLink.rel = "noopener";
      openLink.textContent = t("settings.popup.openOriginal");
      comments.append(retryBtn, openLink);
    };
    const clearError = () => {
      note.textContent = "";
      note.remove();
      comments.querySelector(".omx-tp-comments-retry")?.remove();
      comments.querySelector(".omx-tp-comments-open")?.remove();
    };
    if (!id) {
      showError(null);
      return;
    }
    let cursor = null;
    let loading = false;
    const shownIds = /* @__PURE__ */ new Set();
    const renderPage = (replies) => {
      let added = 0;
      for (const reply of replies) {
        if (shownIds.has(reply.id)) continue;
        shownIds.add(reply.id);
        list.appendChild(renderReply(reply));
        added++;
      }
      return added;
    };
    const syncLoadMore = (added, prevCursor) => {
      const done = !cursor || cursor === prevCursor || added === 0;
      if (done) loadMoreBtn.remove();
      else if (!loadMoreBtn.isConnected) comments.appendChild(loadMoreBtn);
    };
    const loadMoreBtn = document.createElement("button");
    loadMoreBtn.type = "button";
    loadMoreBtn.className = "omx-tp-comments-more";
    loadMoreBtn.textContent = t("settings.popup.commentsLoadMore");
    const loadMore = () => {
      if (loading || !cursor) return;
      loading = true;
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = t("settings.popup.commentsLoading");
      const prevCursor = cursor;
      fetchTweetReplies(id, cursor).then((page) => {
        if (!isCurrent(ctx)) return;
        loading = false;
        clearError();
        cursor = page.nextCursor;
        const added = renderPage(page.replies);
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = t("settings.popup.commentsLoadMore");
        syncLoadMore(added, prevCursor);
      }).catch(() => {
        if (!isCurrent(ctx)) return;
        loading = false;
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = t("settings.popup.commentsLoadMore");
        if (!loadMoreBtn.isConnected) comments.appendChild(loadMoreBtn);
        showError(loadMore);
      });
    };
    loadMoreBtn.addEventListener("click", loadMore);
    const loadFirst = () => {
      note.textContent = t("settings.popup.commentsLoading");
      if (!note.isConnected) comments.appendChild(note);
      fetchTweetReplies(id).then((page) => {
        if (!isCurrent(ctx)) return;
        ctx.focalText = page.focalText;
        ctx.focalVideoUrl = page.focalVideoUrl;
        ctx.focalMedia = page.focalMedia ?? [];
        ctx.focalEntities = page.focalEntities ?? [];
        ctx.quotedMedia = page.quotedMedia ?? [];
        ctx.quotedText = page.quotedText ?? null;
        ctx.quotedEntities = page.quotedEntities ?? [];
        ctx.quotedPermalink = page.quotedPermalink;
        ctx.focalTranslatedText = page.focalTranslatedText ?? null;
        ctx.focalSourceLanguage = page.focalSourceLanguage ?? null;
        ctx.quotedTranslatedText = page.quotedTranslatedText ?? null;
        ctx.quotedSourceLanguage = page.quotedSourceLanguage ?? null;
        if (ctx.clone) {
          updatePendingCardUrls(ctx.clone, page.quotedPermalink);
          applyFocalContent(ctx.clone, page.focalText, page.focalVideoUrl, ctx.focalMedia, ctx.focalEntities, ctx.quotedMedia, ctx.quotedText, ctx.quotedEntities, focalContentOpts(ctx));
        }
        clearError();
        cursor = page.nextCursor;
        if (page.replies.length === 0) {
          const empty = document.createElement("div");
          empty.className = "omx-tp-comments-note omx-tp-comments-empty";
          empty.textContent = t("settings.popup.commentsEmpty");
          comments.appendChild(empty);
          return;
        }
        const added = renderPage(page.replies);
        syncLoadMore(added, null);
      }).catch(() => {
        if (!isCurrent(ctx)) return;
        clearRepliesCache(id);
        showError(loadFirst);
      });
    };
    loadFirst();
  }
  var LANGUAGE_NAMES = {
    en: "英语",
    ja: "日语",
    ko: "韩语",
    zh: "中文",
    es: "西班牙语",
    fr: "法语",
    de: "德语",
    pt: "葡萄牙语",
    ru: "俄语",
    ar: "阿拉伯语",
    hi: "印地语",
    id: "印尼语",
    tr: "土耳其语",
    it: "意大利语",
    nl: "荷兰语",
    pl: "波兰语",
    uk: "乌克兰语",
    th: "泰语",
    vi: "越南语",
    fa: "波斯语",
    ur: "乌尔都语",
    bn: "孟加拉语",
    ta: "泰米尔语",
    te: "泰卢固语",
    mr: "马拉地语",
    he: "希伯来语",
    el: "希腊语",
    sv: "瑞典语",
    da: "丹麦语",
    fi: "芬兰语",
    no: "挪威语",
    cs: "捷克语",
    hu: "匈牙利语",
    ro: "罗马尼亚语",
    ms: "马来语",
    tl: "菲律宾语"
  };
  function languageName(code) {
    if (!code) return "";
    return LANGUAGE_NAMES[code.toLowerCase()] || code;
  }
  function renderReply(reply) {
    const link = document.createElement("a");
    link.className = "omx-tp-comment";
    if (reply.depth > 0) {
      link.dataset.depth = String(reply.depth);
      link.style.marginLeft = `${Math.min(reply.depth, 4) * 28}px`;
    }
    link.href = `https://x.com/${reply.author}/status/${reply.id}`;
    link.target = "_blank";
    link.rel = "noopener";
    const avatarUrl = safeHttpUrl(reply.avatarUrl);
    if (avatarUrl) {
      const avatar = document.createElement("img");
      avatar.className = "omx-tp-comment-avatar";
      avatar.src = avatarUrl;
      avatar.alt = "";
      avatar.loading = "lazy";
      link.appendChild(avatar);
    }
    const main = document.createElement("div");
    main.className = "omx-tp-comment-main";
    const head = document.createElement("div");
    head.className = "omx-tp-comment-head";
    const name = document.createElement("span");
    name.className = "omx-tp-comment-name";
    name.textContent = reply.authorName || reply.author;
    head.appendChild(name);
    const handle = document.createElement("span");
    handle.className = "omx-tp-comment-handle";
    handle.textContent = reply.author ? `@${reply.author}` : "";
    head.appendChild(handle);
    if (reply.createdAtMs) {
      const time = document.createElement("span");
      time.className = "omx-tp-comment-time";
      time.textContent = formatRelativeTime(reply.createdAtMs);
      head.appendChild(time);
    }
    main.appendChild(head);
    const text = document.createElement("div");
    text.className = "omx-tp-comment-text";
    const hasTranslation = Boolean(
      reply.translatedText && reply.translatedText !== reply.text
    );
    let showingTranslated = hasTranslation;
    text.textContent = showingTranslated ? reply.translatedText : reply.text;
    main.appendChild(text);
    if (hasTranslation) {
      const chrome = document.createElement("div");
      chrome.className = "omx-tp-comment-translate";
      const from = document.createElement("span");
      const sourceName = languageName(reply.sourceLanguage);
      from.textContent = sourceName ? t("settings.popup.translatedFrom", { lang: sourceName }) : t("settings.popup.showTranslation") === "Show translation" ? "Translated" : "已翻译";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "omx-tp-comment-translate-toggle";
      toggle.textContent = t("settings.popup.showOriginal");
      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        showingTranslated = !showingTranslated;
        text.textContent = showingTranslated ? reply.translatedText : reply.text;
        from.hidden = !showingTranslated;
        toggle.textContent = showingTranslated ? t("settings.popup.showOriginal") : t("settings.popup.showTranslation");
      });
      chrome.append(from, toggle);
      main.appendChild(chrome);
    }
    const counts = [
      [t("settings.popup.commentsCountReplies"), reply.replies],
      [t("settings.popup.commentsCountRetweets"), reply.retweets],
      [t("settings.popup.commentsCountLikes"), reply.likes]
    ];
    const meta = document.createElement("div");
    meta.className = "omx-tp-comment-meta";
    for (const [label, value] of counts) {
      if (typeof value !== "number") continue;
      const span = document.createElement("span");
      span.textContent = `${label} ${formatCount(value)}`;
      meta.appendChild(span);
    }
    if (meta.childElementCount > 0) main.appendChild(meta);
    link.appendChild(main);
    return link;
  }
  function formatCount(n) {
    if (n >= 1e4) return `${(n / 1e4).toFixed(1)}万`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
    return String(n);
  }
  function isMediaOnly(el) {
    if (el.querySelector(POST_TEXT_SELECTOR) || el.querySelector(".x-engagement-button") || el.querySelector('a[href*="/status/"] time') || el.querySelector('[role="radio"]')) {
      return false;
    }
    return !hasContentTextOutsidePlayer(el);
  }
  function hasOtherMedia(el, branch) {
    for (const m of el.querySelectorAll("video, img")) {
      if (branch.contains(m)) continue;
      if (m.tagName === "VIDEO") return true;
      if (m.classList?.contains("omx-video-poster")) continue;
      if (/pbs\.twimg\.com\/(media|card_img)\//.test(m.src || "")) {
        return true;
      }
    }
    return false;
  }
  function videoOverlayBranch(video, clone) {
    const frame = video.closest(".omx-media-frame, .omx-media-shell");
    const start2 = frame && frame !== clone && clone.contains(frame) && isMediaOnly(frame) ? frame : video.parentElement;
    if (!start2 || start2 === clone || !clone.contains(start2) || !isMediaOnly(start2)) {
      return null;
    }
    let branch = start2;
    while (branch.parentElement && branch.parentElement !== clone) {
      const parent = branch.parentElement;
      if (!isMediaOnly(parent) || hasOtherMedia(parent, branch)) break;
      branch = parent;
    }
    return branch;
  }
  function mediaKeyFromUrl(url) {
    if (!url) return null;
    const m = url.match(
      /(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb|media|card_img)\/([^/?#]+)/
    );
    if (m) return m[1].replace(/\.[a-z0-9]+$/i, "");
    const v = url.match(/\/video\/([^/?#]+)/);
    return v ? v[1] : null;
  }
  function isGifVideo(video) {
    if (video.dataset.omxMediaKind === "animated_gif") return true;
    const poster = video.getAttribute("poster") || video.poster || "";
    if (/tweet_video_thumb\//.test(poster)) return true;
    const label = `${video.getAttribute("aria-label") || ""} ${video.title || ""}`;
    if (/\bGIF\b/i.test(label)) return true;
    return video.loop && video.muted && video.hasAttribute("autoplay");
  }
  function playCloneVideo(video) {
    try {
      const played = video.play();
      if (played && typeof played.catch === "function") {
        played.catch(() => {
        });
      }
    } catch {
    }
  }
  function applyVideoKind(video, kind) {
    video.dataset.omxMediaKind = kind;
    if (kind === "animated_gif") {
      video.loop = true;
      video.muted = true;
      video.setAttribute("muted", "");
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.autoplay = true;
      video.setAttribute("autoplay", "");
      video.controls = false;
      video.preload = "auto";
      if (video.src) playCloneVideo(video);
    } else {
      video.removeAttribute("autoplay");
      video.autoplay = false;
      video.controls = true;
      video.preload = "metadata";
    }
  }
  function tagCloneMediaSize(clone, media, naturalW, naturalH) {
    if (!(naturalW > 0)) return;
    const ratio = naturalH > 0 && naturalW / naturalH >= 0.1 && naturalW / naturalH <= 10 ? naturalW / naturalH : null;
    let node = media;
    while (node && node !== clone) {
      const prev = parseFloat(node.style.getPropertyValue("--omx-natural-w")) || 0;
      if (naturalW > prev) node.style.setProperty("--omx-natural-w", `${naturalW}px`);
      if (node.classList.contains("omx-media-frame") || node.classList.contains("omx-media-shell")) {
        if (node.classList.contains("omx-multi-photo")) {
          if (!node.style.getPropertyValue("--omx-frame-ratio-num")) {
            const containerRatio = cloneContainerRatio(node);
            if (containerRatio) {
              node.style.setProperty(
                "--omx-frame-ratio-num",
                String(Math.round(containerRatio * 1e6) / 1e6)
              );
              node.classList.add("omx-ratio-frame");
            }
          }
        } else if (ratio) {
          node.style.setProperty(
            "--omx-frame-ratio-num",
            String(Math.round(ratio * 1e6) / 1e6)
          );
          node.classList.add("omx-ratio-frame");
        }
      }
      node = node.parentElement;
    }
  }
  function cloneContainerRatio(frame) {
    const sane = (r) => Number.isFinite(r) && r >= 0.1 && r <= 10 ? r : null;
    const iw = parseFloat(frame.style.width);
    const ih = parseFloat(frame.style.height);
    if (frame.style.width.endsWith("px") && frame.style.height.endsWith("px") && iw > 0 && ih > 0) {
      const ratio = sane(iw / ih);
      if (ratio) return ratio;
    }
    for (const el of [frame, ...Array.from(frame.children)]) {
      const pct = parseFloat(el.style?.paddingBottom || "");
      if ((el.style?.paddingBottom || "").endsWith("%") && pct > 0) {
        const ratio = sane(100 / pct);
        if (ratio) return ratio;
      }
    }
    const media = Array.from(
      frame.querySelectorAll('video, img[src*="pbs.twimg.com/media/"]')
    );
    for (const spacer of frame.querySelectorAll(
      'div[style*="padding-bottom"]'
    )) {
      const pct = parseFloat(spacer.style.paddingBottom || "");
      const parent = spacer.parentElement;
      if (spacer.style.paddingBottom.endsWith("%") && pct > 0 && parent && media.length > 0 && media.every((m) => parent.contains(m))) {
        const ratio = sane(100 / pct);
        if (ratio) return ratio;
      }
    }
    try {
      const value = (getComputedStyle(frame).aspectRatio || "").trim();
      const parts = value.split("/").map((p) => parseFloat(p));
      if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
        return sane(parts[0] / parts[1]);
      }
      if (parts.length === 1) return sane(parts[0]);
    } catch {
    }
    return null;
  }
  function syncCloneMediaAncestors(clone) {
    clone.querySelectorAll(
      '[data-testid="videoComponent"], [data-testid="videoPlayer"], [data-testid="tweetPhoto"], [data-testid="placementTracking"]'
    ).forEach((el) => el.classList.add("omx-media-cap"));
    clone.querySelectorAll(
      'video, img[src*="pbs.twimg.com/amplify_video_thumb/"], img[src*="pbs.twimg.com/ext_tw_video_thumb/"], img[src*="pbs.twimg.com/tweet_video_thumb/"]'
    ).forEach((media) => {
      if (media.closest(".omx-media-frame, .omx-media-shell")) return;
      let outermost = null;
      let node = media.parentElement;
      while (node && node !== clone) {
        if (node.getAttribute("role") === "link" || !isMediaOnly(node) || hasOtherMedia(node, media)) {
          break;
        }
        node.classList.add("omx-media-cap");
        outermost = node;
        node = node.parentElement;
      }
      outermost?.classList.add("omx-media-frame", "omx-media-shell");
    });
    const frames = Array.from(
      clone.querySelectorAll(".omx-media-frame, .omx-media-shell")
    ).filter(
      (frame) => !frame.parentElement?.closest(".omx-media-frame, .omx-media-shell")
    );
    for (const frame of frames) {
      let node = frame.parentElement;
      while (node && node !== clone) {
        if (node.getAttribute("role") === "link" || !isMediaOnly(node) || hasOtherMedia(node, frame)) {
          break;
        }
        node.classList.add("omx-media-shell", "omx-media-cap");
        if (frame.classList.contains("omx-multi-photo")) {
          node.classList.add("omx-multi-photo");
        }
        const ratio = frame.style.getPropertyValue("--omx-frame-ratio-num");
        if (ratio && !node.style.getPropertyValue("--omx-frame-ratio-num")) {
          node.style.setProperty("--omx-frame-ratio-num", ratio);
          node.classList.add("omx-ratio-frame");
        }
        if (frame.classList.contains("omx-cover-frame")) {
          node.classList.add("omx-cover-frame");
        }
        const naturalW = frame.style.getPropertyValue("--omx-natural-w");
        if (naturalW && !node.style.getPropertyValue("--omx-natural-w")) {
          node.style.setProperty("--omx-natural-w", naturalW);
        }
        node = node.parentElement;
      }
    }
  }
  function prepareCloneMedia(clone) {
    clone.querySelectorAll(".omx-fit-frame").forEach((el) => {
      el.classList.remove("omx-fit-frame");
      el.style.removeProperty("--omx-frame-fit-w");
      el.style.removeProperty("--omx-frame-fit-h");
    });
    clone.querySelectorAll(".omx-arrow-hidden").forEach((el) => {
      el.classList.remove("omx-arrow-hidden");
    });
    clone.querySelectorAll(".omx-quote-box-capped").forEach((el) => {
      el.classList.remove("omx-quote-box-capped");
      el.style.removeProperty("--omx-quote-box-w");
    });
    syncCloneMediaAncestors(clone);
    clone.querySelectorAll("img").forEach((img) => {
      if (!/pbs\.twimg\.com\/(media|card_img|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(img.src)) return;
      if (/pbs\.twimg\.com\/(amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(img.src)) {
        img.classList.add("omx-video-poster");
      }
      if (img.naturalWidth > 0) {
        tagCloneMediaSize(clone, img, img.naturalWidth, img.naturalHeight);
      } else if (!img.complete) {
        img.addEventListener(
          "load",
          () => tagCloneMediaSize(clone, img, img.naturalWidth, img.naturalHeight),
          { once: true }
        );
      }
    });
    clone.querySelectorAll("video").forEach((video) => {
      const gif = isGifVideo(video);
      const posterKey = mediaKeyFromUrl(
        video.getAttribute("poster") || video.poster
      );
      if (posterKey) video.dataset.omxPosterKey = posterKey;
      applyVideoKind(video, gif ? "animated_gif" : "video");
      if ((video.src || "").startsWith("blob:")) video.removeAttribute("src");
      video.querySelectorAll("source").forEach((src) => {
        if ((src.src || "").startsWith("blob:")) src.remove();
      });
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        tagCloneMediaSize(clone, video, video.videoWidth, video.videoHeight);
      } else {
        const posterUrl = video.getAttribute("poster") || video.poster;
        const frame = video.closest(".omx-media-frame, .omx-media-shell");
        const frameHasRatio = !!frame?.style.getPropertyValue("--omx-frame-ratio-num");
        const safePosterUrl = safeHttpUrl(posterUrl);
        if (safePosterUrl && !frameHasRatio) {
          const posterImg = new Image();
          posterImg.onload = () => tagCloneMediaSize(clone, video, posterImg.naturalWidth, posterImg.naturalHeight);
          posterImg.src = safePosterUrl;
        }
      }
      video.addEventListener(
        "loadedmetadata",
        () => tagCloneMediaSize(clone, video, video.videoWidth, video.videoHeight),
        { once: true }
      );
      if (gif && video.src) playCloneVideo(video);
      const branch = videoOverlayBranch(video, clone);
      if (branch) {
        branch.querySelectorAll("*").forEach((el) => {
          if (el === video || el.contains(video)) return;
          if (isSpecialCloneControl(el)) {
            el.style.setProperty("pointer-events", "auto", "important");
            return;
          }
          if (el.querySelector("video")) return;
          if (el.tagName === "IMG" && /pbs\.twimg\.com\/(media|card_img)\//.test(el.src || "")) {
            return;
          }
          if (el.querySelector(
            'img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"]'
          )) {
            return;
          }
          el.style.pointerEvents = "none";
        });
      }
      video.addEventListener("click", (event) => {
        const isGif = video.dataset.omxMediaKind === "animated_gif";
        const rect = video.getBoundingClientRect();
        if (!isGif && event.clientY > rect.bottom - 44) return;
        event.preventDefault();
        event.stopPropagation();
        if (!video.src && !video.querySelector("source[src]")) {
          const quoteCard = video.closest(
            "[data-omx-quote-url], [data-omx-article-url]"
          );
          const pending2 = !!(quoteCard?.hasAttribute("data-omx-quote-pending") || quoteCard?.hasAttribute("data-omx-article-pending"));
          const url = pending2 && currentCtx?.quotedPermalink ? currentCtx.quotedPermalink : quoteCard?.dataset.omxQuoteUrl || quoteCard?.dataset.omxArticleUrl;
          const safeUrl = safeHttpUrl(url);
          if (safeUrl) window.open(safeUrl, "_blank", "noopener");
          return;
        }
        if (video.paused) playCloneVideo(video);
        else video.pause();
      });
    });
  }
  var TRANSLATE_TO_ORIGINAL_LABELS = [
    "显示原文",
    "顯示原文",
    "Show original",
    "原文を表示",
    "원본 보기",
    "Mostrar original",
    "Mostrar o original",
    "Afficher l'original",
    "Afficher le texte original",
    "Original anzeigen",
    "Mostra originale",
    "Показать оригинал",
    "إظهار الأصل",
    "Orijinali göster",
    "मूल देखें",
    "Tampilkan asli",
    "Origineel weergeven",
    "Pokaż oryginał",
    "Показати оригінал",
    "Hiển thị bản gốc",
    "แสดงต้นฉบับ",
    "Visa original",
    "Vis original",
    "Näytä alkuperäinen",
    "Zobrazit originál",
    "Εμφάνιση πρωτοτύπου",
    "הצג מקור",
    "نمایش اصل",
    "اصل دکھائیں",
    "মূল দেখুন",
    "Ipakita ang orihinal",
    "Tunjukkan asal",
    "Afișează originalul",
    "Eredeti megjelenítése"
  ];
  var TRANSLATE_TO_TRANSLATED_LABELS = [
    "显示翻译",
    "顯示翻譯",
    "Show translation",
    "翻訳を表示",
    "번역 보기",
    "Mostrar traducción",
    "Mostrar tradução",
    "Afficher la traduction",
    "Übersetzung anzeigen",
    "Mostra traduzione",
    "Показать перевод",
    "إظهار الترجمة",
    "Çeviriyi göster",
    "अनुवाद देखें",
    "Tampilkan terjemahan",
    "Vertaling weergeven",
    "Pokaż tłumaczenie",
    "Показати переклад",
    "Hiển thị bản dịch",
    "แสดงคำแปล",
    "Visa översättning",
    "Vis oversættelse",
    "Näytä käännös",
    "Zobrazit překlad",
    "Εμφάνιση μετάφρασης",
    "הצג תרגום",
    "نمایش ترجمه",
    "ترجمہ دکھائیں",
    "অনুবাদ দেখুন",
    "Ipakita ang salin",
    "Tunjukkan terjemahan",
    "Afișează traducerea",
    "Fordítás megjelenítése"
  ];
  var TRANSLATED_FROM_RE = /^(翻译自|翻譯自|Translated from|翻訳元|번역됨|Traducido del|Traduzido do|Traduit de|Übersetzt aus|Tradotto da|Переведено с|مترجم من|.*dilinden çevrildi|से अनुवादित|Diterjemahkan dari|Vertaald uit|Przetłumaczono z|Перекладено з|Đã dịch từ|แปลจาก|Översatt från|Oversat fra|Käännetty|Přeloženo z|Μεταφράστηκε από|תורגם מ|ترجمه‌شده از|سے ترجمہ|থেকে অনূদিত|Isinalin mula|Diterjemah dari|Tradus din|Fordítva)/;
  function translationStateOf(root2) {
    const isLocal = scopeChecker(root2);
    let showingTranslated = false;
    let hasChrome = false;
    let toggle = null;
    let toggleLabel = "";
    for (const el of root2.querySelectorAll("*")) {
      if (el.children.length !== 0) continue;
      if (!isLocal(el)) continue;
      const text = (el.textContent || "").trim();
      const isToOriginal = TRANSLATE_TO_ORIGINAL_LABELS.includes(text);
      const isToTranslated = TRANSLATE_TO_TRANSLATED_LABELS.includes(text);
      if (isToOriginal || isToTranslated) {
        hasChrome = true;
        if (isToOriginal) showingTranslated = true;
        if (!toggle) {
          toggle = el.closest('button, [role="button"]') || el;
          toggleLabel = text;
        }
      } else if (TRANSLATED_FROM_RE.test(text)) {
        hasChrome = true;
        showingTranslated = showingTranslated || !toggle;
      }
    }
    if (toggle && TRANSLATE_TO_TRANSLATED_LABELS.includes(toggleLabel)) {
      showingTranslated = false;
    }
    return { showingTranslated, hasChrome, toggle, toggleLabel };
  }
  function scopeChecker(root2) {
    let quoted = [];
    try {
      quoted = quotedRegionsForPopup(root2);
    } catch {
      quoted = [];
    }
    return (el) => {
      if (el === root2) return true;
      if (!root2.contains(el)) return false;
      if (quoted.some((region) => region !== root2 && region.contains(el))) {
        return false;
      }
      let node = el.parentElement;
      while (node && node !== root2) {
        if (node.matches(ARTICLE_SELECTOR) || node.hasAttribute("data-omx-quote-url") || node.hasAttribute("data-omx-article-url")) {
          return false;
        }
        node = node.parentElement;
      }
      return true;
    };
  }
  function harvestTextChrome(textEl) {
    const anchorClassByKind = {};
    const anchorByText = /* @__PURE__ */ new Map();
    textEl.querySelectorAll("a[href]").forEach((a) => {
      const text = (a.textContent || "").trim();
      if (text && !anchorByText.has(text)) {
        anchorByText.set(text, { href: a.href, className: a.className });
      }
      const href = a.getAttribute("href") || "";
      const kind = /^\/[A-Za-z0-9_]+$/.test(href) ? "mention" : /\/hashtag\//.test(href) ? "hashtag" : /search\?q=%24|cashtag/.test(href) ? "cashtag" : "url";
      if (!anchorClassByKind[kind] && a.className) {
        anchorClassByKind[kind] = a.className;
      }
    });
    const emojiByAlt = /* @__PURE__ */ new Map();
    textEl.querySelectorAll("img[alt]").forEach((img) => {
      if (img.alt && !emojiByAlt.has(img.alt)) emojiByAlt.set(img.alt, img);
    });
    return { anchorClassByKind, anchorByText, emojiByAlt };
  }
  function makeTextAnchor(chrome, kind, display, href) {
    const a = document.createElement("a");
    const harvested = chrome.anchorByText.get(display.trim());
    const safeHref = safeHttpUrl(harvested?.href) || safeHttpUrl(href);
    if (safeHref) a.href = safeHref;
    a.className = harvested?.className || chrome.anchorClassByKind[kind] || "";
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = display;
    return a;
  }
  var EMOJI_RE = new RegExp("(?:\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?)*)", "gu");
  function appendPlainText(parent, text, chrome) {
    const lines = text.split("\n");
    lines.forEach((line, lineIndex) => {
      if (lineIndex > 0) parent.appendChild(document.createElement("br"));
      let last = 0;
      for (const match of line.matchAll(EMOJI_RE)) {
        const emoji = match[0];
        if (!emoji || /^[\x00-\x7F]+$/.test(emoji)) continue;
        const img = chrome.emojiByAlt.get(emoji);
        if (!img) continue;
        const at = match.index ?? 0;
        if (at > last) {
          parent.appendChild(document.createTextNode(line.slice(last, at)));
        }
        const cloneImg = img.cloneNode(true);
        cloneImg.removeAttribute("id");
        parent.appendChild(cloneImg);
        last = at + emoji.length;
      }
      if (last < line.length) {
        parent.appendChild(document.createTextNode(line.slice(last)));
      }
    });
  }
  var TEXT_TOKEN_RE = new RegExp(`(https?:\\/\\/[^\\s<>"']+|www\\.[^\\s<>"']+)|(?<![A-Za-z0-9_@])@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])|(?<![A-Za-z0-9_#])#([\\p{L}\\p{N}_]+)|(?<![A-Za-z0-9_$])\\$([A-Za-z]{1,6})(?![A-Za-z0-9_])`, "gu");
  function appendTokenisedText(parent, text, chrome) {
    let last = 0;
    for (const match of text.matchAll(TEXT_TOKEN_RE)) {
      const at = match.index ?? 0;
      let token = match[0];
      let kind = "url";
      let display = token;
      let href = token;
      if (match[1]) {
        const trimmed = token.replace(/[.,;:!?'"”’]+$/u, "");
        token = trimmed.replace(
          /\)+$/u,
          (closers) => (trimmed.match(/\(/g) || []).length >= closers.length ? closers : ""
        );
        if (!token) continue;
        href = token.startsWith("www.") ? `https://${token}` : token;
        const harvested = [...chrome.anchorByText.entries()].find(
          ([, v]) => v.href === href || v.href === token
        );
        display = harvested ? harvested[0] : token.replace(/^https?:\/\//, "");
      } else if (match[2]) {
        kind = "mention";
        display = `@${match[2]}`;
        href = `https://x.com/${match[2]}`;
      } else if (match[3]) {
        kind = "hashtag";
        display = `#${match[3]}`;
        href = `https://x.com/hashtag/${encodeURIComponent(match[3])}`;
      } else if (match[4]) {
        kind = "cashtag";
        display = `$${match[4]}`;
        href = `https://x.com/search?q=${encodeURIComponent(display)}&src=cashtag_click`;
      }
      if (at > last) appendPlainText(parent, text.slice(last, at), chrome);
      parent.appendChild(makeTextAnchor(chrome, kind, display, href));
      last = at + token.length;
    }
    if (last < text.length) appendPlainText(parent, text.slice(last), chrome);
  }
  function entityOffsets(text, entity) {
    if (!entity.indices) return null;
    const [start2, end] = entity.indices;
    const expected = (slice) => {
      if (entity.type === "mention") return slice === `@${entity.text}`;
      if (entity.type === "hashtag") return slice === `#${entity.text}`;
      if (entity.type === "cashtag") return slice === `$${entity.text}`;
      return /^https?:\/\//.test(slice) || slice === entity.text;
    };
    if (end <= text.length && expected(text.slice(start2, end))) {
      return [start2, end];
    }
    const codePoints = Array.from(text);
    if (end <= codePoints.length && expected(codePoints.slice(start2, end).join(""))) {
      const toUtf16 = (cpIndex) => codePoints.slice(0, cpIndex).join("").length;
      return [toUtf16(start2), toUtf16(end)];
    }
    const literal = entity.type === "mention" ? `@${entity.text}` : entity.type === "hashtag" ? `#${entity.text}` : entity.type === "cashtag" ? `$${entity.text}` : "";
    if (literal) {
      const at = text.indexOf(literal);
      if (at >= 0) return [at, at + literal.length];
    }
    return null;
  }
  function renderRichText(textEl, focalText, entities) {
    const chrome = harvestTextChrome(textEl);
    const cloneText = textEl.textContent || "";
    const segments = [];
    for (const entity of entities) {
      const offsets = entityOffsets(focalText, entity);
      if (!offsets) continue;
      const [start2, end] = offsets;
      let drop = entity.type === "media";
      if (!drop && entity.type === "url" && end >= focalText.trimEnd().length && entity.expandedUrl && /\/(photo|video)\/\d+/.test(entity.expandedUrl)) {
        drop = true;
      }
      if (!drop && entity.type === "url" && end >= focalText.trimEnd().length && entity.expandedUrl && /\/status\/\d+/.test(entity.expandedUrl) && !cloneText.includes(entity.text)) {
        drop = true;
      }
      segments.push({ start: start2, end, entity, drop });
    }
    segments.sort((a, b) => a.start - b.start || b.end - a.end);
    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const seg of segments) {
      if (seg.start < cursor) continue;
      if (seg.start > cursor) {
        let plain = focalText.slice(cursor, seg.start);
        if (seg.drop && seg.end >= focalText.trimEnd().length) {
          plain = plain.replace(/[ \t]+$/, "");
        }
        appendTokenisedText(frag, plain, chrome);
      }
      if (!seg.drop) {
        const display = seg.entity.type === "mention" ? `@${seg.entity.text}` : seg.entity.type === "hashtag" ? `#${seg.entity.text}` : seg.entity.type === "cashtag" ? `$${seg.entity.text}` : seg.entity.text || focalText.slice(seg.start, seg.end);
        const href = seg.entity.expandedUrl || (seg.entity.type === "mention" ? `https://x.com/${seg.entity.text}` : focalText.slice(seg.start, seg.end));
        frag.appendChild(
          makeTextAnchor(chrome, seg.entity.type, display, href)
        );
      }
      cursor = seg.end;
    }
    if (cursor < focalText.length) {
      appendTokenisedText(frag, focalText.slice(cursor), chrome);
    }
    textEl.replaceChildren(frag);
  }
  function applyMediaToVideos(videos, focalVideoUrl, focalMedia) {
    if (videos.length === 0) return;
    const videoMedia = focalMedia.filter((m) => m.type !== "photo" && m.url);
    const assign = (video, media) => {
      const mediaUrl = safeHttpUrl(media.url);
      if (mediaUrl && video.src !== mediaUrl) video.src = mediaUrl;
      applyVideoKind(
        video,
        media.type === "animated_gif" ? "animated_gif" : "video"
      );
    };
    if (videoMedia.length === 0) {
      const safeFocalVideoUrl = safeHttpUrl(focalVideoUrl);
      if (safeFocalVideoUrl && videos.length === 1) {
        const video = videos[0];
        if (!video.src) video.src = safeFocalVideoUrl;
        applyVideoKind(
          video,
          isGifVideo(video) ? "animated_gif" : "video"
        );
      }
      return;
    }
    const remaining = [...videoMedia];
    const unmatched = [];
    for (const video of videos) {
      const posterKey = video.dataset.omxPosterKey || mediaKeyFromUrl(video.getAttribute("poster") || video.poster);
      const label = video.getAttribute("aria-label") || "";
      let best = null;
      let bestScore = 0;
      let tied = false;
      for (const media of remaining) {
        let score = 0;
        const mediaPosterKey = mediaKeyFromUrl(media.posterUrl);
        if (posterKey && mediaPosterKey && posterKey === mediaPosterKey) {
          score += 100;
        }
        if (posterKey && media.id && posterKey === media.id) score += 90;
        if (media.id && (video.getAttribute("poster") || "").includes(media.id)) {
          score += 80;
        }
        if (label && media.altText && label === media.altText) score += 60;
        if (video.src && media.url && video.src === media.url) score += 100;
        if (score > bestScore) {
          best = media;
          bestScore = score;
          tied = false;
        } else if (score > 0 && score === bestScore) {
          tied = true;
        }
      }
      if (best && bestScore > 0 && !tied) {
        assign(video, best);
        remaining.splice(remaining.indexOf(best), 1);
      } else {
        unmatched.push(video);
      }
    }
    if (unmatched.length > 0 && unmatched.length === remaining.length && (videos.length === videoMedia.length || unmatched.length === 1)) {
      unmatched.forEach((video, i2) => assign(video, remaining[i2]));
    }
  }
  function focalContentOpts(ctx) {
    return {
      focalTranslatedText: ctx.focalTranslatedText,
      focalSourceLanguage: ctx.focalSourceLanguage,
      quotedTranslatedText: ctx.quotedTranslatedText,
      quotedSourceLanguage: ctx.quotedSourceLanguage,
      focalShowingTranslated: ctx.focalShowingTranslated,
      quotedShowingTranslated: ctx.quotedShowingTranslated,
      onFocalToggle: (showing) => {
        ctx.focalShowingTranslated = showing;
      },
      onQuotedToggle: (showing) => {
        ctx.quotedShowingTranslated = showing;
      }
    };
  }
  function installOwnTranslationToggle(textEl, translatedText, sourceLanguage, showingInitially, onToggle) {
    const translated = (translatedText || "").trim();
    if (!translated) return;
    const originalText = (textEl.textContent || "").trim();
    if (!originalText || translated === originalText) return;
    const next = textEl.nextElementSibling;
    if (next?.dataset.omxOwnTranslate) return;
    const originalNodes = Array.from(textEl.childNodes).map(
      (node) => node.cloneNode(true)
    );
    const chrome = harvestTextChrome(textEl);
    let showing = showingInitially;
    const container = document.createElement("div");
    container.className = "omx-tp-own-translate";
    container.dataset.omxOwnTranslate = "1";
    container.style.cssText = "display:flex;gap:8px;align-items:baseline;font-size:13px;opacity:.75;margin-top:2px;";
    const from = document.createElement("span");
    const sourceName = languageName(sourceLanguage || void 0);
    from.textContent = sourceName ? t("settings.popup.translatedFrom", { lang: sourceName }) : t("settings.popup.showTranslation") === "Show translation" ? "Translated" : "已翻译";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "omx-tp-own-translate-toggle";
    toggle.style.cssText = "background:none;border:none;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;";
    const render = () => {
      if (showing) {
        const frag = document.createDocumentFragment();
        appendTokenisedText(frag, translated, chrome);
        textEl.replaceChildren(frag);
      } else {
        textEl.replaceChildren(
          ...originalNodes.map((node) => node.cloneNode(true))
        );
      }
      from.hidden = !showing;
      toggle.textContent = showing ? t("settings.popup.showOriginal") : t("settings.popup.showTranslation");
    };
    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showing = !showing;
      onToggle?.(showing);
      render();
    });
    container.addEventListener(
      "pointerdown",
      (event) => event.stopPropagation()
    );
    container.append(from, toggle);
    textEl.after(container);
    render();
  }
  function applyFocalContent(clone, focalText, focalVideoUrl, focalMedia = [], focalEntities = [], quotedMedia = [], quotedText = null, quotedEntities = [], opts = {}) {
    const focalChecker = scopeChecker(clone);
    applyMediaToVideos(
      Array.from(clone.querySelectorAll("video")).filter(
        (v) => focalChecker(v)
      ),
      focalVideoUrl,
      focalMedia
    );
    const quoteRoots = [
      ...Array.from(clone.querySelectorAll(ARTICLE_SELECTOR)),
      ...quotedRegionsForPopup(clone)
    ].filter(
      (el, i2, all) => el !== clone && all.indexOf(el) === i2
    );
    const handledQuoteVideos = /* @__PURE__ */ new Set();
    const handledQuoteTexts = /* @__PURE__ */ new Set();
    for (const quoteRoot of quoteRoots) {
      const quoteChecker = scopeChecker(quoteRoot);
      if (quotedMedia.length > 0) {
        const videos = Array.from(
          quoteRoot.querySelectorAll("video")
        ).filter((v) => quoteChecker(v) && !handledQuoteVideos.has(v));
        videos.forEach((v) => handledQuoteVideos.add(v));
        if (videos.length > 0) {
          applyMediaToVideos(videos, null, quotedMedia);
        }
      }
      const quoteTranslation = translationStateOf(quoteRoot);
      if (quoteTranslation.showingTranslated) continue;
      const quoteTextEl = Array.from(
        quoteRoot.querySelectorAll(POST_TEXT_SELECTOR)
      ).find((el) => quoteChecker(el) && !handledQuoteTexts.has(el));
      if (!quoteTextEl) continue;
      handledQuoteTexts.add(quoteTextEl);
      if (quotedText) {
        const quoteShowMore = findShowMoreControl(quoteRoot);
        if (quoteShowMore || quotedText.trim().length > (quoteTextEl.textContent || "").trim().length) {
          renderRichText(quoteTextEl, quotedText, quotedEntities);
          quoteShowMore?.remove();
        }
      }
      if (!quoteTranslation.hasChrome) {
        installOwnTranslationToggle(
          quoteTextEl,
          opts.quotedTranslatedText,
          opts.quotedSourceLanguage,
          !!opts.quotedShowingTranslated,
          opts.onQuotedToggle
        );
      }
    }
    clone.querySelectorAll("video").forEach((video) => {
      const hasSource = !!(video.src || video.querySelector("source[src]"));
      if (hasSource) {
        delete video.dataset.omxNoSource;
      } else if (video.dataset.omxMediaKind !== "animated_gif") {
        video.controls = false;
        video.dataset.omxNoSource = "1";
        video.style.cursor = "pointer";
      }
    });
    const isLocal = scopeChecker(clone);
    const textEl = Array.from(clone.querySelectorAll(POST_TEXT_SELECTOR)).find(
      (el) => isLocal(el)
    );
    if (!textEl) return;
    const showMore = findShowMoreControl(clone);
    const translation = translationStateOf(clone);
    if (translation.showingTranslated) return;
    const current = (textEl.textContent || "").trim();
    const shouldSwap = !!focalText && (!!showMore || !translation.hasChrome && focalText.trim().length > current.length);
    if (shouldSwap && focalText) {
      renderRichText(textEl, focalText, focalEntities);
      showMore?.remove();
    }
    if (!translation.hasChrome) {
      installOwnTranslationToggle(
        textEl,
        opts.focalTranslatedText,
        opts.focalSourceLanguage,
        !!opts.focalShowingTranslated,
        opts.onFocalToggle
      );
    }
  }
  var SHOW_MORE_HINT_RE = /more|plus|más|mais|mehr|altro|ещё|еще|المزيد|fazla|और|lebih|meer|więcej|більше|thêm|เพิ่มเติม|\bmer\b|mere|lisää|více|περισσότερ|עוד|بیشتر|مزید|আরও|lagi|mult|további|显示|顯示|もっと|더/i;
  var COMMUNITY_NOTE_RE2 = /community notes?|社群附注|社区笔记|社區筆記|コミュニティノート|커뮤니티 노트|notas de la comunidad|notas da comunidade|notes de la communauté|community-notes|note della community|примечания сообщества|ملاحظات المجتمع|topluluk notları|readers added context|读者添加|讀者添加/i;
  function findShowMoreControl(root2) {
    const isLocal = scopeChecker(root2);
    const textEl = Array.from(root2.querySelectorAll(POST_TEXT_SELECTOR)).find(
      (el) => isLocal(el)
    );
    const candidates = Array.from(
      root2.querySelectorAll('button, [role="button"]')
    ).filter((el) => isLocal(el));
    const inCommunityNote = (el) => {
      let node = el;
      for (let depth = 0; node && node !== root2 && depth < 5; depth++) {
        if (/birdwatch|community.?note/i.test(
          node.getAttribute("data-testid") || ""
        )) {
          return true;
        }
        node = node.parentElement;
      }
      return false;
    };
    for (const btn of candidates) {
      if (inCommunityNote(btn)) continue;
      const aria = (btn.getAttribute("aria-label") || "").trim();
      const text = (btn.textContent || "").trim();
      if (SHOW_MORE_LABELS2.includes(aria) || SHOW_MORE_LABELS2.includes(text)) {
        return btn;
      }
      for (const leaf of btn.querySelectorAll("*")) {
        if (leaf.children.length !== 0) continue;
        if (SHOW_MORE_LABELS2.includes((leaf.textContent || "").trim())) {
          return btn;
        }
      }
    }
    if (!textEl) return null;
    for (const btn of candidates) {
      if (inCommunityNote(btn)) continue;
      const text = (btn.textContent || "").trim();
      if (!text || text.length > 40) continue;
      if (!SHOW_MORE_HINT_RE.test(text)) continue;
      if (TRANSLATE_TO_ORIGINAL_LABELS.includes(text) || TRANSLATE_TO_TRANSLATED_LABELS.includes(text) || TRANSLATED_FROM_RE.test(text)) {
        continue;
      }
      if (isSpecialCloneControl(btn)) continue;
      if (btn.closest('[role="group"]')) continue;
      const pos = textEl.compareDocumentPosition(btn);
      if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      return btn;
    }
    return null;
  }
  function degradeControl(el, reason = "unforwardable") {
    el.setAttribute("data-omx-dead", "1");
    el.setAttribute("data-omx-dead-reason", reason);
    el.tabIndex = -1;
    el.setAttribute("aria-disabled", "true");
    if (!el.title) el.title = t("settings.popup.openOriginal");
  }
  function markWired(el) {
    el.setAttribute("data-omx-wired", "1");
    el.removeAttribute("data-omx-dead");
    el.removeAttribute("aria-disabled");
    el.style.setProperty("pointer-events", "auto", "important");
    if (el.tabIndex < 0 && (el.tagName === "BUTTON" || el.getAttribute("role") === "button")) {
      el.tabIndex = 0;
    }
  }
  function originalAlive(ctx) {
    return identityMatches(ctx.identity, ctx.article);
  }
  function forwardClick(el) {
    forwardingClick = true;
    try {
      try {
        el.focus({ preventScroll: true });
      } catch {
      }
      let x2 = 0;
      let y = 0;
      try {
        const rect = el.getBoundingClientRect();
        x2 = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      } catch {
      }
      const sequence = [
        ["pointerdown", 1],
        ["mousedown", 1],
        ["pointerup", 0],
        ["mouseup", 0],
        ["click", 0]
      ];
      for (const [type, buttons] of sequence) {
        if (!el.isConnected && type !== "pointerdown") break;
        const init = {
          bubbles: true,
          cancelable: true,
          composed: true,
          button: 0,
          buttons,
          clientX: x2,
          clientY: y,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true
        };
        let event;
        try {
          event = typeof PointerEvent !== "undefined" && type.startsWith("pointer") ? new PointerEvent(type, init) : new MouseEvent(type, init);
        } catch {
          event = new MouseEvent(type, init);
        }
        el.dispatchEvent(event);
      }
    } catch {
    } finally {
      forwardingClick = false;
    }
  }
  function normalizeControlLabel(value) {
    return value.toLowerCase().replace(/[\d][\d,.]*\s*(?:k|m|万|萬|亿|億)?/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
  }
  var TESTID_STATE_PAIRS = {
    like: "unlike",
    unlike: "like",
    retweet: "unretweet",
    unretweet: "retweet",
    bookmark: "removebookmark",
    removebookmark: "bookmark"
  };
  function controlIconSignature(el) {
    const paths = Array.from(el.querySelectorAll("svg path")).map((path) => path.getAttribute("d") || "").filter(Boolean).join("|");
    return paths.slice(0, 400);
  }
  function identityScore(cloneEl, orig) {
    let score = 0;
    const cloneTestid = (cloneEl.getAttribute("data-testid") || "").toLowerCase();
    const origTestid = (orig.getAttribute("data-testid") || "").toLowerCase();
    if (cloneTestid && origTestid) {
      if (cloneTestid === origTestid) score += 100;
      else if (TESTID_STATE_PAIRS[cloneTestid] === origTestid) score += 90;
      else if (/-(follow|unfollow)$/.test(cloneTestid) && /-(follow|unfollow)$/.test(origTestid) && cloneTestid.replace(/-(follow|unfollow)$/, "") === origTestid.replace(/-(follow|unfollow)$/, "")) {
        score += 90;
      }
    }
    const cloneAria = (cloneEl.getAttribute("aria-label") || "").trim();
    const origAria = (orig.getAttribute("aria-label") || "").trim();
    if (cloneAria && origAria) {
      if (cloneAria === origAria) score += 85;
      else {
        const a = normalizeControlLabel(cloneAria);
        const b = normalizeControlLabel(origAria);
        if (a && a === b) score += 75;
        else if (a.length > 3 && b.length > 3 && (a.includes(b) || b.includes(a))) {
          score += 40;
        }
      }
    }
    const cloneText = (cloneEl.textContent || "").trim().replace(/\s+/g, " ");
    const origText = (orig.textContent || "").trim().replace(/\s+/g, " ");
    if (cloneText && origText && !/^[\d,.kKmM万萬]+$/.test(cloneText)) {
      if (cloneText === origText) score += 55;
      else if (normalizeControlLabel(cloneText) && normalizeControlLabel(cloneText) === normalizeControlLabel(origText)) {
        score += 50;
      }
    }
    const cloneIcon = controlIconSignature(cloneEl);
    if (cloneIcon && cloneIcon === controlIconSignature(orig)) score += 45;
    const cloneTitle = (cloneEl.getAttribute("title") || "").trim();
    if (cloneTitle && cloneTitle === (orig.getAttribute("title") || "").trim()) {
      score += 30;
    }
    const cloneHref = cloneEl.getAttribute("href");
    if (cloneHref && cloneHref === orig.getAttribute("href")) score += 80;
    return score;
  }
  function counterpartAmong(cloneEl, candidates) {
    let best = null;
    let bestScore = 0;
    let tied = false;
    for (const candidate of candidates) {
      if (candidate.hasAttribute("data-omx-skip-capture")) continue;
      const score = identityScore(cloneEl, candidate);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
        tied = false;
      } else if (score > 0 && score === bestScore) {
        tied = true;
      }
    }
    return best && bestScore >= 40 && !tied ? best : null;
  }
  function scopeButtons(root2) {
    const isLocal = scopeChecker(root2);
    return Array.from(
      root2.querySelectorAll(
        'button, [role="button"], [role="radio"], [role="link"]'
      )
    ).filter((el) => isLocal(el));
  }
  function counterpartInScope(cloneEl, originalRoot, candidates) {
    if (!originalRoot || !originalRoot.isConnected) return null;
    return counterpartAmong(cloneEl, candidates ?? scopeButtons(originalRoot));
  }
  function scrollOriginalIntoView(orig) {
    try {
      const rect = orig.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth) {
        return;
      }
    } catch {
    }
    unlockBackgroundScroll();
    try {
      orig.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    } catch {
      try {
        orig.scrollIntoView();
      } catch {
      }
    }
    try {
      const rect = orig.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      if (rect.top < 64) window.scrollBy(0, rect.top - 96);
      else if (rect.bottom > window.innerHeight - 16) {
        window.scrollBy(0, rect.bottom - window.innerHeight + 96);
      }
      const after = orig.getBoundingClientRect();
      if (after.left < 8) window.scrollBy(after.left - 24, 0);
      else if (after.right > window.innerWidth - 8) {
        window.scrollBy(after.right - window.innerWidth + 24, 0);
      }
    } catch {
    }
  }
  function forwardMenuControl(ctx, orig, fallbackUrl) {
    if (orig && originalAlive(ctx) && orig.isConnected) {
      scrollOriginalIntoView(orig);
      forwardClick(orig);
      closeTweetPopup(false);
      return true;
    }
    const safeFallbackUrl = safeHttpUrl(fallbackUrl);
    if (safeFallbackUrl) window.open(safeFallbackUrl, "_blank", "noopener");
    if (tpOverlay && !tpOverlay.hidden) lockBackgroundScroll();
    return false;
  }
  function syncButtonLater(ctx, cloneBtn, findOriginal) {
    window.setTimeout(() => {
      if (!isCurrent(ctx) || !cloneBtn.isConnected) return;
      const orig = findOriginal();
      if (!orig) return;
      cloneBtn.className = orig.className;
      const aria = orig.getAttribute("aria-label");
      if (aria) cloneBtn.setAttribute("aria-label", aria);
      cloneBtn.innerHTML = orig.innerHTML;
      cloneBtn.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    }, 450);
  }
  function captureClonePlayback(clone) {
    const videos = Array.from(
      clone.querySelectorAll("video")
    ).map((video, index2) => ({
      index: index2,
      posterKey: video.dataset.omxPosterKey || "",
      currentTime: Number.isFinite(video.currentTime) && video.currentTime > 0 ? video.currentTime : 0,
      playing: !video.paused && !video.ended,
      muted: video.muted,
      playbackRate: video.playbackRate || 1
    }));
    const scrollers = [];
    Array.from(clone.querySelectorAll("*")).forEach((el, index2) => {
      if (el.scrollLeft > 0) {
        scrollers.push({ index: index2, tag: el.tagName, scrollLeft: el.scrollLeft });
      }
    });
    return { videos, scrollers };
  }
  function restoreClonePlayback(fresh, state) {
    const freshVideos = Array.from(
      fresh.querySelectorAll("video")
    );
    for (const saved of state.videos) {
      if (!saved.currentTime && !saved.playing) continue;
      const video = (saved.posterKey ? freshVideos.find(
        (v) => v.dataset.omxPosterKey === saved.posterKey
      ) : void 0) || freshVideos[saved.index];
      if (!video) continue;
      video.muted = saved.muted;
      try {
        video.playbackRate = saved.playbackRate;
      } catch {
      }
      const apply2 = () => {
        if (!video.isConnected) return;
        if (saved.currentTime > 0) {
          try {
            if (Math.abs(video.currentTime - saved.currentTime) > 0.25) {
              video.currentTime = saved.currentTime;
            }
          } catch {
          }
        }
        if (saved.playing && video.paused) playCloneVideo(video);
      };
      if (video.readyState >= 1) apply2();
      else {
        video.addEventListener("loadedmetadata", apply2, { once: true });
        apply2();
      }
    }
    if (state.scrollers.length > 0) {
      const freshEls = Array.from(fresh.querySelectorAll("*"));
      const applyScrollers = () => {
        for (const saved of state.scrollers) {
          const el = freshEls[saved.index];
          if (el && el.tagName === saved.tag && el.isConnected) {
            el.scrollLeft = saved.scrollLeft;
            el.dataset.omxCarouselTarget = String(
              Math.round(saved.scrollLeft)
            );
          }
        }
      };
      applyScrollers();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(applyScrollers);
      }
      window.setTimeout(applyScrollers, 60);
    }
  }
  function reclone(ctx) {
    if (!tpBody || !isCurrent(ctx) || !ctx.clone) return;
    if (!originalAlive(ctx)) return;
    const scrollTop = tpBody.scrollTop;
    const playback = captureClonePlayback(ctx.clone);
    const fresh = cloneArticleIntoPopup(ctx, tpBody, ctx.clone);
    ctx.clone = fresh;
    if (ctx.quotedPermalink) updatePendingCardUrls(fresh, ctx.quotedPermalink);
    applyFocalContent(fresh, ctx.focalText, ctx.focalVideoUrl, ctx.focalMedia, ctx.focalEntities, ctx.quotedMedia, ctx.quotedText, ctx.quotedEntities, focalContentOpts(ctx));
    restoreClonePlayback(fresh, playback);
    tpBody.scrollTop = scrollTop;
  }
  function watchOriginalThenReclone(ctx, signature, timeoutMs = 6e3) {
    const watch = ++ctx.recloneWatch;
    const read = () => {
      try {
        return signature();
      } catch {
        return "";
      }
    };
    const initial = read();
    let last = initial;
    let stablePolls = 0;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (!isCurrent(ctx) || ctx.recloneWatch !== watch || !originalAlive(ctx)) {
        window.clearInterval(timer);
        return;
      }
      const sig = read();
      if (sig !== initial) {
        stablePolls = sig === last ? stablePolls + 1 : 0;
        if (stablePolls >= 1) {
          window.clearInterval(timer);
          reclone(ctx);
          return;
        }
      }
      last = sig;
      if (Date.now() - started >= timeoutMs) {
        window.clearInterval(timer);
        if (sig !== initial) reclone(ctx);
      }
    }, 60);
  }
  function scopeSignature(root2) {
    if (!root2) return "";
    const state = translationStateOf(root2);
    const texts = Array.from(root2.querySelectorAll(POST_TEXT_SELECTOR)).map((el) => el.textContent || "").join("|");
    const media = Array.from(root2.querySelectorAll("img, video")).map(
      (el) => el.tagName === "VIDEO" ? `v:${el.poster}` : `i:${el.src}`
    ).join("|");
    const buttons = scopeButtons(root2).map((el) => (el.textContent || "").trim()).join("|");
    const poll = pollAreaOf(root2)?.textContent || "";
    return `${state.toggleLabel}|${state.showingTranslated}|${texts}|${media}|${buttons}|${poll}`;
  }
  function pollAreaOf(root2) {
    const options = pollOptionsOf(root2);
    if (options.length === 0) return null;
    let area = options[0];
    while (area.parentElement && area.parentElement !== root2) {
      const parent = area.parentElement;
      if (!options.every((opt) => parent.contains(opt))) break;
      if (parent.querySelector(POST_TEXT_SELECTOR)) break;
      if (parent.querySelector(".x-engagement-button")) break;
      area = parent;
    }
    return area;
  }
  var FOLLOW_LABELS = [
    "关注",
    "關注",
    "Follow",
    "フォロー",
    "팔로우",
    "Seguir",
    "Suivre",
    "Folgen",
    "Segui",
    "Подписаться",
    "متابعة",
    "Takip et",
    "फ़ॉलो करें",
    "Ikuti",
    "Volgen",
    "Obserwuj",
    "Стежити",
    "Theo dõi",
    "ติดตาม",
    "Följ",
    "Følg",
    "Seuraa",
    "Sledovat",
    "Ακολούθησε",
    "עקוב",
    "دنبال کردن",
    "فالو کریں",
    "ফলো করুন",
    "Sundan",
    "Ikut",
    "Urmărește",
    "Követés",
    "Sledovať",
    "Prati",
    "Sledi",
    "Sekti",
    "Sekot",
    "Jälgi",
    "Prati",
    "Следвай",
    "Fylgja",
    "Lean",
    "Seguir"
  ];
  var FOLLOWING_LABELS = [
    "正在关注",
    "正在關注",
    "Following",
    "フォロー中",
    "팔로잉",
    "Siguiendo",
    "Seguindo",
    "Abonné",
    "Folge ich",
    "Seguiti",
    "Вы подписаны",
    "Подписки",
    "تتم متابعته",
    "يُتابع",
    "Takip ediliyor",
    "फ़ॉलो कर रहे हैं",
    "Mengikuti",
    "Volgend",
    "Obserwujesz",
    "Стежите",
    "Đang theo dõi",
    "กำลังติดตาม",
    "Följer",
    "Følger",
    "Seuraat",
    "Sledujete",
    "Ακολουθείς",
    "עוקב",
    "دنبال می‌کنید",
    "فالو کر رہے ہیں",
    "ফলো করছেন",
    "Sinusundan",
    "Mengikut",
    "Urmărești",
    "Követed",
    "Sledujete",
    "Pratite",
    "Sledite",
    "Sekate",
    "Seko",
    "Jälgite",
    "Следвате",
    "Fylgir"
  ];
  var FOLLOW_ARIA_RE = /^(follow|following|unfollow|seguir|siguiendo|seguindo|suivre|abonné|folgen|folge ich|segui|подписаться|вы подписаны|متابعة|تتم متابعته|takip et|takip ediliyor|फ़ॉलो|ikuti|mengikuti|volgen|volgend|obserwuj|obserwujesz|стежити|стежите|theo dõi|đang theo dõi|ติดตาม|กำลังติดตาม|följ|följer|følg|følger|seuraa|seuraat|sledovat|sledujete|ακολούθησε|ακολουθείς|עקוב|עוקב|دنبال|فالو|ফলো|sundan|sinusundan|ikut|mengikut|urmărește|követés|关注|關注|正在关注|正在關注|フォロー|팔로우|팔로잉)\b/i;
  var FOLLOWING_ARIA_RE = /^(following|unfollow|siguiendo|seguindo|abonné|folge ich|seguiti|вы подписаны|подписки|تتم متابعته|يُتابع|takip ediliyor|फ़ॉलो कर रहे|mengikuti|volgend|obserwujesz|стежите|đang theo dõi|กำลังติดตาม|följer|følger|seuraat|sledujete|ακολουθείς|עוקב|دنبال می‌کنید|فالو کر رہے|ফলো করছেন|sinusundan|mengikut|urmărești|követed|正在关注|正在關注|フォロー中|팔로잉)\b/i;
  function isFollowingButton(el) {
    if (/-unfollow$/.test(el.getAttribute("data-testid") || "")) return true;
    const text = (el.textContent || "").trim();
    if (FOLLOWING_LABELS.includes(text)) return true;
    return FOLLOWING_ARIA_RE.test((el.getAttribute("aria-label") || "").trim());
  }
  function followButtonOf(root2) {
    const isLocal = scopeChecker(root2);
    const candidates = Array.from(
      root2.querySelectorAll('button, [role="button"]')
    ).filter((el) => isLocal(el));
    for (const el of candidates) {
      const testid = el.getAttribute("data-testid") || "";
      if (/-(follow|unfollow)$/.test(testid)) return el;
      const text = (el.textContent || "").trim();
      if (FOLLOW_LABELS.includes(text) || FOLLOWING_LABELS.includes(text)) return el;
      const aria = (el.getAttribute("aria-label") || "").trim();
      if (aria && FOLLOW_ARIA_RE.test(aria)) return el;
    }
    const textEl = Array.from(root2.querySelectorAll(POST_TEXT_SELECTOR)).find(
      (el) => isLocal(el)
    );
    if (!textEl) return null;
    const headerCandidates = candidates.filter((el) => {
      const text = (el.textContent || "").trim();
      if (!text || text.length > 28) return false;
      if (el.closest('[role="group"]')) return false;
      if (isSpecialCloneControl(el) || isCaretControl(el) || isGrokControl(el)) {
        return false;
      }
      if (TRANSLATE_TO_ORIGINAL_LABELS.includes(text) || TRANSLATE_TO_TRANSLATED_LABELS.includes(text) || SHOW_MORE_LABELS2.includes(text)) {
        return false;
      }
      const pos = el.compareDocumentPosition(textEl);
      if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      let node = el.parentElement;
      for (let depth = 0; node && node !== root2 && depth < 5; depth++) {
        if (node.querySelector('time, [data-testid="User-Name"]')) return true;
        node = node.parentElement;
      }
      return false;
    });
    return headerCandidates.length === 1 ? headerCandidates[0] : null;
  }
  function pollOptionsOf(root2) {
    const isLocal = scopeChecker(root2);
    const radios = Array.from(root2.querySelectorAll('[role="radio"]')).filter(
      (el) => isLocal(el)
    );
    if (radios.length > 0) return radios;
    return Array.from(
      root2.querySelectorAll(
        '[data-testid*="poll" i] button, [data-testid*="poll" i] [role="button"], [data-testid*="poll" i] [role="radio"]'
      )
    ).filter((el) => isLocal(el));
  }
  function engagementKind(btn) {
    const testid = btn.getAttribute("data-testid") || "";
    const aria = btn.getAttribute("aria-label") || "";
    if (testid === "reply" || /回复|回覆|reply|返信|답글|responder|répondre|antworten|rispondi|ответить|رد|yanıtla|जवाब|balas|reageren|odpowiedz|відповісти|trả lời|ตอบกลับ|svara|svare|vastaa|odpovědět|απάντηση|השב|پاسخ|جواب|উত্তর/i.test(aria)) {
      return "reply";
    }
    if (testid === "like" || testid === "unlike" || testid === "bookmark" || testid === "removeBookmark" || /喜欢|喜歡|点赞|點讚|like|いいね|마음|me gusta|curtir|j'aime|gefällt|mi piace|нравится|إعجاب|beğen|पसंद|suka|leuk|lubię|подобається|thích|ถูกใจ|gilla|synes godt|tykkää|líbí|μου αρέσει|אהבתי|پسند|পছন্দ|书签|書籤|bookmark|ブックマーク|북마크|guardar|salvar|enregistrer|merken|salva|закладк|حفظ|yer işareti|बुकमार्क|simpan|opslaan|zapisz|зберегти|lưu|บันทึก|bokmärke|bogmærke|kirjanmerkki|záložka|σελιδοδείκτης|סימנייה|نشانک|বুকমার্ক/i.test(aria)) {
      return "toggle";
    }
    return "menu";
  }
  function engagementGroupOf(root2) {
    const isLocal = scopeChecker(root2);
    const pollOptions = pollOptionsOf(root2);
    const groups = Array.from(root2.querySelectorAll('[role="group"]')).filter(
      (el) => {
        if (!isLocal(el)) return false;
        if (!el.querySelector('button, [role="button"]')) return false;
        if (el.querySelector("video")) return false;
        if (el.querySelector(
          'img[src*="amplify_video_thumb/"], img[src*="ext_tw_video_thumb/"]'
        )) {
          return false;
        }
        const frame = el.closest(".omx-media-frame, .omx-media-shell");
        if (frame && root2.contains(frame) && !frame.querySelector(".x-engagement-button")) {
          return false;
        }
        if (el.matches('[data-testid*="poll" i]')) return false;
        if (el.querySelector('[role="radio"], [data-testid*="poll" i]')) return false;
        if (pollOptions.some((opt) => el.contains(opt))) return false;
        return true;
      }
    );
    return groups.find((g) => g.querySelector(".x-engagement-button")) || groups.find(
      (g) => g.querySelector(
        '[data-testid="reply"], [data-testid="like"], [data-testid="unlike"], [data-testid="retweet"], [data-testid="bookmark"]'
      )
    ) || groups.find((g) => g.querySelectorAll('button, [role="button"]').length >= 3) || groups[groups.length - 1] || null;
  }
  var SENSITIVE_RE = /sensitive|敏感|露骨|graphic|nsfw|content warning|警告|查看媒体|顯示媒體|显示媒体|show (the )?(media|photo|video|content)|view (the )?(media|content)|reveal|contenido sensible|conteúdo sensível|contenu sensible|empfindlich|contenuto sensibile|чувствит|محتوى حساس|hassas içerik|संवेदनशील|konten sensitif|gevoelige|wrażliw|чутлив|nhạy cảm|ละเอียดอ่อน|känsligt|følsomt|herkkä|citliv|ευαίσθητο|רגיש|حساس|حساس مواد|সংবেদনশীল/i;
  var GENERIC_SHOW_LABELS = [
    "显示",
    "顯示",
    "Show",
    "View",
    "查看",
    "表示",
    "보기",
    "Mostrar",
    "Afficher",
    "Anzeigen",
    "Mostra",
    "Показать",
    "عرض",
    "Göster",
    "दिखाएँ",
    "Tampilkan",
    "Weergeven",
    "Pokaż",
    "Показати",
    "Hiển thị",
    "แสดง",
    "Visa",
    "Vis",
    "Näytä",
    "Zobrazit",
    "Εμφάνιση",
    "הצג",
    "نمایش",
    "دکھائیں",
    "দেখুন"
  ];
  var ALT_RE = /alt text|替代文本|代替テキスト|대체 텍스트|texto alternativo|texte alternatif|alternativtext|testo alternativo|альтернативный текст|النص البديل|alternatif metin|वैकल्पिक टेक्स्ट|teks alternatif|alternatieve tekst|tekst alternatywny|альтернативний текст|văn bản thay thế|ข้อความแสดงแทน|alternativtext|alternativ tekst|vaihtoehtoinen teksti|alternativní text|εναλλακτικό κείμενο|טקסט חלופי|متن جایگزین|متبادل متن|বিকল্প পাঠ্য/i;
  function specialKindOf(el) {
    const text = (el.textContent || "").trim().replace(/\s+/g, " ");
    const aria = (el.getAttribute("aria-label") || "").trim();
    const testid = el.getAttribute("data-testid") || "";
    const combined = `${aria} ${text}`;
    if (text === "ALT" || ALT_RE.test(combined) || /(^|[-_])alt($|[-_])/i.test(testid)) {
      return "alt";
    }
    if (/sensitive|interstitial|reveal|show-media|content-warning/i.test(testid) || SENSITIVE_RE.test(combined)) {
      return "sensitive";
    }
    if (GENERIC_SHOW_LABELS.includes(text) && (el.closest(".omx-media-frame, .omx-media-shell") || el.closest('[data-testid="tweetPhoto"]'))) {
      return "sensitive";
    }
    if (/birdwatch|community.?note/i.test(testid) || COMMUNITY_NOTE_RE2.test(combined)) {
      return "community-note";
    }
    let ancestor = el.parentElement;
    for (let depth = 0; ancestor && depth < 5; depth++) {
      const ancestorTestid = ancestor.getAttribute("data-testid") || "";
      if ((/birdwatch|community.?note/i.test(ancestorTestid) || COMMUNITY_NOTE_RE2.test(ancestor.textContent || "")) && /helpful|not helpful|rate|有帮助|沒有幫助|没有帮助|评价|评分|útil|utile|hilfreich|utile|полезно|مفيد|yararlı|उपयोगी|membantu|behulpzaam|pomocne|корисно|hữu ích|มีประโยชน์|hjälpsam|nyttig|hyödyllinen|užitečné|χρήσιμο|מועיל|مفید|সহায়ক/i.test(
        combined
      )) {
        return "community-note";
      }
      if ((/space/i.test(ancestorTestid) || ancestor.querySelector('a[href*="/i/spaces/"]')) && /^(join|加入|参加|참여|unirse|entrar|rejoindre|beitreten|unisciti|присоединиться|انضم|katıl|शामिल|gabung|deelnemen|dołącz|приєднатися|tham gia|เข้าร่วม|gå med|liity|připojit|συμμετοχή|הצטרף|پیوستن|যোগ)/i.test(
        text
      )) {
        return "space";
      }
      ancestor = ancestor.parentElement;
    }
    const spaceHref = el.closest('a[href*="/i/spaces/"]');
    if (/space/i.test(testid) || spaceHref || /\bSpaces?\b|直播|スペース|스페이스/.test(combined) && !!el.closest('[data-testid*="card" i], [role="link"]')) {
      return "space";
    }
    return null;
  }
  function isSpecialCloneControl(el) {
    if (!(el instanceof HTMLElement) || !el.matches('button, [role="button"], [role="link"], [role="radio"], a')) {
      return false;
    }
    return specialKindOf(el) !== null;
  }
  var MORE_LABELS = [
    "更多",
    "More",
    "Más",
    "Mais",
    "Plus",
    "Mehr",
    "Altro",
    "Ещё",
    "المزيد",
    "Daha fazla",
    "और",
    "Lainnya",
    "Meer",
    "Więcej",
    "Більше",
    "Thêm",
    "เพิ่มเติม",
    "Mer",
    "Mere",
    "Lisää",
    "Více",
    "Περισσότερα",
    "עוד",
    "بیشتر",
    "مزید",
    "আরও",
    "その他",
    "더 보기"
  ];
  function isCaretControl(el) {
    if (el.getAttribute("data-testid") === "caret") return true;
    const aria = (el.getAttribute("aria-label") || "").trim();
    return MORE_LABELS.includes(aria);
  }
  function isGrokControl(el) {
    const testid = el.getAttribute("data-testid") || "";
    if (/grok/i.test(testid)) return true;
    const aria = el.getAttribute("aria-label") || "";
    const text = (el.textContent || "").trim();
    return /\bgrok\b/i.test(aria) || text === "Grok";
  }
  function cloneScopes(clone, ctx) {
    const scopes = [
      { cloneRoot: clone, originalRoot: ctx.article, statusUrl: ctx.statusUrl, isQuote: false }
    ];
    const originalNested = Array.from(
      ctx.article.querySelectorAll(ARTICLE_SELECTOR)
    ).filter((el) => el !== ctx.article);
    const originalCard = findQuotedCard(ctx.article);
    const quoteUrlOf = (el) => {
      const markedEl = el.hasAttribute("data-omx-quote-url") || el.hasAttribute("data-omx-article-url") ? el : el.closest("[data-omx-quote-url], [data-omx-article-url]");
      const marked = markedEl?.getAttribute("data-omx-quote-url") || markedEl?.getAttribute("data-omx-article-url");
      const pending2 = !!(markedEl?.hasAttribute("data-omx-quote-pending") || markedEl?.hasAttribute("data-omx-article-pending"));
      if (ctx.quotedPermalink && (pending2 || !marked || marked === ctx.statusUrl)) {
        return ctx.quotedPermalink;
      }
      if (marked && marked !== ctx.statusUrl) return marked;
      const id = tweetIdOf(el);
      if (id && id !== ctx.id) {
        return canonicalStatusUrl(id, handleOf2(el));
      }
      return ctx.quotedPermalink || marked || null;
    };
    const originalFor = (cloneRoot) => {
      const url = quoteUrlOf(cloneRoot);
      const quotedId = url?.match(/\/status\/(\d+)/)?.[1];
      if (quotedId) {
        const byId = originalNested.find((el) => tweetIdOf(el) === quotedId);
        if (byId) return byId;
      }
      const cloneId = tweetIdOf(cloneRoot);
      if (cloneId && cloneId !== ctx.id) {
        const byId = originalNested.find((el) => tweetIdOf(el) === cloneId);
        if (byId) return byId;
      }
      if (cloneRoot.matches(ARTICLE_SELECTOR)) {
        const nestedInCard = originalCard ? originalNested.filter((el) => originalCard.contains(el)) : [];
        if (nestedInCard.length === 1) return nestedInCard[0];
        return originalNested.length === 1 ? originalNested[0] : null;
      }
      if (originalCard && originalCard !== ctx.article) return originalCard;
      return originalNested.length === 1 ? originalNested[0] : null;
    };
    const seen2 = /* @__PURE__ */ new Set([clone]);
    const addScope = (cloneRoot) => {
      if (!cloneRoot || cloneRoot === clone || seen2.has(cloneRoot)) return;
      seen2.add(cloneRoot);
      scopes.push({
        cloneRoot,
        originalRoot: originalFor(cloneRoot),
        statusUrl: quoteUrlOf(cloneRoot) || ctx.statusUrl,
        isQuote: true
      });
    };
    for (const nested of clone.querySelectorAll(ARTICLE_SELECTOR)) {
      if (nested !== clone) addScope(nested);
    }
    for (const region of quotedRegionsForPopup(clone)) addScope(region);
    for (const marked of clone.querySelectorAll("[data-omx-quote-url]")) {
      addScope(marked);
    }
    return scopes;
  }
  function wireScopeControls(scope, ctx) {
    const { cloneRoot } = scope;
    const statusUrlNowUnchecked = () => {
      if (!scope.isQuote) return ctx.statusUrl;
      const markedEl = cloneRoot.hasAttribute("data-omx-quote-url") || cloneRoot.hasAttribute("data-omx-article-url") ? cloneRoot : cloneRoot.closest("[data-omx-quote-url], [data-omx-article-url]") || cloneRoot.querySelector("[data-omx-quote-url]");
      const marked = markedEl?.getAttribute("data-omx-quote-url") || markedEl?.getAttribute("data-omx-article-url");
      const pending2 = !!(markedEl?.hasAttribute("data-omx-quote-pending") || markedEl?.hasAttribute("data-omx-article-pending"));
      if (ctx.quotedPermalink && (pending2 || !marked || marked === ctx.statusUrl)) {
        return ctx.quotedPermalink;
      }
      if (marked && marked !== ctx.statusUrl) return marked;
      const id = tweetIdOf(cloneRoot);
      if (id && id !== ctx.id) {
        return canonicalStatusUrl(id, handleOf2(cloneRoot));
      }
      return ctx.quotedPermalink || marked || scope.statusUrl || ctx.statusUrl;
    };
    const statusUrlNow = () => safeHttpUrl(statusUrlNowUnchecked()) || ctx.statusUrl;
    const originalRoot = () => originalAlive(ctx) && scope.originalRoot && scope.originalRoot.isConnected && (scope.originalRoot === ctx.article || ctx.article.contains(scope.originalRoot)) ? scope.originalRoot : null;
    const counterpart = (cloneEl, candidates) => {
      const origRoot = originalRoot();
      return origRoot ? counterpartInScope(cloneEl, origRoot, candidates) : null;
    };
    const alreadyHandled = (el) => el.hasAttribute("data-omx-wired") || el.hasAttribute("data-omx-dead") || el.hasAttribute("data-omx-skip-capture");
    const showMore = findShowMoreControl(cloneRoot);
    if (showMore && !alreadyHandled(showMore)) {
      markWired(showMore);
      showMore.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const origRoot = originalRoot();
        const orig = origRoot ? findShowMoreControl(origRoot) : null;
        if (!orig) {
          window.open(statusUrlNow(), "_blank", "noopener");
          return;
        }
        watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
        forwardClick(orig);
      });
    }
    const translation = translationStateOf(cloneRoot);
    if (translation.toggle && !alreadyHandled(translation.toggle)) {
      const toggle = translation.toggle;
      markWired(toggle);
      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const origRoot = originalRoot();
        const orig = origRoot ? translationStateOf(origRoot).toggle : null;
        if (!orig) {
          window.open(statusUrlNow(), "_blank", "noopener");
          return;
        }
        watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
        forwardClick(orig);
      });
    }
    const caret = scopeButtons(cloneRoot).find(
      (el) => isCaretControl(el) && !alreadyHandled(el)
    );
    if (caret) {
      markWired(caret);
      caret.addEventListener(
        "pointerdown",
        (event) => event.stopPropagation()
      );
      caret.addEventListener(
        "pointerup",
        (event) => event.stopPropagation()
      );
      caret.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const origRoot = originalRoot();
        const orig = origRoot ? counterpart(
          caret,
          scopeButtons(origRoot).filter((el) => isCaretControl(el))
        ) || scopeButtons(origRoot).find((el) => isCaretControl(el)) || null : null;
        forwardMenuControl(ctx, orig, statusUrlNow());
      });
    }
    for (const grok of scopeButtons(cloneRoot).filter(
      (el) => isGrokControl(el) && !alreadyHandled(el)
    )) {
      markWired(grok);
      grok.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const origRoot = originalRoot();
        const orig = origRoot ? counterpart(
          grok,
          scopeButtons(origRoot).filter((el) => isGrokControl(el))
        ) : null;
        forwardMenuControl(ctx, orig, statusUrlNow());
      });
    }
    for (const el of scopeButtons(cloneRoot)) {
      if (alreadyHandled(el)) continue;
      const kind = specialKindOf(el);
      if (!kind) continue;
      if (el.tagName === "A" && el.getAttribute("href")) continue;
      el.style.setProperty("pointer-events", "auto", "important");
      markWired(el);
      el.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const spaceLink = el.closest('a[href*="/i/spaces/"]');
        if (kind === "space" && spaceLink?.href) {
          const safeSpaceUrl = safeHttpUrl(spaceLink.href);
          if (safeSpaceUrl) window.open(safeSpaceUrl, "_blank", "noopener");
          return;
        }
        const origRoot = originalRoot();
        const orig = origRoot ? counterpart(
          el,
          scopeButtons(origRoot).filter(
            (candidate) => specialKindOf(candidate) === kind
          )
        ) : null;
        if (kind === "sensitive") {
          if (!orig) {
            window.open(statusUrlNow(), "_blank", "noopener");
            return;
          }
          watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
          forwardClick(orig);
          return;
        }
        forwardMenuControl(ctx, orig, statusUrlNow());
      });
    }
    const follow = followButtonOf(cloneRoot);
    if (follow && !alreadyHandled(follow)) {
      markWired(follow);
      follow.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const origRoot = originalRoot();
        const orig = origRoot ? followButtonOf(origRoot) : null;
        if (!orig) {
          window.open(statusUrlNow(), "_blank", "noopener");
          return;
        }
        if (isFollowingButton(follow)) {
          forwardMenuControl(ctx, orig, statusUrlNow());
        } else {
          forwardClick(orig);
          syncButtonLater(ctx, follow, () => {
            const root2 = originalRoot();
            return root2 ? followButtonOf(root2) : null;
          });
        }
      });
    }
    for (const option of pollOptionsOf(cloneRoot)) {
      if (alreadyHandled(option)) continue;
      markWired(option);
      option.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const origRoot = originalRoot();
        const orig = origRoot ? counterpart(option, pollOptionsOf(origRoot)) : null;
        if (!orig) {
          window.open(statusUrlNow(), "_blank", "noopener");
          return;
        }
        watchOriginalThenReclone(ctx, () => scopeSignature(originalRoot()));
        forwardClick(orig);
      });
    }
    const group = engagementGroupOf(cloneRoot);
    if (group) {
      const clonePollOptions = pollOptionsOf(cloneRoot);
      const cloneBtns = Array.from(
        group.querySelectorAll('button, [role="button"]')
      ).filter((el) => !el.hasAttribute("data-omx-skip-capture"));
      for (const btn of cloneBtns) {
        if (alreadyHandled(btn)) continue;
        if (clonePollOptions.includes(btn)) continue;
        const kind = engagementKind(btn);
        markWired(btn);
        btn.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (kind === "reply") {
            window.open(statusUrlNow(), "_blank", "noopener");
            return;
          }
          const origRoot = originalRoot();
          const origGroup = origRoot ? engagementGroupOf(origRoot) : null;
          const orig = origGroup ? counterpart(
            btn,
            Array.from(
              origGroup.querySelectorAll(
                'button, [role="button"]'
              )
            )
          ) : null;
          if (kind === "menu") {
            forwardMenuControl(ctx, orig, statusUrlNow());
          } else if (!orig) {
            window.open(statusUrlNow(), "_blank", "noopener");
          } else {
            forwardClick(orig);
            syncButtonLater(ctx, btn, () => {
              const root2 = originalRoot();
              const groupNow = root2 ? engagementGroupOf(root2) : null;
              return groupNow ? counterpart(
                btn,
                Array.from(
                  groupNow.querySelectorAll(
                    'button, [role="button"]'
                  )
                )
              ) : null;
            });
          }
        });
      }
    }
  }
  function wireCloneControls(clone, ctx) {
    const arrowCandidates = carouselArrowsOf(clone);
    for (const { el, dir } of arrowCandidates) {
      if (carouselContainerOf(mediaScopeOf(clone, el))) {
        markWired(el);
      }
      el.addEventListener("click", (event) => {
        if (scrollCarousel(mediaScopeOf(clone, el), dir)) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
    }
    const dotCandidates = [];
    {
      const seenDots = /* @__PURE__ */ new Set();
      for (const scopeRoot of [clone, ...quotedRegionsForPopup(clone)]) {
        for (const dot of carouselDotsOf(scopeRoot)) {
          if (seenDots.has(dot.el)) continue;
          seenDots.add(dot.el);
          dotCandidates.push(dot);
        }
      }
    }
    for (const { el, index: index2 } of dotCandidates) {
      if (carouselContainerOf(mediaScopeOf(clone, el))) {
        markWired(el);
      }
      el.addEventListener("click", (event) => {
        if (scrollCarouselTo(mediaScopeOf(clone, el), index2)) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
    }
    for (const scope of cloneScopes(clone, ctx)) {
      wireScopeControls(scope, ctx);
    }
    const carouselEls = /* @__PURE__ */ new Set([
      ...arrowCandidates.map((a) => a.el),
      ...dotCandidates.map((d) => d.el)
    ]);
    clone.querySelectorAll('button, [role="button"], [role="radio"], [role="tab"]').forEach((el) => {
      if (el.hasAttribute("data-omx-wired") || el.hasAttribute("data-omx-dead")) return;
      if (carouselEls.has(el)) return;
      if (el.hasAttribute("data-omx-skip-capture")) return;
      if (el.closest("a[href]")) return;
      degradeControl(el);
    });
  }
  function cloneArticleIntoPopup(ctx, body2, replace) {
    const article = ctx.article;
    const statusUrl = ctx.statusUrl;
    const clone = article.cloneNode(true);
    clone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    clone.querySelectorAll("[data-omx-skip-capture]").forEach((el) => el.remove());
    const mainId = tweetIdOf(article);
    markArticleCards(article, clone, mainId, statusUrl);
    markQuotedCard(clone, mainId, statusUrl);
    prepareCloneMedia(clone);
    wireCloneControls(clone, ctx);
    if (replace && replace.isConnected) replace.replaceWith(clone);
    else body2.replaceChildren(clone);
    return clone;
  }
  var ARTICLE_LABELS = [
    "文章",
    "Article",
    "記事",
    "기사",
    "Artículo",
    "Artigo",
    "Artikel",
    "Articolo",
    "Статья",
    "مقال",
    "Makale",
    "लेख"
  ];
  var ARTICLE_COVER_LABELS = [
    "文章封面图片",
    "文章封面圖片",
    "Article cover image",
    "記事のカバー画像",
    "기사 표지 이미지",
    "Imagen de portada del artículo",
    "Imagem de capa do artigo",
    "Image de couverture de l’article",
    "Artikel-Titelbild",
    "Immagine di copertina dell’articolo",
    "Обложка статьи",
    "صورة غلاف المقال",
    "Makale kapak resmi",
    "लेख कवर छवि"
  ];
  var ARTICLE_CARD_MARKER_SELECTOR2 = [
    '[data-testid="article-cover-image"]',
    ...ARTICLE_LABELS.map((label) => `[role="img"][aria-label="${label}"]`),
    ...ARTICLE_COVER_LABELS.map((label) => `[aria-label="${label}"]`),
    // Grid/new-DOM variants (verified missing live 2026-12-12: an
    // article card in the popup got no marking at all). Broader
    // hooks: any article-ish testid, aria-labels mentioning the
    // article/cover, cover <img> alt text, and article links.
    // markArticleCards filters out markers that contain the action
    // bar or main text, so a broad match on a post-level container
    // cannot tag the whole post.
    '[data-testid*="article" i]',
    '[aria-label*="文章"]',
    '[aria-label*="article" i]',
    'img[alt*="文章"]',
    'img[alt*="article" i]',
    'a[href*="/i/article/"]'
  ].join(", ");
  function articleLabelLeaves(root2) {
    const bodyTexts = Array.from(root2.querySelectorAll(POST_TEXT_SELECTOR));
    const mainBody = bodyTexts[0] ?? null;
    const out = [];
    for (const el of root2.querySelectorAll("span, div")) {
      if (el.children.length !== 0) continue;
      if (mainBody && mainBody.contains(el)) continue;
      const text = (el.textContent || "").trim();
      if (ARTICLE_LABELS.includes(text) || ARTICLE_COVER_LABELS.includes(text)) out.push(el);
    }
    return out;
  }
  function articleMarkersOf(root2) {
    const found = [
      ...Array.from(root2.querySelectorAll(ARTICLE_CARD_MARKER_SELECTOR2)),
      ...articleLabelLeaves(root2)
    ];
    return found.filter((marker, index2) => {
      if (marker === root2) return false;
      if (containsActionBar(marker)) return false;
      if (marker.closest('[role="group"]')) return false;
      return !found.some((other, otherIndex) => otherIndex !== index2 && other.contains(marker));
    });
  }
  function containsActionBar(node) {
    return !!node.querySelector(
      '.x-engagement-button, [data-testid="reply"], [data-testid="like"], [data-testid="retweet"]'
    );
  }
  function articleCardContainer(marker, clone) {
    let card = marker;
    let node = marker.parentElement;
    while (node && node !== clone) {
      if (containsActionBar(node)) break;
      if (node.querySelector('[data-testid="User-Name"], time')) break;
      card = node;
      node = node.parentElement;
    }
    return card;
  }
  function statusUrlFromString(value, mainId) {
    const match = value.match(
      /(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([A-Za-z0-9_]+)\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?(?:[/?#]|$)/
    );
    if (!match || match[2] === mainId) return null;
    if (value.includes(`/status/${match[2]}/analytics`)) return null;
    return `https://x.com/${match[1]}/status/${match[2]}`;
  }
  function findStatusUrlInReactValue(root2, mainId) {
    const stack = [{ value: root2, depth: 0 }];
    const seen2 = /* @__PURE__ */ new WeakSet();
    let visited = 0;
    while (stack.length > 0 && visited < 4e3) {
      const { value, depth } = stack.pop();
      if (typeof value === "string") {
        const url = statusUrlFromString(value, mainId);
        if (url) return url;
        continue;
      }
      if (!value || typeof value !== "object" || depth > 9) continue;
      if (seen2.has(value)) continue;
      seen2.add(value);
      visited++;
      if (value.nodeType !== void 0) continue;
      if (Array.isArray(value)) {
        for (let i2 = value.length - 1; i2 >= 0; i2--) {
          stack.push({ value: value[i2], depth: depth + 1 });
        }
        continue;
      }
      const skip = /* @__PURE__ */ new Set([
        "return",
        "child",
        "sibling",
        "alternate",
        "stateNode",
        "_owner",
        "ref"
      ]);
      const score = (key) => {
        if (/link|href|pathname|permalink|status|^to$|url/i.test(key)) return 0;
        if (/memoizedProps|pendingProps|props/.test(key)) return 1;
        if (key === "children") return 2;
        return 3;
      };
      const entries = Object.entries(value).filter(([key, v]) => !skip.has(key) && typeof v !== "function").sort((a, b) => score(a[0]) - score(b[0]));
      for (let i2 = entries.length - 1; i2 >= 0; i2--) {
        stack.push({ value: entries[i2][1], depth: depth + 1 });
      }
    }
    return null;
  }
  function reactStatusUrlFromElement(start2, boundary, mainId) {
    let node = start2;
    while (node) {
      try {
        for (const key of Object.keys(node)) {
          if (!/^__react(Props|Fiber|Container)\$/.test(key)) continue;
          const url = findStatusUrlInReactValue(
            node[key],
            mainId
          );
          if (url) return url;
        }
      } catch {
      }
      if (node === boundary) break;
      node = node.parentElement;
    }
    return null;
  }
  function pageArticleCounterpart(article, mainId) {
    try {
      if (typeof unsafeWindow === "undefined") return null;
      const pageDoc = unsafeWindow.document;
      if (!pageDoc || pageDoc === document) return null;
      const matches2 = Array.from(pageDoc.querySelectorAll(ARTICLE_SELECTOR)).filter(
        (el) => tweetIdOf(el) === mainId
      );
      if (matches2.length === 1) return matches2[0];
      const localMatches = Array.from(document.querySelectorAll(ARTICLE_SELECTOR)).filter(
        (el) => tweetIdOf(el) === mainId
      );
      const index2 = localMatches.indexOf(article);
      return index2 >= 0 ? matches2[index2] ?? null : null;
    } catch {
      return null;
    }
  }
  function quotedUrlFromReact(originalArticle, originalMarker, markerIndex, mainId) {
    const direct = reactStatusUrlFromElement(originalMarker, originalArticle, mainId);
    if (direct) return direct;
    const pageArticle = pageArticleCounterpart(originalArticle, mainId);
    if (!pageArticle) return null;
    const pageMarker = articleMarkersOf(pageArticle)[markerIndex] ?? null;
    return reactStatusUrlFromElement(pageMarker, pageArticle, mainId);
  }
  function markArticleCards(original, clone, mainId, statusUrl) {
    const cloneMarkers = articleMarkersOf(clone);
    if (cloneMarkers.length === 0) return;
    const originalMarkers = articleMarkersOf(original);
    const quotedCard = findQuotedCard(clone);
    const texts = clone.querySelectorAll(POST_TEXT_SELECTOR);
    const mainText = texts[0] ?? null;
    const handled = /* @__PURE__ */ new Set();
    cloneMarkers.forEach((marker, index2) => {
      const roleLink = marker.closest('[role="link"]');
      const roleLinkInClone = roleLink && roleLink !== clone && clone.contains(roleLink) ? roleLink : null;
      const inQuotedCard = !!quotedCard?.contains(marker);
      const roleLinkLooksQuoted = !!roleLinkInClone && (!!mainText && !roleLinkInClone.contains(mainText) || !!roleLinkInClone.querySelector('[data-testid="User-Name"], time'));
      const isQuoted = inQuotedCard || roleLinkLooksQuoted;
      let card;
      if (inQuotedCard && quotedCard) card = quotedCard;
      else if (isQuoted && roleLinkInClone) card = roleLinkInClone;
      else card = articleCardContainer(marker, clone);
      if (card === clone || handled.has(card)) return;
      handled.add(card);
      let url = statusUrl;
      let pending2 = false;
      if (isQuoted) {
        const fromReact = quotedUrlFromReact(
          original,
          originalMarkers[index2] ?? null,
          index2,
          mainId
        );
        if (fromReact) url = fromReact;
        else pending2 = true;
      }
      card.setAttribute("data-omx-article-url", url);
      if (pending2) card.setAttribute("data-omx-article-pending", "1");
      if (isQuoted) {
        card.setAttribute("data-omx-quote-url", url);
        if (pending2) card.setAttribute("data-omx-quote-pending", "1");
      }
    });
  }
  function updatePendingCardUrls(clone, quotedPermalink) {
    if (!quotedPermalink) return;
    clone.querySelectorAll("[data-omx-article-pending], [data-omx-quote-pending]").forEach((el) => {
      if (el.hasAttribute("data-omx-article-url")) {
        el.setAttribute("data-omx-article-url", quotedPermalink);
      }
      if (el.hasAttribute("data-omx-quote-url")) {
        el.setAttribute("data-omx-quote-url", quotedPermalink);
      }
      el.removeAttribute("data-omx-article-pending");
      el.removeAttribute("data-omx-quote-pending");
    });
  }
  function quotedRegionsForPopup(root2) {
    return quotedRegionsOf(root2).filter(
      (region) => region !== root2 && root2.contains(region)
    );
  }
  function findQuotedCard(clone) {
    return quotedRegionsForPopup(clone)[0] ?? null;
  }
  function markQuotedCard(clone, mainId, statusUrl) {
    const card = findQuotedCard(clone);
    if (!card || card === clone) return;
    if (card.hasAttribute("data-omx-article-url")) return;
    if (card.hasAttribute("data-omx-quote-url")) return;
    for (const link of card.querySelectorAll('a[href*="/status/"]')) {
      const url = statusUrlFromString(link.href, mainId);
      if (!url) continue;
      card.setAttribute("data-omx-quote-url", url);
      return;
    }
    card.setAttribute("data-omx-quote-url", statusUrl);
    card.setAttribute("data-omx-quote-pending", "1");
  }
  var SHOW_MORE_LABELS2 = [
    "显示更多",
    "顯示更多",
    "Show more",
    "もっと見る",
    "더 보기",
    "Mostrar más",
    "Mostrar mais",
    "Afficher plus",
    "Voir plus",
    "Mehr anzeigen",
    "Mostra altro",
    "Показать ещё",
    "Показать еще",
    "عرض المزيد",
    "إظهار المزيد",
    "Daha fazla göster",
    "और दिखाएँ",
    "और दिखाएं",
    "Tampilkan lebih banyak",
    "Meer weergeven",
    "Pokaż więcej",
    "Показати більше",
    "Hiển thị thêm",
    "แสดงเพิ่มเติม",
    "Visa mer",
    "Vis mere",
    "Vis mer",
    "Näytä lisää",
    "Zobrazit více",
    "Εμφάνιση περισσότερων",
    "הצג עוד",
    "نمایش بیشتر",
    "مزید دکھائیں",
    "আরও দেখুন",
    "Ipakita pa",
    "Tunjukkan lagi",
    "Afișează mai mult",
    "Továbbiak megjelenítése",
    "Zobraziť viac",
    "Prikaži više",
    "Prikaži več",
    "Rodyti daugiau",
    "Rādīt vairāk",
    "Näita rohkem",
    "Pokaži više",
    "Покажи още",
    "Zobraz více",
    "Vis mere",
    "Sjá meira",
    "Taispeáin níos mó"
  ];
  function expandShowMore(article) {
    const btn = findShowMoreControl(article);
    if (!btn) return false;
    try {
      forwardClick(btn);
      return true;
    } catch {
      return false;
    }
  }
  function closeTweetPopup(restoreFocus = true) {
    clearPendingTimer();
    unlockBackgroundScroll();
    openGen++;
    const ctx = currentCtx;
    currentCtx = null;
    if (tpOverlay) tpOverlay.hidden = true;
    if (tpBody) {
      tpBody.replaceChildren();
      tpBody.scrollTop = 0;
    }
    if (restoreFocus && ctx?.restoreFocus instanceof HTMLElement && ctx.restoreFocus.isConnected) {
      ctx.restoreFocus.focus({ preventScroll: true });
    }
  }
  function closeTweetPopupOnNavigation() {
    if (pendingTimer === null && (!tpOverlay || tpOverlay.hidden)) {
      return;
    }
    cancelPendingOpen();
    closeTweetPopup(false);
  }
  var popupPopstateInstalled = false;
  function startTweetPopup() {
    installPopupKeydown();
    onSettingsChange((settings) => {
      if (!settings.enabled || !settings.popup?.enabled) {
        cancelPendingOpen();
        closeTweetPopup();
      }
    });
    if (!popupPopstateInstalled) {
      popupPopstateInstalled = true;
      window.addEventListener("popstate", closeTweetPopupOnNavigation);
    }
    document.addEventListener(
      "dblclick",
      () => {
        if (pendingTimer !== null) cancelPendingOpen();
      },
      true
    );
    let timelinePointerDown = null;
    document.addEventListener(
      "pointerdown",
      (event) => {
        const target = event.target;
        timelinePointerDown = {
          x: event.clientX,
          y: event.clientY,
          article: target instanceof Element ? target.closest(ARTICLE_SELECTOR) : null
        };
      },
      true
    );
    document.addEventListener(
      "click",
      (event) => {
        const settings = getSettings();
        if (!settings.enabled || !settings.popup?.enabled) return;
        if (forwardingClick) return;
        if (event.button !== 0 || event.shiftKey || event.altKey) return;
        if (event.defaultPrevented) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".omx-tweet-popup, #omx-root, .omx-lightbox")) return;
        if (isVideoTarget(target)) return;
        const article = target.closest(ARTICLE_SELECTOR);
        if (!article) return;
        if (nativeOverlayOpen()) {
          cancelPendingOpen();
          return;
        }
        const current = location.pathname.match(/\/status\/(\d+)/)?.[1];
        if (current && tweetIdOf(article) === current) return;
        {
          const travelled = timelinePointerDown !== null && timelinePointerDown.article === article && Math.hypot(
            event.clientX - timelinePointerDown.x,
            event.clientY - timelinePointerDown.y
          ) > 8;
          timelinePointerDown = null;
          let selecting = false;
          try {
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().trim()) {
              const anchorIn = sel.anchorNode !== null && article.contains(sel.anchorNode);
              const focusIn = sel.focusNode !== null && article.contains(sel.focusNode);
              selecting = anchorIn || focusIn;
              if (selecting && sel.rangeCount > 0) {
                try {
                  selecting = sel.getRangeAt(0).intersectsNode(target);
                } catch {
                }
              }
            }
          } catch {
          }
          const inQuoteOrBody = !!target.closest('[role="link"]') || !!target.closest(POST_TEXT_SELECTOR) || !target.closest('a, button, [role="button"], [role="radio"]');
          if ((travelled || selecting) && inQuoteOrBody) {
            cancelPendingOpen();
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (selecting && target.closest('[role="link"]')) {
            cancelPendingOpen();
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        if (target.closest('[data-testid="tweetPhoto"]')) return;
        const mediaFrame = target.closest(".omx-media-frame, .omx-media-shell");
        if (mediaFrame && !target.closest(POST_TEXT_SELECTOR) && !mediaFrame.querySelector(POST_TEXT_SELECTOR)) {
          return;
        }
        const img = target.closest("img");
        if (img && isPostImage(img)) return;
        if (img && /pbs\.twimg\.com\/(media|card_img|amplify_video_thumb)\//.test(img.src)) return;
        if (target.closest("video")) return;
        let outerArticle = article;
        for (let parent = outerArticle.parentElement?.closest(ARTICLE_SELECTOR); parent; parent = parent.parentElement?.closest(ARTICLE_SELECTOR)) {
          outerArticle = parent;
        }
        if (isNativeInteractiveClick(target, outerArticle)) return;
        if (translationStateOf(article).toggle?.contains(target)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey) {
          cancelPendingOpen();
          const id = tweetIdOf(article);
          if (id) {
            window.open(canonicalStatusUrlOf(article), "_blank", "noopener");
          }
          return;
        }
        if (event.detail >= 2) {
          cancelPendingOpen();
          return;
        }
        if (event.detail === 1) {
          cancelPendingOpen();
          pendingArticle = article;
          pendingIdentity = postIdentity(article);
          pendingTimer = window.setTimeout(() => {
            pendingTimer = null;
            const pending2 = pendingArticle;
            const identity = pendingIdentity;
            pendingArticle = null;
            pendingIdentity = null;
            if (pending2 && identity && stillSamePost(pending2, identity) && !nativeOverlayOpen()) {
              openTweetPopup(pending2);
            }
          }, 250);
          return;
        }
        cancelPendingOpen();
        openTweetPopup(article);
      },
      true
    );
  }

  // src/ui/lightbox.ts
  var overlay = null;
  var imgEl = null;
  var urls = [];
  var index = 0;
  var scale = 1;
  var rot = 0;
  var tx2 = 0;
  var ty = 0;
  var drag = null;
  var restoreFocusTo = null;
  var closeBtn = null;
  var prevBtn = null;
  var nextBtn = null;
  var preloaded = /* @__PURE__ */ new Set();
  var counterEl = null;
  var hintEl = null;
  var hintTimer = null;
  var HINT_TEXT = "滚轮缩放 · 横滚/←/→ 循环切换 · 拖拽平移 · R 旋转 · 0 复位 · Esc 关闭";
  var lightboxWheelPager = new WheelGesturePager();
  var suppressClickUntil = 0;
  function flashHint(text) {
    if (!hintEl) return;
    hintEl.textContent = text;
    if (hintTimer !== null) window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => {
      hintTimer = null;
      if (hintEl) hintEl.textContent = HINT_TEXT;
    }, 1400);
  }
  function placeNav() {
    if (!imgEl || !prevBtn || !nextBtn || !overlay || overlay.hidden) return;
    let rect;
    try {
      rect = imgEl.getBoundingClientRect();
    } catch {
      return;
    }
    if (!(rect.width > 0 && rect.height > 0)) return;
    const vw = window.innerWidth || rect.right;
    const btnW = 48;
    const gap = 12;
    const prevLeft = rect.left - btnW - gap;
    prevBtn.style.left = `${prevLeft >= 12 ? prevLeft : Math.max(12, rect.left + gap)}px`;
    prevBtn.style.right = "auto";
    const nextLeft = rect.right + gap;
    nextBtn.style.left = nextLeft + btnW <= vw - 12 ? `${nextLeft}px` : `${Math.max(12, rect.right - btnW - gap)}px`;
    nextBtn.style.right = "auto";
  }
  function applyTransform() {
    if (!imgEl) return;
    imgEl.style.transform = `translate(${tx2}px, ${ty}px) scale(${scale}) rotate(${rot}deg)`;
  }
  function show() {
    if (!imgEl || urls.length === 0) return;
    imgEl.src = urls[index];
    const multi = urls.length > 1;
    if (prevBtn) prevBtn.hidden = !multi;
    if (nextBtn) nextBtn.hidden = !multi;
    if (counterEl) {
      counterEl.hidden = !multi;
      counterEl.textContent = `${index + 1} / ${urls.length}`;
    }
    placeNav();
    if (multi) {
      const n = urls.length;
      for (const neighbour of [urls[(index + 1) % n], urls[(index - 1 + n) % n]]) {
        if (neighbour === urls[index] || preloaded.has(neighbour)) continue;
        preloaded.add(neighbour);
        const warm = new Image();
        warm.src = neighbour;
      }
    }
  }
  function reset() {
    scale = 1;
    rot = 0;
    tx2 = 0;
    ty = 0;
    applyTransform();
  }
  function step(delta) {
    if (urls.length < 2) {
      flashHint("仅一张图片 · R 旋转 · 0 复位 · Esc 关闭");
      return;
    }
    const next = index + delta;
    index = (next + urls.length) % urls.length;
    reset();
    show();
    if (next >= urls.length) flashHint(`已循环到第一张（1 / ${urls.length}）`);
    else if (next < 0) flashHint(`已循环到最后一张（${urls.length} / ${urls.length}）`);
  }
  function ensure() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "omx-lightbox";
    overlay.hidden = true;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "图片查看器");
    overlay.tabIndex = -1;
    imgEl = document.createElement("img");
    imgEl.className = "omx-lb-img";
    imgEl.draggable = false;
    imgEl.addEventListener("load", placeNav);
    overlay.appendChild(imgEl);
    const hint = document.createElement("div");
    hint.className = "omx-lb-hint";
    hint.textContent = HINT_TEXT;
    hint.style.cssText = "font-size:14px;line-height:1.5;color:rgba(255,255,255,.92);background:rgba(0,0,0,.55);padding:6px 14px;border-radius:999px;white-space:nowrap;max-width:94vw;overflow:hidden;text-overflow:ellipsis;";
    hintEl = hint;
    overlay.appendChild(hint);
    closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "omx-lb-close";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    closeBtn.addEventListener("pointerdown", (event) => event.stopPropagation());
    overlay.appendChild(closeBtn);
    const makeNav = (cls, label, glyph, delta) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `omx-lb-nav ${cls}`;
      btn.setAttribute("aria-label", label);
      btn.textContent = glyph;
      btn.style.width = "48px";
      btn.style.height = "48px";
      btn.style.fontSize = "30px";
      btn.style.background = "rgba(255, 255, 255, .22)";
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        step(delta);
      });
      btn.addEventListener("pointerdown", (event) => event.stopPropagation());
      overlay?.appendChild(btn);
      return btn;
    };
    prevBtn = makeNav("omx-lb-prev", "上一张", "‹", -1);
    nextBtn = makeNav("omx-lb-next", "下一张", "›", 1);
    counterEl = document.createElement("div");
    counterEl.className = "omx-lb-counter";
    counterEl.style.cssText = "top:16px;left:16px;transform:none;font-size:13px;color:rgba(255,255,255,.92);background:rgba(0,0,0,.55);padding:5px 12px;border-radius:999px;";
    overlay.appendChild(counterEl);
    window.addEventListener("resize", placeNav);
    overlay.addEventListener("click", (event) => {
      if (Date.now() < suppressClickUntil) return;
      if (event.target === overlay) close();
    });
    overlay.addEventListener(
      "wheel",
      (event) => {
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        const rawDx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
        const dx = normalizeWheelDelta(rawDx, event.deltaMode);
        const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);
        if (urls.length > 1 && dx !== 0 && !event.shiftKey && Math.abs(dx) <= Math.abs(dy) * 1.25) {
          lightboxWheelPager.touch();
        }
        if (urls.length > 1 && dx !== 0 && (event.shiftKey || Math.abs(dx) > Math.abs(dy) * 1.25)) {
          const dir = lightboxWheelPager.feed(dx, Date.now(), event.deltaMode !== 0);
          if (dir !== 0) step(dir);
          return;
        }
        const zoomStep = Math.max(-0.3, Math.min(0.3, -dy * 15e-4));
        scale = Math.min(6, Math.max(0.3, scale + zoomStep));
        scale = Math.round(scale * 100) / 100;
        if (Math.abs(scale - 1) < 0.01) scale = 1;
        applyTransform();
      },
      { passive: false }
    );
    overlay.addEventListener("pointerdown", (event) => {
      if (!imgEl) return;
      if (event.isPrimary === false || event.button !== 0) return;
      if (drag) return;
      event.preventDefault();
      drag = { x: event.clientX, y: event.clientY, tx: tx2, ty, pointerId: event.pointerId };
      try {
        overlay?.setPointerCapture(event.pointerId);
      } catch {
      }
    });
    const isDragPointer = (event) => !!drag && (drag.pointerId === void 0 || event.pointerId === void 0 || event.pointerId === drag.pointerId);
    overlay.addEventListener("pointermove", (event) => {
      if (!drag || !isDragPointer(event)) return;
      tx2 = drag.tx + (event.clientX - drag.x);
      ty = drag.ty + (event.clientY - drag.y);
      applyTransform();
    });
    overlay.addEventListener("pointercancel", (event) => {
      if (!isDragPointer(event)) return;
      drag = null;
      if (scale <= 1.01) reset();
    });
    overlay.addEventListener("pointerup", (event) => {
      if (drag && !isDragPointer(event)) return;
      if (drag && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 10) {
        suppressClickUntil = Date.now() + 400;
      }
      if (drag && scale <= 1.01 && urls.length > 1) {
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          drag = null;
          suppressClickUntil = Date.now() + 400;
          step(dx < 0 ? 1 : -1);
          return;
        }
      }
      drag = null;
      if (scale <= 1.01) reset();
    });
    const focusInScriptUi = (event) => {
      const inUi = (node) => {
        if (!(node instanceof Element)) return false;
        if (node.closest("#omx-top")) return true;
        const rootEl = node.closest("#omx-root");
        if (!rootEl) return false;
        const panelEl = rootEl.querySelector(".omx-panel");
        return !!panelEl && !panelEl.hidden;
      };
      return inUi(event.target) || inUi(document.activeElement);
    };
    document.addEventListener(
      "keydown",
      (event) => {
        if (!overlay || overlay.hidden) return;
        if (focusInScriptUi(event)) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (/^F\d{1,2}$/.test(event.key)) return;
        const intercept = () => {
          event.preventDefault();
          event.stopImmediatePropagation();
        };
        if (event.key === "Escape") {
          intercept();
          close();
        } else if (event.key === "Tab") {
          intercept();
          const focusables = [closeBtn, prevBtn, nextBtn].filter(
            (b) => !!b && !b.hidden
          );
          const order = [overlay, ...focusables];
          const current = order.indexOf(document.activeElement);
          const nextIndex = event.shiftKey ? current <= 0 ? order.length - 1 : current - 1 : current < 0 || current >= order.length - 1 ? 0 : current + 1;
          order[nextIndex].focus();
        } else if (event.key === "r" || event.key === "R") {
          intercept();
          rot = (rot + 90) % 360;
          applyTransform();
        } else if (event.key === "0") {
          intercept();
          reset();
        } else if (event.key === "ArrowLeft") {
          intercept();
          step(-1);
        } else if (event.key === "ArrowRight") {
          intercept();
          step(1);
        } else if ((event.key === "Enter" || event.key === " ") && event.target instanceof Element && overlay.contains(event.target) && event.target.closest("button")) {
          return;
        } else {
          intercept();
        }
      },
      true
    );
    document.addEventListener(
      "keyup",
      (event) => {
        if (!overlay || overlay.hidden) return;
        if (focusInScriptUi(event)) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        if (event.target instanceof Element && overlay.contains(event.target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true
    );
    window.addEventListener("popstate", () => close());
    document.body.appendChild(overlay);
  }
  function open2(list, start2) {
    ensure();
    if (!overlay) return;
    urls = list;
    index = Math.max(0, Math.min(start2, list.length - 1));
    reset();
    show();
    if (overlay.hidden) {
      const active = document.activeElement;
      restoreFocusTo = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    overlay.hidden = false;
    drag = null;
    lightboxWheelPager.reset();
    if (hintEl) hintEl.textContent = HINT_TEXT;
    placeNav();
    overlay.focus({ preventScroll: true });
  }
  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    drag = null;
    const target = restoreFocusTo;
    restoreFocusTo = null;
    if (target && target.isConnected) {
      try {
        target.focus({ preventScroll: true });
      } catch {
      }
    }
  }
  function imagesOf(article) {
    return [
      ...new Set(
        postImagesOf(article).filter((img) => !isVideoPoster(img)).map((img) => withMediaName(img.src, "orig")).filter(Boolean)
      )
    ];
  }
  function isLightboxFrameClickExcluded(target) {
    if (target.closest(
      'button, a, [role="button"], [role="group"], [data-omx-skip-capture]'
    )) {
      return true;
    }
    const link = target.closest('[role="link"]');
    if (!link) return false;
    const article = target.closest(ARTICLE_SELECTOR);
    return !article || mediaScopeOf(article, link) !== article;
  }
  var historyNavInstalled = false;
  function installHistoryNavClose() {
    if (historyNavInstalled) return;
    historyNavInstalled = true;
    const closeModals = () => {
      try {
        close();
        closeTweetPopupOnNavigation();
        document.querySelector(".omx-inline-menu")?.remove();
      } catch {
      }
    };
    const wrap = (name) => {
      const original = history[name];
      if (typeof original !== "function" || original.__omxNavClose) return;
      const wrapped = function(state, title, url) {
        const before = location.pathname + location.search;
        const beforePath = location.pathname;
        const result = original.call(this, state, title, url);
        const routeChanged = name === "pushState" ? location.pathname + location.search !== before : location.pathname !== beforePath;
        if (routeChanged) closeModals();
        return result;
      };
      wrapped.__omxNavClose = true;
      try {
        history[name] = wrapped;
      } catch {
      }
    };
    wrap("pushState");
    wrap("replaceState");
  }
  function startLightbox() {
    installHistoryNavClose();
    let drag2 = null;
    let suppressCarouselClickUntil = 0;
    document.addEventListener("dragstart", (event) => {
      const target = event.target;
      if (target.closest?.(".omx-media-frame.omx-multi-photo, .omx-media-shell.omx-multi-photo")) {
        event.preventDefault();
      }
    }, true);
    document.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      if (!getSettings().enabled) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('button, [role="button"], .omx-inline-btn, video')) return;
      const article = target.closest(ARTICLE_SELECTOR);
      if (!article || target.closest(".omx-tweet-popup, .omx-lightbox")) return;
      const scope = mediaScopeOf(article, target);
      const container = carouselContainerOf(scope);
      if (!container || !container.contains(target)) return;
      if (container.scrollWidth - container.clientWidth <= 4) return;
      drag2 = { container, scope, startX: event.clientX, startScroll: container.scrollLeft, moved: false };
      container.style.scrollSnapType = "none";
    }, true);
    document.addEventListener("pointermove", (event) => {
      if (!drag2) return;
      const dx = event.clientX - drag2.startX;
      if (!drag2.moved && Math.abs(dx) < 8) return;
      drag2.moved = true;
      drag2.container.scrollLeft = drag2.startScroll - dx;
      event.preventDefault();
    }, true);
    const endDrag = () => {
      if (!drag2) return;
      const { container, scope, moved } = drag2;
      drag2 = null;
      container.style.scrollSnapType = "";
      if (!moved) return;
      suppressCarouselClickUntil = Date.now() + 400;
      const max = container.scrollWidth - container.clientWidth;
      container.scrollLeft = Math.max(0, Math.min(max, container.scrollLeft));
      void scope;
    };
    document.addEventListener("pointerup", endDrag, true);
    document.addEventListener("pointercancel", endDrag, true);
    document.addEventListener("click", (event) => {
      if (Date.now() > suppressCarouselClickUntil) return;
      suppressCarouselClickUntil = 0;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    const carouselPagers = /* @__PURE__ */ new WeakMap();
    const nativeViewerPager = new WheelGesturePager();
    const pagerFor = (el) => {
      let pager = carouselPagers.get(el);
      if (!pager) {
        pager = new WheelGesturePager();
        carouselPagers.set(el, pager);
      }
      return pager;
    };
    let lastCarouselPageAt = 0;
    let lastCarouselContainer = null;
    document.addEventListener(
      "wheel",
      (event) => {
        if (!getSettings().enabled) return;
        if (event.ctrlKey || event.metaKey) return;
        const rawDx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
        const dx = normalizeWheelDelta(rawDx, event.deltaMode);
        const dy = normalizeWheelDelta(event.deltaY, event.deltaMode);
        if (!dx) return;
        const horizontal = event.shiftKey || Math.abs(dx) > Math.abs(dy) * 1.25;
        if (!horizontal) {
          nativeViewerPager.touch();
          if (Date.now() - lastCarouselPageAt > 2e3) return;
          const tailTarget = event.target;
          if (!(tailTarget instanceof Element)) return;
          if (lastCarouselContainer?.contains(tailTarget)) {
            pagerFor(lastCarouselContainer).touch();
          }
          return;
        }
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(".omx-lightbox")) return;
        const nativeList = target.closest('[role="dialog"] [role="list"]');
        if (nativeList && /\/(photo|video)\/\d+/.test(location.pathname) && nativeList.querySelectorAll(':scope > [role="listitem"]').length >= 2 && nativeList.querySelector('img[src*="pbs.twimg.com/media/"], video')) {
          event.preventDefault();
          event.stopPropagation();
          const dir2 = nativeViewerPager.feed(dx, Date.now(), event.deltaMode !== 0);
          if (dir2 !== 0) {
            const dialog = nativeList.closest('[role="dialog"]');
            const active = document.activeElement;
            const activeUsable = active instanceof Element && dialog?.contains(active) && !active.closest('input, textarea, [contenteditable="true"]');
            const dispatchTarget = activeUsable ? active : dialog ?? nativeList;
            const keyEvent = new KeyboardEvent("keydown", {
              key: dir2 > 0 ? "ArrowRight" : "ArrowLeft",
              code: dir2 > 0 ? "ArrowRight" : "ArrowLeft",
              bubbles: true,
              cancelable: true
            });
            const keyCode = dir2 > 0 ? 39 : 37;
            Object.defineProperty(keyEvent, "keyCode", { value: keyCode });
            Object.defineProperty(keyEvent, "which", { value: keyCode });
            dispatchTarget.dispatchEvent(keyEvent);
          }
          return;
        }
        const article = target.closest(ARTICLE_SELECTOR);
        if (!article) return;
        const scope = mediaScopeOf(article, target);
        const container = carouselContainerOf(scope);
        if (!container || !container.contains(target)) return;
        const max = container.scrollWidth - container.clientWidth;
        if (max <= 4) return;
        event.preventDefault();
        event.stopPropagation();
        const pager = pagerFor(container);
        const dir = pager.feed(dx, Date.now(), event.deltaMode !== 0);
        if (dir === 0) return;
        lastCarouselPageAt = Date.now();
        lastCarouselContainer = container;
        if (dir > 0 && container.scrollLeft >= max - 4) return;
        if (dir < 0 && container.scrollLeft <= 4) return;
        scrollCarousel(scope, dir);
      },
      { capture: true, passive: false }
    );
    onSettingsChange((settings) => {
      if (!settings.enabled || !settings.download.lightbox) close();
    });
    document.addEventListener(
      "click",
      (event) => {
        const settings = getSettings();
        if (!settings.enabled || !settings.download.lightbox) return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const target = event.target;
        const arrowArticle = target.closest(ARTICLE_SELECTOR);
        if (arrowArticle && !target.closest(".omx-tweet-popup")) {
          {
            const dot = carouselDotAt(arrowArticle, event.clientX, event.clientY);
            const arrow = dot ? null : carouselArrowAt(arrowArticle, event.clientX, event.clientY);
            if (dot || arrow) {
              const scope = mediaScopeOf(arrowArticle, (dot ?? arrow).el);
              const paged = dot ? scrollCarouselTo(scope, dot.index) : scrollCarousel(scope, arrow.dir);
              const control = (dot ?? arrow).el;
              if (paged || !(target === control || control.contains(target))) {
                event.preventDefault();
                event.stopImmediatePropagation();
                return;
              }
            }
          }
        }
        if (isVideoTarget(target)) return;
        let img = target.closest?.("img");
        if (!img || !isPostImage(img)) {
          if (isLightboxFrameClickExcluded(target)) return;
          const ownLinkShell = target.closest('[role="link"]');
          const frame = target.closest?.('.omx-media-frame, [data-testid="tweetPhoto"]') ?? (ownLinkShell && !ownLinkShell.querySelector(
            '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal'
          ) ? ownLinkShell : null);
          if (!frame || frame.querySelector(".x-engagement-button")) return;
          if (frame.querySelector("video")) return;
          const candidates = Array.from(frame.querySelectorAll("img")).filter(
            (el) => isPostImage(el) && !isVideoPoster(el)
          );
          img = candidates.find((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
          }) ?? candidates.map((el) => {
            const r = el.getBoundingClientRect();
            const dx = r.left + r.width / 2 - event.clientX;
            const dy = r.top + r.height / 2 - event.clientY;
            return { el, dist: dx * dx + dy * dy };
          }).sort((a, b) => a.dist - b.dist)[0]?.el ?? null;
        }
        if (!img || !isPostImage(img) || isVideoPoster(img)) return;
        const anchor = img.closest("a[href]");
        if (anchor) {
          const href = anchor.getAttribute("href") || "";
          if (!/\/photo\/|\/status\//.test(href)) return;
        }
        const article = img.closest(ARTICLE_SELECTOR);
        if (!article) return;
        const list = imagesOf(mediaScopeOf(article, img));
        if (list.length === 0) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const start2 = Math.max(0, list.indexOf(withMediaName(img.src, "orig")));
        open2(list, start2);
      },
      true
    );
  }

  // src/main.ts
  function registerMenus() {
    if (typeof GM_registerMenuCommand !== "function") return;
    const version = typeof GM_info !== "undefined" && GM_info?.script?.version || "0.1.0";
    GM_registerMenuCommand(`版本 v${version} · 检查更新`, () => checkForUpdate(toast));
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
    startEyeCare();
    startCustomJs();
    startXTweaks();
    startInlineButtons();
    startHotkeys();
    startLongPress();
    startLightbox();
    startTweetPopup();
    registerMenus();
    bindHotkey();
  }
  onReady(start);
})();
