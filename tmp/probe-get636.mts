/**
 * `#636` 第二层定位：**同一段规则代码，在 L1 与 worker 两路下能否看到 jsLib 的顶层声明**。
 *
 * 素材：`tmp/jslib636/` 里的 jsLib.js（47,266B）+ common.js（173,872B）+ ruleSearch.js（3,394B）。
 * 规则代码取自包子漫画的 `searchUrl`：`eval(String(Reload('.../ruleSearch.js')))`。
 *
 * 用法：`npx tsx tmp/probe-get636.mts`
 */
import fs from 'node:fs';

import { createVariableStore, createWorkerSandboxPool } from '../packages/core/src/index';
import { createHybridJsEvaluator, createJsEvaluator } from '../packages/core/src/selector/js';

const lib =
  fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');

const CODE = `eval(String(Reload('https://qyyuapi.com/sy/js/包子漫画/ruleSearch.js')));`;

/** 最小 source 桩：`Get`/`Reload` 只用 `getVariable` 与几个字段 */
const source = {
  bookSourceUrl: 'https://www.baozimh.com',
  bookSourceName: '包子漫画',
  searchUrl: CODE,
  loginUrl: fs.readFileSync('tmp/jslib636/loginUrl.txt', 'utf8'),
  getVariable: () => '{}',
  getKey: () => '',
  put: () => {},
  get: () => '',
  setVariable: () => {},
};
const cookie = { getKey: () => '', header: () => '', setCookie: () => {}, remove: () => {} };
const variables = createVariableStore();
const bindings = { source, key: '我的', page: 1, baseUrl: 'https://www.baozimh.com' };

async function main(): Promise<void> {
  console.log('lib 长度', lib.length, '| 含 function Get:', /function\s+Get\s*\(/.test(lib));

  // ① L1（纯宿主，同步）
  const l1 = createJsEvaluator({ lib, variables } as never);
  const t1 = Date.now();
  try {
    const v = l1(CODE, bindings as never);
    console.log('L1  ⇒ OK', Date.now() - t1 + 'ms', '结果类型', typeof v, String(v).slice(0, 80));
  } catch (e) {
    console.log('L1  ⇒ ERR', Date.now() - t1 + 'ms', String((e as Error).message).slice(0, 200)); console.log('   stack:', String((e as Error).stack).split('\n').slice(0,4).join(' | ').slice(0,400));
  }

  // ①b 只加载 common.js（验证「jsLib.js 没进 lib」的假设）
  const l1b = createJsEvaluator({ lib: fs.readFileSync('tmp/jslib636/common.js', 'utf8'), variables } as never);
  try {
    const v = l1b(CODE, bindings as never);
    console.log('L1(common only) ⇒ OK', String(v).slice(0, 60));
  } catch (e) {
    console.log('L1(common only) ⇒ ERR', String((e as Error).message).slice(0, 90));
  }

  // ② worker（真链路）
  const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 60_000 });
  const hy = createHybridJsEvaluator({ lib, pool, variables } as never) as unknown as (
    c: string,
    b: Record<string, unknown>,
  ) => unknown;
  const t2 = Date.now();
  try {
    const v = await hy(CODE, bindings as Record<string, unknown>);
    console.log('WRK ⇒ OK', Date.now() - t2 + 'ms', '结果类型', typeof v, String(v).slice(0, 80));
  } catch (e) {
    console.log('WRK ⇒ ERR', Date.now() - t2 + 'ms', String((e as Error).message).slice(0, 160));
  }
  await pool.dispose?.();
}

await main();
