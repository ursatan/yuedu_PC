/**
 * 发现页（home → 分类 → 分类内容）验证：**不依赖 src.enabled 字段**。
 *
 * `tmp/diag-sources.mjs` 的发现段有 `src.enabled` 门控，而导入源在 `/api/sources` 里
 * 可能没有 enabled 字段 → 会被静默跳过（0ms）。本脚本直接打 `/api/run`。
 *
 * 用法：node tmp/diag-home.mjs <源名片段> [...]
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources;
const targets = [];
for (const w of process.argv.slice(2)) {
  const hit = all.find((s) => s.id === w) ?? all.find((s) => (s.name ?? '').includes(w));
  if (hit) targets.push(hit);
  else console.log(`⚠️ 找不到源：${w}`);
}
const clip = (s, n = 150) => {
  const t = String(s ?? '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…(${t.length})` : t;
};
async function api(body, ms = 90_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  const j = await r.json();
  if (j.error) console.log(`   error=${j.error}${j.detail?.input ? ` | input=${clip(j.detail.input, 180)}` : ''}`);
  return j;
}
for (const s of targets) {
  console.log(`\n【${s.name}】`);
  const home = await api({ sourceId: s.id, action: 'home' }).catch((e) => ({ __e: e }));
  const filters = home?.filters ?? [];
  const opts = filters[0]?.options ?? [];
  console.log(`  分类条：${opts.length} 项`);
  const names = opts.slice(0, 6).map((o) => o.name);
  if (names.length) console.log(`   前 6=${clip(JSON.stringify(names), 200)}`);
  const bad = opts.find((o) => String(o.name ?? '').startsWith('ERROR'));
  if (bad) console.log(`   ⚠️ ERROR 分类：${clip(bad.name, 200)}`);
  const target = opts.find((o) => !String(o.name).startsWith('ERROR') && o.value);
  if (!target) {
    console.log('   （无可点分类）');
    continue;
  }
  console.log(`  点击「${clip(target.name, 30)}」→`);
  const cat = await api({
    sourceId: s.id,
    action: 'category',
    filters: { explore: String(target.value) },
    page: 1,
  }).catch((e) => ({ __e: e }));
  console.log(`   items=${(cat?.items ?? []).length}${cat?.hint ? ` | hint=${clip(cat.hint, 120)}` : ''}`);
  if (cat?.items?.[0]) console.log(`   首项=${clip(cat.items[0].title, 60)}`);
}
