/**
 * R55 · **内联图片（`data:` / `blob:`）不进代理日志**的回归锁。
 *
 * 起因：用户 2026-12-21 的日志里成片出现
 * `[proxy] 源规则 URL 非法（不是 http(s) 地址）：data:image/gif;base64,…` ——
 * 来源是内置「演示源」的封面用了 `data:` URI，前端 `<img>` 直接渲染，根本不需要代理。
 * 每张图代理一次就打一行 ⇒ 日志被噪声淹没，真正的失败反而看不见。
 *
 * 口径（与用户确认）：**不改行为**（非法地址仍然 400、仍然不代理），只把这类噪声静音；
 * 其它非法地址（拼接坏链、空串、非 http(s)）照常告警，别把该看的也一起关掉。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { guardProxyRequest } from '../routes/proxy/guard';

/** 最小 reply：只实现链路里用到的 `code().send()` */
function fakeReply(): { code(n: number): unknown; send(b: unknown): unknown; status?: number; body?: unknown } {
  const r = {
    status: undefined as number | undefined,
    body: undefined as unknown,
    code(n: number) {
      r.status = n;
      return r;
    },
    send(b: unknown) {
      r.body = b;
      return r;
    },
  };
  return r;
}

/** 非法地址在 `guardProxyUrl` 就返回了，gate 根本不会被调用 ⇒ 给个空壳即可 */
const NO_GATE = {} as never;

function callWith(raw: string): { status?: number; warned: string[] } {
  const warned: string[] = [];
  const orig = console.warn;
  console.warn = (...args: unknown[]) => {
    warned.push(args.map(String).join(' '));
  };
  const reply = fakeReply();
  try {
    guardProxyRequest(raw, NO_GATE, reply as never);
  } finally {
    console.warn = orig;
  }
  return { status: reply.status, warned };
}

test('data: 内联图：仍然 400（不改行为），但**不打**警告', () => {
  const { status, warned } = callWith('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
  assert.equal(status, 400, '非法地址的响应码不变');
  assert.equal(warned.length, 0, '内联图不该再刷日志');
});

test('blob: 同样静音', () => {
  const { status, warned } = callWith('blob:http://127.0.0.1:3000/abc-123');
  assert.equal(status, 400);
  assert.equal(warned.length, 0);
});

test('真·坏链（拼接/空串/非 http(s)）照常告警，别把该看的也关掉', () => {
  for (const bad of ['www.sudugu.orghttp://a.com/x.jpg', '', 'ftp://cdn.test/a.jpg']) {
    const { status, warned } = callWith(bad);
    assert.equal(status, 400, `${bad} 仍应 400`);
    assert.equal(warned.length, 1, `${bad} 仍应有一条警告：${warned.join('|')}`);
  }
});
