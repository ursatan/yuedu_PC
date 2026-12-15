/**
 * 单文件 JS 书源（`mainJs`）POC 用例（`#979`）。
 * 用 **真 JS 执行器**（node `new Function`）跑上游模板风格脚本，验证能力探测与结果规范化。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  callJsFunction,
  detectTopLevelFunctions,
  isJsSource,
  jsSourceCapabilities,
  normalizeJsChapters,
  normalizeJsContent,
  normalizeJsSearch,
} from './js-source';

/** 最小求值器：把 code 当函数体执行（bindings 用 `with` 注入，等价引擎的 jsEval 语义） */
const evalJs = (code: string, bindings: Record<string, unknown>): unknown => {
  const keys = Object.keys(bindings);
  const values = keys.map((k) => bindings[k]);
  // eslint-disable-next-line no-new-func
  const fn = new Function(...keys, `return (function(){${code}})();`);
  return fn(...values);
};

const SCRIPT = `
/** 这是注释里的假声明 function fakeSearch() {} */
var config = { bookSourceUrl: "https://example.test", bookSourceName: "示例 JS 源", bookSourceType: 0 };

function search(key, page) {
  return [{ name: "书A", bookUrl: "https://example.test/b/1", author: "作者甲" }, { name: "", bookUrl: "x" }];
}
function getChapters(book) {
  return [{ title: "第 1 章", url: "https://example.test/c/1" }, { title: "", url: "https://example.test/c/2" }];
}
function getContent(chapter, book, nextChapterUrl) { return "  正文内容  "; }
function getReviewSummary(chapter, book) { return [{ paraIndex: 1, count: 3, paraData: "p1" }, { paraIndex: 2, count: 0 }]; }
function getReviewDetail(chapter, book, paraIndex, paraData, page) { return { items: [], nextPageUrl: null }; }
`;

const NO_REVIEW = SCRIPT.replace(/function getReviewSummary[\s\S]*?}\n/, '').replace(/function getReviewDetail[\s\S]*?}\n/, '');

test('能力探测：必需三件套 + 段评成对 + 注释里的假声明不算', () => {
  const cap = jsSourceCapabilities({ mainJs: SCRIPT });
  assert.equal(cap.ok, true, JSON.stringify(cap));
  assert.deepEqual(cap.missing, []);
  assert.equal(cap.hasReview, true, '两个段评函数都在才算有能力');
  assert.equal(cap.hasReviewReplies, false);
  assert.equal(detectTopLevelFunctions(SCRIPT).has('fakeSearch'), false, '注释里的声明不算');

  const noReview = jsSourceCapabilities({ mainJs: NO_REVIEW });
  assert.equal(noReview.hasReview, false, '缺一不可');

  const broken = jsSourceCapabilities({ mainJs: 'function search(){}' });
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.missing.sort(), ['getChapters', 'getContent']);

  // 文件型源：search + getBookInfo 即可
  const fileSrc = jsSourceCapabilities({
    bookSourceType: 3,
    mainJs: 'function search(){}; function getBookInfo(){}',
  });
  assert.equal(fileSrc.ok, true, '文件型源不要求 getChapters/getContent');
});

test('isJsSource：只有 mainJs 非空才算', () => {
  assert.equal(isJsSource({ mainJs: 'x' }), true);
  assert.equal(isJsSource({ mainJs: '   ' }), false);
  assert.equal(isJsSource({}), false);
  assert.equal(isJsSource(null), false);
});

test('调用 search：能取到函数、返回值规范化（缺 name/bookUrl 的丢弃）', async () => {
  const r = await callJsFunction(evalJs, { mainJs: SCRIPT }, 'search', ['关键词', 1]);
  assert.equal(r.exists, true);
  const items = normalizeJsSearch(r.value);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.name, '书A');
  assert.equal(items[0]!.author, '作者甲');
});

test('调用不存在的函数：exists=false（调用方据此降级/报错）', async () => {
  const r = await callJsFunction(evalJs, { mainJs: NO_REVIEW }, 'getReviewSummary', []);
  assert.equal(r.exists, false);
});

test('目录/正文规范化：缺字段丢弃、正文 trim、空正文视为失败', () => {
  const chs = normalizeJsChapters([
    { title: '第 1 章', url: '/c/1' },
    { title: '', url: '/c/2' },
  ]);
  assert.deepEqual(chs, [{ title: '第 1 章', url: '/c/1' }]);
  assert.equal(normalizeJsContent('  正文  '), '正文');
  assert.equal(normalizeJsContent(''), '');
  assert.equal(normalizeJsContent({ paragraphs: ['a', 'b'] }), 'a\nb');
  assert.equal(normalizeJsContent(undefined), '');
});

test('参数通过 __args 传入（不拼源码字符串）', async () => {
  const script = 'function echo(a, b) { return [a, b]; }';
  const r = await callJsFunction(evalJs, { mainJs: script }, 'echo', ['引号"和\\n换行', 2]);
  assert.deepEqual(r.value, ['引号"和\\n换行', 2]);
});
