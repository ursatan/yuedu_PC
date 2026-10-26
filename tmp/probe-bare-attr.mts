/**
 * 裸属性规则（`chapterUrl: "href"` / `bookUrl: "href"`）在本仓的语义对不对？
 *
 * 上游权威：`AnalyzeByJSoup.getResultLast` 的 else 分支 = `element.attr(lastRule)`
 * ⇒ 规则名不是 text/textNodes/ownText/html/all 时，**就是属性名**。
 * 语料 235 源用这种写法（最大宗是 `chapterUrl: href`）。
 *
 *   npx tsx tmp/probe-bare-attr.mts
 */
import { AnalyzeRule, createJsEvaluator, createVariableStore, parseHtml } from '../packages/core/src/index';

const html = `<html><body><div id="list"><dl>
  <a href="/b/1.html" rel="chapter"><dd>第1章 甲</dd></a>
  <a href="/b/2.html" rel="chapter"><dd>第2章 乙</dd></a>
</dl></div></body></html>`;

const variables = createVariableStore();
const env = {
  baseUrl: 'https://x.test/go/4/1/',
  variables,
  jsEval: createJsEvaluator({ variables }),
} as never;
const root = parseHtml(html, 'https://x.test/go/4/1/').root;
const ar = new AnalyzeRule(env).setContent(root as never, 'https://x.test/go/4/1/');

const els = await ar.getElements('#list a[rel=chapter]');
console.log('元素数 =', els.length);
const first = els[0];
if (first) {
  const one = new AnalyzeRule(env).setContent(first as never, 'https://x.test/go/4/1/');
  console.log('chapterName(@css:dd@text) =', JSON.stringify(await one.getString('@css:dd@text')));
  console.log('chapterUrl(href)          =', JSON.stringify(await one.getString('href')));
  console.log('chapterUrl(@css:.*@href 无) 跳过');
}
