#!/usr/bin/env node
/**
 * **R69（D-13 第一步）**：worker 侧的「构建步骤」—— 把真 TS 的 worker 片段转成 JS 文本。
 *
 * ## 为什么只构建 worker，不给 core 出 dist
 * `packages/core/package.json` 的 `exports` 全指 `./src/*.ts`，11 个消费包**源码直编**；
 * 一旦改成 dist，所有包的 dev / 测试 / vite 解析 / 公开树的构建说明都要跟着改（回滚面极大）。
 * 而 `new Worker(WORKER_SRC, { eval: true })` 只缺「最终 JS 文本」这一件事 ⇒ 只给 worker 补这一段。
 * 决策与两条路线的取舍见 `docs/ref/R69-d13-build-step-review.md`。
 *
 * ## 做什么
 * `sandbox/worker-parts/*.ts`（脚本风格：顶层函数、无 import/export、`declare` 不发射）
 *   → TypeScript Compiler API（根 devDependency，**零新依赖**，不引 esbuild/rollup）
 *   → `sandbox/worker-parts.generated.ts`（**已入库**，`export const WORKER_PARTS_SOURCE`）
 *   → `worker-src.ts` 用插值把它拼回 `WORKER_SRC`（worker 侧第 10 处插值）。
 *
 * 产物入库而不是「用时再生成」：dev/测试路径上没有构建期（11 个包源码直编），
 * 入库 + `--check` 漂移门是唯一能让「改 TS 忘了构建」立刻变红的形态。
 *
 * ## 用法
 *   node scripts/build-worker-src.mjs            # 重新生成产物
 *   node scripts/build-worker-src.mjs --check    # 只校验产物是否最新（不一致 exit 1）
 *
 * 退出码：0 成功（或 `--check` 一致）/ 1 漂移 / 2 编译失败
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 构建输入（顺序 = 拼接顺序；只放「脚本风格」的 worker 片段） */
const PARTS = [
  'packages/core/src/sandbox/worker-parts/legacy-helpers.ts',
  'packages/core/src/sandbox/worker-parts/stubs-this-scope.ts',
  'packages/core/src/sandbox/worker-parts/stubs-cookie.ts',
  'packages/core/src/sandbox/worker-parts/stubs-cache.ts',
  'packages/core/src/sandbox/worker-parts/stubs-java.ts',
  'packages/core/src/sandbox/worker-parts/run-eval.ts',
];

/** 构建产物（入库；`worker-src.ts` 从它取字符串） */
const OUT = 'packages/core/src/sandbox/worker-parts.generated.ts';

/** 与仓库统一的换行：Windows / ubuntu 两个 CI job 必须产出**逐字节相同**的产物 */
const compilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.Preserve,
  removeComments: false,
  newLine: ts.NewLineKind.LineFeed,
  sourceMap: false,
};

const toLf = (s) => s.replace(/\r\n/g, '\n');

/** 单文件：TS 源码 → JS 文本（类型注解、`declare` 全部消失） */
function compilePart(rel) {
  const src = toLf(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  // 源文件级判据（R72 起）：只允许 `import type`（它不发射）；值导入 / `export` 一律抛。
  // 这一条比「只看产物」更早报错：产物里的模块语法可能是值导入留下的，报错信息指不到源头文件。
  const srcMod = src.match(/^\s*(?:import(?!\s+type\b)|export)\b/m);
  if (srcMod) throw new Error(`${rel} 出现模块语法（${srcMod[0].trim()}）—— worker 片段只允许 import type`);
  const out = ts.transpileModule(src, { compilerOptions, fileName: path.basename(rel) }).outputText;
  const body = toLf(out).replace(/\n+$/, '');
  if (!body.trim()) throw new Error(`${rel} 编译出空文本`);
  // 产物会被拼进 worker 的同一个书写域 ⇒ 出现模块语法就说明「脚本风格」被破坏了
  const mod = body.match(/^\s*(?:import|export)\b/m);
  if (mod) throw new Error(`${rel} 编译出模块语法（${mod[0].trim()}）—— worker 片段只能是脚本风格`);
  return body;
}

/** 全部片段拼成一段 JS 文本（`worker-parts.generated.ts` 的值） */
export function buildWorkerParts() {
  return PARTS.map(compilePart).join('\n\n');
}

/** 把 JS 文本渲染成入库模块：一行一个 JSON 字符串，diff 可读、跨平台稳定 */
export function renderModule(source) {
  const lines = source.split('\n').map((l) => `  ${JSON.stringify(l)},`).join('\n');
  return [
    '/**',
    ' * **自动生成，不要手改。**',
    ' *',
    ' * 生成命令：`node scripts/build-worker-src.mjs`',
    ' * 校验命令：`node scripts/build-worker-src.mjs --check`（CI 与 `worker-build-69` 用例都会跑）',
    ' * 源头：`packages/core/src/sandbox/worker-parts/*.ts`（真 TS，R69 / D-13 第一步）',
    ' * 去向：`worker-src.ts` 用插值拼进 `WORKER_SRC`，供 `new Worker(src, { eval: true })` 使用。',
    ' *',
    ' * 为什么入库：core 没有 dist（11 个包源码直编），dev / 测试路径上没有构建期，',
    ' * 所以产物必须随仓库走；「改 TS 忘了构建」由 `--check` 漂移门兜住。',
    ' */',
    'export const WORKER_PARTS_SOURCE: string = [',
    lines,
    "].join('\\n');",
    '',
  ].join('\n');
}

function main(argv) {
  const check = argv.includes('--check');
  const want = renderModule(buildWorkerParts());
  const abs = path.join(ROOT, OUT);
  if (check) {
    let have = '';
    try {
      // ⚠️ 必须归一化行尾再比：GitHub Actions 的 **windows** runner 默认 `core.autocrlf=true`，
      // 会把入库的产物 checkout 成 CRLF ⇒ 逐字节比对必然不等，而产物语义完全没有变化。
      // R74 定位：公开仓 windows job 从 R69 起连续红在 `worker-build-69` ①，就是这一条。
      // 归一化不削弱判据：比较的是「编译结果的内容」，行尾不是编译结果的一部分
      //（`.gitattributes` 另外把这两个文件钉成 LF，两道一起上）。
      have = toLf(fs.readFileSync(abs, 'utf8'));
    } catch {
      console.error(`[build-worker-src] 缺少产物 ${OUT} —— 先跑 node scripts/build-worker-src.mjs`);
      process.exit(1);
    }
    if (have !== want) {
      const a = have.split('\n');
      const b = want.split('\n');
      const at = a.findIndex((l, i) => l !== b[i]);
      console.error(`[build-worker-src] 产物已过期：${OUT} 第 ${at + 1} 行不一致`);
      console.error(`  实测：${(a[at] ?? '').slice(0, 160)}`);
      console.error(`  期望：${(b[at] ?? '').slice(0, 160)}`);
      console.error('  修法：node scripts/build-worker-src.mjs');
      process.exit(1);
    }
    console.log(`[build-worker-src] 产物最新（${OUT}）`);
    return;
  }
  fs.writeFileSync(abs, want, 'utf8');
  const kb = (Buffer.byteLength(want, 'utf8') / 1024).toFixed(1);
  console.log(`[build-worker-src] 已生成 ${OUT}（${kb} kB，输入 ${PARTS.length} 个片段）`);
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
