/**
 * DOM 层（架构红线 R1：一次解析只产出一棵 DOM 树）
 *
 * 四种选择器（CSS / XPath / JSON / JS）全部操作同一棵树。
 * 这里用 jsdom 作为唯一 DOM 后端；后续若换 linkedom / 浏览器，只需改这里。
 */

import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';

export interface DomHandle {
  /** 文档对象（XPath 求值用） */
  document: Document;
  /** 根元素（CSS 选择器入口） */
  root: Element;
  /** 释放资源（jsdom 在 Node 下无需显式释放，预留接口） */
  dispose?(): void;
}

/**
 * `parseHtml` 调用计数（诊断 + 回归测试用）。
 *
 * 为什么要它：jsdom 每次 parse **常驻约 1MB**（`tmp/probe-leak5.mts` 实测 959KB/次，强 GC 后仍在），
 * 所以「热路径里有没有多余的 parse」必须可断言 —— 缺陷类 R（字符串桥接提前解析）就是靠它锁住的：
 * 只用字符串方法的脚本**必须 0 次**解析，真调 jsoup 方法时才允许解析（且只解析一次）。
 */
export const parseHtmlStats = {
  count: 0,
  /**
   * 累计解析耗时（ms）。与 `process.cpuUsage()` 对照即可算出
   * 「DOM 解析占了多少 CPU」—— `#93`（fragment 快路）就是靠它决定做不做的。
   * 单次 `performance.now()` 相比一次 12ms 级的 parse 完全可忽略。
   */
  totalMs: 0,
  /**
   * 输入长度分桶。`JSDOM.fragment()` **语义上与 `new JSDOM()` 不等价**
   * （无 `documentElement`、Fragment 不在 document 上 ⇒ 文档级 XPath 失效），
   * 所以「有多少比例的 parse 是**短串包装**（只取文本/属性、不需要文档级能力）」
   * 才是它能覆盖的上限。见 `tmp/probe-93-fragment.mts`。
   */
  buckets: { tiny: 0, small: 0, medium: 0, large: 0 },
  /** 与 `buckets` 同键的累计耗时（ms）——「时间花在哪种规模的页面上」比总数更有用 */
  bucketMs: { tiny: 0, small: 0, medium: 0, large: 0 },
  /** 单次最长耗时（ms）与对应输入长度：定位「一个巨型页面拖垮整轮」 */
  maxMs: 0,
  maxLen: 0,
};

/** 输入长度 → 桶名（阈值按实测分布定：短串包装 / 常规页面 / 超大页面） */
function bucketOf(len: number): keyof typeof parseHtmlStats.buckets {
  if (len <= 1_000) return 'tiny';
  if (len <= 65_536) return 'small';
  if (len <= 1_048_576) return 'medium';
  return 'large';
}

