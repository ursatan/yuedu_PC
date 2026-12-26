/**
 * `C-1` **标准 RSS 源自动识别**（feed 形态判据）的回归锁。
 *
 * 现状（改前）：只填 `sourceName + sourceUrl` 的订阅源没有任何 RssSource 特征字段
 * ⇒ `detectRssSource` 恒 false ⇒ 不写 `format:'rss'` 永远装不上。
 *
 * 本轮只加**形态判据**（URL 后缀 + 可选一次 `content-type` 探测），
 * 并锁住三条不变式：
 *  ① 特征字段判据与改前逐字一致（表里 `特征字段` 三行）；
 *  ② 显式书源形态（`bookSourceUrl`）永远不被 feed 判据改写；
 *  ③ 探测失败（异常/超时）按「不是 RSS」处理，**不抛错**。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectRssSource, detectRssSourceWithProbe, looksFeedUrl, isFeedContentType } from './index';

interface Row {
  name: string;
  raw: unknown;
  contentType?: string | null;
  want: boolean;
}

/** 表驱动：8 条主干用例（§1 要求 ≥8） */
const ROWS: Row[] = [
  { name: '① `*.xml` 后缀 ⇒ RSS', raw: { sourceUrl: 'https://a.test/feed.xml' }, want: true },
  { name: '② `/feed` 路径 ⇒ RSS', raw: { sourceUrl: 'https://a.test/feed' }, want: true },
  { name: '③ `/rss` 路径 ⇒ RSS', raw: { sourceUrl: 'https://a.test/rss' }, want: true },
  {
    name: '④ content-type: application/rss+xml（URL 无 feed 形态）⇒ RSS',
    raw: { sourceUrl: 'https://a.test/' },
    contentType: 'application/rss+xml; charset=utf-8',
    want: true,
  },
  { name: '⑤ HTML 站点不误判（无后缀、无探测）', raw: { sourceUrl: 'https://a.test/' }, want: false },
  { name: '⑥ 空 URL ⇒ 不是 RSS', raw: { sourceUrl: '   ' }, want: false },
  {
    name: '⑦ `.xml` 但正文是 HTML（探测 text/html）⇒ 不是 RSS',
    raw: { sourceUrl: 'https://a.test/feed.xml' },
    contentType: 'text/html; charset=utf-8',
    want: false,
  },
  {
    name: '⑧ 显式书源形态（bookSourceUrl）不被 feed 判据改写',
    raw: { bookSourceUrl: 'https://a.test/feed', ruleArticles: 'ul@li' },
    want: false,
  },
  // —— 补充边界（不是要求，但能锁住误判面） ——
  { name: '⑨ query 里的 `from=feed` 不算 feed（只看 pathname）', raw: { sourceUrl: 'https://a.test/list?from=feed' }, want: false },
  { name: '⑩ `text/xml` 不认（sitemap/RPC 也是它）', raw: { sourceUrl: 'https://a.test/' }, contentType: 'text/xml', want: false },
  { name: '⑪ 特征字段判据与改前一致（ruleArticles）', raw: { sourceUrl: 'https://a.test/x', ruleArticles: '' }, want: true },
];

test('C-1 feed 形态判据（表驱动）', () => {
  for (const row of ROWS) {
    assert.equal(
      detectRssSource(row.raw, row.contentType === undefined ? {} : { contentType: row.contentType }),
      row.want,
      `${row.name}：期望 ${row.want}`,
    );
  }
});

test('C-1 looksFeedUrl / isFeedContentType 是纯判据（复用而非手写第二份）', () => {
  assert.equal(looksFeedUrl('https://a.test/index.rss'), true);
  assert.equal(looksFeedUrl('https://a.test/blog/feed/'), true);
  assert.equal(looksFeedUrl('https://a.test/rss2'), false, '`/rss2` 不是 `/rss` 路径段');
  assert.equal(looksFeedUrl('not-a-url'), false, '不可解析 ⇒ false，不抛错');
  assert.equal(isFeedContentType('application/atom+xml'), true);
  assert.equal(isFeedContentType('application/json'), false);
  assert.equal(isFeedContentType(undefined), false);
});

test('C-1 探测超时/抛错 ⇒ 不是 RSS，且不向上抛', async () => {
  const timeout = async (): Promise<string | null> => {
    throw new Error('UND_ERR_HEADERS_TIMEOUT');
  };
  await assert.doesNotReject(() => detectRssSourceWithProbe({ sourceUrl: 'https://a.test/feed' }, timeout));
  assert.equal(await detectRssSourceWithProbe({ sourceUrl: 'https://a.test/feed' }, timeout), false);
});

test('C-1 探测只在需要时发生一次（特征字段命中不发请求）', async () => {
  let calls = 0;
  const probe = async (): Promise<string | null> => {
    calls += 1;
    return 'application/rss+xml';
  };
  assert.equal(await detectRssSourceWithProbe({ sourceUrl: 'https://a.test/x', ruleArticles: 'ul@li' }, probe), true);
  assert.equal(calls, 0, '特征字段命中时不应探测');
  assert.equal(await detectRssSourceWithProbe({ sourceUrl: 'https://a.test/' }, probe), true, '无形态但探测说是 feed');
  assert.equal(calls, 1, '恰好一次探测');
});

test('C-1 探测拿不到 content-type（null）⇒ 退回 URL 后缀判据', async () => {
  const noHeader = async (): Promise<string | null> => null;
  assert.equal(await detectRssSourceWithProbe({ sourceUrl: 'https://a.test/feed.xml' }, noHeader), true);
  assert.equal(await detectRssSourceWithProbe({ sourceUrl: 'https://a.test/' }, noHeader), false);
});
