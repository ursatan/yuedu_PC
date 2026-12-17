/**
 * `/api/proxy` **POST 半边**（`#418`；Task5 二次拆分：
 * `routes/proxy.ts` → `routes/proxy/{guard,get,post,doc-patch,range-hls,upstream}.ts`）。
 *
 * ## 为什么必须有
 * Legado 的 `java.ajax` **同步**支持 `url,{options}` 尾巴（`method`/`body`/`headers`，判据唯一实现
 * 在 core `net/url-prep.ts` 的 `splitUrlOptions`）。LOFTER 启动页用它取作者/合集/文章数据
 * （`fetchAuthor` / `updateColName` / `fetchArticle` 全是 `,{method:'POST',body:…}`）。
 * 既有 `app.get('/api/proxy')` 只服务 GET ⇒ 这些请求一律 **404** ⇒ 用户视角「按钮点了没反应」。
 *
 * ## 与 GET 半边**刻意不同**（不搬 Range/HLS/媒体流式/图片解密那一整套）
 * 那些只对 GET 资源语义成立；这里是 **API 调用**（表单体 + JSON 响应，要文本不要字节）。
 * 共用的只有两件：① `sourceProxyHeaders`（源 `header` 规则 ⊕ 登录头 ⊕ Cookie —— 同一函数，防漂移）；
 * ② CORS 例外（`Origin: null` ⇒ 回 `ACAO: null`，与 GET 半边**逐字相同**，见 `guard.ts`）。
 *
 * ## 请求体从哪来
 * 前端垫片用 `Content-Type: text/plain` 发（**简单请求 ⇒ 不触发预检**），Fastify 默认解析成
 * 字符串 ⇒ `req.body` 直接就是表单原文；转发上游时**改写**回 `application/x-www-form-urlencoded`
 * （与 core `withFormEncodedBody` 的默认编码一致）。这样无需注册额外的 content-type 解析器。
 *
 * ⚠️ SSRF 面与 GET 半边相同（本服务只绑 127.0.0.1、无鉴权）；本路由只多开「方法」，不多开「可达主机」。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import type { createHttpClient } from '@yuedu/core';
import { originOf, refererChain } from '../../proxy-referer';
import { scopeProxyCredentialHeaders } from '../../proxy-credential-scope';
import type { SourceProxyHeaders } from '../../proxy-source-headers';
import { trackStart } from '../../stall-watch';
import { applyProxyCorsException, blockCrossOriginPrivateRedirects, blockCrossOriginPrivateTarget } from './guard';

export interface ProxyPostRoutesDeps {
  hub: EngineHub;
  /** 带网络护栏的 HTTP 客户端（唯一实现） */
  proxyHttp: ReturnType<typeof createHttpClient>;
  /** 源级请求头（Cookie / Referer / UA 的唯一推导处）+ `#R18-P0-2` provenance（`declared`） */
  sourceProxyHeaders(sid?: string): Promise<SourceProxyHeaders>;
  /** 源是否允许不安全 TLS（`#428`） */
  sourceAllowsInsecureTls(sid?: string): boolean;
  /** 响应里种的 Cookie 必须回收进源 CookieJar */
  mergeSetCookieIntoSource(sid: string | undefined, setCookie: unknown): void;
  PROXY_UA_MOBILE: string;
}

