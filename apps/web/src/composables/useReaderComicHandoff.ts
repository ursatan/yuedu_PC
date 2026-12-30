import { computed, nextTick, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import {
  COMIC_BOTTOM_SCREENS,
  comicAdoptDelta,
  comicNearBottom,
  comicPrependDelta,
  comicSeamReached,
  comicUpAdoptReached,
} from '../utils/comic-scroll-anchor';

/**
 * 阅读浮层「漫画三章拼接」（`#841` / `#907` / `#910`）的**预取 + 交接 + 滚动几何**。
 *
 * 搬出的是「滚到交界会发生什么」这一整条链：
 *  · **预取**：`setupComicObserver`（`IntersectionObserver` 观察 `.rd-imgwrap[data-cch]`，
 *    窗口 `20% 0 200% 0`）+ `loadComicNeighbor`（单飞；向上前插后补一次 `scrollTop`）；
 *  · **交接**：`comicMaybeAdopt`（方向闸门 + 交接带判定）→ `comicAdopt`
 *    （换章 + 槽位切换 + 按分隔条锚点补一次 `scrollTop`，失败留在原章）；
 *  · **连滚**：`comicChainTo` / `comicOnScroll`（关闭拼接时的 Legado 式触底切章）；
 *  · **几何**：`comicChTopRel` / `comicChunkTopViewportRel` / `comicAnchor` / `pinComicAnchor`。
 *
 * ⚠️ 刻意**没搬**（仍在 `ReaderOverlay.vue`）：
 *  · 图片状态表 `comicStatus/comicDims/comicUrl` 与 `ComicImageQueue`（渲染与取图，属第 4-1 组）；
 *  · 缩放 / 大图查看器 / 指针手势（纯交互，不参与交接判定）；
 *  · `<template>` 里的 `.rd-comic` 结构与 class。
 *
 * 行为零差异：锚点「换 DOM 前量、同一微任务链里补一次」的时序、`comicAdoptTarget.stAtSwap`
 * 的取法、`releaseComicFarChapters` 的保留集、失败回落（留在原章）都与搬之前逐字相同。
 */
export interface ComicChunk {
  chIdx: number;
  title: string;
  images: string[];
}

export interface ReaderComicHandoffDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 正文格 `.se-body`（唯一滚动容器） */
  pageBodyEl: Ref<HTMLElement | null>;
  /** 漫画图片列表是否成立（组件内 `comicVisible`，含 `showImages` / `!html` 判据） */
  comicVisible: ComputedRef<boolean>;
  /** 三章拼接是否生效（用户开关 × 非分页 × 漫画正文） */
  comicMergeOn: ComputedRef<boolean>;
  /** 缩放中（`comicZoom > 1`）：交接与滚轮入口都让位（getter：`comicZoom` 声明得更晚） */
  zoomActive: () => boolean;
  /** 把某张图交给组件里的 `ComicImageQueue`（预取队列留在组件：它写的是渲染状态表） */
  requestImage: (chIdx: number, i: number, p: string) => void;
  /** 释放 ±1 章之外的图片状态（组件持有那三张表） */
  pruneFarChapterImages: (keep: Set<number>) => void;
  /** 最近的非卷章节下标（与卷曲 / 分页共用同一口径，仍在组件里） */
  readableNeighborIdx: (dir: -1 | 1) => number | null;
  /** 滚轮入口要先停自动滚动（`onAutoScrollUserInput`，在 `useReaderAutoScroll` 里） */
  onUserInput: () => void;
}

/** `#907` 预取窗口**上下不对称**：向下仍留 2 屏（保证滚下去不断图），向上只留 20%。 */
const COMIC_PREFETCH_MARGIN = '20% 0px 200% 0px';
/** `#841` 相邻三章无缝列表：**只保留 ±1 章**（当前 + 前 + 后）。 */
const COMIC_CHAPTER_SPAN = 1;

