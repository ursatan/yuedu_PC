/**
 * drpy 规则运行时用例（`#891` C1）。
 *
 * 一条用例直接读**真实语料**里的 `007影视.js`，确保解析器不是在自造样本上自嗨；
 * 其余用例用合成 HTML 锁定分号定位串的下钻语义与空字段保持。
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  categoryList,
  expandTemplate,
  extractFields,
  parseClass,
  parseDrpyRule,
  pdfa,
  pdfh,
} from './rule';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
// 语料随本机自备，目录形态有两种（旧 TVBox/TVBox 与解包后的 TVBox）；都没有时跳过，不让门禁被本机语料绑架。
const REAL_RULE = [
  path.join(ROOT, 'data/TVBox/TVBox/JS/js/007影视.js'),
  path.join(ROOT, 'data/TVBox/JS/js/007影视.js'),
].find((p) => existsSync(p));
test('真实规则文件：能捕获 var rule 与 muban 模板赋值', { skip: REAL_RULE ? false : '本地缺 data/TVBox/**/007影视.js 语料' }, () => {
  const text = readFileSync(REAL_RULE!, 'utf8');
  const r = parseDrpyRule(text);
  assert.equal(r.ok, true, !r.ok ? r.reason : '');
  if (!r.ok) return;
  assert.equal(r.parsed.rule.title, '007影视');
  assert.equal(r.parsed.rule.模板, '首图2');
  assert.equal(r.parsed.rule.class_parse, '.stui-header__menu li:gt(0):lt(9);a&&Text;a&&href;.*/(.*?).html');
  const desc = r.parsed.muban['首图2']?.['二级']?.['desc'];
  assert.ok(desc?.includes('.data:eq(1)&&Text'), `muban 赋值没抓到：${desc}`);
  assert.equal(r.parsed.muban['首图2']?.['二级']?.['tabs'], '.nav-tabs.dpplay&&li');
});

test('没有 var rule 的文件如实报错（而不是悄悄返回空对象）', () => {
  const r = parseDrpyRule('var foo = 1; // 只有注释');
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : '', /var rule/);
});

test('脚本里的死循环被 2 秒超时挡住', () => {
  const t0 = Date.now();
  const r = parseDrpyRule('while (true) {}\nvar rule = {title:"x"};');
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : '', /执行失败/);
  assert.ok(Date.now() - t0 < 5000, '超时必须生效');
});

test('pdfh / pdfa：单段定位串（CSS + Text / 属性）', () => {
  const html = '<div><a href="/a/1.html">甲</a><a href="/a/2.html">乙</a></div>';
  assert.deepEqual(pdfa(html, 'a&&Text'), ['甲', '乙']);
  assert.deepEqual(pdfa(html, 'a&&href'), ['/a/1.html', '/a/2.html']);
  assert.equal(pdfh(html, 'a&&Text'), '甲');
  assert.equal(pdfh(html, '.nothing'), '');
});

test('pdfa：多段按下钻语义（外层 li → 内层 a）', () => {
  const html = '<ul><li><a href="/x/1">A</a></li><li><a href="/x/2">B</a></li></ul>';
  assert.deepEqual(pdfa(html, 'li;a&&Text'), ['A', 'B']);
  // 两段下钻：第一段取内层 HTML，第二段在内层里取值
  assert.deepEqual(pdfa(html, 'li;a'), ['A', 'B']);
});

test(':eq(n) 伪类可用（真实 007 规则的 .data:eq(1)&&Text 依赖它）', () => {
  const html = '<div><span class="data">零</span><span class="data">一</span><span class="data">二</span></div>';
  assert.deepEqual(pdfa(html, '.data:eq(1)&&Text'), ['一']);
});

test('extractFields：空段保持为空字段（真实 desc 规则有连续分号）', () => {
  const html = '<div><span class="d">标题</span><span class="p">https://img/a.jpg</span><span class="i">123</span></div>';
  const fields = extractFields(html, '.d&&Text;;;.p&&Text;.i&&Text');
  assert.equal(fields.length, 5);
  assert.deepEqual(fields, ['标题', '', '', 'https://img/a.jpg', '123']);
});

test('expandTemplate：只展开传进来的占位，别的原样留下', () => {
  assert.equal(
    expandTemplate('/show/{fyclass}/{fypage}?fl={fl.class}', { fyclass: '动作', fypage: 2 }),
    '/show/动作/2?fl={fl.class}',
  );
});

test('parseClass：容器 + 名称规则 + ID 正则（class_parse 的标准三段式）', () => {
  const html = `<ul class="nav">
    <li><a href="/show/1.html">动作片</a></li>
    <li><a href="/show/2.html">喜剧片</a></li>
  </ul>`;
  const rule = { class_parse: 'ul.nav li;a&&Text;.*/(.*?).html' };
  assert.deepEqual(parseClass(rule, html), [
    { tid: '1', name: '动作片' },
    { tid: '2', name: '喜剧片' },
  ]);
});

