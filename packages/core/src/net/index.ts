/**
 * 网络层（Node-only）
 *
 * 实现 contract/engine.ts 的 HttpClient：基于全局 fetch。
 * 支持：方法 / 自定义头 / 请求体 / 超时中断 / charset 解码（gbk/gb2312）/ 重定向跟随 /
 * 二进制响应（responseType: 'arraybuffer'）。
 *
 * ── 网络护栏（缺陷类T，2026-09-21 新增）─────────────────────────────────────────────
 * **背景（用户实测报告）**：跑全量基线时「占满全部网络带宽 → 同局域网其它设备卡死无法上网」，
 * 且伴随服务端 60s 超时暴增。取证后确认三条独立成因：
 *   ① 此前是**裸 `fetch()`**：没有 Agent、没有连接上限、没有并发上限 —— undici 默认对单 origin
 *      的连接数不设上限，一次扇出就能开上百个 socket → **路由器 NAT/连接表被打满**，
 *      同局域网所有设备一起受影响（这就是「其它设备上不了网」的机制，不是"带宽被下满"那么简单）；
 *   ② **无界扇出**：`engine.detail` 的目录多页分支用 `Promise.all(nextUrls.map(fetchPage))`，
 *      源返回 N 个下一页就并发 N 个请求；
 *   ③ **整包下载媒体**：音视频源的 `java.get(媒体URL)` 会把整个 MP3/MP4 拉下来（可达数十 MB），
 *      而我们只需要 URL/元信息 —— 这是真正的"带宽被吃满"的主因。
 *
 * **护栏内容**（全部可用环境变量调整；默认值即"安全默认"）：
 *   | 环境变量 | 默认 | 作用 |
 *   |---|---|---|
 *   | `YUEDU_NET_MAX_CONCURRENT` | 6 | 全局同时在飞的请求数上限（socket 上限） |
 *   | `YUEDU_NET_MAX_PER_HOST` | 2 | 单主机同时在飞上限（避免打单站） |
 *   | `YUEDU_NET_LINK_MBPS` | 100 | 用户线路带宽（Mbps）；护栏取 **30%** |
 *   | `YUEDU_NET_MAX_BPS` | — | 直接指定字节/秒上限，覆盖上面那条 |
 *   | `YUEDU_NET_MAX_BODY_MB` | 8 | 单个响应体上限（超过则截断 + 留痕） |
 *
 * 为什么默认按「线路 100Mbps 的 30%」而不是写死字节数：用户要求「不超过 30%」，
 * 而"30% 的绝对带宽"取决于用户线路（100M/500M/1000M 差 10 倍）。所以给两个旋钮：
 * 有线路参数就设 `YUEDU_NET_LINK_MBPS`，没有就直接设 `YUEDU_NET_MAX_BPS`。
 */

import type { HttpClient, HttpRequestOptions, HttpResponse } from '../contract/engine';

/**
 * 网络错误 → 可读原因（#85 错误分级）。
 *
 * 为什么必须做：基线实测 557 源里 **42 个**报 `NETWORK@request: fetch failed` —— 这句
 * 「fetch failed」把四种完全不同的情况混成一句，导致「站点侧不可控」的误判反复出现。
 * 实测归因（`scripts/dbg-net.mjs --class fetchfailed`）：
 *   · `ENOTFOUND/ENOENT`（域名已失效）· `CERT_HAS_EXPIRED` / `ERR_TLS_CERT_ALTNAME_INVALID`
 *   · `ECONNREFUSED` / `ECONNRESET` / `UND_ERR_CONNECT_TIMEOUT`
 * 这些**都是站点侧**，但只有把原因写出来才能一眼判定，而不是去查引擎。
 */
