import { readFileSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze.ts';
import { createVariableStore } from '../packages/core/src/store.ts';
import { parseHtml } from '../packages/core/src/dom/index.ts';

const html = readFileSync('tmp/r703-detail.html', 'utf-8');
const env = { jsEval: async () => '', variables: createVariableStore() } as never;

const doc = parseHtml(html).document;
console.log('body 直接子元素:', [...doc.body.children].map((e) => `${e.tagName}.${e.className}`).join(' | '));
const cover = doc.querySelector('div.cover');
if (cover) console.log('div.cover 直接子:', [...cover.children].map((e) => `${e.tagName}.${e.className}`).join(' | '));

const rules: Array<[string, string]> = [
  ['书名', '@css:#bqgmb_head > h1@text'],
  ['作者', '@css:html > body > div.cover > div.block > div.block_txt2  > p:nth-of-type(2)@text##^作者：'],
  ['简介', '@css:html > body > div.cover > div.introh3@text'],
  ['分类', '@css:html > body > div.cover > div.block > div.block_txt2  > p:nth-of-type(3)@text##^分类：'],
  ['最新', '@css:html > body > div.cover > div.block > div.block_txt2  > p:nth-of-type(6)@text##^最新：'],
  ['封面', '@css:html > body > div.cover > div.block > div.block_img2 > img@src'],
];
for (const [name, rule] of rules) {
  const ar = new AnalyzeRule(env).setContent(html, 'https://m.jhsssd.com/15281/');
  const v = await ar.getString(rule);
  console.log(`${name.padEnd(3)} = ${JSON.stringify(String(v).slice(0, 30))}`);
}
