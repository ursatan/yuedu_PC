/**
 * **JS 源（mainJs）引擎接线**用例（`#979` 第二层）。
 *
 * 用一个只返回字面量的脚本（不联网）跑 `search → detail → content`，
 * 锁住「入口判 isJsSource ⇒ 走脚本分支 ⇒ 映射到统一契约」这条链路。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createTraceSink,
  createVariableStore,
  type EngineContext,
  type HttpClient,
} from '@yuedu/core';

import { LegadoEngine } from './engine';
import { jsSourceCapabilities } from './js-source';
import type { CompiledBookSource } from './model/book-source';

const SCRIPT = `
var config = { bookSourceUrl: "https://js.example", bookSourceName: "JS 示例源", bookSourceType: 0 };

function search(key, page) {
  return [{ name: "JS 书 " + key, bookUrl: "https://js.example/b/1", author: "脚本作者", intro: "脚本简介" }];
}
function getBookInfo(book) {
  return { intro: "来自 getBookInfo 的简介", tocUrl: book.bookUrl };
}
function getChapters(book) {
  return [{ title: "第 1 章", url: "https://js.example/c/1" }, { title: "第 2 章", url: "https://js.example/c/2" }];
}
function getContent(chapter, book, nextChapterUrl) {
  return "第一段正文。\\n第二段正文。";
}
`;

/** 正文返回空串（上游：`空字符串视为失败`） */
const EMPTY_CONTENT_SCRIPT = [
  'var config = { bookSourceUrl: "https://js.example" };',
  'function search(k, p) { return []; }',
  'function getChapters(b) { return []; }',
  'function getContent(c, b, n) { return ""; }',
].join('\n');

function ctx(): EngineContext {
  const http: HttpClient = {
    async request(url: string) {
      // JS 源不该发主请求；真发了就说明分支没生效
      throw new Error(`JS 源不应触发 HTTP：${url}`);
    },
  };
  return {
    reqId: 't',
    sourceId: 'https://js.example',
    signal: new AbortController().signal,
    http,
    sandbox: { async eval<T = unknown>() { return undefined as T; } },
    trace: createTraceSink(),
    variables: createVariableStore(),
    storage: { async get() { return null; }, async set() {}, async delete() {} },
  };
}

const source: CompiledBookSource = {
  bookSourceName: 'JS 示例源',
  bookSourceUrl: 'https://js.example',
  mainJs: SCRIPT,
};

test('JS 源 search：走脚本、结果映射到 UnifiedItem（id=bookUrl，subtitle=author）', async () => {
  const engine = new LegadoEngine();
  const out = await engine.search(source, { action: 'search', keyword: '关键词', page: 1 }, ctx());
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0]!.title, 'JS 书 关键词');
  assert.equal(out.items[0]!.id, 'https://js.example/b/1');
  assert.equal(out.items[0]!.subtitle, '脚本作者');
  assert.equal(out.items[0]!.layout, 'grid-card');
  assert.deepEqual(out.items[0]!.payload, { bookUrl: 'https://js.example/b/1', author: '脚本作者', order: 0 });
});

test('JS 源 detail：getBookInfo 覆盖简介，getChapters 映射成目录（payload 带 chapterUrl）', async () => {
  const engine = new LegadoEngine();
  const out = await engine.detail(
    source,
    { action: 'detail', id: JSON.stringify({ bookUrl: 'https://js.example/b/1', name: 'JS 书' }) },
    ctx(),
  );
  assert.equal(out.summary, '来自 getBookInfo 的简介');
  assert.equal(out.chapters?.length, 2);
  assert.equal(out.chapters?.[0]!.title, '第 1 章');
  assert.deepEqual(out.chapters?.[0]!.payload, { chapterUrl: 'https://js.example/c/1', index: 0 });
});

test('JS 源 content：脚本返回文本按空行切段', async () => {
  const engine = new LegadoEngine();
  const out = await engine.content(
    source,
    { action: 'content', id: JSON.stringify({ chapterUrl: 'https://js.example/c/1', title: '第 1 章' }) },
    ctx(),
  );
  assert.deepEqual(out.paragraphs, ['第一段正文。', '第二段正文。']);
});

