/**
 * R89 `P1-8`：挂载用例超时口径的**漂移锁**。
 *
 * 为什么要有它：`vitest` 的默认 `testTimeout` 是 5000 ms，而挂载用例要现编译 SFC + 首跑 jsdom，
 * 慢机上单例 8–12 s ⇒ 表现为「偶发红」，红得还像回归（曾与 FLK-01 混淆）。
 * 本锁只盯两件事：
 *  ① 两个超时**不许被改回默认**（< 15000 即失败）；
 *  ② `include` 不许被扩到 `tests/**` —— 那会把 `tsx --test` 那套 node:test 用例吞进 vitest，
 *     两套 runner 抢同一批文件（既有纪律：挂载用例后缀是 `.mount.ts`，node:test 是 `.test.ts`）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const CONF = path.join(import.meta.dirname, '..', 'vitest.config.ts');

test('#R89 挂载用例：testTimeout / hookTimeout ≥ 15000ms，include 只收 *.mount.ts', () => {
  const text = fs.readFileSync(CONF, 'utf8');
  const num = (key: string): number => {
    const m = new RegExp(`${key}\\s*:\\s*([0-9_]+)`).exec(text);
    return m ? Number(String(m[1]).replace(/_/g, '')) : NaN;
  };
  assert.ok(num('testTimeout') >= 15_000, `testTimeout 必须 ≥15000（实际 ${num('testTimeout')}）`);
  assert.ok(num('hookTimeout') >= 15_000, `hookTimeout 必须 ≥15000（实际 ${num('hookTimeout')}）`);
  assert.match(text, /include:\s*\['tests\/mount\/\*\*\/\*\.mount\.ts'\]/, 'include 只许是 tests/mount/**/*.mount.ts');
  assert.equal(text.includes("'tests/**/*.test.ts'"), false, '不许把 node:test 用例吞进 vitest');
});
