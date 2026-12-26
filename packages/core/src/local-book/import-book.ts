/**
 * 本地书导入管线（`#202` / `#212`：txt / epub / umd / pdf / mobi）—— **独立子模块**。
 *
 * 为什么从 `index.ts` 拆出来（R20 拆环）：`archive.ts` 要用 `importLocalBook`，而
 * `index.ts` 又要 re-export `archive.ts` ⇒ 两个文件互指，构成包内静态环。
 * 把「导入」这一半下沉到本模块后：`archive.ts` → `import-book.ts`，
 * `index.ts` → `import-book.ts` + `index.ts` → `archive.ts`，环消失。
 * 对外导出一个不少 —— `local-book/index.ts` 仍原样 re-export 这里的所有名字。
 */
import {
  BookType,
  LOCAL_TAG,
  localBookPayload,
  localBookUrlOf,
  emptyShelfBook,
  emptyShelfChapter,
  type ShelfBook,
  type ShelfChapter,
} from '../contract/user-data';
import type { BookCharset } from './encoding';
import { epubChapterWordCounts, parseEpub } from './epub';
import { parseMobi } from './mobi';
import { parsePdf, PDF_PAGE_SIZE } from './pdf';
import { analyzeFileName, parseTxt, wordCountFormat } from './txt';
import { parseUmd, readUmdContent } from './umd';

/**
 * 本仓支持的本地书后缀（`#212` Step4 起含 pdf / mobi / azw3）。
 *
 * ⚠️ 改动这里要**同步**三处（上游 `AppPattern.bookFileRegex` 是同样一份）：
 *  ① 服务端 `import` 端点的 `LOCAL_BOOK_RE`（决定文件落盘名）；
 *  ② 桌面端「双击打开」的文件关联登记（`apps/desktop/main.js`，见 `notes-desktop.md` §6）；
 *  ③ 前端导入对话框的 `accept`（`ShelfView.vue`）。
 * 少改一处就会「登记了却导不进 / 导得进却不登记」——那种 bug 排查起来很折磨。
 */
export const SUPPORTED_LOCAL_BOOK_EXT = ['.txt', '.epub', '.umd', '.pdf', '.mobi', '.azw3'];

/**
 * 本地书主键（`bookUrl`）。**唯一实现 = 契约层的 {@link localBookUrlOf}**（`#212` Step3 下沉）。
 *
 * ⚠️ 历史遗留：早期这里返回 `loc_book://<文件名>`，与前端算的
 * `encodeItemKey(itemKey('loc_book', {fileName}))` **不是同一个式子** ⇒ 走这条路（脚本/curl
 * 直导、压缩包批量导入）进来的书，前端会判成「不在书架」。现在改为调用契约函数，
 * 两条路统一。`fileNameFromLocalBookUrl()` 仍保留对老形态 `loc_book://` 的兼容。
 */
export function defaultLocalBookUrl(fileName: string): string {
  return localBookUrlOf(fileName);
}

