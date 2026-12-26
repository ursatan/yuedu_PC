import { onBeforeUnmount, ref } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { toast } from '../toast';
import type { AutoPageSeconds } from '../utils/auto-page';

/* ════════════════════════════════════════════════════════════════════════
 * B8 **自动翻页**（分页模式），从 `ReaderOverlay.vue` 原样搬出（批 R11）。
 *
 * ## 上游口径（`F:\legado`，GPL-3.0：只参考机制，独立实现）
 * · `AutoPager.kt:155-165`：定时到点就 `fillPage(NEXT)`；返回 `false` ⇒ `stop()`（**读到底自动停**）。
 * · `TextPageFactory.kt:46-64`：`moveToNext` 在章末走 `ReadBook.moveToNextChapter` ⇒
 *   **自动续下一章**，不是停在章末。
 * · `ReadBookActivity.kt:2063-2073`：开自动翻页**先 `ReadAloud.stop(this)`** ⇒ 与朗读互斥；
 *   同时 `screenTimeOut = -1L`（顺带屏幕常亮）。
 * · `ReadBookActivity.kt:745`：Activity `onPause` ⇒ `autoPageStop()`（离开前台即停）。
 *
 * ## 本仓实现（有意偏离）
 * · 只在**分页模式**（`pagedActive`）生效：滚动模式已有「自动滚动」（匀速下滑），
 *   不必再做一份「定时滚动」；漫画/PDF/HTML 也不参与分页 ⇒ 一并不可用。
 * · 档位 4/8/12/20/30 秒（用户拍板）；上游是 1~60 秒滑块。
 * · 章末续下一章、**最后一章末页自动停**（并给出提示，上游是静默停）。
 * · 计时期间**不并进 15s 心跳**（`statsCountable` 里排除）——用户 2026-12-17 拍板改为
 *   「一次连续自动翻页会话 **> 30s 整段计入**、≤ 30s 记 0」，由 `ReaderOverlay` 的
 *   `autoStatsRunning` + `utils/read-stats-auto.ts` 单独结算。
 * · 屏幕常亮是**独立开关**（默认关），不随自动翻页强制打开（上游会强制常亮，这里有意偏离：
 *   用户明确要求常亮默认关，且不应该被别的开关偷偷打开）。
 *
 * ## 为什么依赖这样注入
 * · `al` / `alOpen` / `autoScrollOn` / `stopAutoScroll` 都按**同名**注入 ⇒ `toggleAutoPage`
 *   里「与朗读**强制互斥**（连暂停态也停）」与「自动滚动兜底 stop」两段逻辑一字未改；
 * · `paged` 只传两个 `Ref`（`measuring` / `ready`）⇒ `tickAutoPage` 的判定顺序与阈值不变；
 * · `autoPageInterval` 仍是 `utils/auto-page.ts` 的那一个 ref（档位持久化在那边）。
 *
 * 行为零差异：档位、计时、章末续章、全书末尾停止与提示文案、与朗读/自动滚动的互斥、
 * 以及「卸载即清计时器」的时机都与搬之前逐字相同。
 * ════════════════════════════════════════════════════════════════════════ */

/** `r` 里本块真正读到的字段（只读，不写） */
export interface ReaderAutoPageBook {
  detail?: { chapters?: readonly unknown[] } | null;
  chapter: unknown;
  chapterIdx: number;
}

/** 分页测量的两个闸门（组件里 `usePagedChapter()` 的 `measuring` / `ready`） */
export interface ReaderAutoPagePaged {
  measuring: Ref<boolean>;
  ready: Ref<boolean>;
}

