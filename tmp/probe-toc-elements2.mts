/**
 * #115 复现（第二版）：**用真实页面 + 与 engine 完全一致的 async 调用路径**。
 *
 * 第一版（sync 路径、构造小 HTML）结论：每元素 **0 次** parseHtml、内存几乎不涨
 * ⇒ 「bridgeDom 对字符串数组逐元素 parseHtml」那条分支**不是**本次的根因。
 *
 * 本版差异（对齐 engine `runList` 的目录循环）：
 *   1. 用**真实 6.19MB 目录页**（16124 个 <a>）
 *   2. 用 `await ca.getElements(...)` / `await ea.getString(...)`（**async** 路径，会走 L1/worker 混合路由）
 *   3. 同一个 `env`（与 engine 一致，不每元素新建 env）
 *
 * 用法：
 *   node --expose-gc --import tsx tmp/probe-toc-elements2.mts 4000 tmp/yunqi-detail.html
 */
import { readFileSync, existsSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/index';
import { parseHtmlStats } from '../packages/core/src/dom/index';

const LIMIT = Number(process.argv[2] ?? 4000);
const HTML_PATH = process.argv[3] ?? 'tmp/yunqi-detail.html';
const BASE = 'https://yunqi.qq.com/detail/20504143';

if (!existsSync(HTML_PATH)) {
  console.log(`★ 缺少样本 ${HTML_PATH}，先跑 tmp/probe-yunqi-page.mjs 那一步下载`);
  process.exit(1);
}
const html = readFileSync(HTML_PATH, 'utf8');
const mb = () => Math.round(process.memoryUsage().heapUsed / 1048576);

const env = { baseUrl: BASE, variables: createVariableStore(), javaExtra: {} } as Record<string, unknown>;

console.log(`样本 ${HTML_PATH} = ${(html.length / 1048576).toFixed(2)} MB | 起始 heap ${mb()}MB`);

/* ── 步骤 1：async getElements('.list@a')（engine 用的就是这个）── */
const c0 = parseHtmlStats.count;
const t1 = Date.now();
const ar = new AnalyzeRule(env as never).setContent(html, BASE);
const els = (await ar.getElements('.list@a')) as unknown[];
console.log(
  `步骤1 async getElements: els=${els.length} | parseHtml +${parseHtmlStats.count - c0} | ${Date.now() - t1}ms | heap ${mb()}MB`,
);
console.log(
  `  元素形态: isArray=${Array.isArray(els)} | typeof[0]=${typeof els[0]} | instanceof String=${els[0] instanceof String} | 有 outerHTML=${String((els[0] as { outerHTML?: string })?.outerHTML ?? '').length} 字符`,
);

/* ── 步骤 2：复刻目录循环（async getString('text') / getString('href')）── */
const c1 = parseHtmlStats.count;
const m1 = mb();
let hit = 0;
const upTo = Math.min(LIMIT, els.length);
for (let i = 0; i < upTo; i++) {
  const ea = new AnalyzeRule(env as never).setContent(els[i], BASE);
  const t = await ea.getString('text');
  const u = await ea.getString('href');
  if (t) hit++;
  void u;
  if ((i + 1) % 500 === 0) {
    (globalThis as { gc?: () => void }).gc?.();
    console.log(
      `  元素 ${String(i + 1).padStart(5)}/${upTo} | parseHtml 累计 +${String(parseHtmlStats.count - c1).padStart(6)}` +
        ` (${((parseHtmlStats.count - c1) / (i + 1)).toFixed(2)}/元素) | heap ${mb()}MB (起 ${m1}MB)`,
    );
  }
}
const d = parseHtmlStats.count - c1;
console.log(
  `步骤2 完成: 有效 title=${hit}/${upTo} | parseHtml 总 +${d} | ${(d / Math.max(1, upTo)).toFixed(2)} 次/元素 | heap ${mb()}MB`,
);
console.log(
  d / Math.max(1, upTo) > 0.5
    ? '❌ 确认：#115 根因 = async 目录循环里每元素 parseHtml'
    : `ℹ️ async 路径也没有多余 parse（+${d} 次）—— 内存来源在别处（下一步查 hybrid/worker 与 DOM 常驻）`,
);
