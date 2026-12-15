/**
 * `/api/proxy`（GET + POST）路由簇（批4 C4-1：从 `app.ts` **原样搬移**）。
 *
 * ⚠️ 全仓风险最高的一簇，搬移纪律：
 *  · **逐字搬移**，注释即规格（SSRF 守卫、CORS 唯一例外、Range/HLS/文档补丁、负缓存与封面槽位）——
 *    一条注释都不删、一个判据都不改；
 *  · 不碰 `packages/core/src/net/`（网络门禁）与 `YUEDU_GUARD_V2` 的 v1 回退路径：
 *    这里只**调用** `guardProxyUrl` / `proxyHttp`，不重新实现；
 *  · 依赖全部显式注入（源级 header、TLS 例外、负缓存闸、封面槽位、图片解密串行闸），
 *    不在本文件里另建一份。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { Readable } from 'node:stream';
import {
  decodeBytes, describeNetworkError, detectResponseCharset, looksLikeHtmlDocument, netGuardConfig,
  panPlatformOfUrl, readStreamLimited, recordBlock,
  type createHttpClient,
} from '@yuedu/core';
import { UA_RETRY_STATUS, isRateLimited, proxyStatusAction, shouldRetryUpstream5xx } from '../proxy-status';
import { REFERER_RETRY_STATUS } from '../proxy-referer';
import { isImageProxyRequest, proxyHeaderTimeoutMs } from '../proxy-timeout';
import { hostOf } from '../proxy-failure-log';
import { CoverLaneBusyError, coverLane, type CoverLaneLease } from '../cover-lane';
import { guardProxyUrl } from '../proxy-guard';
import { coverFailureSampler, isTimeoutLikeError, shouldNoteCoverFailure } from '../proxy-failure-log';
import { loadTvboxCookies } from '../tvbox-cookies';
import type { ServerCacheCategory } from '../cache-store';
import { hlsPlaylistBase, hlsPlaylistCacheControl, isHlsPlaylist, looksLikeHlsBody, rewriteHlsPlaylist } from '../hls';
import { injectProxiedDocPatches } from '../proxy-doc';
import { originOf, refererChain } from '../proxy-referer';
import { trackStart } from '../stall-watch';
import type { createCacheStore } from '../cache-store';
import type { createFailureGate } from '../proxy-guard';

export interface ProxyRoutesDeps {
  hub: EngineHub;
  dataDir: string;
  cacheStore: ReturnType<typeof createCacheStore>;
  /** `#967`/`#1009` 失败负缓存 + 主机短断路（全进程唯一实例） */
  proxyFailureGate: ReturnType<typeof createFailureGate>;
  /** 带网络护栏的 HTTP 客户端（唯一实现） */
  proxyHttp: ReturnType<typeof createHttpClient>;
  /** 源级请求头（Cookie / Referer / UA 的唯一推导处） */
  sourceProxyHeaders(sid?: string): Promise<Record<string, string>>;
  /** 源是否允许不安全 TLS（`#428`） */
  sourceAllowsInsecureTls(sid?: string): boolean;
  /** 响应里种的 Cookie 必须回收进源 CookieJar */
  mergeSetCookieIntoSource(sid: string | undefined, setCookie: unknown): void;
  /** 图片魔数探测（`#249` 的 MIME 兜底） */
  sniffImageType(b: Uint8Array): string | null;
  /** 该源是否漫画源（正文图允许走解密串行闸） */
  isMangaSource(sid: string): boolean;
  /** `#747` 图片解密的串行闸 */
  queuedDecodeImage(sid: string, opts: { url: string; bytes: Uint8Array; isCover?: boolean }): Promise<Uint8Array | null>;
  PROXY_UA_MOBILE: string;
  PROXY_UA_DESKTOP: string;
}

