/**
 * `#536` 诊断：七猫 detail(stream) 712 章为什么产生 ~3351 次 L1 eval（≈4.7 次/章）。
 *
 * 方法：进程内跑**真引擎 + 真源定义 + 真 jsLib**，只把 HTTP 换成 mock（合成 712 章目录 JSON），
 * 然后读进程内 block-stats 计数器（次数与机器负载无关，是确定性数据）。
 * 顺带按 detail 前缀分桶，看这 3351 次分别是什么脚本。
 *
 * 用法：pnpm exec tsx tmp/536-eval-breakdown.mts [章节数]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import {
  createTraceSink,
  createVariableStore,
  blockCounters,
  blockSamples,
  resetBlocks,
  type EngineContext,
  type HttpClient,
  type HttpResponse,
} from '../packages/core/src/index';

const N = Number(process.argv[2] ?? 712);

// ---- 合成七猫详情响应：chapter_lists 在 data 里（与线上同构）----
const chapters = Array.from({ length: N }, (_, i) => ({
  id: 100000 + i,
  content_md5: `md5${i.toString(16).padStart(8, '0')}`,
  title: `第${i + 1}章 标题`,
  chapter_sort: i + 1,
  words: 2000 + (i % 500),
}));
const detailJson = JSON.stringify({
  data: {
    id: 998877,
    title: '测试书籍',
    author: '测试作者',
    chapter_lists: chapters,
  },
});

function makeHttp(): HttpClient {
  return {
    async request(url: string): Promise<HttpResponse> {
      return { status: 200, headers: { 'content-type': 'application/json' }, body: detailJson, url };
    },
  };
}

function makeCtx(http: HttpClient): EngineContext {
  return {
    reqId: 'probe-536',
    sourceId: 'wtzw',
    signal: new AbortController().signal,
    http,
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
  };
}

async function main() {
  const raw = JSON.parse(readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf-8'));
  const src = Array.isArray(raw) ? raw[0] : raw;
  const engine = new LegadoEngine();
  const compiled = engine.compile(src);
  const rule = (compiled as { rule?: unknown }).rule ?? compiled;

  resetBlocks();
  const t0 = Date.now();
  const detail = await engine.detail(rule as never, { id: 'https://api-bc.wtzw.com/api/book/998877' } as never, makeCtx(makeHttp()));
  const wall = Date.now() - t0;

  const counters = blockCounters();
  const l1 = counters.find((c) => c.kind === 'l1-eval');
  console.log(`章节数 N=${N} · detail 返回 chapters=${detail.chapters?.length ?? '?'} · 总耗时 ${wall}ms`);
  console.log(`l1-eval: n=${l1?.n ?? 0}  totalMs=${l1?.totalMs ?? 0}  maxMs=${l1?.maxMs ?? 0}  ⇒ 每章 ${((l1?.n ?? 0) / N).toFixed(2)} 次`);

  // 按代码前缀分桶（samples 有 400 上限 ⇒ 只反映尾部窗口；N 小的时候是全量）
  const buckets = new Map<string, number>();
  for (const s of blockSamples()) {
    if (s.kind !== 'l1-eval') continue;
    const key = s.detail.replace(/\d+/g, '#').slice(0, 60);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  console.log(`\nsamples 分桶（窗口 ${blockSamples().length} 条）：`);
  for (const [k, v] of [...buckets].sort((a, b) => b[1] - a[1])) console.log(`  x${v}  ${k}`);
}

main().catch((e) => {
  console.error('PROBE FAIL:', e);
  process.exit(1);
});
