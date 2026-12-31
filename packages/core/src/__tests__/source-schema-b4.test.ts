/**
 * `B-4` 未知顶层规则键：**一条** warning（≤5 个 + 「等 N 个」），只提示、不阻断。
 *
 * 为什么合并成一条（改前是「一键一条」）：源包从别处抄来的杂项键常一次十几个，
 * 逐键一条会把体检面板刷满，用户看不到真正要修的那几条。
 *
 * 锁三条：
 *  ① 带 `updateJs` 的源 ⇒ 恰好 **1 条** L100 warning，且键名出现在文案里；
 *  ② 规范源 ⇒ **0 条** L100；
 *  ③ 未知键 > 5 个 ⇒ 只列前 5 个 + 「等 N 个」；
 *  ④ 已知键表仍是 `source-schema.ts` 的 `TOP_KEYS`（不手写第二份）——`eventListener` 等不误报。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintSource } from '../diag/rule-lint';
import { validateSourceShape } from '../diag/source-schema';

/** 规范 Legado 书源（键全部在 TOP_KEYS 里） */
const CANONICAL = {
  bookSourceName: '规范源',
  bookSourceUrl: 'https://a.test',
  bookSourceGroup: '分组',
  bookSourceType: 0,
  enabled: true,
  enabledExplore: true,
  header: '{}',
  searchUrl: 'https://a.test/search?q={{key}}',
  ruleSearch: { bookList: '.item', name: '.name@text', bookUrl: '.name@href' },
  ruleBookInfo: { name: '.name@text', tocUrl: '.toc@href' },
  ruleToc: { chapterList: '.ch', chapterName: '.ch@text', chapterUrl: '.ch@href' },
  ruleContent: { content: '.content@html' },
} satisfies Record<string, unknown>;

const l100 = (raw: Record<string, unknown>): ReturnType<typeof validateSourceShape> =>
  lintSource(raw, 'legado').filter((f) => f.ruleId === 'L100');

test('B-4 带 updateJs ⇒ 导入 lint 恰好 1 条 warning（键名可见）', () => {
  const hit = l100({ ...CANONICAL, updateJs: 'js' });
  assert.equal(hit.length, 1, `应恰好 1 条 L100，实得 ${hit.length} 条`);
  assert.equal(hit[0]!.severity, 'warn', '未知键只提示，不阻断');
  assert.match(hit[0]!.message, /updateJs/);
});

test('B-4 规范源 ⇒ 0 条 L100', () => {
  assert.equal(l100(CANONICAL).length, 0);
});

test('B-4 未知键 > 5 个 ⇒ 只列前 5 个 + 「等 N 个」（仍是一条）', () => {
  const raw = { ...CANONICAL, k1: 1, k2: 2, k3: 3, k4: 4, k5: 5, k6: 6, k7: 7 };
  const hit = l100(raw);
  assert.equal(hit.length, 1);
  assert.match(hit[0]!.message, /k1、k2、k3、k4、k5/);
  assert.match(hit[0]!.message, /等 7 个/);
  assert.equal(/k6/.test(hit[0]!.message), false, '第 6 个起折叠成「等 N 个」');
});

test('B-4 已知键表以 schema 为唯一来源（eventListener / customButton 不误报）', () => {
  assert.equal(l100({ ...CANONICAL, eventListener: true, customButton: '[]' }).length, 0);
});

test('B-4 不改变已有其它 lint 结论（L101/L102 仍各自成条）', () => {
  const ids = validateSourceShape({ ...CANONICAL, updateJs: 'js', ruleToc: { chapterList: '.ch', tocUrl: '/toc' } }, 'legado').map((f) => f.ruleId);
  assert.ok(ids.includes('L101'), '放错规则组仍是 error');
  assert.equal(ids.filter((x) => x === 'L100').length, 1);
});
