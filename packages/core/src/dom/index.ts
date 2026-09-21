/**
 * DOM 层（架构红线 R1：一次解析只产出一棵 DOM 树）
 *
 * 四种选择器（CSS / XPath / JSON / JS）全部操作同一棵树。
 * 这里用 jsdom 作为唯一 DOM 后端；后续若换 linkedom / 浏览器，只需改这里。
 */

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
export const parseHtmlStats = { count: 0 };

export function parseHtml(html: string, baseUrl?: string): DomHandle {
  // 诊断钩子（YUEDU_TRACE_PARSE_HTML=1）：jsdom 每次 parse 会**常驻约 1MB**（见
  // tmp/probe-leak5.mts 实测：强 GC 后仍留存 959KB/次），因此**谁在热路径里反复 parse**
  // 是内存问题的第一现场。打开它即可打印调用栈（只在显式开启时执行）。
  if (process.env.YUEDU_TRACE_PARSE_HTML) {
    const stack = String(new Error().stack ?? '')
      .split('\n')
      .slice(2, 6)
      .map((l) => l.trim().replace(/^at /, ''))
      .join(' <- ');
    console.log(`[parseHtml] len=${String(html).length} head=${JSON.stringify(String(html).slice(0, 40))} :: ${stack}`);
  }
  parseHtmlStats.count++;
  const dom = new JSDOM(html, {
    url: baseUrl ?? 'about:blank',
    // 不执行任何脚本，避免副作用 / 注入
    pretendToBeVisual: false,
  });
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
