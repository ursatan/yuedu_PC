import { ref } from 'vue';
import type { useReaderStore } from '../stores/reader';

/**
 * `#807` `D3` **正文右键菜单**（从 `ReaderOverlay.vue` 原样搬出）。
 *
 * ## 为什么要与划词菜单互斥（用户 2026-11-06：「阅读界面，划词 → 菜单 和 右键菜单有重叠」）
 * `#807` 把「复制 / 搜全书 / 加书签」也挂进了右键菜单，而这三项**前提都是「有选区」**
 * —— 恰好和划词菜单重号：选中一段再右键 ⇒ 两套菜单同时抢同一批动作。
 *
 * ## 分配口径（一条铁律：**选区类动作只由划词菜单出**）
 * · **有选区 + 右键** ⇒ 本菜单**不接管**（不 `preventDefault`）：留给划词菜单 + 浏览器系统菜单（「复制」）；
 * · **无选区 + 右键** ⇒ 只保留非选区类动作：加书签（本段） / 朗读本段 / 切换分页·滚动；
 * · 图片 / iframe / PDF / canvas 一律不拦截（系统菜单的「图片另存为 / 在新标签打开」更合适）。
 *
 * 关：Esc（`onReaderEsc` 最上层）、在别处按下（`onDocMouseDown`）、正文滚动、换章 / 退出正文。
 *
 * ⚠️ 只搬状态与纯函数：菜单里的三个动作（加书签 / 朗读本段 / 切换分页）仍留在组件，
 *   它们落在书签 / TTS / 视图模式三块上，搬进来会把四组绑死。
 */

export interface ReaderContextMenuDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 段落下标 → 该段在正文里的起点（「加书签 / 朗读本段」的落点） */
  paragraphStarts: () => readonly number[];
  /** 收起划词菜单（两套菜单互斥） */
  hideSelMenu: () => void;
  /** 收起高亮动作栏（右键是新的语境） */
  hideHlMenu: () => void;
}

/** 菜单尺寸：只用来做「不出视口」的粗保护（首帧量不到 DOM） */
const CTX_MENU_W = 132;
/** 3 项 ≈ 3×34 + 内边距（`#815` 删掉「复制 / 搜全书」后从 206 收窄，定位才不会偏） */
const CTX_MENU_H = 128;

export function useReaderContextMenu(deps: ReaderContextMenuDeps) {
  const { r, paragraphStarts, hideSelMenu, hideHlMenu } = deps;

  const ctxMenuOpen = ref(false);
  const ctxXY = ref({ x: 0, y: 0 });
  /** 右键所在**段落**的正文起点（加书签 / 朗读都落在本段，而不是整章开头） */
  const ctxPos = ref(0);

  function hideCtxMenu(): void {
    ctxMenuOpen.value = false;
  }

  /** 光标 +2 且夹在视口内（四边各留 8px） */
  function ctxMenuPoint(clientX: number, clientY: number): { x: number; y: number } {
    return {
      x: Math.max(8, Math.min(clientX + 2, window.innerWidth - CTX_MENU_W - 8)),
      y: Math.max(8, Math.min(clientY + 2, window.innerHeight - CTX_MENU_H - 8)),
    };
  }

  function onContentContextMenu(e: MouseEvent): void {
    if (!r.chapter) return;
    const t = e.target as HTMLElement | null;
    // 只在**正文容器**里接管：标题/页眉/页脚/媒体区/空白处保留浏览器系统菜单
    const content = t?.closest?.('.rd-content') as HTMLElement | null;
    if (!content) return;
    // 图片/iframe/PDF/画布保留浏览器系统菜单（漫画「另存为」、PDF 文本选择等）
    // ★ 漫画整块（`.rd-comic`，含图片间隙与章节分隔条）也保留系统菜单：这里的阅读菜单
    //   只有「加书签 / 朗读本段（禁用）/ 切换分页」——「切换分页」对图片章是**死动作**
    //   （`pagedActive` 不含 `isComic`），与 `onPageAreaClick` 里排除 `.rd-comic` 同一口径。
    if (t?.closest?.('img, iframe, canvas, .rd-pdf, .rd-comic')) return;
    /**
     * `#815` **有选区 ⇒ 不接管**：不调 `preventDefault()`，系统菜单照样弹出（「复制」用它）。
     * 选区类动作（复制 / 搜全书 / 选中加书签 / 高亮 / 笔记…）一律归划词菜单，
     * 避免两套菜单对「当前选区」各算一份偏移。
     */
    const selNow = window.getSelection();
    if (selNow && selNow.rangeCount && (selNow.toString().trim() ?? '')) return;

    e.preventDefault();
    hideSelMenu();
    hideHlMenu();
    hideCtxMenu();

    ctxPos.value = 0;
    const pEl = t?.closest?.('p[data-p]') as HTMLElement | null;
    const idx = pEl ? Number(pEl.dataset.p) : -1;
    if (idx >= 0) ctxPos.value = paragraphStarts()[idx] ?? 0;

    ctxXY.value = ctxMenuPoint(e.clientX, e.clientY);
    ctxMenuOpen.value = true;
  }

  return { ctxMenuOpen, ctxXY, ctxPos, hideCtxMenu, onContentContextMenu };
}
