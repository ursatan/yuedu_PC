/**
 * #115 复现：目录规则命中 **万级元素** 时，引擎每元素求值是否各触发一次 `parseHtml`？
 *
 * 背景：`dom/index.ts` 注明「jsdom 每次 parse **常驻约 1MB**（实测 959KB/次，强 GC 后仍在）」，
 * 而 `analyze.ts:186` 的 `bridgeDom` 对**字符串数组**分支会 `raw.map(x => parseHtml(x).root)`。
 * 若目录循环里 16124 个元素都走到那条分支 ⇒ 16124 × 1MB ≈ 16GB，与服务端 OOM（4135MB 触顶）吻合。
 *
 * 本探针**不联网**：本地构造 `N` 个 `<a>`，复刻 engine 目录循环的真实调用序列
 * （`new AnalyzeRule(env).setContent(el, base)` 然后 `getString('text')` / `getString('href')`），
 * 逐批打印 `parseHtmlStats.count` 增量与 heapUsed。
 *
 * 用法：
 *   node --expose-gc --import tsx tmp/probe-toc-elements.mts 3000
 */
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/index';
import { parseHtmlStats } from '../packages/core/src/dom/index';

const N = Number(process.argv[2] ?? 3000);
const BATCH = 500;
const BASE = 'https://yunqi.qq.com/detail/20504143';

const parts: string[] = ['<html><body><div class="list">'];
for (let i = 0; i < N; i++) parts.push(`<a href="/c/${i}.html">第${i}章 测试章节标题文字</a>`);
parts.push('</div></body></html>');
const html = parts.join('');

const mb = () => Math.round(process.memoryUsage().heapUsed / 1048576);
const env = {
  baseUrl: BASE,
  variables: createVariableStore(),
  javaExtra: {},
} as Record<string, unknown>;

console.log(`构造 HTML ${(html.length / 1048576).toFixed(3)} MB / ${N} 个 <a> | 起始 heap ${mb()}MB`);

// ── 步骤 1：取元素（`.list@a`）──
const c0 = parseHtmlStats.count;
const ar = new AnalyzeRule(env as never).setContent(html, BASE);
const els = ar.syncGetElements('.list@a') as unknown[];
console.log(
  `步骤1 取元素: els=${els.length} | parseHtml +${parseHtmlStats.count - c0} | heap ${mb()}MB`,
);

// ── 步骤 2：复刻目录循环（每元素求 text / href）──
const c1 = parseHtmlStats.count;
let hit = 0;
for (let i = 0; i < els.length; i++) {
  const ea = new AnalyzeRule(env as never).setContent(els[i], BASE);
  const t = ea.syncGetString('text');
  const u = ea.syncGetString('href');
  if (t) hit++;
  if ((i + 1) % BATCH === 0) {
    const d = parseHtmlStats.count - c1;
    console.log(
      `  元素 ${String(i + 1).padStart(5)}/${els.length} | parseHtml 累计 +${String(d).padStart(6)}` +
        ` (${(d / (i + 1)).toFixed(2)}/元素) | heap ${mb()}MB`,
    );
    (globalThis as { gc?: () => void }).gc?.();
  }
  void u;
}
const dTotal = parseHtmlStats.count - c1;
console.log(
  `步骤2 完成: 有效 title=${hit} | parseHtml 总 +${dTotal} | ${(dTotal / Math.max(1, els.length)).toFixed(2)} 次/元素 | heap ${mb()}MB`,
);
console.log(
  dTotal / Math.max(1, els.length) > 0.5
    ? '❌ 确认：#115 根因 = 目录循环里**每元素触发 parseHtml**（每次约 1MB 常驻）'
    : '✅ 每元素没有多余 parse —— 需要另找内存来源',
);
