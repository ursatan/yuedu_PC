/**
 * 定向探针：#106 验证 —— 快看漫画「详情通但目录 0 章」到底是 cache 没共享，还是 init 压根没跑成。
 *
 * 手法：把源的 `ruleBookInfo.init` 换成**诊断脚本**，它把「当前 result 的类型/长度/是否含 __NUXT__/前 200 字」
 * 写进 `cache.put('diag', …)`。跑完 detail 后读 `__srcCache`：
 *   · 读不到 diag  → cache 通路（或 init）没生效；
 *   · 读到 diag    → cache 通路 OK，问题在 init 自己的表达式（如 match 返回 null）。
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8')) as {
  sources: Array<{ id: string; name?: string; raw: Record<string, unknown> }>;
};
let raw = ov.sources.find((s) => String(s.name ?? '').includes('快看漫画'))?.raw;
if (!raw) {
  // 回退语料目录（book-482）—— 快看漫画只在这边
  const fs = await import('node:fs');
  for (const f of fs.readdirSync('data/sources/book-482')) {
    if (!f.endsWith('.json')) continue;
    const o = JSON.parse(fs.readFileSync(`data/sources/book-482/${f}`, 'utf8')) as Record<string, unknown>;
    if (String(o['bookSourceName'] ?? '').includes('快看漫画')) { raw = o; break; }
  }
}
if (!raw) throw new Error('找不到快看漫画源');

const bi = (raw['ruleBookInfo'] ?? {}) as Record<string, unknown>;
console.log('原始 init :', String(bi['init'] ?? '').slice(0, 260));
console.log('原始 toc  :', String((raw['ruleToc'] as Record<string, unknown> | undefined)?.['chapterList'] ?? '').slice(0, 200));

const DIAG =
  '<js>cache.put("diag", JSON.stringify({' +
  't: typeof result, ' +
  'ctor: String(result && result.constructor && result.constructor.name), ' +
  'hasMatch: String(typeof (result && result.match)), ' +
  'matchPlain: String(result.match(/__NUXT__/)).slice(0, 70), ' +
  'matchStar: String(result.match(/__NUXT__[^<]*/)).slice(0, 70), ' +
  'strMatchStar: String(String(result).match(/__NUXT__[^<]*/)).slice(0, 70), ' +
  'inner: String(result).slice(0, 60)' +
  '})); result; </js>';

/**
 * 第二次诊断：**保留真实 init**，只把 `ruleToc.chapterList` 换成诊断版 ——
 * 检验「目录阶段能否读到 init 写的 kkmh」+「NUXT JSON 的结构长什么样」。
 */
const TOC_DIAG =
  '<js>var raw=cache.get("kkmh"); cache.put("tocDiag", JSON.stringify({' +
  'kkmhType: typeof raw, kkmhLen: String(raw).length, kkmhHead: String(raw).slice(0,80), ' +
  'keys: (function(){try{return Object.keys(JSON.parse(String(raw))).slice(0,10).join(",")}catch(e){return "ERR:"+e.message}})(), ' +
  'dataLen: (function(){try{var o=JSON.parse(String(raw)); return o.data?o.data.length:"no-data"}catch(e){return "ERR"}})(), ' +
  'd0keys: (function(){try{var o=JSON.parse(String(raw)).data[0]; return Object.keys(o).join(",")}catch(e){return "ERR:"+e.message}})(), ' +
  'd0comicList: (function(){try{var o=JSON.parse(String(raw)).data[0]; return o.comicList?("len="+o.comicList.length+"|first="+JSON.stringify(o.comicList[0]).slice(0,150)):"无 comicList"}catch(e){return "ERR:"+e.message}})(), ' +
  'd0topic: (function(){try{var o=JSON.parse(String(raw)).data[0]; return o.topicInfo?Object.keys(o.topicInfo).slice(0,14).join(","):"无 topicInfo"}catch(e){return "ERR"}})(), ' +
  'ge: (function(){try{ java.setContent(cache.get("kkmh")); var els=java.getElements("$.data[*].comicList[*]"); return els==null?"null":("type="+typeof els+" len="+(els.length!==undefined?els.length:"?")+" ctor="+(els&&els.constructor&&els.constructor.name)) }catch(e){return "ERR:"+e.message}})(), ' +
  'geSelf: (function(){try{ java.setContent(JSON.stringify({data:[{comicList:[{id:1},{id:2}]}]})); var e2=java.getElements("$.data[*].comicList[*]"); return "isArr="+Array.isArray(e2)+" ctor="+(e2&&e2.constructor&&e2.constructor.name)+" j="+JSON.stringify(e2).slice(0,80) }catch(e){return "ERR:"+e.message}})(), ' +
  'gsSelf: (function(){try{ java.setContent(JSON.stringify({data:[{comicList:[{id:1},{id:2}]}]})); return "d0="+java.getString("$.data[0].comicList")+" |id0="+java.getString("$.data[0].comicList[0].id") }catch(e){return "ERR:"+e.message}})(), ' +
  'gsSelf2: (function(){try{ var r=java.getElements("$.data[*].comicList[*]"); return "afterGetString isArr="+Array.isArray(r)+" size="+(r&&r.size?r.size():"no-size")+" len="+r.length }catch(e){return "ERR:"+e.message}})()' +
  '})); result=[]; </js>';

