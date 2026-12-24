/**
 * drpy `lazy:'js:…'` 执行器（`#891` C3）
 *
 * ## 它是什么
 * drpy 规则里 `lazy` 字段是一段**任意 JS 片段**，用来把「播放页地址 / 加密串」变成直链。
 * 真实样本（`007影视.js`）：
 * ```js
 * js:var html=JSON.parse(request(input).match(/r player_.*?=(.*?)</)[1]);
 *     var url=html.url;
 *     if(html.encrypt=='1') url=unescape(url);
 *     else if(html.encrypt=='2') url=unescape(base64Decode(url));
 *     if(/m3u8|mp4/.test(url)) input=url;
 *     else input={jx:0,url:'https://<host>/jiexi/?url='+url,parse:1,header:...};
 * ```
 * 约定：入口变量是 `input`，脚本通常**改写 `input`**作为输出（不是 `result`），
 * 所以两者都要回读，优先 `result`（有些规则用它）。
 *
 * ## 注入的 API（drpy lazy 生态常用集合）
 * `request(url)` → 同步字符串 · `pdfh/pdfa` · `unescape`/`base64Decode`/`base64Encode`
 * · `log()`（吞掉，避免海量日志）· 标准 JSON/Math/encodeURIComponent 等。
 *
 * ## 安全
 * 和 drpy 规则解析同一套：`node:vm` + 无 require/process + `codeGeneration:false` + 2 秒超时。
 * ⚠️ 这仍不是绝对隔离（vm 不是安全边界）；完整 worker 化见 C3 后续。
 */
import { runInNewContext } from 'node:vm';

export interface LazyResult {
  ok: boolean;
  /** 脚本改写后的输出（字符串或 `{jx,url,parse,header}` 之类对象） */
  output?: unknown;
  reason?: string;
}

export interface LazyOptions {
  /** 同步取文本（由引擎注入 ctx.http 的同步封装） */
  request: (url: string) => string;
  timeoutMs?: number;
}

/** `js:` 前缀是 drpy 的标记；不是这个前缀就别硬跑 */
export function isLazyScript(code: string): boolean {
  return /^\s*js:/i.test(String(code ?? ''));
}