test('脚本缺少必需函数 ⇒ 明确报错（不是静默空）', async () => {
  const engine = new LegadoEngine();
  await assert.rejects(
    () => engine.search({ ...source, mainJs: 'var config = {};' }, { action: 'search', keyword: 'k' }, ctx()),
    /SOURCE_INVALID|search/,
  );
});

test('正文脚本返回空串 ⇒ RULE_PARSE（对齐上游「空字符串视为失败」）', async () => {
  const engine = new LegadoEngine();
  const empty = { ...source, mainJs: EMPTY_CONTENT_SCRIPT };
  assert.ok(empty.mainJs.includes('return "";'), '脚本文本应含空返回');
  await assert.rejects(
    () =>
      engine.content(
        empty,
        { action: 'content', id: JSON.stringify({ chapterUrl: 'https://js.example/c/1' }) },
        ctx(),
      ),
    (e: unknown) => /RULE_PARSE/.test(String(e)),
  );
});

/* ---------------- 发现页（explore）---------------- */

test('JS 源 home：把 config.exploreUrl 解析成「分类」筛选组', async () => {
  const engine = new LegadoEngine();
  const js = [
    'var config = { bookSourceUrl: "https://js.example", exploreUrl: [{"title":"玄幻","url":"https://js.example/e/xh"}] };',
    'function search(k, p) { return []; }',
    'function getChapters(b) { return []; }',
    'function getContent(c, b, n) { return "x"; }',
  ].join('\n');
  const out = await engine.home({ ...source, mainJs: js }, { action: 'home' }, ctx());
  assert.equal(out.items.length, 0, 'home 不请求站点，只给分类');
  const g = out.filters?.find((f) => f.key === 'explore');
  assert.ok(g, '应有 explore 筛选组');
  assert.deepEqual(g!.options.map((o) => o.name), ['玄幻']);
  assert.deepEqual(g!.options.map((o) => o.value), ['https://js.example/e/xh']);
});

test('JS 源 category：调 explore(url,page)，条目映射同 search', async () => {
  const engine = new LegadoEngine();
  const js = [
    'var config = { bookSourceUrl: "https://js.example", exploreUrl: "玄幻::https://js.example/e/xh" };',
    'function search(k, p) { return []; }',
    'function explore(url, page) { return [{ name: "分类书 " + page, bookUrl: url + "/p" + page }]; }',
    'function getChapters(b) { return []; }',
    'function getContent(c, b, n) { return "x"; }',
  ].join('\n');
  const out = await engine.category(
    { ...source, mainJs: js },
    { action: 'category', page: 2, filters: { explore: 'https://js.example/e/xh' } },
    ctx(),
  );
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0]!.title, '分类书 2');
  assert.equal(out.items[0]!.id, 'https://js.example/e/xh/p2');
});

test('没有 explore 函数 ⇒ 空列表（不是报错）', async () => {
  const engine = new LegadoEngine();
  const out = await engine.category({ ...source, mainJs: EMPTY_CONTENT_SCRIPT }, { action: 'category' }, ctx());
  assert.equal(out.items.length, 0);
});

/* ---------------- 段评（getReviewSummary / getReviewDetail）---------------- */

test('JS 源段评统计：paraIndex=-1 表示章节标题，count<=0 不收', async () => {
  const engine = new LegadoEngine();
  const js = [
    'function getReviewSummary(chapter, book) {',
    '  return [{ paraIndex: 1, count: 3, paraData: "p1" }, { paraIndex: 2, count: 0 }, { paraIndex: -1, count: 2, paraData: "title" }];',
    '}',
  ].join('\n');
  const out = await engine.reviewSummary(
    { ...source, mainJs: SCRIPT + js },
    { action: 'reviewSummary', id: JSON.stringify({ chapterUrl: 'https://js.example/c/1', bookUrl: 'https://js.example/b/1' }) },
    ctx(),
  );
  assert.deepEqual(out.counts, { '1': 3, '-1': 2 }, '0 条的段不收录；-1 保留');
  assert.equal(out.keys['1'], 'p1');
});

