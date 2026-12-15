/**
 * 音频缓存 / 离线任务路由簇（批4 C4-4：从 `app.ts` **原样搬移**，判据与文案一字未改）。
 *
 * 为什么这一簇第二个拆：它只依赖「音频缓存 + 任务历史 + hub（取章节直链）」三样，
 * 且全部状态（任务表 / 并发闸 / 槽位队列）只被本簇读写，搬走不会把共享态切开。
 *
 * 边界：
 *  · 直接挂在同一个 Fastify 实例上（不用 `app.register`，避免封装改变钩子继承）；
 *  · `hub` 只读使用（解析章节 → 直链），与源库写路径无关；
 *  · 路由、判据、错误码、用户可见文案逐字保留。
 */
import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import type { UserDataStore, createHttpClient } from '@yuedu/core';
import { AUDIO_JOB_HISTORY_MAX, AUDIO_JOB_HISTORY_TTL_MS, type createAudioJobHistory } from '../audio-job-history';
import { audioBookKey, audioChapterKey, audioExtOf, isStreamOnlyAudio, makeShelfMatcher, type createAudioCache } from '../audio-cache';
import { REFERER_RETRY_STATUS, originOf, refererChain } from '../proxy-referer';
import { UA_RETRY_STATUS, isRateLimited } from '../proxy-status';

export interface AudioRoutesDeps {
  hub: EngineHub;
  audioCache: ReturnType<typeof createAudioCache>;
  audioJobHistory: ReturnType<typeof createAudioJobHistory>;
  /** 带网络护栏的 HTTP 客户端（与 `/api/proxy` 同一份，见 app.ts 头注） */
  proxyHttp: ReturnType<typeof createHttpClient>;
  /** 源级请求头（Cookie / Referer / UA 的唯一推导处） */
  sourceProxyHeaders(sid?: string): Promise<Record<string, string>>;
  /** 源是否允许不安全 TLS */
  sourceAllowsInsecureTls(sid?: string): boolean;
  /** 用户数据存储：打不开就 503（书架匹配用） */
  userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null>;
  PROXY_UA_MOBILE: string;
  PROXY_UA_DESKTOP: string;
}

