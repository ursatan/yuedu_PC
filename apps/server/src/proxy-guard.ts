/**
 * `#968` `/api/proxy` 的 URL 守卫 + `#967` 的失败负缓存/主机短断路。
 *
 * 事故来源（2026-12-05 用户日志）：
 * ```
 * [proxy-fail] host=www.sudugu.orghttp … u=https://www.sudugu.orghttp://www.sudugu.org/files/cover/…
 * ```
 * 源规则把「站点地址」与「图片路径」拼错（`http://host` + `http://host/…`），
 * 我们却当真去发了一次必然失败的请求 —— 既浪费一次超时预算，也在日志里制造一条看似
 * 「站点坏了」的假信号。这里在发请求**之前**识别这类坏链，给一句人能看懂的话。
 *
 * 负缓存：同一 URL 在窗口内已失败过，就直接返回失败（不再等 10s 超时）；
 * 主机短断路：同一 host 在窗口内失败到阈值，后续该 host 一律快速失败（图片墙场景的关键）。
 */

export interface ProxyUrlGuardResult {
  ok: boolean;
  /** 规范化后的 URL（ok=false 时是原始值） */
  url: string;
  /** 不合法时的短原因（用于日志与响应） */
  reason?: string;
}

/**
 * 判据（宁缺毋滥，只拦**确定**是拼接错的）：
 *  1. 必须以 `http://` / `https://` 开头；
 *  2. `://` 在字符串中出现**超过一次** ⇒ 拼接坏链（`…orghttp://…`、`…https://a/https://b`）；
 *  3. `://` 之后的主机段里出现 `/` 之前就有 `http`（如 `hosthttp`）⇒ 同上；
 *  4. 主机为空 / 含空白。
 */
export function guardProxyUrl(raw: unknown): ProxyUrlGuardResult {
  const url = String(raw ?? '').trim();
  if (!url) return { ok: false, url, reason: '缺少 u 参数' };
  if (!/^https?:\/\//i.test(url)) return { ok: false, url, reason: '不是 http(s) 地址' };
  const schemeCount = url.match(/:\/\//g)?.length ?? 0;
  if (schemeCount > 1) {
    return { ok: false, url, reason: `URL 里出现 ${schemeCount} 处 "://"（源规则把两段地址拼在一起了）` };
  }
  try {
    const u = new URL(url);
    if (!u.hostname) return { ok: false, url, reason: '主机为空' };
    // `https:///x` 这类会被 WHATWG 解析成 host='x'（少一层斜杠的常见笔误）⇒ 要求真域名/IP/localhost
    if (!/\./.test(u.hostname) && !/^(localhost|127\.0\.0\.1|\[[0-9a-f:]+\])$/i.test(u.hostname)) {
      return { ok: false, url, reason: `主机名不像域名：${u.hostname}` };
    }
    if (/\s/.test(u.hostname)) return { ok: false, url, reason: '主机含空白字符' };
    return { ok: true, url };
  } catch {
    return { ok: false, url, reason: 'URL 解析失败' };
  }
}

export interface NegativeCacheOptions {
  /** 同 URL 失败后的静默窗口（默认 15 分钟） */
  urlTtlMs?: number;
  /** 同 host 失败计数窗口（默认 60s） */
  hostWindowMs?: number;
  /** 窗口内失败几次后短路该 host（默认 3） */
  hostFailThreshold?: number;
  /** host 短路持续多久（默认 5 分钟） */
  hostBlockMs?: number;
  now?: () => number;
}

export interface FailureGate {
  /** 记录一次失败 */
  noteFail(url: string): void;
  /** 记录一次成功（清掉该 host 的失败计数） */
  noteOk(url: string): void;
  /** 该 URL 是否在负缓存里 */
  urlBlocked(url: string): boolean;
  /** 该 host 是否被短路 */
  hostBlocked(url: string): boolean;
  /** 诊断读数 */
  stats(): { urls: number; blockedHosts: number };
}

export function createFailureGate(opts: NegativeCacheOptions = {}): FailureGate {
  const urlTtl = opts.urlTtlMs ?? 15 * 60_000;
  const hostWindow = opts.hostWindowMs ?? 60_000;
  const threshold = opts.hostFailThreshold ?? 3;
  const hostBlock = opts.hostBlockMs ?? 5 * 60_000;
  const now = opts.now ?? Date.now;

  const failedUrls = new Map<string, number>();
  const hostFails = new Map<string, number[]>();
  const hostBlockedUntil = new Map<string, number>();

  const hostOf = (url: string): string => {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return '';
    }
  };

  const prune = (): void => {
    const t = now();
    for (const [u, at] of failedUrls) if (t - at > urlTtl) failedUrls.delete(u);
    for (const [h, list] of hostFails) {
      const keep = list.filter((x) => t - x <= hostWindow);
      if (keep.length) hostFails.set(h, keep);
      else hostFails.delete(h);
    }
    for (const [h, until] of hostBlockedUntil) if (until <= t) hostBlockedUntil.delete(h);
  };

  return {
    noteFail(url) {
      const t = now();
      failedUrls.set(url, t);
      const h = hostOf(url);
      if (!h) return;
      const list = (hostFails.get(h) ?? []).filter((x) => t - x <= hostWindow);
      list.push(t);
      hostFails.set(h, list);
      if (list.length >= threshold) hostBlockedUntil.set(h, t + hostBlock);
      prune();
    },
    noteOk(url) {
      const h = hostOf(url);
      if (!h) return;
      hostFails.delete(h);
      hostBlockedUntil.delete(h);
      failedUrls.delete(url);
    },
    urlBlocked(url) {
      prune();
      return failedUrls.has(url);
    },
    hostBlocked(url) {
      prune();
      const h = hostOf(url);
      return Boolean(h) && (hostBlockedUntil.get(h) ?? 0) > now();
    },
    stats() {
      prune();
      return { urls: failedUrls.size, blockedHosts: hostBlockedUntil.size };
    },
  };
}
