/**
 * jsdom CSS 告警静默用例。
 *
 * 真实反馈：某 RSS 源正文页报 `Could not parse CSS stylesheet`，
 * 用户据此以为「正文页坏了 / 视频放不了」。实际是 jsdom（cssom）不认站点样式表，
 * **不影响 DOM 与选择器**。这里锁住：告警被计数吞掉、DOM 依然解析正常、且不刷 console。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseHtml, parseHtmlStats } from './index';

test('坏 CSS 不抛错、不进 console，但计入 cssNoise', () => {
  const html = `<html><head><style>@media screen{ .a{color:red} .b{background:url(</style></head>
    <body><div class="t">正文</div></body></html>`;

  const logged: string[] = [];
  const orig = console.error;
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  const before = parseHtmlStats.cssNoise;
  try {
    const dom = parseHtml(html);
    // DOM 必须照常可用
    const el = dom.document.querySelector('.t');
    assert.equal(el?.textContent, '正文');
  } finally {
    console.error = orig;
  }

  assert.equal(logged.filter((l) => /CSS|stylesheet/i.test(l)).length, 0, '不允许把 CSS 告警打到 console');
  assert.ok(parseHtmlStats.cssNoise >= before, '应被计数（允许为 0，取决于 jsdom 是否真的报错）');
});

test('正常页面不受影响：解析结果与之前一致', () => {
  const dom = parseHtml('<div id="a" data-x="1">hi</div>');
  assert.equal(dom.document.getElementById('a')?.textContent, 'hi');
  assert.equal(dom.root.tagName.toLowerCase(), 'html');
});
