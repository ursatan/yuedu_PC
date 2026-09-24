/**
 * #92 取证：把腾讯漫画正文页里 **所有 `eval("…")` 环境探针**收集出来，枚举需要的全局与属性。
 *
 * 为什么要枚举而不是猜：站点把探针结果算进 nonce 表达式，探针只要**抛错**，整条正文规则就失败。
 * 修法必须覆盖**所有**出现过的探针，否则仍是「偶发失败」。
 *
 * 用法：node tmp/probe-92-probes.mjs [抓取次数=30]
 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const URL_ = 'https://ac.qq.com/ComicView/index/id/645164/cid/1';
const N = Number(process.argv[2] ?? 30);

const probes = new Map(); // 探针原文 → 出现次数
let pages = 0;
let nonceWithEval = 0;

for (let i = 0; i < N; i++) {
  try {
    const t = await (
      await fetch(URL_, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) })
    ).text();
    pages++;
    const nonce = t.match(/<script>\s*window.*?=(.*?)\s*<\/script>/)?.[1] ?? '';
    if (/eval\(/.test(nonce)) nonceWithEval++;
    for (const m of nonce.matchAll(/eval\(\s*(["'])((?:\\.|(?!\1)[^\\])*)\1\s*\)/g)) {
      const code = m[2];
      probes.set(code, (probes.get(code) ?? 0) + 1);
    }
  } catch (e) {
    console.log('ERR', String(e.message).slice(0, 60));
  }
}

console.log(`抓取 ${pages} 次；nonce 里含 eval 的 ${nonceWithEval} 次`);
console.log(`\n共 ${probes.size} 种不同探针表达式（按出现次数排序）：`);
const rows = [...probes.entries()].sort((a, b) => b[1] - a[1]);
for (const [code, n] of rows) console.log(`  ${String(n).padStart(3)} ×  eval("${code}")`);

// 归纳需要的全局/属性
const globals = new Map();
for (const [code] of rows) {
  for (const m of code.matchAll(/\b(document|window|navigator|screen|location|history|localStorage|sessionStorage)\b/g)) {
    globals.set(m[1], (globals.get(m[1]) ?? 0) + 1);
  }
}
console.log('\n出现的全局对象：', [...globals.entries()].map(([k, v]) => `${k}(${v})`).join(', ') || '(无)');
const props = new Map();
for (const [code] of rows) {
  for (const m of code.matchAll(/\b(?:document|window|navigator|screen|location)\s*\.\s*([A-Za-z_$][\w$]*)/g)) {
    props.set(m[1], (props.get(m[1]) ?? 0) + 1);
  }
}
console.log('出现的成员：', [...props.entries()].map(([k, v]) => `${k}(${v})`).join(', ') || '(无)');