test('JS 源段评详情：content 支持对象形态（time/replyCount），缺 id 的条目丢弃', async () => {
  const engine = new LegadoEngine();
  const js = [
    'function getReviewDetail(chapter, book, paraIndex, paraData, page) {',
    '  return { items: [',
    '    { id: "c1", name: "甲", content: { text: "好看", replyCount: 2, time: "12:01" } },',
    '    { id: "", content: "无 id 应丢弃" }',
    '  ], nextPageUrl: null };',
    '}',
  ].join('\n');
  const out = await engine.reviewDetail(
    { ...source, mainJs: SCRIPT + js },
    { action: 'reviewDetail', id: JSON.stringify({ chapterUrl: 'https://js.example/c/1', paraIndex: 1 }) },
    ctx(),
  );
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0]!.id, 'c1');
  assert.equal(out.items[0]!.content, '好看');
  assert.equal(out.items[0]!.replyCount, 2);
  assert.equal(out.items[0]!.time, '12:01');
});

test('规则源调段评动作 ⇒ UNSUPPORTED_ACTION（不静默返回空）', async () => {
  const engine = new LegadoEngine();
  // 这个源**没有** mainJs（规则源）⇒ 段评动作不支持，必须明确报错
  const ruleSource = { bookSourceName: '规则源', bookSourceUrl: 'https://rule.example' } as unknown as CompiledBookSource;
  await assert.rejects(
    () => engine.reviewSummary(ruleSource, { action: 'reviewSummary', id: '{}' }, ctx()),
    /UNSUPPORTED_ACTION/,
  );
});

test('JS 源段评回复分页：getReviewReplies 缺省 ⇒ 空数组（可选能力，不是错误）', async () => {
  const engine = new LegadoEngine();
  const out = await engine.reviewReplies(
    { ...source, mainJs: SCRIPT },
    { action: 'reviewReplies', id: JSON.stringify({ chapterUrl: 'https://js.example/c/1', reviewId: 'c1' }) },
    ctx(),
  );
  assert.deepEqual(out.items, []);
});

test('JS 源段评回复分页：有函数时按 id/page 返回', async () => {
  const engine = new LegadoEngine();
  const js = [
    'function getReviewReplies(chapter, book, paraIndex, paraData, reviewId, page) {',
    '  return { items: [{ id: reviewId + "-r" + page, name: "乙", content: "回复" + page }] };',
    '}',
  ].join('\n');
  const out = await engine.reviewReplies(
    { ...source, mainJs: SCRIPT + js },
    { action: 'reviewReplies', id: JSON.stringify({ chapterUrl: 'https://js.example/c/1', reviewId: 'c1', page: 2 }) },
    ctx(),
  );
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0]!.id, 'c1-r2');
  assert.equal(out.items[0]!.content, '回复2');
});

/* ---------------- 批量正文（getContentBatch）---------------- */

test('JS 源批量正文：脚本用 java.cacheContent 逐章回存，引擎按 url 收集', async () => {
  const engine = new LegadoEngine();
  const js = [
    'function getContentBatch(chapters, book) {',
    '  for (var i = 0; i < chapters.length; i++) {',
    '    java.cacheContent(chapters[i].url, "第" + (i + 1) + "段甲\\n第" + (i + 1) + "段乙");',
    '  }',
    '  return true;',
    '}',
  ].join('\n');
  const out = await engine.contentBatch(
    { ...source, mainJs: SCRIPT + js },
    {
      action: 'contentBatch',
      id: JSON.stringify({
        bookUrl: 'https://js.example/b/1',
        chapters: [
          { url: 'https://js.example/c/1', title: '第 1 章', index: 0 },
          { url: 'https://js.example/c/2', title: '第 2 章', index: 1 },
          { url: 'https://js.example/c/3', title: '第 3 章', index: 2 },
        ],
      }),
    },
    ctx(),
  );
  assert.equal(out.chapters.length, 3);
  assert.deepEqual(out.chapters[0]!.paragraphs, ['第1段甲', '第1段乙']);
  assert.equal(out.chapters[2]!.title, '第 3 章');
});

test('没声明 getContentBatch ⇒ UNSUPPORTED_ACTION（调用方据此退回单章）', async () => {
  const engine = new LegadoEngine();
  await assert.rejects(
    () => engine.contentBatch(source, { action: 'contentBatch', id: '{}' }, ctx()),
    /UNSUPPORTED_ACTION/,
  );
});

test('能力探测：hasContentBatch 只在声明时 true', () => {
  const no = jsSourceCapabilities({ mainJs: SCRIPT });
  assert.equal(no.hasContentBatch, false);
  const yes = jsSourceCapabilities({ mainJs: SCRIPT + '\nfunction getContentBatch() {}' });
  assert.equal(yes.hasContentBatch, true);
});

