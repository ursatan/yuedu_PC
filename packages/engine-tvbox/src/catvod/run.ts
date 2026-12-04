/**
 * `#891` C4：在 JS 沙箱里跑 catvod JS spider
 *
 * 输入是**已打包**的模块图（见 `esm.ts`）；这里只负责：
 *   1. 注入 hiker 最小面（`req` / `js2Proxy`）；
 *   2. 按上游 `JsSpider` 的装载约定取 spider 对象（`__jsEvalReturn()` / `export default`）；
 *   3. 映射方法名与参数（`home/homeVod/category/detail/search/play`），返回 JSON 字符串。
 *
 * ## 为什么 `req` 是同步的
 * catvod 蜘蛛按 hiker 约定写 `await req(...)`，但部分脚本也会**不 await** 直接用返回值。
 * `@yuedu/core` 的 worker 沙箱里 `java.ajax/java.post` 就是同步 rpc（worker 线程
 * `Atomics.wait`，宿主异步取网、再把耗时还给预算），所以这里用它们实现同步 `req`，
 * 两种写法都能跑。
 *
 * ## 合规边界
 * 不内置任何解析接口、不注入 Cookie：源要什么就由它自己从页面里取；
 * 需要网盘登录态的源会如实失败（由上层显示原因）。
 */
import type { JsSandboxPool } from '@yuedu/core';

import type { CatvodModuleInput } from './esm';
import { bundleCatvodModules } from './esm';

export type CatvodAction = 'home' | 'category' | 'detail' | 'search' | 'play';

export interface CatvodSiteLike {
  key?: string;
  name?: string;
  type?: number;
  ext?: string;
}

export interface RunCatvodOptions {
  sandbox: JsSandboxPool;
  site: CatvodSiteLike;
  action: CatvodAction;
  entryId: string;
  modules: Map<string, CatvodModuleInput>;
  /** 动作参数（按 action 解释；缺省用空串/0） */
  tid?: string;
  page?: number;
  filter?: boolean;
  extend?: Record<string, string>;
  id?: string;
  keyword?: string;
  flag?: string;
  url?: string;
  timeoutMs?: number;
  /** 宿主 RPC：worker 内 `java.ajax/java.post` 会回调它（契约见 `JsSandboxPool.eval`） */
  rpc?: (method: string, args: unknown) => Promise<unknown>;
}

/**
 * hiker 最小面。⚠️ 这段在模板串里 —— **禁反引号与 `${}`**。
 *
 * `js2Proxy` 目前返回空串：本仓播放/图片走自己的 `/api/proxy`，catvod 的
 * `js2Proxy + base64` 形态要服务端另开一条解码路由（C4 暂不做，失败只影响封面）。
 */
const HIKER_PRELUDE = `
function __catvodBody(data){
  if (data == null) return undefined;
  if (typeof data === 'string') return data;
  var parts = [];
  for (var k in data) {
    if (!Object.prototype.hasOwnProperty.call(data, k)) continue;
    var v = data[k];
    if (v == null) continue;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  }
  return parts.join('&');
}
function req(url, options){
  options = options || {};
  var method = String(options.method || 'get').toUpperCase();
  var headers = options.headers || {};
  var data = options.data != null ? options.data : options.body;
  var body = __catvodBody(data);
  if (method === 'POST' && typeof data === 'object' && data !== null && !headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  /* java.ajax 只收一个 URL：GET 的头必须走 Legado UrlOption 尾巴，否则 UA/Referer 会被丢掉。
     实测（ikanbot）：不带头时接口被 Cloudflare 403；带头后才有正常信封。 */
  var target = url;
  if (method !== 'POST') {
    var hasHeader = false;
    for (var hk in headers) {
      if (Object.prototype.hasOwnProperty.call(headers, hk)) { hasHeader = true; break; }
    }
    if (hasHeader && String(url).indexOf(',{') < 0) {
      target = String(url) + ',{"headers":' + JSON.stringify(headers) + '}';
    }
  }
  var res = method === 'POST' ? java.post(url, body, headers) : java.ajax(target);
  var content = res && typeof res.body === 'function' ? String(res.body()) : String(res == null ? '' : res);
  var code = res && typeof res.code === 'function' ? res.code() : 0;
  var hs = {};
  try {
    if (res && typeof res.raw === 'function') {
      var raw = res.raw();
      hs = raw && typeof raw.headersObj === 'function' ? raw.headersObj() : {};
    }
  } catch (e) { hs = {}; }
  return { content: content, code: code, headers: hs };
}
function joinUrl(base, url){
  var u = String(url == null ? '' : url);
  if (/^https?:\\/\\//i.test(u)) return u;
  var b = String(base == null ? '' : base);
  if (u.charAt(0) === '/') {
    var m = /^(https?:\\/\\/[^/]+)/i.exec(b);
    return (m ? m[1] : b.replace(/\\/$/, '')) + u;
  }
  return b.replace(/\\/$/, '') + '/' + u.replace(/^\\.\\//, '');
}
function js2Proxy(){
  /* 封面代理待接；返回空串至少不打断列表/详情 */
  return '';
}
`;

