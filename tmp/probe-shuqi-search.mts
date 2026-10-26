/**
 * 书旗听书（同人）搜索 0 条取证：**响应拿到了，但 bookList 规则匹配 0 条**？
 *
 *   node --import tsx tmp/probe-shuqi-search.mts
 *
 * 源规则（`https___ocean.shuqireader.com`）：
 *   searchUrl = https://read.xiaoshuo1-sm.com/novel/i.php?…&q={{key}}…
 *   ruleSearch.bookList = ".[?(@.bookName)]||.[?(@.title)]"
 * 站点真实回包结构：`{ module, aladdin, status, info, bypass, data:[10], spend }`
 *   ⇒ 书单在 `$.data`，而规则从**根**开始 `.[?(@.bookName)]`。
 *
 * 这个探针把「网络」与「规则」分开：body 取自一次真实抓取（tmp/_sq.json），
 * 只测规则层能否命中 —— 避免把「站点/网络问题」和「JSONPath 语义问题」混在一起。
 */
import fs from 'node:fs';

import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const body = fs.readFileSync('tmp/_sq.json', 'utf8');
const variables = createVariableStore();
const env = { baseUrl: 'https://read.xiaoshuo1-sm.com/', variables, jsEval: createJsEvaluator({ variables }) };

function els(rule: string): unknown[] {
  const r = new AnalyzeRule(env).setContent(body, 'https://read.xiaoshuo1-sm.com/');
  try {
    return r.syncGetElements(rule);
  } catch (e) {
    console.log(`  ${rule} ⇒ 抛错 ${e instanceof Error ? e.message : String(e)}`);
    return [];
  }
}

const rules = [
  '.[?(@.bookName)]||.[?(@.title)]', // 源里的原文
  '.[?(@.title)]', // 单独看第二段
  '$.data[?(@.title)]', // 猜作者的意图
  '$.data[*]',
  '$..[?(@.title)]',
];
for (const rule of rules) {
  const list = els(rule);
  const first = list[0];
  const name =
    first && typeof first === 'object'
      ? JSON.stringify((first as Record<string, unknown>)['title'] ?? (first as Record<string, unknown>)['bookName'])
      : String(first ?? '').slice(0, 60);
  console.log(`${String(list.length).padStart(3)} 条  ${rule}   首条=${name}`);
}
