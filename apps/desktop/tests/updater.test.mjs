/**
 * R48（B3）**升级 MVP** 的判据锁（设计见 `docs/ref/R48-release-trust-review.md`）。
 *
 * 锁四件事：
 *  ① `YUEDU_UPDATER=0` 可关（且托盘菜单里**整条消失**，不是点了才报错）；
 *  ② 清单必须带 sha256（GitHub Release API 的 JSON 要配 `SHA256SUMS.txt`）——
 *     缺校验和一律不下载；
 *  ③ **坏 sha256 ⇒ 拒绝替换**：`.zip` 不产生、临时文件清掉、旧安装目录零改动；
 *  ④ 换名脚本必须「先备份、失败回滚、等旧进程退出」（字符串锁，不真跑 PowerShell）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd(); // apps/desktop
const updater = require(path.join(ROOT, 'updater.js'));
const lib = require(path.join(ROOT, 'desktop-lib.js'));

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function tmpdir(tag) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `yuedu-upd-${tag}-`));
  return d;
}

/* ---------------- ① 关闭开关 ---------------- */

test('updaterEnabled：默认开，`YUEDU_UPDATER=0/false/off/no` 关', () => {
  assert.equal(updater.updaterEnabled({}), true);
  for (const v of ['0', 'false', 'OFF', 'no', ' no ']) assert.equal(updater.updaterEnabled({ YUEDU_UPDATER: v }), false, v);
  for (const v of ['1', 'true', 'yes']) assert.equal(updater.updaterEnabled({ YUEDU_UPDATER: v }), true, v);
});

test('trayMenuSpec：只有明确 updater=true 才出现「检查更新…」（服务壳同）', () => {
  const off = lib.trayMenuSpec({ windowVisible: true });
  assert.equal(off.some((i) => i.id === 'check-update'), false, '默认不出现（未传 = 老调用方，行为不变）');
  const on = lib.trayMenuSpec({ windowVisible: true, updater: true });
  assert.ok(on.some((i) => i.id === 'check-update'), '开启时要有入口');
  assert.equal(lib.trayMenuSpec({ windowVisible: true, updater: false }).some((i) => i.id === 'check-update'), false);
  const shellOn = lib.trayMenuSpec({ serverOnly: true, updater: true });
  assert.ok(shellOn.some((i) => i.id === 'check-update'), '服务壳也能更新（同一份 exe）');
  // 老判据不变：退出仍是最后一个可点项、分隔线仍是 2 条
  const lastEnabled = [...on].reverse().find((i) => i.type !== 'separator' && i.enabled !== false);
  assert.equal(lastEnabled.id, 'quit');
  assert.equal(on.filter((i) => i.type === 'separator').length, 2);
});

/* ---------------- ② 清单与校验和 ---------------- */

test('normalizeManifest：认自家 update.json；GitHub 形态必须靠 SHA256SUMS.txt 补 sha256', () => {
  const zip = Buffer.from('fake-zip-bytes');
  const gh = {
    tag_name: 'v1.0.26122002',
    assets: [{ name: 'YueDu-1.0.26122002-win.zip', size: zip.length, browser_download_url: 'https://example.invalid/a.zip' }],
  };
  const sums = updater.parseChecksums(`${sha256(zip)}  ${gh.assets[0].name}\n`);
  assert.equal(sums.get(gh.assets[0].name), sha256(zip));
  const m = updater.normalizeManifest(gh, sums);
  assert.equal(m.version, '1.0.26122002');
  assert.equal(m.assets.length, 1);
  assert.equal(m.assets[0].sha256, sha256(zip));

  // 缺校验和 ⇒ 这条资产被**跳过**，全部跳过就等于没有可用资产
  assert.throws(() => updater.normalizeManifest(gh, new Map()), /MANIFEST_NO_ASSET/);
  // 版本不合法
  assert.throws(() => updater.normalizeManifest({ version: 'latest', assets: [] }), /MANIFEST_VERSION_INVALID/);
  // 非 http(s) 的 url 不算
  assert.throws(
    () => updater.normalizeManifest({ version: '1.0.2', assets: [{ name: 'a.zip', sha256: sha256(zip), url: 'file:///a.zip' }] }),
    /MANIFEST_NO_ASSET/,
  );
});

