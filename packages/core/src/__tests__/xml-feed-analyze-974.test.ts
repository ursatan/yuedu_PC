/**
 * 用户 2026-12-06（订阅源「Jable🔞」）：
 *  · 卡片名残留 `<![CDATA[ … ]]>`；
 *  · `link@text` 恒空 ⇒ 正文「文章缺少 link」。
 * 根因：XML feed 被 HTML 解析器处理 —— `<link>` 在 HTML 里是空元素，标签内文本被丢掉。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnalyzeRule } from '../selector/analyze';

const FEED = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel><title>t</title>
<item>
  <title><![CDATA[
    FNS-281 超人見知り
  ]]></title>
  <link>https://hfd12ac.test/videos/fns-281/</link>
  <description><![CDATA[<a href="x">d</a>]]></description>
</item>
</channel></rss>`;

test('XML feed：link@text 必须拿到 url（HTML 解析器会把 link 当空元素）', async () => {
  const r = new AnalyzeRule({ variables: new Map() } as never).setContent(FEED, 'https://hfd12ac.test/rss/');
  const items = await r.getElements('item');
  assert.equal(items.length, 1);
  r.setContent(items[0], 'https://hfd12ac.test/rss/');
  const link = await r.getString('link@text', true);
  assert.equal(link.trim(), 'https://hfd12ac.test/videos/fns-281/');
});

test('XML feed：title@text 不带 CDATA 标记（且首尾已 trim）', async () => {
  const r = new AnalyzeRule({ variables: new Map() } as never).setContent(FEED, 'https://hfd12ac.test/rss/');
  const items = await r.getElements('item');
  r.setContent(items[0], 'https://hfd12ac.test/rss/');
  const title = await r.getString('title@text');
  assert.ok(!title.includes('CDATA'), `不应含 CDATA，实际=${title}`);
  assert.equal(title.trim(), 'FNS-281 超人見知り');
});
