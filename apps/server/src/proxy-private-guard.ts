/**
 * `#R14-P0-1` **`/api/proxy` 的「私网/回环目标」判定 + DNS 复核**（本轮唯一新增的 SSRF 判据）。
 *
 * ## 缺陷（R14 实测，见 `tmp/probe-proxy-p0.mts` 的修前输出）
 * `proxy-guard.ts` 的 `guardProxyUrl` 只判「像不像 URL」，**显式放行** `localhost` /
 * `127.0.0.1` / IPv6 字面量（那是给源里的本机图床用的）；`routes/proxy/guard.ts` 的
 * `applyProxyCorsException` 又无条件给 `Origin: null` 回 `ACAO: null` + `ACAC: true`。
 * 两条叠加 ⇒ 本机任意页面（源站 `srcdoc` 沙箱页、`data:` 页都可以发 `Origin: null`）用
 * `/api/proxy?u=http://127.0.0.1:<port>/api/user/snapshot` 就能**读走用户数据**
 * （书架 / 书签 / 阅读偏好），`/api/sources/<id>/login-info`（无掩码）同理。
 *
 * ## 本轮口径（与任务书 §3 逐条对齐）
 * · **带 `Origin` 头**（任何跨源浏览器调用，含 `null`）⇒ 私网目标一律 **403**；
 * · **不带 `Origin`**（同源页面 / 服务端自己 `fetch`）⇒ **保持现状**，允许回环目标 ——
 *   `app.ts` 的段评接口就是自调 `http://127.0.0.1:${port}/api/proxy?…`（无 Origin），
 *   一刀切会把「本章说 / 段评详情」全部打死；
 * · **判定必须在 DNS 解析之后复核**：字符串匹配挡不住 `*.localtest.me` 这类
 *   「公网域名 ⇒ 解析到 127.0.0.1」的写法；
 * · `?dnsIp=`（源选项的「按 IP 直连」）是**实际连接地址**，必须与 URL 主机**一起判**，
 *   否则 `u=http://public.example/&dnsIp=127.0.0.1` 能绕过字符串判定。
 *
 * ## 为什么是纯函数 + 一张表
 * 判定口径要能被表单化单测逐条钉住（`proxy-private-guard.test.ts` 20+ 例，含全部绕过形态）。
 * 网络侧只多一个**带缓存的 DNS 复核**，判据仍只有上面这一份。
 *
 * ## 明确不在本判据里做的事
 * · **不改** `guardProxyUrl`（它仍负责「拼接坏链 / 非法 URL」的 400）；
 * · **不改** 上游请求的重试阶梯、超时、响应体、状态码（除新增的 403 分支）；
 * · **不防**「公网 host 302 到私网」的重定向型 SSRF —— 判据仍只有这一份
 *   （`crossOriginPrivateTarget`），但**接线多了一层**：`routes/proxy/guard.ts` 的
 *   `blockCrossOriginPrivateRedirects` 在拿到响应后拿 `HttpResponse.redirects` **逐跳**再问一次
 *   本判据（`#R18-P0-1`）。本文件不感知跳转链，也不复制第二份网段表。
 */
import { lookup as dnsLookup } from 'node:dns/promises';

export interface PrivateHostVerdict {
  /** 该主机是否属于「私网 / 回环 / 本机」 */
  private: boolean;
  /** 命中的网段或判据（日志与测试用；未命中为空串） */
  reason: string;
}

const PUBLIC: PrivateHostVerdict = { private: false, reason: '' };

/** `127.0.0.0/8` / `10/8` / `172.16/12` / `192.168/16` / `169.254/16` / `100.64/10` / `0.0.0.0/8` */
const IPV4_RANGES: ReadonlyArray<{ base: number; mask: number; label: string }> = [
  { base: 0x00000000, mask: 0xff000000, label: '0.0.0.0/8' },
  { base: 0x0a000000, mask: 0xff000000, label: '10.0.0.0/8' },
  { base: 0x64400000, mask: 0xffc00000, label: '100.64.0.0/10（CGNAT）' },
  { base: 0x7f000000, mask: 0xff000000, label: '127.0.0.0/8' },
  { base: 0xa9fe0000, mask: 0xffff0000, label: '169.254.0.0/16' },
  { base: 0xac100000, mask: 0xfff00000, label: '172.16.0.0/12' },
  { base: 0xc0a80000, mask: 0xffff0000, label: '192.168.0.0/16' },
];

