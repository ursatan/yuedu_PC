/**
 * 弱网首屏度量脚本的**双档口径**锁（R96 / 优化项 O4）。
 *
 * 为什么需要：R92 定的 400 kbps 是「压力档」——它把「瓶颈在字节」逼了出来（R92→R95 的
 * 25.9 s → 8.5 s 全靠它），但它**不是**判决档：真实家用宽带比它快一个数量级。R96 起脚本
 * 提供 `--profile slow|fast`，两档各自负责「回归对照」与「能不能用」。
 *
 * 这套用例**不启 Chrome、不连服务**（用不可达端口走 SKIP 分支），只锁三件事：
 *   ① 档位表的数值不许被随手改（改了跨轮数字就不可比）；
 *   ② 未知档位 ⇒ exit 2 且报错列出可选值（不许静默回落）；
 *   ③ 缺省档位仍是 `slow`（否则 R92–R95 的历史数字会与新跑的对不上）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'scripts', 'measure-firstscreen.mjs');

/** 不可达端口（`measure-firstscreen` 会走 SKIP，不启浏览器） */
const NOWHERE = 'http://127.0.0.1:9';

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [SCRIPT, '--url', NOWHERE, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('R96 ① 档位表被锁死：slow = 150ms/400kbps（压力档），fast = 40ms/1600kbps（判决档）', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  const slow = /slow:\s*\{[^}]*latencyMs:\s*(\d+)[^}]*downKbps:\s*(\d+)[^}]*upKbps:\s*(\d+)/.exec(src);
  const fast = /fast:\s*\{[^}]*latencyMs:\s*(\d+)[^}]*downKbps:\s*(\d+)[^}]*upKbps:\s*(\d+)/.exec(src);
  assert.ok(slow, '脚本里找不到 slow 档定义（正则失配 ⇒ 口径可能被重写了）');
  assert.ok(fast, '脚本里找不到 fast 档定义');
  assert.deepEqual(slow?.slice(1, 4), ['150', '400', '400'], 'slow 档必须与 R92–R95 的历史数字同口径');
  assert.deepEqual(fast?.slice(1, 4), ['40', '1600', '1600'], 'fast 档 = 一般家用宽带（判决档）');
});

test('R96 ② 未知档位 ⇒ exit 2 且报错列出可选值（不静默回落）', () => {
  const r = run('--profile', 'bogus', '--json');
  assert.equal(r.status, 2, `未知档位必须 exit 2（实际 ${r.status}）：${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /bogus/);
  assert.match(r.stderr, /slow/);
  assert.match(r.stderr, /fast/);
});

test('R96 ③ 缺省档位是 slow；SKIP 分支的 JSON 里带档位名（目标不可达时不启浏览器）', () => {
  const dflt = run('--json');
  assert.equal(dflt.status, 0, '目标不可达 ⇒ SKIP exit 0（CI 里不是硬门）');
  const dfltOut = JSON.parse(dflt.stdout) as { skipped?: boolean; profile?: { name?: string } };
  assert.equal(dfltOut.skipped, true);
  assert.equal(dfltOut.profile?.name, 'slow', '缺省必须是 slow，否则与 R92–R95 的历史数字不可比');

  // 档位名要能在真实产物里看见，否则「拿压力档数字对目标」这种事还会再发生
  const fast = run('--profile', 'fast', '--json');
  assert.equal(fast.status, 0);
  assert.equal((JSON.parse(fast.stdout) as { profile?: { name?: string } }).profile?.name, 'fast');
  const human = run('--profile', 'fast');
  assert.match(human.stdout, /判决档/);
});
