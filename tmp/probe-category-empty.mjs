/**
 * 用户报「该分类没有内容——换一个分类或源」的复现探针（2026-09-24）。
 *
 * ⚠️ 与 `diag-sources.mjs` 的区别：那个走 **search**，而用户报的是**发现页分类**点进去为空。
 * 两条路径的规则不同（`ruleExplore` vs `ruleSearch`），必须按用户的操作复现 ——
 * 历史上就有「探针 action 写错导致误判」的教训（点众阅读那次）。
 *
 * 用法：node tmp/probe-category-empty.mjs '听友M' '盗随动漫' 'GScenes' '华语中文' '茶杯狐狸'
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const wants = process.argv.slice(2);

const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources;
async function run(body) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  return r.json();
}

for (const w of wants) {
  const src = all.find((s) => String(s.name).includes(w));
  console.log('\n' + '='.repeat(78));
  if (!src) {
    console.log(`【${w}】(未找到该源)`);
    continue;
  }
  console.log(`【${src.name}】 kind=${src.kind} id=${src.id}`);
  let home;
  try {
    home = await run({ sourceId: src.id, action: 'home' });
  } catch (e) {
    console.log('  home 抛错:', String(e.message).slice(0, 90));
    continue;
  }
  const g = (home.filters ?? [])[0];
  const opts = (g?.options ?? []).filter((o) => o.value && !o.header);
  console.log(
    `  发现页 home → items=${(home.items ?? []).length} | filters=${(home.filters ?? []).length}` +
      ` | 首个 filter「${g?.name ?? '-'}」选项=${(g?.options ?? []).length}（可用 ${opts.length}）` +
      ` | hint=${JSON.stringify(home.hint ?? null).slice(0, 60)}`,
  );
  if (home.error) console.log('  home.error =', JSON.stringify(home.error).slice(0, 160));
  // 逐个试前 3 个分类（用户说「换一个分类」也不行 ⇒ 多看几个才有说服力）
  for (const o of opts.slice(0, 3)) {
    try {
      const cat = await run({ sourceId: src.id, action: 'category', filters: { [g.key]: o.value }, page: 1 });
      console.log(
        `    分类「${o.name}」→ items=${(cat.items ?? []).length}` +
          ` | hint=${JSON.stringify(cat.hint ?? null).slice(0, 70)}` +
          (cat.error ? ` | error=${JSON.stringify(cat.error).slice(0, 90)}` : ''),
      );
      const f = (cat.items ?? [])[0];
      if (f) console.log(`       首条: ${JSON.stringify(f.title)} | payload=${JSON.stringify(f.payload).slice(0, 110)}`);
    } catch (e) {
      console.log(`    分类「${o.name}」抛错: ${String(e.message).slice(0, 80)}`);
    }
  }
}
