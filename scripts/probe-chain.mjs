/**
 * 全链路成功率探测（回答「引擎面齐了，真实源到底跑得通多少」）。
 *
 * 对每个抽样源跑两条链，逐段记 ok/失败原因：
 *   链 A（搜索）：search → items[0] → detail → chapters[0] → content
 *   链 B（发现）：home → 第一个可点分类 → category → items[0] → detail → chapters[0] → content
 *
 * 搜索关键词优先用源自己的 `checkKeyWord`（Legado 校验语义），缺省回退 `我的`
 * —— 用统一关键词会把「源没有这本书」误判成「源坏了」。
 *
 * 用法：node scripts/probe-chain.mjs [样本数] [并发数]
 *   默认 50 源 / 并发 10。只读，不改任何源。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'http://127.0.0.1:3000';
const SAMPLE = Number(process.argv[2] ?? 50);
const CONC = Number(process.argv[3] ?? 10);
const T = 12_000;
const BOOK_DIR = 'apps/desktop/book-482';

/** 与 engine/hub 的 safeSourceId 同规则：非 [A-Za-z0-9_.-] 逐字符换 _ */
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');

/** 读语料，拿 bookSourceUrl → {id, checkKeyWord} */
function loadCorpus() {
  const map = new Map();
  for (const f of readdirSync(BOOK_DIR)) {
    if (!f.endsWith('.json')) continue;
    try {
      const d = JSON.parse(readFileSync(join(BOOK_DIR, f), 'utf-8'));
      if (!d.bookSourceUrl) continue;
      map.set(safeId(d.bookSourceUrl), { kw: String(d.ruleSearch?.checkKeyWord ?? '').trim() || '我的' });
    } catch { /* 跳过坏文件 */ }
  }
  return map;
}

const corpus = loadCorpus();

