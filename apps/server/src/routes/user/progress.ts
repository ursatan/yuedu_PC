/**
 * 用户数据「阅读进度 / 目录 / 阅读统计」（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * `/books/progress`（高频轻量：只更新 6 个进度字段）+ 目录读写 + 阅读时长/会话统计。
 * 两段位置不相邻（`marks`/`rules`/`local-books`/`groups` 夹在中间）⇒ 两个注册函数。
 */
import type { FastifyInstance } from 'fastify';
import {
  emptyShelfChapter, type ProgressPatch, type ReadSession, type ShelfChapter,
} from '@yuedu/core';
import type { UserDataRoutesDeps } from './shared';
import { stripUndefined } from './shared';

export function registerProgressRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503 } = deps;

/** 高频轻量端点：只更新 6 个进度字段，不整本重写（阅读时每次翻章都会打） */
app.put<{ Body: { bookUrl?: string } & Partial<ProgressPatch> }>('/api/user/books/progress', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = req.body ?? {};
  if (!b.bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED' });
  if (typeof b.durChapterIndex !== 'number' || typeof b.durChapterPos !== 'number') {
    return reply.code(400).send({ error: 'PROGRESS_FIELDS_REQUIRED', detail: '需要 durChapterIndex 与 durChapterPos' });
  }
  const patch = stripUndefined({
    durChapterIndex: b.durChapterIndex,
    durChapterPos: b.durChapterPos,
    durChapterTime: b.durChapterTime,
    durChapterTitle: b.durChapterTitle,
    durVolumeIndex: b.durVolumeIndex,
    chapterInVolumeIndex: b.chapterInVolumeIndex,
  }) as ProgressPatch;
  const ok = await store.saveProgress(b.bookUrl, patch);
  if (!ok) return reply.code(404).send({ error: 'BOOK_NOT_FOUND' });
  return { ok: true };
});

/* ---------------- 目录 ---------------- */

app.get<{ Querystring: { bookUrl?: string } }>('/api/user/chapters', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.query.bookUrl ?? '';
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED' });
  const chapters = await store.listChapters(bookUrl);
  return { total: chapters.length, chapters };
});

app.put<{ Body: { bookUrl?: string; chapters?: Partial<ShelfChapter>[] } }>('/api/user/chapters', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.body?.bookUrl ?? '';
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED' });
  const raw = Array.isArray(req.body?.chapters) ? req.body.chapters : [];
  // 全量替换语义：index 缺省按数组顺序补，避免 (bookUrl,index) 唯一约束撞车
  const chapters: ShelfChapter[] = raw.map((c, i) => {
    const merged = { ...emptyShelfChapter(bookUrl, i), ...stripUndefined((c ?? {}) as Record<string, unknown>) } as ShelfChapter;
    return { ...merged, bookUrl };
  });
  const res = await store.replaceChapters(bookUrl, chapters);
  return { ok: true, bookUrl, ...res };
});

app.post<{ Body: { chapters?: Partial<ShelfChapter>[] } }>('/api/user/chapters/batch', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const raw = Array.isArray(req.body?.chapters) ? req.body.chapters : [];
  const chapters: ShelfChapter[] = [];
  const skipped: number[] = [];
  raw.forEach((c, i) => {
    const merged = { ...emptyShelfChapter(), ...stripUndefined((c ?? {}) as Record<string, unknown>) } as ShelfChapter;
    if (!merged.bookUrl || !merged.url) skipped.push(i);
    else chapters.push(merged);
  });
  const res = await store.upsertChapters(chapters);
  return { ok: true, ...res, skipped };
});
}

export function registerReadStatsRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503 } = deps;

/* ---------------- 阅读时长 ---------------- */

app.get<{ Querystring: { aggregate?: string } }>('/api/user/read-records', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  // aggregate=1 → 跨设备按书名合并（对应 Legado `ReadRecordShow`）
  if (req.query.aggregate === '1' || req.query.aggregate === 'true') {
    const shows = await store.listReadRecordShows();
    return { total: shows.length, records: shows };
  }
  const list = await store.listReadRecords();
  return { total: list.length, records: list };
});

app.post<{ Body: { bookName?: string; deltaMs?: number; author?: string; deviceId?: string } }>(
  '/api/user/read-time',
  async (req, reply) => {
    const store = await userStoreOr503(reply);
    if (!store) return;
    const b = req.body ?? {};
    if (!b.bookName) return reply.code(400).send({ error: 'BOOK_NAME_REQUIRED' });
    if (typeof b.deltaMs !== 'number' || b.deltaMs < 0) {
      return reply.code(400).send({ error: 'DELTA_MS_REQUIRED', detail: 'deltaMs 必须是非负数' });
    }
    // 自托管单用户场景：默认 deviceId = 'local'。
    // 保留该字段是为了将来多设备同步时能按 Legado 语义聚合（D2 决策：主键是 (deviceId, bookName)）。
    await store.addReadTime(b.deviceId ?? 'local', b.bookName, b.deltaMs, b.author);
    return { ok: true };
  },
);

/* ---------------- 阅读会话统计（P1，`#863`） ---------------- */

/**
 * 追加阅读会话（幂等）。
 *
 * 客户端在**会话结束时**调用，可批量补传（离线队列），因此：
 * - 单请求上限 200 条（超过大概率是客户端循环 bug，不是正常批量）；
 * - 重复的 `sessionId` 由 store 层 `INSERT OR IGNORE` 干掉，服务端不做额外去重。
 */
app.post<{ Body: { sessions?: ReadSession[] } }>('/api/user/read-sessions', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = req.body?.sessions;
  if (!Array.isArray(list)) return reply.code(400).send({ error: 'SESSIONS_REQUIRED' });
  if (list.length > 200) return reply.code(413).send({ error: 'TOO_MANY_SESSIONS', detail: '单次最多 200 条' });
  const result = await store.appendReadSessions(list);
  return { ok: true, ...result };
});

/** 看板快照：按日 / 按书 / 断点 / 平均单次 / 旧「历史总额」 */
app.get('/api/user/read-stats', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  return store.getReadStats();
});

/**
 * 会话流水（只读）：P2 看板的「阅读节奏」与「单书下钻」。
 * `limit` 默认 200、上限 2000；`bookUrl` 精确过滤（该书日曲线 / 断点轨迹）。
 */
app.get<{ Querystring: { limit?: string; bookUrl?: string } }>('/api/user/read-sessions', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const raw = Number(req.query.limit ?? 200);
  const limit = Number.isFinite(raw) ? Math.max(1, Math.min(2000, Math.floor(raw))) : 200;
  const bookUrl = typeof req.query.bookUrl === 'string' && req.query.bookUrl.trim()
    ? req.query.bookUrl.trim()
    : undefined;
  return { sessions: await store.listReadSessions(limit, bookUrl) };
});
}
