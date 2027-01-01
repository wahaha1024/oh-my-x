import { getSettings, onSettingsChange } from '../core/config';
import { detectXTheme } from '../core/styles';
import { throttle } from '../core/utils';

const STYLE_ID = 'omx-tweaks-style';

/**
 * X-level UI tweaks modeled on Control Panel for Twitter:
 * - nav density (comfortable / compact)
 * - hide interaction counts under tweets
 * - hide suggested-content refill (profile sidebar)
 * - default the home timeline to "Following" and hide the "For you" tab
 * Grok tweets are handled in features/filter.ts (DOM query on the tweet).
 */
const CSS = `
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

const FOR_YOU_RE = /^(For you|为你|為你|为你推荐|推薦|推荐|おすすめ|추천)/i;

function installCss(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);
}

function switchToFollowing(): void {
  const s = getSettings();
  if (!s.enabled || !s.filter.hideForYouTimeline) return;
  if (location.pathname !== '/home' && location.pathname !== '/') return;
  // Home can have several tab lists (timeline tabs + custom lists). Handle each
  // list independently so the "next" tab never crosses into another list.
  for (const list of document.querySelectorAll<HTMLElement>('div[role="tablist"]')) {
    const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
    const forYou = tabs.find((tab) => FOR_YOU_RE.test((tab.textContent || '').trim()));
    if (!forYou) continue;
    forYou.setAttribute('data-omx-foryou', '1');
    if (forYou.getAttribute('aria-selected') === 'true') {
      const index = tabs.indexOf(forYou);
      const next = tabs[index + 1] ?? tabs[index - 1];
      if (next && next !== forYou) next.click();
    }
    break;
  }
}

const COUNT_TEXT_RE = /^[\d][\d,.]*\s*[KkMm万億亿]?$/;

/**
 * Tag the numeric count leaves inside engagement buttons (and the
 * views link) so hide-metrics can hide just the numbers. A count
 * leaf is an element with no element children whose whole text is
 * a count like "97", "1.2万" or "12.3K". Icons (svg) and labels are
 * untouched; aria-labels keep the counts.
 */
function tagMetricCounts(): void {
  const s = getSettings();
  if (!s.enabled || !s.layout.hideMetrics) return;
  const bars = new Set(
    document.querySelectorAll<HTMLElement>(
      ':is([role="article"], article[data-testid="tweet"]) [role="group"]',
    ),
  );
  for (const bar of bars) {
    if (!bar.querySelector('.x-engagement-button')) continue;
    for (const el of bar.querySelectorAll<HTMLElement>('button *, a[href*="/analytics"] *')) {
      if (el.children.length !== 0) continue;
      if (el.classList.contains('omx-metric-count')) continue;
      if (el.classList.contains('x-animated-count-visual')) continue;
      if (COUNT_TEXT_RE.test((el.textContent || '').trim())) {
        el.classList.add('omx-metric-count');
      }
    }
  }
}

function tagMainNav(): void {
  // The main nav is the nav with the most links (footer nav has
  // fewer); tagging it makes nav-density/focus rules work in any
  // UI language, not just zh/en aria-labels.
  let best: HTMLElement | null = null;
  let bestCount = 0;
  for (const nav of document.querySelectorAll<HTMLElement>('nav')) {
    const count = nav.querySelectorAll('a').length;
    if (count > bestCount) {
      best = nav;
      bestCount = count;
    }
  }
  for (const nav of document.querySelectorAll<HTMLElement>('nav.omx-main-nav')) {
    if (nav !== best) nav.classList.remove('omx-main-nav');
  }
  if (best && bestCount >= 5) best.classList.add('omx-main-nav');
}


/**
 * Tag profile banner/avatar wrappers by geometry, not DOM depth.
 * Guards: wrapper must contain no tablist/heading/button and no
 * visible text (info containers fail all three), so tagging can
 * never pin the info block. The negative-margin ancestor (the
 * avatar pull-up, %-of-column in native CSS) is tagged wherever
 * it sits in the chain.
 */
function tagProfileHeader(): void {
  try {
    if (document.documentElement.dataset.omxRoute !== 'profile') return;
    const main = document.querySelector('main');
    if (!main) return;
    const bare = (el: Element): boolean =>
      !el.querySelector('[role="tablist"], h1, h2, button, [role="button"], nav, form, input')
      && !(el.textContent || '').trim();
    // Early tagging can hit a still-empty shell container that
    // later fills with the whole profile; untag anything that
    // is no longer bare on every pass.
    for (const el of main.querySelectorAll(
      '.omx-profile-banner-wrap, .omx-profile-avatar-wrap, .omx-profile-avatar-pull')) {
      if (!bare(el)) {
        el.classList.remove(
          'omx-profile-banner-wrap', 'omx-profile-avatar-wrap', 'omx-profile-avatar-pull');
      }
    }
    const banner = main.querySelector('a[href*="/header_photo"], img[src*="profile_banners/"]');
    let n: Element | null = banner;
    for (let i = 0; n && n !== main && i < 6; i++, n = n.parentElement) {
      if (n.tagName === 'DIV' && bare(n) && n.getBoundingClientRect().height > 210) {
        n.classList.add('omx-profile-banner-wrap');
      }
    }
    if (!banner) {
      // No-banner placeholder (old DOM has no bg-tertiary class):
      // first bare full-width tall box near the top.
      for (const el of main.querySelectorAll('div')) {
        const r = el.getBoundingClientRect();
        if (bare(el) && r.width > 500 && r.height > 210 && r.top + scrollY < 200
          && !el.querySelector('img, video, a')) {
          el.classList.add('omx-profile-banner-wrap');
          break;
        }
      }
    }
    const photo = [...main.querySelectorAll<HTMLAnchorElement>('a[href]')]
      .find((a) => /\/photo\/?(\?.*)?$/.test(a.getAttribute('href') || '')
        && !(a.getAttribute('href') || '').includes('/status/'));
    const avatarImg = photo?.querySelector('img')
      || [...main.querySelectorAll<HTMLImageElement>('img[src*="profile_images/"]')]
        .find((img) => !img.closest('[role="article"], article'));
    avatarImg?.classList.add('omx-profile-avatar-img');
    let m: Element | null = photo || avatarImg || null;
    for (let i = 0; m && m !== main && i < 8; i++, m = m.parentElement) {
      const cs = getComputedStyle(m as HTMLElement);
      if (parseFloat(cs.marginTop) < -80 && bare(m)) m.classList.add('omx-profile-avatar-pull');
      if (m.tagName === 'DIV' && bare(m)) {
        const r = m.getBoundingClientRect();
        if (r.width > 150 && r.height > 150 && r.width < innerWidth * 0.6) {
          m.classList.add('omx-profile-avatar-wrap');
        }
      }
    }
  } catch { /* profile tagging is best-effort */ }
}

function apply(): void {
  const s = getSettings();
  const root = document.documentElement;
  // Master switch: every tweak attribute goes to its inert value
  // (focus / hide-recommended / nav density / hide metrics / quote
  // dim / page theme / For-you hiding), and the unconditional
  // sticky-bar + banner rules key off data-omx-enabled.
  root.setAttribute('data-omx-enabled', s.enabled ? '1' : '0');
  if (!s.enabled) {
    root.setAttribute('data-omx-nav', 'default');
    root.setAttribute('data-omx-hide-metrics', '0');
    root.setAttribute('data-omx-hide-suggested', '0');
    root.setAttribute('data-omx-focus', '0');
    root.setAttribute('data-omx-quote', 'show');
    root.setAttribute('data-omx-page-theme', 'follow');
    for (const el of document.querySelectorAll('[data-omx-foryou]')) el.removeAttribute('data-omx-foryou');
    for (const el of document.querySelectorAll('.omx-metric-count')) el.classList.remove('omx-metric-count');
    for (const nav of document.querySelectorAll('nav.omx-main-nav')) nav.classList.remove('omx-main-nav');
    return;
  }
  tagMainNav();
  root.setAttribute('data-omx-nav', s.layout.navDensity);
  root.setAttribute('data-omx-hide-metrics', s.layout.hideMetrics ? '1' : '0');
  root.setAttribute('data-omx-hide-suggested', s.filter.hideSuggestedContent ? '1' : '0');
  root.setAttribute('data-omx-focus', s.reading.focusMode ? '1' : '0');
  root.setAttribute('data-omx-quote', s.filter.quoteTweets);
  root.setAttribute('data-omx-page-theme', s.reading.theme);
  tagMetricCounts();
  tagProfileHeader();
  if (!s.filter.hideForYouTimeline) {
    for (const el of document.querySelectorAll('[data-omx-foryou]')) el.removeAttribute('data-omx-foryou');
  } else {
    switchToFollowing();
  }
}

/** Anything the mutation tick actually needs to maintain? */
function tweaksNeedObserver(): boolean {
  const s = getSettings();
  if (!s.enabled) return false;
  // Profile header tagging must follow SPA navigation into a
  // profile even when every other tweak is at its default.
  return true;
}

/**
 * Republish X's background for the sticky bars. Overlay's
 * setTheme watches the shell elements that existed at startup;
 * after SPA navigation replaces main/header, a dark->light
 * flip mutated only the new nodes and --omx-x-bg stayed black
 * (residual black topbar). Watch html/body attributes here
 * (cheap, no subtree) plus the OS scheme, and re-detect from
 * the live main/aside/body backgrounds.
 */
function refreshXBg(): void {
  try {
    const x = detectXTheme();
    if (!x) return;
    const root = document.documentElement;
    if (root.dataset.omxXTheme !== x.theme) root.dataset.omxXTheme = x.theme;
    if (root.style.getPropertyValue('--omx-x-bg').trim() !== x.cssBackground) {
      root.style.setProperty('--omx-x-bg', x.cssBackground);
    }
    // Overlay's theme observer watches shell nodes from startup;
    // after SPA navigation replaces them, only this republish
    // sees the flip — sync the panel/badge theme too (auto only).
    if (getSettings().theme === 'auto') {
      for (const id of ['omx-root', 'omx-top']) {
        const el = document.getElementById(id);
        if (el && el.dataset.theme !== x.theme) el.dataset.theme = x.theme;
      }
    }
  } catch { /* theme republish is best-effort */ }
}

const SHOW_MORE_LABELS = ['显示更多', '顯示更多', 'Show more', 'もっと見る', '더 보기'];
function installShowMoreCollapse(): void {
  document.addEventListener('click', (event) => {
    try {
      const target = event.target as Element;
      const label = (target.getAttribute?.('aria-label') || target.textContent || '').trim();
      if (!SHOW_MORE_LABELS.includes(label)) return;
      const article = target.closest('article, [role="article"]');
      if (!article || article.closest('#omx-root, .omx-tweet-popup')) return;
      setTimeout(() => {
        const text = article.querySelector<HTMLElement>(
          '[data-testid="tweetText"], div[dir="auto"].text-body.font-normal, div[dir="auto"].text-body',
        );
        if (!text || text.parentElement?.querySelector(':scope > .omx-collapse-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'omx-collapse-btn';
        btn.textContent = '收起';
        btn.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          const collapsed = text.classList.toggle('omx-text-collapsed');
          btn.textContent = collapsed ? '展开' : '收起';
        });
        text.after(btn);
      }, 400);
    } catch { /* collapse affordance is best-effort */ }
  }, true);
}

export function startXTweaks(): void {
  installCss();
  installShowMoreCollapse();
  apply();
  refreshXBg();
  const queueXBg = throttle(refreshXBg, 150);
  const themeObserver = new MutationObserver(queueXBg);
  themeObserver.observe(document.documentElement, {
    attributes: true, attributeFilter: ['style', 'class'],
  });
  if (document.body) {
    themeObserver.observe(document.body, {
      attributes: true, attributeFilter: ['style', 'class'],
    });
  }
  window.matchMedia?.('(prefers-color-scheme: dark)')
    .addEventListener?.('change', queueXBg);

  const tick = throttle(() => {
    const s = getSettings();
    if (!s.enabled) return;
    if (s.layout.navDensity !== 'default' || s.reading.focusMode) tagMainNav();
    if (s.layout.hideMetrics) tagMetricCounts();
    if (s.filter.hideForYouTimeline) switchToFollowing();
    tagProfileHeader();
  }, 700);
  const observer = new MutationObserver(tick);
  let observing = false;
  const syncObserver = (): void => {
    apply();
    if (tweaksNeedObserver() && !observing) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      observing = true;
    } else if (!tweaksNeedObserver() && observing) {
      observer.disconnect();
      observing = false;
    }
  };
  syncObserver();
  onSettingsChange(syncObserver);
}