export function registerAudioRoutes(app: FastifyInstance, deps: AudioRoutesDeps): void {
  const {
    hub, audioCache, audioJobHistory, proxyHttp, sourceProxyHeaders, sourceAllowsInsecureTls,
    userStoreOr503, PROXY_UA_MOBILE, PROXY_UA_DESKTOP,
  } = deps;

/**
 * **音频缓存**（P1，对齐上游 `AudioCacheManager`）。
 *
 * - `GET /api/audio`：本地已缓存音频**直出**，支持 Range → 206（拖进度必需）。
 *   未命中回 404 `AUDIO_NOT_CACHED`，前端据此回落到普通 `/api/proxy` 流式播放。
 * - `POST /api/audio/prefetch`：播放时后台整章落盘（策略 A：**首播不阻塞**）。
 *   默认 202 立即返回、后台下载；`wait:true` 时等下载完（自检/测试用）。
 * - `POST /api/audio/status`：目录云朵批量查询，按 `chapterUrl` 查真实文件；
 *   流式源（m3u8）返回 `unsupported`，前端提示「流式源不支持离线」。
 * - `GET /api/audio/stats` / `PUT /api/audio/config` / `POST /api/audio/clear`：
 *   设置页「缓存治理」的音频块（配额默认 2GB，超限只淘汰 stream，manual 永不自动删）。
 */

/** 单区段 Range 解析（`bytes=a-b` / `bytes=a-` / `bytes=-n`）；畸形返回 null */
function parseAudioRange(raw: string, total: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(raw.trim());
  if (!m) return null;
  const a = m[1] ?? '';
  const b = m[2] ?? '';
  if (!a && !b) return null;
  if (!a) {
    const n = Number(b);
    if (!Number.isFinite(n) || n <= 0) return null;
    return { start: Math.max(0, total - n), end: total - 1 };
  }
  const start = Number(a);
  let end = b ? Number(b) : total - 1;
  if (!Number.isFinite(start) || start >= total) return null;
  if (!Number.isFinite(end) || end >= total) end = total - 1;
  if (end < start) return null;
  return { start, end };
}

app.get<{ Querystring: { bookUrl?: string; chapterUrl?: string; title?: string } }>(
  '/api/audio',
  async (req, reply) => {
    const bookUrl = String(req.query.bookUrl ?? '').trim();
    const chapterUrl = String(req.query.chapterUrl ?? '').trim();
    const title = String(req.query.title ?? '');
    if (!bookUrl || (!chapterUrl && !title)) {
      return reply.code(400).send({ error: 'BAD_QUERY', detail: 'bookUrl 与 chapterUrl（或 title）必填' });
    }
    const hit = await audioCache.locate(bookUrl, chapterUrl, title);
    if (!hit) return reply.code(404).send({ error: 'AUDIO_NOT_CACHED' });
    reply.header('accept-ranges', 'bytes');
    reply.header('content-type', hit.mime || 'application/octet-stream');
    // 本地文件可能被清理/替换，播放器必须每次回源校验（不要被 304 缓存住）
    reply.header('cache-control', 'no-cache');
    const rangeRaw = typeof req.headers.range === 'string' ? req.headers.range : '';
    if (!rangeRaw) {
      reply.header('content-length', String(hit.bytes));
      return reply.send(fs.createReadStream(hit.path));
    }
    const range = parseAudioRange(rangeRaw, hit.bytes);
    if (!range) {
      return reply.code(416).header('content-range', `bytes */${hit.bytes}`).send();
    }
    reply.code(206);
    reply.header('content-range', `bytes ${range.start}-${range.end}/${hit.bytes}`);
    reply.header('content-length', String(range.end - range.start + 1));
    return reply.send(fs.createReadStream(hit.path, { start: range.start, end: range.end }));
  },
);

app.post<{
  Body: {
    bookUrl?: string;
    chapters?: Array<{ chapterUrl?: string; title?: string }>;
  };
}>('/api/audio/status', async (req) => {
  const bookUrl = String(req.body?.bookUrl ?? '').trim();
  const chapters = Array.isArray(req.body?.chapters) ? req.body!.chapters! : [];
  if (!bookUrl) return { cached: [], unsupported: [] };
  return audioCache.status(bookUrl, chapters);
});

/**
 * **音频离线任务**（P1.5 手动下载 / P1 自动预取的统一记账）。
 *
 * - 任务只存内存：`queued / running / done / error / cancelled / unsupported`；
 *   关闭界面后任务仍在服务端跑，重新打开播放列表按 `bookUrl` 拉回状态（不会假装下完）。
 * - 并发上限 3：整本下载不会一次打出几百个上游请求。
 * - `mode:'manual'` 的任务在落盘时写 manual，**永不参与配额自动淘汰**。
 */
type AudioJobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'unsupported';

interface AudioJob {
  id: string;
  sid: string;
  bookUrl: string;
  chapterUrl: string;
  title: string;
  mode: 'stream' | 'manual';
  status: AudioJobStatus;
  bytes: number;
  totalBytes: number;
  error?: string;
  quotaOver?: boolean;
  startedAt: number;
  updatedAt: number;
  controller: AbortController;
}

const AUDIO_MAX_CONCURRENT = 3;
const AUDIO_JOB_TTL_MS = 10 * 60_000;
const audioJobs = new Map<string, AudioJob>();
let audioActiveDownloads = 0;
interface AudioSlotWaiter {
  run: () => void;
  cancelled: boolean;
}
const audioSlotQueue: AudioSlotWaiter[] = [];

function pumpAudioSlots(): void {
  while (audioActiveDownloads < AUDIO_MAX_CONCURRENT && audioSlotQueue.length) {
    const w = audioSlotQueue.shift()!;
    if (w.cancelled) continue;
    audioActiveDownloads += 1;
    w.run();
  }
}

function acquireAudioSlot(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(Object.assign(new Error('AUDIO_CANCELLED'), { code: 'CANCELLED' }));
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      waiter.cancelled = true;
      const i = audioSlotQueue.indexOf(waiter);
      if (i >= 0) audioSlotQueue.splice(i, 1);
      reject(Object.assign(new Error('AUDIO_CANCELLED'), { code: 'CANCELLED' }));
    };
    const waiter: AudioSlotWaiter = {
      run: () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      cancelled: false,
    };
    signal.addEventListener('abort', onAbort, { once: true });
    audioSlotQueue.push(waiter);
    pumpAudioSlots();
  });
}

