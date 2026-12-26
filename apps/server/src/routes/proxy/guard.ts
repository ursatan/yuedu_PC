/**
 * `/api/proxy` 的**前置守卫**（SSRF 判定 / 负缓存短路 / 封面采样与二次熔断；Task5 二次拆分：
 * `routes/proxy.ts` → `routes/proxy/{guard,get,post,doc-patch,range-hls}.ts`）。
 *
 * 为什么单独一层：这四段都是「发请求之前」的判定，且 GET / POST 半边要用同一份口径
 * （CORS 例外逐字相同、负缓存同一个 `proxyFailureGate` 实例）。
 *
 * ⚠️ 纪律：只**调用** `guardProxyUrl` / `proxyFailureGate`（唯一实现），不重新实现任何判据；
 * 状态码、响应体、诊断头、日志文案逐字保留。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { panPlatformOfUrl } from '@yuedu/core';
import { CoverLaneBusyError, coverLane, type CoverLaneLease } from '../../cover-lane';
import { guardProxyUrl, type createFailureGate } from '../../proxy-guard';
import { crossOriginPrivateTarget, isCrossOriginRequest, proxyTargetVerdict } from '../../proxy-private-guard';
import { loadTvboxCookies } from '../../tvbox-cookies';
import { coverFailureSampler, hostOf, isTimeoutLikeError, shouldNoteCoverFailure } from '../../proxy-failure-log';

/**
 * `#326` **本路由唯一的 CORS 例外：回显 `Origin: null`**（`/api/*` 白名单判据不动，见 `cors.ts`）。
 *
 * 为什么需要：RSS 正文里的 `<script>`（源作者写的播放器/加载器，如饭团动漫的
 * `fetch(playUrl)` + hls.js）跑在 `ReaderOverlay` 的 `<iframe srcdoc sandbox>` 里 ——
 * 不透明 origin（opaque）的页面**连同源 3000 都是跨源**，发出的请求 `Origin: null`。
 * 前端（`#326`）把这些请求改写到 `/api/proxy`，但响应没有 ACAO 头 ⇒ 依旧读不到 ⇒
 * `Failed to fetch` 原样复发。`imgSrc()` 的 `<img>` 场景不受 CORS 管，所以以前没暴露。
 *
 * 为什么不违反 `#154`/`#155` 的收紧结论：那两条锁的是**有用户数据/凭据的 `/api` 端点**
 * （snapshot、login-info），且 `corsOriginFor` 回归锁钉死「不出现 `*`」——本路由是
 * **无凭据只读资源端点**（图/音视频/HTML 字节），`sid` 只用于取源头 Referer 与图片解密。
 * `null` 可由父页伪造（`#155` 注释）⇒ 伪造者读到的也只是 proxy 本来就会取的资源，
 * 不涉及任何用户数据端点；请求能力（SSRF 面）与 CORS 无关，加头前后完全一致。
 *
 * ⚠️ `#R14-P0-1` **上面那句「不涉及任何用户数据端点」在回环目标上不成立**：
 * `u=http://127.0.0.1:<port>/api/user/snapshot` 时 proxy 取到的就是用户数据。
 * ⇒ 私网/回环目标**一律不发这组头**（纵深防御：即使某条路径漏了 403 判定，浏览器也读不到）。
 * 判据仍是 `proxy-private-guard.ts` 的 `proxyTargetVerdict`（唯一实现，此处只调用）。
 */
export function applyProxyCorsException(req: FastifyRequest, reply: FastifyReply, targetUrl: string): void {
  if (req.headers.origin !== 'null') return;
  if (proxyTargetVerdict(targetUrl).private) return;
  reply.header('access-control-allow-origin', 'null');
  reply.header('vary', 'origin');
  /**
   * `#446` **必须是 `credentials: include` 的那一半**：源作者的页面脚本常用
   * `fetch(u, { credentials: 'include' })` 抓下一页/楼层（千白羽详情页的
   * 「生成 HTML」`downloadThread()` → `Re()` 就是它）。CORS 规范：凭据模式下 **ACAO 不能是
   * `*`**（这里回 `null` ✓）**且必须有 `ACAC: true`**；缺后者时浏览器**直接判 CORS 失败**
   * （字节读不到、`fetch` 抛 TypeError）⇒ 用户看到的「下载 HTML 点了没反应」。
   * 安全性同上面这段：本路由无用户数据，源站 Cookie 由服务端按 `sid` 注入，客户端带不带
   * 凭据都不改变「取到什么」。
   */
  reply.header('access-control-allow-credentials', 'true');
}

