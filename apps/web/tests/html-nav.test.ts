/**
 * `#336` **页内导航桥**的回归锁 —— 直接**执行**壳层生成那段脚本，不是看字符串。
 *
 * ## 为什么这么测
 * 桥是一段要跑在 opaque-origin iframe 里的代码，父页读不到内部 DOM ⇒ 这类缺陷
 * （链接仍跳新标签 / `legado://` 没被识别 / 锚点被误拦）**只能靠内容侧的行为断言**。
 * 所以用「最小假 DOM」真跑一遍生成的函数：断言 `postMessage` 出来什么、以及默认行为
 * 有没有被 `preventDefault` 拦住。
 *
 * ⚠️ 不引 jsdom（web 包没有它）：桥只用到 `document.addEventListener` /
 * `getAttribute` / `parentNode` / `nodeType` / `window.open` / `URL`，手搓足够，
 * 且**断言的是语义**（拦了什么、放过了什么），不是 DOM 实现细节。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildNavBridge, buildHtmlDoc } from '../src/utils/html-shell';

/** 在最小假 DOM 里跑桥脚本，返回「报上去的跳转」与「默认行为是否被拦」 */
function runBridge() {
  const sent: Array<{ url: string; kind: string }> = [];
  const parent = {
    postMessage: (m: unknown) => {
      const n = (m as { yueduNav?: { url: string; kind: string } } | null)?.yueduNav;
      if (n) sent.push(n);
    },
  };
  const handlers: Array<(e: unknown) => void> = [];
  const document = {
    baseURI: 'https://a.com/p/',
    addEventListener: (t: string, fn: (e: unknown) => void) => {
      if (t === 'click') handlers.push(fn);
    },
  };
  let realOpen: string | null = null;
  const window = {
    open: (u: string) => {
      realOpen = u;
      return null;
    },
  };
  // eslint-disable-next-line no-new-func
  const fn = new Function('window', 'document', 'parent', 'URL', buildNavBridge());
  fn(window, document, parent, URL);

  let prevented = false;
  /** 模拟点一个 `<a href>`（只给桥需要的那几个属性） */
  const clickHref = (href: string | null) => {
    prevented = false;
    const anchor = {
      nodeType: 1,
      getAttribute: (n: string) => (n === 'href' ? href : null),
      parentNode: null,
    };
    for (const h of handlers) {
      h({
        target: anchor,
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {},
      });
    }
  };
  return {
    sent,
    clickHref,
    wasPrevented: () => prevented,
    open: (u: string) => {
      realOpen = null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (window as any).open(u);
    },
    realOpen: () => realOpen,
  };
}

test('导航桥 · 绝对 http(s) 链接 ⇒ 拦住默认行为并上报（不再跳新标签）', () => {
  const b = runBridge();
  b.clickHref('https://b.com/x');
  assert.deepEqual(b.sent, [{ url: 'https://b.com/x', kind: 'http' }]);
  assert.equal(b.wasPrevented(), true, '不 preventDefault 就还是会开新标签 —— 这正是用户报的现象');
});

test('导航桥 · 相对链接按 baseURI 解析成绝对地址', () => {
  const b = runBridge();
  b.clickHref('./y?a=1');
  assert.deepEqual(b.sent, [{ url: 'https://a.com/p/y?a=1', kind: 'http' }]);
});

test('导航桥 · `legado://` 单独标记为 legado（父窗口据此唤起书源导入）', () => {
  const b = runBridge();
  b.clickHref('legado://import/bookSource?src=https%3A%2F%2Fx.com%2Fa.json');
  assert.equal(b.sent.length, 1);
  assert.equal(b.sent[0]!.kind, 'legado');
  assert.match(b.sent[0]!.url, /^legado:\/\//i);
});

test('导航桥 · 锚点 / javascript: / mailto: **不拦**（它们本来就不是导航）', () => {
  const b = runBridge();
  b.clickHref('#top');
  assert.equal(b.sent.length, 0, '页内锚点放过去，别把用户的页内定位吃掉');
  assert.equal(b.wasPrevented(), false);
  b.clickHref('javascript:void(0)');
  assert.equal(b.sent.length, 0);
  b.clickHref('mailto:a@b.com');
  assert.equal(b.sent.length, 0);
});

test('导航桥 · `window.open` 改为上报，且**不再真的开窗**', () => {
  const b = runBridge();
  const r = b.open('https://c.com/z');
  assert.equal(r, null, '返回 null = 没拿到真实窗口句柄');
  assert.deepEqual(b.sent, [{ url: 'https://c.com/z', kind: 'http' }]);
  assert.equal(b.realOpen(), null, '底层 window.open 不该被调用');
});

test('壳 · 导航桥**无条件注入**（不依赖 server origin，也不要求正文含脚本）', () => {
  const doc = buildHtmlDoc('<p>纯文本</p>');
  assert.match(doc, /yueduNav/, '没有它 ⇒ 正文里的链接仍会跳系统浏览器');
  // 对偶：它是内容而不是被当成选择器/样式注入 —— 必须包在脚本标签里
  assert.match(doc, /<script>\s*\(function\(\)\{/);
  assert.doesNotMatch(buildNavBridge(), /`/, '反引号会截断拼接它的模板串（本仓踩过多次）');
});
