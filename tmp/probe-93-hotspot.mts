/**
 * #93 热点测量（2026-09-24）：**DOM 解析到底占多少 CPU？**
 *
 * 挂账 `#93` 的前提是「DOM 解析是 CPU 热点，值得用 fragment 快路优化」。
 * 但服务端时间几乎全花在**等网络**上，所以必须先量化：
 *
 *   parseHtml 累计耗时  ÷  进程用户态 CPU 时间  =  DOM 解析的 CPU 占比
 *
 * 判据：
 *   · 占比 **< 5%**  → 不值得做（省下来的是「零头」，却要承担 fragment 的语义风险）
 *   · 占比 **≥ 15%** → 值得做，且 `buckets` 里 `tiny` 的比例决定了能覆盖多少调用
 *
 * 同时打印长度分桶 —— 因为 `JSDOM.fragment()` **语义不等价**
 * （见 `tmp/probe-93-fragment.mts`：无 documentElement、文档级 XPath 失效），
 * 只有「短串包装且不依赖文档级能力」那部分才是它能安全覆盖的。
 *
 * 用法：pnpm exec tsx tmp/probe-93-hotspot.mts [样本数=40] [起始偏移=0]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { parseHtmlStats } from '../packages/core/src/dom/index';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const SAMPLE = Number(process.argv[2] ?? 40);
const OFFSET = Number(process.argv[3] ?? 0);

// ── 收集语料（只取文本类，避免音视频源拉长等待） ────────────────────────────────
const dir = 'data/sources/book-482';
const raws: Array<Record<string, unknown>> = [];
for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  try {
    const o = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as Record<string, unknown>;
    if (Number(o['bookSourceType'] ?? 0) !== 0) continue; // 0 = 文本
    raws.push(o);
  } catch {
    /* 跳过坏文件 */
  }
}
raws.sort((a, b) => String(a['bookSourceUrl']).localeCompare(String(b['bookSourceUrl'])));

// 均匀抽样：全量跑太慢，但要覆盖不同站点（不能只取前 N 个，否则全是同一批站）
const step = Math.max(1, Math.floor(raws.length / SAMPLE));
const ONLY = process.env.ONLY ?? '';
const targets = ONLY
  ? raws.filter((r) => String(r['bookSourceName'] ?? '').includes(ONLY))
  : raws.filter((_, i) => (i - OFFSET) % step === 0).slice(0, SAMPLE);
console.log(`语料文本源 ${raws.length} 个 → 均匀抽样 ${targets.length} 个（step=${step}）`);

const eng = new LegadoEngine();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeCtx(sourceId: string) {
  let n = 0;
  return {
    reqId: `hotspot-${++n}`,
    sourceId,
    signal: new AbortController().signal,
    http: {
      async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
        try {
          const r = await fetch(url, {
            method: opts?.method ?? 'GET',
            headers: (opts?.headers ?? {}) as Record<string, string>,
            ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
            signal: AbortSignal.timeout(20_000),
            redirect: 'follow',
          });
          const t = await r.text();
          return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
        } catch (e) {
          throw new Error(`NETWORK:${String((e as Error).message).slice(0, 60)}`);
        }
      },
    },
    sandbox: { async eval() { return ''; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  } as never;
}

const kw = (process.env.KW ?? '剑').trim();
const cpu0 = process.cpuUsage();
const t0 = Date.now();
const stat0 = {
  ...parseHtmlStats,
  buckets: { ...parseHtmlStats.buckets },
  bucketMs: { ...parseHtmlStats.bucketMs },
};

let done = 0;
let searchOk = 0;
let detailOk = 0;
for (const raw of targets) {
  const compiled = compileBookSource(raw);
  if (!compiled.ok || !compiled.rule) continue;
  const ctx = makeCtx(String(raw['bookSourceUrl'] ?? ''));
  const name = String(raw['bookSourceName'] ?? '').slice(0, 20);
  try {
    const res = (await eng.search(compiled.rule, { action: 'search', keyword: kw }, ctx)) as unknown as {
      items?: Array<{ payload?: Record<string, unknown> }>;
    };
    const book = res.items?.[0]?.payload;
    if (!book) {
      console.log(`  ${String(++done).padStart(3)} ${name.padEnd(22)} search=${res.items?.length ?? 0}`);
      continue;
    }
    searchOk++;
    const det = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as {
      chapters?: unknown[];
      title?: string;
    };
    if (det.title) detailOk++;
    console.log(
      `  ${String(++done).padStart(3)} ${name.padEnd(22)} search=${res.items!.length} detail=${det.title ? 'ok' : '空'} 章=${det.chapters?.length ?? 0}`,
    );
  } catch (e) {
    console.log(`  ${String(++done).padStart(3)} ${name.padEnd(22)} ★ ${String((e as Error).message).slice(0, 56)}`);
  }
  await sleep(120); // 轻微节流，避免打满线路（用户要求：批量任务不得超过 30% 带宽）
}

const wallMs = Date.now() - t0;
const cpu = process.cpuUsage(cpu0);
const cpuMs = (cpu.user + cpu.system) / 1000;
const delta = {
  count: parseHtmlStats.count - stat0.count,
  totalMs: parseHtmlStats.totalMs - stat0.totalMs,
  buckets: Object.fromEntries(
    Object.entries(parseHtmlStats.buckets).map(([k, v]) => [k, v - (stat0.buckets as Record<string, number>)[k]]),
  ),
  bucketMs: Object.fromEntries(
    Object.entries(parseHtmlStats.bucketMs).map(([k, v]) => [k, v - (stat0.bucketMs as Record<string, number>)[k]]),
  ),
  maxMs: parseHtmlStats.maxMs,
  maxLen: parseHtmlStats.maxLen,
};
const pct = (x: number, y: number) => (y > 0 ? ((x / y) * 100).toFixed(1) + '%' : 'N/A');

console.log('\n' + '='.repeat(92));
console.log(`样本 ${done} 个源 | search 通 ${searchOk} | detail 通 ${detailOk} | 墙钟 ${(wallMs / 1000).toFixed(1)}s（含网络等待）`);
console.log(`进程 CPU ${cpuMs.toFixed(0)}ms（user+sys）`);
console.log(`parseHtml 调用 ${delta.count} 次 / 累计 ${delta.totalMs.toFixed(0)}ms`);
console.log(`→ DOM 解析占进程 CPU = ${pct(delta.totalMs, cpuMs)}`);
console.log(`→ DOM 解析占墙钟时间 = ${pct(delta.totalMs, wallMs)}`);
console.log('长度分桶:', JSON.stringify(delta.buckets));
console.log('各桶耗时:', JSON.stringify(delta.bucketMs));
console.log(`单次最长 ${delta.maxMs.toFixed(0)}ms（输入 ${delta.maxLen} 字符）`);
{
  const cnt = delta.buckets as Record<string, number>;
  const ms = delta.bucketMs as Record<string, number>;
  console.log('每桶均值:');
  for (const k of ['tiny', 'small', 'medium', 'large']) {
    if (!cnt[k]) continue;
    console.log(`   ${k.padEnd(7)} ${String(cnt[k]).padStart(3)} 次 × 均 ${(ms[k]! / cnt[k]!).toFixed(1)}ms = ${ms[k]!.toFixed(0)}ms`);
  }
}
if (delta.count > 0) console.log(`平均单次 ${(delta.totalMs / delta.count).toFixed(2)}ms`);
console.log('='.repeat(92));
