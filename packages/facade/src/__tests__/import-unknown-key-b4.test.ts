/**
 * `B-4` 未知顶层规则键：**导入成功 + 一条 warning**（只提示，不阻断）。
 *
 * 本用例走的是真实导入入口 `parseImportText`（服务端 `/api/sources/import*` 与 Web 共用），
 * 锁住「提示与导入解耦」：带 `updateJs` 的源照样入库 1 行、0 条 errors；
 * 同一份 raw 过 `lintSource` 只有 1 条 L100 warning。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintSource } from '@yuedu/core';
import { parseImportText } from '../importer';

/** 带一个未知顶层键（`updateJs`）的 Legado 书源 */
const WITH_UPDATE_JS = {
  bookSourceName: '带 updateJs 的源',
  bookSourceUrl: 'https://a.test',
  searchUrl: 'https://a.test/search?q={{key}}',
  ruleSearch: { bookList: '.item', name: '.name@text', bookUrl: '.name@href' },
  updateJs: 'js',
};

/** 规范源（键都在 schema 白名单里） */
const CANONICAL = {
  bookSourceName: '规范源',
  bookSourceUrl: 'https://a.test',
  searchUrl: 'https://a.test/search?q={{key}}',
  ruleSearch: { bookList: '.item', name: '.name@text', bookUrl: '.name@href' },
};

const l100 = (raw: Record<string, unknown>): ReturnType<typeof lintSource> =>
  lintSource(raw, 'legado').filter((f) => f.ruleId === 'L100');

test('B-4 带 updateJs：导入成功（1 行 / 0 errors），lint 给 1 条 warning', () => {
  const r = parseImportText(JSON.stringify(WITH_UPDATE_JS), { format: 'auto' });
  assert.equal(r.format, 'legado');
  assert.equal(r.errors.length, 0, `不得阻断导入：${JSON.stringify(r.errors)}`);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]!.kind, 'legado');

  const warns = l100(WITH_UPDATE_JS);
  assert.equal(warns.length, 1);
  assert.equal(warns[0]!.severity, 'warn');
  assert.match(warns[0]!.message, /updateJs/);
});

test('B-4 规范源：导入成功且 0 条 warning', () => {
  const r = parseImportText(JSON.stringify(CANONICAL), { format: 'auto' });
  assert.equal(r.errors.length, 0);
  assert.equal(r.rows.length, 1);
  assert.equal(l100(CANONICAL).length, 0);
});