export function registerProxyRoutes(app: FastifyInstance, deps: ProxyRoutesDeps): void {
  const {
    hub, dataDir: DATA_DIR, cacheStore, proxyFailureGate, proxyHttp, sourceProxyHeaders,
    sourceAllowsInsecureTls, mergeSetCookieIntoSource, sniffImageType, isMangaSource,
    queuedDecodeImage, PROXY_UA_MOBILE, PROXY_UA_DESKTOP,
  } = deps;

app.get<{ Querystring: { u?: string; r?: string; sid?: string; cover?: string; retry?: string; cs?: string; ty?: string; dnsIp?: string; h?: string; ua?: string; pan?: string } }>('/api/proxy', async (req, reply) => {
  // `#326` **本路由唯一的 CORS 例外：回显 `Origin: null`**（`/api/*` 白名单判据不动，见 `cors.ts`）。
  //
  // 为什么需要：RSS 正文里的 `<script>`（源作者写的播放器/加载器，如饭团动漫的
  // `fetch(playUrl)` + hls.js）跑在 `ReaderOverlay` 的 `<iframe srcdoc sandbox>` 里 ——
  // 不透明 origin（opaque）的页面**连同源 3000 都是跨源**，发出的请求 `Origin: null`。
  // 前端（`#326`）把这些请求改写到 `/api/proxy`，但响应没有 ACAO 头 ⇒ 依旧读不到 ⇒
  // `Failed to fetch` 原样复发。`imgSrc()` 的 `<img>` 场景不受 CORS 管，所以以前没暴露。
  //
  // 为什么不违反 `#154`/`#155` 的收紧结论：那两条锁的是**有用户数据/凭据的 `/api` 端点**
  // （snapshot、login-info），且 `corsOriginFor` 回归锁钉死「不出现 `*`」——本路由是
  // **无凭据只读资源端点**（图/音视频/HTML 字节），`sid` 只用于取源头 Referer 与图片解密。
  // `null` 可由父页伪造（`#155` 注释）⇒ 伪造者读到的也只是 proxy 本来就会取的资源，
  // 不涉及任何用户数据端点；请求能力（SSRF 面）与 CORS 无关，加头前后完全一致。
  if (req.headers.origin === 'null') {
    reply.header('access-control-allow-origin', 'null');
    reply.header('vary', 'origin');
    /**
     * `#446` **必须是 `credentials: include` 的那一半**：源作者的页面脚本常用
     * `fetch(u, { credentials: 'include' })` 抓下一页/楼层（千白羽详情页的
     * 「生成 HTML」`downloadThread()` → `Re()` 就是它）。CORS 规范：凭据模式下 **ACAO 不能是
     * `*`**（这里回 `null` ✓）**且必须有 `ACAC: true`**；缺后者时浏览器**直接判 CORS 失败**
     * （字节读不到、`fetch` 抛 TypeError）⇒ 用户看到的「下载 HTML 点了没反应」。
     * 安全性同上面这段：本路由无用户数据，源站 Cookie 由服务端按 `sid` 注入，客户端带不带
     * 凭据都不改变「取到什么」。
     */
    reply.header('access-control-allow-credentials', 'true');
  }
  const raw = req.query.u ?? '';
  /**
   * `#1009` **先分类再排队**：封面/图片走独立通道，后面的闸门与熔断都按这个判据分岔。
   * `cover=1` 优先（前端封面专属）；`Accept: image/*` 覆盖正文图与 `<img>`。
   */
  const coverRequest = req.query.cover === '1';
  const acceptHeader = typeof req.headers.accept === 'string' ? req.headers.accept : '';
  const imageRequest = isImageProxyRequest(req.query, acceptHeader);
  /**
   * `#968` **先守卫再请求**：`www.sudugu.orghttp://…` 这类拼接坏链根本不该发请求。
   * `#967` **负缓存/主机短路**：已经确认取不到的 URL/host 立刻失败，不再等满图片预算。
   * `#1009` 封面短路回 **504 + no-store**（前端 `<img>` 立即走默认封面，不再排队等满超时）。
   */
  {
    const guard = guardProxyUrl(raw);
    if (!guard.ok) {
      console.warn(`[proxy] 源规则 URL 非法（${guard.reason}）：${String(raw).slice(0, 120)}`);
      return reply.code(400).send({ error: `URL 非法：${guard.reason}`, url: String(raw).slice(0, 200) });
    }
    if (proxyFailureGate.hostBlocked(guard.url)) {
      reply.header('cache-control', 'no-store');
      reply.header('retry-after', '120');
      reply.header('x-yuedu-cover-blocked', '1');
      return reply.code(504).send({ error: '该图床近期连续失败，已临时跳过（2 分钟后自动恢复）', url: guard.url });
    }
    if (proxyFailureGate.urlBlocked(guard.url)) {
      reply.header('cache-control', 'no-store');
      reply.header('retry-after', '300');
      reply.header('x-yuedu-cover-blocked', '1');
      return reply.code(504).send({ error: '该资源近期取不到，已临时跳过（5 分钟后自动重试）', url: guard.url });
    }
  }
  /**
   * `#780` ③：封面失败**采样**日志（只观测）。
   * 目的：补上「14/40 到底是 404、429、5xx 还是超时」这个缺失维度 ——
   * 401/403/404 本来就有 `[proxy] 上游 …换 Referer` 痕迹，而 5xx/429/超时此前完全静默。
   * 口径：`cover=1` 才记，每 host 每 60s 最多 5 条（见 `proxy-failure-log.ts`）。
   * 不改重试策略 / 熔断计数 / 超时值 / 响应码，只在 `console.warn` 多一行。
   */
  const proxyFailStartedAt = Date.now();
  const noteProxyFailure = (status?: number, err?: unknown): void => {
    if (!shouldNoteCoverFailure({ cover: req.query.cover, status, hasError: err !== undefined })) return;
    const line = coverFailureSampler.note({
      host: hostOf(raw),
      ...(typeof status === 'number' ? { status } : {}),
      timedOut: err !== undefined ? isTimeoutLikeError(err) : false,
      ms: Date.now() - proxyFailStartedAt,
      url: raw,
    });
    // `#967` 无论是否被采样限流，都要进负缓存（限流只影响日志，不影响策略）
    proxyFailureGate.noteFail(String(raw));
    if (line) console.warn(line);
  };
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
  /**
   * `#441` **内联 `data:image/…` 也要能解密**（91视频：封面与正文图片的 `src` 是
   * `data:image/jpeg;base64,<AES-ECB 密文>`，站点靠自己的 JS 解密后才渲染 ⇒ 我们直接渲染
   * 就是一张裂图）。这条通道没有「上游 URL」可抓 ⇒ 就地：base64 解出字节 → 跑源声明的
   * 图片解密规则（与 http 图片**同一条实现**：`hub.decodeImage`）→ 魔数纠型 → 回传字节。
   *
   * 源**没声明**解密规则 ⇒ 原样回传（等价于浏览器直接渲染该 data URL，零行为变化）。
   * ⚠️ 只认 `data:image/`；其它 `data:`（本地书文本/字体等）不走这里。
   * ⚠️ 前端只在**带 `sid`** 时才会把 `data:image` 送进来（见 `apps/web/src/utils/img.ts`
   * 与壳层 RES 桥）—— 没有源上下文的内联图（主题壁纸、本地书插图）保持原样，不吃这一跳。
   */
  if (/^data:image\//i.test(raw)) {
    const m = /^data:image\/([\w.+-]+);base64,([\s\S]*)$/i.exec(raw);
    if (!m) return reply.code(400).send({ error: 'BAD_DATA_URL' });
    let bytes = Buffer.from(m[2]!, 'base64');
    let inlineType = `image/${m[1]}`;
    const inlineSid = req.query.sid;
    if (inlineSid) {
      try {
        const decoded = await hub.decodeImage(inlineSid, {
          url: 'inline:data-url',
          bytes: new Uint8Array(bytes),
          isCover: req.query.cover === '1',
        });
        if (decoded?.length) bytes = Buffer.from(decoded);
      } catch {
        /* 解密失败 → 回原图（与 http 图片同语义：不打断渲染） */
      }
    }
    const sniffed = sniffImageType(bytes);
    if (sniffed) inlineType = sniffed;
    reply.header('content-type', inlineType);
    reply.header('cache-control', 'public, max-age=3600');
    return reply.send(bytes);
  }
  if (!/^https?:\/\//i.test(raw)) return reply.code(400).send({ error: 'BAD_URL' });
  const sid = req.query.sid;
  /**
   * **Range 透传**（2026-09-24 新增；音频/视频内嵌播放的前提）。
   *
   * 为什么必须有：本路由早期是「一次性 arraybuffer 拉全量 → `reply.send(buf)`」，即
   *   ① 响应里没有 `Accept-Ranges` ⇒ `<audio>`/`<video>` 拖不动进度（拖动=重新整包下载）；
   *   ② 整包还要过 arraybuffer 体积护栏（`YUEDU_NET_MAX_BODY_MB`×4 = 32MB），
   *      长音频/视频会被**静默截断** ⇒ 播到一半就停，且没有任何可观测痕迹。
   * 现在把客户端的 `Range` 原样交给上游，并把 206 的 `Content-Range` 原样回传。
   *
   * 只放行**格式合法的单区段**（`bytes=a-b` / `bytes=a-` / `bytes=-n`）——
   * 多区段（含逗号）与畸形值一律丢弃，退回整包语义（不猜、不自行改写成别的区段）。
   */
  const rangeRaw = typeof req.headers['range'] === 'string' ? req.headers['range'].trim() : '';
  const range = /^bytes=\d*-\d*$/.test(rangeRaw) && rangeRaw !== 'bytes=-' ? rangeRaw : '';
  /**
   * `#780` **响应头预算**（只到「收到响应头」，响应体预算仍是下面的 `imageDeadline`）：
   * `range` 60s / **封面 4s**（`#1009`）/ 正文图/重试 10s / 普通非图片 20s，
   * 判据唯一实现见 `proxy-timeout.ts`（图片类靠 `Accept: image/*` 识别，见该文件头注）。
   * 主请求与下面的桌面 UA 补发**共用这一档**（补发不得把预算抬回 20s）。
   */
  const headerTimeoutMs = proxyHeaderTimeoutMs({ ...req.query, image: imageRequest }, !!range);
  // 源自己的头（含源 header 规则里的 Referer / UA / 登录头 / Cookie）作为基底
  const srcHeaders = await sourceProxyHeaders(sid);
  const headers: Record<string, string> = {
    'User-Agent': PROXY_UA_MOBILE,
    Accept: '*/*',
    ...srcHeaders,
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
  if (panWanted) {
    const platform = panPlatformOfUrl(raw);
    const panCookie = platform ? String(loadTvboxCookies(DATA_DIR).byPan?.[platform] ?? '').trim() : '';
    if (panCookie) {
      headers['Cookie'] = panCookie;
      // 网盘 CDN 对 Referer 也挑剔；缺省给平台首页（有源侧 Referer 时不覆盖）
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'referer')) {
        headers['Referer'] = platform === 'baidu' ? 'https://pan.baidu.com/' : platform === 'uc' ? 'https://drive.uc.cn/' : 'https://pan.quark.cn/';
      }
    }
  }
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
  // `#369`：RSS 源的站点在 `sourceUrl`（legado/MacCMS 才叫 `bookSourceUrl`）——只读后者
  // 会让**全部 RSS 源**的 `srcSite` 为空，referer 阶梯丢「源站点」这一环（AGE 动漫实测）。
  const srcRaw = hub.sources.get(sid ?? '')?.raw as Record<string, unknown> | undefined;
  const srcSite = originOf((srcRaw?.['bookSourceUrl'] ?? srcRaw?.['sourceUrl']) as string | undefined);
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
  const imageCacheKey = sid && !range ? `${sid}|${raw}` : '';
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
   * 为什么拿到槽位后**再判一次**熔断：一批几十张封面会同时通过路由入口的检查；
   * 第一波 3 张在 4s 后超时并触发主机短路时，剩余请求已经排在队列里 ——
   * 这里二次判定让它们立刻 504，而不是再排队、再等满一个超时。
   */
  let coverLease: CoverLaneLease | null = null;
  if (coverRequest && !range) {
    try {
      coverLease = await coverLane().acquire(hostOf(raw) || 'unknown', { signal: clientAbort.signal });
    } catch (e) {
      if (e instanceof CoverLaneBusyError) {
        reply.header('cache-control', 'no-store');
        reply.header('retry-after', '1');
        reply.header('x-yuedu-cover-busy', '1');
        return reply.code(503).send({ error: 'COVER_BUSY', reason: e.message, upstreamUrl: raw });
      }
      throw e;
    }
    if (reply.raw.destroyed) coverLease.release();
    else reply.raw.once('close', () => coverLease?.release());
    if (proxyFailureGate.hostBlocked(raw)) {
      reply.header('cache-control', 'no-store');
      reply.header('retry-after', '120');
      reply.header('x-yuedu-cover-blocked', '1');
      return reply.code(504).send({ error: '该图床近期连续失败，已临时跳过（2 分钟后自动恢复）', url: raw });
    }
    if (proxyFailureGate.urlBlocked(raw)) {
      reply.header('cache-control', 'no-store');
      reply.header('retry-after', '300');
      reply.header('x-yuedu-cover-blocked', '1');
      return reply.code(504).send({ error: '该资源近期取不到，已临时跳过（5 分钟后自动重试）', url: raw });
    }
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
   * `#424` **音视频走流式**（用户质询：「媒体，流式？边加载边播放？页面内自己就可以播放，
   * 为什么嗅探反而不能？」）。
   *
   * 根因：页面内 `<video>` 的地址**不经本代理**（或经 NET 桥但播放器自己按 Range 续取），
   * 而嗅探走的 `/api/proxy` 是**一次性 arraybuffer 全量** + 体积护栏
   * ⇒ 大 mp4 被截断（`[net-guard] 响应体超过上限 32MB，已截断`）⇒ 播不了。
   *
   * `#470` **升级：全部 GET 先按流式拿响应头，收到头之后按上游 `Content-Type` 分岔**——
   * 旧实现只能在**发请求前**靠 URL 扩展名猜（`isMediaUrl`），而枫叶音乐盒等源的直链
   * （`m801.music.126.net/…/c077/4c933979b7d7aa`）**没有扩展名** ⇒ 猜不中 ⇒ 落回
   * arraybuffer 整包（实测歌单第二首 12.4MB：整包拉完才开始播 = 用户看到的 stall；
   * 超过护栏还会被截断）。现在**上游说了算**：`audio/*|video/*` 一律管道，
   * 其余（图片/文本/HLS 清单）再在服务端转缓冲（见下方 `readStreamLimited`）。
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
   * `#367` **桌面 UA 补一发**（蓝奏云整类 400 的解法）。
   *
   * 实测（2026-10-09，`moshanging.lanzout.com/b01jab65i`，全变量分离）：
   *   · 手机 UA 直连 lanzout → **302 → `www.lanzoum.com`** 同路径 → **400**（带不带 Referer 都 400）；
   *   · 桌面 UA（curl 同理）→ lanzout **200 直接出页**，根本不发生重定向。
   * 即蓝奏云 WAF 按 UA 分流：手机 UA 被赶到 lanzoum，而 lanzoum 对「手机 UA 的非浏览器请求」
   * 一律 400（真手机浏览器带 Sec-Fetch/sec-ch-ua 等头，服务端代理拼不齐 ⇒ 过不了）。
   * 本代理默认 UA 是安卓手机 ⇒ **整类蓝奏云链接（网盘类文件宿主的主流形态）全部
   * `UPSTREAM_400`**，用户表现为「页内测试版链接 获取：全部 HTTP 502」。
   *
   * 修法：referer 阶梯跑完仍是 **400**、且 UA 还是**本代理默认手机 UA**（源没自定义 UA）
   * 时，换桌面 UA 补一发——拿「桌面真浏览器」的语义。只补一次、只对 400，
   * 不动 4xx 换 Referer 的既有阶梯；源显式配了 UA 时尊重源配置不补。
   *
   * `#378` **扩展**：`400` 之外再加 **`403` / `429`** —— 这两类同样可由「UA 被 WAF 拒」
   * 造成（GitHub API 无 UA 即 403「Request forbidden by administrative rules」），
   * 补一发桌面 UA 能覆盖该整类。
   *
   * ⚠️ **但限流必须排除**：上游是**限流**（`x-ratelimit-remaining: 0`，或 429）时换 UA
   * 毫无用处（限额按 IP 记，与 UA 无关），只是白白多打一次、把本就枯竭的限额再扣一次
   * ⇒ 见到限流头就**直接透传**，不补发。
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
      reply.header('x-yuedu-upstream-url', raw.slice(0, 2048));
      // 透传上游的诊断头（限流/重试语义），缺失则不回
      const ra = res.headers['retry-after'];
      if (ra) reply.header('retry-after', String(ra));
      const rl = res.headers['x-ratelimit-remaining'];
      if (rl) {
        reply.header('x-ratelimit-remaining', String(rl));
        const rlReset = res.headers['x-ratelimit-reset'];
        if (rlReset) {
          reply.header('x-ratelimit-reset', String(rlReset));
        }
      }
      // 上游 4xx 的正文一并回传（GitHub 会给 `{"message":"API rate limit exceeded..."}`，
      // 比我们的信封更有诊断价值；站点脚本若读 body 也能拿到）。
      // `#470`：响应体现在是流 ⇒ 错误正文从流里读（错误体都很小，护栏按文本 8MB 足够）
      const errBody: Buffer | Uint8Array = res.stream
        ? Buffer.from((await readStreamLimited(res.stream, netGuardConfig().maxBodyBytes, raw)).buf)
        : Buffer.from((res.body as ArrayBuffer) ?? new ArrayBuffer(0));
      return reply
        .code(res.status)
        .header('content-type', res.headers['content-type'] ?? 'application/json; charset=utf-8')
        .send(errBody);
    }
    let type = res.headers['content-type'] ?? 'application/octet-stream';
    /**
     * `#424`/`#470` **媒体：直接管道回客户端**（不缓冲、不过体积护栏 ⇒ 边下边播）。
     *
     * 判据（`#470` 改为**响应头说了算**）：上游 `Content-Type` 是 `audio/*|video/*`，
     * 或兜底的 URL 扩展名命中（老 CDN 不给准 MIME）。走到这里状态码已是 2xx/3xx。
     * 流式分支**不做**图片解密、魔数纠型、HLS 重写（那三件都要看整包/文本）——
     * 只透传状态 + 头 + 字节。`content-length`/`content-range`/`accept-ranges`
     * 原样给播放器（206 才能续取/拖动）。
     */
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
      reply.code(res.status);
      reply.header('content-type', type);
      if (res.headers['content-length']) reply.header('content-length', res.headers['content-length']);
      if (res.headers['content-range']) reply.header('content-range', res.headers['content-range']);
      if (res.status === 206 || /bytes/i.test(res.headers['accept-ranges'] ?? '')) reply.header('accept-ranges', 'bytes');
      reply.header('cache-control', 'public, max-age=3600');
      return reply.send(Readable.fromWeb(res.stream as Parameters<typeof Readable.fromWeb>[0]));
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
    /**
     * `#439` **文本类响应：先按上游字符集解码**（`detectCharset`/`decodeBytes` = core 唯一实现）。
     *
     * 缺陷类别（用户实测：千白羽小说站经本代理整页 `����`；重启多次无效）：
     * 本路由取的是 **原始字节**（`responseType:'arraybuffer'`，为解密/`ty=hex`/HLS 重写服务）
     * ⇒ core 的文本分支**不执行**；而下游的字符串处理（`#435` HTML 文档修补）却写成
     * `buf.toString('utf8')` ⇒ **GBK 字节被按 UTF-8 解**，每个汉字变 U+FFFD `�`，
     * 再 `Buffer.from(str,'utf8')` 回写 ⇒ 不可逆损坏；`#437` 的 content-type 改写
     * （`charset=utf-8`）又让客户端放心按 UTF-8 解 ⇒ 满屏 `�`。
     * 修法：**先解对**（① `&cs=` 显式 → ② 上游 `Content-Type` charset → ③ `<meta charset>`
     * 嗅探 → ④ UTF-8），再做字符串处理，最后统一以 UTF-8 回传（见本文件尾部 `#437` 改写）。
     */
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
      decoded = decodeBytes(buf, detectResponseCharset(buf, type, String(req.query.cs ?? '')));
    }
    // 源声明了图片解密规则 → 服务端跑 JS 解密（失败回落原图，不打断阅读）
    // ⚠️ 206 绝不解密：解密规则面向完整文件（切条/异或等），对切片跑只会产出坏字节
    /**
     * `#435` **解密只对「像图片」的响应做**：明确是文本/标记/媒体流的响应一律跳过。
     *
     * 实测（91视频，用户日志）：**播放器页**的 URL（`ha2…/t2player.html?url=…m3u8`）也会经代理取到
     * （响应 `text/html`），而旧判据只排除 `audio|video` ⇒ 把整页 HTML 当密文喂给 `coverDecodeJs`
     * ⇒ `Provider routines::wrong final block length` 刷屏，且这条 warn 与「正片播放」无关，
     * 会把排查引偏（用户正是拿它来问「播放器全黑」）。
     * ⚠️ **不能**改成 `/^image\//` 白名单：不少源把封面按 `application/octet-stream` 返回
     *   （见 `apps/web/src/utils/img.ts` 头注「上游把动图当 octet-stream」），白名单会把它们的解密整块关掉。
     * `mpegurl`：嗅探到的 m3u8 清单同样带 `sid` 走本路由，也不是密文图片。
     */
    const notImageish = /^audio|^video|^text\/|json|xml|javascript|xhtml|mpegurl/i.test(type);
    /**
     * `#769` **无解密规则就别排队**：`queuedDecodeImage` 会先进串行链、再等
     * `foregroundGate.waitIdle()`（上限 5s），而 `hub.decodeImage` 对「规则为空」的源只返回 null。
     * ⇒ 交互请求在飞时，没有 `coverDecodeJs` 的源（语料里绝大多数）封面被白白推迟最多 5s。
     * 实测速读谷：直连同一批封面 184~644ms，用户日志里 `/api/proxy` 9~18s（叠加 `#477` 冻结）。
     * 判据与 `decodeImage` 完全一致 ⇒ 有规则的源行为不变。
     */
    const isCoverImg = req.query.cover === '1';
    const needDecode = !!sid && !partial && !notImageish && hub.hasImageDecodeRule(sid, isCoverImg);
    if (needDecode) {
      try {
        const decoded = await queuedDecodeImage(sid, { url: raw, bytes: new Uint8Array(buf), isCover: isCoverImg });
        if (decoded?.length) {
          buf = Buffer.from(decoded);
          // 解密后按魔数纠正 content-type（上游常给 octet-stream，浏览器需要正确类型才渲染）
          const sniffed = sniffImageType(buf);
          if (sniffed) type = sniffed;
        }
      } catch {
        /* 解密失败 → 回传原图 */
      }
    }
    // 上游没给可识别类型时也按魔数纠一次（**只改 type，不动字节** —— 动图靠这条才不会被当成 octet-stream）
    if (!/^image\//i.test(type)) {
      const sniffed = sniffImageType(buf instanceof Buffer ? new Uint8Array(buf) : buf);
      if (sniffed) type = sniffed;
    }
    /**
     * `#691`/`#816` 存图片缓存：只收「完整 200 + 已是图片类型 + 没走 Range」的响应，
     * 且存的是**解密后**的字节。写盘不挡回包（失败只丢本次缓存，不影响这次请求）。
     */
    if (imageCacheCategory && !partial && res.status === 200 && /^image\//i.test(type) && Buffer.isBuffer(buf)) {
      void cacheStore.put(imageCacheCategory, imageCacheKey, buf, type).catch(() => {});
    }
    /**
     * **HLS 播放列表重写**（见 `rewriteHlsPlaylist` 注释）。
     *
     * 位置要求：必须在「图片解密」之后、`content-type` 回传之前 —— 它只改文本不改字节语义，
     * 而区段响应（206）是二进制切片，绝不能走这里。
     *
     * `YUEDU_HLS_REWRITE=0` 可关掉它：这是**故障复现开关** —— 用户实测过「服务端跑旧 bundle
     * （没有这段重写）⇒ master 多码率源的相对子列表被解析到代理 URL 下 ⇒ `levelParsingError`」。
     * 关掉后才能验证「客户端自带重写后，服务端不重写也能播」这条兜底是否真的有效。
     */
    /**
     * `#914` **回传的是不是 HLS 播放列表**（决定缓存头，见下面 `hlsPlaylistCacheControl`）。
     *
     * ⚠️ 即使 `YUEDU_HLS_REWRITE=0`（故障复现开关）也必须标出来：那时只是不重写文本，
     * 回传的仍然是直播清单 —— 套用 1 小时缓存照样会让 hls.js 永远拿不到新窗口。
     */
    let isPlaylistBody = false;
    /**
     * `#928` **判据不能只看请求 URL**：直播常见「无扩展名入口 302 到带签名的 m3u8」
     * （如 1320dgtv 的 `http://113.98.11.46:3000/<id>`），上游还可能把清单标成
     * `text/plain` / `application/octet-stream`。只按 `raw` + type 判定 ⇒ 漏判 ⇒
     * 套上 1 小时缓存 ⇒ hls.js 反复拿旧窗口（「播几秒就停」）。
     * 因此同时看：请求 URL / 跟随重定向后的最终 URL / 响应体是否以 `#EXTM3U` 起头。
     */
    const playlistByUrl =
      !partial && (isHlsPlaylist(type, raw) || isHlsPlaylist(type, res.url));
    // 只解前 4KB 做实体嗅探：图片/媒体动辄几 MB，不能为了判清单把整包转字符串
    const playlistHead = !partial && buf.length ? buf.subarray(0, 4096).toString('utf8') : '';
    const playlistByBody = !!playlistHead && looksLikeHlsBody(playlistHead);
    if (!partial && (playlistByUrl || playlistByBody)) {
      const playlistText = buf.toString('utf8');
      /**
       * `#432` **实体确认**：URL/type 只是粗筛（91视频的播放器页 `t2player.html?url=…m3u8`
       * 也含 `.m3u8`）。不是真播放列表（不以 `#EXTM3U` 起头）就**原样回传** —— 既不重写、
       * 也不改 `content-type`（否则 HTML 会被当清单糟蹋成 `…%3Chtml%3E…` 并以
       * `application/vnd.apple.mpegurl` 回传 ⇒ hls.js `manifestParsingError`）。
       * 见 `hls.ts` 的 `looksLikeHlsBody`（同文件，判据唯一处）。
       */
      const text = playlistText;
      if (playlistByBody) {
        isPlaylistBody = true;
        if (process.env['YUEDU_HLS_REWRITE'] !== '0') {
          try {
            /**
             * `#914` **基址必须用 `res.url`（跟随重定向后的最终 URL）**，不能用 `raw`。
             * 直播源（migu 等）常见「gslb 302 → 真实 CDN」：相对子清单按原始 gslb 主机补基址
             * 会得到 `HTTP 661 + 空 body` ⇒ hls.js 永远拿不到子清单，频道 30s+ 不起播。
             * 判据唯一实现见 `hls.ts`（`hlsPlaylistBase`，带回归锁）。
             */
            buf = Buffer.from(rewriteHlsPlaylist(text, hlsPlaylistBase(res.url, raw)), 'utf8');
          } catch {
            /* 重写失败 → 回传原列表（相对地址能不能用取决于 hls.js，但至少不阻断） */
          }
        }
        type = 'application/vnd.apple.mpegurl';
      }
    }
    /**
     * `#435` **被代理的 HTML 文档**：注 `<base href=上游>` + 还原 `location.search`。
     *
     * 场景：正文里的 `<iframe src>` 被壳层换成 `/api/proxy?u=…`（`#363`），
     * 而站点播放器页既用**相对路径**引自己的 JS（`hls7.min.js`），又从
     * `window.location.search` 读 `url=` ⇒ 文档 URL 变成代理地址后两者同时失效
     * ⇒ **播放器全黑**（真机 CDP 复现；判据与修法见 `proxy-doc.ts` 头注）。
     * 只对 HTML 响应做（清单/图片/206 切片都不受影响）。
     */
    /**
     * `#457` 加 `looksLikeHtmlDocument`：**只看 content-type 不够** —— 实测
     * `www.yckceo.com/index/durl/add.html?data=…` 在 `text/html` 下回的是一行纯文本 URL（62 字节），
     * 补丁被注入到纯文本前 ⇒ 站内脚本（经壳层 NET 桥 fetch 它）拿到的是 `<base href=…><script>…` 这串
     * 标记 ⇒ 弹层里"生成地址"被污染 ⇒ 复制到导入框报「请输入 http(s) 开头的地址」（用户 2026-10-14 实测）。
     */
    const docText = decoded ?? buf.toString('utf8');
    if (!partial && /html/i.test(type) && looksLikeHtmlDocument(docText)) {
      // `#439`：用**已按上游字符集解好**的字符串做修补（`decoded` 非空时）——
      // 旧写法 `buf.toString('utf8')` 会把 GBK 文档整篇毁成 `�`（见上面 `#439` 注释）。
      buf = Buffer.from(injectProxiedDocPatches(docText, raw), 'utf8');
      decoded = null; // 已编码回字节（下面不再重复编码）
    }
    /**
     * `#437` **文本响应的 `charset` 必须改写成 `utf-8`**（`#439` 修正了它的前提）。
     *
     * 本路由回传的文本 body 是**先按上游字符集解对、再按 UTF-8 编码**的字节
     * （`#439`：`detectCharset`/`decodeBytes`，见上方注释；`#437` 当时的注释误以为
     *  body 本来就是 core 文本分支解好的串 —— 那条分支在本路由**根本不执行**，
     *  真实情况是原始字节，所以旧实现既没解对、又改了头，成了满屏 `�`）。
     * 而上游头里的 charset 只对**上游原始字节**成立 —— 原样透传 `text/html; charset=gb2312`
     * 会让客户端（沙箱页的 `java.ajax`/`fetch`、任何 `<iframe>` 文档）把 **UTF-8 字节按 GBK 解**
     * ⇒ 整页中文乱码（实测「千白羽的小说站」→「鍗冪櫧缇界殑灏忚」）。
     *
     * ⚠️ 只改**文本类**（html/xml/json/js/plain）；图片、mpegurl 清单、二进制一律不动。
     */
    if (/^text\/|html|json|xml|javascript/i.test(type)) {
      type = type.replace(/;\s*charset\s*=\s*[^;]*/gi, '').trim() + '; charset=utf-8';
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
      /**
       * 206 透传。`Content-Range` 决定播放器的时间轴长度，**截断时必须改写**：
       * 原样回传一个「总长 N」但只给 M 字节（M < N）会让播放器一直等剩余字节（卡住不动），
       * 改写成 `bytes 0-(M-1)/*` 表示「总长未知的部分内容」，播放器会主动再发 Range 继续取。
       * 未截断时原样透传上游值（含真实总长，进度条才有长度）。
       */
      reply.code(206);
      const cr = res.headers['content-range'] ?? '';
      if (truncatedBody) {
        const len = buf.byteLength;
        /**
         * `#420` **起点不能写死 0**。
         *
         * 用户实测（逆次元_动漫）：拖动/分段播放时客户端发的是 `Range: bytes=<start>-`，
         * 上游 206 的数据**从 start 开始**；旧实现一律改写 `bytes 0-<M-1>/*` ⇒ 播放器把
         * 「第 start 字节的数据」当成「文件第 0 字节」⇒ 时间轴/续取全错。
         * 起点优先取**上游 `Content-Range` 的起点**（最权威），其次取**请求的 `Range` 起点**，
         * 都取不到才回落 0（= 整段请求）。
         */
        const crStart = Number((/bytes\s+(\d+)-/i.exec(String(cr)) || [])[1]);
        const reqStart = Number((/bytes=(\d+)-/i.exec(String(req.headers['range'] ?? '')) || [])[1]);
        const start = Number.isFinite(crStart) ? crStart : Number.isFinite(reqStart) ? reqStart : 0;
        reply.header('content-range', len > 0 ? `bytes ${start}-${start + len - 1}/*` : `bytes */${start}`);
        console.warn(`[proxy] 区段响应被体积护栏截断 → content-range 改写为 bytes ${start}-${start + len - 1}/*（${raw.slice(0, 100)}）`);
      } else if (cr) {
        reply.header('content-range', cr);
      }
      return reply.send(buf);
    }
    return reply.send(buf);
  } catch (e) {
    noteProxyFailure(undefined, e);
    return reply.code(502).send({ error: `PROXY_FAIL: ${String(e instanceof Error ? e.message : e).slice(0, 80)}` });
  }
});

