import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { selectJsoup } from '../packages/core/src/selector/jsoup-select.ts';

const html = readFileSync('tmp/r703-search.html', 'utf-8');
const dom = new JSDOM(html);
const doc = dom.window.document;

const items = doc.querySelectorAll('div.searchbook');
console.log('items =', items.length);
const item = items[0]!;
console.log('item html(前80) =', item.outerHTML.slice(0, 100).replace(/\n/g, ' '));

const full = 'html > body > div.searchbook > div.bookinfo > h4.bookname a';
console.log('原生 qSA(整篇)        =', doc.querySelectorAll(full).length);
console.log('原生 qSA(项内)        =', item.querySelectorAll(full).length);
console.log('原生 qSA(项内,无html) =', item.querySelectorAll('div.bookinfo > h4.bookname a').length);
try {
  console.log('selectJsoup(项内)     =', selectJsoup(item, full).length);
} catch (e) {
  console.log('selectJsoup 抛错', String(e).slice(0, 120));
}

// 走引擎真实求值（AnalyzeRule）
import { AnalyzeRule } from '../packages/core/src/selector/analyze.ts';
import { createVariableStore } from '../packages/core/src/store.ts';
const env = { jsEval: async () => '', variables: createVariableStore() } as never;
const doc0 = doc.documentElement;
const ar = new AnalyzeRule(env).setContent(html, 'https://m.jhsssd.com/search.html');
const items2 = await ar.getElements('@css:div.searchbook');
console.log('引擎 getElements(@css:div.searchbook) =', items2.length);
const first = items2[0] as unknown as Element;
const fieldRule = '@css:html > body > div.searchbook > div.bookinfo > h4.bookname a@text';
const ia = new AnalyzeRule(env).setContent(first, 'https://m.jhsssd.com/search.html');
console.log('项内书名（完整路径） =', JSON.stringify(await ia.getString(fieldRule)));
const ia2 = new AnalyzeRule(env).setContent(first, 'https://m.jhsssd.com/search.html');
console.log('项内书名（相对路径） =', JSON.stringify(await ia2.getString('@css:.bookinfo h4.bookname a@text')));
