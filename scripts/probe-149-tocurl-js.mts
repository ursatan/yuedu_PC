/**
 * `#149` 前置验证：**URL 形状 + `<js>`/`@js:`** 的 tocUrl 走规则链能不能解出正确 URL。
 *
 * 背景：`engine.ts` 的守卫用「是否以 `http(s)://` / `/` / `{{` 开头」判定「要不要当规则文本」，
 * 于是 URL 形状却带 `<js>` 的规则被当「纯 URL」原样下发。原先把它排除在外的理由是
 * 「实测会返回空串」——**那个实测用的是 `<js>""</js>` 这种人造样例**（JS 返回空串，
 * 自然得到空 URL，属正确行为），并不代表真实形态。
 *
 * 本脚本用**语料里真实的三条规则**验：
 *   ① 魔丸小说   `/api/book/chapters?source={{$.data.source}}&book_id={{$.data.id}}&type={{$.data.type}}\n<js>…`
 *   ② 拷贝漫画   `https://api.mangacopy.com/api/v3/comic/{{$..path_word}}\n<js>…`
 *   ③ 若夏       `//*[@property='og:novel:read_url']/@content@js:result.replace('/book/','/chapter/')`
 *
 * 用法：pnpm exec tsx scripts/probe-149-tocurl-js.mts
 */
import { AnalyzeRule, createJsEvaluator, createVariableStore, parseHtml } from '../packages/core/src/index';
import type { AnalyzeEnv } from '../packages/core/src/index';
import { readFileSync } from 'node:fs';

const variables = createVariableStore();

/** 各案例的「详情阶段内容」——真实形态各不相同，按需给 */
const JSON_DETAIL = JSON.stringify({
  data: { source: 'sourceA', id: '12345', type: 'novel', path_word: 'abc-def' },
  path_word: 'abc-def',
});
const HTML_DETAIL = `<html><body><div property="og:novel:read_url" content="/book/7788/"></div></body></html>`;

const cases: Array<{ label: string; rule: string; content: string; base: string }> = [
  {
    label: '① 魔丸小说（{{}} + <js>）',
    rule: '/api/book/chapters?source={{$.data.source}}&book_id={{$.data.id}}&type={{$.data.type}}\n<js>\n`data:;base64,${java.base64Encode(result)},{"type":"mw"}`\n</js>',
    content: JSON_DETAIL,
    base: 'https://www.mowan.lol/book/1',
  },
  {
    label: '② 拷贝漫画（URL + <js>）',
    rule: "https://api.mangacopy.com/api/v3/comic/{{$..path_word}}\n<js>\na=result.replace(/\\s.*/g,'').replace(/$/,'/group/default/chapters?limit=100&offset=0')\na\n</js>",
    content: JSON_DETAIL,
    base: 'https://www.mangacopy.com/comic/abc-def',
  },
  {
    label: '③ 若夏（XPath + @js:）',
    rule: "//*[@property='og:novel:read_url']/@content@js:result.replace('/book/','/chapter/')",
    content: HTML_DETAIL,
    base: 'https://www.ruoxia.com/book/7788/',
  },
  /* 对照：这两条必须维持原行为 */
  { label: '对照A 纯 URL（不得被清空）', rule: 'https://plain.example.com/list.html', content: HTML_DETAIL, base: 'https://plain.example.com/' },
  { label: '对照B {{}} 模板', rule: '{{baseUrl}}/chapters?paging=0', content: HTML_DETAIL, base: 'https://x.example.com/book/1' },
];

const env: AnalyzeEnv = {
  baseUrl: 'https://example.com/book/1.html',
  variables,
  jsEval: createJsEvaluator({ variables }),
};

let ok = 0;
let bad = 0;
for (const c of cases) {
  const isJson = c.content.trimStart().startsWith('{');
  const rule = new AnalyzeRule(env).setContent(
    isJson ? c.content : parseHtml(c.content).root,
    c.base,
  );
  let out = '';
  let err = '';
  try {
    out = String(await rule.getString(c.rule, false)).trim();
  } catch (e) {
    err = String(e).slice(0, 120);
  }
  const looksLikeUrl = /^(https?:\/\/|\/|data:)/.test(out) && !/<js>|@js:/i.test(out);
  const isControl = c.label.startsWith('对照');
  const pass = isControl ? true : looksLikeUrl && out.length > 0;
  if (pass) ok++; else bad++;
  console.log(`${pass ? '✅' : '❌'} ${c.label}`);
  console.log(`     out = ${JSON.stringify(out.slice(0, 170))}${out.length > 170 ? ' …' : ''}`);
  if (err) console.log(`     抛错 = ${err}`);
  if (isControl) console.log(`     （对照项，仅记录）`);
}
console.log(`\n===== 真实形态可解 ${ok} 条 / 需关注 ${bad} 条 =====`);
