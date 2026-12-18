/**
 * `C-1` 优先级锁定：**显式 `format` 永远优先**，feed 形态判据不得改写它。
 *
 * 判据落点在 `@yuedu/engine-rss`（`detectRssSource` 的 feed 形态分支）；本用例只锁
 * 导入层不变式 —— 无论引擎新增多少「像 RSS」的形态判据：
 *  ① 显式 `format:'legado'` ⇒ 仍是 legado（不会被 feed 后缀改写成 rss）；
 *  ② 显式 `format:'rss'` ⇒ 仍是 rss（不会被内容特征改写成 legado）；
 *  ③ 只有 `format:'auto'` 才走内容/形态识别。
 *
 * 为什么放在 facade：`parseImportText` 是「格式归属」的唯一权威实现（服务端与 Web 共用）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseImportText } from '../importer';

/** 无特征字段、只有 URL（`/feed` 是新判据认得、旧判据不认的形态） */
const FEED_ONLY = JSON.stringify({ sourceName: '纯形态订阅源', sourceUrl: 'https://a.test/feed' });
/** 书源形态（主键 bookSourceUrl），URL 也长得像 feed */
const BOOK_SRC = JSON.stringify({ bookSourceName: '书源', bookSourceUrl: 'https://a.test/feed' });

test('C-1 显式 format:legado 不被 feed 形态改写（仍按书源解析 ⇒ 报缺 bookSourceUrl）', () => {
  const r = parseImportText(FEED_ONLY, { format: 'legado' });
  assert.equal(r.format, 'legado');
  assert.equal(r.rows.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.reason, /bookSourceUrl/);
});

test('C-1 显式 format:rss 优先于内容特征（书源形态也按 rss 解析）', () => {
  const r = parseImportText(BOOK_SRC, { format: 'rss' });
  assert.equal(r.format, 'rss', '显式 rss 不得被 bookSourceUrl 特征改写');
  assert.equal(r.rows.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.reason, /RSS 订阅源/, '逐条错误说明「所选格式是 RSS」，证明 rss 没被改回去');
});

test('C-1 显式 format:rss 直接按 rss 收下纯形态源', () => {
  const r = parseImportText(FEED_ONLY, { format: 'rss' });
  assert.equal(r.format, 'rss');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]!.kind, 'rss');
  assert.equal(r.errors.length, 0);
});

test('C-1 auto：书源形态仍判 legado（feed 后缀不抢）', () => {
  const r = parseImportText(BOOK_SRC, { format: 'auto' });
  assert.equal(r.format, 'legado');
});
