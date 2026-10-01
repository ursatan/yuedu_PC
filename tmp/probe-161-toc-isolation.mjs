/**
 * `#161` 端到端复核探针 —— **目录失败隔离**（真 Linpx 源 + 真站点）。
 *
 * ## 要证明的三件事
 *  ① **目标**：系列书（目录阶段抛 Typeerror）⇒ 详情字段**保住** + `tocError` **有值** +
 *     `error`（整条 RULE_PARSE）**消失**。
 *  ② **防空转**：单篇书（目录正常）⇒ `chapters > 0` 且 **没有** `tocError` ——
 *     证明「这条路径本来是通的」，不是「反正都拿不到」。
 *  ③ **A/B**：同一组请求打到「改动前」bundle 时，系列书应当是 `error=RULE_PARSE` + 字段全空。
 *
 * 用法：
 *   BASE=http://127.0.0.1:3407 node tmp/probe-161-toc-isolation.mjs
 * 前置：临时实例必须 `YUEDU_KV_FILE=<kv.json 副本>` 做种（Linpx 的 `util` 是持久源变量，
 *      全新数据目录没有它 ⇒ 连搜索都 RULE_PARSE）。
 */
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3407').replace(/\/$/, '');
const KW = process.env.KW ?? '剑';
const N = Number(process.env.N ?? 10);

const post = (p, b, ms = 240000) =>
  fetch(BASE + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  }).then((r) => r.json());

const cut = (s, n = 46) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

async function main() {
  console.log(`#161 目录失败隔离 · 端到端 → ${BASE}\n`);

  const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources ?? [];
  const src = all.find((s) => String(s.name ?? '').includes('Linpx'));
  if (!src) { console.log('没找到 Linpx 源，终止'); process.exit(1); }
  console.log(`源：${src.name}（id=${src.id}）`);

  /* ⓪ 前置自检：搜索能出结果，否则结论作废（多为缺 source-var:util） */
  const probe = await post('/api/run', { sourceId: src.id, action: 'search', keyword: KW });
  const items = (probe.items ?? []).slice(0, N);
  console.log(`\n【⓪】搜索 items=${items.length}  err=${JSON.stringify(probe.error ?? null)}`);
  if (!items.length) {
    console.log('    ⚠️ 搜索为空 ⇒ 先确认 YUEDU_KV_FILE 带没带 source-var:util');
    process.exit(0);
  }

  /* ① 逐项 detail */
  console.log(`\n【①】逐项 detail（前 ${items.length} 项）`);
  console.log('     ' + '书名'.padEnd(22) + '| error          | 书名? | 字数   | 章 | tocError');
  console.log('     ' + '-'.repeat(104));

  let target = 0;   // 系列：tocError 有值 + 字段保住（#161 修复后应 >0）
  let normal = 0;   // 单篇：chapters>0 且无 tocError（防空转）
  let beforeStyle = 0; // 整条 RULE_PARSE + 字段全空（修复前形态）

  for (const it of items) {
    const payload = it.payload ?? {};
    const d = await post('/api/run', { sourceId: src.id, action: 'detail', id: JSON.stringify(payload) });
    const title = d.title ?? '';
    const wc = d.meta?.['字数'] ?? '';
    const ch = (d.chapters ?? []).length;
    const err = d.error ? String(d.error) : '';
    const toc = d.tocError ? String(d.tocError) : '';

    if (toc && title) target++;
    if (ch > 0 && !toc) normal++;
    if (err && !title && !wc) beforeStyle++;

    console.log(
      `     ${cut(payload.name, 20).padEnd(22)}| ${cut(err, 14).padEnd(14)} | ` +
        `${(title ? '有' : '空').padEnd(5)} | ${cut(wc, 6).padEnd(6)} | ${String(ch).padStart(2)} | ${cut(toc, 44)}`,
    );
  }

  /* ② 判据 */
  console.log('\n【②】判据');
  console.log(`     ① 目标（tocError 有值 + 书名保住）      ：${target}   ← #161 修复后应 > 0`);
  console.log(`     ② 防空转（chapters>0 且无 tocError）    ：${normal}   ← 应 > 0（证明正常路径本来是通的）`);
  console.log(`     ③ 修复前形态（RULE_PARSE + 字段全空）   ：${beforeStyle}  ← 修复后应为 0`);
  const ok = normal > 0 && beforeStyle === 0;
  console.log(
    ok
      ? `     ⇒ ${target > 0 ? '✅ **目标达成**：目录炸了不再吞详情字段，且正常路径照旧' : '🟡 **部分**：未见系列样本（站点侧今天可能没有系列可测），但正常路径与「不再整条 RULE_PARSE」均成立'}`
      : '     ⇒ ❌ 未通过：正常路径不通或仍出现整条 RULE_PARSE',
  );
}

main().catch((e) => { console.error('探针异常：', e); process.exit(1); });
