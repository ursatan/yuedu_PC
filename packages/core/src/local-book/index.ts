/**
 * 本地书（txt / epub）统一入口（`#202`）
 *
 * 上游对应：`model/localBook/LocalBook.kt`（`importFile()` / `getChapterList()` / `getContent()`）。
 *
 * ## 本模块做什么
 * 把「一个上传上来的文件 + 文件名」变成**可以直接入库的两张表**：
 * `books` 一行（`origin = loc_book`、`type = text|local`）+ `chapters` 若干行。
 * 以及反向的「按章取正文」。
 *
 * ## 三条设计口径（都与上游不同，理由在此）
 * 1. **不执行文件里的任何脚本**。上游支持「用户 JS 规则」改写书名/章节名（`AppConfig.bookImportFileName`
 *    / `tocUrl` 里的 JS 片段）—— 本仓的本地书导入**只做正则**，因为导入的是**外来文件**，
 *    没有理由让它的内容变成可执行代码（安全边界）。
 * 2. **正文只在读取时解析一次，不落库**。仓库里 `chapters` 表存的是**定位信息**
 *    （txt：字符偏移 `start/end`；epub：`url` + `startFragmentId/endFragmentId`），
 *    正文每次从原文件现取 —— 一本 20MB 的 txt 全量落库会让 SQLite 与备份快照都爆炸。
 * 3. **文件是唯一真相**。删除本地书时**不删原文件**（用户上传的文件归用户），只删库里的行；
 *    文件被删掉后再打开会得到**明确报错**（而不是空白）。
 */

import { type ShelfBook, type ShelfChapter } from '../contract/user-data';
import { detectCharset } from './encoding';
import { htmlToParagraphs, readEpubChapter, readEpubContent, splitHref } from './epub';
// R20 拆环：导入管线下沉到 `import-book.ts` —— `archive.ts` 只依赖它，不再回头依赖本入口，
// `index.ts ⇄ archive.ts` 的包内环随之消失。下面的 re-export 保证对外导出一个不少。
import { extOf } from './import-book';
import { readMobiContent } from './mobi';
import { readTxtContent } from './txt';
import { parseUmd, readUmdContent } from './umd';

export {
  SUPPORTED_LOCAL_BOOK_EXT,
  defaultLocalBookUrl,
  extOf,
  isSupportedLocalBook,
  importLocalBook,
  type ImportLocalBookOptions,
  type LocalBookImport,
} from './import-book';

/** 本地书的 `bookUrl` 前缀（`bookUrl` 是主键，用前缀把本地书和网络书彻底隔开） */
export const LOCAL_BOOK_URL_PREFIX = 'loc_book://';

/**
 * **`#228` 从 `bookUrl` 反推本地书文件名**（拿不到时返回空串）。
 *
 * ## 为什么需要它（`#217` 的根因，这轮实测坐实）
 * 本仓的本地书主键是**前端算的** `encodeItemKey(itemKey('loc_book', {fileName}))`
 * ⇒ 形如 `loc_book\0{"fileName":"a.txt"}`（`encodeItemKey` 把 NUL 写成 `%00`）。
 * 而 `ShelfBook.originName`（服务端用它拼文件路径）**前端契约里根本没有** ——
 * 前端每次 `PUT /api/user/books`（同步进度 / 改分组 / 换封面）都会用
 * `{...emptyShelfBook(), ...body}` 把它**覆盖成空串**。
 * 一旦为空，`localBookPath('')` 会抛「文件名越界」，而那句 throw 在 try 之外
 * ⇒ Fastify 兜成 **500 Internal Server Error**（实测：`originName:""` + 打 content = 500）。
 *
 * ⇒ 这个函数是**读时兜底**：拿不到 `originName` 就从主键里把文件名捞回来。
 * ⚠️ 三种形态都要认（都实际存在过）：
 *  · `loc_book\0{"fileName":"a.txt"}` —— Fastify **已解码**的真实 NUL；
 *  · `loc_book%00{"fileName":"a.txt"}` —— 未经解码的字面 `%00`；
 *  · `loc_book://a.txt` —— 服务端 `defaultLocalBookUrl()` 的形态（脚本/curl 直导）。
 */
