/**
 * `C-1` **交叉一致性**：同一组 raw 在「facade 导入预览」与「engine-rss detect」两侧结论必须一致。
 *
 * ## 为什么要有这条（R22）
 * 判据曾经有两份：`engine-rss` 引擎的 `detectRssSource`（R21 认 feed 形态）与
 * facade `importer.ts` 的 `looksRss` 副本（只认特征字段）⇒ 同一个源在预览里被判 Legado、
 * 在引擎里被判 RSS。R22 把判据下沉到 `@yuedu/core` 的 `contract/source-format.ts` 后，
 * 这条用例就是**防再次漂移**的锁：任何一侧偷偷加回私有判据，表里就会出现分歧。
 *
 * ## 为什么 `detectRssSource` 从 `@yuedu/core` 取
 * `ARCH-04` 禁止 `facade → engine-*`（含测试文件），而任务要求「engine-rss 引擎的
 * `detectRssSource` 实现改为调 core 的同一份」⇒ `engine-rss` 引擎的
 * `model/rss-source.ts` 是**原样 re-export**。因此这里从 `@yuedu/core` 取到的
 * `detectRssSource` 就是引擎包导出的同一个函数对象（同一个实现），不存在第二份。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectRssSource, looksRssSource } from '@yuedu/core';
import { detectImportFormat, parseImportText } from '../importer';

interface Row {
  name: string;
  raw: unknown;
  /** 期望：是否 RSS（两侧都必须等于它） */
  rss: boolean;
}

/** 表驱动（15 条，任务书 §1.4 要求 ≥12） */
const ROWS: Row[] = [
  // —— ① feed 形态（旧副本不认、引擎认的那一类）——
  { name: '纯 form：只有 sourceName + /feed 的 sourceUrl', raw: { sourceName: 'x', sourceUrl: 'https://a.test/feed' }, rss: true },
  { name: '`.xml` 后缀', raw: { sourceName: 'x', sourceUrl: 'https://a.test/rss.xml' }, rss: true },
  { name: '`/rss` 路径段', raw: { sourceName: 'x', sourceUrl: 'https://a.test/rss' }, rss: true },
  { name: '`?from=feed` 不算形态（只看 pathname）', raw: { sourceName: 'x', sourceUrl: 'https://a.test/list?from=feed' }, rss: false },
  // —— ② 书源形态永远优先排除 ——
  { name: '书源形态（bookSourceUrl），URL 也像 feed', raw: { bookSourceName: '书源', bookSourceUrl: 'https://a.test/feed' }, rss: false },
  { name: '书源形态 + RSS 特征字段（书源优先）', raw: { bookSourceUrl: 'https://a.test/x', ruleArticles: 'ul@li' }, rss: false },
  // —— ③ 特征字段 ——
  { name: 'ruleArticles 特征字段（URL 不像 feed）', raw: { sourceUrl: 'https://a.test/x', ruleArticles: 'ul@li' }, rss: true },
  { name: "singleUrl: 'true'（库里存字符串，B-15）", raw: { sourceName: 'x', sourceUrl: 'https://a.test/', singleUrl: 'true' }, rss: true },
  { name: "singleUrl: 'false'（不是真值）", raw: { sourceName: 'x', sourceUrl: 'https://a.test/', singleUrl: 'false' }, rss: false },
  // —— ④ 排除面（都不是 RSS，但各自归属别的格式）——
  { name: '空 sourceUrl', raw: { sourceName: 'x', sourceUrl: '   ' }, rss: false },
  { name: '无 sourceUrl', raw: { sourceName: 'x' }, rss: false },
  { name: 'TVBox 单条站点', raw: { name: '站', type: 3, api: 'csp_Xyz' }, rss: false },
  { name: 'TVBox 多仓清单', raw: { urls: [{ url: 'https://a.test/a.json', name: '线路' }] }, rss: false },
  { name: 'MacCMS 站点', raw: { name: '站', apiUrl: 'https://a.test/api.php/provide/vod' }, rss: false },
  { name: '非对象（null）', raw: null, rss: false },
];

test('C-1 交叉一致性：facade 预览 / detectImportFormat / engine-rss detect / core 判据 四侧同结论', () => {
  assert.ok(ROWS.length >= 12, `交叉用例必须 ≥12 条，实际 ${ROWS.length}`);
  const bad: string[] = [];
  for (const row of ROWS) {
    const preview = parseImportText(row.raw, { format: 'auto' }).format === 'rss';
    const detected = detectImportFormat(row.raw) === 'rss';
    const engine = detectRssSource(row.raw);
    const core = looksRssSource(row.raw);
    const verdicts = { preview, detected, engine, core };
    if (Object.values(verdicts).some((v) => v !== row.rss)) {
      bad.push(`${row.name}：期望 ${row.rss}，实际 ${JSON.stringify(verdicts)}`);
    }
  }
  assert.deepEqual(bad, [], `预览与引擎的 RSS 归属结论不一致：\n${bad.join('\n')}`);
});

test("C-1 硬验收：纯 {sourceName, sourceUrl:'https://a/feed'} 自动识别为 rss 且 0 错误", () => {
  const r = parseImportText({ sourceName: 'x', sourceUrl: 'https://a/feed' }, { format: 'auto' });
  assert.equal(r.format, 'rss');
  assert.equal(r.errors.length, 0, `不得再有错误：${JSON.stringify(r.errors)}`);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]!.kind, 'rss');
  assert.equal(r.rows[0]!.name, 'x');
});

test('C-1 硬验收：显式 format:legado 仍按书源报缺 bookSourceUrl（优先级不变）', () => {
  const r = parseImportText({ sourceName: 'x', sourceUrl: 'https://a/feed' }, { format: 'legado' });
  assert.equal(r.format, 'legado');
  assert.equal(r.rows.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.reason, /bookSourceUrl/);
});
