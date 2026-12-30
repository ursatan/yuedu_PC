/**
 * 用户数据「书签 / 高亮笔记 / 书内备注」（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * 标识一律走 query/body（`time` / `bookUrl`），**不做**路径参数：`bookUrl` 含 `/ : ?`。
 * 逐字搬移，判据与错误码不改。
 */
import type { FastifyInstance } from 'fastify';
import {
  emptyBookHighlight, emptyBookMemo, emptyBookmark, type BookHighlight,
  type BookMemo, type Bookmark,
} from '@yuedu/core';
import { qNum, stripUndefined } from './shared';
import type { UserDataRoutesDeps } from './shared';

export function registerMarksRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503 } = deps;

/* ---------------- 书签 ---------------- */

app.get<{ Querystring: { bookName?: string } }>('/api/user/bookmarks', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listBookmarks(req.query.bookName);
  return { total: list.length, bookmarks: list };
});

app.put<{ Body: Partial<Bookmark> }>('/api/user/bookmarks', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  if (typeof b['time'] !== 'number') return reply.code(400).send({ error: 'TIME_REQUIRED' });
  const mark: Bookmark = { ...emptyBookmark(b['time'] as number), ...(b as Partial<Bookmark>) };
  await store.upsertBookmark(mark);
  return { ok: true, time: mark.time };
});

app.delete<{ Querystring: { time?: string } }>('/api/user/bookmarks', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const time = qNum(req.query.time);
  if (time === undefined) return reply.code(400).send({ error: 'TIME_REQUIRED' });
  return { ok: await store.deleteBookmark(time), time };
});

/* ---------------- 高亮/笔记 ---------------- */

app.get<{ Querystring: { bookUrl?: string } }>('/api/user/highlights', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listHighlights(req.query.bookUrl);
  return { total: list.length, highlights: list };
});

app.put<{ Body: Partial<BookHighlight> }>('/api/user/highlights', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  if (typeof b['time'] !== 'number') return reply.code(400).send({ error: 'TIME_REQUIRED' });
  const h: BookHighlight = { ...emptyBookHighlight(b['time'] as number), ...(b as Partial<BookHighlight>) };
  await store.upsertHighlight(h);
  return { ok: true, time: h.time };
});

app.delete<{ Querystring: { time?: string } }>('/api/user/highlights', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const time = qNum(req.query.time);
  if (time === undefined) return reply.code(400).send({ error: 'TIME_REQUIRED' });
  return { ok: await store.deleteHighlight(time), time };
});

/* ---------------- 书内备注（Legado BookMemo） ---------------- */

app.get<{ Querystring: { bookUrl?: string } }>('/api/user/book-memos', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listBookMemos(req.query.bookUrl);
  return { total: list.length, memos: list } satisfies { total: number; memos: BookMemo[] };
});

app.put<{ Body: Partial<BookMemo> }>('/api/user/book-memos', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  if (typeof b['time'] !== 'number') return reply.code(400).send({ error: 'TIME_REQUIRED' });
  const memo: BookMemo = { ...emptyBookMemo(b['time'] as number), ...(b as Partial<BookMemo>) };
  await store.upsertBookMemo(memo);
  return { ok: true, time: memo.time };
});

app.delete<{ Querystring: { time?: string } }>('/api/user/book-memos', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const time = qNum(req.query.time);
  if (time === undefined) return reply.code(400).send({ error: 'TIME_REQUIRED' });
  return { ok: await store.deleteBookMemo(time), time };
});
}
