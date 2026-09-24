/**
 * 禁漫天堂「搜索 0 条」归因（2026-09-24）：把每一步真实请求/响应打出来，
 * 用于区分「站点侧失效」与「引擎侧请求/规则问题」。
 *
 * 用法：pnpm exec tsx tmp/probe-jm-search.mts [关键词]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const hdr = JSON.parse(String(raw['header'] ?? '{}')) as Record<string, string>;

const log: string[] = [];
const ctx = {
  reqId: 'jm-search',
  sourceId: String(raw['bookSourceUrl']),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      try {
        const r = await fetch(url, {
          method: opts?.method ?? 'GET',
          headers: { ...hdr, ...(opts?.headers ?? {}) },
          ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
          signal: AbortSignal.timeout(20_000),
          redirect: 'follow',
        });
        const t = await r.text();
        log.push(String(r.status).padEnd(4) + ' len=' + String(t.length).padEnd(7) + ' ' + url.slice(0, 112));
        log.push('     head: ' + t.slice(0, 130).replace(/\s+/g, ' '));
        return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
      } catch (e) {
        log.push('ERR  ' + url.slice(0, 112) + ' → ' + String((e as Error).message).slice(0, 70));
        throw new Error('NETWORK:' + String((e as Error).message).slice(0, 60));
      }
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
try {
  const res = (await eng.search(compiled.rule, { action: 'search', keyword: process.argv[2] ?? '无翼' }, ctx)) as unknown as {
    items?: unknown[];
    hint?: string;
  };
  console.log('items =', res.items?.length ?? 0, '| hint =', JSON.stringify(res.hint ?? null).slice(0, 140));
} catch (e) {
  console.log('search 抛错:', String((e as Error).message).slice(0, 220));
}
console.log('\n【请求轨迹】');
for (const l of log.slice(0, 24)) console.log('  ' + l);
