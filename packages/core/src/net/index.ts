/**
 * 网络层（Node-only）
 *
 * 实现 contract/engine.ts 的 HttpClient：基于全局 fetch。
 * 支持：方法 / 自定义头 / 请求体 / 超时中断 / charset 解码（gbk/gb2312）/ 重定向跟随 /
 * 二进制响应（responseType: 'arraybuffer'）。
 *
 * 配套 resolveUrl：对齐 NetworkUtils.getAbsoluteURL 的 URL 绝对化。
 */

import type { HttpClient, HttpRequestOptions, HttpResponse } from '../contract/engine';

export function createHttpClient(_defaultHeaders: Record<string, string> = {}): HttpClient {
  return {
    async request(url: string, opts: HttpRequestOptions = {}): Promise<HttpResponse> {
      const controller = new AbortController();
      const timer = opts.timeout ? setTimeout(() => controller.abort(), opts.timeout) : undefined;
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

        if (opts.responseType === 'arraybuffer') {
          const buf = await res.arrayBuffer();
          return { status: res.status, headers, body: buf, url: finalUrl };
        }

        let bodyText: string;
        if (opts.charset && !/utf-?8/i.test(opts.charset)) {
          const buf = await res.arrayBuffer();
          bodyText = new TextDecoder(opts.charset).decode(buf);
        } else {
          // 字符集自动检测（对齐浏览器/Legado okhttp 语义）：
          //   ① Content-Type charset → ② 页面 <meta charset>/<meta http-equiv> 嗅探 → ③ UTF-8
          // 大量中文老站（GBK/GB2312）Content-Type 不带 charset，只在本页 meta 里声明——
          // 不做检测会整页乱码（选择器/CSS 全失效）。
          const buf = new Uint8Array(await res.arrayBuffer());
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
        return { status: res.status, headers, body: bodyText, url: finalUrl };
      } finally {
        if (timer) clearTimeout(timer);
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
