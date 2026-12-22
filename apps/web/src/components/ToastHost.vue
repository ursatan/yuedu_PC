<script setup lang="ts">
/**
 * 全局 Toast 宿主（挂在 App.vue 根部）。
 * 样式贴齐应用主题变量，右上角堆叠，点击即关。
 *
 * R57（B9）两处补：
 *  · **悬停暂停** —— 鼠标进入某条时停表、移开续上（要读带「详情」的播报时不会被倒计时抢走）；
 *  · **折叠不静默** —— 超出同屏 6 条时显示「+N 条更早」（原来是直接丢掉最早的几条，
 *    用户完全不知道有反馈被吞）。
 */
import { useRouter } from 'vue-router';
import { useToasts } from '../toast';

const { items, dropped, dismiss, pauseToast, resumeToast, clearDropped } = useToasts();
const router = useRouter();

/**
 * `#552` toast 上的「详情」一跳（巡检播报 → 源管理筛选）。
 *
 * ⚠️ 只有带 `action` 的 toast 才有按钮；点按钮**不触发**整条的 dismiss 行为
 * （卡片的 `@click="dismiss"` 是「点空白处关闭」，按钮要 `@click.stop`）。
 */
function go(t: { id: number; action?: { to: string | Record<string, unknown> } }): void {
  if (!t.action) return;
  void router.push(t.action.to as never);
  dismiss(t.id);
}
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <!-- R57：被折叠的更早条目（点击即「我知道了」，把计数清掉） -->
    <button v-if="dropped > 0" class="toast-more" @click="clearDropped">+{{ dropped }} 条更早</button>
    <div
      v-for="t in items"
      :key="t.id"
      class="toast"
      :class="t.level"
      :title="t.text"
      @click="dismiss(t.id)"
      @mouseenter="pauseToast(t.id)"
      @mouseleave="resumeToast(t.id)"
    >
      <span class="txt">{{ t.text }}</span>
      <!-- `#552`：巡检播报的「详情」（没有 action 的 toast 不显示这个按钮） -->
      <button v-if="t.action" class="act" @click.stop="go(t)">{{ t.action.label }}</button>
      <button class="x" @click.stop="dismiss(t.id)">✕</button>
    </div>
  </div>
</template>

<style scoped>
.toast-host {
  /**
   * `#413`：toast 要**盖在阅读浮层（z-index:1000）之上** —— 否则「源已导入 / 已切换」这类反馈
   * 在阅读页里点了也看不见（用户实测：从阅读页唤起导入，结果反馈全被阅读页盖住）。
   * `--overlay-safe-top` 见 `styles/theme.css`：桌面外壳有 WCO 窗口按钮时整体下移到 44px，
   * 浏览器（无窗口按钮）保持 14px。
   */
  position: fixed; top: var(--overlay-safe-top, 14px); right: var(--overlay-safe-right, 14px); z-index: 1500;
  display: flex; flex-direction: column; gap: 8px;
  max-width: min(420px, 82vw); pointer-events: none;
}
.toast {
  pointer-events: auto; cursor: pointer;
  display: flex; align-items: flex-start; gap: 8px;
  padding: 9px 11px; border-radius: 9px;
  background: var(--bg-1, #1b1d24); color: var(--fg-primary);
  border: 1px solid var(--border, #333);
  box-shadow: var(--shadow, 0 6px 22px rgba(0, 0, 0, 0.35));
  font-size: 12.5px; line-height: 1.6;
  animation: toast-in 0.16s ease-out;
}
.toast .txt { flex: 1; min-width: 0; word-break: break-word; white-space: pre-wrap; }
.toast .x {
  flex: 0 0 auto; background: transparent; border: none; cursor: pointer;
  color: var(--muted, #8b90a0); font-size: 11px; padding: 0 2px;
}
/* `#552`「详情」：跟着 level 走色（warn=橙 / ok=绿），让用户一眼看出这是可点的 */
.toast .act {
  flex: 0 0 auto; cursor: pointer; font-size: 11px; padding: 1px 7px;
  border-radius: 6px; background: transparent; color: var(--acc, #58a6ff);
  border: 1px solid var(--border, #333); font-family: var(--font);
}
.toast.warn .act { color: var(--orange, #d29922); border-color: var(--orange, #d29922); }
.toast.ok .act { color: var(--green, #3fb950); border-color: var(--green, #3fb950); }
.toast .act:hover { background: var(--bg-2, #22252e); }
.toast.ok { border-color: var(--green, #3fb950); }
.toast.warn { border-color: var(--orange, #d29922); }
.toast.error { border-color: var(--red, #f85149); }
/**
 * R57：折叠计数条。**必须匹配 `.toast` 的形态**（同一列、同一宽度起点），
 * 但用虚线/弱色区分「这不是一条新消息」；点击即清掉计数。
 */
.toast-more {
  pointer-events: auto; cursor: pointer;
  align-self: flex-start;
  padding: 3px 10px; border-radius: 7px;
  background: var(--bg-2, #22252e); color: var(--fg-secondary, #b7bfcc);
  border: 1px dashed var(--border-strong, #444);
  font-size: 12px; font-family: var(--font);
}
.toast-more:hover { color: var(--fg-primary); }
@keyframes toast-in {
  from { opacity: 0; transform: translateY(-6px); }
  to { opacity: 1; transform: none; }
}
</style>
