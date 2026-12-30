/**
 * `#1018` 写源工具链 P0-1/P0-2 的回归锁：
 *  · `diag/source-schema.ts` 的**字段归属**校验（L100–L103）；
 *  · `diag/rule-lint.ts` 新增的 **RSS 规则**（L120–L126）与引擎契约（L130）。
 *
 * 为什么要有：这两块判据来自外部知识库的反编译证据（「放错组会被静默丢弃」）与
 * 本仓真实事故（`type=2` 输出 HTML、裸直链丢 Referer、`URL,{headers}` 依赖引擎能力）。
 * 判据一旦回退，症状是「源写着、看不出错、就是不生效」，只能靠这些用例兜住。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintSource } from '../diag/rule-lint';
import { validateSourceShape } from '../diag/source-schema';

const ids = (raw: Record<string, unknown>, kind: 'legado' | 'rss' | 'vod' = 'rss'): string[] =>
  lintSource(raw, kind).map((f) => f.ruleId);

test('#1018 L101：`tocUrl` 写进 `ruleToc` ⇒ error（该键属于 ruleBookInfo）', () => {
  const f = validateSourceShape({ bookSourceName: 'x', bookSourceUrl: 'https://x.test', ruleToc: { chapterList: '.a', tocUrl: '/toc' } }, 'legado');
  const hit = f.filter((x) => x.ruleId === 'L101');
  assert.equal(hit.length, 1);
  assert.equal(hit[0]!.severity, 'error');
  assert.match(hit[0]!.message, /ruleBookInfo/);
  // 写对组不报
  assert.equal(validateSourceShape({ ruleBookInfo: { tocUrl: '/toc' } }, 'legado').filter((x) => x.ruleId === 'L101').length, 0);
});

test('#1018 L101：组内未知子键降为 warn（拼写错也静默丢弃）', () => {
  const f = validateSourceShape({ ruleContent: { content: '.c', contentX: '.d' } }, 'legado');
  assert.equal(f.filter((x) => x.ruleId === 'L101')[0]?.severity, 'warn');
});

test('#1018 L103：`header` 写成对象 ⇒ error（必须是 JSON 对象字符串）', () => {
  const f = validateSourceShape({ header: { 'User-Agent': 'x' } }, 'rss');
  const hit = f.filter((x) => x.ruleId === 'L103');
  assert.equal(hit.length, 1);
  assert.equal(hit[0]!.severity, 'error');
});

test('#1018 L103：RSS 的 `ruleContent` 本来就是字符串 ⇒ 不报「必须是对象」', () => {
  const f = validateSourceShape({ sourceUrl: 'https://x.test', sourceName: 'n', ruleContent: 'https://x.test/a.m3u8' }, 'rss');
  assert.equal(f.filter((x) => x.ruleId === 'L103').length, 0);
  // 书源写成字符串才是错
  assert.ok(validateSourceShape({ ruleContent: '.c@html' }, 'legado').some((x) => x.ruleId === 'L103'));
});

test('#1018 L124 深度判定：函数体内的 return 不误报', () => {
  const src = { sourceUrl: 'https://x.test', sourceName: 'n', sortUrl: '<js>var f=function(){return "https://x.test/"}; f();</js>' };
  assert.equal(ids(src).includes('L124'), false);
});

test('#1018 L100：未知顶层键 warn；常见 Legado 键（eventListener/customButton）不误报', () => {
  assert.ok(ids({ sourceUrl: 'https://x.test', sourceName: 'n', whateverKey: 1 }).includes('L100'));
  assert.equal(ids({ sourceUrl: 'https://x.test', sourceName: 'n', eventListener: true, customButton: '[]' }).includes('L100'), false);
});

test('#1018 L121：`ruleArticles` 以 @text 收尾 ⇒ warn', () => {
  assert.ok(ids({ sourceUrl: 'https://x.test', sourceName: 'n', ruleArticles: '.item .title@text' }).includes('L121'));
  assert.equal(ids({ sourceUrl: 'https://x.test', sourceName: 'n', ruleArticles: '.item' }).includes('L121'), false);
});

test('#1018 L122：`ruleNextPage` 用 `PAGE` 但入口无 {{page}} ⇒ warn', () => {
  const base = { sourceUrl: 'https://x.test', sourceName: 'n', ruleArticles: '.item', sortUrl: '最新::https://x.test/latest' };
  assert.ok(ids({ ...base, ruleNextPage: 'PAGE' }).includes('L122'));
  assert.equal(ids({ ...base, ruleNextPage: 'PAGE', sortUrl: '最新::https://x.test/latest?p={{page}}' }).includes('L122'), false);
});

test('#1018 L123：列表 `<js>` 返回 JSON.stringify ⇒ warn', () => {
  const js = '@js:var a=[{t:1}]; return JSON.stringify(a);';
  assert.ok(ids({ sourceUrl: 'https://x.test', sourceName: 'n', ruleArticles: js }).includes('L123'));
});

test('#1018 L124：URL 字段整段 `<js>` 顶层 return ⇒ warn；IIFE 不误报', () => {
  assert.ok(ids({ sourceUrl: 'https://x.test', sourceName: 'n', sortUrl: '<js>var a=1; return "https://x.test/" + a;</js>' }).includes('L124'));
  assert.equal(
    ids({ sourceUrl: 'https://x.test', sourceName: 'n', sortUrl: '<js>(function(){ var a=1; return "https://x.test/" + a; })()</js>' }).includes('L124'),
    false,
  );
});

test('#1018 L125：`type=2` 正文输出 HTML ⇒ error；纯直链不报', () => {
  const html = '@js:return "<video src=\\"https://x.test/a.m3u8\\"></video>";';
  assert.ok(ids({ sourceUrl: 'https://x.test', sourceName: 'n', type: 2, ruleContent: html }).includes('L125'));
  assert.equal(ids({ sourceUrl: 'https://x.test', sourceName: 'n', type: 2, ruleContent: 'https://x.test/a.m3u8' }).includes('L125'), false);
});

test('#1018 L126：裸直链 + 无 Referer ⇒ info；声明了 Referer 不报', () => {
  const bare = { sourceUrl: 'https://x.test', sourceName: 'n', type: 2, ruleContent: 'https://x.test/a.m3u8' };
  assert.ok(ids(bare).includes('L126'));
  const withRef = {
    ...bare,
    header: JSON.stringify({ 'User-Agent': 'x', Referer: 'https://x.test/' }),
  };
  assert.equal(ids(withRef).includes('L126'), false);
});

test('#1018 L130：用到 callTime/getElements/选项串 ⇒ 提示引擎契约依赖', () => {
  const src = {
    sourceUrl: 'https://x.test',
    sourceName: 'n',
    loginUrl: 'function f(){ var r=java.connect("https://x.test/a"); return parseInt(r.callTime(),10); }',
  };
  assert.ok(ids(src).includes('L130'));
  assert.equal(ids({ sourceUrl: 'https://x.test', sourceName: 'n' }).includes('L130'), false);
});

test('#1018 正常书源：不因新增 schema 检查产生 error', () => {
  const f = lintSource(
    {
      bookSourceName: 'ok',
      bookSourceUrl: 'https://ok.test',
      bookSourceType: 0,
      header: '{"User-Agent":"x"}',
      searchUrl: 'https://ok.test/s?q={{key}}',
      ruleSearch: { bookList: '.item', name: '.n@text', bookUrl: '.n@href' },
      ruleBookInfo: { tocUrl: '.toc@href' },
      ruleToc: { chapterList: '.ch', chapterName: '.ch a@text', chapterUrl: '.ch a@href' },
      ruleContent: { content: '.content@html' },
    },
    'legado',
  );
  assert.deepEqual(f.filter((x) => x.severity === 'error'), []);
});