function releaseAudioSlot(): void {
  if (audioActiveDownloads > 0) audioActiveDownloads -= 1;
  pumpAudioSlots();
}

function audioJobKeyOf(bookUrl: string, chapterUrl: string, chapterTitle?: string): string {
  return `${audioBookKey(bookUrl)}:${audioChapterKey(chapterUrl, chapterTitle)}`;
}

function audioJobPublic(j: AudioJob): Record<string, unknown> {
  return {
    id: j.id,
    bookUrl: j.bookUrl,
    chapterUrl: j.chapterUrl,
    title: j.title,
    mode: j.mode,
    status: j.status,
    bytes: j.bytes,
    totalBytes: j.totalBytes,
    ...(j.error ? { error: j.error } : {}),
    ...(j.quotaOver ? { quotaOver: true } : {}),
    startedAt: j.startedAt,
    updatedAt: j.updatedAt,
  };
}

/** 清掉过期终态任务，并把总条数压到 1000 以内（长会话连续听几百章也不会无限涨） */
function pruneAudioJobs(): void {
  const now = Date.now();
  for (const [key, j] of audioJobs) {
    if (j.status !== 'queued' && j.status !== 'running' && now - j.updatedAt > AUDIO_JOB_TTL_MS) {
      audioJobs.delete(key);
    }
  }
  if (audioJobs.size <= 1000) return;
  const terminal = [...audioJobs.entries()]
    .filter(([, j]) => j.status !== 'queued' && j.status !== 'running')
    .sort((a, b) => a[1].updatedAt - b[1].updatedAt);
  for (const [key] of terminal.slice(0, audioJobs.size - 1000)) audioJobs.delete(key);
}

