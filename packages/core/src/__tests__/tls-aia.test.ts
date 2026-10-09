/**
 * `#372` TLS 证书链 AIA 自动补全 —— 纯函数单测。
 *
 * AIA 补全的**完整链路**（tls.connect 拿链 → 下载中间证书 → 带 ca 重试）依赖真实
 * 站点与网络，不在单测覆盖范围（服务端冒烟覆盖）。这里只锁两件确定性的事：
 * ① 触发补全的错误码集合**必须包含**「链不完整」一族；
 * ② 触发补全的错误码集合**必须排除**过期/域名不匹配（补不了，照旧报错）——
 *    方向断言：如果有人日后把 CERT_HAS_EXPIRED 加进去，就是给过期证书「续命」，
 *    那是安全回归，必须在测试里炸出来。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_INCOMPLETE_TLS_CODES, derToPem } from '../net/tls-aia';

test('AIA 触发集：含「链不完整」一族（#372 用户报障的四类症状）', () => {
  for (const code of [
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE', // 51acgs 一族实测报的码
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
  ]) {
    assert.ok(CHAIN_INCOMPLETE_TLS_CODES.has(code), `${code} 应触发 AIA 补全`);
  }
});

test('AIA 触发集：排除过期/域名不匹配（补不了，保持原报错）', () => {
  assert.ok(!CHAIN_INCOMPLETE_TLS_CODES.has('CERT_HAS_EXPIRED'), '过期证书没有「补」的意义');
  assert.ok(!CHAIN_INCOMPLETE_TLS_CODES.has('ERR_TLS_CERT_ALTNAME_INVALID'), '域名不匹配补不了');
  assert.ok(!CHAIN_INCOMPLETE_TLS_CODES.has('ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED'));
});

test('derToPem：DER → PEM，base64 按 64 字符分行、头尾完整', () => {
  // 构造一段「DER 感」buffer（0x30 0x82 SEQUENCE 头 + 200 字节内容）
  const der = Buffer.concat([Buffer.from([0x30, 0x82]), Buffer.alloc(200, 0xab)]);
  const pem = derToPem(der);
  const lines = pem.split('\n');
  assert.equal(lines[0], '-----BEGIN CERTIFICATE-----');
  assert.equal(lines[lines.length - 1], '-----END CERTIFICATE-----');
  // 内容行（去掉头尾与空行）每行 ≤64 字符，且全是 base64 字符
  const body = lines.slice(1, -1);
  for (const l of body) {
    assert.ok(l.length <= 64, `base64 行超长：${l.length}`);
    assert.match(l, /^[A-Za-z0-9+/]+={0,2}$/);
  }
  // 还原：拼接后必须等于原 DER 的 base64
  assert.equal(body.join(''), der.toString('base64'));
});

test('derToPem：短输入（不足一行）也不产生空行', () => {
  const pem = derToPem(Buffer.alloc(10, 0x01));
  const lines = pem.split('\n');
  assert.equal(lines.length, 3, '头 + 一行 base64 + 尾');
  assert.equal(lines[1], Buffer.alloc(10, 0x01).toString('base64'));
});
