/**
 * 「URL 构造」的 Legado 等价实现（`AnalyzeUrl.initUrl`）——`java.ajax/ajaxAll/get/post/head`
 * 这类**由脚本直接发起的请求**必须走同一套语义，否则源脚本拼出来的 URL 会被原样丢给 HTTP 层。
 *
 * 覆盖三步（逐条对齐 Legado `AnalyzeUrl.kt`）：
 *  1. `replaceKeyPageJs()` 第一步：`{{内嵌 JS}}` → **evalJS**（`AnalyzeUrl.kt:200-212`）
 *     ——注意 `<1,2,3>` 才是「页码模式」，`{{page}}` 在 Legado 里同样按 JS 求值（`page` 是绑定）。
 *  2. `replaceKeyPageJs()` 第二步：`<(1,2,3)>` 页码模式（`pagePattern = "<(.*?)>"`，`AnalyzeUrl.kt:801`）
 *  3. `analyzeUrl()`：按 `paramPattern = "\s*,\s*(?=\{"` **切首个** `,{` → URL 主体 + `UrlOption` JSON
 *     （method / headers / body / charset / retry / webView / webJs / js / bodyJs / type …）
 *
 * 为什么是「源码字符串」而不是普通 TS 函数：worker 沙箱（`sandbox/worker-pool.ts`）里的 java 桩是
 * 在 Worker 里以字符串源码求值的，无法 import TS 函数。这里导出**一份** JS 源码，L1（宿主）与 worker
 * 各自注入同一份逻辑，避免两处实现漂移（此前 worker 与 L1 的 java 面就因手抄副本漂移过）。
 */

import { parseJsonLoose } from '../json-loose';

/** 由 `URL_PREP_SOURCE` 定义出来的可调用对象（宿主侧类型） */
export interface UrlOptionLike {
  method?: unknown;
  charset?: unknown;
  headers?: unknown;
  body?: unknown;
  retry?: unknown;
  type?: unknown;
  webView?: unknown;
  webJs?: unknown;
  js?: unknown;
  bodyJs?: unknown;
  timeout?: unknown;
  followRedirects?: unknown;
  origin?: unknown;
  [k: string]: unknown;
}

export interface PreparedUrl {
  url: string;
  option: UrlOptionLike | null;
}

export interface PreparedRequest {
  url: string;
  method: 'GET' | 'POST' | 'HEAD';
  body?: string;
  headers: Record<string, string>;
  /** 选项原样保留（webView/webJs/js/type/charset/retry…），供上层决定是否走渲染层 */
  option: UrlOptionLike | null;
}

