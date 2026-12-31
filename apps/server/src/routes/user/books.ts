/**
 * 用户数据「书架 / 封面 / 分组」（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * ⚠️ 三段在**不同位置**注册（`/api/blobs/:key` 与 `/books/progress` 夹在中间），
 * 所以本文件导出三个注册函数，由 `user-data.ts` 按原顺序调用。
 * 逐字搬移：状态码、错误码、`emptyXxx()` 默认值补齐、`originName` 保护判据一律不改。
 */
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import {
  emptyBookGroup, emptyShelfBook, normalizeLocalBookOriginName, type BookGroup,
  type ShelfBook,
} from '@yuedu/core';
import type { UserDataRoutesDeps } from './shared';
import { qNum, stripUndefined } from './shared';
import type { BookshelfSort } from '@yuedu/core';

/** 书架列表的合法排序值（`qSort` 只认这几个，其它一律当没传） */
const BOOK_SORTS: readonly BookshelfSort[] = ['lastRead', 'manual', 'name', 'author', 'latestChapter', 'updateTime'];
function qSort(v: string | undefined): BookshelfSort | undefined {
  return v && (BOOK_SORTS as readonly string[]).includes(v) ? (v as BookshelfSort) : undefined;
}

export function registerBooksRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { blobStore, userStoreOr503 } = deps;

/* ---------------- 书架 ---------------- */

app.get<{ Querystring: { group?: string; type?: string; search?: string; sort?: string; limit?: string; offset?: string } }>(
  '/api/user/books',
  async (req, reply) => {
    const store = await userStoreOr503(reply);
    if (!store) return;
    return store.listBooks({
      ...(qNum(req.query.group) === undefined ? {} : { group: qNum(req.query.group)! }),
      ...(qNum(req.query.type) === undefined ? {} : { type: qNum(req.query.type)! }),
      ...(req.query.search ? { search: req.query.search } : {}),
      ...(qSort(req.query.sort) ? { sort: qSort(req.query.sort)! } : {}),
      ...(qNum(req.query.limit) === undefined ? {} : { limit: qNum(req.query.limit)! }),
      ...(qNum(req.query.offset) === undefined ? {} : { offset: qNum(req.query.offset)! }),
    });
  },
);

/**
 * **删除墓碑**（跨端一致删除，用户 2026-11-08）。
 *
 * 前端在启动对齐时先拉这份，把「比墓碑更旧的」本地/服务端条目一并剔除 ——
 * 否则另一端陈旧缓存会把已删行重新 PUT 回来（`pull({ mergeLocal: true })` 的历史行为）。
 * 详见 `@yuedu/core` 契约层的 `BookTombstone` 注释。
 */
app.get<{ Querystring: { since?: string } }>('/api/user/books/deleted', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  return { deleted: await store.listBookTombstones(qNum(req.query.since)) };
});

app.get<{ Querystring: { bookUrl?: string } }>('/api/user/books/one', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.query.bookUrl ?? '';
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED' });
  const book = await store.getBook(bookUrl);
  if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND' });
  return book;
});

app.put<{ Body: Partial<ShelfBook> }>('/api/user/books', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const body = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  if (typeof body['bookUrl'] !== 'string' || body['bookUrl'] === '') {
    return reply.code(400).send({ error: 'BOOK_URL_REQUIRED' });
  }
  // 缺字段用契约默认值补齐（`emptyShelfBook` 是默认值的唯一来源）
  let book: ShelfBook = { ...emptyShelfBook(), ...(body as Partial<ShelfBook>) };
  // ★ `#217`：**别让前端把 `originName` 冲成空**。前端契约里**没有**这个字段（文件名只存在于
  //   bookUrl 的 payload 里）⇒ 任何一次 PUT（同步进度 / 改分组 / 换封面）都会把它覆盖成 `''`。
  //   归一逻辑已下沉契约层（`normalizeLocalBookOriginName`）—— 这里不再内联反推，
  //   否则就是「同一判据写两处」。
  book = normalizeLocalBookOriginName(book);
  // 反推不出来时**保留库里已有的值**（宁可留旧的，也别清空）：这条只在 PUT 有意义
  // （其它写路径是整对象覆盖，没有「旧值」概念）。
  if (!book.originName) {
    const prev = await store.getBook(book.bookUrl);
    if (prev?.originName) book.originName = prev.originName;
  }
  await store.upsertBook(book);
  return { ok: true, bookUrl: book.bookUrl };
});

