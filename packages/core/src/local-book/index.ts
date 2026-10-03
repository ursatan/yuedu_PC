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

import {
  BookType,
  LOCAL_TAG,
  localBookPayload,
  emptyShelfBook,
  emptyShelfChapter,
  type ShelfBook,
  type ShelfChapter,
} from '../contract/user-data';
import { detectCharset, type BookCharset } from './encoding';
import { parseEpub, readEpubContent, splitHref } from './epub';
import { analyzeFileName, parseTxt, readTxtContent, wordCountFormat } from './txt';

/** 本地书的 `bookUrl` 前缀（`bookUrl` 是主键，用前缀把本地书和网络书彻底隔开） */
export const LOCAL_BOOK_URL_PREFIX = 'loc_book://';

/** 本仓支持的本地书后缀（上游 `AppPattern.bookFileRegex` 还含 umd/pdf/mobi/azw3/azw，见 `#212`） */
export const SUPPORTED_LOCAL_BOOK_EXT = ['.txt', '.epub'];

/** 本地书默认的 `bookUrl`（前端不传 `bookUrl` 时用；正常路径由前端传它自己算好的） */
export function defaultLocalBookUrl(fileName: string): string {
  return LOCAL_BOOK_URL_PREFIX + fileName;
}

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

export interface LocalBookImport {
  /** 待入库的书（未落库，调用方决定 upsert 与否） */
  book: ShelfBook;
  /** 待入库的目录（`index` 已按顺序编好） */
  chapters: ShelfChapter[];
  charset: BookCharset;
  /** 解析摘要（给界面显示「分了多少章 / 用的哪条目录规则」） */
  summary: { format: 'txt' | 'epub'; chapterCount: number; wordCount: number; tocRuleName: string };
}

/** 取小写后缀（含点） */
export function extOf(fileName: string): string {
  const m = /\.[^.\\/]+$/.exec(fileName);
  return m ? m[0].toLowerCase() : '';
}

/** 该文件名是不是本仓支持的本地书 */
export function isSupportedLocalBook(fileName: string): boolean {
  return SUPPORTED_LOCAL_BOOK_EXT.includes(extOf(fileName));
}

/**
 * 解析一个本地书文件，产出**待入库**的书 + 目录。
 *
 * `charsetHint` 仅对 txt 有意义（epub 规范固定 UTF-8）。
 * 抛错的都是「这个文件确实解析不了」的情况，错误文案直接面向用户。
 */
