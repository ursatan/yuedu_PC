/**
 * 多源简介抽样（⑤ 换行还原 / ④ 标签剥离 的实测证据）。
 * 用法：node tmp/intro-scan.mjs <源名1> <源名2> ...
 */
const BASE = 'http://127.0.0.1:3000';
const names = process.argv.slice(2);
const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources ?? [];
const api = async (b) => {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(90_000),
  });
  return r.json();
};

for (const want of names) {
  const src = all.find((s) => String(s.name ?? '').includes(want));
  if (!src) {
    console.log(`${want.padEnd(16)} → 未找到`);
    continue;
  }
  try {
    const s = await api({ sourceId: src.id, action: 'search', keyword: '剑' });
    const first = (s.items ?? [])[0];
    if (!first) {
      console.log(`${want.padEnd(16)} → 搜索 0 条 ${s.error ? '| ' + String(s.error).slice(0, 40) : ''}`);
      continue;
    }
    const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(first.payload ?? first) });
    const sum = String(d.summary ?? '');
    const rich = /^\s*<(usehtml|md|useweb)>/i.test(sum);
    const tags = rich ? 0 : (sum.match(/<[a-zA-Z/][^>]*>/g) ?? []).length;
    const nl = (sum.match(/\n/g) ?? []).length;
    const ents = (sum.match(/&(nbsp|lrm|emsp|thinsp|zwnj|zwj|#\d+|#x[0-9a-f]+);/gi) ?? []).length;
    console.log(
      `${want.slice(0, 14).padEnd(16)} len=${String(sum.length).padStart(4)} 换行=${String(nl).padStart(2)} 残留标签=${String(tags).padStart(2)} 残留实体=${String(ents).padStart(2)} ${rich ? '[富文本 usehtml/useweb]' : ''} ${d.error ? 'err=' + String(d.error).slice(0, 30) : ''}`,
    );
    if (nl > 0) console.log(`    样例: ${JSON.stringify(sum.slice(0, 110))}`);
  } catch (e) {
    console.log(`${want.padEnd(16)} → 异常 ${String(e.message).slice(0, 50)}`);
  }
}