/* ============================================================================
 * `#204` 封面自定义 —— 上传 / 回读 / 清除
 *
 * ## 为什么存 blob 而不是直接写文件
 * 已有 {@link blobStore}（`user-store/blobs.ts`）：按 `sha256(key)` 分片落盘 + 独立索引，
 * 天然规避路径穿越，且有 LRU 清理。所以自定义封面**走 blob**，`customCoverUrl` 里存
 * 一个**同源相对 URL**（`/api/blobs/<key>`）—— 不引入新存储概念，也不让前端碰绝对路径。
 *
 * ## 覆盖语义（照上游 Legado 的「换封面」）
 * 用户上传 ⇒ 覆盖同一本书的封面（**替换**，不是叠一层历史版本）；
 * 清除 ⇒ `customCoverUrl` 置 null ⇒ `displayCover` 自动回落到 `coverUrl`（源封面）。
 * blob 本身**不立刻删**：同一本书可能反复换，留着可回滚，且 blob 有 LRU 兜底。
 * ========================================================================== */

/** 允许的封面类型（白名单，不按扩展名猜 —— 用户可能传的是无扩展名的 blob 文件） */
const COVER_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};
/** 单张封面上限：8MB。超了直接拒，不截断（截断的图用户看不出问题，只会觉得"糊了"） */
const COVER_MAX_BYTES = 8 * 1024 * 1024;

/** blob key 用书的主键 + 固定前缀 ⇒ 同一本书重复上传是**覆盖同一个 blob** */
/**
 * blob key 由书的主键**哈希**而来（不是直接拼 bookUrl）。
 *
 * ★ 为什么不用 `cover:${bookUrl}` 当 key：本地书的 bookUrl 形如
 *   `loc_book%00{"fileName":"点我封面.txt"}` —— 含 `: { } " %` 等字符。
 *   塞进 URL 就得重度编码（`%2500` 表示「key 里有 `%00`」），**任何一层多解码/少解码一次就 404**，
 *   而且这种 key 出现在日志/报错里完全不可读。哈希后是纯 hex，`customCoverUrl` 干净且稳定。
 */
const coverBlobKey = (bookUrl: string): string => `cover-${createHash('sha256').update(bookUrl).digest('hex').slice(0, 32)}`;

app.put<{ Querystring: { bookUrl?: string } }>('/api/user/books/cover', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = String(req.query?.bookUrl ?? '').trim();
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED', detail: '需要 bookUrl' });

  const book = await store.getBook(bookUrl);
  if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND', bookUrl });

  const mime = String((req.headers['x-cover-type'] ?? '') as string).toLowerCase();
  if (!COVER_MIME[mime]) {
    return reply.code(400).send({
      error: 'COVER_TYPE_UNSUPPORTED',
      detail: `不支持的封面类型：${mime || '(空)'}（支持 ${Object.keys(COVER_MIME).join(' / ')}）`,
    });
  }
  const body = req.body as Buffer | undefined;
  if (!body?.length) return reply.code(400).send({ error: 'EMPTY_BODY', detail: '封面文件是空的' });
  if (body.byteLength > COVER_MAX_BYTES) {
    return reply.code(413).send({
      error: 'COVER_TOO_LARGE',
      detail: `封面 ${(body.byteLength / 1024 / 1024).toFixed(1)}MB，超过上限 ${COVER_MAX_BYTES / 1024 / 1024}MB`,
    });
  }

  const key = coverBlobKey(bookUrl);
  blobStore.put(key, body, mime);
  // ★ 只改 customCoverUrl，**其余字段一律沿用库里那份** ——
  //   PUT /api/user/books 是「整条 upsert + 缺字段补默认值」，用它改一个字段会
  //   把没传的字段重置成默认值（实测会丢 durChapterIndex 等进度）。所以必须 get→改→upsert。
  //   ★ `#217`：这里**顺带修复历史脏行** —— 库里的 `originName` 若为空（老版本写入的），
  //   过一趟归一就自愈；自洽的行原样返回（`normalizeLocalBookOriginName` 不碰非空值）。
  const next: ShelfBook = normalizeLocalBookOriginName({ ...book, customCoverUrl: `/api/blobs/${encodeURIComponent(key)}` });
  await store.upsertBook(next);
  return { ok: true, bookUrl, customCoverUrl: next.customCoverUrl, bytes: body.byteLength };
});

