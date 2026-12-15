/**
 * 用户数据路由簇（批4 C4-6：从 `app.ts` **原样搬移**）。
 *
 * 覆盖：
 *  · `/api/user/*` —— 书架 / 删除墓碑 / 封面 / 章节 / 书签 / 高亮 / 书摘 / 搜索历史 /
 *    替换规则 / 高亮规则 / 字典规则 / 分组 / 阅读记录 / 阅读会话 / 统计 / 偏好 / 缓存 / 快照
 *  · `/api/blobs/:key` —— 二进制（封面）读写
 *  · `/api/local-books/*` —— 本地书导入（含归档批量导入）/ 正文 / 资产 / 文件
 *
 * 搬移纪律（与前几簇同）：**逐字搬移** —— 判据、状态码、错误码、文案、注释全部保留。
 * 尤其这几处容易「顺手改坏」，一律原样：
 *  · `bookUrl` 含 `/ : ?`，标识只走 query/body，**不做**路径参数；
 *  · 写端点接受不完整对象，缺字段一律用契约层 `emptyXxx()` 补默认值（不在端点里手写字面量）；
 *  · `stripUndefined()` 必须先剔 `undefined` 再落库（否则契约默认值被覆盖成 undefined，SQLite 拒绑）；
 *  · 降低级标记仍走响应头 `x-yuedu-user-store-degraded`（`userStoreOr503` 由 `app.ts` 注入）。
 *
 * 为什么两个注册函数：`/api/user/_health` + `stripUndefined` 与后面的用户数据路由之间，
 * 夹着**留在 `app.ts`** 的 `#210` 运维块（`CRASH_LOG_DIR` / `shelfUpdater`，system 簇与被
 * `app.ts` 尾部共同使用）。为了 `printRoutes()` 顺序逐字不变，两段各自在原位置注册。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  emptyBookGroup, emptyBookHighlight, emptyBookMemo, emptyBookmark, emptyHighlightRule, emptyReplaceRule,
  emptyShelfBook, emptyShelfChapter, importLocalBook, importSnapshot, listArchiveBooks, newHighlightRuleUuid,
  highlightRuleIsValid, normaliseHref, parseEpub, parseReplaceRuleImport,
  readCentralDirectory, readEntryBy, readEpubAsset,
  readLocalBookContent, readMobiCover, normalizeLocalBookOriginName,
  type BookGroup, type BookHighlight, type BookMemo, type Bookmark, type BookshelfSort, type HighlightRule,
  type DictRule, type LocalBookImport, type ProgressPatch, type ReadSession, type ReplaceRule,
  type SearchHistoryEntry, type ShelfBook, type ShelfChapter, type UserDataStore,
} from '@yuedu/core';
import type { ReplaceRuleImportPreview } from '@yuedu/core/contract';
import type { createBlobStore, openUserStore } from '@yuedu/core';
import type { createCacheStore } from '../cache-store';
import {
  localBookFileName, localBookPath, resolveLocalBookFile, safeLocalBookName,
} from '../local-book-file';
import { buildSnapshot } from '../user-snapshot';

export type ImportInputResult =
  | { ok: true; text: string; note?: string }
  | { ok: false; error: string; navCandidates?: string[] };

export interface UserDataRoutesDeps {
  dataDir: string;
  blobStore: ReturnType<typeof createBlobStore>;
  userStoreReady: ReturnType<typeof openUserStore>;
  /** 取用户数据存储；不可用时回 503 并返回 null（唯一实现在 `app.ts`，含降级响应头） */
  userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null>;
  cacheStore: ReturnType<typeof createCacheStore>;
  /** 导入输入解析（粘贴 / 远程 URL，含 TVBox 多仓展开）——`app.ts` 的唯一实现 */
  resolveImportInput(
    body: { text?: string; url?: string } | undefined,
    onProgress?: (p: { fetched: number; declared: number; depth: number }) => void,
  ): Promise<ImportInputResult>;
}

export interface UserDataRoutesHandle {
  /** `/api/user/_health`（原注册位置） */
  registerUserHealth(): void;
  /** `/api/user/* · /api/blobs/* · /api/local-books/*`（原注册位置：`#210` 运维块之后） */
  registerUserData(): void;
}

export function createUserDataRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): UserDataRoutesHandle {
const {
  dataDir: DATA_DIR, blobStore, userStoreReady, userStoreOr503, cacheStore, resolveImportInput,
} = deps;

// ═══════════════════════════════════════════════════════════════════════════
// Phase 1.3 · 用户数据 REST（/api/user/*）
// ═══════════════════════════════════════════════════════════════════════════
//
// ## 两条刻意的设计选择（别改成"更 RESTful"的样子）
// 1. **标识一律走 query/body，不用路径参数**（`?bookUrl=` 而不是 `/books/:bookUrl`）。
//    因为 `bookUrl` 里含 `/` `:` `?`，当路径参数会破坏路由 —— 项目在「源 id」上踩过同一个坑
//    （见 `safeSourceId`）。用户数据的身份不该为了 URL 好看而被改写。
// 2. **写端点接受"不完整对象"，缺字段用契约层的工厂补默认值**：前端迁移期（1.4）会分批发送，
//    严格要求全字段只会把复杂度推给调用方。补默认值一律用 `emptyXxx()`，**不在端点里手写字面量**
//    （否则默认值会分散到多处漂移）。
//
// ## 为后续 WebDAV 留的余地
// `/api/user/snapshot` 可一次导出全部用户数据（元数据级；`includeChapters=1` 才带目录），
// 打包上传/换设备恢复都走它，不需要新增协议。

/** 去掉值为 `undefined` 的键：否则会把契约默认值覆盖成 undefined（SQLite 不接受 undefined 绑定） */
function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}

