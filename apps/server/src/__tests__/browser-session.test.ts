/**
 * 常驻浏览器会话的**纯逻辑回归锁**（不起浏览器，秒级）。
 *
 * 锁两件事：
 *  ① `sessionKeyOf`：源身份 → 会话键（无源身份必须落到 `anon`，否则登录态与匿名渲染会互相串）；
 *  ② `profileDirForKey`：`'src:<id>'` 必须仍落到 `<id>` 的**同一个 profile 目录** ——
 *     这是磁盘兼容性的硬约束（改了就等于让所有老用户重登一次）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { browserProfileDir, profileDirForKey, sessionKeyOf } from '../browser-session';

test('会话键：有源身份用 src:<id>，无源身份落 anon', () => {
  assert.equal(sessionKeyOf('abc'), 'src:abc');
  assert.equal(sessionKeyOf(''), 'anon');
  assert.equal(sessionKeyOf(undefined), 'anon');
  assert.equal(sessionKeyOf('   '), 'anon');
  // 空白要 trim 掉（否则 `src: abc` 与 `src:abc` 会被当成两个会话）
  assert.equal(sessionKeyOf(' abc '), 'src:abc');
});

test('会话键 → profile 目录：与既有磁盘 profile 保持同一个目录（不重登）', () => {
  assert.equal(profileDirForKey('src:abc'), browserProfileDir('abc'));
  assert.equal(profileDirForKey('anon'), browserProfileDir('anon'));
  // 以 `src:` 开头的**源号本身**不能被再切一刀（只切一层前缀）
  assert.equal(profileDirForKey('src:src:x'), browserProfileDir('src:x'));
});

test('profile 目录名做了字符白名单（分隔符 / 冒号不会逃出目录层级）', () => {
  assert.equal(browserProfileDir('a/b'), browserProfileDir('a_b'));
  assert.equal(browserProfileDir('a:b'), browserProfileDir('a_b'));
});
