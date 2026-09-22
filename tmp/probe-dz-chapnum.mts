/**
 * 点众阅读「发现页首分类首本书只有 10 章」—— 决定性验证。
 *
 * 做法：把源里 BookInfo.tocUrl 的 `chapterNum: result.totalChapterNum` 替换成 `9999`，
 * 用**同一本书**再拉一次目录。
 *   · 返回 >10 章 ⇒ 目录被 totalChapterNum 限制住（引擎/源侧问题）
 *   · 仍返回 10 章 ⇒ 这本书本身就是 10 章的短篇（用户看到的 10 章是对的）
 *
 * 用法：pnpm exec tsx tmp/probe-dz-chapnum.mts
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore, createWorkerSandboxPool } from '../packages/core/src/index';

const FILE = 'data/sources/book-482/https___asgportal.kkyd.cn.json';
const raw = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>;
const bi = (raw['ruleBookInfo'] ?? {}) as Record<string, unknown>;
const tocUrl = String(bi['tocUrl'] ?? '');
console.log('原 tocUrl 含 totalChapterNum:', tocUrl.includes('totalChapterNum'));

const mkCtx = () =>
  ({
    reqId: 'probe-chapnum',
    sourceId: String(raw['bookSourceUrl']),
    signal: new AbortController().signal,
    http: {
      async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
        const method = opts?.method ?? 'GET';
        const r = await fetch(url, {
          method,
          headers: (opts?.headers ?? {}) as Record<string, string>,
          ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
          signal: AbortSignal.timeout(25_000),
          redirect: 'follow',
        });
        const t = await r.text();
        return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
      },
    },
    sandbox: createWorkerSandboxPool({ size: 1 }),
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  }) as never;

const eng = new LegadoEngine();

async function run(label: string, source: Record<string, unknown>) {
  const compiled = compileBookSource(source);
  if (!compiled.ok || !compiled.rule) throw new Error('compile 失败: ' + label);
  const ctx = mkCtx();
  const home = (await eng.home(compiled.rule, { action: 'home' }, ctx)) as unknown as {
    filters?: Array<{ key: string; options: Array<{ value?: string; name?: string }> }>;
  };
  const g = (home.filters ?? [])[0];
  const opts = (g?.options ?? []).filter(
    (o) => String(o.value ?? '').trim() !== '' && !/^[༺♧]/.test(String(o.name ?? '')),
  );
  const opt = opts[0];
  console.log(`\n[${label}] 分类: ${opt?.name}`);
  const cat = (await eng.category(compiled.rule, { action: 'category', filters: { [g!.key]: opt!.value! }, page: 1 }, ctx)) as unknown as {
    items?: Array<{ title?: string; payload?: Record<string, unknown> }>;
  };
  const book = cat.items?.[0];
  console.log(`[${label}] 分类首本: ${book?.title}`);
  if (!book) return;
  const d = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book.payload ?? {}) }, ctx)) as unknown as {
    chapters?: Array<{ title?: string }>;
    meta?: Record<string, unknown>;
  };
  const chs = d.chapters ?? [];
  console.log(`[${label}] 目录数 = ${chs.length} | 末章 = ${JSON.stringify(chs[chs.length - 1]?.title)} | meta = ${JSON.stringify(d.meta ?? {}).slice(0, 120)}`);
}

await run('原始源（chapterNum=totalChapterNum）', raw);
await run('改写源（chapterNum=9999）', { ...raw, ruleBookInfo: { ...bi, tocUrl: tocUrl.replace('result.totalChapterNum', '9999') } });