const NET_ERROR_REASONS: Record<string, string> = {
  ENOTFOUND: 'DNS 解析失败（域名可能已失效）',
  ENOENT: 'DNS 解析失败（域名可能已失效）',
  EAI_AGAIN: 'DNS 暂时不可用（可重试）',
  ECONNREFUSED: '连接被拒绝（端口未开放）',
  ECONNRESET: '连接被重置',
  ETIMEDOUT: '连接超时',
  UND_ERR_CONNECT_TIMEOUT: '连接超时',
  UND_ERR_HEADERS_TIMEOUT: '响应头超时',
  UND_ERR_BODY_TIMEOUT: '响应体超时',
  UND_ERR_SOCKET: '连接中断',
  CERT_HAS_EXPIRED: 'TLS 证书已过期（站点证书问题）',
  ERR_TLS_CERT_ALTNAME_INVALID: 'TLS 证书域名不匹配（站点证书问题）',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'TLS 自签名证书（站点证书问题）',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'TLS 证书链无法验证（站点证书问题）',
  ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED: 'TLS 证书签名算法不受支持',
  EPROTO: 'TLS/协议错误',
  ERR_INVALID_URL: 'URL 非法',
  ERR_NETWORK_CHANGED: '网络中断/切换',
  ERR_INTERNET_DISCONNECTED: '本机网络断开',
  ENETUNREACH: '网络不可达',
  ECONNABORTED: '连接被中止',
};

/** 把 fetch 抛出的错误转成一行可读原因（保留原始 code 便于再分类） */
export function describeNetworkError(e: unknown, timeoutMs?: number): string {
  const err = e as Error & { cause?: { code?: string; message?: string }; code?: string };
  const code = err?.cause?.code ?? err?.code ?? '';
  if (code && NET_ERROR_REASONS[code]) return NET_ERROR_REASONS[code] as string;
  const msg = String(err?.cause?.message ?? err?.message ?? e);
  if (/abort/i.test(err?.name ?? '') || /aborted/i.test(msg)) {
    return timeoutMs ? `请求超时（>${timeoutMs}ms）` : '请求被中断/超时';
  }
  // 把内层 cause 的文本也带出来（否则只剩一句 "fetch failed"）
  const causeMsg = String(err?.cause?.message ?? '');
  if (/fetch failed/i.test(msg) && causeMsg) return `请求失败（${causeMsg}）`;
  return code ? `${code}${msg && msg !== code ? `：${msg}` : ''}` : msg;
}

/* ────────────────────────────── 护栏实现 ────────────────────────────── */

function envInt(name: string, def: number): number {
  const raw = process.env[name];
  if (raw == null || raw === '') return def;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : def;
}

export interface NetGuardConfig {
  /** 全局同时在飞上限（= socket 上限） */
  maxConcurrent: number;
  /** 单主机同时在飞上限 */
  maxPerHost: number;
  /** 全局字节/秒上限（令牌桶速率） */
  maxBytesPerSec: number;
  /** 单响应体上限（字节）；超过则截断并留痕 */
  maxBodyBytes: number;
}

/** 护栏配置（可在运行时被 `configureNetGuard` 覆盖；测试与内嵌实例用它） */
let guardConfig: NetGuardConfig | null = null;

/** 组装默认护栏：线路 100Mbps 的 **30%**（用户要求），可用环境变量调整 */
export function defaultNetGuardConfig(): NetGuardConfig {
  const linkMbps = envInt('YUEDU_NET_LINK_MBPS', 100);
  const thirtyPercentBps = Math.max(16 * 1024, Math.floor((linkMbps * 1_000_000) / 8 * 0.3));
  return {
    maxConcurrent: envInt('YUEDU_NET_MAX_CONCURRENT', 6),
    maxPerHost: envInt('YUEDU_NET_MAX_PER_HOST', 2),
    maxBytesPerSec: envInt('YUEDU_NET_MAX_BPS', thirtyPercentBps),
    maxBodyBytes: envInt('YUEDU_NET_MAX_BODY_MB', 8) * 1024 * 1024,
  };
}

