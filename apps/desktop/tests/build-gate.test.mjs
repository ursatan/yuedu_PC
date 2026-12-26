/**
 * 构建 / 发布闸门的**只读契约**（R7 Task 2）。
 *
 * 锁三件事（都不需要真的打包）：
 *  1. `node apps/desktop/build-server.mjs` 的**三产物契约**：文件名、产出位置、
 *     以及 `patch-bundle.mjs` 的补丁下限（server-bundle ≥3、dom-worker ≥1、batch-child ≥1）；
 *  2. 版本口径：`apps/desktop/package.json` 是唯一发版号；`version.json`（若存在）必须同源；
 *  3. `.gitignore` 覆盖三产物与 `dist/`（构建产物不入库）。
 *
 * 真实构建放在**可跳过的集成用例**里（`YUEDU_BUILD_INTEGRATION=1` 才跑）：
 * 它检查三份产物都存在、体积合理、且 `patch-bundle` 该内联的外部引用一处不剩。
 * 常规 `pnpm --filter @yuedu/desktop test` 不会因此变慢，也不依赖 esbuild 是否装好。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DESKTOP = path.resolve(import.meta.dirname, '..');
const REPO = path.resolve(DESKTOP, '../..');

const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const pkg = JSON.parse(read('apps/desktop/package.json'));

const ARTIFACTS = ['server-bundle.mjs', 'dom-worker.mjs', 'batch-child.mjs'];

test('build-server.mjs 产出三份 bundle，且入口与输出同名同目录', () => {
  const src = read('apps/desktop/build-server.mjs');
  for (const name of ARTIFACTS) {
    assert.match(
      src,
      new RegExp(`path\\.join\\(here, '${name.replace('.', '\\.')}'\\)`),
      `build-server.mjs 必须把 ${name} 产在 apps/desktop（桌面端按同目录解析）`,
    );
  }
  // 三个入口（缺一个都意味着「构建成功但运行时找不到文件」）
  for (const entry of [
    'apps/server/src/index.ts',
    'packages/core/src/sandbox/dom-worker-entry.ts',
    'apps/server/src/batch-child.ts',
  ]) {
    assert.ok(src.includes(entry), `build-server.mjs 少了入口 ${entry}`);
  }
});

test('patch-bundle 补丁下限：server-bundle 3 / dom-worker 1 / batch-child 1', () => {
  const build = read('apps/desktop/build-server.mjs');
  const patch = read('apps/desktop/patch-bundle.mjs');

  // 默认下限 = 3（server-bundle 要命中 jsdom 样式表 + css-tree patch.json + 版本号至少三处）
  assert.match(patch, /process\.argv\[3\]\s*\?\?\s*3/, 'patch-bundle 默认下限必须是 3');
  assert.match(patch, /if \(patched < minPatched\) throw/, '补丁未命中必须抛错（构建失败早暴露）');

  // server-bundle：不传第二参（默认 3）
  assert.match(build, /\['patch-bundle\.mjs'\]|path\.join\(here, 'patch-bundle\.mjs'\)\]/, 'server-bundle 走默认下限 3');
  // dom-worker / batch-child：显式 1
  for (const [name, min] of [['dom-worker.mjs', '1'], ['batch-child.mjs', '1']]) {
    assert.match(
      build,
      new RegExp(`'patch-bundle\\.mjs'\\),\\s*'${name.replace('.', '\\.')}',\\s*'${min}'`),
      `${name} 必须以显式下限 ${min} 调 patch-bundle`,
    );
  }
});

test('打包清单：三产物与 xhr-sync-worker 必须进 build.files 且 asarUnpack', () => {
  const files = pkg.build?.files ?? [];
  const unpack = pkg.build?.asarUnpack ?? [];
  for (const name of [...ARTIFACTS, 'xhr-sync-worker.js']) {
    assert.ok(files.includes(name), `${name} 必须在 build.files（否则打出来的包里没有它）`);
    assert.ok(unpack.includes(name), `${name} 必须在 asarUnpack（fork/worker 不能从 asar 里执行）`);
  }
  assert.equal(pkg.main, 'main.js', '主进程入口必须仍是 main.js');
});

test('.gitignore 覆盖三产物、dist/ 与 prepare-dist 复制产物', () => {
  const lines = read('.gitignore')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const has = (target) => lines.includes(target);
  for (const name of ARTIFACTS) {
    assert.ok(has(`apps/desktop/${name}`), `.gitignore 必须显式忽略 apps/desktop/${name}`);
  }
  assert.ok(has('dist/'), '.gitignore 必须忽略 dist/（前端构建产物）');
  assert.ok(has('apps/desktop/web-dist/'), '.gitignore 必须忽略 apps/desktop/web-dist/');
});

/**
 * 版本口径：
 * 发版号由 `apps/desktop/package.json` 定义，`apps/web` 与之**保持一致**
 * （2026-12-16 决策：web 不再用 `0.0.0` 占位，避免「界面版本」与「包版本」两套口径）；
 * `packages/*` 仍为 private 的 `0.0.0`（不发版）。
 * 能锁、且有意义的是：① desktop 版本号是合法发版号（`1.0.YYMMDDNN`）；
 * ② web 版本号与发版号逐字相等；③ 一旦出现 `version.json`，必须与 desktop 同源。
 */
