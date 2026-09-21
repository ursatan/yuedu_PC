/**
 * 泄漏微基准：把目录页存盘后**离线**重复调用，量出「每次调用泄漏多少」。
 * 用法：pnpm exec tsx --expose-gc tmp/probe-leak.mts <源名>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import {
  AnalyzeRule, createTraceSink, createVariableStore, createMemoryKeyValueStore,
  createJsEvaluator, parseHtml,
} from '../packages/core/src/index';

const want = process.argv[2] ?? '书文小说';
const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
let raw = ov.sources.find((s) => String(s.name ?? '').includes(want))?.raw;
if (!raw) {
  const fs = await import('node:fs');
  for (const f of fs.readdirSync('data/sources/book-482')) {
    if (!f.endsWith('.json')) continue;
    const o = JSON.parse(fs.readFileSync(`data/sources/book-482/${f}`, 'utf8')) as Record<string, unknown>;
    if (String(o['bookSourceName'] ?? '').includes(want)) { raw = o; break; }
  }
}
if (!raw) throw new Error('找不到源');
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const rule = compiled.rule as unknown as { ruleToc?: Record<string, unknown> };
if (rule.ruleToc) rule.ruleToc['nextTocUrl'] = '';

let savedHtml = '';
const ctx = {
  reqId: 'probe-leak',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      const r = await fetch(url, {
        method: opts?.method ?? 'GET', headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}), signal: AbortSignal.timeout(25_000), redirect: 'follow',
      });
      const t = await r.text();
      if (url.includes('d1.html')) savedHtml = t;
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(), variables: createVariableStore(), storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
const res = (await eng.search(compiled.rule, { action: 'search', keyword: '剑' }, ctx)) as unknown as {
  items?: Array<{ payload?: Record<string, unknown> }>;
};
const book = res.items?.[0]?.payload;
await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx);
writeFileSync('tmp/sw-toc-d1.html', savedHtml, 'utf8');
console.log('目录页已存盘 tmp/sw-toc-d1.html', savedHtml.length, '字节');

// ── 离线微基准 ──
const variables = createVariableStore();
const jsEval = createJsEvaluator({ variables });
const env = { baseUrl: 'https://www.shuww.com/book/37491/d1.html', variables, jsEval, jsEvalSync: jsEval };

const dom = parseHtml(savedHtml, 'https://www.shuww.com/book/37491/d1.html');
const ca = new AnalyzeRule(env).setContent(dom.root as never, env.baseUrl);
const els = await ca.getElements('.ph_list.0@.br-b-1@a');
console.log('元素数', els.length);
const mb = () => process.memoryUsage().heapUsed / 1048576;

async function bench(label: string, fn: (el: unknown, i: number) => Promise<unknown>, rounds: number) {
  global.gc?.();
  const before = mb();
  for (let i = 0; i < rounds; i++) await fn(els[i % els.length], i);
  const after = mb();
  console.log(`${label}: ${rounds} 次 → ${(after - before).toFixed(1)}MB（${(((after - before) / rounds) * 1024).toFixed(0)}KB/次）`);
}

const FULL = 'onclick##read_tz\\((\\d+)\\);##$1\n@js:\nurl=baseUrl.replace(/d\\d+/,result)';
const REPLACE_ONLY = 'onclick##read_tz\\((\\d+)\\);##$1';
const JS_ONLY = '@js:\nurl=baseUrl.replace(/d\\d+/,result)';

await bench('替换段 only', async (el) => new AnalyzeRule(env).setContent(el as never, env.baseUrl).getString(REPLACE_ONLY), 100);
await bench('JS 段 only', async (el) => new AnalyzeRule(env).setContent(el as never, env.baseUrl).getString(JS_ONLY), 100);
await bench('组合规则 第1轮', async (el) => new AnalyzeRule(env).setContent(el as never, env.baseUrl).getString(FULL), 100);
await bench('组合规则 第2轮', async (el) => new AnalyzeRule(env).setContent(el as never, env.baseUrl).getString(FULL), 100);
await bench('组合规则 第3轮', async (el) => new AnalyzeRule(env).setContent(el as never, env.baseUrl).getString(FULL), 100);
const sample = await new AnalyzeRule(env).setContent(els[0] as never, env.baseUrl).getString(FULL);
console.log('组合规则结果样例 =', JSON.stringify(sample));
process.exit(0);
