/**
 * R57（B9）**路由进度**：只在懒加载真的慢时才出现。
 *
 * 两条判据（都是「别打扰」的反面）：
 *  ① 快导航（<160ms）**不显示** —— chunk 命中缓存时闪一下比不显示更糟；
 *  ② 慢导航显示，结束后必须收掉（导航失败/被取消也要收，否则细条卡在顶部）。
 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTE_PROGRESS_DELAY, __resetRouteProgress, routeDone, routePending, routeProgressVisible, routeStart } from '../src/route-progress';

test('① 快导航不显示细条（延迟 160ms）', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    __resetRouteProgress();
    routeStart();
    assert.equal(routePending.value, true, '导航进行中');
    mock.timers.tick(ROUTE_PROGRESS_DELAY - 10);
    assert.equal(routeProgressVisible.value, false, '还没到延迟阈值');
    routeDone();
    mock.timers.tick(2_000);
    assert.equal(routeProgressVisible.value, false, '导航已结束，细条不该再冒出来');
    assert.equal(routePending.value, false);
  } finally {
    mock.timers.reset();
    __resetRouteProgress();
  }
});

test('② 慢导航显示细条，结束后收掉（失败/取消也收）', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    __resetRouteProgress();
    routeStart();
    mock.timers.tick(ROUTE_PROGRESS_DELAY + 5);
    assert.equal(routeProgressVisible.value, true, '超过 160ms 必须让用户知道在加载');
    routeDone();
    assert.equal(routeProgressVisible.value, false);
    // 再来一次：导航失败（onError 也走 routeDone）
    routeStart();
    mock.timers.tick(ROUTE_PROGRESS_DELAY + 5);
    routeDone();
    assert.equal(routeProgressVisible.value, false, '失败也要收细条，否则永久挂在顶部');
  } finally {
    mock.timers.reset();
    __resetRouteProgress();
  }
});
