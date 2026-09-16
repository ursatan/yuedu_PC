/**
 * XPath 选择器后端（对齐 Legado AnalyzeByXPath.kt）
 *
 * 使用 jsdom 的 document.evaluate（XPath 1.0）。
 * 组合符 && || %% 在 splitRule 后逐段处理（§5.4）。
 */

import { splitCombinator } from './rule-analyzer';
import type { AnalyzeEnv } from './types';

function nodeToString(node: Node): string {
  if (node.nodeType === 2 /* ATTRIBUTE */) return (node as Attr).value;
  if (node.nodeType === 3 /* TEXT */) return (node.textContent ?? '').trim();
  if (node.nodeType === 1 /* ELEMENT */) return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
  return (node.textContent ?? '').trim();
}

function evalSnapshot(rule: string, root: Node): Node[] {
  const doc = root.ownerDocument ?? (root as Document);
  const result = doc.evaluate(
    rule,
    root,
    null,
    // ORDERED_NODE_SNAPSHOT_TYPE
    7,
    null,
  );
  const out: Node[] = [];
  for (let i = 0; i < result.snapshotLength; i++) {
    const n = result.snapshotItem(i);
    if (n) out.push(n);
  }
  return out;
}

function combineStrings(lists: string[][], type: string): string[] {
  if (type === '%%' && lists.length) {
    const out: string[] = [];
    const max = Math.max(...lists.map((l) => l.length));
    for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i] as string);
    return out;
  }
  return lists.flat();
}

export function xpathGetElements(rule: string, roots: Element[], _env: AnalyzeEnv): Element[] {
  const { parts, type } = splitCombinator(rule);
  const lists: Element[][] = [];
  for (const part of parts) {
    if (!part) continue;
    const els = roots.flatMap((r) =>
      evalSnapshot(part, r).filter((n) => n.nodeType === 1) as Element[],
    );
    if (els.length) {
      lists.push(els);
      if (type === '||') break;
    }
  }
  if (type === '%%' && lists.length) {
    const out: Element[] = [];
    const max = Math.max(...lists.map((l) => l.length));
    for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i] as Element);
    return out;
  }
  return lists.flat();
}

export function xpathGetStringList(rule: string, roots: Element[], _env: AnalyzeEnv): string[] {
  const { parts, type } = splitCombinator(rule);
  const results: string[][] = [];
  for (const part of parts) {
    if (!part) continue;
    const strs = roots.flatMap((r) => evalSnapshot(part, r).map(nodeToString).filter(Boolean));
    if (strs.length) {
      results.push(strs);
      if (type === '||') break;
    }
  }
  return combineStrings(results, type);
}

export function xpathGetString(rule: string, roots: Element[], env: AnalyzeEnv, isUrl = false): string {
  const list = xpathGetStringList(rule, roots, env);
  if (list.length === 0) return '';
  if (isUrl) {
    const first = list.find((s) => s.trim() !== '');
    return env.toAbsolute ? env.toAbsolute(first ?? '') : first ?? '';
  }
  return list.length === 1 ? list[0] as string : list.join('\n');
}