/** 当前生效的护栏（首次访问时按环境变量初始化） */
export function netGuardConfig(): NetGuardConfig {
  guardConfig ??= defaultNetGuardConfig();
  return guardConfig;
}

/** 覆盖护栏（测试/特殊实例用）。传 `null` 恢复按环境变量重建。 */
export function configureNetGuard(cfg: Partial<NetGuardConfig> | null): NetGuardConfig {
  guardConfig = cfg === null ? defaultNetGuardConfig() : { ...netGuardConfig(), ...cfg };
  return guardConfig;
}

/**
 * 并发计数器（FIFO）。用于「全局在飞」与「单主机在飞」两级限流。
 *
 * 为什么要 FIFO 而不是随便放行：加上限后若乱序放行，先到的请求可能被后来的挤到队尾，
 * 表现为「同一批请求里有的秒回、有的等很久」——FIFO 下耗时更可预期，也更好复现问题。
 */
class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  constructor(private readonly max: () => number) {}

  async acquire(): Promise<void> {
    if (this.active < this.max()) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active++;
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    this.waiters.shift()?.();
  }
}

/** 全局在飞 */
const globalSem = new Semaphore(() => netGuardConfig().maxConcurrent);
/** 单主机在飞（按 host 隔离；条目不回收，量级 = 语料主机数，可忽略） */
const hostSems = new Map<string, Semaphore>();
function hostSem(host: string): Semaphore {
  let s = hostSems.get(host);
  if (!s) {
    s = new Semaphore(() => netGuardConfig().maxPerHost);
    hostSems.set(host, s);
  }
  return s;
}

/**
 * 全局令牌桶：**唯一**的带宽闸门。
 *
 * 语义：取到令牌才允许把这段字节读进来。速率 = `maxBytesPerSec`，桶容量 = 速率的 1/4
 * （下限 64KB）——容量不能太大，否则「一秒钟的突发」就能把线路打满，失去限速意义。
 */
class TokenBucket {
  private tokens = 0;
  private last = Date.now();
  private waiters: Array<{ need: number; resolve: () => void }> = [];

  private refill(): void {
    const now = Date.now();
    const rate = netGuardConfig().maxBytesPerSec;
    this.tokens = Math.min(capacityOf(rate), this.tokens + ((now - this.last) / 1000) * rate);
    this.last = now;
  }

  async take(bytes: number): Promise<void> {
    const rate = netGuardConfig().maxBytesPerSec;
    // 单块就超过桶容量时按容量放行（否则永远取不满 → 死等）；下一块会自然被限速
    const need = Math.min(bytes, capacityOf(rate));
    for (;;) {
      this.refill();
      if (this.tokens >= need) {
        this.tokens -= need;
        return;
      }
      const miss = need - this.tokens;
      const waitMs = Math.max(5, Math.ceil((miss / rate) * 1000));
      await new Promise<void>((resolve) => {
        this.waiters.push({ need, resolve });
        setTimeout(() => {
          const i = this.waiters.findIndex((w) => w.resolve === resolve);
          if (i >= 0) {
            this.waiters.splice(i, 1);
            resolve();
          }
        }, waitMs);
      });
    }
  }
}
function capacityOf(rate: number): number {
  return Math.max(64 * 1024, Math.floor(rate / 4));
}
const bucket = new TokenBucket();

/** 网络护栏统计（诊断/测试用；`scripts/dbg-net.mjs` 与回归测试都读它） */
export const netStats = {
  requests: 0,
  peakInFlight: 0,
  inFlight: 0,
  bytes: 0,
  truncated: 0,
  throttledMs: 0,
};
export function resetNetStats(): void {
  netStats.requests = 0;
  netStats.peakInFlight = 0;
  netStats.inFlight = 0;
  netStats.bytes = 0;
  netStats.truncated = 0;
  netStats.throttledMs = 0;
}

