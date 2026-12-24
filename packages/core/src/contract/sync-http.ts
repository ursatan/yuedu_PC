/**
 * 同步 HTTP 的请求/响应形状（`syncFetch` 注入点的契约）—— **无依赖的叶子模块**。
 *
 * 为什么单独一层（R20 拆环）：`selector/js.ts` 要用 `net/sync-fetch-worker.ts` 的缺省传输，
 * 而后者又要用 `selector/js.ts` 的 `curlSyncFetch` + 这两个类型 ⇒ 两个文件互指，成包内静态环。
 * 把「形状」与「curl 传输实现」下沉到叶子后，依赖只剩单向：
 *   `selector/js.ts` → `net/sync-fetch-worker.ts` → `selector/curl-transport.ts`
 * 对外导出不变（`selector/js.ts` 原样 re-export 这些名字）。
 */

/** 同步 HTTP 请求（`syncFetch` 注入点的形状） */
export interface SyncHttpRequest {
  /** `#529`：jsoup `Connection.Method` 全集（传输层原样交 `fetch`，见 `syncHttp` 同处注释） */
  method: 'GET' | 'POST' | 'HEAD' | 'DELETE' | 'PUT' | 'PATCH' | 'OPTIONS';
  url: string;
  body?: string;
  headers: Record<string, string>;
  /** 期望超时（毫秒）——传输实现自行换算 */
  timeoutMs: number;
  /**
   * `#614` 需要**原始字节**（`java.queryTTF(url)` 取字体）。
   * 给了就在响应里回 `bytes`；不给走原来的文本解码（默认路径，行为完全不变）。
   */
  binary?: boolean;
  /**
   * **不跟随重定向**（`#387c`）。
   *
   * 上游 `JsExtensions.kt:591/618/645`：`java.get` / `java.head` / `java.post` 三个 API 全部
   * `.followRedirects(false)` —— 注释原话「js实现重定向拦截」：**由源脚本自己处理 3xx**。
   * 语料里的用法就是 `if (/^30/.test(java.get(u,{}).statusCode())) { …跟随 Location… }`
   * （📂m.miduxs、📂97k.cc 等 3 源 / 12 处 `statusCode()`）。
   *
   * ⚠️ 只作用于这三个 API —— `java.ajax` / 规则请求走上游 `AnalyzeUrl`（`HttpHelper.kt:68`
   * `.followRedirects(true)`），**必须继续跟随**。
   */
  noRedirect?: boolean;
  /**
   * `#742` 源选项 `dnsIp`（IP 直连）：传输层只把「域名→地址」换成给定 IP（多值逗号分隔），
   * **Host 头与 TLS SNI 仍按 URL 域名**（对齐上游 `AnalyzeUrlNetworkOptions.buildScopedDns`）。
   * 缺省/非法值 ⇒ 正常解析。
   */
  dnsIp?: string;
}

/** 同步 HTTP 响应。`setCookie` 单独成数组：多条 Set-Cookie 合并成一条会被 Expires 里的逗号破坏。 */
export interface SyncHttpResponse {
  status: number;
  headers: Record<string, string>;
  setCookie: string[];
  body: string;
  /**
   * `#614` 响应体**原始字节**（只有请求带 `binary: true` 时才有）。
   *
   * 为什么必须单独开一路：`body` 是 utf-8 解码后的字符串，字体/图片这类二进制
   * 经它一转就不可逆（非法字节变 U+FFFD）。这条通路只给「明确要字节」的调用方用
   * （目前只有 `java.queryTTF(url)`），默认不取 ⇒ 不影响既有文本链路。
   */
  bytes?: Uint8Array;
  /**
   * 响应体是否被**体积护栏**截断（`#152`）。
   * worker SAB 传输会透传；curl 回落拿不到这个信息（缺省 undefined）。
   * 消费点：`syncHttp` 里登记进截断环，随引擎结果回传前端 ⇒ 「被截断」与「返回空」分得开。
   */
  truncated?: boolean;
}
