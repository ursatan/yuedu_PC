/**
 * R59（B9 任务中心）：**把三类长任务折成同一种行**（纯函数，不碰 Vue / 不发请求）。
 *
 * 三类来源：
 *  ① 源体检 —— `stores/health.ts`（服务端 job + 轮询，跨页常显）；
 *  ② 下载队列 —— `stores/downloads.ts`（本地管理器的聚合计数）；
 *  ③ 零散动作 —— `stores/tasks.ts`（视图临时发起的，例如「书架批量更新」）。
 *
 * 为什么要有这层纯函数：任务中心最容易错的是**排序与「有没有可点的去处」**（运行中要先看到、
 * 已结束的排在后面、「查看」不能给不存在的路由）。把这些判据放这里，用例就能直接断言，
 * 不必挂整个页面（`tests/task-center-59.test.ts`）。
 */

export type TaskRowStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface TaskRow {
  id: string;
  title: string;
  detail: string;
  /** 0–100；拿不到细进度时为 null（UI 显示不确定态） */
  percent: number | null;
  status: TaskRowStatus;
  /** 「查看」去处（vue-router `to`）；没有就不渲染按钮 */
  to?: string;
  /** 能中止才渲染「取消」 */
  cancelable?: boolean;
  updatedAt: number;
}

/** 体检输入（从 `health.job` / `health.summary` 取，组件负责映射） */
export interface HealthInput {
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error';
  done: number;
  total: number;
  /** 结束后的统计短句（如「正常 12 · 慢 2 · 坏 0」）；运行中留空 */
  summaryText?: string;
  updatedAt?: number;
}

/** 下载输入（从 `downloads` store 的聚合计数取） */
export interface DownloadsInput {
  active: number;
  queued: number;
  /** 已完成的书数（任务粒度，不是章节） */
  done: number;
  failed: number;
  /** 章节粒度进度（合并所有任务），用于算百分比 */
  chapterDone: number;
  chapterTotal: number;
  updatedAt?: number;
}

/** 百分比：总量为 0 / 缺数时给 null（渲染成不确定态，不要假装 0%） */
export function percentOf(done: number | undefined, total: number | undefined): number | null {
  if (!total || total <= 0) return null;
  const d = Math.max(0, Math.min(total, done ?? 0));
  return Math.round((d / total) * 100);
}

export function healthRow(h: HealthInput | null | undefined): TaskRow | null {
  if (!h) return null;
  // 一次都没跑过（total = 0 且不是运行中）⇒ 不占一行
  if (!h.total && h.state !== 'running' && h.state !== 'queued') return null;
  const running = h.state === 'running' || h.state === 'queued';
  const status: TaskRowStatus = running ? 'running' : h.state === 'error' ? 'failed' : h.state === 'cancelled' ? 'cancelled' : 'done';
  return {
    id: 'health',
    title: '源体检',
    detail: running ? `已检 ${h.done}/${h.total} 个源` : h.summaryText ?? `共 ${h.total} 个源`,
    percent: running ? percentOf(h.done, h.total) : 100,
    status,
    to: '/source-mgr',
    cancelable: running,
    updatedAt: h.updatedAt ?? Date.now(),
  };
}

export function downloadsRow(d: DownloadsInput | null | undefined): TaskRow | null {
  if (!d) return null;
  const active = d.active + d.queued;
  if (!active && !d.done && !d.failed) return null;
  const running = active > 0;
  const status: TaskRowStatus = running ? 'running' : d.failed > 0 ? 'failed' : 'done';
  const parts: string[] = [];
  if (active) parts.push(`${active} 本进行中`);
  if (d.done) parts.push(`完成 ${d.done}`);
  if (d.failed) parts.push(`失败 ${d.failed}`);
  return {
    id: 'downloads',
    title: '下载队列',
    detail: parts.join(' · ') || '空闲',
    percent: running ? percentOf(d.chapterDone, d.chapterTotal) : 100,
    status,
    to: '/downloads',
    cancelable: false,
    updatedAt: d.updatedAt ?? Date.now(),
  };
}

/** 排序：运行中的恒在前（按开始/更新时间），其余按最近更新降序 */
export function sortRows(rows: TaskRow[]): TaskRow[] {
  return [...rows].sort((a, b) => {
    const ar = a.status === 'running' ? 0 : 1;
    const br = b.status === 'running' ? 0 : 1;
    if (ar !== br) return ar - br;
    return b.updatedAt - a.updatedAt;
  });
}

/** 汇总（组件只调它）：丢掉 null，按口径排序 */
export function buildTaskRows(rows: Array<TaskRow | null>): TaskRow[] {
  return sortRows(rows.filter((r): r is TaskRow => !!r));
}
