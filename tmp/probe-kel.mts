/**
 * 探针：可乐小说 search 的 `undefined (reading 'nodeName')` 完整栈 + 存响应 HTML。
 * 用法：pnpm exec tsx tmp/probe-kel.mts
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
const hit = ov.sources.find((s) => String(s.name ?? '').includes('可乐小说'));
if (!hit?.raw) throw new Error('找不到可乐小说');
const raw = hit.raw;

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);

let savedHtml = '';
const ctx = {
  reqId: 'probe-kel',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const method = opts?.method ?? 'GET';
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      console.log(`\n→ ${method} ${url.slice(0, 140)}`);
      const r = await fetch(url, {
        method,
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      });
      const t = await r.text();
      console.log(`← ${r.status} len=${t.length} ct=${r.headers.get('content-type') ?? ''}`);
      if (!savedHtml && t.length > 500) {
        savedHtml = t;
        writeFileSync('tmp/kel-search.html', t);
        console.log('  已存 tmp/kel-search.html');
      }
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
const kw = '剑';
try {
  const res = (await eng.search(compiled.rule, { action: 'search', keyword: kw }, ctx)) as unknown as Record<string, unknown>;
  console.log('\n结果 items=', (res['items'] as unknown[] | undefined)?.length, JSON.stringify(res).slice(0, 300));
} catch (e) {
  const err = e as Error;
  console.log('\n=== 抛错 ===');
  console.log('message:', err.message);
  console.log('stack:\n' + String(err.stack).split('\n').slice(0, 14).join('\n'));
}
