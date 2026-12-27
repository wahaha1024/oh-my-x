/**
 * Tag media frames so the layout CSS can size them.
 *
 * Old DOM: a media frame owns the padding-bottom ratio spacer
 * (`:is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])`).
 * New DOM (rewritten web app, no data-testid): post images are
 * <img src="https://pbs.twimg.com/media/..."> and videos are
 * <video>, both inside an h-full/w-full ancestor chain ending at
 * a relative overflow-hidden container, e.g.
 *   img.h-full.w-full.object-cover
 *     ← a.block.h-full.w-full ← div.h-full.w-full
 *     ← div.relative.h-full.w-full ← div.relative.overflow-hidden
 *     ← div.flex.flex-col
 *   video.h-full.w-full
 *     ← div.relative.isolate.flex.aspect-video.h-full
 *     ← div[role="group"] ← div.relative.overflow-hidden.w-full
 *     ← div.flex.flex-col
 * Capping only the img (or its photo link) does NOT shrink the
 * layout box: every h-full ancestor keeps the uncapped height.
 * So each media element and every ancestor up to and including
 * the overflow-hidden layer gets .omx-media-cap (max-height in
 * CSS), stopping before the post root / flex-col container.
 *
 * The first overflow-hidden layer is NOT always the outermost
 * box that reserves space (verified live 2026-12-12, Windows B,
 * 1315px media column, imageScale 0.5, max-height 50vh): a video
 * post's outer div.group.relative.w-full.overflow-hidden aspect
 * container stayed 1315x1644 around a capped 657x539 frame
 * (1105px of blank), a multi-photo carousel's absolute inset-0
 * layer stayed 1315x1115 around a 644x537 frame, and link-card /
 * article-cover containers likewise kept full-width height around
 * the capped cover. So the chain keeps climbing past the first
 * overflow-hidden layer while ancestors are still media-only
 * shells (aspect / absolute / overflow-hidden / group-relative
 * containers holding no post text, header or action bar); those
 * outer shells get .omx-media-shell and the outermost one is the
 * frame (.omx-media-frame), so the width-scale rule applies once
 * at the true outer box and never compounds. object-fit: contain
 * letterboxes inside the capped box; no crop.
 *
 * Frames holding more than one photo (or belonging to a post with
 * several photos, i.e. grid cells) get .omx-multi-photo: narrowing
 * a multi-photo frame breaks its fixed-size cells, so the CSS
 * width-narrowing rule leaves them full width; the shared
 * overflow-hidden container is still capped (once — tagging is
 * set-based, so photos sharing a container never stack caps),
 * and each photo inside gets object-fit: contain.
 *
 * Aspect-synced sizing (v0.9.40, real-X phaseAB): width and height
 * must shrink together or the contain-fit media letterboxes inside
 * a distorted frame (16:9 video in a 455x427 / 910x427 box, height
 * pinned at the 50vh cap while width scaled independently; 13/14
 * layout-on videos were also mis-tagged multi because the poster
 * <img> inside [data-testid="tweetPhoto"] counted as a post photo
 * on top of the <video>). Each frame therefore carries its aspect
 * ratio as --omx-frame-ratio-num (w/h number) plus .omx-ratio-frame,
 * and the CSS caps frame width at max-height * ratio and derives
 * height from aspect-ratio, for single and multi frames alike: the
 * frame shrinks instead of letterboxing. Ratio sources, in order:
 * inline px w/h, padding-bottom spacer %, computed aspect-ratio on
 * the frame or a descendant media shell, <video> intrinsic size,
 * poster/img natural size. Multi frames only take container
 * sources (inline/spacer/computed): a slide's ratio is not the
 * carousel container's aspect. Unknown ratio leaves native sizing
 * (no distortion) and a once listener reclassifies when the media
 * metadata/poster arrives.
 *
 * Round 2 (real-X phaseAC, visually FAILED): the synced frame was
 * an inner absolute layer while the old-DOM player ancestors above
 * it (videoComponent / videoPlayer / placementTracking /
 * tweetPhoto / aspect spacer / role=presentation wrapper) stayed
 * untagged at full column size — frame shrank top-left inside an
 * 868x408 pale box, native controls anchored to the outer box,
 * popup portrait clone clipped by a 285x134 overflow-hidden
 * ancestor. The chain therefore climbs through every media-only
 * player ancestor (no post text / time link / engagement bar) so
 * the OUTERMOST box is the frame and every inner layer fills it;
 * controls anchored anywhere in that chain land inside the synced
 * box. Single-video frames sync to the video's intrinsic ratio
 * (a quote container's imposed 16:9 around a portrait video is
 * ours to resize once the spacer/presentation layer is the
 * frame); only when an ancestor we cannot resize (quote card /
 * content column holding chrome, with its own aspect) imposes the
 * box does the frame keep that aspect and the video/poster fill
 * it with object-fit: cover (.omx-cover-frame, crop like native,
 * no distortion, no bars). Multi grid/carousel cells likewise
 * cover-fill their cell; contain stays for single synced frames
 * and photos.
 *
 * Round 3 (real-X phaseAD residual): a detail mixed carousel's
 * slides are fixed-size (height-capped, aspect-derived widths:
 * 225 + 301px) inside a full-column 918px frame, so ~385px of
 * white space sat right of the slides with the native prev/next
 * arrows anchored at the frame edges in that white space, dead
 * (all slides visible, nothing to page). A multi frame with
 * carousel evidence (prev/next arrows or a scroll-x container)
 * whose slide extent is meaningfully narrower than the available
 * column therefore shrink-to-content: classify measures the slide
 * extent and tags the outermost frame .omx-fit-frame with
 * --omx-frame-fit-w (and --omx-frame-fit-h, so a ratio frame
 * keeps its height instead of deriving a shorter one from the
 * narrower width and scaling every slide down); CSS caps the
 * width at min(fit-w, 100%) and centres it. Photo grids have no
 * carousel evidence and their cells fill the frame (extent ==
 * frame width), scrollable carousels overflow the available
 * width, and %-sized slides are excluded (shrinking the frame
 * would shrink the slides and re-trigger a narrower fit every
 * pass) — all three keep the full-width frame. Arrows are tagged
 * .omx-arrow-hidden whenever the carousel cannot page (extent
 * fits the frame, no scroller overflow beyond the column, not
 * scrolled, no unrendered slides per the dot count) and restored
 * when it can. Measured px go stale on resize / image-size
 * settings changes, so layout.ts reclassifies (debounced) on
 * both; the verdict is stable under re-measurement because an
 * already-fit frame keeps its fit while the extent stays inside
 * the available column. PhaseAF: the first cut never triggered
 * on real X — X's ScrollSnap-List bleeds 32px past the column
 * (negative margins), and that bleed read as scroller paging
 * overflow; overflow is now measured past both the column and
 * the scroller's own viewport.
 */

import { ARTICLE_SELECTOR, COMMUNITY_NOTE_RE, POST_TEXT_SELECTOR, TRANSLATION_CHROME_RE, carouselArrowsOf, carouselDotsOf, hasContentTextOutsidePlayer, isLikelyVideoPoster, allPostImagesOf, isQuoteCard, mediaScopeOf, quotedRegionsOf, tweetIdOf, isPotentialScrollX, isVideoPoster, postElements } from '../core/dom';
import { textSignal } from '../core/utils';

const OLD_FRAME_SELECTOR =
  ':is(div, a):has(> div[style*="padding-bottom"]):has([data-testid="tweetPhoto"])';
const PHOTO_SELECTOR = '[data-testid="tweetPhoto"]';
const FRAME_CLASS = 'omx-media-frame';
const MULTI_CLASS = 'omx-multi-photo';
const CAP_CLASS = 'omx-media-cap';
const SHELL_CLASS = 'omx-media-shell';
const INLINE_CLASS = 'omx-inline-frame';
const SCROLL_X_CLASS = 'omx-scroll-x';
const RATIO_CLASS = 'omx-ratio-frame';
const COVER_CLASS = 'omx-cover-frame';
const POSTER_CLASS = 'omx-video-poster';
const FIT_CLASS = 'omx-fit-frame';
const ARROW_HIDDEN_CLASS = 'omx-arrow-hidden';
const QUOTE_CLASS = 'omx-quote-frame';
const QUOTE_BOX_CLASS = 'omx-quote-box-capped';
const QUOTE_BOX_W_VAR = '--omx-quote-box-w';
const THUMB_W_VAR = '--omx-thumb-w';
const FIT_W_VAR = '--omx-frame-fit-w';
const FIT_H_VAR = '--omx-frame-fit-h';
const PLAYER_SELECTOR =
  '[data-testid="videoComponent"], [data-testid="videoPlayer"], ' +
  '[data-testid="tweetPhoto"], [data-testid="placementTracking"]';
const RATIO_VAR = '--omx-frame-ratio-num';
// Pre-0.9.40 inline-px frames carried --omx-frame-ratio: "w / h";
// migrated to the numeric var, the old name is only cleaned up.
const LEGACY_RATIO_VAR = '--omx-frame-ratio';

/**
 * Guarded writes: classification runs on every mutation batch, so
 * a steady-state pass must write NOTHING. Unguarded
 * classList.remove() of an absent token still queues a class
 * mutation record (verified Firefox, phaseAG), and every style
 * write re-queues the article in layout.ts's observer — together
 * they kept reclassifying (and re-measuring) media forever.
 */
function addClass(el: HTMLElement, cls: string): void {
  if (!el.classList.contains(cls)) el.classList.add(cls);
}
function removeClass(el: HTMLElement, cls: string): void {
  if (el.classList.contains(cls)) el.classList.remove(cls);
}
function toggleClass(el: HTMLElement, cls: string, on: boolean): void {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}
function setVar(el: HTMLElement, name: string, value: string): void {
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
}
function removeVar(el: HTMLElement, name: string): void {
  if (el.style.getPropertyValue(name)) el.style.removeProperty(name);
}

/** Native-style read cache (scroll jank, 2026-12-20): computed
 *  aspect / overflow reads strip our classes and call
 *  getComputedStyle, invalidating style on every classify pass
 *  for the same recycled shells. The native verdict only
 *  depends on the element's non-omx classes + inline style, so
 *  cache by that signature; React recycling changes the
 *  signature and misses naturally. */
interface NativeStyleEntry {
  sig: string;
  aspect?: number | null;
  overflowHidden?: boolean;
  // isMediaShell's computed aspect/position, read with our own
  // aspect tags stripped (see withOwnAspectTagsStripped), so the
  // native sig alone is its validity key; slideIsRelativeSized's
  // flex signals.
  shellSig?: string;
  shellAspect?: boolean;
  position?: string;
  flexBasisPct?: boolean;
  flexGrow?: boolean;
}
const nativeStyleCache = new WeakMap<HTMLElement, NativeStyleEntry>();
const NATIVE_STYLE_PROPS =
  /^(?:aspect-ratio|overflow|overflow-.+|position|display|flex|flex-.+|scroll-snap-.+)$/;
function relevantStyle(style: string, props: RegExp): string {
  const kept: string[] = [];
  for (const part of style.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    if (props.test(prop)) kept.push(`${prop}:${part.slice(colon + 1).trim()}`);
  }
  return kept.join(';');
}
// Classes that can change aspect/overflow/position/display/flex
// verdicts. X churns state classes (hover/playing/focus) on shells
// constantly; keying caches on the full class list missed on every
// churn and strip/restored our tags to re-read computed style.
// Old-DOM r-* classes carry stylesheet semantics, so they stay.
const RELEVANT_CLASS =
  /^(?:[a-z-]+:)?(?:aspect-.+|overflow.*|absolute|relative|fixed|sticky|static|flex.*|grid.*|block|inline.*|hidden|basis-.+|grow.*|shrink.*|snap-.+|w-full|h-full|group|inset-.+|r-.+)$/;
function relevantClasses(el: Element): string {
  return Array.from(el.classList)
    .filter((c) => !c.startsWith('omx-') && RELEVANT_CLASS.test(c))
    .join(' ');
}
function nativeSig(el: HTMLElement): string {
  const cls = relevantClasses(el);
  // Only declarations that can change the cached verdicts
  // (aspect/overflow/position/flex). X churns width/height/top/
  // transform/opacity on shells every scroll frame; keying the
  // cache on the whole inline style missed constantly, and each
  // miss strip/restores our ratio/multi classes (2 class writes
  // + style invalidation) to re-read computed style.
  const style = relevantStyle(el.getAttribute('style') || '', NATIVE_STYLE_PROPS);
  // Computed aspect can also depend on viewport breakpoints and
  // root theme classes, neither in the element signature.
  const root = document.documentElement;
  // Exact viewport, not a bucket: a <100px resize can cross an X
  // breakpoint and change computed aspect/overflow, and the forced
  // post-resize pass must not hit a stale entry (Gemini audit
  // 2026-12-20). Cache misses only on actual viewport change.
  const vp = `${globalThis.innerWidth || 0}x${globalThis.innerHeight || 0}`;
  return `${cls}|${style}|${vp}|${root.className}`;
}
function nativeCacheEntry(el: HTMLElement): NativeStyleEntry {
  const sig = nativeSig(el);
  let entry = nativeStyleCache.get(el);
  if (!entry || entry.sig !== sig) {
    entry = { sig };
    nativeStyleCache.set(el, entry);
  }
  return entry;
}

/** Per-pass memo (scroll jank): one classify pass re-asks the same
 *  element the same question many times — capChainOf and
 *  isMediaShell both run hasContentTextOutsidePlayer (TreeWalker +
 *  getComputedStyle ancestor walks) on every chain ancestor, and
 *  isPosterImage (ancestor walks + subtree scans) runs per image
 *  per frame recount. Memoised only inside a pass; the DOM may
 *  change freely between passes. */
