# Oh My X

[![Version](https://img.shields.io/badge/version-0.9.7-blue)](https://github.com/wahaha1024/oh-my-x)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![GitHub stars](https://img.shields.io/github/stars/wahaha1024/oh-my-x)](https://github.com/wahaha1024/oh-my-x/stargazers)
[![Tampermonkey](https://img.shields.io/badge/Tampermonkey-ready-green)](https://www.tampermonkey.net/)

一个让 X（Twitter）更好刷的油猴脚本：点帖子直接弹窗看详情，不用跳转；广告和黄推自动消失；三栏宽度、图片大小随便调；看过的帖子留在本地，随时搜得到。

> 如果你觉得 X 的时间线越来越挤、广告越来越多、图片大得占满一屏，Oh My X 就是为你写的。

## 一键安装

### [👉 点击安装 Oh My X](https://cdn.jsdelivr.net/gh/wahaha1024/oh-my-x@gh-pages/oh-my-x.user.js)

先装 [Tampermonkey](https://www.tampermonkey.net/)（Chrome / Edge 推荐），点上面的链接，油猴弹出安装页后点安装就行。脚本头的 `@updateURL` 指向 `gh-pages`，之后推送新版本会自动被油猴检测到。

备用安装链接（GitHub Raw）：`https://raw.githubusercontent.com/wahaha1024/oh-my-x/gh-pages/oh-my-x.user.js`

## 截图

![设置面板](docs/preview.png)

*设置面板（本地 mock 渲染，仅展示面板样式）。*

![悬浮徽标](docs/badge-hover.png)

*左下角的圆形 X 徽标：点它或按 `Alt + X` 打开面板，可拖到任意位置。*

![宽栏布局](docs/layout-hidden.png)

*隐藏右栏后，中栏铺满，正文和图片都有地方伸展。*

## 亮点

- **点帖子，弹窗看详情**：点推文正文直接弹窗显示完整内容，不用跳页面，回来也不用重新找位置；点图片进灯箱，点回复照常回。
- **广告和黄推，自动消失**：数据源层去掉推广与黄推，DOM 层再兜底；三档强度、白名单、屏蔽词都能调，还能隐藏「为你」时间线、Grok 推文和推荐内容。
- **图片想多小就多小**：默认只显示一半大，滑杆或直接输百分比（比如 45%）都行，多图也不挤。
- **三栏随便调**：左 264 / 中 655 / 右 306 起步，拖分割线、输数字都行；中栏能自适应铺满，左右栏也能隐藏。
- **护眼滤镜**：绿、暖黄、暗黑三色，浓度可调，晚上刷也不晃眼。
- **看过的帖子，留在本地**：自动记录时间线出现过的帖子，存浏览器 IndexedDB 里不上传；按作者、正文、备注搜，收藏、置顶、备注都行。
- **一键存媒体、截帖子**：帖子操作栏点一下就能下图片 / 视频 / GIF，也能把帖子截成图。
- **爱折腾的自己改**：内置自定义 JS / CSS，改完立即生效，不用每次更新插件。

## 功能一览

- **阅读排版**：正文字号、行高、字体、正文宽度可调；内置「阅读模式 / 极简模式 / 默认」预设一键切换；设置可导入导出。
- **本地帖子记录**：自动记录时间线里出现过的帖子（作者、正文、媒体、来源），保存在浏览器 IndexedDB，不上传。
- **搜索与整理**：按作者 / 正文 / 备注搜索；收藏、置顶、备注；筛选「快速消失」「有备注」；导出 / 导入 JSON 备份。
- **过滤净化**：数据源层移除推广与黄推，DOM 层兜底；支持白名单、屏蔽词、排除词与三档过滤强度。可隐藏「为你」时间线并默认「正在关注」+ 最新、隐藏 Grok 推文、隐藏推荐内容。
- **媒体下载**：帖子操作栏注入下载按钮，支持图片 / 视频 / GIF，可配置文件名模板；长按选择模式预留。
- **帖子截图**：基于 `dom-to-image-more` 3.3.0，导出 PNG / JPEG，可调倍率。
- **布局调节**：可视化三栏预览，拖两根分割线调左 / 中 / 右占比，左右可隐藏；左栏贴边、正文跟随、隐藏右栏后可调右侧留白；另有导航密度、隐藏互动数字、图片缩放。
- **极简浮层**：可拖动的圆形徽标（半透明、悬停显示），初始在右上角，避开左下账号栏和右下 X 自带按钮；点击或 `Alt + X` 打开面板。

## 使用

| 操作 | 方式 |
| --- | --- |
| 打开 / 关闭面板 | 点击右下角徽标，或 `Alt + X` |
| 弹窗看帖子详情 | 点推文正文（不跳转） |
| 下载帖子媒体 | 帖子操作栏的 `⤓` 按钮 |
| 保存帖子截图 | 帖子操作栏的 `⎙` 按钮 |
| 查看记录 | 面板 →「记录」 |
| 调整设置 | 面板 →「设置」 |

## 设置说明

### 阅读排版

- **正文字号**（13–22px）、**行高**（1.3–2.2）、**正文字体**（系统 / 苹方 / 微软雅黑 / Noto / 衬线）、**正文宽度**（420–900px）。
- 只作用于推文正文，不改用户名和按钮；正文宽度独立于栏宽，调中栏宽度时若两者相等会自动联动。
- 顶部工具条提供：设置搜索、**预设**（阅读模式 / 极简模式 / 默认）、**导出 / 导入设置**。

### 过滤净化

- **过滤强度**：
  - 保守：关键词 + 明确联系方式 + 账号特征同时命中才隐藏。
  - 标准：默认档，平衡误杀与漏放。
  - 激进：关键词命中即隐藏。
- **白名单**：每行一个 `@handle`，白名单账号永不隐藏。
- **屏蔽词 / 排除词**：每行一个，命中正文或账号名即隐藏。

### 布局调节

布局调节默认关闭。开启后，设置面板里会有一个模拟 X 三栏的迷你预览，并提供细粒度控制：

- **拖拽分割线**：在迷你预览里拖动两根线，相邻两栏此消彼长地调整占比。
- **三栏独立宽度**：左 / 中 / 右各有独立滑杆（左 160–500、中 400–1400、右 160–700），可不受比例约束单独精调。
- **整体对齐**：左对齐或居中（居中时三栏整体在窗口内水平居中）。
- **正文最大宽度**：主列可以比正文宽，正文在列内居中留白。
- **图片全宽 / 图片缩放**：图片可撑满主列，或用缩放滑杆调大小（10%–160%，也可直接输百分比）。
- **正文宽度联动**：调中栏宽度时正文文本自动跟随重排；单独调「正文最大宽度」可让正文窄于主列并居中。
- **隐藏左 / 右栏**：设置里有明确的「隐藏左侧栏」「隐藏右侧栏」开关。隐藏右栏后，编辑器仍保留右侧分割线，拖动它即可调节「正文右侧到页面右边的距离」；中栏会自动扩展。
- **导航密度**（默认 / 舒适 / 紧凑）、**隐藏互动数字**。

左侧导航默认贴窗口左边，中栏紧随其后。X 的 DOM 结构会随版本变化，若某栏宽度不生效，属于选择器需要跟进，不是设置本身的问题。

### 文件名模板

默认 `{author}_{postId}_{index}`，可用变量：

| 变量 | 含义 |
| --- | --- |
| `{author}` | 作者 handle |
| `{postId}` | 帖子 ID |
| `{index}` | 媒体序号，从 1 开始 |
| `{kind}` | `image` / `video` / `gif` |
| `{date}` | 抓取日期 `YYYY-MM-DD` |

## 最近更新

- **v0.9.7**：图片默认 50%，缩放比例可直接输数字（10%–160%）。
- **v0.9.6**：图片居中、弹窗头部去重、历史页正文铺满中栏。
- **v0.9.5**：点帖子弹窗看详情（不跳转）、图片默认 70%。
- **v0.9.4**：自定义 JS 改走页面 nonce 注入（修 X 的 CSP 拦截）、历史页样式同步。
- **v0.9.3**：护眼滤镜（绿 / 暖黄 / 暗黑）。
- **v0.9.2**：自定义 JS 独立标签页。
- **v0.9.1**：图片默认 85%。
- **v0.9.0**：自定义 JS / CSS 调试。

## 开发

```bash
npm install
npm run build      # 构建 dist/oh-my-x.user.js
npm run watch      # 监听构建
npm run typecheck  # 类型检查
npm test           # 单元测试
npm run check      # 类型检查 + 构建 + 语法检查 + 测试
```

### 发布流程

- `main` 分支只保留源码，`dist/` 不进仓库。
- 推送到 `main` 后，GitHub Actions（`.github/workflows/build.yml`）会自动 typecheck、测试、构建，并把 `oh-my-x.user.js` 部署到 `gh-pages` 分支。
- 发布新版本：

```bash
npm run release   # patch 版本 +1，同步脚本头 @version，提交并推送，CI 自动构建
```

油猴通过脚本头的 `@updateURL` 比对 `@version`，在检查周期内提示更新。

### 目录结构

```
src/
  main.ts               启动编排
  globals.d.ts          GM_* API 与 unsafeWindow 声明
  core/
    types.ts            共享类型
    config.ts           设置 schema、默认值、持久化与订阅
    i18n.ts             中英界面文案
    utils.ts            DOM / 时间 / 文件名工具
    store.ts            IndexedDB 帖子库
    network.ts          XHR / fetch 钩子、推文解析、黄推评分
    styles.ts           设计 token、面板样式、布局 CSS
  features/
    filter.ts           广告 / 黄推 / 自定义词过滤
    download.ts         媒体提取与下载
    screenshot.ts       dom-to-image-more 截图
    layout.ts           布局调节
    posts.ts            采集落库与快速消失标记
  ui/
    overlay.ts          徽标、面板、标签页、toast
    posts-view.ts       记录列表
    settings-view.ts    设置表单
    inline.ts           帖子内联按钮
  vendor/
    dom-to-image-more.ts   vendored 3.3.0（MIT），转为 ESM
scripts/
  build.mjs             esbuild 打包，注入 userscript 头
  test.mjs              构建测试产物并运行 node:test
tests/
  core.test.ts          纯函数测试
  spam.test.ts          黄推评分测试
```

### 设计取向

界面按「仪表盘工具」而非「落地页」设计：

- 层级靠 1px 细线、字重和留白，不靠阴影或卡片堆叠。
- 只用一种强调色（琥珀），状态色仅用于成功 / 警告 / 危险。
- 数字使用等宽字形，时间与计数对齐。
- 动效只用于状态变化（面板开合、toast），并尊重 `prefers-reduced-motion`。
- 深色 / 亮色两套 token，跟随系统或手动切换。

## 已知限制

- X 的 GraphQL 响应结构随时可能变化，推文解析以 `__typename === "Tweet"` 递归查找，结构大改时需要调整。
- 截图依赖 `dom-to-image-more` 对跨域图片的处理，部分视频封面可能降级为占位图。
- ZIP 打包开关已预留，当前版本逐个下载。
- 布局调节使用 CSS 覆盖，X 改版后选择器可能需要更新。

## 致谢

实现思路参考了以下项目与脚本（均为 MIT）：

- [BetterX](https://github.com/Iskongkongyo/BetterX) — 模块划分、采集与面板组织方式。
- [Control Panel for Twitter](https://github.com/insin/control-panel-for-twitter) — 导航密度、隐藏互动指标、默认「正在关注」与隐藏「为你」时间线、Grok 过滤的选择器与思路。
- [X黄推机器人隐藏器](https://greasyfork.org/zh-CN/scripts/570683) — 黄推评分、白名单与账号特征思路。
- [X (Twitter) 黄推清道夫](https://greasyfork.org/zh-CN/scripts/588348) — DOM-only 隐藏与风险原因。
- [X/Twitter Clean-up & Wide Layout Display](https://greasyfork.org/zh-CN/scripts/545419) — 界面净化、侧栏控制与时间线加宽。
- [Azuki 的 X/Twitter 媒体批量下载器](https://greasyfork.org/zh-CN/scripts/528890) — 单帖详情补取媒体地址。
- [微博/X图片批量下载器](https://github.com/gbandszxc/weibo-image-downloader) — 长按选择下载与文件名模板。
- [X Post Screenshot](https://github.com/PYUDNG/x-post-screenshot) — 截图入口与资源处理。
- [dom-to-image-more](https://github.com/1904labs/dom-to-image-more) — 截图核心库。

## 许可证

MIT。
