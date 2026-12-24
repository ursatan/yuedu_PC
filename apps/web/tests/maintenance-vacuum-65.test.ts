/**
 * R65（B4 收口）**压缩数据库**在前端的静态契约锁。
 *
 * 判据只有两条：
 *  ① 面板提供「压缩数据库」入口，且走 `utils/maintenance.ts` 的 `runDbVacuum`
 *     （不许在组件里写第二个 `fetch('/api/maintenance/vacuum')`）；
 *  ② 结果如实显示「压缩前 → 压缩后 / 回收多少 / 空闲页」，没有可回收空间时不谎报省了字节。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const read = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8');

const PANEL = read('components/MaintenancePanel.vue');
const API = read('utils/maintenance.ts');

test('① 压缩入口在册：按钮 + 取数走 utils 一处', () => {
  assert.match(PANEL, /data-maint-vacuum\b/, '面板要有稳定选择器');
  assert.match(PANEL, /runDbVacuum/, '必须调 utils 的封装');
  assert.doesNotMatch(PANEL, /fetch\('\/api\/maintenance\/vacuum'/, '面板不许自己发请求');
  assert.match(API, /fetch\('\/api\/maintenance\/vacuum', \{ method: 'POST' \}\)/, '端点只此一处');
});

test('② 结果如实显示：前/后、回收量、空闲页；没有空间时不谎报', () => {
  assert.match(PANEL, /lastVacuum\.beforeBytes/, '要显示压缩前');
  assert.match(PANEL, /lastVacuum\.afterBytes/, '要显示压缩后');
  assert.match(PANEL, /lastVacuum\.savedBytes/, '要显示回收量');
  assert.match(PANEL, /lastVacuum\.freelistAfter/, '要显示压缩后的空闲页数');
  assert.match(
    PANEL,
    /savedBytes > 0\s*\?[\s\S]{0,120}: '数据库已经很紧凑，没有可回收的空间'/,
    '没有可回收空间时必须如实说「已经很紧凑」，不许报「已回收 0 B」以外的话术',
  );
});
