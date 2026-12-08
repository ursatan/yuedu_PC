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
