/** `#948` 体检失败原因分类：用户在体检面板上看到的就是这些原文。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyHealthFailure } from '../src/utils/source-health-class';

test('#948 网络类（真实原文）', () => {
  assert.equal(classifyHealthFailure('校验失败:搜索失效:NETWORK@request')?.cls, 'network');
  assert.equal(classifyHealthFailure('发现失效:NETWORK@request')?.cls, 'network');
  assert.equal(classifyHealthFailure('域名不可达：ECONNRESET')?.cls, 'network');
});

test('#948 规则类（含 jsLib 缺失导致的 is not defined）', () => {
  assert.equal(classifyHealthFailure('校验失败:搜索失效:RULE_PARSE@parse')?.cls, 'rule');
  assert.equal(classifyHealthFailure('内容页解析失败:Get is not defined')?.cls, 'rule');
  assert.equal(classifyHealthFailure("Cannot read properties of undefined (reading 'attr')")?.cls, 'rule');
});

test('#948 选择器类', () => {
  assert.equal(classifyHealthFailure('SELECTOR_MISS@parse: <js> eval(source.loginUrl)')?.cls, 'selector');
});

test('★ #948 未配置优先（不能被网络/规则吃掉）', () => {
  assert.equal(classifyHealthFailure('校验失败:搜索URL为空（订阅源未配置 searchUrl）')?.cls, 'config');
  // 真机体检原文：tvbox 源规则缺 searchUrl 时引擎给的是「链接规则为空」
  assert.equal(classifyHealthFailure('校验失败:搜索链接规则为空')?.cls, 'config');
});

test('#948 站点侧（403/404/风控）', () => {
  assert.equal(classifyHealthFailure('搜索正文失效:NETWORK@request: 正文页 HTTP 403')?.cls, 'network');
  assert.equal(classifyHealthFailure('站点维护中 404')?.cls, 'site');
});

test('#948 对偶：通过 / 空信息 ⇒ 不打标签', () => {
  assert.equal(classifyHealthFailure('校验成功', true), null);
  assert.equal(classifyHealthFailure(''), null);
  assert.equal(classifyHealthFailure(undefined, true), null);
});
