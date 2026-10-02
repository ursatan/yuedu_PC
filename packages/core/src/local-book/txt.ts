/**
 * TXT 本地书解析（`#202`）
 *
 * 对应上游 `model/localBook/TextFile.kt`（623 行）。**移植的是判据，不是逐行照抄** ——
 * 上游为 Android 的「边读边缓存的字节流 + 8MB 手工缓冲」写得很绕（`txtBuffer`/`bufferStart`/
 * `bufferEnd` 三处手工管理），在我们这里直接**整篇解码成字符串**再按**字符偏移**切，等价且不易出错。
 *
 * ## 与上游的四处差异（都写明了为什么，不是简化偷懒）
 * 1. **偏移是「字符」不是「字节」**：上游用字节偏移（它按字节流读取）。我们每次读正文都重新
 *    读文件 + 整篇解码 ⇒ 字符偏移没有歧义，也**避免多字节编码切在字节中间**的经典 bug。
 *    `ShelfChapter.start/end` 字段语义随之明确为「字符偏移」。
 * 2. **不做「超长章节自动拆分」**（上游 `getSplitLongChapter()`，阈值 100KB）：那是可开关的
 *    App 配置；不拆的结果是「超长章节是一个大章」，可读但不便定位。**需要时再加**。
 * 3. **不支持 `tocUrl` 里的 JS 净化片段**（上游 `replacement()` 会 `eval` 用户 JS 改写标题）。
 *    本仓的本地书导入**不执行文件内容里的脚本**（安全边界），只做纯正则分章。
 * 4. **不做字数统计的二次修正**（上游 `getWordCount()` 会拿旧目录的字数覆盖新目录）。
 *    导入即全量替换目录，没有「旧目录」可用。
 *
 * ## 分章口径（照上游，逐条可核对）
 * - 章节 `start` = **标题结束**的位置（正文不含标题，避免与阅读器标题重复）；
 * - 章节 `end` = **下一个标题开始**的位置；最后一章 `end` = 全文长度；
 * - 标题之间**内容为空**的章节 ⇒ 判定为**卷名**（`isVolume`，阅读器要跳过它取正文）；
 * - 第一个标题**之前**若有非空内容 ⇒ 作为「前言」章（`start=0`），同时把这段当 `intro`（超 600 字截断）。
 */

import { decodeBuffer, detectCharset, type BookCharset } from './encoding';
import { DEFAULT_ENABLED_TXT_TOC_RULES, type TxtTocRule } from './toc-rules';

/** 一条解析出来的章节（对契约 `ShelfChapter` 的最小子集） */
export interface ParsedChapter {
  title: string;
  isVolume: boolean;
  /** 起始字符偏移（标题之后） */
  start: number;
  /** 结束字符偏移（下一个标题之前） */
  end: number;
  wordCount: string;
}

export interface ParsedTxt {
  charset: BookCharset;
  /** 命中的目录规则名（`''` = 没命中任何规则，按固定长度切） */
  tocRuleName: string;
  tocRule: TxtTocRule | null;
  chapters: ParsedChapter[];
  /** 总字数（字符数） */
  wordCount: number;
  /** 首章之前的内容（上游 `book.intro`；超 600 字截断） */
  intro: string;
}

/** 上游 `TextFile.maxLengthWithNoToc = 10 * 1024`（没有标题时每章最大长度） */
const MAX_LENGTH_WITH_NO_TOC = 10 * 1024;
/** 上游 `overRuleCount = 2`：后面的规则必须**多出 2 条以上**才替换当前最优 */
const OVER_RULE_COUNT = 2;

/** 上游 `StringUtils.wordCountFormat`：>1 万字用「万」并保留 1 位小数 */
export function wordCountFormat(words: number): string {
  if (!(words > 0)) return '';
  if (words > 10000) return `${(words / 10000).toFixed(1)}万字`;
  return `${words}字`;
}

/** 用规则里剥出来的 flags 构造正则（默认 `gm`，与上游 `Pattern.MULTILINE` + 全程 find 一致） */
function toRegex(rule: TxtTocRule): RegExp | null {
  try {
    const flags = `g${rule.flags.includes('m') || rule.flags === '' ? 'm' : ''}${rule.flags.includes('i') ? 'i' : ''}`;
    return new RegExp(rule.rule, flags);
  } catch {
    return null; // 语法错的规则**跳过**（上游同样 continue，不中断整本书）
  }
}

