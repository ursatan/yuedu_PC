/**
 * `#R14-P0-2` **同站判定的共享表**（server 侧）—— 跑的是 `site-same.cases.json`。
 *
 * 这张表由 web 侧 `apps/web/tests/site-same-cases.test.ts` **跑同一份文件**：
 * 任一侧改了 `sameSite` 的语义，另一侧立刻红（防两套实现漂移）。
 *
 * 运行：`pnpm --filter @yuedu/server test`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { sameSite } from './site-same';

interface Case {
  url: string;
  site: string;
  same: boolean;
  why: string;
}

const table = JSON.parse(
  fs.readFileSync(new URL('./site-same.cases.json', import.meta.url), 'utf8'),
) as { cases: Case[] };

test('#R14-P0-2 共享判据表（server 侧）逐条与 web 镜像一致', () => {
  assert.ok(table.cases.length >= 15, '共享表至少 15 例（含子域/反向/端口/坏值）');
  for (const c of table.cases) {
    assert.equal(sameSite(c.url, c.site), c.same, `${c.url} vs ${c.site}：${c.why}`);
  }
});
