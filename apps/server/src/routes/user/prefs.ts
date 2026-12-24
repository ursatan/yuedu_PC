/**
 * 用户数据「全局偏好 / KV 缓存 / 快照」（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * 快照是 WebDAV / 换设备恢复的载体（`buildSnapshot` 在 `../user-snapshot`）。
 * 逐字搬移，判据与错误码不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  importSnapshot,
} from '@yuedu/core';
import { buildSnapshot } from '../../user-snapshot';
import { stripUndefined } from './shared';
import type { UserDataRoutesDeps } from './shared';

export function registerPrefsRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503 } = deps;

/* ---------------- 全局阅读偏好 ---------------- */

app.get('/api/user/prefs', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  return store.getReaderPrefs();
});

app.patch<{ Body: Record<string, unknown> }>('/api/user/prefs', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const patch = stripUndefined(req.body ?? {});
  // 合并式写入：只覆盖传来的字段（契约默认值由 store 侧补）
  const next = await store.setReaderPrefs(patch as never);
  return next;
});

/* ---------------- KV 缓存（带 TTL） ---------------- */

app.get<{ Querystring: { prefix?: string } }>('/api/user/cache', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.cacheList(req.query.prefix);
  return { total: list.length, entries: list };
});

app.put<{ Body: { key?: string; value?: string | null; ttlMs?: number } }>('/api/user/cache', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = req.body ?? {};
  if (!b.key) return reply.code(400).send({ error: 'KEY_REQUIRED' });
  await store.cacheSet(b.key, b.value ?? null, b.ttlMs);
  return { ok: true, key: b.key };
});

app.delete<{ Querystring: { key?: string } }>('/api/user/cache', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const key = req.query.key ?? '';
  if (!key) return reply.code(400).send({ error: 'KEY_REQUIRED' });
  return { ok: await store.cacheDelete(key), key };
});

app.post('/api/user/cache/sweep', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  return { ok: true, removed: await store.cacheSweep() };
});

/* ---------------- 快照（WebDAV / 换设备恢复的载体） ---------------- */

app.get<{ Querystring: { includeChapters?: string } }>('/api/user/snapshot', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  // ★ `#208` ④：组装逻辑抽到 `user-snapshot.ts`，与「整库备份」共用同一份 ——
  //   两处各拼一遍必然漂移（本仓 `#247` 的教训）。
  return buildSnapshot(store, {
    includeChapters: req.query.includeChapters === '1' || req.query.includeChapters === 'true',
  });
});

/**
 * `#201` 快照**导入**（与上面的导出配对）。
 *
 * - 请求体 = 一份快照 JSON（就是导出端点产出的那份）。
 * - `?overwrite=1` ⇒ 主键冲突时以**快照为准**；缺省为**合并**（只补服务端没有的）。
 * - ⚠️ **不删除任何数据**（合并策略全在 `core/user-store/import.ts`，那里有逐实体判据表）。
 * - 体量上限沿用全局 `bodyLimit`（256MB，见 Fastify 构造处）—— 全量快照带目录时可能有几十 MB
 *   （正文不在快照里，最深只到目录）。
 */
app.post<{ Querystring: { overwrite?: string } }>('/api/user/snapshot/import', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const body = req.body as Record<string, unknown> | null | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply.code(400).send({ error: 'BAD_SNAPSHOT', detail: '请求体必须是一份快照对象（导出端点的 JSON）' });
  }
  const overwrite = req.query?.overwrite === '1' || req.query?.overwrite === 'true';
  const t0 = Date.now();
  try {
    const result = await importSnapshot(store, body, { overwrite });
    // 导入是低频重操作，日志留痕便于「导入后数据不对」时对照
    console.log(
      `[import] mode=${overwrite ? 'overwrite' : 'merge'} books +${result.books.added}/~${result.books.updated} ` +
        `bookmarks +${result.bookmarks.added} highlights +${result.highlights.added} readRecords +${result.readRecords.added} ` +
        `prefs=${result.prefs.policy}(${result.prefs.fields}) ${Date.now() - t0}ms`,
    );
    return { ok: true, mode: overwrite ? 'overwrite' : 'merge', elapsedMs: Date.now() - t0, result };
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[import] 失败：${msg}`);
    return reply.code(500).send({ error: 'IMPORT_FAILED', detail: msg });
  }
});
}
