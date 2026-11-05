/**
 * `#780` `/api/proxy` 的**上游响应头预算**（只算到「收到响应头」，不含响应体）。
 *
 * 为什么单独抽一个函数：
 *  · 封面与正文图是两类预算 —— 封面失败只是占位图（6s 后放弃更划算），正文图失败会
 *    直接影响阅读，且用户有「↻ 重新加载」的重试入口 ⇒ 重试那一发多给 4s；
 *  · 主请求（`index.ts` 的 referer 阶梯）与桌面 UA 补发**必须用同一档**，否则补发那次
 *    会莫名其妙用 20s，把单张封面的墙钟拉回 20s；
 *  · 响应体预算是**另一条线**（`readStreamLimited` 的 `imageDeadline`，见 index.ts），
 *    这里绝不改它。
 *
 * 优先级（固定，别反过来）：
 *   `range`（区段/媒体）60s  ⇒  `cover=1` 6s  ⇒  `retry=1` 10s  ⇒  普通 20s。
 * `cover=1&retry=1` 按 **6s**（封面优先：重试不许把它抬回 10s —— 封面失败只影响占位图，
 * 前端也没有给封面加重试入口）。
 */
export const PROXY_HEADER_TIMEOUT_MS = {
  cover: 6_000,
  retry: 10_000,
  normal: 20_000,
  range: 60_000,
} as const;

export function proxyHeaderTimeoutMs(q: { cover?: unknown; retry?: unknown }, range: boolean): number {
  if (range) return PROXY_HEADER_TIMEOUT_MS.range;
  if (q.cover === '1') return PROXY_HEADER_TIMEOUT_MS.cover;
  if (q.retry === '1') return PROXY_HEADER_TIMEOUT_MS.retry;
  return PROXY_HEADER_TIMEOUT_MS.normal;
}
