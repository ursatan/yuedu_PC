/**
 * ③ ⚡📂️独阅读网「发现页无内容卡片 RULE_PARSE@parse」诊断。
 *
 * 现象：explore 产出的选项值形如 `{{ URL("/bookcity/get_rank_book_list", {…}) }}` ——
 * 是**待展开的模板**（jsLib 里定义了 `function URL(path, searchParams)`）。
 * 本探针按 Web UI 的真实调用形态（`action: 'category'`）逐个试选项，打印错误与请求 URL。
 */
const BASE = 'http://127.0.0.1:3000';
const api = async (b) => {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(90_000),
  });
  return r.json();
};

const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources ?? [];
const src = all.find((s) => String(s.name ?? '').includes('独阅读'));
console.log('源:', src?.name, '|', src?.id);

const home = await api({ sourceId: src.id, action: 'home' });
const g = (home.filters ?? [])[0];
const opts = (g?.options ?? []).filter((o) => String(o.value ?? '').trim() !== '');
console.log('filters:', (home.filters ?? []).length, '| 可选分类:', opts.length);
console.log('前 4 个选项:');
for (const o of opts.slice(0, 4)) {
  console.log(`   name=${JSON.stringify(o.name)} value=${JSON.stringify(String(o.value).slice(0, 110))}`);
}

for (const o of opts.slice(0, 3)) {
  console.log(`\n=== 选中「${o.name}」 ===`);
  const cat = await api({ sourceId: src.id, action: 'category', filters: { [g.key]: o.value }, page: 1 });
  console.log('  items:', (cat.items ?? []).length, '| error:', JSON.stringify(cat.error ?? null).slice(0, 90));
  console.log('  hint:', String(cat.hint ?? '(无)').slice(0, 120));
  if (cat.detail) console.log('  detail:', JSON.stringify(cat.detail).slice(0, 260));
  const first = (cat.items ?? [])[0];
  if (first) console.log('  首条:', JSON.stringify(first).slice(0, 150));
}