let classifyPass = 0;
let inClassifyPass = false;
interface PassMemo {
  pass: number;
  poster?: boolean;
  contentText?: boolean;
  shell?: Map<boolean, boolean>;
}
const passMemoCache = new WeakMap<Element, PassMemo>();
function passMemo(el: Element): PassMemo | null {
  if (!inClassifyPass) return null;
  let memo = passMemoCache.get(el);
  if (!memo || memo.pass !== classifyPass) {
    memo = { pass: classifyPass };
    passMemoCache.set(el, memo);
  }
  return memo;
}
function contentTextMemo(el: HTMLElement): boolean {
  const memo = passMemo(el);
  if (memo && memo.contentText !== undefined) return memo.contentText;
  const verdict = hasContentTextOutsidePlayer(el);
  if (memo) memo.contentText = verdict;
  return verdict;
}

/** Bounded intrinsic-ratio cache by media identity key: scrolling
 *  back up re-renders the same media in fresh elements, and the
 *  poster-natural ratio is stable per media id. FIFO-capped so a
 *  long session cannot grow it without bound. */
const MEDIA_RATIO_CACHE_CAP = 512;
const mediaRatioCache = new Map<string, number>();
function cachedMediaRatio(key: string | null): number | null {
  if (!key) return null;
  const ratio = mediaRatioCache.get(key);
  if (ratio === undefined) return null;
  mediaRatioCache.delete(key);
  mediaRatioCache.set(key, ratio);
  return ratio;
}
function rememberMediaRatio(key: string | null, ratio: number | null): void {
  if (!key || !ratio) return;
  mediaRatioCache.delete(key);
  mediaRatioCache.set(key, ratio);
  while (mediaRatioCache.size > MEDIA_RATIO_CACHE_CAP) {
    const oldest = mediaRatioCache.keys().next().value;
    if (oldest === undefined) break;
    mediaRatioCache.delete(oldest);
  }
}

/** Classification counters for perf verification (sim/unit tests).
 *  Mirrored to <html data-omx-classify-perf> only when the page
 *  sets localStorage omx-perf-debug=1, so production pays nothing. */
export const classifyPerf = {
  passes: 0, articles: 0, skipped: 0, frames: 0,
  fitVerdicts: 0, quoteVerdicts: 0, ratioVerdicts: 0,
};
function publishClassifyPerf(): void {
  try {
    if (localStorage.getItem('omx-perf-debug') !== '1') return;
    document.documentElement.dataset.omxClassifyPerf = JSON.stringify(classifyPerf);
  } catch {
    /* storage unavailable */
  }
}

// Link-card thumbnails and article covers are not post photos
// (card_img, not /media/), so postImagesOf misses them; their
// containers reserve the same full-width aspect height and leave
// the same blank around the capped cover, so they are classified
// as media too. Cover labels mirror tweetPopup's article markers.
const CARD_IMAGE_SELECTOR = 'img[src*="pbs.twimg.com/card_img/"]';
const ARTICLE_COVER_SELECTOR = [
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
  '[aria-label="लेख कवर छवि"]',
].join(', ');

/**
 * Is this <img> a video poster rather than a post photo, for media
 * counting? Thumb-path/alt posters (isVideoPoster) plus plain
 * /media/ ad/lazy posters recognised contextually
 * (isLikelyVideoPoster: sole post image in a container holding a
 * player / play control / duration badge). A carousel photo is
 * never a poster: isLikelyVideoPoster already stops at >1 post
 * images in the shared container, and a photo wrapped in its
 * /photo/ link is a slide even in a 1-photo + 1-video carousel
 * (where the shared track holds one post image and a <video>, so
 * the contextual check alone would claim the photo).
 */
function isPosterImage(img: HTMLImageElement): boolean {
  const memo = passMemo(img);
  if (memo && memo.poster !== undefined) return memo.poster;
  const verdict =
    isVideoPoster(img) ||
    (!img.closest('a[href*="/photo/"]') && isLikelyVideoPoster(img));
  if (memo) memo.poster = verdict;
  return verdict;
}

/**
 * Identity of a video medium from its poster/thumb URL (the thumb
 * id), for counting distinct media: X can render two poster <img>s
 * for one video (tweetPhoto poster + player poster, same thumb),
 * and max(videos, posters) then tallied a single 4:3 video as
 * multi in the timeline (full-column frame, fill 0.63, phaseAC
 * sid 2132826032260722818; the detail page, with one poster, was
 * correctly non-multi). Posters whose key matches a <video>'s
 * poster are that video; a poster with a different key is a
 * distinct lazy video; an unknown-key poster beside a video is
 * assumed to be its poster.
 */
