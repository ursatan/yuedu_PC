import { computed, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type { useReaderStore } from '../stores/reader';

/**
 * 阅读浮层的**阅读进度**（批6：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是「读到哪了」这一整条链：
 *  · 几何：`updateProgress` 按**正文格 `.se-body` 的底边 − 正文顶边 / 正文高**算本章内比例
 *    （分页模式改成「当前页 / 总页数」，漫画改成「当前图 / 总图数」）；
 *  · 状态：`curImg` / `readRatio` / `totalCh` / `comicImgCount` / `scrolledDown`（页眉自动隐藏的判据）；
 *  · 派生：`totalPct`（总进度百分比）与 `totalPctText`（位数自适应的显示文本）；
 *  · 节流：`onPanelScroll`（`requestAnimationFrame` 一帧至多算一次）。
 *
 * ⚠️ 刻意**没搬**（留在组件里）：
 *  · `onPageScroll`（`.se-body` 的滚动总回调）—— 它同时收右键菜单 / 划词菜单 / 站点浮层 / 无限滚动 /
 *    漫画三章交接，属第 3 组「滚动与翻页」的地盘，只在这里借用 `updateProgress`；
 *  · 页眉/页脚的**渲染**（`useReaderTipBar`）—— 它只读 `totalPctText` / `scrolledDown`。
 *
 * ## 依赖为什么用 getter / ComputedRef 混着传
 * `pageBodyEl` / `scrollEl` / `comicCurIdx` / `curPage` 在组件里的**声明位置都比本组靠后**
 * （`useReaderPaging` 又反过来要 `scrolledDown` + `updateProgress`）。这里全部按**惰性**读，
 * 保持搬走前「函数体内才取值」的求值时机 —— 不在 setup 期提前读，也就不会撞 TDZ。
 *
 * 行为一字未改：比例钳位（0–1）、分页/漫画分支的判定顺序、`requestAnimationFrame` 的一帧一次、
 * 「换章 ⇒ 页眉重新露出」的双保险 watch 都与搬之前逐字相同。
 */
export interface ReaderProgressDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 漫画（`kind = image`）判据 */
  isComic: ComputedRef<boolean>;
  /** 正文格 `.se-body`（唯一滚动容器） */
  bodyEl: () => HTMLElement | null;
  /** 外层滚动容器 `.se-scroll`（`onPanelScroll` 的防御性兜底，见该函数注释） */
  scrollEl: () => HTMLElement | null;
  /** 分页几何是否真正生效（组件内 `pagedActive`） */
  pagedActive: ComputedRef<boolean>;
  /** 总页数（来自 `usePagedChapter().pageCount`；无布局时恒为 1） */
  pageCount: ComputedRef<number>;
  /** 当前页（分页状态机，惰性取：它在 `useReaderPaging` 里，声明比本组靠后） */
  curPage: () => number;
  /** 当前漫画章序号（惰性取：漫画块声明比本组靠后） */
  comicCurIdx: () => number;
}

