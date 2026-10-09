/**
 * URL 绝对化 —— **零依赖叶子模块**（`#374`）。
 *
 * 为什么要从 `net/index.ts` 拆出来：`media-extract.ts`（同样是纯字符串处理）
 * 需要它做候选绝对化，但 `net/index.ts` 还 re-export 了 `./render`（Chromium
 * spawn）等 node-only 模块 ⇒ 前端经主入口 import 会把 node 依赖拉进浏览器 bundle。
 * 拆成叶子后：`net/index.ts` re-export 保持既有导入面（engine-rss / 测试零改动），
 * `content/media-extract.ts` 改从这里 import ⇒ core 可加 `./media-extract`
 * 窄子路径 export，前端按窄路径复用**同一份判据**（铁律「同一判据写两处必然漂移」）。
 */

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
