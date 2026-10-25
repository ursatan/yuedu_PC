/**
 * `#628` 取证探针：**同一条链走 hub（生产路径）vs 直调引擎**，找出目录求值路由差异。
 *
 * 背景：直调 `LegadoEngine.detail` ⇒ `l1-eval n=5`；走 `/api/run/stream`（= `hub.run`）⇒
 * `l1-eval Δn=1617`（1612 章逐章回 L1）。源数据逐字段一致，所以差异必在 hub→engine 的入口。
 *
 * 用法：`YUEDU_DEBUG_HYBRID=1 npx tsx tmp/probe-hub-route-628.mts`
 * 输出：两条路径各自的路由留痕（`[hybrid] worker|L1 …`）与 `blockCounters` 增量。
 */
import fs from 'node:fs';

import {
  blockCounters,
  createMemoryKeyValueStore,
  createTraceSink,
  createVariableStore,
  createWorkerSandboxPool,
} from '../packages/core/src/index';
import type { EngineContext, HttpRequestOptions, HttpResponse } from '../packages/core/src/contract/engine';
import { EngineHub } from '../packages/facade/src/hub';
import { LegadoEngine } from '../packages/engine-legado/src/engine';

const SRC_PATH = 'data/sources/book-482/https___api-bc.wtzw.com_____API.json';
const BOOK_URL = fs.readFileSync('tmp/_bookurl2.txt', 'utf8').trim();
const SRC_ID = 'https___api-bc.wtzw.com_____API';

const raw = JSON.parse(fs.readFileSync(SRC_PATH, 'utf8')) as Record<string, unknown>;

const snaps = (): Record<string, number> =>
  Object.fromEntries(blockCounters().map((b) => [b.kind, b.n]));

const http = {
  async request(url: string, opts?: HttpRequestOptions): Promise<HttpResponse> {
    const r = await fetch(url, { method: opts?.method ?? 'GET', headers: opts?.headers as never });
    const body = await r.text();
    const headers: Record<string, string> = {};
    r.headers.forEach((v, k) => (headers[k] = v));
    return { status: r.status, headers, body, url: r.url || url };
  },
};

async function main(): Promise<void> {
  const before0 = snaps();
  const { compiled, rule } = await ensureCompiled();
  if (!compiled) {
    console.error('编译失败');
    process.exit(1);
  }
  void rule;

  // ── 路径 A：hub（生产路径）───────────────────────────────────────────────
  const hub = new EngineHub({ sandbox: createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 10_000 }) });
  hub.registerEngine(new LegadoEngine());
  /**
   * ★ 关键：**走 `importSource`**（= server 入库同一入口 `engine.compile`），
   * 而不是外面直接 `compileBookSource`。两者可能产出不同的 `rule`（归一化/预处理差异），
   * 而路由判据完全建立在 rule 的字段上 ⇒ 必须与生产同源。
   */
  const imp = hub.importSource(raw, { id: SRC_ID });
  console.log(`(入库 kind=${imp.kind} name=${imp.name} id=${imp.id})`);
  void rule;
  let partial = 0;
  const t0 = performance.now();
  const out = (await hub.run(
    'detail',
    imp.id,
    { action: 'detail', id: BOOK_URL } as never,
    undefined,
    { onPartial: () => (partial += 1) },
  )) as { chapters?: unknown[]; title?: string };
  const msHub = Math.round(performance.now() - t0);
  const after1 = snaps();
  console.log(
    `\n[hub] ${msHub}ms chapters=${out.chapters?.length ?? 0} partial=${partial} ` +
      `l1-eval Δ=${(after1['l1-eval'] ?? 0) - (before0['l1-eval'] ?? 0)}`,
  );
  return;
}

/** 编译源（与 server 导入时同一入口） */
async function ensureCompiled(): Promise<{ compiled: boolean; rule: unknown }> {
  const mod = await import('../packages/engine-legado/src/model/book-source');
  const c = mod.compileBookSource(raw as never);
  return { compiled: Boolean(c && c.ok && c.rule), rule: c?.rule };
}

void createMemoryKeyValueStore;
void createTraceSink;
void createVariableStore;
void (undefined as unknown as EngineContext);

main().catch((e) => {
  console.error('探针失败：', e);
  process.exit(1);
});