/** 把 spider 方法返回值统一成 JSON 字符串；对象直接 stringify */
const RESULT_NORMALIZER = `
function __catvodJson(v){
  if (typeof v === 'string') return v;
  if (v == null) return '{}';
  try { return JSON.stringify(v); } catch (e) { return '{}'; }
}
`;

function jsLit(v: unknown): string {
  return JSON.stringify(v ?? null);
}

/** 生成一次动作的完整脚本（导出给单测做金丝雀） */
export function buildCatvodCallCode(opts: RunCatvodOptions): string {
  const { code, entryVar } = bundleCatvodModules(opts.entryId, opts.modules);
  const cfg = {
    skey: String(opts.site.key ?? ''),
    stype: Number(opts.site.type ?? 3),
    ext: String(opts.site.ext ?? ''),
  };
  const siteName = String(opts.site.name ?? '');

  const call = (() => {
    switch (opts.action) {
      case 'home':
        return `
  var __a = typeof __spider.home === 'function' ? __catvodParse(await __spider.home(${jsLit(opts.filter ?? true)})) : {};
  var __b = typeof __spider.homeVod === 'function' ? __catvodParse(await __spider.homeVod()) : {};
  if ((!__a.list || !__a.list.length) && __b.list) __a.list = __b.list;
  if (!__a.class && __b.class) __a.class = __b.class;
  if (!__a.filters && __b.filters) __a.filters = __b.filters;
  return __catvodJson(__a);`;
      case 'category':
        return `
  if (typeof __spider.category !== 'function') throw new Error('catvod 源没有 category 方法');
  var __r = await __spider.category(${jsLit(opts.tid ?? '')}, ${jsLit(Math.max(1, Number(opts.page ?? 1) || 1))}, ${jsLit(!!opts.filter)}, ${jsLit(opts.extend ?? {})});
  return __catvodJson(__r);`;
      case 'detail':
        return `
  if (typeof __spider.detail !== 'function') throw new Error('catvod 源没有 detail 方法');
  return __catvodJson(await __spider.detail(${jsLit(opts.id ?? '')}));`;
      case 'search':
        return `
  if (typeof __spider.search !== 'function') throw new Error('catvod 源没有 search 方法');
  return __catvodJson(await __spider.search(${jsLit(opts.keyword ?? '')}, false, ${jsLit(Math.max(1, Number(opts.page ?? 1) || 1))}));`;
      case 'play':
        return `
  if (typeof __spider.play !== 'function') throw new Error('catvod 源没有 play 方法');
  return __catvodJson(await __spider.play(${jsLit(opts.flag ?? '')}, ${jsLit(opts.url ?? '')}, []));`;
      default:
        throw new Error(`未知 catvod action：${String(opts.action)}`);
    }
  })();

  return `(async function(){
${HIKER_PRELUDE}
var __catvodParse = function(x){
  if (!x) return {};
  if (typeof x === 'object') return x;
  try { return JSON.parse(String(x)); } catch (e) { return {}; }
};
${RESULT_NORMALIZER}
${code}
var __spider = ${entryVar};
if (__spider && typeof __spider.__jsEvalReturn === 'function') __spider = __spider.__jsEvalReturn();
else if (__spider && __spider.default && (typeof __spider.default === 'object' || typeof __spider.default === 'function')) __spider = __spider.default;
if (!__spider || typeof __spider !== 'object') throw new Error('catvod 源（${siteName.replace(/'/g, "\\'")}）没有导出 spider 对象');
if (typeof __spider.init === 'function') await __spider.init(${jsLit(cfg)});
${call}
})()`;
}

/** 在沙箱里跑一次动作，返回 spider 原始 JSON 字符串 */
export async function runCatvod(opts: RunCatvodOptions): Promise<string> {
  const code = buildCatvodCallCode(opts);
  const out = await opts.sandbox.eval<string>({
    code,
    timeoutMs: opts.timeoutMs ?? 20_000,
    ...(opts.rpc ? { rpc: opts.rpc } : {}),
  });
  return String(out ?? '');
}
