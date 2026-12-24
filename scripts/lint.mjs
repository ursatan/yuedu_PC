#!/usr/bin/env node
/**
 * `pnpm lint` 的唯一入口（R40 / B5-1）
 *
 * 本轮只加两条规则（不引 prettier / 不引 eslint，见任务书 §0-2、D-08=A）：
 *   1. `apps/web/src` 禁止显式 `any`      → `scripts/check-no-explicit-any.mjs`
 *   2. `apps/web/src` 样式禁止裸 `!important` → `scripts/check-no-important.mjs`
 * 两条都是「零依赖静态扫描 + 存量基线只减不增」，失败时输出 `文件:行`。
 *
 * 用法：`pnpm lint`（等价 `node scripts/lint.mjs`）  退出码：0 全绿 / 1 任一规则红
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULES = ['scripts/check-no-explicit-any.mjs', 'scripts/check-no-important.mjs'];

let failed = 0;
for (const rule of RULES) {
  const r = spawnSync(process.execPath, [rule], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) failed += 1;
}
console.log(`\nlint：${RULES.length - failed}/${RULES.length} 条规则通过`);
process.exit(failed ? 1 : 0);
