/**
 * jsoup 属性选择器 语料扫描器（类BP / 类BQ / 类BR 的量级实测工具）
 *
 * 为什么要有它：统计「某类选择器写法在语料里有多少处」时，**raw 文本 grep 会大面积假阳性**
 * ——规则本身就是 JSON 字符串，`[{...}]` 这类 JSON 数组/模板会被当成属性选择器。
 * 本项目已因此被带偏过一次（0m 条：`'"body":{'` 假阳性 148 文件）。
 * ⇒ 纪律：**先把源 JSON.parse，再在字符串叶子节点上匹配**。
 *
 * 用法：
 *   node scripts/scan-jsoup-attr-sel.mjs [源目录] [--op=~=] [--upper] [--dump]
 *     --op=<op>   只看某个算符（= ^= $= *= ~= !=）
 *     --upper     只列「值含大写 / 值需 trim」的候选（类BR 用）
 *     --dump      打印全部命中的选择器（会很长）
 *
 * 判据出处（上游 jsoup 1.16.2，均逐字核实）：
 *   · 键语法 = QueryParser.AttributeKeyPattern `((?:\w+:)?[\w-]+)`
 *   · `~=` = Evaluator.AttributeWithValueMatching → pattern.matcher(attr).find()（正则、区分大小写、不 trim）
 *   · `!=` = AttributeWithValueNot → !value.equalsIgnoreCase(attr)（**不查 hasAttr**）
 *   · `=`  = hasAttr && value.equalsIgnoreCase(attr.trim())
 *   · `^=`/`$=`/`*=` → hasAttr && lowerCase(attr).startsWith/endsWith/contains(value)，不 trim
 *   · AttributeKeyPair：key/value 均 normalize = lowerCase(trim())；值首尾成对引号会被剥离
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const onlyOp = argv.find((a) => a.startsWith('--op='))?.slice(5);
const DIR = argv.find((a) => !a.startsWith('--')) ?? 'data/sources/book-482';

/** 递归收集所有字符串叶子（对象键不算，避免键名误伤） */
function walkStrings(v, out) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) walkStrings(x, out);
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) walkStrings(v[k], out);
  return out;
}

// 键按上游 AttributeKeyPattern；值取到下一个 ] 为止（不含嵌套）
const SEL_RE = /\[((?:\w+:)?[\w-]+)\s*(~=|\^=|\$=|\*=|=|!=)\s*([^\]]*)\]/g;

const byOp = {};
const dropReasons = {};
const hits = [];
let files = 0;
const bump = (o, k) => { o[k] = (o[k] ?? 0) + 1; };

for (const f of readdirSync(DIR)) {
  if (!f.endsWith('.json')) continue;
  files++;
  let src;
  try { src = JSON.parse(readFileSync(join(DIR, f), 'utf8')); } catch { continue; }
  for (const s of walkStrings(src, [])) {
    if (!s.includes('[')) continue;
    SEL_RE.lastIndex = 0;
    let m;
    while ((m = SEL_RE.exec(s))) {
      const [, key, op, rawVal] = m;
      if (onlyOp && op !== onlyOp) continue;
      let val = rawVal;
      const q = val[0];
      const isLit = (q === '"' || q === "'") && val.length > 1 && val.endsWith(q);
      if (isLit) val = val.slice(1, -1);

      // 噪声（剥离引号之后再判）：JSON 数组/模板、嵌套括号、超长
      if (/[{}\n"']/.test(val)) { bump(dropReasons, '含 {} " \' 或换行'); continue; }
      if (val.includes('[')) { bump(dropReasons, '嵌套括号'); continue; }
      if (val.length > 80) { bump(dropReasons, '值过长'); continue; }

      const b = (byOp[op] ??= { total: 0, upperVal: 0, spaceVal: 0, upperKey: 0 });
      b.total++;
      const upper = /[A-Z]/.test(val);
      const space = val !== val.trim();
      if (upper) b.upperVal++;
      if (/[A-Z]/.test(key)) b.upperKey++;
      // jsoup: trimValue=true 的算符（= != *=）会 trim；^=/$= 仅非引号才 trim
      const trims = op === '=' || op === '!=' || op === '*=' ? true : !isLit;
      if (space && trims) b.spaceVal++;
      hits.push({ f: f.replace('.json', ''), op, key, isLit, upper, space, sel: m[0] });
    }
  }
}

const ORDER = ['=', '~=', '$=', '*=', '^=', '!='];
console.log(`雷达：${DIR}  文件 ${files}\n`);
console.log('算符  总数   值含大写   值需trim   属性名含大写');
for (const op of ORDER) {
  const b = byOp[op];
  if (!b) continue;
  console.log(
    `${op.padEnd(4)} ${String(b.total).padStart(5)} ${String(b.upperVal).padStart(9)}` +
    ` ${String(b.spaceVal).padStart(10)} ${String(b.upperKey).padStart(12)}`,
  );
}
console.log('\n丢弃(噪声):', dropReasons);

// 类BP：值里含 CSS 非法字符（jsoup 原样放行 / CSS 会抛 Invalid selector）
// 注意排除 ~= / != —— 它们已被 jsoup-select 的 JS 过滤器接管，不会走到 CSS，不计入类BP
// ⚠️ 口径：这是**语料面**（有多少处这么写），不是「坏了多少处」。
//    实际是否炸取决于是不是走 `doc.select()` 的 Elements 桥（CSS 路径早有 quoteAttrValues 保护）；
//    修复前实测只有 2 源真炸（📘哔哩轻小说 / 📂就去看网），本质检出的 43 处 / 13 源是**候选面**。
const CSS_UNSAFE_RE = /[:$#@\s|]/;
const cssUnsafe = hits.filter((x) => {
  if (x.op === '~=' || x.op === '!=') return false;
  if (x.isLit) return false; // 已带引号，CSS 合法
  const val = x.sel.slice(x.sel.indexOf('=') + 1, -1);
  return CSS_UNSAFE_RE.test(val);
});
console.log(
  `\n【类BP 候选（语料面，非"坏了多少处"）】值未加引号且含 CSS 非法字符：` +
  `${cssUnsafe.length} 处 / ${new Set(cssUnsafe.map((x) => x.f)).size} 源`,
);
for (const x of cssUnsafe.slice(0, 8)) console.log(`   ${x.f}  →  ${x.sel}`);

// 类BQ：~= / != 全是 jsoup 专有语义
const bq = hits.filter((x) => x.op === '~=' || x.op === '!=');
console.log(`【类BQ】~= / !=：${bq.length} 处（jsoup 专有语义，CSS 下必然错）`);

// 类BR：=/^=/$=/*= 且值含大写或需 trim
const br = hits.filter((x) => ['=', '^=', '$=', '*='].includes(x.op) && (x.upper || x.space));
console.log(`\n【类BR 候选】值含大写/需 trim：${new Set(br.map((x) => x.f)).size} 源 / ${br.length} 处`);
for (const x of br) console.log(`   [${x.op}] ${x.f}  →  ${x.sel}`);

if (flags.has('--dump')) {
  console.log('\n--- 全部命中 ---');
  for (const x of hits) console.log(`[${x.op}] ${x.f}  →  ${x.sel}`);
}
