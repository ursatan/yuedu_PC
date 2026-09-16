/**
 * A/B：loginCheckJs 是否导致回归？
 * 同一份源、同一台机器，跑两次 search：①原样（含 loginCheckJs）②剥掉 loginCheckJs。
 * 直接离线跑引擎 + 真 http，不走服务。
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

const TARGETS = (process.argv[2] ?? '兽人小说站,Linpx,书旗小说,晋江文学,三五中文,霹雳书屋,点众阅读,禁漫天堂').split(',');

function loadSources() {
  const dir = 'data/sources/book-482';
  const out = [];
  const seen = new Set();
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    try {
      const arr = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
      for (const s of Array.isArray(arr) ? arr : [arr]) {
        if (!s || !s.bookSourceUrl) continue;
        const key = String(s.bookSourceUrl) + '|' + String(s.bookSourceName);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(s);
      }
    } catch {
      /* 坏文件跳过 */
    }
  }
  return out;
}

function makeCtx() {
  return {
    reqId: 'ab',
    sourceId: 'ab',
    signal: AbortSignal.timeout(120000),
    http: createHttpClient({ 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' }),
    sandbox: { async eval() { return ''; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: createMemoryKeyValueStore(),
  };
}

const all = loadSources();
const engine = new LegadoEngine();

for (const t of TARGETS) {
  const raw = all.find((s) => String(s.bookSourceName ?? '').includes(t));
  if (!raw) {
    console.log(`── ${t}: 未找到源`);
    continue;
  }
  const c = compileBookSource(raw);
  if (!c.ok || !c.rule) {
    console.log(`── ${t}: 编译失败`);
    continue;
  }
  const withJs = await engine
    .search(c.rule, { action: 'search', keyword: '我' }, makeCtx())
    .then((r) => `${r.items.length} 条`)
    .catch((e) => `${e?.code ?? 'ERR'}@${e?.stage ?? ''}`);
  const stripped = { ...c.rule, loginCheckJs: '' };
  const without = await engine
    .search(stripped, { action: 'search', keyword: '我' }, makeCtx())
    .then((r) => `${r.items.length} 条`)
    .catch((e) => `${e?.code ?? 'ERR'}@${e?.stage ?? ''}`);
  const flag = withJs === without ? '  ' : '⚠️';
  console.log(`${flag} ${t.padEnd(14)} 含 checkJs = ${withJs.padEnd(18)} 剥掉 = ${without}`);
}
