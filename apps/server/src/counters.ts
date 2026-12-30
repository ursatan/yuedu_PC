/**
 * R89 `P2-3` **进程级请求计数**（`/api/diag.counters`）。
 *
 * 为什么要有它：`/api/diag` 已有「慢路由 top-10」（R61）与网络/阻塞计数，但缺最小的一组
 * **吞吐事实** —— 总共多少请求、各方法多少、各状态类多少、被入站闸拒了多少。没有这几个数，
 * 「页面偶尔转圈」只能靠猜：是没人访问，还是一直 4xx/5xx，还是入站闸在拒。
 *
 * 刻意**只做内存计数**：不引指标库（硬约束 1）、不落盘（重启即清）、不按 URL 聚合
 * （路径基数无上限 ⇒ 内存无界；慢路由那份已经做过归一，这里只统计方法/状态类）。
 *
 * 与 `route-timings.ts` 同一形态：模块级单例 + 纯导出函数，`/api/diag` 侧不需要新增依赖注入。
 */

export interface CounterSnapshot {
  /** 本次统计窗口起点（`reset` 会重置） */
  since: string;
  total: number;
  byMethod: Record<string, number>;
  byClass: { '2xx': number; '3xx': number; '4xx': number; '5xx': number };
  /** 入站闸拒绝数（按 `HOST_NOT_ALLOWED` / `CROSS_ORIGIN_FORBIDDEN` 分） */
  rejected: Record<string, number>;
}

interface State {
  since: number;
  total: number;
  byMethod: Map<string, number>;
  byClass: Record<'2xx' | '3xx' | '4xx' | '5xx', number>;
  rejected: Map<string, number>;
}

function fresh(now: number): State {
  return {
    since: now,
    total: 0,
    byMethod: new Map(),
    byClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
    rejected: new Map(),
  };
}

let state = fresh(Date.now());

/** 一次响应落地（在 `onResponse` 里调；`statusCode` 一定是最终值） */
export function countResponse(method: string, statusCode: number): void {
  state.total += 1;
  const m = String(method ?? 'GET').toUpperCase();
  state.byMethod.set(m, (state.byMethod.get(m) ?? 0) + 1);
  if (statusCode >= 500) state.byClass['5xx'] += 1;
  else if (statusCode >= 400) state.byClass['4xx'] += 1;
  else if (statusCode >= 300) state.byClass['3xx'] += 1;
  else if (statusCode >= 200) state.byClass['2xx'] += 1;
}

/** 入站闸拒绝（`inbound-guard.ts` 的两类错误码） */
export function countRejected(error: string): void {
  state.rejected.set(error, (state.rejected.get(error) ?? 0) + 1);
}

export function countersSnapshot(): CounterSnapshot {
  return {
    since: new Date(state.since).toISOString(),
    total: state.total,
    byMethod: Object.fromEntries([...state.byMethod.entries()].sort((a, b) => b[1] - a[1])),
    byClass: { ...state.byClass },
    rejected: Object.fromEntries([...state.rejected.entries()].sort((a, b) => b[1] - a[1])),
  };
}

/** `/api/diag.counters?reset=1`：清零并把窗口起点挪到现在 */
export function resetCounters(now = Date.now()): void {
  state = fresh(now);
}
