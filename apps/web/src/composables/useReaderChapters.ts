import { computed, ref, watch, type ComputedRef } from 'vue';
import type { useAudioStore } from '../stores/audio';
import type { useReaderStore } from '../stores/reader';

/**
 * 阅读浮层的**目录派生**（批5 P2 第 2 组：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的只有「列表怎么排 / 哪一条算当前章」这两件事：
 *  · `tocFilter` / `tocDesc` —— 目录的筛选词与正倒序（`#146`）；
 *  · `tocList` —— 返回 `{ ch, i }`：`i` 是**原始下标**（音频播放列表 / 影视选集都靠它换算，
 *    一旦按筛选结果重新编号就会点错章）；
 *  · `readableIdxOf` —— 目录下标（含卷标题行）→ 播放列表下标（卷不入列表，必须重算）；
 *  · `isCurChapter` —— 当前章高亮（音频书看正在播的那条；正文看 `chapterIdx`；
 *    详情页看书架进度 `lastReadIdx`，`#294`）。
 *
 * ⚠️ 空态文案（`tocEmptyHint`）与「部分成功」提示（`tocPartialHint`）**留在组件里**：
 * 它们是「为什么空 / 全不全」的说明文字，与本组的排序判据无关，一起搬只会把文案和逻辑分散到两处。
 *
 * 行为一字未改：`isAudio` / `playingThis` 仍由组件算好传进来（音频态判定不在本组）。
 */
export interface ReaderChaptersDeps {
  r: ReturnType<typeof useReaderStore>;
  audio: ReturnType<typeof useAudioStore>;
  /** 当前书是不是音频书（组件内 `isAudio` 计算属性） */
  isAudio: ComputedRef<boolean>;
  /** 浮层里的书是否就是正在播的那本（组件内 `playingThis` 计算属性） */
  playingThis: ComputedRef<boolean>;
}

