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
 *     每个已迁函数名都还在（少一个 = worker 缺 AES/DES、JSON 就地取值、头规整、RSA·DES 助手或 cacheNum）；
 *  ③ **边界**：模板串里**不再**有这些函数的实现（只留插值），part 源文件是真 TS
 *     （有类型注解、无 `import`/`export` —— 否则编译产物会被拼成模块语法，eval 直接炸）。
 *
 * R70 追加：`symIv` … `cacheNum` 共 11 个（三块各自独立，见 part 里的「R70 第一/二/三块」分段）。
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

/** 已迁进 `worker-parts` 的名字：R69 三个 + R70 三块 11 个 + R72 工厂 1 个 */
const MIGRATED = [
  '__yueduSymCrypto',
  '__yueduJsonPathGetLocal',
  '__yueduHeaderArg',
  // R70 第一块（#540 / B-12 RSA·DES 助手）
  'symIv',
  'b64Bytes',
  'derLen',
  'wrapPkcs1Private',
  'wrapPkcs1Public',
  'signCharset',
  'readSignKey',
  // R70 第二块（与宿主 L1 同名）
  'toKeyBytes',
  'decodeAutoCipher',
  'digestAlgoName',
  // R70 第三块（cache.getInt 家族）
  'cacheNum',
  // R72（D-13 第二档 S1.1）：this 作用域的工厂版
  'createWorkerThisScope',
  // R76（S1.2）：cookie 桩的工厂版
  'createWorkerCookieStub',
  // R77（S1.3）：cache 桩的工厂版
  'createWorkerCacheStub',
  // R78（S2）：java 桩的工厂版（模板里最大的一块，612 行）
  'createWorkerJavaStub',
  // R79（S3）：runEval 主干（模板里最后一块；S1/S2 之后只剩 430 行）
  'createWorkerRunEval',
] as const;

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
  assert.ok(WORKER_PARTS_SOURCE.length > 4_000, `产物只有 ${WORKER_PARTS_SOURCE.length} 字符，不像这些函数的体量`);
  assert.ok(WORKER_SRC.includes(WORKER_PARTS_SOURCE), 'WORKER_SRC 里必须逐字含构建产物（插值不能丢）');
  assert.doesNotThrow(() => new vm.Script(WORKER_SRC), 'WORKER_SRC 仍是可编译的 JS 文本');
  for (const name of MIGRATED) {
    assert.ok(WORKER_SRC.includes(`function ${name}(`), `${name} 必须还在 worker 里`);
    assert.ok(WORKER_PARTS_SOURCE.includes(`function ${name}(`), `${name} 应由构建产物提供，而不是手抄进模板`);
  }
  // `RSA_ALG_ID` 是 var 而不是函数：单独锁一条，避免「只搬了包装函数、常量留在模板」的半搬状态
  assert.ok(WORKER_PARTS_SOURCE.includes('var RSA_ALG_ID ='), 'RSA_ALG_ID 应随 wrapPkcs1* 一起搬进 part');
});