export function importLocalBook(buf: Uint8Array, fileName: string, charsetHint?: string | null): LocalBookImport {
  const ext = extOf(fileName);
  if (!SUPPORTED_LOCAL_BOOK_EXT.includes(ext)) {
    throw new Error(`暂不支持的文件类型 ${ext || '(无后缀)'}（当前支持 ${SUPPORTED_LOCAL_BOOK_EXT.join(' / ')}）`);
  }
  if (buf.length === 0) throw new Error('文件是空的');

  const bookUrl = defaultLocalBookUrl(fileName);
  const fromName = analyzeFileName(fileName);
  const now = Date.now();
  const base = emptyShelfBook(now);
  base.bookUrl = bookUrl;
  base.origin = LOCAL_TAG;
  base.payload = JSON.stringify(localBookPayload(fileName));
  base.originName = fileName;
  base.type = BookType.text | BookType.local;
  base.latestChapterTime = now;
  base.lastCheckTime = now;

  if (ext === '.txt') {
    const parsed = parseTxt(buf, charsetHint ?? null);
    base.charset = parsed.charset;
    base.name = fromName.name || fileName;
    base.author = fromName.author;
    base.intro = parsed.intro || null;
    base.wordCount = wordCountFormat(parsed.wordCount) || null;
    base.totalChapterNum = parsed.chapters.length;
    base.latestChapterTitle = parsed.chapters.at(-1)?.title ?? null;
    base.durChapterTitle = parsed.chapters[0]?.title ?? null;
    // 目录规则存在 `tocUrl`（沿用上游的字段用途：本地书的 tocUrl 存「分章规则」）
    base.tocUrl = parsed.tocRule ? parsed.tocRule.rule : '';
    base.canUpdate = false; // 本地书没有「更新」概念（上游同样不动本地书的更新）

    const chapters = parsed.chapters.map((c, i) => {
      const row = emptyShelfChapter(bookUrl, i);
      row.title = c.title;
      row.isVolume = c.isVolume;
      row.url = `t:${i}`; // 主键之一；偏移才是定位真相，url 只是稳定标识
      row.start = c.start;
      row.end = c.end;
      row.wordCount = c.wordCount || null;
      return row;
    });
    return {
      book: base,
      chapters,
      charset: parsed.charset,
      summary: { format: 'txt', chapterCount: chapters.length, wordCount: parsed.wordCount, tocRuleName: parsed.tocRuleName },
    };
  }

  // ---- epub ----
  const parsed = parseEpub(buf);
  base.charset = 'utf-8';
  base.name = parsed.title || fromName.name || fileName;
  base.author = parsed.author || fromName.author;
  base.intro = parsed.intro || null;
  base.totalChapterNum = parsed.chapters.length;
  base.latestChapterTitle = parsed.chapters.at(-1)?.title ?? null;
  base.durChapterTitle = parsed.chapters[0]?.title ?? null;
  base.canUpdate = false;
  // spine 顺序必须存起来 —— 取正文时要知道「下一章的文件」在哪（`ShelfBook.variable` 就是干这个的）
  base.variable = JSON.stringify({ epubSpine: parsed.spine });

  const totalWords = parsed.chapters.length ? 0 : 0; // epub 不做字数统计（要读全部 XHTML，代价大于收益）
  const chapters = parsed.chapters.map((c, i) => {
    const row = emptyShelfChapter(bookUrl, i);
    row.title = c.title;
    row.url = c.url;
    row.startFragmentId = c.startFragmentId;
    row.endFragmentId = c.endFragmentId;
    row.baseUrl = c.href;
    // 下一章地址（上游同样把 `nextUrl` 放在章节变量里）
    const next = parsed.chapters[i + 1];
    if (next) row.variable = JSON.stringify({ nextUrl: next.url });
    return row;
  });

  return {
    book: base,
    chapters,
    charset: 'utf-8',
    summary: { format: 'epub', chapterCount: chapters.length, wordCount: totalWords, tocRuleName: '' },
  };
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
 * 就是原文件名）；对不上后缀时按「先 txt 后 epub」试，仍失败则明确报错。
 */
export function readLocalBookContent(
  buf: Uint8Array,
  book: Pick<ShelfBook, 'originName' | 'charset' | 'variable'>,
  chapter: Pick<ShelfChapter, 'url' | 'start' | 'end' | 'variable'>,
): { title: string; paragraphs: string[] } {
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

  let paragraphs: string[];
  if (ext === '.epub') paragraphs = asEpub();
  else if (ext === '.txt') paragraphs = asTxt();
  else {
    try {
      paragraphs = asTxt();
    } catch {
      paragraphs = asEpub();
    }
  }
  if (!paragraphs.length) {
    // 铁律 3：不静默给空白 —— 说清楚是哪一种「空」
    const { href } = splitHref(chapter.url ?? '');
    throw new Error(`本章解析不出正文（${ext || '未知格式'}${href ? ` · ${href}` : ''}）—— 文件可能已被移动或损坏`);
  }
  return { title: '', paragraphs };
}

/* ---- 转出子模块的公开符号（调用方只 import `local-book` 一处即可） ---- */
export { detectCharset, decodeBuffer, normaliseCharset, type BookCharset } from './encoding';
export {
  analyzeFileName,
  parseTxt,
  pickTocRule,
  readTxtContent,
  wordCountFormat,
  type ParsedChapter,
  type ParsedTxt,
} from './txt';
export {
  htmlToParagraphs,
  normaliseHref,
  parseEpub,
  readEpubContent,
  sliceBodyHtml,
  splitHref,
  type ParsedEpub,
  type ParsedEpubChapter,
} from './epub';
export { DEFAULT_ENABLED_TXT_TOC_RULES, TXT_TOC_RULES, type TxtTocRule } from './toc-rules';
