import { computed, nextTick, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';

/**
 * 阅读浮层第 3 组「滚动与翻页」的**分页状态机**（批5 P2：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * ## 先划边界：哪些状态属「分页」，哪些属「滚动」
 *
 * | 归属 | 状态 / 行为 | 现在在哪 |
 * |---|---|---|
 * | **分页**（本组） | `curPage` · `flip`（`#830` 进出页角色）· `gotoPage` · `turnPage` · `pageTransform` / `pagedVertical` | 本文件 |
 * | **分页**（测量） | `pagedPages` / `pageCount` / `pagedReady` / `runPagedRebuild` / `buildPagedInput` / `pagedViews` | **留在组件**：要量 DOM（容器矩形、字体、页眉高度），与渲染强耦合 |
 * | **分页**（判据） | `isPaged` / `pagedActive` | **留在组件**，见下面 ⚠️ TDZ |
 * | **滚动** | `scrolledDown` / `onPageScroll` / 页眉自动隐藏 / `scrollByScreen` | 键盘组或组件内（`scrollByScreen` 已随第 4 组搬走） |
 * | **滚动** | 自动滚动 `autoScroll*`（`#808` `D9`） | 留在组件：`requestAnimationFrame` 循环 + 会话开关，被键盘组当依赖注入 |
 * | **滚动** | 无限滚动三段 `inf*`（`#833`） | **不搬**（任务书明确） |
 * | **动画** | 卷曲 `curl*`（`#849` 仿真档，30+ 函数） | **不搬**（任务书明确）；`turnPage` 通过 `tryCurl` 依赖回调它 |
 *
 * ## ⚠️ 刻意没搬的已知地雷（只记录，不顺手修）
 * `pagedActive`（组件内 ≈370 行）依赖 `isHtmlChapter`（组件内 ≈3500 行）。`pagedActive` 是
 * **惰性** `computed`，正常路径没问题；但**挂载时 `viewMode` 已经是 `paged`** 的话，会有早期读取
 * 在 `isHtmlChapter` 初始化之前发生 ⇒ `ReferenceError: Cannot access 'isHtmlChapter' before initialization`（TDZ）。
 * 现有分页用例一律「挂载后切档」绕开它。
 *
 * 把 `pagedActive` 一起搬进本 composable 其实能**顺手修掉**这个 TDZ（依赖改为注入、初始化顺序被拉直），
 * 但那是**行为变更**（用户会看到「重启后直接进分页」从崩变成不崩），按纪律必须单独 commit + 立项说明，
 * 所以本轮**保持原样**。
 *
 * ## 行为零差异
 * `gotoPage` / `turnPage` 的判定顺序、`scrolledDown` 的写点、`#830` 「先派发角色再改页码」的顺序、
 * `#849` 卷曲优先与「上一次没翻完只排队一次」的语义都与搬之前逐字相同（卷曲部分由 `tryCurl` 原样接回）。
 */
export interface ReaderPagingDeps {
  /** 分页几何是否生效（组件内 `pagedActive`，**不含** `isPaged` 偏好） */
  pagedActive: ComputedRef<boolean>;
  /** 总页数（来自 `usePagedChapter().pageCount`；无布局时恒为 1） */
  pageCount: ComputedRef<number>;
  /** 归一后的翻页动画档位（0 覆盖 / 1 滑动 / 2 仿真 / 3 滚动 / 4 无动画） */
  pageAnim: ComputedRef<number>;
  /** 页眉自动隐藏的判据之一：翻过页就收起（滚动模式下才有「滚下去」） */
  scrolledDown: Ref<boolean>;
  /** 翻页后同步一次阅读进度 */
  updateProgress: () => void;
  /** 系统「减少动效」（仿真档此时不卷曲，走瞬切） */
  reducedMotionNow: () => boolean;
  /**
   * 卷曲（`#849` 仿真档）总闸：返回 true = 这一翻已交给卷曲动画处理，调用方**不要再改页码**。
   *
   * 由组件实现（卷曲状态 `curlOn` / `curlPendingDir` 与 `startPageCurl` 都在组件里）：
   * 上一次没翻完 ⇒ 只排队一次并返回 true；起手成功 ⇒ 返回 true；拿不到容器 ⇒ 返回 false 走近似动画。
   */
  tryCurl: (dir: -1 | 1, target: number) => boolean;
}

/** 各档位的翻页动画时长（与 `#830` 的进出页角色同步；4 = 无动画） */
const FLIP_MS: Record<number, number> = { 0: 240, 1: 330, 2: 320, 3: 300, 4: 0 };

export function useReaderPaging(deps: ReaderPagingDeps) {
  const { pagedActive, pageCount, pageAnim, scrolledDown, updateProgress, reducedMotionNow, tryCurl } = deps;

  /** 当前页（1 起） */
  const curPage = ref(1);

  /**
   * `#848` 翻页动画的方向轴：**「滚动」档位是纵向（从下往上）**，其余档位仍水平。
   *
   * 用户实机反馈：「滚动」档位现在跟「滑动」一样从右往左，应该是从下往上滚动。
   * 页轨道本来就是「按页码差 ±100% 位移」，换轴只需换 `translateY` —— 零测量、零重排。
   */
  const pagedVertical = computed(() => pageAnim.value === 3);

  function pageTransform(dx: number): string {
    return `${pagedVertical.value ? 'translateY' : 'translateX'}(${dx * 100}%)`;
  }

  const flip = ref<{ from: number; to: number; dir: -1 | 1 } | null>(null);
  let flipTimer = 0;

  function clearFlip(): void {
    if (flipTimer) { window.clearTimeout(flipTimer); flipTimer = 0; }
    flip.value = null;
  }

  function markFlip(from: number, to: number, dir: -1 | 1): void {
    const ms = FLIP_MS[pageAnim.value] ?? 0;
    if (ms <= 0) { clearFlip(); return; }
    flip.value = { from, to, dir };
    if (flipTimer) window.clearTimeout(flipTimer);
    flipTimer = window.setTimeout(() => { flip.value = null; flipTimer = 0; }, ms + 40);
  }

  /**
   * 跳到第 p 页（1 起）。
   *
   * ★★ **翻页路径上零测量、零同步重排**（`#825` 的核心纪律）：
   * 这里只改 `curPage`，渲染层按页码换切片，`transform` 由 CSS 过渡 ——
   * 不读任何布局、不写 inline 尺寸。
   */
  function gotoPage(p: number): void {
    if (!pagedActive.value) { curPage.value = 1; return; }
    const n = Math.min(Math.max(1, p), pageCount.value);
    if (n === curPage.value) return;
    curPage.value = n;
    scrolledDown.value = n > 1; // 页眉自动隐藏的判据：翻过页就收起（滚动模式下才有「滚下去」）
    // 翻页后同步一次阅读进度（否则进度条要等下一次滚动才动）
    void nextTick(updateProgress);
  }

  /**
   * 分页下的**翻页动作**（点正文两侧 / 键盘 ←→ 都走这里）。
   *
   * @param dir `-1` 上一页 · `1` 下一页
   * @returns 是否真的翻了（用于「翻不动」时的视觉反馈）
   */
  function turnPage(dir: -1 | 1): boolean {
    if (!pagedActive.value) return false;
    const target = curPage.value + dir;
    if (target < 1) return false;
    if (target > pageCount.value) return false;
    // `#849` 「仿真」档 = 真卷曲（其余四档、漫画、PDF、滚动、朗读一律走原来的几何）
    if (pageAnim.value === 2 && !reducedMotionNow() && tryCurl(dir, target)) return true;
    // `#830` 先派发角色再改页码：同一帧里页面既拿到 `se-pg-in/out`，也拿到新的 `dx`
    markFlip(curPage.value, target, dir);
    gotoPage(target);
    return true;
  }

  return { curPage, pagedVertical, pageTransform, flip, clearFlip, markFlip, gotoPage, turnPage };
}
