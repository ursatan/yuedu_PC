/**
 * XPath 选择器后端（对齐 Legado AnalyzeByXPath.kt）
 *
 * 使用 jsdom 的 document.evaluate（XPath 1.0）。
 * 组合符 && || %% 在 splitRule 后逐段处理（§5.4）。
 */

import { splitCombinator } from './rule-analyzer';
import { getResultLast } from './css';
import type { AnalyzeEnv } from './types';

function nodeToString(node: Node): string {
  if (node.nodeType === 2 /* ATTRIBUTE */) return (node as Attr).value;
  if (node.nodeType === 3 /* TEXT */) return (node.textContent ?? '').trim();
  if (node.nodeType === 1 /* ELEMENT */) return (node.textContent ?? '').replace(/\s+/g, ' ').trim();
  return (node.textContent ?? '').trim();
}

/**
 * `#640` **前导 `//` 相对化**（`//x` → `.//x`）。
 *
 * ## 上游语义（`#640` 用户实测「八叉书库列表标题全串在一起」）
 * 上游 `AnalyzeByXPath.getResult` 是 `jxNode.sel(xPath)` —— JsoupXpath 的 `JXNode.sel`
 * 把路径**从该节点出发**求值，所以条目子规则里写 `//div[@class='caption']/a/@title`
 * 取的是**该条目内部**的 caption（Legado 语料里这就是主流写法：482 源里大量条目规则
 * 以 `//` 开头）。
 *
 * ## 我们此前的问题
 * `document.evaluate(rule, root, …)` 按 DOM XPath 1.0 规范：**前导 `//` 是绝对路径**
 * （从文档根开始），context node 不参与。于是「20 个条目的标题规则」每条都拿到
 * 全部 20 个标题并 `join('\n')` ⇒ 列表每一项的标题都是「整页所有标题拼起来」。
 *
 * ## 为什么可以无条件加 `.`
 * 首层规则（bookList 之类）的 root 是**文档/根元素**，而 `.//x` 与 `//x` 在文档节点上
 * **结果完全相同**（都是自下而上全部后代）⇒ 加上 `.` 对首层零影响，只修子规则。
 * 相对路径（`.` / `./` / `(` 开头）与绝对路径（`/html`）不动。
 */
function relativeXPath(rule: string): string {
  const t = rule.trim();
  return t.startsWith('//') ? `.${t}` : t;
}

function evalSnapshot(rule: string, root: Node): Node[] {
  const doc = root.ownerDocument ?? (root as Document);
  const result = doc.evaluate(
    relativeXPath(rule),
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
    /**
     * `#686` 取元素路径**忽略** jsoup 风格尾缀（`//li@text` 这类误写）：
     * 剥掉尾缀照常返回元素，总比整条规则抛「XPath 语法错」让上层判失败好。
     * 真正的取值请走 `getString` / `getStringList`（`xpathGetStringList` 会按尾缀取值）。
     */
    const t = splitXpathTail(part);
    const xp = t ? t.xp : part;
    const els = roots.flatMap((r) =>
      evalSnapshot(xp, r).filter((n) => n.nodeType === 1) as Element[],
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

/**
 * `#686` **XPath + jsoup 风格尾缀**（`//a@text`、`//div[…]@html`）。
 *
 * XPath 1.0 里 `@` 只有「属性轴」一种含义，**必须**写成 `/@href`；写成 `@text` 会被当成
 * 「名为 text 的属性」而语法错（jsdom 报 `Unparsed tokens: @ text`）。
 * 但书源作者常把 jsoup 的尾缀习惯带到 XPath 上 —— 语料实测确有这种写法
 * （`🔞腐小说` 的正文规则 `//a[text()="下一页"]/../../../preceding-sibling::div[1]@html`）。
 *
 * 上游（`AnalyzeByXPath` → JsoupXpath `sel()`）遇到它同样报错 ⇒ 该源在 App 里也是空正文，
 * 属**超集**：我们额外支持，且只在规则**确实以 `@名字` 结尾、且 `@` 前不是 `/`** 时才切
 * （`//a/@href` 是合法 XPath 属性轴，绝不能动）。
 */
function splitXpathTail(part: string): { xp: string; tail: string } | null {
  const m = /([^/])@([A-Za-z_][\w-]*)$/.exec(part.trim());
  if (!m) return null;
  const xp = part.trim().slice(0, part.trim().length - (m[2] as string).length - 1).trim();
  if (!xp) return null;
  return { xp, tail: m[2] as string };
}

export function xpathGetStringList(rule: string, roots: Element[], _env: AnalyzeEnv): string[] {
  const { parts, type } = splitCombinator(rule);
  const results: string[][] = [];
  for (const part of parts) {
    if (!part) continue;
    const tail = splitXpathTail(part);
    const strs = tail
      ? roots.flatMap((r) => getResultLast(evalSnapshot(tail.xp, r).filter((n) => n.nodeType === 1) as Element[], tail.tail))
      : roots.flatMap((r) => evalSnapshot(part, r).map(nodeToString).filter(Boolean));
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