const AUDIO_URL_EXT_RE = /^https?:\/\/[^\s"'<>]+\.(m3u8|mp3|m4a|aac|flac|wav|ogg|opus|webm|mp4)(\?|#|$)/i;

async function prefetchAudioChapter(
  body: {
    sid?: string;
    bookUrl?: string;
    bookTitle?: string;
    chapterUrl?: string;
    chapterTitle?: string;
    payload?: unknown;
    mode?: string;
  },
  job?: AudioJob,
): Promise<{ ok: boolean; cached: boolean; unsupported?: 'hls'; reason?: string; bytes?: number }> {
  const sid = String(body.sid ?? '').trim();
  const bookUrl = String(body.bookUrl ?? '').trim();
  const chapterUrl = String(body.chapterUrl ?? '').trim();
  const chapterTitle = String(body.chapterTitle ?? '');
  // 手动任务在排队期间可能被「升级」为 manual（自动预取任务点了下载按钮）⇒ 以任务为准
  const mode = job?.mode ?? (body.mode === 'manual' ? 'manual' : 'stream');
  if (!sid || !bookUrl || (!chapterUrl && !chapterTitle)) return { ok: false, cached: false, reason: 'BAD_BODY' };
  // 已缓存 ⇒ 不重复下载
  const hit = await audioCache.locate(bookUrl, chapterUrl, chapterTitle);
  if (hit) {
    if (job) {
      job.bytes = hit.bytes;
      job.totalBytes = hit.bytes;
    }
    return { ok: true, cached: true, bytes: hit.bytes };
  }
  // P1：m3u8 不落假缓存，只记标记（供目录提示）
  if (isStreamOnlyAudio(chapterUrl)) {
    await audioCache.markUnsupported(bookUrl, chapterUrl, chapterTitle);
    return { ok: true, cached: false, unsupported: 'hls' };
  }
  const payload = body.payload ?? (chapterUrl ? { chapterUrl, title: chapterTitle } : {});
  let media: { url?: string; format?: string; headers?: Record<string, string>; alternatives?: string[] } | undefined;
  let paragraphs: string[] = [];
  try {
    const r = (await hub.run('content', sid, { action: 'content', id: JSON.stringify(payload) }, undefined, {})) as
      | { media?: typeof media; paragraphs?: string[] }
      | null;
    media = r?.media;
    paragraphs = Array.isArray(r?.paragraphs) ? r!.paragraphs! : [];
  } catch (e) {
    return { ok: false, cached: false, reason: `RESOLVE_FAILED:${String(e instanceof Error ? e.message : e).slice(0, 120)}` };
  }
  const format = String(media?.format ?? '');
  if (isStreamOnlyAudio(chapterUrl, format) || (media?.url && isStreamOnlyAudio(media.url, format))) {
    await audioCache.markUnsupported(bookUrl, chapterUrl, chapterTitle);
    return { ok: true, cached: false, unsupported: 'hls' };
  }
  const rawUrls: string[] = [];
  if (media?.url) rawUrls.push(media.url);
  for (const a of media?.alternatives ?? []) if (a) rawUrls.push(a);
  if (!rawUrls.length) {
    for (const p of paragraphs) if (AUDIO_URL_EXT_RE.test(String(p))) rawUrls.push(String(p));
  }
  const url = rawUrls.find((u) => /^https?:\/\//i.test(u) && !isStreamOnlyAudio(u, format));
  if (!url) return { ok: false, cached: false, reason: 'NO_MEDIA_URL' };

  const srcHeaders = await sourceProxyHeaders(sid);
  const mediaHeaders = media?.headers ?? {};
  const headers: Record<string, string> = {
    'User-Agent': PROXY_UA_MOBILE,
    Accept: '*/*',
    ...srcHeaders,
    ...mediaHeaders,
  };
  /**
   * Referer 不在发请求前写死：走**和 `/api/proxy` 同一条阶梯**（`refererChain` +
   * `REFERER_RETRY_STATUS`/`isRateLimited`，唯一实现见 proxy-referer/proxy-status）。
   * 真实反例（2026-11-16）：书音M 的 aikeu 直链带源站 Referer → 403，带资源自身
   * origin → 200；预取此前只写源站 Referer 且不重试，结果「能播不能离线」。
   */
  const pickReferer = (h: Record<string, string>): string =>
    Object.entries(h).find(([k]) => k.toLowerCase() === 'referer')?.[1] ?? '';
  const declaredRef = pickReferer(mediaHeaders) || pickReferer(srcHeaders);
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === 'referer') delete headers[k];
  }
  const srcRaw = hub.sources.get(sid)?.raw as Record<string, unknown> | undefined;
  const srcSite = originOf((srcRaw?.['bookSourceUrl'] ?? srcRaw?.['sourceUrl']) as string | undefined);
  const refChain = refererChain({ headerRef: declaredRef, srcSite, assetOrigin: originOf(url) });
  let res: Awaited<ReturnType<typeof proxyHttp.request>> | undefined;
  let lastRef = '';
  try {
    for (let attemptRef = 0; attemptRef < refChain.length; attemptRef++) {
      const attemptHeaders: Record<string, string> = { ...headers };
      const ref = refChain[attemptRef] ?? '';
      lastRef = ref;
      if (ref && /^https?:\/\//i.test(ref)) attemptHeaders['Referer'] = ref;
      res = await proxyHttp.request(url, {
        headers: attemptHeaders,
        responseType: 'stream',
        timeout: 60_000,
        ...(job ? { signal: job.controller.signal } : {}),
        ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
      });
      if (res.status < 400 || attemptRef >= refChain.length - 1) break;
      // 判据与 `/api/proxy` 完全一致：只有防盗链类 4xx 才升级；限流/5xx 换 Referer 无用
      if (!REFERER_RETRY_STATUS.has(res.status)) break;
      if (isRateLimited(res.status, res.headers)) break;
      console.warn(
        `[audio-cache] 上游 ${res.status}，换 Referer 重试：${ref || '(无)'} → ${refChain[attemptRef + 1] || '(无)'}` +
          `（sid=${sid} · 档 ${attemptRef + 1}/${refChain.length}）`,
      );
      try {
        await res.stream?.cancel();
      } catch {
        /* 已取消/已结束 */
      }
    }
    /**
     * `#367` **桌面 UA 补发**（与 `/api/proxy` 同一条兜底，判据同 `UA_RETRY_STATUS`）。
     *
     * 真实反例（2026-11-25 · AUD-1 荔枝有声）：同一时刻、同一 URL、同一套 Referer 阶梯，
     * `/api/proxy` 200/206 而预取 403 —— 差别只在代理还有这一步「手机 UA 被 WAF 拒 ⇒ 换桌面 UA
     * 补一发」，预取没有。直连实测：该 CDN 手机 UA → 403、桌面 UA → 200（与 Referer 无关），
     * 即「能播不能离线」的根因就是这条 UA 阶梯缺失，不是源站防盗链。
     *
     * 只补一次、只在 Referer 阶梯跑完仍被拒、且 UA 仍是本代理默认手机 UA（源自己配了 UA 就不动）时；
     * 限流排除口径同代理（限额按 IP 记，换 UA 无用，只会多扣一次额度）。
     */
    if (
      res &&
      UA_RETRY_STATUS.has(res.status) &&
      !isRateLimited(res.status, res.headers) &&
      headers['User-Agent'] === PROXY_UA_MOBILE
    ) {
      try {
        await res.stream?.cancel();
      } catch {
        /* 已取消/已结束 */
      }
      const retryHeaders: Record<string, string> = { ...headers, 'User-Agent': PROXY_UA_DESKTOP };
      if (lastRef && /^https?:\/\//i.test(lastRef)) retryHeaders['Referer'] = lastRef;
      console.warn(
        `[audio-cache] 上游 ${res.status}，换桌面 UA 补发（sid=${sid} · Referer=${lastRef || '(无)'}）`,
      );
      res = await proxyHttp.request(url, {
        headers: retryHeaders,
        responseType: 'stream',
        timeout: 60_000,
        ...(job ? { signal: job.controller.signal } : {}),
        ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
      });
    }
  } catch (e) {
    return { ok: false, cached: false, reason: `FETCH_FAILED:${String(e instanceof Error ? e.message : e).slice(0, 120)}` };
  }
  if (!res) return { ok: false, cached: false, reason: 'FETCH_FAILED:NO_RESPONSE' };
  if (res.status >= 400 || !res.stream) {
    try {
      await res.stream?.cancel();
    } catch {
      /* 已取消/已结束 */
    }
    return { ok: false, cached: false, reason: `UPSTREAM_${res.status}` };
  }
  const mime = String(res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (mime.startsWith('text/') || mime.includes('html')) {
    try {
      await res.stream.cancel();
    } catch {
      /* 已结束 */
    }
    return { ok: false, cached: false, reason: `NOT_MEDIA:${mime}` };
  }
  const finalUrl = String(res.url || url);
  if (isStreamOnlyAudio(finalUrl, format)) {
    try {
      await res.stream.cancel();
    } catch {
      /* 已结束 */
    }
    await audioCache.markUnsupported(bookUrl, chapterUrl, chapterTitle);
    return { ok: true, cached: false, unsupported: 'hls' };
  }
  const ext = audioExtOf(mime, finalUrl);
  const totalHeader = Number(res.headers['content-length']);
  if (job) {
    job.totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;
    job.updatedAt = Date.now();
  }
  const saved = await audioCache.saveFromStream({
    bookUrl,
    bookTitle: body.bookTitle,
    chapterUrl,
    chapterTitle,
    mime: mime || `audio/${ext === 'mp3' ? 'mpeg' : ext}`,
    ext,
    mode,
    signal: job?.controller.signal,
    onProgress: (bytes) => {
      if (!job) return;
      job.bytes = bytes;
      job.updatedAt = Date.now();
    },
    // undici 的 web ReadableStream → Node 流（与 `/api/proxy` 的媒体分支同一转换）
    stream: Readable.fromWeb(res.stream as Parameters<typeof Readable.fromWeb>[0]),
  });
  if (!saved.saved) return { ok: false, cached: false, reason: saved.reason ?? 'SAVE_FAILED', bytes: saved.bytes };
  if (job && mode === 'manual') {
    // 手动内容不计入自动淘汰：如实告诉用户「已超配额但不会被删」
    const st = await audioCache.stats();
    job.quotaOver = st.maxBytes > 0 && st.bytes > st.maxBytes;
  }
  return { ok: true, cached: true, bytes: saved.bytes };
}

async function runAudioJob(
  body: {
    sid?: string;
    bookUrl?: string;
    bookTitle?: string;
    chapterUrl?: string;
    chapterTitle?: string;
    payload?: unknown;
    mode?: string;
  },
  job: AudioJob,
): Promise<void> {
  let acquired = false;
  try {
    await acquireAudioSlot(job.controller.signal);
    acquired = true;
    if (job.controller.signal.aborted) throw Object.assign(new Error('AUDIO_CANCELLED'), { code: 'CANCELLED' });
    job.status = 'running';
    job.updatedAt = Date.now();
    const r = await prefetchAudioChapter(body, job);
    if (job.controller.signal.aborted) {
      job.status = 'cancelled';
      job.error = '已取消';
    } else if (r.unsupported) {
      job.status = 'unsupported';
      job.error = '流式源不支持离线';
    } else if (r.ok) {
      job.status = 'done';
      if (r.bytes !== undefined) {
        job.bytes = r.bytes;
        job.totalBytes = r.bytes;
      }
    } else {
      job.status = 'error';
      job.error = r.reason || '下载失败';
    }
  } catch (e) {
    const aborted = job.controller.signal.aborted || (e as { code?: string }).code === 'CANCELLED';
    job.status = aborted ? 'cancelled' : 'error';
    job.error = aborted ? '已取消' : String(e instanceof Error ? e.message : e).slice(0, 200);
  } finally {
    job.updatedAt = Date.now();
    // 只落失败/取消（成功由磁盘文件与云朵证明，不重复记账）；重启后仍能查到原因
    if (job.status === 'error' || job.status === 'cancelled') audioJobHistory.record(job);
    if (acquired) releaseAudioSlot();
  }
}

app.post<{
  Body: {
    sid?: string;
    bookUrl?: string;
    bookTitle?: string;
    chapterUrl?: string;
    chapterTitle?: string;
    payload?: unknown;
    mode?: string;
    wait?: boolean;
  };
}>('/api/audio/prefetch', async (req, reply) => {
  const body = req.body ?? {};
  const mode: 'stream' | 'manual' = body.mode === 'manual' ? 'manual' : 'stream';
  const bookUrl = String(body.bookUrl ?? '').trim();
  const chapterUrl = String(body.chapterUrl ?? '').trim();
  const chapterTitle = String(body.chapterTitle ?? '');
  if (String(body.wait) === 'true' || body.wait === true) {
    return prefetchAudioChapter(body);
  }
  // 手动下载：先在主线程给出「已缓存 / 流式源」的立即结论，UI 不用等任务跑完
  if (mode === 'manual' && bookUrl && (chapterUrl || chapterTitle)) {
    const hit = await audioCache.locate(bookUrl, chapterUrl, chapterTitle);
    if (hit) return { ok: true, cached: true, bytes: hit.bytes };
    if (isStreamOnlyAudio(chapterUrl)) {
      await audioCache.markUnsupported(bookUrl, chapterUrl, chapterTitle);
      return { ok: true, unsupported: 'hls' };
    }
  }
  if (!bookUrl || (!chapterUrl && !chapterTitle)) {
    return reply.code(400).send({ ok: false, error: 'BAD_BODY' });
  }
  const key = audioJobKeyOf(bookUrl, chapterUrl, chapterTitle);
  const existing = audioJobs.get(key);
  if (existing && (existing.status === 'queued' || existing.status === 'running')) {
    // 自动预取在跑时用户点了「离线到本机」⇒ 升级为 manual（永不自动淘汰）
    if (mode === 'manual') existing.mode = 'manual';
    return reply.code(202).send({ ok: true, queued: true, deduped: true, jobId: key, mode: existing.mode });
  }
  const job: AudioJob = {
    id: key,
    sid: String(body.sid ?? '').trim(),
    bookUrl,
    chapterUrl,
    title: chapterTitle,
    mode,
    status: 'queued',
    bytes: 0,
    totalBytes: 0,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    controller: new AbortController(),
  };
  audioJobs.set(key, job);
  pruneAudioJobs();
  void runAudioJob({ ...body, mode }, job);
  return reply.code(202).send({ ok: true, queued: true, jobId: key, mode });
});

/** 任务状态（关闭界面后重新打开播放列表靠它恢复「还在下 / 已下完 / 失败原因」） */
app.get<{ Querystring: { bookUrl?: string } }>('/api/audio/jobs', async (req) => {
  pruneAudioJobs();
  const bookUrl = String(req.query.bookUrl ?? '').trim();
  return {
    jobs: [...audioJobs.values()]
      .filter((j) => !bookUrl || j.bookUrl === bookUrl)
      .map(audioJobPublic),
  };
});

/**
 * **任务历史**（B2 方案 2）：只记失败 / 取消，按时间倒序。
 * 与 `/api/audio/jobs` 分开是刻意的：内存任务表反映「正在下/本次会话」，
 * 历史反映「上次为什么没下下来」，混在一起会让重启后的列表被旧失败占满。
 */
app.get<{ Querystring: { bookUrl?: string; limit?: string } }>('/api/audio/jobs/history', async (req) => {
  const bookUrl = String(req.query.bookUrl ?? '').trim();
  const limit = Number(req.query.limit);
  return {
    jobs: audioJobHistory.list({
      ...(bookUrl ? { bookUrl } : {}),
      ...(Number.isFinite(limit) && limit > 0 ? { limit: Math.floor(limit) } : {}),
    }),
    max: AUDIO_JOB_HISTORY_MAX,
    ttlMs: AUDIO_JOB_HISTORY_TTL_MS,
  };
});

app.post<{ Body: { bookUrl?: string; chapterUrl?: string; chapterTitle?: string } }>(
  '/api/audio/cancel',
  async (req) => {
    const bookUrl = String(req.body?.bookUrl ?? '').trim();
    const chapterUrl = String(req.body?.chapterUrl ?? '').trim();
    const chapterTitle = String(req.body?.chapterTitle ?? '');
    if (!bookUrl || (!chapterUrl && !chapterTitle)) return { ok: false, cancelled: false, error: 'BAD_BODY' };
    const job = audioJobs.get(audioJobKeyOf(bookUrl, chapterUrl, chapterTitle));
    if (!job || (job.status !== 'queued' && job.status !== 'running')) {
      return { ok: true, cancelled: false, status: job?.status ?? 'missing' };
    }
    job.controller.abort();
    job.status = 'cancelled';
    job.error = '已取消';
    job.updatedAt = Date.now();
    return { ok: true, cancelled: true };
  },
);

app.get('/api/audio/stats', async () => audioCache.stats());

/**
 * P2：清理残留（进程中断的 `.tmp-*`、空书目录、空索引项）。
 * 已记账的音频文件一个都不动 —— 与 `clear` 区分开，避免用户误以为会删缓存。
 */
app.post('/api/audio/prune', async () => {
  const pruned = await audioCache.prune();
  return { ok: true, pruned, stats: await audioCache.stats() };
});

/**
 * P2：无主缓存**预览**（只读）。
 * 无主 = 目录里有缓存、但对应书已不在书架；用户拍板要「先给清单再确认」，
 * 且清理范围包含 `mode:'manual'`。这里绝不删东西，只回报清单与合计。
 */
app.post('/api/audio/orphans', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const books = await store.listBooks();
  const scan = await audioCache.listOrphans(makeShelfMatcher(books.map((b) => b.bookUrl)));
  const totals = scan.orphans.reduce(
    (acc, o) => ({
      books: acc.books + 1,
      items: acc.items + o.items,
      bytes: acc.bytes + o.bytes,
      manualItems: acc.manualItems + o.manualItems,
      manualBytes: acc.manualBytes + o.manualBytes,
    }),
    { books: 0, items: 0, bytes: 0, manualItems: 0, manualBytes: 0 },
  );
  return { orphans: scan.orphans, totals, unattributed: scan.unattributed };
});

/**
 * P2：确认后删除无主缓存（**含 manual**，与配额淘汰的「只删 stream」是两套语义）。
 * 双重校验：拿客户端回传的 bookKeys 去重新算一次无主集合，
 * 确认后又被加回书架的书（或 key 不存在）一律跳过，避免误删。
 */
app.post<{ Body: { bookKeys?: string[] } }>('/api/audio/purge-orphans', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const keys = Array.isArray(req.body?.bookKeys) ? req.body.bookKeys.filter((k) => typeof k === 'string') : [];
  if (!keys.length) return reply.code(400).send({ error: 'BAD_BODY' });
  const books = await store.listBooks();
  const scan = await audioCache.listOrphans(makeShelfMatcher(books.map((b) => b.bookUrl)));
  const allowed = new Set(scan.orphans.map((o) => o.bookKey));
  const target = keys.filter((k) => allowed.has(k));
  const cleared = await audioCache.removeBooks(target);
  return {
    ok: true,
    cleared,
    skipped: keys.length - target.length,
    stats: await audioCache.stats(),
  };
});

app.put<{ Body: { maxBytes?: unknown } }>('/api/audio/config', async (req) => {
  await audioCache.updateConfig(req.body ?? {});
  return { ok: true, stats: await audioCache.stats() };
});

app.post<{ Body: { bookUrl?: string; bookKey?: string } }>('/api/audio/clear', async (req) => {
  const bookUrl = String(req.body?.bookUrl ?? '').trim();
  const bookKey = String(req.body?.bookKey ?? '').trim();
  const byKey = /^[0-9a-f]{16}$/i.test(bookKey);
  // 清理前先停掉这本书在跑的任务，避免清完又被写回来（按 bookKey 精确删时无法对应任务，跳过）
  if (!byKey) {
    for (const [key, job] of audioJobs) {
      if (bookUrl && job.bookUrl !== bookUrl) continue;
      if (job.status === 'queued' || job.status === 'running') {
        try {
          job.controller.abort();
        } catch {
          /* 已完成 */
        }
      }
      audioJobs.delete(key);
    }
  }
  // 按 bookKey 精确删：索引重建后 `bookUrl` 为空的条目只能走这条路（按 URL 会误清全盘）
  const cleared = byKey ? await audioCache.removeBooks([bookKey]) : await audioCache.clear(bookUrl || undefined);
  return { ok: true, cleared, stats: await audioCache.stats() };
});
}
