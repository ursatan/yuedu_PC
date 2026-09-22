/** 打印某源的详情（含简介原文）+ 目录首章，用于 ④⑤ 验收。用法：pnpm exec tsx tmp/probe-detail.mts <源名> [关键词] */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore, createWorkerSandboxPool } from '../packages/core/src/index';

const want = process.argv[2] ?? '';
const kw = process.argv[3] ?? '剑';
const fs = await import('node:fs');
let raw: Record<string, unknown> | undefined;
for (const f of fs.readdirSync('data/sources/book-482')) {
  if (!f.endsWith('.json')) continue;
  const o = JSON.parse(readFileSync(`data/sources/book-482/${f}`, 'utf8')) as Record<string, unknown>;
  if (String(o['bookSourceName'] ?? '').includes(want)) { raw = o; break; }
}
if (!raw) throw new Error('找不到源 ' + want);
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');

const ctx = {
  reqId: 'probe-detail', sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const method = opts?.method ?? 'GET';
      const r = await fetch(url, { method, headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(typeof opts?.body === 'string' ? { body: opts.body } : {}), signal: AbortSignal.timeout(25_000), redirect: 'follow' });
      const t = await r.text();
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: createWorkerSandboxPool({ size: 1 }),
  trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
const s = (await eng.search(compiled.rule, { action: 'search', keyword: kw }, ctx)) as unknown as { items?: Array<{ payload?: Record<string, unknown> }> };
const book = s.items?.[0]?.payload;
console.log('搜索:', s.items?.length, '| 首条:', JSON.stringify(book).slice(0, 120));
if (!book) process.exit(0);
const d = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as Record<string, unknown>;
const summary = String(d['summary'] ?? '');
console.log('\n=== 简介（长度 ' + summary.length + '）===');
console.log(JSON.stringify(summary.slice(0, 400)));
console.log('是否富文本标记（usehtml/md/useweb）:', /^<(usehtml|md|useweb)>/.test(summary.trimStart()));
const chs = (d['chapters'] ?? []) as Array<Record<string, unknown>>;
console.log('\n目录:', chs.length, '| 首章:', JSON.stringify(chs[0]).slice(0, 140));