export interface LocalBookImport {
  /** 待入库的书（未落库，调用方决定 upsert 与否） */
  book: ShelfBook;
  /** 待入库的目录（`index` 已按顺序编好） */
  chapters: ShelfChapter[];
  /**
   * 探测/声明的字符集。
   *
   * ⚠️ 比 `BookCharset` 多一个 `windows-1252`：MOBI 头里的 `encoding` 字段可以是
   *   1252（老 Kindle 书），它不是 txt 那套探测出来的编码，而是**格式自带**的声明。
   *   写成 `BookCharset` 会迫使这里把 1252 谎报成别的编码（解码已由 `mobi.ts` 做完，
   *   本字段只是落库标记）。
   */
  charset: BookCharset | 'windows-1252';
  /** 解析摘要（给界面显示「分了多少章 / 用的哪条目录规则」） */
  summary: {
    format: 'txt' | 'epub' | 'umd' | 'pdf' | 'mobi';
    chapterCount: number;
    wordCount: number;
    tocRuleName: string;
  };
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
 * `opts.epubWordCount` 控制是否给 epub 算每章字数（`#212` ④；默认 true，见下）。
 * 抛错的都是「这个文件确实解析不了」的情况，错误文案直接面向用户。
 */
export interface ImportLocalBookOptions {
  /**
   * 是否给 epub 统计每章字数（默认 `true`）。
   *
   * ⚠️ 这是**唯一一处会读全部 XHTML** 的路径（O(n²) 最坏），一本 300 章的书在导入时
   *  多花几百 ms。之所以选「默认开」：上游导入即全量算，且**书架/详情页的字数展示**
   *   依赖它；关掉的结果是「字数恒空」，用户看不出所以然。批量导入超大书库时可由调用方
   *   显式传 `false` 提速。
   */
  epubWordCount?: boolean;
  /**
   * txt 是否拆分超长章节（默认 `false`，上游是 `book.getSplitLongChapter()` 开关）。
   *
   * 上游默认值由 `AppConfig.splitLongChapter` 决定（**默认关**）；本仓跟随「默认关」，
   * 需要时（一章几百万字的排版）由调用方开启。开启后原超长章变卷名 + 若干 `(1)(2)…` 子章。
   */
  splitLongChapter?: boolean;
}

export function importLocalBook(
  buf: Uint8Array,
  fileName: string,
  charsetHint?: string | null,
  opts: ImportLocalBookOptions = {},
): LocalBookImport {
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
    const parsed = parseTxt(buf, charsetHint ?? null, opts.splitLongChapter === true);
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

  // ---- umd（`#212` ②a；零依赖自研，见 `umd.ts`） ----
  if (ext === '.umd') {
    const parsed = parseUmd(buf);
    base.charset = 'utf-16le'; // UMD 内部文本固定 UTF-16LE（走「拼接后的字节流」早已解码成字符，仅作标记）
    base.name = parsed.title || fromName.name || fileName;
    base.author = parsed.author || fromName.author;
    base.intro = parsed.bookType || null; // UMD 无简介字段，用「小说类型」兜底（上游亦然）
    base.totalChapterNum = parsed.chapters.length;
    base.latestChapterTitle = parsed.chapters.at(-1)?.title ?? null;
    base.durChapterTitle = parsed.chapters[0]?.title ?? null;
    base.canUpdate = false;
    // 封面：UMD 里可能就是 JPEG 字节。本仓**不落库**，只记「有没有」（`#212` ① 出图前先不展示）
    base.variable = JSON.stringify({ umdCover: parsed.cover ? true : false });

    let totalWords = 0;
    const chapters = parsed.chapters.map((ch, i) => {
      const row = emptyShelfChapter(bookUrl, i);
      row.title = ch.title || `第 ${i + 1} 节`;
      row.url = `u:${i}`; // 稳定标识；start/end 才是定位真相（与 txt 的 `t:` 一个套路）
      row.start = ch.start;
      row.end = ch.end;
      const text = readUmdContent(parsed.content, ch.start, ch.end);
      const wc = text.replace(/\s/g, '').length;
      totalWords += wc;
      row.wordCount = wordCountFormat(wc) || null;
      return row;
    });
    base.wordCount = wordCountFormat(totalWords) || null;
    return {
      book: base,
      chapters,
      charset: 'utf-16le',
      summary: { format: 'umd', chapterCount: chapters.length, wordCount: totalWords, tocRuleName: '' },
    };
  }

  // ---- pdf（`#212` Step4；服务端只做结构，渲染在前端） ----
  if (ext === '.pdf') {
    const parsed = parsePdf(buf);
    /**
     * ★ 类型位必须切成 `image | local`（不再叠 `text`）。
     *
     * 前端 `bookTypeToKind()` 按「主类型位」反推 `kind`，`image` 优先于 `text`
     * （见 `utils/user-map.ts`）⇒ 书架这条书会带 `kind: 'image'` ⇒ 阅读器走**漫画通路**
     * （`.rd-comic` 逐图渲染）。若沿用 txt 的 `text | local`，PDF 会被当成文本书、
     * 正文按纯文本切行 ⇒ 用户看到一坨乱码。
     */
    base.type = BookType.image | BookType.local;
    base.charset = 'utf-8'; // PDF 结构扫描走 latin1，但书本身的字符集标记无意义，占位即可
    base.name = parsed.title || fromName.name || fileName;
    base.author = parsed.author || fromName.author;
    base.intro = null;
    base.totalChapterNum = parsed.chapters.length;
    base.latestChapterTitle = parsed.chapters.at(-1)?.title ?? null;
    base.durChapterTitle = parsed.chapters[0]?.title ?? null;
    base.canUpdate = false;
    // 页数存进 `variable`（前端渲染器要它来算总页/进度；章节行里的 start/end 是单章区间）
    base.variable = JSON.stringify({ pdfPageCount: parsed.pageCount, pdfPageSize: PDF_PAGE_SIZE });

    const chapters = parsed.chapters.map((c, i) => {
      const row = emptyShelfChapter(bookUrl, i);
      row.title = c.title;
      row.url = `pdf_${i}`; // 上游同款 url
      // ★ `start`/`end` 复用为**页码区间**（0 基，含头不含尾）——与 txt 的字符偏移、
      //   epub 的 fragment 一样，都是「定位真相」。正文（渲染）由前端按这个区间做。
      row.start = c.start;
      row.end = c.end;
      row.wordCount = null; // PDF 是图，没有字数概念
      return row;
    });
    return {
      book: base,
      chapters,
      charset: 'utf-8',
      summary: { format: 'pdf', chapterCount: chapters.length, wordCount: 0, tocRuleName: `${parsed.pageCount} 页` },
    };
  }

  // ---- mobi / azw3（`#212` Step4；零依赖自研，见 `mobi.ts`） ----
  if (ext === '.mobi' || ext === '.azw3') {
    const parsed = parseMobi(buf);
    base.type = BookType.text | BookType.local; // 正文是 HTML 文本 ⇒ 与 epub 同类
    base.charset = parsed.charset; // 'utf-8' 或 'windows-1252'
    base.name = parsed.title || fromName.name || fileName;
    base.author = parsed.author || fromName.author;
    base.intro = parsed.description || null;
    base.totalChapterNum = parsed.chapters.length;
    base.latestChapterTitle = parsed.chapters.at(-1)?.title ?? null;
    base.durChapterTitle = parsed.chapters[0]?.title ?? null;
    base.canUpdate = false;
    // 正文用 `url` 定位（KF6 = `filepos:` / KF8 = `kindle:pos:`），和 epub 一样存 `nextUrl` 串
    base.variable = JSON.stringify({ mobiKind: parsed.kind });

    let totalWords = 0;
    const chapters = parsed.chapters.map((ch, i) => {
      const row = emptyShelfChapter(bookUrl, i);
      row.title = ch.title;
      row.url = `${i}:${ch.href}`; // 与上游一致：`<章号>:<href>`
      row.isVolume = ch.isVolume;
      const wc = ch.wordCount ?? 0;
      totalWords += wc;
      row.wordCount = wordCountFormat(wc) || null;
      const next = parsed.chapters[i + 1];
      // `skip:` 前缀 = 卷名与下一章同址（上游 KF6/KF8 用同样的手法避免重复取正文）
      if (next) row.variable = JSON.stringify({ nextUrl: next.isVolume && next.href === ch.href ? `skip:${i + 1}:${next.href}` : `${i + 1}:${next.href}` });
      return row;
    });
    base.wordCount = wordCountFormat(totalWords) || null;
    return {
      book: base,
      chapters,
      charset: parsed.charset,
      summary: { format: 'mobi', chapterCount: chapters.length, wordCount: totalWords, tocRuleName: parsed.kind },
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

  // `#212` ④：每章字数（上游 epub 也算；我们让调用方按需付这个代价，见 `epubChapterWordCounts`）
  const wantCounts = opts.epubWordCount !== false;
  const nextUrls = parsed.chapters.map((_, i) => parsed.chapters[i + 1]?.url ?? null);
  const counts = wantCounts
    ? epubChapterWordCounts(buf, parsed.chapters, nextUrls, parsed.spine)
    : parsed.chapters.map(() => 0);
  const totalWords = counts.reduce((a, n) => a + n, 0);
  base.wordCount = wordCountFormat(totalWords) || null;

  const chapters = parsed.chapters.map((c, i) => {
    const row = emptyShelfChapter(bookUrl, i);
    row.title = c.title;
    row.url = c.url;
    row.startFragmentId = c.startFragmentId;
    row.endFragmentId = c.endFragmentId;
    row.baseUrl = c.href;
    row.wordCount = wordCountFormat(counts[i] ?? 0) || null;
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