/**
 * ★ `#188`：`<a/>` 形态的**自闭合差值** —— jsdom（HTML5 规范）vs jsoup（上游解析器）。
 *
 * 症状：⚡📂33文学正文恒 1 段（App 端正常）—— 站点正文页里有个写坏的 `<a/>`
 * （`<a href=...>303文学<a/>www.…(第1/2页)<br/>正文…`）。HTML5 规范**忽略**非 void 元素
 * 的自闭合斜杠 ⇒ `<a/>` 开一个新 `<a>`，**后面全部正文被吞进 `<a>` 元素** ⇒
 * 容器的「直接子文本节点」只剩提示行（`@textNodes` = 直接子 TextNode，见上游
 * `AnalyzeByJSoup.kt:239-251`）⇒ 正文空。jsoup 则**尊重** `/>` ⇒ `<a/>` 是空元素，
 * 正文留在容器里 ⇒ App 正常。
 *
 * 修法：parse 前把「非 void 元素的自闭合写法」展开成显式空元素（`<a/>` → `<a></a>`），
 * 让 jsdom 的解析结果与 jsoup 一致。三条护栏：
 *  ① `<script>`/`<style>`/`<textarea>` 原文与 HTML 注释**整块跳过**（JS 里 `/>` 是除法/正则）；
 *  ② **void 元素**（`<br/>`/`<img/>`/`<input/>`…）**不动** —— 展开成 `<br></br>` 会让
 *     HTML5 的 `</br>` 处理规则**多插一个 `<br>`**（换行翻倍）；
 *  ③ 快速路径：不含 `/>` 的输入零开销。
 */
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);
/** 原样保留的块：脚本/样式/文本域（内容是代码，不是标记）与 HTML 注释 */
const PASSTHROUGH_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>|<!--[\s\S]*?-->/gi;
/** 自闭合开标签：`<tag attrs.../>`（属性里允许带引号串，引号内可以有 `>` 吗——不能，HTML5 同样不允许） */
const SELF_CLOSING_RE = /<([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)\s*\/>/g;

function expandSelfClosing(html: string): string {
  if (!html.includes('/>')) return html;
  let out = '';
  let last = 0;
  for (const m of html.matchAll(PASSTHROUGH_RE)) {
    out += expandSelfClosingIn(html.slice(last, m.index)) + m[0];
    last = (m.index ?? 0) + m[0].length;
  }
  out += expandSelfClosingIn(html.slice(last));
  return out;
}

function expandSelfClosingIn(html: string): string {
  return html.replace(SELF_CLOSING_RE, (whole, tag: string, attrs: string) => {
    const name = tag.toLowerCase();
    if (VOID_TAGS.has(name)) return whole; // void：保持原样（护栏 ②）
    return `<${tag}${attrs}></${tag}>`;
  });
}

export function parseHtml(html: string, baseUrl?: string): DomHandle {
  // `#188`：jsdom 按解析器语义归一（见上方 normalizeSelfClosing 的注释），单一出口 ⇒ 所有源受益
  const normalized = expandSelfClosing(html);
  // 诊断钩子（YUEDU_TRACE_PARSE_HTML=1）：jsdom 每次 parse 会**常驻约 1MB**（见
  // tmp/probe-leak5.mts 实测：强 GC 后仍留存 959KB/次），因此**谁在热路径里反复 parse**
  // 是内存问题的第一现场。打开它即可打印调用栈（只在显式开启时执行）。
  if (process.env.YUEDU_TRACE_PARSE_HTML) {
    const s = String(html);
    const stack = String(new Error().stack ?? '')
      .split('\n')
      .slice(2, 11)
      .map((l) => l.trim().replace(/^at /, ''))
      .join(' <- ');
    // `dig`（前 12 位 sha1）用来**判定「同一份内容被重复解析」**：
    // 只看 `len + 前 40 字符` 会把「同 class 的不同元素」误判成重复（实测踩过）。
    const dig = createHash('sha1').update(s).digest('hex').slice(0, 12);
    console.log(`[parseHtml] len=${s.length} dig=${dig} head=${JSON.stringify(s.slice(0, 40))} :: ${stack}`);
  }
  parseHtmlStats.count++;
  const t0 = performance.now();
  const dom = new JSDOM(normalized, {
    url: baseUrl ?? 'about:blank',
    // 不执行任何脚本，避免副作用 / 注入
    pretendToBeVisual: false,
  });
  parseHtmlStats.totalMs += performance.now() - t0;
  const bucket = bucketOf(String(html).length);
  parseHtmlStats.buckets[bucket]++;
  const took = performance.now() - t0;
  parseHtmlStats.bucketMs[bucket] += took;
  if (took > parseHtmlStats.maxMs) {
    parseHtmlStats.maxMs = took;
    parseHtmlStats.maxLen = String(html).length;
  }
  const doc = dom.window.document;
  return { document: doc, root: doc.documentElement as Element };
}

/**
 * XML 解析（部分 RSS / 接口为 XML）。jsdom 的 XML 支持有限，
 * 仅用于标签/属性/文本读取场景；XPath 1.0 足够覆盖。
 */
export function parseXml(xml: string): DomHandle {
  const dom = new JSDOM(xml, { contentType: 'text/xml' });
  const doc = dom.window.document;
  return { document: doc, root: doc.documentElement as Element };
}