function registerUserHealth(): void {
/**
 * 用户数据存储自检（Phase 1.2）。
 *
 * 为什么要有这个端点：存储层是「静默失效」高发区 —— 一旦 `node:sqlite` 不可用而回落到 JSON 实现，
 * 功能看着正常但性能差一个数量级（书架列表 2ms vs 4228ms）。把实现种类与降级原因暴露出来，
 * 排查时一眼定位，不用去猜。
 */
app.get('/api/user/_health', async (_req, reply) => {
  try {
    const { store, degraded, reason } = await userStoreReady;
    return {
      kind: store.kind,
      degraded,
      ...(reason === undefined ? {} : { reason }),
      dir: DATA_DIR,
      counts: {
        books: await store.countBooks(),
        readRecords: (await store.listReadRecords()).length,
        replaceRules: (await store.listReplaceRules()).length,
        bookGroups: (await store.listBookGroups()).length,
        cacheEntries: (await store.cacheList()).length,
      },
      blobs: { count: Object.keys(blobStore.list()).length, bytes: blobStore.totalSize() },
    };
  } catch (e) {
    // 打不开存储时如实上报，而不是让端点 500 掉
    return reply.code(503).send({ error: 'USER_STORE_UNAVAILABLE', detail: String(e instanceof Error ? e.message : e) });
  }
});
}

function registerUserData(): void {
/** 查询参数里的数字（位掩码/分页用同一种"缺省即 undefined"语义） */
function qNum(v: string | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

const BOOK_SORTS: readonly BookshelfSort[] = ['lastRead', 'manual', 'name', 'author', 'latestChapter', 'updateTime'];
function qSort(v: string | undefined): BookshelfSort | undefined {
  return v && (BOOK_SORTS as readonly string[]).includes(v) ? (v as BookshelfSort) : undefined;
}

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

/** 回读 blob（自定义封面的实际字节）。`type` 来自索引（上传时记的），不是猜的。 */
app.get<{ Params: { key: string } }>('/api/blobs/:key', async (req, reply) => {
  const key = String(req.params?.key ?? '');
  if (!key) return reply.code(400).send({ error: 'KEY_REQUIRED' });
  const meta = blobStore.stat(key);
  if (!meta) return reply.code(404).send({ error: 'BLOB_NOT_FOUND', key });
  const buf = blobStore.get(key);
  if (!buf) return reply.code(404).send({ error: 'BLOB_NOT_FOUND', key });
  return reply
    .header('content-type', meta.type ?? 'application/octet-stream')
    .header('cache-control', 'private, max-age=86400')
    .send(Buffer.from(buf));
});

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

/* ---------------- 搜索历史（服务端，跨端可用） ---------------- */

app.get<{ Querystring: { limit?: string } }>('/api/user/search-history', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const limit = qNum(req.query.limit);
  const list = await store.listSearchHistory(limit);
  return { total: list.length, history: list } satisfies { total: number; history: SearchHistoryEntry[] };
});

app.post<{ Body: { word?: string } }>('/api/user/search-history', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const word = String(req.body?.word ?? '').trim();
  if (!word) return reply.code(400).send({ error: 'WORD_REQUIRED' });
  const row = await store.recordSearch(word);
  return { ok: !!row, entry: row };
});

app.delete<{ Querystring: { word?: string; all?: string } }>('/api/user/search-history', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const word = String(req.query.word ?? '').trim();
  if (word && !req.query.all) return { ok: await store.deleteSearchHistory(word), word };
  return { ok: true, cleared: await store.clearSearchHistory() };
});

/* ---------------- 净化规则 ---------------- */

app.get('/api/user/replace-rules', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listReplaceRules();
  return { total: list.length, rules: list };
});

app.put<{ Body: Partial<ReplaceRule> }>('/api/user/replace-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  const id = typeof b['id'] === 'number' ? (b['id'] as number) : Date.now();
  const rule: ReplaceRule = { ...emptyReplaceRule(id), ...(b as Partial<ReplaceRule>), id };
  await store.upsertReplaceRule(rule);
  return { ok: true, id: rule.id };
});

app.delete<{ Querystring: { id?: string } }>('/api/user/replace-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const id = qNum(req.query.id);
  if (id === undefined) return reply.code(400).send({ error: 'ID_REQUIRED' });
  return { ok: await store.deleteReplaceRule(id), id };
});

// `#266` 导入预览（**不写任何状态**）：text 直传；URL 由服务端抓取（绕开浏览器 CORS）。
// 解析与规范化在 @yuedu/core 的 parseReplaceRuleImport（与前端预览、提交共用同一份实现）。
// ★ 判重不在这里做：规则的写权威在前端 store（upsert → reconcile），
//   「新增/重复」分类由前端对照现有库 + 批内去重完成，提交也由前端走既有 upsert 路径。
app.post<{ Body: { text?: string; url?: string } }>('/api/user/replace-rules/import-preview', async (req, reply) => {
  const got = await resolveImportInput(req.body);
  if (!got.ok) return reply.code(400).send({ error: got.error });
  return { ...parseReplaceRuleImport(got.text), bytes: Buffer.byteLength(got.text, 'utf-8') } satisfies ReplaceRuleImportPreview;
});

