/** 晋江文学 jsLib 的 this.* 探针：L1 vs worker 两条路径下 this.getHeaderMap 是否可用 */
import { readFileSync, readdirSync } from 'node:fs';
import { createJsEvaluator, createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const dir = 'data/sources/book-482';
const file = readdirSync(dir).find((f) => f.includes('jjwxc'));
if (!file) throw new Error('找不到晋江源');
const raw = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8')) as Record<string, unknown>;
const lib = String(raw['jsLib'] ?? '');
console.log('jsLib 长度', lib.length, '| file', file);
console.log('库里有 Packages./JavaImporter 吗:', /\bJavaImporter\b|\bPackages\s*\./.test(lib));

const code = `JSON.stringify({ hasThis: typeof this, hgm: typeof this.getHeaderMap, keys: Object.keys(this).length })`;

const l1 = createJsEvaluator({
  variables: createVariableStore(),
  lib,
  getSourceHeaders: () => ({ sign: 'S1' }),
});
console.log('L1   :', String(l1(code, {})));

const pool = createWorkerSandboxPool({ size: 1 });
const hybrid = createHybridJsEvaluator({
  variables: createVariableStore(),
  lib,
  pool,
  getSourceHeaders: () => ({ sign: 'S1' }),
  http: async () => ({ status: 200, headers: {}, body: '{"items":[]}' }),
});
// 用 java.ajax 强制走 worker（该库不含 Packages/，不会被桥守卫拦回 L1）
const workerCode = `java.ajax("https://h.test/a"); JSON.stringify({ hgm: typeof this.getHeaderMap, hd: JSON.stringify(this.getHeaderMap ? this.getHeaderMap() : null), map: (function(){ try { return String(Map.call(this, "sign")) } catch (e) { return "ERR:" + e.message } })() })`;
console.log('worker:', String(await Promise.resolve(hybrid(workerCode, {}))));
await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