export function useReaderComicHandoff(deps: ReaderComicHandoffDeps) {
  const { r, pageBodyEl, comicVisible, comicMergeOn } = deps;

  /* ==================== `#841` 相邻三章无缝拼接：滚动交接 + 一次性补偿 ==================== */

  /** 本章/相邻章的图片清单（标题做分隔条，不阻断滚动） */
  const comicPrevCh = ref<ComicChunk | null>(null);
  const comicNextCh = ref<ComicChunk | null>(null);
  const comicPrevLoading = ref(false);
  const comicNextLoading = ref(false);
  /**
   * `#910` **已渲染的当前章号**（≠ `r.chapterIdx`）。
   *
   * `openChapter()` 是「先同步改 `chapterIdx`，再异步取正文改 `chapter`」：
   * 若 `comicChunks` 直接信 `chapterIdx`，打开过程中的一段会出「旧章的图贴上新章号、
   * 真正的 next 段被按章号去重掉」⇒ 文档高度骤减 ⇒ 浏览器夹取 `scrollTop`
   * （随后被交接补偿误当成用户滚动，正是「跳页」的真因之一）。
   * 这里只在 `r.chapter` 真正换代时（`watch(() => r.chapter)`，Vue `pre` 段、渲染前）更新。
   */
  const comicCurIdx = ref(r.chapterIdx);

  /**
   * 交接目标（供 `watch(r.chapter)` 识别「这是滚动接续，不是用户翻章」）。
   *
   * `#910` 起它同时携带槽位切换所需的数据：
   *  · `old`：旧当前章的拼接段（交接后变成 prev/next，保证 DOM 总高度不出现「只剩新章」）；
   *  · `stAtSwap`：换 DOM **前**（浏览器夹取前）的真实 `scrollTop`，补偿只认它；
   *  · `dir`：向下交接把旧章放 prev，向上交接放 next。
   */
  const comicAdoptTarget = ref<{
    idx: number;
    dir: -1 | 1;
    old: ComicChunk;
    stAtSwap: number | null;
  } | null>(null);
  const comicAdopting = ref(false);
  /**
   * `#862` **手动补偿窗口**：这段窗口内关掉浏览器原生滚动锚定。
   *
   * 原来整个拼接模式都关着它（`.se-comic-merge`），于是「视口上方的图片加载出真实高度」
   * 没有任何机制兜住 ⇒ 画面被顶走（用户报的「交界处回跳」）。
   * 现在只在**我们自己要手动改 scrollTop** 的时刻关：
   *  · `comicAdopt`（交接落位）
   *  · `loadComicNeighbor(-1)` 的前插补偿
   * 其余时间交给浏览器原生锚定 —— 图片高度变化、远处章被释放都由它兜。
   */
  const comicAnchorBusy = ref(false);
  let comicLastSt = 0;
  let comicLastDir = 0;

  /** 三章拼接列表（模板 `v-for` 用；`#907` 按章号去重，key 与锚点都唯一） */
  const comicChunks = computed<ComicChunk[]>(() => {
    if (!comicVisible.value) return [];
    /**
     * `#907` **按章号去重**：`openChapter()` 落地到 `comicAdopt` 撤 next 之间有一拍，
     * `r.chapterIdx` 已经是新章、而 `comicNextCh` 还指着同一章 ⇒ 同号两份、`v-for` key 重复。
     * Vue 的 keyed diff 遇到重复 key 会做无意义的节点搬移，`[data-ccch=N]` 也可能命中两份。
     * 这里保留先出现的（prev → 当前 → next），保证 key 与锚点都唯一。
     */
    const out: ComicChunk[] = [];
    const seen = new Set<number>();
    const push = (c: ComicChunk): void => {
      if (seen.has(c.chIdx)) return;
      seen.add(c.chIdx);
      out.push(c);
    };
    if (comicMergeOn.value && comicPrevCh.value) push(comicPrevCh.value);
    push({ chIdx: comicCurIdx.value, title: r.displayTitle, images: r.chapter?.paragraphs ?? [] });
    if (comicMergeOn.value && comicNextCh.value) push(comicNextCh.value);
    return out;
  });

  /**
   * `#841` **释放 ±1 章之外的一切**（DOM 由 `comicChunks` 重建自动移除；这里清状态表，
   * 已解码位图随 `<img>` 卸载交给 GC，避免一直翻章内存无界增长）。
   */
  function releaseComicFarChapters(): void {
    const cur = comicCurIdx.value;
    /**
     * `#910` 前插/后接的相邻章可能**跳过卷标题行**（`readableNeighborIdx` 口径），
     * 于是 `prev/next` 不一定等于 `cur ± 1`。它们已经真实挂在 DOM 上，必须一并保留；
     * 否则会被这里当成「远处章」清掉，前插后立刻消失（上滑就永远进不了上一章）。
     */
    const keep = new Set([cur - COMIC_CHAPTER_SPAN, cur, cur + COMIC_CHAPTER_SPAN]);
    if (comicPrevCh.value) keep.add(comicPrevCh.value.chIdx);
    if (comicNextCh.value) keep.add(comicNextCh.value.chIdx);
    deps.pruneFarChapterImages(keep);
  }

  /**
   * 章节分隔条相对视口顶部的偏移（交接落位补偿的锚点）。
   *
   * `#907` **锚点必须唯一**：同一章在交接瞬态可能出现两份（见 `comicChunks` 去重注释）。
   * 命中多份时 `querySelector` 拿到的可能是错误的那份（相对顶部 ~0）⇒ 补偿整章量级。
   * 这种测量宁可返回 `null` 不动，也不要把视口甩进新章中部。
   */
  function comicChTopRel(ch: number): number | null {
    const body = pageBodyEl.value;
    if (!body) return null;
    const els = body.querySelectorAll<HTMLElement>(`[data-ccch="${ch}"]`);
    if (els.length !== 1) return null;
    return els[0]!.getBoundingClientRect().top - body.getBoundingClientRect().top;
  }

  /**
   * 取相邻章做无缝拼接（**单飞**，与文本无限滚动的 `infLoad` 同语义：不切当前章）。
   * 只在图片型章节生效；取到的段落必须像图片地址（PDF 页标记 / 空 ⇒ 丢弃）。
   * ⚠️ 前插上一章会让当前章整体下移 ⇒ 这里**只补偿一次** `scrollTop`（不在 scroll 回调里）。
   *
   * `#910` 恢复**双向拼接**：
   *  · 向下仍只追加尾部（不新增上方内容，无需补偿）；
   *  · 向上把上一章前插到头部，插入后按「当前章分隔条相对视口」的位移补一次 `scrollTop`，
   *    期间关掉浏览器原生滚动锚定，避免两边各补一次。这样章首继续上滑就能顺滑进入上一章，
   *    而不是走 `comicChainTo(-1)` 的整章硬切（后者会先归零再跳章尾，用户实测有跳跃）。
   */
  async function loadComicNeighbor(dir: -1 | 1): Promise<void> {
    if (!comicMergeOn.value || comicAnchorBusy.value) return;
    if (dir === 1 ? comicNextLoading.value : comicPrevLoading.value) return;
    const idx = deps.readableNeighborIdx(dir);
    if (idx === null) return;
    const have = dir === 1 ? comicNextCh.value : comicPrevCh.value;
    if (have && have.chIdx === idx) return;
    const curAtStart = comicCurIdx.value;
    if (dir === 1) comicNextLoading.value = true;
    else comicPrevLoading.value = true;
    try {
      const sec = await r.loadNeighborChapter(idx);
      if (!comicMergeOn.value || comicCurIdx.value !== curAtStart) return;
      const images = (sec.paragraphs ?? []).filter((p) => typeof p === 'string' && p && !p.includes('/pdf-page?'));
      if (!images.length) return;
      /**
       * 前插锚点必须在**插入前一刻**量（fetch 期间原生滚动锚定仍开着，锚点会随图片改高被兜住）；
       * 插入 + 补偿这段关掉原生锚定，避免浏览器和我们各补一次。
       */
      const beforeTop = dir === -1 ? comicChunkTopViewportRel(curAtStart) : null;
      if (dir === -1) comicAnchorBusy.value = true;
      const chunk: ComicChunk = { chIdx: sec.idx, title: sec.title, images };
      if (dir === 1) comicNextCh.value = chunk;
      else comicPrevCh.value = chunk;
      releaseComicFarChapters();
      await nextTick();
      if (dir === -1) {
        const body = pageBodyEl.value;
        const afterTop = body ? comicChunkTopViewportRel(curAtStart) : null;
        if (body && beforeTop !== null && afterTop !== null) {
          const dy = comicPrependDelta(beforeTop, afterTop);
          if (dy !== null) body.scrollTop += dy;
        }
        // 这是用户上滑触发的程序化位移：把基准对齐，别让下一次 scroll 事件误判方向/过冲
        comicLastSt = pageBodyEl.value?.scrollTop ?? 0;
        comicLastDir = -1;
      }
      setupComicObserver();
    } catch {
      /* 邻章取不到 ⇒ 不阻断当前章；下次滚动会再试（有单飞去重） */
    } finally {
      if (dir === 1) comicNextLoading.value = false;
      else comicPrevLoading.value = false;
      if (dir === -1) comicAnchorBusy.value = false;
    }
  }

  let comicObserver: IntersectionObserver | null = null;
  function teardownComicObserver(): void {
    comicObserver?.disconnect();
    comicObserver = null;
  }
  /**
   * 重新挂预取观察器。
   * · 观察目标是模板里的 `.rd-imgwrap[data-cch][data-ci]`（拼接段一起观察 ⇒ 上下交界都能预取）；
   * · `root` 用真正滚动容器 `.se-body`，`rootMargin` 用百分比（相对容器高度）；
   * · 没有 `IntersectionObserver` 的极端环境 ⇒ 退化为「全部请求」，队列仍限并发（仍是同一个队列）。
   */
  function setupComicObserver(): void {
    teardownComicObserver();
    // ★ 判据用 `comicVisible`（不是 `comicMergeOn`）：分页模式不拼邻章，但当前章仍要预取图片
    if (!comicVisible.value) return;
    const root = pageBodyEl.value;
    if (!root) return;
    const byCh = new Map<number, string[]>();
    for (const c of comicChunks.value) byCh.set(c.chIdx, c.images);
    const wraps = Array.from(root.querySelectorAll<HTMLElement>('.rd-comic .rd-imgwrap[data-cch]'));
    if (!wraps.length) return;
    if (typeof IntersectionObserver === 'undefined') {
      for (const c of comicChunks.value) c.images.forEach((p, i) => deps.requestImage(c.chIdx, i, p));
      return;
    }
    comicObserver = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const t = en.target as HTMLElement;
        const ch = Number(t.dataset['cch'] ?? '-1');
        const i = Number(t.dataset['ci'] ?? '-1');
        const list = byCh.get(ch);
        const p = list?.[i];
        if (ch >= 0 && i >= 0 && typeof p === 'string' && p) deps.requestImage(ch, i, p);
      }
    }, { root, rootMargin: COMIC_PREFETCH_MARGIN, threshold: 0 });
    for (const w of wraps) comicObserver.observe(w);
  }

  /** 视口顶部锚定的那张图（换 DOM 前量一次；换完按同一张图落位） */
  function comicAnchor(): { ch: number; i: number; topRel: number } | null {
    const body = pageBodyEl.value;
    if (!body) return null;
    const br = body.getBoundingClientRect();
    for (const w of body.querySelectorAll<HTMLElement>('.rd-comic .rd-imgwrap[data-cch]')) {
      const rr = w.getBoundingClientRect();
      if (rr.bottom > br.top + 1) {
        return { ch: Number(w.dataset['cch']), i: Number(w.dataset['ci']), topRel: rr.top - br.top };
      }
    }
    return null;
  }

  /** 指定图片相对正文视口顶部的偏移（`#893` 图片尺寸落地后的锚点复量）。 */
  function comicImgTopRel(ch: number, i: number): number | null {
    const body = pageBodyEl.value;
    if (!body) return null;
    const el = body.querySelector<HTMLElement>(`.rd-comic .rd-imgwrap[data-cch="${ch}"][data-ci="${i}"]`);
    if (!el) return null;
    return el.getBoundingClientRect().top - body.getBoundingClientRect().top;
  }

  /**
   * `#893` 图片占位高度变化后把顶部锚点拉回原位。
   *
   * 与 `comicAdopt`/前插补偿同一套算术（`comicAdoptDelta`）：
   * 只补「锚点相对视口的实际位移 − 用户自己滚过的距离」，浏览器已补过就是 0。
   */
  function pinComicAnchor(anchor: { ch: number; i: number; topRel: number }, stAtDim: number): void {
    if (comicAnchorBusy.value) return;
    const body = pageBodyEl.value;
    if (!body) return;
    const afterTop = comicImgTopRel(anchor.ch, anchor.i);
    if (afterTop === null) return;
    const userDelta = body.scrollTop - stAtDim;
    const dy = comicAdoptDelta(anchor.topRel, afterTop, userDelta);
    if (dy !== null) body.scrollTop += dy;
    comicLastSt = body.scrollTop;
  }

  /**
   * 交接：滚进邻章 ⇒ 把邻章变成当前章（**不重置滚动位置**，按锚点补偿一次）。
   * 与文本无限滚动 `infAdopt` 同型：锚点在换 DOM 前量；换章 + 重建 + 落位在同一微任务链。
   */
  async function comicAdopt(dir: -1 | 1): Promise<void> {
    if (comicAdopting.value || deps.zoomActive()) return;
    const body = pageBodyEl.value;
    if (!body) return;
    const chunk = dir === 1 ? comicNextCh.value : comicPrevCh.value;
    if (!chunk) return;
    const ch = (r.detail?.chapters ?? [])[chunk.chIdx];
    if (!ch) return;
    const newIdx = chunk.chIdx;
    const oldChunk: ComicChunk = {
      chIdx: comicCurIdx.value,
      title: r.displayTitle,
      images: [...(r.chapter?.paragraphs ?? [])],
    };
    const stAtTrigger = body.scrollTop;
    /**
     * ★ `#907` **锚点必须在 `openChapter` 之前量**（与文本版 `infAdopt.measureAnchor` 同型）。
     *
     * 旧实现放在 `await r.openChapter()` 之后：那一刻 Vue 可能已经把新章渲染成「当前章」，
     * 而拼接段还没撤 ⇒ 同一章在 DOM 里出现两份，`querySelector('[data-ccch=N]')` 命中
     * 刚渲染的那份（相对顶部 ~0），`beforeTop ≈ 0` ⇒ 补偿补出一整章高度。
     *
     * ⚠️ 只把锚点前移还不够（`ea5a8fb` 仍被真机复测打回）：交接还要**丢弃最上面的旧 prev 章**，
     * 合法补偿是 `-height(prev)`（远超 1.5 屏）。上一版的上限把这种补偿当错锚点丢掉，
     * 于是「第 2 章滚到第 3 章时突然跳进第 4 章」。见 `docs/rounds/2026-12-01-03-907-comic-jump-anchor.md`。
     */
    const beforeTop = comicChTopRel(newIdx);
    comicAdopting.value = true;
    /**
     * `#910` 原生滚动锚定只在**换 DOM 那一拍**关（由 `watch(r.chapter)` 在 patch 前打开），
     * 不在 `await openChapter()` 之前就关：取章可能很慢，期间上方图片若加载改高，
     * 需要原生锚定兜住，否则视口会先漂移、补偿再量到错的位置。
     */
    comicAdoptTarget.value = { idx: chunk.chIdx, dir, old: oldChunk, stAtSwap: null };
    try {
      await r.openChapter(ch, { cache: 'read' });
      /**
       * `#862` 落位锚 = **新章自己的分隔条**（`[data-ccch=newIdx]`）。
       *
       * `#910` 起拼接槽位的切换**已经挪到 `watch(r.chapter)` 的渲染前**（见那里的注释），
       * 这里不再手动换 prev/next：换 DOM 与槽位切换同一拍 ⇒ 不会出现「只剩新章」的中间帧。
       * 这一步只等渲染落地，再按锚点前后位移补一次。
       */
      await nextTick();
      const b2 = pageBodyEl.value;
      const afterTop = b2 ? comicChTopRel(newIdx) : null;
      if (b2 && beforeTop !== null && afterTop !== null) {
        /**
         * `#910` **用户位移只认换 DOM 前的 `stAtSwap`**。
         *
         * 旧实现用「此刻 scrollTop - 触发时 scrollTop」：交接可能丢弃最上面的旧 prev 章，
         * 文档变矮时浏览器会先把 scrollTop 夹到新的 `maxScroll`；这段夹取不是用户滚动，
         * 却被当成 `userDelta` ⇒ 补偿把整章量又减一次 ⇒ 落进旧章中部（用户报的跳页）。
         */
        const stAtSwap = comicAdoptTarget.value?.stAtSwap;
        const userDelta = (stAtSwap ?? b2.scrollTop) - stAtTrigger;
        /**
         * `#907` **不再按屏数砍补偿**：adopt(1) 会丢弃 DOM 顶部的旧 prev 章（一整章高），
         * 合法补偿就是很大的负数。错锚点改由 `comicChTopRel` 的「锚点必须唯一」兜住。
         */
        const dy = comicAdoptDelta(beforeTop, afterTop, userDelta);
        if (dy !== null) b2.scrollTop += dy;
      }
    } catch {
      /* 取章失败 ⇒ 留在原章（下次滚动重试） */
    } finally {
      comicAdopting.value = false;
      comicAnchorBusy.value = false;
      comicAdoptTarget.value = null;
      comicLastSt = pageBodyEl.value?.scrollTop ?? 0;
      comicLastDir = 0;
      releaseComicFarChapters();
      void nextTick(() => {
        setupComicObserver();
        void loadComicNeighbor(dir);
      });
    }
  }

  /**
   * `#910` 某章拼接段的顶部相对视口偏移（用于方向判定）。
   *
   * 优先用章节分隔条 `[data-ccch]`；该章没有标题时退回首图。
   * 与补偿用的 `comicChTopRel` 不同：这里允许「唯一性未知」的瞬态，只做方向判断。
   */
  function comicChunkTopViewportRel(ch: number): number | null {
    const body = pageBodyEl.value;
    if (!body) return null;
    const els = body.querySelectorAll<HTMLElement>(`[data-ccch="${ch}"]`);
    const el = els.length === 1 ? els[0] : body.querySelector<HTMLElement>(`.rd-imgwrap[data-cch="${ch}"]`);
    if (!el) return null;
    return el.getBoundingClientRect().top - body.getBoundingClientRect().top;
  }

  /** 滚动方向闸门：向下只判下一章、向上只判上一章（防交界处来回拉锯） */
  function comicMaybeAdopt(): void {
    if (!comicMergeOn.value || comicAdopting.value || deps.zoomActive()) return;
    const body = pageBodyEl.value;
    if (!body) return;
    const rect = body.getBoundingClientRect();
    if (comicLastDir >= 0 && comicNextCh.value) {
      const rel = comicChunkTopViewportRel(comicNextCh.value.chIdx);
      // `#909` 分隔条进入视口顶部交接带才算读到交界（真正的底部），不再提前。
      if (rel !== null && comicSeamReached(rel, rect.height)) {
        void comicAdopt(1);
        return;
      }
    }
    /**
     * `#910` 上翻不再整章硬切：上一章已由 `loadComicNeighbor(-1)` 前插在 DOM 上方。
     *  · 当前章分隔条落到视口 40% 以下（上一章占多数）⇒ 交接；
     *  · 已经滚到文档最顶（上一章可能很短，40% 阈值永远达不到）⇒ 直接交接。
     * 只认 `comicLastDir === -1`：避免换章那拍被程序化 scrollTop 触发自动连翻。
     */
    if (comicLastDir === -1 && comicPrevCh.value) {
      const rel = comicChunkTopViewportRel(comicCurIdx.value);
      if ((rel !== null && comicUpAdoptReached(rel, rect.height)) || body.scrollTop <= 2) {
        void comicAdopt(-1);
      }
    }
  }

  /**
   * `#910` 章首继续上滑的入口（`.se-body` 的 wheel 绑定）。
   *
   * 停在 `scrollTop = 0` 时滚轮上滑**不会产生 scroll 事件**，只靠 `comicOnScroll` 永远等不到；
   * 这里按滚轮意图主动补拉上一章（前插一次并补偿）。上一章已在 DOM 里则直接交接。
   * 其余情况仍交给 `onAutoScrollUserInput`（手动操作立即停自动滚动）。
   */
  function onBodyWheel(e: WheelEvent): void {
    deps.onUserInput();
    if (!comicMergeOn.value || deps.zoomActive() || e.deltaY >= 0 || r.contentLoading) return;
    const body = pageBodyEl.value;
    if (!body || body.scrollTop > 2) return;
    if (comicPrevCh.value) {
      void comicAdopt(-1);
      return;
    }
    void loadComicNeighbor(-1);
  }

  /**
   * `#862` **Legado 式章节连滚**（关闭拼接时的默认行为）。
   *
   * 参照 Legado `ReadView` 的滚动阅读：**不做跨章拼接**，滚到章末再切下一章，
   * 切完视口停在**新章顶部**。这正是 App 端「顺滑、不跳页」的机制——
   * 拼接虽有无缝感，但预读插入/前方高度变化会让视口被顶走（用户三次实测回跳多页）。
   *
   * 规则：
   *  · 距底不足 2px（真·触底）且当前章有下一章 ⇒ 切下一章（`#909`：不再 1.2 屏提前）
   *  · 切完后 `scrollTop = 0`（章首），不恢复旧进度
   *  · 反向：滚到顶继续上滑 ⇒ 切上一章并停在**章尾**
   *  · 切章进行中加锁，防同一手势触发多次
   */
  let comicChainBusy = false;

  async function comicChainTo(dir: 1 | -1): Promise<void> {
    if (comicChainBusy) return;
    const body = pageBodyEl.value;
    if (!body) return;
    const chs = r.detail?.chapters ?? [];
    const nextIdx = r.chapterIdx + dir;
    if (!chs[nextIdx]) return;
    comicChainBusy = true;
    try {
      await r.openChapter(chs[nextIdx]!, { cache: 'read' });
      await nextTick();
      const b = pageBodyEl.value;
      if (b) {
        // 往下切：停在章首；往上切：停在章尾（用户是从顶部继续往上翻过来的）
        b.scrollTop = dir === 1 ? 0 : b.scrollHeight;
        comicLastSt = b.scrollTop;
      }
    } finally {
      comicChainBusy = false;
    }
  }

  /** 与 `infOnScroll` 同一拍（`onPageScroll` 的 rAF 里调用） */
  function comicOnScroll(): void {
    const body = pageBodyEl.value;
    if (!body) return;
    const st = body.scrollTop;
    /**
     * `#910` 手动改 scrollTop 的窗口（交接 / 前插补偿）内不做方向判定：
     * 程序化位移会被误读成「用户向下滚」，进而触发下一次交接。
     */
    if (comicAnchorBusy.value || r.contentLoading) {
      comicLastSt = st;
      return;
    }
    const d = st - comicLastSt;
    if (d > 1) comicLastDir = 1;
    else if (d < -1) comicLastDir = -1;
    comicLastSt = st;

    // `#862` 不拼接时走 Legado 式连滚（见 comicChainTo）
    if (!comicMergeOn.value) {
      if (!comicVisible.value) return;
      const vh = body.clientHeight || 1;
      /**
       * `#909` **真·触底**才切章。
       * 旧判据是「距底不足 1.2 屏」，对 3~3.6 屏高的长图等价于正文刚过 2/3 就切章
       * —— 正是用户报的「2/3 就进入下一章」。
       */
      if (comicLastDir === 1 && comicNearBottom(st, body.scrollHeight, vh)) void comicChainTo(1);
      // 到顶且仍在向上滑：2px 容差，避免回弹误触
      else if (st <= 2 && comicLastDir === -1) void comicChainTo(-1);
      return;
    }

    // `#909` 接近底部（距底不足 1 屏）才补拉下一章拼接段：与书籍无限滚动同一预取口径。
    if (!comicNextCh.value && !comicNextLoading.value && comicLastDir === 1
      && comicNearBottom(st, body.scrollHeight, body.clientHeight || 1, COMIC_BOTTOM_SCREENS)) {
      void loadComicNeighbor(1);
    }
    // `#910` 上滑到章首才补拉上一章（前插一次并补偿）；交接由 `comicMaybeAdopt` 做。
    if (!comicPrevCh.value && !comicPrevLoading.value && comicLastDir === -1 && st <= 2) {
      void loadComicNeighbor(-1);
    }
    comicMaybeAdopt();
  }

  /** 换章复位：只清拼接槽位（缩放 / 大图查看器留在组件里清） */
  function resetMergeSlots(): void {
    comicPrevCh.value = null;
    comicNextCh.value = null;
  }

  /**
   * 换章后把「滚动方向基准」对齐到当前 `scrollTop`。
   *
   * 搬之前就是 `watch(r.chapter)` 末尾那两行：不重置的话，换章这一拍的位移
   * 会被 `comicOnScroll` 当成用户滚动，进而触发一次不该有的连滚 / 交接。
   */
  function comicResetBaseline(): void {
    comicLastSt = pageBodyEl.value?.scrollTop ?? 0;
    comicLastDir = 0;
  }

  return {
    comicPrevCh,
    comicNextCh,
    comicPrevLoading,
    comicNextLoading,
    comicCurIdx,
    comicAdoptTarget,
    comicAdopting,
    comicAnchorBusy,
    comicChunks,
    comicChTopRel,
    comicChunkTopViewportRel,
    comicAnchor,
    pinComicAnchor,
    comicAdopt,
    comicMaybeAdopt,
    comicChainTo,
    comicOnScroll,
    onBodyWheel,
    loadComicNeighbor,
    setupComicObserver,
    teardownComicObserver,
    releaseComicFarChapters,
    resetMergeSlots,
    comicResetBaseline,
  };
}
