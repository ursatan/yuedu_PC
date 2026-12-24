/**
 * sidecar 资产定位用例（`#891` 打包约束）。
 *
 * 这里锁的是最贵的一类事故：**开发机全绿、发布版全红**
 * ——如果只认仓库路径，安装包里就永远找不到 SpiderRunner.java。
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { isUsableSidecarDir, resolveSidecarAssets } from './sidecar-assets-path';

const REPO = 'F:/repo';
const GOOD = 'F:/repo/packages/sidecar-jvm/assets';

test('isUsableSidecarDir：必须同时有 SpiderRunner.java 与 stubs/', () => {
  const has = (set: string[]) => (p: string) => set.includes(p.replace(/\\/g, '/'));
  assert.equal(isUsableSidecarDir(GOOD, has([`${GOOD}/SpiderRunner.java`, `${GOOD}/stubs`])), true);
  assert.equal(isUsableSidecarDir(GOOD, has([`${GOOD}/SpiderRunner.java`])), false, '缺 stubs 不算可用');
  assert.equal(isUsableSidecarDir(GOOD, has([`${GOOD}/stubs`])), false, '缺 Java 源不算可用');
});

test('开发形态：回落到仓库 assets', () => {
  const r = resolveSidecarAssets({
    repoRoot: REPO,
    env: {},
    resourcesPath: undefined,
    execPath: undefined,
    exists: (p) => p.replace(/\\/g, '/').endsWith('packages/sidecar-jvm/assets/SpiderRunner.java')
      || p.replace(/\\/g, '/').endsWith('packages/sidecar-jvm/assets/stubs'),
  });
  assert.equal(r.missing, false);
  assert.match(r.dir.replace(/\\/g, '/'), /packages\/sidecar-jvm\/assets$/);
});

test('★ 发布形态：优先 resources/app.asar.unpacked/sidecar-assets（asarUnpack 后的位置）', () => {
  const packed = 'F:/App/resources/app.asar.unpacked/sidecar-assets';
  const r = resolveSidecarAssets({
    repoRoot: REPO,
    env: {},
    resourcesPath: 'F:/App/resources',
    execPath: 'F:/App/YueDu.exe',
    exists: (p) => p.replace(/\\/g, '/').startsWith(packed),
  });
  assert.equal(r.missing, false);
  assert.match(r.dir.replace(/\\/g, '/'), /app\.asar\.unpacked\/sidecar-assets$/);
});

test('YUEDU_SIDECAR_ASSETS 显式覆盖优先', () => {
  const custom = 'D:/custom-assets';
  const r = resolveSidecarAssets({
    repoRoot: REPO,
    env: { YUEDU_SIDECAR_ASSETS: custom },
    exists: (p) => p.replace(/\\/g, '/').startsWith(custom),
  });
  assert.equal(r.missing, false);
  assert.match(r.dir.replace(/\\/g, '/'), /custom-assets$/);
});

test('全都没有：missing=true 且 tried 记录找过的路径（便于告诉用户在找什么）', () => {
  const r = resolveSidecarAssets({
    repoRoot: REPO,
    env: {},
    resourcesPath: 'F:/App/resources',
    execPath: 'F:/App/YueDu.exe',
    exists: () => false,
  });
  assert.equal(r.missing, true);
  assert.ok(r.tried.length >= 2, `tried 应记录多个候选，实际 ${r.tried.length}`);
});

/* ===========================================================================================
 * R15：**路径形态语义**表驱动
 *
 * 判据是「候选按**自身形态**显式拼接」，不是「跑在什么系统上」：
 *  ① Windows 形态（`F:/…`、`\\server\share`）按 `path.win32` 拼；
 *  ② POSIX 形态（`/…`）按 `path.posix` 拼；
 *  ③ 任何形态都不得被 POSIX 的 `resolve()` 兜底成 `<cwd>/F:/…`。
 *
 * 用例同时覆盖「发布形态命中」与「发布形态缺失 ⇒ 回落开发形态」两条路径 ——
 * 两侧用的是同一套形态规则，只修一条会留下另一半。
 * =========================================================================================== */

const PATH_SEMANTICS = [
  {
    name: 'Windows 形态（盘符路径）',
    api: path.win32,
    repoRoot: 'F:/repo',
    resourcesPath: 'F:/App/resources',
    execPath: 'F:/App/YueDu.exe',
    packed: path.win32.join('F:/App/resources', 'app.asar.unpacked', 'sidecar-assets'),
    dev: path.win32.join('F:/repo', 'packages', 'sidecar-jvm', 'assets'),
  },
  {
    name: 'POSIX 形态（/ 绝对路径）',
    api: path.posix,
    repoRoot: '/repo',
    resourcesPath: '/App/resources',
    execPath: '/App/YueDu.exe',
    packed: path.posix.join('/App/resources', 'app.asar.unpacked', 'sidecar-assets'),
    dev: path.posix.join('/repo', 'packages', 'sidecar-jvm', 'assets'),
  },
] as const;

for (const c of PATH_SEMANTICS) {
  test(`★ 表驱动·${c.name}：候选按自身形态拼接，不落 cwd 前缀`, () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const usableIn = (dir: string) => [c.api.join(dir, 'SpiderRunner.java'), c.api.join(dir, 'stubs')].map(norm);

    // 发布形态命中：resources/app.asar.unpacked/sidecar-assets
    const packed = resolveSidecarAssets({
      repoRoot: c.repoRoot,
      env: {},
      resourcesPath: c.resourcesPath,
      execPath: c.execPath,
      exists: (p) => usableIn(c.packed).includes(norm(p)),
    });
    assert.equal(packed.missing, false);
    assert.equal(packed.dir, c.packed, '发布形态候选必须就是 resources/app.asar.unpacked/sidecar-assets');
    for (const t of packed.tried) {
      assert.ok(c.api.isAbsolute(t), `${c.name} 的候选必须是绝对路径：${t}`);
      assert.ok(
        !norm(t).startsWith(`${norm(process.cwd())}/`),
        `${c.name} 的候选不得被拼到 cwd 下（resolve() 兜底的老毛病）：${t}`,
      );
    }

    // 发布形态不存在 ⇒ 回落开发形态（同一套形态规则）
    const dev = resolveSidecarAssets({
      repoRoot: c.repoRoot,
      env: {},
      resourcesPath: c.resourcesPath,
      execPath: c.execPath,
      exists: (p) => usableIn(c.dev).includes(norm(p)),
    });
    assert.equal(dev.missing, false);
    assert.equal(dev.dir, c.dev, '开发形态必须回落到仓库 packages/sidecar-jvm/assets');
  });
}
