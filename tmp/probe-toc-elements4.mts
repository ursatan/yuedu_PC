/**
 * #115 最小复现（第四版）：**同一份内容、多条规则求值 → parseHtml 发生几次、每次多大**。
 *
 * 配合 `YUEDU_TRACE_PARSE_HTML=1`（dom/index.ts 内建钩子）会打印每次 parse 的
 * **html 长度 + 调用栈** —— 直接指出「谁在反复 parse 这份 6.19MB 内容」。
 *
 * 用法：
 *   YUEDU_TRACE_PARSE_HTML=1 NODE_OPTIONS="--expose-gc --max-old-space-size=2560" \
 *     pnpm exec tsx tmp/probe-toc-elements4.mts tmp/yunqi-detail.html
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

const FIELDS = [
  '[property="og:novel:author"]@content',
  '[property="og:image"]@content',
  '[property="og:description"]@content',
  '[property="og:novel:category"]@content',
  '[property="og:novel:latest_chapter_name"]@content',
  '[property="og:novel:book_name"]@content',
  '.book-info__categories@span@text',
];

const env = { baseUrl: BASE, variables: createVariableStore(), javaExtra: {} } as Record<string, unknown>;
console.log(`样本 ${(html.length / 1048576).toFixed(2)} MB | 起始 heap ${mb()}MB | parseHtml 起点 ${parseHtmlStats.count}`);
const tick = setInterval(() => {
  console.log(`   [tick] parseHtml=${parseHtmlStats.count} heap=${mb()}MB`);
}, 2500);

const ar = new AnalyzeRule(env as never).setContent(html, BASE);
console.log(`setContent 后 parseHtml=${parseHtmlStats.count} heap=${mb()}MB（setContent 本身不解析 ⇒ 解析发生在求值期）`);

for (const f of FIELDS) {
  const c0 = parseHtmlStats.count;
  const m0 = mb();
  let v = '';
  try {
    v = String(await ar.getString(f));
  } catch (e) {
    v = `THROW:${String((e as Error).message).slice(0, 60)}`;
  }
  console.log(
    `  ${f.slice(0, 44).padEnd(44)} | parseHtml +${parseHtmlStats.count - c0} | heap ${m0}→${mb()}MB | ${JSON.stringify(v).slice(0, 38)}`,
  );
}
clearInterval(tick);
console.log(`结束 parseHtml=${parseHtmlStats.count} heap=${mb()}MB`);
