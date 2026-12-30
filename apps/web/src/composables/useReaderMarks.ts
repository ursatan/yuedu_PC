import { nextTick, ref } from 'vue';
import type { Ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import { toast as appToast } from '../toast';
import {
  HIGHLIGHT_STYLE_EMPTY,
  parseHighlightStyle,
  serializeHighlightStyle,
  type HighlightStyleView,
} from '../utils/highlight-style';

/**
 * 阅读浮层第 5 组「书签 / 标注」的**写回**（批5 P2：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是「用户动一下 → 落到 store」这一段：
 *  · 选区动作：`addBookmarkFromSelection`（书签）/ `addHighlightFromSelection`（划线）/
 *    `openNoteInput` + `saveNote`（带笔记的划线）；
 *  · 点已有高亮 → 动作栏：`onHighlightClick` / `openHighlightMenu` / `openHlStyle` /
 *    `onHlStyleChange` / `openHlNote` / `saveHlNote` / `copyHighlightText` / `removeCurrentHighlight`；
 *  · 上面这些动作的浮层状态（动作栏 / 样式对话框 / 备注框）。
 *  · 内联笔记输入（`noteOpen` / `noteText`）**不在这里**：它渲染在划词菜单里，
 *    归属 `useReaderTextMenu`（`hideSelMenu()` 要能一起收掉），本组只借用。`
 *
 * ⚠️ 刻意**没搬**（留在组件里）：
 *  · 渲染侧（`hlLayout` / `hlRanges` / `hlSegments` / `ruleMatches`）—— 它跟分页切片
 *    （`RenderChunk`）与无限滚动三段共用同一套分段，属第 3 组「滚动与翻页」的地盘；
 *  · `createRuleFromHighlight`（动作栏第 3 个出口）—— 它要写 `ruleEditDraft` / `ruleEditCreating`，
 *    属第 6 组「高亮规则」，搬过来会把两组的草稿状态串在一起（它只借用本组的 `hlMenu*` 读值）。
 *
 * 行为一字未改：每个动作的入参（`chapterIndex` / `chapterPos` / `content` / `note`）、
 * 提示文案、关闭时机都与搬之前逐字相同。
 */

export interface ReaderMarksDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 当前选区映射到的正文区间（`null` = 标题/图片/跨容器，划不了） */
  selRange: Ref<[number, number] | null>;
  /** 选区文字（落库的 `bookText` / 书签 `content`，与 `selRange` 同源） */
  selText: Ref<string>;
  /** 选区起点（书签的 `chapterPos`） */
  selPos: Ref<number>;
  /** 收起划词菜单（动作完成后由本组调用） */
  hideSelMenu: () => void;
  /**
   * 划词菜单里的内联笔记输入状态（`noteOpen` / `noteText`）。
   * ★ 归属在 `useReaderTextMenu`：它渲染在划词菜单里、且必须能被 `hideSelMenu()` 一起收掉；
   *   本组只负责「写什么 / 何时保存」。
   */
  noteOpen: Ref<boolean>;
  noteText: Ref<string>;
  /** 滚动容器（内联笔记输入的聚焦用） */
  bodyEl: Ref<HTMLElement | null>;
}

