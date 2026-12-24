/**
 * TVBox `proxy://` 本地代理（`#941`；Task5 二次拆分：
 * `routes/tvbox.ts` → `routes/tvbox/{subscriptions,cookies,parse,jar-proxy,assets}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，1 段）：`GET /api/tvbox/jar-proxy`。
 *
 * `tvboxJarRuntime`（jar 运行时）不在本文件重建，仍用 `app.ts` 注入的同一实例。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import type { createTvboxJarRuntime } from '../../tvbox-jar-runtime';

export interface TvboxJarProxyRoutesDeps {
  hub: EngineHub;
  jarRuntime: ReturnType<typeof createTvboxJarRuntime>;
}

export function registerTvboxJarProxyRoutes(app: FastifyInstance, deps: TvboxJarProxyRoutesDeps): void {
  const { hub, jarRuntime: tvboxJarRuntime } = deps;

/**
 * `#941` **`proxy://` 本地代理**（TVBox `ProxyOrigin` 约定的 PC 侧同构实现）。
 *
 * 加固 spider（B 站戏曲等）的 `playerContent` 返回 `proxy://do=bili&aid=…&type=mpd`，
 * 上游 App 由进程内 NanoHTTPD 在 `127.0.0.1:<ProxyOrigin.b>/proxy` 调静态
 * `proxy(Map)`。我们把这跳搬到 server：引擎把 `proxy://…` 改写成
 * `/api/tvbox/jar-proxy?…&sid=<源 id>`，这里按 `do` 分发、回写 status/mime/body。
 *
 * ⚠️ 只服务已导入的 jar 源（`sid` 反查 rule.site），不做任意 URL 转发。
 */
app.get<{ Querystring: Record<string, string | undefined> }>('/api/tvbox/jar-proxy', async (req, reply) => {
  const query = { ...req.query };
  const sid = String(query.sid ?? '').trim();
  delete query.sid;
  if (!sid) return reply.code(400).send({ error: 'BAD_BODY', message: '缺少 sid' });
  const src = hub.sources.get(sid);
  if (!src) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const rule = src.rule as
    | { site?: { jar?: string; api?: string; ext?: string; key?: string; name?: string } }
    | undefined;
  const site = rule?.site;
  if (!site?.jar || !site.api) {
    return reply.code(400).send({ error: 'NOT_JAR_SOURCE', message: '该源不是 jar 源' });
  }
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (typeof v === 'string') params[k] = v;
  // ProxyOrigin 读 `range`/`Range` 两种键；HTTP 头不在 query 里，这里补一条
  if (req.headers.range && !params['range']) params['range'] = String(req.headers.range);
  try {
    await tvboxJarRuntime.prepare({
      jar: site.jar,
      api: site.api,
      ...(site.ext !== undefined ? { ext: site.ext } : {}),
      ...(site.key ? { key: site.key } : {}),
      ...(site.name ? { name: site.name } : {}),
    });
    const r = await tvboxJarRuntime.proxy(params);
    reply.code(r.status || 200);
    reply.header('content-type', r.mime || 'application/octet-stream');
    for (const [k, v] of Object.entries(r.headers ?? {})) reply.header(k, v);
    return reply.send(r.body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[tvbox-jar-proxy] ${sid} 失败：${msg}`);
    return reply.code(502).send({ error: 'JAR_PROXY_FAILED', message: msg });
  }
});
}
