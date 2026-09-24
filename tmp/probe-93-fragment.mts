/**
 * #93 核查探针（2026-09-24）：`JSDOM.fragment()` 能否作为 DOM 快路？
 *
 * 挂账原文：`JSDOM.fragment()` 快 3×（CPU）；**先打点测量热点再实施**。
 *
 * 本探针做两件事，缺一不可：
 *   A. **语义兼容性** —— 我们的四条选择器链路（CSS / jsoup 伪类 / XPath / JS）都建立在
 *      `DomHandle{ document, root }` 上。`fragment()` 返回的是 DocumentFragment：
 *      · `root` 从哪来？（`documentElement` 是否存在）
 *      · XPath 走 `doc.evaluate('/html/body/...')`，无 documentElement 时是否还能用？
 *      → 只要有一条不成立，就**不能**替换 `parseHtml()` 的通用路径。
 *   B. **速度** —— 三种真实形态各测一轮：短字符串包装（最长出现的路径，`asNodes` 对
 *      非 HTML 字符串会包 `<body>`）、中型页面、大型页面（6MB 目录页）。
 *
 * 用法：pnpm exec tsx tmp/probe-93-fragment.mts [大页面路径]
 */
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const bigPath = process.argv[2] ?? 'tmp/yunqi-detail.html';
const big = existsSync(bigPath) ? readFileSync(bigPath, 'utf8') : '';

const CASES: Array<[string, string]> = [
  ['短串（URL 包装形态）', '<body>https://cdn.example.com/front/package_book_info/abc123.js</body>'],
  ['小型 HTML', '<html><head><title>t</title></head><body><div class="list"><a href="/1">第一章</a><a href="/2">第二章</a></div></body></html>'],
  ...(big ? ([['大型页面（云起目录页）', big]] as Array<[string, string]>) : []),
];

function timeIt(fn: () => unknown, rounds: number): number {
  // 预热一轮，避免把首次编译成本算进来
  fn();
  const t0 = performance.now();
  for (let i = 0; i < rounds; i++) fn();
  return (performance.now() - t0) / rounds;
}

console.log('='.repeat(96));
console.log('A. 语义兼容性（决定能不能替换通用路径）');
console.log('='.repeat(96));

const compatHtml = CASES[1]![1];
{
  const full = new JSDOM(compatHtml);
  const fdoc = full.window.document;
  const frag = JSDOM.fragment(compatHtml);
  const fOwner = frag.ownerDocument as Document;

  const probe = (label: string, doc: Document, root: Element | null) => {
    const out: Record<string, string> = {};
    out['documentElement'] = root ? root.tagName : '(null)';
    out['CSS .list a'] = root ? String(root.querySelectorAll('.list a').length) : 'N/A';
    out['CSS a[href]'] = root ? String(root.querySelectorAll('a[href]').length) : 'N/A';
    try {
      const r = doc.evaluate('//a', doc, null, 7 /* ORDERED_NODE_SNAPSHOT_TYPE */, null);
      out['XPath //a'] = String(r.snapshotLength);
    } catch (e) {
      out['XPath //a'] = `抛错 ${String((e as Error).message).slice(0, 40)}`;
    }
    try {
      const r = doc.evaluate('/html/body/div', doc, null, 7, null);
      out['XPath /html/body/div'] = String(r.snapshotLength);
    } catch (e) {
      out['XPath /html/body/div'] = `抛错 ${String((e as Error).message).slice(0, 40)}`;
    }
    console.log(`  ${label}`);
    for (const [k, v] of Object.entries(out)) console.log(`     ${k.padEnd(22)} ${v}`);
  };

  probe('new JSDOM(html).window.document（现行路径）', fdoc, fdoc.documentElement as Element);
  console.log();
  // fragment 的「可用根」：ownerDocument 没有 documentElement，需要一个替代入口
  console.log(`  fragment.ownerDocument.documentElement = ${String(fOwner.documentElement)}`);
  console.log(`  fragment.childNodes.length            = ${frag.childNodes.length}（内容在 Fragment 里，不在 document 上）`);
  const firstEl = frag.firstElementChild as Element | null;
  probe('JSDOM.fragment(html)（候选快路，root=首个元素）', fOwner, firstEl);
}

console.log();
console.log('='.repeat(96));
console.log('B. 速度对照');
console.log('='.repeat(96));
console.log(`${'形态'.padEnd(24)} ${'new JSDOM'.padEnd(14)} ${'fragment'.padEnd(14)} 倍率`);

for (const [label, html] of CASES) {
  const rounds = html.length > 1_000_000 ? 3 : html.length > 1000 ? 60 : 400;
  // 大页面每轮都建新 DOM，先让 GC 有机会回收上一轮（否则内存会叠加）
  const tFull = timeIt(() => new JSDOM(html, { url: 'about:blank', pretendToBeVisual: false }), rounds);
  const tFrag = timeIt(() => JSDOM.fragment(html), rounds);
  const ratio = (tFull / tFrag).toFixed(2);
  console.log(
    `${label.padEnd(24)} ${(tFull.toFixed(2) + 'ms').padEnd(14)} ${(tFrag.toFixed(2) + 'ms').padEnd(14)} ×${ratio}`,
  );
}
