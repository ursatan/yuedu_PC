/**
 * `#1024` 响应体指纹的回归锁。
 *
 * 为什么锁：这行字符串会直接出现在用户看到的 `SELECTOR_MISS` 里，用来分流
 * 「改版 / 抓错页 / 挑战页 / 另一套前端」。口径一旦漂移（比如把正文打进首 40 字），
 * 要么泄露内容、要么又变回「只有一句 0 条」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bodyFingerprint } from './body-fingerprint';

test('#1024 指纹：总字数 + 首 40 字 + script 数（压掉空白，不泄露正文）', () => {
  const body = '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"></head><body>正文标题在这里</body></html>';
  const f = bodyFingerprint(body);
  assert.match(f, /^响应体 \d+ 字｜首 40 字="/);
  assert.ok(!f.includes('正文标题'), '首 40 字只覆盖到 head，不能把正文带出来');
  assert.match(f, /script×0/);
});

test('#1024 指纹：蓝揍云旧版分组页（var pgs / filemoreajax）两个标记都要出现', () => {
  const html = '<html><script>var pgs; var a="1"; pgs="&pgs=1";</script><script src="filemoreajax.js"></script></html>';
  const f = bodyFingerprint(html);
  assert.match(f, /var pgs✓/);
  assert.match(f, /filemoreajax✓/);
  assert.match(f, /script×2/);
});

test('#1024 指纹：JS 挑战页要能认出来（这是「站点不让进门」而不是「源写错」）', () => {
  assert.match(bodyFingerprint('<html><script>var arg1=\'98F0\';</script></html>'), /JS挑战✓/);
  assert.match(bodyFingerprint('<html><title>Attention Required! | Cloudflare</title></html>'), /JS挑战✓/);
  assert.match(bodyFingerprint('<div>请完成安全验证</div>'), /人机验证✓/);
});

test('#1024 指纹：空响应也要给得出结论（不能崩、不能空串）', () => {
  const f = bodyFingerprint('');
  assert.match(f, /^响应体 0 字｜首 0 字=""/);
  assert.match(f, /script×0/);
});
