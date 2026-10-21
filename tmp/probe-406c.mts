/**
 * `#406` 真链路定位（本地跑 legado 引擎，不走 3000 的旧 bundle）。
 * - 源文件从磁盘读（= 用户当前编辑后的 ruleToc）
 * - search → detail；把 ruleToc.chapterList 换成**诊断版**（返回一条 diag 章节），看：
 *   ① cache.get('kkmh') 长度；② JSON.parse 后 data[0].comicList 条数；③ 详情页是否含 __NUXT__
 * 运行：npx tsx tmp/probe-406c.mts
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createHttpClient, createVariableStore, createTraceSink } from '../packages/core/src/index';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___m.kuaikanmanhua.com_.json', 'utf8'));
const out = compileBookSource(raw);
if (!out.ok || !out.rule) {
  console.log('compile FAIL', JSON.stringify(out.issues));
  process.exit(1);
}
const rule = out.rule;

const variables = createVariableStore();
const store = new Map<string, string>();
const ctx: any = {
  reqId: 'probe406',
  sourceId: 'kuaikan',
  signal: new AbortController().signal,
  http: createHttpClient(),
  sandbox: { async eval() { return undefined; } }, // 无 worker 池 ⇒ L1
  trace: createTraceSink(),
  variables,
  storage: {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
  },
  toastSink: [],
};

const engine = new LegadoEngine();
const keyword = process.argv[2] ?? '再度与你';

console.log('=== search:', keyword);
const list = await engine.search(rule, { action: 'search', keyword, page: 1 } as any, ctx);
console.log('items =', list.items.length);
for (const it of list.items.slice(0, 3)) console.log('  -', JSON.stringify({ title: it.title, id: it.id, payload: it.payload }).slice(0, 260));
const first = list.items[0];
if (!first) { console.log('无搜索结果，终止'); process.exit(0); }
const bookUrl = String((first.payload as any)?.bookUrl ?? first.id ?? '');
console.log('bookUrl =', bookUrl);

console.log('=== ruleToc 编译形态 ===');
console.log('  chapterList =', JSON.stringify((rule.ruleToc as any)?.chapterList));
console.log('  typeof =', typeof (rule.ruleToc as any)?.chapterList, '| trimLen =', String((rule.ruleToc as any)?.chapterList ?? '').trim().length);
console.log('=== detail（原样 ruleToc）');
try {
  const d = await engine.detail(rule, { action: 'detail', id: JSON.stringify({ bookUrl, title: first.title }) } as any, ctx);
  console.log('title =', d.title, '| chapters =', d.chapters.length);
  for (const c of d.chapters.slice(0, 3)) console.log('   ch:', JSON.stringify({ t: c.title, p: c.payload }).slice(0, 200));
} catch (e) {
  console.log('detail ERR:', (e as Error).message);
}
console.log('toasts =', JSON.stringify((ctx.toastSink as string[]).slice(-8)));

// ---- 诊断：换成诊断版 chapterList，看 cache/JSON 形态 ----
const diagRule = {
  ...rule,
  ruleToc: {
    ...(rule.ruleToc ?? {}),
    chapterList:
      '<js>var raw=cache.get("kkmh")+"";var n=-1;var c=-2;try{var o=JSON.parse(raw);n=(o.data?o.data.length:-3);c=(o.data&&o.data[0]&&o.data[0].comicList)?o.data[0].comicList.length:-4;}catch(e){n=-5;}result=[{diag:"raw="+raw.length+" dataN="+n+" comicListN="+c}];result;</js>',
    chapterName: '$.diag',
    chapterUrl: '$.diag',
    updateTime: '',
    isVip: '',
  },
} as any;
console.log('=== detail（诊断版 chapterList）');
try {
  const d2 = await engine.detail(diagRule, { action: 'detail', id: JSON.stringify({ bookUrl, title: first.title }) } as any, ctx);
  console.log('diag chapters =', d2.chapters.length, JSON.stringify(d2.chapters.map((c) => (c.payload as any)?.title ?? c.title)));
} catch (e) {
  console.log('diag ERR:', (e as Error).message);
}

// ---- 对照：旧写法（裸 `$`，用户改之前）——预期 0 章 ----
const oldRule = {
  ...rule,
  ruleToc: {
    ...(rule.ruleToc ?? {}),
    chapterList:
      '<js>java.setContent(cache.get("kkmh"));if($.data&&$.data.length>0){result=$.data[0].comiclist}else{result=[]}result;</js>',
    chapterName: '$.title',
    chapterUrl: '$.id',
  },
} as any;
console.log('=== detail（对照：改前的裸 $ 写法）');
try {
  const d0 = await engine.detail(oldRule, { action: 'detail', id: JSON.stringify({ bookUrl, title: first.title }) } as any, ctx);
  console.log('旧写法 chapters =', d0.chapters.length);
} catch (e) {
  console.log('旧写法 ERR:', (e as Error).message);
}

// ---- 诊断2：详情页 HTML 是否含 __NUXT__ ----
const diagRule2 = {
  ...rule,
  ruleToc: {
    ...(rule.ruleToc ?? {}),
    chapterList:
      '<js>var h=src+"";var m=h.match(/__NUXT__[^<]*/);result=[{diag:"htmlLen="+h.length+" hasNUXT="+(m?("yes/"+m[0].length):"no")}];result;</js>',
    chapterName: '$.diag',
    chapterUrl: '$.diag',
    updateTime: '',
    isVip: '',
  },
} as any;
console.log('=== detail（诊断版：看详情页 HTML）');
try {
  const d3 = await engine.detail(diagRule2, { action: 'detail', id: JSON.stringify({ bookUrl, title: first.title }) } as any, ctx);
  console.log('diag2 =', JSON.stringify(d3.chapters.map((c) => (c.payload as any)?.title ?? c.title)));
} catch (e) {
  console.log('diag2 ERR:', (e as Error).message);
}
