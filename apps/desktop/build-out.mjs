/**
 * portable 打包（**输出到仓库外**）
 *
 * ★ 为什么输出到仓库外（2026-10-07 实测定位）：
 *   WorkBuddy 的索引器会打开工作区里的大文件 —— 实测 `handle64.exe` 枚举到
 *   `WorkBuddy.exe pid:1412` 持有 `apps/desktop/release/win-unpacked/resources/app.asar`
 *   （以及 `.tmp`、`release2` 两处）⇒ 这些文件**删不掉、移不走**（`Permission denied`），
 *   连送回收站都失败（genie-trash 报 aborted）。重启 WorkBuddy **不能解决**：新实例一启动
 *   又把它们扫开（实测新 pid 1412 同样持有三个）。
 *   ⇒ 唯一根治 = **别把构建产物放在被索引的仓库里**：输出到 `os.tmpdir()/yuedu-build/release`，
 *   打包完只把 `YueDu-portable.exe` 拷回 `apps/desktop/release/`（那个 exe 是给用户的产物）。
 *
 * 用法：pnpm --filter @yuedu/desktop dist
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(os.tmpdir(), 'yuedu-build', 'release');
fs.mkdirSync(outDir, { recursive: true });

/** 异步 spawn（★ 本机同步 spawn（execFileSync/spawnSync）会 EBUSY 且输出全空，见记忆） */
function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    p.on('error', (e) => { console.error(`[spawn error] ${cmd}: ${e.message}`); resolve(1); });
    p.on('close', (code) => resolve(code ?? 1));
  });
}

const builder = process.platform === 'win32' ? 'electron-builder' : 'electron-builder';
const code = await run('pnpm', ['exec', builder, '--win', 'portable', `-c.directories.output=${outDir}`], here);
if (code !== 0) {
  console.error(`\n打包失败（exit=${code}）；产物目录：${outDir}`);
  process.exit(code);
}

// 产物 exe 拷回仓库内 release/（供用户取用）；win-unpacked 留在仓库外，不进索引
const exeName = 'YueDu-portable.exe';
const src = path.join(outDir, exeName);
const destDir = path.join(here, 'release');
const dest = path.join(destDir, exeName);
if (fs.existsSync(src)) {
  fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(src, dest);
  const mb = (fs.statSync(dest).size / 1024 / 1024).toFixed(1);
  console.log(`\n✅ ${exeName} 已拷回：${dest}（${mb} MB）`);
  console.log(`   构建中间产物留在仓库外：${outDir}（不会被 WorkBuddy 索引 ⇒ 不会锁死）`);
} else {
  console.error(`\n未找到产物：${src}`);
  process.exit(1);
}
