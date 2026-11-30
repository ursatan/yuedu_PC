/**
 * 导入抓取策略用例（`#891`）。
 *
 * 真实报障：`http://tvbox.xn--4kq62z5rby2qupq9ub.top/` 在 TV/安卓端能导入，我们报「无法识别外壳」。
 * 实测是**站点按 UA 分发**：okhttp 拿配置、浏览器拿导航页。这里锁住判定逻辑。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeFetchError, explainNonConfig, extractConfigUrls, importUa, looksLikeHtml, TVBOX_UA } from './import-fetch';

test('looksLikeHtml：三种开头都算网页，JSON 不算', () => {
  assert.equal(looksLikeHtml('<!doctype html><html>'), true);
  assert.equal(looksLikeHtml('\n  <html lang="zh">'), true);
  assert.equal(looksLikeHtml('<head><meta>'), true);
  assert.equal(looksLikeHtml('{"spider":"http://x/a.jar"}'), false);
  assert.equal(looksLikeHtml('sites = []'), false);
});

test('importUa：默认用 TVBox 的 okhttp UA，可被环境变量覆盖', () => {
  assert.equal(importUa({}), TVBOX_UA);
  assert.equal(importUa({ YUEDU_IMPORT_UA: '  MyBox/1.0 ' }), 'MyBox/1.0');
});

test('★ 从导航页抽配置地址：JS 数组形态（真实样本）', () => {
  const html = `<script>
    const groups = [{ title: '唐门安卓接口', urls: [
      'https://9280.kstore.vip/aiwex.json',
      'http://ai.xn--4kq62z5rby2qupq9ub.top',
      'https://9280.kstore.space/aiwex.json'
    ]}];
  </script>`;
  const got = extractConfigUrls(html);
  assert.ok(got.includes('https://9280.kstore.vip/aiwex.json'));
  assert.ok(got.includes('http://ai.xn--4kq62z5rby2qupq9ub.top'), '不带 .json 但像配置的也要收');
  assert.ok(got.length >= 3);
});

test('extractConfigUrls：过滤掉 Telegram / 无关链接', () => {
  const html = `<a href="https://t.me/aitangmen">TG</a>
    <a href="https://example.com/about">关于</a>
    <a href="http://x.top/tvbox/api.json">配置</a>`;
  const got = extractConfigUrls(html);
  assert.deepEqual(got, ['http://x.top/tvbox/api.json']);
});

test('extractConfigUrls：去重 + 限制条数', () => {
  const html = Array.from({ length: 20 }, (_, i) => `"https://h.test/a${i}.json"`).join('\n')
    + '\n"https://h.test/a0.json"';
  const got = extractConfigUrls(html, 5);
  assert.equal(got.length, 5);
  assert.equal(new Set(got).size, 5);
});

test('explainNonConfig：HTML 给标题，JSON 返回 undefined', () => {
  assert.match(explainNonConfig('<html><title>唐三接口导航</title></html>') ?? '', /唐三接口导航/);
  assert.equal(explainNonConfig('{"sites":[]}'), undefined);
  assert.match(explainNonConfig('') ?? '', /为空/);
});

test('describeFetchError：403 提示 UA 可覆盖，404 说失效', () => {
  assert.match(describeFetchError(403), /UA/);
  assert.match(describeFetchError(404), /失效/);
  assert.match(describeFetchError(502), /站点故障/);
});
