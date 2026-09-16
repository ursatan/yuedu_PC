import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';

const variables = new Map();
const javaExtra = {};
const env = {
  baseUrl: 'https://toc.test/book/1/',
  variables,
  javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
  toAbsolute: (u) => { try { return new URL(u, 'https://toc.test/book/1/').href; } catch { return u; } },
};

const PAGE = '<html><body><audio src="https://cdn.test/a1.mp3,{&quot;h&quot;:1}"></audio><div class="con"></div><ul id="list"><li class="vol"><a>第一卷</a></li><li><a href="/c/1.html">第1章</a></li></ul></body></html>';

// 1) 页面级规则
for (const rule of ['.con@html', '.con@text', 'audio@src', '.con']) {
  const v = await new AnalyzeRule(env).setContent(PAGE, env.baseUrl).getString(rule, false);
  console.log('页面规则', JSON.stringify(rule), '->', JSON.stringify(v).slice(0, 120));
}

// 2) 元素级规则（取 li 元素）
const els = await new AnalyzeRule(env).setContent(PAGE, env.baseUrl).getElements('#list li');
console.log('li 元素数:', els.length);
for (let i = 0; i < els.length; i++) {
  const ar = new AnalyzeRule(env).setContent(els[i], env.baseUrl);
  const row = {};
  for (const rule of ['@class', 'class', 'text', '@text', 'a@href']) {
    try { row[rule] = await ar.getString(rule, false); } catch (e) { row[rule] = 'ERR ' + String(e).slice(0, 30); }
  }
  console.log('li[' + i + ']:', JSON.stringify(row));
}