/* ---------------- 高亮规则（`#262`：上游 HighlightRule 全链路） ---------------- */

app.get('/api/user/highlight-rules', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listHighlightRules();
  return { total: list.length, rules: list };
});

app.put<{ Body: Partial<HighlightRule> }>('/api/user/highlight-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  const base = emptyHighlightRule(typeof b['id'] === 'number' && b['id'] > 0 ? b['id'] : Date.now());
  const rule: HighlightRule = { ...base, ...(b as Partial<HighlightRule>) };
  // ★ uuid 是导入合并的判据（上游按 uuid.lowercase() 对齐）—— 缺失/非法就地补一个
  rule.uuid = /^[0-9a-fA-F-]{36}$/.test(String(rule.uuid ?? '')) ? String(rule.uuid) : newHighlightRuleUuid();
  if (!highlightRuleIsValid(rule)) {
    return reply.code(400).send({ error: 'INVALID_RULE', detail: 'pattern 为空，或正则无法编译' });
  }
  await store.upsertHighlightRule(rule);
  // ★ 响应必须回**实际入库**的 id，不能回请求里的：body id<=0 时走存储层 AUTOINCREMENT、
  //   uuid 冲突更新时本地 id 沿用（请求里的 id 会被忽略）—— 探针 #262 A1/A3 抓的正是这两处回显错。
  const saved = (await store.listHighlightRules())
    .find((x) => x.uuid.toLowerCase() === rule.uuid.toLowerCase());
  return { ok: true, id: saved ? saved.id : rule.id, uuid: rule.uuid };
});

app.delete<{ Querystring: { id?: string } }>('/api/user/highlight-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const id = qNum(req.query.id);
  if (id === undefined) return reply.code(400).send({ error: 'ID_REQUIRED' });
  return { ok: await store.deleteHighlightRule(id), id };
});

/* ---------------- 字典规则（`#189`：此前只存前端 localStorage ⇒ 5173/3000 两个 origin 互不相通） ---------------- */

app.get('/api/user/dict-rules', async (_req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const list = await store.listDictRules();
  return { total: list.length, rules: list };
});

app.put<{ Body: Partial<DictRule> }>('/api/user/dict-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const b = stripUndefined((req.body ?? {}) as Record<string, unknown>);
  const name = String(b['name'] ?? '').trim();
  if (!name) return reply.code(400).send({ error: 'NAME_REQUIRED', detail: '字典名是主键' });
  const rule: DictRule = {
    name,
    urlRule: String(b['urlRule'] ?? ''),
    showRule: String(b['showRule'] ?? ''),
    enabled: b['enabled'] !== false,
    sortNumber: typeof b['sortNumber'] === 'number' ? (b['sortNumber'] as number) : 0,
  };
  await store.upsertDictRule(rule);
  return { ok: true, name: rule.name };
});

app.delete<{ Querystring: { name?: string } }>('/api/user/dict-rules', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const name = String(req.query?.name ?? '').trim();
  if (!name) return reply.code(400).send({ error: 'NAME_REQUIRED' });
  return { ok: await store.deleteDictRule(name), name };
});

/* ---------------- 本地书（`#202`：txt/epub 导入 + 取正文） ---------------- */

/**
 * 本地书原始文件目录（`<DATA_DIR>/local-books/`）。
 *
 * 为什么文件放服务端而不是浏览器：正文是从**原文件**按偏移/章节取的（见 `core/local-book`），
 * 放在服务端才能被「换设备后接着读」——本地书进了服务端书架，就不再依赖某一台机器的浏览器存储。
 */
const LOCAL_BOOK_DIR = path.join(DATA_DIR, 'local-books');

// Fastify 默认不解析 `application/octet-stream`（前端直接 PUT 文件字节用这个类型）
app.addContentTypeParser(
  'application/octet-stream',
  { parseAs: 'buffer' },
  (_req, body, done) => done(null, body),
);

/**
 * 本地书「文件名 → 磁盘路径」三件套都在 `./local-book-file`：
 * `safeLocalBookName`（导入侧洗名字）· `localBookPath`（拼路径 + 越界校验）·
 * `resolveLocalBookFile`（读取侧唯一入口：反推 → 拼路径 → 存在性，失败回 410 不抛）。
 */


/**
 * 把一个「已解析的本地书」落盘并入库（**单本导入与压缩包批量导入共用**，`#212` Step3 抽出）。
 *
 * 步骤（顺序有讲究）：
 * 1. **写文件**（同名覆盖 = 更新）—— 写在入库前：解析成功但写盘失败时**不该**在书架里
 *    留一条打不开的记录；
 * 2. 抽内嵌封面（epub）写 blob → `coverUrl`；
 * 3. 重新导入时**保留**阅读进度/排序/自定义封面/自定义简介；
 * 4. `upsertBook` + **全量替换该书的目录**。
 *
 * 返回**替换的目录行数**（`replaceChapters` 的返回；原单本导入端点回执里有这个字段，
 * 保留以免改变既有响应合同）。
 */
