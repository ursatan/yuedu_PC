/**
 * `#R14-P0-2` **源凭据只在同站注入**（`/api/proxy` 的第二个 P0）。
 *
 * ## 缺陷（R14 修前实测，见 `tmp/probe-proxy-p0.mts` 的修前输出）
 * `routes/proxy/get.ts` 把 `sourceProxyHeaders(sid)`（源的 Cookie / 登录头 / Referer / UA）
 * 原样当基底，**不校验目标 host 与源站的关系** ⇒ `?sid=<真实源>&u=<攻击者 host>` 把该源
 * 的 Cookie 直接送给第三方。
 *
 * ## 规则（任务书 §4）
 * 把 `sourceProxyHeaders(sid)` 的结果分两类：
 *  · **凭据类**：键名含 `cookie` / `authorization` / `token` / `login`（大小写不敏感）——
 *    对外发请求来说这些就是「我是谁」的证明（`Cookie`、`Authorization`、`X-Token`、`Login-Key`…）；
 *  · **非凭据类**：`Referer` / `User-Agent` / `Accept-Language` 等（防盗链需要，照常带）。
 * **凭据类只在 `sameSite(目标 host, 源站 host)` 为真时注入**；非同站则丢弃并打一条**限流** warn。
 *
 * `#R18-P0-2` **分层（用户已拍板，方案 A）**：`sourceProxyHeaders` 的结果里，凭据类键有两个来源 ——
 *  · 作者在源静态 `header` 规则里**显式声明**的（`declared`，纯 JSON 字面量、不可能夹带用户登录态）
 *    ⇒ **跨站保留**；作者要跨域带固定 token 只能这么写；
 *  · 登录头（`loadSourceLoginHeader`）+ jar Cookie（`getSourceCookies`）⇒ **跨站丢弃**（本文件原口径）。
 * 即「非同站图床绝不携带源站登录 Cookie」，但作者写死的常量不被误伤。
 * 不传 `declared` 的调用方行为与 R14 逐字一致。
 *
 * 为什么非凭据类必须照常：源站图的防盗链靠 `Referer`，UA 也常被校验；丢了它们
 * 会让「异站图床」整批 403 —— 那是把安全修复变成功能回归。
 *
 * `#943` 的 `pan=1` 网盘 Cookie **不经过本函数**（按平台取，不按 sid），因此不受影响。
 *
 * ## 观测面（本轮唯一新增的日志）
 * 丢弃时打一条限流 `console.warn`：每 host **每 60s 最多 5 条**（形态照抄
 * `proxy-failure-log.ts` 的滑动窗口采样器）。目的：以后排查「某源图片突然 403」时，
 * 能一眼看出是「凭据被按同站规则丢了」，而不是源站坏了。
 * 行格式固定（字段顺序不可改，便于 grep）：
 * `[proxy-cred] host=<目标 host> sid=<源 id> dropped=<键1,键2> reason=not-same-site srcSite=<源站 host> u=<URL 前 110>`
 */
import { hostOf, maskUrlQuery } from './proxy-failure-log';
import { sameSite } from './site-same';

/**
 * 凭据类键的判定：键名里出现 `cookie` / `authorization` / `token` / `login` 之一。
 *
 * 为什么用「包含」而不是白名单：源 header 规则里的键名千奇百怪
 * （`X-Login-Token`、`authorization`、`Cookie`、`x-token`），白名单必然漏；
 * 反过来「多丢一个非凭据键」只会少带一个头，不会造成越权（保守方向正确）。
 */
export function isCredentialHeaderName(name: string): boolean {
  return /(cookie|authorization|token|login)/i.test(String(name ?? ''));
}

export interface CredentialDropInput {
  /** 目标主机（`URL.host`，含端口） */
  host: string;
  /** 源 id（可为空：调用方没带 sid 时不会有待丢的键） */
  sid?: string;
  /** 被丢弃的键名 */
  keys: string[];
  /** 源站主机 */
  siteHost: string;
  /** 目标 URL（截断后进日志） */
  url: string;
}

export interface CredentialDropSamplerOptions {
  windowMs?: number;
  maxPerHost?: number;
  /** 注入口（单测用） */
  now?: () => number;
}

