import { computed, nextTick, ref } from 'vue';
import type { Ref } from 'vue';
import type { ContentUiMark } from '@yuedu/core/contract';
import type { useReaderStore } from '../stores/reader';
import { toast } from '../toast';

/**
 * 阅读浮层第 9 组「无限滚动」（`#833`）的状态机（本轮从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 三段都在这里：**触发判定**（`infOnScroll` + 纯函数 `infTriggerOf`）、**加载占位**
 * （`inf*Loading` / `inf*Err` / `inf*Edge` 与重试冷却）、**滚动位置恢复**
 * （向上插入后的 `scrollTop` 补偿、交接 `infAdopt` 的锚点落位）。
 *
 * ⚠️ 刻意**没搬**：
 *  · `<template>` 里的 `.rd-inf-*` 结构与文案（一字未动，只把状态交出去）；
 *  · 漫画三章拼接 `comic*`（`#841`，另一套重建节流），它只与本组共用「交接」语义；
 *  · 换章 watcher 里「交接造成的换章不清零滚动」的判断 —— 仍读本组 `infAdoptTarget`。
 *
 * 行为零差异：`INF_TOP_PX=200` / `INF_BOTTOM_SCREENS=1` / 重试冷却 20s / 先 `infMaybeAdopt`
 * 再判加载的顺序、以及所有 `scrollTop` 写点都与搬之前逐字相同。
 */
export interface ReaderInfiniteDeps {
  r: ReturnType<typeof useReaderStore>;
  pageBodyEl: Ref<HTMLElement | null>;
  /** 朗读进行中不交接（`useReadAloudStore().active`；该 store 在组件里声明得较晚，故用 getter） */
  audioActive: () => boolean;
  /** 下面五个形态判据在组件里声明得较晚（`isHtmlChapter` / `isMedia`），统一用 getter 迟取 */
  isPaged: () => boolean;
  isComic: () => boolean;
  isPdfChapter: () => boolean;
  isHtmlChapter: () => boolean;
  isMedia: () => boolean;
}

/** 触底**提前量**：约 1 屏（内部常量，不对用户暴露） */
export const INF_BOTTOM_SCREENS = 1;
/** 顶部**提前量**（px）：距章首 200px 内开始接上一章（`reader` 是 12px，这里留更大余量） */
export const INF_TOP_PX = 200;

export interface InfScrollProbe {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  hasPrev: boolean;
  hasNext: boolean;
  /** 「离开过顶部」的武装标记（用户先往下滚过，才允许向上接章） */
  armedUp: boolean;
}

/**
 * 无限滚动的**触发判定**（纯函数）。
 *
 * 与搬之前 `infOnScroll` 末尾两条 `if` 逐字等价：
 *  · 向上：没拼上一章、且已武装、且 `scrollTop <= INF_TOP_PX`；
 *  · 向下：没拼下一章、且距底 `<= 1 屏`。
 */
export function infTriggerOf(p: InfScrollProbe): { loadPrev: boolean; loadNext: boolean } {
  return {
    loadPrev: !p.hasPrev && p.armedUp && p.scrollTop <= INF_TOP_PX,
    loadNext: !p.hasNext && p.scrollHeight - p.scrollTop - p.clientHeight <= p.clientHeight * INF_BOTTOM_SCREENS,
  };
}

