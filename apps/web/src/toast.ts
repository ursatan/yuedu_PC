/**
 * 极简全局 Toast（零依赖，替代 Legado App 里的 Android Toast）。
 *
 * 为什么需要它：源的登录 UI 按钮（禁漫天堂「切换分流线路」等）**只靠 toast 反馈** ——
 * 动作不改 Cookie、不改登录头，服务端把这些文本收集在 `result.toasts` 里回传。
 * 前端若只更新对话框里一行小字，用户会以为「点了没反应」。
 *
 * 用法：
 *   import { toast } from '../toast';
 *   toast('已切换分流', 'ok');
 * 宿主组件：`<ToastHost />`（挂在 App.vue 根部，全局唯一）。
 *
 * R57（B9）在此补三件事：
 *  ① **计时用 `realTtl`**。R50 给带动作的 toast 抬到 8s，但定时器传的是原始 `ttl` ⇒
 *     带「详情」的播报 4.2s 就没了（按钮还没点到）。这里定时器与展示时长用同一个值；
 *  ② **悬停暂停**（`pauseToast` / `resumeToast`）：要读那条带按钮的播报时不该被倒计时抢走；
 *  ③ **超出同屏上限不静默丢**：丢掉的条数记在 `dropped`，由宿主显示「+N 条更早」——
 *     原来超 6 条直接 `splice`，用户完全不知道有反馈被吞（脚本循环 toast 时会这样）。
 */
import { ref } from 'vue';

export type ToastLevel = 'info' | 'ok' | 'warn' | 'error';

/**
 * `#552` **可点的一跳**（源医生巡检播报的「详情」）。
 *
 * 为什么必须给 toast 加动作：巡检只在 toast 里说「N 个源规则异常」，
 * 用户看到后**没有路可走**（要自己想起来去源管理、还得回忆是哪几个源）——
 * 那这条播报的价值就只剩「知道出事了」。给一个「详情」直达源管理筛选，闭环才成立。
 */
export interface ToastAction {
  label: string;
  /** vue-router 的 `to`（如 `{ name: 'source-mgr', query: { doctor: '1' } }`） */
  to: string | Record<string, unknown>;
}

export interface ToastItem {
  id: number;
  text: string;
  level: ToastLevel;
  /** 自动消失毫秒数（带动作时已被抬到 ≥8000） */
  ttl: number;
  /** 可选的一跳按钮（点了就跳，并关掉本条） */
  action?: ToastAction;
}

const items = ref<ToastItem[]>([]);
/**
 * 因「同屏上限」被折叠掉的更早条数（宿主显示成「+N 条更早」）。
 *
 * 与 `items` 分开存：折叠是**累积计数**（连发 10 条 = 显示最新 6 条 + 「+4」），
 * 塞进 `items` 会占掉一个真实条目的位置。
 */
const dropped = ref(0);
let seq = 0;

/** 每条 toast 最多 240 字（脚本可能把整段 HTML/JSON 塞进来） */
const MAX_TEXT = 240;
/** 同屏最多 6 条，超出折叠最早（计数进 `dropped`，不静默丢） */
const MAX_ITEMS = 6;

/** 每条 toast 的倒计时句柄与剩余时间（悬停暂停要能续上） */
interface TimerState {
  /** null = 已暂停 */
  handle: ReturnType<typeof setTimeout> | null;
  /** 暂停时剩下的毫秒数 */
  remain: number;
  /** 本段计时开始时刻（`Date.now()`），暂停时用来扣减 */
  startedAt: number;
}
const timers = new Map<number, TimerState>();

function armTimer(id: number, ms: number): void {
  const state: TimerState = { handle: null, remain: ms, startedAt: Date.now() };
  state.handle = globalThis.setTimeout(() => dismiss(id), ms);
  timers.set(id, state);
}

function clearTimer(id: number): void {
  const t = timers.get(id);
  if (t?.handle) globalThis.clearTimeout(t.handle);
  timers.delete(id);
}

export function toast(text: string, level: ToastLevel = 'info', ttl = 4200, action?: ToastAction): number {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return -1;
  const body = s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s;
  // 连续重复去重：脚本在循环里 toast 同一句时不该刷屏
  const last = items.value[items.value.length - 1];
  if (last && last.text === body) return last.id;
  const id = ++seq;
  // 带动作的 toast 给更长的停留时间（用户要点它，一闪而过等于没有）
  const realTtl = action ? Math.max(ttl, 8_000) : ttl;
  items.value.push({ id, text: body, level, ttl: realTtl, ...(action ? { action } : {}) });
  const over = items.value.length - MAX_ITEMS;
  if (over > 0) {
    const gone = items.value.splice(0, over);
    for (const g of gone) clearTimer(g.id);
    dropped.value += gone.length;
  }
  // 计时用 realTtl（R57 修：原来传 ttl，带「详情」的播报 4.2s 就消失）
  armTimer(id, realTtl);
  return id;
}

export function dismiss(id: number): void {
  clearTimer(id);
  const i = items.value.findIndex((t) => t.id === id);
  if (i >= 0) items.value.splice(i, 1);
}

/** 悬停：停表并记住剩余时间（`ToastHost` 的 `mouseenter`） */
export function pauseToast(id: number): void {
  const t = timers.get(id);
  if (!t || !t.handle) return;
  globalThis.clearTimeout(t.handle);
  t.remain = Math.max(0, t.remain - (Date.now() - t.startedAt));
  t.handle = null;
}

/** 移开：按剩余时间续上（`ToastHost` 的 `mouseleave`） */
export function resumeToast(id: number): void {
  const t = timers.get(id);
  if (!t || t.handle) return;
  if (!items.value.some((x) => x.id === id)) {
    timers.delete(id);
    return;
  }
  armTimer(id, Math.max(600, t.remain));
}

/** 清掉「+N 条更早」的计数（用户点过那条提示 = 已知道） */
export function clearDropped(): void {
  dropped.value = 0;
}

/** 组件内用：`const { items, toast, dismiss } = useToasts()` */
export function useToasts(): {
  items: typeof items;
  dropped: typeof dropped;
  toast: typeof toast;
  dismiss: typeof dismiss;
  pauseToast: typeof pauseToast;
  resumeToast: typeof resumeToast;
  clearDropped: typeof clearDropped;
} {
  return { items, dropped, toast, dismiss, pauseToast, resumeToast, clearDropped };
}