export type ProxyGuardOutcome = { ok: true; url: string } | { ok: false };

/**
 * `#R14-P0-1` **跨源请求的私网/回环目标**：带 `Origin` 头 + 目标落私网 ⇒ 403。
 *
 * 为什么必须区分「带不带 Origin」：`app.ts` 的段评接口自调
 * `http://127.0.0.1:${port}/api/proxy?u=…`（服务端 fetch，无 Origin），一刀切会把
 * 「本章说 / 段评详情」全部打死。同源页面与浏览器扩展同理。
 *
 * 判定与 DNS 复核的唯一实现在 `proxy-private-guard.ts`（本函数只做接线 + 固定响应体）。
 * 返回 `true` = 已回过 403，调用方立刻 `return`。
 */
export async function blockCrossOriginPrivateTarget(
  req: FastifyRequest,
  reply: FastifyReply,
  raw: string,
  dnsIp?: string,
): Promise<boolean> {
  if (!isCrossOriginRequest(req.headers as Record<string, unknown>)) return false;
  const check = await crossOriginPrivateTarget(raw, dnsIp);
  if (!check.blocked) return false;
  reply.code(403).send({ error: '目标地址不允许跨源代理', url: raw });
  return true;
}

/**
 * `#R18-P0-1` **跟随 302 之后必须逐跳复核私网目标**（`/api/proxy` 的第三个 P0）。
 *
 * ## 缺陷
 * `blockCrossOriginPrivateTarget` 只判**初始 URL**一次；真正的跳转由 core
 * `packages/core/src/net/index.ts` 的 `MAX_REDIRECT_HOPS = 20` 自实现循环完成，中间没有第二次
 * 私网判定 ⇒ 公网 URL `302 Location: http://127.0.0.1:<port>/api/user/snapshot` 就能绕过 R14 的
 * 拦截，带 `Origin` 的跨源调用可以借此读走本机 API（`proxy-private-guard.ts` 头注末段当时把它
 * 记为「已知残余面」，本条就是补上它）。
 *
 * ## 为什么选「拿到响应后复核 `redirects`」而不是 `redirect:'manual'` 自己跟
 * core 已经把每一跳的 `{status,url,location,target}` 记进 `HttpResponse.redirects`（`#699`），
 * 且流式分支同样带上它 ⇒ **判据留在服务端一处**、core 只读不改（任务书 §6 禁区）；
 * 换成 `manual` 则要在服务端重新实现 core 那套「303 改 GET / 307·308 保方法保体 / 跨源摘
 * Cookie / 中间跳 Set-Cookie 合并」，等于把 `#699` 的语义复制一份，3xx 行为最容易在这里漂移。
 * 两种做法的差别只有一点：`manual` 能在**发出**那一跳之前拦住，本做法是在**收到响应头之后**
 * 拦住 —— 即「读不到」成立，「连不上」不成立（盲打型 SSRF 仍会发出，但响应体一律不进客户端）。
 *
 * ## 口径
 * · 只在**带 `Origin`** 的请求上复核（与初始判定同一闸门：`app.ts` 段评自调 `127.0.0.1` 无 Origin，
 *   一刀切会把「本章说 / 段评详情」打死）；
 * · 任一跳的 `target`（实际去请求的绝对地址）落私网 ⇒ **403**，响应体沿用 R14 的形状
 *   `{ error: '目标地址不允许跨源代理', url: <命中的那一跳> }`，并取消上游流（否则连接挂住）；
 * · 全部公网 ⇒ 放行，`redirects` 与最终响应逐字不动。
 *
 * 判定仍是 `proxy-private-guard.ts` 的 `crossOriginPrivateTarget`（唯一实现，含 DNS 复核）。
 * `check` 只是测试注入点（默认就是它），生产路径没有第二个判据。
 */
export type RedirectPrivateCheck = (target: string) => Promise<{ blocked: boolean }>;

/** 复核 `redirects` 需要的最小响应形状（`HttpResponse` 的子集，测试可给替身） */
export interface RedirectChainCarrier {
  redirects?: ReadonlyArray<{ target: string }>;
  stream?: { cancel(): Promise<void> };
}