function mediaIdentityKey(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(
    /(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb|media|card_img)\/([^/?#]+)/,
  );
  return m ? m[1].replace(/\.[a-z0-9]+$/i, '') : null;
}

function distinctVideoCount(
  videos: HTMLVideoElement[],
  posters: HTMLImageElement[],
): number {
  const videoKeys = new Set(
    videos
      .map((v) => mediaIdentityKey(v.getAttribute('poster') || v.poster))
      .filter((k): k is string => !!k),
  );
  const posterKeys = new Set<string>();
  let unknownPosters = 0;
  for (const img of posters) {
    const key = mediaIdentityKey(img.src || img.getAttribute('src'));
    if (key) posterKeys.add(key);
    else unknownPosters++;
  }
  let count = videos.length;
  // A <video> without a poster key claims one unmatched poster as
  // its own (poster attr absent / different URL namespace); only
  // posters beyond that are distinct lazy videos.
  let keylessVideos = videos.filter(
    (v) => !mediaIdentityKey(v.getAttribute('poster') || v.poster),
  ).length;
  for (const key of posterKeys) {
    if (videoKeys.has(key)) continue;
    if (keylessVideos > 0) keylessVideos--;
    else count++;
  }
  // Unknown-key posters only add media when no <video> exists yet
  // (lazy carousel); beside a video they are its poster.
  if (videos.length === 0) count += unknownPosters;
  return count;
}

function saneRatio(ratio: number): number | null {
  return Number.isFinite(ratio) && ratio >= 0.1 && ratio <= 10 ? ratio : null;
}

function parseAspectRatioValue(value: string): number | null {
  const v = (value || '').trim();
  if (!v || v === 'auto') return null;
  const parts = v.split('/').map((p) => parseFloat(p));
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return saneRatio(parts[0] / parts[1]);
  }
  return parts.length === 1 ? saneRatio(parts[0]) : null;
}

/**
 * Ratio from an inline padding-bottom spacer: "124.446%" or
 * "calc(77.4698% - 3.099px)" (new-DOM multi frames carry the
 * calc form; the px term is a gap correction worth <0.5% of the
 * box and is ignored). The new-DOM frame is itself the spacer
 * (relative h-0 + padding-bottom on the frame), and that % is
 * the composite container aspect — the stable, layout-free
 * ratio source. Inline style only, never a rendered-height
 * read, so the verdict cannot feed back into itself. The CSS
 * neutralises the spacer padding once this ratio is tagged
 * (.omx-ratio-frame in styles.ts): left standing, the % resolves
 * against the containing column, not the capped frame width,
 * and max-height cannot bound it (it caps the h-0 content box,
 * padding adds beyond) — frame 294x1198 around 366px images,
 * phaseAW.
 */
function spacerRatioOf(el: HTMLElement): number | null {
  const m = (el.style?.paddingBottom || '').match(/([\d.]+)%/);
  if (!m) return null;
  const pct = parseFloat(m[1]);
  return pct > 0 ? saneRatio(100 / pct) : null;
}

/** Computed aspect-ratio, ignoring our own .omx-ratio-frame rule:
 *  reading it back would self-lock a stale ratio when React
 *  recycles the node for different media. The class is restored
 *  immediately; the frame loop re-toggles it from the verdict. */
const OWN_ASPECT_CLASSES = [RATIO_CLASS, FIT_CLASS, QUOTE_CLASS];

/** Read computed style with every own tag that sets aspect-ratio
 *  stripped: ratio (var ratio), fit/quote (auto) and the thumb-w
 *  var (1/1). Stripping only the ratio class read back our own
 *  auto/1:1 on resize reclassification and cached it as native
 *  (audit B7). Tags are restored immediately. */
function withOwnAspectTagsStripped<T>(el: HTMLElement, read: () => T): T {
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

function computedAspectOf(el: HTMLElement): number | null {
  const entry = nativeCacheEntry(el);
  if (entry.aspect !== undefined) return entry.aspect;
  try {
    entry.aspect = withOwnAspectTagsStripped(el, () =>
      parseAspectRatioValue(getComputedStyle(el).aspectRatio || ''),
    );
  } catch {
    entry.aspect = null;
  }
  return entry.aspect;
}

const FRAME_MEDIA_SELECTOR =
  'video, img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"], ' +
  'img[src*="pbs.twimg.com/amplify_video_thumb/"], img[src*="pbs.twimg.com/ext_tw_video_thumb/"], ' +
  'img[src*="pbs.twimg.com/tweet_video_thumb/"]';

/**
 * Container aspect (w/h): inline px w/h, padding-bottom spacer %,
 * computed aspect-ratio on the frame or a descendant media shell.
 * For multi frames the shell must hold every media element in the
 * frame (a container layer), never one slide: a slide's ratio is
 * not the carousel/grid container's aspect, and shrinking the
 * container to a slide ratio would distort the track. The spacer
 * may sit on a descendant shell (the untagged outer spacer of
 * phaseAC is now a tagged shell inside the outermost frame), so
 * direct-child spacers of descendant shells count too, under the
 * same holds-every-medium rule for multi.
 */
function containerRatioOf(frame: HTMLElement, isMulti: boolean): number | null {
  const iw = parseFloat(frame.style.width);
  const ih = parseFloat(frame.style.height);
  if (frame.style.width.endsWith('px') && frame.style.height.endsWith('px') && iw > 0 && ih > 0) {
    const ratio = saneRatio(iw / ih);
    if (ratio) return ratio;
  }
  for (const el of [frame, ...Array.from(frame.children) as HTMLElement[]]) {
    const ratio = spacerRatioOf(el);
    if (ratio) return ratio;
  }
  const own = computedAspectOf(frame);
  if (own) return own;
  const media = Array.from(frame.querySelectorAll(FRAME_MEDIA_SELECTOR));
  for (const shell of frame.querySelectorAll<HTMLElement>(
    '.omx-media-shell, .omx-media-cap, [data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"], div[style*="aspect-ratio"]',
  )) {
    if (isMulti && media.length > 0 && !media.every((m) => shell.contains(m))) continue;
    const ratio = computedAspectOf(shell);
    if (ratio) return ratio;
    for (const child of Array.from(shell.children) as HTMLElement[]) {
      const spacer = spacerRatioOf(child);
      if (spacer) return spacer;
    }
  }
  // Spacer ancestor above the frame (phaseBD, 2026-12-21 user
  // screenshot): capChain can stop at the carousel track while
  // the padding-bottom spacer that reserves the post height sits
  // one layer higher. Without its ratio the frame stayed full
  // column, slides were height-capped, and the spacer reserved
  // ~425px of blank below them inside the post. The ancestor
  // must hold exactly this frame's media and no post text, so a
  // quote/content column spacer never leaks in.
  let anc = frame.parentElement;
  while (anc && !anc.matches(ARTICLE_SELECTOR)) {
    const ratio = spacerRatioOf(anc);
    if (ratio) {
      const ancMedia = anc.querySelectorAll(FRAME_MEDIA_SELECTOR).length;
      if (
        ancMedia === media.length &&
        !hasContentTextOutsidePlayer(anc)
      ) {
        return ratio;
      }
    }
    anc = anc.parentElement;
  }
  return null;
}

/** Intrinsic aspect: <video> size, then poster/img natural size
 *  (posters first: a poster+photo frame's ratio is the video's). */
function intrinsicRatioOf(frame: HTMLElement, useCache = true): number | null {
  for (const video of frame.querySelectorAll<HTMLVideoElement>('video')) {
    const key = mediaIdentityKey(video.getAttribute('poster') || video.poster);
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const ratio = saneRatio(video.videoWidth / video.videoHeight);
      if (ratio) {
        rememberMediaRatio(key, ratio);
        return ratio;
      }
    }
    // Metadata not loaded yet: a previous render of this media
    // already measured it (scroll back up, recycled element).
    const cached = useCache ? cachedMediaRatio(key) : null;
    if (cached) return cached;
  }
  const imgs = Array.from(frame.querySelectorAll<HTMLImageElement>(FRAME_MEDIA_SELECTOR))
    .filter((el): el is HTMLImageElement => el.tagName === 'IMG');
  imgs.sort((a, b) => Number(isPosterImage(b)) - Number(isPosterImage(a)));
  for (const img of imgs) {
    const key = mediaIdentityKey(img.src || img.getAttribute('src'));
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

function frameHasVideo(frame: HTMLElement): boolean {
  if (frame.querySelector('video')) return true;
  return Array.from(frame.querySelectorAll<HTMLImageElement>('img')).some((img) =>
    isPosterImage(img),
  );
}

/**
 * Aspect imposed by an ancestor we cannot resize: the chain
 * climbs through every media-only shell, so an aspect-bearing
 * ancestor still above the frame necessarily holds post chrome
 * (quote card with author/text, content column, flex-col media
 * column) — resizing it would shrink/clip that content. Its
 * aspect is the box the video must fill (cover), instead of
 * syncing the frame to intrinsic and leaving blank inside the
 * imposed box. Stops at the article root.
 */
function imposedRatioAbove(frame: HTMLElement): number | null {
  let el = frame.parentElement;
  while (el && el !== document.body && !el.matches(ARTICLE_SELECTOR)) {
    const iw = parseFloat(el.style.width);
    const ih = parseFloat(el.style.height);
    if (el.style.width.endsWith('px') && el.style.height.endsWith('px') && iw > 0 && ih > 0) {
      const ratio = saneRatio(iw / ih);
      if (ratio) return ratio;
    }
    for (const child of Array.from(el.children) as HTMLElement[]) {
      const ratio = spacerRatioOf(child);
      if (ratio) return ratio;
    }
    const ratio = computedAspectOf(el);
    if (ratio) return ratio;
    el = el.parentElement;
  }
  return null;
}

/**
 * Frame ratio verdict. Multi: container ratio (cover-fill cells
 * via CSS). Single video/GIF/poster: intrinsic first — the frame
 * is the outermost media box and ours to size, so a quote
 * container's 16:9 around a portrait video syncs to the video
 * instead of letterboxing it; container ratio only until the
 * intrinsic size is known (watchMediaRatio then reclassifies).
 * Exception: an imposed ancestor aspect (above) that disagrees
 * with intrinsic keeps its aspect and cover-fills. Single
 * photo/card: container first (X's crop aspect is the design;
 * contain shows the whole photo inside it), intrinsic fallback.
 */
/**
 * Multi container ratio from measured slide-cell extent, when no
 * container source (inline/spacer/computed aspect) exists — the
 * old-DOM carousel track has none, so the frame stayed full
 * column width while the height cap letterboxed each tall photo
 * inside its wide cell (2026-12-20 blank-left report). The cell
 * is the outermost ancestor within the frame holding only that
 * one medium (slide link/cell layers); extent w/h over all cells
 * is the container aspect for grids and side-by-side carousels
 * alike, and stays identical after the ratio shrink (cells scale
 * proportionally), so reclassification is stable. Only when
 * every slide is rendered and visible (extent fits the frame,
 * dots do not exceed cells): a scrollable/virtualised carousel's
 * extent is not its visible window aspect, and shrinking to it
 * would clip slides vertically.
 */
/** --omx-image-max-height in px, read once per classify pass
 *  (root getComputedStyle per multi frame was pure repetition). */
let passCapPx: number | null | undefined;
/** Root image vars read once per pass (classifyEnv), reused by
 *  maxHeightCapPx and the quote-box stage instead of three
 *  separate root getComputedStyle reads per pass. */
let passRootVars: { maxHeight: string; scale: string } | null = null;
function rootVars(): { maxHeight: string; scale: string } | null {
  return inClassifyPass ? passRootVars : null;
}
function maxHeightCapPx(): number {
  if (inClassifyPass && passCapPx !== undefined) return passCapPx ?? NaN;
  let capPx = NaN;
  try {
    const raw = (inClassifyPass && passRootVars
      ? passRootVars.maxHeight
      : getComputedStyle(document.documentElement)
          .getPropertyValue('--omx-image-max-height')
    ).trim();
    capPx = raw.endsWith('vh')
      ? (parseFloat(raw) / 100) * (globalThis.innerHeight || 0)
      : parseFloat(raw);
  } catch {
    /* no cap readable */
  }
  if (inClassifyPass) passCapPx = Number.isFinite(capPx) ? capPx : null;
  return capPx;
}

function multiExtentRatioOf(frame: HTMLElement, useCache = true): number | null {
  try {
    const frameRect = frame.getBoundingClientRect();
    if (frameRect.width <= 0 || frameRect.height <= 0) return null;
    const mediaEls = Array.from(
      frame.querySelectorAll<HTMLElement>(FRAME_MEDIA_SELECTOR),
    );
    if (mediaEls.length < 2) return null;
    const cells = new Set<HTMLElement>();
    for (const media of mediaEls) {
      let cell: HTMLElement = media;
      let el = media.parentElement;
      while (el && el !== frame) {
        const inside = mediaEls.filter((m) => el!.contains(m));
        if (inside.length !== 1) break;
        cell = el;
        el = el.parentElement;
      }
      cells.add(cell);
    }
    if (cells.size < 2) return null;
    const rects = [...cells]
      .map((c) => c.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    if (rects.length < 2) return null;
    const extentW =
      Math.max(...rects.map((r) => r.right)) -
      Math.min(...rects.map((r) => r.left));
    const extentH =
      Math.max(...rects.map((r) => r.bottom)) -
      Math.min(...rects.map((r) => r.top));
    if (extentW <= 0 || extentH <= 0) return null;
    if (extentW > frameRect.width + 8) return null;
    const article = frame.closest<HTMLElement>(ARTICLE_SELECTOR);
    if (article) {
      const dots = carouselDotsOf(article).filter(
        (d) => frame.contains(d.el) || frame.parentElement?.contains(d.el),
      );
      if (dots.length > cells.size) return null;
    }
    // Slide-ratio sum for a single row: extent height is already
    // height-capped on the cells, so extentW/extentH reads back
    // our own cap (850x427 in the fixture) instead of the native
    // container aspect. Each slide's aspect (cell computed
    // aspect / spacer / natural size) summed across the row is
    // the container ratio at unit height. Multi-row grids keep
    // the container sources above (their frame carries an
    // aspect); a stacked 1+2 grid's row grouping would misread.
    const tops = rects.map((r) => r.top);
    if (Math.max(...tops) - Math.min(...tops) > 8) return null;
    let slideRatioSum = 0;
    for (const cell of cells) {
      let slideRatio = computedAspectOf(cell);
      if (!slideRatio) {
        for (const shell of cell.querySelectorAll<HTMLElement>(
          '.omx-media-shell, .omx-media-cap, div[style*="aspect-ratio"]',
        )) {
          slideRatio = computedAspectOf(shell);
          if (slideRatio) break;
          for (const child of Array.from(shell.children) as HTMLElement[]) {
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
      extentW - rects.reduce((sum, r) => sum + r.width, 0),
    );
    const ratio = saneRatio(
      slideRatioSum + (gapW * slideRatioSum) / extentW,
    );
    if (!ratio) return null;
    // Only when the slide extent fills the available column
    // (letterboxing inside wide cells) and the height cap would
    // actually shrink the frame below the extent: fixed-size
    // slide carousels already fit via .omx-fit-frame, and tagging
    // them ratio as well widened the fit frame (geometry fixture
    // 532 -> 565). An already ratio-tagged frame keeps its ratio:
    // after the shrink the extent equals cap * ratio, and
    // re-judging from that geometry would drop the tag and
    // oscillate back to full width.
    const alreadyRatio = frame.classList.contains(RATIO_CLASS);
    if (!alreadyRatio && extentW < frameRect.width - 24) return null;
    const capPx = maxHeightCapPx();
    if (!alreadyRatio && capPx > 0 && capPx * ratio >= extentW - 8) return null;
    return ratio;
  } catch {
    return null;
  }
}

function frameRatioOf(
  frame: HTMLElement,
  isMulti: boolean,
  // Popup clone: a cache hit must not flip intrinsicKnown — the
  // clone's imposed-aspect ancestors are the popup's fixed box,
  // and prepareCloneMedia's ratio verdict is kept via the
  // intrinsic-unknown path in classify. Timeline frames use the
  // cache so a re-rendered medium syncs before metadata loads.
  useRatioCache = true,
): { ratio: number | null; cover: boolean; intrinsicKnown: boolean } {
  const container = containerRatioOf(frame, isMulti);
  if (isMulti) {
    return {
      ratio: container ?? multiExtentRatioOf(frame, useRatioCache),
      cover: false,
      intrinsicKnown: true,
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

/**
 * Ratio unknown because the media has not loaded yet: reclassify
 * the post once when metadata/poster arrives, instead of leaving
 * the frame at native (possibly letterboxed) sizing until some
 * unrelated mutation happens to retrigger classification. One
 * listener per media element; the flag is cleared when it fires
 * so a recycled node can be watched again.
 */
// Ratio reclassify shares layout's single classify scheduler
// (Claude P2-8): a second queue here ran its own hard-coded
// slices in the same frame as layout's, double-processing
// articles and bypassing sliceSize/heavyRoute budgeting.
// layout registers its enqueue on start; before that (or in
// tests without layout) fall back to a direct classify.
let ratioEnqueue: ((article: HTMLElement) => void) | null = null;
export function registerClassifyEnqueue(
  fn: ((article: HTMLElement) => void) | null,
): void {
  ratioEnqueue = fn;
}
function queueRatioReclassify(article: HTMLElement): void {
  if (ratioEnqueue) ratioEnqueue(article);
  else classifyMediaFrames(new Set([article]));
}
function watchMediaRatio(frame: HTMLElement): void {
  for (const media of frame.querySelectorAll<HTMLVideoElement | HTMLImageElement>(
    'video, img',
  )) {
    const pending =
      media.tagName === 'VIDEO'
        ? !(media as HTMLVideoElement).videoWidth
        : !(media as HTMLImageElement).naturalWidth &&
          !(media as HTMLImageElement).complete;
    if (!pending || media.dataset.omxRatioWatch) continue;
    media.dataset.omxRatioWatch = '1';
    const event = media.tagName === 'VIDEO' ? 'loadedmetadata' : 'load';
    media.addEventListener(
      'error',
      () => { delete media.dataset.omxRatioWatch; },
      { once: true },
    );
    media.addEventListener(
      event,
      () => {
        delete media.dataset.omxRatioWatch;
        const article = media.closest<HTMLElement>(ARTICLE_SELECTOR);
        if (article && article.isConnected) queueRatioReclassify(article);
      },
      { once: true },
    );
  }
}

function isOverflowHidden(el: HTMLElement): boolean {
  if (el.classList.contains('overflow-hidden')) return true;
  if (el.style.overflow === 'hidden' || el.style.overflowY === 'hidden') return true;
  // Our own multi-photo CSS forces overflow-x:auto/overflow-y:
  // hidden: reading computed overflow back on an element we
  // already tagged makes classification depend on its own
  // previous verdict. Returning false for tagged elements (the
  // audit-#1 fix) oscillated instead: a multi frame stopped
  // reading as the overflow boundary, the chain stopped one
  // layer lower, that inner frame counted one medium and lost
  // multi, next pass the boundary was back and multi returned —
  // the frame flipped full-width/scaled every ~1.2s on real X
  // (phaseAG3, article-cover quote). Strip our classes for the
  // read (synchronous, no paint), like computedAspectOf.
  const entry = nativeCacheEntry(el);
  if (entry.overflowHidden !== undefined) return entry.overflowHidden;
  const hadMulti = el.classList.contains(MULTI_CLASS);
  const hadScrollX = el.classList.contains(SCROLL_X_CLASS);
  if (hadMulti) el.classList.remove(MULTI_CLASS);
  if (hadScrollX) el.classList.remove(SCROLL_X_CLASS);
  try {
    const cs = getComputedStyle(el);
    entry.overflowHidden = cs.overflow === 'hidden' || cs.overflowY === 'hidden';
  } catch {
    entry.overflowHidden = false;
  } finally {
    if (hadMulti) el.classList.add(MULTI_CLASS);
    if (hadScrollX) el.classList.add(SCROLL_X_CLASS);
  }
  return entry.overflowHidden;
}

/**
 * Is this tagged element a (potential) horizontal scroller that
 * must never be clipped? Native signals via isPotentialScrollX
 * (snap type / overflow classes / inline style — none of which
 * our stylesheet overrides), plus geometry: content wider than
 * the box with at least two media-bearing slide children, or a
 * live scrollLeft. Geometry alone on a one-child clipper (the
 * absolute layer around a carousel track) does NOT qualify:
 * that layer is a clipper, the track/scroller inside it pages.
 * Deliberately no computed-overflowX read on multi-tagged
 * elements, so re-classification is idempotent: a carousel
 * first seen before its slides laid out (scrollWidth still
 * fitting) gains the tag once geometry appears, and never loses
 * it to our own overflow override in between.
 */
function isScrollXElement(el: HTMLElement): boolean {
  if (isPotentialScrollX(el)) return true;
  try {
    if (el.scrollWidth <= el.clientWidth + 4) return false;
    if (el.scrollLeft > 0) return true;
    let slideChildren = 0;
    for (const child of Array.from(el.children)) {
      if (child.querySelector('img, video')) slideChildren++;
      if (slideChildren >= 2) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** The flex-col media column above the overflow-hidden layer: never cap it. */
function isFlexCol(el: HTMLElement): boolean {
  return el.classList.contains('flex') && el.classList.contains('flex-col');
}

/**
 * Is this ancestor still just a media shell — a container that
 * reserves space for the media and holds nothing else of the
 * post? Such shells above the first overflow-hidden layer must be
 * capped too, or they keep their full-width aspect height around
 * the capped frame (the 1105px blank under a capped video; the
 * 868x408 pale box of phaseAC). Anything holding post text, the
 * author header (time link), the action bar, a quote container
 * or a card's title/excerpt text is not a shell: capping it would
 * shrink or clip real content.
 *
 * Old-DOM player ancestors are shells by identity, not by class
 * signals: videoComponent carries inline width/height:100% (no
 * w-full class) and a screenful of player chrome, the spacer /
 * presentation wrappers may carry only an inline aspect-ratio or
 * a bare flex class. Any media-only ancestor containing a player
 * layer (videoComponent/videoPlayer/tweetPhoto/placementTracking)
 * is therefore a shell, as is an inline width/height:100% +
 * positioned layer (the new-DOM equivalent shape), provided the
 * chrome guards above pass.
 */
function isMediaShell(el: HTMLElement, multiMediaPost = false): boolean {
  const memo = passMemo(el);
  const memoised = memo?.shell?.get(multiMediaPost);
  if (memoised !== undefined) return memoised;
  const verdict = isMediaShellUncached(el, multiMediaPost);
  if (memo) {
    memo.shell ??= new Map();
    memo.shell.set(multiMediaPost, verdict);
  }
  return verdict;
}

function isMediaShellUncached(el: HTMLElement, multiMediaPost = false): boolean {
  // Quote containers navigate as a whole and hold author + text.
  if (el.getAttribute('role') === 'link') return false;
  if (el.querySelector('.x-engagement-button')) return false;
  if (el.querySelector(POST_TEXT_SELECTOR)) return false;
  if (el.querySelector('a[href*="/status/"] time')) return false;
  if (contentTextMemo(el)) return false;
  if (el.matches(PLAYER_SELECTOR) || el.querySelector(PLAYER_SELECTOR)) {
    return true;
  }
  // Media-only ancestor (guards above already excluded post text,
  // header, engagement bar, card/quote text): slide links, slide
  // cells, carousel track/row/nav layers carry no shell class
  // signals in the old DOM (plain r-* classes), so the chain used
  // to stop at the inner slide frame. The outer carousel box then
  // kept its full-column width/height around height-capped slides
  // and each tall photo letterboxed centred in its wide cell —
  // huge blank either side (user screenshot 2026-12-20, 2 tall
  // posters in a wide Following column). Any ancestor holding
  // only media (plus player/carousel chrome) is a shell; the
  // outermost one becomes the frame the ratio sync sizes.
  if (multiMediaPost && el.querySelector('img, video')) return true;
  // Spacer ancestor: direct padding-bottom child + media inside.
  for (const child of Array.from(el.children) as HTMLElement[]) {
    if (spacerRatioOf(child) && el.querySelector('video, img')) {
      return true;
    }
  }
  const cls = el.classList;
  const hasAspectClass = [...cls].some((c) => c.startsWith('aspect-'));
  // Cached native read: this ran getComputedStyle on every chain
  // ancestor of every classify pass. Own aspect tags are stripped
  // for the read, so the verdict depends only on the element's
  // non-omx class/style (native sig) — keying on the ratio class
  // alone let fit/quote/thumb-w aspect pollute the cache (B7).
  const entry = nativeCacheEntry(el);
  if (entry.shellSig !== entry.sig) {
    entry.shellSig = entry.sig;
    entry.shellAspect = false;
    entry.position = '';
    try {
      // Extract inside the strip: getComputedStyle is live, so
      // reading it after the tags are restored re-pollutes.
      const native = withOwnAspectTagsStripped(el, () => {
        const cs = getComputedStyle(el);
        return { aspect: cs.aspectRatio || '', position: cs.position || '' };
      });
      entry.shellAspect = !!native.aspect && native.aspect !== 'auto';
      entry.position = native.position;
    } catch {
      /* class signals only */
    }
  }
  const computedAspect = !!entry.shellAspect;
  const computedPosition = entry.position || '';
  const inlineFull =
    el.style.width === '100%' || el.style.height === '100%';
  return (
    isOverflowHidden(el) ||
    hasAspectClass ||
    computedAspect ||
    cls.contains('absolute') ||
    computedPosition === 'absolute' ||
    (cls.contains('group') && cls.contains('relative')) ||
    (cls.contains('relative') && cls.contains('w-full')) ||
    (computedPosition === 'relative' && cls.contains('w-full')) ||
    // Inline 100% sizing + positioning: player/slide layers in
    // both DOM generations (videoComponent is caught above, its
    // new-DOM cousins have no testid).
    (inlineFull &&
      (computedPosition === 'relative' || computedPosition === 'absolute')) ||
    // Carousel track / slide row stretched to the shell box.
    (cls.contains('flex') && (cls.contains('h-full') || cls.contains('w-full')))
  );
}

/**
 * Walk from a media element up its ancestor chain, collecting the
 * elements that need the height cap. The chain always reaches the
 * first overflow-hidden ancestor (or the old-DOM spacer frame);
 * for new-DOM media it then keeps climbing while ancestors are
 * media-only shells (see isMediaShell), because that outer aspect
 * container is the box that actually reserves the blank height.
 * Stops before the post root / flex-col media column. Returns the
 * chain (media first), the frame element (outermost capped
 * ancestor, where width scaling applies) and the shell elements
 * above the first overflow-hidden layer. Old-DOM media extends
 * too (round 2): the spacer/presentation/player ancestors above
 * the inner absolute frame are the box that reserves the blank,
 * in both DOM generations. The one stop above the boundary is an
 * inline-px sized frame: it sits in a shrink-to-fit wrapper where
 * a percentage width on a higher ancestor resolves against an
 * indefinite containing block (0-width blank), so the definite-px
 * element itself stays the frame (.omx-inline-frame scales it).
 */
function capChainOf(
  media: Element,
  postRoot: Element,
  multiMediaPost = false,
): { chain: HTMLElement[]; frame: HTMLElement | null; shells: HTMLElement[] } {
  const chain: HTMLElement[] = [];
  const shells: HTMLElement[] = [];
  if (media instanceof HTMLElement) chain.push(media);
  let frame: HTMLElement | null = null;
  // An article-cover marker IS the overflow-hidden cover box, so the
  // boundary is already reached: ancestors above it (the card
  // container, itself overflow-hidden for its rounded corners) must
  // pass the media-shell test like any outer shell. Without this the
  // card was tagged as a second frame around the cover frame the
  // card_img chain had already found, and the width scale compounded
  // (cover rendered at scale^2 of the column, title squeezed into
  // the narrowed card — premortem fixture 2026-12-13).
  let reachedBoundary =
    media instanceof HTMLElement && isOverflowHidden(media);
  let el = media.parentElement;
  while (el && el !== postRoot && el !== document.body) {
    if (isFlexCol(el)) break;
    // Never cap an ancestor holding post chrome (body text, author
    // time link, action bar): if the player structure has no
    // overflow-hidden layer below the content column, the blind
    // climb would tag the whole post content as the frame and
    // max-width/max-height would shrink/clip the entire post.
    if (
      el.querySelector('.x-engagement-button') ||
      el.querySelector(POST_TEXT_SELECTOR) ||
      el.querySelector('a[href*="/status/"] time')
    ) {
      break;
    }
    // Never cap a text-bearing container (article/link card holding
    // title + excerpt beside the cover): real-X article covers are
    // NOT overflow-hidden (phaseAO: cover overflow visible), so the
    // boundary search climbed into the card container, tagged it
    // frame+ratio, and its aspect height squeezed title/summary out
    // under the engagement bar in the popup. Card text lives outside
    // any player layer, so this also stops quote containers.
    if (contentTextMemo(el)) break;
    if (
      reachedBoundary &&
      !isMediaShell(el, multiMediaPost)
    ) {
      break;
    }
    chain.push(el);
    frame = el;
    if (reachedBoundary) shells.push(el);
    if (
      el.matches(OLD_FRAME_SELECTOR) ||
      el.matches(ARTICLE_COVER_SELECTOR) ||
      isOverflowHidden(el)
    ) {
      reachedBoundary = true;
    }
    if (
      reachedBoundary &&
      el.style.width.endsWith('px') &&
      parseFloat(el.style.width) > 0
    ) {
      break;
    }
    el = el.parentElement;
  }
  if (!frame) {
    // Media sits directly under the post root (or has no usable
    // ancestor): fall back to the photo link / parent as before.
    const link = media.closest<HTMLElement>('a[href*="/photo/"]');
    const parent = media.parentElement;
    // Never fall back to the flex-col media column / card container:
    // capping that would shrink the whole card (title included).
    // The media element itself (e.g. an article cover div sitting
    // directly in the card column) is the safe frame then — and when
    // the media element is itself the overflow-hidden cover box it
    // is the frame outright, never its card parent.
    frame =
      (media instanceof HTMLElement &&
      (isOverflowHidden(media) || media.matches(ARTICLE_COVER_SELECTOR))
        ? media
        : null) ||
      link ||
      (parent &&
      parent !== postRoot &&
      !isFlexCol(parent) &&
      !contentTextMemo(parent)
        ? parent
        : media instanceof HTMLElement
          ? media
          : null);
    if (frame && !chain.includes(frame)) chain.push(frame);
  }
  return { chain, frame, shells };
}

/**
 * Is this slide cell sized relative to the frame/track (%, flex
 * grow) rather than fixed px / aspect-from-height? Shrinking a
 * frame around relative slides shrinks the slides with it, the
 * next classify measures a narrower extent and shrinks again —
 * a collapse loop. Only the outermost same-box ancestor of the
 * media is the cell; the w-full/h-full fill layers inside it and
 * the wider track/scroller above it say nothing about slide
 * sizing. Grid cells are relative too, but grids never reach
 * here (no carousel evidence, extent fills the frame).
 */
function slideIsRelativeSized(
  media: HTMLElement,
  frame: HTMLElement,
  mediaW: number,
  mediaH: number,
): boolean {
  let cell: HTMLElement | null = null;
  let el = media.parentElement;
  while (el && el !== frame) {
    const r = el.getBoundingClientRect();
    if (Math.abs(r.width - mediaW) > 8 || Math.abs(r.height - mediaH) > 8) break;
    cell = el;
    el = el.parentElement;
  }
  if (!cell) return false;
  const inline = [cell.style.width, cell.style.flexBasis, cell.style.maxWidth, cell.style.flex];
  if (inline.some((v) => v && v.includes('%'))) return true;
  for (const token of cell.classList) {
    // Fractions / arbitrary % size the cell relative to the
    // track; w-full/max-w-full are fill layers inside a cell
    // whose size is decided further up, not relative sizing.
    if (/^(?:[a-z-]+:)?(?:w|basis|max-w)-(?:\d+\/\d+|\[.*%\])$/.test(token)) return true;
  }
  const entry = nativeCacheEntry(cell);
  if (entry.flexBasisPct === undefined || entry.flexGrow === undefined) {
    entry.flexBasisPct = false;
    entry.flexGrow = false;
    try {
      const cs = getComputedStyle(cell);
      entry.flexBasisPct = (cs.flexBasis || '').trim().endsWith('%');
      // flex-grow shares out the track width: relative sizing even
      // with a px/0 basis.
      entry.flexGrow = parseFloat(cs.flexGrow || '0') > 0;
    } catch {
      /* inline/class signals only */
    }
  }
  if (entry.flexBasisPct || entry.flexGrow) return true;
  return false;
}

/**
 * Width the frame could occupy without the fit shrink: the first
 * ancestor meaningfully wider than the frame is the media column
 * (shrink-to-fit wrappers in between are frame-sized and skipped).
 * No wider ancestor before the article root means the frame
 * already fills its available width. Slight overestimates (the
 * article content column incl. avatar gutter) are harmless: the
 * fit width itself is the measured extent, capped at 100%.
 */
function availableWidthOf(frame: HTMLElement, frameW: number): number {
  let el = frame.parentElement;
  while (el && !el.matches(ARTICLE_SELECTOR)) {
    const w = el.getBoundingClientRect().width;
    if (w > frameW + 24) return w;
    el = el.parentElement;
  }
  return frameW;
}

interface FitVerdict {
  fitW: number | null;
  fitH: number | null;
  arrows: HTMLElement[];
  hideArrows: boolean;
}

/**
 * Shrink-to-content + dead-arrow verdict for one multi frame
 * (round 3, see header). Only the outermost multi frame is
 * judged: nested slide frames fill it via CSS, and a quoted
 * carousel is its own outermost frame. Zero geometry (not laid
 * out yet, jsdom) is no verdict at all — arrows stay, frame
 * stays full width, a later pass decides.
 */
function fitVerdictOf(
  frame: HTMLElement,
  isMulti: boolean,
  // Read-phase verdicts run before frame tags are written, so the
  // caller passes the nested-multi fact from its frames map
  // instead of relying on the ancestor's (not yet applied) tags.
  nestedInMultiFrame?: boolean,
): FitVerdict {
  const none: FitVerdict = { fitW: null, fitH: null, arrows: [], hideArrows: false };
  try {
    const frameRect = frame.getBoundingClientRect();
    // The popup clone is classified during its rise animation
    // (transform scale < 1): getBoundingClientRect then reports
    // scaled geometry and the fit locked in ~8% narrow. Normalise
    // rect-derived measures by the frame's own scale factor.
    const scaleX = frame.offsetWidth > 0 ? frameRect.width / frame.offsetWidth : 1;
    const scaleY = frame.offsetHeight > 0 ? frameRect.height / frame.offsetHeight : 1;
    const frameW = frameRect.width / (scaleX || 1);
    const frameH = frameRect.height / (scaleY || 1);
    const article = frame.closest<HTMLElement>(ARTICLE_SELECTOR);
    // Single-media frames only need a verdict to restore arrows
    // an earlier multi verdict hid; with none hidden, skip the
    // arrow scan (every timeline video would pay it per pass).
    if (!isMulti && !article?.querySelector(`.${ARROW_HIDDEN_CLASS}`)) return none;
    // Arrows may sit inside the frame or absolute in its wrapper;
    // geometry (centre inside the frame box) keeps a quoted
    // carousel's arrows out of the outer frame's verdict.
    const arrows = carouselArrowsOf(article ?? frame)
      .map((a) => a.el)
      .filter((el) => {
        if (frame.contains(el)) return true;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        return (
          cx >= frameRect.left - 8 && cx <= frameRect.right + 8 &&
          cy >= frameRect.top - 8 && cy <= frameRect.bottom + 8
        );
      });
    none.arrows = arrows;
    if (!isMulti) return none;
    // Nested multi frame (real X tags outer + inner 918px frames
    // and the photo cell): the outermost frame's verdict claims
    // the arrows. Claiming them here with hideArrows=false would
    // block that verdict whenever this frame is classified first
    // (arrowsSeen dedupe in the apply loop).
    if (
      nestedInMultiFrame ??
      frame.parentElement?.closest(`.${FRAME_CLASS}.${MULTI_CLASS}`)
    ) {
      return { ...none, arrows: [] };
    }
    if (frameW <= 0 || frameH <= 0) return none;

    // Distinct slide boxes: a poster and its <video> share one
    // box, stacked grid cells differ by top. Extent is the full
    // slide row width whether or not it is scrolled into view.
    const boxes = new Map<string, DOMRect>();
    let relativeSized = false;
    const mediaEls = Array.from(frame.querySelectorAll<HTMLElement>(FRAME_MEDIA_SELECTOR));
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
    // A placeholder-sized slide has not laid out yet; measuring
    // now would fit the frame to a fraction of the real extent.
    if (rects.some((r) => r.width / (scaleX || 1) < 40 || r.height / (scaleY || 1) < 40)) return none;
    const extent = (Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left))) / (scaleX || 1);
    if (extent <= 0) return none;

    const chain = [
      frame,
      ...Array.from(
        frame.querySelectorAll<HTMLElement>(
          `.${CAP_CLASS}, .${SHELL_CLASS}, .${SCROLL_X_CLASS}`,
        ),
      ),
    ];
    const hasScrollEvidence = chain.some((el) => isPotentialScrollX(el));
    if (arrows.length === 0 && !hasScrollEvidence) return none; // photo grid

    const available = availableWidthOf(frame, frameRect.width) / (scaleX || 1);
    // Scroller overflow beyond the available column (a virtualised
    // track's spacer, slides past the column edge). Measured
    // against available, not the current frame width: after a fit
    // shrink the scroller's clientWidth is the fit width and its
    // scrollWidth legitimately exceeds it by track padding (~16px
    // live) without anything being pageable. 24px tolerance covers
    // that padding; real paging overflow is a slide wide. The
    // baseline is max(available, clientWidth): X's ScrollSnap-List
    // bleeds past the column (margin -14px / padding 16px a side,
    // phaseAF dump: clientWidth == scrollWidth == 950 in a 918px
    // column), and scrollWidth - available counted that 32px
    // bleed as paging overflow, so the fit never triggered on
    // real X. Content beyond both the column and the scroller's
    // own viewport is what can actually page.
    let scrollerOverflow = 0;
    let scrollLeft = 0;
    for (const el of chain) {
      if (el.clientWidth <= 0) continue;
      // Only containers holding every slide can page the row; a
      // slide cell's own scrollWidth is its content, not paging.
      const holdsAll = mediaEls.every((m) => el === frame || el.contains(m));
      if (!holdsAll) continue;
      scrollerOverflow = Math.max(
        scrollerOverflow,
        el.scrollWidth - Math.max(available, el.clientWidth),
      );
      scrollLeft = Math.max(scrollLeft, el.scrollLeft || 0);
    }

    // Unrendered slides (virtualised carousel): more dots than
    // rendered slide boxes means the extent under-measures and
    // the arrows still have somewhere to page to.
    let dotsExceedSlides = false;
    if (article && extent <= Math.max(frameW, available)) {
      const dots = carouselDotsOf(article).filter(
        (d) => frame.contains(d.el) || frame.parentElement?.contains(d.el),
      );
      dotsExceedSlides = dots.length > boxes.size;
    }

    const pageable =
      dotsExceedSlides || scrollLeft > 4 || scrollerOverflow > 24;
    const alreadyFit = frame.classList.contains(FIT_CLASS);
    const existingW = alreadyFit
      ? parseFloat(frame.style.getPropertyValue(FIT_W_VAR))
      : NaN;
    const existingH = alreadyFit
      ? parseFloat(frame.style.getPropertyValue(FIT_H_VAR))
      : NaN;
    // Column resized narrower than the fit: keep the measured
    // fit instead of dropping it. CSS already caps the frame at
    // 100% of the column and the arrows follow pageable, so the
    // carousel pages normally while narrow; dropping the fit
    // let the width-derived spacer height shrink the slides,
    // the next pass re-fit to that shrunken extent, and widening
    // again locked in the collapsed size (fixture spacerFit).
    if (!relativeSized && existingW > available) {
      return {
        fitW: Math.round(existingW),
        fitH: existingH > 0 ? Math.round(existingH) : Math.round(frameH),
        arrows,
        hideArrows: !pageable && extent <= frameW + 8,
      };
    }
    const canFit =
      !relativeSized && !pageable && extent < available - 24;
    const shouldFit = canFit && (extent < frameW - 24 || alreadyFit);
    const hideArrows =
      !pageable && (extent <= frameW + 8 || shouldFit);
    if (!shouldFit) return { ...none, hideArrows };

    const topGap = (Math.min(...rects.map((r) => r.top)) - frameRect.top) / (scaleY || 1);
    const bottomGap = (frameRect.bottom - Math.max(...rects.map((r) => r.bottom))) / (scaleY || 1);
    const contentH =
      (Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top))) / (scaleY || 1);
    const clampGap = (g: number): number => Math.min(16, Math.max(0, g));
    const fitH = Math.ceil(clampGap(topGap) + contentH + clampGap(bottomGap));
    // Never shrink an existing fit downward (phaseAF live drift
    // 515 -> 510 -> 500px over seconds): the frame height is
    // partly width-derived (spacer padding-bottom % under the
    // max-height cap), so narrowing the frame lowers it, the
    // aspect-sized slides shrink with the height, and the next
    // pass measures a narrower extent and narrows again — a slow
    // collapse loop. CSS now pins the measured height, and this
    // guard keeps the first (full-column) measurement as the
    // floor: the fit only grows when the extent genuinely
    // exceeds it (slides loaded bigger, max-height raised).
    if (alreadyFit) {
      if (existingW > 0 && extent <= existingW + 8) {
        return {
          fitW: Math.round(existingW),
          fitH: existingH > 0 ? Math.round(existingH) : fitH,
          arrows,
          hideArrows,
        };
      }
    }
    return { fitW: Math.ceil(extent), fitH, arrows, hideArrows };
  } catch {
    return none;
  }
}

/**
 * Is this frame the media of a quoted post? Its box is already
 * thumbnail-sized by X; imageScale must not shrink it a second
 * time. The scope verdict is mediaScopeOf's — the same rule
 * download / lightbox / carousel use (isQuoteCard /
 * quotedRegionsOf inside it) — not a parallel POST_TEXT / time /
 * ancestor-article heuristic. The old heuristic disagreed with
 * isQuoteCard both ways (finding 7): a time-only or link card
 * was styled as a quote frame, while a pure-media quote card
 * (no body text, no time link) was missed and shrunk twice.
 * Exported for regression tests; classifyMediaFrames is the
 * only production caller.
 */
export function isQuoteFrame(frame: HTMLElement): boolean {
  const article = frame.closest<HTMLElement>(ARTICLE_SELECTOR);
  if (!article) return false;
  let root: Element = article;
  let scope = mediaScopeOf(article, frame);
  if (scope === article) {
    // The frame's nearest post element may itself be the nested
    // quoted article: then it is quoted media relative to the
    // outer post, and mediaScopeOf(outer, frame) names the
    // quoted region (nested article or its role="link" card).
    // But a nested post is not automatically a quoted post
    // (audit 0.9.42 P1-2): on detail/thread pages a post's own
    // media sits inside an outer ARTICLE_SELECTOR container —
    // a thread container with no tweet id of its own, or another
    // article — and mediaScopeOf(outer, frame) then always names
    // the inner article, so scope !== outer proved nothing and
    // own media was tagged omx-quote-frame (imageScale skipped,
    // and with no geometry the ratio test below returned true).
    // Enter the outer branch only when the outer element is a
    // real post (its own tweet id) AND the frame actually lies
    // inside one of its quoted regions.
    const outer = article.parentElement?.closest<HTMLElement>(ARTICLE_SELECTOR);
    if (!outer) return false;
    if (!tweetIdOf(outer)) return false;
    const inQuotedRegion = quotedRegionsOf(outer).some(
      (region) => region === frame || region.contains(frame),
    );
    if (!inQuotedRegion) return false;
    root = outer;
    scope = mediaScopeOf(outer, frame);
    if (scope === outer) return false;
  }
  // Geometry denominator: the quoted region that holds the text
  // beside the thumb column. When mediaScopeOf names the nested
  // article itself (it is the thumb column), its own width is
  // the parent column's width and the ratio test below could
  // never pass — widen to the enclosing quote card when there
  // is one. Walk every role="link" ancestor like mediaScopeOf
  // (P1-2): the nearest one may be the quoted photo's own media
  // anchor inside the nested article, not the quote card, and
  // closest() alone left the denominator at thumb-column width.
  // Stop at the scope itself: mediaScopeOf already named the
  // innermost quote card, never widen past it to an outer card.
  for (
    let card = frame.closest<HTMLElement>('[role="link"]');
    card && root.contains(card);
    card = card.parentElement?.closest<HTMLElement>('[role="link"]') ?? null
  ) {
    if (card === scope) break;
    if (card.contains(scope) && isQuoteCard(root, card)) {
      scope = card;
      break;
    }
  }
  // Only condensed quote media (thumbnail column beside the
  // text) fills its box. A wide quote puts media full-width
  // below the text and keeps the normal imageScale (geometry
  // fixture quoteWide: 216px in a 1700px card). Judge by the
  // frame's parent column vs the quoted region's width — the
  // parent is X's thumb column and does not change when the
  // frame fills it, so the verdict is stable across passes. No
  // geometry (jsdom) keeps the tag.
  const cardW = scope.getBoundingClientRect().width;
  const parentW = frame.parentElement?.getBoundingClientRect().width ?? 0;
  if (cardW <= 0 || parentW <= 0) return true;
  if (parentW < cardW * 0.45) return true;
  // New-DOM condensed layout (phaseBB, 2026-12-21): the frame IS
  // the fixed thumb box (w-24 shrink-0 aspect-square) sitting in
  // a row-flex parent beside the quoted text, so the parent is
  // the full card width and the parent-column test above never
  // passes. The frame then got the regular single-frame width
  // (min(100%, cap*ratio)) and ballooned to a 425px square with
  // ~93px of contain blank below the landscape thumb, and the
  // 0.9.47 quote-box shrink wrapped the whole card around it.
  // Native fixed-thumb signals + text beside it in the row are
  // the condensed verdict; the class signal survives the
  // blow-up, so the verdict is stable across passes.
  if (condensedThumbWidth(frame)) {
    const parent = frame.parentElement;
    if (parent) {
      const pcs = getComputedStyle(parent);
      const rowFlex =
        (pcs.display === 'flex' || pcs.display === 'inline-flex') &&
        !pcs.flexDirection.startsWith('column');
      if (rowFlex) {
        const fr = frame.getBoundingClientRect();
        for (const t of scope.querySelectorAll(POST_TEXT_SELECTOR)) {
          if (frame.contains(t)) continue;
          const tr = t.getBoundingClientRect();
          if (
            tr.width > 40 &&
            fr.top < tr.bottom - 8 &&
            tr.top < fr.bottom - 8 &&
            (tr.right <= fr.left + 8 || tr.left >= fr.right - 8)
          ) {
            return true;
          }
        }
        // No measurable text beside it yet (lazy clone): the
        // fixed thumb in a row is condensed by construction.
        return true;
      }
    }
  }
  return false;
}

/**
 * Native fixed width (px) of a condensed quote thumbnail frame:
 * Tailwind w-N (N * 4px) on a shrink-0 / flex-none / aspect-
 * square box, or an inline px width on such a box. Null when the
 * frame carries no fixed-thumb signal. Exported for tests.
 */
export function condensedThumbWidth(frame: HTMLElement): number | null {
  const cls = frame.className.toString();
  if (!/(?:^|\s)(?:shrink-0|flex-none)(?:\s|$)/.test(cls)) return null;
  if (!/(?:^|\s)aspect-square(?:\s|$)/.test(cls)) return null;
  const m = cls.match(/(?:^|\s)w-(\d+(?:\.\d+)?)(?:\s|$)/);
  if (m) {
    const px = parseFloat(m[1]) * 4;
    if (px >= 40 && px <= 240) return px;
  }
  const iw = parseFloat(frame.style.width);
  if (frame.style.width.endsWith('px') && iw >= 40 && iw <= 240) return iw;
  return null;
}

/**
 * The quote card box holding a wide-quote frame (the bordered
 * role="link" card / nested quoted article / legacy region
 * mediaScopeOf names, widened like isQuoteFrame), or null when
 * the frame is the post's own media. Used to shrink the card
 * box to its height-capped media (0.9.47): a double-vertical
 * multi frame caps at max-height * ratio and left-aligns, but
 * the quote box stayed full column width with a large blank on
 * its right (bookmarks sim, popup + timeline).
 */
function quoteCardOf(frame: HTMLElement): HTMLElement | null {
  const article = frame.closest<HTMLElement>(ARTICLE_SELECTOR);
  if (!article) return null;
  let root: Element = article;
  let scope = mediaScopeOf(article, frame);
  if (scope === article) {
    const outer = article.parentElement?.closest<HTMLElement>(ARTICLE_SELECTOR);
    if (!outer || !tweetIdOf(outer)) return null;
    const inQuotedRegion = quotedRegionsOf(outer).some(
      (region) => region === frame || region.contains(frame),
    );
    if (!inQuotedRegion) return null;
    root = outer;
    scope = mediaScopeOf(outer, frame);
    if (scope === outer) return null;
  }
  for (
    let card = frame.closest<HTMLElement>('[role="link"]');
    card && root.contains(card);
    card = card.parentElement?.closest<HTMLElement>('[role="link"]') ?? null
  ) {
    if (card === scope) break;
    if (card.contains(scope) && isQuoteCard(root, card)) {
      scope = card;
      break;
    }
  }
  if (scope === root || scope === frame) return null;
  return scope as HTMLElement;
}

/**
 * Narrowest readable inner width for a shrunk quote box. The
 * media width wins when it is wider; long quoted text keeps a
 * sane measure instead of being squeezed into a portrait
 * frame's width, and the author row (name/handle/time, native
 * ellipsis) never goes below 320px.
 */
function quoteBoxFloor(card: HTMLElement): number {
  let textLen = 0;
  for (const el of card.querySelectorAll(POST_TEXT_SELECTOR)) {
    textLen += (el.textContent || '').trim().length;
  }
  // Floors raised (0.9.54 audit): 280/320 squeezed the author
  // row into ellipsis and truncated quoted text in the narrow
  // box; readable measure wins over hugging portrait media.
  const byText =
    textLen <= 40 ? 340 : textLen <= 140 ? 440 : textLen <= 280 ? 520 : 600;
  const hasAuthor = !!card.querySelector(
    '[data-testid="User-Name"], img[src*="profile_images/"]',
  );
  return Math.max(byText, hasAuthor ? 380 : 340);
}

/** Processed-article signature (scroll jank): the layout observer
 *  queues an article for ANY element churn inside it (counts,
 *  player chrome, lazy placeholders), and reclassifying an
 *  unchanged post paid ancestor walks, TreeWalker text scans,
 *  getComputedStyle and rect reads for zero writes. An article
 *  whose classification inputs are unchanged since its last pass
 *  — and whose tags React has not wiped — is skipped whole.
 *  Inputs captured: status ids (recycle identity), media identity
 *  + intrinsic dims, each medium's ancestor chain (identity,
 *  non-omx class, non-omx/transform inline style, role/testid/
 *  href), structure counts (post text / time / engagement / quote
 *  cards / buttons+labels), post-text content signal (length+hash
 *  per body block, translation/community-note chrome flags,
 *  quote-card residual presence — verdicts read that text, so an
 *  in-place text swap must flip the signature; live counts and
 *  player time are not body text and stay out), frame + scroller
 *  geometry buckets, and the environment (viewport, root class,
 *  full-media flag, image scale/max-height vars). Anything a
 *  verdict reads that changes flips the signature; resize and
 *  settings changes force a full pass from layout.ts. */
interface ArticleRecord {
  sig: string;
  tagged: Array<[HTMLElement, string, string]>;
}
const articleRecords = new WeakMap<HTMLElement, ArticleRecord>();
const elementIds = new WeakMap<Element, number>();
let nextElementId = 1;
function elementId(el: Element): number {
  let id = elementIds.get(el);
  if (id === undefined) {
    id = nextElementId++;
    elementIds.set(el, id);
  }
  return id;
}
const SIGNATURE_STYLE_PROPS =
  /^(?:width|height|min-width|max-width|min-height|max-height|padding|padding-.+|margin|margin-.+|aspect-ratio|overflow|overflow-.+|position|display|flex|flex-.+|top|left|right|bottom|inset|inset-.+|align-self|justify-self|order|grid-.+|gap|row-gap|column-gap|border|border-.+|box-sizing)$/;
function stripSignatureStyle(style: string): string {
  return relevantStyle(style, SIGNATURE_STYLE_PROPS);
}
const TAGGED_SELECTOR =
  `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}, .${RATIO_CLASS}, .${COVER_CLASS}, .${POSTER_CLASS}, .${FIT_CLASS}, .${QUOTE_CLASS}, .${QUOTE_BOX_CLASS}, .${ARROW_HIDDEN_CLASS}`;
function omxTokensOf(el: HTMLElement): string {
  return Array.from(el.classList)
    .filter((c) => c.startsWith('omx-'))
    .sort()
    .join(' ');
}
function omxVarsOf(el: HTMLElement): string {
  return [RATIO_VAR, FIT_W_VAR, FIT_H_VAR, '--omx-frame-w', QUOTE_BOX_W_VAR, THUMB_W_VAR]
    .map((name) => el.style.getPropertyValue(name))
    .join('|');
}
function structureCount(article: HTMLElement): number {
  // Single walk pruning player subtrees via FILTER_REJECT
  // (chrome churns without changing verdicts). Same count as
  // total descendants minus outermost players + descendants.
  let count = 0;
  // Numeric NodeFilter constants: the global is absent in some
  // test/embedded contexts, and a throw here made every
  // signature uncomputable (never skipped).
  const walker = document.createTreeWalker(article, 1 /* SHOW_ELEMENT */, {
    acceptNode: (node: Node) =>
      (node as Element).matches(PLAYER_SELECTOR)
        ? 2 /* FILTER_REJECT */
        : 1 /* FILTER_ACCEPT */,
  });
  while (walker.nextNode()) count++;
  return count;
}
function articleSignature(article: HTMLElement, env: string): string {
  const parts: string[] = [env];
  try {
    const postTexts = article.querySelectorAll<HTMLElement>(POST_TEXT_SELECTOR);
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
      `eg${article.querySelectorAll('.x-engagement-button').length}`,
      `tp${article.querySelectorAll(PHOTO_SELECTOR).length}`,
    );
    // Body-text content (Claude audit P2-2): quote/legacy
    // verdicts read post text, translation chrome and
    // community-note headers, but the signature captured none
    // of it — X swapping text in place (译文/显示原文 or a note
    // header appearing in an existing node, no element churn)
    // left the article skipped with a stale quote verdict.
    // Hash each body block (few KB at most); chrome flags only
    // when a second body block makes the legacy-quote path
    // reachable, matching legacyQuotedRegionOf's own gate, so
    // ordinary posts pay no leaf scan.
    for (const text of postTexts) {
      parts.push(`tx${textSignal(text.textContent || '')}`);
    }
    if (postTexts.length >= 2) {
      let hasTranslation = false;
      let hasCommunityNote = false;
      for (const el of article.querySelectorAll('span, div, button, a')) {
        if (el.children.length !== 0) continue;
        const leaf = (el.textContent || '').trim();
        if (!leaf) continue;
        if (!hasTranslation && TRANSLATION_CHROME_RE.test(leaf)) hasTranslation = true;
        if (!hasCommunityNote && COMMUNITY_NOTE_RE.test(leaf)) hasCommunityNote = true;
        if (hasTranslation && hasCommunityNote) break;
      }
      parts.push(`ch${hasTranslation ? 't' : ''}${hasCommunityNote ? 'c' : ''}`);
    }
    for (const link of article.querySelectorAll<HTMLAnchorElement>(
      'a[href*="/status/"]',
    )) {
      parts.push(`s${link.getAttribute('href') || ''}`);
    }
    for (const card of article.querySelectorAll<HTMLElement>('[role="link"]')) {
      // Residual presence for cards without a body block:
      // isQuoteCard's time-only branch reads card text minus
      // timestamps/separators. Presence only (not content), so
      // player-duration/count churn inside a media card does
      // not flip the signature every second.
      let residual = '';
      if (!card.querySelector(POST_TEXT_SELECTOR)) {
        let text = card.textContent || '';
        for (const time of card.querySelectorAll('time')) {
          text = text.replace(time.textContent || '', ' ');
        }
        residual = /[^\s·•|/\\\-–—\d:]/u.test(text) ? 'r' : '';
      }
      parts.push(`q${elementId(card)}:${relevantClasses(card)}:${residual}`);
    }
    for (const btn of article.querySelectorAll<HTMLElement>(
      'button, [role="button"], [role="tab"], [role="radio"]',
    )) {
      // Engagement labels carry live counts and player labels
      // flip play/pause/mute; arrow/dot labels are the inputs.
      if (btn.classList.contains('x-engagement-button')) continue;
      if (btn.closest(PLAYER_SELECTOR)) continue;
      parts.push(`b${btn.getAttribute('aria-label') || ''}`);
    }
    const descriptor = new Map<Element, string>();
    const describe = (el: Element): string => {
      let text = descriptor.get(el);
      if (text === undefined) {
        const htmlEl = el as HTMLElement;
        text = [
          elementId(el),
          el.tagName,
          relevantClasses(el),
          stripSignatureStyle(htmlEl.getAttribute?.('style') || ''),
          el.getAttribute('role') || '',
          el.getAttribute('data-testid') || '',
          el.tagName === 'A' ? el.getAttribute('href') || '' : '',
        ].join(':');
        descriptor.set(el, text);
      }
      return text;
    };
    const media = article.querySelectorAll<HTMLElement>(
      'img, video, ' + ARTICLE_COVER_SELECTOR,
    );
    for (const el of media) {
      let identity = '';
      if (el.tagName === 'IMG') {
        const img = el as HTMLImageElement;
        const ratio =
          img.naturalWidth > 0 && img.naturalHeight > 0
            ? (img.naturalWidth / img.naturalHeight).toFixed(3)
            : '0';
        identity = `${mediaIdentityKey(img.src || img.getAttribute('src')) || img.getAttribute('src') || ''}|${img.getAttribute('alt') || ''}|${ratio}`;
      } else if (el.tagName === 'VIDEO') {
        const video = el as HTMLVideoElement;
        const ratio =
          video.videoWidth > 0 && video.videoHeight > 0
            ? (video.videoWidth / video.videoHeight).toFixed(3)
            : '0';
        identity = `${mediaIdentityKey(video.getAttribute('poster') || video.poster) || ''}|${ratio}`;
      }
      const chain: string[] = [];
      for (
        let node: Element | null = el;
        node && node !== article;
        node = node.parentElement
      ) {
        chain.push(describe(node));
      }
      parts.push(`m${identity}#${chain.join('>')}`);
    }
    for (const frame of article.querySelectorAll<HTMLElement>(
      `.${SCROLL_X_CLASS}`,
    )) {
      // Carousel paging state only (scrollLeft is a cheap read,
      // no layout): fit/arrow verdicts depend on it.
      parts.push(`g${elementId(frame)}:${frame.scrollLeft > 4 ? 1 : 0}`);
    }
  } catch {
    // A signature that cannot be computed must never match.
    return `uncomputable:${Math.random()}`;
  }
  return parts.join(';');
}
function recordArticle(article: HTMLElement, env: string, knownSig?: string): void {
  try {
    const tagged: ArticleRecord['tagged'] = [];
    for (const el of article.querySelectorAll<HTMLElement>(TAGGED_SELECTOR)) {
      tagged.push([el, omxTokensOf(el), omxVarsOf(el)]);
    }
    articleRecords.set(article, {
      // Reuse the signature computed for the unchanged check:
      // tagging only adds omx-* classes/vars, which the signature
      // deliberately excludes, so recomputing it (full subtree +
      // ancestor-chain scan) after every pass was pure waste —
      // on media-heavy search results it doubled classify cost.
      sig: knownSig ?? articleSignature(article, env),
      tagged,
    });
  } catch {
    /* best effort */
  }
}
function articleUnchanged(
  article: HTMLElement,
  env: string,
  sigOut?: Map<HTMLElement, string>,
): boolean {
  const record = articleRecords.get(article);
  const sig = articleSignature(article, env);
  sigOut?.set(article, sig);
  if (!record || record.sig !== sig) return false;
  // React wiping our classes/vars (re-render) must reclassify even
  // when every input is unchanged.
  for (const [el, tokens, vars] of record.tagged) {
    if (!el.isConnected || !article.contains(el)) return false;
    const now = new Set(omxTokensOf(el).split(' ').filter(Boolean));
    for (const token of tokens.split(' ').filter(Boolean)) {
      if (!now.has(token)) return false;
    }
    if (omxVarsOf(el) !== vars) return false;
  }
  return true;
}
/** Environment part of the signature, read once per pass. */
function classifyEnv(): string {
  const root = document.documentElement;
  let vars = '';
  passRootVars = null;
  try {
    const cs = getComputedStyle(root);
    passRootVars = {
      maxHeight: cs.getPropertyValue('--omx-image-max-height'),
      scale: cs.getPropertyValue('--omx-image-scale'),
    };
    vars = `${passRootVars.maxHeight}|${passRootVars.scale}`;
  } catch {
    /* vars unreadable: viewport/root still key the signature */
  }
  return [
    Math.round((globalThis.innerWidth || 0) / 50),
    Math.round((globalThis.innerHeight || 0) / 50),
    root.className,
    root.getAttribute('data-omx-full-media') || '',
    vars,
  ].join('|');
}

/**
 * Tag media frames. With no argument, every frame on the page;
 * with a set of articles, only those posts (incremental path,
 * v0.9.32 — the full pass with getComputedStyle per shell was a
 * standing tax on every mutation batch). Idempotent; never throws.
 */
export function classifyMediaFrames(
  onlyArticles?: ReadonlySet<HTMLElement>,
  opts?: { force?: boolean },
): void {
  classifyPass++;
  inClassifyPass = true;
  passCapPx = undefined;
  passRootVars = null;
  classifyPerf.passes++;
  try {
    const env = classifyEnv();
    // Incremental batches skip unchanged articles whole (see
    // articleSignature); a full pass always classifies (startup,
    // resize, settings — geometry/verdict inputs may have moved
    // without any article mutation) but still records signatures
    // so the next scroll batch can skip.
    const allArticles = onlyArticles
      ? Array.from(onlyArticles)
      : postElements();
    const knownSigs = new Map<HTMLElement, string>();
    const activeArticles =
      onlyArticles && !opts?.force
        ? allArticles.filter((article) => {
            if (articleUnchanged(article, env, knownSigs)) {
              classifyPerf.skipped++;
              return false;
            }
            return true;
          })
        : allArticles;
    classifyPerf.articles += activeArticles.length;
    if (onlyArticles && activeArticles.length === 0) return;
    const frames = new Map<HTMLElement, boolean>();
    const caps = new Set<HTMLElement>();
    const shells = new Set<HTMLElement>();
    const posterImgs = new Set<HTMLElement>();
    const mark = (frame: HTMLElement | null, multi: boolean): void => {
      if (!frame) return;
      frames.set(frame, (frames.get(frame) ?? false) || multi);
    };
    const frameMediaCounts = new Map<HTMLElement, number>();
    const markChain = (
      media: Element,
      postRoot: Element,
      multi: boolean,
    ): void => {
      const { chain, frame, shells: chainShells } = capChainOf(media, postRoot, multi);
      for (const el of chain) caps.add(el);
      for (const el of chainShells) shells.add(el);
      // A shell that ends up holding several media (carousel track,
      // photo grid) is multi even when reached from one photo, so
      // the width rule never narrows the shared container.
      // A lazy poster + its <video> are one medium, not multi:
      // counting both left the shell full-column (light frame,
      // side blanks, badge at shell corner) instead of scaled.
      // Recounting a shared frame's media for every medium in it
      // was O(media^2) subtree scans on carousels/grids.
      let frameMediaCount = frame ? frameMediaCounts.get(frame) : 0;
      if (frame && frameMediaCount === undefined) {
        frameMediaCount =
          distinctVideoCount(
            Array.from(frame.querySelectorAll<HTMLVideoElement>('video')),
            Array.from(frame.querySelectorAll<HTMLImageElement>('img')).filter(
              (img) => isPosterImage(img),
            ),
          ) +
          Array.from(
            frame.querySelectorAll<HTMLImageElement>('img[src*="pbs.twimg.com/media/"]'),
          ).filter((img) => !isPosterImage(img)).length;
        frameMediaCounts.set(frame, frameMediaCount);
      }
      frameMediaCount ??= 0;
      const frameMulti = multi || frameMediaCount > 1;
      mark(frame, frameMulti);
    };

    // Old DOM frames (multi = more than one tweetPhoto inside).
    const photoRoots: ParentNode[] = onlyArticles ? activeArticles : [document];
    for (const photo of photoRoots.flatMap((r) =>
      Array.from(r.querySelectorAll<HTMLElement>(PHOTO_SELECTOR)),
    )) {
      try {
        const frame = photo.closest<HTMLElement>(OLD_FRAME_SELECTOR);
        if (!frame) continue;
        const multi = frame.querySelectorAll(PHOTO_SELECTOR).length > 1;
        mark(frame, multi);
        caps.add(frame);
        caps.add(photo);
        for (const img of photo.querySelectorAll<HTMLImageElement>('img')) {
          caps.add(img);
          if (isPosterImage(img)) posterImgs.add(img);
        }
      } catch {
        /* one bad photo must not stop the rest */
      }
    }

    // New DOM: group post images by post so grid cells (one frame
    // per photo, several photos per post) count as multi. Photos
    // sharing one overflow-hidden container mark that container
    // once (frames/caps are a Map/Set).
    for (const article of activeArticles) {
      try {
        // Posters are not post photos: the old-DOM
        // branch ([data-testid="tweetPhoto"] img) counts the video
        // poster <img> as a photo, so poster+video tallied 2 and
        // 13/14 real-X videos were tagged multi (full width,
        // escaping imageScale). Plain /media/ ad/lazy posters
        // count the same way via isPosterImage. Poster chains are
        // still classified below, as the video's own medium.
        const allImages = allPostImagesOf(article);
        const images = allImages.filter((img) => !isPosterImage(img));
        const posters = Array.from(
          article.querySelectorAll<HTMLImageElement>('img'),
        ).filter((img) => isPosterImage(img));
        const videos = Array.from(article.querySelectorAll<HTMLVideoElement>('video'));
        // Mixed media counts as multi: a video+photo carousel
        // narrowed like a single photo breaks its slide cells
        // exactly like a photo grid. Counted per media scope (own
        // post vs nested quoted article vs role="link" quote
        // card): a quoted post's media must not widen the outer
        // frame, and the quote's own grid/carousel still counts
        // multi inside the card. Poster+video are one medium,
        // counted by poster identity (distinctVideoCount): two
        // poster <img>s of one video are still one medium.
        const scopeMulti = new Map<Element, boolean>();
        const scopeOf = new Map<Element, Element>();
        const scopeFor = (node: Element): Element => {
          let scope = scopeOf.get(node);
          if (!scope) {
            scope = mediaScopeOf(article, node);
            scopeOf.set(node, scope);
          }
          return scope;
        };
        const multiFor = (node: Element): boolean => {
          const scope = scopeFor(node);
          let verdict = scopeMulti.get(scope);
          if (verdict === undefined) {
            const inScope = (el: Element): boolean => scopeFor(el) === scope;
            const count =
              images.filter(inScope).length +
              distinctVideoCount(videos.filter(inScope), posters.filter(inScope));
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
        // Lazy posters: no <video> exists until play, so classify
        // the poster shell up front or it renders as a full-column
        // light frame and only rescales after the click. Includes
        // plain /media/ posters (isPosterImage), not just
        // thumb-path ones.
        for (const img of posters) {
          markChain(img, article, multiFor(img));
        }
        // Link-card thumbnails and article covers: single-media
        // cards whose cover shell reserves the blank height. The
        // shell climb stops at the card's title/excerpt text, so
        // only the cover box is capped, never the whole card.
        for (const img of article.querySelectorAll<HTMLImageElement>(CARD_IMAGE_SELECTOR)) {
          markChain(img, article, false);
        }
        for (const cover of article.querySelectorAll<HTMLElement>(ARTICLE_COVER_SELECTOR)) {
          markChain(cover, article, false);
        }
      } catch {
        /* best effort per post */
      }
    }

    for (const el of caps) {
      try {
        addClass(el, CAP_CLASS);
      } catch {
        /* best effort per element */
      }
    }
    for (const el of shells) {
      try {
        addClass(el, SHELL_CLASS);
      } catch {
        /* best effort per element */
      }
    }
    for (const el of posterImgs) {
      try {
        addClass(el, POSTER_CLASS);
      } catch {
        /* best effort per element */
      }
    }
    // React reuses DOM nodes across posts: a container tagged for a
    // previous post's media must not keep its cap when reused for a
    // text post (that would clip text at the image max-height).
    // Drop stale tags outside the popup clone (whose copied tags
    // are intentional and not part of this classification pass).
    const taggedSelector =
      `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}, .${RATIO_CLASS}, .${COVER_CLASS}, .${POSTER_CLASS}, .${FIT_CLASS}, .${QUOTE_CLASS}`;
    const tagged = onlyArticles
      ? activeArticles.flatMap((a) =>
          Array.from(a.querySelectorAll<HTMLElement>(taggedSelector)),
        )
      : Array.from(document.querySelectorAll<HTMLElement>(taggedSelector));
    for (const el of tagged) {
      try {
        if (el.closest('.omx-tweet-popup')) continue;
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
          removeVar(el, '--omx-frame-w');
          removeVar(el, RATIO_VAR);
          removeVar(el, LEGACY_RATIO_VAR);
          removeVar(el, FIT_W_VAR);
          removeVar(el, FIT_H_VAR);
          removeVar(el, THUMB_W_VAR);
        }
        // Scroll-x lives on whichever ancestor actually scrolls
        // (frame, shell or inner cap/track), so it is only stale
        // when the element left the whole tagged chain; the
        // re-tagging pass below toggles it for every chain member.
        if (!frames.has(el) && !caps.has(el) && !shells.has(el)) {
          removeClass(el, SCROLL_X_CLASS);
        }
      } catch {
        /* best effort per element */
      }
    }
    // Read/write phases (scroll jank): verdict reads (computed
    // style, rects) for every frame first, then the tag/var
    // writes, so a batch pays one style/layout invalidation
    // instead of one forced reflow per frame (write frame A,
    // measure frame B, write B, measure C...). Fit verdicts are
    // the exception: they measure geometry WITH the ratio/multi
    // tags applied (as the old per-frame loop did), so they run
    // as a second read phase after the frame writes, followed by
    // the fit/arrow/scroll-x writes.
    interface FrameVerdict {
      frame: HTMLElement;
      isMulti: boolean;
      inlineW: number | null;
      ratio: number | null;
      cover: boolean;
      scrollX: boolean;
      quote: boolean;
      thumbW: number | null;
      watchRatio: boolean;
    }
    const verdicts: FrameVerdict[] = [];
    classifyPerf.frames += frames.size;
    for (const [frame, isMulti] of frames) {
      try {
        // X sometimes sizes a narrow/portrait frame with inline px
        // width/height inside a shrink-to-fit wrapper (align-self:
        // flow-start + inline max-width, live Mac 2026-12-13). A
        // percentage width against that indefinite containing block
        // resolves to 0 -> 0x456 blank. Tag it and let CSS scale
        // the definite px width instead of the column percentage.
        const iw = parseFloat(frame.style.width);
        const inlineW =
          !isMulti && frame.style.width.endsWith('px') && iw > 0 ? iw : null;
        // Aspect-synced sizing: ratio var + class drive the CSS
        // width cap (max-height * ratio) and aspect-ratio height,
        // single and multi alike. The popup clone is a static
        // snapshot whose ratio prepareCloneMedia may have set from
        // natural sizes the clone itself no longer reports (dead
        // blob video, unloaded poster): keep that verdict when no
        // source here can recompute it, instead of stripping the
        // clone back to the fixed 680x52vh letterbox box.
        const inPopup = !!frame.closest('.omx-tweet-popup');
        classifyPerf.ratioVerdicts++;
        const verdict = frameRatioOf(frame, isMulti, !inPopup);
        let ratio = verdict.ratio;
        // Clone snapshot: intrinsic size is usually unreadable in
        // the clone (dead blob video, unloaded poster), so the
        // container/spacer ratio found here must not clobber the
        // intrinsic-synced ratio prepareCloneMedia set from the
        // original post (portrait clone in a 16:9 spacer went back
        // to the 680px letterbox box).
        if (inPopup && !verdict.intrinsicKnown) {
          try {
            const existing = saneRatio(
              parseFloat(getComputedStyle(frame).getPropertyValue(RATIO_VAR)),
            );
            if (existing) ratio = existing;
          } catch {
            /* keep verdict */
          }
        }
        // Frame is itself the horizontal snap scroller: tag it so
        // the multi-photo rules keep it scrollable. Detection
        // must not read computed overflowX here: once MULTI_CLASS
        // lands our own CSS owns that property, and the old read
        // self-locked scroll-x off forever (audit #1). Native
        // signals + geometry only, and no scrollWidth gate on
        // the signal path, so a not-yet-laid-out carousel keeps
        // its identity across re-classification (idempotent).
        // Read before the multi write, as the old loop did.
        const scrollX = isMulti && isScrollXElement(frame);
        // Quote-card media is already a thumbnail column beside
        // the quoted text; applying imageScale again shrank it
        // to half the thumb box with blank either side (user
        // screenshot 2026-12-16, frame 85px in a 169px box).
        // Tag it so CSS fills the thumb box instead.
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
            return (pcs.display === 'flex' || pcs.display === 'inline-flex') &&
              !pcs.flexDirection.startsWith('column')
              ? tw
              : null;
          })(),
          frame,
          isMulti,
          inlineW,
          ratio,
          cover:
            verdict.cover ||
            (inPopup &&
              !verdict.intrinsicKnown &&
              frame.classList.contains(COVER_CLASS)),
          scrollX,
          quote,
          // Container ratio stands until the intrinsic size
          // arrives, then the frame re-syncs to the video (or
          // cover verdict).
          watchRatio: !inPopup && !verdict.intrinsicKnown,
        });
      } catch {
        /* best effort per frame */
      }
    }
    for (const v of verdicts) {
      try {
        const { frame } = v;
        addClass(frame, FRAME_CLASS);
        if (v.inlineW) {
          addClass(frame, INLINE_CLASS);
          setVar(frame, '--omx-frame-w', `${v.inlineW}px`);
        } else {
          removeClass(frame, INLINE_CLASS);
          removeVar(frame, '--omx-frame-w');
        }
        removeVar(frame, LEGACY_RATIO_VAR);
        if (v.ratio) {
          // Hysteresis: poster-natural vs video-intrinsic ratios
          // differ by <1% and alternate as the player swaps
          // poster<->video; rewriting the var each time nudged
          // the frame height by a pixel per pass (phaseAG2).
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
        /* best effort per frame */
      }
    }
    // Second read phase: shrink-to-content + dead arrows (round
    // 3), measured with ratio/multi tags applied; chain scroll-x
    // verdicts; and the currently-hidden arrows (cleanup scope).
    // The popup clone gets its own verdict at clone geometry; the
    // inherited fit/arrow tags are stripped at clone time.
    const multiFrames = new Set(
      Array.from(frames).filter(([, m]) => m).map(([f]) => f),
    );
    const multiAncestors = new Set<Element>();
    for (const f of multiFrames) {
      for (let n = f.parentElement; n; n = n.parentElement) {
        if (multiAncestors.has(n)) break;
        multiAncestors.add(n);
      }
    }
    const hasMultiAncestor = (el: Element): boolean => {
      for (let n = el.parentElement; n; n = n.parentElement) {
        if (multiFrames.has(n as HTMLElement)) return true;
      }
      return false;
    };
    const fitVerdicts: Array<{ frame: HTMLElement; fit: FitVerdict }> = [];
    for (const v of verdicts) {
      try {
        classifyPerf.fitVerdicts++;
        const nestedInMultiFrame = hasMultiAncestor(v.frame);
        fitVerdicts.push({
          frame: v.frame,
          fit: fitVerdictOf(v.frame, v.isMulti, nestedInMultiFrame),
        });
      } catch {
        /* best effort per frame */
      }
    }
    // Ancestor chain: the scroller is often not the frame but a
    // shell/cap inside it (track inside the absolute layer, or
    // the absolute layer itself). Tag every chain member that is
    // a potential scroller so the CSS never clips it, whichever
    // level X put the scroll container at. Single-media chains
    // are excluded via the frame multi verdict: a lone video's
    // wrapper must not gain overflow-x:auto.
    const chainScrollX: Array<[HTMLElement, boolean]> = [];
    for (const el of new Set([...caps, ...shells])) {
      try {
        if (frames.has(el)) continue; // handled with its verdict above
        const inMulti = multiAncestors.has(el) || hasMultiAncestor(el);
        chainScrollX.push([el, inMulti && isScrollXElement(el)]);
      } catch {
        /* best effort per element */
      }
    }
    // Arrows hidden by an earlier verdict whose frame left this
    // pass (recycled node, media removed) must come back: only
    // arrows a frame verdict claimed below stay hidden. Popup
    // arrows are claimed by the clone's own frame verdict when
    // the clone article is in the batch; a batch that does not
    // include the popup never touches them (scope below).
    const hiddenArrows = onlyArticles
      ? activeArticles.flatMap((a) =>
          Array.from(a.querySelectorAll<HTMLElement>(`.${ARROW_HIDDEN_CLASS}`)),
        )
      : Array.from(document.querySelectorAll<HTMLElement>(`.${ARROW_HIDDEN_CLASS}`));
    const arrowsSeen = new Set<HTMLElement>();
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
        /* best effort per frame */
      }
    }
    for (const [el, on] of chainScrollX) {
      try {
        toggleClass(el, SCROLL_X_CLASS, on);
      } catch {
        /* best effort per element */
      }
    }
    for (const el of hiddenArrows) {
      try {
        if (!arrowsSeen.has(el)) removeClass(el, ARROW_HIDDEN_CLASS);
      } catch {
        /* best effort per element */
      }
    }
    // Quote-box shrink (0.9.47): wide-quote media height-caps
    // narrower than the quote card (double-vertical multi at
    // max-height * ratio, left-aligned), leaving a large blank
    // inside the bordered box on the right — popup and timeline
    // alike. Tag the card with the capped media width (floored
    // for readable quoted text/author) and let CSS shrink the
    // box to it. Only frame widths that are stable under the
    // shrink qualify: multi (min(100%, cap * ratio) — the box
    // inner width lands on the frame width, a fixed point),
    // popup frames (vw/680/cap formula, no % of the card),
    // inline-px frames (definite px), and single frames at
    // full-media/scale >= 1. A scaled single frame
    // (scale * 100% of the card) would shrink again inside the
    // shrunk box and spiral, so it keeps the full-width box.
    // Condensed quote thumbs (v.quote) sit beside the text and
    // never shrink the box. Hysteresis: once tagged, the
    // current right blank is ~padding by construction, so the
    // keep verdict compares the target against the card's
    // available (parent) width instead of re-measuring blank —
    // otherwise tag/remove would oscillate every pass.
    try {
      const layoutOn = !!document.getElementById('omx-layout-style');
      const rootEl = document.documentElement;
      const fullMedia = rootEl.getAttribute('data-omx-full-media') === '1';
      let imageScale = 0.5;
      try {
        const parsed = parseFloat(
          rootVars()?.scale ??
            getComputedStyle(rootEl).getPropertyValue('--omx-image-scale'),
        );
        if (parsed > 0) imageScale = parsed;
      } catch {
        /* keep default */
      }
      // Timeline height cap in px, for the un-clamped formula
      // floor below (--omx-image-max-height is a vh value).
      let capPx = (globalThis.innerHeight || 0) / 2;
      try {
        const raw = (rootVars()?.maxHeight ??
          getComputedStyle(rootEl).getPropertyValue('--omx-image-max-height')
        ).trim();
        const parsed = parseFloat(raw);
        if (parsed > 0) {
          capPx = raw.endsWith('vh')
            ? (parsed / 100) * (globalThis.innerHeight || 0)
            : parsed;
        }
      } catch {
        /* keep 50vh default */
      }
      interface QuoteBoxGroup {
        frameW: number;
        frameRight: number;
        frameTop: number;
        frameLeft: number;
        // Un-clamped cap * ratio width (timeline): once the box
        // shrinks, the frame's 100% clamps to the shrunk inner
        // width, so a resize / max-height increase would never
        // grow it back from the measured rect alone (ratchet-
        // down, Gemini audit 0.9.47). The formula floor lets the
        // target grow again; bounded by available width at the
        // card stage. Fit frames are exempt: their measured
        // shrink-to-content width is intentionally below cap.
        formulaCapW: number;
      }
      const groups = new Map<HTMLElement, QuoteBoxGroup>();
      for (const v of verdicts) {
        try {
          if (v.quote || v.cover) continue;
          // Outermost frame only: a slide/cell frame inside the
          // capped container must not drive the box width.
          if (verdicts.some((o) => o !== v && o.frame.contains(v.frame))) {
            continue;
          }
          const inPopup = !!v.frame.closest('.omx-tweet-popup');
          if (!inPopup && !layoutOn) continue;
          if (
            !v.isMulti &&
            !inPopup &&
            !v.inlineW &&
            !fullMedia &&
            imageScale < 0.999
          ) {
            continue;
          }
          const card = quoteCardOf(v.frame);
          if (!card) continue;
          // A poll / link card inside the quote has its own
          // full-width rows; shrinking to the media width could
          // squeeze them, so those cards keep the full box.
          if (
            card.querySelector(
              '[role="radio"], [data-testid="card.wrapper"]',
            )
          ) {
            continue;
          }
          if (
            card.classList.contains(FRAME_CLASS) ||
            card.classList.contains(SHELL_CLASS)
          ) {
            continue;
          }
          const fr = v.frame.getBoundingClientRect();
          const cr = card.getBoundingClientRect();
          if (fr.width < 120 || cr.width < 320) continue;
          // Media beside the quoted text (condensed layout the
          // quote verdict missed): shrinking the box would
          // squeeze the text column, never do it.
          let besideText = false;
          for (const t of card.querySelectorAll(POST_TEXT_SELECTOR)) {
            const tr = t.getBoundingClientRect();
            if (
              tr.width > 40 &&
              fr.top < tr.bottom - 8 &&
              fr.left > tr.left + 40 &&
              tr.right <= fr.left + 8
            ) {
              besideText = true;
              break;
            }
          }
          if (besideText) continue;
          // Popup transient guard: classify can run during the
          // modal rise animation / before the clone column
          // settles, when the frame rect is scaled or flex-shrunk
          // below its formula width (live phaseAZ: frame measured
          // 602, box shrunk to 628, settled frame 680 overflowed
          // the card by 53px and no later mutation reclassified).
          // The popup width formula is definite (vw/680/52vh *
          // ratio, natural-capped for single), so floor the
          // target at the formula width, not the transient rect.
          let formulaW = 0;
          if (inPopup) {
            formulaW = Math.min(
              (globalThis.innerWidth || 0) * 0.64,
              680,
              (globalThis.innerHeight || 0) * 0.52 * (v.ratio || 999),
            );
            if (!v.isMulti) {
              const natural = parseFloat(
                v.frame.style.getPropertyValue('--omx-natural-w'),
              );
              if (natural > 0) formulaW = Math.min(formulaW, natural);
            }
          }
          const formulaCapW =
            !inPopup && v.ratio && !v.inlineW && !v.frame.classList.contains(FIT_CLASS)
              ? capPx * v.ratio
              : 0;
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
              frameLeft: fr.left,
            });
          }
        } catch {
          /* best effort per frame */
        }
      }
      const desired = new Set<HTMLElement>();
      // Read phase first, writes after: interleaving rect reads
      // with setVar/addClass forced a synchronous layout per
      // quote card (both audits). Targets are formula/frame
      // based, so a nested card measured before its outer card
      // shrinks still fits its own frame width.
      const quoteWrites: Array<[HTMLElement, number]> = [];
      for (const [card, group] of groups) {
        try {
          const parent = card.parentElement;
          if (!parent) continue;
          const pcs = getComputedStyle(parent);
          // A row-flex parent allocates the card a share of a
          // row (condensed thumb layout); its content width is
          // not the card's available width.
          if (
            (pcs.display === 'flex' || pcs.display === 'inline-flex') &&
            !pcs.flexDirection.startsWith('column')
          ) {
            continue;
          }
          const pr = parent.getBoundingClientRect();
          const available =
            pr.width -
            (parseFloat(pcs.paddingLeft) || 0) -
            (parseFloat(pcs.paddingRight) || 0);
          const cs = getComputedStyle(card);
          const chromeX =
            (parseFloat(cs.paddingLeft) || 0) +
            (parseFloat(cs.paddingRight) || 0) +
            (parseFloat(cs.borderLeftWidth) || 0) +
            (parseFloat(cs.borderRightWidth) || 0);
          const cr = card.getBoundingClientRect();
          const contentRight =
            cr.right -
            (parseFloat(cs.paddingRight) || 0) -
            (parseFloat(cs.borderRightWidth) || 0);
          const effectiveFrameW = Math.max(
            group.frameW,
            Math.min(group.formulaCapW, Math.max(0, available - chromeX)),
          );
          const target = Math.ceil(
            Math.max(effectiveFrameW, quoteBoxFloor(card)) + chromeX,
          );
          const blankRight = contentRight - group.frameRight;
          const tagged = card.classList.contains(QUOTE_BOX_CLASS);
          // Shrink-to-fit parent: available == current card
          // width by construction, so a tagged steady state
          // (target == card width) must keep the tag or it
          // would remove/re-add every pass. Only a parent with
          // real room beyond the card proves the box can grow
          // back to full width.
          const fitsAvailable =
            target < available - 24 ||
            (tagged && available <= cr.width + 24);
          if (fitsAvailable && (blankRight > 56 || tagged)) {
            quoteWrites.push([card, target]);
            desired.add(card);
          }
        } catch {
          /* best effort per card */
        }
      }
      for (const [card, target] of quoteWrites) {
        setVar(card, QUOTE_BOX_W_VAR, `${target}px`);
        addClass(card, QUOTE_BOX_CLASS);
      }
      // Stale shrink cleanup: cards in the classified articles
      // (plus quote-box ancestors of a nested-article batch)
      // that no longer qualify — media removed, recycled node,
      // layout/scale change — lose the tag. A card whose frame
      // was not in this batch (batch was a sibling subtree) is
      // left for the pass that classifies its frame.
      const cleanup = new Set<HTMLElement>();
      if (onlyArticles) {
        for (const article of activeArticles) {
          for (const el of article.querySelectorAll<HTMLElement>(
            `.${QUOTE_BOX_CLASS}`,
          )) {
            cleanup.add(el);
          }
          for (
            let el: HTMLElement | null = article.parentElement;
            el && !el.classList.contains('omx-tp-body');
            el = el.parentElement
          ) {
            if (el.classList.contains(QUOTE_BOX_CLASS)) cleanup.add(el);
          }
        }
      } else {
        for (const el of document.querySelectorAll<HTMLElement>(
          `.${QUOTE_BOX_CLASS}`,
        )) {
          cleanup.add(el);
        }
      }
      for (const card of cleanup) {
        try {
          if (desired.has(card)) continue;
          const frameOutsideBatch = Array.from(
            card.querySelectorAll<HTMLElement>(`.${FRAME_CLASS}`),
          ).some(
            (f) =>
              !verdicts.some((v) => v.frame === f) &&
              !activeArticles.some((a) => a.contains(f)),
          );
          if (frameOutsideBatch && onlyArticles) continue;
          removeClass(card, QUOTE_BOX_CLASS);
          removeVar(card, QUOTE_BOX_W_VAR);
        } catch {
          /* best effort per card */
        }
      }
    } catch {
      /* quote-box shrink is best-effort */
    }
    // Record processed signatures AFTER tagging, so the stored
    // signature describes the tagged steady state the next batch
    // will compare against.
    for (const article of activeArticles) {
      if (article.isConnected) {
        recordArticle(article, env, knownSigs.get(article));
      }
    }
  } catch {
    // Classification is best-effort; it must never break the page.
  } finally {
    inClassifyPass = false;
    publishClassifyPerf();
  }
}

/** Remove every media-frame tag (master switch turned off): the
 *  layout CSS is already gone, but stale classes would still steer
 *  lightbox/popup frame detection and leave inline vars behind. */
export function clearMediaFrames(): void {
  const taggedSelector =
    `.${FRAME_CLASS}, .${CAP_CLASS}, .${SHELL_CLASS}, .${MULTI_CLASS}, .${INLINE_CLASS}, .${SCROLL_X_CLASS}, .${RATIO_CLASS}, .${COVER_CLASS}, .${POSTER_CLASS}, .${FIT_CLASS}, .${ARROW_HIDDEN_CLASS}, .${QUOTE_CLASS}, .${QUOTE_BOX_CLASS}`;
  for (const el of document.querySelectorAll<HTMLElement>(taggedSelector)) {
    el.classList.remove(FRAME_CLASS, CAP_CLASS, SHELL_CLASS, MULTI_CLASS, INLINE_CLASS, SCROLL_X_CLASS, RATIO_CLASS, COVER_CLASS, POSTER_CLASS, FIT_CLASS, ARROW_HIDDEN_CLASS, QUOTE_CLASS, QUOTE_BOX_CLASS);
    el.style.removeProperty('--omx-frame-w');
    el.style.removeProperty(RATIO_VAR);
    el.style.removeProperty(LEGACY_RATIO_VAR);
    el.style.removeProperty(FIT_W_VAR);
    el.style.removeProperty(FIT_H_VAR);
    el.style.removeProperty(QUOTE_BOX_W_VAR);
    el.style.removeProperty(THUMB_W_VAR);
  }
  // Pending ratio watches: the once listener stays armed, but
  // its dedupe flag must not survive an off->on cycle — if the
  // media loads while disabled (listener fires, classify is
  // skipped) or never fires, a stale flag would block
  // watchMediaRatio from ever re-arming that medium.
  for (const el of document.querySelectorAll<HTMLElement>('[data-omx-ratio-watch]')) {
    delete el.dataset.omxRatioWatch;
  }
}
