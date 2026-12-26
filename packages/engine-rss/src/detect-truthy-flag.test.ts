/**
 * `B-15` **detect 的真值判定统一**：`singleUrl` 走引擎侧已有的 `isTruthyFlag`。
 *
 * 现状（改前）：`detectRssSource` 判 `singleUrl === true`，而 `compileRssSource` 的
 * `singleUrlOnly` 用 `isTruthyFlag`（`true / 'true' / 1 / '1'`）⇒ 同一份库数据（Legado
 * 导出常有字符串 `"true"`）在 detect 与 compile **两处结论相反**：源能被编译成单 URL 源，
 * 却在自动识别里被判「不是 RSS」。
 *
 * 本轮只改 detect 路径（`hasRssFeatureFields`），compile 侧不动；`isTruthyFlag` 仍是
 * `model/rss-source.ts` 里的**那一份**实现（不新建第二份）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectRssSource, compileRssSource, type RssSourceRaw } from './index';
import { isTruthyFlag } from './model/rss-source';

/** 只带 `singleUrl`（无其它特征字段、URL 也不是 feed 形态 ⇒ 判据只能来自 singleUrl） */
const onlySingleUrl = (v: unknown): unknown => ({ sourceUrl: 'https://a.test/read', singleUrl: v });

const CASES: Array<{ v: unknown; truthy: boolean }> = [
  { v: 'true', truthy: true },
  { v: '1', truthy: true },
  { v: true, truthy: true },
  { v: 1, truthy: true },
  { v: 'false', truthy: false },
  { v: '0', truthy: false },
  { v: '', truthy: false },
  { v: 0, truthy: false },
];

test('B-15 detect：字符串/数字真值（"true"/"1"/"false"/"0"/""/1/0）与 isTruthyFlag 一致', () => {
  for (const c of CASES) {
    assert.equal(isTruthyFlag(c.v), c.truthy, `isTruthyFlag(${JSON.stringify(c.v)})`);
    assert.equal(detectRssSource(onlySingleUrl(c.v)), c.truthy, `detect singleUrl=${JSON.stringify(c.v)}`);
  }
});

test('B-15 detect 与 compile 对同一份数据不再相反（singleUrl:"true"）', () => {
  const raw = onlySingleUrl('true') as RssSourceRaw;
  assert.equal(detectRssSource(raw), true, 'detect 认字符串 "true"');
  assert.equal(compileRssSource(raw).singleUrlOnly, true, 'compile 本来就认 —— 两处必须一致');
});

test('B-15 不改 compile 侧口径（singleUrl 字段本身仍是严格 true，singleUrlOnly 才放宽）', () => {
  const r = compileRssSource(onlySingleUrl('true') as RssSourceRaw);
  assert.equal(r.singleUrl, false, 'compile 的 `singleUrl` 字段保持改前语义（`=== true`）');
  assert.equal(r.singleUrlOnly, true);
});
