import { nextTick, ref } from 'vue';

/**
 * 阅读浮层**右侧滑出面板**（目录 / 书签 / 标注 / 搜索）的开关与滚动定位。
 *
 * 从 `ReaderOverlay.vue` **原样搬出**（批5 P2：一组一个 commit，行为一字未改）：
 *  · `openSide(tab)` 的三步（置 tab → 打开 → `nextTick` 后把当前章滚进可视区）保持原顺序；
 *  · `scrollSideToCurrent()` 仍只滚侧栏目录自己（`sideTocEl`），不去碰 `.se-scroll`；
 *  · `sideEl` 仍是「打开搜索 tab 后聚焦输入框」用的侧栏根元素。
 *
 * 关闭仍由调用方直接置 `sidePanel.value = false`（Esc 层级栈 / 点遮罩 / 换书等各有自己的时机），
 * 这里不另包一层 closeSide —— 多一层就多一处可漂移的判据。
 */
export type ReaderSideTab = 'toc' | 'bookmarks' | 'highlights' | 'search';

export function useReaderSheet() {
  const sidePanel = ref(false);
  const sideTab = ref<ReaderSideTab>('toc');
  /** 侧栏根元素（打开「搜索」tab 后把输入框聚焦用） */
  const sideEl = ref<HTMLElement | null>(null);
  const sideTocEl = ref<HTMLElement | null>(null);

  /** 打开浮层后把**当前章**滚进可视区（用户要求：选中状态 + 自动滚动到可见） */
  function scrollSideToCurrent(): void {
    const el = sideTocEl.value;
    if (!el) return;
    const cur = el.querySelector<HTMLElement>('.is-cur');
    if (cur) cur.scrollIntoView({ block: 'center' });
  }

  function openSide(tab: ReaderSideTab = 'toc'): void {
    sideTab.value = tab;
    sidePanel.value = true;
    void nextTick(() => {
      if (tab === 'toc') scrollSideToCurrent();
    });
  }

  return { sidePanel, sideTab, sideEl, sideTocEl, scrollSideToCurrent, openSide };
}
