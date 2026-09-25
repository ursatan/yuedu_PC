/**
 * 禁漫天堂「目录只剩一章」根因定位（第三步）：把 CSS 层与 AnalyzeRule 层**逐层对齐**。
 *
 * 前两步的结论：
 *   · 引擎 `cssGetElements('class.btn-toolbar.0@tag.a||.reading')` → **73 个** ✓（真页面）
 *   · `cssGetStringList('text'|'href', <那 73 个元素>)` → 各 **73 条** ✓
 *   · 但 engine detail 只出 1 章 ⇒ 差异必然在**「整条规则怎么被求值」**这一层。
 *
 * 本探针不联网，用同一份简化 HTML 把每一层都打出来，找出在哪一层塌成 1。
 * 用法：pnpm exec tsx tmp/probe-rule-path.mts
 */
import { JSDOM } from 'jsdom';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { cssGetElements, cssGetString, cssGetStringList } from '../packages/core/src/selector/css';
import { createVariableStore } from '../packages/core/src/store';
import type { AnalyzeEnv } from '../packages/core/src/selector/types';

const HTML = `<html><body>
<div class="read-block"><a class="btn btn-primary reading" href="/photo/1">开始阅读</a></div>
<div class="episode"><ul class="btn-toolbar ">
  <a href="/photo/1"><li class="current_series"><h3>第1话</h3></li></a>
  <a href="/photo/2"><li><h3>第2话</h3></li></a>
  <a href="/photo/3"><li><h3>第3话</h3></li></a>
</ul></div>
</body></html>`;

const RULE = 'class.btn-toolbar.0@tag.a||.reading';
const JS_SEG = '<js>\nswitch (2) { case 2: book.type = 64; }\nresult\n</js>';

const dom = new JSDOM(HTML);
const doc = dom.window.document;
const env = {
  baseUrl: 'https://18comic.test/',
  variables: createVariableStore(),
  jsEval: (code: string, bindings: Record<string, unknown>) => (/result\s*$/.test(code.trim()) ? bindings['result'] : ''),
  jsEvalSync: (code: string, bindings: Record<string, unknown>) => (/result\s*$/.test(code.trim()) ? bindings['result'] : ''),
  toAbsolute: (u: string) => u,
} as unknown as AnalyzeEnv;
const roots = [doc.documentElement];

const line = (label: string, v: unknown) => console.log(`  ${label.padEnd(52)} → ${JSON.stringify(v)}`);

console.log('=== A. CSS 层（roots = documentElement）===');
line(`cssGetElements('${RULE}').length`, cssGetElements(RULE, roots, env).length);
line(`cssGetStringList('${RULE}')`, cssGetStringList(RULE, roots, env));
line(`cssGetString('${RULE}')`, cssGetString(RULE, roots, env));
line(`cssGetStringList('class.btn-toolbar.0@tag.a')`, cssGetStringList('class.btn-toolbar.0@tag.a', roots, env));
line(`cssGetStringList('class.btn-toolbar.0@tag.a@text')`, cssGetStringList('class.btn-toolbar.0@tag.a@text', roots, env));

console.log('\n=== B. AnalyzeRule 层（同一份 HTML）===');
const mk = () => new AnalyzeRule(env as never).setContent(HTML, 'https://18comic.test/');
line('只有选择器段 getStringList', await mk().getStringList(RULE));
line('选择器段 + <js> 段', await mk().getStringList(`${RULE}\n${JS_SEG}`));
line('只有 <js> 段（无选择器）', await mk().getStringList(JS_SEG));
line('getString(选择器段 + js)', await mk().getString(`${RULE}\n${JS_SEG}`, false));

console.log('\n=== C. 各段单独看 ===');
line('getStringList("class.btn-toolbar.0@tag.a")', await mk().getStringList('class.btn-toolbar.0@tag.a'));
line('getStringList("class.btn-toolbar.0@tag.a@href")', await mk().getStringList('class.btn-toolbar.0@tag.a@href'));
line('getStringList(".reading")', await mk().getStringList('.reading'));
