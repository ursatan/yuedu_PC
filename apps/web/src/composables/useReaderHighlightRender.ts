import { computed } from 'vue';
import type { Ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import type { HighlightStyleView } from '../utils/highlight-style';
import { parseHighlightStyle, visibleHighlightStyle } from '../utils/highlight-style';
import { anchorRange, buildChapterText, highlightBodyPos, localRangesForPara, segmentText } from '../utils/chapter-text';
import type { PageChunk } from '../utils/paged-layout';

/**
 * 阅读浮层**第 7 组「渲染分段」**：从正文坐标到「普通/高亮交替的片段」，以及分页切片的那一刀。
 * （从 `ReaderOverlay.vue` 原样搬出，一次只搬一组，行为一字未改。）
 *
 * 搬出的是三条 `computed` 与它们和分页切片的**耦合点**：
 *  · `hlLayout`：整章坐标（`displayParagraphs` → text + 每段起点/长度）；
 *  · `hlRanges`：存下来的 `chapterPos/chapterPosEnd` 经 `bookText` 纠偏后的**实际生效区间**；
 *  · `hlSegments`：每段切成 `普通 / 高亮` 交替的片段（并入搜索闪标 `flashRange` 与规则命中）；
 *  · `buildChunkView` + `RenderChunk`：把某一段的分段按页内区间 `[start,end)` **裁一次**。
 *
 * ⚠️ 刻意**没搬**（仍留在组件里）：
 *  · `ruleMatches` / `ruleStyleById` / `titleRuleStyle`（`#262` 规则命中的**计算**）——
 *    它们依赖 `hr` store 与当前书的 scope，属「高亮规则」那组；本组只**消费**结果，
 *    用 `ruleMatches()` / `ruleStyleById()` 懒取（见 deps 注释：写成 ref 会和组件里的
 *    `const` 声明顺序互锁，而写成函数只在渲染时求值，绕开 TDZ 风险）。
 *  · `pagedViews`（只渲染当前页 ±1 的窗口）、分页状态机（`useReaderPaging`）；
 *  · `flashRange` 的**写入时机**（跳转/搜索落点），本组只读它。
 *
 * ## 为什么要单独一层
 * 这三条 computed 同时被正文渲染、分页切片、无限滚动三段共用；任何一次搬移只要偏一位，
 * 用户看到的就是「划线画在别的字上」，而列表侧用例全绿。搬移前后由
 * `apps/web/tests/mount/reader-segments.mount.ts` 的**分段结果快照**逐段锁住。
 */

export interface ReaderHighlightRenderDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 搜索跳转的命中区间（整章坐标；`null` = 没有闪标） */
  flashRange: Ref<[number, number] | null>;
  /** `#262` 规则命中区间（**懒取**：见文件头注） */
  ruleMatches: () => ReadonlyArray<{ range: [number, number]; ruleId: number }>;
  /** 规则 id → 渲染样式（**懒取**） */
  ruleStyleById: () => ReadonlyMap<number, HighlightStyleView>;
}

/** 分段里的一小片（模板按 `.hl` / `.st` / `.flash` 决定渲染成什么） */
export interface HlSegItem {
  text: string;
  /** true = 落在某条高亮 / 规则命中上 */
  hl: boolean;
  /** 该片在本段内的起始偏移（渲染 `<span>` 时用来反查是哪条高亮） */
  at: number;
  /** 命中的手工高亮（规则命中恒 `null`：规则命中不可点动作栏） */
  h: { time: number } | null;
  /** 渲染样式（空样式按默认样式，见 `#256`） */
  st: HighlightStyleView | null;
  /** 本次跳转的命中处（`flashRange`） */
  flash: boolean;
}

/** 一段的渲染结果：`plain !== null` ⇒ 这段没有任何高亮，直接输出纯文本、不包 `<span>` */
export interface HlSegment {
  para: number;
  plain: string | null;
  items: HlSegItem[];
}

/** `#825` 一页里的一个渲染切片 */
export interface RenderChunk {
  key: string;
  /** true = 章标题块（不吃 `data-p`） */
  title: boolean;
  para: number;
  start: number;
  end: number;
  cont: boolean;
  plain: string | null;
  items: HlSegItem[] | null;
  /** 该片是这一段的最后一截 ⇒ 段末气泡 / 整宽条挂在它后面 */
  paraEnd: boolean;
}

