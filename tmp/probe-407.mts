/**
 * `#407` 真链路复现（本地 legado 引擎）：漫神 / 永远漫画（优）—— 图片型正文只出占位图。
 * 运行：npx tsx tmp/probe-407.mts [sourceFile] [keyword]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createHttpClient, createVariableStore, createTraceSink } from '../packages/core/src/index';

const fileArg = process.argv[2] ?? 'data/sources/book-482/https___m.mhkami.com.json';
const keyword = process.argv[3] ?? '';
const raw = JSON.parse(readFileSync(fileArg, 'utf8'));
const out = compileBookSource(raw);
if (!out.ok || !out.rule) { console.log('compile FAIL', JSON.stringify(out.issues)); process.exit(1); }
const rule = out.rule;
console.log('源 =', rule.bookSourceName, '| type =', rule.bookSourceType, '| url =', rule.bookSourceUrl);
console.log('ruleContent.content =', JSON.stringify((rule.ruleContent as any)?.content));

const store = new Map<string, string>();
const ctx: any = {
  reqId: 'p407', sourceId: 'p407', signal: new AbortController().signal,
  http: createHttpClient(),
  sandbox: { async eval() { return undefined; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => void store.delete(k) },
  toastSink: [],
};
const engine = new LegadoEngine();

// 1) 找一本书：优先 search，无 searchUrl 则用 explore 第一项
let bookUrl = '';
try {
  const l = await engine.search(rule, { action: 'search', keyword, page: 1 } as any, ctx);
  console.log('search items =', l.items.length, l.items.slice(0, 2).map((i) => i.title));
  if (l.items[0]) bookUrl = String((l.items[0].payload as any)?.bookUrl ?? l.items[0].id ?? '');
} catch (e) {
  console.log('search ERR:', (e as Error).message.slice(0, 160));
}
if (!bookUrl) {
  const h = await engine.home(rule, { action: 'home' } as any, ctx);
  const cat = h.filters?.[0]?.options?.[0]?.value ?? rule.bookSourceUrl;
  const l = await engine.category(rule, { action: 'category', filters: { explore: cat }, page: 1 } as any, ctx);
  console.log('category items =', l.items.length, l.items.slice(0, 2).map((i) => i.title));
  if (l.items[0]) bookUrl = String((l.items[0].payload as any)?.bookUrl ?? l.items[0].id ?? '');
}
console.log('bookUrl =', bookUrl);
if (!bookUrl) { console.log('拿不到书，终止'); process.exit(0); }

// 2) detail → 第 1 章
const d = await engine.detail(rule, { action: 'detail', id: JSON.stringify({ bookUrl }) } as any, ctx);
console.log('chapters =', d.chapters.length, d.chapters.slice(0, 2).map((c) => c.title));
const ch = d.chapters[0];
if (!ch) { console.log('无章节，终止'); process.exit(0); }

// 3) content
const c = await engine.content(rule, { action: 'content', id: JSON.stringify(ch.payload) } as any, ctx);
console.log('paragraphs =', c.paragraphs.length);
for (const p of c.paragraphs.slice(0, 6)) console.log('   img:', p.slice(0, 130));
console.log('media =', c.media ? JSON.stringify(c.media).slice(0, 160) : '(无)');
console.log('toasts =', JSON.stringify((ctx.toastSink as string[]).slice(-4)));
