/**
 * R95（优化项 O2b）：**`/api/*` JSON 响应的按需 gzip**。
 *
 * 为什么需要：R94 首屏实测 `11,248 ms / 562 kB`（400 kbps），而请求面里最大的一笔是
 * `/api/user` 的 **321.5 kB** —— 全是**未压缩** JSON。取证时 API 响应上 `content-encoding`
 * 0 处：R93 只给静态产物补了构建期 `.gz`，JSON 一个字节都没省。实测 `/api/user/snapshot`
 * 197,647 → **47,252 B**（24%）、`/api/sources` 1,946,859 → 530,634 B（27%），六笔合计 −73%
 * ⇒ 首次启动（要读全量书架/源/偏好）与日常启动同时受益。
 *
 * 判据（全部在这里，装配层只挂 hook，不重复判断）：
 *   · **只压文本类**：`application/json` / `*+json` / `text/*`（`text/event-stream` 除外）；
 *   · **只压够大的**：≥ {@link MIN_COMPRESS_BYTES}（小响应压缩后反而更大，还白付 CPU）；
 *   · **客户端要 gzip 才压**：`Accept-Encoding` 协商复用 `static-serve.ts` 的 `acceptsGzip()`
 *     ——R93 已经在那里处理过 `q=0` 明确拒绝与 `*` 兜底，不要再写第二份；
 *   · **不二次编码**：响应已带 `content-encoding`（静态 `.gz`、上游透传的压缩体）一律跳过；
 *   · **不碰流**：`onSend` 拿到的 payload 不是 string/Buffer（Readable、已 hijack 的 SSE）
 *     一律原样返回 —— 给流加 `content-encoding` 会让浏览器一直等 EOF，表现为「页面卡死」。
 *
 * ⚠️ `content-length` 不用自己算：Fastify 在 `onSend` 之后按**最终 payload**（line 691-699
 * of `reply.js`）重算，所以替换成 gzip 字节后长度自动跟随；自己写反而可能写错。
 * ⚠️ `Vary` 必须**追加**不是覆盖：CORS 已写过 `Vary: Origin`，覆盖会让共享缓存串源。
 */
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { acceptsGzip } from './static-serve';

/** 小于这个字节数不压：gzip 头 + 尾部（约 18 B）会吃掉收益，CPU 也白花 */
export const MIN_COMPRESS_BYTES = 1024;

const gzipAsync = promisify(gzip);

/** MIME → 是否值得压（文本才有压缩率；图片/字体/zip 本身就是压缩格式） */
export function compressibleType(contentType: string | undefined): boolean {
  const ct = String(contentType ?? '').toLowerCase();
  if (!ct) return false;
  // SSE 是**逐帧增量**协议：压了浏览器要等 flush 才能解析，事件会成批到达甚至整场挂住
  if (ct.startsWith('text/event-stream')) return false;
  if (ct.startsWith('text/')) return true;
  if (ct.startsWith('application/json')) return true;
  // `application/manifest+json` / `application/ld+json` 这类结构化后缀
  return /\+json\b/.test(ct);
}

export interface CompressVerdictInput {
  contentType?: string;
  acceptEncoding?: string | string[] | undefined;
  /** 响应已带 `content-encoding`（同义于「已经是压缩表示」） */
  alreadyEncoded?: boolean;
  statusCode?: number;
  method?: string;
  /** 待下发字节数（string 按 UTF-8 计） */
  bytes: number;
}

/** 纯判据：给定响应事实，决定「压不压」。抽出来是为了能单测边界，不必起服务。 */
export function shouldCompressReply(i: CompressVerdictInput): boolean {
  if (i.alreadyEncoded) return false;
  // 204/206/304 这类「无体或部分表示」：body 与状态码/Content-Range 强绑定，换编码会自相矛盾
  if (i.statusCode !== undefined && (i.statusCode < 200 || i.statusCode === 204 || i.statusCode === 206 || i.statusCode === 304)) return false;
  // HEAD 无响应体：压了只会让 content-length 与实际 GET 语义分叉
  if ((i.method ?? '').toUpperCase() === 'HEAD') return false;
  if (i.bytes < MIN_COMPRESS_BYTES) return false;
  if (!compressibleType(i.contentType)) return false;
  return acceptsGzip(i.acceptEncoding);
}

/** 把 `accept-encoding` 追加进现有 `Vary`（不覆盖已有的 `Origin` 等维度） */
function appendVary(reply: FastifyReply, token: string): void {
  const cur = String(reply.getHeader('vary') ?? '').trim();
  if (!cur) {
    reply.header('vary', token);
    return;
  }
  const has = cur
    .split(',')
    .some((p) => p.trim().toLowerCase() === token);
  if (!has) reply.header('vary', `${cur}, ${token}`);
}

/**
 * `onSend` 钩子体（**回调式，不是 async 箭头**）：命中判据 ⇒ 异步 gzip 后 `next(null, zipped)`；
 * 否则**同步** `next(null, payload)`。
 *
 * ⚠️ 为什么不用 `async (req, reply, payload) => …`（R95 实测踩过）：
 *   CORS 预检在 `onRequest` 阶段就 `reply.code(204).send()` —— Fastify 对「路由前提前发送」
 *   走的是**挂起到路由结束再补发**的路径。只要 `onSend` 里存在一次 `await`（哪怕
 *   `await Promise.resolve()` 这种空转），路由阶段就会抢先跑出 `404 NOT_FOUND` 并把状态码
 *   盖掉：OPTIONS 预检从 204 变 404，前端所有跨源请求当场全挂
 *   （回归锁：`api-compress-95.test.ts` ③ 的同源预检、以及 R87 的 `/api/proxy` 预检）。
 *   回调式 hook 的无压缩分支是**同步**的，不产生微任务 ⇒ 补发路径仍然赢。
 *
 * 用异步 `gzip`（线程池）而不是 `gzipSync`：`/api/user` 是 300 kB 级，同步压会把事件循环
 * 按住几毫秒到十几毫秒，正是 R94 靠「首屏请求数收敛」省下来的那点预算。
 */
export type OnSendNext = (err: Error | null, payload?: unknown) => void;

export function compressReplyOnSend(
  req: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
  next: OnSendNext,
): void {
  // 流式响应（静态文件 / 代理媒体）/ 空体：不碰
  const isText = typeof payload === 'string';
  if (!isText && !Buffer.isBuffer(payload)) {
    next(null, payload);
    return;
  }
  const buf = isText ? Buffer.from(payload as string, 'utf8') : (payload as Buffer);
  const hit = shouldCompressReply({
    contentType: String(reply.getHeader('content-type') ?? ''),
    acceptEncoding: req.headers['accept-encoding'],
    alreadyEncoded: reply.getHeader('content-encoding') !== undefined,
    statusCode: reply.statusCode,
    method: req.method,
    bytes: buf.length,
  });
  if (!hit) {
    next(null, payload);
    return;
  }
  gzipAsync(buf).then(
    (zipped) => {
      reply.header('content-encoding', 'gzip');
      appendVary(reply, 'accept-encoding');
      next(null, zipped);
    },
    (err: unknown) => next(err instanceof Error ? err : new Error(String(err))),
  );
}
