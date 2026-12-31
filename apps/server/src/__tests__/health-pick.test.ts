/**
 * `#1069` 体检抽样轮转的判据测试。
 *
 * 核心验收点：**两轮之间不会重复同一批源**（旧口径下 34 分的坏源会一直被选中）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { pickHealthTargets } from '../health-pick';
import type { SourceHealth } from '@yuedu/core';

const NOW = 1_700_000_000_000;
const h = (checkedAt: number, quality = 60): SourceHealth => ({
  state: 'ok', quality, checkedAt, respondTime: 100,
});

const pool = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${String(i).padStart(2, '0')}` }));

test('#1069 轮转：第二轮不会重复第一轮（未体检的 checkedAt=0 优先）', () => {
  const all = pool(30);
  const store = new Map<string, SourceHealth>();

  const first = pickHealthTargets(all, (id) => store.get(id), NOW, 20).map((s) => s.id);
  assert.equal(first.length, 20);
  // 全未体检 ⇒ 按 id 稳定兜底
  assert.deepEqual(first, all.slice(0, 20).map((s) => s.id));

  // 第一轮体检结果落库（时间推进 1 分钟）
  for (const id of first) store.set(id, h(NOW + 60_000, 34));

  const second = pickHealthTargets(all, (id) => store.get(id), NOW + 120_000, 20).map((s) => s.id);
  assert.deepEqual(second.slice(0, 10), all.slice(20).map((s) => s.id), '第二轮先轮到没查过的 10 个');
  assert.ok(!second.slice(0, 10).some((id) => first.includes(id)), '没查过的必须排在已查过的前面');

  // 一圈走完（30 个都查过）⇒ 回到最久没查的那批（第一轮的 20 个）
  for (const id of all.slice(20).map((s) => s.id)) store.set(id, h(NOW + 120_000, 80));
  const third = pickHealthTargets(all, (id) => store.get(id), NOW + 180_000, 20).map((s) => s.id);
  assert.deepEqual(third, first, '一圈之后回到最早那批');
});

test('#1069 同一体检时间时，质量分低的先查', () => {
  const all = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const store = new Map<string, SourceHealth>([
    ['a', h(1000, 90)],
    ['b', h(1000, 20)],
    ['c', h(999, 100)], // 更久没查 ⇒ 最优先，哪怕质量分最高
  ]);
  const ids = pickHealthTargets(all, (id) => store.get(id), NOW, 3).map((s) => s.id);
  assert.deepEqual(ids, ['c', 'b', 'a']);
});

test('#1069 不修改入参（路由里还要复用同一个 pool 做其它判断）', () => {
  const all = pool(5);
  const before = all.map((s) => s.id);
  pickHealthTargets(all, () => h(1), NOW, 2);
  assert.deepEqual(all.map((s) => s.id), before);
  assert.equal(pickHealthTargets(all, () => undefined, NOW, 0).length, 0);
});
