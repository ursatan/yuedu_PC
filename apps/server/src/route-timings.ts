/**
 * R61（B4 数据与日志治理）**慢路由 top-10**：按路由归一的请求耗时环。
 *
 * 为什么需要：`/api/diag` 原来有 `net`（流量）、`traffic`（护栏）、`coverLane`（封面通道），
 * 但**没有任何按接口的耗时**。用户报「设置页点保存要等好几秒」时只能靠猜；
 * `diag.blocks` 只抓同步停摆（>1s 的阻塞），异步慢（等网络、等 SQLite、等 worker）一条都看不到。
 *
 * 三条口径（避免变成一个吃内存的日志）：
 *  ① **按路由归一**：query 丢掉，路径里的数字 / 长 hex / uuid 段换成 `:id`
 *     ⇒ `/api/books/123/chapters` 与 `/api/books/456/chapters` 是同一条，不会一页一本涨上去；
 *  ② **有上限**：最多 200 条路由，超出按「最久没更新」淘汰；每条只留最近 64 个样本算 p95；
 *  ③ **只读环**：`?reset=1` 清零（与 `net`/`priority` 同一语义），不落盘、不写日志。
 */

/** 最多跟踪多少条归一后的路由（超出淘汰最久未更新的） */
export const ROUTE_KEY_LIMIT = 200;
/** 每条路由保留多少个耗时样本（算 p95；64 足够看尾部，且内存可控） */
export const SAMPLE_LIMIT = 64;

export interface RouteStat {
  route: string;
  count: number;
  totalMs: number;
  maxMs: number;
  avgMs: number;
  p95Ms: number;
}

interface Entry {
  route: string;
  count: number;
  totalMs: number;
  maxMs: number;
  samples: number[];
  at: number;
}

const entries = new Map<string, Entry>();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUM_RE = /^\d+$/;
/** 长 hex / base64-ish 段（blob 键、内容寻址 id）—— 也归一，否则每张图一条 */
const LONG_ID_RE = /^[0-9a-f]{16,}$|^[A-Za-z0-9_-]{24,}$/;

/**
 * 路由归一：`GET /api/books/123/chapters?x=1` → `GET /api/books/:id/chapters`
 *
 * 只替换「整段是 id 形状」的段；`/api/proxy` 这类固定名一个字节都不动
 * （否则会把 `proxy` 这种字母段误伤成 `:id`）。
 */
export function normalizeRoute(method: string, url: string): string {
  const path = String(url ?? '/').split('?')[0] ?? '/';
  const segs = path.split('/').map((s) => {
    if (!s) return s;
    if (NUM_RE.test(s) || UUID_RE.test(s) || LONG_ID_RE.test(s)) return ':id';
    return s;
  });
  return `${method.toUpperCase()} ${segs.join('/')}`;
}

function p95(samples: number[]): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  // 最近秩法：ceil(0.95 * n) - 1（n 个样本的 p95 不会落到 0 以下）
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
  return Math.round(sorted[idx] ?? 0);
}

/** 记一条请求耗时（毫秒；调用方负责只在请求真正结束时调一次） */
export function recordRoute(method: string, url: string, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  const route = normalizeRoute(method, url);
  const now = Date.now();
  let e = entries.get(route);
  if (!e) {
    if (entries.size >= ROUTE_KEY_LIMIT) {
      // 淘汰「最久没更新」的一条（正常流量下几乎不会触发，除非脚本扫了几百个不同路径）
      let oldestKey = '';
      let oldestAt = Infinity;
      for (const [k, v] of entries) {
        if (v.at < oldestAt) {
          oldestAt = v.at;
          oldestKey = k;
        }
      }
      if (oldestKey) entries.delete(oldestKey);
    }
    e = { route, count: 0, totalMs: 0, maxMs: 0, samples: [], at: now };
    entries.set(route, e);
  }
  e.count += 1;
  e.totalMs += ms;
  if (ms > e.maxMs) e.maxMs = ms;
  e.samples.push(ms);
  if (e.samples.length > SAMPLE_LIMIT) e.samples.shift();
  e.at = now;
}

/**
 * top-N 慢路由：按 **p95 降序**（尾部慢才是用户体感），样本数 ≥2 才有意义；
 * 计数太少（1 次）的排最后 —— 一次冷启动的 3s 不该压过稳定 800ms 的接口。
 */
export function topSlowRoutes(n = 10): RouteStat[] {
  const rows: RouteStat[] = [];
  for (const e of entries.values()) {
    rows.push({
      route: e.route,
      count: e.count,
      totalMs: Math.round(e.totalMs),
      maxMs: Math.round(e.maxMs),
      avgMs: e.count ? Math.round(e.totalMs / e.count) : 0,
      p95Ms: p95(e.samples),
    });
  }
  rows.sort((a, b) => (a.count >= 2 ? 0 : 1) - (b.count >= 2 ? 0 : 1) || b.p95Ms - a.p95Ms || b.avgMs - a.avgMs);
  return rows.slice(0, Math.max(0, n));
}

/** `?reset=1` 用：清空但不改配置 */
export function resetRouteTimings(): void {
  entries.clear();
}

/** 用例用：当前跟踪的路由条数 */
export function routeTimingKeys(): number {
  return entries.size;
}
