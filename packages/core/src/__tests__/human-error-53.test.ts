/**
 * R53（B10 剩余）**错误码 → 人话**的回归锁（唯一实现在 `contract/human-error.ts`）。
 *
 * 用户 2026-12-21：断网截图里不该再出现 `@request` / `bad port` 这类内部串。
 * 这里逐条钉住：12 个 `EngineErrorCode`、7 个阶段、5 个 `errorEnvelope` 码、
 * `HTTP_<状态>`、4 类传输层原文，以及「翻不了必须原样返回」。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { humanizeErrorText, humanizeThrown } from '../contract/human-error';

const CODES = [
  'SOURCE_INVALID',
  'RULE_PARSE',
  'NETWORK',
  'SELECTOR_MISS',
  'JS_ERROR',
  'JS_TIMEOUT',
  'DECODE',
  'ANTI_BOT',
  'UNSUPPORTED_ACTION',
  'SOURCE_NOT_FOUND',
  'SOURCE_DISABLED',
  'CANCELLED',
] as const;

test('12 个 EngineErrorCode 全部有中文说法，且文案里不再出现 @阶段', () => {
  for (const c of CODES) {
    const s = humanizeErrorText(`${c}@parse`);
    assert.ok(!s.includes('@'), `${c} 的文案里不该再有 @：${s}`);
    assert.notEqual(s, `${c}@parse`, `${c} 必须有中文说法`);
    assert.ok(/[\u4e00-\u9fa5]/.test(s), `${c} 的文案必须是中文：${s}`);
  }
  assert.equal(humanizeErrorText('NETWORK@request'), '连不上站点（请求站点这一步）');
  assert.equal(humanizeErrorText('RULE_PARSE@parse'), '规则解析失败（解析页面这一步）');
  assert.equal(humanizeErrorText('CANCELLED@request'), '已取消（请求站点这一步）');
});

test('NETWORK 按原因补「下一步」；非 NETWORK 不补', () => {
  const cert = humanizeErrorText('NETWORK@request: UNABLE_TO_VERIFY_LEAF_SIGNATURE');
  assert.match(cert, /证书链不完整/, `证书类要给出可行动解释：${cert}`);
  assert.doesNotMatch(cert, /忽略证书/, '不许引导用户关掉证书校验');

  const dns = humanizeErrorText('NETWORK@request: getaddrinfo ENOTFOUND x.test');
  assert.match(dns, /域名|DNS/, `DNS 类要说清：${dns}`);

  const refused = humanizeErrorText('NETWORK@request: connect ECONNREFUSED 1.2.3.4:443');
  assert.match(refused, /出口 IP/, `拒连类要说清：${refused}`);

  const parse = humanizeErrorText('RULE_PARSE@parse: 章节列表');
  assert.match(parse, /规则解析失败（解析页面这一步）：章节列表/);
  assert.doesNotMatch(parse, /证书|域名|超时/, '非 NETWORK 不追加网络解释');
});

test('errorEnvelope 的 5 个码也是人话（服务端 SRV-05）', () => {
  assert.equal(humanizeErrorText('BAD_JSON'), '请求内容格式不对（不是合法 JSON）');
  assert.equal(humanizeErrorText('PAYLOAD_TOO_LARGE'), '请求内容太大');
  assert.equal(humanizeErrorText('BAD_REQUEST'), '请求不被接受');
  assert.equal(humanizeErrorText('INTERNAL_ERROR'), '服务端内部错误');
  assert.equal(humanizeErrorText('NOT_FOUND'), '接口不存在');
});

test('HTTP 状态码说清「谁拒的、能不能重试」', () => {
  assert.match(humanizeErrorText('HTTP_403'), /403.*登录|防盗链/);
  assert.match(humanizeErrorText('HTTP 403'), /403/, '两种写法都要认');
  assert.match(humanizeErrorText('HTTP_404'), /页面不存在/);
  assert.match(humanizeErrorText('HTTP_429'), /太频繁/);
  assert.match(humanizeErrorText('HTTP_502'), /服务端出错/);
});

test('传输层原文翻成人话（断网截图的两种元凶）', () => {
  assert.match(humanizeErrorText('bad port'), /端口不合法/);
  assert.match(humanizeErrorText('Failed to fetch'), /连不上站点|网络中断/);
  assert.match(humanizeErrorText('fetch failed'), /连不上站点|网络中断/);
  assert.match(humanizeErrorText('connect ECONNRESET 1.2.3.4:443'), /连不上站点.*出口 IP/);
  // 原因位上的 `bad port` 同样要被翻掉（否则界面上还是它）
  const tagged = humanizeErrorText('NETWORK@request：bad port');
  assert.match(tagged, /端口不合法/, tagged);
  assert.ok(!/bad port/i.test(tagged), `不许露 bad port：${tagged}`);
});

test('翻不了的保持原样；空串保持空；重复调用不会套娃', () => {
  assert.equal(humanizeErrorText('超时'), '超时');
  assert.equal(humanizeErrorText('站点维护中，请稍后再试'), '站点维护中，请稍后再试');
  assert.equal(humanizeErrorText(''), '');
  for (const c of [...CODES, 'HTTP_403', 'bad port']) {
    const once = humanizeErrorText(`${c}@request`);
    assert.equal(humanizeErrorText(once), once, `${c} 的翻译必须幂等`);
  }
});

test('humanizeThrown：异常/字符串/空值都有一句人话', () => {
  assert.equal(humanizeThrown(new Error('NETWORK@request')), '连不上站点（请求站点这一步）');
  assert.equal(humanizeThrown('HTTP_404'), '站点说页面不存在（404：链接可能已失效）');
  assert.equal(humanizeThrown(null), '未知错误');
  assert.equal(humanizeThrown(undefined, '解析失败'), '解析失败');
});
