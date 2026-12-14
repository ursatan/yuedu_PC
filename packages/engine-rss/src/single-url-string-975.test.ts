/**
 * 用户 2026-12-06（订阅源「腾漫」）：库里 `singleUrl` 存的是字符串 `"true"`，
 * 旧判据 `raw.singleUrl === true` 恒假 ⇒ 单 URL 源被当普通 RSS 解析首页 ⇒ 0 条 + SELECTOR_MISS。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileRssSource } from './model/rss-source';

const base = { sourceName: '腾漫', sourceUrl: 'https://ac.qq.com/' };

test('singleUrl 字符串 "true" 必须被认成单 URL 源', () => {
  assert.equal(compileRssSource({ ...base, singleUrl: 'true' as never }).singleUrlOnly, true);
  assert.equal(compileRssSource({ ...base, singleUrl: '1' as never }).singleUrlOnly, true);
  assert.equal(compileRssSource({ ...base, singleUrl: 1 as never }).singleUrlOnly, true);
  assert.equal(compileRssSource({ ...base, singleUrl: true }).singleUrlOnly, true);
});

test('"false" / 0 / 缺失 都不算单 URL 源', () => {
  assert.equal(compileRssSource({ ...base, singleUrl: 'false' as never }).singleUrlOnly, false);
  assert.equal(compileRssSource({ ...base, singleUrl: 0 as never }).singleUrlOnly, false);
  assert.equal(compileRssSource({ ...base }).singleUrlOnly, false);
});
