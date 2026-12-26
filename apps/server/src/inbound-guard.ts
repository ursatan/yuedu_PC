/**
 * R87 `P1-2` **入站来源校验**（方案 B，评审见 `docs/ref/R86-auth-review.md`）。
 *
 * 为什么要有它：`/api` 没有鉴权，原先唯一的一道闸是 CORS 白名单 ——
 * 而 CORS 只防「跨源**读**」，不防跨源**写**（`text/plain` 简单 POST 不触发预检），
 * 也不防「让浏览器以为同源」的 **DNS rebinding**（攻击者域名的 TTL 翻成 `127.0.0.1` 后，
 * 浏览器视其为同源 ⇒ 请求**不带 `Origin`** ⇒ 旧逻辑当作本机自调放行）。
 *
 * 两道闸，各自独立成立：
 *  ① **Host 闸**（所有方法）：`Host` 的主机名必须是回环（`127.0.0.1` / `localhost` / `::1`）。
 *     rebinding 的 `Host` 是 `evil.example:3000` ⇒ 直接 403 —— 这一闸同时补上「读」的方向。
 *     刻意**不校验端口**：Fastify 的 `inject` 默认 `Host: localhost:80`，桌面/开发端口也各不相同；
 *     端口由监听侧（`index.ts` 只绑 `127.0.0.1`）保证，来源侧只判「是不是本机名」。
 *  ② **同源闸**（仅 `POST` / `PUT` / `PATCH` / `DELETE`）：带 `Origin` 且不是回环/白名单 ⇒ 403。
 *     无 `Origin` 放行（桌面主进程、本机 curl、服务端自调、SSE —— 见评审 E4）。
 *
 * 例外（不写清楚会把正常链路打挂，逐条见评审 §5）：
 *  · E1 `/api/proxy`：沙箱 `srcdoc`（opaque origin）的站点请求带 `Origin: null`，`#326`/`#375` 就是为它开的特例；
 *    只读代理 + 已有私网目标/跳转防护 ⇒ 放行不改变「谁能读到什么」。
 *  · E5 `Origin` 命中 CORS 白名单（`127.0.0.1:5173` / `localhost:5173`）：dev 直连调试。
 *
 * 回退：`YUEDU_HOST_GUARD=0` ⇒ 两道闸整体失效（不做半开），行为回到 R86 之前。
 *
 * 抽成独立模块的理由与 `cors.ts` 相同：`app.ts` 有 `app.listen` 副作用、不可被单测 import。
 */
import { CORS_ALLOWED_ORIGINS } from './cors';

/** 回环主机名（`URL.hostname` 对 IPv6 字面量给的是带方括号的形式） */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** 需要同源闸的方法（`GET` / `HEAD` / `OPTIONS` 只做 Host 闸） */
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** E1：不做同源闸的路径前缀（只读代理，见评审 §5） */
const ORIGIN_EXEMPT_PREFIXES = ['/api/proxy'];

export type InboundError = 'HOST_NOT_ALLOWED' | 'CROSS_ORIGIN_FORBIDDEN';

export interface InboundInput {
  method: string;
  url: string;
  host?: string;
  origin?: string;
  /** `false` = `YUEDU_HOST_GUARD=0`，整闸失效 */
  enabled?: boolean;
}

export type InboundVerdict = { ok: true } | { ok: false; error: InboundError; message: string };

/** `Host` / `Origin` 的主机名部分（小写；IPv6 保留方括号；去掉端口） */
export function hostnameOf(host: string | undefined | null): string {
  if (typeof host !== 'string') return '';
  const h = host.trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(0, end + 1) : h;
  }
  const colon = h.lastIndexOf(':');
  return colon > 0 ? h.slice(0, colon) : h;
}

function isLoopbackHostname(name: string): boolean {
  return LOOPBACK_HOSTS.has(name);
}

/**
 * 一次请求的来源判定。**纯函数**：不做 IO、不看 `Date`，便于单测与复算。
 */
export function inboundVerdict(input: InboundInput): InboundVerdict {
  if (input.enabled === false) return { ok: true };

  // ① Host 闸（所有方法，含 GET —— rebinding 读凭据就靠这一条拦）
  const hostName = hostnameOf(input.host);
  if (!isLoopbackHostname(hostName)) {
    return {
      ok: false,
      error: 'HOST_NOT_ALLOWED',
      message: '该服务只接受 127.0.0.1 / localhost 访问',
    };
  }

  // ② 同源闸（只对状态变更方法）
  if (!STATE_CHANGING.has(String(input.method ?? '').toUpperCase())) return { ok: true };
  const path = String(input.url ?? '').split('?')[0] ?? '';
  if (ORIGIN_EXEMPT_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return { ok: true };

  const origin = input.origin;
  if (typeof origin !== 'string' || origin === '') return { ok: true }; // E4：无 Origin = 浏览器之外
  if (CORS_ALLOWED_ORIGINS.includes(origin)) return { ok: true }; // E5：dev 直连
  if (origin === 'null') {
    return { ok: false, error: 'CROSS_ORIGIN_FORBIDDEN', message: '该端点只接受本机同源调用' };
  }
  try {
    if (isLoopbackHostname(hostnameOf(new URL(origin).host))) return { ok: true };
  } catch {
    /* 非法 Origin ⇒ 按跨源处理 */
  }
  return { ok: false, error: 'CROSS_ORIGIN_FORBIDDEN', message: '该端点只接受本机同源调用' };
}

/** 拒绝日志的节流（同一 `error+host+origin` 60s 一条，避免被扫描刷屏） */
const WARN_INTERVAL_MS = 60_000;
const warned = new Map<string, number>();

/** 记一条拒绝日志（节流）；返回是否真的记了 —— 便于单测断言节流有效 */
export function warnInboundReject(v: Extract<InboundVerdict, { ok: false }>, input: InboundInput, now = Date.now()): boolean {
  const key = `${v.error}|${hostnameOf(input.host)}|${input.origin ?? ''}`;
  const last = warned.get(key);
  if (typeof last === 'number' && now - last < WARN_INTERVAL_MS) return false;
  warned.set(key, now);
  console.warn(`[inbound] 拒绝 ${v.error}（method=${input.method} host=${input.host ?? '-'} origin=${input.origin ?? '-'}）`);
  return true;
}

/** 清空节流表（只给测试用） */
export function resetInboundWarnThrottle(): void {
  warned.clear();
}
