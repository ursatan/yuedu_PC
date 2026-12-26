/**
 * R26 §3：日志脱敏。
 *
 * 锁四条（改前三处日志都原样打印 `SECRET-TOKEN`）：
 *  ① `java.log`（worker stdout）/ 超时日志 90 字符片段 / `EngineError.rule` 60 字符里
 *     的 token 形态一律变掩码，**原串 0 出现**；
 *  ② 普通文本不被误伤（`bookSourceUrl`、中文正文原样）；
 *  ③ 掩码后长度仍 > 0（保留可定位前缀，不许整段删掉）；
 *  ④ 三处调用的是**同一个** `redact`（源码级断言：调用点 ≥3，全部来自 `sandbox/redact.ts`）。
 *
 * worker 的 stdout 只能由父进程捕获 ⇒ ①用子进程跑（`--child-logs`）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { redact } from '../sandbox/redact';

const TOKEN = 'SECRET-TOKEN-0123456789abcdef';
const SELF = fileURLToPath(import.meta.url);

async function childRun(): Promise<void> {
  const { createWorkerSandboxPool } = await import('../sandbox/worker-pool');
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 1500 });
  await pool.eval({ code: `java.log('Authorization: Bearer ${TOKEN}')`, timeoutMs: 5000 }).catch(() => undefined);
  let rule = '';
  let code = '';
  try {
    await pool.eval({ code: `var t='token=${TOKEN}'; while(true){}`, timeoutMs: 400 });
  } catch (e) {
    code = String((e as { code?: string }).code ?? '');
    rule = String(((e as { detail?: { rule?: string } }).detail ?? {}).rule ?? '');
  }
  console.log(`__CHILD__${JSON.stringify({ code, rule })}`);
  process.exit(0);
}

function runChild(): Promise<string> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', SELF, '--child-logs'], {
      cwd: fileURLToPath(new URL('../../..', import.meta.url)),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => { out += String(d); });
    p.stderr.on('data', (d) => { out += String(d); });
    const timer = setTimeout(() => p.kill('SIGKILL'), 30_000);
    p.on('close', () => { clearTimeout(timer); resolve(out); });
  });
}

if (process.argv.includes('--child-logs')) {
  void childRun();
} else {
  test('R26 §3① 三处日志都不再出现 SECRET-TOKEN 原串', async () => {
    const out = await runChild();
    assert.ok(out.includes('[sandbox-js]'), `子进程没跑到 java.log：${out.slice(0, 400)}`);
    assert.equal(out.includes(TOKEN), false, `日志里仍有明文凭据：${out}`);
    assert.ok(out.includes('Authorization: ***'), 'java.log 的 Authorization 头必须掩码');
    const line = out.split('\n').find((l) => l.startsWith('__CHILD__')) ?? '';
    const got = JSON.parse(line.slice('__CHILD__'.length)) as { code: string; rule: string };
    assert.equal(got.code, 'JS_TIMEOUT');
    assert.match(got.rule, /token=\*\*\*/, `EngineError.rule 必须掩码，实得：${got.rule}`);
    assert.ok(out.includes('code=var t=\'token=***\';'), '超时日志的 90 字符片段必须掩码');
  });

  test('R26 §3② 普通文本不被误伤', () => {
    const plain = [
      'bookSourceUrl=https://www.example.com/api/v1/list',
      '探针源(https://probe.local)',
      '中文正文：第一章 风起于青萍之末',
    ];
    for (const s of plain) assert.equal(redact(s), s);
  });

  test('R26 §3③ 掩码后长度 > 0 且保留可定位前缀', () => {
    const out = redact(`token=${TOKEN}`);
    assert.equal(out, 'token=***');
    assert.ok(out.length > 0);
    assert.ok(redact(`Authorization: Bearer ${TOKEN}`).startsWith('Authorization:'));
  });

  test('R26 §3④ 三处共用同一个 redact（源码级断言）', () => {
    const poolSrc = fs.readFileSync(fileURLToPath(new URL('../sandbox/worker-pool.ts', import.meta.url)), 'utf8');
    const calls = poolSrc.match(/redact\(/g) ?? [];
    assert.ok(calls.length >= 3, `redact 调用点必须 ≥3，实得 ${calls.length}`);
    assert.match(poolSrc, /from '\.\/redact'/, '必须从 sandbox/redact 导入（不许各写一遍）');
    // R68：worker 侧那份「同一函数源码」的注入点在 `sandbox/worker-src.ts`（worker-pool.ts 只剩宿主池）
    const workerSrc = fs.readFileSync(fileURLToPath(new URL('../sandbox/worker-src.ts', import.meta.url)), 'utf8');
    assert.match(workerSrc, /redact\.toString\(\)/, 'worker 侧必须注入同一份 `redact` 函数源码');
    assert.match(workerSrc, /from '\.\/redact'/, 'worker 源码模块也要从 sandbox/redact 导入');
    const redactSrc = fs.readFileSync(fileURLToPath(new URL('../sandbox/redact.ts', import.meta.url)), 'utf8');
    assert.equal((redactSrc.match(/export function redact\(/g) ?? []).length, 1, 'redact 只能有一份实现');
  });
}
