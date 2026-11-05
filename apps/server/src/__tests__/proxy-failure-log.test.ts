/**
 * `#780` ③ 回归锁：封面失败**采样**日志。
 *
 * 锁三件事：
 *  1. 每 host 每 60s 最多 5 条（洪峰不刷屏，也不丢「这一批失败是什么状态」）；
 *  2. 字段固定、status 缺失记 `-`、timeout/cover 用 0/1；
 *  3. 超时判据覆盖 `BODY_DEADLINE` / undici `*TIMEOUT` / 中文「超时」，普通错误不算。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCoverFailureSampler, formatCoverFailure, hostOf, isTimeoutLikeError } from '../proxy-failure-log';

test('hostOf：域名/IP/端口保留，非法 URL 给空串', () => {
  assert.equal(hostOf('https://s3.go2778.com/static/tobeimg/x'), 's3.go2778.com');
  assert.equal(hostOf('http://104.17.0.1/static/a.jpg'), '104.17.0.1');
  assert.equal(hostOf('not a url'), '');
});

test('formatCoverFailure：字段顺序固定，status 缺失记 -', () => {
  const line = formatCoverFailure({
    host: 's3.go2778.com',
    timedOut: true,
    ms: 20003,
    url: 'https://s3.go2778.com/static/tobeimg/aaa/rs:fill:300:400:0/g:sm/bbb',
  });
  assert.match(line, /^\[proxy-fail\] host=s3\.go2778\.com status=- timeout=1 cover=1 ms=20003 u=/);
  const withStatus = formatCoverFailure({ host: 'x.test', status: 429, timedOut: false, ms: 8, url: 'https://x.test/a' });
  assert.match(withStatus, /status=429 timeout=0 cover=1 ms=8 u=/);
});

test('sampler：每 host 每 60s 最多 5 条；窗口外恢复；不同 host 独立', () => {
  let now = 0;
  const s = createCoverFailureSampler({ now: () => now });
  const mk = (host: string) => ({ host, status: 429, timedOut: false, ms: 10, url: `https://${host}/a` });
  const lines = Array.from({ length: 7 }, () => s.note(mk('s3.go2778.com')));
  assert.equal(lines.filter(Boolean).length, 5);
  assert.equal(lines[5], null);
  assert.equal(lines[6], null);
  // 另一个 host 不受影响
  assert.ok(s.note(mk('storage-b.picacomic.com')));
  // 60s 后窗口清空
  now = 60_001;
  assert.ok(s.note(mk('s3.go2778.com')));
});

test('isTimeoutLikeError：覆盖 core/undici/中文，普通错误不算', () => {
  assert.equal(isTimeoutLikeError({ code: 'BODY_DEADLINE' }), true);
  assert.equal(isTimeoutLikeError({ code: 'UND_ERR_HEADERS_TIMEOUT' }), true);
  assert.equal(isTimeoutLikeError(new Error('请求超时（>20000ms）')), true);
  assert.equal(isTimeoutLikeError(new Error('ECONNRESET')), false);
  assert.equal(isTimeoutLikeError(new Error('HTTP 429')), false);
});
