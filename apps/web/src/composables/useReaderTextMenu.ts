import { nextTick, ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import { buildChapterText, domRangeToBodyEx, trimRange } from '../utils/chapter-text';

/**
 * **正文划词菜单**（从 `ReaderOverlay.vue` 原样搬出）。
 *
 * ★★ `#255`（用户 2026-10-04）把菜单分成**一级 / 二级**：
 *   一级 = 复制 / 书签 / 字典 / 高亮 / 笔记 / 更多（最常用的六枚）
 *   二级（「更多」下拉）= 全选 / 替换 / 搜全书 / 本地字典
 *
 * 为什么必须分：Web 端横排 9 枚会撑到 **比正文还宽**（`SELMENU_HALF_W` 的左右防越界就是被它逼出来的），
 * 且越靠右的按钮越要「顺着菜单往右瞄」才找得到。
 *
 * ★ 上游对照：`res/menu/content_select_action.xml` 里带 `app:showAsAction="never"` 的条目
 *   （高亮 / 搜索正文 / 浏览器 / 分享）就是 Android 的「收进溢出菜单」语义
 *   ⇒ **上游本来就有这条分界**，本条是按用户要求重排，不是凭空发明。
 *
 * 搬进来的是**菜单自己的状态与纯函数**：选区 → 映射正文偏移 → 定位 → 消失，
 * 以及「点击外部 / 滚动 / 换章 / Esc」的关闭时机。
 * 三个协作方仍留在组件（用回调注入）：右键菜单（互斥）、高亮动作栏（同一批点击要一起收）、
 * 书签/高亮写回（`useReaderMarks`，用本组暴露的 `selText`/`selPos`/`selRange`）。
 *
 * ⚠️ 内联「笔记」输入的 `noteOpen`/`noteText` 也归本组：它就渲染在划词菜单里，
 *   且 `hideSelMenu()` 必须能把它一起收掉（`useReaderMarks` 只借用这两个 ref）。
 */
export interface ReaderTextMenuDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 右键菜单是否开着（`#807`：两套文字菜单互斥） */
  isCtxMenuOpen: () => boolean;
  /** 收起右键菜单（点击别处时与选区菜单一起收） */
  hideCtxMenu: () => void;
  /** 收起高亮动作栏（`#256` 的关闭时机与选区菜单不同源，但点击外部必须一起收） */
  hideHlMenu: () => void;
}

/** 菜单大致高度与半宽：只用来判「上方放得下吗 / 左右越界吗」，比量 DOM 稳（首帧量不到会抖） */
const SELMENU_H = 34;
const SELMENU_HALF_W = 175;

