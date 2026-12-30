import type { ComputedRef, Ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import type { ReaderSideTab } from './useReaderSheet';

/**
 * 阅读浮层的**键盘**（批5 P2 第 4 组：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是「一个 keydown 按键 → 做什么」这一件事，以及它自己的两个**只读派生**：
 *  · `onKey` —— `←/→` 上下章、`↑/↓` 小步滚动（R109）、`PageUp/PageDown` 与 `空格` 整屏上下翻、
 *    `Home/End` 正文页首/页尾（R109）、`Enter` 开关目录、`+/-` 字号
 *    （分页模式下 `←/→` 与空格先走页内翻页，见 `#224`）；
 *  · `scrollByScreen` —— `#1066` 滚动模式「整屏翻」，滚得动返回 true、到边界返回 false；
 *  · `readerModalOpen` —— `#1066` Enter 的守卫：有整屏浮层压着时不响应。
 *
 * ⚠️ 刻意**没搬**的：
 *  · `onForceScrollKey`（`#811` 的 `Ctrl+Shift+M` 逃生口）—— 它落点是 `forceScrollMode()`，
 *    属于第 3 组「分页/滚动」的状态机，跟着键盘搬会把两组绑死；
 *  · `onReaderEsc`（`#459` 层级栈）—— 它由 `utils/esc-layer` 的捕获阶段单例调用，
 *    且要按「从里往外」退 14 层子浮层，属于第 5/6 组的收口逻辑。
 *
 * 行为一字未改：判定顺序（`r.open` → 输入框早退 → 停自动滚动 → 分页分流 → 按键表）与
 * 每个分支的 `preventDefault` 时机都保持原样；`readerModalOpen()` 的 14 项与
 * `onReaderEsc` 的层级栈仍逐条对齐（那边多一层，这边的 `ReaderKeyboardModals` 也要多一项）。
 */
export interface ReaderKeyboardModals {
  /** `#490` 加入书架对话框 */
  addShelfOpen: Ref<boolean>;
  /** 高亮笔记输入 */
  hlNoteOpen: Ref<boolean>;
  /** 阅读样式面板 */
  readStyleOpen: Ref<boolean>;
  /** `#262` 高亮规则编辑（新建） */
  ruleEditDraft: Ref<unknown>;
  /** 高亮规则列表 */
  hrRulesOpen: Ref<boolean>;
  /** 高亮样式 */
  hlStyleOpen: Ref<boolean>;
  /** 生效中的替换规则 */
  effReplacesOpen: Ref<boolean>;
  /** 手动替换规则 */
  manualRulesOpen: Ref<boolean>;
  /** `#260` 净化规则（选区新建） */
  replaceDraft: Ref<unknown>;
  /** 缓存治理面板 */
  cacheOpen: Ref<boolean>;
  /** 换源对话框 */
  switchDlgOpen: Ref<boolean>;
  /** 词典浮层（pinia store 的 `lookupOpen`，是已解包的普通布尔，不是 ref） */
  dict: { lookupOpen: boolean };
  /** `#807` 右键菜单 */
  ctxMenuOpen: Ref<boolean>;
  /** 选区菜单 */
  selMenuOpen: Ref<boolean>;
}

export interface ReaderKeyboardDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 分页态（组件内 `pagedActive`：`isPaged && 有正文 && 非漫画/PDF/HTML`） */
  pagedActive: ComputedRef<boolean>;
  /** 分页「翻一页」，翻不动返回 false（页已到边界） */
  turnPage: (dir: -1 | 1) => boolean;
  /** 分页首页再往前 ⇒ 上一章末页（`#244`） */
  prevChapterToEnd: (fromDrag?: boolean) => Promise<void>;
  /** 分页末页再往后 ⇒ 下一章（与滚动模式「滚到底续章」同一条边界） */
  nextChapterPastEnd: (fromDrag?: boolean) => Promise<void>;
  /** 滚动容器 `.se-body`（`scrollByScreen` 的唯一操作对象） */
  bodyEl: Ref<HTMLElement | null>;
  /** 打开右侧面板（组件内来自 `useReaderSheet`） */
  openSide: (tab?: ReaderSideTab) => void;
  sidePanel: Ref<boolean>;
  sideTab: Ref<ReaderSideTab>;
  /** `#808` `D9` 自动滚动开关与停止器（任何阅读按键都算手动操作） */
  autoScrollOn: Ref<boolean>;
  stopAutoScroll: () => void;
  modals: ReaderKeyboardModals;
}

