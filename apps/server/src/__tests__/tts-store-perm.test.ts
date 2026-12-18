/**
 * R23 `SRV-03`：TTS 凭据落盘权限（`data/tts-engines.json`）。
 *
 * 锁三件事（对应任务书 §1 的三条用例）：
 *  ① 新写文件 = `0600`（POSIX；Windows 上 `chmod` 多半无效 ⇒ 只断言「不抛错 + 文件存在」）；
 *  ② 预置一份 `0644` 的旧文件 ⇒ 首次读后变 `0600`，**内容逐字不变**；
 *  ③ 替身 sink 捕获日志 ⇒ 日志里 **0 命中** Key（自愈日志只记权限与路径）。
 *
 * 全部用 `os.tmpdir()` 临时目录 + 本地文件，不出站、不碰 `data/`。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createTtsStore } from '../tts-store';

/** 一眼能查的假 Key：日志里出现这个串就是泄漏 */
const SECRET_TOKEN = 'SECRET_TOKEN_R23_DO_NOT_LOG';

const POSIX = process.platform !== 'win32';

function tmpFile(name = 'tts-engines.json'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r23-tts-'));
  return path.join(dir, name);
}

/** 文件权限（低 9 位；Windows 上这个值不可靠，调用方自己按平台分支） */
function modeOf(file: string): number {
  return fs.statSync(file).mode & 0o777;
}

/** 替身 sink：捕获 console.log/warn/error 的所有实参（拼成一行一条） */
function captureConsole(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const originals = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const wrap = (fn: (...a: unknown[]) => void) =>
    (...args: unknown[]): void => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : String(a))).join(' '));
      fn(...args);
    };
  console.log = wrap(originals.log);
  console.warn = wrap(originals.warn);
  console.error = wrap(originals.error);
  return {
    lines,
    restore: () => {
      console.log = originals.log;
      console.warn = originals.warn;
      console.error = originals.error;
    },
  };
}

test('① 新写文件落盘即 0600（POSIX；Windows 只断言不抛错且文件存在）', () => {
  const file = tmpFile();
  const store = createTtsStore(file);
  const r = store.upsertEngine({
    name: 'r23',
    url: 'https://tts.test/speak?t={{speakText}}',
    header: `Authorization: Bearer ${SECRET_TOKEN}`,
  });
  assert.equal(r.ok, true, '写入必须成功');
  assert.equal(fs.existsSync(file), true, '文件必须落盘');
  if (POSIX) {
    assert.equal(modeOf(file), 0o600, `新写文件必须是 0600，实际 ${modeOf(file).toString(8)}`);
  }
});

test('② 旧 0644 文件首次读即自愈成 0600，且内容逐字不变', () => {
  const file = tmpFile();
  const legacy = JSON.stringify(
    {
      enabled: true,
      engines: [{ id: 'tts-legacy', name: 'legacy', url: 'https://legacy.test/', header: `Authorization: Bearer ${SECRET_TOKEN}` }],
    },
    null,
    2,
  );
  fs.writeFileSync(file, legacy, 'utf-8');
  if (POSIX) {
    fs.chmodSync(file, 0o644);
    assert.equal(modeOf(file), 0o644, '前置条件：旧文件是 0644（模拟 R23 之前的落盘结果）');
  }
  const before = fs.readFileSync(file);

  const cfg = createTtsStore(file).read();
  assert.equal(cfg.engines.length, 1, '自愈只改权限，不改内容 ⇒ 旧引擎必须照样读出来');
  assert.equal(cfg.engines[0]?.header, `Authorization: Bearer ${SECRET_TOKEN}`, 'Key 必须原样读回（证明文件没被重写）');
  assert.equal(fs.readFileSync(file).equals(before), true, '内容必须逐字不变（自愈不是「读后重写」）');
  if (POSIX) {
    assert.equal(modeOf(file), 0o600, `自愈后必须是 0600，实际 ${modeOf(file).toString(8)}`);
  }
});

test('③ 日志 0 命中 Key（自愈与落盘两条路径都只记权限/路径）', () => {
  const sink = captureConsole();
  try {
    // 路径 A：新写（persist ⇒ chmod）
    const fresh = tmpFile('fresh.json');
    const store = createTtsStore(fresh);
    const up = store.upsertEngine({
      name: 'r23',
      url: 'https://tts.test/',
      header: `Authorization: Bearer ${SECRET_TOKEN}`,
    });
    assert.equal(up.ok, true);

    // 路径 B：旧 0644 文件自愈（heal ⇒ chmod + 一行日志）
    const legacyFile = tmpFile('legacy.json');
    fs.writeFileSync(
      legacyFile,
      JSON.stringify({ enabled: true, engines: [{ name: 'x', url: 'https://x.test/', header: `Authorization: Bearer ${SECRET_TOKEN}` }] }),
      'utf-8',
    );
    if (POSIX) fs.chmodSync(legacyFile, 0o644);
    createTtsStore(legacyFile).read();

    // 自愈确实记了一行（证明 sink 抓到了东西，不是「什么都没捕获所以 0 命中」）
    if (POSIX) {
      assert.ok(
        sink.lines.some((l) => l.includes('引擎配置权限过宽')),
        `自愈必须留一行日志，实际捕获：${JSON.stringify(sink.lines)}`,
      );
    }
  } finally {
    sink.restore();
  }
  const hits = sink.lines.filter((l) => l.includes(SECRET_TOKEN));
  assert.deepEqual(hits, [], `日志里不得出现 Key（实测命中 ${hits.length} 行）`);
});