export function useReaderTextMenu(deps: ReaderTextMenuDeps) {
  const { r, isCtxMenuOpen, hideCtxMenu, hideHlMenu } = deps;

  const selMenuOpen = ref(false);
  /**
   * `#255`：二级菜单（「更多」）是否展开。
   * ★ 必须跟着一级一起收（见 `hideSelMenu`），否则下次选中会**自带一个开着的下拉**。
   */
  const selMoreOpen = ref(false);
  /** `#255`：下拉朝向 —— `true` = 朝下（默认朝上，理由见 `toggleSelMore()`） */
  const selMoreDown = ref(false);
  const selText = ref('');
  /** 选区起点（书签跳转用）。**现在是准确值** —— 由 `domRangeToBody()` 算出，不再是 `indexOf` 的首个命中 */
  const selPos = ref(0);
  /**
   * 选区的 `[起点, 终点)`（正文偏移）。
   * `null` = 选区**不是一段可高亮的正文**（落在标题上 / 漫画图 / 跨出正文容器）⇒ 「高亮」按钮要禁用。
   * 对齐上游：`ContentTextView.createHighlight()` 里 `if (startLine.isTitle || endLine.isTitle) return null`。
   */
  const selRange = ref<[number, number] | null>(null);
  /** 菜单锚点：`x` = 选区水平中心（已做左右防越界），`y` = 贴的那条边，`below` = 上方放不下改放下方 */
  const selXY = ref({ x: 0, y: 0, below: false });
  /** `#255`：菜单根节点（量「更多」下拉的几何用；`.rd-selmenu` 带 transform ⇒ 也是下拉的定位容器） */
  const selMenuEl = ref<HTMLElement | null>(null);
  /** 选区菜单「笔记」的内联输入（不用 `window.prompt`：它会阻塞整个页面，且样式与阅读界面完全脱节） */
  const noteOpen = ref(false);
  const noteText = ref('');

  function hideSelMenu(): void {
    selMenuOpen.value = false;
    noteOpen.value = false;
    selMoreOpen.value = false; // `#255`：二级下拉必须跟着一级一起收
    selMoreDown.value = false; // 朝向复位，否则下次开菜单会先以「上次的朝向」画一帧
  }

  /**
   * 由**当前选区**决定菜单位置并显示。
   *
   * ★★ 调用时机是本轮修复的核心（用户 2026-09-28）：**只在鼠标松开（`mouseup`）/ 键盘选完之后**调用。
   * 修复前用 `selectionchange`（拖选**过程中**每 150ms 触发）直接弹菜单，造成三个问题：
   *  ① 菜单跟着光标在选区内跑，看着"先出现在光标下方、再跳到选区上方"；
   *  ② 鼠标拖过菜单时，菜单里的「复制/全选…」文字被**选进选区**（`user-select` 修复 + 拖选期不显示彻底解决）；
   *  ③ 松开时若落到浮层背景上，`click` 的 target 变成 `.se-mask` 自身 ⇒ 命中 `@click.self` ⇒ **阅读界面被关掉**。
   */
  function showSelMenuFromSelection(): void {
    if (suppressMenu) return;
    // `#807`：右键菜单开着时不再被「松开鼠标 / 选区变化」带出选区菜单（两者互斥）
    if (isCtxMenuOpen()) return;
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!sel || !text || !sel.rangeCount) {
      /**
       * 选区空了要收面板 —— 但**「笔记」输入展开时不能收**。
       *
       * ⚠️ 先把话说准（2026-09-30 更正）：**真实鼠标点击不会清掉选区** ——
       * `.rd-selmenu` 上挂着 `@mousedown.prevent`（见模板注释），mousedown 的默认行为被拦掉了。
       * 所以这不是「用户会遇到的问题」。
       *
       * 真正会遇到的是**程序化点击**（自动化/探针 `el.click()` 只派发 click、不派发 mousedown）
       * 以及其它会清掉选区的路径（例如浏览器把焦点移到别处）：那时 `selectionchange` 兜底
       * 会把整个面板收掉 ⇒ 「点了『笔记』，输入框还没来得及输入就没了」。
       * 划线不受影响，因为它用的是**已经存下来的 `selRange`**，不再读 DOM 选区；
       * 笔记要先把字打完，所以这一段必须留住。
       * 用户在别处按下鼠标（`onDocMouseDown`）仍会正常收掉，不会赖着不走。
       */
      if (!noteOpen.value) hideSelMenu();
      return;
    }
    const anchor = sel.anchorNode;
    const el = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentElement : (anchor as HTMLElement | null);
    const content = el?.closest?.('.rd-content');
    if (!content) { hideSelMenu(); return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    /**
     * ★ 选区 → 正文偏移：**必须按段落寻址算**，不能用 `content.textContent.indexOf(text)`。
     * 老写法有三个真问题：① `textContent` 把整块 `.rd-content`（**含标题**）拼在一起 ⇒ 偏移含标题长度；
     * ② `indexOf` 返回的是**首次出现**位置 ⇒ 选正文里重复出现的短语（「他说」这类）必然定位错；
     * ③ `textContent` 在段落之间**没有分隔符** ⇒ 与渲染时的段落结构对不上。
     * 这三点对「划线」是致命的（划歪、划到别处），对书签跳转同样是错的。
     *
     * ★★ 还要 `trimRange`：菜单/落库的文字是 trim 过的，而选区端点常多吃一个空格/换行。
     * 区间与文字**必须同源** —— 不同源的后果是 `reanchor()` 判定「这里不是我要的文字」
     * 然后跑去找别处的同一句话（实测过：高亮被挪到了另一段）。所以顺序是
     * **先裁区间，再由区间切出文字**，绝不用 `selection.toString()` 当文字来源。
     */
    const range0 = sel.getRangeAt(0);
    const layout = buildChapterText(r.displayParagraphs ?? []);
    const mapped = domRangeToBodyEx(layout, content as HTMLElement, {
      startContainer: range0.startContainer,
      startOffset: range0.startOffset,
      endContainer: range0.endContainer,
      endOffset: range0.endOffset,
    });
    const raw = mapped.range;
    const trimmed = raw ? trimRange(layout.text, raw[0], raw[1]) : null;
    selRange.value = trimmed && trimmed[1] > trimmed[0] ? trimmed : null;
    selText.value = selRange.value ? layout.text.slice(selRange.value[0], selRange.value[1]) : text;
    selPos.value = selRange.value ? selRange.value[0] : 0;
    if (!selRange.value) {
      /**
       * 铁律 3（兜底必须留痕）：选区映射不上时**必须**能查出来。
       * 否则用户看到的是「选中了字、点『划线』却点不动」，而控制台一片安静，无从下手。
       */
      console.warn(
        '[reader] 选区无法映射到正文偏移（划线/笔记不可用）：'
        + `why=${mapped.why ?? '区间为空'}`
        + ` paragraphs=${layout.starts.length}`
        + ` raw=${raw ? raw.join('~') : 'null'}`
        + ` trimmed=${trimmed ? trimmed.join('~') : 'null'}`
        + ` contentParas=${content.querySelectorAll('p[data-p]').length}`
        + ` selection=${JSON.stringify(text.slice(0, 20))}`,
      );
    }
    const cx = Math.round(rect.left + rect.width / 2);
    const x = Math.min(Math.max(cx, SELMENU_HALF_W + 8), window.innerWidth - SELMENU_HALF_W - 8);
    // 选区贴近顶部（上方放不下菜单）⇒ 改放选区下方；否则一律贴选区上方
    const below = rect.top < SELMENU_H + 12;
    selXY.value = { x, y: below ? Math.round(rect.bottom + 8) : Math.round(rect.top - 8), below };
    selMenuOpen.value = true;
  }

  /** 「全选」会把菜单顶到整个正文的包围盒上（位置没意义）⇒ 这段时间不重定位 */
  let suppressMenu = false;
  /** 鼠标左键是否还按着（拖着选字的过程中不弹菜单 —— 见 showSelMenuFromSelection 的注释） */
  let pointerDown = false;

  /** 「全选」期间暂停自动定位（时长与旧实现一致：400ms） */
  function suppressAutoMenu(ms = 400): void {
    suppressMenu = true;
    window.setTimeout(() => { suppressMenu = false; }, ms);
  }

  function onDocMouseDown(e: MouseEvent): void {
    const t = e.target as HTMLElement | null;
    if (t?.closest?.('.rd-selmenu')) return; // 点菜单本身：不动（否则会先把自己收掉）
    /**
     * `#256`：同理，点**高亮动作栏**自身也不能先把它收掉 ——
     * 元素在 `mousedown` 与 `mouseup` 之间被移除时，浏览器**不再派发 `click`**
     * ⇒ 五个动作全都会「点了没反应」。
     */
    if (t?.closest?.('[data-hl-menu]')) return;
    pointerDown = true;
    hideHlMenu(); // `#256`：动作栏的关闭时机与选区菜单**不同源**（理由见 hideHlMenu）
    hideCtxMenu(); // `#807`：左键/右键在别处按下 ⇒ 先收右键菜单（右键会由 contextmenu 重新定位）
    /**
     * `#815` **互斥分配**：右键 + 已有选区 ⇒ **保留**划词菜单，不要收掉。
     * 此时右键菜单自己不会弹（`onContentContextMenu` 有选区直接返回到系统菜单），
     * 于是「选区类动作」只有划词菜单这一套 —— 两套菜单不会同时抢同一批动作。
     */
    if (e.button === 2 && (window.getSelection()?.toString().trim() ?? '')) return;
    hideSelMenu(); // 开始新的选择：先收起上一轮的菜单
  }

  function onDocMouseUp(e: MouseEvent): void {
    const t = e.target as HTMLElement | null;
    pointerDown = false;
    // `#807`：只对左键弹选区菜单 —— 右键的 `mouseup` 也会走到这里，
    //   否则用户「选中一段 → 右键」会同时冒出选区菜单和右键菜单。
    if (e.button !== 0) return;
    if (t?.closest?.('.rd-selmenu')) return;
    // ★ 松开在**按钮/输入框**上不弹：点顶部工具栏（如「☰ 目录」）时，正文里可能还残留着上一段选区，
    //   若照弹就会出现「点了目录按钮、菜单又冒出来」的怪现象。
    if (t?.closest?.('button, a, input, select, textarea')) return;
    // ★ 等本 tick 结束再读：mouseup 当下读到的可能是**拖选过程中**的旧选区
    window.setTimeout(showSelMenuFromSelection, 0);
  }

  /**
   * 选区变化：**拖拽中只收不弹**；非拖拽（键盘 Shift+方向键、程序性选择）才跟随更新。
   * 节流 150ms（键盘连续选择时避免频繁 layout）。
   */
  let selTimer = 0;
  function onSelectionChangeThrottled(): void {
    if (pointerDown) { hideSelMenu(); return; }
    if (selTimer) return;
    selTimer = window.setTimeout(() => {
      selTimer = 0;
      if (pointerDown) { hideSelMenu(); return; }
      showSelMenuFromSelection();
    }, 150);
  }

  /** 当前选区的视口矩形（`null` = 选区已经没了） */
  function selectionRect(): DOMRect | null {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const b = sel.getRangeAt(0).getBoundingClientRect();
    return b.width || b.height ? b : null;
  }

  /**
   * `#255`：开关「更多」二级下拉。
   *
   * ## 为什么朝向 / 位置必须**量过再定**（第一版在这里连着翻两次车）
   *
   * **第一次翻车**：写死「菜单挂在选区上方 ⇒ 下拉也向上」（理由是「向下会盖住刚选中的字」）。
   * 探针实测下拉顶边 = **-15px**（最上面一行被视口裁掉）。根因：菜单自身「在上/在下」用的判据是
   * `rect.top < SELMENU_H + 12` —— 那是个**估计值**（46px），于是 `selTop ∈ [46, ~160]` 这一带里
   * **菜单在上、可上方只够放菜单（34px）、放不下下拉（~112px）**。
   *
   * **第二次翻车**：改成「放不下就往下翻」之后，视口不裁了，但下拉**正好压住刚选中的那句字**
   * （探针量到 下拉 143~259 覆盖 选区 154~179）。
   *
   * ⇒ 正解是**把整个浮动组挪到选区另一侧**，而不是只翻下拉：
   *   ① 先按「下拉背离选区」渲染（菜单在上 ⇒ 下拉朝上，反之朝下）；
   *   ② 量下拉实际高度；上方连「菜单 + 下拉」都放不下、而选区**下方**还有地方 ⇒
   *      把菜单本体一起改挂到选区下方（`selXY.below = true`），下拉自然朝下
   *      ⇒ 覆盖的是选区**下面的**正文（与 Android 溢出菜单同观感），选中那句字始终露着；
   *   ③ 反向对称处理「菜单在下但下方放不下」。
   *
   * ★ 本仓一贯的取舍：**几何结论要量，不要用估计值推断**（`#224`/`#244` 的 CSS 坑同源）。
   */
  async function toggleSelMore(): Promise<void> {
    if (selMoreOpen.value) { selMoreOpen.value = false; return; }
    const EDGE = 8; // 与视口留 8px，别贴着边
    /**
     * 浮动组与选区之间的**固有间隙**：菜单本体 16px（`showSelMenuFromSelection` 给的 `-8px`
     * 加上 CSS `translate(… -8px)`）+ 下拉与菜单之间的 6px。写死是因为它由两处 CSS/JS 决定，
     * 量不出来；但它与「放不放得下」相关的是**菜单与下拉的实际尺寸**，那两个还是要量。
     */
    const GAP = 16 + 6;
    selMoreDown.value = selXY.value.below; // 先按「背离选区」渲染
    selMoreOpen.value = true;
    await nextTick();
    const menuBox = selMenuEl.value?.getBoundingClientRect();
    const selRect = selectionRect();
    const dropH = selMenuEl.value?.querySelector<HTMLElement>('.rd-sel-more')?.getBoundingClientRect().height ?? 0;
    if (!menuBox || !selRect || !dropH) return;
    /** 整组（菜单 + 下拉 + 间隙）的高度 —— 判断的是它，不是下拉自己 */
    const block = GAP + menuBox.height + dropH;
    const fitsUp = selRect.top - block >= EDGE;                       // 整组都在选区上方
    const fitsDown = window.innerHeight - selRect.bottom - block >= EDGE; // 整组都在选区下方
    /**
     * ① 保持菜单原本在哪一侧；那一侧放不下、而**另一侧放得下**时才整组翻过去。
     * 两侧都放不下（窗口矮到装不下整条菜单）⇒ 保持不动 + 留痕（铁律 3），
     * 宁可压住一点正文，也不要把菜单裁到视口外 —— 裁掉的那部分**点都点不到**。
     */
    const flip = selXY.value.below ? (!fitsDown && fitsUp) : (!fitsUp && fitsDown);
    if (flip) {
      selXY.value = selXY.value.below
        ? { x: selXY.value.x, y: Math.round(selRect.top - 8), below: false }   // 整组挪到选区上方
        : { x: selXY.value.x, y: Math.round(selRect.bottom + 8), below: true }; // 整组挪到选区下方
      selMoreDown.value = selXY.value.below;
      await nextTick();
    } else if (!fitsUp && !fitsDown) {
      console.warn(
        '[reader] 「更多」下拉两侧都放不下（窗口太矮）：'
        + `block=${Math.round(block)} selTop=${Math.round(selRect.top)} selBottom=${Math.round(selRect.bottom)}`
        + ` vh=${window.innerHeight}`,
      );
    }
  }

  return {
    selMenuOpen,
    selMoreOpen,
    selMoreDown,
    selText,
    selPos,
    selRange,
    selXY,
    selMenuEl,
    noteOpen,
    noteText,
    hideSelMenu,
    showSelMenuFromSelection,
    suppressAutoMenu,
    onDocMouseDown,
    onDocMouseUp,
    onSelectionChangeThrottled,
    toggleSelMore,
  };
}
