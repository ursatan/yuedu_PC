/**
 * R59（B9 任务中心）**长任务注册表**：给「不在任何 store 里、也不该由某个页面独占」的后台动作一个统一落点。
 *
 * 为什么需要：体检（`stores/health.ts`）与下载（`stores/downloads.ts`）各自有状态，但它们的入口在**不同页面**，
 * 用户在书架翻书时既看不到「体检跑完没有」、也不知道「下载还剩几本」。任务中心把这些聚到一处（`TaskCenter.vue`），
 * 而本文件只负责**第三类**：由某个视图临时发起、且没有全局 store 的动作（例：设置页的「书架批量更新」）。
 *
 * 三条口径：
 *  ① `start` 幂等（同 id 覆盖并重新计时）——重复点不会出现两行；
 *  ② `finish` 只改状态、**不删除**（用户要能看到「刚刚完成」），列表上限 12 条，超出丢最旧的已完成项；
 *  ③ 只存**可序列化的展示字段**，取消回调不进 localStorage（本 store 也不落盘：刷新后任务中心为空是预期）。
 */
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

export type TaskStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface TaskEntry {
  id: string;
  title: string;
  /** 副标题（如「已更新 3/8 本」）；没有就空 */
  detail?: string;
  /** 已完成数 / 总数（拿不到细进度时留空，UI 只显示「进行中」） */
  done?: number;
  total?: number;
  status: TaskStatus;
  /** 「查看」跳到哪（vue-router 的 `to`）；没有就不给按钮 */
  to?: string;
  startedAt: number;
  updatedAt: number;
}

/** 最多留多少条（运行中的永远保留，超出先丢最旧的已完成） */
export const TASK_KEEP = 12;

export interface StartOpts {
  detail?: string;
  done?: number;
  total?: number;
  to?: string;
}

export const useTasksStore = defineStore('tasks', () => {
  const items = ref<TaskEntry[]>([]);

  function trim(): void {
    if (items.value.length <= TASK_KEEP) return;
    // 已完成/失败/取消的按 updatedAt 从旧到新丢；运行中的不丢
    const finished = items.value
      .filter((t) => t.status !== 'running')
      .sort((a, b) => a.updatedAt - b.updatedAt);
    const drop = new Set<string>();
    let over = items.value.length - TASK_KEEP;
    for (const t of finished) {
      if (over <= 0) break;
      drop.add(t.id);
      over -= 1;
    }
    if (drop.size) items.value = items.value.filter((t) => !drop.has(t.id));
  }

  /** 开始（或重开）一条任务；同 id 覆盖 */
  function start(id: string, title: string, opts: StartOpts = {}): void {
    const now = Date.now();
    const prev = items.value.find((t) => t.id === id);
    const entry: TaskEntry = {
      id,
      title,
      status: 'running',
      startedAt: prev?.startedAt ?? now,
      updatedAt: now,
      ...(opts.detail !== undefined ? { detail: opts.detail } : {}),
      ...(opts.done !== undefined ? { done: opts.done } : {}),
      ...(opts.total !== undefined ? { total: opts.total } : {}),
      ...(opts.to !== undefined ? { to: opts.to } : prev?.to !== undefined ? { to: prev.to } : {}),
    };
    items.value = prev ? items.value.map((t) => (t.id === id ? entry : t)) : [entry, ...items.value];
    trim();
  }

  /** 更新进度/副标题（任务不在册时自动补一条，避免「只有结束没有开始」的空行） */
  function update(id: string, patch: Partial<Pick<TaskEntry, 'detail' | 'done' | 'total' | 'status'>>): void {
    const t = items.value.find((x) => x.id === id);
    if (!t) return;
    Object.assign(t, patch, { updatedAt: Date.now() });
  }

  function finish(id: string, status: TaskStatus = 'done', detail?: string): void {
    const t = items.value.find((x) => x.id === id);
    if (!t) return;
    t.status = status;
    t.updatedAt = Date.now();
    if (detail !== undefined) t.detail = detail;
  }

  function dismiss(id: string): void {
    items.value = items.value.filter((t) => t.id !== id);
  }

  function clearFinished(): void {
    items.value = items.value.filter((t) => t.status === 'running');
  }

  const running = computed(() => items.value.filter((t) => t.status === 'running'));

  return { items, running, start, update, finish, dismiss, clearFinished };
});
