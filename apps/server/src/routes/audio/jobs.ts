/**
 * 音频离线任务路由（Task5 二次拆分：`routes/audio.ts` → `routes/audio/{stats,jobs,offline}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，4 段，均夹在「缓存直出」与「配额治理」之间）：
 *  · `POST /api/audio/prefetch`（自动预取 / 手动离线，`wait:true` 走同步自检）
 *  · `GET  /api/audio/jobs`（本次会话在跑 / 已结束的任务）
 *  · `GET  /api/audio/jobs/history`（只记失败 / 取消，B2 方案 2）
 *  · `POST /api/audio/cancel`
 *
 * 这些端点必须注册在 `registerAudioCacheRoutes()` 之后、`registerAudioCacheAdminRoutes()` 之前：
 * `printRoutes()` 的子节点顺序就是注册顺序（inject 基线含路由树），集中注册会改变它。
 */
import type { FastifyInstance } from 'fastify';
import { AUDIO_JOB_HISTORY_MAX, AUDIO_JOB_HISTORY_TTL_MS, type createAudioJobHistory } from '../../audio-job-history';
import { isStreamOnlyAudio, type createAudioCache } from '../../audio-cache';
import type { AudioJob, AudioOffline } from './offline';

export interface AudioJobRoutesDeps {
  audioCache: ReturnType<typeof createAudioCache>;
  audioJobHistory: ReturnType<typeof createAudioJobHistory>;
  offline: AudioOffline;
}

export function registerAudioJobRoutes(app: FastifyInstance, deps: AudioJobRoutesDeps): void {
  const { audioCache, audioJobHistory, offline } = deps;
  const { jobs: audioJobs, jobKeyOf: audioJobKeyOf, jobPublic: audioJobPublic } = offline;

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
      return offline.prefetchAudioChapter(body);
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
    offline.pruneJobs();
    void offline.runAudioJob({ ...body, mode }, job);
    return reply.code(202).send({ ok: true, queued: true, jobId: key, mode });
  });

  /** 任务状态（关闭界面后重新打开播放列表靠它恢复「还在下 / 已下完 / 失败原因」） */
  app.get<{ Querystring: { bookUrl?: string } }>('/api/audio/jobs', async (req) => {
    offline.pruneJobs();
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
}
