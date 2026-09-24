/**
 * #92 线上验收：专挑「带 document 探针」的页面变体，跑完整正文规则。
 *
 * 修复前：这类变体必崩 `document is not defined`（整条规则失败）。
 * 修复后：应与不带探针的变体一样跑通并产出 `<img src=…>` 列表。
 *
 * 用法：pnpm exec tsx tmp/probe-92-verify.mts [最多抓取次数=25]
 */
import { readFileSync } from 'node:fs';
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const URL_ = 'https://ac.qq.com/ComicView/index/id/645164/cid/1';
const MAX = Number(process.argv[2] ?? 25);
const RULE = (
  JSON.parse(readFileSync('data/sources/book-482/https___ac.qq.com.json', 'utf8')) as {
    ruleContent: { content: string };
  }
).ruleContent.content.replace(/^@js:\s*/, '');

let withProbe = 0;
let okWithProbe = 0;
let okWithout = 0;
let failWithout = 0;

for (let i = 1; i <= MAX; i++) {
  const html = await (
    await fetch(URL_, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) })
  ).text();
  const nonce = html.match(/<script>\s*window.*?=(.*?)\s*<\/script>/)?.[1] ?? '';
  const hasProbe = nonce.includes('document');
  if (hasProbe) withProbe++;

  const variables = createVariableStore();
  const jsEval = createJsEvaluator({ variables });
  const env = { baseUrl: URL_, variables, jsEval, jsEvalSync: jsEval } as never;
  try {
    // ⚠️ 必须 setContent：`document` 绑定来自**当前内容**（`AnalyzeRule.documentOf`）。
    //    不 setContent 时 this.content 为 null ⇒ document 为 null ⇒ 报
    //    「Cannot read properties of null」—— 那是**探针缺陷**，不是引擎缺陷（本探针一度踩过）。
    const rule = new AnalyzeRule(env).setContent(html, URL_);
    const out = String(await rule.getString(`@js:${RULE}`));
    const imgs = (out.match(/<img /g) ?? []).length;
    if (hasProbe) okWithProbe++;
    else okWithout++;
    console.log(`${String(i).padStart(2)} 探针=${hasProbe ? '有' : '无'} ✅ 图片 ${imgs} 张 | nonceLen=${nonce.length}`);
  } catch (e) {
    if (!hasProbe) failWithout++;
    console.log(`${String(i).padStart(2)} 探针=${hasProbe ? '有' : '无'} ❌ ${String((e as Error).message).slice(0, 110)}`);
  }
}

console.log('\n======== 汇总 ========');
console.log(`抓到「含 document 探针」的变体：${withProbe} / ${MAX}`);
console.log(`  其中跑通：${okWithProbe}  ← 修复前这里恒为 0`);
console.log(`不含探针的变体：跑通 ${okWithout} / 失败 ${failWithout}`);
process.exit(okWithProbe === withProbe && failWithout === 0 ? 0 : 1);