async function persistLocalBook(
  store: NonNullable<Awaited<ReturnType<typeof userStoreOr503>>>,
  parsed: LocalBookImport,
  bytes: Uint8Array,
  fileName: string,
): Promise<{ fileBytes: number; replacedChapters: unknown }> {
  // 先落盘再入库（见上）
  fs.mkdirSync(LOCAL_BOOK_DIR, { recursive: true });
  const filePath = localBookPath(LOCAL_BOOK_DIR, fileName);
  fs.writeFileSync(filePath, bytes);

  // 重新导入同一本书：保留阅读进度与排序（否则用户一更新文件就「从头开始」）
  const existing = await store.getBook(parsed.book.bookUrl);

  /**
   * `#212` Step2：从 epub 里抽出**内嵌封面**，存进 blob 并把 `coverUrl` 指向它。
   *
   * ## 为什么在**导入时**抽（而不是每次显示现取）
   * 书架列表要一次显示几十本的封面；若每本都去开 zip、解压、找 `cover-image`，
   * 一次列表刷新就是几十次 zip 解析。导入时抽一次（本来就在读这个文件）⇒ 之后零成本。
   *
   * ## 为什么写 `coverUrl` 而不是 `customCoverUrl`
   * 语义上内嵌封面是**这本书自带的封面 = 源封面**。`displayCover` 的优先级是
   * **persisted > custom > coverUrl** ⇒ 写 `coverUrl` 时：用户自定义封面仍然压得住它；
   * 用户「清除自定义封面」后又能自然回落到这里（而不是掉回空）。写 `customCoverUrl`
   * 会让「清除」把 epub 自带封面一起抹掉。
   *
   * ## 为什么用**独立的 blob key**（不复用 `coverBlobKey`）
   * `coverBlobKey` 是**用户自定义封面**的位置（`PUT /api/user/books/cover` 写它）。
   * 若两者共用同一个 key，重新导入这本书就会把用户精心挑的封面覆盖掉。
   * 用独立前缀 ⇒ 两套封面各占一个 blob，互不干扰；`displayCover` 负责让自定义的压在上面。
   *
   * ⚠️ 抽不到（无 cover-image / 格式不支持）或用户已有自定义封面 ⇒ 不写、
   * **不报错、不阻断导入**（封面是锦上添花，不能因为它让书导不进来）。
   */
  if (extOf(fileName) === '.epub' && !existing?.customCoverUrl) {
    try {
      const epub = parseEpub(bytes);
      const cover = epub.coverHref ? readEpubAsset(bytes, epub.coverHref) : null;
      if (cover && cover.length) {
        const key = localCoverBlobKey(parsed.book.bookUrl);
        blobStore.put(key, cover, mimeOfAsset(epub.coverHref!));
        parsed.book.coverUrl = `/api/blobs/${encodeURIComponent(key)}`;
      }
    } catch (e) {
      // 留痕但不阻断（封面失败不该让整本书导不进来）
      console.warn(`[local-book] 抽 epub 封面失败（不影响导入）${fileName}：${String(e instanceof Error ? e.message : e)}`);
    }
  }

  /**
   * `#212` Step4：MOBI/AZW3 的封面（EXTH `coverOffset` 指向的资源记录）。
   *
   * 与 epub 同一套落点策略（源封面 ⇒ `coverUrl`，独立 blob key，失败不阻断）。
   * ⚠️ 封面字节可能就是 JPEG/PNG/GIF，但 MOBI 不记扩展名 ⇒ 用**魔数**猜 MIME
   *   （猜不出就 `application/octet-stream`，至少不谎报成图片让 `<img>` 报错）。
   */
  const ext4 = extOf(fileName);
  if ((ext4 === '.mobi' || ext4 === '.azw3') && !existing?.customCoverUrl) {
    try {
      const cover = readMobiCover(bytes);
      if (cover && cover.length) {
        const key = localCoverBlobKey(parsed.book.bookUrl);
        blobStore.put(key, cover, mimeOfImageMagic(cover));
        parsed.book.coverUrl = `/api/blobs/${encodeURIComponent(key)}`;
      }
    } catch (e) {
      console.warn(`[local-book] 抽 mobi 封面失败（不影响导入）${fileName}：${String(e instanceof Error ? e.message : e)}`);
    }
  }

  const books = await store.listBooks();
  if (existing) {
    parsed.book.order = existing.order;
    parsed.book.durChapterIndex = existing.durChapterIndex;
    parsed.book.durChapterTitle = existing.durChapterTitle;
    parsed.book.durChapterPos = existing.durChapterPos;
    parsed.book.durChapterTime = existing.durChapterTime;
    parsed.book.group = existing.group;
    parsed.book.customCoverUrl = existing.customCoverUrl;
    parsed.book.customIntro = existing.customIntro;
  } else {
    // 新书排到最前（照上游 `order = minOrder - 1`）
    parsed.book.order = books.reduce((min, b) => Math.min(min, b.order ?? 0), 0) - 1;
  }

  await store.upsertBook(parsed.book);
  const replacedChapters = await store.replaceChapters(parsed.book.bookUrl, parsed.chapters);
  console.log(
    `[local-book] 导入 ${fileName} → ${parsed.summary.format} ${parsed.chapters.length} 章` +
      `（${parsed.summary.tocRuleName || '按长度切'}）· charset=${parsed.charset}`,
  );
  return { fileBytes: bytes.length, replacedChapters };
}

