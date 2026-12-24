#!/usr/bin/env node
/**
 * FLK-01 取证：单个 mount 文件 / 全量 mount 的红率（R34 补做）
 *
 * 背景（排期书 §6 风险登记册 FLK-01）：`reader-stats-auto.mount.ts` 第 3 条
 * 「会话中隐藏 10s 再恢复」曾被记录为「全量 3 次红 2 次、单跑 3/3 绿」。
 * 规则是**先出红率（x/N）、再动代码**；没有样本不许改，指向产品竞态只能出提案。
 *
 * 口径（写死）：
 *   · `single`：只跑目标文件（vitest run <file>），模拟「单跑」；
 *   · `full`：跑整个 `test:mount`（vitest run），模拟「全量」；
 *   · 每次失败都落一份完整输出到 `--out` 目录（默认 `os.tmpdir()/flk-01`），并抽最后 20 行做样本。
 *   · 红率 = 失败次数 / 运行次数；同时给出首条失败断言文本，便于区分「等待不足」与「日桶状态污染」。
 *
 * 零依赖、只读仓库（不写仓库内文件）。用法：
 *   node scripts/flk-probe.mjs --single 10 --full 10 [--file tests/mount/reader-stats-auto.mount.ts]
 * 退出码：0（取证本身不设门）；--fail-on-red 时只要有红就 exit 1。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'apps', 'web');
const argv = process.argv.slice(2);
const val = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

const FILE = val('--file', 'tests/mount/reader-stats-auto.mount.ts');
const SINGLE = Number(val('--single', '10'));
const FULL = Number(val('--full', '10'));
const OUT = path.resolve(val('--out', path.join(os.tmpdir(), 'flk-01')));
const FAIL_ON_RED = argv.includes('--fail-on-red');

fs.mkdirSync(OUT, { recursive: true });
const clean = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

function runOnce(kind, i) {
  const args = kind === 'single' ? ['exec', 'vitest', 'run', FILE] : ['run', 'test:mount'];
  const r = spawnSync('pnpm', args, { cwd: WEB, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  const out = clean(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  const log = path.join(OUT, `${kind}-${String(i).padStart(2, '0')}.log`);
  fs.writeFileSync(log, out);
  const red = r.status !== 0;
  const assertion = red ? (out.match(/AssertionError[\s\S]{0,300}/)?.[0] ?? out.match(/expected [^\n]+/)?.[0] ?? '') : '';
  return { kind, i, red, assertion: assertion.split('\n').slice(0, 3).join(' | '), log };
}

const rows = [];
for (let i = 1; i <= SINGLE; i += 1) rows.push(runOnce('single', i));
for (let i = 1; i <= FULL; i += 1) rows.push(runOnce('full', i));

const summary = (kind) => {
  const list = rows.filter((r) => r.kind === kind);
  const red = list.filter((r) => r.red);
  return {
    kind,
    runs: list.length,
    red: red.length,
    rate: list.length ? `${red.length}/${list.length}` : '0/0',
    samples: red.slice(0, 3).map((r) => r.assertion || '(无断言文本，见日志)'),
  };
};
const result = {
  tool: 'flk-probe',
  file: FILE,
  out: OUT,
  single: summary('single'),
  full: summary('full'),
  rows,
};
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
console.log(`\n红率：单跑 ${result.single.rate}；全量 ${result.full.rate}（日志 ${OUT}）`);
process.exit(FAIL_ON_RED && (result.single.red || result.full.red) ? 1 : 0);
