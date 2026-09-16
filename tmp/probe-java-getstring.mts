/**
 * 隔离验证：worker 路径下 `java.getString(rule)`（AnalyzeRule 规则桥，经 RPC 回宿主）
 * 与「<js> 段求值结果作为下一段内容」的链路是否可用。
 * 对应案例：全免漫画 ruleToc.chapterList（<js> 里 java.getString("$.data") + AES 解密 + $.chapters[*]）
 */
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';
import { jsonGetString } from '../packages/core/src/index';

const pool = createWorkerSandboxPool({ size: 1 });
const vars = createVariableStore();

// 宿主 evalRule（等价于 engine 的 evalRuleFull 的 JSONPath 快路径）
const evalRule = (rule: string, value: unknown): string => {
  try {
    if (rule.startsWith('$')) return jsonGetString(rule, value as never, { baseUrl: '', variables: vars, jsEval: () => '' });
  } catch { /* ignore */ }
  return '';
};

const ev = createHybridJsEvaluator({
  variables: vars,
  pool,
  evalRule,
  http: async () => ({ status: 200, headers: {}, body: '' }),
}) as (code: string, b: Record<string, unknown>) => unknown | Promise<unknown>;

const CONTENT = JSON.stringify({ data: { comic_id: 86351, chapters: [{ n: 1 }, { n: 2 }] } });

// ① java.getString 直连
try {
  const out1 = String(await Promise.resolve(ev('java.getString("$.data");', { $: CONTENT, result: CONTENT, baseUrl: '' })));
  console.log('① java.getString("$.data") →', out1.slice(0, 120));
} catch (e) {
  console.log('① 抛错：', String(e).slice(0, 200));
}

// ② 真实语料里的 chapterList 脚本形态（去掉 AES 那步，只验证 getString + String()）
const CODE2 = [
  'result=String(java.getString("$.data"));',
  'result;',
].join('\n');
try {
  const out2 = String(await Promise.resolve(ev(CODE2, { $: CONTENT, result: CONTENT, baseUrl: '' })));
  console.log('② result=String(java.getString("$.data")) →', out2.slice(0, 120));
} catch (e) {
  console.log('② 抛错：', String(e).slice(0, 200));
}

// ③ AES 桥是否在 worker 可用（该源用它解密章节 JSON）
try {
  const out3 = String(await Promise.resolve(ev(
    'java.aesBase64DecodeToString("AAAAAAAAAAAAAAAAAAAAAA==","4548ded8c9e02690","AES/CBC/PKCS5Padding","1992360ee9bc4f8f");',
    { $: CONTENT, baseUrl: '' },
  )));
  console.log('③ aesBase64DecodeToString →', JSON.stringify(out3).slice(0, 120));
} catch (e) {
  console.log('③ 抛错：', String(e).slice(0, 200));
}

process.exit(0);
