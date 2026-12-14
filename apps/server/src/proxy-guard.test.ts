/**
 * `#968`/`#967` 单测：URL 守卫与失败负缓存。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFailureGate, guardProxyUrl } from './proxy-guard';

test('URL 守卫：正常地址通过', () => {
  assert.equal(guardProxyUrl('https://img.h41b2b8.test/a.jpg').ok, true);
  assert.equal(guardProxyUrl('http://a.com/x.png?y=1').ok, true);
});

test('URL 守卫：拼接坏链被拦（实测 www.sudugu.orghttp://…）', () => {
  const r = guardProxyUrl('https://www.sudugu.orghttp://www.sudugu.org/files/cover/1.jpg');
  assert.equal(r.ok, false);
  assert.match(String(r.reason), /:\/\//);
});

test('URL 守卫：非 http / 空 / 主机为空', () => {
  assert.equal(guardProxyUrl('').ok, false);
  assert.equal(guardProxyUrl('ftp://a/b').ok, false);
  assert.equal(guardProxyUrl('https:///x').ok, false);
});

test('负缓存：同 URL 失败后 15 分钟内被拦，超时后放行', () => {
  let t = 1_000_000;
  const gate = createFailureGate({ now: () => t });
  const u = 'https://img.hcc4ada.test/a.jpg';
  gate.noteFail(u);
  assert.equal(gate.urlBlocked(u), true);
  t += 16 * 60_000;
  assert.equal(gate.urlBlocked(u), false);
});

test('主机短路：60s 内失败 3 次 ⇒ 5 分钟内整 host 短路，成功后解除', () => {
  let t = 1_000_000;
  const gate = createFailureGate({ now: () => t });
  const a = 'https://img.h41b2b8.test/1.jpg';
  const b = 'https://img.h41b2b8.test/2.jpg';
  gate.noteFail(a);
  gate.noteFail(b);
  assert.equal(gate.hostBlocked(b), false);
  gate.noteFail('https://img.h41b2b8.test/3.jpg');
  assert.equal(gate.hostBlocked('https://img.h41b2b8.test/9.jpg'), true);
  // 其它 host 不受影响
  assert.equal(gate.hostBlocked('https://img.hc6d58b.test/x.jpg'), false);
  // 成功一次解除
  gate.noteOk(a);
  assert.equal(gate.hostBlocked(a), false);
});

test('主机短路是临时的：5 分钟后自动恢复', () => {
  let t = 1_000_000;
  const gate = createFailureGate({ now: () => t });
  const u = 'https://h.example/x.jpg';
  gate.noteFail(u);
  gate.noteFail(u);
  gate.noteFail(u);
  assert.equal(gate.hostBlocked(u), true);
  t += 5 * 60_000 + 1;
  assert.equal(gate.hostBlocked(u), false);
});
