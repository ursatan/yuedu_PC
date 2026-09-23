/**
 * 类AN 排查：`source.put` 已确认落盘（日志有证据），但同请求内 `source.get` 读不回来。
 * 本探针把 `source` 绑定的**可见面**打出来，定位是「取到的方法不对」还是「槽位不一致」。
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const raw = {
  bookSourceName: 'kv探针源',
  bookSourceUrl: 'https://kv.test/',
  bookSourceType: 0,
  ruleBookInfo: {
    name: `@js: source.put('dev','ABC'); '书名'`,
    // 逐步放大探针信息
    author: `@js: [typeof source.get, typeof source.put, JSON.stringify(source.get('dev')), JSON.stringify(globalThis.source === source)].join('|')`,
  },
};
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败：${JSON.stringify(compiled.issues)}`);

const ctx = {
  reqId: 'kv',
  sourceId: 'kv.test',
  signal: new AbortController().signal,
  http: {
    async request(url: string) {
      return { status: 200, headers: {}, body: '<html><body>x</body></html>', url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const d = (await new LegadoEngine().detail(compiled.rule, { action: 'detail', id: JSON.stringify({ bookUrl: 'https://kv.test/' }) }, ctx)) as unknown as Record<string, unknown>;
console.log('title  =', JSON.stringify(d['title']));
console.log('subtitle(author) =', JSON.stringify(d['subtitle']));
const st = ctx as unknown as { variables: { get: (k: string) => unknown }; storage: { get: (k: string) => Promise<string | undefined> } };
console.log('__sourceKV 槽 =', JSON.stringify(st.variables.get('__sourceKV')));
console.log('storage source-kv =', JSON.stringify(await st.storage.get('source-kv:kv.test')));
console.log('data/kv.json 里有该键吗 =', Object.keys(JSON.parse(readFileSync('data/kv.json', 'utf8'))).includes('source-kv:kv.test'));
