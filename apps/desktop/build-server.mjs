#!/usr/bin/env node
/**
 * 桌面端服务端产物的**唯一**构建入口（不依赖 sh/sed/cp，全平台同一份）。
 *
 * 用法：
 *   node apps/desktop/build-server.mjs
 *
 * 产物（三个，缺一不可）：
 *   apps/desktop/server-bundle.mjs   主服务端 bundle（electron 外置；jsdom/css-tree 内联 + patch-bundle 后置补丁）
 *   apps/desktop/dom-worker.mjs      DOM 后端常驻 worker（`#743`）
 *   apps/desktop/batch-child.mjs     批处理子进程（`#746`）
 *
 * ⚠️ esbuild 走**本包 devDependencies 的显式声明**（`apps/desktop/package.json`），用 **JS API**
 *   （`require('esbuild')`）调用；**不得**再硬编码 pnpm 虚拟目录里的带版本路径
 *   （`esbuild@<版本>` 那种，传递依赖版本一变就以「路径不存在」失败，见评估 D-2）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
process.chdir(root);

const require = createRequire(import.meta.url);

/** esbuild（apps/desktop 的 devDependency；JS API 调用，与 pnpm 目录名/平台无关） */
const esbuild = require('esbuild');

/**
 * 解析依赖包内的数据文件，**不**拼 pnpm 虚拟目录的带版本路径（`<包>@<版本>`，`ARCH-02`）：
 * 版本号、peer 后缀一变路径就失效。两条 pnpm 布局事实决定了这里的写法：
 *   · apps/desktop 自己看不见 css-tree（它挂在 jsdom 的依赖树里），故以 jsdom 的安装位置为起点；
 *   · css-tree 的 `exports` 白名单没导出 `./data/*`，直接 resolve 子路径会 ERR_PACKAGE_PATH_NOT_EXPORTED，
 *     因此退回「包目录 + 相对路径」，并对文件做存在性校验（失败给出可读原因）。
 */
function resolveCssTreePatch() {
  const bases = [here, root, path.join(root, 'packages/core')];
  try {
    bases.push(path.dirname(require.resolve('jsdom/package.json')));
  } catch {
    // jsdom 未装：交给下面 css-tree 的报错，信息更贴近真实原因
  }
  try {
    return require.resolve('css-tree/data/patch.json', { paths: bases });
  } catch {
    // 走兜底：先定位包目录，再校验 data/patch.json
  }
  let pkgJson;
  try {
    pkgJson = require.resolve('css-tree/package.json', { paths: bases });
  } catch {
    throw new Error(
      '未找到 css-tree（jsdom 的 CSS 解析依赖）：请先执行 pnpm install；apps/desktop 与仓库根均解析不到该包',
    );
  }
  const patchFile = path.join(path.dirname(pkgJson), 'data/patch.json');
  if (!fs.existsSync(patchFile)) {
    const { version } = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
    throw new Error(
      `当前 css-tree@${version} 不含 data/patch.json（期望 ${patchFile}）——该版本不提供这份数据文件，请核对依赖版本`,
    );
  }
  return patchFile;
}

/**
 * 三个 bundle 共用的 esbuild 选项（与原 CLI 参数逐项对应）
 *
 * `external` 里为什么有 `sharp`（R98）：它是**原生模块**（`.node` 二进制 + libvips 共享库），
 * esbuild 打不进单文件 bundle。`apps/server/src/cover-thumb.ts` 用 `await import('sharp')`
 * 惰性加载并 fail-open —— 桌面端产物里没有这个包时自动降级成「封面发原图」，不会崩。
 * 想让桌面端也开缩略图，需要把 `sharp` 与其 `@img/sharp-<平台>` 一起放进
 * `app.asar.unpacked/node_modules/`（打包配置改动，尚未做，见 R98 报告 §7）。
 */
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };
const buildOpts = (entry, outfile) => ({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'esm',
  banner,
  outfile,
  external: ['electron', 'sharp'],
  logLevel: 'warning',
});

const out = path.join(here, 'server-bundle.mjs');