/** 一行（含前缀）的稳定格式；字段顺序固定。 */
export function formatCredentialDrop(input: CredentialDropInput): string {
  return (
    `[proxy-cred] host=${input.host || '-'} sid=${input.sid || '-'} dropped=${input.keys.join(',')}` +
    ` reason=not-same-site srcSite=${input.siteHost || '-'} u=${maskUrlQuery(input.url).slice(0, 110)}`
  );
}

/** 按 host 的滑动窗口限速器；`note()` 返回要打印的行，被丢弃时返回 `null`。 */
export function createCredentialDropSampler(opts: CredentialDropSamplerOptions = {}) {
  const windowMs = opts.windowMs ?? 60_000;
  const maxPerHost = opts.maxPerHost ?? 5;
  const now = opts.now ?? Date.now;
  const seen = new Map<string, number[]>();

  return {
    note(input: CredentialDropInput): string | null {
      const key = input.host || '-';
      const t = now();
      const recent = (seen.get(key) ?? []).filter((at) => t - at < windowMs);
      recent.push(t);
      seen.set(key, recent);
      if (recent.length > maxPerHost) return null;
      return formatCredentialDrop(input);
    },
  };
}

/** 进程级单例（`/api/proxy` 用）。 */
export const credentialDropSampler = createCredentialDropSampler();

export interface CredentialScopeInput {
  /** `sourceProxyHeaders(sid)` 的结果（**不改原对象**） */
  headers: Record<string, string>;
  /**
   * `#R18-P0-2` **作者在源静态 `header` 规则里显式声明的凭据类键名**（原大小写，
   * 见 `proxy-source-headers.ts` 的 `declared`）。
   *
   * 命中 `declared` 的键 = 作者写死的**常量**（静态 JSON 字面量，不可能夹带用户登录态）⇒
   * **跨站保留**；不传 ⇒ 行为与 R14 **逐字一致**（所有凭据类键跨站一律丢）。
   */
  declared?: readonly string[];
  /** 实际要请求的目标 URL */
  targetUrl: string;
  /** 源站地址（`originOf(bookSourceUrl / sourceUrl)`） */
  siteUrl: string;
  sid?: string;
  /** 注入口（单测用；默认 `console.warn`） */
  warn?: (line: string) => void;
  /** 注入口（单测用；默认进程级采样器） */
  sampler?: { note(input: CredentialDropInput): string | null };
}

export interface CredentialScopeResult {
  /** 可直接当请求头的对象（非同站时已剔除凭据类键；同站时就是入参那份） */
  headers: Record<string, string>;
  /** 被丢弃的键名（空数组 = 没有丢） */
  dropped: string[];
}

/**
 * 唯一接线点：非同站 ⇒ 剔除凭据类键 + 一条限流 warn；同站 ⇒ 原样返回。
 * **不改变任何非凭据键**（Referer / UA / Accept-Language…），也不改上游状态码/响应体。
 *
 * `#R18-P0-2`：`declared` 里的键算「作者声明的常量」⇒ 跨站也保留；不传 ⇒ R14 行为逐字不变。
 */
export function scopeProxyCredentialHeaders(input: CredentialScopeInput): CredentialScopeResult {
  const keys = Object.keys(input.headers ?? {}).filter(isCredentialHeaderName);
  if (!keys.length) return { headers: input.headers, dropped: [] };
  if (sameSite(input.targetUrl, input.siteUrl)) return { headers: input.headers, dropped: [] };

  const declared = new Set((input.declared ?? []).map((k) => String(k)));
  const dropped = keys.filter((k) => !declared.has(k));
  // 全部是作者声明的常量 ⇒ 没有要丢的键，也就没有 warn（观测面只在「真的丢了」时出现）
  if (!dropped.length) return { headers: input.headers, dropped: [] };

  const kept: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers)) {
    if (!isCredentialHeaderName(k) || declared.has(k)) kept[k] = v;
  }

  const sampler = input.sampler ?? credentialDropSampler;
  const line = sampler.note({
    host: hostOf(input.targetUrl) || '-',
    ...(input.sid ? { sid: input.sid } : {}),
    keys: dropped,
    siteHost: hostOf(input.siteUrl) || '-',
    url: input.targetUrl,
  });
  if (line) (input.warn ?? ((l: string) => console.warn(l)))(line);
  return { headers: kept, dropped };
}
