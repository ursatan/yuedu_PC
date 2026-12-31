/**
 * vitest 挂载用例的全局 setup（R121 / F-28）。
 *
 * ## 为什么需要它（公开仓 `ci` 长期红的真因之一）
 * 挂载用例在 node 里跑（部分文件 `@vitest-environment jsdom`），而 **jsdom 不提供 `fetch`** ⇒
 * 用的是 Node 的 undici `fetch`，**不接受相对 URL**。产品代码里 `api.ts` 大量 `fetch('/api/…')`
 * （浏览器里合法，因为有 document base URL），一旦组件在 mount 时顺带触发了某个请求
 * （实测：`stores/sources.ts#loadSummary` 在 `reader-*` 用例挂载时被触发），就会抛
 * `TypeError: Failed to parse URL from /api/sources/summary` ⇒ **整份用例判失败**。
 *
 * ## 做法（只补测试基建，不动产品代码）
 * 只在 URL 以 `/` 开头时兜底返回空 JSON；其余（绝对 URL、用例自己 `vi.stubGlobal('fetch', …)`）
 * 一律走原实现 —— 需要的用例自己 stub（`reader-dict` / `reader-html-bridge` 就是这么做的）。
 *
 * ⚠️ 别把这条兜底搬进 `api.ts`：产品代码在浏览器里本来就合法，加 base URL 推断只会掩盖真问题。
 */
const realFetch = globalThis.fetch;

globalThis.fetch = ((input: unknown, init?: unknown) => {
  const url =
    typeof input === 'string'
      ? input
      : typeof (input as { url?: unknown })?.url === 'string'
        ? String((input as { url: string }).url)
        : '';
  if (url.startsWith('/')) {
    const isApi = url.startsWith('/api/');
    return Promise.resolve(
      new Response(isApi ? '{}' : '', {
        status: 200,
        headers: isApi ? { 'content-type': 'application/json' } : {},
      }),
    );
  }
  return realFetch(input as RequestInfo, init as RequestInit);
}) as typeof fetch;