test('loadManifest：GitHub Release 缺 sha256 时自动取同发布的 SHA256SUMS.txt；取不到就报错', async () => {
  const zip = Buffer.from('x');
  const release = {
    tag_name: 'v1.0.26122003',
    assets: [
      { name: 'YueDu-1.0.26122003-win.zip', size: 1, browser_download_url: 'https://example.invalid/a.zip' },
      { name: 'SHA256SUMS.txt', browser_download_url: 'https://example.invalid/SHA256SUMS.txt' },
    ],
  };
  const m = await updater.loadManifest({
    manifestUrl: 'https://example.invalid/latest',
    fetchJson: async () => release,
    fetchText: async () => `${sha256(zip)}  YueDu-1.0.26122003-win.zip\n`,
  });
  assert.equal(m.assets[0].sha256, sha256(zip));

  await assert.rejects(
    updater.loadManifest({
      manifestUrl: 'https://example.invalid/latest',
      fetchJson: async () => ({ ...release, assets: [release.assets[0]] }),
      fetchText: async () => '',
    }),
    /MANIFEST_NO_CHECKSUM/,
  );
});

/* ---------------- 版本比较 ---------------- */

test('compareVersions / isNewer：按数字段比较（不是字符串）', () => {
  assert.equal(updater.compareVersions('1.0.26122002', '1.0.26122001'), 1);
  assert.equal(updater.compareVersions('1.0.26122001', '1.0.26122001'), 0);
  assert.equal(updater.compareVersions('1.0.999', '1.0.1000'), -1, '字符串比较会判 999 > 1000');
  assert.equal(updater.compareVersions('v1.2.0', '1.1.9'), 1, '前导 v 要忽略');
  assert.equal(updater.isNewer('1.0.2', '1.0.1'), true);
  assert.equal(updater.isNewer('1.0.1', '1.0.1'), false);
  assert.equal(updater.isNewer('1.0.1', ''), true, '不知道当前版本时按有新版处理');
});

/* ---------------- ③ 下载 + 校验（坏包不落盘） ---------------- */

test('stageUpdate：sha256 不匹配 ⇒ 拒绝替换（不产生 .zip、不留 .part、旧文件不变）', async () => {
  const dir = tmpdir('bad');
  const good = Buffer.from('the-real-1.0.2-package');
  const bad = Buffer.from('tampered-package!!!!!!');
  const rawManifest = {
    version: '1.0.2',
    assets: [{ name: 'YueDu-1.0.2-win.zip', size: good.length, sha256: sha256(good), url: 'https://example.invalid/a.zip' }],
  };
  const r = await updater.stageUpdate({
    rawManifest,
    destDir: dir,
    currentVersion: '1.0.1',
    download: async (_url, dest) => fs.writeFileSync(dest, bad),
  });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SHA256_MISMATCH');
  assert.equal(r.expected, sha256(good));
  assert.equal(r.actual, sha256(bad));
  assert.equal(fs.existsSync(path.join(dir, 'YueDu-1.0.2-win.zip')), false, '.zip 不许出现');
  assert.deepEqual(fs.readdirSync(dir), [], '临时文件也要清干净');
});

test('stageUpdate：校验通过才落盘；已有同 sha 的包直接复用（不重复下载）', async () => {
  const dir = tmpdir('ok');
  const pkg = Buffer.from('the-real-1.0.2-package');
  const rawManifest = {
    version: '1.0.2',
    assets: [{ name: 'YueDu-1.0.2-win.zip', size: pkg.length, sha256: sha256(pkg), url: 'https://example.invalid/a.zip' }],
  };
  let calls = 0;
  const download = async (_url, dest) => {
    calls += 1;
    fs.writeFileSync(dest, pkg);
  };
  const first = await updater.stageUpdate({ rawManifest, destDir: dir, currentVersion: '1.0.1', download });
  assert.equal(first.ok, true);
  assert.equal(calls, 1);
  assert.equal(fs.readFileSync(first.file).toString(), pkg.toString());

  const again = await updater.stageUpdate({ rawManifest, destDir: dir, currentVersion: '1.0.1', download });
  assert.equal(again.ok, true);
  assert.equal(again.reused, true);
  assert.equal(calls, 1, '同 sha 的包不该再下一次');
});