/** 严格四位点分十进制（WHATWG 已把 `127.1` / `0x7f.0.0.1` / `2130706433` 规范成它） */
function parseIpv4(host: string): number | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

/** IPv6 → 8 个 hextet（`null` = 不是 IPv6）。支持 `::` 压缩与尾部内嵌 IPv4（`::ffff:127.0.0.1`） */
function expandIpv6(input: string): number[] | null {
  let s = input.trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  s = s.replace(/%.*$/, ''); // 区域 id（fe80::1%eth0）
  if (!s.includes(':')) return null;
  // 尾部内嵌 IPv4：`::ffff:127.0.0.1` ⇒ 换成两个 hextet 再走统一展开
  const lastColon = s.lastIndexOf(':');
  if (s.indexOf('.', lastColon) > lastColon) {
    const v4 = parseIpv4(s.slice(lastColon + 1));
    if (v4 === null) return null;
    s = `${s.slice(0, lastColon + 1)}${((v4 >>> 16) & 0xffff).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const all = [...head, ...tail];
  if (all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const missing = 8 - all.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const full = halves.length === 1 ? all : [...head, ...Array<string>(missing).fill('0'), ...tail];
  return full.map((g) => Number.parseInt(g, 16));
}

function ipv4Verdict(n: number): PrivateHostVerdict {
  for (const r of IPV4_RANGES) if ((n & r.mask) >>> 0 === r.base) return { private: true, reason: r.label };
  return PUBLIC;
}

/**
 * **纯主机判定**（唯一判据，表驱动单测的落点）。
 *
 * 入参应当是 `new URL(...).hostname`（IPv6 带方括号）或 DNS 返回的 IP 字面量；
 * 也兼容带尾点的 `localhost.` 与小写化前的 `LOCALHOST`。
 */
export function privateHostVerdict(hostname: string): PrivateHostVerdict {
  const rawHost = String(hostname ?? '').trim();
  if (!rawHost) return { private: true, reason: '主机为空' };
  // 去掉方括号（URL.hostname 的 IPv6 形态）与尾点（FQDN 绝对形式 `localhost.`）
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host) return { private: true, reason: '主机为空' };

  const v4 = parseIpv4(host);
  if (v4 !== null) return ipv4Verdict(v4);

  const v6 = expandIpv6(host);
  if (v6) {
    const [h0, h1, h2, h3, h4, h5, h6, h7] = v6 as [number, number, number, number, number, number, number, number];
    if (v6.every((x) => x === 0)) return { private: true, reason: '::（未指定地址）' };
    if (v6.slice(0, 7).every((x) => x === 0) && h7 === 1) return { private: true, reason: '::1' };
    // IPv4-mapped（::ffff:a.b.c.d）与 IPv4-translated（::ffff:0:a.b.c.d）
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
      const mapped = ((h6 << 16) | h7) >>> 0;
      const inner = ipv4Verdict(mapped);
      return inner.private
        ? { private: true, reason: `IPv4-mapped ${inner.reason}` }
        : { private: false, reason: '' };
    }
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
      const mapped = ((h6 << 16) | h7) >>> 0;
      const inner = ipv4Verdict(mapped);
      return inner.private
        ? { private: true, reason: `IPv4-translated ${inner.reason}` }
        : { private: false, reason: '' };
    }
    if ((h0 & 0xfe00) === 0xfc00) return { private: true, reason: 'fc00::/7（唯一本地地址）' };
    if ((h0 & 0xffc0) === 0xfe80) return { private: true, reason: 'fe80::/10（链路本地）' };
    return PUBLIC;
  }

  if (host === 'localhost' || host.endsWith('.localhost')) return { private: true, reason: 'localhost' };
  if (host.endsWith('.local')) return { private: true, reason: '.local（mDNS）' };
  return PUBLIC;
}

export interface ProxyTargetVerdict {
  /** 能否按 http(s) 解析成 URL。`false` ⇒ 交给既有的 400 分支，本判据不表态 */
  parseable: boolean;
  /** 目标是否落在私网 / 回环 */
  private: boolean;
  /** 规范化后的主机名（不可解析时为空串） */
  host: string;
  reason: string;
}

/** URL 级判定（**只做字符串层**；DNS 复核见 `crossOriginPrivateTarget`） */
export function proxyTargetVerdict(raw: string): ProxyTargetVerdict {
  const url = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return { parseable: false, private: false, host: '', reason: '' };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { parseable: false, private: false, host: '', reason: '' };
  }
  const host = parsed.hostname;
  if (!host) return { parseable: true, private: true, host: '', reason: '主机为空' };
  const v = privateHostVerdict(host);
  return { parseable: true, private: v.private, host, reason: v.reason };
}

export interface PrivateTargetCheck {
  blocked: boolean;
  host: string;
  reason: string;
}

export type DnsLookupFn = (host: string) => Promise<Array<{ address: string; family?: number }>>;

export interface CrossOriginPrivateTargetOptions {
  /** 注入点（单测用；默认 `node:dns` 的 `lookup(host,{all:true})`） */
  lookup?: DnsLookupFn;
  /** 注入点（单测用） */
  now?: () => number;
  /** 解析结果缓存时长（默认 60s） */
  ttlMs?: number;
}

const DEFAULT_DNS_TTL_MS = 60_000;
const DNS_CACHE_MAX = 500;
const dnsCache = new Map<string, { at: number; addrs: string[] }>();

/** 测试用：清掉进程级 DNS 缓存，避免用例之间互相污染 */
export function clearPrivateTargetDnsCache(): void {
  dnsCache.clear();
}

const defaultLookup: DnsLookupFn = async (host) => dnsLookup(host, { all: true, verbatim: true });

/**
 * **跨源请求的私网目标判定（含 DNS 复核）**。
 *
 * 调用方只需在「请求带 `Origin` 头」时问一次：
 *  · URL 主机字符串判定为私网 ⇒ 立刻 blocked（不发 DNS）；
 *  · 否则解析一次（60s 缓存），**任一**解析结果落在私网 ⇒ blocked
 *    （挡 `*.localtest.me` / `*.nip.io` 这类「公网域名 ⇒ 127.0.0.1」）；
 *  · 解析失败 ⇒ **不 blocked**（连不上时上游本来就会回 502，判据不替网络层下结论）。
 *
 * `dnsIp`（源选项「按 IP 直连」）是**实际连接地址**，给定时一并判定：
 * `u=http://public.example/&dnsIp=127.0.0.1` 与直接写回环地址等价。
 */
export async function crossOriginPrivateTarget(
  raw: string,
  dnsIp?: string,
  opts: CrossOriginPrivateTargetOptions = {},
): Promise<PrivateTargetCheck> {
  const target = proxyTargetVerdict(raw);
  if (!target.parseable) return { blocked: false, host: '', reason: '' };
  if (target.private) return { blocked: true, host: target.host, reason: target.reason };

  const ipLiteral = String(dnsIp ?? '').trim();
  if (ipLiteral) {
    const v = privateHostVerdict(ipLiteral);
    if (v.private) return { blocked: true, host: target.host, reason: `dnsIp ${ipLiteral}：${v.reason}` };
  }

  const now = opts.now ?? Date.now;
  const ttl = opts.ttlMs ?? DEFAULT_DNS_TTL_MS;
  const key = target.host.toLowerCase();
  const hit = dnsCache.get(key);
  let addrs: string[];
  if (hit && now() - hit.at < ttl) {
    addrs = hit.addrs;
  } else {
    const lookup = opts.lookup ?? defaultLookup;
    try {
      addrs = (await lookup(key)).map((a) => String(a.address));
    } catch {
      // 解析失败：不替网络层下结论（请求会自己失败成 502）；负缓存一份空结果，避免重复打 DNS
      dnsCache.set(key, { at: now(), addrs: [] });
      return { blocked: false, host: target.host, reason: '' };
    }
    if (dnsCache.size >= DNS_CACHE_MAX) dnsCache.clear();
    dnsCache.set(key, { at: now(), addrs });
  }
  for (const a of addrs) {
    const v = privateHostVerdict(a);
    if (v.private) return { blocked: true, host: target.host, reason: `解析到 ${a}：${v.reason}` };
  }
  return { blocked: false, host: target.host, reason: '' };
}

/** 请求是否来自「跨源浏览器调用」（带 `Origin` 头，含 `null`） */
export function isCrossOriginRequest(headers: Record<string, unknown>): boolean {
  return typeof headers.origin === 'string';
}
