/**
 * `java.toast` / `java.longToast` 的**全链路接管**回归锁。
 *
 * ## 为什么必须有这组测试
 * 旧实现有两处**静默丢弃**，用户侧表现为「点了没反应」：
 *  ① worker 沙箱里 `toast/longToast` 是 `() => undefined`（而绝大多数源走 worker）；
 *  ② 引擎只在登录流程传了 `toastSink`，搜索/详情/目录/正文四个阶段的 toast 全部丢失。
 * 语料里大量源的反馈**只有 toast**（动作不改任何字段）⇒ 丢了就等于功能不可用。
 *
 * ## 断言的是「宿主收到了什么」
 * 两条路径（L1 进程内 / worker 池）都必须回调到宿主的 `onToast`，且顺序与 long 标记正确。
 * worker 用例额外断言 `java.ajax` 走了**注入的宿主 HTTP**（证明路由确实进了 worker，
 * 否则这条测试可能退化成在测 L1 —— L1 的 `java.ajax` 用 `execFileSync`，不会调注入的 http）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createHybridJsEvaluator, createJsEvaluator } from '../selector/js';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { createVariableStore } from '../store';

interface Seen {
  msg: string;
  long: boolean;
}

test('L1 路径：java.toast / java.longToast 回调宿主', () => {
  const seen: Seen[] = [];
  const ev = createJsEvaluator({
    variables: createVariableStore(),
    onToast: (msg, long) => {
      seen.push({ msg, long });
    },
  });
  const out = String(ev('java.toast("短提示"); java.longToast("未登录，请先登录"); 1;', {}));
  assert.equal(out, '1');
  assert.deepEqual(
    seen,
    [
      { msg: '短提示', long: false },
      { msg: '未登录，请先登录', long: true },
    ],
    '两条 toast 都必须按序回调，且 long 标记正确',
  );
});

test('worker 路径：java.toast 经同步 RPC 回宿主（不再静默丢弃）', async () => {
  const pool = createWorkerSandboxPool({ size: 1 });
  const seen: Seen[] = [];
  const httpCalls: string[] = [];
  const ev = createHybridJsEvaluator({
    variables: createVariableStore(),
    pool,
    onToast: (msg, long) => {
      seen.push({ msg, long });
    },
    http: async (r) => {
      httpCalls.push(r.url);
      return { status: 200, headers: {}, body: '{}' };
    },
  }) as (code: string, bindings: Record<string, unknown>) => unknown | Promise<unknown>;

  // 含 java.ajax ⇒ 必须走 worker（HTTP_API_RE 判定）；toast 紧随其后，覆盖「rpc 在飞之后仍要送达」
  const code = [
    'java.ajax("https://api.test/toast-rpc");',
    'java.toast("worker 短提示");',
    'java.longToast("worker 长提示");',
    '1;',
  ].join('\n');

  const out = String(await Promise.resolve(ev(code, {})));
  assert.equal(out, '1');
  assert.equal(httpCalls.length, 1, 'java.ajax 必须走注入的宿主 HTTP ⇒ 证明脚本确实在 worker 里跑');
  assert.deepEqual(
    seen,
    [
      { msg: 'worker 短提示', long: false },
      { msg: 'worker 长提示', long: true },
    ],
    'worker 的 toast 必须经 RPC 回到宿主（旧实现是 () => undefined）',
  );
});

test('空文本 / null 不得产生 toast（源脚本常 toast 变量，可能是空）', () => {
  const seen: Seen[] = [];
  const ev = createJsEvaluator({
    variables: createVariableStore(),
    onToast: (msg, long) => {
      seen.push({ msg, long });
    },
  });
  String(ev('java.toast(""); java.toast(null); java.longToast(undefined); 1;', {}));
  assert.deepEqual(seen, [], '空/未定义文本应被过滤，避免弹出空气泡');
});
