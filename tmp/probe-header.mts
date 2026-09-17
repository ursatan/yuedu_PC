/**
 * 源级 `header` 规则（接口鉴权/签名头）求值诊断。
 *
 * 目的：把「星空小说 Unauthorized」「酷狗 err signature」这类**接口鉴权**失败
 * 从「站点侧不可控」的结论里拆出来，落到引擎能力上验证：
 *   源 header 规则 = `@js:` 脚本 → `eval(String(source.bookSourceComment))` 注入函数库
 *   → `headers.sign = sign(body(headers))` → 返回 JSON 字符串。
 *
 * 用法：pnpm exec tsx tmp/probe-header.mts <源文件名关键字>
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createWorkerSandboxPool } from '../packages/core/src/sandbox/worker-pool';
import { createVariableStore } from '../packages/core/src/store';

const dir = 'data/sources/book-482';
const want = process.argv[2] ?? 'zonghengxiaoshuo';
const file = readdirSync(dir).find((f) => f.includes(want));
if (!file) throw new Error(`找不到源：${want}`);
const src = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>;
console.log('源：', src['bookSourceName'], '| 文件：', file);

const header = String(src['header'] ?? '');
console.log('header 规则前 80 字：', header.slice(0, 80).replace(/\n/g, ' ⏎ '));
console.log('bookSourceComment 长度：', String(src['bookSourceComment'] ?? '').length);

// 源桩：字段全量展开 + BaseSource 方法桩（与 engine.makeSourceStub 的字段面一致）
const sourceStub: Record<string, unknown> = {
  ...src,
  getKey: () => String(src['bookSourceUrl'] ?? ''),
  getComment: () => String(src['bookSourceComment'] ?? ''),
};

const pool = createWorkerSandboxPool({ size: 1 });
const ev = createHybridJsEvaluator({
  variables: createVariableStore(),
  pool,
  http: async () => ({ status: 200, headers: {}, body: '' }),
}) as (code: string, bindings: Record<string, unknown>, opts?: unknown) => unknown;

const code = header.startsWith('@js:') ? header.slice(4) : header;
try {
  const out = await Promise.resolve(ev(code, { source: sourceStub, baseUrl: String(src['bookSourceUrl'] ?? '') }));
  console.log('✅ header 规则返回：', typeof out === 'string' ? out : JSON.stringify(out));
} catch (e) {
  console.log('❌ header 规则抛错：', (e as Error).message);
  console.log((e as Error).stack?.split('\n').slice(0, 6).join('\n'));
}
await (pool as unknown as { destroy?: () => Promise<void> }).destroy?.();
