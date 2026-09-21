/**
 * 内存二分探针：定位「翻页」还是「逐章求值」导致堆爆炸。
 * 用法：pnpm exec tsx tmp/probe-mem.mts <源名> [--no-next] [--no-chapters]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const want = process.argv[2] ?? '';
const noNext = process.argv.includes('--no-next');
const noChapters = process.argv.includes('--no-chapters');

const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
let raw = ov.sources.find((s) => String(s.name ?? '').includes(want))?.raw;
if (!raw) {
  const fs = await import('node:fs');
  const dir = 'data/sources/book-482';
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const o = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')) as Record<string, unknown>;
    if (String(o['bookSourceName'] ?? '').includes(want)) { raw = o; break; }
  }
}
if (!raw) throw new Error(`找不到源：${want}`);
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);
const rule = compiled.rule as unknown as { ruleToc?: Record<string, unknown> };
if (noNext && rule.ruleToc) rule.ruleToc['nextTocUrl'] = '';
if (noChapters && rule.ruleToc) { rule.ruleToc['chapterList'] = ''; }
console.log(`源：${raw['bookSourceName']} | noNext=${noNext} noChapters=${noChapters}`);

let n = 0;
const ctx = {
  reqId: 'probe-mem',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      n++;
      const body = typeof opts?.body === 'string' ? opts.body : undefined;
      const r = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      });
      const t = await r.text();
      const mb = (process.memoryUsage().heapUsed / 1048576).toFixed(0);
      console.log(`  [${n}] ${url.slice(0, 90)} → ${r.status} len=${t.length} | heap=${mb}MB`);
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const timer = setInterval(() => {
  const m = process.memoryUsage();
  console.log(`   · heap=${(m.heapUsed / 1048576).toFixed(0)}MB rss=${(m.rss / 1048576).toFixed(0)}MB req=${n}`);
}, 3000);

const eng = new LegadoEngine();
const res = (await eng.search(compiled.rule, { action: 'search', keyword: '剑' }, ctx)) as unknown as {
  items?: Array<{ payload?: Record<string, unknown> }>;
};
const book = res.items?.[0]?.payload;
console.log('搜索:', res.items?.length, JSON.stringify(book)?.slice(0, 120));
if (book) {
  const det = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as {
    chapters?: unknown[]; title?: string;
  };
  console.log('详情:', det.title, '| 章节数', det.chapters?.length, '| 请求数', n);
}
clearInterval(timer);
const m = process.memoryUsage();
console.log(`结束 heap=${(m.heapUsed / 1048576).toFixed(0)}MB rss=${(m.rss / 1048576).toFixed(0)}MB`);
process.exit(0);