export function useReaderHighlightRender(deps: ReaderHighlightRenderDeps) {
  const { r, flashRange, ruleMatches, ruleStyleById } = deps;

  /**
   * 本章正文的坐标布局（只在 `displayParagraphs` 变化时重算）。
   *
   * ★ 用 `displayParagraphs`（**显示层**，简繁转换后）而不是 `chapter.paragraphs`：
   * 上游是「先转换、再排版」⇒ `chapterPos` 落在转换后的文本上（见 `utils/chapter-text.ts` 顶部）。
   */
  const hlLayout = computed(() => buildChapterText(r.displayParagraphs ?? []));

  /**
   * 本章高亮的**实际生效区间**（整章坐标）：存下来的偏移先用 `bookText` 纠一次偏。
   *
   * 为什么要纠：切换简繁后偏移可能位移；导入的 Legado 数据换算后也可能差一两个字。
   * 不纠的话画面上就是「划线画在别的字上」，而数据其实没错 —— 最难查的一类问题。
   */
  const hlRanges = computed<Array<[number, number]>>(() => {
    const layout = hlLayout.value;
    return r.currentChapterHighlights.map((h) =>
      // `#726`：阅读模式切换会让整章文本整体变化 ⇒ 本地 ±256 窗口失效时，
      // 再按 `bookText` 的唯一命中兜底（多处命中不动，见 `anchorRange` 注释）
      // 导入的 Legado 高亮 chapterPos 含标题 ⇒ 先把 `layoutTitleLength` 减掉
      anchorRange(
        layout.text,
        highlightBodyPos(h.chapterPos, h.layoutTitleLength, layout.text.length),
        highlightBodyPos(h.chapterPosEnd, h.layoutTitleLength, layout.text.length),
        h.bookText,
      ),
    );
  });

  /**
   * 渲染用的分段：每段切成 `普通 / 高亮` 交替的片段。
   *
   * 走「分段渲染」而不是 `innerHTML` 拼接：**不引入 HTML 注入面**（正文来自站点，是不可信输入），
   * 也让「点哪一段删哪一条」有确定的 DOM 归属。
   *
   * ★ `plain !== null` 表示**这一段没有任何高亮** ⇒ 模板直接输出纯文本、**不包 `<span>`**。
   * 理由：段落是正文的主体（长章上千段），没有高亮时还逐段包一层 span 会凭空多出上千个节点，
   * 且会把「没有高亮功能时」的正文 DOM 结构改掉 —— 别的选择器/探针会跟着受影响。
   */
  const hlSegments = computed<HlSegment[]>(() =>
    (r.displayParagraphs ?? []).map((text, para) => {
      // 搜索命中处的临时标记与高亮走**同一套分段**（两套区间分别渲染会互相嵌套、重复文本）
      const local = localRangesForPara(hlLayout.value, hlRanges.value, para);
      // `#262` 规则命中并入同一套分段（否则两套区间互相嵌套、重复文本）
      const ruleLocal = localRangesForPara(
        hlLayout.value,
        ruleMatches().map((m) => m.range),
        para,
      );
      const flashLocal = flashRange.value
        ? localRangesForPara(hlLayout.value, [flashRange.value], para)[0]
        : undefined;
      const items: HlSegItem[] = segmentText(text, [...local, ...ruleLocal, ...(flashLocal ? [flashLocal] : [])]).map((s) => {
        // 该片段是否落在「本次跳转的命中处」里（用局部区间做一次重叠判定）
        const flash = !!s.hl && !!flashLocal && s.at < flashLocal[1] && s.at + s.text.length > flashLocal[0];
        if (!s.hl) return { ...s, h: null, st: null, flash };
        // 反查是哪条高亮（可能多条重叠，取最新的那条作为样式来源）
        const global = (hlLayout.value.starts[para] ?? 0) + s.at;
        const hits = r.currentChapterHighlights.filter((_, i) => {
          const [a, b] = hlRanges.value[i] ?? [0, 0];
          return global >= a && global < b;
        });
        const h = hits.length ? hits.reduce((x, y) => (y.time > x.time ? y : x)) : null;
        // ★ `#256`：空样式（`#146`~`#255` 落库的老数据写的都是 `''`）**按默认样式渲染**，
        //   否则老高亮会变成「什么都没有」（上游同样有 `visibleHighlightStyle()` 这一层）。
        if (h) return { ...s, h, st: visibleHighlightStyle(parseHighlightStyle(h.style)), flash };
        // `#262`：不是手工高亮 ⇒ 反查规则命中（规则段 `h` 恒 null ⇒ 不可点动作栏，
        // 管理在「高亮规则」对话框里 —— 与上游一致：规则命中不建 BookHighlight）
        const rm = ruleMatches().find((m) => global >= m.range[0] && global < m.range[1]);
        return { ...s, h: null, st: rm ? ruleStyleById().get(rm.ruleId) ?? null : null, flash };
      });
      const plain = items.length === 1 && !items[0]!.hl ? items[0]!.text : null;
      return { para, plain, items };
    }),
  );

  /**
   * 把一个 `PageChunk` 变成可直接渲染的切片。
   *
   * 与 `hlSegments` 的关系：切片是「段内字符区间」，渲染前把该段的分段按 `[start, end)` **裁一次**。
   * 高亮跨页时两边各自显示自己那一截（颜色连续、文字不重复）。
   */
  function buildChunkView(c: PageChunk): RenderChunk {
    if (c.para < 0) {
      return { key: 't', title: true, para: -1, start: 0, end: 0, cont: false, plain: null, items: null, paraEnd: true };
    }
    const seg = hlSegments.value[c.para];
    const len = hlLayout.value.lengths[c.para] ?? 0;
    const key = `${c.para}:${c.start}-${c.end}`;
    const paraEnd = c.end >= len;
    const base = { key, title: false, para: c.para, start: c.start, end: c.end, cont: c.cont, paraEnd };
    if (!seg) return { ...base, plain: '', items: null };
    if (seg.plain !== null) return { ...base, plain: seg.plain.slice(c.start, c.end), items: null };
    const items: HlSegItem[] = [];
    for (const it of seg.items) {
      const a = Math.max(it.at, c.start);
      const b = Math.min(it.at + it.text.length, c.end);
      if (b <= a) continue;
      items.push({ ...it, text: it.text.slice(a - it.at, b - it.at), at: a });
    }
    return { ...base, plain: null, items };
  }

  return { hlLayout, hlRanges, hlSegments, buildChunkView };
}