export function useReaderInfinite(deps: ReaderInfiniteDeps) {
  const { r, pageBodyEl, audioActive, isPaged, isComic, isPdfChapter, isHtmlChapter, isMedia } = deps;

/* ==================== `#833` 滚动模式「无限滚动」 ==================== */

/** 失败后的冷却（ms）：就地显示重试按钮，冷却期内滚动不再自动重试 */
const INF_RETRY_COOLDOWN = 20000;

/** 拼接用的相邻章（已净化、纯文本；HTML/媒体章不拼接，给「打开本章」入口） */
interface InfSection {
  idx: number;
  title: string;
  paragraphs: string[];
  subContent: string;
  /** 源按钮 / 本章说（`-1` = 章末条）：拼接段也要渲染，交接前后都不卸载（用户 2026-11-10） */
  uiMarks: ContentUiMark[];
}

/** 当前章**之前 / 之后**已拼上来的章节（各最多一章，交接后重新加载下一章） */
const infPrev = ref<InfSection | null>(null);
const infNext = ref<InfSection | null>(null);
const infPrevLoading = ref(false);
const infNextLoading = ref(false);
const infPrevErr = ref('');
const infNextErr = ref('');
/** 到全书首尾（没有可读的相邻章）——就地提示，不反复触发 */
const infPrevEdge = ref(false);
const infNextEdge = ref(false);
let infPrevRetryAt = 0;
let infNextRetryAt = 0;
/** 用户先离开顶部、再回到顶部才允许向上加载（`reader` 的 armed 机制） */
let infArmedUp = false;
/**
 * ★ `#835` **最近一次滚动方向**（1 下 / -1 上）。
 *
 * 交接只允许沿用户正在滚的方向发生：旧实现是 `if (下一章) {...} else if (上一章) {...}`，
 * 于是「向上交接后旧章变成下一章」时，上一章的判定被 `infNext` 永久挡住 ⇒
 * 用户继续往上滚、到上一章章首后**再也拼不出更早的章**（探针实测卡在 scrollTop=0）。
 * 反过来若两个分支都无条件判，短章在交界处会来回互相交接。
 * 用方向闸门：向下滚只判「接下一章」，向上滚只判「接上一章」。
 */
let infLastSt = 0;
let infScrollDir = 0;
/** 代次：换章 / 关开关 / 切视图 ⇒ 在途相邻章结果作废 */
let infGen = 0;
/** 交接中（把拼接章变成「当前章」），期间不再触发新一轮加载 */
const infAdopting = ref(false);
/**
 * 交接标记：`chapter` watcher 看到它时**不清零滚动位置**（换章是交接造成的，不是用户手动切章）。
 * 具体落点由 `infAdopt` 在**新正文渲染完之后**按段落锚点校正（见 `measureAnchor`），
 * 所以这里只留一个「正在交接」的身份，不再存偏移量。
 */
const infAdoptTarget = ref<{ idx: number } | null>(null);

/** 无限滚动只在「滚动视图 + 纯文本正文」下生效；分页 / 漫画 / 网页 / PDF / 媒体都不参与 */
const infiniteActive = computed(
  () => r.viewMode === 'scroll' && r.infiniteScroll && !!r.chapter
    && !isPaged() && !isComic() && !isPdfChapter() && !isHtmlChapter() && !isMedia(),
);

/** 相邻可读章（跳过卷标题行）；没有则 `null` */
function infNeighborIdx(dir: -1 | 1): number | null {
  const chs = r.detail?.chapters ?? [];
  let i = r.chapterIdx + dir;
  while (i >= 0 && i < chs.length && chs[i]?.isVolume) i += dir;
  return i >= 0 && i < chs.length ? i : null;
}

/** 清空拼接状态（换章 / 切视图 / 关开关 / 卸载） */
function infResetState(): void {
  infGen++;
  infPrev.value = null;
  infNext.value = null;
  infPrevLoading.value = false;
  infNextLoading.value = false;
  infPrevErr.value = '';
  infNextErr.value = '';
  infPrevEdge.value = false;
  infNextEdge.value = false;
  infPrevRetryAt = 0;
  infNextRetryAt = 0;
  infArmedUp = false;
  infLastSt = 0;
  infScrollDir = 0;
  infAdoptTarget.value = null;
  infAdopting.value = false;
}

/**
 * 加载一章相邻正文并拼到当前章前/后。
 *
 * 向上（dir = -1）插入会**前插**，必须先记录「保留的当前章」在视口里的 top，
 * 插入完成后按差值拨 `scrollTop`（等价上游 `pageOffset ± pageHeight` 的补偿）——
 * 否则内容会整体下移，看起来像「跳走」。
 */
async function infLoad(dir: -1 | 1): Promise<void> {
  if (!infiniteActive.value) return;
  const slot = dir === 1 ? infNext : infPrev;
  const loading = dir === 1 ? infNextLoading : infPrevLoading;
  const err = dir === 1 ? infNextErr : infPrevErr;
  const edge = dir === 1 ? infNextEdge : infPrevEdge;
  const retryAt = dir === 1 ? infNextRetryAt : infPrevRetryAt;
  if (slot.value || loading.value) return;
  if (edge.value) return;
  if (err.value && Date.now() < retryAt) return;
  const target = infNeighborIdx(dir);
  if (target === null) {
    edge.value = true;
    return;
  }
  const gen = infGen;
  const body = pageBodyEl.value;
  const cur = body?.querySelector<HTMLElement>('[data-inf-current]');
  const beforeTop = cur ? cur.getBoundingClientRect().top : 0;
  loading.value = true;
  err.value = '';
  try {
    const sec = await r.loadNeighborChapter(target);
    if (gen !== infGen || !infiniteActive.value) return;
    /**
     * ★ `#835` **插入与「加载占位条消失」必须在同一拍**：占位条在拼接段上方，
     * 若它晚一拍消失，前插后的布局会变两次（段落下移一次、占位条消失再上移一次），
     * 于是补偿要写两次 `scrollTop` —— 第二次发生在用户已开始滚动之后，看起来就是「回跳」。
     * 现在 `slot` 与 `loading` 同一个 tick 更新 ⇒ 只量一次、只补一次。
     */
    slot.value = sec;
    loading.value = false;
    await nextTick();
    if (gen !== infGen) return;
    if (dir === -1) {
      const body2 = pageBodyEl.value;
      const cur2 = body2?.querySelector<HTMLElement>('[data-inf-current]');
      if (body2 && cur2) {
        const delta = cur2.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) >= 1) body2.scrollTop += delta;
      }
    }
  } catch (e) {
    if (gen !== infGen) return;
    const code = (e as Error & { code?: string }).code;
    if (dir === 1) infNextRetryAt = Date.now() + INF_RETRY_COOLDOWN;
    else infPrevRetryAt = Date.now() + INF_RETRY_COOLDOWN;
    err.value = code === 'INF_NOT_TEXT'
      ? '该章不是纯文本正文（网页 / 媒体），无法拼接'
      : '加载失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    if (gen === infGen) loading.value = false;
  }
}

