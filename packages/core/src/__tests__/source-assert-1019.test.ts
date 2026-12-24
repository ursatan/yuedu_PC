/**
 * `#1019` 写源 TDD 的判定内核回归锁（`diag/source-assert.ts`）。
 *
 * 为什么重要：外部知识库 14 个版本都在修「工具假绿」——零样本 PASS、把站点封 IP 算成源写错、
 * 断言写太浅却报通过。四态与归因必须锁死在纯函数层，CLI / 工坊都只是显示。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyFail,
  coverageOf,
  evalExpect,
  exitCodeOf,
  getByPath,
  judge,
  parseExpect,
} from '../diag/source-assert';

test('#1019 parseExpect：四种运算符 + 真值断言', () => {
  assert.deepEqual(parseExpect('items.length>=20'), { raw: 'items.length>=20', path: 'items.length', op: '>=', want: '20' });
  assert.deepEqual(parseExpect('media.url~=m3u8').op, '~=');
  assert.equal(parseExpect('a!=b').op, '!=');
  assert.equal(parseExpect('detail.name=某书').want, '某书');
  // 没写运算符 ⇒ 真值断言
  assert.equal(parseExpect('html').op, '=');
  assert.equal(parseExpect('html').want, '');
});

test('#1019 getByPath：点号 + 数组下标；缺路径给 undefined', () => {
  const p = { items: [{ title: 'A' }, { title: 'B' }], media: { headers: { Referer: 'https://x.test/' } } };
  assert.equal(getByPath(p, 'items[1].title'), 'B');
  assert.equal(getByPath(p, 'media.headers.Referer'), 'https://x.test/');
  assert.equal(getByPath(p, 'items[9].title'), undefined);
  assert.equal(getByPath(null, 'items'), undefined);
});

test('#1019 evalExpect：数字比较 / 子串 / 正则 / 真值', () => {
  const p = { n: 3, s: 'https://x.test/a.m3u8', empty: '', zero: 0 };
  assert.equal(evalExpect(p, parseExpect('n>=2')).ok, true);
  assert.equal(evalExpect(p, parseExpect('n<=2')).ok, false);
  assert.equal(evalExpect(p, parseExpect('s~=m3u8')).ok, true);
  assert.equal(evalExpect(p, parseExpect('s~=/^https:\\/\\//')).ok, true);
  assert.equal(evalExpect(p, parseExpect('empty')).ok, false);
  assert.equal(evalExpect(p, parseExpect('zero')).ok, true, '数字 0 是「有值」');
});

test('#1019 judge：四态 —— 零样本 UNKNOWN、全过 PASS、部分 PARTIAL、全败 FAIL', () => {
  const p = { items: [{ title: 'A' }] };
  assert.equal(judge(p, []).state, 'UNKNOWN');
  assert.equal(judge(p, ['items.length>=1', 'items[0].title=A']).state, 'PASS');
  assert.equal(judge(p, ['items.length>=1', 'items[0].title=B']).state, 'PARTIAL');
  const fail = judge(p, ['items.length>=9']);
  assert.equal(fail.state, 'FAIL');
  assert.equal(fail.reason, 'rule');
});

test('#1019 judge：响应带 error ⇒ FAIL 且按文本归因（网络/反爬/引擎）', () => {
  assert.equal(judge({ error: 'timeout 30s（服务端未在预算内返回）' }, ['x']).reason, 'net');
  assert.equal(judge({ error: 'HTTP 403 Attention Required' }, ['x']).reason, 'anti-bot');
  assert.equal(judge({ error: 'UNSUPPORTED：webView 型源未实现' }, ['x']).reason, 'engine');
  assert.equal(judge({ error: 'ruleArticles 解析为 0 条' }, ['x']).reason, 'rule');
  assert.equal(judge({ error: '站点 502' }, []).state, 'FAIL', '有 error 时不因「没写断言」变成 UNKNOWN');
});

test('#1019 classifyFail：站点封 IP 不能算成「源写错」', () => {
  assert.equal(classifyFail('ECONNRESET / ETIMEDOUT'), 'net');
  assert.equal(classifyFail('cf challenge 人机验证'), 'anti-bot');
  assert.equal(classifyFail('能力不支持'), 'engine');
  assert.equal(classifyFail('列表 0 条'), 'rule');
});

test('#1022 classifyFail：引擎的中文网络错误文案也要归 net（否则巡检分布把网络问题算成源写错）', () => {
  assert.equal(classifyFail('请求超时（>12000ms）'), 'net');
  assert.equal(classifyFail('DNS 解析失败（域名可能已失效）'), 'net');
  // 不是网络措辞的仍然归 rule，别把规则错误吞掉
  assert.equal(classifyFail('Cannot read properties of null (reading \'1\')'), 'rule');
});

test('#1019 退出码：PASS 0 / PARTIAL 1 / UNKNOWN 2 / FAIL 3', () => {
  assert.equal(exitCodeOf('PASS'), 0);
  assert.equal(exitCodeOf('PARTIAL'), 1);
  assert.equal(exitCodeOf('UNKNOWN'), 2);
  assert.equal(exitCodeOf('FAIL'), 3);
});

test('#1019 coverageOf：空/0 不算覆盖率（零样本不能显得「有数据」）', () => {
  const c = coverageOf({ items: [], html: '', media: { url: 'https://x/a.m3u8' } });
  const get = (p: string): boolean => c.find((x) => x.path === p)!.present;
  assert.equal(get('items.length'), false);
  assert.equal(get('items[0].title'), false);
  assert.equal(get('html'), false);
  assert.equal(get('media.url'), true);
});