/* eslint-disable no-useless-escape */
export const URL_PREP_SOURCE = String.raw`
/**
 * 修非法 JSON 转义：JSON 里合法的只有 " \ / b f n r t uXXXX，其余 \X 补成 \\X。
 * 目的：解析手写 JSON 时保留反斜杠（正则片段 \d / \w / \.）。
 * 用 eval 兜底会把反斜杠吃掉（\d 变 d，正则 /(\d+)/ 退化成 /(d+)/），
 * 实测把悦读小说的 POST body 变成 bookId=d → 站点返 [] → 目录 0 章。
 */
function __yueduFixEscapes(s) {
  var out = '';
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (c !== '\\') { out += c; continue; }
    var nx = s.charAt(i + 1);
    if (nx === '') { out += '\\'; continue; }
    if ('"\\/bfnrtu'.indexOf(nx) >= 0) { out += c + nx; i++; continue; }
    out += '\\' + nx;
    i++;
  }
  return out;
}

/**
 * Legado AnalyzeUrl.initUrl 等价：{{内嵌 JS}} → <1,2,3> 页码 → ,{options} 拆分 → 相对路径绝对化。
 * 依赖调用方的全局绑定（page / baseUrl / source / java…），因为源脚本里这些就是全局可见的。
 */
function __yueduPrepareUrl(raw) {
  var s = String(raw == null ? '' : raw);
  // ① {{内嵌 JS}}（与 Legado 一致：内容是 JS 表达式，page/key 等就是绑定名）
  if (s.indexOf('{{') >= 0 && s.indexOf('}}') >= 0) {
    s = s.replace(/\{\{([\s\S]*?)\}\}/g, function (_m, expr) {
      try {
        var v = eval(expr);
        if (v == null) return '';
        if (typeof v === 'number' && v % 1 === 0) return String(Math.trunc(v));
        return String(v);
      } catch (e) {
        return '';
      }
    });
  }
  // ② 页码模式 <1,2,3>（Legado pagePattern = "<(.*?)>"）
  var pg = 1;
  try {
    if (typeof page !== 'undefined' && page != null && !isNaN(Number(page))) pg = Number(page);
  } catch (e) { /* page 未绑定 → 用 1 */ }
  if (s.indexOf('<') >= 0 && s.indexOf('>') >= 0) {
    s = s.replace(/<([^<>]+)>/g, function (_m, inner) {
      var parts = String(inner).split(',');
      var pick = pg < parts.length ? parts[pg - 1] : parts[parts.length - 1];
      return String(pick == null ? '' : pick).replace(/^\s+|\s+$/g, '');
    });
  }
  // ③ ,{options} 尾巴（首个「逗号后紧跟 {」处切分，与 Legado paramPattern 一致）
  var out = { url: s, option: null };
  // 尾巴可能被**百分号编码**（源规则求值链路会编码 { " 空格）→ 先粗还原再切分，
  // 否则尾巴切不出来（整段当成 URL）或键值被污染成 %20body 之类（选项静默失效）。
  var probe = s;
  if (/%7B/i.test(probe)) {
    probe = probe.replace(/%7B/gi, '{').replace(/%7D/gi, '}').replace(/%22/g, '"').replace(/%20/g, ' ');
  }
  var m = /\s*,\s*(?=\{)/.exec(probe);
  if (m) {
    out.url = probe.slice(0, m.index);
    var optStr = probe.slice(m.index + m[0].length);
    if (/%[0-9A-Fa-f]{2}/.test(optStr)) {
      try { optStr = decodeURIComponent(optStr); } catch (e0) { /* 非法转义保持原样 */ }
    }
    try {
      out.option = JSON.parse(optStr);
    } catch (e) {
      // GSON 宽松语义：允许单引号 / 无引号键（Legado 会打日志提示「JSON 格式不规范」）。
      // ⚠️ 先修「非法转义」再 JSON.parse，**不能直接 eval**：JS 字符串会吃掉未知转义的
      // 反斜杠（反斜杠 + d 变成 d），把 body 里的 /(\d+)/ 静默改成 /(d+)/
      // —— 实测源：悦读小说（POST body 变成 bookId=d → 站点返 [] → 目录 0 章）。
      try { out.option = JSON.parse(__yueduFixEscapes(optStr)); }
      catch (e2) {
        try { out.option = eval('(' + optStr + ')'); } catch (e3) { out.option = null; }
      }
    }
  }
  out.url = String(out.url == null ? '' : out.url).replace(/^\s+|\s+$/g, '');
  // ④ 相对路径绝对化（NetworkUtils.getAbsoluteURL(baseUrl, url)）
  var b = '';
  try { if (typeof baseUrl !== 'undefined' && baseUrl) b = String(baseUrl); } catch (e) { /* 未绑定 */ }
  out.url = __yueduAbsolute(out.url, b);
  return out;
}

/**
 * 绝对化：**不能用 new URL()** —— 沙箱在求值期会把 URL shim 挂到 globalThis
 * （见 core/selector/js.ts 的 full.URL），宿主闭包里的 new URL(u, base) 会被劫持成
 * 单参版本并抛错（本条曾导致「java.ajax 的相对 URL 永远保留原样」）。这里纯字符串拼装。
 */
function __yueduAbsolute(u, base) {
  if (!u) return u;
  if (/^[a-zA-Z][a-zA-Z0-9+.\-]*:/.test(u)) return u; // 已带协议
  if (u.indexOf('//') === 0) {
    var pm = base ? /^([a-zA-Z][a-zA-Z0-9+.\-]*:)/.exec(base) : null;
    return pm ? pm[1] + u : u;
  }
  if (!base) return u;
  var bm = /^([a-zA-Z][a-zA-Z0-9+.\-]*:\/\/[^\/?#]*)([^?#]*)/.exec(base);
  if (!bm) return u; // base 本身不是绝对 URL（如 file: 以外的怪值）→ 原样返回
  if (u.charAt(0) === '/') return bm[1] + u;
  var dir = (bm[2] || '/').replace(/[^\/]*$/, '');
  return bm[1] + dir + u.replace(/^\.\//, '');
}

/** UrlOption → 请求三元组（method / body / headers），对齐 Legado UrlOption 的取值语义 */
function __yueduOptionRequest(option, fallbackMethod, fallbackBody, fallbackHeaders) {
  var method = fallbackMethod || 'GET';
  var body = fallbackBody;
  var headers = {};
  if (fallbackHeaders && typeof fallbackHeaders === 'object') {
    for (var k in fallbackHeaders) {
      if (fallbackHeaders[k] != null) headers[k] = String(fallbackHeaders[k]);
    }
  }
  if (option && typeof option === 'object') {
    if (option.method != null && String(option.method) !== '') {
      var mm = String(option.method).toUpperCase();
      method = mm === 'POST' ? 'POST' : mm === 'HEAD' ? 'HEAD' : 'GET';
    }
    if (option.headers != null) {
      var hs = option.headers;
      // Legado：headers 既接受 Map<String,String>，也接受 [[k,v],…] 形态
      if (Array.isArray(hs)) {
        hs.forEach(function (pair) {
          if (Array.isArray(pair) && pair.length >= 2 && pair[0] != null) headers[String(pair[0])] = String(pair[1]);
        });
      } else if (typeof hs === 'object') {
        for (var hk in hs) if (hs[hk] != null) headers[hk] = String(hs[hk]);
      }
    }
    if (option.body != null) {
      // Legado getBody()：String 原样；对象/数组 → JSON 序列化（setBody 已把 JSON 串转成对象）
      body = typeof option.body === 'string' ? option.body : JSON.stringify(option.body);
    }
  }
  // POST 体的默认 Content-Type 与表单编码已移到两个出口统一处理：
  //   · L1     → selector/js.ts 的 syncHttp（所有同步 HTTP 的唯一出口）
  //   · worker → 宿主 hostRpc('http') 分支
  //   两者都调 net/form-body.ts 的 withFormEncodedBody（同一份实现）。
  //
  // 为什么不在这里做（曾在这里，2026-09-22 移出）：本函数是**共享源码串**
  // （URL_PREP_SOURCE，L1 与 worker 各编译一份），若在这里补 Content-Type，
  // 出口处就分不清「源作者显式声明的 Content-Type」与「我们自动补的」——
  // 而 Legado 的表单编码判据恰恰是「源没显式声明 Content-Type」（AnalyzeUrl.kt:286）。
  // 实测后果：独阅读网的 secret_content=<base64>（含 +）被跳过编码
  // → 站点解码失败 → {"code":"200001","tip":"缺少参数"}。
  //
  // 注意：不要在这里再补 Content-Type（会造成上述误判），出口处会补。
  return { method: method, body: body, headers: headers };
}
`;

