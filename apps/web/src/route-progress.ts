/**
 * R57（B9）**路由加载进度**：懒加载页面 chunk 正在下载时才显示顶部细条。
 *
 * 为什么需要：`router/index.ts` 的 view 全是 `() => import()`（R24 为压首屏字节），
 * 桌面端首次进「设置 / 工作坊 / 下载管理」要现拉几十 kB 的 chunk；网络慢或磁盘冷启动时
 * 点菜单后**页面没有任何变化**（旧页面还在），用户只会认为「点了没反应」。
 *
 * 三条口径（避免变成装饰）：
 *  ① 只反映**真实**导航等待（`router.beforeEach` → `afterEach`/`onError`），不做假进度；
 *  ② **延迟 160ms 才显示**：本地 chunk 命中缓存时导航是毫秒级，进度条闪一下比不显示更糟；
 *  ③ 计数式（`pending`），连点多个菜单不会互相把手里的计时器清掉。
 *
 * 与设计档位：延迟值不进样式块（守卫只扫 `<style>`），但和 `--dur-2`(160ms) 同档，改档位一并看。
 */
import { computed, ref } from 'vue';

/** 延迟多少毫秒后才让细条出现（低于这个量级的导航不打扰用户） */
export const ROUTE_PROGRESS_DELAY = 160;

const pending = ref(0);
const shown = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

/** 导航开始（`router.beforeEach`） */
export function routeStart(): void {
  pending.value += 1;
  if (shown.value || timer) return;
  timer = globalThis.setTimeout(() => {
    timer = null;
    if (pending.value > 0) shown.value = true;
  }, ROUTE_PROGRESS_DELAY);
}

/** 导航结束（`afterEach` / `onError`）：一次导航只可能结束一次，**直接归零**（不做减法） */
export function routeDone(): void {
  pending.value = 0;
  if (timer) {
    globalThis.clearTimeout(timer);
    timer = null;
  }
  shown.value = false;
}

/** 是否有导航在进行（给用例/调试看，不参与渲染） */
export const routePending = computed(() => pending.value > 0);
/** 细条是否可见 */
export const routeProgressVisible = computed(() => shown.value);

/** 仅供用例：把内部状态复位（生产代码不调用） */
export function __resetRouteProgress(): void {
  if (timer) globalThis.clearTimeout(timer);
  timer = null;
  pending.value = 0;
  shown.value = false;
}
