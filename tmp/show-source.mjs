/**
 * 从运行中的服务取某个源的**完整定义**（规则字段），用于把「实测报错」对到规则原文。
 * 用法：node tmp/show-source.mjs 可乐小说 [字段名过滤...]
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const name = process.argv[2];
const onlyFields = process.argv.slice(3);

const list = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources ?? [];
const hit =
  list.find((s) => s.id === name) ??
  list.find((s) => String(s.name ?? '').includes(name));
if (!hit) {
  console.log(`⚠️ 未找到源：${name}（共 ${list.length} 个）`);
  process.exit(1);
}
console.log(`### ${hit.name}  id=${hit.id}`);
console.log('顶层键:', Object.keys(hit).join(', '));

const SECTIONS = ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore'];
for (const sect of SECTIONS) {
  const r = hit[sect];
  if (!r || typeof r !== 'object') continue;
  console.log(`\n[${sect}]`);
  for (const [k, v] of Object.entries(r)) {
    if (onlyFields.length && !onlyFields.includes(k)) continue;
    console.log(`  ${k} = ${JSON.stringify(String(v)).slice(0, 400)}`);
  }
}
for (const k of ['jsLib', 'header', 'loginUrl', 'loginUi', 'bookSourceComment']) {
  if (hit[k]) console.log(`\n[${k}] ${JSON.stringify(String(hit[k])).slice(0, 300)}`);
}