/** 宿主侧（L1）：把源码编译成可直接调用的两个函数 */
const compiled = ((): {
  prepare: (raw: string) => PreparedUrl;
  toRequest: (
    option: UrlOptionLike | null,
    fallbackMethod?: string,
    fallbackBody?: string,
    fallbackHeaders?: Record<string, unknown>,
  ) => { method: 'GET' | 'POST' | 'HEAD'; body?: string; headers: Record<string, string> };
} => {
  try {
    // Function 体是非严格作用域 → 内部 eval 能把全局绑定（page/baseUrl/…）解析到 globalThis
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const factory = new Function(
      `${URL_PREP_SOURCE}; return { prepare: __yueduPrepareUrl, toRequest: __yueduOptionRequest };`,
    ) as () => {
      prepare: (raw: string) => PreparedUrl;
      toRequest: (
        option: UrlOptionLike | null,
        fallbackMethod?: string,
        fallbackBody?: string,
        fallbackHeaders?: Record<string, unknown>,
      ) => { method: 'GET' | 'POST' | 'HEAD'; body?: string; headers: Record<string, string> };
    };
    return factory();
  } catch {
    return {
      prepare: (raw: string) => ({ url: String(raw ?? '').trim(), option: null }),
      toRequest: (_o, fallbackMethod, fallbackBody, fallbackHeaders) => ({
        method: (fallbackMethod as 'GET' | 'POST' | 'HEAD') ?? 'GET',
        body: fallbackBody,
        headers: Object.fromEntries(
          Object.entries(fallbackHeaders ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]),
        ),
      }),
    };
  }
})();