// 保留**真实 init**（第一轮已证明它没问题），只把目录规则换成诊断版
const patched = {
  ...raw,
  ruleToc: { ...((raw['ruleToc'] as Record<string, unknown> | undefined) ?? {}), chapterList: TOC_DIAG },
};
const compiled = compileBookSource(patched);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败：' + JSON.stringify(compiled.issues));

const ctx = {
  reqId: 'probe-cache-kk',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown }) {
      const r = await fetch(url, {
        method: opts?.method ?? 'GET',
        headers: (opts?.headers ?? {}) as Record<string, string>,
        ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
        signal: AbortSignal.timeout(25_000),
        redirect: 'follow',
      });
      const t = await r.text();
      console.log(`→ ${(opts?.method ?? 'GET')} ${url.slice(0, 120)} ← ${r.status} len=${t.length}`);
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: {
    async eval(o: { code?: string }) {
      console.log('   [sandbox.eval] 被调用（说明该脚本走 worker 路由）len=', String(o?.code ?? '').length);
      return '';
    },
  },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();

// 先搜索拿到真实 book 对象（detail 需要 bookUrl/name）
const found = (await eng.search(compiled.rule, { action: 'search', keyword: '剑' }, ctx)) as unknown as {
  items?: Array<{ payload?: Record<string, unknown> }>;
};
const book = found.items?.[0]?.payload;
console.log('book:', JSON.stringify(book).slice(0, 160));
if (!book) throw new Error('搜索无结果');

const det = (await eng.detail(compiled.rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as Record<string, unknown>;
console.log('\n详情 title =', det['title'], '| chapters =', (det['chapters'] as unknown[] | undefined)?.length);

const storage = ctx.storage as unknown as { get: (k: string) => Promise<string | undefined> };
const vars = ctx.variables as unknown as { get: (k: string) => unknown };
const bag = vars.get('__srcCache');
console.log('\n__srcCache =', String(bag).slice(0, 900));
console.log('storage    =', String(await storage.get(`source-cache:${String(raw['bookSourceUrl'])}`)).slice(0, 400));
try {
  const parsed = JSON.parse(String(bag)) as Record<string, { v?: string }>;
  const tocV = String(parsed['tocDiag']?.v ?? '');
  const i = tocV.lastIndexOf('"ge"');
  const j = tocV.lastIndexOf('"geSelf"');
  console.log('\n【geSelf（自造 JSON：java.setContent + getElements）】', j >= 0 ? tocV.slice(j, j + 240) : '(无)');
  for (const key of ['gsSelf', 'gsSelf2']) {
    const idx = tocV.lastIndexOf('"' + key + '"');
    console.log('【' + key + '】', idx >= 0 ? tocV.slice(idx, idx + 260) : '(无)');
  }
  console.log('\n【ge（java.setContent + getElements 实测）】', i >= 0 ? tocV.slice(i, i + 420) : '(tocDiag 里没有 ge —— 脚本可能在它之前就抛了)');
  console.log('【init 写后是否留在缓存里】', Object.keys(parsed).join(', '));
} catch (e) {
  console.log('\n【bag 不可解析】', (e as Error).message);
}
if (DIAG) void DIAG; // 第一轮诊断脚本（保留备查，本轮不用）
