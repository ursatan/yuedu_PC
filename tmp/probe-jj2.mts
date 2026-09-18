/**
 * 晋江文学搜索：L1 路径 vs worker 路径对照（真实 ctx + 可选 worker 池）。
 * 用法：pnpm exec tsx tmp/probe-jj2.mts [worker]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';

const useWorker = process.argv[2] === 'worker';
const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes('jjwxc'));
if (!file) throw new Error('找不到晋江源');
const raw = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');

const pool = useWorker ? createWorkerSandboxPool({ size: 1 }) : { async eval() { return ''; } };

const ctx = {
  reqId: 'jj',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { method?: string; body?: unknown; headers?: Record<string, string> }) {
      const r = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
        signal: AbortSignal.timeout(20_000),
        redirect: 'follow',
      });
      const t = await r.text();
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: pool,
  renderer: undefined,
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

try {
  const res = (await new LegadoEngine().search(compiled.rule, { action: 'search', keyword: '剑' }, ctx)) as unknown as {
    items?: Array<{ title?: string }>;
    hint?: string;
    error?: string;
    detail?: unknown;
  };
  console.log(`${useWorker ? 'worker' : 'L1'} 路径：items=${res.items?.length ?? 0}${res.hint ? ` hint=${String(res.hint).slice(0, 90)}` : ''}`);
  console.log('  首项:', res.items?.[0]?.title ?? '(无)');
} catch (e) {
  const er = e as { message?: string; detail?: { input?: string } };
  console.log(`${useWorker ? 'worker' : 'L1'} 路径抛错: ${String(er.message)} | input=${String(er.detail?.input ?? '').slice(0, 160)}`);
}
if (useWorker) await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
