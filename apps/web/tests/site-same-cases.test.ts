/**
 * `#R14-P0-2` **同站判定的共享表**（web 侧）—— 与 server 侧跑**同一份** `site-same.cases.json`。
 *
 * 为什么要有这一条：R14 在服务端新增了 `apps/server/src/site-same.ts` 作为
 * `apps/web/src/utils/source-site.ts` 的 `sameSite` 镜像（凭据注入判据要用）。两套实现
 * 最危险的漂移不是「写错」，而是「一侧改了、另一侧没改」—— 所以两侧都跑这张表：
 *  · 这里断言 **web 的 `sameSite`**；
 *  · `apps/server/src/site-same.test.ts` 断言 **server 的镜像**。
 * 任一侧语义变化 ⇒ 这张表在另一侧立刻红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { sameSite } from '../src/utils/source-site';

interface Case {
  url: string;
  site: string;
  same: boolean;
  why: string;
}

const tablePath = new URL('../../server/src/site-same.cases.json', import.meta.url);
const table = JSON.parse(fs.readFileSync(tablePath, 'utf8')) as { cases: Case[] };

test('#R14-P0-2 共享判据表（web 侧）逐条与服务端镜像一致', () => {
  assert.ok(table.cases.length >= 15, '共享表至少 15 例（含子域/反向/端口/坏值）');
  for (const c of table.cases) {
    assert.equal(sameSite(c.url, c.site), c.same, `${c.url} vs ${c.site}：${c.why}`);
  }
});