export async function blockCrossOriginPrivateRedirects(
  req: FastifyRequest,
  reply: FastifyReply,
  res: RedirectChainCarrier,
  opts: { check?: RedirectPrivateCheck } = {},
): Promise<boolean> {
  if (!isCrossOriginRequest(req.headers as Record<string, unknown>)) return false;
  const hops = res.redirects ?? [];
  if (!hops.length) return false;
  const check = opts.check ?? (async (target: string) => ({ blocked: (await crossOriginPrivateTarget(target)).blocked }));
  for (const hop of hops) {
    const target = String(hop?.target ?? '');
    if (!target) continue;
    const verdict = await check(target);
    if (!verdict.blocked) continue;
    if (res.stream) {
      try {
        await res.stream.cancel();
      } catch {
        /* 已断开 ⇒ 忽略 */
      }
    }
    reply.code(403).send({ error: '目标地址不允许跨源代理', url: target });
    return true;
  }
  return false;
}

/**
 * `#968` **先守卫再请求**：`www.sudugu.orghttp://…` 这类拼接坏链根本不该发请求。
 * `#967` **负缓存/主机短路**：已经确认取不到的 URL/host 立刻失败，不再等满图片预算。
 * `#1009` 封面短路回 **504 + no-store**（前端 `<img>` 立即走默认封面，不再排队等满超时）。
 *
 * 返回 `{ ok: false }` 表示已经把响应写进 `reply`，调用方立刻 `return`。
 */
export function guardProxyRequest(
  raw: string,
  gate: ReturnType<typeof createFailureGate>,
  reply: FastifyReply,
): ProxyGuardOutcome {
  const guard = guardProxyUrl(raw);
  if (!guard.ok) {
    /**
     * R55 **内联图片不走代理、也不打警告**：`data:` / `blob:` 是页面内直接渲染的占位图
     * （内置演示源的封面就是 `data:image/gif;base64,…`），前端 `<img src>` 本来就不需要代理。
     * 而它们每被代理一次就打一行 `[proxy] 源规则 URL 非法`，会把日志刷满、掩盖真正该看的失败。
     * 行为不变（仍是 400：非法地址就是不代理），只把这类噪声静音。
     */
    const inline = /^(data:|blob:)/i.test(String(raw ?? '').trim());
    if (!inline) console.warn(`[proxy] 源规则 URL 非法（${guard.reason}）：${String(raw).slice(0, 120)}`);
    reply.code(400).send({ error: `URL 非法：${guard.reason}`, url: String(raw).slice(0, 200) });
    return { ok: false };
  }
  if (gate.hostBlocked(guard.url)) {
    reply.header('cache-control', 'no-store');
    reply.header('retry-after', '120');
    reply.header('x-yuedu-cover-blocked', '1');
    reply.code(504).send({ error: '该图床近期连续失败，已临时跳过（2 分钟后自动恢复）', url: guard.url });
    return { ok: false };
  }
  if (gate.urlBlocked(guard.url)) {
    reply.header('cache-control', 'no-store');
    reply.header('retry-after', '300');
    reply.header('x-yuedu-cover-blocked', '1');
    reply.code(504).send({ error: '该资源近期取不到，已临时跳过（5 分钟后自动重试）', url: guard.url });
    return { ok: false };
  }
  return { ok: true, url: guard.url };
}

/**
 * `#1009` **封面通道的二次熔断判定**（拿到槽位之后）。
 *
 * 为什么拿到槽位后**再判一次**：一批几十张封面会同时通过路由入口的检查；
 * 第一波 3 张在 4s 后超时并触发主机短路时，剩余请求已经排在队列里 ——
 * 这里二次判定让它们立刻 504，而不是再排队、再等满一个超时。
 *
 * 返回 `true` = 已回过 504，调用方立刻 `return`。
 */
export function coverLaneBreakerBlocked(
  raw: string,
  gate: ReturnType<typeof createFailureGate>,
  reply: FastifyReply,
): boolean {
  if (gate.hostBlocked(raw)) {
    reply.header('cache-control', 'no-store');
    reply.header('retry-after', '120');
    reply.header('x-yuedu-cover-blocked', '1');
    reply.code(504).send({ error: '该图床近期连续失败，已临时跳过（2 分钟后自动恢复）', url: raw });
    return true;
  }
  if (gate.urlBlocked(raw)) {
    reply.header('cache-control', 'no-store');
    reply.header('retry-after', '300');
    reply.header('x-yuedu-cover-blocked', '1');
    reply.code(504).send({ error: '该资源近期取不到，已临时跳过（5 分钟后自动重试）', url: raw });
    return true;
  }
  return false;
}

