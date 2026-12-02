/**
 * `#913` catvod 站点兼容补丁（只修**站点侧已变更、脚本侧尚未更新**的已知断裂点）。
 *
 * ## 为什么需要这一层
 * catvod 蜘蛛是第三方脚本，站点改接口后脚本不会自动更新。用户导入的是**导入时的脚本快照**
 * （`_ruleText`），重新导入前一直用旧逻辑。若断裂点在「请求怎么发」这一层（而不是解析），
 * 引擎可以做一次可证实的最小修复，而不必把整份脚本替换掉。
 *
 * ## 本文件当前只有一条：ikanbot 详情接口的 token
 * 实测（2026-12-01）：
 * - 页面 `<input id="e_token">` 与 `<input id="current_id">` 一起算出一个**每页不同**的
 *   `v_tks`，详情接口 `/api/getResN?videoId=…&mtype=…&token=…` 只认这个值；
 * - 上游脚本（本地与 dxawi 远程同一份）写死 `token=9109590b…` ⇒ 接口回
 *   `{"state":-401,"message":"unauthorized","data":{}}`；
 * - 脚本随后读 `data.list` 得到 `undefined`，`for (const l of list)` 抛
 *   `list is not iterable` —— 用户看到的「catvod 详情失败」就是这个。
 *
 * 修法：**只替换 token（和页面给的 mtype）**，脚本自己的字段解析保持原样。
 * 页面响应会顺手回收 token（`harvestIkanbotPage`），所以正常情况下不额外多一次请求。
 *
 * ⚠️ 只处理 ikanbot 主机；其它站点一律原样返回，不做任何猜测。
 */

/** 上游脚本写死的旧 token（只有它还留在 URL 上时才修复；脚本自己算对后自动让过） */
export const IKANBOT_STALE_TOKEN = '9109590b194731fde643ce27924fcf6f';

/** 移动 UA / 首页 Referer 在部分出口会被 Cloudflare 403；页面本身是桌面结构（实测选择器一致） */
export const IKANBOT_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const TOKEN_TTL_MS = 10 * 60_000;
const CACHE_MAX = 64;

interface CachedToken {
  token: string;
  mtype: string;
  at: number;
}

const tokenCache = new Map<string, CachedToken>();

export interface CatvodHttpResponseLike {
  status: number;
  body: string | ArrayBuffer;
}

export interface CatvodHttpLike {
  request(
    url: string,
    opts?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal },
  ): Promise<CatvodHttpResponseLike>;
}

export interface CatvodRequestPatchInput {
  url: string;
  method: string;
  headers?: Record<string, string>;
  http: CatvodHttpLike;
  signal?: AbortSignal;
}

export interface CatvodRequestPatchOutput {
  url: string;
  headers?: Record<string, string>;
}

function bodyText(body: string | ArrayBuffer): string {
  if (typeof body === 'string') return body;
  try {
    return new TextDecoder().decode(body);
  } catch {
    return '';
  }
}

function parseInputValue(html: string, id: string): string {
  const re = new RegExp(`<input[^>]*\\bid=["']${id}["'][^>]*>`, 'i');
  const tag = re.exec(html)?.[0] ?? '';
  const v = /\bvalue=["']([^"']*)["']/i.exec(tag);
  return v?.[1] ?? '';
}

/** 从详情页 HTML 取 token 计算所需的三个值（缺 e_token/current_id 时视为页面不可用） */
export function parseIkanbotPage(
  html: string,
): { currentId: string; eToken: string; mtype: string } | undefined {
  const eToken = parseInputValue(html, 'e_token');
  const currentId = parseInputValue(html, 'current_id');
  if (!eToken || !currentId) return undefined;
  return { currentId, eToken, mtype: parseInputValue(html, 'mtype') };
}

/**
 * 页面里的 `v_tks` 算法（`play_new.js` 的 `get_tks`）：
 * 取 `current_id` 末 4 位作步长索引；第 d 位 ⇒ 从滚动串里跳过 `d % 3 + 1` 个字符后取 8 个。
 * 例：current_id=`1032566`、e_token=`r3me7afe2d10dib0bd9d6acd6b15984r376cbaa4`
 * ⇒ `e7afe2d1b0bd9d6ad6b15984376cbaa4`（实测可用）。
 */
