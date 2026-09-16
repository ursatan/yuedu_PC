/**
 * 腾讯漫画 category 细粒度探测：直接抓页面 + AnalyzeRule 解析 bookList。
 */
import { readFileSync } from 'node:fs';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.ts';
import { AnalyzeRule } from '../packages/core/src/selector/analyze.ts';
import {
  createHttpClient,
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
} from '../packages/core/src/index.ts';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___ac.qq.com.json', 'utf-8'));
const c = compileBookSource(raw);

const ctx = {
  reqId: 'tx', sourceId: 'tx', signal: AbortSignal.timeout(60000),
  http: createHttpClient(),
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
};

const url = 'https://ac.qq.com/Comic/all/theme/105/page/1';
const r = await ctx.http.request(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' } });
console.log('status:', r.status, 'len:', String(r.body).length);

const env = {
  baseUrl: url,
  variables: ctx.variables,
  javaExtra: {},
  jsEvalSync: () => '',
  jsEval: () => '',
  toAbsolute: (u) => new URL(u, url).href,
  sourceData: {},
};
const ar = new AnalyzeRule(env).setContent(r.body, url);
for (const rule of [
  '.ret-search-list@tag.li',
  '.ret-search-list@li',
  'class.ret-search-list@tag.li',
  '.mod_book_list@tag.li||.ret-search-list@tag.li||class.rank-ul@li||ol@li',
]) {
  try {
    const els = await ar.getElements(rule);
    console.log(`[${rule}] →`, els.length, 'elements');
    if (els.length) {
      const ia = new AnalyzeRule(env).setContent(els[0], url);
      console.log('  first name =', JSON.stringify(await ia.getString('h4@text||h3@a@text||a@text')));
      console.log('  first bookUrl =', JSON.stringify(await ia.getString('a@href')));
    }
  } catch (e) {
    console.log(`[${rule}] → ERROR`, String(e instanceof Error ? e.message : e).slice(0, 120));
  }
}
