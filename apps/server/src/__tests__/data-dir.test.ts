/**
 * `R21 Task 6` `YUEDU_DATA_DIR` 单一口径 —— 6 条用例（§6 逐条对应）。
 *
 * 纯函数 + 替身：不联网、不建真实实例、不写盘。
 *
 *  | # | 用例 |
 *  |---|---|
 *  | ① | env 未设 ⇒ `<repo 根>/data`；cwd 切到仓库根与 `apps/server` 结果逐字相同 |
 *  | ② | env 绝对路径 ⇒ `resolve` 后原样 |
 *  | ③ | env 相对路径 ⇒ 按 cwd 展开（与改前 `||` 分支同结果） |
 *  | ④ | env 空串 ⇒ 视为未设 ⇒ `<repo 根>/data`（**唯一允许的语义变化**） |
 *  | ⑤ | `remote-browser`：`setRemoteDataDir` 前读 ⇒ 缺省值；之后读 ⇒ 注入值 |
 *  | ⑥ | 子进程 cwd 漂移（`apps/desktop` / `apps/server/src`）⇒ 仍是 `<repo 根>/data` |
 *
 * ⑥ 的「父进程注入 env ⇒ 子进程读到注入值」由 `batch-runner` 既有用例覆盖
 * （`apps/server/src/batch-runner.test.ts` 的 env 合并断言），本文件不新造 fork 替身。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { resolveDataDir } from '../data-dir';
import { findRepoRoot } from '../repo-root';

const REPO_ROOT = findRepoRoot(import.meta.dirname);
const SERVER_DIR = path.join(REPO_ROOT, 'apps', 'server');

/** 临时切 cwd（保证恢复） */
function inCwd<T>(dir: string, fn: () => T): T {
  const prev = process.cwd();
  process.chdir(dir);
  try {
    return fn();
  } finally {
    process.chdir(prev);
  }
}

test('⑥ 前置：findRepoRoot 从仓库根 / apps/server / apps/server/src 都定位到仓库根', () => {
  assert.equal(findRepoRoot(REPO_ROOT), REPO_ROOT);
  assert.equal(findRepoRoot(SERVER_DIR), REPO_ROOT);
  assert.equal(findRepoRoot(path.join(SERVER_DIR, 'src')), REPO_ROOT);
  assert.ok(path.isAbsolute(REPO_ROOT));
});

test('① env 未设 ⇒ <repo 根>/data，且 cwd 在仓库根与 apps/server 两处结果逐字相同', () => {
  const prev = process.env['YUEDU_DATA_DIR'];
  delete process.env['YUEDU_DATA_DIR'];
  try {
    const atRoot = inCwd(REPO_ROOT, () => resolveDataDir(REPO_ROOT));
    const atServer = inCwd(SERVER_DIR, () => resolveDataDir(REPO_ROOT));
    assert.equal(atRoot, path.join(REPO_ROOT, 'data'));
    assert.equal(atServer, atRoot, `cwd 不同不得改变缺省值：${atRoot} vs ${atServer}`);
    // 与改前 app.ts 的写法（`?? path.join(REPO_ROOT, 'data')`）逐字一致
    assert.equal(atRoot, path.join(REPO_ROOT, 'data'));
  } finally {
    if (prev !== undefined) process.env['YUEDU_DATA_DIR'] = prev;
  }
});

test('② env 绝对路径 ⇒ resolve 后原样返回', () => {
  const abs = path.resolve(path.sep, 'tmp', 'yuedu-r21-data');
  assert.equal(resolveDataDir(REPO_ROOT, abs), abs);
  const prev = process.env['YUEDU_DATA_DIR'];
  process.env['YUEDU_DATA_DIR'] = abs;
  try {
    assert.equal(resolveDataDir(REPO_ROOT), abs, '缺省参数读 process.env');
  } finally {
    if (prev === undefined) delete process.env['YUEDU_DATA_DIR'];
    else process.env['YUEDU_DATA_DIR'] = prev;
  }
});

test('③ env 相对路径 ⇒ 按 cwd 展开（与改前 `||` 分支同结果）', () => {
  // 改前 remote-browser 的写法：`process.env.YUEDU_DATA_DIR || join(cwd,'data')`
  // ⇒ 相对值原样交给后续 join/read，等价于 path.resolve(raw)（按 cwd 展开）
  const raw = 'r21-relative-data';
  assert.equal(inCwd(REPO_ROOT, () => resolveDataDir(REPO_ROOT, raw)), path.resolve(REPO_ROOT, raw));
  assert.equal(inCwd(SERVER_DIR, () => resolveDataDir(REPO_ROOT, raw)), path.resolve(SERVER_DIR, raw));
});

test('④ env 空串 ⇒ 视为未设（唯一允许的语义变化）', () => {
  assert.equal(resolveDataDir(REPO_ROOT, ''), path.join(REPO_ROOT, 'data'));
  const prev = process.env['YUEDU_DATA_DIR'];
  process.env['YUEDU_DATA_DIR'] = '';
  try {
    assert.equal(resolveDataDir(REPO_ROOT), path.join(REPO_ROOT, 'data'));
  } finally {
    if (prev === undefined) delete process.env['YUEDU_DATA_DIR'];
    else process.env['YUEDU_DATA_DIR'] = prev;
  }
});

test('⑤ remote-browser：setRemoteDataDir 前读缺省值，之后读注入值', async () => {
  const prev = process.env['YUEDU_DATA_DIR'];
  delete process.env['YUEDU_DATA_DIR'];
  try {
    // 动态导入了才读 process.env（模块顶层求值），故先清 env 再 import
    const mod = await import('../remote-browser');
    assert.equal(mod.remoteDataDir(), path.join(REPO_ROOT, 'data'), '缺省应为 <repo 根>/data');
    mod.setRemoteDataDir(path.join(REPO_ROOT, 'data', 'injected'));
    assert.equal(mod.remoteDataDir(), path.join(REPO_ROOT, 'data', 'injected'));
    mod.setRemoteDataDir(''); // 空值不覆盖（与改前 `if (dir)` 一致）
    assert.equal(mod.remoteDataDir(), path.join(REPO_ROOT, 'data', 'injected'));
  } finally {
    if (prev !== undefined) process.env['YUEDU_DATA_DIR'] = prev;
  }
});

test('⑥ 子进程 cwd 漂移（apps/desktop / apps/server/src）⇒ 仍解析为 <repo 根>/data', () => {
  const desktopCwd = path.join(REPO_ROOT, 'apps', 'desktop');
  const serverSrcCwd = path.join(SERVER_DIR, 'src');
  for (const cwd of [desktopCwd, serverSrcCwd]) {
    const dir = inCwd(cwd, () => resolveDataDir(findRepoRoot(process.cwd()), undefined));
    assert.equal(dir, path.join(REPO_ROOT, 'data'), `cwd=${cwd} 应仍落 <repo 根>/data`);
    assert.notEqual(dir, path.join(cwd, 'data'), '不能再按 cwd 拼 data');
  }
});