/**
 * `#780` ③：封面失败**采样**日志（只观测）。
 * 目的：补上「14/40 到底是 404、429、5xx 还是超时」这个缺失维度 ——
 * 401/403/404 本来就有 `[proxy] 上游 …换 Referer` 痕迹，而 5xx/429/超时此前完全静默。
 * 口径：`cover=1` 才记，每 host 每 60s 最多 5 条（见 `proxy-failure-log.ts`）。
 * 不改重试策略 / 熔断计数 / 超时值 / 响应码，只在 `console.warn` 多一行。
 */
export function createCoverFailureRecorder(
  raw: string,
  coverParam: string | undefined,
  gate: ReturnType<typeof createFailureGate>,
  startedAt: number,
): (status?: number, err?: unknown) => void {
  return (status?: number, err?: unknown): void => {
    if (!shouldNoteCoverFailure({ cover: coverParam, status, hasError: err !== undefined })) return;
    const line = coverFailureSampler.note({
      host: hostOf(raw),
      ...(typeof status === 'number' ? { status } : {}),
      timedOut: err !== undefined ? isTimeoutLikeError(err) : false,
      ms: Date.now() - startedAt,
      url: raw,
    });
    // `#967` 无论是否被采样限流，都要进负缓存（限流只影响日志，不影响策略）
    gate.noteFail(String(raw));
    if (line) console.warn(line);
  };
}

/**
 * `#943` **网盘直链必须带登录 Cookie**（实测：同一 URL 无 Cookie → 412 / 262B HTML，
 * 带 Cookie → 206 / 512B / 魔数 `1a45dfa3`）。而浏览器 `<video>`/`hls.js` 设不了 Cookie 头，
 * 所以前端把这类地址标 `pan=1` 交给本路由，由服务端按 host 判定平台、从自己的网盘 cookie
 * 库里取登录态注入（Cookie 不出服务端，也不进 URL）。
 */
export function applyPanCookieHeaders(headers: Record<string, string>, raw: string, dataDir: string): void {
  const platform = panPlatformOfUrl(raw);
  const panCookie = platform ? String(loadTvboxCookies(dataDir).byPan?.[platform] ?? '').trim() : '';
  if (!panCookie) return;
  headers['Cookie'] = panCookie;
  // 网盘 CDN 对 Referer 也挑剔；缺省给平台首页（有源侧 Referer 时不覆盖）
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'referer')) {
    headers['Referer'] = platform === 'baidu' ? 'https://pan.baidu.com/' : platform === 'uc' ? 'https://drive.uc.cn/' : 'https://pan.quark.cn/';
  }
}

/**
 * `#1009` **封面通道排队 + 二次熔断判定**（判据见上面 `coverLaneBreakerBlocked`）。
 *
 * 为什么必须在缓存命中之后调用：命中不占上游槽位，不该被封面洪峰误伤。
 * 拿到槽位后立刻挂 `close` 释放（响应结束或客户端断开都会触发，天然幂等）。
 *
 * 返回 `blocked: true` = 已回过 503/504，调用方立刻 `return`。
 */
export async function acquireCoverLane(params: {
  raw: string;
  signal: AbortSignal;
  reply: FastifyReply;
  gate: ReturnType<typeof createFailureGate>;
}): Promise<{ lease: CoverLaneLease | null; blocked: boolean }> {
  const { raw, signal, reply, gate } = params;
  let lease: CoverLaneLease;
  try {
    lease = await coverLane().acquire(hostOf(raw) || 'unknown', { signal });
  } catch (e) {
    if (e instanceof CoverLaneBusyError) {
      reply.header('cache-control', 'no-store');
      reply.header('retry-after', '1');
      reply.header('x-yuedu-cover-busy', '1');
      reply.code(503).send({ error: 'COVER_BUSY', reason: e.message, upstreamUrl: raw });
      return { lease: null, blocked: true };
    }
    throw e;
  }
  if (reply.raw.destroyed) lease.release();
  else reply.raw.once('close', () => lease?.release());
  if (coverLaneBreakerBlocked(raw, gate, reply)) return { lease, blocked: true };
  return { lease, blocked: false };
}
