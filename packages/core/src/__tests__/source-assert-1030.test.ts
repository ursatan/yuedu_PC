/**
 * `#1030`（P1-2）**payload 级失败归因**的回归锁。
 *
 * 为什么必须锁：归因直接决定「这条失败算源写错还是站点没让进门」。判错的代价是
 * 用户去改一条本来就对的规则（或者反过来，把真错的源当成「站点封 IP」放过）。
 * 两条边界：
 *  · 只看**诊断字段**（`error` / `hint` / `errors[]` / `problems[]` / `html` 挑战页），
 *    不全文扫 —— 否则正文/标题里出现 `timeout`、`403` 就会被误判成网络问题；
 *  · 挑战页判据与取页/探针同一份（`isChallengePage`）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyPayload, judge } from '../diag/source-assert';

test('#1030 classifyPayload：error 优先，按文本归因', () => {
  assert.equal(classifyPayload({ error: 'HTTP 403 Attention Required' }), 'anti-bot');
  assert.equal(classifyPayload({ error: 'fetch failed: ECONNREFUSED' }), 'net');
  assert.equal(classifyPayload({ error: 'UNSUPPORTED：spider jar 未实现' }), 'engine');
});

test('#1030 classifyPayload：成功返回但 0 条 ⇒ 看 errors/probs 的措辞', () => {
  assert.equal(
    classifyPayload({ items: [], errors: ['请求超时（>12000ms）'] }),
    'net',
    '引擎把超时写在 errors[] 里，不能算 rule',
  );
  assert.equal(
    classifyPayload({ items: [], problems: ['cloudflare 拦截：人机验证'] }),
    'anti-bot',
  );
  assert.equal(classifyPayload({ items: [], errors: ['列表规则 .x 0 命中'] }), 'rule');
});

test('#1030 classifyPayload：html 是挑战页 ⇒ anti-bot（哪怕没有 error/errors）', () => {
  const html = '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>';
  assert.equal(classifyPayload({ items: [], html }), 'anti-bot');
  // 正常正文里有 "403"/"timeout" 字样 **不该**被误判（不全文扫）
  assert.equal(
    classifyPayload({ items: [], html: '<div>第403章 超时重试机制</div>' }),
    'rule',
  );
});

test('#1030 judge：断言全败时用 payload 归因（不再一律 rule）', () => {
  const net = judge({ items: [], errors: ['DNS 解析失败（域名可能已失效）'] }, ['items.length>=1']);
  assert.equal(net.state, 'FAIL');
  assert.equal(net.reason, 'net');

  const bot = judge(
    { items: [], html: '<html><head><title>Attention Required</title></head></html>' },
    ['items.length>=1'],
  );
  assert.equal(bot.reason, 'anti-bot');

  const plain = judge({ items: [], html: '<div>空列表页</div>' }, ['items.length>=1']);
  assert.equal(plain.reason, 'rule', '没有任何证据时仍归 rule');
});

test('#1030 judge：部分通过仍是 PARTIAL（不归因，避免把「一半对」说成源坏了）', () => {
  const r = judge({ items: [{ title: 'A' }], errors: ['请求超时'] }, ['items.length>=1', 'items[0].title=B']);
  assert.equal(r.state, 'PARTIAL');
  assert.equal(r.reason, undefined);
});
