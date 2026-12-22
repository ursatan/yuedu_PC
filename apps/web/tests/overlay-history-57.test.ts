/**
 * R57（B9）**浮层入历史**的机（行为用例，不读源码）。
 *
 * 四条（每条都对应一个真实会踩的坑）：
 *  ① 打开浮层压一条**同 URL** 记录，并且**合并**原 state（覆盖掉 vue-router 的 `current/back/forward` 会让前进后退失灵）；
 *  ② 后退键关**最上层**那一层；下面还有浮层就再压一条（能一层一层关）；
 *  ③ 用户点浮层「关闭」时收掉多压的那条（否则历史里留一个「按后退没反应」的死项）；
 *  ④ 用户已经点了导航（栈顶被 vue-router 覆盖）时**绝不能再 back()**（会把整页退掉）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OVERLAY_STATE_KEY, createOverlayHistory, topOpenLayer, type OverlayLayer } from '../src/overlay-history';

/** 浏览器历史的最小替身：栈 + popstate 订阅 */
function fakeHost() {
  const stack: Record<string, unknown>[] = [{ router: { current: '/#/' } }];
  let pops: Array<() => void> = [];
  let backs = 0;
  return {
    pushState(state: unknown) {
      stack.push({ ...(state as Record<string, unknown>) });
    },
    back() {
      backs += 1;
      stack.pop();
    },
    getState() {
      return stack[stack.length - 1];
    },
    onPop(fn: () => void) {
      pops.push(fn);
      return () => {
        pops = pops.filter((f) => f !== fn);
      };
    },
    /** 模拟「用户按后退」：先弹栈，再通知订阅者 */
    pressBack() {
      const top = stack[stack.length - 1] ?? {};
      if (!top[OVERLAY_STATE_KEY]) return; // 退的是路由项，交给 vue-router
      stack.pop();
      for (const fn of [...pops]) fn();
    },
    /** 模拟「用户点了导航」：vue-router 压入它自己的 state（没有我们的标记） */
    navigate() {
      stack.push({ router: { current: '/#/settings' } });
    },
    size: () => stack.length,
    backs: () => backs,
  };
}

function layersOf(flags: { detail: boolean; player: boolean; reader: boolean }): OverlayLayer[] {
  return [
    { name: 'vod-detail', isOpen: () => flags.detail, close: () => (flags.detail = false) },
    { name: 'player', isOpen: () => flags.player, close: () => (flags.player = false) },
    { name: 'reader', isOpen: () => flags.reader, close: () => (flags.reader = false) },
  ];
}

test('① 打开浮层压一条同 URL 记录，且保留原 state（不覆盖 vue-router 的字段）', () => {
  const host = fakeHost();
  const flags = { detail: false, player: false, reader: false };
  const ctl = createOverlayHistory(layersOf(flags), host);
  const before = host.size();
  flags.detail = true;
  ctl.sync();
  assert.equal(host.size(), before + 1, '打开浮层要压一条');
  const state = host.getState() as Record<string, unknown>;
  assert.equal(state[OVERLAY_STATE_KEY], 1, '要留标记，才能区分「我们的项」与路由项');
  assert.ok(state.router, 'vue-router 的 state 必须被合并保留');
  ctl.dispose();
});

test('② 后退先关最上层；下面还有浮层就再压一条（可一层一层关）', () => {
  const host = fakeHost();
  const flags = { detail: false, player: false, reader: false };
  const ctl = createOverlayHistory(layersOf(flags), host);
  flags.detail = true;
  ctl.sync();
  flags.player = true; // 详情之上再开播放器
  ctl.sync();
  host.pressBack();
  assert.equal(flags.player, false, '第一按：关播放器');
  assert.equal(flags.detail, true, '详情还在（不能一次全关）');
  host.pressBack();
  assert.equal(flags.detail, false, '第二按：关详情');
  assert.equal(host.size(), 1, '回到路由项，没有残留浮层历史');
  ctl.dispose();
});

test('③ 用户点「关闭」时收掉多压的那条（不留死项）', () => {
  const host = fakeHost();
  const flags = { detail: false, player: false, reader: false };
  const ctl = createOverlayHistory(layersOf(flags), host);
  flags.reader = true;
  ctl.sync();
  assert.equal(host.size(), 2);
  flags.reader = false; // 点 ✕
  ctl.sync();
  assert.equal(host.backs(), 1, '要回退一次，把多压的那条吃掉');
  assert.equal(host.size(), 1);
  ctl.dispose();
});

test('④ 用户已导航（栈顶被 vue-router 覆盖）时不许 back()——否则会把整页退掉', () => {
  const host = fakeHost();
  const flags = { detail: false, player: false, reader: false };
  const ctl = createOverlayHistory(layersOf(flags), host);
  flags.detail = true;
  ctl.sync();
  host.navigate(); // 用户在浮层打开时点了侧栏
  flags.detail = false;
  ctl.sync();
  assert.equal(host.backs(), 0, '栈顶不是我们的项 ⇒ 绝不能按后退');
  ctl.dispose();
});

test('层级顺序：reader 在 player 之上，player 在 vod-detail 之上', () => {
  const flags = { detail: true, player: true, reader: true };
  assert.equal(topOpenLayer(layersOf(flags))?.name, 'reader');
  assert.equal(topOpenLayer(layersOf({ ...flags, reader: false }))?.name, 'player');
  assert.equal(topOpenLayer(layersOf({ detail: true, player: false, reader: false }))?.name, 'vod-detail');
  assert.equal(topOpenLayer(layersOf({ detail: false, player: false, reader: false })), null);
});
