/**
 * 音频离线下载引擎（Task5 二次拆分：`routes/audio.ts` → `routes/audio/{stats,jobs,offline}.ts`）。
 *
 * 为什么单独一层：任务表 / 并发闸 / 槽位队列 / 上游取流阶梯（Referer 阶梯 → 桌面 UA 补发）
 * 只被「预取」与「任务路由」读写，和「缓存直出」「配额治理」无关。抽成工厂后状态归一处，
 * 路由文件只负责挂端点，模块顶层不再有可变的共享态。
 *
 * 纪律：判据、错误码、日志前缀、用户可见文案逐字保留（原样搬移，不做逻辑改动）。
 */
import { Readable } from 'node:stream';
import type { EngineHub } from '@yuedu/facade';
import type { createHttpClient } from '@yuedu/core';
import type { createAudioJobHistory } from '../../audio-job-history';
import { audioBookKey, audioChapterKey, audioExtOf, isStreamOnlyAudio, type createAudioCache } from '../../audio-cache';
import { REFERER_RETRY_STATUS, originOf, refererChain } from '../../proxy-referer';
import { UA_RETRY_STATUS, isRateLimited } from '../../proxy-status';
import type { SourceProxyHeaders } from '../../proxy-source-headers';

export interface AudioOfflineDeps {
  hub: EngineHub;
  audioCache: ReturnType<typeof createAudioCache>;
  audioJobHistory: ReturnType<typeof createAudioJobHistory>;
  /** 带网络护栏的 HTTP 客户端（与 `/api/proxy` 同一份，见 app.ts 头注） */
  proxyHttp: ReturnType<typeof createHttpClient>;
  /** 源级请求头（Cookie / Referer / UA 的唯一推导处） */
  sourceProxyHeaders(sid?: string): Promise<SourceProxyHeaders>;
  /** 源是否允许不安全 TLS */
  sourceAllowsInsecureTls(sid?: string): boolean;
  PROXY_UA_MOBILE: string;
  PROXY_UA_DESKTOP: string;
}

/**
 * **音频离线任务**（P1.5 手动下载 / P1 自动预取的统一记账）。
 *
 * - 任务只存内存：`queued / running / done / error / cancelled / unsupported`；
 *   关闭界面后任务仍在服务端跑，重新打开播放列表按 `bookUrl` 拉回状态（不会假装下完）。
 * - 并发上限 3：整本下载不会一次打出几百个上游请求。
 * - `mode:'manual'` 的任务在落盘时写 manual，**永不参与配额自动淘汰**。
 */
export type AudioJobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'unsupported';

export interface AudioJob {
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

/** 预取 / 任务路由共用的请求体（`wait` 只在路由层判断，不进引擎） */
export interface AudioPrefetchBody {
  sid?: string;
  bookUrl?: string;
  bookTitle?: string;
  chapterUrl?: string;
  chapterTitle?: string;
  payload?: unknown;
  mode?: string;
}

const AUDIO_MAX_CONCURRENT = 3;
const AUDIO_JOB_TTL_MS = 10 * 60_000;
const AUDIO_URL_EXT_RE = /^https?:\/\/[^\s"'<>]+\.(m3u8|mp3|m4a|aac|flac|wav|ogg|opus|webm|mp4)(\?|#|$)/i;

export interface AudioOffline {
  jobs: Map<string, AudioJob>;
  jobKeyOf(bookUrl: string, chapterUrl: string, chapterTitle?: string): string;
  jobPublic(j: AudioJob): Record<string, unknown>;
  pruneJobs(): void;
  prefetchAudioChapter(
    body: AudioPrefetchBody,
    job?: AudioJob,
  ): Promise<{ ok: boolean; cached: boolean; unsupported?: 'hls'; reason?: string; bytes?: number }>;
  runAudioJob(body: AudioPrefetchBody, job: AudioJob): Promise<void>;
}

export function createAudioOffline(deps: AudioOfflineDeps): AudioOffline {
  const {
    hub, audioCache, audioJobHistory, proxyHttp, sourceProxyHeaders, sourceAllowsInsecureTls,
    PROXY_UA_MOBILE, PROXY_UA_DESKTOP,
  } = deps;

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

  async function prefetchAudioChapter(
    body: AudioPrefetchBody,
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

    const srcHeaders = (await sourceProxyHeaders(sid)).headers;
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

  async function runAudioJob(body: AudioPrefetchBody, job: AudioJob): Promise<void> {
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

  return {
    jobs: audioJobs,
    jobKeyOf: audioJobKeyOf,
    jobPublic: audioJobPublic,
    pruneJobs: pruneAudioJobs,
    prefetchAudioChapter,
    runAudioJob,
  };
}
