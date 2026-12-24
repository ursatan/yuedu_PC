/**
 * **D-15 打包锁（R103）**：`sharp` 的原生闭包必须真的进包，且落在 `app.asar.unpacked/node_modules`。
 *
 * ## 为什么要这条锁
 * `server-bundle.mjs` 是 esbuild 单文件产物，`sharp` 被设成 **external**（带 `.node` 与 libvips dll，
 * 打不进 bundle）⇒ 打包版里 `await import('sharp')` 能不能成功，**完全取决于打包配置**。
 * 而这类漏配在开发树里永远测不出来：开发树 `apps/server/node_modules/sharp` 一直都在。
 *
 * ## 本轮实测踩到的坑（写成断言，防回退）
 * ① `build.files` 是**显式白名单**，原先一条 `node_modules` 都没有；
 * ② 只把 `node_modules/sharp/**` 写进 `asarUnpack` **无效** —— `asarUnpack` 只决定
 *    「已在 `files` 里的文件放不放 asar 外」；
 * ③ 同时写进 `files` 与 `asarUnpack` **也无效**：electron-builder 按 `dependencies` 收 node_modules，
 *    而 `apps/desktop` 没有生产依赖 ⇒ 显式 glob 被丢掉（`--dir` 产物里 `app.asar.unpacked/node_modules` 为空，
 *    构建日志 `no node modules returned while searching directories`）。
 * ⇒ 最终走 `extraResources: from native-modules → to app.asar.unpacked/node_modules`，与本文件的断言一致。
 *
 * 判据只读配置与暂存脚本（不依赖是否跑过打包）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd(); // apps/desktop
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const PREPARE = readFileSync(join(ROOT, 'prepare-dist.mjs'), 'utf8');
const BUILD_SERVER = readFileSync(join(ROOT, 'build-server.mjs'), 'utf8');
const COVER_THUMB = readFileSync(join(ROOT, '../server/src/cover-thumb.ts'), 'utf8');

test('D-15 ① extraResources 把暂存目录映射到 app.asar.unpacked/node_modules', () => {
  const extra = (pkg.build?.extraResources ?? []).filter((e) => typeof e === 'object');
  const hit = extra.find((e) => e.from === 'native-modules');
  assert.ok(hit, 'extraResources 缺少 { from: "native-modules" } —— 少了这条，打包版 import("sharp") 必然失败');
  assert.equal(hit.to, 'app.asar.unpacked/node_modules', '必须落在 bundle 的同级 node_modules（Node 沿 bundle 所在目录向上找）');
});

test('D-15 ② 暂存脚本覆盖 sharp 的运行时闭包（4 个依赖 + 1 个平台包）', () => {
  assert.match(PREPARE, /const NATIVE_PACKAGES = \[[^\]]*'sharp'/, '暂存清单里必须有 sharp 本体');
  assert.match(PREPARE, /@img\/colour/, 'sharp 0.35 依赖 @img/colour');
  assert.match(PREPARE, /@img\/sharp-win32-x64/, '平台包（libvips dll + .node）必须一起进包');
  assert.match(PREPARE, /detect-libc/);
  assert.match(PREPARE, /semver/);
  // 暂存目录名要与 extraResources 的 from 对齐
  assert.match(PREPARE, /native-modules/, '暂存目录必须是 native-modules（与 extraResources.from 同名）');
  // 必须 dereference：pnpm 的依赖是软链，asar/资源拷贝不跟符号链接
  assert.match(PREPARE, /dereference:\s*true/, 'cpSync 要 dereference，否则拷进去的是软链');
});

test('D-15 ③ 服务端仍是「external + 惰性 import」，不许改回静态 import', () => {
  assert.match(BUILD_SERVER, /external:\s*\[[^\]]*'sharp'/, 'build-server 必须继续把 sharp 设为 external');
  assert.match(COVER_THUMB, /import\('sharp'\)/, 'cover-thumb 必须惰性加载（打包版缺包时能 fail-open）');
  // `import type { Sharp } from 'sharp'` 是**类型**导入，编译后整行擦除，不算运行期依赖
  assert.doesNotMatch(COVER_THUMB, /^import\s+(?!type\b).*from 'sharp'/m, '不许写值导入 —— 那会让「缺 sharp」变成启动即崩');
});
