/**
 * 音频缓存直出与配额治理路由（Task5 二次拆分：`routes/audio.ts` → `routes/audio/{stats,jobs,offline}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序）：
 *  · 前段 `registerAudioCacheRoutes`：`GET /api/audio`、`POST /api/audio/status`
 *  · 后段 `registerAudioCacheAdminRoutes`：`GET /api/audio/stats`、`POST /api/audio/prune`、
 *    `POST /api/audio/orphans`、`POST /api/audio/purge-orphans`、`PUT /api/audio/config`、
 *    `POST /api/audio/clear`
 *
 * 为什么拆成两个注册函数：中间夹着「离线任务」4 段（见 `jobs.ts`），而 `printRoutes()`
 * 的子节点顺序就是注册顺序（inject 基线含路由树）⇒ 只能由 `index.ts` 按原位置分两次调用，
 * 不能按文件集中注册。
 *
 * `clear` 要先停掉这本书在跑的任务，所以要拿到 `offline.jobs`（只读遍历 + abort，不改引擎语义）。
 */
import fs from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { UserDataStore } from '@yuedu/core';
import { makeShelfMatcher, type createAudioCache } from '../../audio-cache';
import type { AudioOffline } from './offline';

export interface AudioCacheRoutesDeps {
  audioCache: ReturnType<typeof createAudioCache>;
}

export interface AudioCacheAdminRoutesDeps extends AudioCacheRoutesDeps {
  offline: AudioOffline;
  /** 用户数据存储：打不开就 503（书架匹配用） */
  userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null>;
}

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

export function registerAudioCacheRoutes(app: FastifyInstance, deps: AudioCacheRoutesDeps): void {
  const { audioCache } = deps;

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
}

export function registerAudioCacheAdminRoutes(app: FastifyInstance, deps: AudioCacheAdminRoutesDeps): void {
  const { audioCache, offline, userStoreOr503 } = deps;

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
      for (const [key, job] of offline.jobs) {
        if (bookUrl && job.bookUrl !== bookUrl) continue;
        if (job.status === 'queued' || job.status === 'running') {
          try {
            job.controller.abort();
          } catch {
            /* 已完成 */
          }
        }
        offline.jobs.delete(key);
      }
    }
    // 按 bookKey 精确删：索引重建后 `bookUrl` 为空的条目只能走这条路（按 URL 会误清全盘）
    const cleared = byKey ? await audioCache.removeBooks([bookKey]) : await audioCache.clear(bookUrl || undefined);
    return { ok: true, cleared, stats: await audioCache.stats() };
  });
}
