/**
 * 批量核对「发现页」实测清单里报错的源：对每个源跑 action=home，只输出**分类数或错误原文**。
 * 目的：把用户的主观描述变成可复核的客观结果（修复前/后对照）。
 *
 * 用法：node tmp/check-explore.mjs <源id或名称片段> [更多...]
 */
const BASE = 'http://127.0.0.1:3000';
const CONC = Number(process.env.CONC ?? 2);

const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources;
const wanted = process.argv.slice(2);
const targets = [];
for (const w of wanted) {
  const hit = all.find((s) => s.id === w) ?? all.find((s) => (s.name ?? '').includes(w));
  if (hit) targets.push(hit);
  else console.log(`⚠️ 找不到源：${w}`);
}

console.log(`待测 ${targets.length} 个源，并发 ${CONC}\n`);
const rows = [];

async function run(one) {
  const t0 = Date.now();
  let out;
  try {
    const r = await fetch(`${BASE}/api/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId: one.id, action: 'home' }),
      signal: AbortSignal.timeout(60_000),
    });
    out = await r.json();
  } catch (e) {
    rows.push({ name: one.name, verdict: `请求失败 ${String(e?.name ?? e)}`, ms: Date.now() - t0 });
    return;
  }
  const ms = Date.now() - t0;
  const opts = (out.filters ?? []).flatMap((f) => f.options ?? []);
  const errs = opts.filter((o) => String(o.name ?? '').startsWith('ERROR:')).map((o) => o.name);
  let verdict;
  if (errs.length) verdict = errs[0].slice(0, 90);
  else if (opts.length) verdict = `✅ 分类 ${opts.length}`;
  else verdict = `⚠️ 无分类（hint=${String(out.hint ?? out.error ?? '').slice(0, 50)}）`;
  rows.push({ name: one.name, verdict, ms, items: (out.items ?? []).length });
}

const queue = [...targets];
await Promise.all(
  Array.from({ length: Math.min(CONC, queue.length) }, async () => {
    while (queue.length) await run(queue.shift());
  }),
);

for (const r of rows.sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
  console.log(`  ${String(r.name).padEnd(24)} ${String(r.ms).padStart(6)}ms  ${r.verdict}`);
}
