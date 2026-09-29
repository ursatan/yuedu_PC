/**
 * #147 Linpx 定性探针（终版）—— **引擎结果 vs 独立预言机，逐项对照**
 *
 * ## 前置（否则会得出错误结论）
 * Linpx 的规则依赖**持久源变量** `util`（由 `loginCheckJs` 里 `java.put("util", …)` 写入，
 * 见 `data/kv.json` 的 `source-var:https___furrynovel.ink`，6644 字符）。
 * **全新临时数据目录没有它 ⇒ 连搜索都会 `RULE_PARSE`**（我踩过一次）。
 * ⇒ 必须用 `YUEDU_KV_FILE=<kv.json 副本>` 做种：
 *     cp data/kv.json <tmp>/kv.json && YUEDU_KV_FILE=<tmp>/kv.json …
 *
 * ## 判据
 * 对搜索出来的每一本，同时看两侧：
 *   · **引擎** `action:'detail'` → `error` / `chapters` 数
 *   · **预言机** 直接 `GET api.linpx.ink/pixiv/novel/<id>/cache` → 是否 `{"error":true}`
 * 若「预言机可用 ⇒ 引擎通」且「预言机 error ⇒ 引擎挂」，则是**站点侧数据不可用**（源侧健壮性不足）；
 * 若「预言机可用但引擎仍挂」，那才是**我方缺陷**。
 *
 * 用法（**默认打你日常那个实例 http://127.0.0.1:3000**，直接回车跑）：
 *     node scripts/probe-147-linpx-detail.mjs
 * 我自测时用 `BASE=http://127.0.0.1:3407 …` 指到临时实例（不占你的 3000）。
 *
 * ⚠️ 前置：必须用 `YUEDU_KV_FILE=<kv.json 副本>` 做种 —— Linpx 的 `util` 是**持久源变量**，
 *    全新临时数据目录没有它 ⇒ 连搜索都会 RULE_PARSE（踩过一次）。
 *    **跑你日常的 3000 时不用管这条**（那份数据目录里本来就有 `util`）。
 *
 * 同批另有两个一次性诊断脚本（留在 `tmp/`，未入库）：
 * `probe-147b-oracle.mjs`（同一 id 换 UA / 加头 / 网页版对照）·
 * `probe-147c-single.mjs`（从**能用的端点**取新鲜 id，再测单篇端点）。
 */
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const KW = process.env.KW ?? '剑';
const N = Number(process.env.N ?? 8);

const post = (p, b, ms = 180000) =>
  fetch(BASE + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(ms),
  }).then((r) => r.json());

/** 独立预言机：直接打单篇接口（不经引擎） */
async function oracle(id) {
  const url = `https://api.linpx.ink/pixiv/novel/${id}/cache`;
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14)', Accept: 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    const body = await r.text();
    let j = null;
    try { j = JSON.parse(body); } catch { /* 保留原文 */ }
    const ok = !!(j && !j.error);
    return { status: r.status, len: body.length, ok, hasContent: typeof j?.content === 'string', note: ok ? `content=${String(j.content ?? '').length}字` : '**error=true**' };
  } catch (e) {
    return { status: 0, len: 0, ok: false, hasContent: false, note: `ERR ${e.message}` };
  }
}

async function main() {
  console.log(`Linpx 定性（引擎 vs 预言机）→ ${BASE}\n`);

  const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources ?? [];
  const src = all.find((s) => String(s.name ?? '').includes('Linpx'));
  if (!src) { console.log('没找到 Linpx 源，终止'); process.exit(1); }
  console.log(`源：${src.name}（id=${src.id}）`);

  /* ⓪ 前置自检：源变量 util 是否就位（缺失会让搜索也挂，结论作废） */
  const probe = await post('/api/run', { sourceId: src.id, action: 'search', keyword: KW });
  const items = probe.items ?? [];
  console.log(`\n【⓪】搜索 items=${items.length}  err=${JSON.stringify(probe.error ?? null)}`);
  if (!items.length) {
    console.log('    ⚠️ 搜索为空 ⇒ **先确认 YUEDU_KV_FILE 是否带了 source-var:util**（临时数据目录缺它会全阶段失败）');
    process.exit(0);
  }

  /* ① 逐项对照 */
  const take = items.slice(0, N);
  console.log(`\n【①】逐项对照（前 ${take.length} 项）`);
  console.log('     书名'.padEnd(30) + '| 引擎 err      | 章节 | 预言机');
  console.log('     ' + '-'.repeat(88));

  let engineFailOracleOk = 0; // ← 若 >0 才是我方缺陷
  let engineOkOracleOk = 0;
  let oracleErr = 0;

  for (const it of take) {
    const payload = it.payload ?? {};
    const id = String(payload.bookUrl ?? '').match(/(\d+)/)?.[1] ?? '';
    const d = await post('/api/run', { sourceId: src.id, action: 'detail', id: JSON.stringify(payload) });
    const ch = (d.chapters ?? []).length;
    const engErr = d.error ? String(d.error).slice(0, 12) : '无';
    const or = id ? await oracle(id) : { ok: false, note: '(无 id)' };

    if (or.ok && d.error) engineFailOracleOk++;
    if (or.ok && !d.error) engineOkOracleOk++;
    if (!or.ok) oracleErr++;

    console.log(
      `     ${String(payload.name ?? '').slice(0, 26).padEnd(28)}| ${engErr.padEnd(14)}| ${String(ch).padStart(4)} | ${id.padEnd(9)} ${or.note}`,
    );
  }

  /* ② 结论口径 */
  console.log('\n【②】结论口径');
  console.log(`     预言机可用且引擎通：${engineOkOracleOk}`);
  console.log(`     预言机可用但引擎挂：${engineFailOracleOk}   ← **>0 才说明是我方缺陷**`);
  console.log(`     预言机本身 error  ：${oracleErr}`);
  console.log(
    engineFailOracleOk === 0
      ? '     ⇒ ✅ **引擎对「站点有数据」的书是通的**；失败只发生在站点返回 `{"error":true}` 的书上 ⇒ 归**站点侧数据不可用 + 源侧未兜住 error 分支**'
      : '     ⇒ ❌ **存在「站点有数据但引擎仍挂」的书** ⇒ 需继续查我方封装',
  );
}

main().catch((e) => { console.error('探针异常：', e); process.exit(1); });