/**
 * 导入一个本地书文件。
 *
 * 请求：`POST /api/local-books/import`
 * 头：`x-file-name`（**URL 编码**的文件名，避免中文/空格在 HTTP 头里出问题）；
 *     可选 `x-book-charset` 强制指定 txt 编码。
 * 体：文件原始字节（`application/octet-stream`）。
 *
 * 行为：解析 → **写文件**（同名直接覆盖 = 更新）→ upsert 书 → **全量替换该书的目录**。
 * 抛错一律是「这个文件确实解析不了」，文案直接给用户看。
 */
app.post<{ Querystring: { bookUrl?: string } }>('/api/local-books/import', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const rawName = String((req.headers['x-file-name'] ?? '') as string);
  if (!rawName) {
    return reply.code(400).send({ error: 'FILE_NAME_REQUIRED', detail: '需要 x-file-name 头（URL 编码的文件名）' });
  }
  const body = req.body as Buffer | undefined;
  if (!body || !body.length) return reply.code(400).send({ error: 'EMPTY_BODY', detail: '文件是空的' });

  let fileName: string;
  try {
    fileName = safeLocalBookName(rawName);
  } catch (e) {
    return reply.code(400).send({ error: 'BAD_FILE_NAME', detail: String(e instanceof Error ? e.message : e) });
  }

  const charsetHint = String((req.headers['x-book-charset'] ?? '') as string) || null;
  let parsed;
  try {
    parsed = importLocalBook(new Uint8Array(body), fileName, charsetHint);
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[local-book] 导入失败 ${fileName}：${msg}`);
    return reply.code(400).send({ error: 'LOCAL_BOOK_PARSE_FAILED', detail: msg, fileName });
  }

  /**
   * `bookUrl`（存储主键）**由前端传**：本仓的主键是前端算出来的
   * （`encodeItemKey(itemKey(origin, payload))`，见 `apps/web/src/utils/user-map.ts`），
   * 服务端自己编一个会导致「前端打开这本书时 key 对不上 ⇒ 认成不在书架」。
   * 不传时（curl / 脚本直连）用 core 给的默认值。
   */
  const clientBookUrl = String(req.query?.bookUrl ?? '').trim();
  if (clientBookUrl) parsed.book.bookUrl = clientBookUrl;

  const { fileBytes, replacedChapters } = await persistLocalBook(store, parsed, new Uint8Array(body), fileName);
  return {
    ok: true,
    book: parsed.book,
    chapterCount: parsed.chapters.length,
    replacedChapters,
    summary: parsed.summary,
    fileBytes,
  };
});

/**
 * 批量导入：把一个 **zip 压缩包**里的所有本地书一次导进书架（`#212` Step3）。
 *
 * 请求：`POST /api/local-books/import-archive`
 * 头：`x-file-name`（压缩包文件名，只用于日志）；可选 `x-book-charset`（透传给包内 txt）。
 * 体：zip 原始字节。
 *
 * ## 为什么放在服务端一次收包、内部逐本导
 * 若让前端先枚举、再逐本发 N 次请求：① 前端要自己解 zip（多一份会被写歪的实现）；
 * ② N 次往返在「一百本书」的量级上既慢又容易被中断。服务端一次收包 ⇒ 复用同一份
 * zip 读取器（`core` 的 `zip.ts`），并在一次请求里把每本都走**与单本导入完全相同**的
 * `persistLocalBook` 落库路径。**不做**「事务式全成功或全失败」——一个坏文件不该让
 * 另外几十本导不进来；失败逐条返回。
 *
 * ## 上限
 * `maxBooks` 默认 300（见 `archive.ts`）；超出部分**报数**（`skipped`），不静默丢弃。
 */
app.post('/api/local-books/import-archive', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const rawName = String((req.headers['x-file-name'] ?? '') as string);
  const body = req.body as Buffer | undefined;
  if (!body || !body.length) return reply.code(400).send({ error: 'EMPTY_BODY', detail: '压缩包是空的' });

  const charsetHint = String((req.headers['x-book-charset'] ?? '') as string) || null;
  const buf = new Uint8Array(body);

  let archive;
  let listed;
  try {
    archive = readCentralDirectory(buf);
    listed = listArchiveBooks(buf);
  } catch (e) {
    // 只在「整包读不出来」时 400（不是 zip / ZIP64 / 加密压缩方式）
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[local-book] 压缩包读取失败 ${rawName}：${msg}`);
    return reply.code(400).send({ error: 'ARCHIVE_READ_FAILED', detail: msg, fileName: rawName });
  }
  if (!listed.length) {
    return reply.code(400).send({
      error: 'ARCHIVE_NO_BOOKS',
      detail: '压缩包里没有可导入的书（只认 txt / epub / umd；会递归子目录，但会跳过 __MACOSX 等垃圾）',
      fileName: rawName,
    });
  }

  const results: Array<{ entry: string; name?: string; ok: boolean; error?: string; chapterCount?: number; format?: string; bookUrl?: string }> = [];
  let ok = 0;
  let failed = 0;
  for (const it of listed) {
    /**
     * 逐本走**与单本导入完全相同**的路径（`persistLocalBook`）。
     * 单个条目解析/落库失败 ⇒ 记原因继续（铁律 3：兜底留痕，绝不静默）。
     */
    let fileName: string;
    try {
      fileName = safeLocalBookName(it.name);
    } catch (e) {
      results.push({ entry: it.entry, name: it.name, ok: false, error: String(e instanceof Error ? e.message : e) });
      failed++;
      continue;
    }
    try {
      const entry = archive.byName.get(it.entry);
      if (!entry) throw new Error('条目在解压前消失了（zip 内同名重复？）');
      const bytes = readEntryBy(buf, entry);
      if (!bytes.length) throw new Error('条目是空的');
      const parsed = importLocalBook(bytes, fileName, charsetHint);
      await persistLocalBook(store, parsed, bytes, fileName);
      results.push({
        entry: it.entry,
        name: fileName,
        ok: true,
        chapterCount: parsed.chapters.length,
        format: parsed.summary.format,
        // 前端要拿它去归组（包内主键前端算不出来，见 user-data.ts 注释）
        bookUrl: parsed.book.bookUrl,
      });
      ok++;
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      console.warn(`[local-book] 压缩包内条目导入失败 ${it.entry}：${msg}`);
      results.push({ entry: it.entry, name: fileName, ok: false, error: msg });
      failed++;
    }
  }

  console.log(`[local-book] 压缩包导入 ${rawName}：成功 ${ok} / 失败 ${failed}（共 ${listed.length} 本候选）`);
  return { ok, failed, total: listed.length, items: results };
});

/**
 * 取某一章的正文（本地书）。
 *
 * `bookUrl` 用**服务端的主键**（= 前端 `encodeItemKey(shelfKey)`，见 `utils/user-map.ts`）。
 * 文件被移走/删掉 ⇒ 410 并说清是哪个文件（不静默给空白，铁律 3）。
 */
app.get<{ Querystring: { bookUrl?: string; index?: string } }>('/api/local-books/content', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.query?.bookUrl ?? '';
  const index = qNum(req.query?.index);
  if (!bookUrl || index === undefined) {
    return reply.code(400).send({ error: 'BOOK_AND_INDEX_REQUIRED', detail: '需要 bookUrl 与 index' });
  }
  const book = await store.getBook(bookUrl);
  if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND', bookUrl });
  const chapters = await store.listChapters(bookUrl);
  const chapter = chapters.find((c) => c.index === index);
  if (!chapter) return reply.code(404).send({ error: 'CHAPTER_NOT_FOUND', bookUrl, index });

  // ★ `#228`：`originName` 可能已被前端 PUT 冲成空（前端契约里没这个字段）。
  //   旧代码直接 `localBookPath('')` ⇒ 抛「文件名越界」，而这行**在 try 之外**
  //   ⇒ Fastify 兜成 500 Internal Server Error（实测复现）。
  //   现在整段搬进 `resolveLocalBookFile`（content/asset/file 三端点共用同一个值）：
  //   失败一律 `ok:false` + 410 + 说清原因，**不抛**。（body 里多带的 `ok`/`status`
  //   只是便于排障，HTTP 状态码本身就是 410。）
  const file = resolveLocalBookFile(LOCAL_BOOK_DIR, book, bookUrl);
  if (!file.ok) return reply.code(file.status).send(file);
  const { fileName, filePath } = file;
  try {
    /**
     * `#816` B5 本地书解析缓存：epub 解压 / txt 切章是重复劳动，按「文件 mtime + 大小 + 章号」
     * 缓存**解析结果**。缓存里没有书文件本身，清掉只会重建一次，不影响已导入的书与阅读进度。
     */
    let lbCacheKey = '';
    try {
      const st = fs.statSync(filePath);
      lbCacheKey = `${bookUrl}|${index}|${st.mtimeMs}-${st.size}`;
      const cached = await cacheStore.get('localbook', lbCacheKey);
      if (cached) {
        try {
          return JSON.parse(cached.buf.toString('utf8')) as Record<string, unknown>;
        } catch {
          /* 缓存坏了 ⇒ 忽略，下面重建 */
        }
      }
    } catch {
      /* stat 失败 ⇒ 这次不缓存（真正的读取错误在下面统一报） */
    }
    const buf = new Uint8Array(fs.readFileSync(filePath));
    /**
     * `#212` Step2：给 epub 章一个「zip 内路径 → 可取地址」的映射，正文里的插图才会带出来。
     *
     * ⚠️ 用**根相对路径**（`/api/...`）而不是绝对地址：前端 iframe 的 `<base href>` 指向
     * 源站，根相对会被 `html-shell.ts` 的 resource bridge 解析到**本服务**（同源）——
     * 若给绝对地址则可能被改写成 `/api/proxy?u=…` 绕一跳（bridge 对 `/api/` 已放行，见其注释）。
     */
    // ★ `#217`：`readLocalBookContent` **凭 `originName` 判格式**（`.epub` 走 zip、`.pdf` 走分页…）。
    //   直接把原样的 `book` 传进去 ⇒ `originName` 为空时 `ext === ''` ⇒ 落进「先 txt 后 epub」
    //   的**试探分支** ⇒ 一本真 epub 被当纯文本按字节偏移切，正文变成 **zip 二进制乱码**
    //   （实测：`PK\x03\x04…mimetype application/epub+zip`）。
    //   ⇒ 传**反推后的** `fileName`，判据回到唯一来源。（`#312`：有兜底的函数不能反推判据。）
    const r = readLocalBookContent(buf, { ...book, originName: fileName }, chapter, {
      assetUrl: (zipPath) => localBookAssetUrl(bookUrl, zipPath),
      /**
       * `#212` Step4：PDF 章的「一页一个地址」。
       *
       * 前端渲染器（`pdfjs-dist`）从 `/api/local-books/file` 取整本 PDF，再按这里的
       * 页码逐页画 → 本地址只用来告诉前端「本章要看第几页」，带 `#page=N` 便于定位。
       * 用**页号**而不是页区间：`paragraphs` 数组的每一项就是一张图，
       * 与漫画通路一模一样（前端 `.rd-comic` 分支不用改）。
       */
      pdfPageUrl: (page) => localBookPdfPageUrl(bookUrl, page),
    });
    const payload = {
      title: chapter.title,
      paragraphs: r.paragraphs,
      // 只有含图章才有（其余章保持纯段落，见 `readLocalBookContent` 的注释）
      ...(r.html ? { html: r.html } : {}),
      source: { id: book.origin, name: book.name, url: bookUrl },
    };
    if (lbCacheKey) {
      void cacheStore
        .put('localbook', lbCacheKey, Buffer.from(JSON.stringify(payload), 'utf8'), 'application/json')
        .catch(() => {});
    }
    return payload;
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[local-book] 取正文失败 ${fileName} #${index}：${msg}`);
    return reply.code(500).send({ error: 'LOCAL_BOOK_CONTENT_FAILED', detail: msg, fileName, index });
  }
});

/**
 * `#212` Step2：本地书内嵌资源地址（**唯一实现** —— 生成侧与解释侧都走它，避免两处漂移）。
 *
 * 形如 `/api/local-books/asset?bookUrl=<enc>&path=<enc>`（根相对，同源）。
 */
function localBookAssetUrl(bookUrl: string, zipPath: string): string {
  return `/api/local-books/asset?bookUrl=${encodeURIComponent(bookUrl)}&path=${encodeURIComponent(zipPath)}`;
}

/**
 * `#212` Step4：PDF 某一页的**标记地址**（唯一实现 —— 生成侧与前端识别侧共用这个前缀）。
 *
 * ⚠️ 这**不是一个真图片地址**：它只是让「本章要看哪一页」跟着段落数组走。
 * 前端 `ReaderOverlay` 见到 `paragraphs` 里全是这个前缀 ⇒ 交给 `PdfPages` 渲染器
 * （它用 `pdfjs-dist` 从 `/api/local-books/file` 拉整本 PDF、按页号画 canvas）。
 * 之所以不直接给一页一个「服务端渲好的图」，见 `core/local-book/pdf.ts` 顶部注释。
 */
function localBookPdfPageUrl(bookUrl: string, page: number): string {
  return `/api/local-books/pdf-page?bookUrl=${encodeURIComponent(bookUrl)}&page=${page}`;
}

/** 取小写扩展名（含点）；无扩展名返回空串 */
function extOf(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i).toLowerCase() : '';
}

/**
 * `#212` Step2：**本地书内嵌封面**的 blob key。
 *
 * ⚠️ 与 `coverBlobKey`（用户自定义封面）**刻意分开**：共用会让「重新导入」冲掉用户选的封面。
 * 前缀 `localcover-` 让它在 blob 目录里一眼可辨（排查时不用猜哪个文件是谁）。
 */
const localCoverBlobKey = (bookUrl: string): string =>
  `localcover-${createHash('sha256').update(bookUrl).digest('hex').slice(0, 32)}`;

/**
 * `#212` Step2：`GET /api/local-books/asset?bookUrl=…&path=…`
 *
 * 取 epub **内嵌**资源（正文插图 / 封面）的原始字节。与 `content` 端点同一套取文件逻辑
 * （文件名反推 → 路径越界校验 → 文件存在性），失败一律说清原因（铁律 3）。
 *
 * 只服务 `.epub`（其它格式没有内嵌资源概念）；`path` 必须**规范化后**在 zip 内真实存在，
 * 否则 404 —— 不做「模糊匹配」，不猜路径。
 */
app.get<{ Querystring: { bookUrl?: string; path?: string } }>('/api/local-books/asset', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.query?.bookUrl ?? '';
  const zipPath = (req.query?.path ?? '').trim();
  if (!bookUrl || !zipPath) {
    return reply.code(400).send({ error: 'BOOK_AND_PATH_REQUIRED', detail: '需要 bookUrl 与 path' });
  }
  const book = await store.getBook(bookUrl);
  if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND', bookUrl });
  // ★ `#217`：**先**反推文件名，**再**用它判格式。
  //   旧代码先 `extOf(book.originName ?? '')` 判 epub ⇒ `originName` 被前端写空时，
  //   一本**真 epub** 会被误判成「非 epub」回 400，内嵌插图/封面整批取不到（已实测复现）。
  //   判据只留一处：`localBookFileName` 是 content/asset/file 三个端点共用的同一个值。
  const fileName = localBookFileName(book, bookUrl);
  if (!fileName) {
    return reply.code(410).send({ error: 'LOCAL_FILE_NAME_UNKNOWN', detail: '记录里没有文件名（重新导入一次即可）', bookUrl });
  }
  if (extOf(fileName) !== '.epub') {
    return reply.code(400).send({ error: 'NOT_EPUB', detail: `只有 epub 有内嵌资源（本书是 ${fileName}）` });
  }
  // 到这里格式已确定是 epub ⇒ 再走唯一入口拿路径（越界 / 文件没了都回 410，不抛）
  const file = resolveLocalBookFile(LOCAL_BOOK_DIR, book, bookUrl);
  if (!file.ok) return reply.code(file.status).send(file);
  const { filePath } = file;
  try {
    const buf = new Uint8Array(fs.readFileSync(filePath));
    // ⚠️ 规范化 zip 路径再查：`../` 会穿出 zip 命名空间（zip 条目名是扁平的，穿不出去但会查不到）
    const bytes = readEpubAsset(buf, normaliseHref('', zipPath));
    if (!bytes) return reply.code(404).send({ error: 'ASSET_NOT_FOUND', detail: `epub 里没有这个资源：${zipPath}`, path: zipPath });
    return reply
      .header('content-type', mimeOfAsset(zipPath))
      // epub 内嵌资源是**这本书的一部分**，跟着书变 ⇒ 不可长缓存（改书即失效）；但允许私有一段时间
      .header('cache-control', 'private, max-age=3600')
      .send(Buffer.from(bytes));
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[local-book] 取资源失败 ${fileName} ${zipPath}：${msg}`);
    return reply.code(500).send({ error: 'LOCAL_BOOK_ASSET_FAILED', detail: msg, fileName, path: zipPath });
  }
});

/**
 * `#212` Step4：PDF 页数据的取数端点。
 *
 * ## 为什么是「转交原始 PDF 字节」而不是「服务端渲染成图」
 * 见 `core/local-book/pdf.ts` 顶部注释：Node 侧没有免原生依赖的 PDF 渲染器。
 * 本仓的选择是**前端渲染**（`pdfjs-dist` 画到 `<canvas>`），所以这里只把**整本 PDF**
 * 以 `application/pdf` 发给前端（带 ETag / 强缓存，一本 PDF 只下一次），
 * 前端拿到后用 `?page=N` 对应的页自己画。
 *
 * ## 与 `asset` 端点的分工
 * `asset` 服务 epub **zip 内的单个资源**（每次给一个小文件）；
 * 本端点服务 PDF **整本文件**（前端要随机访问任意页 ⇒ 必须自己拿到全文）。
 * 两者都复用同一套「文件名反推 → 越界校验 → 存在性」逻辑。
 */
app.get<{ Querystring: { bookUrl?: string } }>('/api/local-books/file', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  const bookUrl = req.query?.bookUrl ?? '';
  if (!bookUrl) return reply.code(400).send({ error: 'BOOK_REQUIRED', detail: '需要 bookUrl' });
  const book = await store.getBook(bookUrl);
  if (!book) return reply.code(404).send({ error: 'BOOK_NOT_FOUND', bookUrl });
  const file = resolveLocalBookFile(LOCAL_BOOK_DIR, book, bookUrl);
  if (!file.ok) return reply.code(file.status).send(file);
  const { fileName, filePath } = file;
  try {
    const stat = fs.statSync(filePath);
    // ETag = 文件大小 + 修改时间：文件不变则浏览器 304，翻章不重复下载
    const etag = `"${stat.size}-${Math.round(stat.mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    const buf = fs.readFileSync(filePath);
    return reply
      .header('content-type', mimeOfLocalFile(fileName))
      .header('etag', etag)
      // 本地书文件是**用户自己的书**，只给私有缓存（不同设备/不同用户目录可能不同）
      .header('cache-control', 'private, max-age=86400')
      .send(buf);
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[local-book] 取文件失败 ${fileName}：${msg}`);
    return reply.code(500).send({ error: 'LOCAL_BOOK_FILE_FAILED', detail: msg, fileName });
  }
});

/** 本地书整文件的 Content-Type（按后缀；`file` 端点用） */
function mimeOfLocalFile(name: string): string {
  const map: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.mobi': 'application/x-mobipocket-ebook',
    '.azw3': 'application/vnd.amazon.ebook',
    '.epub': 'application/epub+zip',
    '.txt': 'text/plain; charset=utf-8',
    '.umd': 'application/octet-stream',
  };
  return map[extOf(name)] ?? 'application/octet-stream';
}

/**
 * 按**魔数**猜图片 MIME（MOBI 封面字节没有扩展名可依）。
 * 猜不出返回 `application/octet-stream`（不谎报成图片 —— 谎报会让 `<img>` 静默失败）。
 */
function mimeOfImageMagic(b: Uint8Array): string {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length >= 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  return 'application/octet-stream';
}

/** 内嵌资源的 Content-Type（按扩展名；未知一律 `application/octet-stream`，不猜） */
function mimeOfAsset(p: string): string {
  const ext = extOf(p);
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.css': 'text/css; charset=utf-8',
    '.mp3': 'audio/mpeg',
    '.mp4': 'video/mp4',
  };
  return map[ext] ?? 'application/octet-stream';
}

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

return { registerUserHealth, registerUserData };
}