async function run(sourceId, action, body = {}) {
  try {
    const r = await fetch(`${BASE}/api/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sourceId, action, ...body }),
      signal: AbortSignal.timeout(T),
    });
    const j = await r.json();
    if (!r.ok || j.error) return { ok: false, err: String(j.error ?? r.status).slice(0, 60) };
    return { ok: true, j };
  } catch (e) {
    return { ok: false, err: String(e?.name === 'TimeoutError' ? 'TIMEOUT' : e).slice(0, 60) };
  }
}

/** 链 A：搜索 → 详情 → 目录 → 正文 */
async function chainSearch(s, kw) {
  const out = { search: null, detail: null, toc: null, content: null };
  const r1 = await run(s.id, 'search', { keyword: kw });
  const items = r1.ok ? (r1.j.items ?? []) : [];
  if (!items.length) { out.search = r1.ok ? 'EMPTY' : r1.err; return out; }
  out.search = 'ok';
  const r2 = await run(s.id, 'detail', { id: JSON.stringify(items[0].payload) });
  const chs = r2.ok ? (r2.j.chapters ?? []) : [];
  if (!chs.length) { out.detail = r2.ok ? 'EMPTY' : r2.err; return out; }
  out.detail = 'ok';
  const ch0 = chs.find((c) => !c.isVolume && c.payload) ?? chs[0];
  const r3 = await run(s.id, 'content', { id: JSON.stringify(ch0.payload) });
  const txt = r3.ok ? String(r3.j.content?.text ?? r3.j.paragraphs?.join('') ?? '') : '';
  out.toc = 'ok';
  out.content = r3.ok ? (txt.length >= 50 ? 'ok' : 'EMPTY') : r3.err;
  return out;
}

/** 链 B：发现 → 分类 → 详情 → 目录 → 正文 */
async function chainExplore(s) {
  const out = { home: null, category: null, detail: null, content: null };
  const r1 = await run(s.id, 'home');
  if (!r1.ok) { out.home = r1.err; return out; }
  const opts = (r1.j.filters ?? []).flatMap((g) => (g.options ?? []).map((o) => ({ ...o, gk: g.key })));
  const pick = opts.find((o) => o.value && !o.header && (!o.kind || o.kind === 'url'));
  if (!pick) { out.home = 'EMPTY'; return out; }
  out.home = 'ok';
  const r2 = await run(s.id, 'category', { filters: { [pick.gk]: pick.value } });
  const items = r2.ok ? (r2.j.items ?? []) : [];
  if (!items.length) { out.category = r2.ok ? 'EMPTY' : r2.err; return out; }
  out.category = 'ok';
  const r3 = await run(s.id, 'detail', { id: JSON.stringify(items[0].payload) });
  const chs = r3.ok ? (r3.j.chapters ?? []) : [];
  if (!chs.length) { out.detail = r3.ok ? 'EMPTY' : r3.err; return out; }
  out.detail = 'ok';
  const ch0 = chs.find((c) => !c.isVolume && c.payload) ?? chs[0];
  const r4 = await run(s.id, 'content', { id: JSON.stringify(ch0.payload) });
  const txt = r4.ok ? String(r4.j.content?.text ?? r4.j.paragraphs?.join('') ?? '') : '';
  out.content = r4.ok ? (txt.length >= 50 ? 'ok' : 'EMPTY') : r4.err;
  return out;
}

async function main() {
  const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources
    .filter((s) => s.state.enabled && s.state.searchEnabled);
  // 均匀抽样（跨整个语料，避免只抽到某一类）
  const step = Math.max(1, Math.floor(all.length / SAMPLE));
  const sample = all.filter((_, i) => i % step === 0).slice(0, SAMPLE);
  console.log(`启用书源 ${all.length}，均匀抽样 ${sample.length}，并发 ${CONC}`);
  console.log('ℹ️ Phase 0.1 后：含 java.ajax 的脚本（含用 jsoup 的）已进 worker 池，宿主事件循环不再被 curl 阻塞。');
  console.log('   若仍见大量 TIMEOUT，先量事件循环（node tmp/stall-test.mjs N 秒）确认是否为自伤，再归因到站点慢/死。');

  const results = [];
  let i = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < sample.length) {
      const s = sample[i++];
      const kw = corpus.get(s.id)?.kw ?? '我的';
      const [A, B] = [await chainSearch(s, kw), await chainExplore(s)];
      results.push({ name: s.name || s.id, id: s.id, A, B });
      process.stdout.write(`\r已探测 ${results.length}/${sample.length}`);
    }
  }));
  console.log('\n');

  const rate = (f) => Math.round((results.filter(f).length / results.length) * 100);
  const stage = (k, chain) => rate((r) => r[chain][k] === 'ok');

  console.log('=== 链 A：搜索 → 阅读 ===');
  console.log(`  搜索有结果      ${stage('search', 'A')}%`);
  console.log(`  详情+目录可用   ${rate((r) => r.A.search === 'ok' && r.A.detail === 'ok')}%`);
  console.log(`  正文可取        ${rate((r) => r.A.content === 'ok')}%`);

  // 链 B 的分母要剔除「源本身没开发现」（exploreEnabled=false 是源侧配置，不是失败）
  const withExplore = results.filter((r) => r.B.home !== 'SOURCE_DISABLED@validate: exploreEnabled');
  const brate = (f) => Math.round((withExplore.filter(f).length / Math.max(1, withExplore.length)) * 100);
  console.log('\n=== 链 B：发现 → 阅读（分母=开启发现的源，已剔除源侧关闭发现的）===');
  console.log(`  样本 / 其中开启发现：${results.length} / ${withExplore.length}`);
  console.log(`  发现页有分类    ${brate((r) => r.B.home === 'ok')}%`);
  console.log(`  分类有内容      ${brate((r) => r.B.category === 'ok')}%`);
  console.log(`  详情+目录可用   ${brate((r) => r.B.category === 'ok' && r.B.detail === 'ok')}%`);
  console.log(`  正文可取        ${brate((r) => r.B.content === 'ok')}%`);

  console.log('\n=== 失败原因分布（前 12）===');
  const tally = {};
  for (const r of results) {
    for (const [chain, o] of [['A', r.A], ['B', r.B]]) {
      for (const [k, v] of Object.entries(o)) {
        if (v && v !== 'ok' && v !== 'EMPTY') tally[`${chain}.${k}: ${v}`] = (tally[`${chain}.${k}: ${v}`] ?? 0) + 1;
      }
    }
  }
  for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${String(v).padStart(3)}  ${k}`);

  console.log('\n=== 两条链都完整跑通的源 ===');
  const both = results.filter((r) => r.A.content === 'ok' && r.B.content === 'ok');
  const onlyA = results.filter((r) => r.A.content === 'ok' && r.B.content !== 'ok');
  const onlyB = results.filter((r) => r.B.content === 'ok' && r.A.content !== 'ok');
  const none = results.filter((r) => r.A.content !== 'ok' && r.B.content !== 'ok');
  console.log(`  A+B 都通：${both.length}  A 通 B 不通：${onlyA.length}  B 通 A 不通：${onlyB.length}  都不通：${none.length}`);
  console.log('\n  都不通的样本（前 15）：');
  for (const r of none.slice(0, 15)) console.log(`    · ${r.name}  A=${r.A.search}/${r.A.detail}/${r.A.content} B=${r.B.home}/${r.B.category}/${r.B.detail}/${r.B.content}`);
}

main();