export interface ReaderAutoPageDeps {
  /** 书源状态（读章节列表长度 / 当前章节） */
  r: ReaderAutoPageBook;
  /** 分页几何是否真正生效（组件内 `pagedActive`，不含 `isPaged` 偏好） */
  pagedActive: ComputedRef<boolean>;
  /** `r.viewMode === 'paged'`（只用于区分两种「不可用」文案） */
  isPaged: ComputedRef<boolean>;
  /** 页表测量闸门（测量中 ⇒ 顺延一档） */
  paged: ReaderAutoPagePaged;
  /** 当前页（1 起） */
  curPage: Ref<number>;
  /** 总页数 */
  pageCount: ComputedRef<number>;
  /** 翻一页（返回是否真的翻了） */
  turnPage: (dir: -1 | 1) => boolean;
  /** 章末续下一章（到全书末尾时函数内部给提示） */
  nextChapterPastEnd: (fromDrag?: boolean) => Promise<void>;
  /** 档位（秒），持久化在 `utils/auto-page.ts` */
  autoPageInterval: Ref<AutoPageSeconds>;
  /** 朗读 store（只读 `active` + 调 `stop`） */
  readAloud: { active: boolean; stop: () => void };
  /** 朗读浮条是否展开（开自动翻页时连同浮条一起收起） */
  readAloudOpen: Ref<boolean>;
  /** 自动滚动开关（兜底互斥） */
  autoScrollOn: Ref<boolean>;
  /** 停自动滚动 */
  stopAutoScroll: () => void;
}

export function useReaderAutoPage(deps: ReaderAutoPageDeps) {
  const {
    r, pagedActive, isPaged, paged, curPage, pageCount, turnPage, nextChapterPastEnd,
    autoPageInterval, readAloud: al, readAloudOpen: alOpen, autoScrollOn, stopAutoScroll,
  } = deps;

const autoPageOn = ref(false);
let autoPageTimer = 0;

function clearAutoPageTimer(): void {
  if (autoPageTimer) { window.clearTimeout(autoPageTimer); autoPageTimer = 0; }
}

function stopAutoPage(notice = ''): void {
  clearAutoPageTimer();
  if (!autoPageOn.value) return;
  autoPageOn.value = false;
  if (notice) toast(notice, 'info');
}

function scheduleAutoPage(): void {
  clearAutoPageTimer();
  if (!autoPageOn.value) return;
  autoPageTimer = window.setTimeout(tickAutoPage, autoPageInterval.value * 1000);
}

/**
 * 到点翻一页。
 * · 本章末页 ⇒ 接下一章（对齐上游 `moveToNext`）；已经是全书最后一章 ⇒ 停。
 * · 页表重建中 ⇒ **顺延一档**，不叠加一次翻页（防止连翻丢页）。
 * · 标签页隐藏 ⇒ 停（对齐上游 `onPause → autoPageStop`）。
 */
function tickAutoPage(): void {
  autoPageTimer = 0;
  if (!autoPageOn.value) return;
  if (!pagedActive.value) { stopAutoPage(); return; }
  if (typeof document !== 'undefined' && document.hidden) { stopAutoPage(); return; }
  if (paged.measuring.value || !paged.ready.value) {
    scheduleAutoPage();
    return;
  }
  if (curPage.value >= pageCount.value) {
    const lastIdx = (r.detail?.chapters?.length ?? 0) - 1;
    if (!r.chapter || r.chapterIdx >= lastIdx) {
      stopAutoPage('已到全书末尾，自动翻页停止');
      return;
    }
    void nextChapterPastEnd();
    scheduleAutoPage();
    return;
  }
  turnPage(1);
  scheduleAutoPage();
}

function toggleAutoPage(): void {
  if (autoPageOn.value) { stopAutoPage(); return; }
  if (!pagedActive.value) {
    toast(isPaged.value ? '当前章节不支持分页（漫画/PDF/HTML），自动翻页不可用' : '自动翻页只在分页模式下可用', 'warn');
    return;
  }
  // ★ 与朗读**强制互斥**（对齐上游 `autoPage(): ReadAloud.stop()`）：
  //   连暂停态也一并停 —— 「暂停」仍占着句子表与浮条，开自动翻页时不该两套状态并行。
  if (al.active) { al.stop(); alOpen.value = false; }
  // 自动滚动不可能与自动翻页同时开（模式互斥），这里再兜一次，防止切模式瞬间的残留
  if (autoScrollOn.value) stopAutoScroll();
  autoPageOn.value = true;
  scheduleAutoPage();
}

onBeforeUnmount(() => { clearAutoPageTimer(); });

  return { autoPageOn, stopAutoPage, toggleAutoPage };
}
