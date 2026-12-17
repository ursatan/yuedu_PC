/**
 * `#R18-P0-2` **源侧请求头的 provenance（值是从哪一档来的）**。
 *
 * ## 为什么需要
 * R14 的 `proxy-credential-scope.ts` 只按「键名像不像凭据」裁剪：`sourceProxyHeaders(sid)` 的
 * 结果是一锅粥，`Cookie` 可能来自**作者的静态 header 规则**（`{"Cookie":"fixed=v"}`），也可能来自
 * **用户登录态**（登录头 / cookie jar）。前者是源作者写的**常量**，后者是**用户身份**；
 * 一刀切会让「源作者在 header 里写死 `X-Token` 给异站图床」的源整批裂图。
 *
 * ## 用户已拍板的口径（不要再放宽）
 * · 作者在源 `header` 规则里**显式声明**的凭据类键 ⇒ 跨站保留；
 * · `loadSourceLoginHeader()`（登录头）+ `getSourceCookies()`（jar）⇒ 跨站丢弃；
 * · `Referer` / `User-Agent` 等非凭据键 ⇒ 照常。
 *
 * 判据能成立的前提：静态 header 规则**只收纯 JSON 字面量**（`parseStaticSourceHeader`，
 * `@js:` / `<js>` 一律拒绝）⇒ 声明档**不可能**夹带用户登录态，作者要跨域带固定 token
 * 只能写死在源里。
 *
 * ## 合并顺序（与拆分前 `app.ts` 的 `sourceProxyHeaders` **逐字一致**）
 * ① 源 `header` 规则（静态 JSON）→ ② 登录头（同名覆盖）→ ③ jar Cookie（仅当 ①② 都没有 Cookie）。
 * `declared` 只记 ①，且**同名被 ② 覆盖后要摘掉** —— 那一刻这个键的值已经不是作者写的常量了。
 */
import { isCredentialHeaderName } from './proxy-credential-scope';

export interface SourceProxyHeaders {
  /** 合并后的请求头（顺序与拆分前一致；调用方自行再叠默认 UA / Referer 阶梯） */
  headers: Record<string, string>;
  /** 确实来自**静态 header 规则**的凭据类键名（保留原大小写） */
  declared: string[];
}

export interface SourceProxyHeaderSources {
  /** ① 源 `header` 规则解析结果（脚本型 / 解析失败传 `null`） */
  staticHeaders?: Record<string, string> | null;
  /** ② 登录头（`loadSourceLoginHeader` 的 JSON 解析结果） */
  loginHeaders?: Record<string, unknown> | null;
  /** ③ jar Cookie（`getSourceCookies` 的 Cookie 头形态串） */
  jarCookie?: string;
}

/**
 * 唯一合并实现（纯函数，可脱离 `createApp()` 单测）。
 * 不改变任何键值语义 —— 只是额外报出 `declared`。
 */
export function mergeSourceProxyHeaders(src: SourceProxyHeaderSources): SourceProxyHeaders {
  const headers: Record<string, string> = {};
  const declared: string[] = [];
  for (const [k, v] of Object.entries(src.staticHeaders ?? {})) {
    if (v == null) continue;
    headers[k] = String(v);
    if (isCredentialHeaderName(k)) declared.push(k);
  }
  for (const [k, v] of Object.entries(src.loginHeaders ?? {})) {
    if (v == null) continue;
    headers[k] = String(v);
    // 同名（区分大小写，与拆分前的赋值语义一致）被登录头覆盖 ⇒ 该键不再算「作者声明」
    const at = declared.indexOf(k);
    if (at >= 0) declared.splice(at, 1);
  }
  const jar = String(src.jarCookie ?? '');
  if (jar && !Object.keys(headers).some((k) => k.toLowerCase() === 'cookie')) headers['Cookie'] = jar;
  return { headers, declared };
}