/** 就地重试（清冷却 + 清错误，再走同一加载路径） */
function infRetry(dir: -1 | 1): void {
  if (dir === 1) { infNextErr.value = ''; infNextRetryAt = 0; } else { infPrevErr.value = ''; infPrevRetryAt = 0; }
  void infLoad(dir);
}

/**
 * 把**已经拼上来**的相邻章交接成「当前章」（更新目录高亮 / 进度 / 页眉）。
 *
 * 为什么要交接而不是永久靠拼接：`chapter` 是阅读器唯一真相源（进度、朗读、高亮、目录全读它）。
 * 交接用 `scrollTop` 落点保持视觉位置；朗读进行中**不交接**（否则会打断当前句）。
 */
async function infAdopt(dir: -1 | 1): Promise<void> {
  if (infAdopting.value || infAdoptTarget.value) return;
  if (audioActive()) return; // 朗读中不切章
  const sec = dir === 1 ? infNext.value : infPrev.value;
  if (!sec) return;
  const ch = (r.detail?.chapters ?? [])[sec.idx];
  if (!ch) return;
  // 交接落点用**段落锚点**而非 section 顶部：拼接段把章标题放在 section 内，交接后标题
  // 回到 `.se-body` 的 h3 上，按 section 顶部对齐会差一个标题高度（实测 ~60px）。
  const measureAnchor = (idx: number): { offset: number; anchorIdx: number; anchorTopRel: number } => {
    const body = pageBodyEl.value;
    const secEl = body?.querySelector<HTMLElement>('[data-inf-idx="' + idx + '"]');
    if (!body || !secEl) return { offset: -1, anchorIdx: -1, anchorTopRel: 0 };
    const bodyRect = body.getBoundingClientRect();
    const secTop = secEl.getBoundingClientRect().top - bodyRect.top + body.scrollTop;
    const viewTop = bodyRect.top + 1;
    let anchorIdx = -1;
    let anchorTopRel = 0;
    for (const p of Array.from(secEl.querySelectorAll<HTMLElement>('p[data-inf-p]'))) {
      const pr = p.getBoundingClientRect();
      if (pr.bottom > viewTop) {
        anchorIdx = Number(p.dataset.infP ?? -1);
        anchorTopRel = pr.top - bodyRect.top;
        break;
      }
    }
    return { offset: Math.max(0, body.scrollTop - secTop), anchorIdx, anchorTopRel };
  };
  /**
   * ★ `#835` **锚点必须在换 DOM 之前量**（此刻这一章在 DOM 里只有「拼接段」这一份，
   * 量的就是用户真正看到的位置）。
   *
   * 旧实现把 `measureAnchor()` 放在 `openChapter` + `nextTick` 之后 —— 那一刻新章已经是
   * 「当前章」，而旧的拼接段还没撤 ⇒ **同一章在 DOM 里同时存在两份**，
   * `body.querySelector('[data-inf-idx="N"]')` 命中的是排在新章后面的那份副本，
   * `secTop` / `anchorIdx` 整体偏移了整整一章的高度。探针实测：当前章 16,700px 高时
   * `anchorIdx` 从 0 变成 ~57、`scrollTop` 被写到 44,565（章末附近），
   * 且随后两轮校正继续与用户滚动对抗 ⇒ 实机上就是「滚不动 / 跳回交界」。
   */
  const m = measureAnchor(sec.idx);
  // 交接也是一次「换章」：作废所有在途相邻章结果，并清掉首尾判定（新章要重新判定）
  infGen++;
  const gen = infGen;
  // 触发交接这一刻的 scrollTop：openChapter 是异步的，用户可能还在滚，
  // 换 DOM 前把这段「用户真实滚动增量」算进锚点目标里，避免补偿把用户刚滚的那几行拉回去。
  const stAtTrigger = pageBodyEl.value?.scrollTop ?? 0;
  /**
   * ★ 交接时**把旧章留在另一侧**（旧章正文已经在内存里，不用再拉一次）：
   *  · 向上交接（dir=-1）⇒ 旧章变成新的「下一章」，用户刚读到的那段下面仍有正文托底；
   *  · 向下交接（dir=1）⇒ 旧章变成新的「上一章」，往回滚不用重新加载。
   */
  const oldSec: InfSection | null = r.chapter
    ? {
      idx: r.chapterIdx,
      title: r.displayTitle ?? r.chapter.title ?? '',
      paragraphs: [...r.displayParagraphs],
      subContent: r.chapter.subContent ?? '',
      // 「本章说」跟着旧章一起留在拼接段里：交接后它仍在 DOM 上，不会消失再出现
      uiMarks: r.chapter.uiMarks ?? [],
    }
    : null;
  // 向下交接后用户是往下读的，先撤掉「向上已武装」，避免立刻把刚离开的章又拼回头上；
  // 向上交接保留武装（用户接下来很可能继续往上读）。
  if (dir === 1) infArmedUp = false;
  infAdopting.value = true;
  infAdoptTarget.value = { idx: sec.idx };
  let slotsCleared = false;
  const clearSlots = (): void => {
    if (slotsCleared) return;
    slotsCleared = true;
    infPrev.value = null;
    infNext.value = null;
    infPrevErr.value = '';
    infNextErr.value = '';
    infPrevLoading.value = false;
    infNextLoading.value = false;
    infPrevEdge.value = false;
    infNextEdge.value = false;
    infPrevRetryAt = 0;
    infNextRetryAt = 0;
  };
  try {
    await r.openChapter(ch, { cache: 'read' });
    if (gen !== infGen) { clearSlots(); return; }
    await nextTick();
    if (gen !== infGen) { clearSlots(); return; }
    if (r.chapterIdx !== sec.idx) {
      // 开章失败：清掉落点并如实提示（不留「滚到底什么都不发生」的死角）
      clearSlots();
      infAdoptTarget.value = null;
      toast('相邻章加载失败，请重试', 'warn');
      return;
    }
    // 用户在「等 openChapter」这段时间里自己滚了多少（此刻 DOM 还是拼接布局，scrollTop 有效）
    const userDelta = (pageBodyEl.value?.scrollTop ?? stAtTrigger) - stAtTrigger;
    /**
     * ★ **「换当前章」与「撤拼接段 + 旧章补到另一侧」放在同一拍**（两次 `nextTick`
     * 都在同一个微任务链里，中间不 paint）：
     *  换章前：旧章(当前) + 新章(拼接段)；
     *  换章后：新章(当前) + 旧章(拼接段)。
     * 两个时刻**总高度不变** ⇒ `scrollTop` 不会被 `maxScroll` 夹住，也不会有
     * 「同一章两份」在屏幕上被画出来（旧实现在这里留了最多 800ms 的转换等待窗口，
     * 用户截图里的错乱就是那段时间两份副本 + 标题位置错乱）。
     */
    clearSlots();
    if (oldSec && oldSec.idx !== sec.idx) {
      if (dir === -1) infNext.value = oldSec;
      else infPrev.value = oldSec;
    }
    await nextTick();
    if (gen !== infGen) return;
    const b2 = pageBodyEl.value;
    if (!b2 || m.anchorIdx < 0) return;
    const pEl = b2.querySelector<HTMLElement>(`.rd-content[data-inf-current] p[data-p="${m.anchorIdx}"]`);
    if (!pEl) return;
    /**
     * ★ 补偿**只写一次**，且在**同一个微任务链里**（清完拼接段 → 立刻落位，中间不 paint）：
     *  · 不再等简繁转换：转换只改字形不改段数，等待窗口反而让错误位置被画出来；
     *  · 不再做 rAF 跟帧校正：在 rAF 里反复写 `scrollTop` 会跟用户滚动对抗，
     *    正是实机「滚上去又跳回来」的来源（`#224` M2 同型）。
     * 目标位置 = 交接前视口顶部那一段，减去交接等待期间用户自己滚过的距离。
     */
    const dy = (pEl.getBoundingClientRect().top - b2.getBoundingClientRect().top) - (m.anchorTopRel - userDelta);
    if (Math.abs(dy) >= 2) b2.scrollTop += dy;
  } finally {
    infAdopting.value = false;
    infAdoptTarget.value = null;
    // 交接完成后再判一次边界：新章可能很短（一屏内）⇒ 接着预取它的邻章
    if (gen === infGen && infiniteActive.value) void nextTick(infOnScroll);
  }
}

