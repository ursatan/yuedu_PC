/**
 * sidecar 资产定位用例（`#891` 打包约束）。
 *
 * 这里锁的是最贵的一类事故：**开发机全绿、发布版全红**
 * ——如果只认仓库路径，安装包里就永远找不到 SpiderRunner.java。
 */

import assert from 'node:assert/strict';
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
