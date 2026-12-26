import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import {
  readTipDefaultTemplate,
  renderReaderInfoTemplate,
  type ReaderInfoValues,
} from '@yuedu/core/contract';
import type { useReaderStore } from '../stores/reader';

/**
 * 阅读浮层 `#221` **页眉 / 页脚**的信息位（批6：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是「三段信息位渲染 + 两条栏的显隐判据」这一段：
 *  · `tipClock` / `tipBattery`（`{时间}` 30s 走一格、`{电量}` 拿不到就空）；
 *  · `chapterTextLength`（`{正文字数}`，**本章**、去空白、含标点；非文本类给空串）；
 *  · `readerInfoValues` / `tipText`（模板解析：非空自定义模板优先，否则该信息位的默认模板）；
 *  · `headerTip` / `footerTip`（左/中/右三段文本）与 `headerVisible` / `footerVisible`。
 *
 * ⚠️ 刻意**没搬**（留在组件里）：
 *  · `scrolledDown`（「向下滚过 40px」）—— 属阅读进度块（`useReaderProgress`），本组只读它；
 *  · `totalPctText`（`{阅读进度}` 的文本）—— 同上，由进度块算出后注入；
 *  · 模板（`ReaderTipBar` 的 class / 结构）与 `r.readStyle` 的读写。
 *
 * 行为一字未改：30s 时钟的节拍、电池 API 的探测与回落、三段模板的取值顺序、
 * `headerMode` 三态（2 隐藏 / 1 常显 / 0 自动，分页时恒常显）、`footerMode` 两态都与搬之前逐字相同。
 * 定时器的注册/清理随本组一起搬：`onMounted` 起表、`onBeforeUnmount` 停表（与 `useReaderToolbar`
 * 的 `onBeforeUnmount(clearHeadHideTimer)` 同一手法）。
 */
export interface ReaderTipBarDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 分页几何是否真正生效（组件内 `pagedActive`）：分页下页眉**常显**，见 `headerVisible` 的注释 */
  pagedActive: ComputedRef<boolean>;
  /** 正文格是否已经向下滚过 40px（`headerMode = 0` 的自动隐藏判据） */
  scrolledDown: Ref<boolean>;
  /** 总进度的**显示文本**（`{阅读进度}` 信息位；位数自适应口径见 `useReaderProgress`） */
  totalPctText: ComputedRef<string>;
}

