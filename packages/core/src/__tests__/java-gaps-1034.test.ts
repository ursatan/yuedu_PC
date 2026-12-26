/**
 * `#1034` 源医生「能力缺口」汇总的回归锁。
 *
 * 锁的是**聚合口径**（不是判据本身，判据在 `#1033` 的 L131 测试里）：
 *  · 同一源多处调同一方法 ⇒ 源数只算 1，命中条数按「字段×方法」算；
 *  · 已实现的方法不进缺口（否则补完方法报表还挂着）；
 *  · `rule*` / 脚本 / 交互三分区要能分开 —— 「按钮没反应」不该混进「取不到数据」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { areaOfField, briefJavaGaps, summarizeJavaGaps } from '../diag/java-gaps';

const src = (id: string, raw: Record<string, unknown>) => ({ id, name: `源${id}`, raw });

test('#1034 areaOfField：取数 / 脚本 / 交互三分区', () => {
  assert.equal(areaOfField('ruleContent.content'), 'rule');
  assert.equal(areaOfField('ruleSearch.bookList'), 'rule');
  assert.equal(areaOfField('searchUrl'), 'rule');
  assert.equal(areaOfField('jsLib'), 'script');
  assert.equal(areaOfField('loginUrl'), 'script');
  assert.equal(areaOfField('ruleToc.preUpdateJs'), 'ui');
  assert.equal(areaOfField('loginUi'), 'ui');
  assert.equal(areaOfField('action'), 'ui');
});

test('#1034 同一源多处调同一方法：源数算 1，命中按字段×方法算', () => {
  const s = summarizeJavaGaps([
    src('a', {
      bookSourceUrl: 'https://a.test',
      ruleContent: { content: '@js: java.copyText(x); java.copyText(y)' },
      ruleToc: { preUpdateJs: 'java.copyText(z)' },
    }),
  ]);
  assert.equal(s.totalSources, 1);
  assert.equal(s.sourcesWithGaps, 1);
  assert.equal(s.findings, 2, '同字段同名去重后是 2 条（content + preUpdateJs）');
  const m = s.methods.find((x) => x.method === 'copyText')!;
  assert.equal(m.sources, 1);
  assert.deepEqual([...m.fields].sort(), ['ruleContent.content', 'ruleToc.preUpdateJs']);
  assert.equal(m.examples.length, 1);
  // `#1041`：面板要能逐条定位 ⇒ `refs` 给全（同一源的两个字段各一条），`examples` 仍按源去重
  assert.deepEqual([...m.refs].sort((x, y) => (x.field < y.field ? -1 : 1)), [
    { id: 'a', name: '源a', field: 'ruleContent.content' },
    { id: 'a', name: '源a', field: 'ruleToc.preUpdateJs' },
  ]);
});

test('#1034 跨源聚合 + 按源数排序 + 分区统计', () => {
  const s = summarizeJavaGaps([
    src('a', { bookSourceUrl: 'https://a.test', ruleContent: { content: '@js: java.openBook(1)' } }),
    src('b', { bookSourceUrl: 'https://b.test', ruleContent: { content: '@js: java.openBook(1)' } }),
    src('c', { bookSourceUrl: 'https://c.test', ruleToc: { preUpdateJs: 'java.copyText(1)' }, jsLib: 'java.zzzMissing()' }),
    src('d', { bookSourceUrl: 'https://d.test', ruleContent: { content: '.body' } }),
  ]);
  assert.equal(s.totalSources, 4);
  assert.equal(s.sourcesWithGaps, 3);
  assert.deepEqual(
    s.methods.map((m) => `${m.method}:${m.sources}`),
    ['openBook:2', 'copyText:1', 'zzzMissing:1'],
  );
  assert.equal(s.byArea.rule.sources, 2, 'openBook 在 rule 分区');
  assert.equal(s.byArea.ui.sources, 1, 'copyText 在 ui 分区');
  assert.equal(s.byArea.script.sources, 1, 'zzzMissing 在 script 分区');
  assert.equal(s.byArea.rule.findings + s.byArea.ui.findings + s.byArea.script.findings, s.findings);
});

test('#1034 已实现的方法不进缺口（含 worker 独有与规则桥）', () => {
  const s = summarizeJavaGaps([
    src('a', {
      bookSourceUrl: 'https://a.test',
      ruleContent: { content: '@js: java.ajax("x"); java.getElements(".a"); java.aesBase64DecodeToString(x, k)' },
    }),
  ]);
  assert.equal(s.findings, 0);
  assert.deepEqual(s.methods, []);
  assert.equal(s.sourcesWithGaps, 0);
});

test('#1034 空语料 / 无规则源不炸', () => {
  assert.deepEqual(summarizeJavaGaps([]), {
    totalSources: 0,
    sourcesWithGaps: 0,
    findings: 0,
    methods: [],
    byArea: { rule: { sources: 0, findings: 0 }, script: { sources: 0, findings: 0 }, ui: { sources: 0, findings: 0 } },
  });
  const s = summarizeJavaGaps([src('x', { bookSourceUrl: 'https://x.test' })]);
  assert.equal(s.totalSources, 1);
  assert.equal(s.findings, 0);
});

/**
 * `#1064` 单源摘要（写进体检记录用）：
 *  · 无缺口必须给 `undefined`（前端靠它判「这条要不要显示🧩」，0 条对象会变成常驻标签）；
 *  · `ruleFields` 只收取数路径 —— 体检报告要能一眼分开「真取不到数据」和「按钮没反应」。
 */
test('#1064 briefJavaGaps：单源摘要 + 只认取数路径', () => {
  assert.equal(briefJavaGaps({ bookSourceUrl: 'https://a.test' }), undefined);
  assert.equal(briefJavaGaps({ bookSourceUrl: 'https://a.test', ruleContent: { content: '.body' } }), undefined);

  const g = briefJavaGaps({
    bookSourceUrl: 'https://a.test',
    ruleContent: { content: '@js: java.showReadingBrowser(x); java.deviceID()' },
    jsLib: 'java.zzzMissing()',
  })!;
  assert.equal(g.findings, 3);
  assert.deepEqual(g.methods, ['showReadingBrowser', 'deviceID', 'zzzMissing']);
  assert.deepEqual(g.ruleFields, ['ruleContent.content'], '`jsLib` 是 script 分区，不算取数路径');

  const uiOnly = briefJavaGaps({ bookSourceUrl: 'https://b.test', loginUrl: 'java.reLoginView()' })!;
  assert.equal(uiOnly.findings, 1);
  assert.deepEqual(uiOnly.ruleFields, [], '登录路径的缺口不该被当成「取不到数据」');
});
