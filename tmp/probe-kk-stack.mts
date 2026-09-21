/**
 * 探针：🎨快看漫画 detail 失败（`Cannot read properties of undefined (reading 'slice')`）的**宿主栈**。
 *
 * 该错误**没有规则片段**（`explainJsError` 没加东西）⇒ 是引擎 TS 侧抛的，不是源脚本。
 * 目标：拿到真实 throw 位置，再决定是修引擎还是判站点。
 */
import { readFileSync } from 'node:fs';
import {
  createJsEvaluator,
  createVariableStore,
  createMemoryKeyValueStore,
  createTraceSink,
  createHttpClient,
} from '../packages/core/src/index';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';

const d = JSON.parse(readFileSync('data/sources/book-482/https___m.kuaikanmanhua.com_.json', 'utf-8')) as Record<string, unknown>;
const compiled = compileBookSource(d);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败: ' + JSON.stringify(compiled.issues));

const variables = createVariableStore();
const ctx = {
  reqId: 'probe',
  sourceId: String(d['bookSourceUrl']),
  signal: new AbortController().signal,
  http: createHttpClient({}),
  sandbox: undefined,
  trace: createTraceSink(),
  variables,
  storage: createMemoryKeyValueStore(),
  jsEval: createJsEvaluator({ variables }),
} as unknown as Parameters<LegadoEngine['detail']>[2];

const eng = new LegadoEngine();
try {
  const r = await eng.detail(
    compiled.rule,
    {
      action: 'detail',
      id: JSON.stringify({ bookUrl: 'https://m.kuaikanmanhua.com/mobile/3963/list/', name: '执子之剑' }),
    } as never,
    ctx,
  );
  console.log('详情 OK | title=', r.title, '| chapters=', r.chapters?.length);
} catch (e) {
  const err = e as Error & { stack?: string; detail?: unknown; cause?: unknown };
  console.log('抛错:', err.message);
  console.log('--- stack ---');
  console.log(String(err.stack ?? '').split('\n').slice(0, 14).join('\n'));
  console.log('--- detail ---', JSON.stringify(err.detail ?? null).slice(0, 300));
  if (err.cause) console.log('--- cause ---', String((err.cause as Error).stack ?? err.cause).split('\n').slice(0, 8).join('\n'));
}
