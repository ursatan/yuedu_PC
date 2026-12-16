import { onBeforeUnmount, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import { toast } from '../toast';
import { autoScrollSpeed, setAutoScrollSpeed } from '../utils/auto-scroll';

/**
 * `#808` `D9` **自动滚动阅读**（仅滚动模式）的状态机，从 `ReaderOverlay.vue` 原样搬出。
 *
 * 口径（用户 2026-11-06 拍板）：
 * · 用 `requestAnimationFrame` 每帧 `scrollBy(0, speed)`；速度按「px/帧 @60fps」记录，
 *   实际按帧间隔换算 ⇒ 高刷屏不会滚得更快（验收要求「匀速」）；
 * · 用户滚轮 / 触摸 / 点击 / 按键 ⇒ **立即停**；切到分页模式 ⇒ 自动停；朗读开始 ⇒ 自动停；
 * · 到本章末尾 ⇒ 停（本轮不做「滚到底自动续章」，也不做分页定时翻页）。
 *
 * ★ `#814`：速度档位已抽到 `utils/auto-scroll.ts`，**阅读页与设置页共用同一个 ref**
 *   （旧版只写 localStorage ⇒ 设置页改完，开着的阅读页要重开才生效）。
 *   开关（`autoScrollOn`）仍是会话态 —— 它只在阅读时才有意义，不该在设置页「预置为开」。
 *
 * ⚠️ 刻意**没搬**的：
 * · `stopAutoPage`（B8 自动翻页，分页模式那一套）—— 由参数注入，两个 watch 里的「互斥停」
 *   仍是原来那个调用点、原来是那个顺序；
 * · `<template>` 里 `data-style-autoscroll` 的开关/滑块结构、标题与提示文案，一字未动；
 * · 组件里那些**读**这个开关的地方（`statsCountable` / `p1Mode` / 键盘 `onKey` / 换章 watch）——
 *   它们只解构本 composable 的返回值，判据未改。
 */
export interface ReaderAutoScrollDeps {
  /** 滚动容器 `.se-body`（`scrollBy` 的唯一操作对象） */
  pageBodyEl: Ref<HTMLElement | null>;
  /** 分页态（组件里 `isPaged = r.viewMode === 'paged'`） */
  isPaged: ComputedRef<boolean>;
  /** 朗读是否正在播（`useReadAloudStore().isPlaying`：朗读一开始就停） */
  isPlaying: () => boolean;
  /** B8 自动翻页的停止器（与自动滚动互斥：各自只在自己的模式里生效） */
  stopAutoPage: () => void;
}

export function useReaderAutoScroll(deps: ReaderAutoScrollDeps) {
  const { pageBodyEl, isPaged, isPlaying, stopAutoPage } = deps;

/* ---------------- `#808` `D9` 自动滚动阅读 ---------------- */

const autoScrollOn = ref(false);
let autoScrollRaf = 0;
let autoScrollLastTs = 0;
function onAutoScrollSpeedInput(e: Event): void {
  setAutoScrollSpeed(Number((e.target as HTMLInputElement).value));
}
function stopAutoScroll(): void {
  if (autoScrollRaf) { cancelAnimationFrame(autoScrollRaf); autoScrollRaf = 0; }
  autoScrollLastTs = 0;
  autoScrollOn.value = false;
}
/** 滚轮 / 触摸 / 按键都会走到这里（任何「手动操作」的意图都立即停） */
function onAutoScrollUserInput(): void {
  if (autoScrollOn.value) stopAutoScroll();
}
function tickAutoScroll(ts: number): void {
  autoScrollRaf = 0;
  if (!autoScrollOn.value) return;
  const el = pageBodyEl.value;
  if (!el || isPaged.value) { stopAutoScroll(); return; }
  // 到底（或本章不足一屏）：不再滚（本轮不做自动续章）
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) {
    stopAutoScroll();
    toast('已到本章末尾，自动滚动停止', 'info');
    return;
  }
  if (!autoScrollLastTs) autoScrollLastTs = ts;
  const dt = Math.min(50, ts - autoScrollLastTs); // 标签页切回时别一次滚一大段
  autoScrollLastTs = ts;
  el.scrollBy(0, autoScrollSpeed.value * (dt / (1000 / 60)));
  autoScrollRaf = requestAnimationFrame(tickAutoScroll);
}
function toggleAutoScroll(): void {
  if (autoScrollOn.value) { stopAutoScroll(); return; }
  if (isPaged.value) { toast('分页模式不支持自动滚动，请先切到滚动模式', 'warn'); return; }
  if (isPlaying()) { toast('朗读进行中，先停止朗读再开自动滚动', 'warn'); return; }
  if (!pageBodyEl.value) { toast('正文还没准备好', 'warn'); return; }
  autoScrollOn.value = true;
  autoScrollLastTs = 0;
  autoScrollRaf = requestAnimationFrame(tickAutoScroll);
}
// 切到分页 / 离开正文 ⇒ 自动停（用户「切分页自动停」的验收点）
// ★ B8：切到滚动 ⇒ 自动翻页也停（两种「自动往下看」各自只在自己的模式里生效）
watch(isPaged, (paged) => {
  if (paged) stopAutoScroll();
  else stopAutoPage();
});
/**
 * `#814` 朗读一开始就停。
 * 旧版只在「开自动滚动」时检查 `al.isPlaying`（拒启）—— 反过来的顺序（先开滚动、再点朗读）
 * 不会停，而「朗读中」是用户列的必停入口之一。
 */
watch(() => isPlaying(), (playing) => {
  if (!playing) return;
  stopAutoScroll();
  stopAutoPage(); // B8：开朗读 ⇒ 自动翻页停（对齐上游「互斥」）
});
onBeforeUnmount(stopAutoScroll);

  return {
    autoScrollOn,
    onAutoScrollSpeedInput,
    stopAutoScroll,
    onAutoScrollUserInput,
    toggleAutoScroll,
  };
}