export function useReaderChapters(deps: ReaderChaptersDeps) {
  const { r, audio, isAudio, playingThis } = deps;

  const tocFilter = ref('');
  const tocDesc = ref(false);

  const tocList = computed(() => {
    const chs = r.detail?.chapters ?? [];
    const kw = tocFilter.value.trim().toLowerCase();
    const idx = chs.map((ch, i) => ({ ch, i }));
    // 筛选按**显示层**的标题（`#146`：开了简繁转换时，屏幕上看到的是转换后的字，
    // 用原文去筛会出现「明明看得见却筛不到」）
    const filtered = kw ? idx.filter(({ i }) => r.tocTitleAt(i).toLowerCase().includes(kw)) : idx;
    return tocDesc.value ? filtered.slice().reverse() : filtered;
  });

  /* ------------------------------------------------------------------ *
   * R118（F-24）**目录分批渲染**
   *
   * 实测（R115）：5,467 章的目录一次性铺开 = **33,967 个 DOM 节点**、渲染段 586 ms、
   * 用户点「ⓘ 详情」到看得见 ≈1.5 s。问题不在数据（本地命中 60 ms），在**一次性建 DOM**。
   *
   * 口径（三条，缺一不可）：
   *  ① 首屏只渲染 {@link TOC_WINDOW} 行，触底再续 {@link TOC_STEP} 行；
   *  ② **当前章（书架进度 / 正在读的章）必须可达**：目标在窗口外时直接把窗口挪到目标附近
   *     （而不是「从头铺到目标」——读第 5,000 章的书等于没省）；
   *  ③ 筛选时铺满全部命中项：用户就是在找某一章，此时窗口化会让「筛到了却看不见」。
   * ------------------------------------------------------------------ */
  const TOC_WINDOW = 200;
  const TOC_STEP = 400;

  /** 窗口起点（在 `tocList` 里的下标；无筛选时才有意义） */
  const tocFrom = ref(0);
  /** 窗口长度 */
  const tocCount = ref(TOC_WINDOW);

  /** 当前章在 `tocList`（已按筛选/正倒序排过）里的位置；没有当前章 ⇒ -1 */
  const tocTargetPos = computed(() => {
    const chs = r.detail?.chapters ?? [];
    if (!chs.length) return -1;
    /**
     * 音频书：`audio.index` 是**可读章**下标（卷标题不入播放列表）⇒ 要换算回原始下标；
     * 正文：`r.chapterIdx`；详情页（没打开正文）：书架进度 `r.lastReadIdx`（`#294` 同口径）。
     */
    const target = isAudio.value ? rawOriginIdxOf(chs, audio.index) : r.chapter ? r.chapterIdx : r.lastReadIdx;
    if (typeof target !== 'number' || target < 0) return -1;
    return tocList.value.findIndex(({ i }) => i === target);
  });

  /** 音频播放下标 → 原始目录下标（`readableIdxOf` 的反函数；卷标题跳过） */
  function rawOriginIdxOf(chs: ReadonlyArray<{ isVolume?: boolean }>, readable: number): number {
    if (readable < 0) return -1;
    let n = 0;
    for (let i = 0; i < chs.length; i += 1) {
      if (chs[i]!.isVolume) continue;
      if (n === readable) return i;
      n += 1;
    }
    return -1;
  }

  /**
   * 真正渲染的那一段。
   *
   * ⚠️ 这里**只做切片**，「目标在窗口外就把窗口挪过去」由下面的 `watch` 落地到
   * `tocFrom/tocCount` —— 若在 computed 里临时挪窗，会出现「看到的窗口」与
   * 「`tocFrom/tocCount` 记的窗口」不一致 ⇒ `tocHasPrev` 判错、「往回翻」直接失效。
   */
  const tocShown = computed(() => {
    const list = tocList.value;
    if (tocFilter.value.trim()) return list; // 筛选态铺满（用户就是在找章）
    return list.slice(tocFrom.value, tocFrom.value + tocCount.value);
  });

  /** 窗口前面还有没有（侧栏/内联目录都要能「往回翻」） */
  const tocHasPrev = computed(() => !tocFilter.value.trim() && tocFrom.value > 0);
  /** 窗口后面还有没有 */
  const tocHasMore = computed(() => !tocFilter.value.trim() && tocFrom.value + tocCount.value < tocList.value.length);
  /** 窗口化是否生效（决定要不要显示「已显示 M / N 章」这行提示） */
  const tocWindowed = computed(() => !tocFilter.value.trim() && (tocFrom.value > 0 || tocFrom.value + tocCount.value < tocList.value.length));

  /**
   * **当前章可达**：目标在窗口外 ⇒ 把窗口挪到目标附近（留 100 行上文，够看清「上一章是什么」）。
   * 只挪一次（不累积）：同一目标重复触发时已经在窗口里，不会再动。
   */
  watch(
    () => [tocTargetPos.value, tocList.value.length, tocFilter.value] as const,
    ([t]) => {
      if (tocFilter.value.trim()) return;
      if (t >= 0 && (t < tocFrom.value || t >= tocFrom.value + tocCount.value)) {
        tocFrom.value = Math.max(0, t - 100);
        tocCount.value = TOC_WINDOW + TOC_STEP;
      }
    },
    { immediate: true, flush: 'sync' },
  );

  /** 触底：往后续一屏 */
  function tocLoadMore(): void {
    if (!tocHasMore.value) return;
    tocCount.value += TOC_STEP;
  }

  /** 触顶：往前补一屏（调用方负责补偿 `scrollTop`，见 ReaderOverlay 的 `onTocScroll`） */
  function tocLoadPrev(): void {
    if (!tocHasPrev.value) return;
    const step = Math.min(tocFrom.value, TOC_STEP);
    tocFrom.value -= step;
    tocCount.value += step;
  }

  /** 回到第 1 章那一屏（「从头看目录」） */
  function tocLoadHead(): void {
    tocFrom.value = 0;
    tocCount.value = TOC_WINDOW;
  }

  // 换书 / 换目录 ⇒ 复位窗口（不能留着上一本书的窗口位置）
  watch(
    () => [r.detail?.chapters?.length ?? 0, r.currentKey] as const,
    () => {
      tocFrom.value = 0;
      tocCount.value = TOC_WINDOW;
    },
    { flush: 'sync' },
  );

  /** 目录下标（含卷标题行）→ 播放列表下标（卷不入列表，必须重算） */
  function readableIdxOf(chs: Array<{ isVolume?: boolean }>, target: number): number {
    let n = 0;
    for (let i = 0; i < chs.length && i < target; i++) if (!chs[i]!.isVolume) n += 1;
    return n;
  }

  /**
   * 当前章是哪一条：
   * · 音频书：看「正在播放的那一条」（原有语义，未改动）；
   * · 已打开正文（`r.chapter` 非空）⇒ `r.chapterIdx`（当前正文的章号）；
   * · **详情页**（从书架点「详情」进来，没打开正文）⇒ `r.lastReadIdx`（书架记录里的进度章）。
   */
  function isCurChapter(i: number): boolean {
    // ⚠️ 必须写 `.value`：`isAudio` / `playingThis` 是 ComputedRef **对象**，永远为真 ⇒
    //   所有章节都落进音频分支 ⇒ `audio.index === …` 对谁都不成立 ⇒ **一章都不高亮**。
    if (isAudio.value) return playingThis.value && audio.index === readableIdxOf(r.detail?.chapters ?? [], i);
    return (r.chapter ? r.chapterIdx : r.lastReadIdx) === i;
  }

  return {
    tocFilter,
    tocDesc,
    tocList,
    readableIdxOf,
    isCurChapter,
    // R118（F-24）：目录分批渲染（窗口状态 + 三个翻窗口动作）
    tocShown,
    tocHasPrev,
    tocHasMore,
    tocWindowed,
    tocTargetPos,
    tocLoadMore,
    tocLoadPrev,
    tocLoadHead,
    TOC_WINDOW,
  };
}