/* ---------------- 登录 ---------------- */

test('JS 源 login()：脚本登录跑通 ⇒ action=server', async () => {
  const engine = new LegadoEngine();
  const js = 'function login() { return true; }';
  const out = await engine.login({ ...source, mainJs: SCRIPT + js }, { action: 'login' }, ctx());
  assert.equal(out.ok, true);
  assert.equal(out.action, 'server');
});

test('config.loginUi（v1 表单）但没 login() ⇒ action=none（上游要求成对声明）', async () => {
  const engine = new LegadoEngine();
  // 上游模板：「config.loginUi 非空时必须提供 login()」——这里故意只给表单，验证不会假装有登录
  const js = 'var config = { loginUi: [{ name: "账号", type: "text" }] };';
  const out = await engine.login({ ...source, mainJs: SCRIPT + js }, { action: 'login' }, ctx());
  assert.equal(out.ok, false);
  assert.equal(out.action, 'none');
});

test('既没有 login 也没有 loginUi ⇒ action=none', async () => {
  const engine = new LegadoEngine();
  const out = await engine.login({ ...source, mainJs: SCRIPT }, { action: 'login' }, ctx());
  assert.equal(out.action, 'none');
});

/* ---------------- 动态登录界面（LoginUiV2）---------------- */

const V2_JS = [
  'var config = { bookSourceUrl: "https://js.example" };',
  'function search(k, p) { return []; }',
  'function getChapters(b) { return []; }',
  'function getContent(c, b, n) { return "x"; }',
  'function loginUi(state) {',
  '  return { rows: [',
  '    { name: "账号", type: "text", key: "u" },',
  '    { name: "密码", type: "password", key: "p" },',
  '    { name: "登录", type: "button", action: "go" }',
  '  ] };',
  '}',
  'function loginAction(action, state, form) {',
  '  if (action === "go" && form.u === "a" && form.p === "b") return { state: { step: 2 }, login: { "u": "a" } };',
  '  return { error: { u: "账号不对" } };',
  '}',
].join('\n');

test('JS 源 loginUi v2：首屏渲染出字段表（form + uiV2 + loginState）', async () => {
  const engine = new LegadoEngine();
  const out = await engine.login({ ...source, mainJs: V2_JS }, { action: 'login' }, ctx());
  assert.equal(out.action, 'form');
  assert.equal(out.uiV2, true);
  assert.equal(out.fields?.length, 3);
  assert.deepEqual(out.fields?.map((f) => f.name), ['账号', '密码', '登录']);
  assert.equal(out.fields?.[0]!.key, 'u');
  assert.ok(out.loginState, '必须回传会话状态给前端');
});

test('JS 源 loginUi v2：动作返回 login 命令 ⇒ 成功', async () => {
  const engine = new LegadoEngine();
  const out = await engine.login(
    { ...source, mainJs: V2_JS },
    {
      action: 'login',
      loginAction: 'go',
      loginState: '{}',
      loginForm: JSON.stringify({ u: 'a', p: 'b' }),
    },
    ctx(),
  );
  assert.equal(out.ok, true);
  assert.equal(out.uiV2, true);
  /**
   * `login` 命令会被写进登录信息并要求**重渲染**（`state` 生效 ⇒ loginState 换成 `{"step":2}`）。
   * ⚠️ 本用例的 storage 桩返回 null ⇒ `hasLoginInfo` 恒 false（真实宿主会落盘），
   * 所以这里断言**状态推进**而不是落盘结果。
   */
  assert.match(String(out.loginState ?? ''), /"step":2/, `state 应推进，实际 ${JSON.stringify(out)}`);
});

test('JS 源 loginUi v2：动作返回 error ⇒ 失败且带字段级错误', async () => {
  const engine = new LegadoEngine();
  const out = await engine.login(
    { ...source, mainJs: V2_JS },
    { action: 'login', loginAction: 'go', loginState: '{}', loginForm: JSON.stringify({ u: 'x', p: 'y' }) },
    ctx(),
  );
  assert.equal(out.ok, false);
  assert.equal(out.fieldErrors?.['u'], '账号不对');
});
