/** 判定 user_Check 从哪来、它的闭包能不能看到 lib 的 Get */
import fs from 'node:fs';
import { createVariableStore, createWorkerSandboxPool } from '../packages/core/src/index';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';

const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const overlays = JSON.parse(fs.readFileSync('data/imported-sources.json', 'utf8'));
const arr = Array.isArray(overlays) ? overlays : (overlays.sources ?? Object.values(overlays));
const raw = ((arr as any[]).find((x) => (x.id ?? '') === 'https___www.baozimh.com')!).raw ?? {};
const variables = createVariableStore();
const source = {
  bookSourceUrl: raw.bookSourceUrl,
  bookSourceName: raw.bookSourceName,
  loginUrl: String(raw.loginUrl ?? ''),
  getVariable: () => '',
  setVariable: () => {},
  getLoginInfoMap: () => null,
  getKey: () => '我的',
};
const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 120_000 });
const hy = createHybridJsEvaluator({ lib, pool, variables } as never) as unknown as (c: string, b: Record<string, unknown>) => Promise<unknown>;
const b = { source, key: '我的', page: 1, baseUrl: 'https://www.baozimh.com' };

const CASES: Array<[string, string]> = [
  ['de.js 后 typeof', `eval(String(Reload('https://qyyuapi.com/sy/js/包子漫画/loginUrl.js')));eval(String(Reload('https://qyyuapi.com/de.js')));typeof user_Check + '/' + typeof Get`],
  ['调 user_Check()', `eval(String(Reload('https://qyyuapi.com/sy/js/包子漫画/loginUrl.js')));eval(String(Reload('https://qyyuapi.com/de.js')));user_Check();'ok'`],
];
for (const [n, code] of CASES) {
  try {
    const v = await hy(code, b);
    console.log(n.padEnd(18), '⇒ OK', String(v).slice(0, 120));
  } catch (e) {
    console.log(n.padEnd(18), '⇒ ERR', String((e as Error).message).slice(0, 160));
  }
}
await pool.dispose?.();
