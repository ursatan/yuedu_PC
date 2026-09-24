/**
 * 内存归因探针：逐源跑 search→detail→content，每源前后各读一次 `/api/diag` 的 `mem`，
 * 打印 **ΔheapUsed / 峰值 / 目录章数 / 正文段数**。用来回答：
 *   「614 源里究竟是哪一个（或哪几个）把服务端堆顶到 4GB 上限、导致 OOM？」
 *
 * 用法（服务端必须在跑）：
 *   node tmp/probe-mem-culprit.mjs 280 360        # 只跑全局第 280~359 个源
 *
 * 判定：某源跑完 Δ 很大（几百 MB~数 GB）且**不回落** ⇒ 它就是凶手（活对象没释放）。
 *      若服务端在该源之后失联 ⇒ 也说明是它（探针会打印 ★ 行并停止）。
 * 关键词口径与 scripts/baseline.mjs 一致（读源文件/overlay 的 `ruleSearch.checkKeyWord`）。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://127.0.0.1:3000';
const START = Number(process.argv[2] ?? 280);
const END = Number(process.argv[3] ?? 360);

/* ── 关键词表（与 baseline.mjs 同口径，保证「喂给源的搜词」一致）── */
function keywordMap() {
  const m = new Map();
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        const kw = j?.ruleSearch?.checkKeyWord;
        if (typeof kw === 'string' && kw) m.set(f.replace(/\.json$/, ''), kw);
      } catch {
        /* 跳过坏文件 */
      }
    }
  }
  try {
    const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
    for (const s of ov.sources ?? []) {
      const kw = s?.raw?.ruleSearch?.checkKeyWord;
      if (s?.id && typeof kw === 'string' && kw) m.set(s.id, kw);
    }
  } catch {
    /* 无 overlay */
  }
  return m;
}
const KW = keywordMap();

const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources;
const targets = all.filter((s) => s.engine === 'legado' || !s.engine);
console.log(`源总数 ${all.length} → legado 目标 ${targets.length}；本次区间 [${START}, ${END})`);

async function mem() {
  try {
    const d = await (await fetch(`${BASE}/api/diag`, { signal: AbortSignal.timeout(5000) })).json();
    return d.mem;
  } catch {
    return null;
  }
}
async function run(body, ms = 90_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  return await r.json();
}

console.log('  idx | name                   | heapUsed      Δ      | peak  | search/detail/content');
console.log('------+------------------------+-----------------------+-------+----------------------');
for (let i = START; i < END; i++) {
  const s = targets[i];
  if (!s) break;
  const b = await mem();
  if (!b) {
    console.log(`★ 服务端在第 ${i} 个之前就失联了 —— 上一个源「${targets[i - 1]?.name}」是凶手（或凶手之一）`);
    break;
  }
  const kw = KW.get(s.id) ?? '剑';
  // 清零堆峰值 → 跑完读到的 peak 就是**这一个源**造成的峰值
  // （峰值是服务端全局累积的，不清零就会被前一个高值盖住）
  await fetch(`${BASE}/api/diag?reset=1`).catch(() => {});
  let ns = 0;
  let ch = 0;
  let paras = -1;
  let err = '';
  try {
    const sr = await run({ sourceId: s.id, action: 'search', keyword: kw });
    ns = (sr.items ?? []).length;
    err = sr?.error ? String(sr.error).slice(0, 40) : '';
    const it = (sr.items ?? [])[0];
    if (it) {
      const d = await run({ sourceId: s.id, action: 'detail', id: JSON.stringify(it.payload ?? {}) });
      ch = (d?.chapters ?? []).length;
      const c0 = (d?.chapters ?? [])[0];
      if (c0) {
        const c = await run({ sourceId: s.id, action: 'content', id: JSON.stringify(c0.payload ?? {}) });
        paras = (c?.paragraphs ?? []).length;
      }
    }
  } catch (e) {
    err = `THROW:${String(e.message).slice(0, 40)}`;
  }
  const a = await mem();
  const delta = a ? a.heapUsedMB - b.heapUsedMB : 'DEAD';
  console.log(
    `${String(i).padStart(5)} | ${String(s.name).slice(0, 22).padEnd(22)} | ` +
      `${String(b.heapUsedMB).padStart(5)}→${a ? String(a.heapUsedMB).padStart(5) : ' DEAD'} (Δ${String(delta).padStart(4)}) | ` +
      `${String(a?.peakHeapUsedMB ?? '-').padStart(5)} | n=${ns} ch=${ch} paras=${paras} ${err}`,
  );
  if (!a || Number(delta) > 500) {
    console.log(`★★ 重点嫌疑：第 ${i} 个「${s.name}」—— 增量 ${delta}MB${a ? '' : '（服务端随后失联）'}`);
    if (!a) break;
  }
}
console.log('（区间跑完）');