/** 用「下一章占多数 / 上一章占多数」判断是否该交接；只做视口几何，不做测量 */
function infMaybeAdopt(): void {
  if (!infiniteActive.value || infAdopting.value || infAdoptTarget.value) return;
  if (audioActive()) return;
  const body = pageBodyEl.value;
  if (!body) return;
  const rect = body.getBoundingClientRect();
  const band = Math.min(120, rect.height * 0.25);
  // 只看用户正在滚的那一侧（见 `infScrollDir` 的说明：防止短章在交界处来回互拉）
  if (infScrollDir >= 0 && infNext.value) {
    const el = body.querySelector<HTMLElement>('[data-inf-idx="' + infNext.value.idx + '"]');
    // 下一章已经占到视口顶部 1/4 ⇒ 用户确实读进来了，交接
    if (el && el.getBoundingClientRect().top <= rect.top + band) { void infAdopt(1); return; }
  }
  if (infScrollDir <= 0 && infPrev.value) {
    const el = body.querySelector<HTMLElement>('[data-inf-idx="' + infPrev.value.idx + '"]');
    // 上一章已经占到视口 40% 以上 ⇒ 交接（不要求 scrollTop 归零，短章也能正确触发）
    if (el && el.getBoundingClientRect().bottom >= rect.top + rect.height * 0.4) void infAdopt(-1);
  }
}