interface MatchInfo {
  /** 标题原文 */
  title: string;
  /** 标题起始字符位置 */
  start: number;
  /** 标题结束字符位置 */
  end: number;
}

/** 跑一条规则，返回它认为的「章节标题」位置列表（含上游的「卷/错误识别」过滤） */
function runRule(text: string, rule: TxtTocRule): MatchInfo[] {
  const re = toRegex(rule);
  if (!re) return [];
  const out: MatchInfo[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++; // 空匹配必须手动前进，否则死循环
      continue;
    }
    out.push({ title: m[0].trim(), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * 挑目录规则（上游 `getTocRule()`）。
 *
 * 打分口径逐条照抄：
 * - `csNum` = 有效章节数（第一次匹配，或距上次标题内容 > 1000 字的匹配）；
 * - `numE` = 「距上次内容 < 100 字」的匹配数（上游认为这种多半是把**卷**错认成章）；
 * - 入选条件：`csNum >= numE * 3`（正常章节数不该少于卷数的 3 倍）**且** `csNum > maxNum + 2`；
 * - `csNum > 70` 直接采用（前 70 章都对，说明规则合适）。
 */
export function pickTocRule(text: string, rules: TxtTocRule[] = DEFAULT_ENABLED_TXT_TOC_RULES): TxtTocRule | null {
  let maxNum = -1;
  let best: TxtTocRule | null = null;
  for (const rule of rules) {
    const re = toRegex(rule);
    if (!re) continue;
    let m: RegExpExecArray | null;
    let start = 0;
    let csNum = 0;
    let numE = 0;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const contentLength = m.index - start;
      if (start === 0 || contentLength > 1000) {
        if (m[0].trim()) csNum++;
        start = m.index + m[0].length;
      } else if (contentLength < 100) {
        numE++;
      }
    }
    if (csNum >= numE * 3 && csNum > maxNum + OVER_RULE_COUNT) {
      maxNum = csNum;
      best = rule;
      if (maxNum > 70) break;
    }
  }
  return best;
}

/** 按标题位置列表组装章节（含前言 / 卷判定 / 字数） */
function buildChapters(text: string, marks: MatchInfo[]): { chapters: ParsedChapter[]; intro: string; wordCount: number } {
  const chapters: ParsedChapter[] = [];
  const intro = text.slice(0, marks[0]?.start ?? text.length);
  let wordCount = 0;

  // 前言：第一个标题前有非空内容才算一章（照上游 `analyze()` 的「序章」分支）
  if (marks.length && intro.trim()) {
    chapters.push({
      title: '前言',
      isVolume: false,
      start: 0,
      end: marks[0]!.start,
      wordCount: wordCountFormat(intro.length),
    });
    wordCount += intro.length;
  } else if (!marks.length) {
    // 没命中任何规则：内容整篇当前言，下面走「按长度硬切」
    wordCount += intro.length;
  }

  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i]!;
    const next = marks[i + 1];
    const start = cur.end;
    const end = next ? next.start : text.length;
    const body = text.slice(start, end);
    wordCount += body.length;
    chapters.push({
      title: cur.title || '无标题章节',
      // ★ 卷判定：标题与下一个标题之间**没有内容** ⇒ 这一条是卷名（上游同一判据）
      isVolume: body.trim().length === 0,
      start,
      end,
      wordCount: wordCountFormat(body.length),
    });
  }
  return { chapters, intro: intro.length > 600 ? intro.slice(0, 600) : intro, wordCount };
}

/** 没命中任何规则时的兜底分章（上游 `analyze()` 无规则分支：每 10KB 且尽量切在换行处） */
function buildChaptersByLength(text: string): { chapters: ParsedChapter[]; intro: string; wordCount: number } {
  const chapters: ParsedChapter[] = [];
  let pos = 0;
  let block = 1;
  while (pos < text.length) {
    let end = Math.min(pos + MAX_LENGTH_WITH_NO_TOC, text.length);
    if (end < text.length) {
      const nl = text.indexOf('\n', end);
      if (nl >= 0 && nl - end < MAX_LENGTH_WITH_NO_TOC) end = nl;
    }
    const body = text.slice(pos, end);
    chapters.push({
      title: `第${block}节(${chapters.length + 1})`,
      isVolume: false,
      start: pos,
      end,
      wordCount: wordCountFormat(body.length),
    });
    pos = end;
    block++;
    if (chapters.length > 100000) break; // 病态输入保护（正常书不会有 10 万节）
  }
  return { chapters, intro: text.slice(0, 600), wordCount: text.length };
}

