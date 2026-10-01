/**
 * 禁漫天堂目录「只剩一章」根因实验（收口）：用**引擎自己的选择器函数**跑真实页面。
 *
 * 上一轮已确认的事实：
 *   · 多话作品（1232836）详情页里章节列表是
 *       <div class="episode"><ul class="btn-toolbar "><a href="/photo/…"><li>第1话</li></a>…
 *     （`<a>` 是 `<ul>` 的直接子元素，不规范 HTML）
 *   · jsdom 解析后 `.btn-toolbar` 第 0 个直接子元素 = 73 个 `<a>`（**结构没被重建**）
 *   · 但引擎 detail 只返回 1 章（标题「第1话」= 第 0 个 a）
 * ⇒ 差异只可能出在**引擎的选择器求值链**上。
 *
 * 本探针逐条测 `cssGetElements` / `cssGetStringList`，把差异点钉死。
 * 用法：pnpm exec tsx tmp/probe-jm-rule.mts
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { cssGetElements, cssGetStringList } from '../packages/core/src/selector/css';
import { createVariableStore } from '../packages/core/src/index';
import type { AnalyzeEnv } from '../packages/core/src/selector/types';

const ID = process.env.ID ?? '1232836';
const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8')) as Record<string, unknown>;
const cookie = (JSON.parse(readFileSync('data/cookies.json', 'utf8')) as Record<string, string>)['https___jmcomicui.net'] ?? '';
const headers = { ...(JSON.parse(String(raw['header'])) as Record<string, string>), ...(cookie ? { Cookie: cookie } : {}) };

const SITE = 'https://comic18j-hbd.space';
let html = '';
for (let i = 1; i <= 6; i++) {
  try {
    const r = await fetch(`${SITE}/album/${ID}`, { headers, signal: AbortSignal.timeout(40_000) });
    const t = await r.text();
    if (t.length > 100_000) { html = t; break; }
  } catch { /* retry */ }
  await new Promise((s) => setTimeout(s, 2500));
}
if (!html) { console.log('未取到真页面'); process.exit(1); }
console.log(`真页面 len=${html.length}  (album ${ID})\n`);

const dom = new JSDOM(html);
const doc = dom.window.document;
const env = {
  baseUrl: `${SITE}/album/${ID}`,
  variables: createVariableStore(),
  jsEval: () => '',
} as unknown as AnalyzeEnv;
const roots = [doc.documentElement];

console.log('=== jsdom 原生对照（作为“正确答案”）===');
{
  const bars = [...doc.querySelectorAll('.btn-toolbar')];
  console.log(`  .btn-toolbar 元素数            = ${bars.length}`);
  console.log(`  第 0 个的 a（descendant）      = ${bars[0]?.querySelectorAll('a').length}`);
  console.log(`  第 0 个的直接子 a              = ${[...(bars[0]?.children ?? [])].filter((e) => e.tagName === 'A').length}`);
  console.log(`  .reading 元素数                = ${doc.querySelectorAll('.reading').length}`);
}

console.log('\n=== 引擎 cssGetElements 逐条 ===');
const elementRules = [
  'class.btn-toolbar',
  'class.btn-toolbar.0',
  'class.btn-toolbar.0@tag.a',
  'tag.a',
  '.reading',
  'class.btn-toolbar.0@tag.a||.reading',
];
for (const rule of elementRules) {
  try {
    const els = cssGetElements(rule, roots, env);
    const kinds = els.slice(0, 3).map((e) => `${e.tagName}${e.className ? '.' + String(e.className).trim().split(/\s+/).join('.') : ''}`);
    console.log(`  ${rule.padEnd(38)} → ${String(els.length).padStart(4)} 个   [${kinds.join(' | ')}]`);
  } catch (e) {
    console.log(`  ${rule.padEnd(38)} → 抛错 ${String((e as Error).message).slice(0, 120)}`);
  }
}

console.log('\n=== 引擎 cssGetStringList（章节名/URL 那一层）===');
for (const rule of ['text', 'href', 'class.btn-toolbar.0@tag.a@text', 'class.btn-toolbar.0@tag.a@href']) {
  try {
    const out = cssGetStringList(rule, cssGetElements('class.btn-toolbar.0@tag.a||.reading', roots, env), env);
    console.log(`  ${rule.padEnd(38)} → ${out.length} 条   ${JSON.stringify(out.slice(0, 4))}`);
  } catch (e) {
    console.log(`  ${rule.padEnd(38)} → 抛错 ${String((e as Error).message).slice(0, 120)}`);
  }
}

// 第一章的名字/URL（对照引擎实际输出：标题「第1话」）
const first = cssGetElements('class.btn-toolbar.0@tag.a||.reading', roots, env)[0];
if (first) {
  console.log('\n=== 引擎取到的“第 0 个元素”是什么 ===');
  console.log(`  tag=${first.tagName} class="${String(first.className)}"`);
  console.log(`  text="${(first.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)}"`);
  console.log(`  href="${first.getAttribute('href')}"`);
  console.log(`  父链：${(() => { let n: Element | null = first; const c: string[] = []; for (let i = 0; i < 4 && n; i++) { c.push(n.tagName + (n.className ? '.' + String(n.className).trim().split(/\s+/).join('.') : '')); n = n.parentElement; } return c.join(' ↑ '); })()}`);
}
