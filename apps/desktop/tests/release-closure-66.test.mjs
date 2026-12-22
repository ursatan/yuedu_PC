/**
 * R66（B3 发布可信）**发版闭环的离线那一半**。
 *
 * 真机那两步（打两份 zip → 发 tag → 从 Release 下载附件自校 → 桌面端「检查更新」）必须真发一次版，
 * 本轮锁的是**发版前就能在本地复算**的部分：
 *
 *  ① **两份 zip 的闭环**：同一次生成里，`SHA256SUMS.txt` / `update.json` / 磁盘三方逐条一致，
 *     且清单里的 `url` = `--base-url` + 文件名（不是只写文件名，也不是拼错）；
 *  ② **负例自证**：改附件一个字节 ⇒ `--check` 必须红（否则「自校通过」等于没校验）；
 *  ③ **空目录**：没有 `.zip` ⇒ 退出码 **2**（发布流程据此判「打没打包」，不与「自校失败」混淆）；
 *  ④ **改名只改一处**：workflow 的 `files:` 与脚本常量（`SHA256SUMS.txt` / `update.json`）必须同名同形。
 *
 * 为什么放在 `apps/desktop/tests`：这里已经有一整套发布相关用例（`packaging-files` / `updater`），
 * 且会被 `pnpm -r test` 跑到（`scripts/__tests__` 只被 `test:scripts` 单跑 rule-lint，覆盖不到）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(process.cwd(), '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'release-checksums.mjs');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'release.yml');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function tmp(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `yuedu-r66-${tag}-`));
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄：交给系统临时目录回收 */
  }
}

/** 跑脚本，返回 `{ status, stdout, stderr }`（不抛，负例要看退出码） */
function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: 0, stdout, stderr: '' };
  } catch (e) {
    const err = e;
    return { status: typeof err.status === 'number' ? err.status : 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

test('R66 两份 zip 闭环：SHA256SUMS / update.json / 磁盘三方一致，url 由 base-url 拼出', () => {
  const dir = tmp('gen');
  try {
    const a = Buffer.from('zip-A-contents'.repeat(64));
    const b = Buffer.from('zip-B-contents'.repeat(96));
    fs.writeFileSync(path.join(dir, 'YueDu-A-1.0.1.zip'), a);
    fs.writeFileSync(path.join(dir, 'YueDu-B-1.0.1.zip'), b);

    const base = 'https://example.com/releases/download/v1.0.1';
    const r = run(['--dir', dir, '--version', '1.0.1', '--base-url', base, '--json']);
    assert.equal(r.status, 0, `生成应成功：${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.files.length, 2, '两份 zip 都要进清单');
    assert.equal(out.version, '1.0.1');

    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
    assert.equal(sums.length, 2, 'SHA256SUMS 一行一个附件');
    for (const line of sums) assert.match(line, /^[0-9a-f]{64}\s{2}.+\.zip$/);

    const man = JSON.parse(fs.readFileSync(path.join(dir, 'update.json'), 'utf8'));
    assert.equal(man.assets.length, 2);
    const byName = new Map(man.assets.map((x) => [x.name, x]));
    for (const [name, buf] of [['YueDu-A-1.0.1.zip', a], ['YueDu-B-1.0.1.zip', b]]) {
      const item = byName.get(name);
      assert.ok(item, `清单缺 ${name}`);
      assert.equal(item.sha256, sha256(buf), `${name} 的 sha256 必须与磁盘一致`);
      assert.equal(item.size, buf.length, `${name} 的 size 必须与磁盘一致`);
      assert.equal(item.url, `${base}/${name}`, `${name} 的 url 必须由 base-url 拼出`);
      assert.equal(item.platform, 'win32', '当前发布形态只有 win32（加平台时这条会提醒同步改）');
    }
    // 再自校一次：生成完立刻能过（发布前门禁用的就是这条命令）
    const chk = run(['--check', dir]);
    assert.equal(chk.status, 0, `自校应通过：${chk.stderr}`);
    assert.match(chk.stdout, /自校通过：2 个附件/);
  } finally {
    cleanup(dir);
  }
});

test('R66 负例自证：改附件一个字节 ⇒ 自校必须红（并点名 sha256 不一致）', () => {
  const dir = tmp('tamper');
  try {
    fs.writeFileSync(path.join(dir, 'YueDu-A-1.0.1.zip'), Buffer.from('good-contents'));
    assert.equal(run(['--dir', dir, '--version', '1.0.1']).status, 0);
    assert.equal(run(['--check', dir]).status, 0, '先确认原始状态是绿的');

    fs.writeFileSync(path.join(dir, 'YueDu-A-1.0.1.zip'), Buffer.from('good-contentz')); // 改最后一个字节
    const bad = run(['--check', dir]);
    assert.equal(bad.status, 1, '篡改后自校必须失败');
    assert.match(bad.stderr, /sha256 不一致/, '失败原因必须点名 sha256，而不是泛泛地说「自校失败」');

    const json = run(['--check', dir, '--json']);
    assert.equal(json.status, 1);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.ok, false);
    assert.ok(parsed.problems.some((p) => /sha256 不一致/.test(p)));
  } finally {
    cleanup(dir);
  }
});

test('R66 空目录：没有 .zip ⇒ 退出码 2（与「自校失败」区分开）', () => {
  const dir = tmp('empty');
  try {
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'no zip here');
    const r = run(['--dir', dir, '--version', '1.0.1']);
    assert.equal(r.status, 2, `没有附件应回 2（打没打包），实际 ${r.status}`);
    assert.match(r.stderr, /没有 \.zip 附件/);
    assert.equal(fs.existsSync(path.join(dir, 'SHA256SUMS.txt')), false, '没附件时不许生成空清单');
  } finally {
    cleanup(dir);
  }
});

test('R66 改名只改一处：workflow 的 files 与脚本常量同名同形', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8');
  assert.match(script, /const SUMS_FILE = 'SHA256SUMS\.txt'/, '脚本常量名变了就要同步 workflow');
  assert.match(script, /const MANIFEST_FILE = 'update\.json'/);

  const yml = fs.readFileSync(WORKFLOW, 'utf8');
  const filesBlock = yml.slice(yml.lastIndexOf('- name: Publish'), yml.length);
  assert.match(filesBlock, /release-ci\/\*\.zip/, '发布附件必须含 zip');
  assert.match(filesBlock, /release-ci\/SHA256SUMS\.txt/, '发布附件必须含 SHA256SUMS.txt');
  assert.match(filesBlock, /release-ci\/update\.json/, '发布附件必须含 update.json');
  // 生成 → 自校必须是工作流里的两步（只在本地自校、工作流不跑 = 发布前没人拦）
  assert.match(yml, /release-checksums\.mjs --dir apps\/desktop\/release-ci/, '工作流必须调用生成器');
  assert.match(yml, /release-checksums\.mjs --check apps\/desktop\/release-ci/, '工作流必须跑自校');
});