test('版本口径：desktop 定义发版号；web 与之相等；version.json 若存在必须同源', () => {
  const m = /^1\.0\.(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(pkg.version));
  assert.ok(m, `apps/desktop 版本号必须是 1.0.YYMMDDNN（实际 ${pkg.version}）`);
  const [, yy, mm, dd] = m;
  const year = 2000 + Number(yy);
  const month = Number(mm);
  const day = Number(dd);
  const date = new Date(Date.UTC(year, month - 1, day));
  assert.equal(date.getUTCFullYear(), year, `版本号里的年份不合法：${pkg.version}`);
  assert.equal(date.getUTCMonth(), month - 1, `版本号里的月份不合法：${pkg.version}`);
  assert.equal(date.getUTCDate(), day, `版本号里的日期不合法：${pkg.version}`);
  assert.ok(year >= 2024 && year <= 2100, `版本号年份应在合理范围（实际 ${year}）`);

  const web = JSON.parse(read('apps/web/package.json'));
  assert.equal(web.private, true, 'apps/web 必须是 private（不单独发布到 npm）');
  assert.equal(web.version, pkg.version, `apps/web 版本号必须与发版号一致（${web.version} ≠ ${pkg.version}）`);

  const versionJson = path.join(DESKTOP, 'version.json');
  if (fs.existsSync(versionJson)) {
    const v = JSON.parse(fs.readFileSync(versionJson, 'utf8'));
    const value = v.version ?? v;
    assert.equal(value, pkg.version, `version.json 与 apps/desktop/package.json 版本不一致（${value} ≠ ${pkg.version}）`);
  }
});

/* =========================================================================
 * 集成用例（默认跳过）：真的跑一次构建，验产物与「补丁后零外部引用」
 * ========================================================================= */
test('集成：三产物实际构建成功且补丁后无外部文件引用', { skip: process.env.YUEDU_BUILD_INTEGRATION !== '1' }, async () => {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [path.join(DESKTOP, 'build-server.mjs')], { stdio: 'inherit', cwd: REPO });

  for (const name of ARTIFACTS) {
    const file = path.join(DESKTOP, name);
    assert.ok(fs.existsSync(file), `构建后缺少 ${name}`);
    const size = fs.statSync(file).size;
    assert.ok(size > 100_000, `${name} 体积过小（${size}B）⇒ 产物像是空的/构建被跳过`);
  }

  // 补丁后不允许残留「运行期去读仓库文件」的引用（打包态旁边没有 node_modules）
  const server = fs.readFileSync(path.join(DESKTOP, 'server-bundle.mjs'), 'utf8');
  assert.equal(/default-stylesheet\.css/.test(server), false, 'server-bundle 仍引用了 jsdom 的 default-stylesheet.css');
  assert.equal(/require\d*\("\.\.\/data\/patch\.json"\)/.test(server), false, 'server-bundle 仍引用了 css-tree 的 patch.json');
  assert.equal(/require\d*\("mdn-data\/css\//.test(server), false, 'server-bundle 仍引用了 mdn-data 的 JSON');
  for (const name of ['dom-worker.mjs', 'batch-child.mjs']) {
    const src = fs.readFileSync(path.join(DESKTOP, name), 'utf8');
    assert.equal(/default-stylesheet\.css/.test(src), false, `${name} 仍引用了 default-stylesheet.css`);
  }
});