/**
 * `#418` **`/api/proxy` 的 POST 半边** —— 沙箱页（RSS 启动页 `startJs`）里 `java.ajax` 的 POST 出口。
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
 * ② CORS 例外（`Origin: null` ⇒ 回 `ACAO: null`，与 GET 半边**逐字相同**，理由见该路线注释）。
 *
 * ## 请求体从哪来
 * 前端垫片用 `Content-Type: text/plain` 发（**简单请求 ⇒ 不触发预检**），Fastify 默认解析成
 * 字符串 ⇒ `req.body` 直接就是表单原文；转发上游时**改写**回 `application/x-www-form-urlencoded`
 * （与 core `withFormEncodedBody` 的默认编码一致）。这样无需注册额外的 content-type 解析器。
 *
 * ⚠️ SSRF 面与 GET 半边相同（本服务只绑 127.0.0.1、无鉴权）；本路由只多开「方法」，不多开「可达主机」。
 */
// 表单体原样保留为字符串（Fastify 默认解析器不含 `application/x-www-form-urlencoded`）：
// 启动页垫片用 `text/plain`（默认解析器即有），正文 NET 桥的 fetch 会带**原始** content-type
// ⇒ 这里补一个，两条路都拿到 `req.body` 字符串。
app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body));
app.post<{ Querystring: { u?: string; sid?: string; r?: string; dnsIp?: string; ct?: string } }>('/api/proxy', async (req, reply) => {
  if (req.headers.origin === 'null') {
    reply.header('access-control-allow-origin', 'null');
    reply.header('vary', 'origin');
    // `#446` 同 GET 半边：源脚本的 `fetch(...,{credentials:'include'})` 要 `ACAC: true` 才不被判 CORS 失败
    reply.header('access-control-allow-credentials', 'true');
  }
  const raw = (req.query.u ?? '').trim();
  if (!/^https?:\/\//i.test(raw)) return reply.code(400).send({ error: 'BAD_URL' });
  // `#462` 与 GET 半边同款：登记在飞（收尾用 `res.on('close')`，见 GET 半边的注释）
  {
    const endTrack = trackStart(`proxyPOST:${String(raw).slice(0, 84)}`);
    reply.raw.on('close', endTrack);
  }
  const sid = req.query.sid;
  const srcHeaders = await sourceProxyHeaders(sid);
  const headers: Record<string, string> = { 'User-Agent': PROXY_UA_MOBILE, Accept: '*/*', ...srcHeaders };
  // Referer 统一由 refererChain 给（避免出现两个 Referer，与 GET 半边同一处理）
  const refKey = Object.keys(headers).find((k) => k.toLowerCase() === 'referer');
  const headerRef = refKey ? headers[refKey]! : '';
  if (refKey) delete headers[refKey];
  // `#369`：RSS 源的站点在 `sourceUrl`（legado/MacCMS 才叫 `bookSourceUrl`）
  const srcRaw = hub.sources.get(sid ?? '')?.raw as Record<string, unknown> | undefined;
  const srcSite = originOf((srcRaw?.['bookSourceUrl'] ?? srcRaw?.['sourceUrl']) as string | undefined);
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