export function useReaderTipBar(deps: ReaderTipBarDeps) {
  const { r, pagedActive, scrolledDown, totalPctText } = deps;

  /** `{时间}`：页眉常显时间，不能只在打开时算一次 ⇒ 30s 走一格 */
  const tipClock = ref(new Date());
  let tipClockTimer = 0;

  /**
   * `{电量}`：Web 只有部分浏览器实现了 `navigator.getBattery()`。
   * ★ 拿不到就是 `null`（渲染成空串）—— 编一个「0%」比留空更糟。
   */
  const tipBattery = ref<number | null>(null);


  /**
   * `{正文字数}`（**本仓扩展**，上游没有这个占位符/信息位）：**本章**正文字数。
   *
   * ## 口径（用户 2026-10-04 拍板：「本章正文字数」）
   *  = 去掉所有空白字符后的长度（**含标点**）—— 与常见「字数统计」一致。
   *  · **只算正文段落**，不含章节标题（否则同一章会因为标题长短而飘）；
   *  · 用 `displayParagraphs`（显示层，与正文渲染、高亮坐标**同一份**，见 `hlLayout` 的注释）
   *    ⇒ 开了简繁转换后数字跟着变，与用户眼睛看到的一致。
   *  · `\s` 本身已包含全角空格 U+3000（中文缩进常用）⇒ 不用额外补字符类。
   *
   * ⚠️ 媒体类章节（视频 / m3u8 / 文件）的 `paragraphs` **本来就是空的**（正文在 `media` 里）
   *   ⇒ 显示「0」是**对的**，不是算错。见 `stores/reader.ts` 里 `detailErr` 那段注释。
   *
   * ★ 类型门控（用户 2026-10-06 反馈，`#301`）：**只有文本类（book / article）才显示字数**；
   *   音频 / 图片（漫画）/ 文件 / 视频四类返回**空串**（占位符渲染成空，而不是误导性的「0」）。
   *   判据用 `r.detail?.kind`（契约 `UnifiedItem['kind']`：book / video / article / audio / image / file）
   *   —— 与本文件既有的 `isComic` / `isAudio` 同一数据源，不引入第二份类型真相。
   */
  const chapterTextLength = computed(() => {
    const k = r.detail?.kind;
    if (k === 'video' || k === 'audio' || k === 'image' || k === 'file') return '';
    let n = 0;
    for (const p of r.displayParagraphs ?? []) n += p.replace(/\s+/gu, '').length;
    return String(n);
  });

  const readerInfoValues = computed<ReaderInfoValues>(() => {
    const d = tipClock.value;
    return {
      bookName: r.detail?.title ?? '',
      chapterTitle: r.displayTitle ?? '',
      time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      battery: tipBattery.value,
      // ⚠️ 滚动模式**没有「页」**这个概念 ⇒ 页码留空；`#222` 起分了页才填。
      //    默认值因此不用 `pageAndTotal`（那会渲染成「/  12%」），见契约里 `tipFooterRightTemplate` 的注释。
      page: '',
      totalPages: '',
      readProgress: totalPctText.value,
      chapter: String(r.chapterIdx + 1),
      totalChapters: String(r.detail?.chapters?.length ?? 0),
      textLength: chapterTextLength.value,
    };
  });

  /** 渲染一段信息位：`非空自定义模板` 优先，否则用该信息位的默认模板（上游 `ReadTipConfig.effectiveTemplate`）
   *
   * ⚠️ 面板里「留空 = 用上面选的内容的默认模板」—— 输入框清空后存的是**空串**（不是 null），
   *  `??` 会把空串当成「有模板」⇒ 该信息位永远渲染成空白，切换「内容」选项也看不到变化。
   *  这里按**去空白后是否为空**判定，空串/纯空格一律回落到默认模板。 */
  function tipText(tip: number, tpl: string | null): string {
    const text = tpl && tpl.trim() ? tpl : readTipDefaultTemplate(tip);
    if (!text) return '';
    return renderReaderInfoTemplate(text, readerInfoValues.value);
  }

  const headerTip = computed(() => ({
    left: tipText(r.readStyle.tipHeaderLeft, r.readStyle.tipHeaderLeftTemplate),
    middle: tipText(r.readStyle.tipHeaderMiddle, r.readStyle.tipHeaderMiddleTemplate),
    right: tipText(r.readStyle.tipHeaderRight, r.readStyle.tipHeaderRightTemplate),
  }));
  const footerTip = computed(() => ({
    left: tipText(r.readStyle.tipFooterLeft, r.readStyle.tipFooterLeftTemplate),
    middle: tipText(r.readStyle.tipFooterMiddle, r.readStyle.tipFooterMiddleTemplate),
    right: tipText(r.readStyle.tipFooterRight, r.readStyle.tipFooterRightTemplate),
  }));

  /** 页眉可见性：`2` 隐藏 / `1` 始终显示 / `0` 自动（向下滚动阅读时收起） */
  const headerVisible = computed(() => {
    if (!r.chapter) return false;
    const m = r.readStyle.headerMode;
    if (m === 2) return false;
    if (m === 1) return true;
    /**
     * ★★ `#811`/`#825` **分页模式下页眉常显**（`0` 档不自动隐藏）。
     *
     * 「自动隐藏」是**滚动语义**（向下滚过 40px 收起，见 `onPageScroll`）。分页模式没有纵向滚动，
     * `scrolledDown` 只是「翻到第 2 页」的副作用（`gotoPage` 写着 `n > 1`）。
     * 若在分页里按它收页眉，`.rd-tip-off` 从占位变 `display:none` ⇒ `.se-body` 可用高突变
     * ⇒ 触发一轮重建并改页高（`#811` 实测：按 → 后页码变 2/11 但视觉停在第 1 页，
     * 用户看到的就是「翻页失效」）。⇒ 页眉高度稳定 = 页高稳定，翻页才可靠。
     */
    if (pagedActive.value) return true;
    return !scrolledDown.value;
  });
  /** 页脚可见性：`0` 显示 / `1` 隐藏（上游 `getFooterModes`） */
  const footerVisible = computed(() => !!r.chapter && r.readStyle.footerMode !== 1);

  onMounted(() => {
    tipClockTimer = window.setInterval(() => {
      tipClock.value = new Date();
    }, 30_000);
    void (async () => {
      try {
        const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
        if (typeof nav.getBattery !== 'function') return;
        const b = await nav.getBattery();
        tipBattery.value = Math.round((b.level ?? 0) * 100);
      } catch {
        tipBattery.value = null;
      }
    })();
  });
  onBeforeUnmount(() => {
    if (tipClockTimer) window.clearInterval(tipClockTimer);
  });

  return {
    tipClock,
    tipBattery,
    chapterTextLength,
    readerInfoValues,
    tipText,
    headerTip,
    footerTip,
    headerVisible,
    footerVisible,
  };
}
