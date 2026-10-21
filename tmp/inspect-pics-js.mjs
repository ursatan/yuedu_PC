// 找 boodo reader-pics.js 的图片接口（只读）
const u = process.argv[2];
const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone)' } });
const t = await r.text();
console.log('HTTP', r.status, 'len', t.length);
for (const re of [
  /["'`][^"'`]{0,120}(?:\/api|\/chapter|\/pic|\/json|\/ajax)[^"'`]{0,120}["'`]/gi,
  /url\s*[:=]\s*[^;\n]{0,140}/gi,
  /xhrJson\s*\([^)]{0,160}/gi,
]) {
  const m = [...t.matchAll(re)];
  console.log('\n### 模式命中', m.length);
  for (const x of m.slice(0, 10)) console.log('  ', JSON.stringify(x[0]).slice(0, 200));
}
console.log('\n--- 前 800 字 ---\n' + t.slice(0, 800));