export function fileNameFromLocalBookUrl(bookUrl: string): string {
  const raw = String(bookUrl ?? '');
  // ⚠️ 判据用 `loc_book` **不带 `//`**：`LOCAL_BOOK_URL_PREFIX` 是 `loc_book://`（服务端形态），
  //   而前端算出来的主键是 `loc_book\0{...}`（**没有那两个斜杠**）。
  //   写成 `startsWith(LOCAL_BOOK_URL_PREFIX)` 会一个都认不出来 —— 这就是「先量再改」的另一个例子。
  if (!raw.startsWith('loc_book')) return '';
  // 形态 ③：`loc_book://文件名`（`LOCAL_BOOK_URL_PREFIX` 本身就带 `//`，别再手写一遍）
  if (raw.startsWith(LOCAL_BOOK_URL_PREFIX)) {
    return safeDecode(raw.slice(LOCAL_BOOK_URL_PREFIX.length));
  }
  // 形态 ①②：NUL 之后是 JSON payload
  const nul = raw.indexOf('\0');
  if (nul >= 0) return fileNameFromPayload(raw.slice(nul + 1));
  const lit = raw.indexOf('%00');
  // ⚠️ 切片要从 `%00` **之后**开始：带着 `%00` 去 decodeURIComponent 会抛 URIError
  //   （`%00` 不是合法转义序列），safeDecode 会原样返回 ⇒ payload 仍不以 `{` 开头 ⇒ 解析失败。
  if (lit >= 0) return fileNameFromPayload(safeDecode(raw.slice(lit + 3)));
  return '';
}

function fileNameFromPayload(json: string): string {
  const t = json.trim();
  if (!t.startsWith('{')) return '';
  try {
    const p = JSON.parse(t) as { fileName?: unknown };
    return typeof p.fileName === 'string' ? p.fileName : '';
  } catch {
    // 解析失败**不抛**：调用方要的是「拿不到就回退」，不是「再制造一个 500」
    return '';
  }
}

function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/**
 * **`#217` 写时归一：保证 `originName` 与 `bookUrl` 自洽**（写库前唯一的收敛点）。
 *
 * ## 要解决的整类缺陷
 * `ShelfBook.originName`（服务端用它拼磁盘路径 / 判格式）**前端契约里根本没有这个字段**
 * （见 `web/utils/user-map.ts` 的字段表：`originName` 恒写 `''`）⇒ **任何**前端主导的写库
 * 路径（`PUT /api/user/books` 同步进度 / 改分组、`POST /api/user/books/batch` 批量对齐、
 * 快照导入、cover 三端点）都会把它覆盖成空串。空了以后：
 *  · `content`/`file` 端点靠 {@link fileNameFromLocalBookUrl} **读时兜底**救得回来（已实测）；
 *  · 但 `asset` 端点**先**用 `extOf(originName)` 判「是不是 epub」，**后**才兜底
 *    ⇒ 一本真 epub 会被误判成「非 epub」回 400，内嵌插图/封面**整批取不到**（实测复现）。
 *
 * ## 为什么单独一个函数（而不是在每个端点各补一行）
 * 「同一判据写两处必然漂移」（本仓 `#247`/`#312` 的教训）。`originName` 的自洽性是
 * **一条**不变量，就该有**一个**实现：写库前调它，所有写路径自动一致。
 *
 * ## 语义（三条，缺一条就会制造新 bug）
 * 1. **已有非空 `originName` ⇒ 原样返回**（哪怕与 `bookUrl` 不一致）——
 *    用户/源侧显式写进来的值优先级最高，这里只补空、不纠正。
 * 2. **空 ⇒ 由 `bookUrl` 反推**；推不出返回空串（**不猜、不抛**）。
 * 3. **非本地书 ⇒ 原样返回**（`fileNameFromLocalBookUrl` 对非 `loc_book` 前缀返回空串，
 *    天然不会碰网络书的 `originName` = 源名）。
 *
 * 返回**新对象**（不改入参）：调用点可能有共享引用，就地把别人的数据改掉是隐藏耦合。
 */
export function normalizeLocalBookOriginName(book: ShelfBook): ShelfBook {
  if (book.originName) return book;
  const fromUrl = fileNameFromLocalBookUrl(book.bookUrl);
  if (!fromUrl) return book;
  return { ...book, originName: fromUrl };
}