export function deriveIkanbotToken(currentId: string, eToken: string): string {
  const tail = String(currentId ?? '').slice(-4);
  let rest = String(eToken ?? '');
  if (!tail || !rest) return '';
  const out: string[] = [];
  for (const ch of tail) {
    const d = Number.parseInt(ch, 10);
    if (!Number.isFinite(d)) return '';
    const start = (d % 3) + 1;
    out.push(rest.slice(start, start + 8));
    rest = rest.slice(start + 8);
  }
  return out.join('');
}

function remember(videoId: string, token: string, mtype: string): void {
  if (tokenCache.size >= CACHE_MAX) {
    const oldest = tokenCache.keys().next().value;
    if (oldest) tokenCache.delete(oldest);
  }
  tokenCache.set(videoId, { token, mtype, at: Date.now() });
}

function recall(videoId: string): CachedToken | undefined {
  const hit = tokenCache.get(videoId);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TOKEN_TTL_MS) {
    tokenCache.delete(videoId);
    return undefined;
  }
  return hit;
}

/** 清空（单测用；生产不需要） */
export function resetIkanbotTokenCache(): void {
  tokenCache.clear();
}

export function isIkanbotHost(hostname: string): boolean {
  return /^(www\.)?ikanbot\.com$/i.test(String(hostname ?? ''));
}

/**
 * 页面响应回收：脚本自己请求了详情页时，顺手把 token 算好缓存起来，
 * 后面的接口请求就不用再拉一次页面。
 */
export function harvestIkanbotPage(url: string, body: string | ArrayBuffer): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (!isIkanbotHost(u.hostname) || !/^\/play\//.test(u.pathname)) return;
  const videoId = u.pathname.split('/').filter(Boolean)[1] ?? '';
  if (!videoId) return;
  const page = parseIkanbotPage(bodyText(body));
  if (!page) return;
  const token = deriveIkanbotToken(page.currentId || videoId, page.eToken);
  if (token) remember(videoId, token, page.mtype);
}

/** 请求前的 URL/头修复；不是 ikanbot 的目标就不动 */
export async function repairCatvodRequest(input: CatvodRequestPatchInput): Promise<CatvodRequestPatchOutput> {
  const method = String(input.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };

  let u: URL;
  try {
    u = new URL(input.url);
  } catch {
    return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
  }
  if (!isIkanbotHost(u.hostname)) return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };

  // 详情页：实测同一出口下
  //   桌面 UA + 无 Referer ⇒ 200；桌面 UA + 首页 Referer ⇒ 403；移动 UA ⇒ 403。
  // 脚本自身带的是 `referer: https://www.ikanbot.com`（首页），必须去掉。
  if (/^\/play\//.test(u.pathname)) {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.headers ?? {})) {
      if (k.toLowerCase() === 'referer') continue;
      headers[k] = v;
    }
    headers['User-Agent'] = IKANBOT_DESKTOP_UA;
    return { url: input.url, headers };
  }

  if (u.pathname !== '/api/getResN') return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
  const token = u.searchParams.get('token') ?? '';
  if (token && token !== IKANBOT_STALE_TOKEN) {
    return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
  }
  const videoId = u.searchParams.get('videoId') ?? '';
  if (!videoId) return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };

  let hit = recall(videoId);
  if (!hit) {
    const pageUrl = `https://www.ikanbot.com/play/${encodeURIComponent(videoId)}`;
    try {
      const res = await input.http.request(pageUrl, {
        headers: { 'User-Agent': IKANBOT_DESKTOP_UA },
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (res.status >= 400) return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
      const page = parseIkanbotPage(bodyText(res.body));
      if (!page) return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
      const derived = deriveIkanbotToken(page.currentId || videoId, page.eToken);
      if (!derived) return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
      remember(videoId, derived, page.mtype);
      hit = recall(videoId);
    } catch {
      return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };
    }
  }
  if (!hit) return { url: input.url, ...(input.headers ? { headers: input.headers } : {}) };

  u.searchParams.set('token', hit.token);
  if (hit.mtype) u.searchParams.set('mtype', hit.mtype);
  return { url: u.toString(), ...(input.headers ? { headers: input.headers } : {}) };
}