test('stageUpdate：已是最新版本时直接返回 UP_TO_DATE，不下载', async () => {
  const dir = tmpdir('old');
  const r = await updater.stageUpdate({
    rawManifest: { version: '1.0.1', assets: [{ name: 'a.zip', sha256: 'a'.repeat(64), url: 'https://example.invalid/a.zip' }] },
    destDir: dir,
    currentVersion: '1.0.1',
    download: async () => { throw new Error('不该下载'); },
  });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'UP_TO_DATE');
});

/* ---------------- ④ 换名脚本 ---------------- */

test('buildApplyScript：先备份 → 解压 → 失败回滚 → 启动新版；等不到退出就不动文件', () => {
  const s = updater.buildApplyScript({
    target: 'D:\\YueDu\\YueDu-win32-x64',
    zipPath: 'D:\\data\\updates\\1.0.2\\YueDu-1.0.2-win.zip',
    exeName: 'YueDu.exe',
    pid: 4321,
    waitSeconds: 30,
  });
  assert.match(s, /\$Bak = "\$Target\.bak-\$Stamp"/, '必须先整目录改名备份');
  assert.match(s, /Expand-Archive -LiteralPath \$Zip -DestinationPath \$Stage -Force/);
  assert.match(s, /Start-Process -FilePath \(Join-Path \$Target \$ExeName\)/, '成功后要启动新版');
  assert.match(s, /exit 3/, '等不到旧进程退出 ⇒ 3（不动任何文件）');
  assert.match(s, /if \(Test-Path -LiteralPath \$Bak\) \{ Move-Item -LiteralPath \$Bak -Destination \$Target/, '失败必须把旧版改回来');
  assert.match(s, /exit 4/);
  assert.match(s, /Get-Process -Id \$PidToWait/);
  assert.match(s, /4321/);
  assert.match(s, /AddSeconds\(30\)/);
});

test('writeApplyScript：写到指定目录并返回路径', () => {
  const dir = tmpdir('script');
  const p = updater.writeApplyScript(path.join(dir, 'sub', 'apply-update.ps1'), {
    target: 'D:\\YueDu\\app',
    zipPath: 'D:\\data\\new.zip',
    exeName: 'YueDu.exe',
    pid: 1,
  });
  assert.ok(fs.existsSync(p));
  assert.match(fs.readFileSync(p, 'utf8'), /apply-update/);
});

test('writableDir：可写 true / 不存在 false（Program Files 部署的预检）', () => {
  const dir = tmpdir('write');
  assert.equal(updater.writableDir(dir), true);
  assert.equal(updater.writableDir(path.join(dir, 'no', 'such', 'dir')), false);
});

/* ---------------- 主进程接线（源码锁） ---------------- */

test('main.js：require 更新器、托盘动作、opt-out 位都接上了', () => {
  const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.match(src, /require\('\.\/updater'\)/, '主进程必须 require ./updater');
  assert.match(src, /'check-update':\s*\(\)\s*=>\s*\{\s*void checkForUpdate\(\)/, '托盘动作要接到 checkForUpdate');
  assert.match(src, /updater:\s*updater\.updaterEnabled\(process\.env\)/, '菜单可见性由 opt-out 决定');
  assert.match(src, /updater\.stageUpdate\(/, '下载与校验必须走 stageUpdate（不在这里重写一份）');
  assert.match(src, /updater\.writableDir\(installDir\)/, '安装目录写权限必须预检');
  assert.match(src, /app\.isPackaged/, '开发态不执行升级');
});

test('package.json：build.files 必须包含 updater.js（否则打包后 require 不到）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok((pkg.build?.files ?? []).includes('updater.js'), 'updater.js 必须在打包清单里');
});