/** 从书里取回 epub 的 spine 顺序（存不上/写坏了都退回空数组 —— 空数组会让跨文件章节少尾巴，不会报错） */
export function epubSpineOf(book: Pick<ShelfBook, 'variable'>): string[] {
  try {
    const v = JSON.parse(book.variable ?? '{}') as { epubSpine?: unknown };
    return Array.isArray(v.epubSpine) ? v.epubSpine.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** 从章里取回 `nextUrl` */
export function nextUrlOf(chapter: Pick<ShelfChapter, 'variable'>): string | null {
  try {
    const v = JSON.parse(chapter.variable ?? '{}') as { nextUrl?: unknown };
    return typeof v.nextUrl === 'string' ? v.nextUrl : null;
  } catch {
    return null;
  }
}

/**
 * 按章取正文（本地书）。
 *
 * 凭 `book.originName` 判格式（**不是** `bookUrl`：`bookUrl` 可能被用户改过，而 `originName`
 * 就是原文件名）。
 *
 * ## ★ `#217`：拿不到后缀时**明确报错**，不再「先 txt 后 epub」瞎试
 * 旧实现对 `.txt` 之外/未知后缀走试探分支（`try asTxt() catch asEpub()`）。这条兜底
 * **看起来稳，实际有毒**（`#312`：有兜底的函数不能反推判据）：
 * `asTxt()` 对任意字节都**不抛**（它就是按字节偏移切片再解码）⇒ 一本 epub 被当纯文本切，
 * 返回的「正文」其实是 **zip 二进制**（`PK\x03\x04…mimetype application/epub+zip`），
 * 而且因为 `paragraphs.length > 0`，**连下面那条「解析不出正文」的报错都绕过了** ——
 * 用户看到一屏乱码，排查时完全看不出是判据丢了。
 *
 * 触发条件真实存在：`originName` 前端契约里没有，任何前端写库都会把它冲成空。
 * ⇒ 现在：**后缀为空 ⇒ 直接抛**，错误文案点明「文件名缺失」。调用方（服务端）负责
 * 在调用前用 `fileNameFromLocalBookUrl` 把 `originName` 补上 —— 判据只在一个地方推导。
 *
 * ## `#212` Step2：epub 含图章的 HTML 出口
 * `opts.assetUrl` 给了「zip 内路径 → 可取地址」的映射时，epub 章会**顺带算一份 HTML**
 * （`html` 字段，`<img>` 已指向该地址）。**只在章里真有图时才返回 `html`**：
 * 无图的章保持 `paragraphs` 出口 ⇒ 保住字号/行距/高亮等段落级能力（见 `readEpubChapter`）。
 * 不给 `assetUrl` ⇒ 行为与从前完全一致（只出 `paragraphs`），调用方（如字数统计）零改动。
 */
export function readLocalBookContent(
  buf: Uint8Array,
  book: Pick<ShelfBook, 'originName' | 'charset' | 'variable'>,
  chapter: Pick<ShelfChapter, 'url' | 'start' | 'end' | 'variable'>,
  opts: {
    assetUrl?: (zipPath: string) => string;
    /**
     * `#212` Step4：PDF 某一页 → 可取地址（**唯一实现**由服务端提供）。
     * 不给时回退成 `pdf-page:<n>` 这样的占位串（便于单测断言，不会当成真地址请求）。
     */
    pdfPageUrl?: (page: number) => string;
  } = {},
): { title: string; paragraphs: string[]; html?: string } {
  const ext = extOf(book.originName ?? '');
  const asTxt = (): string[] => {
    const s = chapter.start ?? 0;
    const e = chapter.end ?? Number.MAX_SAFE_INTEGER;
    const text = readTxtContent(buf, book.charset ?? detectCharset(buf), s, e);
    // 正文按行拆段（txt 的分段就是换行；空行丢掉，保留缩进）
    return text
      .split(/\r\n|\r|\n/)
      .map((l) => l.replace(/[\u00a0]+/g, ' ').trim())
      .filter((l) => l.length > 0);
  };
  const asEpub = (): string[] => readEpubContent(buf, chapter.url, nextUrlOf(chapter), epubSpineOf(book));
  /**
   * `#212` ②a UMD：章表里只存了 `start/end`（相对**拼接后正文流**的字节偏移）。
   * 每次取正文都要重新 `parseUmd` 一次（正文不落库 ⇒ 只能从原文件现取）；
   * 代价集中在 zlib 解压全文，一本几 MB 的 UMD 可接受。
   */
  const asUmd = (): string[] => {
    const umd = parseUmd(buf);
    const text = readUmdContent(umd.content, chapter.start ?? 0, chapter.end ?? Number.MAX_SAFE_INTEGER);
    return text
      .split(/\r\n|\r|\n/)
      .map((l) => l.replace(/[\u00a0]+/g, ' ').trim())
      .filter((l) => l.length > 0);
  };

  let paragraphs: string[];
  let html: string | undefined;
  if (ext === '.epub') {
    const spine = epubSpineOf(book);
    if (opts.assetUrl) {
      const r = readEpubChapter(buf, chapter.url, nextUrlOf(chapter), spine, opts.assetUrl);
      // 只在**真有图**时给 html（无图章继续走段落出口，保住段落级阅读能力）
      if (r.hasImage) html = r.html;
    }
    paragraphs = html ? htmlToParagraphs(html) : asEpub();
  } else if (ext === '.umd') paragraphs = asUmd();
  // `#212` Step4：PDF 走**图片章**出口（与漫画通路同形）。
  //   服务端只做**结构**（数页数、切章），把该章覆盖的**页码**算出来（`start`/`end` 就是
  //   页码区间，见 `importLocalBook`），生成**根相对**的资源地址
  //   （`/api/local-books/pdf-page?bookUrl=…&page=N`），一张图一个 URL
  //   ⇒ `paragraphs = [图url, …]`，与漫画通路**完全同形**，前端 `.rd-comic` 分支零改动。
  //   ⚠️ 渲染位置（与上游不同）：本仓**在前端渲染**（`pdfjs-dist` 画到 `<canvas>`），
  //   不引 `@napi-rs/canvas` 这类原生模块 —— 那会在 Electron 打包与 Web 自托管两条线上
  //   都带来额外分发问题。这里的 `pdf-page` 地址由服务端**转交原始 PDF 字节**，前端自己画。
  else if (ext === '.pdf') {
    const start = chapter.start ?? 0;
    const end = chapter.end ?? start;
    paragraphs = [];
    for (let p = start; p < end; p++) paragraphs.push(opts.pdfPageUrl ? opts.pdfPageUrl(p) : `pdf-page:${p}`);
  } else if (ext === '.mobi' || ext === '.azw3') {
    const r = readMobiContent(buf, chapter.url, nextUrlOf(chapter));
    if (r.hasImage) html = r.html;
    paragraphs = html ? htmlToParagraphs(html) : (r.text ? r.text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l.length > 0) : []);
  } else if (ext === '.txt') paragraphs = asTxt();
  else {
    // ★ `#217`：**不再试探**。详见函数头注释 —— `asTxt()` 对 zip 字节不抛错，
    //   试探的「成功」其实是把二进制当文本切，比报错坏得多。
    throw new Error(
      `无法判断本地书格式（缺少文件名后缀：${ext || '(空)'}）—— 记录里的文件名丢了，重新导入一次即可`,
    );
  }
  if (!paragraphs.length && !html) {
    // 铁律 3：不静默给空白 —— 说清楚是哪一种「空」
    const { href } = splitHref(chapter.url ?? '');
    throw new Error(`本章解析不出正文（${ext || '未知格式'}${href ? ` · ${href}` : ''}）—— 文件可能已被移动或损坏`);
  }
  return html ? { title: '', paragraphs, html } : { title: '', paragraphs };
}


/* ---- 转出子模块的公开符号（调用方只 import `local-book` 一处即可） ---- */
export { detectCharset, decodeBuffer, normaliseCharset, type BookCharset } from './encoding';
export {
  analyzeFileName,
  expandGroupRefs,
  parseTxt,
  pickTocRule,
  readTxtContent,
  wordCountFormat,
  type ParsedChapter,
  type ParsedTxt,
} from './txt';
export { parseSanitize, type SanitizeOp } from './sanitize';
export {
  epubChapterWordCounts,
  htmlToParagraphs,
  normaliseHref,
  parseEpub,
  readEpubAsset,
  readEpubChapter,
  readEpubContent,
  sanitizeEpubHtml,
  sliceBodyHtml,
  splitHref,
  type ParsedEpub,
  type ParsedEpubChapter,
} from './epub';
export { DEFAULT_ENABLED_TXT_TOC_RULES, TXT_TOC_RULES, type TxtTocRule } from './toc-rules';
export { parseUmd, readUmdContent, type ParsedUmd, type ParsedUmdChapter } from './umd';
// `#212` Step4：PDF（结构解析 — 页数 + 每 10 页一章）与 MOBI/AZW3（PDB 容器 + KF6/KF8）
export { parsePdf, pdfPageRange, PDF_PAGE_SIZE, type ParsedPdf, type ParsedPdfChapter } from './pdf';
export { parseMobi, readMobiContent, readMobiCover, type ParsedMobi, type ParsedMobiChapter } from './mobi';
// `#212` Step3：压缩包批量导入（zip 读取器也从此处对外，供 zip 容器/其他容器复用）
export {
  importLocalBookArchive,
  listArchiveBooks,
  type ArchiveImportOptions,
  type ArchiveImportResult,
  type ArchiveItemResult,
} from './archive';
export { readCentralDirectory, readEntryBy, type ZipArchive, type ZipEntry } from './zip';
// 主键算法（唯一实现在 contract）——从本地书入口再导出，调用方不必知道它住在 contract
export { localBookUrlOf, encodeItemKey, localBookItemKey } from '../contract/user-data';