export function useReaderKeyboard(deps: ReaderKeyboardDeps) {
  const {
    r, pagedActive, turnPage, prevChapterToEnd, nextChapterPastEnd,
    bodyEl, openSide, sidePanel, sideTab, autoScrollOn, stopAutoScroll, modals,
  } = deps;

  /**
   * `#1066` 是否有**整屏对话框**压在上面（Enter 的守卫）。
   * 列表与 `onReaderEsc` 的层级栈逐条对齐：那边多一层就说明这里也该拦一层。
   */
  function readerModalOpen(): boolean {
    return !!(
      modals.addShelfOpen.value || modals.hlNoteOpen.value || modals.readStyleOpen.value
      || modals.ruleEditDraft.value || modals.hrRulesOpen.value || modals.hlStyleOpen.value
      || modals.effReplacesOpen.value || modals.manualRulesOpen.value || modals.replaceDraft.value
      || modals.cacheOpen.value || modals.switchDlgOpen.value || modals.dict.lookupOpen
      || modals.ctxMenuOpen.value || modals.selMenuOpen.value
    );
  }

  /**
   * `#1066` 滚动模式「整屏翻」：滚得动返回 true，已经在顶/底（或内容不足一屏）返回 false ⇒ 交给翻章。
   *
   * 滚动容器是 `.se-body`（`#251` 起滚动职责只在它身上，`.se-scroll` 是 `overflow:hidden`），
   * 分页模式走不到这里（`pagedActive` 在 `onKey` 上半段已 `return`）。
   * 留 10% 重叠：整屏硬翻最容易「上一屏的最后两行被顶走」，重叠一屏的 1/10 刚好够回看。
   */
  function scrollByScreen(dir: -1 | 1): boolean {
    const el = bodyEl.value;
    if (!el) return false;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 2) return false; // 内容不足一屏：这里没法「翻屏」，直接翻章
    if (dir > 0 && el.scrollTop >= max - 2) return false;
    if (dir < 0 && el.scrollTop <= 2) return false;
    const step = Math.max(60, Math.round(el.clientHeight * 0.9));
    el.scrollTop = Math.min(max, Math.max(0, el.scrollTop + dir * step));
    return true;
  }

  /**
   * R109（用户 2026-12-26）**↑/↓ = 小步滚动正文**，到边界停住（**不翻章**）。
   *
   * 旧实现里滚动模式没有 `ArrowUp/ArrowDown` 分支：既不 `preventDefault` 也不滚 ⇒ 用户看到的是
   * 「方向键没反应」（焦点在 `.se-body` 之外的按钮上时，默认滚动根本作用不到正文容器）。
   * 步长取 3 行左右（`48px`），连续按才顺；整屏翻留给 `PageUp/PageDown` 与空格。
   */
  function scrollByStep(dir: -1 | 1): boolean {
    const el = bodyEl.value;
    if (!el) return false;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 2) return false;
    const before = el.scrollTop;
    el.scrollTop = Math.min(max, Math.max(0, before + dir * 48));
    return el.scrollTop !== before;
  }

  /** R109：`Home/End` = 滚到正文页首/页尾（**不跨章**，跨章仍交给 `PageUp/PageDown` 的边界续章） */
  function scrollToEdge(dir: -1 | 1): void {
    const el = bodyEl.value;
    if (!el) return;
    el.scrollTop = dir > 0 ? el.scrollHeight : 0;
  }

  // 翻页快捷键（浮层打开时生效）：←/→ 上下章、PageUp/PageDown 整屏上下翻（到顶/到底才翻章）、
  // Enter 开关目录、空格 下一章、Esc 关闭、+/- 字号
  function onKey(e: KeyboardEvent) {
    if (!r.open) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // `#808` `D9`：任何阅读按键（↑/↓、PageUp/PageDown、←/→ …）都算手动操作 ⇒ 自动滚动立即停
    if (autoScrollOn.value) stopAutoScroll();
    const lastIdx = (r.detail?.chapters?.length ?? 0) - 1;
    /**
     * ★ `#224` **分页模式**：`←/→` 改成**页内翻页**，上下章让给 `PageUp/PageDown` 与 `↑/↓`。
     *
     * ## 为什么这样分配
     * 滚动模式下 `←/→` 的语义是「上一章/下一章」（`#222` 加的）；分页模式下用户对 `←/→`
     * 的直觉是「上一页/下一页」—— 让它继续跳章会**一按就跳出整章**，
     * 正好是分页要解决的问题。上下章挪到 `PageUp/PageDown`（与 `Space` 同侧，肌肉记忆一致）。
     *
     * ## 边界行为
     * 末页往后 ⇒ **接下一章**（与滚动模式「滚到底自动续章」同一条边界，不让用户卡住）。
     * 首页往前 ⇒ 上一章末页（对称，否则「往前」在每章第一页都会失灵）。
     */
    if (pagedActive.value) {
      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
          e.preventDefault();
          // ★ `#244`：到首页再往前 ⇒ 进**上一章末页**（与点正文左侧一致，见 `prevChapterToEnd`）
          if (!turnPage(-1)) void prevChapterToEnd();
          return;
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
          e.preventDefault();
          if (!turnPage(1)) void nextChapterPastEnd();
          return;
        default:
          break;
      }
    }
    switch (e.key) {
      case 'ArrowLeft':
        if (r.chapter && r.chapterIdx > 0) { e.preventDefault(); r.chOffset(-1); }
        break;
      /**
       * R109（用户 2026-12-26）：滚动模式下
       *  · `↑/↓` = **小步滚动正文**（旧实现没有这两个分支 ⇒ 用户反馈「方向键不滚动」）；
       *  · `空格` = **整屏向下翻**（等同 `PageDown`；旧实现是「下一章」，一按就跨章，与直觉不符）；
       *  · `Home/End` = 正文**页首/页尾**（不跨章）。
       * 翻章仍由 `←/→` 与 `PageUp/PageDown` 在边界处承担（`#1066` 口径不变）。
       */
      case 'ArrowUp':
        if (!r.chapter) break;
        e.preventDefault();
        scrollByStep(-1);
        break;
      case 'ArrowDown':
        if (!r.chapter) break;
        e.preventDefault();
        scrollByStep(1);
        break;
      case 'Home':
        if (!r.chapter) break;
        e.preventDefault();
        scrollToEdge(-1);
        break;
      case 'End':
        if (!r.chapter) break;
        e.preventDefault();
        scrollToEdge(1);
        break;
      case 'ArrowRight':
        if (r.chapter && r.chapterIdx < lastIdx) { e.preventDefault(); r.chOffset(1); }
        break;
      /**
       * R109：`空格` 与 `PageDown` 完全同义（用户口径：「空格应该向下滚动翻页」）。
       * 分页模式下已在上面 `pagedActive` 分支里变成「下一页」，走不到这里。
       */
      case ' ':
        if (!r.chapter) break;
        e.preventDefault();
        if (!scrollByScreen(1) && r.chapterIdx < lastIdx) r.chOffset(1);
        break;
      /**
       * `#1066` **PageUp / PageDown = 整屏上下翻**（原先是「上/下翻章」，与 ←/→ 完全重叠）。
       *
       * 用户 2026-12-13 口径：按 PageUp 的直觉是「往上翻一屏」，一按就跳整章太重。
       * 所以：①先滚一屏（留 10% 重叠，免得漏行）；②**已经到顶/到底才翻章**（滚不动 = 边界）。
       * 内容不足一屏（`scrollByScreen` 返回 false）也直接翻章，否则在短章里永远只按一次不动。
       */
      case 'PageUp':
        if (!r.chapter) break;
        e.preventDefault();
        if (!scrollByScreen(-1) && r.chapterIdx > 0) r.chOffset(-1);
        break;
      case 'PageDown':
        if (!r.chapter) break;
        e.preventDefault();
        if (!scrollByScreen(1) && r.chapterIdx < lastIdx) r.chOffset(1);
        break;
      /**
       * `#1066` **Enter = 目录开关**：开着（且停在目录 tab）就关，否则打开并定位到当前章。
       * 与点工具条「☰」等价（同一个 `openSide('toc')`），不另写一套定位逻辑。
       * 有整屏对话框时不响应 —— 那些浮层里 Enter 常是「确认」，不能再顺手把目录开出来。
       */
      case 'Enter':
        if (readerModalOpen()) return;
        e.preventDefault();
        if (sidePanel.value && sideTab.value === 'toc') sidePanel.value = false;
        else openSide('toc');
        break;
      // `#459`：Escape 不再在这里处理 —— 交给 `utils/esc-layer` 的层级栈（见 `onReaderEsc`）。
      // 那边是**捕获阶段**的单例监听，本函数（冒泡阶段）根本收不到 Escape。
      case '+':
      case '=':
        if (r.chapter) { e.preventDefault(); r.setFont(Math.min(80, r.readerFont + 1)); }
        break;
      case '-':
      case '_':
        if (r.chapter) { e.preventDefault(); r.setFont(Math.max(8, r.readerFont - 1)); }
        break;
    }
  }

  return { onKey, scrollByScreen, readerModalOpen };
}
