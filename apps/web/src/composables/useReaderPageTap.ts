import type { ComputedRef, Ref } from 'vue';

/**
 * `#224` **点正文左右两侧翻页**（批 R11：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * ## 为什么用「两侧热区」而不是点任意处
 * ① 选文（划线/高亮）也是点正文 —— 若整块都当翻页热区，**选完字会立刻翻页**。
 * ② 滚动模式里点正文是滚动的自然延续，分页模式里「点 = 翻」必须给明确的落点。
 *
 * ## 为什么要排除交互元素
 * 段落里的 `<img>`（点开看大图）、`<a>`、按钮、输入框都不能触发翻页 ——
 * `closest()` 一次判掉，比逐个 class 排除可靠（新增交互元素时不会漏）。
 *
 * ## 判定顺序（改任何一条都会回归）
 * ① 只认「真的在阅读」的分页（`#811`：详情页共用 `.se-body`）；
 * ② 卷曲拖拽松手后 **350ms** 内的 click 不再翻页（`< 350`，严格小于）；
 * ③ 有选区（刚划完词）不翻；
 * ④ `closest()` 命中的交互元素不翻；
 * ⑤ 正中间留误触区（`0.38 ~ 0.62`）；
 * ⑥ 翻不动时：两个方向都接相邻章，真的到全书首尾才闪提示（`edgeFlash`）。
 *
 * 行为零差异：判定顺序、阈值（0.38 / 0.62 / 350ms / 260ms）、文案与
 * 「与键盘 ←→ 一致」的边界语义都与搬之前逐字相同。
 *
 * ⚠️ 现状与「排除 `<img>`」的说法**不完全一致**（只记录，不顺手改）：
 * `closest()` 的选择器是 `a, button, input, textarea, select, .rd-media, .rd-comic,
 * [contenteditable="true"]` —— 裸 `<img>` 不在其中；正文图片之所以不翻页，是因为它们
 * 被渲染在 `.rd-media` / `.rd-comic` 容器里（见 `ReaderOverlay.vue` 的 `isMedia` 分支）。
 */
export interface ReaderPageTapBook {
  detail?: { chapters?: readonly unknown[] } | null;
  chapter: unknown;
  chapterIdx: number;
}

export interface ReaderPageTapDeps {
  /** 分页几何是否真正生效（组件内 `pagedActive`，不含 `isPaged` 偏好） */
  pagedActive: ComputedRef<boolean>;
  /** 卷曲拖拽的松手时刻（`useReaderCurl().dragEndAt()`） */
  dragEndAt: () => number;
  /** 正文格 `.se-body`（算点击落在哪一档热区） */
  bodyEl: () => HTMLElement | null;
  /** 翻一页（返回是否真的翻了） */
  turnPage: (dir: -1 | 1) => boolean;
  /** 书源状态（读章节列表长度 / 当前章节） */
  r: ReaderPageTapBook;
  /** 当前页（1 起） */
  curPage: Ref<number>;
  /** 总页数 */
  pageCount: ComputedRef<number>;
  /** 章末/卷曲拖拽：接下一章 */
  nextChapterPastEnd: (fromDrag?: boolean) => Promise<void>;
  /** 章首/卷曲拖拽：接上一章末页 */
  prevChapterToEnd: (fromDrag?: boolean) => Promise<void>;
  /** 翻到边界的短暂提示（`±1` 表示在左/右侧闪一下，0 = 无）—— 组件里章边界导航也要写它 */
  edgeFlash: Ref<-1 | 0 | 1>;
}

export function useReaderPageTap(deps: ReaderPageTapDeps) {
  const {
    pagedActive, dragEndAt, bodyEl, turnPage, r, curPage, pageCount,
    nextChapterPastEnd, prevChapterToEnd, edgeFlash,
  } = deps;

function onPageAreaClick(e: MouseEvent): void {
  // `#811`：详情页共用 `.se-body` ⇒ 只认「真的在阅读」的分页，否则详情页点击会被当成翻页
  if (!pagedActive.value) return;
  // 手势拖拽结束后紧跟的 click 不能再触发一次翻页（拖拽本身已经决定了结果）
  if (performance.now() - dragEndAt() < 350) return;
  // 拖动选区（划线）结束的 click 也会冒到这里 ⇒ 有选区就不翻页
  if (typeof window.getSelection === 'function' && !window.getSelection()?.isCollapsed) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest('a, button, input, textarea, select, .rd-media, .rd-comic, [contenteditable="true"]')) return;
  const body = bodyEl();
  if (!body) return;
  const rect = body.getBoundingClientRect();
  const ratio = (e.clientX - rect.left) / (rect.width || 1);
  // 正中间留一块**误触区**：分页里点正文最可能是想选字，不该立刻翻页
  if (ratio >= 0.38 && ratio <= 0.62) return;
  const dir: -1 | 1 = ratio < 0.38 ? -1 : 1;
  if (!turnPage(dir)) {
    /**
     * ★ `#244` 翻到边界时的行为：**两个方向都要接相邻章**。
     *
     * 原先只做了「末页往后 → 下一章」，而「首页往前」只闪一下 ⇒
     * 用户报「**无法向前翻页**」：从第 2 页往前能翻（页内），但从第 1 页往前就卡住了。
     * 键盘 `←` 已经是「到首页 ⇒ 上一章末页」，这里必须**与它一致**（否则鼠标与键盘行为分裂）。
     * 真的到全书首尾才闪提示。
     */
    const lastIdx = (r.detail?.chapters?.length ?? 0) - 1;
    if (dir === 1 && curPage.value >= pageCount.value && r.chapter && r.chapterIdx < lastIdx) {
      void nextChapterPastEnd();
    } else if (dir === -1 && curPage.value <= 1 && r.chapter) {
      void prevChapterToEnd(); // 含「第 1 章首页」：函数内闪一下 + toast 已是第一页
    } else {
      edgeFlash.value = dir;
      setTimeout(() => { edgeFlash.value = 0; }, 260);
    }
  }
}

  return { onPageAreaClick };
}
