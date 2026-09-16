/** 规则级探针：用解码后的 book4 页面直接跑 bookList 规则链（隔离 unwrap 问题） */
import { readFileSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';

const dec = readFileSync('data/b4-decoded.html', 'utf-8');
const rule = '<js>\nString(result).replace(/<!--|-->/g, "");\n</js>\n#book_list li';

const variables = new Map();
const javaExtra = {};
const env = {
  baseUrl: 'https://book4.cc/AU文学/searchword?q=我的',
  variables,
  javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
};

const ar = new AnalyzeRule(env).setContent(dec, env.baseUrl);
try {
  const els = await ar.getElements(rule);
  console.log('elements:', els.length);
  if (els.length) {
    const ia = new AnalyzeRule(env).setContent(els[0], env.baseUrl);
    console.log('name:', await ia.getString('a.1@text##《|》'));
  }
} catch (e) {
  console.log('ERR', String(e?.message ?? e).slice(0, 300));
}
