#!/usr/bin/env node
/**
 * R35 · **用例数取数器**（把「4,246 / 4,244 / 2」从人肉抄变成脚本实测）。
 *
 * 为什么要有它：`docs/guides/developer-guide.md` 的用例数锚点由 `scripts/check-docs-numbers.mjs`
 * 对账，而 docs 对账**不该自己跑一遍全量用例**（server 单包就 ~170s；guardrail-selftest 会把
 * docs 对账跑两次）。所以拆成两步：
 *   1. 这里跑真实命令，把汇总写进 `tmp/test-count.json` / `tmp/mount-count.json`；
 *   2. docs 对账只读这份**同一轮产物**，读不到就 SKIP（不猜数字、不缓存旧值）。
 *
 * 用法：
 *   node scripts/test-count.mjs          # pnpm -r test → tmp/test-count.json
 *   node scripts/test-count.mjs --mount  # pnpm --filter @yuedu/web test:mount → tmp/mount-count.json
 *
 * 退出码与底层命令一致（用例红了这里也红）；解析失败给 2。
 * 零依赖：只 `node:child_process` / `node:fs` / `node:path`。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOUNT = process.argv.includes('--mount');
const OUT_DIR = path.join(ROOT, 'tmp');
const LOG = path.join(OUT_DIR, MOUNT ? 'r35-mount.log' : 'r35-test.log');
const OUT = path.join(OUT_DIR, MOUNT ? 'mount-count.json' : 'test-count.json');

fs.mkdirSync(OUT_DIR, { recursive: true });

const cmd = MOUNT
  ? ['pnpm', ['--filter', '@yuedu/web', 'test:mount']]
  : ['pnpm', ['-r', '--workspace-concurrency=1', '--no-bail', 'test']];

const r = spawnSync(cmd[0], cmd[1], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 256 * 1024 * 1024 });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
fs.writeFileSync(LOG, out, 'utf8');

/** 汇总 `# tests N` / `# pass N` / `# skipped N`（每个包一段 TAP，逐段相加） */
function tapTotals(text) {
  const sum = { tests: 0, pass: 0, fail: 0, skip: 0, blocks: 0 };
  for (const m of text.matchAll(/^#\s*tests\s+(\d+)\s*$/gm)) {
    sum.tests += Number(m[1]);
    sum.blocks += 1;
  }
  for (const m of text.matchAll(/^#\s*pass\s+(\d+)\s*$/gm)) sum.pass += Number(m[1]);
  for (const m of text.matchAll(/^#\s*fail\s+(\d+)\s*$/gm)) sum.fail += Number(m[1]);
  // node:test 的键是 `skipped`；老版本/其它 reporter 可能写 `skip`
  for (const m of text.matchAll(/^#\s*skip(?:ped)?\s+(\d+)\s*$/gm)) sum.skip += Number(m[1]);
  return sum;
}

let payload;
if (MOUNT) {
  // vitest：`Tests  152 passed (152)`
  const m = /Tests\s+(?:\[[^\]]*\]\s*)?(\d+)\s+passed/.exec(out.replace(/\u001b\[[0-9;]*m/g, ''));
  payload = { kind: 'mount', tests: m ? Number(m[1]) : 0, command: 'pnpm --filter @yuedu/web test:mount', at: new Date().toISOString() };
} else {
  const t = tapTotals(out);
  payload = { kind: 'tests', ...t, command: 'pnpm -r --workspace-concurrency=1 --no-bail test', at: new Date().toISOString() };
}

const ok = payload.tests > 0 && (r.status === 0 || r.status === null);
fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

const tail = out.trimEnd().split(/\r?\n/).slice(-12).join('\n');
console.log(tail);
console.log(
  MOUNT
    ? `\n[mount-count] Tests ${payload.tests} → ${path.relative(ROOT, OUT)}（退出码 ${r.status ?? '-'}）`
    : `\n[test-count] tests=${payload.tests} pass=${payload.pass} fail=${payload.fail} skip=${payload.skip}` +
      `（${payload.blocks} 段 TAP）→ ${path.relative(ROOT, OUT)}（退出码 ${r.status ?? '-'}）`,
);
if (!ok) process.exit(r.status && r.status !== 0 ? r.status : 2);
process.exit(0);