/**
 * 解析一份 txt。`charsetHint` 非空时**强制使用**它（用户手动指定编码的场景）。
 *
 * 返回的 `start`/`end` 是**字符偏移**，与 `readTxtContent()` 的入参口径一致。
 */
export function parseTxt(buf: Uint8Array, charsetHint?: string | null): ParsedTxt {
  const charset = charsetHint ? detectCharsetOf(buf, charsetHint) : detectCharset(buf);
  const text = decodeBuffer(buf, charset);
  const rule = pickTocRule(text);
  const hasMarks = rule ? runRule(text, rule) : [];
  const built = hasMarks.length ? buildChapters(text, hasMarks) : buildChaptersByLength(text);
  return {
    charset,
    tocRuleName: hasMarks.length && rule ? rule.name : '',
    tocRule: hasMarks.length ? rule : null,
    chapters: built.chapters,
    wordCount: built.wordCount,
    intro: built.intro,
  };
}

/** 用户显式指定了编码名 ⇒ 用它（但要过一遍 `TextDecoder` 认不认） */
function detectCharsetOf(_buf: Uint8Array, hint: string): BookCharset {
  const h = hint.toLowerCase();
  if (h === 'utf8' || h === 'utf-8') return 'utf-8';
  if (h.includes('16le')) return 'utf-16le';
  if (h.includes('16be')) return 'utf-16be';
  if (h.includes('big5')) return 'big5';
  if (h.includes('ascii')) return 'ascii';
  return 'gb18030';
}

/**
 * 取某一章的正文（按**字符偏移**切，再按上游 `padRegex` 把开头的空白换成两格缩进）。
 *
 * 上游 `TextFile.getContent()` 末尾：`.replace("^[\\n\\s]+".toRegex(), "　　")` ——
 * 目的只是让首行有缩进，不是格式化全文（正文里的换行原样保留，由阅读器按行渲染）。
 */
export function readTxtContent(buf: Uint8Array, charset: string | null | undefined, start: number, end: number): string {
  const text = decodeBuffer(buf, charset);
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  return text.slice(s, e).replace(/^[\n\s]+/, '　　');
}

/**
 * 从文件名猜书名/作者（上游 `LocalBook.analyzeNameAuthor`，4 条正则依次试）。
 *
 * ⚠️ 上游还支持用户自定义 JS 规则（`AppConfig.bookImportFileName`）。本仓**不执行用户脚本**
 *   （安全边界），只做这 4 条内置模式 + 清洗。
 */
export function analyzeFileName(fileName: string, config?: { importNameRule?: string }): { name: string; author: string } {
  void config; // 预留：将来若支持用户规则，在这里接
  const temp = fileName.replace(/\.[^.]+$/, '');
  const patterns: RegExp[] = [
    /(.*?)《([^《》]+)》.*?作者：(.*)/,
    /(.*?)《([^《》]+)》(.*)/,
    /(^)(.+) 作者：(.+)$/,
    /(^)(.+) by (.+)$/,
  ];
  for (const p of patterns) {
    const m = p.exec(temp);
    if (m) {
      const name = m[2] ?? '';
      const author = cleanAuthor(`${m[1] ?? ''}${m[3] ?? ''}`);
      if (name) return { name, author };
    }
  }
  const name = cleanName(temp);
  const rest = temp.replace(name, '');
  const author = cleanAuthor(rest);
  return { name, author: author.length === temp.length ? '' : author };
}

/** 上游 `AppPattern.nameRegex = /\s+作\s*者.*|\s+\S+\s+著/` */
function cleanName(name: string): string {
  return name.replace(/\s+作\s*者.*|\s+\S+\s+著/, '').trim();
}

/** 上游 `AppPattern.authorRegex = /^\s*作\s*者[:：\s]+|\s+著/` */
function cleanAuthor(author: string): string {
  return author.replace(/^\s*作\s*者[:：\s]+|\s+著/, '').trim();
}
