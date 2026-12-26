/**
 * `/api/proxy` **GET 半边**（Task5 二次拆分：`routes/proxy.ts` → `routes/proxy/{guard,get,post,doc-patch,range-hls}.ts`）。
 *
 * ⚠️ 全仓风险最高的一簇，搬移纪律：
 *  · **逐字搬移**，注释即规格（SSRF 守卫、CORS 唯一例外、Range/HLS/文档补丁、负缓存与封面槽位）——
 *    判据一条不改；守卫/文本补丁/Range 与媒体分岔按「发请求前 / 收响应后」切成
 *    `guard.ts`、`doc-patch.ts`、`range-hls.ts`，本文件只留编排；
 *  · 不碰 `packages/core/src/net/`（网络门禁）与 `YUEDU_GUARD_V2` 的 v1 回退路径：
 *    这里只**调用** `guardProxyUrl` / `proxyHttp`，不重新实现；
 *  · 依赖全部显式注入（源级 header、TLS 例外、负缓存闸、封面槽位、图片解密串行闸），
 *    不在本文件里另建一份。
 *
 * `isPlaylistBody` 的赋值与 `cache-control` 头留在这里：`hls-playlist.test.ts` 的回归锁
 * 要求两者同文件逐字可见（见 `range-hls.ts` 头注）。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import {
  describeNetworkError, netGuardConfig, readStreamLimited, recordBlock,
  type createHttpClient,
} from '@yuedu/core';
import { UA_RETRY_STATUS, isRateLimited, proxyStatusAction, shouldRetryUpstream5xx } from '../../proxy-status';
import { REFERER_RETRY_STATUS } from '../../proxy-referer';
import { isImageProxyRequest, proxyHeaderTimeoutMs } from '../../proxy-timeout';
import { acquireCoverLane, applyPanCookieHeaders, applyProxyCorsException, blockCrossOriginPrivateRedirects, blockCrossOriginPrivateTarget, createCoverFailureRecorder, guardProxyRequest } from './guard';
import type { ServerCacheCategory } from '../../cache-store';
import { sourceCacheKeyPrefix } from '../../cache-store';
import { hlsPlaylistCacheControl, isHlsPlaylist, looksLikeHlsBody } from '../../hls';
// R98：`&w=` 封面缩略图（判据/边界全在 cover-thumb.ts，本文件只做「解密后、存缓存前」这一步）
import { coverThumbEnabled, parseCoverThumbWidth, thumbCover } from '../../cover-thumb';
import { decodeProxyTextBody, maybeDecodeImageBytes, maybePatchHtmlDocument, normalizeProxyTextCharset, serveInlineDataImage } from './doc-patch';
import { sendPassthrough4xx } from './upstream';
import { parseProxyRangeHeader, rewritePlaylistBody, sendMediaStream, sendPartialBody } from './range-hls';
import { originOf, refererChain } from '../../proxy-referer';
import { scopeProxyCredentialHeaders } from '../../proxy-credential-scope';
import type { SourceProxyHeaders } from '../../proxy-source-headers';
import { trackStart } from '../../stall-watch';
import type { createCacheStore } from '../../cache-store';
import type { createFailureGate } from '../../proxy-guard';

export interface ProxyRoutesDeps {
  hub: EngineHub;
  dataDir: string;
  cacheStore: ReturnType<typeof createCacheStore>;
  /** `#967`/`#1009` 失败负缓存 + 主机短断路（全进程唯一实例） */
  proxyFailureGate: ReturnType<typeof createFailureGate>;
  /** 带网络护栏的 HTTP 客户端（唯一实现） */
  proxyHttp: ReturnType<typeof createHttpClient>;
  /** 源级请求头（Cookie / Referer / UA 的唯一推导处）+ `#R18-P0-2` provenance（`declared`） */
  sourceProxyHeaders(sid?: string): Promise<SourceProxyHeaders>;
  /** 源是否允许不安全 TLS（`#428`） */
  sourceAllowsInsecureTls(sid?: string): boolean;
  /** 图片魔数探测（`#249` 的 MIME 兜底） */
  sniffImageType(b: Uint8Array): string | null;
  /** 该源是否漫画源（正文图允许走解密串行闸） */
  isMangaSource(sid: string): boolean;
  /** `#747` 图片解密的串行闸 */
  queuedDecodeImage(sid: string, opts: { url: string; bytes: Uint8Array; isCover?: boolean }): Promise<Uint8Array | null>;
  PROXY_UA_MOBILE: string;
  PROXY_UA_DESKTOP: string;
}

