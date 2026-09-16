/**
 * Phase 0.1 真因定位：java.ajax 请求期间「主线程仍阻塞 1-5s」到底是谁干的。
 *
 * 方法（不再靠 stdout 统计）：
 *  · 用真实的 worker 池 + 真实网络，跑一个含 java.ajax 的源的 home；
 *  · 同时开**事件循环滞后探测**（setTimeout 自调度，滞后 = 实际 - 期望）；
 *  · 读 core 的**进程内阻塞埋点**（curl / render-spawnSync / worker-spawn / l1-eval），
 *    把滞后精确归因到具体那一次调用。
 *
 * 用法：pnpm exec tsx tmp/probe-block.mts [源文件名] [并发数]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/index';
import {
  blockSamples,
  createMemoryKeyValueStore,
  createTraceSink,
  createVariableStore,
  createWorkerSandboxPool,
  formatBlocks,
  resetBlocks,
  startLagMonitor,
  type EngineContext,
  type HttpClient,
} from '../packages/core/src/index';

const FILE = process.argv[2] ?? 'https___51acgs.com.json';
const CONC = Number(process.argv[3] ?? 3);
const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');

/** 真实 HTTP（Node 全局 fetch）——与 server 的 createHttpClient 行为一致 */
const realHttp: HttpClient = {
  async request(url: string, opts) {
    const method = opts?.method ?? 'GET';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const r = await fetch(url, {
        method,
        headers: opts?.headers as Record<string, string> | undefined,
        body: opts?.body ?? undefined,
        redirect: 'follow',
        signal: ctrl.signal,
      });
      const headers: Record<string, string> = {};
      r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      return { status: r.status, headers, body: await r.text(), url };
    } catch {
      return { status: 0, headers: {}, body: '', url };
    } finally {
      clearTimeout(timer);
    }
  },
};

function makeCtx(): EngineContext {
  return {
    reqId: 'probe', sourceId: 'probe', signal: new AbortController().signal,
    http: realHttp, sandbox: pool, trace: createTraceSink(),
    variables: createVariableStore(), storage: createMemoryKeyValueStore(),
  };
}

const pool = createWorkerSandboxPool({ size: 4 });
const engine = new LegadoEngine();

const raw = JSON.parse(readFileSync(join(DIR, FILE), 'utf-8')) as Record<string, unknown>;
const name = String(raw['bookSourceName'] ?? FILE);
const c = engine.compile(raw);
if (!c.ok || !c.rule) {
  console.log('compile 失败：', c.issues?.map((i) => i.message).join('；'));
  process.exit(1);
}
const rule = c.rule;

// 预热：第一次请求含 worker 池补位、jsLib 下载等一次性成本，先跑一次排除
console.log(`源：${name}（${FILE}），并发 ${CONC}`);
await engine.home(rule, { action: 'home', page: 1 }, makeCtx()).catch(() => undefined);
await new Promise((r) => setTimeout(r, 300));

// —— 正式测量 ——
resetBlocks();
const lag = startLagMonitor(40, 80);
const t0 = Date.now();
const results = await Promise.all(
  Array.from({ length: CONC }, () =>
    engine.home(rule, { action: 'home', page: 1 }, makeCtx())
      .then((r) => ({ ok: true, cats: (r.filters ?? []).flatMap((f) => f.options).length }))
      .catch((e: unknown) => ({ ok: false, cats: 0, err: e instanceof Error ? e.message : String(e) })),
  ),
);
const wall = Date.now() - t0;
const rep = lag.stop();

console.log(`\n并发 home：wall=${wall}ms  成功 ${results.filter((r) => r.ok).length}/${CONC}  分类数=${results.map((r) => r.cats).join(',')}`);
console.log(`事件循环滞后：max=${rep.maxLagMs}ms  超过 80ms 的尖峰 ${rep.stalls} 次`);
if (rep.gaps.length) console.log('  尖峰序列（前 20）:', rep.gaps.slice(0, 20).join(', '), 'ms');
console.log('\n' + formatBlocks());

const httpish = blockSamples().filter((s) => s.kind === 'l1-eval' && s.detail.startsWith('HTTP'));
console.log(`\nL1 中「含 HTTP 的求值」次数 = ${httpish.length}`);
for (const s of httpish.slice(-5)) console.log(`  · ${s.ms}ms  ${s.detail}`);

await pool.eval({ code: '1' }).catch(() => undefined); // 保活检查
process.exit(0);
