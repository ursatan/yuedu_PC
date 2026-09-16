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

export function parseHtml(html: string, baseUrl?: string): DomHandle {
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
