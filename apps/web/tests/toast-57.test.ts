/**
 * R57（B9）**Toast 反馈层**的三条行为锁。
 *
 * 为什么这三条要锁：
 *  ① R50 给带动作的 toast 抬到 8s，但定时器传的是原始 `ttl` ⇒ 带「详情」的巡检播报 4.2s 就没了；
 *  ② 悬停要能停表（用户正在读那条播报时不该被倒计时抢走）；
 *  ③ 同屏上限 6 条时，超出的不能**静默丢**（原来直接 splice，用户不知道有反馈被吞）。
 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDropped, dismiss, pauseToast, resumeToast, toast, useToasts } from '../src/toast';

const { items, dropped } = useToasts();
const has = (id: number): boolean => items.value.some((t) => t.id === id);

function cleanup(): void {
  for (const t of [...items.value]) dismiss(t.id);
  clearDropped();
}

test('① 带动作的 toast 至少停留 8s（计时用 realTtl，而不是调用方传的 ttl）', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const id = toast('巡检发现 3 个源规则异常', 'warn', 4_200, { label: '详情', to: { name: 'source-mgr' } });
    mock.timers.tick(4_200);
    assert.equal(has(id), true, '4.2s 就消失 ⇒ 用户还没点到「详情」（R50 抬了展示时长但定时器没跟着改）');
    mock.timers.tick(3_800);
    assert.equal(has(id), false, '8s 后必须自动消失');
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('② 悬停停表、移开按剩余时间续上', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const id = toast('短暂提示', 'info', 1_000);
    mock.timers.tick(400);
    pauseToast(id);
    mock.timers.tick(5_000);
    assert.equal(has(id), true, '悬停期间不该被计时器清掉');
    resumeToast(id);
    mock.timers.tick(500);
    assert.equal(has(id), true, '剩余 600ms 还没到');
    mock.timers.tick(200);
    assert.equal(has(id), false, '续上后应按剩余时间消失');
  } finally {
    mock.timers.reset();
    cleanup();
  }
});

test('③ 连发 10 条：同屏 6 条 + 折叠计数 4（不静默丢）', () => {
  for (let i = 1; i <= 10; i += 1) toast(`第 ${i} 条`);
  assert.equal(items.value.length, 6, '同屏上限仍是 6 条');
  assert.equal(dropped.value, 4, '被折叠的 4 条要计数（宿主显示「+4 条更早」）');
  assert.deepEqual(
    items.value.map((t) => t.text),
    ['第 5 条', '第 6 条', '第 7 条', '第 8 条', '第 9 条', '第 10 条'],
    '保留最新的 6 条',
  );
  clearDropped();
  assert.equal(dropped.value, 0, '用户点过「+N 条更早」后计数清零');
  cleanup();
});
