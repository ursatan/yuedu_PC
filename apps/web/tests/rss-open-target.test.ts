/**
 * `#1008` RSS 卡片开页判据（`rssNeedsRawPage`）的回归锁。
 *
 * 缺陷形态（用户实测「国产黑料（优）/ 柚子短剧 / 24凹凸吧」）：源有 `ruleContent`，
 * 但发现页点卡片一律 `openWeb` 加载原网页 ⇒ 正文规则完全不执行。
 * 判据必须与上游 `resolveRssReadLoadTarget`（ReadRssViewModel.kt:46-59）同序：
 *   内嵌 description ⇒ 引擎；无正文规则 / singleUrl ⇒ 原网页；其余 ⇒ 引擎跑 ruleContent。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { rssNeedsRawPage } from '../src/utils/rss-open-mode';

test('rssNeedsRawPage · 有 ruleContent 的源必须走引擎（不加载原网页）', () => {
  const item = { payload: { link: 'https://site/vodplay/1-1-1/', description: null, content: null } };
  assert.equal(rssNeedsRawPage(item, { webViewOnly: false, hasContentRule: true }), false);
  // 缺省（老 bundle 没这个字段）也按「有规则」处理
  assert.equal(rssNeedsRawPage(item, { webViewOnly: false }), false);
});

test('rssNeedsRawPage · 无正文规则 / singleUrl ⇒ 加载原网页', () => {
  const item = { payload: { link: 'https://site/p/1', description: null, content: null } };
  assert.equal(rssNeedsRawPage(item, { webViewOnly: false, hasContentRule: false }), true);
  assert.equal(rssNeedsRawPage(item, { webViewOnly: true, hasContentRule: true }), true);
  // 源没查到（聚合列表未加载）⇒ 保持原网页（与 12-06 行为一致，不误报错）
  assert.equal(rssNeedsRawPage(item, undefined), true);
});

test('rssNeedsRawPage · 文章内嵌 description/content 优先当正文（上游 CachedContent 分支）', () => {
  assert.equal(
    rssNeedsRawPage({ payload: { description: '<p>正文</p>' } }, { webViewOnly: false, hasContentRule: false }),
    false,
  );
  assert.equal(
    rssNeedsRawPage({ payload: { content: '内嵌正文' } }, { webViewOnly: true, hasContentRule: false }),
    false,
  );
  // 纯空白不算内嵌正文
  assert.equal(
    rssNeedsRawPage({ payload: { description: '   ' } }, { webViewOnly: false, hasContentRule: false }),
    true,
  );
});
