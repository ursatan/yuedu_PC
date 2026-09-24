/**
 * #115 定位（第三版）：**同一份内容到底被 parse 了几次**？
 *
 * 前两版结论：
 *   · 逐元素求值 **0 次** parse（元素复用已 OK）
 *   · 但 `parseHtml(6.19MB 目录页)` 单次就常驻 **~560MB**（jsdom DOM 放大约 90×）
 * ⇒ 4GB ≈ 7 份这样的 DOM ⇒ 要查「同一内容被反复 parse 的调用点」
 *
 * 本探针分别测三条真实路径（都用 **async**，与 engine 一致）：
 *   A. 同一 AnalyzeRule 实例连续求 6 个 detail 字段
 *   B. 每个字段各新建 AnalyzeRule（engine 可能的写法）
 *   C. toc：getElements('.list@a') 之后再逐元素求值
 *
 * 用法：node --expose-gc --import tsx tmp/probe-toc-elements3.mts tmp/yunqi-detail.html
 */
import { readFileSync, existsSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/index';
import { parseHtmlStats } from '../packages/core/src/dom/index';

const HTML_PATH = process.argv[2] ?? 'tmp/yunqi-detail.html';
const BASE = 'https://yunqi.qq.com/detail/20504143';
if (!existsSync(HTML_PATH)) {
  console.log(`★ 缺少样本 ${HTML_PATH}`);
  process.exit(1);
}
const html = readFileSync(HTML_PATH, 'utf8');
const mb = () => Math.round(process.memoryUsage().heapUsed / 1048576);
const gc = () => (globalThis as { gc?: () => void }).gc?.();
const env = () => ({ baseUrl: BASE, variables: createVariableStore(), javaExtra: {} }) as Record<string, unknown>;

// 该源 ruleBookInfo 的 6 条真实字段规则
const FIELDS = [
  '[property="og:novel:author"]@content',
  '[property="og:image"]@content',
  '[property="og:description"]@content',
  '[property="og:novel:category"]@content',
  '[property="og:novel:latest_chapter_name"]@content',
  '.book-info__categories@span@text',
];

console.log(`样本 ${(html.length / 1048576).toFixed(2)} MB | 起始 heap ${mb()}MB\n`);

/* ── A：同一实例连续求 6 个字段 ── */
{
  const m0 = mb();
  const c0 = parseHtmlStats.count;
  const ar = new AnalyzeRule(env() as never).setContent(html, BASE);
  console.log(`【A】同一实例 6 字段  setContent 后: parseHtml +${parseHtmlStats.count - c0} | heap ${mb()}MB`);
  const c1 = parseHtmlStats.count;
  for (const f of FIELDS) {
    const v = await ar.getString(f);
    console.log(`     ${f.slice(0, 42).padEnd(42)} → ${JSON.stringify(String(v)).slice(0, 40)}`);
  }
  gc();
  console.log(
    `     求值 parseHtml +${parseHtmlStats.count - c1}（6 字段）| heap ${m0} → ${mb()}MB\n`,
  );
}

/* ── B：每字段各新建实例 ── */
{
  const m0 = mb();
  const c0 = parseHtmlStats.count;
  for (const f of FIELDS) {
    const ar = new AnalyzeRule(env() as never).setContent(html, BASE);
    await ar.getString(f);
  }
  gc();
  console.log(`【B】每字段新建实例: parseHtml +${parseHtmlStats.count - c0}（6 字段）| heap ${m0} → ${mb()}MB\n`);
}

/* ── C：toc 取元素 + 逐元素求值（限 200） ── */
{
  const m0 = mb();
  const c0 = parseHtmlStats.count;
  const ar = new AnalyzeRule(env() as never).setContent(html, BASE);
  const els = (await ar.getElements('.list@a')) as unknown[];
  const cGet = parseHtmlStats.count - c0;
  const mGet = mb();
  const c1 = parseHtmlStats.count;
  for (let i = 0; i < Math.min(200, els.length); i++) {
    const ea = new AnalyzeRule(env() as never).setContent(els[i], BASE);
    await ea.getString('text');
    await ea.getString('href');
  }
  gc();
  console.log(
    `【C】toc: getElements parseHtml +${cGet}（heap ${m0} → ${mGet}MB）；` +
      `200 元素求值 parseHtml +${parseHtmlStats.count - c1} | heap ${mGet} → ${mb()}MB`,
  );
  console.log(`     元素数 = ${els.length}`);
}
