/**
 * 打印某次动作**真实发出**的请求（method / url / body / 关键头）与响应（status / content-type / 长度 / 前 200 字）。
 *
 * 与 `probe-req.mts` 的区别：
 *   · 支持**导入源**（从 data/imported-sources.json 读，而不是 book-482 语料目录）；
 *   · 真发请求（probe-req 是桩），如实打印响应，用于「规则取值为空但无错误」这类静默失败。
 *
 * 用法：pnpm exec tsx tmp/probe-req2.mts <源名关键字> [search|home|detail]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const want = process.argv[2] ?? '';
const action = (process.argv[3] ?? 'search') as 'search' | 'home' | 'detail';

const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
let raw: Record<string, unknown> | undefined;
let tag = '';
const hit = ov.sources.find((s) => String(s.name ?? '').includes(want));
if (hit?.raw) {
  raw = hit.raw;
  tag = `导入源 ${hit.name} (id=${hit.id})`;
} else {
  // 退回语料目录
  const dir = 'data/sources/book-482';
  const fs = await import('node:fs');
  const f = fs.readdirSync(dir).find((x) => x.includes(want));
  if (f) {
    raw = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')) as Record<string, unknown>;
    tag = `文件源 ${f}`;
  }
}
if (!raw) throw new Error(`找不到源：${want}`);
console.log('源：', raw['bookSourceName'], '|', tag);

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);

const ctx = {
  reqId: 'probe2',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const method = opts?.method ?? 'GET';
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      console.log(`\n→ ${method} ${url}`);
      if (body !== undefined) console.log(`  body: ${body}`);
      const keys = Object.keys(opts?.headers ?? {});
      console.log(`  头(${keys.length}): ${keys.join(', ')}`);
      const init: RequestInit = {
        method,
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      };
      try {
        const r = await fetch(url, init);
        const t = await r.text();
        console.log(`← ${r.status} ${r.headers.get('content-type') ?? ''} len=${t.length}`);
        console.log(`  head: ${t.slice(0, 200).replace(/\s+/g, ' ')}`);
        return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
      } catch (e) {
        const err = e as Error & { cause?: { code?: string } };
        console.log(`← ERR ${err.message}${err.cause?.code ? ` (${err.cause.code})` : ''}`);
        throw err;
      }
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();
const kw = String((raw['ruleSearch'] as { checkKeyWord?: string } | undefined)?.checkKeyWord ?? '剑');
const res =
  action === 'search'
    ? ((await eng.search(compiled.rule, { action: 'search', keyword: kw }, ctx)) as unknown as { items?: unknown[]; error?: string; hint?: string })
    : action === 'home'
      ? ((await eng.home(compiled.rule, { action: 'home' }, ctx)) as unknown as Record<string, unknown>)
      : ((await eng.detail(compiled.rule, { action: 'detail', id: '{}' }, ctx)) as unknown as Record<string, unknown>);

console.log('\n结果：', JSON.stringify(res).slice(0, 500));
