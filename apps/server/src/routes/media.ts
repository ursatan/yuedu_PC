/**
 * `#394` **解析云二级解析**（R47 从 `app.ts` **原样搬移**）：把「解析页 URL」换成「可播直链」。
 *
 * 场景：AGE 等 RSS 源的选集 href 是 `https://jx…:8443/m3u8/?url=…`（解析云播放器页面，
 * 路径带 `/m3u8/` 骗过「像媒体」判据）⇒ 播放器直载一个 HTML 页 ⇒ `manifestParsingError`。
 * 判定逻辑全部住在 `media-resolve.ts`（可测模块，index 是单体导不出东西）。
 *
 * 请求：`GET /api/media-resolve?u=<encodeURIComponent(地址)>&r=<referer 可选>&sid=<源 id 可选>`
 * 响应：`resolveMediaPage` 的 JSON（`{ok,url,format?,kind,reason?}`；`ok:false` 也回 200 ——
 *       「这个解析页提不出直链」是**结果**不是服务端错误，前端按业务失败展示）。
 *
 * ⚠️ 无凭据只读端点（与 `/api/proxy` 同级；`sid` 只用来带源头 header），SSRF 面与 proxy 相同。
 *
 * 注册位置不变（`proxyClusters.post()` 之后、`loginRoutes` 之前）——`printRoutes` 顺序契约。
 */
import type { FastifyInstance } from 'fastify';
import type { createHttpClient } from '@yuedu/core';
import { resolveMediaPage } from '../media-resolve';
import type { SourceProxyHeaders } from '../proxy-source-headers';

export interface MediaResolveDeps {
  proxyHttp: ReturnType<typeof createHttpClient>;
  /** 源侧请求头（`sid` 命中时带该源 header，与 `/api/proxy` 同一份实现） */
  sourceProxyHeaders(sid?: string): Promise<SourceProxyHeaders>;
  /** 桌面 UA：解析云页面按「桌面浏览器打开」渲染（`#367` 的手机 UA 语义是给网盘类的） */
  uaDesktop: string;
}

export function registerMediaResolveRoute(app: FastifyInstance, deps: MediaResolveDeps): void {
  const { proxyHttp, sourceProxyHeaders, uaDesktop } = deps;

  app.get<{ Querystring: { u?: string; r?: string; sid?: string } }>('/api/media-resolve', async (req, reply) => {
    const raw = (req.query.u ?? '').trim();
    if (!/^https?:\/\//i.test(raw)) return reply.code(400).send({ ok: false, url: '', kind: 'none', reason: 'BAD_URL' });
    const srcHeaders = (await sourceProxyHeaders(req.query.sid)).headers;
    const headers: Record<string, string> = {
      // 桌面 UA：解析云页面按「桌面浏览器打开」渲染，直链提取不受 UA 分流影响（`#367` 的手机 UA 语义是给网盘类的）
      'User-Agent': uaDesktop,
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      ...srcHeaders,
    };
    if (req.query.r && /^https?:\/\//i.test(req.query.r)) headers['Referer'] = req.query.r;
    const out = await resolveMediaPage({ url: raw, headers, timeoutMs: 20_000 }, (u, o) =>
      proxyHttp.request(u, { ...o, responseType: 'text' as const, priority: 'low' }),
    );
    return reply.send(out);
  });
}