test('R69 ③ 边界：模板只留插值，part 源必须是「脚本风格的真 TS」', () => {
  const src = read('packages/core/src/sandbox/worker-src.ts');
  // R79：S3 之后**所有**装配行都在 part 里（它们本就是 runEval 的局部），模板只剩插值与模块级常量。
  const runEvalPart = read('packages/core/src/sandbox/worker-parts/run-eval.ts');
  assert.match(src, /\$\{WORKER_PARTS_SOURCE\}/, 'worker-src.ts 必须用插值取产物');
  assert.match(src, /from '\.\/worker-parts\.generated'/, 'worker-src.ts 必须 import 产物');
  for (const name of MIGRATED) {
    assert.ok(!src.includes(`function ${name}(`), `${name} 的实现不该再留在模板里（它已搬进 worker-parts）`);
  }
  assert.ok(!src.includes('var RSA_ALG_ID'), 'RSA_ALG_ID 也不该留在模板里（随 wrapPkcs1* 一起搬走）');
  // R72：thisScope 是「对象字面量」不是函数，单列一条（否则只查 `function` 会漏掉它）
  assert.ok(!src.includes('const thisScope = {'), 'thisScope 的字面量不该再留在模板里');
  assert.match(src, /const thisScope = createWorkerThisScope\(\{ rpc \}\);/, '模板里要留 thisScope 的装配行（它是模块级常量）');
  // R76：cookie 桩同理（`new Proxy(...)` 连注释一起搬走；装配行随 runEval 进了 part）
  assert.ok(!src.includes('const cookie = new Proxy('), 'cookie 桩的 Proxy 字面量不该再留在模板里');
  assert.match(runEvalPart, /const cookie = createWorkerCookieStub\(\{ rpc \}\);/, 'cookie 桩的装配行在 run-eval part 里');
  // R77：cache 桩同理（装配行显式传 cacheNum —— 它已在 legacy-helpers 里）
  assert.ok(!src.includes('const cache = new Proxy('), 'cache 桩的 Proxy 字面量不该再留在模板里');
  assert.match(runEvalPart, /const cache = createWorkerCacheStub\(\{ rpc, cacheNum \}\);/, 'cache 桩的装配行要显式传 cacheNum');
  // R78：java 桩（612 行）整体出模板：字面量走人、装配行显式列依赖、每次求值的状态逐个传
  assert.ok(!src.includes('const java = new __yueduHostProxy('), 'java 桩的 Proxy 字面量不该再留在模板里');
  assert.match(runEvalPart, /const java = createWorkerJavaStub\(\{/, 'java 桩要留装配行（工厂的唯一调用点）');
  for (const dep of ['ruleState', 'localVars', 'bindings', 'getFull: () => full', 'hostProxy: __yueduHostProxy']) {
    assert.ok(runEvalPart.includes(dep), `java 桩的装配行必须显式带入 ${dep}（这些是每次求值一份的局部状态）`);
  }
  // R79：runEval 主干本身
  assert.ok(!src.includes('async function runEval('), 'runEval 的实现不该再留在模板里');
  assert.match(src, /const runEval = createWorkerRunEval\(\{/, '模板里要留 runEval 的装配行');
  assert.match(
    runEvalPart,
    /async function runEval\(msg: WorkerEvalMsg, retried\?: boolean\): Promise<RunEvalResult>/,
    'runEval 必须带类型（这才是「真 TS」的收益）',
  );
  // 不变量①：每次求值一份的状态必须在**函数内**新建，不能提到工厂层
  const factoryHead = runEvalPart.slice(0, runEvalPart.indexOf('async function runEval('));
  for (const state of ['localVars', 'ruleState']) {
    assert.ok(!factoryHead.includes(`const ${state} =`), `${state} 不许在工厂层缓存（会跨求值串味）`);
  }
  assert.match(runEvalPart, /const localVars = new Map<string, string>\(\);/, 'localVars 必须在 runEval 内新建');
  assert.match(runEvalPart, /const ruleState = \{ content: __ruleContentPreset \};/, 'ruleState 必须在 runEval 内新建');

  // 产物必须是纯脚本：`import type` 在源码里合法，但绝不能漏进产物
  assert.ok(!/^\s*(?:import|export)\b/m.test(WORKER_PARTS_SOURCE), '构建产物里不能出现 import/export');

  // 扫**全部** part 源文件（除类型文件）：脚本风格 + 真 TS
  const dir = 'packages/core/src/sandbox/worker-parts';
  const parts = fs
    .readdirSync(path.join(ROOT, dir))
    .filter((f) => f.endsWith('.ts') && f !== 'worker-types.ts');
  assert.ok(parts.length >= 2, `part 源文件应至少有 2 个，实测 ${parts.join(', ')}`);
  for (const f of parts) {
    const body = read(`${dir}/${f}`);
    // R72 起允许 `import type`（不发射）；值导入与 `export` 仍然禁止
    assert.ok(
      !/^\s*(?:import(?!\s+type\b)|export)\b/m.test(body),
      `${f} 只能是脚本风格（允许 import type；禁止值导入与 export）`,
    );
    assert.match(body, /:\s*[A-Za-z_$]/, `${f} 必须带类型注解（否则「真 TS」没有意义）`);
  }

  const part = read(`${dir}/legacy-helpers.ts`);
  // R70：`toKeyBytes` 从「declare（模板提供）」变成了本文件的真实现 ⇒ 必须没有 declare、必须有实现
  assert.ok(!/^declare function toKeyBytes\(/m.test(part), 'toKeyBytes 已迁进 part，不能再 declare');
  assert.match(part, /^function toKeyBytes\(/m, 'toKeyBytes 的实现必须在 part 里');

  // R72：工厂的签名必须是「收 deps」，而不是继续借模板的全局名
  const factory = read(`${dir}/stubs-this-scope.ts`);
  assert.match(factory, /^import type \{[^}]*\} from '\.\/worker-types';/m, '工厂的类型契约来自 worker-types（import type）');
  assert.match(factory, /function createWorkerThisScope\(deps: ThisScopeDeps\): ThisScope/, '工厂必须显式收 deps 并声明返回面');
  assert.match(factory, /const rpc = deps\.rpc;/, '工厂必须从 deps 取 rpc（不许直接引用模板的全局 rpc）');

  // R78：java 桩工厂 —— 三条不变量各一条断言（每次求值一份 / 禁裸 Proxy / 面不变）
  const javaPart = read(`${dir}/stubs-java.ts`);
  assert.match(javaPart, /function createWorkerJavaStub\(deps: JavaStubDeps\): JavaStub/, 'java 工厂必须显式收 deps 并声明返回面');
  assert.ok(!/\bnew Proxy\(/.test(javaPart), 'java part 里禁止裸 new Proxy（R68：源脚本会把全局 Proxy 污染成字符串）');
  assert.match(javaPart, /new hostProxy\(/, 'java part 的 Proxy 必须来自注入的 hostProxy');
  for (const state of ['const ruleState = deps.ruleState;', 'const localVars = deps.localVars;', 'const bindings = deps.bindings;']) {
    assert.ok(javaPart.includes(state), `java 工厂内不许缓存每次求值的状态：缺 ${state}`);
  }
});