function b64decode(s: string): string {
  try {
    return Buffer.from(String(s), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function b64encode(s: string): string {
  return Buffer.from(String(s), 'utf8').toString('base64');
}

export function runLazy(code: string, input: unknown, opts: LazyOptions): LazyResult {
  const src = String(code ?? '').replace(/^\s*js:/i, '').trim();
  if (!src) return { ok: false, reason: 'lazy 脚本为空' };

  const ctx: Record<string, unknown> = {
    input,
    result: '',
    request: opts.request,
    log: () => undefined,
    pdfh: () => '',
    pdfa: () => [] as string[],
    unescape: (s: string) => {
      try {
        return decodeURIComponent(String(s).replace(/%u([0-9a-f]{4})/gi, (_m, h: string) => `%${h}`));
      } catch {
        return String(s);
      }
    },
    escape: (s: string) => encodeURIComponent(String(s)),
    base64Decode: b64decode,
    base64Encode: b64encode,
    JSON,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
  };

  try {
    const vmOpts = {
      timeout: opts.timeoutMs ?? 2000,
      codeGeneration: { strings: false, wasm: false },
    } as unknown as import('node:vm').RunningCodeInNewContextOptions;
    runInNewContext(
      `${src}\n;globalThis.__LAZY_RESULT__ = (typeof result !== 'undefined' && result !== '') ? result : input;`,
      ctx,
      vmOpts,
    );
    const output = ctx['__LAZY_RESULT__'];
    if (output === undefined || output === null || output === '') {
      return { ok: false, reason: 'lazy 脚本没有产出结果' };
    }
    return { ok: true, output };
  } catch (e) {
    return { ok: false, reason: `lazy 执行失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * 把 lazy 的输出归一成 `UnifiedPlay` 能用的形态。
 *
 * 两种合法形态：
 *   · 字符串 → 直接当直链；
 *   · `{jx,url,parse,header}` → jx=0 表示直链；jx>0 表示需要外部解析（本仓**不内置** parse，如实拒绝）。
 */
export function normalizeLazyOutput(output: unknown): { url: string; headers?: Record<string, string>; parse?: boolean } | undefined {
  if (typeof output === 'string') {
    const url = output.trim();
    return url ? { url } : undefined;
  }
  if (output && typeof output === 'object' && !Array.isArray(output)) {
    const o = output as Record<string, unknown>;
    const url = String(o['url'] ?? '').trim();
    if (!url) return undefined;
    let headers: Record<string, string> | undefined;
    if (typeof o['header'] === 'string') {
      try {
        const h = JSON.parse(o['header']) as Record<string, unknown>;
        headers = {};
        for (const [k, v] of Object.entries(h)) headers[k] = String(v);
        if (!Object.keys(headers).length) headers = undefined;
      } catch {
        /* header 不是 JSON 就忽略，不影响播放 */
      }
    }
    return {
      url,
      ...(headers ? { headers } : {}),
      parse: Number(o['jx'] ?? 0) > 0 || Boolean(o['parse']),
    };
  }
  return undefined;
}

/* ---------------------------------------------------------------------------
 * `#1087` `一级:'js:…'` 列表脚本（官方源的第三种列表写法）
 *
 * 语料事实（`data/TVBox/JS/js/奇珍异兽.js` 等）：列表脚本**自己发请求**，
 * 入口是 `input`（列表页地址，不是 HTML），可用 `MY_CATE`（当前分类 id）、
 * `request`/`fetch`、`fetch_params`、`PC_UA`，最后 `setResult(d)` 交出数组。
 * 与 `lazy`（改写 input 出直链）不是一套语义，所以单独一个执行器，不硬塞进 runLazy。
 * ------------------------------------------------------------------------- */

export interface ListJsOptions {
  /** 列表页地址（drpy 的 `input` 就是它） */
  input: string;
  /** 当前分类 id（`MY_CATE`） */
  tid?: string;
  /** 同步取文本（宿主注入；与 lazy 同一套；第二个参数是本次请求的头） */
  request: (url: string, headers?: Record<string, string>) => string;
  /** 规则 `headers`（脚本通过 `fetch_params.headers` 读写） */
  headers?: Record<string, string>;
  /** 规则 host（`HOST` 全局） */
  host?: string;
  timeoutMs?: number;
}

export interface ListJsItem {
  title: string;
  /** drpy 惯例：`分类$vodId` 或详情页地址 */
  id: string;
  pic?: string;
  desc?: string;
}

export interface ListJsResult {
  ok: boolean;
  items: ListJsItem[];
  reason?: string;
}

/** 一条结果对象 → ListJsItem（字段别名按 drpy 生态常见写法收） */
function toListJsItem(v: unknown): ListJsItem | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const title = String(o['title'] ?? o['vod_name'] ?? o['name'] ?? '').trim();
  const id = String(o['url'] ?? o['vod_id'] ?? o['id'] ?? '').trim();
  if (!title && !id) return undefined;
  const pic = String(o['pic_url'] ?? o['pic'] ?? o['vod_pic'] ?? '').trim();
  const desc = String(o['desc'] ?? o['vod_remarks'] ?? o['remarks'] ?? '').trim();
  return { title, id: id || title, ...(pic ? { pic } : {}), ...(desc ? { desc } : {}) };
}

/**
 * 执行 `一级:'js:…'` 列表脚本。**永不抛错**：失败返回 `{ok:false, reason}`，
 * 由调用方决定「退分类」还是「给空列表 + 原因」。
 */
export function runListJs(code: string, opts: ListJsOptions): ListJsResult {
  const src = String(code ?? '').replace(/^\s*js:/i, '').trim();
  if (!src) return { ok: false, items: [], reason: '列表脚本为空' };

  let settled: unknown;
  const headers: Record<string, string> = { 'User-Agent': 'Mozilla/5.0', ...(opts.headers ?? {}) };
  const fetchParams: Record<string, unknown> = { headers };
  const fetchWith = (url: string, params?: unknown): string => {
    const p = params && typeof params === 'object' ? (params as Record<string, unknown>) : undefined;
    const h = p && p['headers'] && typeof p['headers'] === 'object'
      ? Object.fromEntries(Object.entries(p['headers'] as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
      : undefined;
    return opts.request(url, h ?? headers);
  };

  const ctx: Record<string, unknown> = {
    input: opts.input,
    MY_CATE: String(opts.tid ?? ''),
    HOST: String(opts.host ?? ''),
    PC_UA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    UA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    fetch_params: fetchParams,
    request: opts.request,
    fetch: fetchWith,
    setResult: (v: unknown) => { settled = v; },
    pdfh: () => '',
    pdfa: () => [] as string[],
    pd: () => ({}),
    log: () => undefined,
    console: { log: () => undefined, warn: () => undefined, error: () => undefined },
    JSON,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    base64Decode: (s: string) => {
      try { return Buffer.from(String(s), 'base64').toString('utf8'); } catch { return ''; }
    },
    base64Encode: (s: string) => Buffer.from(String(s), 'utf8').toString('base64'),
  };

  try {
    const vmOpts = {
      timeout: opts.timeoutMs ?? 10_000,
      codeGeneration: { strings: false, wasm: false },
    } as unknown as import('node:vm').RunningCodeInNewContextOptions;
    runInNewContext(src, ctx, vmOpts);
  } catch (e) {
    return { ok: false, items: [], reason: `列表脚本执行失败：${e instanceof Error ? e.message : String(e)}` };
  }

  const rawOut = settled ?? ctx['d'] ?? ctx['result'];
  const arr = Array.isArray(rawOut) ? rawOut : rawOut && typeof rawOut === 'object' && Array.isArray((rawOut as Record<string, unknown>)['list'])
    ? ((rawOut as Record<string, unknown>)['list'] as unknown[])
    : [];
  const items = arr.map(toListJsItem).filter((x): x is ListJsItem => !!x);
  if (!items.length) return { ok: false, items: [], reason: '列表脚本没有产出条目（setResult/d 为空）' };
  return { ok: true, items };
}
