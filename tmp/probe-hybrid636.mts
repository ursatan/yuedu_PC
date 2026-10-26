/** #636 第二层：在 worker 里跑**真实的外部脚本下载 + 嵌套 eval**链，看 Get 到底在哪一层丢 */
import fs from 'node:fs';
import { createVariableStore, createWorkerSandboxPool } from '../packages/core/src/index';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';

const A = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8');
const B = fs.readFileSync('tmp/jslib636/common.js', 'utf8');
const lib = A + '\n' + B;

const overlays = JSON.parse(fs.readFileSync('data/imported-sources.json', 'utf8'));
const arr = Array.isArray(overlays) ? overlays : (overlays.sources ?? Object.values(overlays));
const rec = (arr as any[]).find((x) => (x.id ?? '') === 'https___www.baozimh.com');
const raw = rec.raw ?? rec;
const loginUrlRule = String(raw.loginUrl ?? '');
const searchRule = String(raw.searchUrl ?? '').replace(/^<js>/, '').replace(/<\/js>$/, '').trim();

const BASE = 'https://qyyuapi.com/sy/js/包子漫画/';
const U = {
  loginUrl: `${BASE}loginUrl.js`,
  searchUrl: `${BASE}searchUrl.js`,
  ruleSearch: `${BASE}ruleSearch.js`,
};

const variables = createVariableStore();
const source = {
  bookSourceUrl: raw.bookSourceUrl,
  bookSourceName: raw.bookSourceName,
  loginUrl: loginUrlRule,
  getVariable: () => '',
  setVariable: () => {},
  getLoginInfoMap: () => null,
  getKey: () => '我的',
  getTag: () => '',
};

const pool = createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 120_000 });
const hy = createHybridJsEvaluator({ lib, pool, variables } as never) as unknown as (
  c: string,
  b: Record<string, unknown>,
) => Promise<unknown>;
const b = { source, key: '我的', page: 1, baseUrl: 'https://www.baozimh.com' };

const CASES: Array<[string, string]> = [
  ['控制器 typeof Get', `typeof Get + '/' + typeof Reload`],
  ['登录脚本(1 层)', `eval(String(Reload('${U.loginUrl}'))); typeof Get`],
  ['搜索脚本(真规则)', searchRule],
];
for (const [name, code] of CASES) {
  const t0 = Date.now();
  try {
    const v = await hy(code, b);
    console.log(name.padEnd(20), '⇒ OK', (Date.now() - t0 + 'ms').padEnd(8), String(v).slice(0, 80));
  } catch (e) {
    console.log(name.padEnd(20), '⇒ ERR', (Date.now() - t0 + 'ms').padEnd(8), String((e as Error).message).slice(0, 160));
  }
}
await pool.dispose?.();
