/**
 * `/api/proxy` 的**上游 4xx 透传**（Task5 二次拆分：
 * `routes/proxy.ts` → `routes/proxy/{guard,get,post,doc-patch,range-hls,upstream}.ts`）。
 *
 * 判据唯一实现在 `../proxy-status.ts`（`proxyStatusAction`），这里只负责：
 * 透传诊断头（`retry-after` / `x-ratelimit-*`）、回传上游错误正文、带上游 URL 头。
 */
import type { FastifyReply } from 'fastify';
import { netGuardConfig, readStreamLimited } from '@yuedu/core';

/**
 * **上游状态码映射**中的 4xx 分支（`#378`）：4xx 透传真实状态码、5xx→502。
 *
 * 判据唯一实现在 `proxy-status.ts`（`proxyStatusAction`），此处只做接线 ——
 * 该文件的头注记录了完整缺陷类别与实测案例（momoa.cc.cd / GitHub API 限流）。
 * 一句话：**502 只留给真正的中介故障**；上游明确的拒绝（403/404/429）原样透传，
 * 让读状态码的调用方（页内脚本）能区分「限流」与「加载失败」。
 */
export async function sendPassthrough4xx(
  reply: FastifyReply,
  res: {
    status: number;
    headers: Record<string, string>;
    stream?: ReadableStream | null;
    body?: unknown;
  },
  raw: string,
): Promise<FastifyReply> {
  reply.header('x-yuedu-upstream-url', raw.slice(0, 2048));
  // 透传上游的诊断头（限流/重试语义），缺失则不回
  const ra = res.headers['retry-after'];
  if (ra) reply.header('retry-after', String(ra));
  const rl = res.headers['x-ratelimit-remaining'];
  if (rl) {
    reply.header('x-ratelimit-remaining', String(rl));
    const rlReset = res.headers['x-ratelimit-reset'];
    if (rlReset) {
      reply.header('x-ratelimit-reset', String(rlReset));
    }
  }
  // 上游 4xx 的正文一并回传（GitHub 会给 `{"message":"API rate limit exceeded..."}`，
  // 比我们的信封更有诊断价值；站点脚本若读 body 也能拿到）。
  // `#470`：响应体现在是流 ⇒ 错误正文从流里读（错误体都很小，护栏按文本 8MB 足够）
  const errBody: Buffer | Uint8Array = res.stream
    ? Buffer.from((await readStreamLimited(res.stream, netGuardConfig().maxBodyBytes, raw)).buf)
    : Buffer.from((res.body as ArrayBuffer) ?? new ArrayBuffer(0));
  return reply
    .code(res.status)
    .header('content-type', res.headers['content-type'] ?? 'application/json; charset=utf-8')
    .send(errBody);
}

/**
 * `#367` **桌面 UA 补一发**（蓝奏云整类 400 的解法）。
 *
 * 实测（2026-10-09，`moshanging.lanzout.com/b01jab65i`，全变量分离）：
 *   · 手机 UA 直连 lanzout → **302 → `www.lanzoum.com`** 同路径 → **400**（带不带 Referer 都 400）；
 *   · 桌面 UA（curl 同理）→ lanzout **200 直接出页**，根本不发生重定向。
 * 即蓝奏云 WAF 按 UA 分流：手机 UA 被赶到 lanzoum，而 lanzoum 对「手机 UA 的非浏览器请求」
 * 一律 400（真手机浏览器带 Sec-Fetch/sec-ch-ua 等头，服务端代理拼不齐 ⇒ 过不了）。
 * 本代理默认 UA 是安卓手机 ⇒ **整类蓝奏云链接（网盘类文件宿主的主流形态）全部
 * `UPSTREAM_400`**，用户表现为「页内测试版链接 获取：全部 HTTP 502」。
 *
 * 修法：referer 阶梯跑完仍是 **400**、且 UA 还是**本代理默认手机 UA**（源没自定义 UA）
 * 时，换桌面 UA 补一发——拿「桌面真浏览器」的语义。只补一次、只对 400，
 * 不动 4xx 换 Referer 的既有阶梯；源显式配了 UA 时尊重源配置不补。
 *
 * `#378` **扩展**：`400` 之外再加 **`403` / `429`** —— 这两类同样可由「UA 被 WAF 拒」
 * 造成（GitHub API 无 UA 即 403「Request forbidden by administrative rules」），
 * 补一发桌面 UA 能覆盖该整类。
 *
 * ⚠️ **但限流必须排除**：上游是**限流**（`x-ratelimit-remaining: 0`，或 429）时换 UA
 * 毫无用处（限额按 IP 记，与 UA 无关），只是白白多打一次、把本就枯竭的限额再扣一次
 * ⇒ 见到限流头就**直接透传**，不补发。
 *
 * 返回新的 `res` / `upstreamError`（未补发时原样返回入参）。
 */

/**
 * 上面这段是 `#367`/`#378` 的背景与判据（实现留在 `get.ts`：三处上游请求必须与主请求
 * 同文件、同一档 `headerTimeoutMs`，`proxy-timeout-780` 的接线锁盯着这一条）。
 */
