/**
 * R59（B9 任务中心）**纯逻辑 + 注册表**的回归锁。
 *
 * 判据分两组：
 *  ① `utils/task-center.ts`：三类任务折行、排序（运行中恒在前）、百分比与「不该占行」的边界；
 *  ② `stores/tasks.ts`：start 幂等 / finish 不删行 / 上限 12 条只丢最旧的已完成 / 清空已完成不动运行中。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { buildTaskRows, downloadsRow, healthRow, percentOf, sortRows } from '../src/utils/task-center';
import { TASK_KEEP, useTasksStore } from '../src/stores/tasks';

test('① percentOf：总量 0 或缺数 ⇒ null（不假装 0%）；正常四舍五入并夹紧', () => {
  assert.equal(percentOf(0, 0), null);
  assert.equal(percentOf(3, undefined), null);
  assert.equal(percentOf(3, 8), 38);
  assert.equal(percentOf(9, 8), 100, '超出总量要夹到 100');
});

test('② healthRow：没跑过不占行；运行中给细进度；结束给统计短句', () => {
  assert.equal(healthRow(null), null);
  assert.equal(healthRow({ state: 'done', done: 0, total: 0 }), null, '一次都没跑过不该常驻一行');
  const run = healthRow({ state: 'running', done: 3, total: 12 });
  assert.equal(run?.status, 'running');
  assert.equal(run?.detail, '已检 3/12 个源');
  assert.equal(run?.percent, 25);
  assert.equal(run?.cancelable, true, '运行中要能中止');
  assert.equal(run?.to, '/source-mgr');
  const done = healthRow({ state: 'done', done: 12, total: 12, summaryText: '正常 10 · 慢 2 · 坏 0' });
  assert.equal(done?.status, 'done');
  assert.equal(done?.detail, '正常 10 · 慢 2 · 坏 0');
  assert.equal(done?.cancelable, false);
});

test('③ downloadsRow：空队列不占行；进行中按章节算百分比；有失败标 failed', () => {
  assert.equal(downloadsRow({ active: 0, queued: 0, done: 0, failed: 0, chapterDone: 0, chapterTotal: 0 }), null);
  const run = downloadsRow({ active: 2, queued: 1, done: 0, failed: 0, chapterDone: 30, chapterTotal: 120 });
  assert.equal(run?.status, 'running');
  assert.equal(run?.percent, 25);
  assert.equal(run?.detail, '3 本进行中');
  assert.equal(run?.to, '/downloads');
  const bad = downloadsRow({ active: 0, queued: 0, done: 2, failed: 1, chapterDone: 90, chapterTotal: 90 });
  assert.equal(bad?.status, 'failed', '结束了但有失败 ⇒ 不能报「已完成」');
});

test('④ 排序：运行中的恒在前，其余按更新时间倒序', () => {
  const rows = buildTaskRows([
    { id: 'a', title: 'A', detail: '', percent: 100, status: 'done', updatedAt: 200 },
    { id: 'b', title: 'B', detail: '', percent: null, status: 'running', updatedAt: 100 },
    { id: 'c', title: 'C', detail: '', percent: 100, status: 'failed', updatedAt: 300 },
  ]);
  assert.deepEqual(rows.map((r) => r.id), ['b', 'c', 'a']);
  assert.deepEqual(sortRows([null as never]).length, 1);
});

test('⑤ 注册表：start 幂等、finish 不删行、上限只丢最旧的已完成、清空保留运行中', () => {
  setActivePinia(createPinia());
  const t = useTasksStore();
  t.start('shelf-update', '书架批量更新', { detail: '正在检查…', to: '/settings' });
  t.start('shelf-update', '书架批量更新', { detail: '仍在检查…' });
  assert.equal(t.items.length, 1, '同 id 不许出现两行');
  assert.equal(t.items[0]?.detail, '仍在检查…');
  assert.equal(t.items[0]?.to, '/settings', '重开时没传 to 要保留原来的去处');

  t.finish('shelf-update', 'done', '无新增章节');
  assert.equal(t.items.length, 1, 'finish 只改状态、不删行（用户要看到结论）');
  assert.equal(t.items[0]?.status, 'done');

  // 上限：灌满 20 条已完成 + 1 条运行中，只留 12 条且运行中的那条必须在
  for (let i = 0; i < 20; i += 1) {
    t.start(`task-${i}`, `任务 ${i}`);
    t.finish(`task-${i}`, 'done');
  }
  t.start('live', '还在跑');
  assert.ok(t.items.length <= TASK_KEEP + 1, `列表要有上限（${t.items.length}）`);
  assert.ok(t.items.some((x) => x.id === 'live'), '运行中的任务绝不能被裁掉');

  t.clearFinished();
  assert.deepEqual(t.items.map((x) => x.id), ['live']);
  t.dismiss('live');
  assert.equal(t.items.length, 0);
});