function warnOnce(key: string, msg: string): void {
  const seen = (warnOnce as unknown as { seen?: Set<string> }).seen ?? ((warnOnce as unknown as { seen?: Set<string> }).seen = new Set<string>());
  if (seen.has(key)) return;
  seen.add(key);
  console.warn(`[net-guard] ${msg}`);
}

/** 读响应体：**流式**读取 + 令牌桶限速 + 体积上限（替代直接 arrayBuffer()） */
async function readBodyLimited(res: Response, maxBodyBytes: number, url: string): Promise<{ buf: Uint8Array; truncated: boolean }> {
  const body = res.body;
  if (!body) return { buf: new Uint8Array(0), truncated: false };
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      const t0 = Date.now();
      await bucket.take(value.length);
      netStats.throttledMs += Date.now() - t0;
      const room = maxBodyBytes - total;
      if (value.length >= room) {
        chunks.push(value.subarray(0, Math.max(0, room)));
        total += Math.max(0, room);
        truncated = true;
        // 截断即停：**不再继续读**（这才是省带宽的关键 —— 媒体大包不该整包拉下来）
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        break;
      }
      chunks.push(value);
      total += value.length;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  netStats.bytes += total;
  if (truncated) {
    netStats.truncated++;
    warnOnce(
      `body:${new URL(url, 'http://x').host}`,
      `响应体超过上限 ${(maxBodyBytes / 1048576).toFixed(0)}MB，已截断（${url.slice(0, 120)}）——` +
        `如需完整响应请调大 YUEDU_NET_MAX_BODY_MB`,
    );
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return { buf: out, truncated };
}

export function createHttpClient(_defaultHeaders: Record<string, string> = {}): HttpClient {
  return {
    async request(url: string, opts: HttpRequestOptions = {}): Promise<HttpResponse> {
      const controller = new AbortController();
      const timer = opts.timeout ? setTimeout(() => controller.abort(), opts.timeout) : undefined;
      const cfg = netGuardConfig();
      let host = '';
      try {
        host = new URL(url).host;
      } catch {
        host = url.slice(0, 40);
      }
      const hostGate = hostSem(host);
      // 两级闸门：先全局（socket 上限），再单主机（不打单站）——顺序固定避免死锁
      await globalSem.acquire();
      netStats.inFlight++;
      netStats.requests++;
      netStats.peakInFlight = Math.max(netStats.peakInFlight, netStats.inFlight);
      try {
        await hostGate.acquire();
      } catch (e) {
        globalSem.release();
        netStats.inFlight--;
        throw e;
      }
      try {
        const res = await fetch(url, {
          method: opts.method ?? 'GET',
          headers: opts.headers,
          body: opts.body as BodyInit | undefined,
          redirect: 'follow',
          signal: controller.signal,
        });

        const headers: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          headers[k] = v;
        });
        // Set-Cookie 可能有多条（forEach 会按规范逗号合并，而 Expires 里也有逗号）——
        // 用 getSetCookie() 取原始多值，换行分隔供 cookie jar 逐条解析
        const setCookies = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.();
        if (setCookies?.length) headers['set-cookie'] = setCookies.join('\n');

        const finalUrl = res.url || url;
        // 体积上限：`arraybuffer`（媒体/二进制）场景给足 4 倍（但要**显式** opt-in），文本类用默认
        const maxBody = opts.maxBodyBytes ?? (opts.responseType === 'arraybuffer' ? cfg.maxBodyBytes * 4 : cfg.maxBodyBytes);
        const { buf, truncated } = await readBodyLimited(res, maxBody, finalUrl);

        if (opts.responseType === 'arraybuffer') {
          // `out` 是**恰好 total 字节**的新分配缓冲（无多余容量），可直接取底層 ArrayBuffer
          return {
            status: res.status,
            headers,
            body: buf.buffer as ArrayBuffer,
            url: finalUrl,
            ...(truncated ? { truncated: true } : {}),
          };
        }

        let bodyText: string;
        if (opts.charset && !/utf-?8/i.test(opts.charset)) {
          bodyText = new TextDecoder(opts.charset).decode(buf);
        } else {
          // 字符集自动检测（对齐浏览器/Legado okhttp 语义）：
          //   ① Content-Type charset → ② 页面 <meta charset>/<meta http-equiv> 嗅探 → ③ UTF-8
          // 大量中文老站（GBK/GB2312）Content-Type 不带 charset，只在本页 meta 里声明——
          // 不做检测会整页乱码（选择器/CSS 全失效）。
          const ctCharset = /charset=["']?([\w-]+)/i.exec(headers['content-type'] ?? '')?.[1];
          let cs = opts.charset ?? ctCharset;
          if (!cs) {
            const head = new TextDecoder('latin1').decode(buf.slice(0, 2048));
            cs =
              /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ??
              /charset=([\w-]+)/i.exec(head)?.[1];
          }
          try {
            bodyText = new TextDecoder(cs ?? 'utf-8').decode(buf);
          } catch {
            bodyText = new TextDecoder('utf-8').decode(buf);
          }
        }
        return { status: res.status, headers, body: bodyText, url: finalUrl, ...(truncated ? { truncated: true } : {}) };
      } catch (e) {
        // 网络失败必须**带上可读原因**（别让上层只看到 `fetch failed`）——见 describeNetworkError 注释
        const reason = describeNetworkError(e, opts.timeout);
        const wrapped = new Error(reason) as Error & { cause?: unknown; code?: string };
        wrapped.cause = e;
        wrapped.code = 'NETWORK';
        throw wrapped;
      } finally {
        if (timer) clearTimeout(timer);
        hostGate.release();
        globalSem.release();
        netStats.inFlight--;
      }
    },
  };
}