export function useReaderProgress(deps: ReaderProgressDeps) {
  const { r, isComic, bodyEl, scrollEl, pagedActive, pageCount, curPage, comicCurIdx } = deps;

  /**
   * 正文区是否**已经向下滚过**（页眉 `headerMode = 0` 的「自动隐藏」判据）。
   *
   * ⚠️ 声明位置在 `#825` 分页状态机**之前**：`gotoPage` 会写它（翻过页 = 收起页眉），
   * 而组件里有若干**顶层 `watch`** 直接读 `curPage`（`watch` 建表时会先跑一次 getter）。
   */
  const scrolledDown = ref(false);
  // 翻章后回到新的一章 ⇒ 页眉重新露出（不翻页的话滚动归零也会触发，这里是双保险：
  // 某些章节内容不足一屏、根本不会触发 scroll 事件）
  watch(() => r.chapterIdx, () => { scrolledDown.value = false; });

  /**
   * **4-2 半透明浮动进度条**。
   *  · 漫画：`章回名 · 图 x/y · 章节 x/y · 总进度 %`
   *  · 书籍：`章节名 · 章节 x/y · 总进度 %`
   * 「总进度」= `(已读完章数 + 本章内进度) / 总章数`；本章内进度：漫画按**当前图序号**，
   * 文本按**已滚过的正文比例**（用 rect 计算，不依赖 offsetParent）。
   */
  const curImg = ref(1);
  const readRatio = ref(0);
  const totalCh = computed(() => r.detail?.chapters?.length ?? 0);
  const comicImgCount = computed(() => (isComic.value ? (r.chapter?.paragraphs?.length ?? 0) : 0));

  const totalPct = computed(() => {
    const n = totalCh.value;
    if (!n || !r.chapter) return 0;
    const done = Math.max(0, r.chapterIdx);
    const within = isComic.value ? (comicImgCount.value ? curImg.value / comicImgCount.value : 1) : readRatio.value;
    const pct = ((done + Math.min(1, Math.max(0, within))) / n) * 100;
    return Math.min(100, Math.max(0, pct));
  });
  /**
   * 总进度的**显示文本**：位数自适应。
   *
   * 为什么不能直接用整数：一本 2170 章的书，第 1 章读到底也只有 `0.046%` ——
   * 四舍五入成整数会**长时间显示 0%**，看着像坏了。所以 <1% 给两位、<10% 给一位、其余取整。
   */
  const totalPctText = computed(() => {
    const p = totalPct.value;
    if (p >= 10) return `${Math.round(p)}%`;
    if (p >= 1) return `${p.toFixed(1)}%`;
    return `${p.toFixed(2)}%`;
  });
  function updateProgress(): void {
    // ★ `#251`：几何基准改用**正文格 `.se-body`**（唯一滚动容器）。
    //   旧注释说「用 .se-scroll」的前提是页眉页脚在滚动内容里 —— 三段布局后它们在容器外面，
    //   `.se-scroll` 的 bottom 会把页脚高度算进可视区，读数会偏；正文格才是「用户看到的正文窗口」。
    const el = bodyEl() ?? scrollEl();
    if (!el || !r.chapter) return;
    // `#224` **分页模式**：整列都在视口内 ⇒ 滚动那套几何算出来恒为 1（读数不动）。
    // 改用「当前页 / 总页数」—— 这也正是分页语义下用户理解的「读到哪了」。
    if (pagedActive.value) {
      const n = pageCount.value;
      readRatio.value = n <= 1 ? 1 : Math.min(1, Math.max(0, (curPage() - 1) / n));
      return;
    }
    if (isComic.value) {
      // `#834` 按**占位容器**计数，不能按 `.rd-comic img` —— 只有预取完成的图才挂 `<img>`，
      // 按 img 数会把「读到第几张」算小（未加载的图全被漏掉）。
      // `#841` 三章拼接后容器里同时有前/后章 ⇒ **只按当前章**统计（data-cch），
      // 视口落在下一章算本章读完、落在上一章算本章未开始。
      const top = el.getBoundingClientRect().top + 8;
      const all = Array.from(el.querySelectorAll<HTMLElement>('.rd-comic .rd-imgwrap[data-cch]'));
      const count = comicImgCount.value;
      if (!all.length || !count) { curImg.value = 1; readRatio.value = 1; return; }
      const cur = comicCurIdx();
      let idx = count;
      const vis = all.find((w) => w.getBoundingClientRect().bottom > top);
      if (vis) {
        const ch = Number(vis.dataset['cch']);
        if (ch < cur) idx = 1;
        else if (ch > cur) idx = count;
        else idx = Number(vis.dataset['ci']) + 1;
      }
      curImg.value = Math.min(count, Math.max(1, idx));
      readRatio.value = curImg.value / count;
      return;
    }
    const content = el.querySelector<HTMLElement>('.rd-content');
    if (!content) { readRatio.value = 1; return; }
    const bodyRect = el.getBoundingClientRect();
    const cRect = content.getBoundingClientRect();
    const h = cRect.height || 1;
    readRatio.value = Math.min(1, Math.max(0, (bodyRect.bottom - cRect.top) / h));
  }
  let progressRaf = 0;
  /**
   * 一帧至多算一次进度。
   *
   * ★ `onPanelScroll` 与组件里的 `onPageScroll` **共用同一个闸门**（搬走前就是同一个 `progressRaf`）：
   * 后者在排帧时要顺带跑「无限滚动 / 漫画三章交接」，所以这里把 `onFrame` 作为同一帧的附加回调，
   * 而不是让两边各造一个闸门 —— 各造一个的话同一拍会算两次几何（`#811` 那类反馈环的来源）。
   */
  function scheduleProgress(onFrame?: () => void): void {
    if (progressRaf) return;
    progressRaf = requestAnimationFrame(() => {
      progressRaf = 0;
      updateProgress();
      onFrame?.();
    });
  }
  function onPanelScroll(): void {
    // ★ `#251`：`.se-scroll` 已改 `overflow: hidden`（自身不滚）⇒ 这个回调正常**永远不触发**，
    //   保留只为防御：万一未来布局回退成「.se-scroll 可滚」，进度条不至于静默失灵。
    //   「向下滚过 40px」的判据已移到 `onPageScroll`（读 `.se-body`，唯一滚动容器）。
    scheduleProgress();
  }

  return {
    scrolledDown,
    curImg,
    readRatio,
    totalCh,
    comicImgCount,
    totalPct,
    totalPctText,
    updateProgress,
    scheduleProgress,
    onPanelScroll,
  };
}
