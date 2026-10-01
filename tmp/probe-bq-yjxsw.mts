// 用途：类BQ 真源取证 —— 抓「📂永久小说」真实详情页，A/B 该源自身的 `~=` 规则
//       （新：cssGetStringList；旧：nwsapi 原生 + 旧 quoteAttrValues 等价写法）
// 用法：pnpm exec tsx tmp/probe-bq-yjxsw.mts
import { JSDOM } from 'jsdom';
import { cssGetStringList } from '../packages/core/src/selector/css';

const URL_ = 'http://www.yjxsw.com/96/96631/';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const res = await fetch(URL_, { headers: { 'user-agent': UA, accept: 'text/html,*/*' } });
const buf = Buffer.from(await res.arrayBuffer());
const raw = buf.toString('utf8');
console.log(`HTTP ${res.status}  bytes=${buf.length}  content-type=${res.headers.get('content-type')}`);

const dom = new JSDOM(raw);
const doc = dom.window.document;
const root = doc.documentElement as unknown as Element;
const env: any = { toAbsolute: (s: string) => s };

const metaAll = Array.from(doc.querySelectorAll('meta'));
const withProp = metaAll.filter((m) => m.hasAttribute('property'));
console.log(`meta 总数=${metaAll.length}  带 property 的=${withProp.length}`);
console.log('property 取值前 12 个：');
for (const m of withProp.slice(0, 12)) console.log('   · ' + m.getAttribute('property'));

/** src 规则原文（来自 data/sources/book-482/http___www.yjxsw.com.json） */
const RULES: Array<[string, string]> = [
  ['coverUrl', '[property~=image]@content'],
  ['intro', '[property~=desc]@content'],
  ['lastChapter', '[property~=chapter_name]@content'],
];

console.log('\n--- 逐规则 A/B ---');
for (const [field, rule] of RULES) {
  let now: string;
  try {
    now = JSON.stringify(cssGetStringList(rule, [root], env));
  } catch (e) {
    now = 'THROW ' + (e as Error).message;
  }
  // 旧行为等价物：quoteAttrValues(旧) 把 ~= 值加引号后交 nwsapi（`|` 另拆），再取 @content
  const sel = rule.split('@')[0] as string;
  const oldSel = sel.replace(/\[([\w-]+)~=([^\[\]]+)\]/, '[$1~="$2"]');
  let old: string;
  try {
    old = String(root.querySelectorAll(oldSel).length);
  } catch (e) {
    old = 'THROW ' + (e as Error).message;
  }
  console.log(`[${field}] ${rule}`);
  console.log(`   旧（nwsapi 分词语义 ${oldSel}）命中 = ${old}`);
  console.log(`   新（jsoup 正则语义）            = ${now}`);
}
