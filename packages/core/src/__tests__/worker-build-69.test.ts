/**
 * **R69（D-13 第一步）**：「worker 侧构建步骤」的边界锁。
 *
 * ## 这轮引入了什么
 * core 仍然不出 dist（`exports` 全指源码，11 个包继续源码直编）；只给 worker 补一段构建：
 * `sandbox/worker-parts/*.ts`（真 TS）→ `node scripts/build-worker-src.mjs`（TypeScript Compiler API）
 * → `sandbox/worker-parts.generated.ts`（入库）→ `worker-src.ts` 插值拼进 `WORKER_SRC`。
 *
 * ## 这 3 条锁什么
 *  ① **漂移**：产物必须与源码一致（`--check` 退出码 0）——「改了 TS 忘了构建」立刻红；
 *  ② **落地**：产物文本**逐字**出现在 `WORKER_SRC` 里，且整段仍可被 `vm.Script` 解析、
 *     三个函数名都还在（少一个 = worker 缺 AES/DES、JSON 就地取值或头规整）；
 *  ③ **边界**：模板串里**不再**有那三个函数的实现（只留插值），part 源文件是真 TS
 *     （有类型注解、无 `import`/`export` —— 否则编译产物会被拼成模块语法，eval 直接炸）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { WORKER_SRC } from '../sandbox/worker-src';
import { WORKER_PARTS_SOURCE } from '../sandbox/worker-parts.generated';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 跑构建脚本的 `--check`（异步 spawn：本机沙箱下同步 spawn 会 EBUSY） */
function checkDrift(): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['scripts/build-worker-src.mjs', '--check'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => {
      out += String(d);
    });
    p.stderr.on('data', (d) => {
      out += String(d);
    });
    p.on('close', (code) => resolve({ code, out }));
  });
}

test('R69 ① 构建产物与 worker-parts 源码一致（改 TS 必须重新构建）', async () => {
  const r = await checkDrift();
  assert.equal(r.code, 0, `node scripts/build-worker-src.mjs --check 失败：${r.out.slice(0, 600)}`);
});

test('R69 ② 产物逐字拼进 WORKER_SRC，且整段仍可解析', () => {
  assert.ok(WORKER_PARTS_SOURCE.length > 4_000, `产物只有 ${WORKER_PARTS_SOURCE.length} 字符，不像三个函数的体量`);
  assert.ok(WORKER_SRC.includes(WORKER_PARTS_SOURCE), 'WORKER_SRC 里必须逐字含构建产物（插值不能丢）');
  assert.doesNotThrow(() => new vm.Script(WORKER_SRC), 'WORKER_SRC 仍是可编译的 JS 文本');
  for (const name of ['__yueduSymCrypto', '__yueduJsonPathGetLocal', '__yueduHeaderArg']) {
    assert.ok(WORKER_SRC.includes(`function ${name}(`), `${name} 必须还在 worker 里`);
    assert.ok(WORKER_PARTS_SOURCE.includes(`function ${name}(`), `${name} 应由构建产物提供，而不是手抄进模板`);
  }
});

test('R69 ③ 边界：模板只留插值，part 源必须是「脚本风格的真 TS」', () => {
  const src = read('packages/core/src/sandbox/worker-src.ts');
  assert.match(src, /\$\{WORKER_PARTS_SOURCE\}/, 'worker-src.ts 必须用插值取产物');
  assert.match(src, /from '\.\/worker-parts\.generated'/, 'worker-src.ts 必须 import 产物');
  for (const name of ['__yueduSymCrypto', '__yueduJsonPathGetLocal', '__yueduHeaderArg']) {
    assert.ok(!src.includes(`function ${name}(`), `${name} 的实现不该再留在模板里（它已搬进 worker-parts）`);
  }

  const part = read('packages/core/src/sandbox/worker-parts/legacy-helpers.ts');
  assert.ok(!/^\s*(?:import|export)\b/m.test(part), 'part 必须是脚本风格（无 import/export），否则产物会是模块语法');
  assert.match(part, /: unknown/, 'part 必须带类型注解（否则「真 TS」没有意义）');
  assert.match(part, /^declare function toKeyBytes\(/m, '跨作用域名字要用 declare 声明（不发射代码）');
});