export function useReaderMarks(deps: ReaderMarksDeps) {
  const { r, selRange, selText, selPos, hideSelMenu, noteOpen, noteText, bodyEl } = deps;

  /**
   * `#256` 点已有高亮弹出的**动作栏**（对齐上游 `showHighlightActionMenu`，
   * `ReadBookActivity.kt:1148-1183`：样式 / 备注 / 创建规则 / 复制 / 删除）。
   */
  const hlMenuOpen = ref(false);
  const hlMenuXY = ref({ x: 0, y: 0 });
  /** 当前操作的那条高亮的 `time`（主键）。动作栏 / 样式对话框 / 备注框三处共用 */
  const hlMenuTime = ref(0);
  /** 当前那条高亮**文字**（样式对话框的预览条要拿它当样本） */
  const hlMenuText = ref('');
  /** 样式对话框是否打开（`#256`） */
  const hlStyleOpen = ref(false);
  /** 样式对话框的初值：当前那条高亮**解析后**的样式 */
  const hlStyleDraft = ref<HighlightStyleView>({ ...HIGHLIGHT_STYLE_EMPTY });
  /** 备注框是否打开（`#256`）+ 草稿（改的是副本，「保存」才落库） */
  const hlNoteOpen = ref(false);
  const hlNoteText = ref('');

  /** 选区「书签」：落在**选区起点**，`content` 是选中的字（与划线同源） */
  function addBookmarkFromSelection(): void {
    if (!r.chapter) return;
    r.addBookmark({
      chapterIndex: Math.max(0, r.chapterIdx),
      chapterPos: selPos.value,
      chapterName: r.chapter.title ?? '',
      content: selText.value,
    });
    appToast('已加书签', 'ok');
    hideSelMenu();
  }

  /** 从当前选区新建划线（`note` 为空 = 纯划线） */
  function addHighlightFromSelection(note?: string): void {
    const range = selRange.value;
    if (!range || !r.chapter) {
      appToast('这里不能高亮（标题或图片上不支持）', 'warn');
      return;
    }
    const h = r.addHighlight({
      chapterIndex: Math.max(0, r.chapterIdx),
      start: range[0],
      end: range[1],
      text: selText.value,
      note,
    });
    if (!h) {
      appToast('选区太短，没划上', 'warn');
      return;
    }
    appToast(note ? '已高亮并记下笔记' : '已高亮', 'ok');
    hideSelMenu();
  }

  /** 点「笔记」：先展开内联输入（不弹 `prompt`，见 `noteOpen` 的注释） */
  function openNoteInput(): void {
    noteText.value = '';
    noteOpen.value = true;
    // `autofocus` 只在页面首次加载时生效，动态插入的输入框必须自己聚焦
    void nextTick(() => {
      bodyEl.value?.querySelector<HTMLInputElement>('.rd-notein-input')?.focus();
    });
  }

  /** 内联笔记「保存」：空笔记**不**建高亮，如实提示（与上游 `ACTION_NOTE` 一致） */
  function saveNote(): void {
    const note = noteText.value.trim();
    if (!note) {
      appToast('笔记是空的，只高亮的话请点「高亮」', 'warn');
      return;
    }
    addHighlightFromSelection(note);
  }

  /** 点在某条高亮上：弹动作栏（不再直接删除 —— 用户 2026-09-30 Add） */
  function onHighlightClick(h: { time: number } | null | undefined, ev?: MouseEvent): void {
    if (!h) return;
    openHighlightMenu(h.time, ev);
  }

  /**
   * 点已有高亮：弹**动作栏**（`#256`，对齐上游 `showHighlightActionMenu`）。
   *
   * 锚点：以点击处为中心、右移 60px（动作栏宽约 132px），并做四边防越界。
   * ★ 与选区菜单同理 —— 位置只做「不出视口」的粗保护，没有量 DOM（动作栏很小，不值得再走一轮 `nextTick`）。
   */
  function openHighlightMenu(time: number, ev?: MouseEvent): void {
    const h = r.currentHighlights.find((x) => x.time === time);
    if (!h) return;
    hlMenuTime.value = time;
    hlMenuText.value = h.bookText;
    hlStyleDraft.value = parseHighlightStyle(h.style);
    const x = ev?.clientX ?? 0;
    const y = ev?.clientY ?? 0;
    hlMenuXY.value = {
      x: Math.max(12, Math.min(window.innerWidth - 168, x - 60)),
      y: Math.max(12, Math.min(window.innerHeight - 200, y + 12)),
    };
    hlMenuOpen.value = true;
  }

  /** 动作栏 →「样式」：弹共用的 `HighlightStyleDialog`（关掉动作栏，别让两层浮层叠着） */
  function openHlStyle(): void {
    hlMenuOpen.value = false;
    hlStyleOpen.value = true;
  }

  /**
   * 样式对话框「改一下发一次」⇒ 直接写库（实时预览）。
   * ★ 写库即记成「上次样式」（`setHighlightStyle` 内），下一条新划的沿用。
   */
  function onHlStyleChange(s: HighlightStyleView): void {
    hlStyleDraft.value = s;
    r.setHighlightStyle(hlMenuTime.value, serializeHighlightStyle(s));
  }

  /** 动作栏 →「备注」：打开备注框（草稿 = 当前那条的备注） */
  function openHlNote(): void {
    const h = r.currentHighlights.find((x) => x.time === hlMenuTime.value);
    hlNoteText.value = h?.note ?? '';
    hlMenuOpen.value = false;
    hlNoteOpen.value = true;
  }

  function saveHlNote(): void {
    r.setHighlightNote(hlMenuTime.value, hlNoteText.value.trim());
    hlNoteOpen.value = false;
    appToast(hlNoteText.value.trim() ? '已保存备注' : '已清除备注', 'ok');
  }

  /** 动作栏 →「复制」：复制这条高亮的正文（上游 `ACTION_HIGHLIGHT_COPY` → `sendToClip`） */
  async function copyHighlightText(): Promise<void> {
    const text = hlMenuText.value;
    hlMenuOpen.value = false;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      appToast('已复制高亮文字', 'ok');
    } catch {
      // 非安全上下文（http + 非 localhost）或用户拒绝授权 ⇒ 如实说，不假装成功
      appToast('复制失败：浏览器不允许（需要 https 或手动复制）', 'warn');
    }
  }

  function removeCurrentHighlight(): void {
    r.removeHighlight(hlMenuTime.value);
    hlMenuOpen.value = false;
    appToast('已删除高亮', 'ok');
  }

  return {
    noteOpen,
    noteText,
    hlMenuOpen,
    hlMenuXY,
    hlMenuTime,
    hlMenuText,
    hlStyleOpen,
    hlStyleDraft,
    hlNoteOpen,
    hlNoteText,
    addBookmarkFromSelection,
    addHighlightFromSelection,
    openNoteInput,
    saveNote,
    onHighlightClick,
    openHighlightMenu,
    openHlStyle,
    onHlStyleChange,
    openHlNote,
    saveHlNote,
    copyHighlightText,
    removeCurrentHighlight,
  };
}