// 依赖预检放在 esbuild 之前：css-tree 缺失/版本不含数据文件时，先给出可读原因，
// 而不是 esbuild 那句 "Could not resolve css-tree"（`ARCH-02` 的可诊断性要求）。
const cssTreePatch = resolveCssTreePatch();

esbuild.buildSync(buildOpts('apps/server/src/index.ts', out));

// 把 esbuild 输出里的 `import_meta = {}` 补成带 url 的对象（ESM 里 __filename 由 banner 提供）
let src = fs.readFileSync(out, 'utf8');
const patched = src.replace(
  /import_meta(\d*) = \{ ?\};/g,
  (_, d) => `import_meta${d} = { url: require("node:url").pathToFileURL(__filename).href };`,
);
if (patched !== src) fs.writeFileSync(out, patched);
console.log(`[build] server-bundle.mjs ${(fs.statSync(out).size / 1048576).toFixed(1)}MB`);

fs.mkdirSync(path.join(here, 'data'), { recursive: true });
fs.copyFileSync(cssTreePatch, path.join(here, 'data/patch.json'));

let worker;
try {
  worker = execFileSync(process.execPath, ['-e', "console.log(require.resolve('jsdom/lib/jsdom/living/xhr/xhr-sync-worker.js'))"], { encoding: 'utf8' }).trim();
} catch {
  worker = undefined;
}
if (worker && fs.existsSync(worker)) {
  fs.copyFileSync(worker, path.join(here, 'xhr-sync-worker.js'));
} else {
  console.log('[build] warn: 未找到 jsdom 的 xhr-sync-worker.js（仅同步 XHR 用；bundle 其余功能不受影响）');
}

execFileSync(process.execPath, [path.join(here, 'patch-bundle.mjs')], { stdio: 'inherit' });

// `#743` A 轮：DOM 后端常驻 worker —— 单独产出自包含的 dom-worker.mjs（jsdom 内联），
// 与 server-bundle.mjs 同目录；`dom-backend.ts` 在桌面版按同目录 `dom-worker.mjs` 解析入口。
// 必须用 ESM（和主 bundle 同形态）：css-tree 的 `createRequire(import.meta.url)` 只有 ESM +
// 下面的 import_meta 补丁才成立；CJS 下 import.meta.url 是 undefined，worker 一启动就崩。
const workerOut = path.join(here, 'dom-worker.mjs');
esbuild.buildSync(buildOpts('packages/core/src/sandbox/dom-worker-entry.ts', workerOut));
let wsrc = fs.readFileSync(workerOut, 'utf8');
const wpatched = wsrc.replace(
  /import_meta(\d*) = \{ ?\};/g,
  (_, d) => `import_meta${d} = { url: require("node:url").pathToFileURL(__filename).href };`,
);
if (wpatched !== wsrc) fs.writeFileSync(workerOut, wpatched);
console.log(`[build] dom-worker.mjs ${(fs.statSync(workerOut).size / 1048576).toFixed(1)}MB`);
execFileSync(process.execPath, [path.join(here, 'patch-bundle.mjs'), 'dom-worker.mjs', '1'], { stdio: 'inherit' });

// `#746` B1：批处理子进程 —— 同样单独产出（`fork()` 直接跑，不经过主 bundle）。
// 入口解析见 `apps/server/src/batch-runner.ts`：桌面版按同目录 `batch-child.mjs` 命中。
const batchOut = path.join(here, 'batch-child.mjs');
esbuild.buildSync(buildOpts('apps/server/src/batch-child.ts', batchOut));
let bsrc = fs.readFileSync(batchOut, 'utf8');
const bpatched = bsrc.replace(
  /import_meta(\d*) = \{ ?\};/g,
  (_, d) => `import_meta${d} = { url: require("node:url").pathToFileURL(__filename).href };`,
);
if (bpatched !== bsrc) fs.writeFileSync(batchOut, bpatched);
console.log(`[build] batch-child.mjs ${(fs.statSync(batchOut).size / 1048576).toFixed(1)}MB`);
execFileSync(process.execPath, [path.join(here, 'patch-bundle.mjs'), 'batch-child.mjs', '1'], { stdio: 'inherit' });
