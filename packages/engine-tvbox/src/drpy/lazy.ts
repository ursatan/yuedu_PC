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
 *     else input={jx:0,url:'https://jx.m3u8.tv/jiexi/?url='+url,parse:1,header:...};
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
