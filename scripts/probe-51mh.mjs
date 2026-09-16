/** 51漫画 toc 探针：detail 页 → chapterList JS → $[*] → chapterName/chapterUrl */
import { readFileSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze.js';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js.js';

const variables = new Map();
const javaExtra = {};
const env = {
  baseUrl: 'https://x.com/',
  variables,
  javaExtra,
  jsEvalSync: createJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '' }),
  jsEval: createHybridJsEvaluator({ variables, cookies: undefined, lib: '', javaExtra, evalRule: () => '', pool: undefined, renderer: undefined }),
};

const HTML = readFileSync('data/b4-chapter-dec.html', 'utf-8').length ? readFileSync('data/b4-chapter-dec.html', 'utf-8') : '';
// 真实 detail 页
const res = await fetch('https://www.51manhua.com/', { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
console.log('site probe:', res?.status ?? 'fail');

// 直接用合成 HTML 验证 getElement 链路
const testHtml = '<html><head><script>var a=1;</script><script>{"itemListElement":[{"name":"第1话","url":"/1"}],"目录":1}</script></head><body><a class="btn-read" href="/read/1">开始阅读</a></body></html>';
const rule = `<js>
const scripts = Array.from(java.getElement("script")).filter(e => String(e).includes('目录'));
const c = scripts[0];
d = c
  ? JSON.parse(c.html()).itemListElement.map(e => ({ title: e.name, url: e.url }))
  : [{ title: book.name, url: java.getString(".btn-read@href", src) }];
JSON.stringify(d);
</js>
$[*]`;
const ar = new AnalyzeRule(env).setContent(testHtml, 'https://x.com/');
const els = await ar.getElements(rule);
console.log('elements:', els.length, JSON.stringify(els[0]).slice(0, 100));
const name = await new AnalyzeRule(env).setContent(els[0], 'https://x.com/').getString('$.title');
console.log('chapterName:', name);