export function registerProxyPostRoutes(app: FastifyInstance, deps: ProxyPostRoutesDeps): void {
  const {
    hub, proxyHttp, sourceProxyHeaders, sourceAllowsInsecureTls, mergeSetCookieIntoSource, PROXY_UA_MOBILE,
  } = deps;

// 表单体原样保留为字符串（Fastify 默认解析器不含 `application/x-www-form-urlencoded`）：
// 启动页垫片用 `text/plain`（默认解析器即有），正文 NET 桥的 fetch 会带**原始** content-type
// ⇒ 这里补一个，两条路都拿到 `req.body` 字符串。
app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body));
app.post<{ Querystring: { u?: string; sid?: string; r?: string; dnsIp?: string; ct?: string } }>('/api/proxy', async (req, reply) => {
  const raw = (req.query.u ?? '').trim();
  applyProxyCorsException(req, reply, raw);
  // `#R14-P0-1` 与 GET 半边同一判据（POST 也接受任意 `u`，开的只是「方法」不是「可达主机」）
  if (await blockCrossOriginPrivateTarget(req, reply, raw, typeof req.query.dnsIp === 'string' ? req.query.dnsIp : undefined)) return;
  if (!/^https?:\/\//i.test(raw)) return reply.code(400).send({ error: 'BAD_URL' });
  // `#462` 与 GET 半边同款：登记在飞（收尾用 `res.on('close')`，见 GET 半边的注释）
  {
    const endTrack = trackStart(`proxyPOST:${String(raw).slice(0, 84)}`);
    reply.raw.on('close', endTrack);
  }
  const sid = req.query.sid;
  // `#369`：RSS 源的站点在 `sourceUrl`（legado/MacCMS 才叫 `bookSourceUrl`）
  const srcRaw = hub.sources.get(sid ?? '')?.raw as Record<string, unknown> | undefined;
  const srcSite = originOf((srcRaw?.['bookSourceUrl'] ?? srcRaw?.['sourceUrl']) as string | undefined);
  const srcHeaders = await sourceProxyHeaders(sid);
  // `#R14-P0-2` 与 GET 半边同一判据：非同站只丢凭据类键，Referer/UA 照常（见 proxy-credential-scope.ts）
  // `#R18-P0-2` 作者静态 header 里声明的凭据类键（`declared`）跨站保留；登录头 / jar 跨站丢弃
  const scoped = scopeProxyCredentialHeaders({
    headers: srcHeaders.headers,
    declared: srcHeaders.declared,
    targetUrl: raw,
    siteUrl: srcSite,
    ...(sid ? { sid } : {}),
  });
  const headers: Record<string, string> = { 'User-Agent': PROXY_UA_MOBILE, Accept: '*/*', ...scoped.headers };
  // Referer 统一由 refererChain 给（避免出现两个 Referer，与 GET 半边同一处理）
  const refKey = Object.keys(headers).find((k) => k.toLowerCase() === 'referer');
  const headerRef = refKey ? headers[refKey]! : '';
  if (refKey) delete headers[refKey];
  // `#369`：RSS 源的站点在 `sourceUrl`（legado/MacCMS 才叫 `bookSourceUrl`）
  const ref = refererChain({ explicit: req.query.r ?? '', headerRef, srcSite, assetOrigin: originOf(raw) })[0] ?? '';
  if (ref && /^https?:\/\//i.test(ref)) headers['Referer'] = ref;
  const body = typeof req.body === 'string' ? req.body : '';
  /**
   * **原始 Content-Type 由前端桥透传**（`ct=` 查询参数，2026-12-10）。
   *
   * 为什么需要：沙箱页里的 `fetch(..., {method:'POST', headers:{'Content-Type':'application/json'}})`
   * 是不透明源下的**非简单请求** ⇒ 会先发 OPTIONS 预检，而代理没有预检响应 ⇒ 请求直接失败
   * （🍊柚子短剧播放页「加载失败」的真实原因）。前端桥于是把它降级成 `text/plain`（简单请求）
   * 并把原 Content-Type 放进 `ct` —— 这里还原，上游才收到它期望的 JSON。
   *
   * 只放行**已知类型**（白名单），其余一律回落到表单编码：这个参数来自页面脚本，
   * 不能让任意字符串变成上游请求头（头注入面）。
   */
  const CT_ALLOW = new Set([
    'application/json',
    'text/plain',
    'application/x-www-form-urlencoded',
    'application/xml',
    'text/xml',
    'application/graphql',
  ]);
  /**
   * **`Origin` 必须补成「目标站自己的源」**（2026-12-10）。
   *
   * 实测（🍊柚子短剧）：`POST /api/account/bootstrap` 不带 `Origin` ⇒
   * `403 {"error":"请求来源无效，请刷新页面后重试"}`；带上 `Origin: https://<host>`
   * 才进入正常流程（再要 Cookie）。浏览器从沙箱页发起的 POST 会带 `Origin`，但那条请求
   * 经过我们的代理后**是同进程请求**，原始 Origin 已丢（opaque origin 只会是 `null`）。
   * 代理语义上我们本来就在冒充「该站的页面」⇒ 补成目标源，与 Referer 阶梯一致。
   */
  if (!headers['Origin'] && !Object.keys(headers).some((k) => k.toLowerCase() === 'origin')) {
    // ⚠️ `originOf()` 带尾斜杠（它是给 Referer 用的）；`Origin` 规范要求**不带**尾巴，
    // 带尾巴会被站点判成非法来源（实测仍是 403）。
    const o = originOf(raw).replace(/\/+$/, '');
    if (o) headers['Origin'] = o;
  }
  if (process.env.YUEDU_DEBUG_PROXY === '1') {
    // eslint-disable-next-line no-console
    console.log(`[proxyPOST] ${raw.slice(0, 90)} ct=${req.query.ct} hdrs=${JSON.stringify(headers).slice(0, 260)}`);
  }
  const ctRaw = String(req.query.ct ?? '').split(';')[0]!.trim().toLowerCase();
  const upstreamCt = CT_ALLOW.has(ctRaw) ? ctRaw : 'application/x-www-form-urlencoded';
  try {
    const res = await proxyHttp.request(raw, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': `${upstreamCt};charset=utf-8` },
      body,
      // `#428`：与 GET 半边同一判据
      ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
      // `#742`：POST 半边同样接受 `dnsIp`（只改域名→地址，Host/SNI 不变）
      ...(typeof req.query.dnsIp === 'string' && req.query.dnsIp.trim() ? { dnsIp: req.query.dnsIp } : {}),
      timeout: 20_000,
      responseType: 'arraybuffer',
      priority: 'low',
    });
    // `#R18-P0-1` 与 GET 半边同一判据：跳转链逐跳复核（本半边无流，无需取消上游连接）。
    // 放在状态码分支之前：链上任何一跳落私网都回 403，与落地响应码无关。
    if (await blockCrossOriginPrivateRedirects(req, reply, res)) return;
    // 5xx 只留给真正的中介故障（与 GET 半边同一判据：上游明确的拒绝原样透传状态码）
    if (res.status >= 500) return reply.code(502).send({ error: `UPSTREAM_${res.status}` });
    // 会话可能就种在这条响应里（bootstrap 之类）⇒ 必须回收，否则后续 API 必 401
    mergeSetCookieIntoSource(sid, res.headers['set-cookie']);
    return reply
      .code(res.status)
      .header('content-type', res.headers['content-type'] ?? 'text/plain; charset=utf-8')
      .send(Buffer.from((res.body as ArrayBuffer) ?? new ArrayBuffer(0)));
  } catch (e) {
    return reply.code(502).send({ error: `PROXY_FAIL: ${String(e instanceof Error ? e.message : e).slice(0, 80)}` });
  }
});
}