export function registerProxyGetRoutes(app: FastifyInstance, deps: ProxyRoutesDeps): void {
  const {
    hub, dataDir: DATA_DIR, cacheStore, proxyFailureGate, proxyHttp, sourceProxyHeaders,
    sourceAllowsInsecureTls, sniffImageType, isMangaSource,
    queuedDecodeImage, PROXY_UA_MOBILE, PROXY_UA_DESKTOP,
  } = deps;

app.get<{ Querystring: { u?: string; r?: string; sid?: string; cover?: string; retry?: string; cs?: string; ty?: string; dnsIp?: string; h?: string; ua?: string; pan?: string; w?: string } }>('/api/proxy', async (req, reply) => {
  const raw = req.query.u ?? '';
  applyProxyCorsException(req, reply, raw);
  /**
   * `#R14-P0-1` **跨源 ⇒ 私网/回环目标一律 403**（缺陷与口径见 `proxy-private-guard.ts` 头注）。
   *
   * 位置纪律：必须在任何取字节的动作（内联 data 图 / 缓存 / 上游请求）之前 —— 这是
   * 「本机页面用 `/api/proxy` 读 `/api/user/snapshot`」的唯一拦截点；`?dnsIp=` 是实际
   * 连接地址，一并判（否则 `u=http://public.example/&dnsIp=127.0.0.1` 绕过）。
   * 不带 `Origin`（服务端自调 / 同源）保持放行：见 `blockCrossOriginPrivateTarget` 头注。
   */
  if (await blockCrossOriginPrivateTarget(req, reply, raw, typeof req.query.dnsIp === 'string' ? req.query.dnsIp : undefined)) return;
  /**
   * `#1009` **先分类再排队**：封面/图片走独立通道，后面的闸门与熔断都按这个判据分岔。
   * `cover=1` 优先（前端封面专属）；`Accept: image/*` 覆盖正文图与 `<img>`。
   */
  const coverRequest = req.query.cover === '1';
  const acceptHeader = typeof req.headers.accept === 'string' ? req.headers.accept : '';
  const imageRequest = isImageProxyRequest(req.query, acceptHeader);
  if (!guardProxyRequest(raw, proxyFailureGate, reply).ok) return;
  const noteProxyFailure = createCoverFailureRecorder(raw, req.query.cover, proxyFailureGate, Date.now());
  /**
   * `#462` **把代理请求也登记进「在飞动作」**：用户实测的 stall 报告里第一条 `[stall] stall ms=5235`
   * **没有 inflight**（因为此前只有 `/api/run` 登记）⇒ 现场缺了一半。这里用 `res.on('close')`
   * 收尾（不改流程结构）：响应结束或客户端断开都会触发，天然幂等。
   */
  {
    const endTrack = trackStart(`proxy:${String(raw).slice(0, 90)}`);
    reply.raw.on('close', endTrack);
  }
  /**
   * `#691` **客户端断开 ⇒ abort 上游**（`/api/proxy` 此前没有这一条）。
   *
   * 用户实测（花花短剧切源后）：服务端仍挂着一串
   * `[stall] … req GET /api/proxy?u=…@337s`。浏览器切页/切源时早就把那些 `<img>` 撤了，
   * 但服务端只会**等上游超时**（20s，媒体区段 60s）—— 期间并发槽与在飞登记一直被占，
   * 于是下一次切源要排在这些「尸体请求」后面排队，表现为「切源半天不出图」。
   *
   * `writableEnded` 判据：正常写完也会触发 `close`，那种情况不该 abort（响应已发完）。
   */
  const clientAbort = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableEnded) clientAbort.abort();
  });
  // `#441` 内联 `data:image/…`（源声明了解密规则时要能解密，见 `doc-patch.ts` 头注）
  if (await serveInlineDataImage(raw, { sid: req.query.sid, cover: req.query.cover, hub, sniffImageType, reply })) return;
  if (!/^https?:\/\//i.test(raw)) return reply.code(400).send({ error: 'BAD_URL' });
  const sid = req.query.sid;
  // Range 透传（单区段才放行，判据见 `range-hls.ts` 的 `parseProxyRangeHeader`）
  const range = parseProxyRangeHeader(req.headers as Record<string, unknown>);
  /**
   * `#780` **响应头预算**（只到「收到响应头」，响应体预算仍是下面的 `imageDeadline`）：
   * `range` 60s / **封面 4s**（`#1009`）/ 正文图/重试 10s / 普通非图片 20s，
   * 判据唯一实现见 `proxy-timeout.ts`（图片类靠 `Accept: image/*` 识别，见该文件头注）。
   * 主请求与下面的桌面 UA 补发**共用这一档**（补发不得把预算抬回 20s）。
   */
  const headerTimeoutMs = proxyHeaderTimeoutMs({ ...req.query, image: imageRequest }, !!range);
  /**
   * `#369`：RSS 源的站点在 `sourceUrl`（legado/MacCMS 才叫 `bookSourceUrl`）——只读后者
   * 会让**全部 RSS 源**的 `srcSite` 为空，referer 阶梯丢「源站点」这一环（AGE 动漫实测）。
   * ⚠️ `#R14-P0-2`：这里算出的 `srcSite` 同时是「源凭据只在同站注入」的判据基准，
   * 因此**上移到取 header 之前**（判据必须先于注入）。
   */
  const srcRaw = hub.sources.get(sid ?? '')?.raw as Record<string, unknown> | undefined;
  const srcSite = originOf((srcRaw?.['bookSourceUrl'] ?? srcRaw?.['sourceUrl']) as string | undefined);
  // 源自己的头（含源 header 规则里的 Referer / UA / 登录头 / Cookie）作为基底
  const srcHeaders = await sourceProxyHeaders(sid);
  /**
   * `#R14-P0-2` **凭据类只在同站注入**（缺陷与口径见 `proxy-credential-scope.ts` 头注）。
   * 非同站 ⇒ 丢 `Cookie` / `Authorization` / `*token*` / `*login*`，`Referer` / `UA` 照常；
   * 丢弃时打一条每 host 60s 最多 5 条的 `[proxy-cred]` warn（唯一新增观测面）。
   * `pan=1` 的网盘 Cookie 走下面的 `applyPanCookieHeaders`（按平台取），不受本判据影响。
   *
   * `#R18-P0-2` **provenance 分层**：`srcHeaders.declared` = 作者在源静态 `header` 规则里显式声明的
   * 凭据类键（纯 JSON 字面量，带不了用户登录态）⇒ 这些键**跨站保留**；登录头与 jar Cookie 跨站照旧丢。
   */
  const scoped = scopeProxyCredentialHeaders({
    headers: srcHeaders.headers,
    declared: srcHeaders.declared,
    targetUrl: raw,
    siteUrl: srcSite,
    ...(sid ? { sid } : {}),
  });
  const headers: Record<string, string> = {
    'User-Agent': PROXY_UA_MOBILE,
    Accept: '*/*',
    ...scoped.headers,
  };
  /**
   * `#897` 图片地址自带的 `@User-Agent=…`（TVBox 形态，瓜子封面就是它）：
   * 前端 `splitImageUrlTail` 拆出来当 `ua` 参数传进来，这里覆盖默认 UA。
   * 限定 200 字防滥用（本路由本来就接受任意 `u`，UA 只是同一个信任级别）。
   */
  /**
   * `#943` **网盘直链必须带登录 Cookie**（实测：同一 URL 无 Cookie → 412 / 262B HTML，
   * 带 Cookie → 206 / 512B / 魔数 `1a45dfa3`）。而浏览器 `<video>`/`hls.js` 设不了 Cookie 头，
   * 所以前端把这类地址标 `pan=1` 交给本路由，由服务端按 host 判定平台、从自己的网盘 cookie
   * 库里取登录态注入（Cookie 不出服务端，也不进 URL）。
   */
  const panWanted = typeof req.query.pan === 'string' && req.query.pan !== '0';
  if (panWanted) applyPanCookieHeaders(headers, raw, DATA_DIR);
  const uaOverride = typeof req.query.ua === 'string' ? req.query.ua.trim() : '';
  if (uaOverride && uaOverride.length <= 200) headers['User-Agent'] = uaOverride;
  // 区段请求必须要求「不压缩」：一旦上游 gzip 了切片，字节偏移就不再对应文件偏移
  if (range) headers['Range'] = range;
  if (range) headers['Accept-Encoding'] = 'identity';
  /**
   * ⚠️ 旧版 Referer 解析顺序（2026-09-23：**不再默认用资源自身的 origin**）已被
   * 「两段阶梯」取代 —— 那时的单值顺序对 CDN 图床正确、对媒体直链会把 Referer 设错（403）。
   * 历史保留在 git；规则与理由见 `proxy-referer.ts`（含回归锁）。
   */
  // `#369`：`srcSite` 已在取 header 之前算好（`#R14-P0-2` 的判据基准，见上）
  const refKey = Object.keys(headers).find((k) => k.toLowerCase() === 'referer');
  const headerRef = refKey ? headers[refKey]! : '';
  if (refKey) delete headers[refKey]; // 统一由 refererChain 设置，避免出现两个 Referer
  const refChain = refererChain({
    explicit: req.query.r ?? '',
    headerRef,
    srcSite,
    assetOrigin: originOf(raw),
  });
  /**
   * `#691`/`#816` 图片缓存命中：直接回字节（见 `cache-store` 头注）。
   * 位置要求：必须在 `range` 判完之后 —— 有 Range 的是媒体，永远不吃图片缓存。
   * 分类：`cover=1` → 封面；漫画/图集源 → 漫画；其余 → 图片。
   */
  // R64：key 的前缀构造收敛到 `sourceCacheKeyPrefix`（「按源失效」按同一前缀清，防漂移）
  /**
   * R98：`&w=` 缩略图宽度（**必须显式传**才转码；不传 ⇒ 行为与 R97 完全一致）。
   * 缓存 key 必须带上宽度 —— 同一 URL 的 360 缩略图与原始图是两份字节，共用 key 会互相污染。
   */
  const thumbWidth = coverThumbEnabled() ? parseCoverThumbWidth(req.query.w) : null;
  const thumbSuffix = thumbWidth ? `#w${thumbWidth}` : '';
  const imageCacheKey = sid && !range ? `${sourceCacheKeyPrefix(sid)}${raw}${thumbSuffix}` : '';
  const imageCacheCategory: ServerCacheCategory | '' = imageCacheKey
    ? req.query.cover === '1'
      ? 'cover'
      : isMangaSource(sid!)
        ? 'manga'
        : 'image'
    : '';
  if (imageCacheCategory) {
    const hit = await cacheStore.get(imageCacheCategory, imageCacheKey);
    if (hit) {
      reply.header('content-type', hit.type);
      reply.header('x-yuedu-cache', 'hit');
      if (imageCacheCategory === 'cover') reply.header('x-yuedu-cover-cache', 'hit');
      return reply.send(hit.buf);
    }
  }
  /**
   * `#1009` **封面通道排队 + 二次熔断判定**。
   *
   * 为什么必须在缓存命中之后：命中不占上游槽位，不该被封面洪峰误伤。
   * 为什么拿到槽位后**再判一次**熔断：见 `guard.ts` 的 `coverLaneBreakerBlocked` / `acquireCoverLane` 注释。
   */
  if (coverRequest && !range) {
    const lane = await acquireCoverLane({ raw, signal: clientAbort.signal, reply, gate: proxyFailureGate });
    if (lane.blocked) return;
  }
  let res!: Awaited<ReturnType<typeof proxyHttp.request>>;
  let lastRef = '';
  /**
   * `#928` **网络层失败必须在路由内收口**。
   *
   * 缺陷（用户实测「很多播放列表取不到：HTTP 500」）：主请求/换 Referer/换 UA 全部在
   * `try` 之外，`proxyHttp.request` 抛出的 DNS/连接/超时错误直接冒到 Fastify 默认错误处理，
   * 回的是 **500 + `{"code":"NETWORK"}`**，既不是 502（中介故障语义），也不带上游 URL。
   * 前端只能显示「HTTP 500」，用户误以为是上游真 500。
   * 这里统一接住，回 502 + 可读原因 + 上游 URL（诊断头与 body 各一份）。
   */
  let upstreamError: unknown;
  /**
   * `#424`/`#470` **音视频走流式**（根因与实测见 `range-hls.ts` 的 `sendMediaStream` 头注）：
   * 先按流式拿响应头，再由上游 `Content-Type` 决定「管道直出」还是「服务端转缓冲」。
   */
  // `#424`：扩展名判媒体（**不含 `.m3u8`** —— 播放列表要做 HLS 重写，必须缓冲）。
  // `#470` 后这只是**兜底**（上游漏给 Content-Type 的老 CDN），主判据是响应头 MIME。
  const isMediaUrl = /\.(mp4|m4v|mov|webm|mkv|flv|avi|f4v|ts|m4s|mp3|m4a|aac|flac|wav|ogg|opus|mpd)(\?|#|$)/i.test(raw);
  for (let attemptRef = 0; attemptRef < refChain.length; attemptRef++) {
    const h: Record<string, string> = { ...headers };
    /**
     * `#742` **`&h=` Host 头覆盖**（源侧「IP 进 URL + Host 头」形态的接力点，如哔咔封面
     * `http://<CF IP>/static/…,{"headers":{"Host":"storage-b.picacomic.com"}}`）：
     * Cloudflare 按 `Host` 选 vhost，缺了就 404/409 ⇒ 「能登录、图全裂」。
     * 只放行合法主机名（含 `[v6]:port`），含空白/CRLF 的一律丢弃。
     */
    const hostOverride = typeof req.query.h === 'string' ? req.query.h.trim() : '';
    if (hostOverride && /^[a-zA-Z0-9._\-\[\]:]{1,255}$/.test(hostOverride)) h['Host'] = hostOverride;
    const ref = refChain[attemptRef] ?? '';
    lastRef = ref;
    if (ref && /^https?:\/\//i.test(ref)) h['Referer'] = ref;
    try {
      res = await proxyHttp.request(raw, {
        headers: h,
        // `#691`：把「客户端断开」透到 fetch（core 侧 `opts.signal` 已并进内部 controller）
        signal: clientAbort.signal,
        // `#428`：源侧显式开了「忽略 TLS 校验」⇒ 本代理同源同样放行（否则封面/媒体全裂）
        ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
        // 媒体整包/区段都可能很慢（长音频首包、大图床），区段请求给更宽的超时
        timeout: headerTimeoutMs,
        /**
         * `#1009` **封面独占通道**：不占业务请求的域名/任务/全局槽位，也不参与 v2 域名熔断。
         * 封面失败由本路由的 `proxyFailureGate`（3 次 ⇒ 主机短路 2 分钟）快速收口；
         * 正文图/重试不传此开关 ⇒ 行为与从前一致。
         */
        ...(coverRequest ? { lane: 'cover' as const } : {}),
        // `#470`：一律流式拿响应（头到了 core 就返回、并发槽即释放），MIME 分岔在下方
        responseType: 'stream',
        /**
         * `#437` **`&cs=` 显式字符集**（沙箱页 `java.ajax(u,',{"charset":"gbk"}')` 走这条）。
         *
         * 为什么必须由**服务端**解：同步 XHR 规范上**不允许设 `responseType`**（只能 text），
         * 所以壳内拿不到原始字节、无法自己按 GBK 解 —— 只有服务端能按指定字符集解对。
         * 不给 `cs` 时走 core 的自动检测（① Content-Type charset → ② `<meta charset>` → ③ UTF-8）。
         */
        ...(req.query.cs ? { charset: req.query.cs } : {}),
        /**
         * `#742` **`&dnsIp=` 按 IP 直连**（源选项 `dnsIp` 的代理侧接力点）：
         * 只改「域名→地址」，Host 头与 TLS SNI/证书校验仍按 `u` 的域名（= `curl --resolve`）。
         * 目前**前端不主动传**：源侧图片一般直接写 IP（`picac_pool` 的封面模式），
         * 传了才生效；不传 ⇒ 与从前完全一致（零行为变化）。
         */
        ...(typeof req.query.dnsIp === 'string' && req.query.dnsIp.trim() ? { dnsIp: req.query.dnsIp } : {}),
        /**
         * **后台资源一律低优先**（2026-09-26，见 `HttpRequestOptions.priority`）。
         *
         * 护栏的并发槽位是**模块级单例**，图片代理与引擎 `/api/run` 共用：
         * 发现页一屏几十张封面 / 漫画一话上百张图会把 6 个槽位占满，用户这时点卡片，
         * detail/toc 只能排在队尾（实测服务端 +820ms、叠加浏览器同源连接限制 +1784ms）。
         * 标成 low 后：**有空槽照样立刻放行**（吞吐不变），只在排队时让位给交互请求。
         * 这里所有 `/api/proxy` 都是「取资源字节」，没有一条是用户正盯着转圈的解析请求。
         */
        priority: 'low',
      });
    } catch (e) {
      // `#780` ③：连接/响应头超时此前只留 PROXY_FAIL、没有状态码 —— 这里只补采样
      noteProxyFailure(undefined, e);
      upstreamError = e;
      break;
    }
    if (res.status < 400 || attemptRef >= refChain.length - 1) break;
    if (!REFERER_RETRY_STATUS.has(res.status)) break;
    /**
     * `#378` **限流不进 Referer 阶梯**：403 既可能是防盗链、也可能是限流。限流时换
     * Referer 毫无用处（限额按 IP+路径记），只会白打一次并把枯竭的限额再扣一次
     * ⇒ 判据见 `proxy-status.isRateLimited`（唯一实现）。
     */
    if (isRateLimited(res.status, res.headers)) break;
    console.warn(
      // `#458`：**把 sid 与阶梯来源一并打出来** —— 用户实测遇到过「换 Referer 重试：A 源站 → B 站」，
      // 只看两个 Referer 分不清"这是第几档、srcSite 是谁推的"（那次的第一档其实来自该请求的 sid 对应源）。
      `[proxy] 上游 ${res.status}，换 Referer 重试：${ref || '(无)'} → ${refChain[attemptRef + 1] || '(无)'}` +
        `（sid=${sid || '(无)'} · srcSite=${srcSite || '(无)'} · 档 ${attemptRef + 1}/${refChain.length}）(${raw.slice(0, 90)})`,
    );
    // `#424`：这一发是流式的错误响应 ⇒ 先丢弃（取消底层流）再重试，别把连接挂住
    if (res.stream) {
      try {
        await res.stream.cancel();
      } catch {
        /* 已断开 ⇒ 忽略 */
      }
    }
  }
  if (upstreamError) {
    const reason = describeNetworkError(upstreamError, headerTimeoutMs);
    reply.header('x-yuedu-upstream-url', raw.slice(0, 2048));
    return reply.code(502).send({ error: 'PROXY_FAIL', reason, upstreamUrl: raw });
  }
  /**
   * `#367`/`#378` **桌面 UA 补一发**（完整实测与理由见 `upstream.ts` 头注）：
   * Referer 阶梯跑完仍是 400/403/429、且 UA 仍是本代理默认手机 UA（源没自定义 UA）时补一次；
   * **限流不补**（限额按 IP 记，换 UA 无用，只会把枯竭的额度再扣一次）。
   */
  const rateLimited = isRateLimited(res.status, res.headers);
  if (
    !rateLimited &&
    UA_RETRY_STATUS.has(res.status) &&
    headers['User-Agent'] === PROXY_UA_MOBILE
  ) {
    // `#470`：响应体现在是流——补发前必须**丢弃旧流**（否则上游连接被挂住不释放）
    if (res.stream) {
      try {
        await res.stream.cancel();
      } catch {
        /* 已断开 ⇒ 忽略 */
      }
    }
    const h: Record<string, string> = { ...headers, 'User-Agent': PROXY_UA_DESKTOP };
    if (lastRef && /^https?:\/\//i.test(lastRef)) h['Referer'] = lastRef;
    try {
      res = await proxyHttp.request(raw, {
        headers: h,
        // `#428`：与主请求同一判据（桌面 UA 补发也要放行，否则「补发一次反而失败」）
        ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
        // `#742`：桌面 UA 补发同样要带上 `dnsIp`，否则「补发一次反而失败」
        ...(typeof req.query.dnsIp === 'string' && req.query.dnsIp.trim() ? { dnsIp: req.query.dnsIp } : {}),
        // `#780`：补发与主请求同一档响应头预算（图片类 10s）
        timeout: headerTimeoutMs,
        // `#1009`：桌面 UA 补发同样走封面独立通道（与主请求语义一致）
        ...(coverRequest ? { lane: 'cover' as const } : {}),
        responseType: 'stream',
        priority: 'low',
      });
    } catch (e) {
      noteProxyFailure(undefined, e);
      upstreamError = e;
    }
  }
  /**
   * `#928` **上游 5xx 做一次有限重试**（只重试一次、只对 GET 的非 Range 请求）。
   *
   * 直播清单/封面这类「拿到就行」的请求，单机瞬时 5xx 很常见；旧实现直接判死并回 502，
   * 用户看到的就是「播放列表取不到」。只重试 `500/502/503/504`，250ms 退避；
   * `Range` 区段不重试（媒体请求重放成本高，且分片本身还有播放器自己的重试）。
   */
  if (!upstreamError && !range && shouldRetryUpstream5xx(res.status)) {
    // 先丢弃错误响应流，否则上游连接会挂住
    if (res.stream) {
      try {
        await res.stream.cancel();
      } catch {
        /* 已断开 ⇒ 忽略 */
      }
    }
    const h: Record<string, string> = { ...headers };
    if (lastRef && /^https?:\/\//i.test(lastRef)) h['Referer'] = lastRef;
    await new Promise((resolve) => setTimeout(resolve, 250));
    try {
      res = await proxyHttp.request(raw, {
        headers: h,
        signal: clientAbort.signal,
        ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
        ...(typeof req.query.dnsIp === 'string' && req.query.dnsIp.trim() ? { dnsIp: req.query.dnsIp } : {}),
        timeout: headerTimeoutMs,
        ...(coverRequest ? { lane: 'cover' as const } : {}),
        responseType: 'stream',
        priority: 'low',
      });
    } catch (e) {
      noteProxyFailure(undefined, e);
      upstreamError = e;
    }
  }
  if (upstreamError) {
    const reason = describeNetworkError(upstreamError, headerTimeoutMs);
    reply.header('x-yuedu-upstream-url', raw.slice(0, 2048));
    return reply.code(502).send({ error: 'PROXY_FAIL', reason, upstreamUrl: raw });
  }
  /**
   * `#R18-P0-1` **跳转链逐跳复核**（缺陷与选型见 `guard.ts` 的 `blockCrossOriginPrivateRedirects` 头注）。
   *
   * 位置纪律：必须在拿到**最终**响应之后、任何回字节的动作之前 —— 上面的 Referer / UA / 5xx
   * 三次补发都可能换一条重定向链，只有最后这次 `res` 的 `redirects` 才是真正走完的那条；
   * 也必须在状态码映射之前（上游 3xx 已由 core 跟完，这里看到的是落地响应）。
   * 不带 `Origin` 时该函数立刻返回 `false`（自调 / 同源路径行为不变）。
   */
  if (await blockCrossOriginPrivateRedirects(req, reply, res)) return;
  try {
    /**
     * **上游状态码映射**（`#378`）：4xx 透传真实状态码、5xx→502。
     *
     * 判据唯一实现在 `proxy-status.ts`（`proxyStatusAction`），此处只做接线 ——
     * 该文件的头注记录了完整缺陷类别与实测案例（momoa.cc.cd / GitHub API 限流）。
     * 一句话：**502 只留给真正的中介故障**；上游明确的拒绝（403/404/429）原样透传，
     * 让读状态码的调用方（页内脚本）能区分「限流」与「加载失败」。
     */
    /**
     * `#967` 上游这次通了 ⇒ 清掉该 URL 的失败记录与该 host 的连续失败计数
     * （否则「修好了还被短路 5 分钟」）。
     */
    if (res.status < 400) proxyFailureGate.noteOk(String(raw));
    const action = proxyStatusAction(res.status);
    if (action === 'gateway-502') {
      noteProxyFailure(res.status);
      // `#470`：流式响应的错误分支要**丢弃流**（否则上游连接挂住）
      if (res.stream) {
        try {
          await res.stream.cancel();
        } catch {
          /* 已断开 ⇒ 忽略 */
        }
      }
      /**
       * `#928` **把上游状态码与 URL 透传出去**（不改 502 的中介故障语义）：
       * 前端/日志能区分「上游真 500」与「代理自己失败」，不用再靠猜。
       */
      reply.header('x-yuedu-upstream-status', String(res.status));
      reply.header('x-yuedu-upstream-url', raw.slice(0, 2048));
      return reply.code(502).send({ error: `UPSTREAM_${res.status}`, upstreamStatus: res.status, upstreamUrl: raw });
    }
    if (action === 'passthrough-4xx') {
      noteProxyFailure(res.status);
      return sendPassthrough4xx(reply, res, raw);
    }
    let type = res.headers['content-type'] ?? 'application/octet-stream';
    const isMediaMime = /^(audio|video)\//i.test(type);
    /**
     * 客户端显式要了字节段 ⇒ 也按媒体流直通。浏览器媒体元素取音视频固定发
     * `Range: bytes=0-`，而不少音频直链（如 🔊书音M 的 `api.php?kw=…`，302 到
     * kuwo）只有 `application/octet-stream`、URL 也没有扩展名 ⇒ 原来落到下面的
     * 整包缓冲：3.2MB 要 3.6s、9.7MB 超过 10s，`<video>` 一直等不到首包
     * ⇒ 用户看到的是「一直解析媒体地址中」。Range 请求本来就该 206 直出，
     * 流式分支会原样透传 `content-range`/`accept-ranges`，不改变分片语义。
     */
    if (res.stream && (isMediaUrl || isMediaMime || Boolean(range))) {
      return sendMediaStream(reply, res, type);
    }
    /**
     * `#470` **非媒体：服务端把流转回缓冲**（旧实现靠请求期 `responseType:'arraybuffer'`
     * 在 core 里缓冲；现在统一流式拿头，这里补读）。护栏与旧路径**完全一致**：
     * arraybuffer 档 = 8MB×4 = 32MB、令牌桶限速、`netStats` 计数（`readStreamLimited`）。
     * `truncated` 从读取结果拿（流式响应的 `res.truncated` 恒 undefined）——
     * 206 截断改写（`#420`）靠它。
     */
    let truncatedBody = false;
    let buf: Buffer | Uint8Array;
    if (res.stream) {
      /**
       * `#747` **图片响应的体读取预算 = 10s**（文本/HLS 仍不设限，保持旧行为）：
       * `timeout` 只管到响应头，慢镜像的体过去能挂 40~60s（用户日志里那条 60s 就是它），
       * 挂着的请求会持续占浏览器同源连接、把图片洪峰拉长成持续 CPU 压力
       * ⇒ 目录解析被挤到 9~18s。到点取消流 + 抛 `BODY_DEADLINE` ⇒ 前端占位图，不再拖整批。
       */
      const respType = String((res.headers?.['content-type'] ?? res.headers?.['Content-Type'] ?? '') as string);
      /**
       * `#1009` 封面**总预算**：响应头 4s + 响应体 3s ⇒ 最坏 ~7s，低于 stall 看门狗 8s 阈值，
       * 不再出现 `[stall] slow … /api/proxy 已 9~10s`。正文图/重试仍是 10s（既有行为）。
       */
      const imageDeadline = !range
        ? coverRequest
          ? 3_000
          : /^image\/|octet-stream/i.test(respType)
            ? 10_000
            : 0
        : 0;
      const got = await readStreamLimited(res.stream, netGuardConfig().maxBodyBytes * 4, raw, imageDeadline);
      truncatedBody = got.truncated;
      buf = Buffer.from(got.buf);
    } else {
      buf = Buffer.from(res.body as ArrayBuffer);
      truncatedBody = res.truncated === true;
    }
    /**
     * `#437` **`&ty=hex`：回「原始字节的 hex 串」**（对齐 Legado `AnalyzeUrl.kt:461-463` 的 `type` 分支）。
     *
     * 源作者用它做**兜底解码**：`java.bytesToStr(java.hexDecodeToByteArray(hex),'gbk')`
     * （实测千白羽论坛的 `x8Gbk`）。必须在任何文本处理（解密/`<base>` 注入/charset 改写）**之前**转换，
     * 否则拿到的就不是原始字节了。
     */
    if (String(req.query.ty ?? '').toLowerCase() === 'hex') {
      reply.header('content-type', 'text/plain; charset=utf-8');
      reply.header('cache-control', 'public, max-age=3600');
      return reply.send(Buffer.from(Buffer.from(buf).toString('hex'), 'utf8'));
    }
    /** 区段响应（206）：字节不是完整文件，**一律不做图片解密** */
    const partial = res.status === 206;
    const textish = /^text\/|html|json|xml|javascript/i.test(type);
    /**
     * `#743` P0 埋点：文本通道的**同步 CPU**（字符集嗅探/解码 + HTML 补丁 + HLS 重写）
     * 此前没有计时。独占一个 `k=proxy-text`，不并入 `dom-select`/`sync-http` 口径。
     * 只对文本响应计时（图片/媒体走别的分支，记 0ms 会把 n 值撑大、误导均值）。
     */
    const tProxyText = Date.now();
    const proxyTextTimed = textish || /html/i.test(type);
    let decoded: string | null = null;
    if (textish && !partial) {
      decoded = decodeProxyTextBody(buf, type, String(req.query.cs ?? ''));
    }
    // 源声明了图片解密规则 → 服务端跑 JS 解密（失败回落原图，不打断阅读；判据见 `doc-patch.ts`）
    {
      const r = await maybeDecodeImageBytes({
        sid, partial, type, isCover: req.query.cover === '1', buf, raw, hub, queuedDecodeImage, sniffImageType,
      });
      buf = r.buf;
      type = r.type;
    }
    // 上游没给可识别类型时也按魔数纠一次（**只改 type，不动字节** —— 动图靠这条才不会被当成 octet-stream）
    if (!/^image\//i.test(type)) {
      const sniffed = sniffImageType(buf instanceof Buffer ? new Uint8Array(buf) : buf);
      if (sniffed) type = sniffed;
    }
    /**
     * R98 **封面缩略图**（`&w=` 显式开关）：在**解密之后、存缓存之前**缩 ——
     * 这样缓存里存的就是缩略图本身（含 `#w…` 的 key），第二次请求直接吃缓存、不再解码。
     * 边界（动图 / 已够小 / 压完更大 / 解码失败）全部由 `thumbCover()` 返回 `null` 表达 ⇒ 发原图。
     * ⚠️ 只对「完整 200 + 位图」动：206 分片与 HLS/文本一律不进这个分支。
     */
    if (thumbWidth && !partial && res.status === 200 && Buffer.isBuffer(buf)) {
      const thumb = await thumbCover(buf, thumbWidth, type);
      if (thumb) {
        buf = thumb.buf;
        type = thumb.type;
        reply.header('x-yuedu-cover-thumb', String(thumbWidth));
      }
    }
    /**
     * `#691`/`#816` 存图片缓存：只收「完整 200 + 已是图片类型 + 没走 Range」的响应，
     * 且存的是**解密后**的字节。写盘不挡回包（失败只丢本次缓存，不影响这次请求）。
     */
    if (imageCacheCategory && !partial && res.status === 200 && /^image\//i.test(type) && Buffer.isBuffer(buf)) {
      void cacheStore.put(imageCacheCategory, imageCacheKey, buf, type).catch(() => {});
    }
    /**
     * `#914` **回传的是不是 HLS 播放列表**（决定缓存头，见下面 `hlsPlaylistCacheControl`）。
     *
     * ⚠️ 即使 `YUEDU_HLS_REWRITE=0`（故障复现开关）也必须标出来：那时只是不重写文本，
     * 回传的仍然是直播清单 —— 套用 1 小时缓存照样会让 hls.js 永远拿不到新窗口。
     *
     * `#928` **判据不能只看请求 URL**：直播常见「无扩展名入口 302 到带签名的 m3u8」
     * （如 1320dgtv 的 `http://113.98.11.46:3000/<id>`），上游还可能把清单标成
     * `text/plain` / `application/octet-stream`。只按 `raw` + type 判定 ⇒ 漏判 ⇒
     * 套上 1 小时缓存 ⇒ hls.js 反复拿旧窗口（「播几秒就停」）。
     * 因此同时看：请求 URL / 跟随重定向后的最终 URL / 响应体是否以 `#EXTM3U` 起头。
     */
    let isPlaylistBody = false;
    const playlistByUrl =
      !partial && (isHlsPlaylist(type, raw) || isHlsPlaylist(type, res.url));
    // 只解前 4KB 做实体嗅探：图片/媒体动辄几 MB，不能为了判清单把整包转字符串
    const playlistHead = !partial && buf.length ? buf.subarray(0, 4096).toString('utf8') : '';
    const playlistByBody = !!playlistHead && looksLikeHlsBody(playlistHead);
    if (!partial && (playlistByUrl || playlistByBody)) {
      /**
       * `#432` **实体确认**：URL/type 只是粗筛（91视频的播放器页 `t2player.html?url=…m3u8`
       * 也含 `.m3u8`）。不是真播放列表（不以 `#EXTM3U` 起头）就**原样回传** —— 既不重写、
       * 也不改 `content-type`（否则 HTML 会被当清单糟蹋成 `…%3Chtml%3E…` 并以
       * `application/vnd.apple.mpegurl` 回传 ⇒ hls.js `manifestParsingError`）。
       * 见 `hls.ts` 的 `looksLikeHlsBody`（同文件，判据唯一处）。
       */
      if (playlistByBody) {
        isPlaylistBody = true;
        buf = rewritePlaylistBody(Buffer.from(buf), raw, res.url);
        type = 'application/vnd.apple.mpegurl';
      }
    }
    // `#435`/`#457`：被代理的 HTML 文档注 `<base href=上游>`（判据见 `doc-patch.ts`）
    const docText = decoded ?? buf.toString('utf8');
    const patched = maybePatchHtmlDocument({ partial, type, docText, raw });
    if (patched) {
      buf = patched;
      decoded = null; // 已编码回字节（下面不再重复编码）
    }
    if (/^text\/|html|json|xml|javascript/i.test(type)) {
      type = normalizeProxyTextCharset(type);
    }
    // `#743`：文本通道耗时（解码 + 补丁 + 重写 + 重新编码），只在文本类响应上留痕
    if (proxyTextTimed) {
      recordBlock('proxy-text', Date.now() - tProxyText, `${type.split(';')[0]} ${buf.length}B ${raw.slice(0, 90)}`);
    }
    /**
     * `#439` **把「已解对的字符串」重新编码成 UTF-8 字节**回传。
     * 走到这里 `decoded` 非空的仅两类：① 纯文本类（非 html，没走上面的修补分支）；
     * ② 万一 html 修补分支因 `partial` 跳过（206 已排除解码 ⇒ 不会命中）。
     * 一律「字符串 → UTF-8」⇒ 与上面改写后的 `charset=utf-8` 头自洽。
     */
    if (decoded !== null) buf = Buffer.from(decoded, 'utf8');
    reply.header('content-type', type);
    /**
     * `#914` **播放列表不缓存**（判据见 `hls.ts` 的 `hlsPlaylistCacheControl`）。
     * 直播媒体清单是滑动窗口，1 小时缓存会让 hls.js 反复拿到同一份旧窗口 ⇒
     * 分片播完就停（用户实测 18~30s）。分片/图片仍保持长缓存。
     */
    reply.header('cache-control', hlsPlaylistCacheControl(isPlaylistBody, res.url || raw));
    /**
     * `accept-ranges` **跟随上游**，不无条件声明。
     *
     * 实测（禁漫天堂 CDN 的 webp）：同一 URL 直连带 `Range: bytes=0-1023` 也返回
     * `200` 全量、且**没有** `accept-ranges` —— 即该上游根本不支持区段请求。
     * 此时若我们谎称支持，浏览器会对每张图先发一次 Range 再回退全量（白跑一趟），
     * 音频播放器更会被误导成「可以 seek」而卡住。只有上游确实支持（206 或声明了
     * `accept-ranges: bytes`）时才回传。
     */
    if (partial || /bytes/i.test(res.headers['accept-ranges'] ?? '')) {
      reply.header('accept-ranges', 'bytes');
    }
    if (partial) {
      return sendPartialBody(reply, {
        buf,
        truncatedBody,
        upstreamContentRange: res.headers['content-range'] ?? '',
        requestRange: req.headers['range'],
        raw,
      });
    }
    return reply.send(buf);
  } catch (e) {
    noteProxyFailure(undefined, e);
    return reply.code(502).send({ error: `PROXY_FAIL: ${String(e instanceof Error ? e.message : e).slice(0, 80)}` });
  }
});
}
