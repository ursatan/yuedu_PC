/**
 * `/api/proxy` 的 **Range / 媒体流 / HLS 播放列表** 处理（Task5 二次拆分：
 * `routes/proxy.ts` → `routes/proxy/{guard,get,post,doc-patch,range-hls}.ts`）。
 *
 * 判据唯一实现仍在 `../hls.ts` 与 core：这里只做接线（解析单区段 Range、按上游 MIME 分岔、
 * 206 的 `content-range` 截断改写、播放列表重写与基址选择），一个判据都不重写。
 *
 * ⚠️ `isPlaylistBody` 的赋值与 `cache-control` 头留在 `get.ts`（回归锁 `hls-playlist.test.ts`
 * 要求两者同文件、逐字可见）—— 本文件只提供「重写字节」这一步。
 */
import { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';
import { hlsPlaylistBase, rewriteHlsPlaylist } from '../../hls';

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
export function parseProxyRangeHeader(headers: Record<string, unknown>): string {
  const rangeRaw = typeof headers['range'] === 'string' ? (headers['range'] as string).trim() : '';
  return /^bytes=\d*-\d*$/.test(rangeRaw) && rangeRaw !== 'bytes=-' ? rangeRaw : '';
}

/**
 * `#424`/`#470` **媒体：直接管道回客户端**（不缓冲、不过体积护栏 ⇒ 边下边播）。
 *
 * 背景（用户质询「媒体，流式？边加载边播放？」）：页面内 `<video>` 的地址不经本代理，
 * 而嗅探走的 `/api/proxy` 早期是**一次性 arraybuffer 全量** + 体积护栏 ⇒ 大 mp4 被截断
 * （`[net-guard] 响应体超过上限 32MB，已截断`）⇒ 播不了。旧实现只能在**发请求前**靠 URL
 * 扩展名猜（枫叶音乐盒等源的直链 `m801.music.126.net/…/c077/…` 没有扩展名 ⇒ 猜不中 ⇒
 * 整包拉完才播，实测歌单第二首 12.4MB）。现在**上游说了算**：`audio/*|video/*` 一律管道。
 *
 * 判据（`#470` 改为**响应头说了算**）：上游 `Content-Type` 是 `audio/*|video/*`，
 * 或兜底的 URL 扩展名命中（老 CDN 不给准 MIME）。走到这里状态码已是 2xx/3xx。
 * 流式分支**不做**图片解密、魔数纠型、HLS 重写（那三件都要看整包/文本）——
 * 只透传状态 + 头 + 字节。`content-length`/`content-range`/`accept-ranges`
 * 原样给播放器（206 才能续取/拖动）。
 */
export function sendMediaStream(
  reply: FastifyReply,
  res: { status: number; headers: Record<string, string>; stream?: ReadableStream | null },
  type: string,
): FastifyReply {
  reply.code(res.status);
  reply.header('content-type', type);
  if (res.headers['content-length']) reply.header('content-length', res.headers['content-length']);
  if (res.headers['content-range']) reply.header('content-range', res.headers['content-range']);
  if (res.status === 206 || /bytes/i.test(res.headers['accept-ranges'] ?? '')) reply.header('accept-ranges', 'bytes');
  reply.header('cache-control', 'public, max-age=3600');
  return reply.send(Readable.fromWeb(res.stream as Parameters<typeof Readable.fromWeb>[0]));
}

/**
 * 206 透传。`Content-Range` 决定播放器的时间轴长度，**截断时必须改写**：
 * 原样回传一个「总长 N」但只给 M 字节（M < N）会让播放器一直等剩余字节（卡住不动），
 * 改写成 `bytes 0-(M-1)/*` 表示「总长未知的部分内容」，播放器会主动再发 Range 继续取。
 * 未截断时原样透传上游值（含真实总长，进度条才有长度）。
 */
export function sendPartialBody(
  reply: FastifyReply,
  params: {
    buf: Buffer | Uint8Array;
    truncatedBody: boolean;
    upstreamContentRange: string;
    requestRange: unknown;
    raw: string;
  },
): FastifyReply {
  const { buf, truncatedBody, upstreamContentRange: cr, requestRange, raw } = params;
  reply.code(206);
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
    const reqStart = Number((/bytes=(\d+)-/i.exec(String(requestRange ?? '')) || [])[1]);
    const start = Number.isFinite(crStart) ? crStart : Number.isFinite(reqStart) ? reqStart : 0;
    reply.header('content-range', len > 0 ? `bytes ${start}-${start + len - 1}/*` : `bytes */${start}`);
    console.warn(`[proxy] 区段响应被体积护栏截断 → content-range 改写为 bytes ${start}-${start + len - 1}/*（${raw.slice(0, 100)}）`);
  } else if (cr) {
    reply.header('content-range', cr);
  }
  return reply.send(buf);
}

/**
 * 播放列表重写（见 `../hls.ts` 的 `rewriteHlsPlaylist` 注释）。
 *
 * `#914` **基址必须用 `finalUrl`（跟随重定向后的最终 URL）**，不能用原始 `raw`。
 * 直播源（migu 等）常见「gslb 302 → 真实 CDN」：相对子清单按原始 gslb 主机补基址
 * 会得到 `HTTP 661 + 空 body` ⇒ hls.js 永远拿不到子清单，频道 30s+ 不起播。
 * 判据唯一实现见 `hls.ts`（`hlsPlaylistBase`，带回归锁）。
 *
 * `YUEDU_HLS_REWRITE=0` 可关掉重写（故障复现开关）：用户实测过「服务端跑旧 bundle
 * （没有这段重写）⇒ master 多码率源的相对子列表被解析到代理 URL 下 ⇒ `levelParsingError`」。
 * 关掉后才能验证「客户端自带重写后，服务端不重写也能播」这条兜底是否真的有效。
 */
export function rewritePlaylistBody(buf: Buffer, raw: string, finalUrl: string): Buffer {
  if (process.env['YUEDU_HLS_REWRITE'] === '0') return buf;
  try {
    return Buffer.from(rewriteHlsPlaylist(buf.toString('utf8'), hlsPlaylistBase(finalUrl, raw)), 'utf8');
  } catch {
    /* 重写失败 → 回传原列表（相对地址能不能用取决于 hls.js，但至少不阻断） */
    return buf;
  }
}
