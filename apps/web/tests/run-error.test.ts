/**
 * `#226` + **R53**：`/api/run` 失败时，界面必须说清**为什么**，而且说的是**人话**。
 *
 * 起因（`#226`，用户实测）：百草路（https://m.baicaolu.com）发现页一直显示 `NETWORK@request`，
 * 但浏览器能正常打开。真因是**站点证书链不完整**（只有叶子证书、没发中间证书）⇒
 * Node/OpenSSL 校验失败（`UNABLE_TO_VERIFY_LEAF_SIGNATURE`），浏览器靠 AIA 补全所以能开。
 *
 * R53 起：标签先经 `humanizeErrorText`（唯一实现 `@yuedu/core/contract`）翻成人话，
 * 用户不再看到 `@request`；证书/DNS/超时/拒连的解释由码表统一给。
 *
 * ★ 防空转：只断言「字符串变长」是不够的（随便拼点东西也能变长）。
 *   所以下面同时断言「人话在前、原因在后」与「非证书类不追加证书说明」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeRunError } from '../src/api';

const CERT_BODY = {
  error: 'NETWORK@request',
  detail: { input: 'TLS 证书链无法验证（站点证书问题）' },
};

test('R53 ① 证书类：人话 + 服务端原因 + 一句用户能懂的解释，且没有 @request', () => {
  const s = describeRunError(CERT_BODY, 502);
  assert.ok(s.startsWith('连不上站点'), `必须先说人话（实际：${s}）`);
  assert.ok(!s.includes('@'), `界面文案里不许再出现 @阶段（实际：${s}）`);
  assert.ok(s.includes('TLS 证书链无法验证（站点证书问题）'), '必须带上服务端给的原因');
  assert.ok(/浏览器会自动补全/.test(s), '证书类必须补一句「浏览器能开、应用打不开」的解释');
  assert.ok(!/忽略证书/.test(s), '不要引导用户去关证书校验（安全妥协）');
});

test('R53 ② 非证书类：只补原因，**不**追加证书说明', () => {
  const s = describeRunError({ error: 'NETWORK@request', detail: { input: '域名解析失败' } }, 502);
  assert.ok(s.startsWith('连不上站点'), s);
  assert.ok(s.includes('域名解析失败'), s);
  assert.ok(!/浏览器会自动补全/.test(s), '别把所有网络错都说成证书问题');
  assert.ok(!s.includes('@'), s);
});

test('R53 ③ 没有 detail.input 时：把标签翻成人话（状态码原样）', () => {
  assert.equal(describeRunError({ error: 'RULE_PARSE@parse' }, 502), '规则解析失败（解析页面这一步）');
  assert.equal(describeRunError(null, 502), '502');
});

test('R53 ④ 原因已经被标签包含时不去重（避免「超时：超时」）', () => {
  assert.equal(describeRunError({ error: '超时', detail: { input: '超时' } }, 502), '超时');
});
