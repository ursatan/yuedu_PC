/**
 * 用户 2026-12-06：订阅源「˃̶͈ ꇴ ˂̶͈」的「书源密钥」页（`miyao.html`）打开后
 * **密钥与「复制密钥」按钮都不显示**。
 *
 * 真因：那张页面的密钥是内联脚本 `autoGenerateKey()` 现算现写的；我们一度把它当「文章」抽取
 * （丢掉脚本）。现在 RSS 有 link 的卡片统一走 `openWeb`（补壳 + iframe 允许脚本），
 * 所以这里锁两件事：
 *  ① `buildHtmlDoc` **不得**丢掉页面自己的内联脚本；
 *  ② 沙箱里 `document.cookie` 读会抛错 ⇒ 必须垫上不抛的 get/set（页面脚本 `setCookie()` 的前置）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildHtmlDoc } from '../src/utils/html-shell';

const PAGE = `<!DOCTYPE html><html><body>
<div id="result"></div><button id="copyButton" style="display:none">复制密钥</button>
<script>function autoGenerateKey(){document.cookie='token=abc; path=/';document.getElementById('result').innerText='KEY-123';}</script>
</body></html>`;

test('buildHtmlDoc：保留页面内联脚本（密钥页靠它渲染）', () => {
  const out = buildHtmlDoc(PAGE, { base: 'http://gedem.uaa.cn.mt/miyao.html', sid: 's1', origin: 'http://127.0.0.1:3000' });
  assert.ok(out.includes('autoGenerateKey'), '页面自己的脚本必须还在');
  assert.ok(out.includes('复制密钥'), '页面 DOM 必须原样保留');
});

test('buildHtmlDoc：document.cookie 读抛错时垫上 get/set（不抛）', () => {
  const out = buildHtmlDoc(PAGE, { base: 'http://x/y.html', sid: '' });
  assert.ok(out.includes('Object.defineProperty(document,"cookie"'), 'cookie 垫片必须在（沙箱里读 cookie 会 SecurityError）');
  assert.ok(out.includes('get:function(){return c;}'), '读要有兜底值');
});