/** 清除自定义封面 ⇒ 回落到源封面（`displayCover` 的优先级：persisted > custom > coverUrl） */
app.delete<{ Querystring: { bookUrl?: string } }>('/api/user/books/cover', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = String(req.query?.bookUrl ?? '').trim();
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED', detail: '需要 bookUrl' });
  const book = await store.getBook(bookUrl);
  if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND', bookUrl });
  // 同上：整条 upsert，必须带上库里那份
  const next: ShelfBook = normalizeLocalBookOriginName({ ...book, customCoverUrl: null });
  await store.upsertBook(next);
  return { ok: true, bookUrl, customCoverUrl: null };
});

/**
 * 直接把 `customCoverUrl` 设成用户给的图片地址（**不下载、不存 blob**）。
 *
 * 与上传端点的区别：上传是「把字节收进来」，这里是「只记一个外链」。
 * 好处是跨设备可用、零服务端存储；代价是那个 URL 挂了封面就空（所以清除按钮必须留着）。
 * ★ 同样必须 get→改→upsert（理由见上传端点里的注释）。
 */
app.put<{ Querystring: { bookUrl?: string }; Body: { customCoverUrl?: string } }>(
  '/api/user/books/cover-url',
  async (req, reply) => {
    const store = await userStoreOr503(reply);
    if (!store) return;
    const bookUrl = String(req.query?.bookUrl ?? '').trim();
    if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED', detail: '需要 bookUrl' });
    const url = String(req.body?.customCoverUrl ?? '').trim();
    if (!url) return reply.code(400).send({ error: 'COVER_URL_REQUIRED', detail: 'customCoverUrl 不能为空' });
    // ★ 只放行 http(s) 与站内绝对路径：`javascript:` / `data:` 塞进 <img src> 是注入面。
    //   （前端也挡了一次，但服务端不能信任客户端。）
    if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) {
      return reply.code(400).send({
        error: 'COVER_URL_INVALID',
        detail: '只支持 http(s) 开头或 / 开头的站内路径',
      });
    }
    const book = await store.getBook(bookUrl);
    if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND', bookUrl });
    const next: ShelfBook = normalizeLocalBookOriginName({ ...book, customCoverUrl: url });
    await store.upsertBook(next);
    return { ok: true, bookUrl, customCoverUrl: url };
  },
);
}

export function registerBooksBatchRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503 } = deps;

app.post<{ Body: { books?: Partial<ShelfBook>[] } }>('/api/user/books/batch', async (req, reply) => {  const store = await userStoreOr503(reply);
  if (!store) return;
  const raw = Array.isArray(req.body?.books) ? req.body.books : [];
  const books: ShelfBook[] = [];
  const skipped: number[] = [];
  raw.forEach((it, i) => {
    const merged = { ...emptyShelfBook(), ...stripUndefined((it ?? {}) as Record<string, unknown>) } as ShelfBook;
    if (!merged.bookUrl) skipped.push(i);
    // ★ `#217`：批量写同样要过归一 —— `emptyShelfBook()` 起底会把 `originName` 补成 `''`，
    //   而批量端点**没有**「旧值」可保留（它就是用来覆盖对齐的）⇒ 反推不出来就只能留空。
    else books.push(normalizeLocalBookOriginName(merged));
  });
  const res = await store.upsertBooks(books);
  return { ok: true, ...res, skipped };
});

app.delete<{ Querystring: { bookUrl?: string } }>('/api/user/books', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.query.bookUrl ?? '';
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_URL_REQUIRED' });
  // 目录随外键级联删除（JSON 回落实现里是手写的等价物）
  return { ok: await store.deleteBook(bookUrl), bookUrl };
});
}

export function registerGroupsRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { userStoreOr503 } = deps;

/* ---------------- 分组 ---------------- */

app.get('/api/user/groups', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listBookGroups();
  return { total: list.length, groups: list };
});

app.put<{ Body: Partial<BookGroup> }>('/api/user/groups', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  if (typeof b['groupId'] !== 'number') return reply.code(400).send({ error: 'GROUP_ID_REQUIRED' });
  const g: BookGroup = {
    ...emptyBookGroup(b['groupId'] as number),
    ...(b as Partial<BookGroup>),
    groupId: b['groupId'] as number,
  };
  await store.upsertBookGroup(g);
  return { ok: true, groupId: g.groupId };
});

app.delete<{ Querystring: { groupId?: string } }>('/api/user/groups', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const groupId = qNum(req.query.groupId);
  if (groupId === undefined) return reply.code(400).send({ error: 'GROUP_ID_REQUIRED' });
  return { ok: await store.deleteBookGroup(groupId), groupId };
});
}
