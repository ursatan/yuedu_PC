/**
 * drpy 详情用例（`#891` C5）
 *
 * 合成 HTML 锁定：详情地址展开（fyid/fyclass、路径 id）、模板字段映射、
 * 多线路 tabs/lists（含 `#id` 行号替换）、`二级:'*'`、JSON 详情、
 * 以及 js / 模板名 / 无 lists 的诚实失败。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseDrpyRule } from './rule';
import { parseDrpyDetail, planDrpyDetail } from './detail';

function ruleOf(text: string) {
  const r = parseDrpyRule(text);
  if (!r.ok) throw new Error(r.reason);
  return r.parsed;
}

const DETAIL_HTML = `
  <h1 class="title">片名</h1>
  <span class="type">动画</span>
  <img class="poster" src="/p.jpg">
  <span class="remark">更新中</span>
  <span class="year">2024</span>
  <span class="area">日本</span>
  <span class="actor">某人</span>
  <div class="intro">剧情简介</div>
  <ul class="tabs"><li>线路A</li><li>线路B</li></ul>
  <ul class="play0">
    <li><a href="/p/1.html">第1集</a></li>
    <li><a href="/p/2.html">第2集</a></li>
  </ul>
  <ul class="play1"><li><a href="/q/1.html">第1集</a></li></ul>
`;

const DETAIL_RULE = `
  var rule = {
    title: '测试详情', host: 'https://h.test',
    detailUrl: '/detail/fyid.html',
    二级: {
      title: 'h1&&Text;span.type&&Text',
      img: 'img.poster&&src',
      desc: 'span.remark&&Text;span.year&&Text;span.area&&Text;span.actor&&Text',
      content: '.intro&&Text',
      tabs: '.tabs li',
      lists: '.play#id li'
    }
  };
`;

test('planDrpyDetail：detailUrl 的 fyid 展开（id 不含 / 时）', () => {
  const parsed = ruleOf(DETAIL_RULE);
  const plan = planDrpyDetail(parsed.rule, '123');
  assert.equal(plan.mode, 'object');
  assert.equal(plan.url, 'https://h.test/detail/123.html');
});

test('planDrpyDetail：fyclass$id 拆开，路径 id 直接拼 host（优先于 detailUrl）', () => {
  const parsed = ruleOf(DETAIL_RULE);
  const p1 = planDrpyDetail(parsed.rule, 'movie$456');
  assert.equal(p1.fyclass, 'movie');
  assert.equal(p1.url, 'https://h.test/detail/456.html');

  const p2 = planDrpyDetail(parsed.rule, '/v/9.html');
  assert.equal(p2.url, 'https://h.test/v/9.html');
});

test('parseDrpyDetail：标题/类型/年份/封面/简介 + 多线路剧集', () => {
  const parsed = ruleOf(DETAIL_RULE);
  const plan = planDrpyDetail(parsed.rule, '123');
  const d = parseDrpyDetail(parsed, plan, DETAIL_HTML);

  assert.equal(d.title, '片名');
  assert.equal(d.cover, 'https://h.test/p.jpg');
  assert.equal(d.summary, '剧情简介');
  assert.equal(d.meta['类型'], '动画');
  assert.equal(d.meta['年份'], '2024');
  assert.equal(d.meta['地区'], '日本');
  assert.equal(d.meta['主演'], '某人');

  assert.equal(d.groups.length, 2);
  assert.equal(d.groups[0]?.flag, '线路A');
  assert.deepEqual(d.groups[0]?.episodes.map((e) => e.name), ['第1集', '第2集']);
  assert.equal(d.groups[0]?.episodes[0]?.url, 'https://h.test/p/1.html');
  assert.equal(d.groups[1]?.flag, '线路B');
  assert.equal(d.groups[1]?.episodes.length, 1);
  assert.equal(d.groups[1]?.episodes[0]?.url, 'https://h.test/q/1.html');
  assert.equal(d.reason, undefined);
});

test('tabs 选择器失效时退回单线路，但剧集仍要列出', () => {
  const parsed = ruleOf(`
    var rule = {
      title:'t', host:'https://h.test',
      二级: { title:'h1&&Text', tabs:'.no-such-tabs li', lists:'.play li' }
    };
  `);
  const plan = planDrpyDetail(parsed.rule, '/detail/1.html');
  const html = '<h1>片名</h1><ul class="play"><li><a href="/v/1.m3u8">第1集</a></li></ul>';
  const d = parseDrpyDetail(parsed, plan, html);
  assert.equal(d.groups.length, 1);
  assert.equal(d.groups[0]?.flag, '道长在线');
  assert.equal(d.groups[0]?.episodes[0]?.url, 'https://h.test/v/1.m3u8');
});

test("二级:'*'：无详情页，直接一条嗅探播放", () => {
  const parsed = ruleOf(`var rule = { title:'t', host:'https://h.test', 二级:'*' };`);
  const plan = planDrpyDetail(parsed.rule, 'https://h.test/v/9.html@@片名@@/p.jpg');
  assert.equal(plan.mode, 'star');
  const d = parseDrpyDetail(parsed, plan, '');
  assert.equal(d.title, '片名');
  assert.equal(d.cover, 'https://h.test/p.jpg');
  assert.equal(d.groups[0]?.flag, '道长在线');
  assert.equal(d.groups[0]?.episodes[0]?.name, '嗅探播放');
  assert.equal(d.groups[0]?.episodes[0]?.url, 'https://h.test/v/9.html');
});

test('二级 是整段 js / 内置模板名 / lists 是 js：如实报不支持', () => {
  const js = ruleOf(`var rule = { title:'t', host:'https://h.test', 二级:'js:var x=1' };`);
  const jsPlan = planDrpyDetail(js.rule, '1');
  assert.equal(jsPlan.mode, 'unsupported');
  assert.match(jsPlan.reason ?? '', /整段 JS/);

  const tpl = ruleOf(`var rule = { title:'t', host:'https://h.test', 二级:'首图2' };`);
  const tplPlan = planDrpyDetail(tpl.rule, '1');
  assert.equal(tplPlan.mode, 'unsupported');
  assert.match(tplPlan.reason ?? '', /内置详情模板/);

  const listsJs = ruleOf(`
    var rule = { title:'t', host:'https://h.test',
      二级: { title:'h1&&Text', tabs:'.t li', lists:'js:getList()' } };
  `);
  const listsPlan = planDrpyDetail(listsJs.rule, '/v/1.html');
  assert.equal(listsPlan.mode, 'unsupported');
  assert.match(listsPlan.reason ?? '', /lists 是 js/);
});

test('二级 没有 lists：返回空详情但带原因，不假装成功', () => {
  const parsed = ruleOf(`
    var rule = { title:'t', host:'https://h.test',
      二级: { title:'h1&&Text', tabs:'.t li' } };
  `);
  const plan = planDrpyDetail(parsed.rule, '/v/1.html');
  const d = parseDrpyDetail(parsed, plan, '<h1>片名</h1>');
  assert.equal(d.groups.length, 0);
  assert.match(d.reason ?? '', /没有 lists/);
});

test('is_json：详情页是 JSON，字段与线路都按 JSON 路径取', () => {
  const parsed = ruleOf(`
    var rule = { title:'json源', host:'https://h.test',
      二级: {
        is_json: 1,
        title: 'data.title;data.types[0].name',
        img: 'data.cover',
        desc: 'data.remark;data.year',
        content: 'data.intro',
        tabs: 'data.lines',
        tab_text: 'name',
        lists: 'data.lines[#id].eps',
        list_text: 'n',
        list_url: 'u'
      } };
  `);
  const plan = planDrpyDetail(parsed.rule, '/v/1.html');
  const body = JSON.stringify({
    data: {
      title: 'JSON片名', types: [{ name: '动画' }], cover: '/c.jpg',
      remark: '更新中', year: '2025', intro: '简介',
      lines: [
        { name: 'L1', eps: [{ n: '第1集', u: '/v/1.m3u8' }] },
        { name: 'L2', eps: [{ n: '第1集', u: 'https://cdn.test/2.m3u8' }] },
      ],
    },
  });
  const d = parseDrpyDetail(parsed, plan, body);
  assert.equal(d.title, 'JSON片名');
  assert.equal(d.meta['类型'], '动画');
  assert.equal(d.cover, 'https://h.test/c.jpg');
  assert.equal(d.groups.length, 2);
  assert.equal(d.groups[0]?.flag, 'L1');
  assert.equal(d.groups[0]?.episodes[0]?.url, 'https://h.test/v/1.m3u8');
  assert.equal(d.groups[1]?.episodes[0]?.url, 'https://cdn.test/2.m3u8');
});