/** 解析 URL（含 `,{options}` 尾巴、`{{}}` 与 `<1,2,3>`） */
export function prepareUrl(raw: string): PreparedUrl {
  return compiled.prepare(raw);
}

/** 纯 TS 版：把 URL 拆成「主体 + 选项」（不含 `{{}}`/页码，供宿主非脚本路径复用） */
export function splitUrlOptions(raw: string): { url: string; option: UrlOptionLike | null } {
  const s = String(raw ?? '');
  const m = /\s*,\s*(?=\{)/.exec(s);
  if (!m) return { url: s.trim(), option: null };
  const url = s.slice(0, m.index).trim();
  const optStr = s.slice(m.index + m[0].length).trim();
  try {
    return { url, option: JSON.parse(optStr) as UrlOptionLike };
  } catch {
    // 手写 JSON：先用 core 的宽松解析（保留反斜杠——new Function 会把 \d 吃成 d）
    const loose = parseJsonLoose(optStr);
    if (loose && typeof loose === 'object') return { url, option: loose as UrlOptionLike };
    return { url, option: null };
  }
}

/** 组装一次请求：解析 URL → 选项覆盖 method/body/headers */
export function prepareRequest(
  raw: string,
  fallback: { method?: 'GET' | 'POST' | 'HEAD'; body?: string; headers?: Record<string, unknown> } = {},
): PreparedRequest {
  const parsed = prepareUrl(raw);
  const req = compiled.toRequest(parsed.option, fallback.method, fallback.body, fallback.headers);
  return { url: parsed.url, method: req.method, body: req.body, headers: req.headers, option: parsed.option };
}

/**
 * 只做「选项 → 请求三元组」映射（method/body/headers），不碰 URL 本体。
 *
 * 供**已经把 URL 求值/补全完**的调用方复用（如 engine-rss 的 `,{options}` 尾巴：
 * 模板插值走它自己的链路，只有尾巴的 method/body/headers 需要与 legado 同语义）。
 * 判据与 `prepareRequest` 同源（`__yueduOptionRequest` 一份实现）——别在调用方重写
 * method 大小写归一 / headers 数组形态 / body JSON 序列化（同一判据写两处必然漂移）。
 */
export function optionToRequest(
  option: UrlOptionLike | null,
  fallback: { method?: 'GET' | 'POST' | 'HEAD'; body?: string; headers?: Record<string, unknown> } = {},
): { method: 'GET' | 'POST' | 'HEAD'; body?: string; headers: Record<string, string> } {
  return compiled.toRequest(option, fallback.method, fallback.body, fallback.headers);
}
