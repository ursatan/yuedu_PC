import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';
const variables = new Map();
const javaExtra = {};
const env = {
  baseUrl: 'https://x.com/',
  variables, javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
  toAbsolute: (u) => new URL(u, 'https://x.com/').href,
};
const HTML = '<div id="list"><ul><li><a href="/ch/1">第一章</a></li><li><a href="/ch/2">第二章</a></li></ul></div>';
const els = await new AnalyzeRule(env).setContent(HTML, env.baseUrl).getElements('#list@ul@li@a');
console.log('元素数:', els.length);
for (const rule of ['text', '@text', 'href', '@href']) {
  const ar = new AnalyzeRule(env).setContent(els[0], env.baseUrl);
  let v = '';
  try { v = await ar.getString(rule, true); } catch (e) { v = 'ERR ' + String(e).slice(0, 40); }
  console.log('规则', JSON.stringify(rule), '→', JSON.stringify(v));
}