test('categoryList：用 muban 的 tabs/desc 从列表页取条目', () => {
  const parsed = parseDrpyRule(`
    muban.测试.二级.tabs = '.list li';
    muban.测试.二级.desc = '.t&&Text;;;.p&&Text;.i&&Text';
    var rule = { title:'测试', 模板:'测试', host:'https://x' };
  `);
  assert.equal(parsed.ok, true, !parsed.ok ? parsed.reason : '');
  if (!parsed.ok) return;
  const html = `<ul class="list">
    <li><span class="t">电影甲</span><span class="p">https://img/a.jpg</span><span class="i">/v/1.html</span></li>
    <li><span class="t">电影乙</span><span class="p">https://img/b.jpg</span><span class="i">/v/2.html</span></li>
  </ul>`;
  const items = categoryList(parsed.parsed, html);
  assert.equal(items.length, 2);
  assert.equal(items[0]?.title, '电影甲');
  assert.equal(items[0]?.pic, 'https://img/a.jpg');
  assert.equal(items[0]?.id, '/v/1.html');
  assert.deepEqual(items[0]?.fields, ['电影甲', '', '', 'https://img/a.jpg', '/v/1.html']);
});

test('没有模板 / 没有 desc 时返回空列表而不是抛错', () => {
  const parsed = parseDrpyRule('var rule = {title:"无模板"};');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(categoryList(parsed.parsed, '<ul></ul>'), []);
});

/* ---------------- #891 C5：选择器链 / 一级列表 / JSON 列表 ---------------- */

test('pdfh：&& 选择器链（容器 && 子容器 && 元素），不是把 li 当属性名', () => {
  const html = '<div class="a"><ul class="l"><li><a href="/x/1">甲</a></li><li><a href="/x/2">乙</a></li></ul></div>';
  assert.equal(pdfh(html, '.a&&.l&&li'), '甲');
  assert.deepEqual(pdfa(html, '.l&&li'), ['甲', '乙']);
  assert.equal(pdfh(html, '.l&&li:eq(1)&&a&&href'), '/x/2');
});

test('categoryList：真实规则的 一级（HTML 定位串）取到条目与真实 id', () => {
  const parsed = parseDrpyRule(`
    var rule = {
      title:'t', host:'https://x.test', url:'/list/fyclass/fypage.html',
      一级: '.list li;a&&title;img&&src;.d&&Text;a&&href'
    };
  `);
  assert.equal(parsed.ok, true, !parsed.ok ? parsed.reason : '');
  if (!parsed.ok) return;
  const html = `<ul class="list">
    <li><a title="甲" href="/detail/1.html"><img src="/img/a.jpg"><span class="d">更新中</span></a></li>
    <li><a title="乙" href="/detail/2.html"><img src="/img/b.jpg"><span class="d">完结</span></a></li>
  </ul>`;
  const items = categoryList(parsed.parsed, html, 'https://x.test/list/1-1.html');
  assert.equal(items.length, 2);
  assert.equal(items[0]?.title, '甲');
  assert.equal(items[0]?.id, '/detail/1.html');
  assert.equal(items[0]?.pic, 'https://x.test/img/a.jpg', '相对封面要按列表页地址补全');
  assert.equal(items[1]?.title, '乙');
});

test('categoryList：json: 列表（B站影视一类站点的 一级 写法）', () => {
  const parsed = parseDrpyRule(`
    var rule = {
      title:'B站', host:'https://bzhanyy.com',
      url:'/api.php/xiao/vod?type=fyclass&page=fypage&limit=24',
      一级: 'json:list;vod_name;vod_pic;vod_score;vod_id'
    };
  `);
  assert.equal(parsed.ok, true, !parsed.ok ? parsed.reason : '');
  if (!parsed.ok) return;
  const body = JSON.stringify({ list: [
    { vod_name: '片一', vod_pic: 'https://i/a.jpg', vod_score: '8.1', vod_id: '101' },
    { vod_name: '片二', vod_pic: '/i/b.jpg', vod_score: '7.0', vod_id: '102' },
  ] });
  const items = categoryList(parsed.parsed, body, 'https://bzhanyy.com/api.php');
  assert.equal(items.length, 2);
  assert.equal(items[0]?.title, '片一');
  assert.equal(items[0]?.id, '101');
  assert.equal(items[1]?.id, '102');
  assert.equal(items[1]?.pic, 'https://bzhanyy.com/i/b.jpg');
});

/*
 * `#1087` 官方源的两种写法：
 *  ① `二级: $js.toString(() => { … })` —— drpy2 的语法糖，缺 `$js` 会让整条规则 ReferenceError；
 *  ② 静态分类 `class_name` / `class_url` —— 没有 `class_parse` 的源也要能出分类。
 */
test('parseDrpyRule：$js.toString 把箭头函数体转成 js: 懒执行串', () => {
  const parsed = parseDrpyRule(`
    var rule = {
      title: 'x',
      二级: $js.toString(() => { let a = 1; return a; }),
    };
  `);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.parsed.rule['二级'], 'js: let a = 1; return a; ');
});

test('parseClass：没有 class_parse 时用 class_name/class_url 配对', () => {
  const parsed = parseDrpyRule(`var rule = { class_name: '电影&电视剧&少儿', class_url: '1&2&10' };`);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const classes = parseClass(parsed.parsed.rule, '<html></html>');
  assert.deepEqual(classes, [
    { tid: '1', name: '电影' },
    { tid: '2', name: '电视剧' },
    { tid: '10', name: '少儿' },
  ]);
  // class_url 缺省 ⇒ tid 从 1 递增（drpy 默认语义）
  const bare = parseDrpyRule(`var rule = { class_name: '甲&乙' };`);
  assert.equal(bare.ok, true);
  if (!bare.ok) return;
  assert.deepEqual(parseClass(bare.parsed.rule, ''), [{ tid: '1', name: '甲' }, { tid: '2', name: '乙' }]);
});
