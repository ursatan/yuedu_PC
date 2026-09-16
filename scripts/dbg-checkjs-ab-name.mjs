/**
 * 点众阅读（同名多源）逐个 A/B：确认 loginCheckJs 拦截器到底修好了哪几个。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/engine.ts';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source.ts';
import {
  createHttpClient,
  createTraceSink,
  createVariableStore,
  createMemoryKeyValueStore,
} from '../packages/core/src/index.ts';

const NAME = process.argv[2] ?? '点众阅读';
const dir = 'data/sources/book-482';
const seen = new Set();
const list = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  try {
    const arr = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
    for (const s of Array.isArray(arr) ? arr : [arr]) {
      if (!s || !String(s.bookSourceName ?? '').includes(NAME)) continue;
      const key = String(s.bookSourceUrl) + '|' + String(s.bookSourceName);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(s);
    }
  } catch {
    /* skip */
  }
}

const mk = () => ({
  reqId: 'ab',
  sourceId: 'ab',
  signal: AbortSignal.timeout(60000),
  http: createHttpClient(),
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
});

const engine = new LegadoEngine();
console.log(`匹配「${NAME}」的源：${list.length} 个\n`);
for (const raw of list) {
  const c = compileBookSource(raw);
  if (!c.ok || !c.rule) {
    console.log(`- ${raw.bookSourceUrl} 编译失败`);
    continue;
  }
  const withJs = await engine
    .search(c.rule, { action: 'search', keyword: '我' }, mk())
    .then((r) => `${r.items.length} 条`)
    .catch((e) => `${e?.code}@${e?.stage}`);
  const without = await engine
    .search({ ...c.rule, loginCheckJs: '' }, { action: 'search', keyword: '我' }, mk())
    .then((r) => `${r.items.length} 条`)
    .catch((e) => `${e?.code}@${e?.stage}`);
  console.log(`${withJs !== without ? '⚠️ ' : '   '}${String(raw.bookSourceUrl).slice(0, 34).padEnd(36)} 含=${withJs.padEnd(16)} 剥=${without}`);
}