/** 滚动回调里的无限滚动判定（只在滚动模式、且没有在途交接时跑） */
function infOnScroll(): void {
  if (!infiniteActive.value || infAdopting.value || infAdoptTarget.value) return;
  const body = pageBodyEl.value;
  if (!body) return;
  const st = body.scrollTop;
  const d = st - infLastSt;
  if (d > 1) infScrollDir = 1;
  else if (d < -1) infScrollDir = -1;
  infLastSt = st;
  if (st > INF_TOP_PX) infArmedUp = true;
  infMaybeAdopt();
  // 判定口径抽成纯函数（`infTriggerOf`），基线见 tests/reader-infinite-trigger.test.ts
  const trigger = infTriggerOf({
    scrollTop: st,
    scrollHeight: body.scrollHeight,
    clientHeight: body.clientHeight,
    hasPrev: !!infPrev.value,
    hasNext: !!infNext.value,
    armedUp: infArmedUp,
  });
  if (trigger.loadPrev) void infLoad(-1);
  if (trigger.loadNext) void infLoad(1);
}

  return {
    infiniteActive,
    infPrev,
    infNext,
    infPrevLoading,
    infNextLoading,
    infPrevErr,
    infNextErr,
    infPrevEdge,
    infNextEdge,
    infAdoptTarget,
    infResetState,
    infLoad,
    infRetry,
    infAdopt,
    infMaybeAdopt,
    infOnScroll,
  };
}