/**
 * URL 绝对化：相对地址基于 baseUrl 解析；绝对地址原样返回；空串回退 baseUrl。
 * 对齐 Legado NetworkUtils.getAbsoluteURL（处理 data: 与相对路径）。
 */
export function resolveUrl(base: string | undefined, url: string): string {
  const u = (url ?? '').trim();
  if (!u) return base ?? '';
  if (/^(data:|javascript:|mailto:)/i.test(u)) return u;
  // ⚠️ **已是绝对 URL → 原样返回，绝不走 `new URL()`**（2026-09-16 修）。
  //
  // 为什么关键：书源常把「请求选项」当尾巴直接拼在 URL 后面
  // （`<url>,{"method":"GET","headers":{...}}`，对齐 Legado AnalyzeUrl 的 UrlOption 语法）。
  // 过一遍 `new URL()` 会按 WHATWG 路径规则把尾巴里的 `"` 编码成 `%22`（而 `{`/`}` 不动）
  // → 尾巴不再是合法 JSON → 选项解析失败 → 请求缺必要 header。
  // 实测症状：全免漫画搜索能拿到 bookUrl（含 m-request-id 签名头），但目录为空
  // （detail 请求少了签名头，接口返回不可用数据）。
  // Legado `NetworkUtils.getAbsoluteURL` 同样对绝对 URL 直接 return。
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
  if (u.startsWith('//')) {
    // 协议相对：借用 base 的 scheme（Legado 同语义）
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(base ?? '')?.[1];
    return `${scheme ?? 'https'}:${u}`;
  }
  try {
    return new URL(u, base || undefined).href;
  } catch {
    return u;
  }
}

export { findChromium, findFullChromium, isHeadlessShell, buildDumpDomArgs, syncRenderHtml, renderLayerInfo } from './render';
export type { SyncRenderOptions } from './render';
export { prepareUrl, prepareRequest, splitUrlOptions, URL_PREP_SOURCE } from './url-prep';
export type { PreparedUrl, PreparedRequest, UrlOptionLike } from './url-prep';
export { harvestHosts, hostMatches, pickLoginCookies } from './login-hosts';
export type { HarvestCookie } from './login-hosts';
