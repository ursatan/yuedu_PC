/**
 * #92 二分定位：腾讯漫画正文规则里到底是哪一步抛「document is not defined」。
 *
 * 现场（`tmp/probe-chain.mts 腾讯漫画`）：
 *   搜索 23 条 → 详情 119 章 → 正文 **RULE_PARSE**：`document is not defined｜运行期 1:7`
 * 而规则自身（544 字符）**不含 `document`**，只在一个**正则字面量**里有 `window`：
 *   nonce = result.match(/<script>\s*window.*?=(.*?)\s*<\/script>/)[1];
 *   nonce = eval(nonce);
 * 抓真实页面验证：捕获到的是 `"922b…" + (+eval("Math.round(.5) + ~~1.6")).toString() + …`
 * （**含嵌套 eval 的纯表达式**，在普通 JS 里求值成功）。
 *
 * 本探针把规则拆成 6 步，逐步在**我们的沙箱**里跑，看第一步炸。
 *
 * 用法：pnpm exec tsx tmp/probe-92-bisect.mts
 */
import { readFileSync } from 'node:fs';
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const RULE = (JSON.parse(readFileSync('data/sources/book-482/https___ac.qq.com.json', 'utf8')) as { ruleContent: { content: string } }).ruleContent.content.replace(/^@js:\s*/, '');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';

const url = 'https://ac.qq.com/ComicView/index/id/645164/cid/1';
const page = await (await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) })).text();
console.log(`页面 ${page.length} 字符\n`);

function env() {
  const variables = createVariableStore();
  const jsEval = createJsEvaluator({ variables });
  return { baseUrl: url, variables, jsEval, jsEvalSync: jsEval } as never;
}

async function step(label: string, code: string, extra: Record<string, unknown>): Promise<unknown> {
  try {
    const out = await new AnalyzeRule(env()).runJs(code, extra);
    const s = typeof out === 'string' ? out : JSON.stringify(out);
    console.log(`  ✅ ${label} → ${String(s).slice(0, 90)}`);
    return out;
  } catch (e) {
    console.log(`  ❌ ${label} → ${String((e as Error).message).slice(0, 220)}`);
    return undefined;
  }
}

console.log('【逐步求值（每步用全新沙箱，避免互相污染）】');
await step('① inner eval 原语（页面里嵌套的那种）', `eval("Math.round(.5) + ~~1.6")`, {});
await step('② 外层 eval：算术表达式字符串', `eval('"922b" + (1+2).toString()')`, {});
await step('③ result.match(DATA)', `result.match(/DATA = '(.*?)'/)[1].length`, { result: page });
await step('④ nonce 正则捕获', `result.match(/<script>\\s*window.*?=(.*?)\\s*<\\/script>/)[1].length`, { result: page });
await step(
  '⑤ 捕获原文 + eval(nonce)',
  `var nonce=result.match(/<script>\\s*window.*?=(.*?)\\s*<\\/script>/)[1]; nonce=eval(nonce); String(nonce)`,
  { result: page },
);
await step(
  '⑥ 后续：N / jlocate / jstr 洗数据',
  `data=result.match(/DATA = '(.*?)'/)[1];
var nonce=result.match(/<script>\\s*window.*?=(.*?)\\s*<\\/script>/)[1]; nonce=eval(nonce);
var N = String(nonce).match(/\\d+\\w+/); var jlen=N.length;
while(jlen){ jlen -= 1; var jlocate = parseInt(N[jlen].match(/(\\d+)/)[0]) &255;
var jstr = N[jlen].replace(/\\d+/g,'');
data=data.substring(0,parseInt(jlocate))+data.substring(parseInt(jlocate)+jstr.length,data.length)}
data.length`,
  { result: page },
);
await step(
  '⑦ 最后一步：base64 解码 + eval(JSON)',
  `data=result.match(/DATA = '(.*?)'/)[1];
var nonce=result.match(/<script>\\s*window.*?=(.*?)\\s*<\\/script>/)[1]; nonce=eval(nonce);
var N = String(nonce).match(/\\d+\\w+/); var jlen=N.length;
while(jlen){ jlen -= 1; var jlocate = parseInt(N[jlen].match(/(\\d+)/)[0]) &255;
var jstr = N[jlen].replace(/\\d+/g,'');
data=data.substring(0,parseInt(jlocate))+data.substring(parseInt(jlocate)+jstr.length,data.length)}
var b=java.base64Decode(data); var m=b.match(/"picture":(\\[{".*\\])/); String(m ? m[1].length : -1)`,
  { result: page },
);
await step('⑧ 完整规则', RULE, { result: page });

/**
 * 引擎用的是**源自己的 header**（`bookSource.header`），我上面只带 UA —— 而引擎那次拿到的
 * 页面长度是 137447，与这里的 137519/137571 都不同 ⇒ 页面可能有多个变体（反爬/AB）。
 * 这一步用源的 header 复现，并直接比对「同一规则在同一份内容上」的结果。
 */
const srcRaw = JSON.parse(readFileSync('data/sources/book-482/https___ac.qq.com.json', 'utf8')) as {
  header?: string;
};
const srcHeader = JSON.parse(String(srcRaw.header ?? '{}')) as Record<string, string>;
console.log(`\n源 header = ${JSON.stringify(srcHeader).slice(0, 150)}`);
const page2 = await (
  await fetch(url, { headers: srcHeader, signal: AbortSignal.timeout(30_000) })
).text();
console.log(`带源 header 的页面：${page2.length} 字符（UA-only 时 ${page.length}）`);
const n2 = page2.match(/<script>\s*window.*?=(.*?)\s*<\/script>/)?.[1] ?? '';
console.log(`  nonce 捕获长度 ${n2.length}；含 document: ${n2.includes('document')}`);
console.log(`  捕获前 200 字符：${n2.slice(0, 200)}`);
await step('⑨ 完整规则（带源 header 的页面）', RULE, { result: page2 });
