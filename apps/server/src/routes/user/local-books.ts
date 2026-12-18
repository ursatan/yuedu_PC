/**
 * 本地书导入 / 正文 / 资产 / 文件（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * 文件放服务端（`<DATA_DIR>/local-books/`）才能「换设备接着读」。逐字搬移：
 * 「先写盘再入库」「重新导入保留进度/排序/自定义封面」「读不到回 410」这些顺序与判据不改。
 */
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  importLocalBook, listArchiveBooks, normaliseHref, parseEpub,
  readCentralDirectory, readEntryBy, readEpubAsset, readLocalBookContent,
  readMobiCover, type LocalBookImport,
} from '@yuedu/core';
import {
  localBookFileName, localBookPath, resolveLocalBookFile, safeLocalBookName,
} from '../../local-book-file';
import { qNum } from './shared';
// R23 SRV-08：本地书导入 256MB（全局默认 16MB；与桌面端 MAX_BOOK_BYTES 同值）
import { BODY_LIMIT_LOCAL_BOOK } from '../../body-limits';
import type { UserDataRoutesDeps } from './shared';

export function registerLocalBooksRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { dataDir: DATA_DIR, blobStore, userStoreOr503, cacheStore } = deps;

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
app.post<{ Querystring: { bookUrl?: string } }>(
  '/api/local-books/import',
  // R23 SRV-08：本地书原始字节单独一档 256MB（全局默认 16MB）；与桌面端 MAX_BOOK_BYTES 同值
  { bodyLimit: BODY_LIMIT_LOCAL_BOOK },
  async (req, reply) => {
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
app.post(
  '/api/local-books/import-archive',
  { bodyLimit: BODY_LIMIT_LOCAL_BOOK },
  async (req, reply) => {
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
}
